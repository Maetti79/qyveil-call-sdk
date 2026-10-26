import Foundation
import CryptoKit
import Security

enum TransportFailure: Error { case unavailable, invalid, stopped }

/// Wire-compatible with lib/transport/{secure-channel,peer-session}. No vault
/// references: the exporter application key is NOT an MLS message key.
enum TransportWire {
    static let prefix = "/api/transport/v1"
    static func encode(_ data: Data) -> String {
        data.base64EncodedString().replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
    static func decode(_ text: String) throws -> Data {
        guard text.range(of: "^[A-Za-z0-9_-]+$", options: .regularExpression) != nil,
              let bytes = Data(base64Encoded: text.replacingOccurrences(of: "-", with: "+")
                .replacingOccurrences(of: "_", with: "/") + String(repeating: "=", count: (4 - text.count % 4) % 4)),
              encode(bytes) == text else { throw TransportFailure.invalid }
        return bytes
    }
    static func random(_ size: Int) throws -> Data {
        var data = Data(count: size)
        guard data.withUnsafeMutableBytes({ SecRandomCopyBytes(kSecRandomDefault, size, $0.baseAddress!) }) == errSecSuccess
        else { throw TransportFailure.unavailable }
        return data
    }
    static func hash(_ data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }
    static func json(_ value: Any) throws -> Data {
        try JSONSerialization.data(withJSONObject: value, options: [.withoutEscapingSlashes])
    }
    static func object(_ data: Data) throws -> [String: Any] {
        guard let value = try JSONSerialization.jsonObject(with: data) as? [String: Any] else { throw TransportFailure.invalid }
        return value
    }
    static func matches(_ text: String, _ pattern: String) -> Bool {
        text.range(of: pattern, options: .regularExpression) != nil
    }
    static func fingerprints(_ sdp: String) throws -> [String] {
        guard sdp.utf8.count <= 7500, !sdp.contains("\0") else { throw TransportFailure.invalid }
        let regex = try NSRegularExpression(pattern: #"(?m)^a=fingerprint:sha-256 ((?:[A-Fa-f0-9]{2}:){31}[A-Fa-f0-9]{2})\r?$"#)
        let range = NSRange(sdp.startIndex..., in: sdp)
        let values = regex.matches(in: sdp, range: range).compactMap { match -> String? in
            guard let r = Range(match.range(at: 1), in: sdp) else { return nil }
            return String(sdp[r]).uppercased()
        }
        guard !values.isEmpty else { throw TransportFailure.invalid }
        return Array(Set(values)).sorted()
    }
}

struct NativeTransportRoute: Decodable {
    let origin: String
    let address: String
    let publicKey: String
}
struct NativeTransportContact: Decodable {
    let connection: String
    let key: String
    let epoch: UInt64
    let transcript: String
    let own: String
    let peer: String
    let origin: String
    let enabled: Bool
    let local: NativeTransportRoute
    let remote: NativeTransportRoute?
    let `guard`: String

    func validateRegistration() throws {
        guard enabled,
              TransportWire.matches(connection, "^[a-f0-9]{32}$"),
              TransportWire.matches(`guard`, "^[a-f0-9]{64}$"),
              try TransportWire.decode(key).count == 32,
              epoch <= 9007199254740991,
              !transcript.isEmpty, transcript.utf8.count < 512,
              !own.isEmpty, own.utf8.count < 256, !peer.isEmpty, peer.utf8.count < 256,
              let url = URLComponents(string: origin), url.scheme == "https", url.host != nil,
              url.user == nil, url.password == nil, url.query == nil, url.fragment == nil,
              url.path.isEmpty, local.origin == origin else { throw TransportFailure.invalid }
        for route in [local] {
            guard TransportWire.matches(route.address, "^[a-f0-9]{64}$"),
                  try TransportWire.decode(route.publicKey).count == 32,
                  try TransportWire.hash(TransportWire.decode(route.publicKey)) == route.address else { throw TransportFailure.invalid }
        }
    }
    func validate() throws {
        try validateRegistration()
        guard let remote, remote.origin == origin, local.address != remote.address,
              TransportWire.matches(remote.address, "^[a-f0-9]{64}$"),
              try TransportWire.decode(remote.publicKey).count == 32,
              try TransportWire.hash(TransportWire.decode(remote.publicKey)) == remote.address else { throw TransportFailure.invalid }
    }
    func aad(_ purpose: String, incoming: Bool) throws -> Data {
        try TransportWire.json(["qyveil-transport-v1", connection, epoch, transcript,
            incoming ? peer : own, incoming ? own : peer, purpose] as [Any])
    }
    func seal(_ value: [String: Any], purpose: String) throws -> String {
        let nonce = try TransportWire.random(24)
        let cipher = try transportControl(key: TransportWire.decode(key), nonce: nonce,
            aad: aad(purpose, incoming: false), input: TransportWire.json(value), encrypt: true)
        return TransportWire.encode(nonce + cipher)
    }
    func open(_ text: String, purpose: String) throws -> [String: Any] {
        guard text.utf8.count <= 14000 else { throw TransportFailure.invalid }
        let bytes = try TransportWire.decode(text)
        guard bytes.count >= 41 else { throw TransportFailure.invalid }
        var clear = try transportControl(key: TransportWire.decode(key), nonce: Data(bytes.prefix(24)),
            aad: aad(purpose, incoming: true), input: Data(bytes.dropFirst(24)), encrypt: false)
        defer { clear.resetBytes(in: 0..<clear.count) }
        return try TransportWire.object(clear)
    }
}
struct NativeTransportState: Decodable {
    let contacts: [String: NativeTransportContact]
    static func load() throws -> Self {
        let text = try TransportCredentialOwner.shared.loadState()
        guard text.utf8.count <= 65536 else { throw TransportFailure.invalid }
        let state = try JSONDecoder().decode(Self.self, from: Data(text.utf8))
        guard state.contacts.count <= 8,
              state.contacts.allSatisfy({ $0.key == $0.value.connection }) else { throw TransportFailure.invalid }
        return state
    }
}

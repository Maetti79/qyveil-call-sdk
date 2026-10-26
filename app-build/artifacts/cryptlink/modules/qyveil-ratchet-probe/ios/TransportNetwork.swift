import Foundation

struct NativeTransportSession {
    let id: String
    let peer: String
    let expiresAt: Double
    let ice: [[String: Any]]
    init(_ value: [String: Any]) throws {
        guard let id = value["id"] as? String,
              TransportWire.matches(id, "^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$"),
              let peer = value["peer"] as? String, TransportWire.matches(peer, "^[a-f0-9]{64}$"),
              let expires = value["expiresAt"] as? Double,
              expires > Date().timeIntervalSince1970 * 1000,
              expires <= Date().timeIntervalSince1970 * 1000 + 180000,
              let ttl = value["ttl"] as? Int, (0...120).contains(ttl),
              let ice = value["iceServers"] as? [[String: Any]], ice.count <= 8 else { throw TransportFailure.invalid }
        for server in ice {
            guard let urls = server["urls"] as? [String], (1...8).contains(urls.count),
                  urls.allSatisfy({ $0.utf8.count <= 512 && TransportWire.matches($0, #"^(?:stun|stuns|turn|turns):[^\s/@]+(?:\?transport=(?:udp|tcp))?$"#) }),
                  (server["username"] == nil) == (server["credential"] == nil) else { throw TransportFailure.invalid }
            if let user = server["username"] {
                guard let u = user as? String, u.utf8.count <= 256,
                      let p = server["credential"] as? String, p.utf8.count <= 256 else { throw TransportFailure.invalid }
            }
        }
        self.id = id; self.peer = peer; self.expiresAt = expires; self.ice = ice
    }
}

/// Ephemeral, cookie-less, bounded HTTPS/WSS. Never follows a redirect carrying
/// an ownership proof to another target. No provider secrets enter this client.
final class TransportNoRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

@MainActor
final class NativeTransportNetwork {
    let origin: String
    let publicKey: String
    let address: String
    private let redirect = TransportNoRedirect()
    private let session: URLSession
    private var stopped = false
    convenience init(_ contact: NativeTransportContact) throws {
        try contact.validate()
        try self.init(origin: contact.origin)
        guard let current = try TransportCredentialOwner.shared.identity(create: false),
              current["publicKey"] == contact.local.publicKey,
              current["address"] == contact.local.address else { throw TransportFailure.stopped }
    }
    init(origin: String) throws {
        guard let url = URLComponents(string: origin), url.scheme == "https", url.host != nil,
              url.user == nil, url.password == nil, url.query == nil, url.fragment == nil, url.path.isEmpty,
              let current = try TransportCredentialOwner.shared.identity(create: false),
              let key = current["publicKey"], let address = current["address"] else { throw TransportFailure.stopped }
        self.origin = origin; publicKey = key; self.address = address
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false; config.httpCookieStorage = nil
        config.urlCredentialStorage = nil; config.urlCache = nil
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.timeoutIntervalForRequest = 6; config.timeoutIntervalForResource = 8
        config.waitsForConnectivity = false
        session = URLSession(configuration: config, delegate: redirect, delegateQueue: nil)
    }
    func active() throws {
        try Task.checkCancellation()
        guard !stopped, let current = try TransportCredentialOwner.shared.identity(create: false),
              current["publicKey"] == publicKey, current["address"] == address else { throw TransportFailure.stopped }
    }
    func stop() { stopped = true; session.invalidateAndCancel() }
    func proof(_ method: String, _ path: String, _ body: String) throws -> [String: String] {
        try active()
        return try TransportCredentialOwner.shared.proof(publicKey: publicKey, method: method, path: path, body: body)
    }
    func request(_ path: String, _ body: [String: Any] = [:], method: String = "POST") async throws -> [String: Any] {
        let target = TransportWire.prefix + path
        let data = try TransportWire.json(body)
        let proof = try self.proof(method, target, String(decoding: data, as: UTF8.self))
        guard let url = URL(string: origin + target) else { throw TransportFailure.invalid }
        var request = URLRequest(url: url)
        request.httpMethod = method; request.httpBody = data
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        for (key, header) in ["address": "x-qyveil-device", "timestamp": "x-qyveil-time",
                              "nonce": "x-qyveil-nonce", "signature": "x-qyveil-signature"] {
            request.setValue(proof[key], forHTTPHeaderField: header)
        }
        let (stream, response) = try await session.bytes(for: request)
        guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode),
              response.expectedContentLength <= 65536 else { throw TransportFailure.unavailable }
        var bytes = Data()
        for try await byte in stream {
            guard bytes.count < 65536 else { stop(); throw TransportFailure.invalid }
            bytes.append(byte)
        }
        try active()
        return try TransportWire.object(bytes)
    }
    func pending() async throws -> [NativeTransportSession] {
        let value = try await request("/transfers/pending")
        guard let sessions = value["sessions"] as? [[String: Any]], sessions.count <= 32 else { throw TransportFailure.invalid }
        return try sessions.map(NativeTransportSession.init)
    }
    func update(_ id: String, _ action: String) async throws {
        guard TransportWire.matches(id, "^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$"),
              ["ready", "cancel", "complete"].contains(action) else { throw TransportFailure.invalid }
        let result = try await request("/transfers/\(id)/\(action)")
        guard result["updated"] as? Bool == true, result["deliveryConfirmed"] as? Bool == false else { throw TransportFailure.invalid }
    }
    func socket() throws -> URLSessionWebSocketTask {
        try active()
        guard let url = URL(string: origin.replacingOccurrences(of: "https://", with: "wss://") + TransportWire.prefix + "/signaling")
        else { throw TransportFailure.invalid }
        let task = session.webSocketTask(with: url)
        task.maximumMessageSize = 16384
        task.resume()
        return task
    }
}

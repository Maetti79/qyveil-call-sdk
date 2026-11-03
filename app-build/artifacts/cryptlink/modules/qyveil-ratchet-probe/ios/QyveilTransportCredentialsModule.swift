import ExpoModulesCore
import Foundation
import CryptoKit
import Security
import UIKit

/// Separate classical server-authentication identity. Never opens the message
/// vault, PIN store or MLS engine. CryptoKit Ed25519 is not a Secure Enclave key
/// and does not provide post-quantum contact authentication.
final class TransportCredentialOwner {
    static let shared = TransportCredentialOwner()
    private let queue = DispatchQueue(label: "app.qyveil.transport-credentials")
    private let service = "app.qyveil.transport.device.v1"
    private let account = "ed25519"
    private let prefix = "/api/transport/v1"

    private func failure() -> NSError {
        NSError(domain: "QyveilTransportCredentials", code: 1,
                userInfo: [NSLocalizedDescriptionKey: "Transport identity unavailable or changed."])
    }
    private func query() -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: service, kSecAttrAccount as String: account,
         kSecAttrSynchronizable as String: false]
    }
    private func encode(_ data: Data) -> String {
        data.base64EncodedString().replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
    private func load() throws -> Curve25519.Signing.PrivateKey? {
        var q = query()
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(q as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        // In particular, interaction-not-allowed is NOT permission to replace.
        guard status == errSecSuccess, let data = result as? Data, data.count == 32 else { throw failure() }
        return try Curve25519.Signing.PrivateKey(rawRepresentation: data)
    }
    private func describe(_ key: Curve25519.Signing.PrivateKey) -> [String: String] {
        let bytes = key.publicKey.rawRepresentation
        return ["publicKey": encode(bytes),
                "address": SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()]
    }
    func identity(create: Bool) throws -> [String: String]? {
        try queue.sync {
            if let key = try load() { return describe(key) }
            guard create else { return nil }
            let key = Curve25519.Signing.PrivateKey()
            var q = query()
            q[kSecValueData as String] = key.rawRepresentation
            // Available after first unlock, device-only, never synced/backed up.
            // This does not alter the PIN/message-key accessibility policy.
            q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            let status = SecItemAdd(q as CFDictionary, nil)
            if status == errSecDuplicateItem, let existing = try load() { return describe(existing) }
            guard status == errSecSuccess else { throw failure() }
            return describe(key)
        }
    }
    private func validTarget(_ method: String, _ path: String) -> Bool {
        guard path.hasPrefix(prefix),
              path.range(of: #"[\x00-\x20\x7f]"#, options: .regularExpression) == nil else { return false }
        let relative = String(path.dropFirst(prefix.count))
        if method == "WSS" { return relative == "/signaling" }
        if method == "PUT" { return ["/devices/push-subscription", "/contacts/permission"].contains(relative) }
        if method != "POST" { return false }
        if ["/devices/register", "/devices/revoke", "/devices/push-test", "/contacts/rendezvous", "/transfers", "/transfers/pending", "/calls"].contains(relative) { return true }
        return relative.range(of: #"^/transfers/[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}/(?:ready|complete|cancel)$"#,
                              options: .regularExpression) != nil
            || relative.range(of: #"^/calls/[a-f0-9]{32}/(?:status|end)$"#,
                              options: .regularExpression) != nil
    }
    func proof(publicKey: String, method: String, path: String, body: String) throws -> [String: String] {
        try queue.sync {
            guard validTarget(method, path), body.utf8.count <= 8192,
                  let key = try load(), describe(key)["publicKey"] == publicKey else { throw failure() }
            if method == "WSS" {
                guard body.range(of: "^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$", options: .regularExpression) != nil
                else { throw failure() }
            }
            var nonceBytes = [UInt8](repeating: 0, count: 24)
            let status = nonceBytes.withUnsafeMutableBytes { buffer in
                SecRandomCopyBytes(kSecRandomDefault, buffer.count, buffer.baseAddress!)
            }
            guard status == errSecSuccess else { throw failure() }
            let nonce = encode(Data(nonceBytes))
            let timestamp = String(Int64(Date().timeIntervalSince1970 * 1000))
            guard timestamp.count == 13 else { throw failure() }
            let digest = encode(Data(SHA256.hash(data: Data(body.utf8))))
            let text = ["QYVEIL-TRANSPORT-HTTP-1", method, path, timestamp, nonce, digest].joined(separator: "\n")
            let signature = try key.signature(for: Data(text.utf8))
            return ["address": describe(key)["address"]!, "timestamp": timestamp,
                    "nonce": nonce, "signature": encode(signature)]
        }
    }
    func erase() throws {
        try queue.sync {
            let status = SecItemDelete(query() as CFDictionary)
            guard status == errSecSuccess || status == errSecItemNotFound else { throw failure() }
            var state = query(); state[kSecAttrAccount as String] = "routing-state"
            let erased = SecItemDelete(state as CFDictionary)
            guard erased == errSecSuccess || erased == errSecItemNotFound else { throw failure() }
            state[kSecAttrAccount as String] = "background-state"
            let background = SecItemDelete(state as CFDictionary)
            guard background == errSecSuccess || background == errSecItemNotFound else { throw failure() }
        }
    }
    func loadState() throws -> String {
        try queue.sync {
            var q = query(); q[kSecAttrAccount as String] = "routing-state"
            q[kSecReturnData as String] = true; q[kSecMatchLimit as String] = kSecMatchLimitOne
            var value: CFTypeRef?
            let status = SecItemCopyMatching(q as CFDictionary, &value)
            if status == errSecItemNotFound { return "{\"contacts\":{}}" }
            guard status == errSecSuccess, let data = value as? Data,
                  let text = String(data: data, encoding: .utf8) else { throw failure() }
            return text
        }
    }
    func saveState(_ text: String) throws {
        try queue.sync {
            guard text.utf8.count <= 65536, let data = text.data(using: .utf8) else { throw failure() }
            var q = query(); q[kSecAttrAccount as String] = "routing-state"
            let values: [String: Any] = [
                kSecValueData as String: data,
                kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]
            let status = SecItemUpdate(q as CFDictionary, values as CFDictionary)
            if status == errSecItemNotFound {
                for (key, value) in values { q[key] = value }
                guard SecItemAdd(q as CFDictionary, nil) == errSecSuccess else { throw failure() }
            } else if status != errSecSuccess { throw failure() }
        }
    }
    func loadBackground() throws -> Data? {
        try queue.sync {
            var q = query(); q[kSecAttrAccount as String] = "background-state"
            q[kSecReturnData as String] = true; q[kSecMatchLimit as String] = kSecMatchLimitOne
            var value: CFTypeRef?
            let status = SecItemCopyMatching(q as CFDictionary, &value)
            if status == errSecItemNotFound { return nil }
            guard status == errSecSuccess, let data = value as? Data, data.count <= 8192 else { throw failure() }
            return data
        }
    }
    func saveBackground(_ data: Data) throws {
        try queue.sync {
            guard data.count <= 8192 else { throw failure() }
            var q = query(); q[kSecAttrAccount as String] = "background-state"
            let values: [String: Any] = [kSecValueData as String: data,
                kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]
            let status = SecItemUpdate(q as CFDictionary, values as CFDictionary)
            if status == errSecItemNotFound {
                for (key, value) in values { q[key] = value }
                guard SecItemAdd(q as CFDictionary, nil) == errSecSuccess else { throw failure() }
            } else if status != errSecSuccess { throw failure() }
        }
    }
}

public class QyveilTransportCredentialsModule: Module {
    public func definition() -> ModuleDefinition {
        Name("QyveilTransportCredentials")
        Function("credentialsVersion") { 1 }
        AsyncFunction("transportIdentity") { (create: Bool) -> [String: String]? in
            try TransportCredentialOwner.shared.identity(create: create)
        }
        AsyncFunction("transportProof") { (publicKey: String, method: String, path: String, body: String) -> [String: String] in
            try TransportCredentialOwner.shared.proof(publicKey: publicKey, method: method, path: path, body: body)
        }
        AsyncFunction("transportEraseIdentity") { (promise: Promise) in
            Task { @MainActor in
                do { try await NativeBackgroundTransport.shared.eraseIdentity(); promise.resolve() }
                catch { promise.reject("TRANSPORT_ERASURE", "Transport identity could not be erased.") }
            }
        }.runOnQueue(.main)
        AsyncFunction("transportLoadState") { try TransportCredentialOwner.shared.loadState() }
        AsyncFunction("transportSaveState") { (text: String) in
            try MainActor.assumeIsolated {
                NativeBackgroundTransport.shared.invalidate()
                try TransportCredentialOwner.shared.saveState(text)
                NativeBackgroundTransport.shared.refreshRegistration()
            }
        }.runOnQueue(.main)
    }
}

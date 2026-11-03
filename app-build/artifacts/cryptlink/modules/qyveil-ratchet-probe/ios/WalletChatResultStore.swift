import Foundation
import Security
import CryptoKit

// Public results only. Retain request IDs across remounts/restarts so an old
// encrypted request cannot silently turn into another transfer.
enum WalletChatResultStore {
    static func binding(_ request: WalletPaymentRequest) throws -> String {
        guard !request.trustline, !request.activate, case .text(let memo) = request.memo else { throw WalletStoreError.invalid }
        let fields = [request.network.rawValue, request.source, request.destination, request.asset,
                      String(try WalletTransaction.positiveStroops(request.amount)), memo]
        return SHA256.hash(data: Data(fields.joined(separator: "\n").utf8)).map { String(format: "%02x", $0) }.joined()
    }
    private static func query(_ request: WalletPaymentRequest, _ id: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: "Qyveil.stellar-wallet.chat-results.v1",
         kSecAttrAccount as String: "\(request.network.rawValue).\(request.source).\(id)",
         kSecAttrSynchronizable as String: false]
    }
    static func raw(_ request: WalletPaymentRequest, hash: String, status: String) throws -> String {
        guard ["confirmed", "failed", "pending"].contains(status), hash.utf8.count == 64,
              hash.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }) else { throw WalletStoreError.invalid }
        let data = try JSONSerialization.data(withJSONObject: ["hash": hash, "status": status,
            "network": request.network.rawValue, "source": request.source])
        guard let raw = String(data: data, encoding: .utf8) else { throw WalletStoreError.invalid }
        return raw
    }
    static func load(_ request: WalletPaymentRequest, id: String) throws -> (raw: String, status: String)? {
        guard WalletChatOffer.identifier(id) else { throw WalletStoreError.invalid }
        var q = query(request, id); q[kSecReturnData as String] = true; q[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let code = SecItemCopyMatching(q as CFDictionary, &result)
        if code == errSecItemNotFound { return nil }
        guard code == errSecSuccess, let data = result as? Data, data.count <= 2048,
              let p = try JSONSerialization.jsonObject(with: data) as? [String: String],
              Set(p.keys) == Set(["hash", "status", "network", "source", "binding"]),
              p["source"] == request.source, p["network"] == request.network.rawValue,
              p["binding"] == (try binding(request)),
              let hash = p["hash"], let status = p["status"] else { throw WalletStoreError.invalid }
        return (try raw(request, hash: hash, status: status), status)
    }
    static func save(_ request: WalletPaymentRequest, id: String?, hash: String, status: String, binding savedBinding: String? = nil) throws {
        guard let id else { return }
        guard WalletChatOffer.identifier(id) else { throw WalletStoreError.invalid }
        let encoded = try Self.raw(request, hash: hash, status: status)
        let fingerprint = try savedBinding ?? Self.binding(request)
        guard fingerprint.utf8.count == 64,
              fingerprint.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }),
              var fields = try JSONSerialization.jsonObject(with: Data(encoded.utf8)) as? [String: String] else {
            throw WalletStoreError.invalid
        }
        fields["binding"] = fingerprint
        let data = try JSONSerialization.data(withJSONObject: fields)
        let q = query(request, id)
        let code = SecItemUpdate(q as CFDictionary, [kSecValueData as String: data] as CFDictionary)
        if code == errSecItemNotFound {
            var next = q; next[kSecValueData as String] = data
            next[kSecAttrAccessible as String] = kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly
            guard SecItemAdd(next as CFDictionary, nil) == errSecSuccess else { throw WalletStoreError.unavailable }
        } else if code != errSecSuccess { throw WalletStoreError.unavailable }
    }
}

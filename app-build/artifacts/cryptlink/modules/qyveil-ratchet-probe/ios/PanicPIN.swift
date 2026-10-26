import Foundation
import Security

// An alternate, device-bound PIN envelope, never a plaintext PIN or key.
// Only login may use it; administrative PIN verification remains normal-only.
enum PanicPIN {
    private static func query(_ account: String) -> [String: Any] { [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "Qyveil.panic-pin.v1",
        kSecAttrAccount as String: account,
        kSecAttrSynchronizable as String: false
    ] }
    private static func read(_ account: String) throws -> Data? {
        var q = query(account); q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var value: CFTypeRef?
        let status = SecItemCopyMatching(q as CFDictionary, &value)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = value as? Data, data.count <= 4096 else {
            throw NativeVaultOwnerError.unavailable
        }
        return data
    }
    private static func write(_ account: String, _ data: Data) throws {
        let values: [String: Any] = [kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly]
        let q = query(account)
        let status = SecItemUpdate(q as CFDictionary, values as CFDictionary)
        if status == errSecItemNotFound {
            guard SecItemAdd(q.merging(values) { _,new in new } as CFDictionary, nil) == errSecSuccess else {
                throw NativeVaultOwnerError.unavailable
            }
        } else if status != errSecSuccess { throw NativeVaultOwnerError.unavailable }
    }
    private static func remove(_ account: String) throws {
        let status = SecItemDelete(query(account) as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw NativeVaultOwnerError.unavailable }
    }
    static func record() throws -> Data? { try read("envelope") }
    static func isPending() throws -> Bool {
        guard let value = try read("pending") else { return false }
        guard value == Data([1]) else { throw NativeVaultOwnerError.unavailable }
        return true
    }
    static func markPending() throws { try write("pending", Data([1])) }
    static func finish() throws { try remove("pending") }
    static func eraseAll() throws { try remove("envelope"); try finish() }
    static func rejectCollision(_ pin: String) throws {
        if let envelope = try record(), var key = try? PinMessageStore.openUnchecked(envelope, pin: pin) {
            key.resetBytes(in: 0..<key.count)
            throw NativeVaultOwnerError.invalidKey
        }
    }
    static func prepare(normal: String, next: String?) throws -> Data? {
        guard normal.count == 8, normal.allSatisfy({ $0.isASCII && $0.isNumber }),
              next == nil || (next!.count == 8 && next!.allSatisfy({ $0.isASCII && $0.isNumber }) && next != normal),
              let normalRecord = try PinMessageStore.load() else { throw NativeVaultOwnerError.invalidKey }
        var key = try PinMessageStore.open(normalRecord, pin: normal)
        defer { key.resetBytes(in: 0..<key.count) }
        return try next.map { try PinMessageStore.seal(key, pin: $0) }
    }
    static func apply(_ record: Data?) throws {
        if let record = record { try write("envelope", record) }
        else { try remove("envelope") }
    }
}

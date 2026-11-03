import Foundation
import Security
import CryptoKit

// Fresh stores only: device-secret AEAD around the PIN-protected vault key.
// No plaintext-key slot, old-format import or automatic migration.
enum PinMessageStore {
    private struct DeviceEnvelope: Codable { let v: Int; let sealed: Data }
    private static let deviceAAD = Data("Qyveil/native-message-key/device-binding/v2".utf8)

    private static func openDeviceEnvelope(_ record: Data) throws -> Data {
        guard record.count <= 4096,
              let fields = try JSONSerialization.jsonObject(with: record) as? [String: Any],
              Set(fields.keys) == Set(["v", "sealed"]) else { throw DeviceBindingError.invalid }
        let envelope = try JSONDecoder().decode(DeviceEnvelope.self, from: record)
        guard envelope.v == 2 else { throw DeviceBindingError.invalid }
        var secret = try DeviceBindingSecret.requireExisting()
        defer { secret.resetBytes(in: 0..<secret.count) }
        do {
            let box = try AES.GCM.SealedBox(combined: envelope.sealed)
            return try AES.GCM.open(box, using: SymmetricKey(data: secret), authenticating: deviceAAD)
        } catch { throw DeviceBindingError.invalid }
    }
    static let service = "Qyveil.olm.messages.v2"
    static var query: [String: Any] { [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: service,
        kSecAttrAccount as String: "vault-key",
        kSecAttrSynchronizable as String: false
    ] }
    static func load() throws -> Data? {
        var q = query
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(q as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = result as? Data else {
            throw NativeVaultOwnerError.unavailable
        }
        return data
    }
    static func protected() throws -> Bool {
        // Even legacy/corrupt records count as existing: never provision over them.
        return try load() != nil
    }
    static func open(_ record: Data, pin: String, allowPanic: Bool = false, onPanic: () -> Void = {}) throws -> Data {
        let pending = try PanicPIN.isPending()
        if !allowPanic && pending { throw NativeVaultOwnerError.unavailable }
        return try NativePinAttempts.verify {
            do { return try openUnchecked(record, pin: pin) }
            catch {
                guard allowPanic, let alternate = try PanicPIN.record() else { throw error }
                var key = try openUnchecked(alternate, pin: pin)
                do { try PanicPIN.markPending() }
                catch { key.resetBytes(in: 0..<key.count); throw error }
                onPanic()
                return key
            }
        }
    }
    static func openUnchecked(_ record: Data, pin: String) throws -> Data {
        var inner = try openDeviceEnvelope(record)
        defer { inner.resetBytes(in: 0..<inner.count) }
        guard let envelope = String(data: inner, encoding: .utf8) else { throw NativeVaultOwnerError.invalidKey }
        return try unwrapMessageKey(pin: pin, wrapped: envelope)
    }
    static func seal(_ key: Data, pin: String, newStore: Bool = false) throws -> Data {
        var inner = Data(try wrapMessageKey(pin: pin, key: key).utf8)
        defer { inner.resetBytes(in: 0..<inner.count) }
        var secret = try newStore
            ? DeviceBindingSecret.forNewStore() : DeviceBindingSecret.requireExisting()
        defer { secret.resetBytes(in: 0..<secret.count) }
        let box = try AES.GCM.seal(inner, using: SymmetricKey(data: secret), authenticating: deviceAAD)
        guard let sealed = box.combined else { throw DeviceBindingError.invalid }
        return try JSONEncoder().encode(DeviceEnvelope(v: 2, sealed: sealed))
    }
    static func create(_ record: Data) throws {
        guard try load() == nil else { throw NativeVaultOwnerError.unavailable }
        _ = try openDeviceEnvelope(record)
        var q = query
        q[kSecValueData as String] = record
        q[kSecAttrAccessible as String] = kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly
        guard SecItemAdd(q as CFDictionary, nil) == errSecSuccess else {
            throw DeviceBindingError.unavailable
        }
    }
    static func replace(_ previous: Data, with next: Data) throws {
        guard try load() == previous else { throw NativeVaultOwnerError.unavailable }
        // Recheck the persisted device secret before committing the new envelope.
        _ = try openDeviceEnvelope(next)
        let status = SecItemUpdate(query as CFDictionary, [
            kSecValueData as String: next,
            kSecAttrAccessible as String: kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly
        ] as CFDictionary)
        guard status == errSecSuccess else { throw NativeVaultOwnerError.unavailable }
    }
}

// No JavaScript setter/reset API. Both unlock and PIN change reach this gate.
// Wall-clock changes never shorten a delay. After process restart a pending
// delay starts again conservatively; offline time is deliberately not credited.
enum NativePinAttempts {
    private struct State: Codable { let v: Int; let failures: Int; let delay: Double }
    private static let mutex = NSLock()
    private static var deadline: TimeInterval?
    private static var cached: Data?
    private static let delays: [Double] = [0, 0, 5, 60, 1800, 7200, 43200]
    private static var query: [String: Any] { [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "Qyveil.native-pin-attempts.v1",
        kSecAttrAccount as String: "attempts",
        kSecAttrSynchronizable as String: false
    ] }
    private static func load() throws -> (State, Data?) {
        var q = query
        q[kSecReturnData as String] = true
        var result: CFTypeRef?
        let status = SecItemCopyMatching(q as CFDictionary, &result)
        if status == errSecItemNotFound {
            guard cached == nil else { throw DeviceBindingError.unavailable }
            return (State(v: 1, failures: 0, delay: 0), nil)
        }
        guard status == errSecSuccess, let raw = result as? Data, raw.count < 1024 else {
            throw DeviceBindingError.unavailable
        }
        let state = try JSONDecoder().decode(State.self, from: raw)
        guard state.v == 1, (0...100).contains(state.failures),
              state.delay == (state.failures == 0 ? 0 : delays[min(state.failures - 1, 6)]) else {
            throw DeviceBindingError.invalid
        }
        return (state, raw)
    }
    private static func save(_ state: State, exists: Bool) throws {
        let raw = try JSONEncoder().encode(state)
        let values: [String: Any] = [
            kSecValueData as String: raw,
            kSecAttrAccessible as String: kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly
        ]
        let status: OSStatus
        if exists {
            status = SecItemUpdate(query as CFDictionary, values as CFDictionary)
        } else {
            status = SecItemAdd(query.merging(values) { _, new in new } as CFDictionary, nil)
        }
        guard status == errSecSuccess else { throw DeviceBindingError.unavailable }
        cached = raw
        deadline = ProcessInfo.processInfo.systemUptime + state.delay
    }
    static func verify(_ unwrap: () throws -> Data) throws -> Data {
        mutex.lock()
        defer { mutex.unlock() }
        let (state, raw) = try load()
        let now = ProcessInfo.processInfo.systemUptime
        if deadline == nil || cached != raw {
            deadline = now + state.delay
            cached = raw
        }
        let remaining = max(0, (deadline ?? now) - now)
        guard remaining == 0 else {
            throw NSError(domain: "QyveilPinCooldown", code: 1, userInfo: [
                NSLocalizedDescriptionKey: "PIN gesperrt. Noch \(Int(ceil(remaining))) Sekunden warten.",
                "retryAfterSeconds": Int(ceil(remaining))
            ])
        }
        let failures = min(state.failures + 1, 100)
        // Charge BEFORE unwrap, so termination or a failed write cannot provide
        // a free guess. The correct PIN resets only after a durable write.
        try save(State(v: 1, failures: failures, delay: delays[min(failures - 1, 6)]), exists: raw != nil)
        var key = try unwrap()
        do { try save(State(v: 1, failures: 0, delay: 0), exists: true) }
        catch { key.resetBytes(in: 0..<key.count); throw error }
        return key
    }
    static func erase() throws {
        mutex.lock()
        defer { mutex.unlock() }
        let status = SecItemDelete(query as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else {
            throw DeviceBindingError.unavailable
        }
        cached = nil
        deadline = nil
    }
}
// Qualification adapter. Not registered as an Expo module.
// No key bytes, database paths or raw pickles may be exposed to JavaScript.
import Foundation
import Security

enum NativeVaultOwnerError: Error {
    case unavailable
    case missingKeyOrDatabase
    case invalidKey
}

final class NativeVaultOwner {
    private static let openLock = NSLock()
    private let vault: NativeVault
    private let service: String
    private let anchored: Bool
    private struct Witness: Codable { let current: String; let pending: Bool }
    private var witnessQuery: [String: Any] { [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: service,
        kSecAttrAccount as String: "pq-freshness-v1",
        kSecAttrSynchronizable as String: false
    ] }

    // Native caller supplies its own fixed private application directory.
    // This separate store must never point at the legacy Qyveil vault.
    init(directory: URL, service: String = "Qyveil.olm.isolated-tests.v2", unlockedKey: Data? = nil,
         createWithUnlockedKey: Bool = false) throws {
        self.service = service
        self.anchored = unlockedKey != nil
        Self.openLock.lock()
        defer { Self.openLock.unlock() }
        let file = directory.appendingPathComponent("olm-v2.sqlite")
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: "vault-key",
            kSecAttrSynchronizable as String: false
        ]
        var lookup = query
        lookup[kSecReturnData as String] = true
        lookup[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        let status = SecItemCopyMatching(lookup as CFDictionary, &item)
        let exists = FileManager.default.fileExists(atPath: file.path)
        var key: Data
        if let unlockedKey = unlockedKey {
            guard unlockedKey.count == 32,
                  (createWithUnlockedKey ? !exists : exists)
            else { throw NativeVaultOwnerError.missingKeyOrDatabase }
            key = unlockedKey
        } else { switch status {
        case errSecSuccess:
            guard exists else { throw NativeVaultOwnerError.missingKeyOrDatabase }
            guard let found = item as? Data, found.count == 32 else {
                throw NativeVaultOwnerError.invalidKey
            }
            key = found
        case errSecItemNotFound:
            guard !exists else { throw NativeVaultOwnerError.missingKeyOrDatabase }
            key = Data(count: 32)
            let generated = key.withUnsafeMutableBytes {
                SecRandomCopyBytes(kSecRandomDefault, 32, $0.baseAddress!)
            }
            guard generated == errSecSuccess else { throw NativeVaultOwnerError.unavailable }
            var insert = query
            insert[kSecValueData as String] = key
            insert[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
            guard SecItemAdd(insert as CFDictionary, nil) == errSecSuccess else {
                key.resetBytes(in: 0..<key.count)
                throw NativeVaultOwnerError.unavailable
            }
        default:
            // Locked Keychain or another OS error is not a missing-key reset.
            throw NativeVaultOwnerError.unavailable
        } }
        defer { key.resetBytes(in: 0..<key.count) }
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try FileManager.default.setAttributes(
            [.protectionKey: FileProtectionType.complete, .posixPermissions: 0o700],
            ofItemAtPath: directory.path
        )
        var privateDirectory = directory
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try privateDirectory.setResourceValues(values)
        vault = try NativeVault.openExistingOrCreate(path: file.path, key: key)
        try FileManager.default.setAttributes(
            [.protectionKey: FileProtectionType.complete, .posixPermissions: 0o600],
            ofItemAtPath: file.path
        )
        if anchored { _ = try reconcileWitness() }
    }

    // Native-only. The Expo adapter below exposes no paths, keys or pickles;
    // it gates test reads through a foreground native consent dialog.
    func laboratory(_ request: String) throws -> String {
        try vault.laboratory(request: request)
    }
    func pqMessaging(_ input: String) throws -> String {
        Self.openLock.lock()
        defer { Self.openLock.unlock() }
        guard anchored else { return try vault.pqMessaging(input: input) }
        let current = try reconcileWitness()
        // Write-ahead marker in device-only Keychain, outside restorable SQLite.
        try saveWitness(Witness(current: current, pending: true))
        do {
            let attested = Data(try vault.pqMessagingAttested(input: input).utf8)
            guard let value = try JSONSerialization.jsonObject(with: attested) as? [String: String],
                  let result = value["result"], let committed = value["checkpoint"],
                  value["previous"] == current else {
                throw NativeVaultOwnerError.unavailable
            }
            // A live successful operation must finalize its EXACT commit. The
            // crash-recovery path may accept an unchanged pre-commit database;
            // reusing that rule here could release a result after a restore.
            _ = try vault.pqVerifyFreshness(witness: committed, pending: false)
            try saveWitness(Witness(current: committed, pending: false))
            // No result (including plaintext) is released before finalization.
            return result
        } catch {
            // A failure never resets data. Pending state is reconciled on reopen.
            throw error
        }
    }

    private func reconcileWitness() throws -> String {
        var query = witnessQuery
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        let current: String
        if status == errSecItemNotFound {
            // First activation after a valid native PIN unlock establishes the
            // baseline. It cannot attest to snapshots restored before activation.
            let data = Data(try vault.pqCheckpoint().utf8)
            guard let value = try JSONSerialization.jsonObject(with: data) as? [String: String],
                  let checkpoint = value["current"] else { throw NativeVaultOwnerError.unavailable }
            current = checkpoint
        } else {
            guard status == errSecSuccess, let data = item as? Data else { throw NativeVaultOwnerError.unavailable }
            let record = try JSONDecoder().decode(Witness.self, from: data)
            current = try vault.pqVerifyFreshness(witness: record.current, pending: record.pending)
        }
        try saveWitness(Witness(current: current, pending: false))
        return current
    }
    private func saveWitness(_ record: Witness) throws {
        let data = try JSONEncoder().encode(record)
        let update: [String: Any] = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly
        ]
        let status = SecItemUpdate(witnessQuery as CFDictionary, update as CFDictionary)
        if status == errSecItemNotFound {
            var insert = witnessQuery
            update.forEach { insert[$0.key] = $0.value }
            guard SecItemAdd(insert as CFDictionary, nil) == errSecSuccess else { throw NativeVaultOwnerError.unavailable }
        } else if status != errSecSuccess { throw NativeVaultOwnerError.unavailable }
    }
    static func eraseFreshness(service: String) throws {
        let status = SecItemDelete([
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: "pq-freshness-v1",
            kSecAttrSynchronizable as String: false
        ] as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw NativeVaultOwnerError.unavailable }
    }
}
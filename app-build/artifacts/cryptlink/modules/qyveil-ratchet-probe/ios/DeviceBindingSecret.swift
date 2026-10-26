import Foundation
import Security

enum DeviceBindingError: LocalizedError {
    case missing, unavailable, invalid
    var errorDescription: String? {
        switch self {
        case .missing:
            return "Das Gerätegeheimnis fehlt. Nachrichten bleiben gesperrt; es wird kein Ersatzschlüssel erzeugt."
        case .unavailable:
            return "Geräteschutz nicht verfügbar. Ein iPhone-Gerätecode muss eingerichtet und das iPhone entsperrt sein. Daten wurden nicht zurückgesetzt."
        case .invalid:
            return "Der gerätegebundene Speicher ist beschädigt oder nicht zugänglich. Daten wurden nicht zurückgesetzt."
        }
    }
}

// Independent of the app PIN. Never exposed through Expo, exported or synced.
enum DeviceBindingSecret {
    private static var query: [String: Any] { [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "Qyveil.olm.messages.device-binding.v1",
        kSecAttrAccount as String: "device-secret",
        kSecAttrSynchronizable as String: false
    ] }

    static func load() throws -> Data? {
        var q = query
        q[kSecReturnData as String] = true
        q[kSecReturnAttributes as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(q as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess else { throw DeviceBindingError.unavailable }
        guard let item = result as? [String: Any],
              let data = item[kSecValueData as String] as? Data, data.count == 32,
              item[kSecAttrAccessible as String] as? String == (kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly as String)
        else { throw DeviceBindingError.invalid }
        return data
    }

    static func requireExisting() throws -> Data {
        guard let key = try load() else { throw DeviceBindingError.missing }
        return key
    }

    // Only for a verified empty store, NEVER when opening existing data.
    // An orphan secret alone is safe to reuse; it cannot restore deleted data.
    static func forNewStore() throws -> Data {
        if let key = try load() { return key }
        var key = Data(count: 32)
        defer { key.resetBytes(in: 0..<key.count) }
        let status = key.withUnsafeMutableBytes {
            SecRandomCopyBytes(kSecRandomDefault, 32, $0.baseAddress!)
        }
        guard status == errSecSuccess else { throw DeviceBindingError.unavailable }
        var q = query
        q[kSecValueData as String] = key
        q[kSecAttrAccessible as String] = kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly
        let added = SecItemAdd(q as CFDictionary, nil)
        guard added == errSecSuccess || added == errSecDuplicateItem else {
            throw DeviceBindingError.unavailable
        }
        // Read back the committed secret, including on a duplicate race.
        return try requireExisting()
    }

    // Call only AFTER explicit deletion of the dependent vault and envelope.
    static func erase() throws {
        let status = SecItemDelete(query as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else {
            throw DeviceBindingError.unavailable
        }
    }
}
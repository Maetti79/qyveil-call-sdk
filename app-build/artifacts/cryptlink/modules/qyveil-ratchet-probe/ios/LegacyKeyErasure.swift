import Foundation
import UIKit
import Security
import ExpoModulesCore

// No token or unconfirmed erase entry point is exported to JavaScript.
enum LegacyKeyErasure {
    private static var pending = false
    static func confirm(_ promise: Promise) {
        guard !pending, UIApplication.shared.applicationState == .active,
              let scene = UIApplication.shared.connectedScenes
                .compactMap({ $0 as? UIWindowScene }).first(where: { $0.activationState == .foregroundActive }),
              let root = scene.windows.first(where: { $0.isKeyWindow })?.rootViewController else {
            promise.reject("ERASE_UNAVAILABLE", "Löschen derzeit nicht verfügbar.")
            return
        }
        var presenter = root
        while let next = presenter.presentedViewController { presenter = next }
        guard !presenter.isBeingDismissed, !presenter.isBeingPresented,
              !(presenter is UIAlertController), presenter.viewIfLoaded?.window != nil else {
            promise.reject("ERASE_UNAVAILABLE", "Löschen derzeit nicht verfügbar.")
            return
        }
        pending = true
        let english = Locale.preferredLanguages.first?.hasPrefix("en") == true
        let alert = UIAlertController(
            title: english ? "Permanently delete data?" : "Daten endgültig löschen?",
            message: english
                ? "All local contacts, keys and messages, including old archives, will be permanently deleted. There is no undo."
                : "Alle lokalen Kontakte, Schlüssel und Nachrichten einschließlich alter Archive werden unwiderruflich gelöscht. Dies lässt sich nicht rückgängig machen.",
            preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: english ? "Cancel" : "Abbrechen", style: .cancel) { _ in
            pending = false
            promise.reject("ERASE_CANCELLED", "Löschen abgebrochen.")
        })
        alert.addAction(UIAlertAction(title: english ? "Delete permanently" : "Endgültig löschen", style: .destructive) { _ in
            defer { pending = false }
            guard UIApplication.shared.applicationState == .active else {
                promise.reject("ERASE_CANCELLED", "Löschen unterbrochen.")
                return
            }
            // Exact original Expo default service aliases and encoded attributes.
            // No caller-controlled key, service, query or access group.
            for key in ["cryptlink.vault-key.v1", "cryptlink.vault-key.v2", "cryptlink.vault-key.v3"] {
                for service in ["app", "app:auth", "app:no-auth"] {
                    let status = SecItemDelete([
                        kSecClass as String: kSecClassGenericPassword,
                        kSecAttrAccount as String: Data(key.utf8),
                        kSecAttrGeneric as String: Data(key.utf8),
                        kSecAttrService as String: service,
                        kSecAttrSynchronizable as String: false
                    ] as CFDictionary)
                    guard status == errSecSuccess || status == errSecItemNotFound else {
                        promise.reject("ERASE_FAILED", "Löschen fehlgeschlagen. Bitte erneut bestätigen.")
                        return
                    }
                }
            }
            promise.resolve(nil)
        })
        presenter.present(alert, animated: true)
    }
}

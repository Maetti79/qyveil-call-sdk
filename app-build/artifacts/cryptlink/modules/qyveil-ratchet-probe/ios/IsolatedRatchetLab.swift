import Foundation
import UIKit
import Security
import ExpoModulesCore

// Separate from the production vault and its PIN/key policies.
final class IsolatedRatchetLab {
    private let production: Bool
    private var service: String { production ? "Qyveil.olm.messages.v2" : "Qyveil.olm.isolated-tests.v2" }
    private var domain: String { production ? "qyveil-messages-mls3" : "qyveil-isolated-test-olm2" }
    private var owner: NativeVaultOwner?
    private var epoch = 0
    private var observer: NSObjectProtocol?
    private var backgroundObserver: NSObjectProtocol?
    private var keyEpoch = 0
    private var keyBusy = false
    private var pending: Promise?
    private var directory: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent(production ? "QyveilMessages" : "QyveilIsolatedTests", isDirectory: true)
    }
    init(production: Bool = false) {
        self.production = production
        observer = NotificationCenter.default.addObserver(
            forName: UIApplication.willResignActiveNotification, object: nil, queue: .main
        ) { [weak self] _ in self?.cancel() }
        backgroundObserver = NotificationCenter.default.addObserver(
            forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main
        ) { [weak self] _ in self?.lockKeys() }
    }
    deinit {
        if let observer = observer { NotificationCenter.default.removeObserver(observer) }
        if let observer = backgroundObserver { NotificationCenter.default.removeObserver(observer) }
    }
    private func failure() -> NSError {
        NSError(domain: "QyveilIsolatedLab", code: 1,
                userInfo: [NSLocalizedDescriptionKey: "Test operation unavailable or rejected"])
    }
    private func active() -> Bool {
        UIApplication.shared.applicationState == .active &&
            !UIScreen.screens.contains(where: { $0.isCaptured })
    }
    private func vault() throws -> NativeVaultOwner {
        guard active() else { throw failure() }
        if let owner = owner { return owner }
        guard !production else { throw failure() } // No PIN-less production reopen.
        let created = try NativeVaultOwner(directory: directory, service: service)
        owner = created
        return created
    }
    func cancel() {
        epoch += 1
        if !production { owner = nil }
        pending?.reject("LAB_CANCELLED", "Test read cancelled")
        pending = nil
    }
    func lockKeys() {
        keyEpoch += 1
        cancel()
        owner = nil
    }
    func pinProtected() throws -> Bool { try PinMessageStore.protected() }
    // Expensive Argon2id runs off the UI thread. Commit only while the same
    // foreground unlock attempt is valid; backgrounding invalidates the grant.
    func unlockKeys(pin: String, newPin: String? = nil, requireExisting: Bool = false, panicLogin: Bool = false, english: Bool = false, promise: Promise) {
        guard production, active(), !keyBusy,
              pin.count == 8, pin.allSatisfy({ $0.isASCII && $0.isNumber }),
              newPin == nil || (newPin!.count == 8 && newPin!.allSatisfy({ $0.isASCII && $0.isNumber }))
        else { promise.reject("PIN_REJECTED", "PIN unlock unavailable"); return }
        keyBusy = true
        let generation = keyEpoch
        do {
            let record = try PinMessageStore.load()
            guard !requireExisting || record != nil else { throw failure() }
            let location = directory
            // No migration or recovery-by-replacement. A missing envelope with
            // any existing store directory must require explicit user deletion.
            if record == nil {
                guard newPin == nil,
                      !FileManager.default.fileExists(atPath: location.path) else { throw failure() }
            }
            DispatchQueue.global(qos: .userInitiated).async {
                do {
                    var key: Data
                    if let record = record {
                        key = try PinMessageStore.open(record, pin: pin, allowPanic: panicLogin)
                    } else {
                        key = Data(count: 32)
                        let status = key.withUnsafeMutableBytes {
                            SecRandomCopyBytes(kSecRandomDefault, 32, $0.baseAddress!)
                        }
                        guard status == errSecSuccess else { throw DeviceBindingError.unavailable }
                    }
                    defer { key.resetBytes(in: 0..<key.count) }
                    if let next = newPin { try PanicPIN.rejectCollision(next) }
                    let replacement = (record == nil || newPin != nil)
                        ? try PinMessageStore.seal(key, pin: newPin ?? pin, newStore: record == nil) : nil
                    let candidate = try NativeVaultOwner(directory: location, service: PinMessageStore.service,
                                                         unlockedKey: key, createWithUnlockedKey: record == nil)
                    if self.production { _ = try candidate.pqMessaging("{\"operation\":\"List\"}") }
                    else { _ = try candidate.laboratory("{\"operation\":\"List\"}") }
                    let cleaning = try PanicPIN.isPending() && panicLogin
                    if cleaning {
                        // Same atomic engine commit and freshness witness as normal
                        // messages. Never publish an owner before cleanup succeeds.
                        _ = try candidate.pqMessaging(english
                            ? "{\"operation\":\"PanicClear\",\"name_prefix\":\"Contact\"}"
                            : "{\"operation\":\"PanicClear\",\"name_prefix\":\"Kontakt\"}")
                    }
                    DispatchQueue.main.async {
                        defer { self.keyBusy = false }
                        do {
                            guard self.keyEpoch == generation, self.active() else { throw self.failure() }
                            if let replacement = replacement {
                                if let record = record { try PinMessageStore.replace(record, with: replacement) }
                                else { try PinMessageStore.create(replacement) }
                            }
                            self.owner = candidate
                            if panicLogin { promise.resolve(cleaning) } else { promise.resolve(nil) }
                        } catch {
                            promise.reject("PIN_REJECTED", "Entsperren unterbrochen oder Geräteschutz nicht verfügbar. Keine Daten zurückgesetzt.")
                        }
                    }
                } catch {
                    DispatchQueue.main.async {
                        self.keyBusy = false
                        if (error as NSError).domain == "QyveilPinCooldown" {
                            promise.reject("PIN_COOLDOWN", error.localizedDescription)
                        } else if let binding = error as? DeviceBindingError {
                            promise.reject("DEVICE_BINDING_UNAVAILABLE", binding.localizedDescription)
                        } else {
                            promise.reject("PIN_REJECTED", "PIN falsch oder Speicher nicht unterstützt.")
                        }
                    }
                }
            }
        } catch {
            keyBusy = false
            promise.reject("PIN_REJECTED", "Protected storage unavailable; not reset")
        }
    }
    func finishPanic() throws {
        guard active(), !keyBusy, owner != nil else { throw failure() }
        try PanicPIN.finish()
    }
    func panicConfigurationEpoch() throws -> Int {
        guard active(), !keyBusy, owner != nil else { throw failure() }
        return keyEpoch
    }
    func commitPanicConfiguration(_ record: Data?, generation: Int) throws {
        guard try panicConfigurationEpoch() == generation else { throw failure() }
        try PanicPIN.apply(record)
    }
    func request(_ value: String) throws -> String {
        guard value.utf8.count <= 24576,
               var json = try JSONSerialization.jsonObject(with: Data(value.utf8)) as? [String: Any],
              let operation = json["operation"] as? String, operation != "Read", operation != "CompleteMedia"
        else { throw failure() }
        for field in ["bundle", "packet"] {
            if let raw = json[field] as? String {
                guard let packet = try JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any],
                      packet["domain"] as? String == domain else { throw failure() }
            }
        }
        if operation == "Offer" {
            json["production"] = production
            let data = try JSONSerialization.data(withJSONObject: json)
            return try execute(String(decoding: data, as: UTF8.self))
        }
        return try execute(value)
    }
    private func execute(_ input: String) throws -> String {
        if production { return try vault().pqMessaging(input) }
        return try vault().laboratory(input)
    }
    func completeMedia(id: String, receipt: String) throws -> Bool {
        guard production, active(), !keyBusy, id.count == 32, receipt.count == 32 || receipt.count == 96 else { throw failure() }
        let data = try JSONSerialization.data(withJSONObject: ["operation":"CompleteMedia","id":id,"receipt":receipt])
        let result = try execute(String(decoding: data, as: UTF8.self))
        let value = try JSONSerialization.jsonObject(with: Data(result.utf8)) as? [String: Any]
        return value?["consumed"] as? Bool == true
    }
    func read(id: String, receipt: String, english: Bool, password: String? = nil, automatic: Bool = false, promise: Promise) {
        if !automatic { cancel() }
        // PQ receipts are full SHA-384 hashes (96 hex); own archive IDs are 32.
        // Keep the isolated lab's older bound separate.
        let receiptLengthAllowed = production ? (receipt.count == 32 || receipt.count == 96) : receipt.count <= 64
        guard active(), id.count == 32, receiptLengthAllowed else {
            promise.reject("LAB_UNAVAILABLE", "Test read unavailable"); return
        }
        guard let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene })
                .first(where: { $0.activationState == .foregroundActive }),
              scene.windows.contains(where: { $0.isKeyWindow && $0.rootViewController != nil }) else {
            promise.reject("LAB_UNAVAILABLE", "Test read unavailable"); return
        }
        let generation = epoch
        // The explicit Read button is consent; do not require a second alert.
        // The generic request API still rejects Read, and lifecycle guards remain.
        guard self.epoch == generation, self.active() else {
            promise.reject("LAB_CANCELLED", "Read cancelled"); return
        }
        do {
            if password != nil && !production { throw self.failure() }
            var body: [String: Any] = ["operation":"Read","id":id,"receipt":receipt]
            if automatic {
                guard production, password == nil else { throw self.failure() }
                body["automatic"] = true
            }
            if let password { body["password"] = password }
            let data = try JSONSerialization.data(withJSONObject: body)
            let result = try self.execute(String(decoding: data, as: UTF8.self))
            guard self.epoch == generation, self.active() else { throw self.failure() }
            promise.resolve(result)
        } catch { promise.reject("LAB_REJECTED", "Read rejected; state not reset") }
    }
    // Called only after an explicit test-store or global data-deletion confirmation.
    func erase() throws {
        guard active(), !keyBusy else { throw failure() }
        lockKeys()
        if FileManager.default.fileExists(atPath: directory.path) {
            try FileManager.default.removeItem(at: directory)
        }
        let status = SecItemDelete([
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: "vault-key",
            kSecAttrSynchronizable as String: false
        ] as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw failure() }
        if production {
            try NativeVaultOwner.eraseFreshness(service: service)
            try DeviceBindingSecret.erase()
            try NativePinAttempts.erase()
        }
    }
}
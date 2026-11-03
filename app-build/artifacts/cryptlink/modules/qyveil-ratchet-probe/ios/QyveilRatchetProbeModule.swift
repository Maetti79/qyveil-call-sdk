import ExpoModulesCore
import Foundation

public class QyveilRatchetProbeModule: Module {
    private let lab = IsolatedRatchetLab()
    private let messages = IsolatedRatchetLab(production: true)
    private var mediaObserver: NSObjectProtocol?
    public func definition() -> ModuleDefinition {
        Name("QyveilRatchetProbe")
        OnCreate {
            QyveilAppIcon.shared.start()
            self.mediaObserver = NotificationCenter.default.addObserver(forName: Notification.Name("QyveilCompleteMedia"), object: nil, queue: nil) { [weak self] note in
                guard Thread.isMainThread, let self,
                      let id = note.userInfo?["connection"] as? String,
                      let receipt = note.userInfo?["receipt"] as? String,
                      let result = note.userInfo?["result"] as? NSMutableDictionary else { return }
                result["consumed"] = (try? self.messages.completeMedia(id: id, receipt: receipt)) == true
            }
        }
        Function("mediaViewVersion") { 1 }
        // Style only: stores the visual theme name for native screens.
        Function("setStyleTheme") { (name: String) in WalletStyle.setTheme(name) }
        AsyncFunction("syncAppIcon") { (name: String, promise: Promise) in
            QyveilAppIcon.shared.sync(name) { error in
                if error != nil {
                    promise.reject("APP_ICON_CHANGE_FAILED", "The app icon could not be changed.")
                } else {
                    promise.resolve(true)
                }
            }
        }
        Function("labVersion") { 2 }
        Function("ratchetVersion") { 3 }
        Function("pinStorageVersion") { 4 }
        Function("panicPinVersion") { 1 }
        Function("walletSecurityVersion") { 1 }
        Function("walletCustodyVersion") { 3 }
        Function("walletMainnetVersion") { 1 }
        Function("walletPaymentVersion") { 1 }
        Function("walletChatVersion") { 1 }
        AsyncFunction("walletChatScope") { (connection: String?, network: String) in
            try self.messages.setWalletChatScope(connection: connection, network: network)
        }.runOnQueue(.main)
        AsyncFunction("walletChatAuthorize") { (request: String, english: Bool, promise: Promise) in
            self.messages.authorizeNativeChatOffer(request, english: english, promise: promise)
        }.runOnQueue(.main)
        AsyncFunction("walletChatAccept") { (request: String, english: Bool, promise: Promise) in
            self.messages.acceptNativeChatOffer(request, english: english, promise: promise)
        }.runOnQueue(.main)
        AsyncFunction("walletChatPay") { (request: String, english: Bool, promise: Promise) in
            self.messages.payNativeChatRequest(request, english: english, promise: promise)
        }.runOnQueue(.main)
        AsyncFunction("walletChatCancel") { (connection: String, id: String) in
            self.messages.cancelWalletChatOffer(connection: connection, id: id)
        }.runOnQueue(.main)
        AsyncFunction("walletExecutePayment") { (request: String, english: Bool, promise: Promise) in
            self.messages.executeNativeWalletPayment(request, english: english, promise: promise)
        }.runOnQueue(.main)
        AsyncFunction("walletOpenNative") { (mode: String, network: String, english: Bool, promise: Promise) in
            self.messages.openNativeWallet(mode: mode, network: network, english: english, promise: promise)
        }.runOnQueue(.main)
        AsyncFunction("walletReadAccess") { self.messages.walletReadAccess() }.runOnQueue(.main)
        AsyncFunction("walletCancelAuthorization") { self.messages.cancelWalletAuthorization() }.runOnQueue(.main)
        AsyncFunction("walletAuthorizeIntent") { (request: String, pin: String, promise: Promise) in
            self.messages.authorizeWalletIntent(request, pin: pin, promise: promise)
        }.runOnQueue(.main)
        AsyncFunction("panicPinEnabled") { try PanicPIN.record() != nil }.runOnQueue(.main)
        AsyncFunction("panicLogin") { (pin: String, english: Bool, promise: Promise) in
            self.messages.unlockKeys(pin: pin, requireExisting: true, panicLogin: true, english: english, promise: promise)
        }.runOnQueue(.main)
        AsyncFunction("panicPinConfigure") { (pin: String, next: String?, promise: Promise) in
            // PIN changes are serialized by AppLockProvider; proof and envelope
            // updates additionally share NativePinAttempts' native lock.
            do {
                let generation = try self.messages.panicConfigurationEpoch()
                DispatchQueue.global(qos: .userInitiated).async {
                    do {
                        let record = try PanicPIN.prepare(normal: pin, next: next)
                        DispatchQueue.main.async {
                            do { try self.messages.commitPanicConfiguration(record, generation: generation); promise.resolve(nil) }
                            catch { promise.reject("PANIC_CONFIG_REJECTED", "Panic PIN configuration interrupted") }
                        }
                    } catch { promise.reject("PANIC_CONFIG_REJECTED", "Panic PIN configuration rejected") }
                }
            } catch {
                promise.reject("PANIC_CONFIG_REJECTED", "Unlock with the normal PIN first")
            }
        }.runOnQueue(.main)
        AsyncFunction("panicFinish") { try self.messages.finishPanic() }.runOnQueue(.main)
        AsyncFunction("eraseLegacyKeysConfirmed") { (promise: Promise) in
            LegacyKeyErasure.confirm(promise)
        }.runOnQueue(.main)
        AsyncFunction("ratchetPinProtected") { () -> Bool in
            try self.messages.pinProtected()
        }.runOnQueue(.main)
        AsyncFunction("ratchetUnlock") { (pin: String, promise: Promise) in
            self.messages.unlockKeys(pin: pin, promise: promise)
        }.runOnQueue(.main)
        AsyncFunction("ratchetUnlockExisting") { (pin: String, promise: Promise) in
            self.messages.unlockKeys(pin: pin, requireExisting: true, promise: promise)
        }.runOnQueue(.main)
        AsyncFunction("ratchetChangePin") { (pin: String, next: String, promise: Promise) in
            self.messages.unlockKeys(pin: pin, newPin: next, promise: promise)
        }.runOnQueue(.main)
        AsyncFunction("ratchetLock") { self.messages.lockKeys() }.runOnQueue(.main)
        AsyncFunction("ratchetRequest") { (request: String) -> String in
            try self.messages.request(request)
        }.runOnQueue(.main)
        AsyncFunction("ratchetRead") { (id: String, receipt: String, english: Bool, promise: Promise) in
            self.messages.read(id: id, receipt: receipt, english: english, promise: promise)
        }.runOnQueue(.main)
        Function("messageOptionsVersion") { 1 }
        Function("messageProtectionInspectionVersion") { 1 }
        Function("automaticReadingVersion") { 1 }
        AsyncFunction("ratchetReadAutomatic") { (id: String, receipt: String, english: Bool, promise: Promise) in
            self.messages.read(id: id, receipt: receipt, english: english, automatic: true, promise: promise)
        }.runOnQueue(.main)
        AsyncFunction("ratchetReadProtected") { (id: String, receipt: String, english: Bool, password: String, promise: Promise) in
            self.messages.read(id: id, receipt: receipt, english: english, password: password.isEmpty ? nil : password, promise: promise)
        }.runOnQueue(.main)
        AsyncFunction("ratchetCancel") { self.messages.cancel() }.runOnQueue(.main)
        AsyncFunction("ratchetErase") { try self.messages.erase(); try PanicPIN.eraseAll() }.runOnQueue(.main)
        AsyncFunction("labRequest") { (request: String) -> String in
            try self.lab.request(request)
        }.runOnQueue(.main)
        AsyncFunction("labRead") { (id: String, receipt: String, english: Bool, promise: Promise) in
            self.lab.read(id: id, receipt: receipt, english: english, promise: promise)
        }.runOnQueue(.main)
        AsyncFunction("labCancel") { self.lab.cancel() }.runOnQueue(.main)
        AsyncFunction("labErase") { try self.lab.erase() }.runOnQueue(.main)
        OnDestroy {
            if let observer = self.mediaObserver { NotificationCenter.default.removeObserver(observer) }
            DispatchQueue.main.async { self.lab.lockKeys(); self.messages.lockKeys() }
        }
        // No real message/key/path inputs are accepted by this diagnostic API.
        AsyncFunction("runSyntheticCheck") { () throws -> Bool in
            let folder = FileManager.default.temporaryDirectory
                .appendingPathComponent("qyveil-probe-\(UUID().uuidString)")
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            defer { try? FileManager.default.removeItem(at: folder) }
            return try Self.check(folder: folder)
        }
    }

    private static func failed() -> NSError {
        NSError(domain: "QyveilRatchetProbe", code: 1,
                userInfo: [NSLocalizedDescriptionKey: "Native synthetic qualification failed"])
    }
    private static func bundle(_ raw: String) throws -> [String: String] {
        let value = try JSONDecoder().decode([String: String].self, from: Data(raw.utf8))
        guard Set(value.keys) == Set(["identity", "one_time_key"]) else { throw failed() }
        return value
    }
    private static func check(folder: URL) throws -> Bool {
        // Fixed synthetic storage keys; never used by the application vault.
        let alice = try NativeVault.openExistingOrCreate(
            path: folder.appendingPathComponent("alice.sqlite").path, key: Data(repeating: 1, count: 32))
        let bob = try NativeVault.openExistingOrCreate(
            path: folder.appendingPathComponent("bob.sqlite").path, key: Data(repeating: 2, count: 32))
        let a = try bundle(alice.createConnection(id: "test"))
        let b = try bundle(bob.createConnection(id: "test"))
        try alice.pair(id: "test", verifiedPeer: b["identity"]!, oneTimeKey: b["one_time_key"]!)
        try bob.pair(id: "test", verifiedPeer: a["identity"]!, oneTimeKey: nil)
        let text = "{\"v\":2,\"text\":\"synthetic offline test\"}"
        let packet = try alice.prepare(id: "test", operationId: "out", plaintext: text)
        guard packet == (try alice.prepare(id: "test", operationId: "out", plaintext: text)),
              try bob.importPacket(id: "test", receiptId: "in", packet: packet),
              try bob.readAfterNativeGrant(id: "test", receiptId: "in") == text,
              try bob.readAfterNativeGrant(id: "test", receiptId: "in") == text else { throw failed() }
        try bob.deleteLocalMessage(id: "test", receiptId: "in")
        guard try !bob.importPacket(id: "test", receiptId: "again", packet: packet) else { throw failed() }
        return true
    }
}
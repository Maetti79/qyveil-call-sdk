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
    private let walletAuthorization = WalletAuthorization()
    private var walletFlow: WalletOnboardingController?
    private var walletPaymentFlow: WalletPaymentController?
    private var walletChatFlow: WalletChatOfferController?
    private var walletChatScope: (connection: String, network: String)?
    private var walletChatGrants: [String: WalletSeedStore.ChatGrant] = [:]
    private var walletChatAcceptances: [WalletChatOffer] = []
    // Public addresses only, populated by normal login or an approved native flow.
    private var walletPublicViews: [String: String] = [:]
    private var walletViewError: String?
    private var pending: Promise?
    private var directory: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent(production ? "QyveilMessages" : "QyveilIsolatedTests", isDirectory: true)
    }
    init(production: Bool = false) {
        self.production = production
        observer = NotificationCenter.default.addObserver(
            forName: UIApplication.willResignActiveNotification, object: nil, queue: .main
        ) { [weak self] _ in self?.clearWalletChat(); self?.cancel() }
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
            (UserDefaults.standard.object(forKey: "Qyveil.captureProtectionDisabled.v1") as? Bool == true ||
             !UIScreen.screens.contains(where: { $0.isCaptured }))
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
        walletAuthorization.invalidate()
        walletFlow?.cancel("WALLET_CANCELLED")
        walletPaymentFlow?.cancel("WALLET_CANCELLED")
        if !production { owner = nil }
        pending?.reject("LAB_CANCELLED", "Test read cancelled")
        pending = nil
    }
    func lockKeys() {
        clearWalletChat()
        keyEpoch += 1
        walletPublicViews.removeAll()
        walletViewError = nil
        walletAuthorization.lock()
        cancel()
        owner = nil
    }
    func pinProtected() throws -> Bool { try PinMessageStore.protected() }
    // Expensive Argon2id runs off the UI thread. Commit only while the same
    // foreground unlock attempt is valid; backgrounding invalidates the grant.
    func unlockKeys(pin: String, newPin: String? = nil, requireExisting: Bool = false, panicLogin: Bool = false, english: Bool = false, promise: Promise) {
        walletAuthorization.invalidate()
        walletPublicViews.removeAll()
        walletViewError = nil
        guard production, active(), !keyBusy, walletFlow == nil, walletPaymentFlow == nil,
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
                    var usedPanicPIN = false
                    if let record = record {
                        key = try PinMessageStore.open(record, pin: pin, allowPanic: panicLogin, onPanic: { usedPanicPIN = true })
                    } else {
                        key = Data(count: 32)
                        let status = key.withUnsafeMutableBytes {
                            SecRandomCopyBytes(kSecRandomDefault, 32, $0.baseAddress!)
                        }
                        guard status == errSecSuccess else { throw DeviceBindingError.unavailable }
                    }
                    defer { key.resetBytes(in: 0..<key.count) }
                    if let next = newPin {
                        guard !usedPanicPIN, try !PanicPIN.isPending() else { throw self.failure() }
                        try PanicPIN.rejectCollision(next)
                    }
                    let replacement = (record == nil || newPin != nil)
                        ? try PinMessageStore.seal(key, pin: newPin ?? pin, newStore: record == nil) : nil
                    // No wallet is created here. For existing wallets, prepare
                    // encrypted transitions off-main; retain the old PIN until
                    // the corresponding message credential has been committed.
                    let walletStore = WalletSeedStore()
                    let walletChanges: [WalletSeedStore.PINChange]
                    if let next = newPin, let previous = record, let replacement {
                        walletChanges = try walletStore.preparePINChange(
                            previousCredential: previous, nextCredential: replacement,
                            oldPIN: pin, newPIN: next)
                    } else { walletChanges = [] }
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
                    let walletPanic = usedPanicPIN || cleaning
                    var publicViews: [String: String] = [:]
                    var publicViewError: String?
                    if !walletPanic, let record {
                        do {
                            for network in WalletStorageNetwork.allCases {
                                if let key = try walletStore.publicViewAtLogin(network: network, pin: pin, original: record) {
                                    guard let address = WalletPublicAddress.encode(Array(key)) else { throw WalletStoreError.invalid }
                                    publicViews[network.rawValue] = address
                                }
                            }
                        } catch { publicViewError = "WALLET_RECOVERY_UNAVAILABLE" }
                    }
                    let preparedPublicViews = publicViews
                    let preparedViewError = publicViewError
                    DispatchQueue.main.async {
                        defer { self.keyBusy = false }
                        do {
                            guard self.keyEpoch == generation, self.active() else { throw self.failure() }
                            var walletPINReady = true
                            if let replacement = replacement {
                                guard try PinMessageStore.load() == record else { throw self.failure() }
                                // All updated wallets still open with the old
                                // PIN if any later write fails or iOS stops us.
                                try walletStore.commitPINChange(walletChanges)
                                if let record = record { try PinMessageStore.replace(record, with: replacement) }
                                else { try PinMessageStore.create(replacement) }
                                walletPINReady = (try? PinMessageStore.load()) == replacement &&
                                    walletStore.finalizePINChange(walletChanges)
                            }
                            self.owner = candidate
                            // Finishing message cleanup must not promote a
                            // Panic session into a normal wallet session.
                            let walletCredentialCurrent = (try? PinMessageStore.load()) == (replacement ?? record)
                            if walletPINReady && walletCredentialCurrent { self.walletAuthorization.unlock(panic: walletPanic) }
                            else { self.walletAuthorization.lock() }
                            if walletPINReady && walletCredentialCurrent && !walletPanic {
                                self.walletPublicViews = preparedPublicViews
                                self.walletViewError = preparedViewError
                            }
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
    func walletReadAccess() -> Bool {
        production && active() && owner != nil && !keyBusy &&
            walletAuthorization.normalSession && (try? PanicPIN.isPending()) == false
    }
    func cancelWalletAuthorization() {
        clearWalletChat()
        walletAuthorization.invalidate()
        walletFlow?.cancel("WALLET_CANCELLED")
        walletPaymentFlow?.cancel("WALLET_CANCELLED")
    }
    // The native modal remains admitted during its own off-main KDF work, but
    // other PIN operations cannot enter while it exists. Normal-session,
    // capture and lifecycle admission is checked independently of keyBusy.
    private func walletFlowAdmitted() -> Bool {
        production && active() && owner != nil && walletAuthorization.normalSession &&
            walletChatFlow == nil &&
            (try? PanicPIN.isPending()) == false &&
            UserDefaults.standard.object(forKey: "Qyveil.captureProtectionDisabled.v1") as? Bool != true &&
            !UIScreen.screens.contains(where: { $0.isCaptured })
    }
    private func clearWalletChat() {
        walletChatFlow?.cancel("WALLET_CANCELLED")
        for grant in walletChatGrants.values { grant.clear() }
        walletChatGrants.removeAll(); walletChatAcceptances.removeAll()
        walletChatScope = nil
    }
    func setWalletChatScope(connection: String?, network: String) throws {
        if walletChatScope?.connection == connection && walletChatScope?.network == network { return }
        clearWalletChat()
        // Changing conversation/network also cancels any in-progress payment.
        walletPaymentFlow?.cancel("WALLET_CANCELLED")
        guard let connection else { return }
        guard walletReadAccess(), WalletChatOffer.identifier(connection),
              WalletChain(rawValue: network) != nil else { throw WalletStoreError.denied }
        walletChatScope = (connection, network)
    }
    func cancelWalletChatOffer(connection: String, id: String) {
        walletChatGrants.removeValue(forKey: connection + ":" + id)?.clear()
        walletChatFlow?.cancel("WALLET_CANCELLED")
    }
    func authorizeNativeChatOffer(_ raw: String, english: Bool, promise: Promise) {
        guard walletReadAccess(), walletFlowAdmitted(), walletFlow == nil, walletPaymentFlow == nil else {
            promise.reject("WALLET_REJECTED", "Offer unavailable"); return
        }
        do {
            let (connection, offer) = try WalletChatOffer.decode(raw)
            guard offer.kind == "offer", walletChatScope?.connection == connection,
                  walletChatScope?.network == offer.network.rawValue,
                  walletPublicViews[offer.network.rawValue] == offer.source,
                  walletChatGrants.count < 8, let record = try PinMessageStore.load() else { throw WalletStoreError.denied }
            let scenes = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene })
                .filter({ $0.activationState == .foregroundActive })
            guard scenes.count == 1, let root = scenes.first?.windows.first(where: { $0.isKeyWindow })?.rootViewController else {
                throw WalletStoreError.denied
            }
            var presenter = root
            while let next = presenter.presentedViewController { presenter = next }
            guard !(presenter is UIAlertController), !presenter.isBeingPresented, !presenter.isBeingDismissed,
                  presenter.viewIfLoaded?.window != nil else { throw WalletStoreError.denied }
            let key = connection + ":" + offer.id
            walletChatGrants.removeValue(forKey: key)?.clear()
            let flow = WalletChatOfferController(offer: offer, english: english)
            let generation = keyEpoch
            walletChatFlow = flow
            flow.admitted = { [weak self, weak flow] in
                guard let self, let flow else { return false }
                return self.walletChatFlow === flow && self.keyEpoch == generation &&
                    self.production && self.active() && self.walletAuthorization.normalSession &&
                    self.walletChatScope?.connection == connection && self.walletChatScope?.network == offer.network.rawValue &&
                    (try? PinMessageStore.load()) == record &&
                    UserDefaults.standard.object(forKey: "Qyveil.captureProtectionDisabled.v1") as? Bool != true &&
                    !UIScreen.screens.contains(where: { $0.isCaptured })
            }
            flow.finished = { [weak self, weak flow] code in
                guard let self, let flow, self.walletChatFlow === flow else { return }
                self.walletChatFlow = nil
                if let code { self.walletChatGrants.removeValue(forKey: key)?.clear(); promise.reject(code, "Offer ended") }
                else if self.walletReadAccess(), self.walletChatGrants[key] != nil { promise.resolve(true) }
                else { promise.reject("WALLET_CANCELLED", "Offer ended") }
            }
            flow.approve = { [weak self, weak flow] pin, complete in
                guard let self, let flow, flow.protected, !self.keyBusy else { complete("WALLET_CANCELLED"); return }
                self.keyBusy = true
                DispatchQueue.global(qos: .userInitiated).async {
                    let result = Result { try WalletSeedStore().prepareChatGrant(offer, pin: pin, original: record) }
                    DispatchQueue.main.async {
                        self.keyBusy = false
                        guard flow.protected else {
                            if case .success(let grant) = result { grant.clear() }
                            complete("WALLET_CANCELLED"); return
                        }
                        do {
                            let grant = try result.get()
                            self.walletChatGrants[key] = grant
                            DispatchQueue.main.asyncAfter(deadline: .now() + 300) { [weak self, weak grant] in
                                grant?.clear()
                                if let self, let grant, self.walletChatGrants[key] === grant { self.walletChatGrants.removeValue(forKey: key) }
                            }
                            complete(nil)
                        } catch { complete("WALLET_REJECTED") }
                    }
                }
            }
            presenter.present(flow, animated: true)
        } catch { promise.reject("WALLET_REJECTED", "Offer unavailable") }
    }
    func acceptNativeChatOffer(_ raw: String, english: Bool, promise: Promise) {
        do {
            let (connection, acceptance) = try WalletChatOffer.decode(raw)
            let key = connection + ":" + acceptance.id
            guard walletChatScope?.connection == connection, walletChatScope?.network == acceptance.network.rawValue,
                  walletChatAcceptances.contains(acceptance) else { throw WalletStoreError.denied }
            if walletChatGrants[key] == nil {
                // A completed or uncertain request can be viewed/reconciled
                // after restart, but this branch can NEVER create a new payment.
                let request = try acceptance.paymentRequest()
                guard try WalletChatResultStore.load(request, id: acceptance.id) != nil else { throw WalletStoreError.denied }
                let data = try JSONSerialization.data(withJSONObject: [
                    "action": "payment", "network": acceptance.network.rawValue, "source": acceptance.source,
                    "destination": acceptance.destination, "asset": acceptance.asset, "amount": acceptance.amount,
                    "memo": ["type": "text", "value": acceptance.memo], "activate": false
                ] as [String: Any])
                executeNativeWalletPayment(String(decoding: data, as: UTF8.self), english: english, promise: promise,
                    chatRequestID: acceptance.id)
                return
            }
            guard let grant = walletChatGrants[key], grant.offer.matches(acceptance) else { throw WalletStoreError.denied }
            // Consume BEFORE any asynchronous work. A remount/replay cannot pay twice.
            walletChatGrants.removeValue(forKey: key)
            walletChatAcceptances.removeAll(where: { $0 == acceptance })
            let data = try JSONSerialization.data(withJSONObject: [
                "action": "payment", "network": acceptance.network.rawValue, "source": acceptance.source,
                "destination": acceptance.destination, "asset": acceptance.asset, "amount": acceptance.amount,
                "memo": ["type": "text", "value": acceptance.memo], "activate": false
            ] as [String: Any])
            executeNativeWalletPayment(String(decoding: data, as: UTF8.self), english: english, promise: promise,
                chatGrant: grant, chatAcceptance: acceptance)
        } catch { promise.reject("WALLET_REJECTED", "Offer unavailable or already used") }
    }
    func payNativeChatRequest(_ raw: String, english: Bool, promise: Promise) {
        do {
            guard raw.utf8.count <= 2048, let data = raw.data(using: .utf8),
                  let outer = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  Set(outer.keys) == Set(["connection", "payment"]),
                  let connection = outer["connection"] as? String, WalletChatOffer.identifier(connection),
                  let p = outer["payment"] as? [String: Any],
                  Set(p.keys) == Set(["domain", "kind", "id", "network", "destination", "asset", "amount"]),
                  p["domain"] as? String == "qyveil-stellar-payment-v1", p["kind"] as? String == "request",
                  let id = p["id"] as? String, WalletChatOffer.identifier(id),
                  let network = p["network"] as? String, let source = walletPublicViews[network],
                  walletChatScope?.connection == connection, walletChatScope?.network == network,
                  let destination = p["destination"] as? String, let asset = p["asset"] as? String,
                  let amount = p["amount"] as? String else { throw WalletStoreError.denied }
            let fields: [String: Any] = ["action": "payment", "network": network, "source": source,
                "destination": destination, "asset": asset, "amount": amount,
                "memo": ["type": "text", "value": "QV:" + String(id.prefix(20))], "activate": false]
            let intent = try JSONSerialization.data(withJSONObject: fields)
            executeNativeWalletPayment(String(decoding: intent, as: UTF8.self), english: english, promise: promise, chatRequestID: id)
        } catch { promise.reject("WALLET_REJECTED", "Payment request unavailable") }
    }
    private func walletWork<T>(_ flow: WalletOnboardingController, record: Data,
                               operation: @escaping () throws -> T,
                               completion: @escaping (T?, String?) -> Void) {
        guard walletFlow === flow, walletFlowAdmitted(), !keyBusy else {
            completion(nil, "WALLET_REJECTED"); return
        }
        keyBusy = true
        let generation = keyEpoch
        let started = ProcessInfo.processInfo.systemUptime
        DispatchQueue.global(qos: .userInitiated).async {
            let result = Result { try operation() }
            DispatchQueue.main.async {
                self.keyBusy = false
                let now = ProcessInfo.processInfo.systemUptime
                guard self.walletFlow === flow, self.keyEpoch == generation, self.walletFlowAdmitted(),
                      flow.protected, (try? PinMessageStore.load()) == record,
                      now >= started, now - started < 30 else {
                    completion(nil, "WALLET_CANCELLED"); return
                }
                switch result {
                case .success(let value): completion(value, nil)
                case .failure(let error):
                    let code: String
                    switch error as? WalletStoreError {
                    case .exists: code = "WALLET_EXISTS"
                    case .recoveryMismatch: code = "WALLET_RECOVERY_MISMATCH"
                    case .recoveryUnavailable: code = "WALLET_RECOVERY_UNAVAILABLE"
                    default: code = "WALLET_REJECTED"
                    }
                    completion(nil, code)
                }
            }
        }
    }
    private func approveNativeWallet(_ intent: WalletAuthorizationIntent) throws {
        let now = ProcessInfo.processInfo.systemUptime
        guard walletFlowAdmitted(),
              let ticket = walletAuthorization.begin(intent, now: now),
              walletAuthorization.approveAfterNormalPIN(ticket, now: now)
        else { throw WalletStoreError.denied }
    }
    // Only public G-addresses leave this API. Generation, normal-PIN input,
    // recovery words and backup confirmation all belong to the native modal.
    func openNativeWallet(mode: String, network: String, english: Bool, promise: Promise) {
        guard let storageNetwork = WalletStorageNetwork(rawValue: network),
              let mode = WalletOnboardingController.Mode(rawValue: mode),
              walletReadAccess(), walletFlow == nil, walletPaymentFlow == nil else {
            promise.reject("WALLET_REJECTED", "Wallet action unavailable"); return
        }
        // Viewing public account data uses the existing app-login session.
        // It must never open a fresh PIN dialog or decrypt a seed on this path.
        if mode == .address {
            guard let address = walletPublicViews[network] else {
                promise.reject(walletViewError ?? "WALLET_NOT_FOUND", "Wallet view unavailable"); return
            }
            promise.resolve(address); return
        }
        guard walletFlowAdmitted() else {
            promise.reject("WALLET_CAPTURE_REQUIRED", "Enable screen protection"); return
        }
        do {
            let scenes = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene })
                .filter({ $0.activationState == .foregroundActive })
            guard let record = try PinMessageStore.load(),
                  scenes.count == 1, let scene = scenes.first,
                  let root = scene.windows.first(where: { $0.isKeyWindow })?.rootViewController
            else { throw WalletStoreError.denied }
            var presenter = root
            while let next = presenter.presentedViewController { presenter = next }
            guard !(presenter is UIAlertController), !presenter.isBeingPresented, !presenter.isBeingDismissed,
                  presenter.viewIfLoaded?.window != nil else { throw WalletStoreError.denied }
            let store = WalletSeedStore()
            let exists = try KeychainWalletRecordStorage().load(storageNetwork) != nil
            if mode == .create && exists {
                promise.reject("WALLET_EXISTS", "Wallet already exists"); return
            }
            if mode != .create && mode != .restore && !exists {
                promise.reject("WALLET_NOT_FOUND", "No saved wallet"); return
            }
            let generation = keyEpoch
            let flow = WalletOnboardingController(mode: mode, network: storageNetwork, english: english)
            walletFlow = flow
            flow.admitted = { [weak self, weak flow] in
                guard let self, let flow else { return false }
                return self.walletFlow === flow && self.keyEpoch == generation && self.walletFlowAdmitted()
            }
            flow.finished = { [weak self, weak flow] address, code in
                guard let self, let flow, self.walletFlow === flow else { return }
                self.walletFlow = nil; self.walletAuthorization.invalidate()
                if let address, code == nil, self.walletFlowAdmitted(), self.keyEpoch == generation {
                    if mode == .delete { self.walletPublicViews.removeValue(forKey: network) }
                    else { self.walletPublicViews[network] = address }
                    self.walletViewError = nil
                    promise.resolve(address)
                } else { promise.reject(code ?? "WALLET_CANCELLED", "Wallet action ended without disclosure") }
            }
            flow.generate = { [weak self, weak flow] pin, complete in
                guard let self, let flow else { complete(nil, "WALLET_CANCELLED"); return }
                self.walletWork(flow, record: record, operation: {
                    var proof = try PinMessageStore.open(record, pin: pin)
                    defer { proof.resetBytes(in: 0..<proof.count) }
                    return try WalletRecovery.generate(words: WalletRecovery.bundledDictionary())
                }, completion: complete)
            }
            flow.save = { [weak self, weak flow] material, pin, complete in
                guard let self, let flow, flow.mayCommitCreation else { complete(nil, "WALLET_CANCELLED"); return }
                self.walletWork(flow, record: record, operation: {
                    try store.prepareCreation(seed: material.seed,
                        recoveryPhrase: material.words.joined(separator: " "), network: storageNetwork,
                        restoring: false, pin: pin, original: record)
                }) { plan, code in
                    guard let plan else { complete(nil, code); return }
                    do {
                        try self.approveNativeWallet(plan.intent)
                        try store.commitCreation(plan, authorization: self.walletAuthorization,
                            now: { ProcessInfo.processInfo.systemUptime },
                            allowed: { self.walletFlow === flow && self.walletFlowAdmitted() && flow.mayCommitCreation },
                            credential: {
                                guard let current = try PinMessageStore.load() else { throw WalletStoreError.denied }
                                return current
                            })
                        guard let address = WalletPublicAddress.encode(Array(plan.publicKey)) else { throw WalletStoreError.invalid }
                        complete(address, nil)
                    } catch { complete(nil, "WALLET_REJECTED") }
                }
            }
            flow.open = { [weak self, weak flow] pin, complete in
                guard let self, let flow else { complete(nil, nil, "WALLET_CANCELLED"); return }
                if mode == .delete {
                    guard flow.mayCommitDeletion else { complete(nil, nil, "WALLET_REJECTED"); return }
                    self.walletWork(flow, record: record, operation: {
                        try store.prepareDeletion(network: storageNetwork, pin: pin, original: record)
                    }) { plan, code in
                        guard let plan else { complete(nil, nil, code); return }
                        do {
                            guard let address = WalletPublicAddress.encode(Array(plan.publicKey)) else { throw WalletStoreError.invalid }
                            try self.approveNativeWallet(plan.intent)
                            try store.commitDeletion(plan, authorization: self.walletAuthorization,
                                now: { ProcessInfo.processInfo.systemUptime },
                                allowed: { self.walletFlow === flow && self.walletFlowAdmitted() && flow.mayCommitDeletion },
                                credential: {
                                    guard let current = try PinMessageStore.load() else { throw WalletStoreError.denied }
                                    return current
                                })
                            self.walletPublicViews.removeValue(forKey: network)
                            complete(address, nil, nil)
                        } catch { complete(nil, nil, "WALLET_REJECTED") }
                    }
                    return
                }
                self.walletWork(flow, record: record, operation: {
                    try store.prepareDisclosure(network: storageNetwork, pin: pin, original: record, backup: mode == .backup)
                }) { plan, code in
                    guard var plan else { complete(nil, nil, code); return }
                    defer { plan.clear() }
                    do {
                        try self.approveNativeWallet(plan.intent)
                        try store.commitDisclosure(plan, authorization: self.walletAuthorization,
                            now: { ProcessInfo.processInfo.systemUptime },
                            allowed: { self.walletFlow === flow && self.walletFlowAdmitted() && flow.protected },
                            credential: {
                                guard let current = try PinMessageStore.load() else { throw WalletStoreError.denied }
                                return current
                            }) { key, phrase in
                                guard let address = WalletPublicAddress.encode(Array(key)) else { throw WalletStoreError.invalid }
                                complete(address, phrase?.split(separator: " ").map(String.init), nil)
                            }
                    } catch { complete(nil, nil, "WALLET_REJECTED") }
                }
            }
            flow.restore = { [weak self, weak flow] phrase, pin, complete in
                guard let self, let flow, flow.mayCommitRestore else { complete(nil, "WALLET_CANCELLED"); return }
                self.walletWork(flow, record: record, operation: {
                    try store.prepareRestoration(phrase: phrase, network: storageNetwork, pin: pin, original: record)
                }) { plan, code in
                    guard let plan else { complete(nil, code); return }
                    do {
                        try self.approveNativeWallet(plan.intent)
                        try store.commitRestoration(plan, authorization: self.walletAuthorization,
                            now: { ProcessInfo.processInfo.systemUptime },
                            allowed: { self.walletFlow === flow && self.walletFlowAdmitted() && flow.mayCommitRestore },
                            credential: {
                                guard let current = try PinMessageStore.load() else { throw WalletStoreError.denied }
                                return current
                            })
                        guard let address = WalletPublicAddress.encode(Array(plan.publicKey)) else { throw WalletStoreError.invalid }
                        complete(address, nil)
                    } catch { complete(nil, "WALLET_REJECTED") }
                }
            }
            presenter.present(flow, animated: true)
        } catch { promise.reject("WALLET_REJECTED", "Wallet action unavailable; nothing reset") }
    }
    private func walletSensitiveAccess() -> Bool {
        walletReadAccess() &&
            UserDefaults.standard.object(forKey: "Qyveil.captureProtectionDisabled.v1") as? Bool != true &&
            !UIScreen.screens.contains(where: { $0.isCaptured })
    }
    // The only payment bridge accepts a bounded public intent. The modal reads
    // Horizon itself, reconstructs XDR and asks for a fresh PIN entirely natively.
    func executeNativeWalletPayment(_ raw: String, english: Bool, promise: Promise,
                                    chatGrant: WalletSeedStore.ChatGrant? = nil, chatAcceptance: WalletChatOffer? = nil,
                                    chatRequestID: String? = nil) {
        guard walletReadAccess(), walletFlowAdmitted(), walletFlow == nil, walletPaymentFlow == nil else {
            chatGrant?.clear()
            promise.reject("WALLET_REJECTED", "Wallet payment unavailable"); return
        }
        do {
            let request = try WalletPaymentRequest(raw)
            guard walletPublicViews[request.network.rawValue] == request.source,
                  let record = try PinMessageStore.load() else { throw WalletStoreError.denied }
            let scenes = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene })
                .filter({ $0.activationState == .foregroundActive })
            guard scenes.count == 1, let scene = scenes.first,
                  let root = scene.windows.first(where: { $0.isKeyWindow })?.rootViewController else { throw WalletStoreError.denied }
            var presenter = root
            while let next = presenter.presentedViewController { presenter = next }
            guard !(presenter is UIAlertController), !presenter.isBeingPresented, !presenter.isBeingDismissed,
                  presenter.viewIfLoaded?.window != nil else { throw WalletStoreError.denied }
            let flow = WalletPaymentController(request: request, english: english)
            flow.chatID = chatAcceptance?.id ?? chatRequestID
            if let acceptance = chatAcceptance {
                flow.offerExpiry = UInt64(acceptance.expiresAt)
                flow.autoApproved = true
            }
            let generation = keyEpoch
            walletPaymentFlow = flow
            flow.admitted = { [weak self, weak flow] in
                guard let self, let flow else { return false }
                return self.walletPaymentFlow === flow && self.keyEpoch == generation && self.walletFlowAdmitted() &&
                    (try? PinMessageStore.load()) == record
            }
            flow.finished = { [weak self, weak flow] result, code in
                guard let self, let flow, self.walletPaymentFlow === flow else { return }
                self.walletPaymentFlow = nil; self.walletAuthorization.invalidate()
                chatGrant?.clear()
                if let result, code == nil, self.walletReadAccess(), self.keyEpoch == generation {
                    promise.resolve(result)
                } else { promise.reject(code ?? "WALLET_CANCELLED", "Wallet payment ended") }
            }
            flow.sign = { [weak self, weak flow] transaction, pin, complete in
                guard let self, let flow, flow.protected, flow.admitted?() == true, !self.keyBusy else {
                    complete(nil, "WALLET_CANCELLED"); return
                }
                self.keyBusy = true
                let store = WalletSeedStore()
                DispatchQueue.global(qos: .userInitiated).async {
                    let result = Result {
                        if let grant = chatGrant {
                            defer { grant.clear() }
                            guard transaction.destination == chatAcceptance?.destination else { throw WalletStoreError.denied }
                            return try store.prepareChatSigning(grant, transaction: transaction, original: record)
                        }
                        return try store.prepareSigning(transaction, pin: pin, original: record)
                    }
                    DispatchQueue.main.async {
                        self.keyBusy = false
                        guard flow.protected, flow.admitted?() == true else {
                            if case .success(var plan) = result { plan.clear() }
                            complete(nil, "WALLET_CANCELLED"); return
                        }
                        do {
                            var plan = try result.get()
                            defer { plan.clear() }
                            try self.approveNativeWallet(plan.intent)
                            let signed = try store.commitSigning(plan, authorization: self.walletAuthorization,
                                now: { ProcessInfo.processInfo.systemUptime },
                                allowed: { flow.protected && flow.admitted?() == true },
                                credential: {
                                    guard let current = try PinMessageStore.load() else { throw WalletStoreError.denied }
                                    return current
                                })
                            complete(signed, nil)
                        } catch { complete(nil, "WALLET_REJECTED") }
                    }
                }
            }
            presenter.present(flow, animated: true)
        } catch { chatGrant?.clear(); promise.reject("WALLET_REJECTED", "Wallet payment unavailable") }
    }
    // Only verifies a normal PIN and records an exact, short-lived intent.
    // This does not create a wallet, sign bytes or submit a transaction.
    // No JavaScript API can consume the approval or retrieve the vault key.
    func authorizeWalletIntent(_ request: String, pin: String, promise: Promise) {
        guard walletSensitiveAccess(), walletFlow == nil, walletPaymentFlow == nil, request.utf8.count <= 1024,
              pin.count == 8, pin.allSatisfy({ $0.isASCII && $0.isNumber }),
              let data = request.data(using: .utf8),
              let fields = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              Set(fields.keys) == Set(["purpose", "network", "digest"]),
              let purpose = fields["purpose"] as? String,
              let network = fields["network"] as? String,
              let digest = fields["digest"] as? String,
              let intent = WalletAuthorizationIntent(purpose: purpose, network: network, digest: digest),
              let ticket = walletAuthorization.begin(intent, now: ProcessInfo.processInfo.systemUptime)
        else {
            walletAuthorization.invalidate()
            promise.reject("WALLET_REJECTED", "Wallet authorization unavailable")
            return
        }
        keyBusy = true
        let generation = keyEpoch
        do {
            guard let record = try PinMessageStore.load() else { throw failure() }
            DispatchQueue.global(qos: .userInitiated).async {
                do {
                    // No Panic fallback here, and the existing global native
                    // attempt limiter remains in force. Nothing is exported.
                    var key = try PinMessageStore.open(record, pin: pin)
                    key.resetBytes(in: 0..<key.count)
                    DispatchQueue.main.async {
                        self.keyBusy = false
                        guard self.keyEpoch == generation, self.walletSensitiveAccess(),
                              (try? PinMessageStore.load()) == record,
                              self.walletAuthorization.approveAfterNormalPIN(ticket, now: ProcessInfo.processInfo.systemUptime)
                        else {
                            self.walletAuthorization.invalidate()
                            promise.reject("WALLET_REJECTED", "Wallet authorization interrupted")
                            return
                        }
                        promise.resolve(true)
                    }
                } catch {
                    DispatchQueue.main.async {
                        self.keyBusy = false
                        self.walletAuthorization.invalidate()
                        promise.reject("WALLET_REJECTED", "Wallet authorization rejected")
                    }
                }
            }
        } catch {
            keyBusy = false
            walletAuthorization.invalidate()
            promise.reject("WALLET_REJECTED", "Wallet authorization unavailable")
        }
    }
    func panicConfigurationEpoch() throws -> Int {
        guard active(), !keyBusy, walletFlow == nil, owner != nil else { throw failure() }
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
        if !automatic {
            // Reading another message is not a wallet lifecycle event. In
            // timer-off mode concurrent readers must not cancel an already
            // approved payment while its native confirmation is visible.
            if production {
                epoch += 1
                pending?.reject("LAB_CANCELLED", "Read replaced")
                pending = nil
            } else { cancel() }
        }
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
            if production, UserDefaults.standard.object(forKey: "Qyveil.captureProtectionDisabled.v1") as? Bool == true {
                // Inspect the core's authenticated, stored policy before Read can
                // expose plaintext, check a password or consume a one-time item.
                let inspection = try JSONSerialization.data(withJSONObject: ["operation":"Inspect","id":id,"receipt":receipt])
                let inspected = try self.execute(String(decoding: inspection, as: UTF8.self))
                guard let policy = try JSONSerialization.jsonObject(with: Data(inspected.utf8)) as? [String: Any],
                      policy["protection_version"] as? Int == 1,
                      policy["one_time"] as? Bool == false,
                      policy["password_protected"] as? Bool == false,
                      policy["tap_required"] as? Bool == false else {
                    promise.reject("SCREEN_CAPTURE_PROTECTION_REQUIRED", "SCREEN_CAPTURE_PROTECTION_REQUIRED")
                    return
                }
            }
            var body: [String: Any] = ["operation":"Read","id":id,"receipt":receipt]
            if automatic {
                guard production, password == nil else { throw self.failure() }
                body["automatic"] = true
            }
            if let password { body["password"] = password }
            let data = try JSONSerialization.data(withJSONObject: body)
            let result = try self.execute(String(decoding: data, as: UTF8.self))
            guard self.epoch == generation, self.active() else { throw self.failure() }
            // Only authenticated INCOMING receipts (SHA-384 IDs, not the
            // 32-character outgoing archive IDs) can release an offer.
            if production, receipt.count == 96, walletChatScope?.connection == id,
               let payload = (try? JSONSerialization.jsonObject(with: Data(result.utf8))) as? [String: Any],
               payload["one_time"] as? Bool != true, let text = payload["text"] as? String, text.utf8.count <= 700,
               let fields = (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any],
               let acceptance = try? WalletChatOffer(fields: fields), acceptance.kind == "accept",
               walletChatScope?.network == acceptance.network.rawValue {
                if !walletChatAcceptances.contains(acceptance) { walletChatAcceptances.append(acceptance) }
                if walletChatAcceptances.count > 32 { walletChatAcceptances.removeFirst() }
            }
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
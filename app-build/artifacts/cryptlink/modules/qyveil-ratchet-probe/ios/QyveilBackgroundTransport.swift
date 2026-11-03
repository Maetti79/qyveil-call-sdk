import ExpoModulesCore
import Foundation
import UIKit
import UserNotifications

struct BackgroundTransportSettings: Codable {
    var enabled = false
    var token: String?
    var origins: [String] = []
    var syncedToken: String?
    var registrationFailed = false
    var voipToken: String?
    var callAudio: Bool?
    var callVideo: Bool?
    var syncedCalls: String?
    var callSignature: String { "\(voipToken ?? ""):\(callAudio == true):\(callVideo == true)" }
    static func load() throws -> Self {
        guard let data = try TransportCredentialOwner.shared.loadBackground() else { return Self() }
        let result = try JSONDecoder().decode(Self.self, from: data)
        guard result.origins.count <= 8,
              result.token == nil || TransportWire.matches(result.token!, "^[a-f0-9]{64,200}$"),
              result.voipToken == nil || TransportWire.matches(result.voipToken!, "^[a-f0-9]{64,200}$") else { throw TransportFailure.invalid }
        return result
    }
    func save() throws { try TransportCredentialOwner.shared.saveBackground(JSONEncoder().encode(self)) }
}

/// One bounded native window for all wakeups. Push contains no ciphertext and
/// is just a hint to query authenticated pending sessions. Never starts React.
@MainActor
final class NativeBackgroundTransport {
    static let shared = NativeBackgroundTransport()
    private var generation: UInt64 = 0
    private var work: Task<Void, Never>?
    private var registration: Task<Void, Never>?
    private var registrationDirty = false
    private var deadline: Task<Void, Never>?
    private var peers: [NativeTransportPeer] = []
    private var networks: [NativeTransportNetwork] = []
    private var completions: [(UIBackgroundFetchResult) -> Void] = []
    private var backgroundID: UIBackgroundTaskIdentifier = .invalid
    private var committed = false
    private var failed = false
    private var lastStatus = "idle"
    private var window: UUID?
    private var windowDeadline = 0.0

    func invalidate() {
        generation &+= 1
        finish()
    }
    func eraseIdentity() async throws {
        try NativeScheduledSender.shared.erase()
        invalidate()
        UIApplication.shared.unregisterForRemoteNotifications()
        var settings = try BackgroundTransportSettings.load()
        settings.enabled = false; settings.syncedToken = nil
        // A late APNs callback now sees a durable opt-out, even while revocation
        // is attempted. If this write fails, preserve the identity and fail.
        try settings.save()
        publishCallConsent(false)
        let origins = settings.origins
        let mine = generation
        var revokers: [NativeTransportNetwork] = []
        for origin in origins {
            if let api = try? NativeTransportNetwork(origin: origin) { revokers.append(api) }
        }
        let deadline = Task {
            try? await Task.sleep(nanoseconds: 6_000_000_000)
            if !Task.isCancelled { revokers.forEach { $0.stop() } }
        }
        // Revoke is best-effort online. Local erasure must work offline and
        // makes every old callback fail the identity and consent checks.
        await withTaskGroup(of: Void.self) { group in
            for api in revokers {
                group.addTask { @MainActor in
                    _ = try? await api.request("/devices/revoke")
                    api.stop()
                }
            }
        }
        deadline.cancel(); revokers.forEach { $0.stop() }
        guard mine == generation else { throw TransportFailure.stopped }
        // Stop the serialized subscription writer BEFORE deleting its key.
        // It cannot sign another request after identity erasure.
        registrationDirty = false
        registration?.cancel()
        networks.forEach { $0.stop() }; networks.removeAll()
        try TransportCredentialOwner.shared.erase()
    }
    private func finish() {
        window = nil
        work?.cancel(); work = nil
        deadline?.cancel(); deadline = nil
        peers.forEach { $0.close() }; peers.removeAll()
        networks.forEach { $0.stop() }; networks.removeAll()
        let callbacks = completions; completions.removeAll()
        let result: UIBackgroundFetchResult = committed ? .newData : (failed ? .failed : .noData)
        committed = false; failed = false
        if backgroundID != .invalid {
            UIApplication.shared.endBackgroundTask(backgroundID); backgroundID = .invalid
        }
        // Drain exactly once, also on supersession, reset and OS expiration.
        callbacks.forEach { $0(result) }
    }
    func tokenRegistered(_ bytes: Data) {
        do {
            var settings = try BackgroundTransportSettings.load()
            guard settings.enabled else { return } // late callback after erase/opt-out
            let token = bytes.map { String(format: "%02x", $0) }.joined()
            guard TransportWire.matches(token, "^[a-f0-9]{64,200}$") else { throw TransportFailure.invalid }
            settings.token = token; settings.registrationFailed = false
            try settings.save()
            refreshRegistration()
        } catch { lastStatus = "registration-error" }
    }
    func registrationFailed() {
        lastStatus = "registration-error"
        do {
            var settings = try BackgroundTransportSettings.load()
            // Never remove a newer token following a delayed registration failure.
            guard settings.enabled else { return }
            settings.registrationFailed = true; try settings.save()
        } catch { /* No credentials are replaced on protected-data failure. */ }
    }
    func setEnabled(_ enabled: Bool) throws {
        invalidate()
        var settings = try BackgroundTransportSettings.load()
        if enabled {
            let contacts = try NativeTransportState.load().contacts.values.filter { $0.enabled }
            guard !contacts.isEmpty else { throw TransportFailure.unavailable }
            for c in contacts { try c.validateRegistration() }
            guard apnsEnvironment() != nil else { throw TransportFailure.unavailable }
        }
        settings.enabled = enabled; settings.syncedToken = nil
        // Opt-out is durable BEFORE any network operation. Origins remain as
        // revocation tombstones until the server confirms disabled subscription.
        try settings.save()
        publishCallConsent(enabled)
        if enabled { UIApplication.shared.registerForRemoteNotifications() }
        else { UIApplication.shared.unregisterForRemoteNotifications() }
        refreshRegistration()
    }
    private func notificationPermission() async -> String {
        let settings = await UNUserNotificationCenter.current().notificationSettings()
        switch settings.authorizationStatus {
        case .notDetermined: return "notDetermined"
        case .denied: return "denied"
        case .authorized: return "authorized"
        case .provisional: return "provisional"
        case .ephemeral: return "ephemeral"
        @unknown default: return "unknown"
        }
    }
    func requestNotificationPermission() async throws -> String {
        let center = UNUserNotificationCenter.current()
        if await notificationPermission() == "notDetermined" {
            _ = try await center.requestAuthorization(options: [.alert, .sound])
        }
        return await notificationPermission()
    }
    func setEnabledWithPermission(_ enabled: Bool) async throws {
        let mine = generation
        if enabled {
            let permission = try await requestNotificationPermission()
            guard ["authorized", "provisional", "ephemeral"].contains(permission),
                  mine == generation else { throw TransportFailure.unavailable }
        }
        try setEnabled(enabled)
    }
    func testNotification() async throws {
        let permission = await notificationPermission()
        guard ["authorized", "provisional", "ephemeral"].contains(permission) else { throw TransportFailure.unavailable }
        let content = UNMutableNotificationContent()
        content.title = "Qyveil"
        content.body = NSString.localizedUserNotificationString(forKey: "QYVEIL_PUSH_LOCAL_TEST", arguments: nil)
        // Clearly marked local test; no fake message, receipt or delivery claim.
        content.sound = .default
        let request = UNNotificationRequest(identifier: "qyveil-local-notification-test", content: content,
            trigger: UNTimeIntervalNotificationTrigger(timeInterval: 3, repeats: false))
        try await UNUserNotificationCenter.current().add(request)
    }
    func testRemoteNotification() async throws -> [String: Any] {
        let mine = generation
        let settings = try BackgroundTransportSettings.load()
        guard settings.enabled, settings.token != nil, settings.syncedToken == settings.token,
              !settings.registrationFailed,
              ["authorized", "provisional", "ephemeral"].contains(await notificationPermission()),
              mine == generation,
              let origin = settings.origins.sorted().first else { throw TransportFailure.unavailable }
        let api = try NativeTransportNetwork(origin: origin)
        networks.append(api)
        defer { api.stop(); networks.removeAll { $0 === api } }
        let response = try await api.request("/devices/push-test")
        guard mine == generation, let accepted = response["providerAccepted"] as? Bool,
              response["deliveryConfirmed"] as? Bool == false else { throw TransportFailure.invalid }
        return ["providerAccepted": accepted, "deliveryConfirmed": false]
    }
    func retryRegistration() throws {
        var settings = try BackgroundTransportSettings.load()
        guard settings.enabled else { throw TransportFailure.unavailable }
        settings.syncedToken = nil
        try settings.save()
        UIApplication.shared.registerForRemoteNotifications()
        lastStatus = "registering"
        refreshRegistration()
    }
    func status() async -> [String: Any] {
        let permission = await notificationPermission()
        do {
            let settings = try BackgroundTransportSettings.load()
            let apnsRegistered = settings.enabled && settings.token != nil && !settings.registrationFailed
            let serverRegistered = settings.enabled && settings.token != nil && settings.syncedToken == settings.token
            let callsRegistered = serverRegistered && settings.voipToken != nil && settings.syncedCalls == settings.callSignature
            let canRegister = (try? NativeTransportState.load().contacts.values.contains { $0.enabled }) == true
            return ["available": apnsEnvironment() != nil, "enabled": settings.enabled,
                    "registered": settings.enabled && settings.token != nil && settings.syncedToken == settings.token && !settings.registrationFailed,
                    "revocationPending": !settings.enabled && !settings.origins.isEmpty,
                    "state": lastStatus, "notificationPermission": permission, "notificationFeatures": true, "automaticSetup": true,
                    "apnsRegistered": apnsRegistered, "serverRegistered": serverRegistered, "canRegister": canRegister,
                    "callsRegistered": callsRegistered]
        } catch {
            return ["available": false, "enabled": false, "registered": false,
                    "revocationPending": true, "state": "storage-unavailable",
                    "notificationPermission": permission, "notificationFeatures": true, "automaticSetup": true,
                    "apnsRegistered": false, "serverRegistered": false, "canRegister": false]
        }
    }
    private func apnsEnvironment() -> String? {
        // Explicit native build configuration, never website-host inference.
        // Verify it against the signed aps-environment during build acceptance.
        guard let value = Bundle.main.object(forInfoDictionaryKey: "QyveilAPNsEnvironment") as? String else { return nil }
        if value == "sandbox" { return "sandbox" }
        if value == "production" { return "production" }
        return nil
    }
    func resume() {
        // This also retries durable opt-out tombstones, but never creates a key.
        do {
            guard UIApplication.shared.applicationState == .active else { return }
            let enabled = try BackgroundTransportSettings.load().enabled
            publishCallConsent(enabled)
            if enabled {
                UIApplication.shared.registerForRemoteNotifications()
            }
            refreshRegistration()
        } catch { lastStatus = "storage-unavailable" }
    }
    func publishCallConsent(_ enabled: Bool) {
        NotificationCenter.default.post(name: Notification.Name("QyveilTransportCallConsent"),
            object: nil, userInfo: ["enabled": enabled])
    }
    func voipRegistration(_ value: [AnyHashable: Any]) {
        do {
            var settings = try BackgroundTransportSettings.load()
            let token = value["token"] as? String
            guard token == nil || TransportWire.matches(token!, "^[a-f0-9]{64,200}$"),
                  let audio = value["audio"] as? Bool, let video = value["video"] as? Bool else { return }
            let wanted = settings.enabled ? token : nil
            guard settings.voipToken != wanted || settings.callAudio != audio || settings.callVideo != video else { return }
            settings.voipToken = wanted; settings.callAudio = audio; settings.callVideo = video
            try settings.save()
            refreshRegistration()
        } catch { lastStatus = "call-registration-error" }
    }
    func refreshRegistration() {
        registrationDirty = true
        guard registration == nil, UIApplication.shared.applicationState == .active || work != nil else { return }
        registration = Task {
            // Serialize subscription writes. Token rotation must not start a
            // concurrent older-token request that can overwrite a newer one.
            while registrationDirty {
                registrationDirty = false
                let mine = generation
                do { try await syncSubscriptions(mine) }
                catch {
                    if mine == generation {
                        let settings = try? BackgroundTransportSettings.load()
                        lastStatus = settings?.enabled == true && settings?.token == nil
                            ? "apns-pending" : "subscription-error"
                    }
                }
            }
            registration = nil
        }
    }
    private func syncSubscriptions(_ mine: UInt64) async throws {
        var settings = try BackgroundTransportSettings.load()
        let contacts = try NativeTransportState.load().contacts.values.filter { $0.enabled }
        for c in contacts { try c.validateRegistration() }
        let wanted = settings.enabled ? Set(contacts.map(\.origin)) : []
        let all = Set(settings.origins).union(wanted)
        guard all.count <= 8 else { throw TransportFailure.invalid }
        // Remember every possibly registered origin BEFORE contacting it, so a
        // lost response or reset cannot lose the subscription revocation target.
        settings.origins = Array(all).sorted(); try settings.save()
        for origin in all.sorted() {
            try Task.checkCancellation()
            guard mine == generation, UIApplication.shared.applicationState == .active || work != nil else { throw TransportFailure.stopped }
            let api = try NativeTransportNetwork(origin: origin); networks.append(api)
            defer { api.stop(); networks.removeAll { $0 === api } }
            var body: [String: Any] = ["platform": "disabled"]
            if wanted.contains(origin) {
                guard let token = settings.token, let environment = apnsEnvironment() else { throw TransportFailure.unavailable }
                let registered = try await api.request("/devices/register", ["publicKey": api.publicKey])
                guard registered["registered"] as? Bool == true else { throw TransportFailure.invalid }
                body = ["platform": "apns", "environment": environment, "token": token]
                if let voip = settings.voipToken {
                    body["voipToken"] = voip
                    body["callAudio"] = settings.callAudio == true
                    body["callVideo"] = settings.callVideo == true
                }
            }
            let response = try await api.request("/devices/push-subscription", body, method: "PUT")
            guard response["enabled"] as? Bool == wanted.contains(origin) else { throw TransportFailure.invalid }
            try Task.checkCancellation()
            guard mine == generation else { throw TransportFailure.stopped }
        }
        // Reload to avoid overwriting a token rotated while URLSession awaited.
        var current = try BackgroundTransportSettings.load()
        guard mine == generation, current.enabled == settings.enabled, current.token == settings.token,
              current.callSignature == settings.callSignature else { throw TransportFailure.stopped }
        current.origins = Array(wanted).sorted()
        current.syncedToken = wanted.isEmpty ? nil : current.token
        current.syncedCalls = wanted.isEmpty ? nil : current.callSignature
        // Only a successful native APNs callback clears registrationFailed.
        // An HTTP subscription response cannot prove OS/APNs registration.
        try current.save()
        lastStatus = current.enabled ? "registered" : "disabled"
    }
    func receive(_ payload: [AnyHashable: Any], completion: @escaping (UIBackgroundFetchResult) -> Void) {
        guard let aps = payload["aps"] as? [String: Any], aps["content-available"] as? Int == 1,
              payload["v"] as? Int == 1, let hint = payload["session"] as? String,
              TransportWire.matches(hint, "^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$"),
              let expiry = payload["expiresAt"] as? Double,
              expiry > Date().timeIntervalSince1970 * 1000, expiry <= Date().timeIntervalSince1970 * 1000 + 180000
        else { completion(.noData); return }
        // Foreground JS owns its connections. Avoid a second offerer/handshake.
        guard UIApplication.shared.applicationState != .active,
              (try? BackgroundTransportSettings.load().enabled) == true else { completion(.noData); return }
        guard completions.count < 8 else { completion(.noData); return }
        completions.append(completion)
        if work != nil { return } // Coalesce pushes, never extend the deadline.
        committed = false; failed = false
        let mine = generation, token = UUID()
        window = token
        backgroundID = UIApplication.shared.beginBackgroundTask(withName: "QyveilCiphertextReceive") { [weak self] in
            Task { @MainActor in
                guard let self, self.window == token else { return }
                self.lastStatus = "expired"; self.finish()
            }
        }
        guard backgroundID != .invalid else { failed = true; finish(); return }
        let remaining = UIApplication.shared.backgroundTimeRemaining
        let seconds = min(22.0, remaining.isFinite ? max(0, remaining - 2) : 22)
        guard seconds >= 1 else { failed = true; finish(); return }
        windowDeadline = ProcessInfo.processInfo.systemUptime + seconds
        deadline = Task {
            try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
            if !Task.isCancelled && window == token { lastStatus = "expired"; finish() }
        }
        work = Task {
            do {
                let contacts = try NativeTransportState.load().contacts.values.filter { $0.enabled && $0.remote != nil }
                // Query each consented origin once, concurrently within the
                // shared deadline. Do not consume both slots before discovering
                // the authorized session named by the wake-up hint.
                var pending: [String: [NativeTransportSession]] = [:]
                for c in contacts { try c.validate() }
                await withTaskGroup(of: (String, [NativeTransportSession]).self) { group in
                    for origin in Set(contacts.map(\.origin)).sorted() {
                        group.addTask { @MainActor in
                            guard mine == self.generation, self.window == token else { return (origin, []) }
                            do {
                                let api = try NativeTransportNetwork(origin: origin); self.networks.append(api)
                                defer { api.stop(); self.networks.removeAll { $0 === api } }
                                return (origin, try await api.pending())
                            } catch {
                                if self.window == token { self.failed = true }
                                return (origin, [])
                            }
                        }
                    }
                    for await (origin, sessions) in group { pending[origin] = sessions }
                }
                guard mine == generation, window == token, !Task.isCancelled else { throw TransportFailure.stopped }
                var candidates: [(NativeTransportContact, NativeTransportSession)] = []
                for c in contacts.sorted(by: { $0.connection < $1.connection }) {
                    for session in pending[c.origin] ?? [] { candidates.append((c, session)) }
                }
                let selected = TransportReceiveSelection.indices(hint: hint, options: candidates.map { c, s in
                    TransportReceiveOption(origin: c.origin, session: s.id, peer: s.peer,
                        allowedPeer: c.remote?.address ?? "", enabled: c.enabled)
                })
                for index in selected {
                        let (c, session) = candidates[index]
                        let peerAPI = try NativeTransportNetwork(c); networks.append(peerAPI)
                        let peer = try NativeTransportPeer(contact: c, transfer: session, api: peerAPI,
                            live: { [weak self] in
                                guard let self else { return false }
                                return self.generation == mine && self.window == token && self.work != nil
                                    && ProcessInfo.processInfo.systemUptime < self.windowDeadline
                            })
                        peer.didCommit = { [weak self] in self?.committed = true; self?.lastStatus = "ciphertext-stored" }
                        peers.append(peer)
                        Task {
                            do { try await peer.run() }
                            catch {
                                if self.window == token { self.failed = true; self.lastStatus = "receive-pending" }
                                peer.close()
                            }
                            // Do not retain an expired/closed connection until
                            // the full deadline when all native peers finished.
                            if self.window == token && self.peers.allSatisfy({ $0.closed }) { self.finish() }
                        }
                }
                if selected.isEmpty && window == token { finish() }
                // Active peers run only until the shared OS/application deadline.
            } catch {
                if mine == generation && window == token { failed = true; lastStatus = "receive-pending"; finish() }
            }
        }
    }
    func foreground() { invalidate(); resume() }
}

private final class QyveilNotificationDelegate: NSObject, UNUserNotificationCenterDelegate {
    weak var previous: UNUserNotificationCenterDelegate?
    private func isQyveil(_ notification: UNNotification) -> Bool {
        if notification.request.identifier.hasPrefix("qyveil-scheduled-") { return true }
        if notification.request.identifier == "qyveil-local-notification-test" { return true }
        let aps = notification.request.content.userInfo["aps"] as? [String: Any]
        let alert = aps?["alert"] as? [String: Any]
        return ["QYVEIL_NEW_ENCRYPTED_MESSAGE", "QYVEIL_PUSH_REMOTE_TEST"].contains(alert?["loc-key"] as? String ?? "")
    }
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        if isQyveil(notification) {
            completionHandler([.banner, .list, .sound])
        } else if previous?.userNotificationCenter?(center, willPresent: notification, withCompletionHandler: completionHandler) == nil {
            completionHandler([])
        }
    }
    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping () -> Void) {
        if isQyveil(response.notification) {
            // Opening resumes transport only. PIN and explicit reading remain unchanged.
            Task { @MainActor in NativeBackgroundTransport.shared.foreground() }
            completionHandler()
        } else if previous?.userNotificationCenter?(center, didReceive: response, withCompletionHandler: completionHandler) == nil {
            completionHandler()
        }
    }
}

public final class QyveilTransportAppDelegate: ExpoAppDelegateSubscriber {
    private let notificationDelegate = QyveilNotificationDelegate()
    public func application(_ application: UIApplication,
                            didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        let center = UNUserNotificationCenter.current()
        notificationDelegate.previous = center.delegate
        center.delegate = notificationDelegate
        MainActor.assumeIsolated { NativeScheduledSender.shared.register() }
        Task { @MainActor in NativeCallRings.shared.start() }
        Task { @MainActor in NativeBackgroundTransport.shared.resume() }
        return true
    }
    public func applicationDidBecomeActive(_ application: UIApplication) {
        Task { @MainActor in NativeScheduledSender.shared.foreground() }
        Task { @MainActor in NativeBackgroundTransport.shared.foreground() }
    }
    public func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        Task { @MainActor in NativeBackgroundTransport.shared.tokenRegistered(deviceToken) }
    }
    public func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        Task { @MainActor in NativeBackgroundTransport.shared.registrationFailed() }
    }
    public func application(_ application: UIApplication, didReceiveRemoteNotification userInfo: [AnyHashable: Any],
                            fetchCompletionHandler completionHandler: @escaping (UIBackgroundFetchResult) -> Void) {
        Task { @MainActor in NativeBackgroundTransport.shared.receive(userInfo, completion: completionHandler) }
    }
}

public final class QyveilBackgroundTransportModule: Module {
    public func definition() -> ModuleDefinition {
        Name("QyveilBackgroundTransport")
        Function("backgroundTransportVersion") { 2 }
        Function("scheduledReminderVersion") { 1 }
        Function("scheduledSenderVersion") { 1 }
        AsyncFunction("scheduledAuthorize") { (enabled: Bool) in
            try MainActor.assumeIsolated { try NativeScheduledSender.shared.authorize(enabled) }
        }.runOnQueue(.main)
        AsyncFunction("scheduledStage") { (connection: String, message: String, packet: String, at: Double, token: String) in
            try MainActor.assumeIsolated { try NativeScheduledSender.shared.stage(connection, message, packet, at, token) }
        }.runOnQueue(.main)
        AsyncFunction("scheduledStatus") { () -> [[String: Any]] in
            try MainActor.assumeIsolated { try NativeScheduledSender.shared.status() }
        }.runOnQueue(.main)
        AsyncFunction("scheduledCancel") { (connection: String, message: String) in
            try MainActor.assumeIsolated { try NativeScheduledSender.shared.cancel(connection, message) }
        }.runOnQueue(.main)
        AsyncFunction("scheduledForget") { (connection: String, message: String) in
            try MainActor.assumeIsolated { try NativeScheduledSender.shared.forget(connection, message) }
        }.runOnQueue(.main)
        AsyncFunction("backgroundScheduleReminder") { (message: String, at: Double, english: Bool) async throws in
            guard message.count == 32, message.allSatisfy({ "0123456789abcdef".contains($0) }),
                  at.isFinite, at > 0, at <= 4_102_444_800_000 else {
                throw NSError(domain: "QyveilSchedule", code: 1)
            }
            let center = UNUserNotificationCenter.current()
            let settings = await center.notificationSettings()
            let authorized = settings.authorizationStatus == .authorized
                || settings.authorizationStatus == .provisional || settings.authorizationStatus == .ephemeral
            guard authorized,
                  settings.alertSetting == .enabled else {
                throw NSError(domain: "QyveilSchedule", code: 2,
                              userInfo: [NSLocalizedDescriptionKey: "SCHEDULE_NOTIFICATIONS_NOT_ALLOWED"])
            }
            let identifier = "qyveil-scheduled-" + message
            let pending = await center.pendingNotificationRequests()
            guard pending.contains(where: { $0.identifier == identifier }) || pending.count < 60 else {
                throw NSError(domain: "QyveilSchedule", code: 3,
                              userInfo: [NSLocalizedDescriptionKey: "SCHEDULE_REMINDER_LIMIT"])
            }
            let content = UNMutableNotificationContent()
            content.title = "Qyveil"
            content.body = english ? "A scheduled message is ready to send." : "Eine geplante Nachricht ist zum Senden bereit."
            content.sound = .default
            // No sender/contact, plaintext, keys or routing metadata in userInfo.
            let trigger = UNTimeIntervalNotificationTrigger(timeInterval: max(1, at / 1000 - Date().timeIntervalSince1970), repeats: false)
            try await center.add(UNNotificationRequest(identifier: identifier, content: content, trigger: trigger))
        }
        AsyncFunction("backgroundRemoveReminder") { (message: String) in
            guard message.count == 32, message.allSatisfy({ "0123456789abcdef".contains($0) }) else {
                throw NSError(domain: "QyveilSchedule", code: 1)
            }
            let center = UNUserNotificationCenter.current()
            let ids = ["qyveil-scheduled-" + message]
            center.removePendingNotificationRequests(withIdentifiers: ids)
            center.removeDeliveredNotifications(withIdentifiers: ids)
        }
        AsyncFunction("backgroundStatus") { () async -> [String: Any] in
            await NativeBackgroundTransport.shared.status()
        }
        AsyncFunction("backgroundRequestNotificationPermission") { () async throws -> String in
            try await NativeBackgroundTransport.shared.requestNotificationPermission()
        }
        AsyncFunction("backgroundTestNotification") { () async throws in
            try await NativeBackgroundTransport.shared.testNotification()
        }
        AsyncFunction("backgroundTestRemoteNotification") { () async throws -> [String: Any] in
            try await NativeBackgroundTransport.shared.testRemoteNotification()
        }
        AsyncFunction("backgroundRetryRegistration") { () async throws in
            try await NativeBackgroundTransport.shared.retryRegistration()
        }
        AsyncFunction("backgroundSetEnabled") { (enabled: Bool) async throws in
            try await NativeBackgroundTransport.shared.setEnabledWithPermission(enabled)
        }
        AsyncFunction("backgroundOpenSettings") {
            MainActor.assumeIsolated {
                if let url = URL(string: UIApplication.openSettingsURLString) {
                    UIApplication.shared.open(url, options: [:], completionHandler: nil)
                }
            }
        }.runOnQueue(.main)
    }
}

import Foundation
import UIKit

// Uses only the already permitted device-bound transport credentials. No
// CallExport, vault PIN, message keys or media keys are available in this class.
@MainActor
final class NativeCallRings {
    static let shared = NativeCallRings()
    private var observers: [NSObjectProtocol] = []
    private var task: Task<Void, Never>?
    private var id: String?
    private var contact: NativeTransportContact?
    private var network: NativeTransportNetwork?
    private var background: UIBackgroundTaskIdentifier = .invalid
    private var result: ((Bool) -> Void)?
    private var ending: Task<Void, Never>?
    private var endToken: UUID?
    private var endNetwork: NativeTransportNetwork?
    private var endBackground: UIBackgroundTaskIdentifier = .invalid
    private var endDeadline: Timer?

    func start() {
        guard observers.isEmpty else { return }
        observe("QyveilCallConsentRequest") { _ in
            NativeBackgroundTransport.shared.publishCallConsent((try? BackgroundTransportSettings.load().enabled) == true)
        }
        observe("QyveilVoIPRegistration") { note in
            NativeBackgroundTransport.shared.voipRegistration(note.userInfo ?? [:])
        }
        observe("QyveilCallRingValidate") { [weak self] note in self?.validate(note.userInfo ?? [:]) }
        observe("QyveilCallRingEnd") { [weak self] note in
            guard let self, let id = note.userInfo?["callId"] as? String,
                  TransportWire.matches(id, "^[a-f0-9]{32}$") else { return }
            let contact = self.id == id ? self.contact : nil
            if self.id == id { self.stop() }
            self.end(id, contact: contact)
        }
        observe("QyveilCallRingAuthorized") { [weak self] note in
            if let id = note.userInfo?["callId"] as? String, self?.id == id { self?.stop() }
        }
        // The PushKit subscriber may have started before this subscriber.
        NativeBackgroundTransport.shared.publishCallConsent((try? BackgroundTransportSettings.load().enabled) == true)
    }
    private func observe(_ name: String, body: @escaping (Notification) -> Void) {
        observers.append(NotificationCenter.default.addObserver(forName: Notification.Name(name),
            object: nil, queue: .main, using: body))
    }
    private func stopEnding() {
        ending?.cancel(); ending = nil; endNetwork?.stop(); endNetwork = nil
        endToken = nil; endDeadline?.invalidate(); endDeadline = nil
        if endBackground != .invalid {
            UIApplication.shared.endBackgroundTask(endBackground); endBackground = .invalid
        }
    }
    private func end(_ id: String, contact: NativeTransportContact?) {
        stopEnding()
        let token = UUID(); endToken = token
        // Releasing the ringing-validation lease must not suspend the decline
        // notification before the server can retire it. No vault keys are used.
        endBackground = UIApplication.shared.beginBackgroundTask(withName: "Qyveil end call") { [weak self] in
            Task { @MainActor in if self?.endToken == token { self?.stopEnding() } }
        }
        endDeadline = Timer.scheduledTimer(withTimeInterval: 8, repeats: false) { [weak self] _ in
            Task { @MainActor in if self?.endToken == token { self?.stopEnding() } }
        }
        ending = Task {
            defer { if self.endToken == token { self.stopEnding() } }
            let contacts: [NativeTransportContact]
            if let contact { contacts = [contact] }
            else if let state = try? NativeTransportState.load() { contacts = Array(state.contacts.values) }
            else { contacts = [] }
            var visited = Set<String>()
            for c in contacts where c.enabled && c.remote != nil {
                guard self.endToken == token, !Task.isCancelled else { return }
                guard visited.insert(c.origin).inserted, let api = try? NativeTransportNetwork(c) else { continue }
                self.endNetwork = api
                let status = try? await api.request("/calls/\(id)/status")
                guard self.endToken == token, !Task.isCancelled else { api.stop(); return }
                if status?["callId"] as? String == id, status?["recipient"] as? Bool == true {
                    _ = try? await api.request("/calls/\(id)/end")
                    return
                }
                api.stop(); self.endNetwork = nil
            }
        }
    }
    private func stop() {
        task?.cancel(); task = nil; network?.stop(); network = nil
        id = nil; contact = nil; result = nil
        if background != .invalid { UIApplication.shared.endBackgroundTask(background); background = .invalid }
    }
    private func reject(_ mine: String) {
        guard id == mine else { return }
        let callback = result; stop(); callback?(false)
    }
    private func validate(_ value: [AnyHashable: Any]) {
        guard let mine = value["callId"] as? String,
              TransportWire.matches(mine, "^[a-f0-9]{32}$"),
              let mode = value["mode"] as? String, ["audio","video"].contains(mode),
              let until = value["expires"] as? Double, until.isFinite,
              until > Date().timeIntervalSince1970 * 1000,
              let session = value["session"] as? String,
              let callback = value["result"] as? (Bool) -> Void else { return }
        stop(); id = mine; result = callback
        background = UIApplication.shared.beginBackgroundTask(withName: "Qyveil incoming call") { [weak self] in
            Task { @MainActor in self?.reject(mine) }
        }
        task = Task {
            do {
                let settings = try BackgroundTransportSettings.load()
                guard settings.enabled, mode == "audio" ? settings.callAudio == true : settings.callVideo == true else {
                    throw TransportFailure.stopped
                }
                let contacts = try NativeTransportState.load().contacts.values.filter { $0.enabled && $0.remote != nil }
                // Origins come ONLY from the existing verified routing state,
                // never from APNs payload URLs or caller-provided contact names.
                for c in contacts {
                    try Task.checkCancellation()
                    guard self.id == mine else { return }
                    let api = try NativeTransportNetwork(c)
                    self.network = api
                    let ring = try? await api.request("/calls/\(mine)/status")
                    guard self.id == mine, !Task.isCancelled else { api.stop(); return }
                    if let ring, self.matches(ring, contact: c, mine: mine, session: session, mode: mode, until: until) {
                        self.contact = c; self.network = api; callback(true); break
                    }
                    api.stop(); self.network = nil
                }
                guard let api = self.network, let c = self.contact else { throw TransportFailure.invalid }
                while self.id == mine, !Task.isCancelled {
                    try await Task.sleep(nanoseconds: 2_500_000_000)
                    guard self.id == mine else { return }
                    let current = try BackgroundTransportSettings.load()
                    let route = try NativeTransportState.load().contacts[c.connection]
                    guard current.enabled, route?.enabled == true, route?.guard == c.guard,
                          mode == "audio" ? current.callAudio == true : current.callVideo == true else {
                        throw TransportFailure.stopped
                    }
                    let ring = try await api.request("/calls/\(mine)/status")
                    guard self.id == mine, !Task.isCancelled else { return }
                    guard self.matches(ring, contact: c, mine: mine, session: session, mode: mode, until: until) else {
                        throw TransportFailure.stopped
                    }
                }
            } catch { self.reject(mine) }
        }
    }
    private func matches(_ ring: [String: Any], contact: NativeTransportContact, mine: String,
                         session: String, mode: String, until: Double) -> Bool {
        ring["callId"] as? String == mine && ring["session"] as? String == session &&
            ring["peer"] as? String == contact.remote?.address && ring["recipient"] as? Bool == true &&
            ring["mode"] as? String == mode && ring["expires"] as? Double == until &&
            ring["pending"] as? Bool == true && until > Date().timeIntervalSince1970 * 1000
    }
}

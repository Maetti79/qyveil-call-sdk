import BackgroundTasks
import Foundation
import UIKit

/// A bounded ciphertext-only sender. It never enters the vault or retains a PIN.
/// Authorization is process-local: relaunch requires a fresh successful unlock.
@MainActor
final class NativeScheduledSender {
    static let shared = NativeScheduledSender()
    static let identifier = "app.cryptlink.com.scheduled"
    private struct Entry: Codable {
        let connection: String
        let message: String
        let guardToken: String
        let packet: String
        let notBefore: Double
        var phase: String
    }
    // ContinuousClock includes device sleep; a suspended iPhone must not extend
    // the six-hour lease. Neither deadline nor authorization survives relaunch.
    private var authorizedUntil: ContinuousClock.Instant?
    private var worker: Task<Void, Never>?
    private var peer: NativeTransportPeer?
    private var network: NativeTransportNetwork?
    private var observer: NSObjectProtocol?
    private var expiration: Task<Void, Never>?
    private var authorizationExpiration: Task<Void, Never>?
    private var generation: UInt64 = 0
    private var activeEntry: String?
    private var authorized: Bool {
        guard let authorizedUntil else { return false }
        return ContinuousClock.now < authorizedUntil
    }
    private func directory() throws -> URL {
        let root = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                               appropriateFor: nil, create: true)
        var url = root.appendingPathComponent("QyveilScheduledCiphertext", isDirectory: true)
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true,
            attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication])
        var values = URLResourceValues(); values.isExcludedFromBackup = true
        try url.setResourceValues(values)
        return url
    }
    private func url(_ connection: String, _ message: String) throws -> URL {
        guard TransportWire.matches(connection, "^[a-f0-9]{32}$"),
              TransportWire.matches(message, "^[a-f0-9]{32}$") else { throw TransportFailure.invalid }
        return try directory().appendingPathComponent("\(connection)-\(message).json")
    }
    private func entries() throws -> [Entry] {
        let files = try FileManager.default.contentsOfDirectory(at: directory(), includingPropertiesForKeys: [.fileSizeKey])
        guard files.count <= 48 else { throw TransportFailure.invalid }
        return try files.map { file in
            guard (try file.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? Int.max) <= 40000 else { throw TransportFailure.invalid }
            let row = try JSONDecoder().decode(Entry.self, from: Data(contentsOf: file))
            guard try url(row.connection, row.message) == file,
                  ["waiting", "released", "stored", "cancelled"].contains(row.phase),
                  row.packet.utf8.count <= 24576, row.notBefore.isFinite, row.notBefore > 0,
                  TransportWire.matches(row.guardToken, "^[a-f0-9]{64}$") else { throw TransportFailure.invalid }
            return row
        }
    }
    private func write(_ row: Entry) throws {
        try JSONEncoder().encode(row).write(to: url(row.connection, row.message),
            options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }
    private func contact(_ row: Entry) throws -> NativeTransportContact {
        guard try BackgroundTransportSettings.load().enabled else { throw TransportFailure.stopped }
        let state = try TransportWire.object(Data(TransportCredentialOwner.shared.loadState().utf8))
        guard let contacts = state["contacts"] as? [String: [String: Any]],
              contacts[row.connection]?["automatic"] as? Bool == true,
              let current = try NativeTransportState.load().contacts[row.connection],
              current.enabled, current.guard == row.guardToken else { throw TransportFailure.stopped }
        try current.validate()
        // Cancellation and time remain shared with the foreground scheduler.
        let key = "\(row.connection):\(row.message)"
        guard let schedules = state["schedules"] as? [String: [String: Any]],
              let schedule = schedules[key],
              let phase = schedule["phase"] as? String,
              ["waiting", "released"].contains(phase),
              schedule["guard"] as? String == row.guardToken,
              schedule["notBefore"] as? Double == row.notBefore else { throw TransportFailure.stopped }
        return current
    }
    func register() {
        BGTaskScheduler.shared.register(forTaskWithIdentifier: Self.identifier, using: .main) { task in
            Task { @MainActor in self.run(task) }
        }
        observer = NotificationCenter.default.addObserver(forName: UIApplication.didEnterBackgroundNotification,
            object: nil, queue: .main) { _ in Task { @MainActor in
                try? self.submit()
                self.run(nil)
            }}
    }
    func authorize(_ enabled: Bool) throws {
        authorizationExpiration?.cancel(); authorizationExpiration = nil
        if !enabled {
            authorizedUntil = nil; stop()
            BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: Self.identifier)
            return
        }
        guard UIApplication.shared.applicationState == .active else { throw TransportFailure.stopped }
        let deadline = ContinuousClock.now.advanced(by: .seconds(6 * 60 * 60))
        authorizedUntil = deadline
        authorizationExpiration = Task {
            try? await ContinuousClock().sleep(until: deadline)
            if !Task.isCancelled { try? self.authorize(false) }
        }
        // OS scheduling refusal does not undo authorization or promise execution.
        try? submit()
    }
    func stage(_ connection: String, _ message: String, _ packet: String, _ notBefore: Double, _ token: String) throws {
        guard UIApplication.shared.applicationState == .active,
              packet.utf8.count <= 24576, notBefore.isFinite, notBefore > 0,
              notBefore <= 4_102_444_800_000 else { throw TransportFailure.invalid }
        let outer = try TransportWire.object(Data(packet.utf8))
        guard outer.keys.sorted() == ["body", "connection", "domain", "suite", "version"],
              outer["connection"] as? String == connection,
              outer["domain"] as? String == "qyveil-messages-mls3",
              outer["version"] as? Int == 3, outer["suite"] as? Int == 0x52,
              let body = outer["body"] as? String, !body.isEmpty,
              TransportWire.matches(body, "^[A-Za-z0-9_-]+$") else { throw TransportFailure.invalid }
        let rows = try entries()
        if let previous = rows.first(where: { $0.connection == connection && $0.message == message }) {
            guard previous.packet == packet, previous.notBefore == notBefore,
                  previous.guardToken == token, previous.phase != "cancelled" else { throw TransportFailure.invalid }
            return
        }
        guard rows.count < 48 else { throw TransportFailure.invalid }
        let row = Entry(connection: connection, message: message, guardToken: token,
            packet: packet, notBefore: notBefore, phase: "waiting")
        _ = try contact(row)
        try write(row)
        // Staging has committed even if iOS refuses a task request.
        try? submit()
    }
    func status() throws -> [[String: Any]] {
        // Synchronous main-actor handover before JS reads/releases any rows.
        // Do not depend on ordering of the app-delegate's asynchronous callback.
        if UIApplication.shared.applicationState == .active { foreground() }
        return try entries().map { ["connection": $0.connection, "message": $0.message,
            "guard": $0.guardToken, "phase": $0.phase] }
    }
    func cancel(_ connection: String, _ message: String) throws {
        guard var row = try entries().first(where: { $0.connection == connection && $0.message == message }) else { return }
        guard row.phase == "waiting" || row.phase == "cancelled" else { throw TransportFailure.stopped }
        row.phase = "cancelled"; try write(row)
        try submit()
    }
    func forget(_ connection: String, _ message: String) throws {
        let file = try url(connection, message)
        if activeEntry == "\(connection):\(message)" { stop() }
        if FileManager.default.fileExists(atPath: file.path) { try FileManager.default.removeItem(at: file) }
    }
    func erase() throws {
        try authorize(false)
        let dir = try directory()
        try FileManager.default.removeItem(at: dir)
    }
    func foreground() { stop() }
    private func stop() {
        generation &+= 1
        worker?.cancel(); worker = nil
        expiration?.cancel(); expiration = nil
        peer?.close(); peer = nil; network?.stop(); network = nil
        activeEntry = nil
    }
    private func submit() throws {
        BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: Self.identifier)
        guard authorized else { return }
        let rows = try entries().filter { $0.phase == "waiting" || $0.phase == "released" }
        guard let next = rows.map(\.notBefore).min() else { return }
        let request = BGAppRefreshTaskRequest(identifier: Self.identifier)
        // earliestBeginDate is a hint to iOS, not an exact alarm.
        request.earliestBeginDate = Date(timeIntervalSince1970: max(next / 1000, Date().timeIntervalSince1970 + 60))
        try BGTaskScheduler.shared.submit(request)
    }
    private func run(_ task: BGTask?) {
        guard worker == nil, authorized, UIApplication.shared.applicationState != .active else {
            task?.setTaskCompleted(success: false); return
        }
        let mine = generation
        task?.expirationHandler = { Task { @MainActor in
            if self.generation == mine { self.stop() }
        }}
        worker = Task { @MainActor in
            var success = false
            let backgroundID = task == nil ? UIApplication.shared.beginBackgroundTask(withName: "QyveilScheduledCiphertext") {
                Task { @MainActor in if self.generation == mine { self.stop() } }
            } : .invalid
            defer {
                if backgroundID != .invalid { UIApplication.shared.endBackgroundTask(backgroundID) }
                if self.generation == mine {
                    self.peer?.close(); self.peer = nil; self.network?.stop(); self.network = nil
                    self.expiration?.cancel(); self.expiration = nil; self.worker = nil
                    self.activeEntry = nil
                }
                task?.setTaskCompleted(success: success)
                if self.generation == mine { try? self.submit() }
            }
            self.expiration = Task {
                try? await Task.sleep(nanoseconds: 22_000_000_000)
                if !Task.isCancelled, self.generation == mine { self.stop() }
            }
            do {
                guard task != nil || backgroundID != .invalid else { throw TransportFailure.stopped }
                guard var row = try self.entries().filter({ ($0.phase == "waiting" || $0.phase == "released")
                    && $0.notBefore <= Date().timeIntervalSince1970 * 1000 }).sorted(by: { $0.notBefore < $1.notBefore }).first
                    else { success = true; return }
                let c = try self.contact(row)
                guard self.authorized, self.generation == mine, !Task.isCancelled else { throw TransportFailure.stopped }
                self.activeEntry = "\(row.connection):\(row.message)"
                // Persist release before network activity. Never manufacture a new MLS Send.
                row.phase = "released"; try self.write(row)
                let api = try NativeTransportNetwork(c); self.network = api
                let result = try await api.request("/transfers", ["peer": c.remote!.address])
                let session = try NativeTransportSession(result)
                guard self.authorized, self.generation == mine, !Task.isCancelled,
                      (try? self.contact(row)) != nil, session.peer == c.remote!.address,
                      result["deliveryConfirmed"] as? Bool == false,
                      result["pushAttempted"] as? Bool != nil else { throw TransportFailure.invalid }
                let p = try NativeTransportPeer(contact: c, transfer: session, api: api,
                    live: {
                        self.authorized && self.generation == mine
                            && UIApplication.shared.applicationState != .active
                            && (try? self.contact(row)) != nil
                    })
                self.peer = p
                p.outgoingPacket = row.packet
                p.didStoreOutgoing = {
                    guard self.authorized, self.generation == mine,
                          (try? self.contact(row)) != nil else { return }
                    row.phase = "stored"
                    do { try self.write(row) } catch { return }
                }
                do { try await p.run() } catch { /* Receipt, not socket closure, decides success. */ }
                success = row.phase == "stored"
            } catch { /* Keep the identical ciphertext for a later authorized attempt. */ }
        }
    }
}

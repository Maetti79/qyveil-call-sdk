import AVFoundation
import CallKit
import UIKit
import UserNotifications
@_implementationOnly import QyveilCallCandidateNative

// CallKit controls the EXISTING authenticated MLS/WebRTC call. It never owns
// message keys, imports credentials, unlocks the vault or creates another cipher.
// PushKit is a ring hint only. A locked app waits for the ordinary PIN gate;
// the existing MLS exporter and key confirmation still authorize all media.
final class QyveilSystemCalls: NSObject, CXProviderDelegate {
  static let shared = QyveilSystemCalls()
  var handler: (([String: Any]) -> Void)?
  private let provider: CXProvider
  private let controller = CXCallController()
  private var callID: String?
  private var uuid: UUID?
  private var outgoing = false
  private var answered = false
  private var connected = false
  private var authorized = false
  private var pushRing = false
  private var validated = false
  private var mode = ""
  private var until = 0.0
  private var transportSession = ""
  // Public, short-lived IDs only; no names or cryptographic state. Remembering
  // a PushKit ID immediately also prevents a late offer re-ringing after a
  // process restart that lost the in-memory PIN handoff.
  private var retired: [String: Double] = [:]
  private let retiredKey = "qyveil-system-call-replay-window-v1"
  private var audioActive = false
  private var lastAudioID: String?
  private var expiry: Timer?
  private var observers: [NSObjectProtocol] = []
  private typealias Completion = ([String: Any]?, String?) -> Void
  private var pending: [UUID: Completion] = [:]

  override private init() {
    let configuration = CXProviderConfiguration(localizedName: "Qyveil")
    configuration.supportsVideo = true
    configuration.supportedHandleTypes = [.generic]
    configuration.maximumCallGroups = 1
    configuration.maximumCallsPerCallGroup = 1
    configuration.includesCallsInRecents = false
    provider = CXProvider(configuration: configuration)
    super.init()
    if let stored = UserDefaults.standard.dictionary(forKey: retiredKey) {
      for (id, expiry) in stored {
        if identifier(id) != nil, let expiry = expiry as? Double,
           expiry > Date().timeIntervalSince1970 * 1000 { retired[id] = expiry }
      }
    }
    provider.setDelegate(self, queue: .main)
    for name in [UIApplication.didEnterBackgroundNotification,
                 UIApplication.protectedDataWillBecomeUnavailableNotification,
                 UIApplication.userDidTakeScreenshotNotification,
                 AVAudioSession.mediaServicesWereResetNotification] {
      observers.append(NotificationCenter.default.addObserver(
        forName: name, object: nil, queue: .main
      ) { [weak self] note in
        guard let self = self else { return }
        if note.name == UIApplication.userDidTakeScreenshotNotification, !self.captureProtectionEnabled { return }
        // Ringing/awaiting PIN contains no media or vault secrets. Preserve it
        // across locking; active media still follows the existing privacy stop.
        if (note.name == UIApplication.didEnterBackgroundNotification ||
            note.name == UIApplication.protectedDataWillBecomeUnavailableNotification),
           self.pushRing, !self.authorized { return }
        self.finish(reason: .failed, event: "system-end")
      })
    }
    observers.append(NotificationCenter.default.addObserver(
      forName: UIScreen.capturedDidChangeNotification, object: nil, queue: .main
    ) { [weak self] _ in
      if self?.captureProtectionEnabled == true && UIScreen.main.isCaptured { self?.finish(reason: .failed, event: "system-end") }
    })
    observers.append(NotificationCenter.default.addObserver(
      forName: Notification.Name("QyveilCaptureProtectionChanged"), object: nil, queue: .main
    ) { [weak self] _ in
      if self?.captureProtectionEnabled == true && UIScreen.main.isCaptured { self?.finish(reason: .failed, event: "system-end") }
    })
  }

  private var captureProtectionEnabled: Bool {
    UserDefaults.standard.object(forKey: "Qyveil.captureProtectionDisabled.v1") as? Bool != true
  }
  private var foregroundAllowed: Bool {
    UIApplication.shared.applicationState != .background &&
      UIApplication.shared.isProtectedDataAvailable && (!captureProtectionEnabled || !UIScreen.main.isCaptured)
  }

  private func identifier(_ value: String) -> UUID? {
    guard value.utf8.count == 32,
          value.range(of: "^[a-f0-9]{32}$", options: .regularExpression) != nil else { return nil }
    let chars = Array(value)
    return UUID(uuidString: [String(chars[0..<8]), String(chars[8..<12]),
      String(chars[12..<16]), String(chars[16..<20]), String(chars[20..<32])].joined(separator: "-"))
  }

  private func emit(_ type: String, id: String, muted: Bool? = nil,
                    reason: String? = nil, action: String? = nil) {
    var event: [String: Any] = ["type": type, "callId": id]
    if let muted = muted { event["muted"] = muted }
    if let reason = reason { event["reason"] = reason }
    if let action = action { event["action"] = action }
    handler?(event)
  }

  private func matches(_ action: CXCallAction) -> Bool {
    uuid == action.callUUID && callID != nil
  }

  private func stopMedia(_ id: String) {
    QyveilLiveCallCommand(["action": "stop", "callId": id]) { _, _ in }
  }

  private func clear() {
    expiry?.invalidate(); expiry = nil
    if let id = callID {
      remember(id, expires: max(until, Date().timeIntervalSince1970 * 1000 + 150_000))
      let notice = "qyveil-call-pin-\(id)"
      UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: [notice])
      UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: [notice])
    }
    callID = nil; uuid = nil; answered = false; connected = false; outgoing = false
    authorized = false; pushRing = false; validated = false
    mode = ""; until = 0; transportSession = ""
    let callbacks = Array(pending.values); pending.removeAll()
    for done in callbacks { done(nil, "retired-system-call") }
    // audioActive reflects the OS session, not the existence of a call record.
    // didDeactivate must still reach WebRTC after this record has been retired.
  }

  private func finish(reason: CXCallEndedReason, event: String?,
                      diagnostic: String? = nil, action: String? = nil) {
    guard let id = callID, let current = uuid else { return }
    if pushRing {
      NotificationCenter.default.post(name: Notification.Name("QyveilCallRingEnd"), object: nil,
        userInfo: ["callId": id])
    }
    clear()
    stopMedia(id)
    provider.reportCall(with: current, endedAt: Date(), reason: reason)
    if let event = event { emit(event, id: id, reason: diagnostic, action: action) }
  }

  func teardown() {
    if !pushRing || authorized { finish(reason: .failed, event: nil) }
    handler = nil
  }

  // No names, SDP, keys or message data. Used only AFTER the normal PIN gate.
  func snapshot() -> [String: Any] {
    guard let id = callID, pushRing, !authorized, until > Date().timeIntervalSince1970 * 1000 else {
      return ["pending": false]
    }
    return ["pending": true, "callId": id, "mode": mode, "expires": until,
      "session": transportSession, "answered": answered, "validated": validated]
  }

  func receiveRing(_ value: [String: Any], completion: @escaping () -> Void) {
    let id = value["callId"] as? String ?? ""
    let candidate = identifier(id) ?? UUID()
    let requestedMode = value["mode"] as? String ?? ""
    let expires = value["expires"] as? Double ?? 0
    let session = value["session"] as? String ?? ""
    let now = Date().timeIntervalSince1970 * 1000
    let valid = identifier(id) != nil && ["audio","video"].contains(requestedMode) &&
      expires.isFinite && expires > now && expires <= now + 120_000 &&
      session.range(of: "^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$",
        options: .regularExpression) != nil
    // Every VoIP delivery goes to CallKit immediately, BEFORE HTTPS validation.
    // Even invalid/stale/busy pushes are reported and promptly ended, not used
    // as silent background wakes. No vault is opened here.
    let existing = callID
    let duplicate = valid && existing == id && uuid == candidate
    // An invalid payload reusing the live ID must never end that live call.
    let requested = !valid && uuid == candidate ? UUID() : candidate
    let acceptable = valid && existing == nil && (retired[id] ?? 0) <= now && QyveilVoIP.shared.allows(requestedMode)
    let update = CXCallUpdate()
    update.remoteHandle = CXHandle(type: .generic, value: "Qyveil")
    update.localizedCallerName = "Qyveil"
    update.hasVideo = requestedMode == "video"
    update.supportsHolding = false; update.supportsDTMF = false
    update.supportsGrouping = false; update.supportsUngrouping = false
    if acceptable {
      remember(id, expires: expires)
      callID = id; uuid = requested; mode = requestedMode; until = expires
      transportSession = session; pushRing = true; validated = false
      outgoing = false; answered = false; authorized = false; connected = false
      armExpiry(id: id, expires: expires)
    }
    provider.reportNewIncomingCall(with: requested, update: update) { [weak self] error in
      DispatchQueue.main.async {
        defer { completion() }
        guard let self = self else { return }
        if duplicate { return } // Never retire the original on duplicate-UUID error.
        guard acceptable, error == nil, self.callID == id else {
          if acceptable && self.callID == id { self.finish(reason: .failed, event: "system-end") }
          else if !duplicate { self.provider.reportCall(with: requested, endedAt: Date(), reason: .failed) }
          return
        }
        let callback: (Bool) -> Void = { [weak self] allowed in
          DispatchQueue.main.async {
            guard let self = self, self.callID == id, self.pushRing else { return }
            if allowed { self.validated = true }
            else { self.finish(reason: .remoteEnded, event: "system-end") }
          }
        }
        NotificationCenter.default.post(name: Notification.Name("QyveilCallRingValidate"), object: nil,
          userInfo: ["callId": id, "mode": requestedMode, "expires": expires,
            "session": session, "result": callback])
      }
    }
  }

  private func armExpiry(id: String, expires: Double) {
    expiry?.invalidate()
    let timer = Timer(timeInterval: max(0.01, expires / 1000 - Date().timeIntervalSince1970),
      repeats: false) { [weak self] _ in
        if self?.callID == id { self?.finish(reason: .unanswered, event: "system-end") }
      }
    expiry = timer; RunLoop.main.add(timer, forMode: .common)
  }
  private func remember(_ id: String, expires: Double) {
    let now = Date().timeIntervalSince1970 * 1000
    retired = retired.filter { $0.value > now }
    retired[id] = min(expires, now + 150_000)
    if retired.count > 64 {
      for item in retired.sorted(by: { $0.value < $1.value }).prefix(retired.count - 64) {
        retired.removeValue(forKey: item.key)
      }
    }
    UserDefaults.standard.set(retired, forKey: retiredKey)
  }

  // Called only by the native module, not accepted as a JS-provided override.
  func mediaConfiguration(for id: String) -> [String: Any] {
    guard callID == id, uuid != nil, answered, authorized, foregroundAllowed else { return [:] }
    return ["systemManaged": true, "systemAudioActive": audioActive]
  }

  func command(_ value: [String: Any], done: @escaping ([String: Any]?, String?) -> Void) {
    guard let action = value["action"] as? String,
          let id = value["callId"] as? String, let requested = identifier(id) else {
      done(nil, "invalid-system-call"); return
    }
    if action == "start" || action == "incoming" {
      if action == "incoming", callID == id, pushRing {
        guard mode == value["mode"] as? String, until == value["expires"] as? Double,
              transportSession == value["session"] as? String,
              until > Date().timeIntervalSince1970 * 1000 else {
          done(nil, "ring-binding-failed"); return
        }
        // This attach is from the PIN-unlocked controller's authenticated P2P
        // offer. Matching ID/session/mode/expiry is required before authorization.
        validated = true
        done(["reported": true, "answered": answered], nil); return
      }
      guard (retired[id] ?? 0) <= Date().timeIntervalSince1970 * 1000 else {
        done(nil, "retired-system-call"); return
      }
      guard foregroundAllowed else { done(nil, "system-call-requires-unlocked-foreground"); return }
      guard callID == nil else { done(nil, "system-call-busy"); return }
      guard let mode = value["mode"] as? String, ["audio", "video"].contains(mode) else {
        done(nil, "invalid-system-call"); return
      }
      guard let until = value["expires"] as? Double, until.isFinite,
            until > Date().timeIntervalSince1970 * 1000,
            until <= Date().timeIntervalSince1970 * 1000 + 150_000 else {
        done(nil, "invalid-system-call-expiry"); return
      }
      callID = id; uuid = requested; outgoing = action == "start"
      answered = false; connected = false; authorized = false; pushRing = false
      self.mode = mode; self.until = until
      let update = CXCallUpdate()
      // No contact name is copied from the PIN-protected vault into system UI.
      let handle = CXHandle(type: .generic, value: "Qyveil")
      update.remoteHandle = handle
      update.localizedCallerName = "Qyveil"
      update.hasVideo = mode == "video"
      update.supportsHolding = false; update.supportsDTMF = false
      update.supportsGrouping = false; update.supportsUngrouping = false
      armExpiry(id: id, expires: until)
      if action == "incoming" {
        provider.reportNewIncomingCall(with: requested, update: update) { [weak self] error in
          DispatchQueue.main.async {
            guard let self = self, self.callID == id else { done(nil, "retired-system-call"); return }
            if error != nil { self.finish(reason: .failed, event: nil); done(nil, "system-call-rejected") }
            else { done(["reported": true], nil) }
          }
        }
      } else {
        let start = CXStartCallAction(call: requested, handle: handle)
        start.isVideo = update.hasVideo
        request(start, id: id, done: done)
      }
      return
    }
    guard callID == id, uuid == requested else { done(nil, "retired-system-call"); return }
    switch action {
    case "authorize":
      guard answered, foregroundAllowed, until > Date().timeIntervalSince1970 * 1000,
            !pushRing || validated else { done(nil, "pin-or-ring-authorization-required"); return }
      // Called only after the PIN-unlocked MLS engine reports CallStatus ready.
      authorized = true
      done(["authorized": true], nil)
    case "answer":
      guard !outgoing, !answered, foregroundAllowed else { done(nil, "system-call-not-answerable"); return }
      request(CXAnswerCallAction(call: requested), id: id, done: done)
    case "mute":
      guard connected, let muted = value["muted"] as? Bool else { done(nil, "system-call-not-connected"); return }
      request(CXSetMutedCallAction(call: requested, muted: muted), id: id, done: done)
    case "connected":
      guard authorized, answered else { done(nil, "call-not-authorized"); return }
      if !connected {
        connected = true; expiry?.invalidate(); expiry = nil
        NotificationCenter.default.post(name: Notification.Name("QyveilCallRingAuthorized"), object: nil,
          userInfo: ["callId": id])
        if outgoing { provider.reportOutgoingCall(with: requested, connectedAt: Date()) }
      }
      done(["connected": true], nil)
    case "end":
      // App/remote/protection teardown must not wait for an OS transaction.
      finish(reason: value["failed"] as? Bool == true ? .failed : .remoteEnded, event: nil)
      done(["ended": true], nil)
    default:
      done(nil, "invalid-system-call-action")
    }
  }

  private func request(_ action: CXCallAction, id: String,
                       done: @escaping ([String: Any]?, String?) -> Void) {
    pending[action.uuid] = done
    controller.request(CXTransaction(action: action)) { [weak self] error in
      DispatchQueue.main.async {
        guard let self = self, self.callID == id else { return }
        if let error = error, self.pending[action.uuid] != nil {
          // Numeric, bounded CallKit error only: no localizedDescription,
          // userInfo, handles, phone names or arbitrary provider strings.
          let diagnostic = self.transactionReason(error)
          let stage = action is CXStartCallAction ? "start"
            : action is CXAnswerCallAction ? "answer" : "mute"
          self.pending.removeValue(forKey: action.uuid)?(nil, diagnostic)
          self.finish(reason: .failed, event: "system-failure", diagnostic: diagnostic, action: stage)
        }
        // Submission is not acceptance. Only the actual delegate action below
        // resolves a successful start/answer/mute request.
      }
    }
  }
  private func transactionReason(_ error: Error) -> String {
    let value = error as NSError
    guard value.domain == CXErrorDomainRequestTransaction, (0...31).contains(value.code) else {
      return "callkit-transaction-rejected"
    }
    return "callkit-transaction-\(value.code)"
  }
  private func fulfill(_ action: CXCallAction) {
    action.fulfill()
    pending.removeValue(forKey: action.uuid)?(["requested": true], nil)
  }
  private func fail(_ action: CXCallAction, reason: String = "system-action-failed") {
    if !action.isComplete { action.fail() }
    pending.removeValue(forKey: action.uuid)?(nil, reason)
  }

  func providerDidReset(_ provider: CXProvider) {
    audioActive = false
    if let id = callID ?? lastAudioID { QyveilLiveCallSystemAudio(id, false) }
    lastAudioID = nil
    finish(reason: .failed, event: "system-end")
  }
  func provider(_ provider: CXProvider, perform action: CXStartCallAction) {
    guard matches(action), outgoing, !answered else { fail(action); return }
    guard foregroundAllowed else {
      let reason = "system-call-requires-unlocked-foreground"
      fail(action, reason: reason)
      finish(reason: .failed, event: "system-failure", diagnostic: reason, action: "start"); return
    }
    answered = true
    let update = CXCallUpdate()
    update.remoteHandle = action.handle; update.localizedCallerName = "Qyveil"
    update.hasVideo = action.isVideo
    update.supportsHolding = false; update.supportsDTMF = false
    update.supportsGrouping = false; update.supportsUngrouping = false
    provider.reportCall(with: action.callUUID, updated: update)
    provider.reportOutgoingCall(with: action.callUUID, startedConnectingAt: Date())
    fulfill(action)
  }
  func provider(_ provider: CXProvider, perform action: CXAnswerCallAction) {
    guard matches(action), !outgoing, !answered, let id = callID else { fail(action); return }
    guard (pushRing || foregroundAllowed), until > Date().timeIntervalSince1970 * 1000 else {
      fail(action); finish(reason: .failed, event: "system-end"); return
    }
    // Accept the OS action promptly, independently of PIN/MLS establishment.
    // Holding it until media connects lets CallKit time out while the phone is
    // locked. This does NOT authorize media: mediaConfiguration still requires
    // explicit foreground authorization, and the original expiry remains armed.
    answered = true
    fulfill(action)
    if !foregroundAllowed {
      // iOS decides whether it can foreground the app. Never pretend to unlock
      // it from a push: give the user a generic way to open the existing PIN UI.
      let content = UNMutableNotificationContent()
      content.title = "Qyveil"
      content.body = Locale.preferredLanguages.first?.hasPrefix("de") == true
        ? "Öffne Qyveil und gib bei Bedarf deine PIN ein, um den Anruf zu verbinden."
        : "Open Qyveil and enter your PIN if required to connect the call."
      let notice = "qyveil-call-pin-\(id)"
      UNUserNotificationCenter.current().add(UNNotificationRequest(
        identifier: notice, content: content, trigger: nil)) { [weak self] _ in
          DispatchQueue.main.async {
            if self?.callID != id {
              UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: [notice])
              UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: [notice])
            }
          }
        }
    }
    emit("system-answer", id: id)
  }
  func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
    guard matches(action), let id = callID else { fail(action); return }
    clear(); stopMedia(id)
    action.fulfill()
    emit("system-end", id: id)
  }
  func provider(_ provider: CXProvider, perform action: CXSetMutedCallAction) {
    guard matches(action), connected, let id = callID else { fail(action); return }
    QyveilLiveCallCommand(["action": "mute", "callId": id, "muted": action.isMuted]) { [weak self] _, error in
      DispatchQueue.main.async {
        guard let self = self else { action.fail(); return }
        guard self.callID == id, error == nil else { self.fail(action); return }
        self.fulfill(action); self.emit("system-muted", id: id, muted: action.isMuted)
      }
    }
  }
  func provider(_ provider: CXProvider, timedOutPerforming action: CXAction) {
    if !action.isComplete { action.fail() }
    if let callAction = action as? CXCallAction, matches(callAction) {
      finish(reason: .failed, event: "system-failure")
    }
  }
  func provider(_ provider: CXProvider, didActivate audioSession: AVAudioSession) {
    audioActive = true
    if let id = callID {
      lastAudioID = id
      QyveilLiveCallSystemAudio(id, true)
    }
  }
  func provider(_ provider: CXProvider, didDeactivate audioSession: AVAudioSession) {
    audioActive = false
    if let id = callID ?? lastAudioID { QyveilLiveCallSystemAudio(id, false) }
    lastAudioID = nil
  }
}

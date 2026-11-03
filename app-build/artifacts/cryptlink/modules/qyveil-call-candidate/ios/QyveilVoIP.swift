import ExpoModulesCore
import PushKit
import UIKit
@_implementationOnly import QyveilCallCandidateNative

// Owns ONLY PushKit registration and public ring preferences. Tokens are handed
// to the existing device-bound transport store, never to message-key storage.
final class QyveilVoIP: NSObject, PKPushRegistryDelegate {
  static let shared = QyveilVoIP()
  private var registry: PKPushRegistry?
  private var observers: [NSObjectProtocol] = []
  private let prefs = UserDefaults.standard
  private let key = "qyveil-system-call-preferences-v1"

  func allows(_ mode: String) -> Bool {
    guard (QyveilCallCandidateStatus()["experimentalCallsIncluded"] as? Bool) == true else { return false }
    let p = prefs.dictionary(forKey: key) ?? [:]
    return p["push"] as? Bool == true && p[mode] as? Bool == true
  }
  func start() {
    guard observers.isEmpty else { return }
    _ = QyveilSystemCalls.shared
    observers.append(NotificationCenter.default.addObserver(
      forName: Notification.Name("QyveilTransportCallConsent"), object: nil, queue: .main
    ) { [weak self] note in
      guard let self = self, let enabled = note.userInfo?["enabled"] as? Bool else { return }
      var p = self.prefs.dictionary(forKey: self.key) ?? [:]
      p["push"] = enabled; self.prefs.set(p, forKey: self.key); self.refresh()
    })
    refresh()
    // Subscriber order must not decide consent/token delivery at cold start.
    DispatchQueue.main.async {
      NotificationCenter.default.post(name: Notification.Name("QyveilCallConsentRequest"), object: nil)
    }
  }
  func configure(audio: Bool, video: Bool) {
    var p = prefs.dictionary(forKey: key) ?? [:]
    p["audio"] = audio; p["video"] = video; prefs.set(p, forKey: key)
    refresh()
  }
  private func refresh() {
    let p = prefs.dictionary(forKey: key) ?? [:]
    let enabled = (QyveilCallCandidateStatus()["experimentalCallsIncluded"] as? Bool) == true &&
      p["push"] as? Bool == true &&
      (p["audio"] as? Bool == true || p["video"] as? Bool == true)
    if registry == nil {
      let next = PKPushRegistry(queue: .main)
      next.delegate = self; registry = next
    }
    registry?.desiredPushTypes = enabled ? [.voIP] : []
    publishToken(enabled ? registry?.pushToken(for: .voIP) : nil)
  }
  private func publishToken(_ token: Data?) {
    let p = prefs.dictionary(forKey: key) ?? [:]
    var value: [String: Any] = ["audio": p["audio"] as? Bool == true,
      "video": p["video"] as? Bool == true]
    if let token = token { value["token"] = token.map { String(format: "%02x", $0) }.joined() }
    NotificationCenter.default.post(name: Notification.Name("QyveilVoIPRegistration"), object: nil, userInfo: value)
  }
  func pushRegistry(_ registry: PKPushRegistry, didUpdate pushCredentials: PKPushCredentials, for type: PKPushType) {
    if type == .voIP { publishToken(allows("audio") || allows("video") ? pushCredentials.token : nil) }
  }
  func pushRegistry(_ registry: PKPushRegistry, didInvalidatePushTokenFor type: PKPushType) {
    if type == .voIP { publishToken(nil) }
  }
  func pushRegistry(_ registry: PKPushRegistry, didReceiveIncomingPushWith payload: PKPushPayload,
                    for type: PKPushType, completion: @escaping () -> Void) {
    guard type == .voIP else { completion(); return }
    var value: [String: Any] = [:]
    for (key, element) in payload.dictionaryPayload {
      if let key = key as? String { value[key] = element }
    }
    QyveilSystemCalls.shared.receiveRing(value, completion: completion)
  }
}

public final class QyveilCallAppDelegate: ExpoAppDelegateSubscriber {
  public func application(_ application: UIApplication,
                          didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
    QyveilVoIP.shared.start()
    return true
  }
}

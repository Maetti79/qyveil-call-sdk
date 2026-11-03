import ExpoModulesCore
import UIKit
import ImageIO

// Separate from GuardCrypto: no key access, authentication policy or storage migration.
public final class CryptLinkPrivacyModule: Module {
  public func definition() -> ModuleDefinition {
    Name("CryptLinkPrivacy")
    Events("appProtection")
    OnCreate {
      DispatchQueue.main.async { [weak self] in
        PrivacySession.onProtection = { [weak self] reason in
          self?.sendEvent("appProtection", ["reason": reason])
        }
        // Cover the entire app from launch, not only after the first Read.
        PrivacySession.install()
        QyveilFileActions.clearOldExports()
        _ = QyveilVoiceRecorder.shared
      }
    }
    AsyncFunction("appProtectionState") { () -> Bool in
      PrivacySession.captureEnabled &&
        (UIScreen.screens.contains(where: { $0.isCaptured }) || GuardClock.now < PrivacySession.screenshotUntil)
    }.runOnQueue(.main)
    Function("capturePreferenceVersion") { 1 }
    AsyncFunction("getCaptureProtection") { () -> Bool in PrivacySession.captureEnabled }.runOnQueue(.main)
    AsyncFunction("setCaptureProtection") { (enabled: Bool) -> Bool in
      // Clear all native plaintext, pending presentation tokens and media first.
      PrivacySession.cancel()
      PrivacySession.screenshotUntil = 0
      UserDefaults.standard.set(!enabled, forKey: "Qyveil.captureProtectionDisabled.v1")
      NotificationCenter.default.post(name: Notification.Name("QyveilCaptureProtectionChanged"), object: nil)
      if PrivacySession.safe { PrivacySession.uncoverWindows() } else { PrivacySession.coverWindows() }
      return PrivacySession.captureEnabled
    }.runOnQueue(.main)
    AsyncFunction("ready") { () -> Bool in PrivacySession.install(); return true }.runOnQueue(.main)
    Function("parallelReadingVersion") { 1 }
    Function("imageReadingVersion") { 1 }
    Function("imageFilenameVersion") { 1 }
    Function("fileReadingVersion") { 1 }
    Function("fileViewVersion") { 1 }
    AsyncFunction("openFile") { (id: String, closeLabel: String) -> Bool in
      PrivacySession.views.allObjects.first(where: { $0.privacyID == id })?.openFile(closeLabel: closeLabel) ?? false
    }.runOnQueue(.main)
    Function("voiceVersion") { 1 }
    Function("inlineVoiceVersion") { 1 }
    Function("mapPreviewVersion") { 1 }
    AsyncFunction("getMapPreview") { () -> Bool in
      UserDefaults.standard.bool(forKey: "Qyveil.mapPreviewEnabled.v1")
    }.runOnQueue(.main)
    AsyncFunction("setMapPreview") { (enabled: Bool) -> Bool in
      UserDefaults.standard.set(enabled, forKey: "Qyveil.mapPreviewEnabled.v1")
      for view in PrivacySession.views.allObjects { view.refreshMapPreview() }
      return UserDefaults.standard.bool(forKey: "Qyveil.mapPreviewEnabled.v1")
    }.runOnQueue(.main)
    Function("mediaViewVersion") { 1 }
    Function("walletChatReadingVersion") { 1 }
    AsyncFunction("armMedia") { (id: String, connection: String, receipt: String) -> Bool in
      PrivacySession.views.allObjects.first(where: { $0.privacyID == id })?.armMedia(connection: connection, receipt: receipt) ?? false
    }.runOnQueue(.main)
    AsyncFunction("startVoiceRecording") { (promise: Promise) in
      QyveilVoiceRecorder.shared.start { success in promise.resolve(success) }
    }.runOnQueue(.main)
    AsyncFunction("voiceRecordingStatus") { () -> [String: Any] in
      QyveilVoiceRecorder.shared.status()
    }.runOnQueue(.main)
    AsyncFunction("stopVoiceRecording") { () -> [String: Any] in
      try QyveilVoiceRecorder.shared.stop()
    }.runOnQueue(.main)
    AsyncFunction("previewVoiceRecording") { () -> Bool in QyveilVoiceRecorder.shared.preview() }.runOnQueue(.main)
    AsyncFunction("stopVoicePreview") { QyveilVoiceRecorder.shared.stopPreview() }.runOnQueue(.main)
    AsyncFunction("discardVoiceRecording") { QyveilVoiceRecorder.shared.discard() }.runOnQueue(.main)
    AsyncFunction("playVoice") { (id: String, closeLabel: String, incoming: Bool?) -> Bool in
      PrivacySession.views.allObjects.first(where: { $0.privacyID == id })?.playVoice(closeLabel: closeLabel, incoming: incoming ?? false) ?? false
    }.runOnQueue(.main)
    AsyncFunction("zoomImage") { (id: String, closeLabel: String) -> Bool in
      PrivacySession.views.allObjects.first(where: { $0.privacyID == id })?.zoomImage(closeLabel: closeLabel) ?? false
    }.runOnQueue(.main)
    AsyncFunction("pickFile") { (promise: Promise) in
      QyveilFileActions.pick { value, error in
        if let error { promise.reject(error, error) } else { promise.resolve(value) }
      }
    }.runOnQueue(.main)
    AsyncFunction("exportFile") { (id: String) -> Bool in
      try PrivacySession.views.allObjects.first(where: { $0.privacyID == id })?.exportFile() ?? false
    }.runOnQueue(.main)
    AsyncFunction("prepareImage") { (uri: String) -> [String: Any] in
      guard let url = URL(string: uri), url.isFileURL,
            let cache = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first,
            url.standardizedFileURL.path.hasPrefix(cache.standardizedFileURL.path + "/")
      else { throw NSError(domain: "QyveilImage", code: 1) }
      defer { try? FileManager.default.removeItem(at: url) }
      guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
            let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
            let width = props[kCGImagePropertyPixelWidth] as? Int,
            let height = props[kCGImagePropertyPixelHeight] as? Int,
            width > 0, height > 0,
            let cg = CGImageSourceCreateThumbnailAtIndex(source, 0, [
              kCGImageSourceCreateThumbnailFromImageAlways: true,
              kCGImageSourceCreateThumbnailWithTransform: true,
              kCGImageSourceThumbnailMaxPixelSize: min(1600, max(width, height))
            ] as CFDictionary) else { throw NSError(domain: "QyveilImage", code: 2) }
      let image = UIImage(cgImage: cg)
      for quality in [0.8, 0.65, 0.5, 0.35, 0.2] {
        if let data = image.jpegData(compressionQuality: quality), data.count <= 1048576 {
          return ["base64": data.base64EncodedString(), "width": cg.width, "height": cg.height]
        }
      }
      throw NSError(domain: "QyveilImage", code: 3)
    }.runOnQueue(.main)
    AsyncFunction("openMap") { (id: String, promise: Promise) in
      guard let view = PrivacySession.views.allObjects.first(where: { $0.privacyID == id }) else {
        promise.resolve(false); return
      }
      view.openMap { success in promise.resolve(success) }
    }.runOnQueue(.main)
    AsyncFunction("measureContentHeight") { (id: String) -> Double in
      PrivacySession.views.allObjects.first(where: { $0.privacyID == id })?.measureContentHeight() ?? 0
    }.runOnQueue(.main)
    AsyncFunction("copyText") { (id: String) in
      PrivacySession.views.allObjects.first(where: { $0.privacyID == id })?.copyMessage()
    }.runOnQueue(.main)
    AsyncFunction("prepareParallel") { (id: String) -> String in try PrivacySession.prepareParallel(id) }.runOnQueue(.main)
    AsyncFunction("showParallel") { (token: String, text: String, seconds: Int, body: String, copyLabel: String) -> Bool in
      PrivacySession.showParallel(token, text: text, seconds: seconds, body: body, copyLabel: copyLabel)
    }.runOnQueue(.main)
    AsyncFunction("hideOne") { (id: String) in
      PrivacySession.views.allObjects.filter { $0.privacyID == id }.forEach { $0.conceal() }
      PrivacySession.parallelTokens = PrivacySession.parallelTokens.filter { $0.value.0 != id }
    }.runOnQueue(.main)
    AsyncFunction("prepare") { (id: String) -> String in try PrivacySession.prepare(id) }.runOnQueue(.main)
    AsyncFunction("show") { (token: String, text: String, seconds: Int) -> Bool in
      PrivacySession.show(token, text: text, seconds: seconds)
    }.runOnQueue(.main)
    AsyncFunction("showCopyable") { (token: String, text: String, seconds: Int, body: String, copyLabel: String) -> Bool in
      PrivacySession.show(token, text: text, seconds: seconds, copyBody: body, copyLabel: copyLabel)
    }.runOnQueue(.main)
    AsyncFunction("hide") { PrivacySession.cancel() }.runOnQueue(.main)
    OnDestroy { DispatchQueue.main.async { QyveilVoiceRecorder.shared.discard(); PrivacySession.cancel() } }
    View(CryptLinkPrivacyView.self) {
      Events("onVisibility", "onContentHeight", "onMediaConsumed", "onPayment")
      Prop("privacyID") { (view: CryptLinkPrivacyView, id: String) in view.privacyID = id }
      Prop("headerCopy") { (view: CryptLinkPrivacyView, value: Bool) in view.headerCopy = value }
      Prop("incoming") { (view: CryptLinkPrivacyView, value: Bool) in view.incoming = value }
      Prop("english") { (view: CryptLinkPrivacyView, value: Bool) in view.english = value }
      Prop("zoomLabel") { (view: CryptLinkPrivacyView, value: String) in view.zoomLabel = value }
      Prop("zoomCloseLabel") { (view: CryptLinkPrivacyView, value: String) in view.zoomCloseLabel = value }
    }
  }
}

// All entry points and notification handlers run on the main thread.
enum PrivacySession {
  // Explicit local opt-out only. Missing settings retain the existing protection.
  static var captureEnabled: Bool {
    UserDefaults.standard.object(forKey: "Qyveil.captureProtectionDisabled.v1") as? Bool != true
  }
  static let views = NSHashTable<CryptLinkPrivacyView>.weakObjects()
  static var observers: [NSObjectProtocol] = []
  static weak var owner: CryptLinkPrivacyView?
  static var token: String?
  static var preparedAt: TimeInterval = 0
  static var parallelTokens: [String: (String, TimeInterval)] = [:]
  static var covers: [UIWindow: UIView] = [:]
  static var screenshotUntil: TimeInterval = 0
  static var onProtection: ((String) -> Void)?

  static var safe: Bool {
    UIApplication.shared.applicationState == .active &&
      (!captureEnabled || (GuardClock.now >= screenshotUntil && !UIScreen.screens.contains(where: { $0.isCaptured }))) &&
      !UIApplication.shared.connectedScenes.contains(where: {
        $0.activationState == .foregroundInactive
      })
  }
  static func install() {
    guard observers.isEmpty else { return }
    let center = NotificationCenter.default
    for name in [UIApplication.willResignActiveNotification, UIApplication.didEnterBackgroundNotification,
                 UIScene.willDeactivateNotification, UIScene.didEnterBackgroundNotification] {
      observers.append(center.addObserver(forName: name, object: nil, queue: .main) { _ in
        cancel(); coverWindows()
      })
    }
    for name in [UIApplication.didBecomeActiveNotification, UIScene.didActivateNotification,
                 UIScreen.capturedDidChangeNotification] {
      observers.append(center.addObserver(forName: name, object: nil, queue: .main) { _ in
        if safe { uncoverWindows() } else { cancel(); coverWindows() }
        if captureEnabled && UIScreen.screens.contains(where: { $0.isCaptured }) { onProtection?("capture") }
      })
    }
    observers.append(center.addObserver(forName: UIWindow.didBecomeVisibleNotification, object: nil, queue: .main) { _ in
      if !safe { cancel(); coverWindows() }
    })
    observers.append(center.addObserver(forName: UIApplication.userDidTakeScreenshotNotification, object: nil, queue: .main) { _ in
      guard captureEnabled else { return }
      // iOS reports screenshots AFTER capture. This revokes viewing and covers
      // subsequent frames; it cannot retroactively replace the screenshot.
      screenshotUntil = GuardClock.now + 1.5
      cancel(); coverWindows(); onProtection?("screenshot")
      DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) {
        if safe { uncoverWindows() }
      }
    })
    if !safe { coverWindows() }
  }
  static func coverWindows() {
    for scene in UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }) {
      for window in scene.windows where !window.isHidden {
        let cover = covers[window] ?? PrivacyBrandCover(frame: window.bounds)
        cover.backgroundColor = .black
        cover.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        cover.isAccessibilityElement = true
        cover.accessibilityLabel = "Qyveil"
        cover.accessibilityViewIsModal = true
        if cover.superview == nil { window.addSubview(cover) }
        window.bringSubviewToFront(cover)
        covers[window] = cover
      }
    }
  }
  static func uncoverWindows() {
    for cover in covers.values { cover.removeFromSuperview() }
    covers.removeAll()
    // Never restore the previous message.
  }
  static func cancel() {
    QyveilVoiceRecorder.shared.cancelActive()
    parallelTokens.removeAll()
    token = nil
    owner = nil
    for view in views.allObjects { view.conceal() }
  }
  static func prepare(_ id: String) throws -> String {
    install(); cancel()
    guard safe, let view = views.allObjects.first(where: { $0.privacyID == id && $0.window != nil }),
          view.window?.windowScene?.activationState == .foregroundActive else { throw GuardError.unavailable }
    let next = UUID().uuidString
    token = next; owner = view; preparedAt = GuardClock.now
    return next
  }
  static func prepareParallel(_ id: String) throws -> String {
    install()
    guard safe, let view = views.allObjects.first(where: { $0.privacyID == id && $0.window != nil }),
          view.window?.windowScene?.activationState == .foregroundActive else { throw GuardError.unavailable }
    parallelTokens = parallelTokens.filter { $0.value.0 != id && GuardClock.now - $0.value.1 < 10 }
    let nonce = UUID().uuidString
    parallelTokens[nonce] = (id, GuardClock.now)
    return nonce
  }
  static func showParallel(_ nonce: String, text: String, seconds: Int, body: String, copyLabel: String) -> Bool {
    guard let (id, created) = parallelTokens.removeValue(forKey: nonce),
          safe, GuardClock.now - created < 10, (0...300).contains(seconds),
          !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, text.count <= ((text.hasPrefix("QVIMAGE:") || text.hasPrefix("QVFILE:") || text.hasPrefix("QVVOICE:")) ? 1400000 : 1000),
          let view = views.allObjects.first(where: { $0.privacyID == id && $0.window != nil }),
          view.window?.windowScene?.activationState == .foregroundActive else { return false }
    view.reveal(text, seconds: seconds, copyBody: body.isEmpty ? nil : body, copyLabel: copyLabel, parallel: true)
    return true
  }
  static func show(_ nonce: String, text: String, seconds: Int, copyBody: String? = nil, copyLabel: String = "") -> Bool {
    guard token == nonce else { return false }
    guard safe, let view = owner, view.window != nil,
          view.window?.windowScene?.activationState == .foregroundActive,
          GuardClock.now - preparedAt < 10, (1...300).contains(seconds),
          !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
          text.count <= ((text.hasPrefix("QVIMAGE:") || text.hasPrefix("QVFILE:") || text.hasPrefix("QVVOICE:")) ? 1400000 : 1000) else { cancel(); return false }
    token = nil // One-shot; cannot replay plaintext after expiry or interruption.
    view.reveal(text, seconds: seconds, copyBody: copyBody, copyLabel: copyLabel)
    return true
  }
}
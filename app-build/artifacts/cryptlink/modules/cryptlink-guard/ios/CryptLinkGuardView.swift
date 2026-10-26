import ExpoModulesCore
import UIKit

final class CryptLinkGuardView: ExpoView {
  let onUnlockPayload = EventDispatcher()
  let onStateChange = EventDispatcher()
  var record = ""
  var resolveInJS = false
  var messageID = "" { didSet { if oldValue != messageID { cancelIfOwner() } } }
  private let status = UILabel()
  private let content = UILabel()
  private let scroll = UIScrollView()
  private let cover = UILabel()
  private let action = UIButton(type: .system)
  private var timer: Timer?
  private var deadline: TimeInterval?
  private var opening = false
  private var generation = 0
  private var everOpened = false
  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    GuardSession.install()
    backgroundColor = .black
    status.font = .monospacedSystemFont(ofSize: 12, weight: .medium)
    status.textColor = UIColor(red: 0.35, green: 1, blue: 0.25, alpha: 1)
    content.font = .monospacedSystemFont(ofSize: 15, weight: .regular)
    content.textColor = .white; content.numberOfLines = 0
    action.titleLabel?.font = .monospacedSystemFont(ofSize: 13, weight: .semibold)
    action.tintColor = status.textColor
    action.addTarget(self, action: #selector(tapped), for: .touchUpInside)
    cover.text = "🔒 Verschlüsselte Nachricht"
    cover.backgroundColor = .black; cover.textColor = .white
    cover.font = content.font
    [status, scroll, action, cover].forEach { addSubview($0) }
    scroll.addSubview(content)
    conceal()
  }
  override func layoutSubviews() {
    checkDeadline()
    super.layoutSubviews()
    status.frame = CGRect(x: 8, y: 8, width: max(0, bounds.width - 16), height: 22)
    scroll.frame = CGRect(x: 8, y: 38, width: max(0, bounds.width - 16), height: max(0, bounds.height - 92))
    cover.frame = scroll.frame
    let size = content.sizeThatFits(CGSize(width: scroll.bounds.width, height: .greatestFiniteMagnitude))
    content.frame = CGRect(origin: .zero, size: CGSize(width: scroll.bounds.width, height: size.height))
    scroll.contentSize = content.frame.size
    action.frame = CGRect(x: 8, y: bounds.height - 48, width: max(0, bounds.width - 16), height: 44)
  }
  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window == nil { cancelIfOwner() }
    checkDeadline()
  }
  private func cancelIfOwner() {
    generation += 1; opening = false
    if GuardSession.view === self { GuardSession.cancel() }
    conceal()
  }
  @objc private func tapped() {
    if deadline != nil { cancelIfOwner(); return }
    guard !opening, !record.isEmpty, !GuardSession.busy else { return }
    opening = true; generation += 1
    let request = generation; let selected = messageID
    action.isEnabled = false; status.text = "BIOMETRIE · SCHLÜSSELZUGRIFF"
    GuardSession.authenticate(record, owner: self) { [weak self] result in
      guard let self else { return }
      self.opening = false; self.action.isEnabled = true
      guard request == self.generation, selected == self.messageID, self.window != nil else { return }
      switch result {
      case .success(let (payload, token)):
        if self.resolveInJS {
          self.onUnlockPayload(["payload": payload, "token": token])
        } else {
          guard let data = payload.data(using: .utf8),
            let body = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
            let text = body["text"] as? String, GuardSession.present(token, text: text) else {
            GuardSession.cancel(); self.status.text = "GESPERRT · INHALT NICHT FREIGEGEBEN"; return
          }
        }
      case .failure:
        self.conceal()
        self.status.text = "GESPERRT · BIOMETRIE NICHT FREIGEGEBEN"
      }
    }
  }
  func reveal(_ text: String) {
    // Deadline is set before putting plaintext into a native UI element.
    deadline = GuardClock.now + 15
    everOpened = true
    content.text = text
    cover.isHidden = true
    content.accessibilityLabel = nil
    scroll.setContentOffset(.zero, animated: false)
    action.setTitle("Jetzt verbergen", for: .normal)
    timer?.invalidate()
    timer = Timer(timeInterval: 0.05, repeats: true) { [weak self] _ in self?.checkDeadline() }
    RunLoop.main.add(timer!, forMode: .common)
    checkDeadline()
    setNeedsLayout()
    onStateChange(["visible": true])
  }
  func conceal() {
    timer?.invalidate(); timer = nil; deadline = nil
    cover.isHidden = false // native overlay before app-switcher snapshots
    content.text = nil
    content.accessibilityLabel = nil
    action.accessibilityHint = nil
    status.text = everOpened ? "GESPERRT · ERNEUT AUTHENTIFIZIEREN" : "ENCRYPTED"
    action.setTitle("Für 15 Sekunden öffnen", for: .normal)
    action.isEnabled = !opening
    onStateChange(["visible": false])
    setNeedsLayout()
  }
  private func checkDeadline() {
    guard let until = deadline else { return }
    guard UIApplication.shared.applicationState == .active, !UIScreen.main.isCaptured,
      GuardClock.now < until else { cancelIfOwner(); return }
    let seconds = Int(ceil(until - GuardClock.now))
    status.text = "SICHTBAR · \(seconds) s"
    action.accessibilityHint = "Sichtbar: \(seconds) s"
  }
  deinit { timer?.invalidate() }
}
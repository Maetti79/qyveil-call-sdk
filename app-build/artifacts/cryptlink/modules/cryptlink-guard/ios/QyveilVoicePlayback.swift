import UIKit
import AVFoundation

// Same visual-only theme preference and semantic colors as constants/colors.ts.
enum VoicePlaybackInk {
  private static var sand: Bool { UserDefaults.standard.string(forKey: "qyveil.style.theme") == "sand" }
  private static func color(_ navy: UInt32, _ light: UInt32) -> UIColor {
    let v = sand ? light : navy
    return UIColor(red: CGFloat((v >> 16) & 255) / 255, green: CGFloat((v >> 8) & 255) / 255,
      blue: CGFloat(v & 255) / 255, alpha: 1)
  }
  static var background: UIColor { color(0x0B1F3B, 0xF9F5EA) }
  static var card: UIColor { color(0x112846, 0xF2EBD9) }
  static var text: UIColor { color(0xEEF2F7, 0x2E2416) }
  static var muted: UIColor { color(0xA9B8CC, 0x5E5240) }
  static var icon: UIColor { color(0xD8E3ED, 0x72532F) }
  static var primary: UIColor { color(0x7FD3C9, 0x4D5E4C) }
  static var receive: UIColor { color(0x8DB8F0, 0x3F5A7A) }
  static var primaryForeground: UIColor { color(0x06231F, 0xF9F5EA) }
  static var receiveForeground: UIColor { color(0x0A1E38, 0xF9F5EA) }
}

// No filesystem copy. Its owning privacy view revokes the player on expiry,
// locking, capture, navigation, backgrounding or explicit close.
final class QyveilVoicePlayback: UIViewController, AVAudioPlayerDelegate {
  private var player: AVAudioPlayer?
  private var timer: Timer?
  private let titleView = UILabel()
  private let brandIcon = UIImageView(image: UIImage(systemName: "link"))
  private let playbackPanel = UIView()
  private let detailView = UILabel()
  private let timeView = UILabel()
  private let playButton = UIButton(type: .system)
  private let startButton = UIButton(type: .system)
  private let rewindButton = UIButton(type: .system)
  private let forwardButton = UIButton(type: .system)
  private let closeButton = UIButton(type: .system)
  private let waveform = QyveilVoiceWaveform(frame: .zero)
  private var waveformTask: QyveilWaveformTask?
  private let closeLabel: String
  private let inline: Bool
  private let incoming: Bool
  private static weak var activePlayback: QyveilVoicePlayback?
  var onStart: (() -> Bool)?
  var onClose: (() -> Void)?
  var onQualified: (() -> Bool)?
  private var coverage: QyveilPlaybackCoverage?
  private var finished = false
  init(bytes: Data, closeLabel: String, incoming: Bool = false, inline: Bool = false) throws {
    player = try AVAudioPlayer(data: bytes)
    self.closeLabel = closeLabel
    self.inline = inline
    self.incoming = incoming
    super.init(nibName: nil, bundle: nil)
    guard let duration = player?.duration, duration.isFinite, duration > 0, duration <= 300.5 else {
      throw NSError(domain: "QyveilVoice", code: 2)
    }
    coverage = QyveilPlaybackCoverage(duration: duration)
    waveform.accent = incoming ? VoicePlaybackInk.receive : VoicePlaybackInk.primary
    let task = QyveilWaveformTask()
    waveformTask = task
    task.decode(bytes: bytes, duration: duration) { [weak self] peaks in
      guard let self, self.player != nil, PrivacySession.safe else { return }
      self.waveform.peaks = peaks
    }
    player?.delegate = self
    modalPresentationStyle = .overFullScreen
    isModalInPresentation = true
  }
  required init?(coder: NSCoder) { fatalError("init(coder:) unavailable") }
  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = inline ? .clear : VoicePlaybackInk.background
    view.accessibilityViewIsModal = !inline
    titleView.text = "Qyveil"
    brandIcon.tintColor = VoicePlaybackInk.icon
    brandIcon.contentMode = .scaleAspectFit
    playbackPanel.backgroundColor = VoicePlaybackInk.card
    playbackPanel.layer.cornerRadius = 24
    playbackPanel.layer.borderWidth = 1
    playbackPanel.layer.borderColor = waveform.accent.withAlphaComponent(0.35).cgColor
    detailView.text = closeLabel == "Schließen" ? "Sprachnachricht" : "Voice message"
    detailView.font = .preferredFont(forTextStyle: .headline)
    detailView.adjustsFontForContentSizeCategory = true
    detailView.textColor = VoicePlaybackInk.text
    detailView.textAlignment = .center
    titleView.textColor = VoicePlaybackInk.text; titleView.font = .systemFont(ofSize: 22, weight: .semibold)
    titleView.textAlignment = .left
    timeView.textColor = VoicePlaybackInk.muted; timeView.font = .monospacedDigitSystemFont(ofSize: 20, weight: .regular)
    timeView.textAlignment = .center
    playButton.setImage(UIImage(systemName: "play.fill"), for: .normal)
    playButton.setPreferredSymbolConfiguration(.init(pointSize: 44), forImageIn: .normal)
    playButton.accessibilityLabel = closeLabel == "Schließen" ? "Abspielen oder pausieren" : "Play or pause"
    playButton.tintColor = incoming ? VoicePlaybackInk.receiveForeground : VoicePlaybackInk.primaryForeground
    playButton.backgroundColor = waveform.accent
    playButton.layer.cornerRadius = 32
    playButton.addTarget(self, action: #selector(toggle), for: .touchUpInside)
    let german = closeLabel == "Schließen"
    configure(startButton, symbol: "backward.end.fill",
      label: german ? "Zum Anfang" : "Back to start", selector: #selector(toBeginning))
    configure(rewindButton, symbol: "gobackward.10",
      label: german ? "10 Sekunden zurück" : "Rewind 10 seconds", selector: #selector(rewind))
    configure(forwardButton, symbol: "goforward.10",
      label: german ? "10 Sekunden vor" : "Forward 10 seconds", selector: #selector(forward))
    closeButton.accessibilityLabel = closeLabel
    closeButton.setImage(UIImage(systemName: "xmark"), for: .normal)
    closeButton.tintColor = VoicePlaybackInk.icon
    closeButton.addTarget(self, action: #selector(close), for: .touchUpInside)
    waveform.accessibilityLabel = closeLabel == "Schließen" ? "Wiedergabefortschritt" : "Playback progress"
    for child in [playbackPanel, brandIcon, titleView, detailView, waveform, timeView, startButton, rewindButton, playButton, forwardButton, closeButton] { view.addSubview(child) }
    if inline {
      for child in [playbackPanel, brandIcon, titleView, detailView, closeButton] { child.isHidden = true }
      playButton.layer.cornerRadius = 24
      playButton.setPreferredSymbolConfiguration(.init(pointSize: 24), forImageIn: .normal)
      timeView.font = .monospacedDigitSystemFont(ofSize: 14, weight: .regular)
    }
    let tick = Timer(timeInterval: 0.1, repeats: true) { [weak self] _ in self?.updateTime() }
    timer = tick; RunLoop.main.add(tick, forMode: .common)
    updateTime()
  }
  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    if inline {
      let width = view.bounds.width
      waveform.frame = CGRect(x: 0, y: 0, width: width, height: 52)
      timeView.frame = CGRect(x: 0, y: 56, width: width, height: 22)
      let controlsWidth = min(width, 280), slot = controlsWidth / 4
      for (index, button) in [startButton, rewindButton, playButton, forwardButton].enumerated() {
        let size = min(48, slot)
        button.frame = CGRect(x: (width - controlsWidth) / 2 + CGFloat(index) * slot + (slot - size) / 2,
          y: 88, width: size, height: 48)
      }
      return
    }
    let width = max(0, view.bounds.width - 40)
    let top = view.safeAreaInsets.top + 12
    brandIcon.frame = CGRect(x: 20, y: top + 8, width: 28, height: 28)
    titleView.frame = CGRect(x: 58, y: top, width: max(0, width - 100), height: 44)
    let panelHeight = min(320, max(244, view.bounds.height - view.safeAreaInsets.top - view.safeAreaInsets.bottom - 100))
    let panelTop = max(top + 72, (view.bounds.height - panelHeight) / 2)
    playbackPanel.frame = CGRect(x: 20, y: panelTop, width: width, height: panelHeight)
    detailView.frame = CGRect(x: 40, y: panelTop + 20, width: max(0, width - 40), height: 36)
    let waveformHeight = min(96, max(20, panelHeight - 216))
    waveform.frame = CGRect(x: 40, y: panelTop + 72, width: max(0, width - 40), height: waveformHeight)
    let controlsWidth = min(max(0, width - 24), 320), left = (view.bounds.width - controlsWidth) / 2
    let slot = controlsWidth / 4
    for (index, button) in [startButton, rewindButton, playButton, forwardButton].enumerated() {
      let size = min(64, slot)
      button.frame = CGRect(x: left + CGFloat(index) * slot + (slot - size) / 2, y: panelTop + panelHeight - 84, width: size, height: 64)
    }
    timeView.frame = CGRect(x: 40, y: panelTop + panelHeight - 130, width: max(0, width - 40), height: 30)
    closeButton.frame = CGRect(x: max(20, view.bounds.width - 64), y: top, width: 44, height: 44)
  }
  private func clock(_ value: TimeInterval) -> String {
    let seconds = max(0, Int(value)); return String(format: "%d:%02d", seconds / 60, seconds % 60)
  }
  private func updateTime() {
    guard let player else { return }
    if !finished && (player.isPlaying || player.currentTime > 0) { sample(position: player.currentTime, playing: player.isPlaying) }
    let position = finished ? player.duration : player.currentTime
    timeView.text = "\(clock(position)) / \(clock(player.duration))"
    waveform.progress = CGFloat(position / player.duration)
    waveform.accessibilityValue = "\(Int(waveform.progress * 100))%"
    playButton.setImage(UIImage(systemName: player.isPlaying ? "pause.fill" : "play.fill"), for: .normal)
    playButton.accessibilityLabel = closeLabel == "Schließen"
      ? (player.isPlaying ? "Pausieren" : "Abspielen")
      : (player.isPlaying ? "Pause" : "Play")
  }
  private func sample(position: Double, playing: Bool, ended: Bool = false) {
    guard PrivacySession.safe, viewIfLoaded?.window != nil else { return }
    if coverage?.sample(position: position, clock: GuardClock.now, playing: playing, ended: ended) == true,
       let qualify = onQualified {
      onQualified = nil
      if !qualify() { let callback = onClose; revoke(); callback?() }
    }
  }
  func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
    if flag { sample(position: player.duration, playing: false, ended: true) }
    finished = flag
    updateTime()
  }
  private func configure(_ button: UIButton, symbol: String, label: String, selector: Selector) {
    button.setImage(UIImage(systemName: symbol), for: .normal)
    button.setPreferredSymbolConfiguration(.init(pointSize: 28), forImageIn: .normal)
    button.accessibilityLabel = label
    button.tintColor = VoicePlaybackInk.icon
    button.addTarget(self, action: selector, for: .touchUpInside)
  }
  private func seek(to requested: Double) {
    guard PrivacySession.safe, let player, requested.isFinite else { revoke(); return }
    if !finished { sample(position: player.currentTime, playing: player.isPlaying) }
    let target = min(player.duration, max(0, requested))
    // Moving the cursor is never listening, including tiny skips near the end.
    player.currentTime = target
    finished = false
    coverage?.discontinuity(position: target, clock: GuardClock.now, playing: player.isPlaying)
    updateTime()
  }
  @objc private func toBeginning() { seek(to: 0) }
  @objc private func rewind() {
    guard let player else { return }
    seek(to: (finished ? player.duration : player.currentTime) - 10)
  }
  @objc private func forward() {
    guard let player else { return }
    seek(to: (finished ? player.duration : player.currentTime) + 10)
  }
  @objc private func toggle() {
    guard PrivacySession.safe, let player else { revoke(); return }
    if !player.isPlaying, onStart?() == false { revoke(); return }
    if finished { seek(to: 0) }
    sample(position: player.currentTime, playing: player.isPlaying)
    if player.isPlaying { player.pause() } else {
      do {
        if let other = Self.activePlayback, other !== self {
          if let previous = other.player {
            other.sample(position: previous.currentTime, playing: previous.isPlaying)
            previous.pause()
            other.updateTime()
          }
        }
        Self.activePlayback = self
        try AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio)
        try AVAudioSession.sharedInstance().setActive(true)
        // Establish the baseline before playback advances, so even a very short
        // recording can prove its complete timeline without dropping its start.
        sample(position: player.currentTime, playing: true)
        if !player.play() { revoke() }
      } catch { revoke() }
    }
    updateTime()
  }
  @objc private func close() {
    if let player { sample(position: player.currentTime, playing: player.isPlaying) }
    let callback = onClose; revoke(); callback?()
  }
  func revoke() {
    timer?.invalidate(); timer = nil
    waveformTask?.cancel(); waveformTask = nil; waveform.clear()
    player?.stop(); player = nil; onClose = nil; onStart = nil; onQualified = nil; coverage = nil
    if Self.activePlayback === self {
      Self.activePlayback = nil
      try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
    viewIfLoaded?.isHidden = true
    if inline {
      willMove(toParent: nil)
      viewIfLoaded?.removeFromSuperview()
      removeFromParent()
    } else if presentingViewController != nil { dismiss(animated: false) }
  }
  func attachInline(to container: UIView) -> Bool {
    guard inline else { return false }
    var responder: UIResponder? = container
    while let current = responder {
      if let controller = current as? UIViewController {
        controller.addChild(self)
        container.addSubview(view)
        didMove(toParent: controller)
        return true
      }
      responder = current.next
    }
    return false
  }
  func toggleInline() -> Bool {
    guard inline, player != nil, viewIfLoaded?.window != nil, PrivacySession.safe else { return false }
    toggle()
    return player != nil
  }
  deinit { timer?.invalidate(); player?.stop(); waveformTask?.cancel() }
}

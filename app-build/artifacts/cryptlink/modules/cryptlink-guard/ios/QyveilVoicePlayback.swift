import UIKit
import AVFoundation

// No filesystem copy. Its owning privacy view revokes the player on expiry,
// locking, capture, navigation, backgrounding or explicit close.
final class QyveilVoicePlayback: UIViewController, AVAudioPlayerDelegate {
  private var player: AVAudioPlayer?
  private var timer: Timer?
  private let titleView = UILabel()
  private let timeView = UILabel()
  private let playButton = UIButton(type: .system)
  private let startButton = UIButton(type: .system)
  private let rewindButton = UIButton(type: .system)
  private let forwardButton = UIButton(type: .system)
  private let closeButton = UIButton(type: .system)
  private let waveform = QyveilVoiceWaveform(frame: .zero)
  private var waveformTask: QyveilWaveformTask?
  private let closeLabel: String
  var onClose: (() -> Void)?
  var onQualified: (() -> Bool)?
  private var coverage: QyveilPlaybackCoverage?
  private var finished = false
  init(bytes: Data, closeLabel: String, incoming: Bool = false) throws {
    player = try AVAudioPlayer(data: bytes)
    self.closeLabel = closeLabel
    super.init(nibName: nil, bundle: nil)
    guard let duration = player?.duration, duration.isFinite, duration > 0, duration <= 300.5 else {
      throw NSError(domain: "QyveilVoice", code: 2)
    }
    coverage = QyveilPlaybackCoverage(duration: duration)
    waveform.accent = incoming
      ? UIColor(red: 0.424, green: 0.714, blue: 1, alpha: 1)
      : UIColor(red: 0.357, green: 1, blue: 0.271, alpha: 1)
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
    view.backgroundColor = UIColor.black.withAlphaComponent(0.96)
    view.accessibilityViewIsModal = true
    titleView.text = closeLabel == "Schließen" ? "Sprachnachricht" : "Voice message"
    titleView.textColor = .white; titleView.font = .systemFont(ofSize: 22, weight: .semibold)
    titleView.textAlignment = .center
    timeView.textColor = .lightGray; timeView.font = .monospacedDigitSystemFont(ofSize: 20, weight: .regular)
    timeView.textAlignment = .center
    playButton.setImage(UIImage(systemName: "play.fill"), for: .normal)
    playButton.setPreferredSymbolConfiguration(.init(pointSize: 44), forImageIn: .normal)
    playButton.accessibilityLabel = closeLabel == "Schließen" ? "Abspielen oder pausieren" : "Play or pause"
    playButton.tintColor = .white
    playButton.addTarget(self, action: #selector(toggle), for: .touchUpInside)
    let german = closeLabel == "Schließen"
    configure(startButton, symbol: "backward.end.fill",
      label: german ? "Zum Anfang" : "Back to start", selector: #selector(toBeginning))
    configure(rewindButton, symbol: "gobackward.10",
      label: german ? "10 Sekunden zurück" : "Rewind 10 seconds", selector: #selector(rewind))
    configure(forwardButton, symbol: "goforward.10",
      label: german ? "10 Sekunden vor" : "Forward 10 seconds", selector: #selector(forward))
    closeButton.setTitle(closeLabel, for: .normal)
    closeButton.setImage(UIImage(systemName: "xmark"), for: .normal)
    closeButton.tintColor = .white
    closeButton.addTarget(self, action: #selector(close), for: .touchUpInside)
    waveform.accessibilityLabel = closeLabel == "Schließen" ? "Wiedergabefortschritt" : "Playback progress"
    for child in [titleView, waveform, timeView, startButton, rewindButton, playButton, forwardButton, closeButton] { view.addSubview(child) }
    let tick = Timer(timeInterval: 0.1, repeats: true) { [weak self] _ in self?.updateTime() }
    timer = tick; RunLoop.main.add(tick, forMode: .common)
    updateTime()
  }
  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    let width = max(0, view.bounds.width - 40), middle = view.bounds.midY
    titleView.frame = CGRect(x: 20, y: middle - 150, width: width, height: 40)
    waveform.frame = CGRect(x: 24, y: middle - 90, width: max(0, width - 8), height: 64)
    let controlsWidth = min(width, 320), left = (view.bounds.width - controlsWidth) / 2
    let slot = controlsWidth / 4
    for (index, button) in [startButton, rewindButton, playButton, forwardButton].enumerated() {
      button.frame = CGRect(x: left + CGFloat(index) * slot, y: middle, width: slot, height: 72)
    }
    timeView.frame = CGRect(x: 20, y: middle + 100, width: width, height: 40)
    closeButton.frame = CGRect(x: max(20, view.bounds.width - 180), y: view.safeAreaInsets.top + 12, width: 160, height: 48)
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
    button.tintColor = waveform.accent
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
    if finished { seek(to: 0) }
    sample(position: player.currentTime, playing: player.isPlaying)
    if player.isPlaying { player.pause() } else {
      do {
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
    player?.stop(); player = nil; onClose = nil; onQualified = nil; coverage = nil
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    viewIfLoaded?.isHidden = true
    if presentingViewController != nil { dismiss(animated: false) }
  }
  deinit { timer?.invalidate(); player?.stop(); waveformTask?.cancel() }
}

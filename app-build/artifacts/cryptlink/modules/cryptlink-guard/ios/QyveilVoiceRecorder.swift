import AVFoundation
import UIKit

// Short-lived plaintext drafts only. No MLS, PIN or vault key access.
final class QyveilVoiceRecorder: NSObject {
  static let shared = QyveilVoiceRecorder()
  private var recorder: AVAudioRecorder?
  private var player: AVAudioPlayer?
  private var draft: URL?
  private var recordedAt: Date?
  private var epoch = 0
  private var observers: [NSObjectProtocol] = []
  private var directory: URL {
    FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
      .appendingPathComponent("QyveilVoiceDrafts", isDirectory: true)
  }
  override init() {
    super.init()
    // Never recover an interrupted plaintext recording after a relaunch.
    try? FileManager.default.removeItem(at: directory)
    let center = NotificationCenter.default
    for name in [UIApplication.didEnterBackgroundNotification, AVAudioSession.interruptionNotification,
                 UIApplication.userDidTakeScreenshotNotification, UIScreen.capturedDidChangeNotification] {
      observers.append(center.addObserver(forName: name, object: nil, queue: .main) { [weak self] note in
        if !PrivacySession.captureEnabled &&
          (note.name == UIApplication.userDidTakeScreenshotNotification || note.name == UIScreen.capturedDidChangeNotification) { return }
        self?.discard()
      })
    }
    observers.append(center.addObserver(forName: UIApplication.willResignActiveNotification, object: nil, queue: .main) { [weak self] _ in
      // A microphone permission sheet comes before recorder creation.
      if self?.recorder != nil || self?.player != nil { self?.discard() }
    })
  }
  func start(completion: @escaping (Bool) -> Void) {
    discard()
    let mine = epoch
    AVAudioSession.sharedInstance().requestRecordPermission { [weak self] granted in
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
        guard let self, granted, self.epoch == mine, PrivacySession.safe else {
          completion(false); return
        }
        do {
          var folder = self.directory
          try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true,
            attributes: [.protectionKey: FileProtectionType.complete])
          var values = URLResourceValues(); values.isExcludedFromBackup = true
          try folder.setResourceValues(values)
          let url = folder.appendingPathComponent(UUID().uuidString + ".m4a")
          self.draft = url
          let session = AVAudioSession.sharedInstance()
          try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker])
          try session.setActive(true)
          let recorder = try AVAudioRecorder(url: url, settings: [
            AVFormatIDKey: kAudioFormatMPEG4AAC,
            AVSampleRateKey: 24000,
            AVNumberOfChannelsKey: 1,
            AVEncoderBitRateKey: 24000,
            AVEncoderAudioQualityKey: AVAudioQuality.medium.rawValue
          ])
          self.recorder = recorder
          guard recorder.prepareToRecord() else { throw self.error() }
          try FileManager.default.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: url.path)
          guard recorder.record(forDuration: 300) else { throw self.error() }
          self.recordedAt = Date()
          completion(true)
        } catch { self.discard(); completion(false) }
      }
    }
  }
  func status() -> [String: Any] {
    let recording = recorder?.isRecording == true
    var seconds = recorder?.currentTime ?? 0
    if !recording, let url = draft, let value = try? AVAudioPlayer(contentsOf: url) { seconds = value.duration }
    return ["seconds": min(300, max(0, seconds)), "recording": recording,
            "playing": player?.isPlaying == true]
  }
  func stop() throws -> [String: Any] {
    recorder?.stop(); recorder = nil
    guard PrivacySession.safe, let url = draft, let recordedAt else { throw error() }
    let bytes = try Data(contentsOf: url)
    let audio = try AVAudioPlayer(data: bytes)
    guard !bytes.isEmpty, bytes.count <= 1048576, audio.duration > 0,
          audio.duration <= 300.5 else { discard(); throw error() }
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    let formatter = DateFormatter()
    formatter.locale = Locale(identifier: "en_US_POSIX")
    formatter.calendar = Calendar(identifier: .gregorian)
    formatter.timeZone = .current
    formatter.dateFormat = "yyyy-MM-dd_HHmmss"
    let seconds = max(1, Int(min(300, audio.duration).rounded()))
    let name = "\(formatter.string(from: recordedAt))_\(seconds)s.m4a"
    return ["base64": bytes.base64EncodedString(), "name": name,
            "size": bytes.count, "duration": min(300, audio.duration)]
  }
  func preview() -> Bool {
    guard PrivacySession.safe, recorder?.isRecording != true, let url = draft else { return false }
    do {
      stopPreview()
      try AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio)
      try AVAudioSession.sharedInstance().setActive(true)
      player = try AVAudioPlayer(contentsOf: url)
      return player?.play() == true
    } catch { stopPreview(); return false }
  }
  func stopPreview() {
    player?.stop(); player = nil
    if recorder?.isRecording != true {
      try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
  }
  func discard() {
    epoch += 1
    recorder?.stop(); recorder = nil
    stopPreview()
    if let url = draft { try? FileManager.default.removeItem(at: url) }
    draft = nil
    recordedAt = nil
  }
  func cancelActive() {
    if recorder != nil || player != nil { discard() }
  }
  private func error() -> NSError { NSError(domain: "QyveilVoice", code: 1) }
}

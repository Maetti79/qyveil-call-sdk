import ExpoModulesCore
import AVFoundation
import UIKit
// The C codec is an implementation detail of this pod. Its module map is
// supplied only when compiling this target, not to the app's Expo provider.
// A normal import leaks the C-module dependency into the serialized Swift
// module and breaks consumers that correctly import only QyveilRatchetProbe.
@_implementationOnly import QyveilAudioCore

private enum AudioFailure: Error { case unavailable, invalid, interrupted }

/// Foreground transport only. No message keys, PIN, Read, or network APIs.
private final class AudioController {
  var event: (([String: Any]) -> Void)?
  private var engine: AVAudioEngine?
  private var player: AVAudioPlayerNode?
  private var timer: DispatchSourceTimer?
  private var observers: [NSObjectProtocol] = []
  private let lock = NSLock()
  private let dsp = DispatchQueue(label: "qyveil.audio.dsp", qos: .userInitiated)
  private var generation = 0
  private var ring: [Float] = []
  private var decoding = false
  private var tapInstalled = false
  private func current() -> Int { lock.lock(); defer { lock.unlock() }; return generation }
  func installObservers() {
    for name in [UIApplication.didEnterBackgroundNotification, AVAudioSession.interruptionNotification, AVAudioSession.routeChangeNotification] {
      observers.append(NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] note in
        if name == AVAudioSession.routeChangeNotification {
          let reason = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt
          if reason != AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue &&
             reason != AVAudioSession.RouteChangeReason.newDeviceAvailable.rawValue { return }
        }
        guard let self = self, self.engine != nil else { return }
        self.stop(); self.event?(["kind": "stopped"])
      })
    }
  }
  func dispose() {
    observers.forEach { NotificationCenter.default.removeObserver($0) }; observers.removeAll()
    DispatchQueue.main.async { self.stop() }
  }
  /// All AVAudioEngine lifecycle operations run on main.
  func stop() {
    lock.lock(); generation += 1; ring.removeAll(); decoding = false; lock.unlock()
    timer?.cancel(); timer = nil
    player?.stop(); player = nil
    if tapInstalled { engine?.inputNode.removeTap(onBus: 0); tapInstalled = false }
    engine?.stop(); engine = nil
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }
  func play(_ frames: [String], profile: Int32 = 0, promise: Promise) {
    stop()
    let epoch = current(), cap = Int(qaudio_profile_capacity(profile)), count = Int(qaudio_profile_samples(profile)), gap = 12000
    guard cap >= 112, count >= 4800, !frames.isEmpty, frames.count <= 128, frames.count * (count + gap) <= 48000 * 120 else {
      promise.reject("AUDIO_SIZE", "Audio packet is too large"); return
    }
    dsp.async {
      do {
        var pcm = [Float](repeating: 0, count: frames.count * (count + gap))
        for (index, frame) in frames.enumerated() {
          guard self.current() == epoch else { throw AudioFailure.interrupted }
          guard let data = Data(base64Encoded: frame), data.count == cap else { throw AudioFailure.invalid }
          let result = data.withUnsafeBytes { bytes in pcm.withUnsafeMutableBufferPointer { samples in
            qaudio_profile_encode(profile, bytes.bindMemory(to: UInt8.self).baseAddress, Int32(cap),
              samples.baseAddress!.advanced(by: index * (count + gap)), Int32(count))
          } }
          guard result == Int32(count) else { throw AudioFailure.invalid }
        }
        DispatchQueue.main.async {
          do {
            guard self.current() == epoch, UIApplication.shared.applicationState == .active else { throw AudioFailure.interrupted }
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playback, mode: .default)
            try session.setPreferredSampleRate(48000); try session.setActive(true)
            guard let format = AVAudioFormat(standardFormatWithSampleRate: 48000, channels: 1),
              let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(pcm.count)) else { throw AudioFailure.unavailable }
            buffer.frameLength = AVAudioFrameCount(pcm.count)
            pcm.withUnsafeBufferPointer { buffer.floatChannelData![0].update(from: $0.baseAddress!, count: pcm.count) }
            let engine = AVAudioEngine(), player = AVAudioPlayerNode()
            engine.attach(player); engine.connect(player, to: engine.mainMixerNode, format: format)
            self.engine = engine; self.player = player
            player.scheduleBuffer(buffer, at: nil, options: .loops)
            try engine.start(); player.play()
            self.event?(["kind": "playing"]); promise.resolve()
          } catch { if self.current() == epoch { self.stop() }; promise.reject("AUDIO_PLAY", "Audio playback unavailable") }
        }
      } catch { promise.reject("AUDIO_ENCODE", "Audio encoding interrupted or unavailable") }
    }
  }
  func listen(profile: Int32 = 0, promise: Promise) {
    stop()
    let samples = Int(qaudio_profile_samples(profile)), capacity = Int(qaudio_profile_capacity(profile))
    guard samples >= 4800, capacity >= 112 else { promise.reject("AUDIO_PROFILE", "Unsupported audio profile"); return }
    let epoch = current()
    AVAudioSession.sharedInstance().requestRecordPermission { granted in
      DispatchQueue.main.async {
        do {
          guard self.current() == epoch, granted, UIApplication.shared.applicationState == .active else { throw AudioFailure.unavailable }
          let session = AVAudioSession.sharedInstance()
          try session.setCategory(.playAndRecord, mode: .measurement, options: [.defaultToSpeaker])
          try session.setPreferredSampleRate(48000); try session.setActive(true)
          let engine = AVAudioEngine(), input = engine.inputNode
          let format = input.outputFormat(forBus: 0)
          guard format.sampleRate == 48000, format.channelCount >= 1 else { throw AudioFailure.unavailable }
          self.engine = engine
          input.installTap(onBus: 0, bufferSize: 4096, format: format) { [weak self] buffer, _ in
            guard let self = self, let channel = buffer.floatChannelData?[0] else { return }
            self.lock.lock(); defer { self.lock.unlock() }
            guard self.generation == epoch else { return }
            self.ring.append(contentsOf: UnsafeBufferPointer(start: channel, count: Int(buffer.frameLength)))
            let limit = samples * 2 + 12000
            if self.ring.count > limit { self.ring.removeFirst(self.ring.count - limit) }
          }
          self.tapInstalled = true
          try engine.start()
          let timer = DispatchSource.makeTimerSource(queue: .main)
          timer.schedule(deadline: .now() + 0.6, repeating: 0.6)
          timer.setEventHandler { [weak self] in self?.decode(epoch, profile: profile, samples: samples, capacity: capacity) }; self.timer = timer; timer.resume()
          promise.resolve()
        } catch { if self.current() == epoch { self.stop() }; promise.reject("AUDIO_MIC", "Microphone unavailable; use the built-in 48 kHz audio route") }
      }
    }
  }
  private func decode(_ epoch: Int, profile: Int32, samples: Int, capacity: Int) {
    lock.lock()
    guard generation == epoch, !decoding, ring.count >= samples + 12000 else { lock.unlock(); return }
    let pcm = ring; decoding = true; lock.unlock()
    dsp.async {
      var bytes = [UInt8](repeating: 0, count: capacity)
      let n = pcm.withUnsafeBufferPointer { input in bytes.withUnsafeMutableBufferPointer { out in
        qaudio_profile_decode(profile, input.baseAddress, Int32(pcm.count), out.baseAddress, Int32(capacity))
      } }
      self.lock.lock(); let valid = self.generation == epoch
      if valid { self.decoding = false }; self.lock.unlock()
      if valid, n > 0 {
        let encoded = Data(bytes).base64EncodedString()
        DispatchQueue.main.async { if self.current() == epoch { self.event?(["kind": "frame", "frame": encoded]) } }
      }
    }
  }
}

public final class QyveilAudioModule: Module {
  private let controller = AudioController()
  public func definition() -> ModuleDefinition {
    Name("QyveilAudio")
    Constants(["version": 2])
    Events("change")
    OnCreate {
      self.controller.event = { [weak self] value in self?.sendEvent("change", value) }
      self.controller.installObservers()
    }
    OnDestroy { self.controller.dispose() }
    AsyncFunction("capacity") { Int(qaudio_capacity()) }
    AsyncFunction("profileInfo") { (profile: Int32) -> [String: Int] in
      ["capacity": Int(qaudio_profile_capacity(profile)), "samples": Int(qaudio_profile_samples(profile)),
       "low": Int(qaudio_profile_low(profile)), "high": Int(qaudio_profile_high(profile))]
    }
    AsyncFunction("playProfile") { (frames: [String], profile: Int32, promise: Promise) in
      DispatchQueue.main.async { self.controller.play(frames, profile: profile, promise: promise) }
    }
    AsyncFunction("listenProfile") { (profile: Int32, promise: Promise) in
      DispatchQueue.main.async { self.controller.listen(profile: profile, promise: promise) }
    }
    AsyncFunction("play") { (frames: [String], promise: Promise) in
      DispatchQueue.main.async { self.controller.play(frames, promise: promise) }
    }
    AsyncFunction("listen") { (promise: Promise) in
      DispatchQueue.main.async { self.controller.listen(promise: promise) }
    }
    AsyncFunction("stop") { (promise: Promise) in
      DispatchQueue.main.async { self.controller.stop(); promise.resolve() }
    }
  }
}

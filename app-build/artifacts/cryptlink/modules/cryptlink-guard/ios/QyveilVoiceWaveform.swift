import UIKit
import AudioToolbox

// Decode only while the protected player is open. No plaintext file or bridge
// payload is created; cancellation stops the bounded PCM read on revocation.
final class QyveilWaveformTask {
  private let lock = NSLock()
  private var stopped = false
  func cancel() { lock.lock(); stopped = true; lock.unlock() }
  private var cancelled: Bool {
    lock.lock(); defer { lock.unlock() }; return stopped
  }
  func decode(bytes: Data, duration: Double, completion: @escaping ([Float]) -> Void) {
    DispatchQueue.global(qos: .userInitiated).async { [self] in
      guard !cancelled, bytes.count <= 1048576, duration > 0, duration <= 300.5 else { return }
      let source = bytes as NSData
      var file: AudioFileID?
      let opened = AudioFileOpenWithCallbacks(
        Unmanaged.passUnretained(source).toOpaque(),
        { context, position, requested, output, actual in
          let data = Unmanaged<NSData>.fromOpaque(context).takeUnretainedValue()
          guard position >= 0, position <= Int64(data.length) else {
            actual.pointee = 0; return kAudioFilePositionError
          }
          let count = min(Int(requested), data.length - Int(position))
          if count > 0 { output.copyMemory(from: data.bytes.advanced(by: Int(position)), byteCount: count) }
          actual.pointee = UInt32(count)
          return noErr
        }, nil,
        { context in Int64(Unmanaged<NSData>.fromOpaque(context).takeUnretainedValue().length) },
        nil, kAudioFileM4AType, &file)
      guard opened == noErr, let file else { return }
      defer { AudioFileClose(file); withExtendedLifetime(source) {} }
      var decoded: ExtAudioFileRef?
      guard ExtAudioFileWrapAudioFileID(file, false, &decoded) == noErr, let decoded else { return }
      defer { ExtAudioFileDispose(decoded) }
      let rate = 12000.0
      var format = AudioStreamBasicDescription(mSampleRate: rate,
        mFormatID: kAudioFormatLinearPCM, mFormatFlags: kAudioFormatFlagsNativeFloatPacked,
        mBytesPerPacket: 4, mFramesPerPacket: 1, mBytesPerFrame: 4,
        mChannelsPerFrame: 1, mBitsPerChannel: 32, mReserved: 0)
      guard ExtAudioFileSetProperty(decoded, kExtAudioFileProperty_ClientDataFormat,
        UInt32(MemoryLayout<AudioStreamBasicDescription>.size), &format) == noErr else { return }
      let bucketCount = 64, blockSize = 2048
      let expectedFrames = max(1, Int((duration * rate).rounded()))
      let frameLimit = Int(301 * rate)
      var peaks = [Float](repeating: 0, count: bucketCount)
      var buffer = [Float](repeating: 0, count: blockSize)
      defer { buffer.withUnsafeMutableBytes { $0.initializeMemory(as: UInt8.self, repeating: 0) } }
      var offset = 0
      while !cancelled && offset < frameLimit {
        var count = UInt32(min(blockSize, frameLimit - offset))
        let result = buffer.withUnsafeMutableBytes { raw -> OSStatus in
          var list = AudioBufferList(mNumberBuffers: 1,
            mBuffers: AudioBuffer(mNumberChannels: 1, mDataByteSize: UInt32(raw.count), mData: raw.baseAddress))
          return ExtAudioFileRead(decoded, &count, &list)
        }
        guard result == noErr else { return }
        if count == 0 { break }
        for index in 0..<Int(count) {
          let value = buffer[index]
          if value.isFinite {
            let bucket = min(bucketCount - 1, (offset + index) * bucketCount / expectedFrames)
            peaks[bucket] = max(peaks[bucket], min(1, abs(value)))
          }
        }
        offset += Int(count)
      }
      guard !cancelled, offset > 0 else { return }
      let maximum = peaks.max() ?? 0
      if maximum > 0 { peaks = peaks.map { $0 / maximum } }
      DispatchQueue.main.async { [self] in if !cancelled { completion(peaks) } }
    }
  }
}

final class QyveilVoiceWaveform: UIView {
  var peaks: [Float] = [] { didSet { setNeedsDisplay() } }
  var progress: CGFloat = 0 { didSet { setNeedsDisplay() } }
  var accent: UIColor = VoicePlaybackInk.primary { didSet { setNeedsDisplay() } }
  override init(frame: CGRect) {
    super.init(frame: frame)
    backgroundColor = .clear
    isAccessibilityElement = true
    accessibilityTraits = .updatesFrequently
  }
  required init?(coder: NSCoder) { fatalError("init(coder:) unavailable") }
  override func draw(_ rect: CGRect) {
    guard let context = UIGraphicsGetCurrentContext(), bounds.width > 0 else { return }
    let path = UIBezierPath()
    if peaks.isEmpty {
      // Honest progress fallback while decoding or if a decoder is unavailable.
      path.append(UIBezierPath(roundedRect: CGRect(x: 0, y: bounds.midY - 2,
        width: bounds.width, height: 4), cornerRadius: 2))
    } else {
      let step = bounds.width / CGFloat(peaks.count)
      for (index, peak) in peaks.enumerated() {
        let height = max(3, CGFloat(peak) * max(3, bounds.height - 8))
        path.append(UIBezierPath(roundedRect: CGRect(x: CGFloat(index) * step,
          y: bounds.midY - height / 2, width: max(1, step - 2), height: height), cornerRadius: 1.5))
      }
    }
    VoicePlaybackInk.muted.withAlphaComponent(0.4).setFill(); path.fill()
    context.saveGState()
    context.clip(to: CGRect(x: 0, y: 0, width: bounds.width * min(1, max(0, progress)), height: bounds.height))
    accent.setFill(); path.fill()
    context.restoreGState()
  }
  func clear() { peaks = []; progress = 0; accessibilityValue = nil }
}

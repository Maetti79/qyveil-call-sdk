import Foundation

// Count distinct, actually played timeline intervals, never seeks, pauses or
// repeated playback of the same segment. A new viewing session starts at zero.
struct QyveilPlaybackCoverage {
  let duration: Double
  private var ranges: [(Double, Double)] = []
  private var previous: (Double, Double, Bool)?
  init(duration: Double) { self.duration = duration }
  mutating func discontinuity(position: Double, clock: Double, playing: Bool) {
    guard position.isFinite, clock.isFinite else { previous = nil; return }
    previous = (min(duration, max(0, position)), clock, playing)
  }
  mutating func sample(position: Double, clock: Double, playing: Bool, ended: Bool = false) -> Bool {
    guard duration.isFinite, duration > 0, position.isFinite, clock.isFinite else { return false }
    let at = min(duration, max(0, position))
    defer { previous = (at, clock, playing) }
    if let (last, time, active) = previous {
      let delta = at - last, elapsed = clock - time
      if active && elapsed >= 0 && delta > 0 && delta <= elapsed + 0.1 {
        var start = last, end = at
        var merged: [(Double, Double)] = []
        for (a, b) in ranges {
          if b < start { merged.append((a,b)) }
          else if end < a { merged.append((start,end)); start = a; end = b }
          else { start = min(start,a); end = max(end,b) }
        }
        merged.append((start,end))
        if merged.count <= 128 { ranges = merged }
      }
    }
    let played = ranges.reduce(0) { $0 + $1.1 - $1.0 }
    return duration < 5 ? ended && played >= duration - 0.000001 : played >= duration * 0.95
  }
}

// Foundation-free state machine, executable on the Linux Swift host.
// This is backup/lifecycle policy, not evidence of iOS capture protection.
struct WalletOnboardingPolicy {
    enum Stage { case pin, words, challenge, saving, done, cancelled }
    private(set) var stage = Stage.pin
    private(set) var challenge: [Int] = []
    private var failures = 0
    private var started: Double = 0

    mutating func showWords(now: Double) -> Bool {
        guard stage == .pin, now.isFinite, now >= 0 else { return false }
        started = now; stage = .words
        return true
    }
    func current(now: Double) -> Bool {
        now.isFinite && now >= started && now - started < 600 &&
            stage != .done && stage != .cancelled
    }
    mutating func ask(_ indices: [Int], now: Double) -> Bool {
        guard stage == .words, current(now: now), indices.count == 3,
              Set(indices).count == 3, indices.allSatisfy({ (0..<24).contains($0) })
        else { cancel(); return false }
        challenge = indices; stage = .challenge
        return true
    }
    mutating func verify(_ answers: [String], words: [String], now: Double) -> Bool {
        guard stage == .challenge, current(now: now), words.count == 24,
              answers.count == 3 else { cancel(); return false }
        guard zip(challenge, answers).allSatisfy({ words[$0.0] == $0.1 }) else {
            failures += 1
            if failures >= 3 { cancel() }
            return false
        }
        stage = .saving
        return true
    }
    mutating func complete(now: Double) -> Bool {
        guard stage == .saving, current(now: now) else { cancel(); return false }
        stage = .done; challenge = []
        return true
    }
    mutating func cancel() { stage = .cancelled; challenge = []; failures = 0 }
}

enum WalletPublicAddress {
    // Stellar StrKey G-account: version 6<<3, raw Ed25519 key, CRC16-XModem LE,
    // RFC4648 base32, no padding. No secret StrKey encoder is exposed.
    static func encode(_ key: [UInt8]) -> String? {
        guard key.count == 32 else { return nil }
        var payload = [UInt8(48)] + key
        var crc: UInt16 = 0
        for byte in payload {
            crc ^= UInt16(byte) << 8
            for _ in 0..<8 { crc = crc & 0x8000 == 0 ? crc << 1 : (crc << 1) ^ 0x1021 }
        }
        payload += [UInt8(crc & 0xff), UInt8(crc >> 8)]
        let alphabet = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".utf8)
        var output: [UInt8] = [], accumulator: UInt32 = 0, bits = 0
        for byte in payload {
            accumulator = (accumulator << 8) | UInt32(byte)
            bits += 8
            while bits >= 5 {
                bits -= 5
                output.append(alphabet[Int((accumulator >> bits) & 31)])
            }
        }
        if bits > 0 { output.append(alphabet[Int((accumulator << (5 - bits)) & 31)]) }
        return String(decoding: output, as: UTF8.self)
    }
}

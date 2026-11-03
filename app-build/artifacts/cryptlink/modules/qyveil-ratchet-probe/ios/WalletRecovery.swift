import Foundation
import CryptoKit
import CommonCrypto
import Security

// Native-only BIP-39 / SEP-5 primitive. No Expo bridge, network, clipboard,
// persistence or signing. Secret material must never be returned to JavaScript.
// Generation is always 24 English words, empty BIP-39 passphrase, account 0.
// Recovery also accepts standard 12/15/18/21-word English phrases and an
// explicitly supplied BIP-39 passphrase; that is NOT the Qyveil app PIN.
enum WalletRecoveryError: Error { case dictionary, phrase, entropy, derivation }

enum WalletRecovery {
    static let dictionarySHA256 = "2f5eed53a4727b4bf8880d8f3f199efc90e58503646d9ff8eff3a2ed3b24dbda"

    struct Material {
        // All internal. String/Data copies are best-effort cleared, not a
        // guarantee of whole-process erasure.
        private(set) var words: [String]
        private(set) var seed: Data
        mutating func clear() {
            seed.resetBytes(in: 0..<seed.count)
            words.removeAll(keepingCapacity: false)
        }
    }

    static func dictionary(_ data: Data) throws -> [String] {
        guard data.count < 20_000,
              SHA256.hash(data: data).map({ String(format: "%02x", $0) }).joined() == dictionarySHA256,
              let text = String(data: data, encoding: .utf8) else { throw WalletRecoveryError.dictionary }
        let words = text.split(separator: "\n").map(String.init)
        guard words.count == 2048, Set(words).count == 2048, words == words.sorted()
        else { throw WalletRecoveryError.dictionary }
        return words
    }

    static func bundledDictionary() throws -> [String] {
        // Resource is bundled with the pod, never downloaded at runtime.
        guard let bundleURL = Bundle(for: WalletRecoveryBundle.self)
                .url(forResource: "QyveilWalletRecovery", withExtension: "bundle"),
              let bundle = Bundle(url: bundleURL),
              let url = bundle.url(forResource: "bip39-english", withExtension: "txt")
        else { throw WalletRecoveryError.dictionary }
        return try dictionary(Data(contentsOf: url, options: .mappedIfSafe))
    }

    static func generate(words: [String]) throws -> Material {
        var entropy = Data(count: 32)
        defer { entropy.resetBytes(in: 0..<entropy.count) }
        guard entropy.withUnsafeMutableBytes({
            SecRandomCopyBytes(kSecRandomDefault, 32, $0.baseAddress!)
        }) == errSecSuccess else { throw WalletRecoveryError.entropy }
        let phrase = try mnemonic(entropy: entropy, words: words)
        return try recover(phrase.joined(separator: " "), words: words)
    }

    static func mnemonic(entropy: Data, words: [String]) throws -> [String] {
        guard [16, 20, 24, 28, 32].contains(entropy.count), words.count == 2048,
              Set(words).count == 2048 else { throw WalletRecoveryError.entropy }
        let checksumBits = entropy.count / 4
        let checksum = Array(SHA256.hash(data: entropy))[0]
        var bytes = Array(entropy)
        defer { bytes.withUnsafeMutableBytes { $0.initializeMemory(as: UInt8.self, repeating: 0) } }
        bytes.append(checksum)
        var result: [String] = []
        for offset in stride(from: 0, to: entropy.count * 8 + checksumBits, by: 11) {
            var index = 0
            for bit in offset..<(offset + 11) {
                index = (index << 1) | Int((bytes[bit / 8] >> (7 - bit % 8)) & 1)
            }
            result.append(words[index])
        }
        return result
    }

    static func validatedWords(_ phrase: String, words: [String]) throws -> [String] {
        guard phrase.utf8.count <= 512, words.count == 2048,
              Set(words).count == 2048 else { throw WalletRecoveryError.phrase }
        let normalized = phrase.decomposedStringWithCompatibilityMapping
        let input = normalized.split(whereSeparator: { $0.isWhitespace }).map(String.init)
        guard [12, 15, 18, 21, 24].contains(input.count),
              input.allSatisfy({ $0.utf8.allSatisfy { (97...122).contains($0) } })
        else { throw WalletRecoveryError.phrase }
        let index = Dictionary(uniqueKeysWithValues: words.enumerated().map { ($1, $0) })
        let entropyBits = input.count * 11 * 32 / 33
        var entropy = Data(repeating: 0, count: entropyBits / 8)
        defer { entropy.resetBytes(in: 0..<entropy.count) }
        for (wordIndex, word) in input.enumerated() {
            guard let value = index[word] else { throw WalletRecoveryError.phrase }
            for bit in 0..<11 {
                let target = wordIndex * 11 + bit
                if target < entropyBits {
                    entropy[target / 8] |= UInt8((value >> (10 - bit)) & 1) << (7 - target % 8)
                }
            }
        }
        guard try mnemonic(entropy: entropy, words: words) == input else { throw WalletRecoveryError.phrase }
        return input
    }

    // SLIP-0010 hardened path m/44'/148'/0'. Testnet and Mainnet use the SAME
    // standardized path, not a proprietary network-dependent derivation.
    // Independently created wallets get independent random phrases.
    static func recover(_ phrase: String, words: [String], passphrase: String = "") throws -> Material {
        let validated = try validatedWords(phrase, words: words)
        guard passphrase.utf8.count <= 1024 else { throw WalletRecoveryError.phrase }
        var password = Data(validated.joined(separator: " ").utf8)
        var salt = Data(("mnemonic" + passphrase.decomposedStringWithCompatibilityMapping).utf8)
        var bip39Seed = Data(count: 64)
        defer {
            password.resetBytes(in: 0..<password.count)
            salt.resetBytes(in: 0..<salt.count)
            bip39Seed.resetBytes(in: 0..<bip39Seed.count)
        }
        let result = password.withUnsafeBytes { p in
            salt.withUnsafeBytes { s in
                bip39Seed.withUnsafeMutableBytes { out in
                    CCKeyDerivationPBKDF(CCPBKDFAlgorithm(kCCPBKDF2),
                        p.bindMemory(to: Int8.self).baseAddress!, password.count,
                        s.bindMemory(to: UInt8.self).baseAddress!, salt.count,
                        CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA512), 2048,
                        out.bindMemory(to: UInt8.self).baseAddress!, 64)
                }
            }
        }
        guard result == kCCSuccess else { throw WalletRecoveryError.derivation }
        var derived = Data(HMAC<SHA512>.authenticationCode(for: bip39Seed,
            using: SymmetricKey(data: Data("ed25519 seed".utf8))))
        defer { derived.resetBytes(in: 0..<derived.count) }
        for component in [UInt32(44), 148, 0] {
            var input = Data([0])
            input.append(derived.prefix(32))
            let hardened = component | 0x80000000
            input.append(contentsOf: [24, 16, 8, 0].map { UInt8((hardened >> $0) & 0xff) })
            let next = Data(HMAC<SHA512>.authenticationCode(for: input,
                using: SymmetricKey(data: Data(derived.suffix(32)))))
            input.resetBytes(in: 0..<input.count)
            derived.resetBytes(in: 0..<derived.count)
            derived = next
        }
        return Material(words: validated, seed: Data(derived.prefix(32)))
    }
}

private final class WalletRecoveryBundle: NSObject {}

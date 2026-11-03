import Foundation
import CryptoKit

// Public, fixed SEP-5 test vectors, NEVER real wallet material.
func expect(_ condition: Bool, _ message: String) {
    if !condition { fatalError(message) }
}
func hex(_ data: Data) -> String { data.map { String(format: "%02x", $0) }.joined() }
func rejects(_ body: () throws -> Void) {
    do { try body(); fatalError("expected rejection") } catch {}
}
let dictionaryPath = CommandLine.arguments[1]
let bytes = try Data(contentsOf: URL(fileURLWithPath: dictionaryPath))
let words = try WalletRecovery.dictionary(bytes)
expect(words.count == 2048, "official English dictionary")
rejects { _ = try WalletRecovery.dictionary(Data("wrong".utf8)) }
var changed = bytes
changed[0] ^= 1
rejects { _ = try WalletRecovery.dictionary(changed) }
let vectors: [(String, String, String)] = [
    ("illness spike retreat truth genius clock brain pass fit cave bargain toe", "",
     "4d691bc19b44a1383b1a0a130aaca3e05c3c1a371dbe45930ef9b761f7a74691"),
    ("bench hurt jump file august wise shallow faculty impulse spring exact slush thunder author capable act festival slice deposit sauce coconut afford frown better", "",
     "0964555baada44eec44c73781860975b536838960658c8fc32ab3976376d483e"),
    ("cable spray genius state float twenty onion head street palace net private method loan turn phrase state blanket interest dry amazing dress blast tube",
     "p4ssphr4se", "0b699af597c8b6345722cb61172e7b0f4cf577684d4ac458d94eb2beeae41f7c"),
    ("abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about", "",
     "695db2365365e06159f13cc752a5d3b0c7376c45012b2f695e3a4da2434948bc"),
]
for (phrase, passphrase, expected) in vectors {
    var material = try WalletRecovery.recover(phrase, words: words, passphrase: passphrase)
    expect(hex(material.seed) == expected, "SEP-5 primary Ed25519 seed must match independent official vector")
    expect(material.words.joined(separator: " ") == phrase, "normalized phrase")
    material.clear()
    expect(material.seed.allSatisfy { $0 == 0 } && material.words.isEmpty, "best-effort clear")
}
for size in [16, 20, 24, 28, 32] {
    var entropy = Data(repeating: 0, count: size)
    let phrase = try WalletRecovery.mnemonic(entropy: entropy, words: words)
    expect(try WalletRecovery.validatedWords(phrase.joined(separator: "\n"), words: words) == phrase, "all standard lengths")
    var invalid = phrase
    invalid[invalid.count - 1] = "abandon"
    rejects { _ = try WalletRecovery.validatedWords(invalid.joined(separator: " "), words: words) }
    entropy.resetBytes(in: 0..<entropy.count)
}
let zero = try WalletRecovery.mnemonic(entropy: Data(repeating: 0, count: 32), words: words)
expect(zero == Array(repeating: "abandon", count: 23) + ["art"], "BIP39 zero-entropy 24-word vector")
for phrase in ["abandon", String(repeating: "abandon ", count: 25),
               vectors[0].0.uppercased(), "notaword " + vectors[0].0,
               String(repeating: "x", count: 513)] {
    rejects { _ = try WalletRecovery.recover(phrase, words: words) }
}
rejects { _ = try WalletRecovery.mnemonic(entropy: Data(repeating: 0, count: 31), words: words) }
var n1 = try WalletRecovery.recover(vectors[0].0, words: words, passphrase: "\u{00e9}")
var n2 = try WalletRecovery.recover(vectors[0].0, words: words, passphrase: "e\u{0301}")
expect(n1.seed == n2.seed, "BIP39 NFKD passphrase normalization")
n1.clear(); n2.clear()
var first = try WalletRecovery.generate(words: words)
var second = try WalletRecovery.generate(words: words)
expect(first.words.count == 24 && first.seed.count == 32, "native generation uses 256-bit entropy and primary SEP5 key")
expect(first.seed != second.seed, "independent generations")
first.clear(); second.clear()
print("PASS Apple WalletRecovery: official SEP-5/BIP39 vectors, strict checksum, phrase lengths, NFKD, pinned dictionary, native generation. Not UIKit/Keychain/backup UI or signed-device evidence.")

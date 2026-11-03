// A constrained Stellar classic XDR builder, NOT cryptographic primitives,
// a signer, an arbitrary-XDR parser or an Expo API. No keys or network I/O.
// Only one native-constructed Payment or explicit XLM CreateAccount operation.
// Wire format: https://github.com/stellar/stellar-xdr/blob/master/Stellar-transaction.x
enum WalletTransactionError: Error { case invalid }

// Native-only public signed transaction data; never includes seed/PIN/root.
struct WalletSignedPayment {
    let transaction: WalletTransaction
    let hash: String
    let envelope: String
}

enum WalletChain: String, CaseIterable {
    case testnet, mainnet
    var passphrase: String {
        self == .testnet ? "Test SDF Network ; September 2015" : "Public Global Stellar Network ; September 2015"
    }
    func issuer(_ code: String) throws -> String? {
        if code == "XLM" { return nil }
        switch (self, code) {
        case (.testnet, "USDC"): return "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5"
        case (.testnet, "EURC"): return "GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO"
        case (.mainnet, "USDC"): return "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN"
        case (.mainnet, "EURC"): return "GDHU6WRG4IEQXM5NZ4BMPKOXHW76MZM4Y2IEMFDVXBSDP6SJY4ITNPP2"
        default: throw WalletTransactionError.invalid
        }
    }
}

struct WalletTransaction {
    enum Memo {
        case none, text(String), id(String)
    }
    let network: WalletChain
    let source: String
    let destination: String
    let asset: String
    let amount: Int64
    let sequence: Int64
    let fee: UInt32
    let maxTime: UInt64
    let memo: Memo
    let activate: Bool
    let trustline: Bool
    private let bytes: [UInt8]

    static func publicKey(_ address: String) throws -> [UInt8] {
        let alphabet = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".utf8)
        guard address.utf8.count == 56 else { throw WalletTransactionError.invalid }
        var accumulator: UInt32 = 0, bits = 0, raw: [UInt8] = []
        for character in address.utf8 {
            guard let index = alphabet.firstIndex(of: character) else { throw WalletTransactionError.invalid }
            accumulator = accumulator << 5 | UInt32(index)
            bits += 5
            if bits >= 8 { bits -= 8; raw.append(UInt8((accumulator >> bits) & 255)) }
        }
        guard raw.count == 35, bits == 0, raw[0] == 48 else { throw WalletTransactionError.invalid }
        let key = Array(raw[1..<33])
        guard WalletPublicAddress.encode(key) == address else { throw WalletTransactionError.invalid }
        return key
    }
    static func positiveStroops(_ decimal: String) throws -> Int64 {
        guard decimal.utf8.count <= 20 else { throw WalletTransactionError.invalid }
        let parts = decimal.split(separator: ".", omittingEmptySubsequences: false)
        guard (1...2).contains(parts.count), !parts[0].isEmpty,
              parts[0].count == 1 || parts[0].first != "0",
              decimal.utf8.allSatisfy({ $0 == 46 || (48...57).contains($0) }),
              parts.count == 1 || (1...7).contains(parts[1].count)
        else { throw WalletTransactionError.invalid }
        let fraction = parts.count == 2 ? String(parts[1]) : ""
        let digits = String(parts[0]) + fraction + String(repeating: "0", count: 7 - fraction.count)
        guard let value = Int64(digits), value > 0 else { throw WalletTransactionError.invalid }
        return value
    }
    private static func u32(_ value: UInt32) -> [UInt8] {
        [UInt8(value >> 24), UInt8((value >> 16) & 255), UInt8((value >> 8) & 255), UInt8(value & 255)]
    }
    private static func u64(_ value: UInt64) -> [UInt8] {
        u32(UInt32(value >> 32)) + u32(UInt32(value & 0xffffffff))
    }
    private static func account(_ key: [UInt8]) -> [UInt8] { u32(0) + key }
    private static func opaque(_ value: [UInt8]) -> [UInt8] {
        u32(UInt32(value.count)) + value + [UInt8](repeating: 0, count: (4 - value.count % 4) % 4)
    }
    init(network: WalletChain, source: String, destination: String, asset: String, amount: String,
         nextSequence: Int64, fee: UInt32, maxTime: UInt64, now: UInt64,
         memo: Memo = .none, activate: Bool = false, trustline: Bool = false) throws {
        let sourceKey = try Self.publicKey(source), destinationKey = try Self.publicKey(destination)
        let issuer = try network.issuer(asset)
        let amountValue = trustline ? 0 : try Self.positiveStroops(amount)
        guard (trustline ? source == destination && asset != "XLM" && !activate && amount == "0" : source != destination),
              nextSequence > 0, (100...10000).contains(fee),
              maxTime > now, maxTime - now <= 120,
              !activate || asset == "XLM",
              issuer != source, issuer != destination else { throw WalletTransactionError.invalid }
        let memoBytes: [UInt8]
        switch memo {
        case .none: memoBytes = Self.u32(0)
        case .text(let text):
            let raw = Array(text.utf8)
            guard !raw.isEmpty, raw.count <= 28, !text.unicodeScalars.contains(where: {
                $0.value < 32 || (127...159).contains($0.value) ||
                (0x202a...0x202e).contains($0.value) || (0x2066...0x2069).contains($0.value) || $0.value == 0xfffd
            }) else { throw WalletTransactionError.invalid }
            memoBytes = Self.u32(1) + Self.opaque(raw)
        case .id(let id):
            guard !id.isEmpty, id.utf8.count <= 20, id.utf8.allSatisfy({ (48...57).contains($0) }),
                  id.count == 1 || id.first != "0", let value = UInt64(id) else { throw WalletTransactionError.invalid }
            memoBytes = Self.u32(2) + Self.u64(value)
        }
        if activate || trustline {
            guard case .none = memo else { throw WalletTransactionError.invalid }
        }
        let assetBytes: [UInt8]
        if let issuer {
            guard asset.utf8.count == 4 else { throw WalletTransactionError.invalid }
            assetBytes = Self.u32(1) + Array(asset.utf8) + Self.account(try Self.publicKey(issuer))
        } else { assetBytes = Self.u32(0) }
        let operation: [UInt8]
        if trustline {
            operation = Self.u32(0) + Self.u32(6) + assetBytes + Self.u64(UInt64(Int64.max))
        } else {
            operation = Self.u32(0) + Self.u32(activate ? 0 : 1) + Self.account(destinationKey) +
                (activate ? [] : assetBytes) + Self.u64(UInt64(amountValue))
        }
        bytes = Self.account(sourceKey) + Self.u32(fee) + Self.u64(UInt64(nextSequence)) +
            Self.u32(1) + Self.u64(0) + Self.u64(maxTime) + memoBytes +
            Self.u32(1) + operation + Self.u32(0)
        self.network = network; self.source = source; self.destination = destination; self.asset = asset
        self.amount = amountValue; self.sequence = nextSequence; self.fee = fee
        self.maxTime = maxTime; self.memo = memo; self.activate = activate; self.trustline = trustline
    }
    var unsignedEnvelope: [UInt8] { Self.u32(2) + bytes + Self.u32(0) }
    func signedEnvelope(signature: [UInt8]) throws -> [UInt8] {
        guard signature.count == 64 else { throw WalletTransactionError.invalid }
        let key = try Self.publicKey(source)
        return Self.u32(2) + bytes + Self.u32(1) + Array(key.suffix(4)) + Self.opaque(signature)
    }
    // Signature PREIMAGE only, not a signature. Network IDs are SHA-256 of
    // the fixed protocol passphrases and cross-checked against the SDK tests.
    // No caller-controlled network digest or arbitrary envelope is accepted.
    var signaturePayload: [UInt8] {
        let hex = network == .testnet ?
            "cee0302d59844d32bdca915c8203dd44b33fbb7edc19051ea37abedf28ecd472" :
            "7ac33997544e3175d266bd022439b22cdb16508c01163f26e5cb2a3e1045a979"
        let characters = Array(hex)
        let networkID = stride(from: 0, to: characters.count, by: 2).map {
            UInt8(String(characters[$0...($0 + 1)]), radix: 16)!
        }
        return networkID + Self.u32(2) + bytes
    }
}

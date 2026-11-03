import Foundation
import Security
import CryptoKit

// Internal custody component, deliberately NOT exported by the Expo module.
// No network I/O or raw-secret export. Opaque plans commit in the native foreground
// coordinator only after current normal-PIN and lifecycle checks.
enum WalletStorageNetwork: String, CaseIterable, Hashable { case testnet, mainnet }
enum WalletStoreError: Error, Equatable { case denied, invalid, unavailable, exists, recoveryUnavailable, recoveryMismatch }

protocol WalletRecordStorage {
    func load(_ network: WalletStorageNetwork) throws -> Data?
    func insert(_ network: WalletStorageNetwork, record: Data) throws
    func replace(_ network: WalletStorageNetwork, previous: Data, next: Data) throws
    func remove(_ network: WalletStorageNetwork, previous: Data) throws
}
extension WalletRecordStorage {
    func remove(_ network: WalletStorageNetwork, previous: Data) throws { throw WalletStoreError.unavailable }
}

// A separate service: message PanicClear and message erasure must never touch it.
// Keychain provides device-bound at-rest protection; the root is additionally
// PIN-wrapped with the existing native Argon2id envelope implementation.
final class KeychainWalletRecordStorage: WalletRecordStorage {
    private static let mutex = NSRecursiveLock()
    private func query(_ network: WalletStorageNetwork) -> [String: Any] { [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "Qyveil.stellar-wallet.seeds.v1",
        kSecAttrAccount as String: "seed.\(network.rawValue)",
        kSecAttrSynchronizable as String: false
    ] }
    func load(_ network: WalletStorageNetwork) throws -> Data? {
        Self.mutex.lock(); defer { Self.mutex.unlock() }
        var q = query(network)
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        let limit = 24576
        var result: CFTypeRef?
        let status = SecItemCopyMatching(q as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = result as? Data,
              !data.isEmpty, data.count <= limit else { throw WalletStoreError.unavailable }
        return data
    }
    func insert(_ network: WalletStorageNetwork, record: Data) throws {
        Self.mutex.lock(); defer { Self.mutex.unlock() }
        guard !record.isEmpty, record.count <= 24576 else { throw WalletStoreError.invalid }
        guard try load(network) == nil else { throw WalletStoreError.exists }
        var q = query(network)
        q[kSecValueData as String] = record
        q[kSecAttrAccessible as String] = kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly
        // No update-on-duplicate, replacement, repair or deletion fallback.
        guard SecItemAdd(q as CFDictionary, nil) == errSecSuccess else { throw WalletStoreError.unavailable }
        guard try load(network) == record else { throw WalletStoreError.unavailable }
    }
    func replace(_ network: WalletStorageNetwork, previous: Data, next: Data) throws {
        Self.mutex.lock(); defer { Self.mutex.unlock() }
        guard !next.isEmpty, next.count <= 24576,
              try load(network) == previous else { throw WalletStoreError.unavailable }
        let values: [String: Any] = [
            kSecValueData as String: next,
            kSecAttrAccessible as String: kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly
        ]
        guard SecItemUpdate(query(network) as CFDictionary, values as CFDictionary) == errSecSuccess,
              try load(network) == next else { throw WalletStoreError.unavailable }
    }
    func remove(_ network: WalletStorageNetwork, previous: Data) throws {
        Self.mutex.lock(); defer { Self.mutex.unlock() }
        guard try load(network) == previous else { throw WalletStoreError.denied }
        guard SecItemDelete(query(network) as CFDictionary) == errSecSuccess,
              try load(network) == nil else { throw WalletStoreError.unavailable }
    }
}

final class WalletSeedStore {
    struct PINChange {
        fileprivate let network: WalletStorageNetwork
        fileprivate let previous: Data
        fileprivate let next: Data
        fileprivate let compact: Data
    }
    private struct Record: Codable {
        let v: Int
        let network: String
        let roots: [String]
        let sealed: Data
        var recoveryBox: Data? = nil
    }
    private struct Payload: Codable {
        let v: Int
        var seed: Data
        let publicKey: Data
        let authorities: [String]
        var recoveryPhrase: String? = nil
    }
    private struct Opened {
        var root: Data
        var payload: Payload
        let matchedRoot: String
        mutating func wipe() {
            root.resetBytes(in: 0..<root.count)
            payload.seed.resetBytes(in: 0..<payload.seed.count)
            payload.recoveryPhrase = nil
        }
    }
    private let storage: WalletRecordStorage
    private let recoveryWords: () throws -> [String]
    init(storage: WalletRecordStorage = KeychainWalletRecordStorage(),
         recoveryWords: @escaping () throws -> [String] = WalletRecovery.bundledDictionary) {
        self.storage = storage
        self.recoveryWords = recoveryWords
    }
    private static func fingerprint(_ credential: Data) -> String {
        SHA256.hash(data: credential).map { String(format: "%02x", $0) }.joined()
    }
    private static func validPIN(_ pin: String) -> Bool {
        pin.utf8.count == 8 && pin.utf8.allSatisfy { (48...57).contains($0) }
    }
    private static func aad(_ network: WalletStorageNetwork, roots: [String], recoveryBox: Data? = nil) throws -> Data {
        var result = Data("Qyveil/stellar-wallet/seed/v1\u{0}".utf8)
        var fields: [String: Any] = ["network": network.rawValue, "roots": roots, "v": 1]
        if let recoveryBox {
            fields["v"] = 2
            fields["recoveryBox"] = recoveryBox.base64EncodedString()
        }
        result.append(try JSONSerialization.data(
            withJSONObject: fields,
            options: [.sortedKeys]))
        return result
    }
    private static func recoveryKey(_ seed: Data, network: WalletStorageNetwork) throws -> SymmetricKey {
        guard seed.count == 32 else { throw WalletStoreError.invalid }
        return HKDF<SHA256>.deriveKey(inputKeyMaterial: SymmetricKey(data: seed),
            salt: Data("Qyveil/stellar-wallet/recovery-root/v1".utf8),
            info: Data(network.rawValue.utf8), outputByteCount: 32)
    }
    private static func recoveryAAD(_ network: WalletStorageNetwork) -> Data {
        Data("Qyveil/stellar-wallet/recovery-root/v1\u{0}\(network.rawValue)".utf8)
    }
    private static func decode(_ raw: Data, network: WalletStorageNetwork) throws -> Record {
        guard raw.count <= 24576,
              let fields = try JSONSerialization.jsonObject(with: raw) as? [String: Any],
              (Set(fields.keys) == Set(["v", "network", "roots", "sealed"]) ||
               Set(fields.keys) == Set(["v", "network", "roots", "sealed", "recoveryBox"]))
        else { throw WalletStoreError.invalid }
        let r = try JSONDecoder().decode(Record.self, from: raw)
        guard (r.v == 1 && r.recoveryBox == nil && fields["recoveryBox"] == nil ||
               r.v == 2 && r.recoveryBox?.count == 60),
              r.network == network.rawValue, (1...2).contains(r.roots.count),
              Set(r.roots).count == r.roots.count,
              r.roots.allSatisfy({ !$0.isEmpty && $0.utf8.count <= 2048 && $0.utf8.allSatisfy { $0 < 128 } }),
              (28...8192).contains(r.sealed.count) else { throw WalletStoreError.invalid }
        return r
    }
    private static func seal(_ payload: Payload, root: Data,
                             roots: [String], network: WalletStorageNetwork) throws -> Data {
        guard root.count == 32 else { throw WalletStoreError.invalid }
        var plaintext = try JSONEncoder().encode(payload)
        defer { plaintext.resetBytes(in: 0..<plaintext.count) }
        guard let recoveryBox = try AES.GCM.seal(root, using: recoveryKey(payload.seed, network: network),
            authenticating: recoveryAAD(network)).combined else { throw WalletStoreError.invalid }
        let box = try AES.GCM.seal(plaintext, using: SymmetricKey(data: root),
                                   authenticating: aad(network, roots: roots, recoveryBox: recoveryBox))
        guard let combined = box.combined else { throw WalletStoreError.invalid }
        let raw = try JSONEncoder().encode(Record(v: 2, network: network.rawValue, roots: roots,
            sealed: combined, recoveryBox: recoveryBox))
        _ = try decode(raw, network: network)
        return raw
    }
    private static func payload(_ r: Record, root: Data, network: WalletStorageNetwork) throws -> Payload {
        var plaintext = try AES.GCM.open(AES.GCM.SealedBox(combined: r.sealed),
            using: SymmetricKey(data: root), authenticating: aad(network, roots: r.roots, recoveryBox: r.recoveryBox))
        defer { plaintext.resetBytes(in: 0..<plaintext.count) }
        guard plaintext.count <= 4096,
              let fields = try JSONSerialization.jsonObject(with: plaintext) as? [String: Any],
              (Set(fields.keys) == Set(["v", "seed", "publicKey", "authorities"]) ||
               Set(fields.keys) == Set(["v", "seed", "publicKey", "authorities", "recoveryPhrase"]))
        else { throw WalletStoreError.invalid }
        var result = try JSONDecoder().decode(Payload.self, from: plaintext)
        var transferred = false
        defer { if !transferred { result.seed.resetBytes(in: 0..<result.seed.count); result.recoveryPhrase = nil } }
        guard result.v == 1, result.seed.count == 32, result.publicKey.count == 32,
              result.recoveryPhrase == nil || (result.recoveryPhrase!.utf8.count <= 512 &&
                  result.recoveryPhrase!.utf8.allSatisfy { $0 == 32 || (97...122).contains($0) }),
              (1...2).contains(result.authorities.count),
              Set(result.authorities).count == result.authorities.count,
              result.authorities.allSatisfy({ $0.utf8.count == 64 && $0.utf8.allSatisfy {
                  (48...57).contains($0) || (97...102).contains($0)
              } }),
              try Curve25519.Signing.PrivateKey(rawRepresentation: result.seed).publicKey.rawRepresentation == result.publicKey
        else { throw WalletStoreError.invalid }
        transferred = true
        return result
    }
    private static func open(_ raw: Data, network: WalletStorageNetwork,
                             pin: String, credential: Data) throws -> Opened {
        guard validPIN(pin), !credential.isEmpty else { throw WalletStoreError.denied }
        let r = try decode(raw, network: network)
        // At most two independently PIN-wrapped copies of the SAME root:
        // current + prepared replacement. Old credentials survive a partial
        // multi-item PIN change; no plaintext root is ever in that plan.
        for wrapped in r.roots {
            var root: Data
            do { root = try unwrapMessageKey(pin: pin, wrapped: wrapped) }
            catch { continue }
            var transferred = false
            defer { if !transferred { root.resetBytes(in: 0..<root.count) } }
            guard root.count == 32 else { throw WalletStoreError.invalid }
            var payload = try Self.payload(r, root: root, network: network)
            var payloadTransferred = false
            defer { if !payloadTransferred { payload.seed.resetBytes(in: 0..<payload.seed.count) } }
            guard payload.authorities.contains(fingerprint(credential))
            else { throw WalletStoreError.denied }
            transferred = true; payloadTransferred = true
            return Opened(root: root, payload: payload, matchedRoot: wrapped)
        }
        throw WalletStoreError.denied
    }
    // The native coordinator must derive the seed locally, verify the backup,
    // and obtain a fresh normal-PIN approval for THIS native-computed intent.
    // Neither the seed nor a caller-provided arbitrary digest is bridged.
    static func creationIntent(seed: Data, network: WalletStorageNetwork,
                               restoring: Bool) throws -> WalletAuthorizationIntent {
        guard seed.count == 32 else { throw WalletStoreError.invalid }
        let publicKey = try Curve25519.Signing.PrivateKey(rawRepresentation: seed).publicKey.rawRepresentation
        var content = Data("Qyveil/stellar-wallet/\(restoring ? "restore" : "create")/v1/\(network.rawValue)\u{0}".utf8)
        content.append(publicKey)
        guard let intent = WalletAuthorizationIntent(purpose: restoring ? "restore" : "create",
            network: network.rawValue, digest: fingerprint(content)) else { throw WalletStoreError.invalid }
        return intent
    }
    struct Creation {
        let intent: WalletAuthorizationIntent
        let publicKey: Data
        fileprivate let network: WalletStorageNetwork
        fileprivate let credential: Data
        fileprivate let raw: Data
    }
    func prepareCreation(seed: Data, recoveryPhrase: String? = nil, network: WalletStorageNetwork,
                         restoring: Bool, pin: String, original: Data) throws -> Creation {
        guard Self.validPIN(pin) else { throw WalletStoreError.denied }
        guard !original.isEmpty, original.count <= 4096 else { throw WalletStoreError.denied }
        // A changed/reset message PIN does not gain authority over old wallets.
        // This also verifies the wrapping PIN really is the normal app PIN.
        var messageKey = try PinMessageStore.open(original, pin: pin)
        defer { messageKey.resetBytes(in: 0..<messageKey.count) }
        guard try storage.load(network) == nil else { throw WalletStoreError.exists }
        let intent = try Self.creationIntent(seed: seed, network: network, restoring: restoring)
        if let phrase = recoveryPhrase {
            var material = try WalletRecovery.recover(phrase, words: recoveryWords())
            defer { material.clear() }
            guard material.seed == seed, material.words.joined(separator: " ") == phrase
            else { throw WalletStoreError.invalid }
        }
        var root = Data(count: 32)
        defer { root.resetBytes(in: 0..<root.count) }
        guard root.withUnsafeMutableBytes({ SecRandomCopyBytes(kSecRandomDefault, 32, $0.baseAddress!) }) == errSecSuccess
        else { throw WalletStoreError.unavailable }
        let wrapped = try wrapMessageKey(pin: pin, key: root)
        let payload = Payload(v: 1, seed: seed,
            publicKey: try Curve25519.Signing.PrivateKey(rawRepresentation: seed).publicKey.rawRepresentation,
            authorities: [Self.fingerprint(original)], recoveryPhrase: recoveryPhrase)
        let raw = try Self.seal(payload, root: root, roots: [wrapped], network: network)
        // Validate the exact record before persisting anything.
        var verified = try Self.open(raw, network: network, pin: pin, credential: original)
        defer { verified.wipe() }
        return Creation(intent: intent, publicKey: payload.publicKey, network: network, credential: original, raw: raw)
    }
    // Main queue only; expensive Argon2/derivation was done without writing.
    func commitCreation(_ plan: Creation, authorization: WalletAuthorization, now: () -> Double,
                        allowed: () -> Bool, credential: () throws -> Data) throws {
        defer { authorization.invalidate() }
        guard allowed(), authorization.normalSession, try credential() == plan.credential,
              try storage.load(plan.network) == nil,
              authorization.consume(plan.intent, now: now()) else { throw WalletStoreError.denied }
        try storage.insert(plan.network, record: plan.raw)
    }
    struct Restoration {
        let intent: WalletAuthorizationIntent
        let publicKey: Data
        fileprivate let network: WalletStorageNetwork
        fileprivate let credential: Data
        fileprivate let previous: Data?
        fileprivate let next: Data
    }
    struct Signing {
        let transaction: WalletTransaction
        let intent: WalletAuthorizationIntent
        fileprivate let original: Data
        fileprivate let snapshot: Data
        fileprivate let started: Double
        fileprivate var seed: Data
        mutating func clear() { seed.resetBytes(in: 0..<seed.count) }
    }
    // Native-only, memory-only and explicitly authorized. No PIN is retained.
    final class ChatGrant {
        let offer: WalletChatOffer
        let original: Data
        let snapshot: Data
        let started: Double
        private var seed: Data
        init(offer: WalletChatOffer, original: Data, snapshot: Data, seed: Data) {
            self.offer = offer; self.original = original; self.snapshot = snapshot
            self.seed = seed; started = ProcessInfo.processInfo.systemUptime
        }
        func clear() { seed.resetBytes(in: 0..<seed.count); seed.removeAll() }
        deinit { clear() }
        fileprivate func signing(_ tx: WalletTransaction) throws -> Signing {
            guard seed.count == 32, tx.destination != tx.source,
                  offer.permits(tx, now: Date().timeIntervalSince1970, started: started,
                    uptime: ProcessInfo.processInfo.systemUptime),
                  let intent = WalletAuthorizationIntent(purpose: "payment", network: tx.network.rawValue,
                    digest: WalletSeedStore.fingerprint(Data(tx.signaturePayload))) else { throw WalletStoreError.denied }
            return Signing(transaction: tx, intent: intent, original: original, snapshot: snapshot,
                started: ProcessInfo.processInfo.systemUptime, seed: seed)
        }
    }
    func prepareChatGrant(_ offer: WalletChatOffer, pin: String, original: Data) throws -> ChatGrant {
        let now = Date().timeIntervalSince1970
        guard offer.kind == "offer", Double(offer.expiresAt) > now,
              Double(offer.expiresAt) <= now + 300, Self.validPIN(pin),
              let network = WalletStorageNetwork(rawValue: offer.network.rawValue) else { throw WalletStoreError.denied }
        var proof = try PinMessageStore.open(original, pin: pin)
        defer { proof.resetBytes(in: 0..<proof.count) }
        guard let snapshot = try storage.load(network) else { throw WalletStoreError.unavailable }
        var opened = try Self.open(snapshot, network: network, pin: pin, credential: original)
        defer { opened.wipe() }
        guard WalletPublicAddress.encode(Array(opened.payload.publicKey)) == offer.source else { throw WalletStoreError.denied }
        return ChatGrant(offer: offer, original: original, snapshot: snapshot, seed: opened.payload.seed)
    }
    func prepareChatSigning(_ grant: ChatGrant, transaction: WalletTransaction, original: Data) throws -> Signing {
        guard grant.original == original else { throw WalletStoreError.denied }
        return try grant.signing(transaction)
    }
    // Internal typed transaction only. This is NOT an arbitrary-digest or XDR
    // bridge. A native coordinator must independently fetch evidence/review.
    func prepareSigning(_ transaction: WalletTransaction, pin: String, original: Data) throws -> Signing {
        guard Self.validPIN(pin), let network = WalletStorageNetwork(rawValue: transaction.network.rawValue)
        else { throw WalletStoreError.denied }
        var proof = try PinMessageStore.open(original, pin: pin)
        defer { proof.resetBytes(in: 0..<proof.count) }
        guard let snapshot = try storage.load(network) else { throw WalletStoreError.unavailable }
        var opened = try Self.open(snapshot, network: network, pin: pin, credential: original)
        defer { opened.wipe() }
        guard WalletPublicAddress.encode(Array(opened.payload.publicKey)) == transaction.source,
              let intent = WalletAuthorizationIntent(purpose: "payment", network: network.rawValue,
                  digest: Self.fingerprint(Data(transaction.signaturePayload)))
        else { throw WalletStoreError.denied }
        return Signing(transaction: transaction, intent: intent, original: original, snapshot: snapshot,
            started: ProcessInfo.processInfo.systemUptime, seed: opened.payload.seed)
    }
    func commitSigning(_ plan: Signing, authorization: WalletAuthorization, now: () -> Double,
                       allowed: () -> Bool, credential: () throws -> Data) throws -> WalletSignedPayment {
        defer { authorization.invalidate() }
        guard let network = WalletStorageNetwork(rawValue: plan.transaction.network.rawValue),
              allowed(), authorization.normalSession, try credential() == plan.original,
              try storage.load(network) == plan.snapshot,
              now() >= plan.started, now() - plan.started < 30,
              Date().timeIntervalSince1970 < Double(plan.transaction.maxTime),
              authorization.consume(plan.intent, now: now()) else { throw WalletStoreError.denied }
        let hash = Data(SHA256.hash(data: Data(plan.transaction.signaturePayload)))
        let key = try Curve25519.Signing.PrivateKey(rawRepresentation: plan.seed)
        let signature = try key.signature(for: hash)
        guard key.publicKey.isValidSignature(signature, for: hash) else { throw WalletStoreError.invalid }
        return WalletSignedPayment(transaction: plan.transaction,
            hash: hash.map { String(format: "%02x", $0) }.joined(),
            envelope: Data(try plan.transaction.signedEnvelope(signature: Array(signature))).base64EncodedString())
    }
    // Prove possession of the original seed, not merely knowledge of the new
    // message PIN. A different valid mnemonic must never replace a wallet.
    func prepareRestoration(phrase: String, network: WalletStorageNetwork, pin: String,
                            original: Data) throws -> Restoration {
        guard Self.validPIN(pin), !original.isEmpty, original.count <= 4096 else { throw WalletStoreError.denied }
        var proof = try PinMessageStore.open(original, pin: pin)
        defer { proof.resetBytes(in: 0..<proof.count) }
        var material = try WalletRecovery.recover(phrase, words: recoveryWords())
        defer { material.clear() }
        let canonical = material.words.joined(separator: " ")
        let previous = try storage.load(network)
        let publicKey = try Curve25519.Signing.PrivateKey(rawRepresentation: material.seed).publicKey.rawRepresentation
        let next: Data
        if let previous {
            let record = try Self.decode(previous, network: network)
            var root: Data
            if let recoveryBox = record.recoveryBox {
                do {
                    root = try AES.GCM.open(AES.GCM.SealedBox(combined: recoveryBox),
                        using: Self.recoveryKey(material.seed, network: network),
                        authenticating: Self.recoveryAAD(network))
                } catch { throw WalletStoreError.recoveryMismatch }
            } else {
                // Legacy records can migrate only through their existing,
                // authenticated PIN/credential path. No destructive fallback.
                do {
                    var opened = try Self.open(previous, network: network, pin: pin, credential: original)
                    defer { opened.wipe() }
                    root = opened.root
                } catch { throw WalletStoreError.recoveryUnavailable }
            }
            defer { root.resetBytes(in: 0..<root.count) }
            guard root.count == 32 else { throw WalletStoreError.invalid }
            var old = try Self.payload(record, root: root, network: network)
            defer { old.seed.resetBytes(in: 0..<old.seed.count); old.recoveryPhrase = nil }
            guard old.seed == material.seed, old.publicKey == publicKey else { throw WalletStoreError.recoveryMismatch }
            let wrapped = try wrapMessageKey(pin: pin, key: root)
            let payload = Payload(v: 1, seed: material.seed, publicKey: publicKey,
                authorities: [Self.fingerprint(original)], recoveryPhrase: canonical)
            next = try Self.seal(payload, root: root, roots: [wrapped], network: network)
            var check = try Self.open(next, network: network, pin: pin, credential: original)
            defer { check.wipe() }
        } else {
            let created = try prepareCreation(seed: material.seed, recoveryPhrase: canonical,
                network: network, restoring: true, pin: pin, original: original)
            next = created.raw
        }
        var binding = Data("Qyveil/stellar-wallet/restore-record/v1\u{0}\(network.rawValue)\u{0}".utf8)
        binding.append(publicKey)
        binding.append(Data(Self.fingerprint(previous ?? Data()).utf8))
        binding.append(Data(Self.fingerprint(next).utf8))
        guard let intent = WalletAuthorizationIntent(purpose: "restore", network: network.rawValue,
            digest: Self.fingerprint(binding)) else { throw WalletStoreError.invalid }
        return Restoration(intent: intent, publicKey: publicKey, network: network,
            credential: original, previous: previous, next: next)
    }
    func commitRestoration(_ plan: Restoration, authorization: WalletAuthorization, now: () -> Double,
                           allowed: () -> Bool, credential: () throws -> Data) throws {
        defer { authorization.invalidate() }
        guard allowed(), authorization.normalSession, try credential() == plan.credential,
              try storage.load(plan.network) == plan.previous,
              authorization.consume(plan.intent, now: now()) else { throw WalletStoreError.denied }
        if let previous = plan.previous {
            try storage.replace(plan.network, previous: previous, next: plan.next)
        } else { try storage.insert(plan.network, record: plan.next) }
    }
    func create(seed: Data, network: WalletStorageNetwork, restoring: Bool, pin: String,
                authorization: WalletAuthorization, now: () -> Double,
                allowed: () -> Bool, credential: () throws -> Data) throws {
        defer { authorization.invalidate() }
        guard allowed(), authorization.normalSession else { throw WalletStoreError.denied }
        let plan = try prepareCreation(seed: seed, network: network, restoring: restoring,
            pin: pin, original: credential())
        try commitCreation(plan, authorization: authorization, now: now, allowed: allowed, credential: credential)
    }
    // Only public bytes may leave this internal component. Every opening still
    // needs a fresh normal PIN, current native session, and matching credential.
    // Called only during the verified normal app login, with its transient PIN.
    // Return public data for a memory-only view cache; never cache the PIN/root/seed.
    // A preserved wallet with a different message credential remains inaccessible.
    func publicViewAtLogin(network: WalletStorageNetwork, pin: String, original: Data) throws -> Data? {
        guard Self.validPIN(pin), !original.isEmpty else { throw WalletStoreError.denied }
        guard let raw = try storage.load(network) else { return nil }
        var proof = try PinMessageStore.open(original, pin: pin)
        defer { proof.resetBytes(in: 0..<proof.count) }
        var opened = try Self.open(raw, network: network, pin: pin, credential: original)
        defer { opened.wipe() }
        guard try storage.load(network) == raw else { throw WalletStoreError.denied }
        return opened.payload.publicKey
    }

    struct Deletion {
        let intent: WalletAuthorizationIntent
        let publicKey: Data
        fileprivate let network: WalletStorageNetwork
        fileprivate let original: Data
        fileprivate let snapshot: Data
        fileprivate let started: Double
    }
    func prepareDeletion(network: WalletStorageNetwork, pin: String, original: Data) throws -> Deletion {
        let started = ProcessInfo.processInfo.systemUptime
        guard Self.validPIN(pin), !original.isEmpty else { throw WalletStoreError.denied }
        var proof = try PinMessageStore.open(original, pin: pin)
        defer { proof.resetBytes(in: 0..<proof.count) }
        guard let raw = try storage.load(network) else { throw WalletStoreError.unavailable }
        var opened = try Self.open(raw, network: network, pin: pin, credential: original)
        defer { opened.wipe() }
        let digest = Self.fingerprint(Data("Qyveil/stellar-wallet/delete/v1\u{0}".utf8) + raw + original)
        guard let intent = WalletAuthorizationIntent(purpose: "deleteWallet", network: network.rawValue, digest: digest)
        else { throw WalletStoreError.invalid }
        return Deletion(intent: intent, publicKey: opened.payload.publicKey, network: network,
                        original: original, snapshot: raw, started: started)
    }
    func commitDeletion(_ plan: Deletion, authorization: WalletAuthorization, now: () -> Double,
                        allowed: () -> Bool, credential: () throws -> Data) throws {
        defer { authorization.invalidate() }
        let elapsed = now() - plan.started
        guard allowed(), authorization.normalSession, elapsed >= 0, elapsed < 30,
              try credential() == plan.original, try storage.load(plan.network) == plan.snapshot,
              authorization.consume(plan.intent, now: now()) else { throw WalletStoreError.denied }
        try storage.remove(plan.network, previous: plan.snapshot)
    }

    func publicKey(network: WalletStorageNetwork, pin: String, authorization: WalletAuthorization,
                   allowed: () -> Bool, credential: () throws -> Data) throws -> Data {
        defer { authorization.invalidate() }
        guard allowed(), authorization.normalSession else { throw WalletStoreError.denied }
        let original = try credential()
        guard !original.isEmpty, original.count <= 4096 else { throw WalletStoreError.denied }
        var messageKey = try PinMessageStore.open(original, pin: pin)
        defer { messageKey.resetBytes(in: 0..<messageKey.count) }
        guard let raw = try storage.load(network) else { throw WalletStoreError.unavailable }
        var opened = try Self.open(raw, network: network, pin: pin, credential: original)
        defer { opened.wipe() }
        guard allowed(), authorization.normalSession, try credential() == original,
              try storage.load(network) == raw else { throw WalletStoreError.denied }
        // Recover an interrupted PIN transition before disclosing anything.
        // Only the currently verified message credential and its matching
        // PIN wrapper survive; a stale/failed compaction keeps this closed.
        let record = try Self.decode(raw, network: network)
        if record.v != 2 || record.roots.count != 1 || opened.payload.authorities != [Self.fingerprint(original)] {
            let payload = Payload(v: 1, seed: opened.payload.seed, publicKey: opened.payload.publicKey,
                                  authorities: [Self.fingerprint(original)], recoveryPhrase: opened.payload.recoveryPhrase)
            let compact = try Self.seal(payload, root: opened.root,
                                       roots: [opened.matchedRoot], network: network)
            guard allowed(), authorization.normalSession, try credential() == original
            else { throw WalletStoreError.denied }
            try storage.replace(network, previous: raw, next: compact)
            guard allowed(), authorization.normalSession, try credential() == original,
                  try storage.load(network) == compact else { throw WalletStoreError.denied }
        }
        return opened.payload.publicKey
    }
    // Preparation is read-only and runs off-main after normal PIN verification.
    struct Disclosure {
        let intent: WalletAuthorizationIntent
        fileprivate let network: WalletStorageNetwork
        fileprivate let credential: Data
        fileprivate let previous: Data
        fileprivate let compact: Data
        fileprivate let publicKey: Data
        fileprivate var phrase: String?
        mutating func clear() { phrase = nil }
    }
    // Off-main. A temporary native-only value, never an Expo result.
    func prepareDisclosure(network: WalletStorageNetwork, pin: String, original: Data, backup: Bool) throws -> Disclosure {
        guard Self.validPIN(pin) else { throw WalletStoreError.denied }
        var key = try PinMessageStore.open(original, pin: pin)
        defer { key.resetBytes(in: 0..<key.count) }
        guard let raw = try storage.load(network) else { throw WalletStoreError.unavailable }
        var opened = try Self.open(raw, network: network, pin: pin, credential: original)
        defer { opened.wipe() }
        guard !backup || opened.payload.recoveryPhrase != nil else { throw WalletStoreError.unavailable }
        var compactPayload = Payload(v: 1, seed: opened.payload.seed, publicKey: opened.payload.publicKey,
            authorities: [Self.fingerprint(original)], recoveryPhrase: opened.payload.recoveryPhrase)
        defer { compactPayload.seed.resetBytes(in: 0..<compactPayload.seed.count); compactPayload.recoveryPhrase = nil }
        let compact = try Self.seal(compactPayload, root: opened.root, roots: [opened.matchedRoot], network: network)
        var binding = Data("Qyveil/stellar-wallet/\(backup ? "backup" : "inspect")/v1/\(network.rawValue)\u{0}".utf8)
        binding.append(opened.payload.publicKey)
        guard let intent = WalletAuthorizationIntent(purpose: "backup", network: network.rawValue,
            digest: Self.fingerprint(binding)) else { throw WalletStoreError.invalid }
        return Disclosure(intent: intent, network: network, credential: original, previous: raw,
            compact: compact, publicKey: opened.payload.publicKey, phrase: backup ? opened.payload.recoveryPhrase : nil)
    }
    // Main queue. Single-use approval, unchanged credential, unchanged record
    // and foreground admission must all hold before the native display.
    func commitDisclosure(_ plan: Disclosure, authorization: WalletAuthorization, now: () -> Double,
                          allowed: () -> Bool, credential: () throws -> Data,
                          display: (Data, String?) throws -> Void) throws {
        defer { authorization.invalidate() }
        guard allowed(), authorization.normalSession, try credential() == plan.credential,
              try storage.load(plan.network) == plan.previous,
              authorization.consume(plan.intent, now: now()) else { throw WalletStoreError.denied }
        try storage.replace(plan.network, previous: plan.previous, next: plan.compact)
        guard allowed(), try credential() == plan.credential else { throw WalletStoreError.denied }
        try display(plan.publicKey, plan.phrase)
    }
    // Snapshot every populated network; a malformed/locked wallet is not skipped.
    func preparePINChange(previousCredential: Data, nextCredential: Data,
                          oldPIN: String, newPIN: String) throws -> [PINChange] {
        guard Self.validPIN(oldPIN), Self.validPIN(newPIN),
              !previousCredential.isEmpty, previousCredential.count <= 4096,
              !nextCredential.isEmpty, nextCredential.count <= 4096 else { throw WalletStoreError.denied }
        var result: [PINChange] = []
        for network in WalletStorageNetwork.allCases {
            guard let raw = try storage.load(network) else { continue }
            var opened = try Self.open(raw, network: network, pin: oldPIN, credential: previousCredential)
            defer { opened.wipe() }
            let wrapped = try wrapMessageKey(pin: newPIN, key: opened.root)
            let roots = wrapped == opened.matchedRoot ? [wrapped] : [wrapped, opened.matchedRoot]
            let hashes = [Self.fingerprint(nextCredential), Self.fingerprint(previousCredential)]
            let payload = Payload(v: 1, seed: opened.payload.seed, publicKey: opened.payload.publicKey,
                authorities: hashes[0] == hashes[1] ? [hashes[0]] : hashes, recoveryPhrase: opened.payload.recoveryPhrase)
            let next = try Self.seal(payload, root: opened.root, roots: roots, network: network)
            // Verify both sides of the transition before creating a commit plan.
            var oldCheck = try Self.open(next, network: network, pin: oldPIN, credential: previousCredential)
            defer { oldCheck.wipe() }
            var newCheck = try Self.open(next, network: network, pin: newPIN, credential: nextCredential)
            defer { newCheck.wipe() }
            let compactPayload = Payload(v: 1, seed: opened.payload.seed,
                publicKey: opened.payload.publicKey, authorities: [hashes[0]], recoveryPhrase: opened.payload.recoveryPhrase)
            let compact = try Self.seal(compactPayload, root: opened.root, roots: [wrapped], network: network)
            var compactCheck = try Self.open(compact, network: network, pin: newPIN, credential: nextCredential)
            defer { compactCheck.wipe() }
            result.append(PINChange(network: network, previous: raw, next: next, compact: compact))
        }
        return result
    }
    // Called on the main queue after the existing epoch/foreground check and
    // BEFORE replacing the message credential. Partial failure keeps the old
    // PIN usable in every already updated wallet. Never roll back by deletion.
    func commitPINChange(_ changes: [PINChange]) throws {
        guard changes.count <= 2, Set(changes.map { $0.network }).count == changes.count
        else { throw WalletStoreError.invalid }
        for change in changes {
            guard try storage.load(change.network) == change.previous else { throw WalletStoreError.denied }
        }
        for change in changes {
            try storage.replace(change.network, previous: change.previous, next: change.next)
        }
    }
    // Run only AFTER the message credential has durably changed. A cleanup
    // failure must not misreport that successful PIN change as a rollback.
    // Instead the coordinator locks wallet access; opening with a new normal
    // session must retry compaction before returning any wallet information.
    func finalizePINChange(_ changes: [PINChange]) -> Bool {
        do {
            for change in changes {
                let current = try storage.load(change.network)
                if current == change.compact { continue }
                guard current == change.next else { return false }
                try storage.replace(change.network, previous: change.next, next: change.compact)
            }
            return true
        } catch { return false }
    }
}

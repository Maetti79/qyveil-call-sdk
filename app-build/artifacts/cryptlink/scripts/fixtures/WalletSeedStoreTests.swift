// Apple host test, NOT an app target. Actual WalletSeedStore + CryptoKit AES-GCM
// and Ed25519 public-key derivation; explicit in-memory Keychain, PIN verifier,
// and SHA256-based wrapping fixtures replace platform state and Rust Argon2id.
import Foundation
import CryptoKit

enum FixtureError: Error { case rejected }
enum Fixture {
    static var pin = "12345678"
    static var credential = Data("credential-old".utf8)
    static var afterWrap: (() -> Void)?
    static var proofCalls = 0
}
enum PinMessageStore {
    static func open(_ record: Data, pin: String) throws -> Data {
        Fixture.proofCalls += 1
        guard record == Fixture.credential, pin == Fixture.pin else { throw FixtureError.rejected }
        return Data(repeating: 0x91, count: 32)
    }
}
// Fixture only: this is deliberately NOT the production PIN KDF.
func wrapMessageKey(pin: String, key: Data) throws -> String {
    let callback = Fixture.afterWrap
    Fixture.afterWrap = nil
    callback?()
    let wrappingKey = SymmetricKey(data: Data(SHA256.hash(data: Data(pin.utf8))))
    let box = try AES.GCM.seal(key, using: wrappingKey)
    return box.combined!.base64EncodedString()
}
func unwrapMessageKey(pin: String, wrapped: String) throws -> Data {
    guard let raw = Data(base64Encoded: wrapped) else { throw FixtureError.rejected }
    return try AES.GCM.open(AES.GCM.SealedBox(combined: raw),
        using: SymmetricKey(data: Data(SHA256.hash(data: Data(pin.utf8)))))
}
final class MemoryRecords: WalletRecordStorage {
    var items: [WalletStorageNetwork: Data] = [:]
    var denyRead = false
    var denyInsert = false
    var denyReplace = false
    var failReplaceAt: Int?
    var replacements = 0
    var insertions = 0
    func load(_ network: WalletStorageNetwork) throws -> Data? {
        if denyRead { throw FixtureError.rejected }
        return items[network]
    }
    func insert(_ network: WalletStorageNetwork, record: Data) throws {
        if denyInsert || items[network] != nil { throw FixtureError.rejected }
        items[network] = record; insertions += 1
    }
    func replace(_ network: WalletStorageNetwork, previous: Data, next: Data) throws {
        replacements += 1
        if denyReplace || failReplaceAt == replacements || items[network] != previous { throw FixtureError.rejected }
        items[network] = next
    }
    func remove(_ network: WalletStorageNetwork, previous: Data) throws {
        guard !denyReplace, items[network] == previous else { throw FixtureError.rejected }
        items.removeValue(forKey: network)
    }
}
var checks = 0
func expect(_ condition: Bool, _ name: String) {
    guard condition else { fatalError("FAIL \(name)") }
    checks += 1
}
func rejects(_ name: String, _ block: () throws -> Void) {
    do { try block(); fatalError("FAIL expected rejection: \(name)") }
    catch { checks += 1 }
}
let seed = Data((0..<32).map { UInt8($0) })
let differentSeed = Data(repeating: 0xa7, count: 32)
let oldCredential = Data("credential-old".utf8)
let newCredential = Data("credential-new".utf8)
let oldPIN = "12345678"
let newPIN = "87654321"
let records = MemoryRecords()
let store = WalletSeedStore(storage: records)
let auth = WalletAuthorization()
var available = true
var time = 1.0
func approve(_ network: WalletStorageNetwork = .testnet, restoring: Bool = false,
             chosenSeed: Data = seed) throws {
    auth.unlock(panic: false)
    let intent = try WalletSeedStore.creationIntent(seed: chosenSeed, network: network, restoring: restoring)
    let ticket = auth.begin(intent, now: 1)!
    expect(auth.approveAfterNormalPIN(ticket, now: 1), "fixture approval")
}
func create(_ network: WalletStorageNetwork = .testnet, restoring: Bool = false,
            chosenSeed: Data = seed) throws {
    try store.create(seed: chosenSeed, network: network, restoring: restoring,
        pin: Fixture.pin, authorization: auth, now: { time },
        allowed: { available }, credential: { Fixture.credential })
}
func read(_ network: WalletStorageNetwork = .testnet, pin: String? = nil) throws -> Data {
    try store.publicKey(network: network, pin: pin ?? Fixture.pin, authorization: auth,
        allowed: { available }, credential: { Fixture.credential })
}

rejects("locked create") { try create() }
expect(records.items.isEmpty, "no record on locked attempt")
try approve(); auth.unlock(panic: true)
rejects("panic create") { try create() }
rejects("panic public key") { _ = try read() }
try approve(); available = false
rejects("inactive/capture gate") { try create() }
available = true
rejects("rejected create revoked its approval") { try create() }
try approve(); time = 31
rejects("expired grant") { try create() }
time = 1
try approve(.mainnet)
rejects("network mismatch") { try create() }
try approve(restoring: true)
rejects("purpose mismatch") { try create() }
try approve(chosenSeed: differentSeed)
rejects("seed identity mismatch") { try create() }
expect(records.items.isEmpty, "no rejected creation persisted")
try approve()
Fixture.afterWrap = { available = false }
rejects("suspension during wrapping") { try create() }
available = true
expect(records.items.isEmpty, "no persistence after suspension")
try approve()
Fixture.afterWrap = { Fixture.credential = newCredential }
rejects("credential changed during wrapping") { try create() }
Fixture.credential = oldCredential
expect(records.items.isEmpty, "no persistence after credential reset")
try approve(); records.denyInsert = true
rejects("failed Keychain insert") { try create() }
records.denyInsert = false
rejects("failed insert consumed approval") { try create() }
try approve(); try create()
expect(records.insertions == 1, "one successful creation")
let original = records.items[.testnet]!
expect(original.range(of: seed) == nil, "no raw seed in serialized ciphertext")
let expectedPublicKey = try Curve25519.Signing.PrivateKey(rawRepresentation: seed).publicKey.rawRepresentation
expect(try read() == expectedPublicKey, "actual CryptoKit public key matches")
// RFC 8032 section 7.1, independently specified Ed25519 seed/public-key vector.
func hex(_ value: String) -> Data {
    Data(stride(from: 0, to: value.count, by: 2).map {
        let a = value.index(value.startIndex, offsetBy: $0)
        return UInt8(value[a..<value.index(a, offsetBy: 2)], radix: 16)!
    })
}
expect(try Curve25519.Signing.PrivateKey(rawRepresentation:
    hex("9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60"))
    .publicKey.rawRepresentation == hex("d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a"),
    "RFC8032 Ed25519 public key")
try approve()
rejects("never overwrite an existing wallet") { try create() }
expect(records.items[.testnet] == original, "original intact")
rejects("wrong normal PIN") { _ = try read(pin: "00000000") }
auth.unlock(panic: true)
rejects("panic cannot inspect persisted wallet") { _ = try read() }
expect(records.items[.testnet] == original, "panic does not delete/alter wallet")
auth.unlock(panic: false)
Fixture.credential = newCredential
rejects("reset app credential has no authority over old wallet") { _ = try read() }
Fixture.credential = oldCredential
records.denyRead = true
rejects("Keychain failure is not a missing wallet") { _ = try read() }
records.denyRead = false
records.items[.mainnet] = original
rejects("network-swapped record") { _ = try read(.mainnet) }
records.items.removeValue(forKey: .mainnet)
var corrupt = try JSONSerialization.jsonObject(with: original) as! [String: Any]
var sealed = Data(base64Encoded: corrupt["sealed"] as! String)!
sealed[sealed.count - 1] ^= 1
corrupt["sealed"] = sealed.base64EncodedString()
records.items[.testnet] = try JSONSerialization.data(withJSONObject: corrupt)
rejects("AEAD tampering") { _ = try read() }
try approve()
rejects("corrupt record is never replaced by creation") { try create() }
records.items[.testnet] = original
corrupt = try JSONSerialization.jsonObject(with: original) as! [String: Any]
corrupt["extra"] = true
records.items[.testnet] = try JSONSerialization.data(withJSONObject: corrupt)
rejects("unknown record fields") { _ = try read() }
records.items[.testnet] = original
try approve(.mainnet, restoring: true, chosenSeed: differentSeed)
try create(.mainnet, restoring: true, chosenSeed: differentSeed)
let before = records.items
let changes = try store.preparePINChange(previousCredential: oldCredential,
    nextCredential: newCredential, oldPIN: oldPIN, newPIN: newPIN)
expect(records.items == before, "PIN change preparation is read-only")
expect(changes.count == 2, "both populated networks prepared")
records.failReplaceAt = 2
rejects("second network commit failure") { try store.commitPINChange(changes) }
expect(try read() == expectedPublicKey, "old PIN survives first network update")
expect(try read(.mainnet) != expectedPublicKey, "untouched network still opens with old PIN")
rejects("stale plan not replayed") { try store.commitPINChange(changes) }
records.failReplaceAt = nil
let retry = try store.preparePINChange(previousCredential: oldCredential,
    nextCredential: newCredential, oldPIN: oldPIN, newPIN: newPIN)
try store.commitPINChange(retry)
// A crash BEFORE message commit still permits the old PIN. Probe a clone:
// opening recovers/compacts that clone, so it cannot then be used as though
// the uninterrupted original transaction continued.
let crashRecords = MemoryRecords(); crashRecords.items = records.items
let crashStore = WalletSeedStore(storage: crashRecords)
expect(try crashStore.publicKey(network: .testnet, pin: oldPIN, authorization: auth,
    allowed: { true }, credential: { oldCredential }) == expectedPublicKey,
    "crash before message commit preserves old PIN")
expect(try crashStore.publicKey(network: .mainnet, pin: oldPIN, authorization: auth,
    allowed: { true }, credential: { oldCredential }) != expectedPublicKey,
    "both old credential paths survive")
Fixture.pin = newPIN; Fixture.credential = newCredential
expect(store.finalizePINChange(retry), "finalization after durable message commit")
expect(store.finalizePINChange(retry), "finalization is idempotent")
expect(try read() == expectedPublicKey, "new PIN valid after message commit")
expect(try read(.mainnet) != expectedPublicKey, "mainnet new PIN path")
let compactFields = try JSONSerialization.jsonObject(with: records.items[.testnet]!) as! [String: Any]
expect((compactFields["roots"] as! [String]).count == 1, "old wrapper retired after commit")
rejects("old PIN cannot pass the current normal message PIN gate") { _ = try read(pin: oldPIN) }
let finalRecords = records.items
records.items[.mainnet] = Data("invalid".utf8)
rejects("malformed second wallet aborts preparation") {
    _ = try store.preparePINChange(previousCredential: newCredential,
        nextCredential: oldCredential, oldPIN: newPIN, newPIN: oldPIN)
}
expect(records.items[.testnet] == finalRecords[.testnet], "preparation failure changes no first wallet")
records.items = finalRecords
expect(try store.preparePINChange(previousCredential: newCredential,
    nextCredential: newCredential, oldPIN: newPIN, newPIN: newPIN).count == 2,
    "same PIN rewrap works without duplicate authority")
let thirdCredential = Data("credential-third".utf8)
let thirdPIN = "13572468"
let lastChange = try store.preparePINChange(previousCredential: newCredential,
    nextCredential: thirdCredential, oldPIN: newPIN, newPIN: thirdPIN)
try store.commitPINChange(lastChange)
Fixture.pin = thirdPIN; Fixture.credential = thirdCredential
records.denyReplace = true
expect(!store.finalizePINChange(lastChange), "failed post-commit cleanup is explicit")
auth.lock()
rejects("coordinator wallet lock after failed cleanup") { _ = try read() }
auth.unlock(panic: false)
rejects("failed recovery compaction reveals no public key") { _ = try read() }
records.denyReplace = false
expect(try read() == expectedPublicKey, "fresh normal session recovers post-commit interruption")
expect(try read(.mainnet) != expectedPublicKey, "both post-commit networks recover")
let repaired = try JSONSerialization.jsonObject(with: records.items[.testnet]!) as! [String: Any]
expect((repaired["roots"] as! [String]).count == 1, "recovery retires previous PIN wrapper")
expect(Fixture.proofCalls > 10, "normal PIN proof reached by opening operations")
// Public deterministic recovery fixture. Real CryptoKit/SEP5, no real funds.
Fixture.pin = oldPIN; Fixture.credential = oldCredential
let dictionary = try WalletRecovery.dictionary(Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1])))
let phrase = try WalletRecovery.mnemonic(entropy: Data(repeating: 0, count: 32), words: dictionary)
var recovered = try WalletRecovery.recover(phrase.joined(separator: " "), words: dictionary)
defer { recovered.clear() }
let backupRecords = MemoryRecords()
let backupStore = WalletSeedStore(storage: backupRecords, recoveryWords: { dictionary })
let creation = try backupStore.prepareCreation(seed: recovered.seed, recoveryPhrase: phrase.joined(separator: " "),
    network: .testnet, restoring: false, pin: oldPIN, original: oldCredential)
expect(backupRecords.items.isEmpty, "creation preparation does not write")
auth.unlock(panic: false)
let creationTicket = auth.begin(creation.intent, now: 1)!
expect(auth.approveAfterNormalPIN(creationTicket, now: 1), "approve real native creation plan")
try backupStore.commitCreation(creation, authorization: auth, now: { 1 }, allowed: { true }, credential: { oldCredential })
expect(backupRecords.insertions == 1, "creation commits once")
expect(!String(decoding: backupRecords.items[.testnet]!, as: UTF8.self).contains(phrase.joined(separator: " ")), "phrase is not stored as plaintext")
rejects("creation replay does not overwrite") {
    try backupStore.commitCreation(creation, authorization: auth, now: { 1 }, allowed: { true }, credential: { oldCredential })
}
func disclose(_ pin: String, _ credential: Data) throws -> String? {
    var plan = try backupStore.prepareDisclosure(network: .testnet, pin: pin, original: credential, backup: true)
    defer { plan.clear() }
    let ticket = auth.begin(plan.intent, now: 1)!
    expect(auth.approveAfterNormalPIN(ticket, now: 1), "backup native approval")
    var value: String?
    try backupStore.commitDisclosure(plan, authorization: auth, now: { 1 }, allowed: { true },
        credential: { credential }) { key, words in
            expect(key == creation.publicKey, "backup returns original public key"); value = words
        }
    return value
}
expect(try disclose(oldPIN, oldCredential) == phrase.joined(separator: " "), "encrypted recovery phrase can be shown natively")
let recoveryChanges = try backupStore.preparePINChange(previousCredential: oldCredential, nextCredential: newCredential,
    oldPIN: oldPIN, newPIN: newPIN)
try backupStore.commitPINChange(recoveryChanges)
Fixture.pin = newPIN; Fixture.credential = newCredential
expect(backupStore.finalizePINChange(recoveryChanges), "recovery record PIN transition finalizes")
expect(try disclose(newPIN, newCredential) == phrase.joined(separator: " "), "PIN change preserves recovery phrase")
var blocked = try backupStore.prepareDisclosure(network: .testnet, pin: newPIN, original: newCredential, backup: true)
defer { blocked.clear() }
let blockedTicket = auth.begin(blocked.intent, now: 1)!
expect(auth.approveAfterNormalPIN(blockedTicket, now: 1), "approve before cancellation")
auth.lock()
var disclosures = 0
rejects("locked disclosure does not display") {
    try backupStore.commitDisclosure(blocked, authorization: auth, now: { 1 }, allowed: { true },
        credential: { newCredential }) { _, _ in disclosures += 1 }
}
expect(disclosures == 0, "cancelled approval discloses nothing")
// Restoration after a message credential reset requires original seed
// possession. A new PIN or another valid mnemonic is never sufficient.
for network in WalletStorageNetwork.allCases {
    Fixture.pin = oldPIN; Fixture.credential = oldCredential
    let restoredRecords = MemoryRecords()
    let restoredStore = WalletSeedStore(storage: restoredRecords, recoveryWords: { dictionary })
    auth.unlock(panic: false)
    let initialPlan = try restoredStore.prepareRestoration(phrase: phrase.joined(separator: " "),
        network: network, pin: oldPIN, original: oldCredential)
    expect(restoredRecords.items.isEmpty, "restore preparation is read-only")
    let initialTicket = auth.begin(initialPlan.intent, now: 1)!
    expect(auth.approveAfterNormalPIN(initialTicket, now: 1), "initial restore approval")
    try restoredStore.commitRestoration(initialPlan, authorization: auth, now: { 1 },
        allowed: { true }, credential: { oldCredential })
    let preserved = restoredRecords.items[network]!
    let header = try JSONSerialization.jsonObject(with: preserved) as! [String: Any]
    expect((header["v"] as? Int) == 2 && header["recoveryBox"] is String, "v2 has authenticated recovery wrap")
    Fixture.pin = newPIN; Fixture.credential = newCredential
    rejects("new PIN alone cannot adopt preserved wallet") {
        _ = try restoredStore.publicKey(network: network, pin: newPIN, authorization: auth,
            allowed: { true }, credential: { newCredential })
    }
    expect(restoredRecords.items[network] == preserved, "failed adoption does not mutate")
    let foreign = try WalletRecovery.mnemonic(entropy: Data(repeating: 1, count: 32), words: dictionary)
    rejects("valid unrelated phrase never replaces existing wallet") {
        _ = try restoredStore.prepareRestoration(phrase: foreign.joined(separator: " "),
            network: network, pin: newPIN, original: newCredential)
    }
    expect(restoredRecords.items[network] == preserved, "mismatched recovery leaves bytes unchanged")
    let recoveryPlan = try restoredStore.prepareRestoration(phrase: phrase.joined(separator: " "),
        network: network, pin: newPIN, original: newCredential)
    expect(recoveryPlan.publicKey == initialPlan.publicKey, "recovery preserves account identity")
    expect(restoredRecords.items[network] == preserved, "proof preparation does not write")
    let recoveryTicket = auth.begin(recoveryPlan.intent, now: 1)!
    expect(auth.approveAfterNormalPIN(recoveryTicket, now: 1), "recovery one-use approval")
    auth.lock()
    rejects("cancelled recovery approval cannot commit") {
        try restoredStore.commitRestoration(recoveryPlan, authorization: auth, now: { 1 },
            allowed: { true }, credential: { newCredential })
    }
    expect(restoredRecords.items[network] == preserved, "cancel preserves old record")
    auth.unlock(panic: false)
    let approvedTicket = auth.begin(recoveryPlan.intent, now: 1)!
    expect(auth.approveAfterNormalPIN(approvedTicket, now: 1), "retry exact prepared record")
    try restoredStore.commitRestoration(recoveryPlan, authorization: auth, now: { 1 },
        allowed: { true }, credential: { newCredential })
    expect(try restoredStore.publicKey(network: network, pin: newPIN, authorization: auth,
        allowed: { true }, credential: { newCredential }) == initialPlan.publicKey, "recovered wallet opens under current PIN")
    rejects("recovery approval cannot replay") {
        try restoredStore.commitRestoration(recoveryPlan, authorization: auth, now: { 1 },
            allowed: { true }, credential: { newCredential })
    }
    var corruptRecovery = try JSONSerialization.jsonObject(with: restoredRecords.items[network]!) as! [String: Any]
    var recoveryBytes = Data(base64Encoded: corruptRecovery["recoveryBox"] as! String)!
    recoveryBytes[0] ^= 1; corruptRecovery["recoveryBox"] = recoveryBytes.base64EncodedString()
    let corruptRecoveryRaw = try JSONSerialization.data(withJSONObject: corruptRecovery)
    restoredRecords.items[network] = corruptRecoveryRaw
    rejects("corrupted recovery wrap denies recovery") {
        _ = try restoredStore.prepareRestoration(phrase: phrase.joined(separator: " "),
            network: network, pin: newPIN, original: newCredential)
    }
    rejects("recovery wrap is authenticated by payload AAD") {
        _ = try restoredStore.publicKey(network: network, pin: newPIN, authorization: auth,
            allowed: { true }, credential: { newCredential })
    }
    expect(restoredRecords.items[network] == corruptRecoveryRaw, "no repair by deleting malformed wallet")
}
// Construct a genuine old-format fixture with the old AAD. This is a test
// vector conversion only, never a production downgrade or recovery fallback.
func legacyFixture(_ modern: Data, network: WalletStorageNetwork, pin: String) throws -> Data {
    let fields = try JSONSerialization.jsonObject(with: modern) as! [String: Any]
    let roots = fields["roots"] as! [String]
    var root = try unwrapMessageKey(pin: pin, wrapped: roots[0])
    defer { root.resetBytes(in: 0..<root.count) }
    var modernAAD = Data("Qyveil/stellar-wallet/seed/v1\u{0}".utf8)
    modernAAD.append(try JSONSerialization.data(withJSONObject: [
        "v": 2, "network": network.rawValue, "roots": roots, "recoveryBox": fields["recoveryBox"]!
    ], options: [.sortedKeys]))
    var plain = try AES.GCM.open(AES.GCM.SealedBox(combined: Data(base64Encoded: fields["sealed"] as! String)!),
        using: SymmetricKey(data: root), authenticating: modernAAD)
    defer { plain.resetBytes(in: 0..<plain.count) }
    var oldAAD = Data("Qyveil/stellar-wallet/seed/v1\u{0}".utf8)
    oldAAD.append(try JSONSerialization.data(withJSONObject: [
        "v": 1, "network": network.rawValue, "roots": roots
    ], options: [.sortedKeys]))
    let box = try AES.GCM.seal(plain, using: SymmetricKey(data: root), authenticating: oldAAD)
    return try JSONSerialization.data(withJSONObject: ["v": 1, "network": network.rawValue,
        "roots": roots, "sealed": box.combined!.base64EncodedString()])
}
Fixture.pin = oldPIN; Fixture.credential = oldCredential; auth.unlock(panic: false)
let legacyRecords = MemoryRecords()
let legacyStore = WalletSeedStore(storage: legacyRecords, recoveryWords: { dictionary })
let modernPlan = try legacyStore.prepareRestoration(phrase: phrase.joined(separator: " "),
    network: .testnet, pin: oldPIN, original: oldCredential)
let modernTicket = auth.begin(modernPlan.intent, now: 1)!
expect(auth.approveAfterNormalPIN(modernTicket, now: 1), "legacy fixture setup")
try legacyStore.commitRestoration(modernPlan, authorization: auth, now: { 1 }, allowed: { true }, credential: { oldCredential })
let legacyRaw = try legacyFixture(legacyRecords.items[.testnet]!, network: .testnet, pin: oldPIN)
legacyRecords.items[.testnet] = legacyRaw
Fixture.pin = newPIN; Fixture.credential = newCredential
rejects("legacy record cannot be adopted without its original app access") {
    _ = try legacyStore.prepareRestoration(phrase: phrase.joined(separator: " "),
        network: .testnet, pin: newPIN, original: newCredential)
}
expect(legacyRecords.items[.testnet] == legacyRaw, "legacy failure does not overwrite")
Fixture.pin = oldPIN; Fixture.credential = oldCredential
expect(try legacyStore.publicKey(network: .testnet, pin: oldPIN, authorization: auth,
    allowed: { true }, credential: { oldCredential }) == modernPlan.publicKey, "old record stays readable")
let migratedHeader = try JSONSerialization.jsonObject(with: legacyRecords.items[.testnet]!) as! [String: Any]
expect((migratedHeader["v"] as? Int) == 2, "authenticated old access migrates without changing key")
// New action policy: app login may prepare public data, never signing approval.
do {
    Fixture.pin = oldPIN
    Fixture.credential = Data("wallet-policy-session".utf8)
    let local = MemoryRecords()
    let wallet = WalletSeedStore(storage: local)
    let permission = WalletAuthorization()
    let clock = { ProcessInfo.processInfo.systemUptime }
    let creation = try WalletSeedStore.creationIntent(seed: seed, network: .testnet, restoring: false)
    permission.unlock(panic: false)
    let ticket = permission.begin(creation, now: clock())!
    expect(permission.approveAfterNormalPIN(ticket, now: clock()), "normal app PIN creation approval")
    try wallet.create(seed: seed, network: .testnet, restoring: false, pin: Fixture.pin,
        authorization: permission, now: clock, allowed: { true }, credential: { Fixture.credential })
    let original = local.items[.testnet]!
    let expected = try Curve25519.Signing.PrivateKey(rawRepresentation: seed).publicKey.rawRepresentation
    expect(try wallet.publicViewAtLogin(network: .testnet, pin: oldPIN, original: Fixture.credential) == expected,
           "normal login returns only public wallet data")
    expect(local.items[.testnet] == original, "read-only login does not migrate or rewrite wallet")
    rejects("wrong login PIN cannot prepare view") {
        _ = try wallet.publicViewAtLogin(network: .testnet, pin: "99999999", original: Fixture.credential)
    }
    Fixture.credential = Data("recreated-message-store".utf8)
    rejects("same PIN after message reset cannot adopt wallet view") {
        _ = try wallet.publicViewAtLogin(network: .testnet, pin: oldPIN, original: Fixture.credential)
    }
    Fixture.credential = Data("wallet-policy-session".utf8)
    rejects("delete always requires a fresh correct app PIN") {
        _ = try wallet.prepareDeletion(network: .testnet, pin: "99999999", original: Fixture.credential)
    }
    let plan = try wallet.prepareDeletion(network: .testnet, pin: oldPIN, original: Fixture.credential)
    func grant() {
        permission.unlock(panic: false)
        let t = permission.begin(plan.intent, now: clock())!
        expect(permission.approveAfterNormalPIN(t, now: clock()), "fresh deletion approval")
    }
    func remove(active: Bool = true, credential: Data? = nil) throws {
        try wallet.commitDeletion(plan, authorization: permission, now: clock, allowed: { active },
            credential: { credential ?? Fixture.credential })
    }
    rejects("login/read is not deletion approval") { try remove() }
    permission.unlock(panic: true)
    rejects("Panic cannot delete wallet") { try remove() }
    grant()
    rejects("background blocks deletion") { try remove(active: false) }
    rejects("failed deletion revokes its approval") { try remove() }
    grant()
    rejects("changed message credential blocks deletion") { try remove(credential: Data("other".utf8)) }
    grant()
    local.denyReplace = true
    rejects("Keychain deletion failure preserves wallet") { try remove() }
    expect(local.items[.testnet] == original, "failed deletion never replaces/erases wallet")
    local.denyReplace = false
    grant()
    local.items[.testnet] = Data("changed-record".utf8)
    rejects("changed wallet snapshot blocks deletion") { try remove() }
    local.items[.testnet] = original
    let other = Data("unrelated-mainnet-record".utf8)
    local.items[.mainnet] = other
    grant(); try remove()
    expect(local.items[.testnet] == nil, "explicit deletion removes selected local wallet")
    expect(local.items[.mainnet] == other, "deletion preserves other network wallet")
    rejects("deletion approval is one use") { try remove() }
}
print("PASS \(checks) Apple host wallet-store checks: actual CryptoKit payload AEAD/Ed25519/HKDF recovery; memory storage, PIN verification and wrapping fixtures. NOT real Keychain, Rust KDF, UIKit or iPhone evidence.")

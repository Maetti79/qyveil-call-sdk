import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
const root = new URL('../', import.meta.url).pathname;
const ios = path.join(root, 'modules/qyveil-ratchet-probe/ios');
const source = name => readFileSync(path.join(ios, name), 'utf8');
const gate = source('WalletAuthorization.swift');
const pinStore = source('PinMessageStore.swift');
const lab = source('IsolatedRatchetLab.swift');
const bridge = source('QyveilRatchetProbeModule.swift');
assert.ok(lab.includes('let walletPanic = usedPanicPIN || cleaning'));
assert.ok(lab.includes('walletAuthorization.unlock(panic: walletPanic)'));
assert.ok(lab.includes('onPanic: { usedPanicPIN = true }'));
assert.ok(lab.includes('walletAuthorization.lock()'));
assert.ok(lab.includes('self.keyEpoch == generation, self.walletSensitiveAccess()'));
assert.ok(lab.includes('guard walletSensitiveAccess(), walletFlow == nil, walletPaymentFlow == nil, request.utf8.count <= 1024'));
assert.ok(lab.includes('PinMessageStore.open(record, pin: pin)'));
assert.ok(lab.includes('key.resetBytes(in: 0..<key.count)'));
assert.ok(!bridge.includes('Function("walletConsume'));
assert.ok(!bridge.includes('Function("walletSign'));
assert.ok(bridge.includes('walletSecurityVersion'));
assert.match(lab.slice(lab.indexOf('func finishPanic()'), lab.indexOf('func walletReadAccess()')), /PanicPIN.finish\(\)/);
assert.ok(!lab.slice(lab.indexOf('func finishPanic()'), lab.indexOf('func walletReadAccess()')).includes('walletAuthorization.unlock'));
const open = pinStore.slice(pinStore.indexOf('    static func open('), pinStore.indexOf('    static func openUnchecked('));
const tests = `
var checks = 0
func check(_ condition: @autoclosure () -> Bool, _ label: String) {
    precondition(condition(), label); checks += 1
}
let a = WalletAuthorizationIntent(purpose: "payment", network: "testnet", digest: String(repeating: "a", count: 64))!
let b = WalletAuthorizationIntent(purpose: "payment", network: "mainnet", digest: String(repeating: "a", count: 64))!
let c = WalletAuthorizationIntent(purpose: "backup", network: "testnet", digest: String(repeating: "a", count: 64))!
let d = WalletAuthorizationIntent(purpose: "payment", network: "testnet", digest: String(repeating: "b", count: 64))!
for purpose in ["", "signAnything", "Payment"] {
    check(WalletAuthorizationIntent(purpose: purpose, network: "testnet", digest: a.digest) == nil, "unknown purpose")
}
check(WalletAuthorizationIntent(purpose: "payment", network: "unknown", digest: a.digest) == nil, "unknown network")
for digest in ["", String(repeating: "A", count: 64), String(repeating: "a", count: 65), String(repeating: "g", count: 64), String(repeating: "ä", count: 32)] {
    check(WalletAuthorizationIntent(purpose: "payment", network: "testnet", digest: digest) == nil, "invalid digest")
}
let auth = WalletAuthorization()
check(!auth.normalSession, "starts locked")
check(auth.begin(a, now: 0) == nil, "cannot start locked")
auth.unlock(panic: true)
check(!auth.normalSession, "Panic not normal")
check(auth.begin(a, now: 0) == nil, "Panic cannot approve")
auth.unlock(panic: false)
check(auth.normalSession, "normal unlock")
for now in [-1.0, Double.nan, Double.infinity] {
    check(auth.begin(a, now: now) == nil, "bad monotonic clock")
}
let first = auth.begin(a, now: 10)!
check(!auth.consume(a, now: 11), "PIN verification required")
check(!auth.approveAfterNormalPIN(first, now: 11), "revoked ticket")
let fresh = auth.begin(a, now: 10)!
check(auth.approveAfterNormalPIN(fresh, now: 12), "fresh normal PIN approval")
check(auth.consume(a, now: 13), "matching approval")
check(!auth.consume(a, now: 13), "single use")
for altered in [b, c, d] {
    let ticket = auth.begin(a, now: 10)!
    check(auth.approveAfterNormalPIN(ticket, now: 12), "approve")
    check(!auth.consume(altered, now: 13), "network/purpose/digest binding")
    check(!auth.consume(a, now: 14), "mismatch consumes grant")
}
let interrupted = auth.begin(a, now: 10)!
auth.invalidate()
check(!auth.approveAfterNormalPIN(interrupted, now: 12), "inactive during KDF")
let beforeLock = auth.begin(a, now: 10)!
auth.lock(); auth.unlock(panic: false)
check(!auth.approveAfterNormalPIN(beforeLock, now: 12), "lock/unlock invalidates KDF")
let beforePanic = auth.begin(a, now: 10)!
auth.unlock(panic: true)
check(!auth.approveAfterNormalPIN(beforePanic, now: 12), "Panic interrupts KDF")
auth.unlock(panic: false)
let prior = auth.begin(a, now: 10)!
_ = auth.begin(b, now: 11)!
check(!auth.approveAfterNormalPIN(prior, now: 12), "replacement invalidates prior")
for now in [9.0, 40.0, Double.nan, Double.infinity] {
    let ticket = auth.begin(a, now: 10)!
    check(!auth.approveAfterNormalPIN(ticket, now: now), "approval expired/clock invalid")
}
for now in [9.0, 40.0, Double.nan, Double.infinity] {
    let ticket = auth.begin(a, now: 10)!
    check(auth.approveAfterNormalPIN(ticket, now: 11), "valid KDF")
    check(!auth.consume(a, now: now), "consume expired/clock invalid")
}
typealias Data = [UInt8]
extension Array where Element == UInt8 {
    mutating func resetBytes(in range: Range<Int>) { for i in range { self[i] = 0 } }
}
enum NativeVaultOwnerError: Error { case unavailable }
enum FixtureError: Error { case wrongPIN, persistence }
enum PanicPIN {
    static var pending = false
    static var failMark = false
    static func isPending() throws -> Bool { pending }
    static func record() throws -> Data? { [2] }
    static func markPending() throws { if failMark { throw FixtureError.persistence }; pending = true }
}
enum NativePinAttempts {
    static var checks = 0
    static func verify<T>(_ operation: () throws -> T) throws -> T { checks += 1; return try operation() }
}
enum PinFixture {
${open}
    static func openUnchecked(_ record: Data, pin: String) throws -> Data {
        if (record == [1] && pin == "normal") || (record == [2] && pin == "panic") { return [3,4,5] }
        throw FixtureError.wrongPIN
    }
}
var panic = false
let normalKey = try PinFixture.open([1], pin: "normal", allowPanic: true, onPanic: { panic = true })
check(normalKey == [3,4,5] && !panic, "normal login distinguished")
let panicKey = try PinFixture.open([1], pin: "panic", allowPanic: true, onPanic: { panic = true })
check(panicKey == [3,4,5] && panic && PanicPIN.pending, "Panic callback after durable marker")
panic = false
do { _ = try PinFixture.open([1], pin: "normal"); preconditionFailure("pending Panic must block administrative operation") } catch {}
PanicPIN.pending = false
do { _ = try PinFixture.open([1], pin: "panic"); preconditionFailure("normal-only operation must reject Panic") } catch {}
check(!panic, "no normal-only fallback")
PanicPIN.failMark = true
do { _ = try PinFixture.open([1], pin: "panic", allowPanic: true, onPanic: { panic = true }); preconditionFailure("must persist before callback") } catch {}
check(!panic && !PanicPIN.pending, "no Panic session published on failed marker")
check(NativePinAttempts.checks == 4, "existing attempt verifier retained")
print("PASS native wallet authorization: \\(checks) real Swift guard/branch checks; Foundation/UIKit/Keychain/KDF behavior uses fixtures, no signed-device or custody evidence.")
`;
const knownCompiler = '/nix/store/vfh0ykchqadjb9kdnlmppp0rc3r1b2a9-swift-5.8/bin/swiftc';
const compiler = process.env.SWIFTC_BIN ?? (existsSync(knownCompiler) ? knownCompiler : 'swiftc');
const dir = await mkdtemp(path.join(tmpdir(), 'qyveil-wallet-swift-'));
try {
  const file = path.join(dir, 'WalletAuthorizationTests.swift');
  await writeFile(file, gate + '\n' + tests);
  const result = spawnSync(compiler, ['-frontend', '-interpret', file], { encoding: 'utf8', timeout: 60000 });
  if (result.error) throw result.error;
  process.stdout.write(result.stdout); process.stderr.write(result.stderr);
  assert.equal(result.status, 0, 'Swift host guard checks must pass; this is not an Apple build');
} finally { await rm(dir, { recursive: true, force: true }); }

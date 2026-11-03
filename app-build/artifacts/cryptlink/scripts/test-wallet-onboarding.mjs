import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { StrKey } from '@stellar/stellar-sdk/base';
const root = new URL('../', import.meta.url).pathname;
const ios = path.join(root, 'modules/qyveil-ratchet-probe/ios');
const read = name => readFileSync(path.join(ios, name), 'utf8');
const controller = read('WalletOnboardingController.swift');
const lab = read('IsolatedRatchetLab.swift');
const bridge = read('QyveilRatchetProbeModule.swift');
assert.ok(controller.includes('guard surface.install(), admitted?() == true'));
assert.ok(controller.includes('field.isSecureTextEntry = true'));
assert.ok(controller.includes('self.policy.verify(values, words: material.words'));
assert.ok(controller.includes('material?.clear(); material = nil'));
assert.ok(controller.includes('UIApplication.willResignActiveNotification'));
assert.ok(controller.includes('UIScreen.capturedDidChangeNotification'));
assert.ok(!/UIPasteboard|UIActivityViewController|print\(/.test(controller));
assert.ok(lab.includes('guard let storageNetwork = WalletStorageNetwork(rawValue: network)'));
assert.ok(bridge.includes('Function("walletMainnetVersion") { 1 }'));
for (const operation of [
  'KeychainWalletRecordStorage().load(storageNetwork)',
  'WalletOnboardingController(mode: mode, network: storageNetwork, english: english)',
  'network: storageNetwork,',
  'prepareDeletion(network: storageNetwork',
  'prepareDisclosure(network: storageNetwork',
  'prepareRestoration(phrase: phrase, network: storageNetwork',
]) assert.ok(lab.includes(operation), `selected network reaches ${operation}`);
assert.ok(!lab.includes('network: .testnet'), 'custody never hardcodes Testnet');
assert.ok(lab.includes('for network in WalletStorageNetwork.allCases'));
assert.ok(lab.includes('now - started < 30'));
assert.ok(lab.includes('flow.protected, (try? PinMessageStore.load()) == record'));
assert.ok(lab.includes('try store.commitCreation(plan'));
assert.ok(lab.includes('flow.mayCommitCreation'));
assert.ok(lab.includes('try store.commitDisclosure(plan'));
const viewStart = lab.indexOf('if mode == .address {');
const viewEnd = lab.indexOf('guard walletFlowAdmitted() else', viewStart);
assert.ok(viewStart >= 0 && viewEnd > viewStart);
const publicView = lab.slice(viewStart, viewEnd);
assert.ok(publicView.includes('walletPublicViews[network]'));
assert.ok(publicView.includes('promise.resolve(address); return'));
assert.doesNotMatch(publicView, /prepareDisclosure|PinMessageStore\.open|showPIN|present\(/,
  'viewing never starts a new PIN/secret-decryption dialog');
assert.ok(lab.includes('if !walletPanic, let record'));
assert.ok(lab.includes('self.walletPublicViews = preparedPublicViews'));
assert.ok(lab.slice(lab.indexOf('func lockKeys()'), lab.indexOf('func pinProtected()')).includes('walletPublicViews.removeAll()'));
assert.ok(lab.includes('try store.commitDeletion(plan'));
assert.ok(controller.includes('mode == .delete && deletionAcknowledged && busy && protected'));
assert.ok(controller.includes('self.mode != .delete || self.deletionAcknowledged'));
assert.ok(bridge.includes('AsyncFunction("walletOpenNative") { (mode: String, network: String, english: Bool, promise: Promise)'));
assert.ok(!/Function\("wallet(?:Seed|Mnemonic|PrivateKey|Sign|Import)/.test(bridge));
console.log('PASS native onboarding source contracts: network-bound public-address bridge, native-only secret rendering, backup check, normal-session/capture/epoch/record admission and cancellation. Not UIKit evidence.');
const addressCases = [0, 1, 2, 127, 255].map(fill => ({
  key: Array(32).fill(fill), address: StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(fill)),
}));
const tests = `
var count = 0
func check(_ value: Bool, _ label: String) { precondition(value, label); count += 1 }
let words = (0..<24).map { "word\\($0)" }
var p = WalletOnboardingPolicy()
check(p.stage == .pin, "starts before PIN")
check(!p.verify(["word0","word11","word23"], words: words, now: 1), "cannot skip PIN and backup")
check(p.stage == .cancelled, "invalid order revokes flow")
p = WalletOnboardingPolicy()
check(p.showWords(now: 10), "normal verified generation may show words")
check(!p.showWords(now: 11), "cannot replace active words")
check(p.ask([0,11,23], now: 11), "three separate challenge positions")
check(!p.verify(["wrong","word11","word23"], words: words, now: 12), "wrong first attempt")
check(p.stage == .challenge, "wrong answer never authorizes save")
check(!p.verify(["wrong","word11","word23"], words: words, now: 13), "wrong second attempt")
check(!p.verify(["wrong","word11","word23"], words: words, now: 14), "wrong third attempt")
check(p.stage == .cancelled, "three failures revoke material")
p = WalletOnboardingPolicy()
check(p.showWords(now: 1), "new flow")
check(p.ask([0,11,23], now: 2), "new challenge")
check(p.verify(["word0","word11","word23"], words: words, now: 3), "backup verified")
check(p.stage == .saving, "save only after backup")
check(p.complete(now: 4), "one completion")
check(!p.complete(now: 4), "cannot replay completion")
for invalid in [[0,0,23], [-1,11,23], [0,11,24], [0,11]] {
    p = WalletOnboardingPolicy(); _ = p.showWords(now: 1)
    check(!p.ask(invalid, now: 2), "invalid indices rejected")
}
for time in [Double.nan, Double.infinity, -1, 0, 601] {
    p = WalletOnboardingPolicy(); _ = p.showWords(now: 1)
    check(!p.ask([0,11,23], now: time), "clock rollback/nonfinite/expiry rejected")
}
p = WalletOnboardingPolicy(); _ = p.showWords(now: 1); _ = p.ask([0,11,23], now: 2)
p.cancel()
check(!p.verify(["word0","word11","word23"], words: words, now: 3), "suspension cancels backup approval")
${addressCases.map(c => `check(WalletPublicAddress.encode([${c.key.join(',')}]) == "${c.address}", "SDK-matched public G address")`).join('\n')}
check(WalletPublicAddress.encode([1,2]) == nil, "bad public key length denied")
print("PASS \\(count) real Swift onboarding/StrKey checks. No UIKit, Keychain, capture-protection or signed-device execution.")
`;
const dir = await mkdtemp(path.join(tmpdir(), 'qyveil-onboarding-'));
try {
  const file = path.join(dir, 'tests.swift');
  await writeFile(file, read('WalletOnboardingPolicy.swift') + '\n' + tests);
  const known = '/nix/store/vfh0ykchqadjb9kdnlmppp0rc3r1b2a9-swift-5.8/bin/swiftc';
  const compiler = process.env.SWIFTC_BIN ?? (existsSync(known) ? known : 'swiftc');
  const run = spawnSync(compiler, ['-frontend', '-interpret', file], { encoding: 'utf8', timeout: 60000 });
  process.stdout.write(run.stdout); process.stderr.write(run.stderr);
  assert.equal(run.status, 0, 'actual Foundation-free onboarding policy must pass');
} finally { await rm(dir, { recursive: true, force: true }); }

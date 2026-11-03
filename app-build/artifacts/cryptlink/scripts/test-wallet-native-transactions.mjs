import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { Account, Asset, Memo, Networks, Operation, StrKey, TransactionBuilder } from '@stellar/stellar-sdk/base';
const require = createRequire(import.meta.url);
const root = new URL('../', import.meta.url).pathname;
const ios = path.join(root, 'modules/qyveil-ratchet-probe/ios');
const result = await build({ entryPoints: [path.join(root, 'lib/wallet/stellar.ts')], platform: 'node', format: 'cjs', bundle: true, write: false });
const mod = { exports: {} };
new Function('module', 'exports', 'require', result.outputFiles[0].text)(mod, mod.exports, require);
const config = mod.exports;
const from = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(7));
const to = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(8));
const now = 1793390000, maxTime = now + 120;
const tests = [];
const requestFixture = { action: 'payment', network: 'mainnet', source: from, destination: to,
  asset: 'XLM', amount: '1.25', memo: { type: 'none' }, activate: false };
const swiftJSON = x => x && typeof x === 'object'
  ? `[${Object.entries(x).map(([k, v]) => `${JSON.stringify(k)}: ${swiftJSON(v)}`).join(', ')}]`
  : JSON.stringify(x);
for (const network of ['testnet', 'mainnet']) {
  tests.push(`do {
    let request = try WalletPaymentRequest(fields: ${swiftJSON({ ...requestFixture, network })})
    check(request.network == .${network} && request.source == "${from}" && request.destination == "${to}" && !request.trustline, "native public payment intent ${network}")
  }`);
  for (const asset of ['USDC', 'EURC']) tests.push(`do {
    let request = try WalletPaymentRequest(fields: ${swiftJSON({ action: 'trustline', network, source: from, asset })})
    check(request.network == .${network} && request.trustline && request.destination == request.source && request.amount == "0", "native trustline intent ${network} ${asset}")
  }`);
}
for (const bad of [
  { ...requestFixture, network: 'other' }, { ...requestFixture, source: 'S'.repeat(56) },
  { ...requestFixture, destination: from }, { ...requestFixture, amount: '-1' },
  { ...requestFixture, amount: '1e2' }, { ...requestFixture, activate: 1 },
  { ...requestFixture, asset: 'USDC', activate: true }, { ...requestFixture, pin: 'do-not-forward' },
  { ...requestFixture, xdr: 'untrusted' }, { ...requestFixture, memo: { type: 'none', value: 'hidden' } },
  { action: 'trustline', network: 'mainnet', source: from, asset: 'XLM' },
]) tests.push(`rejects("hostile native public intent") { _ = try WalletPaymentRequest(fields: ${swiftJSON(bad)}) }`);
for (const net of ['testnet', 'mainnet']) {
  for (const asset of config.assetsFor(net)) {
    tests.push(`check(try WalletChain.${net}.issuer("${asset.code}") == ${asset.issuer ? JSON.stringify(asset.issuer) : 'nil'}, "issuer pin ${net} ${asset.code}")`);
    for (const memo of [Memo.none(), Memo.text('Café 🗝'), Memo.id('18446744073709551615')]) {
      const stMemo = memo.type === 'none' ? '.none' : memo.type === 'id' ? '.id("18446744073709551615")' : '.text("Café 🗝")';
      const sdk = new TransactionBuilder(new Account(from, '9007199254740993'), {
        fee: '100', networkPassphrase: net === 'testnet' ? Networks.TESTNET : Networks.PUBLIC,
      }).addMemo(memo).addOperation(Operation.payment({
        destination: to, asset: asset.issuer ? new Asset(asset.code, asset.issuer) : Asset.native(), amount: '123.0000001',
      })).setTimebounds(0, maxTime).build();
      tests.push(`do {
        let tx = try WalletTransaction(network: .${net}, source: "${from}", destination: "${to}",
          asset: "${asset.code}", amount: "123.0000001", nextSequence: 9007199254740994,
          fee: 100, maxTime: ${maxTime}, now: ${now}, memo: ${stMemo})
        check(hex(tx.unsignedEnvelope) == "${Buffer.from(sdk.toXDR(), 'base64').toString('hex')}", "SDK unsigned XDR ${net} ${asset.code} ${memo.type}")
        check(hex(tx.signaturePayload) == "${Buffer.from(sdk.signatureBase()).toString('hex')}", "SDK signature preimage ${net} ${asset.code} ${memo.type}")
      }`);
    }
  }
  const sdk = new TransactionBuilder(new Account(from, '42'), { fee: '200', networkPassphrase: config.NETWORKS[net].passphrase })
    .addOperation(Operation.createAccount({ destination: to, startingBalance: '1.2345678' })).setTimebounds(0, maxTime).build();
  tests.push(`do {
    let tx = try WalletTransaction(network: .${net}, source: "${from}", destination: "${to}",
      asset: "XLM", amount: "1.2345678", nextSequence: 43, fee: 200, maxTime: ${maxTime}, now: ${now}, activate: true)
    check(hex(tx.unsignedEnvelope) == "${Buffer.from(sdk.toXDR(), 'base64').toString('hex')}", "SDK activation ${net}")
  }`);
}
const body = `
var checks = 0
func check(_ value: Bool, _ label: String) { precondition(value, label); checks += 1 }
func hex(_ data: [UInt8]) -> String { data.map { ($0 < 16 ? "0" : "") + String($0, radix: 16) }.joined() }
func rejects(_ label: String, _ operation: () throws -> Void) {
  do { try operation(); preconditionFailure(label) } catch { checks += 1 }
}
${tests.join('\n')}
check(try WalletTransaction.positiveStroops("0.0000001") == 1, "one stroop")
check(try WalletTransaction.positiveStroops("922337203685.4775807") == Int64.max, "exact int64 maximum")
for value in ["0", "-1", "+1", "1e2", ".1", "1.", "00.1", "1.00000001", "922337203685.4775808", " 1", "1,5", "NaN"] {
  rejects("invalid amount") { _ = try WalletTransaction.positiveStroops(value) }
}
func make(_ source: String = "${from}", _ dest: String = "${to}", _ asset: String = "XLM",
          fee: UInt32 = 100, next: Int64 = 43, time: UInt64 = ${maxTime}, memo: WalletTransaction.Memo = .none, activate: Bool = false) throws {
  _ = try WalletTransaction(network: .testnet, source: source, destination: dest, asset: asset,
    amount: "1", nextSequence: next, fee: fee, maxTime: time, now: ${now}, memo: memo, activate: activate)
}
rejects("self payment") { try make("${from}", "${from}") }
rejects("wrong checksum") { try make(String(repeating:"G",count:56)) }
rejects("secret input") { try make(String(repeating:"S",count:56)) }
rejects("muxed account") { try make(String(repeating:"M",count:69)) }
rejects("unsupported token") { try make("${from}", "${to}", "FAKE") }
rejects("low fee") { try make(fee: 99) }
rejects("high fee") { try make(fee: 10001) }
rejects("sequence zero") { try make(next: 0) }
rejects("sequence negative") { try make(next: -1) }
rejects("expired") { try make(time: ${now}) }
rejects("long transaction lifetime") { try make(time: ${maxTime + 1}) }
rejects("unapproved token activation") { try make("${from}", "${to}", "USDC", activate: true) }
rejects("activation with memo") { try make(memo: .id("1"), activate: true) }
for memo in [WalletTransaction.Memo.text(""), .text(String(repeating:"a",count:29)), .text("bad\\ntext"), .id("00"), .id("-1"), .id("18446744073709551616")] {
  rejects("invalid memo") { try make(memo: memo) }
}
print("PASS \\\\(checks) real Swift native transaction checks, SDK-matched XDR/preimages for both networks. No signing/submission/device evidence.")
`;
const dir = await mkdtemp(path.join(tmpdir(), 'qyveil-native-transactions-'));
try {
  const file = path.join(dir, 'main.swift');
  await writeFile(file, await readFile(path.join(ios, 'WalletOnboardingPolicy.swift'), 'utf8') + '\n' +
    await readFile(path.join(ios, 'WalletTransaction.swift'), 'utf8') + '\n' +
    await readFile(path.join(ios, 'WalletPaymentRequest.swift'), 'utf8') + '\n' + body.replaceAll('\\\\(', '\\('));
  const known = '/nix/store/vfh0ykchqadjb9kdnlmppp0rc3r1b2a9-swift-5.8/bin/swiftc';
  const compiler = process.env.SWIFTC_BIN ?? (existsSync(known) ? known : 'swiftc');
  const run = spawnSync(compiler, ['-frontend', '-interpret', file], { encoding: 'utf8', timeout: 60000 });
  process.stdout.write(run.stdout); process.stderr.write(run.stderr);
  assert.equal(run.status, 0, 'actual native transaction serializer must match the SDK');
} finally { await rm(dir, { recursive: true, force: true }); }

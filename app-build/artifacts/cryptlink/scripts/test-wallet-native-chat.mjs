import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { StrKey } from '@stellar/stellar-sdk/base';

const ios = new URL('../modules/qyveil-ratchet-probe/ios/', import.meta.url);
const read = name => readFile(new URL(name, ios), 'utf8');
const from = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(7));
const to = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(8));
const body = `
var checks = 0
func check(_ value: Bool, _ label: String) { precondition(value, label); checks += 1 }
func rejects(_ label: String, _ operation: () throws -> Void) {
    do { try operation(); preconditionFailure(label) } catch { checks += 1 }
}
let now: UInt64 = 1_793_390_000
for net in WalletChain.allCases {
    for asset in ["XLM", "USDC", "EURC"] {
        let fields: [String: Any] = ["domain":"qyveil-stellar-payment-v1", "kind":"offer",
            "id":String(repeating:"a",count:32), "network":net.rawValue, "source":"${from}",
            "destination":"", "asset":asset, "amount":"1.25", "expiresAt":Int64(now + 300)]
        let offer = try WalletChatOffer(fields: fields)
        var accepted = fields; accepted["kind"] = "accept"; accepted["destination"] = "${to}"
        let acceptance = try WalletChatOffer(fields: accepted)
        check(offer.matches(acceptance), "exact acceptance, both networks/all assets")
        accepted["amount"] = "1.2500000"
        check(offer.matches(try WalletChatOffer(fields: accepted)), "decimal equality, not floating-point")
        accepted["amount"] = "1.2500001"
        check(!offer.matches(try WalletChatOffer(fields: accepted)), "amount substitution denied")
        accepted["amount"] = "1.25"; accepted["id"] = String(repeating:"b",count:32)
        check(!offer.matches(try WalletChatOffer(fields: accepted)), "offer substitution denied")
        accepted["id"] = offer.id; accepted["expiresAt"] = Int64(now + 301)
        check(!offer.matches(try WalletChatOffer(fields: accepted)), "expiry substitution denied")
        accepted["expiresAt"] = Int64(now + 300); accepted["network"] = net == .testnet ? "mainnet" : "testnet"
        check(!offer.matches(try WalletChatOffer(fields: accepted)), "network substitution denied")
        func tx(_ amount: String = "1.25", memo: WalletTransaction.Memo? = nil,
                fee: UInt32 = 100, max: UInt64 = now + 120, activate: Bool = false) throws -> WalletTransaction {
            try WalletTransaction(network: net, source: "${from}", destination: "${to}", asset: asset,
                amount: amount, nextSequence: 1, fee: fee, maxTime: max, now: now,
                memo: memo ?? .text(offer.memo), activate: activate)
        }
        func allows(_ transaction: WalletTransaction, time: Double = Double(now), up: Double = 20) -> Bool {
            offer.permits(transaction, now: time, started: 10, uptime: up)
        }
        let valid = try tx()
        check(allows(valid), "native-built matching payment permitted")
        check(!allows(try tx("2")), "actual transaction amount enforced")
        check(!allows(try tx(memo: WalletTransaction.Memo.none)), "missing bound memo denied")
        check(!allows(try tx(memo: .text("different"))), "memo substitution denied")
        var shortFields = fields; shortFields["expiresAt"] = Int64(now + 60)
        let shortOffer = try WalletChatOffer(fields: shortFields)
        check(!shortOffer.permits(valid, now: Double(now), started: 10, uptime: 20), "envelope may not outlive the offer")
        check(!allows(valid, time: Double(now + 300)), "wall-clock expiry")
        check(!allows(valid, up: 310), "monotonic expiry")
        check(!allows(valid, up: 9), "backwards monotonic clock")
        check(!allows(valid, time: .nan), "NaN denied")
        if asset == "XLM" { rejects("activation cannot carry the bound memo") { _ = try tx(activate: true) } }
        for (key, value) in [("domain", "other"), ("kind", "receipt"), ("source", "G"),
                             ("amount", "0"), ("asset", "XRP"), ("id", "a")] {
            var bad = fields; bad[key] = value
            rejects("bad schema") { _ = try WalletChatOffer(fields: bad) }
        }
        var extra = fields; extra["xdr"] = "caller bytes"
        rejects("extra caller bytes") { _ = try WalletChatOffer(fields: extra) }
    }
}
check(!WalletChatOffer.identifier(String(repeating:"g",count:32)), "IDs must be hex")
print("PASS \\\\(checks) actual Swift chat-offer policy checks; no custody, Apple runtime or real transfers.")
`;
const dir = await mkdtemp(path.join(tmpdir(), 'qyveil-chat-offer-'));
try {
  const file = path.join(dir, 'main.swift');
  await writeFile(file, (await Promise.all(['WalletOnboardingPolicy.swift', 'WalletTransaction.swift', 'WalletChatOffer.swift'].map(read))).join('\n') + '\n' + body.replaceAll('\\\\(', '\\('));
  const known = '/nix/store/vfh0ykchqadjb9kdnlmppp0rc3r1b2a9-swift-5.8/bin/swiftc';
  const compiler = process.env.SWIFTC_BIN ?? (existsSync(known) ? known : 'swiftc');
  const result = spawnSync(compiler, ['-frontend', '-interpret', file], { encoding: 'utf8', timeout: 60000 });
  process.stdout.write(result.stdout); process.stderr.write(result.stderr);
  assert.equal(result.status, 0, 'native offer policy must execute');
  const lab = await read('IsolatedRatchetLab.swift');
  assert.match(lab, /receipt\.count == 96/);
  assert.match(lab, /walletChatAcceptances\.contains\(acceptance\)/);
  assert.match(lab, /walletChatGrants\.removeValue\(forKey: key\)[\s\S]*executeNativeWalletPayment/);
  assert.match(lab, /transaction\.destination == chatAcceptance\?\.destination/);
  assert.match(lab, /self\.walletChatScope\?\.connection == connection/);
  const store = await read('WalletSeedStore.swift');
  assert.match(store, /prepareChatGrant[\s\S]*PinMessageStore\.open\(original, pin: pin\)/);
  assert.match(store, /prepareChatSigning[\s\S]*grant\.original == original/);
  const journal = await read('WalletPaymentController.swift');
  assert.ok(journal.indexOf('try journal.save(self.request)') < journal.indexOf('self.fetch("/transactions", body:'));
  assert.match(journal, /WalletChatResultStore\.load\(request, id: id\)/);
  assert.match(journal, /binding: pending\.chatBinding/);
  const results = await read('WalletChatResultStore.swift');
  assert.match(results, /p\["binding"\] == \(try binding\(request\)\)/);
  assert.match(results, /kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly/);
  console.log('PASS native chat source contracts: incoming authentication, conversation/intent binding, consumed preapproval, native PIN, persistent result binding and journal-before-POST. Not Apple SDK/device evidence.');
} finally { await rm(dir, { recursive: true, force: true }); }

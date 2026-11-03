import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const root = new URL('../', import.meta.url);
const read = file => readFileSync(new URL(file, root), 'utf8');
const ios = 'modules/qyveil-ratchet-probe/ios/';
const flow = read(ios + 'WalletPaymentController.swift');
const lab = read(ios + 'IsolatedRatchetLab.swift');
const module = read(ios + 'QyveilRatchetProbeModule.swift');
const home = read('components/WalletHome.tsx');
assert.ok(module.includes('Function("walletPaymentVersion") { 1 }'));
assert.ok(module.includes('AsyncFunction("walletExecutePayment")'));
assert.ok(module.includes('executeNativeWalletPayment(request, english: english, promise: promise)'));
for (const guard of [
  'walletPublicViews[request.network.rawValue] == request.source',
  'self.walletPaymentFlow === flow && self.keyEpoch == generation',
  '(try? PinMessageStore.load()) == record',
  'store.prepareSigning(transaction, pin: pin, original: record)',
  'self.approveNativeWallet(plan.intent)',
  'store.commitSigning(plan, authorization: self.walletAuthorization',
  'flow.protected && flow.admitted?() == true',
  'walletPaymentFlow?.cancel("WALLET_CANCELLED")',
]) assert.ok(lab.includes(guard), guard);
for (const guard of [
  'guard surface.install(), current',
  'UIApplication.willResignActiveNotification',
  'UIApplication.protectedDataWillBecomeUnavailableNotification',
  'UIScreen.capturedDidChangeNotification',
  'completionHandler(nil)', // redirect rejection
  'URLSessionConfiguration.ephemeral',
  'kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly',
  'config.timeoutIntervalForResource = 25',
  'sequence >= 0, sequence < Int64.max',
  'WalletTransaction(network: self.request.network',
  'pin.isSecureTextEntry = true',
  'let reveal = WalletStyle.revealButton(',
  'self.fetch("/transactions/\\(signed.hash)")',
  'fields?["hash"] as? String == signed.hash',
]) assert.ok(flow.includes(guard), guard);
const confirm = flow.slice(flow.indexOf('@objc private func confirm()'));
assert.ok(confirm.indexOf('journal.save(self.request)') < confirm.indexOf('self.fetch("/transactions", body:'),
  'journal must commit before any POST');
assert.ok(flow.includes('if let pending = try WalletPaymentJournal.load(request)'));
assert.ok(flow.includes('date.timeIntervalSince1970 > Double(pending.maxTime)'),
  'local wall clock alone must never release an uncertain transaction');
assert.equal((flow.match(/fetch\("\/transactions", body:/g) ?? []).length, 1,
  'no hidden automatic resubmission loop');
assert.doesNotMatch(flow, /UIPasteboard|print\(|UserDefaults|http:\/\/|try!/);
assert.ok(home.includes('walletPaymentAvailable(account.network)'));
assert.ok(home.includes("account.activated && missing.length > 0"));
assert.doesNotMatch(home, /Mainnet (?:stays locked|bleibt gesperrt)/);
console.log('PASS native payment source contracts: native PIN/review, epoch/capture guards, fixed Horizon origins, journal-before-POST, hash reconciliation and Mainnet trustline UI. Not Apple compilation or runtime evidence.');

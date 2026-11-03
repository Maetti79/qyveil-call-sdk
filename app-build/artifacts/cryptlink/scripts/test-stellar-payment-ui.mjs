import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const React = require('react'), { create, act } = require('react-test-renderer');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const dir = await mkdtemp(path.join(tmpdir(), 'qyveil-payment-ui-'));
const root = new URL('../', import.meta.url).pathname;
const f = { language: 'en', state: 'active', access: true, calls: 0, closes: 0, listener: null, pending: null, deferred: false, signals: [], pay: false, sends: [], sendResolve: null };
globalThis.__paymentUI = f;
const stubs = {
  'react-native': `export const Platform={OS:'ios'},Modal='Modal',View='View',ScrollView='ScrollView',Pressable='Pressable',Switch='Switch',TextInput='TextInput',
    StyleSheet={create:x=>x,hairlineWidth:1},AppState={get currentState(){return globalThis.__paymentUI.state},
    addEventListener:(_,fn)=>{globalThis.__paymentUI.listener=fn;return {remove(){globalThis.__paymentUI.listener=null}}}};`,
  '@expo/vector-icons': `export const Feather='Feather';`,
  'react-native-safe-area-context': 'export const useSafeAreaInsets=()=>({top:0,bottom:0});',
  '@/hooks/useColors': 'export const useColors=()=>({});',
  '@/providers/LanguageProvider': 'export const useLanguage=()=>({language:globalThis.__paymentUI.language});',
  '@/components/ui': "export const Action='Action',AppText='AppText',Card='Card',IconAction='IconAction',Notice='Notice';",
  '@/lib/wallet/native-security': `export async function assertWalletReadAccess(){if(!globalThis.__paymentUI.access)throw Error('WALLET_LOCKED')}
    export const walletPaymentAvailable=()=>globalThis.__paymentUI.pay;
    export function executeNativeWalletPayment(req,en){const f=globalThis.__paymentUI;f.sends.push([req,en]);return new Promise(r=>{f.sendResolve=r})}`,
  '@/lib/wallet/payment-query': `export async function fetchPaymentEvidence(n,s,d,signal){const f=globalThis.__paymentUI;
    f.calls++;f.signals.push(signal);if(f.deferred)return new Promise(resolve=>{f.pending=()=>resolve(f.evidence)});
    return f.evidence;}`,
};
try {
  const outfile = path.join(dir, 'ui.cjs');
  await build({ entryPoints: [path.join(root, 'components/wallet/PaymentModal.tsx')], outfile, bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent',
    plugins: [{ name: 'ui-fixtures', setup(b) {
      b.onResolve({ filter: /^react(?:\/.*)?$/ }, args => ({ path: require.resolve(args.path), external: true }));
      b.onResolve({ filter: /.*/ }, args => args.path in stubs ? { path: args.path, namespace: 'fixture' } : undefined);
      b.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: stubs[args.path], loader: 'js' }));
    } }],
  });
  const { PaymentModal } = require(outfile);
  const { StrKey } = await import('@stellar/stellar-sdk/base');
  const source = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(1));
  const destination = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(2));
  const account = address => ({ account_id: address, sequence: '100', last_modified_ledger: 99, subentry_count: 0,
    num_sponsoring: 0, num_sponsored: 0, data: {}, thresholds: { low_threshold: 0, med_threshold: 0, high_threshold: 0 },
    signers: [{ key: address, type: 'ed25519_public_key', weight: 1 }],
    balances: [{ asset_type: 'native', balance: '10', selling_liabilities: '0', buying_liabilities: '0' }] });
  f.evidence = { source: account(source), destination: account(destination), observedAt: Math.floor(Date.now() / 1000),
    ledger: { sequence: 100, base_reserve_in_stroops: 5000000, base_fee_in_stroops: 100 } };
  let view;
  const mount = async (network = 'testnet') => {
    await act(async () => { view = create(React.createElement(PaymentModal, {
      account: { address: source, network, activated: true }, onClose: () => { f.closes++; },
    })); });
  };
  const one = id => view.root.findByProps({ testID: id });
  const change = async (id, value, prop = 'onChangeText') => { await act(async () => one(id).props[prop](value)); };
  const press = async id => { await act(async () => { await one(id).props.onPress(); }); };
  await mount();
  assert.equal(f.calls, 0);
  assert.equal(one('payment-prepare').props.disabled, true);
  await change('payment-destination', destination);
  await change('payment-amount', '-1');
  assert.equal(one('payment-amount').props.value, '-1', 'never silently change negative input into a positive payment');
  await change('payment-amount', '1');
  assert.equal(one('payment-prepare').props.disabled, true, 'recipient disclosure needs separate consent');
  await change('payment-consent', true, 'onValueChange');
  f.access = false;
  await press('payment-prepare');
  assert.equal(f.calls, 0, 'no address query on native denial');
  assert.match(JSON.stringify(view.toJSON()), /Wallet access is locked/);
  f.access = true;
  await press('payment-prepare');
  assert.equal(f.calls, 1);
  assert.match(JSON.stringify(view.toJSON()), /Nothing has been transferred/);
  assert.equal(one('payment-sign-disabled').props.disabled, true);
  assert.match(JSON.stringify(view.toJSON()), /requires a new iPhone build/, 'old binary/browser shows update requirement');
  assert.equal(f.sends.length, 0, 'no automatic native send');
  f.pay = true;
  await press('payment-again');
  assert.equal(view.root.findAllByProps({ testID: 'payment-sign-disabled' }).length, 0);
  assert.equal(f.sends.length, 0, 'fresh review still does not auto-send');
  let sendWork;
  await act(async () => { sendWork = one('payment-send-native').props.onPress(); });
  assert.equal(f.sends.length, 1);
  const [req, enFlag] = f.sends[0];
  assert.deepEqual(req, { action: 'payment', network: 'testnet', source, destination, asset: 'XLM', amount: '1', memo: { type: 'none' }, activate: false });
  assert.equal(enFlag, true);
  assert.ok(!('xdr' in req) && !('hash' in req) && !('pin' in req), 'no XDR/hash/PIN crosses to native');
  await act(async () => { f.state = 'background'; f.listener('background'); });
  assert.equal(f.closes, 0, 'in-flight native send keeps sheet open');
  f.state = 'active';
  await act(async () => { await one('payment-send-native').props.onPress(); });
  assert.equal(f.sends.length, 1, 'no double send while pending');
  const hash = 'ab'.repeat(32);
  await act(async () => { f.sendResolve({ status: 'pending', hash, network: 'testnet', source }); await sendWork; });
  const out = JSON.stringify(view.toJSON());
  assert.equal(view.root.findAllByProps({ testID: 'payment-result-pending' }).length, 1);
  assert.ok(out.includes(hash), 'pending shows hash');
  assert.match(out, /do not send again/i);
  assert.equal(view.root.findAllByProps({ testID: 'payment-send-native' }).length + view.root.findAllByProps({ testID: 'payment-again' }).length, 0, 'pending offers no retry');
  await act(async () => view.unmount());
  f.pay = false; f.sends = [];
  await mount();
  await change('payment-destination', destination);
  await change('payment-amount', '1');
  await change('payment-consent', true, 'onValueChange');
  await press('payment-prepare');
  assert.ok(JSON.stringify(view.toJSON()).includes(destination), 'full recipient in review');
  await press('payment-edit');
  await change('payment-asset-USDC', undefined, 'onPress');
  await press('payment-prepare');
  assert.match(JSON.stringify(view.toJSON()), /Not enough available balance/);
  await change('payment-asset-XLM', undefined, 'onPress');
  f.deferred = true;
  let work;
  await act(async () => { work = one('payment-prepare').props.onPress(); });
  assert.ok(f.pending);
  await change('payment-consent', false, 'onValueChange');
  assert.equal(f.signals.at(-1).aborted, true);
  await act(async () => { f.pending(); await work; });
  assert.equal(view.root.findAllByProps({ testID: 'payment-no-transfer' }).length, 0, 'consent revocation drops late result');
  await change('payment-consent', true, 'onValueChange');
  await act(async () => { work = one('payment-prepare').props.onPress(); });
  await act(async () => { f.state = 'background'; f.listener('background'); });
  assert.equal(f.closes, 1);
  assert.equal(f.signals.at(-1).aborted, true);
  await act(async () => { f.pending(); await work; });
  assert.equal(view.root.findAllByProps({ testID: 'payment-no-transfer' }).length, 0, 'background blocks late result');
  await act(async () => view.unmount());
  f.state = 'active'; f.language = 'de'; f.deferred = false;
  await mount('mainnet');
  assert.match(JSON.stringify(view.toJSON()), /Zahlung vorbereiten/);
  assert.match(JSON.stringify(view.toJSON()), /Mainnet/);
  assert.equal(one('payment-consent').props.value, false);
  assert.equal(one('payment-destination').props.value, '');
  await act(async () => view.unmount());
  console.log('PASS real payment UI: consent, native admission before disclosure, raw amount preservation, review/unsigned status, asset error, cancellation, background, late result rejection, DE/EN and fresh Mainnet sheet. Explicit native send intent (no XDR/PIN), update-required gating, pending hash without retry. Native signing not exercised.');
} finally { await rm(dir, { recursive: true, force: true }); delete globalThis.__paymentUI; }

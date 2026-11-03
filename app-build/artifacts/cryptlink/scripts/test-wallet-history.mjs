import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url), root = fileURLToPath(new URL('../', import.meta.url));
const dir = await mkdtemp(path.join(tmpdir(), 'qyveil-wallet-history-'));
const React = require('react'), { act, create } = require('react-test-renderer');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const state = globalThis.__historyTest = { listener: null, en: true };
const stubs = {
  'react-native': `export const Modal='Modal',View='View',Pressable='Pressable',ScrollView='ScrollView',RefreshControl='RefreshControl',ActivityIndicator='ActivityIndicator',TextInput='TextInput',Platform={OS:'web',select:x=>x.web??x.default},StyleSheet={create:x=>x};export const AppState={currentState:'active',addEventListener:(_,fn)=>{globalThis.__historyTest.listener=fn;return {remove(){globalThis.__historyTest.listener=null}}}};`,
  '@expo/vector-icons': `export const Feather='Feather';`,
  'react-native-safe-area-context': `export const useSafeAreaInsets=()=>({bottom:0});`,
  '@/providers/LanguageProvider': `export const useLanguage=()=>({language:globalThis.__historyTest.en?'en':'de'});`,
  '@/hooks/useColors': `export const useColors=()=>({primary:'#5BFF45',receive:'#6CB6FF',mutedForeground:'#999',background:'#000'});`,
  '@/components/ui': `export const AppText='AppText',Card='Card',Action='Action',IconAction='IconAction',Notice='Notice';`,
};
let tree;
try {
  const outfile = path.join(dir, 'history.cjs');
  await build({
    stdin: { contents: `export * from './lib/wallet/history';export * from './lib/wallet/stellar';export {StrKey} from '@stellar/stellar-sdk/base';export {AssetHistoryModal} from './components/wallet/AssetHistoryModal';`, resolveDir: root },
    bundle: true, outfile, platform: 'node', format: 'cjs', logLevel: 'silent',
    plugins: [{ name: 'platform-fixture', setup(b) {
      b.onResolve({ filter: /.*/ }, a => {
        if (a.path === 'react' || a.path.startsWith('react/')) return { path: require.resolve(a.path), external: true };
        if (a.path in stubs) return { path: a.path, namespace: 'fixture' };
      });
      b.onLoad({ filter: /.*/, namespace: 'fixture' }, a => ({ contents: stubs[a.path], loader: 'js' }));
    } }],
  });
  const { parseHistoryPage, fetchHistoryPage, AssetHistoryModal, StrKey, assetsFor, NETWORKS } = require(outfile);
  const address = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(1));
  const other = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(2));
  const hash = 'a'.repeat(64), signal = new AbortController().signal;
  const page = records => ({ _embedded: { records } });
  const payment = (paging, changes = {}) => ({
    paging_token: String(paging), type: 'payment', transaction_hash: hash, transaction_successful: true,
    created_at: '2026-10-31T10:00:00Z', from: other, to: address, amount: '2.0000000', asset_type: 'native', ...changes,
  });
  for (const network of ['testnet', 'mainnet']) {
    const issuer = assetsFor(network)[1].issuer;
    const records = [
      payment(100), payment(99, { from: address, to: other, amount: '3.5000000' }),
      payment(98, { asset_type: 'credit_alphanum4', asset_code: 'USDC', asset_issuer: issuer }),
      payment(97, { asset_type: 'credit_alphanum4', asset_code: 'USDC', asset_issuer: other }),
      payment(96, { transaction_successful: false }),
      payment(95, { from: address, to: address }),
      payment(94, { type: 'create_account', funder: other, account: address, starting_balance: '5.0000000' }),
      payment(93, { type: 'path_payment_strict_send', from: address, to: other, source_asset_type: 'native', source_amount: '4.0000000',
        asset_type: 'credit_alphanum4', asset_code: 'USDC', asset_issuer: issuer, amount: '1.0000000' }),
    ];
    const xlm = parseHistoryPage(network, address, 'XLM', page(records));
    assert.deepEqual(xlm.transfers.map(r => [r.direction, r.amount]), [['incoming','2'],['outgoing','3.5'],['self','2'],['incoming','5'],['outgoing','4']]);
    const usdc = parseHistoryPage(network, address, 'USDC', page(records));
    assert.equal(usdc.transfers.length, 1, 'issuer spoof and outgoing path destination asset excluded');
    assert.equal(usdc.transfers[0].amount, '2');
    assert.equal(parseHistoryPage(network, other, 'USDC', page([records.at(-1)])).transfers[0].amount, '1');
    assert.equal(parseHistoryPage(network, address, 'EURC', page(records)).transfers.length, 0);
  }
  assert.deepEqual(parseHistoryPage('testnet', address, 'XLM', null), { transfers: [], cursor: null });
  const fifty = Array.from({ length: 50 }, (_, i) => payment(200 - i));
  assert.equal(parseHistoryPage('testnet', address, 'XLM', page(fifty)).cursor, '151');
  for (const raw of [page([...fifty, payment(1)]), page([payment(1), payment(2)]),
    page([payment(2, { transaction_hash: 'bad' })]), page([payment(2, { created_at: 'invalid' })]),
    page([payment(2, { amount: '1e7' })]), page([payment(2, { paging_token: 'https://evil.test' })])]) {
    assert.throws(() => parseHistoryPage('testnet', address, 'XLM', raw));
  }
  assert.throws(() => parseHistoryPage('testnet', address, 'XLM', page([payment(151)]), '151'));
  let calls = [], network = 'mainnet', records = [payment(100)], fail = false, deferred = null;
  const response = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
  const fetcher = async (url, init) => {
    calls.push(url); assert.equal(init.method, 'GET'); assert.equal(init.credentials, 'omit'); assert.equal(init.redirect, 'error');
    assert.ok(url.startsWith(NETWORKS[network].horizon + '/'));
    if (url.endsWith('/')) return response({ network_passphrase: NETWORKS[network].passphrase });
    if (deferred) return new Promise(resolve => { deferred.resolve = resolve; });
    if (fail) throw Error('NETWORK');
    return response(page(records));
  };
  await fetchHistoryPage('mainnet', address, 'XLM', signal, '200', fetcher);
  assert.ok(calls.at(-1).endsWith('include_failed=false&cursor=200'));
  await assert.rejects(fetchHistoryPage('mainnet', address, 'XLM', signal, '200&evil=1', fetcher));
  await assert.rejects(fetchHistoryPage('mainnet', address, 'XLM', signal, null,
    async () => response({ network_passphrase: NETWORKS.testnet.passphrase })), /WRONG_NETWORK/);
  const missing = await fetchHistoryPage('mainnet', address, 'XLM', signal, null,
    async url => url.endsWith('/') ? response({ network_passphrase: NETWORKS.mainnet.passphrase }) : response({}, 404));
  assert.equal(missing.transfers.length, 0);

  const oldFetch = globalThis.fetch; globalThis.fetch = fetcher;
  let closed = 0;
  const mount = () => create(React.createElement(AssetHistoryModal, { network, address, asset: 'XLM', onClose: () => { closed++; } }));
  const transfers = () => tree.root.findAllByType('Pressable');
  try {
    records = fifty;
    await act(async () => { tree = mount(); });
    assert.equal(transfers().length, 50, 'real modal renders ledger transfers');
    await act(async () => transfers()[0].props.onPress());
    assert.ok(tree.root.findAllByType('AppText').some(n => n.props.children === address || n.props.children === other));
    records = [payment(150, { from: address, to: other })];
    await act(async () => tree.root.findByType('Action').props.onPress());
    assert.equal(transfers().length, 51, 'older page appended');
    assert.equal(tree.root.findAllByType('Action').length, 0, 'pagination ends');
    fail = true;
    await act(async () => tree.root.findByType('ScrollView').props.refreshControl.props.onRefresh());
    assert.equal(tree.root.findByType('Notice').props.error, true);
    fail = false; records = [];
    await act(async () => tree.root.findByType('Action').props.onPress());
    assert.equal(transfers().length, 0, 'retry repeats failed refresh rather than loading another page');
    assert.match(tree.root.findByType('Notice').props.children, /No XLM transfers yet/);
    deferred = {};
    await act(async () => tree.root.findByType('ScrollView').props.refreshControl.props.onRefresh());
    await act(async () => state.listener('background'));
    assert.equal(closed, 1, 'background hides history');
    await act(async () => deferred.resolve(response(page([payment(101)]))));
    assert.equal(transfers().length, 0, 'late response cannot restore hidden data');
    await act(async () => tree.unmount()); tree = null;
  } finally { globalThis.fetch = oldFetch; }
  for (const file of ['components/WalletHome.tsx', 'components/wallet/BrowserWalletPanel.tsx']) {
    const source = await readFile(path.join(root, file), 'utf8');
    assert.match(source, /testID=\{`wallet-asset-\$\{b.code\}`\}/);
    assert.match(source, /onPress=\{\(\) => setHistory\(/);
    assert.match(source, /<AssetHistoryModal/);
  }
  console.log('PASS asset history: exact issuer/network, funding/path directions, self, invalid data, bounded pagination, fixed-host GETs, unfunded accounts; real modal render/details/older pages/refresh/retry/background/stale-result guards; web+iPhone entry contracts. No signing or funds moved.');
} finally {
  if (tree) await act(async () => tree.unmount());
  await rm(dir, { recursive: true, force: true });
}

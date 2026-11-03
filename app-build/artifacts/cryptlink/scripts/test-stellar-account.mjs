import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const root = new URL('../', import.meta.url).pathname;
const dir = await mkdtemp(path.join(tmpdir(), 'qyveil-stellar-test-'));
let checks = 0;
const check = (fn) => { fn(); checks++; };
try {
  const outfile = path.join(dir, 'wallet.cjs');
  await build({
    stdin: { contents: `
      export * from './lib/wallet/amount';
      export * from './lib/wallet/stellar';
      export * from './lib/wallet/horizon';
      export * from './lib/wallet/account-session';
      export { StrKey } from '@stellar/stellar-sdk/base';
    `, resolveDir: root },
    outfile, bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent',
  });
  const { stroops, decimal, publicAccount, walletNetwork, receiveURI, StrKey, TEST_ASSETS, MAIN_ASSETS,
    NETWORKS, parseAccount, fetchStellarAccount, stellarJSON, createAccountSession } = require(outfile);
  const address = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(1));
  const other = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(2));
  for (const value of ['0', '0.0000001', '1', '123.45', '922337203685.4775807']) {
    check(() => assert.equal(stroops(decimal(stroops(value))), stroops(value)));
  }
  for (const value of ['-1', '1e2', '01', '1.00000001', 'NaN', 'Infinity', '1,5', '', '1.', '922337203685.4775808', 0, null]) {
    check(() => assert.throws(() => stroops(value)));
  }
  check(() => assert.equal(publicAccount(` ${address} `), address));
  for (const value of [address.slice(0, -1) + 'Z', other.toLowerCase(), 'S'.repeat(56), 'abandon '.repeat(12), 'https://example.org', 'G'.repeat(100000)]) {
    check(() => assert.throws(() => publicAccount(value)));
  }
  check(() => assert.equal(walletNetwork(undefined), 'testnet'));
  check(() => assert.equal(walletNetwork('mainnet'), 'mainnet'));
  check(() => assert.throws(() => walletNetwork('https://evil.invalid')));
  for (const network of ['testnet', 'mainnet']) {
    for (const asset of (network === 'testnet' ? TEST_ASSETS : MAIN_ASSETS)) {
      check(() => { if (asset.issuer) assert.equal(publicAccount(asset.issuer), asset.issuer); });
      const uri = new URL(receiveURI(network, address, asset.code));
      check(() => assert.equal(uri.searchParams.get('network_passphrase'), NETWORKS[network].passphrase));
      check(() => assert.equal(uri.searchParams.get('asset_issuer'), asset.issuer));
    }
  }
  const ledger = { sequence: 100, base_reserve_in_stroops: 5000000 };
  const native = { asset_type: 'native', balance: '10.0000000', selling_liabilities: '1.0000000', buying_liabilities: '0.0000000' };
  const usdc = { asset_type: 'credit_alphanum4', asset_code: 'USDC', asset_issuer: TEST_ASSETS[1].issuer,
    balance: '12.3400000', limit: '100.0000000', is_authorized: true, selling_liabilities: '2.0000000', buying_liabilities: '3.0000000' };
  const account = { account_id: address, subentry_count: 1, num_sponsoring: 2, num_sponsored: 1,
    last_modified_ledger: 99, balances: [native, usdc, { ...usdc, asset_issuer: other, balance: '999999.0000000' }] };
  const parsed = parseAccount('testnet', address, account, ledger);
  // Reproduce a legitimate account response larger than the former 256 KiB cap,
  // without retaining any user's public account in the regression fixture.
  const largeAccount = { ...account, subentry_count: 899, balances: [native,
    ...Array.from({ length: 899 }, (_, i) => ({ ...usdc, asset_code: `OTHER${i}`, asset_issuer: other,
      _links: { self: { href: `https://horizon.stellar.org/dummy/${'x'.repeat(200)}` } } }))] };
  const largeBody = JSON.stringify(largeAccount);
  assert.ok(Buffer.byteLength(largeBody) > 262144 && Buffer.byteLength(largeBody) < 2097152);
  const signal = new AbortController().signal;
  for (const declared of [false, true]) {
    const value = await stellarJSON('mainnet', async () => new Response(largeBody, {
      headers: declared ? { 'content-length': String(Buffer.byteLength(largeBody)) } : {},
    }), `/accounts/${address}`, signal);
    check(() => assert.equal(parseAccount('mainnet', address, value, ledger).balances[0].code, 'XLM'));
  }
  const tooBig = ' '.repeat(2097153);
  await assert.rejects(stellarJSON('mainnet', async () => new Response(tooBig),
    `/accounts/${address}`, signal), /INVALID_RESPONSE/);
  await assert.rejects(stellarJSON('mainnet', async () => new Response(' '.repeat(262145)), '/', signal), /INVALID_RESPONSE/);
  // Native-style fetch without body streams is still byte-bounded (including Unicode).
  const noStream = text => ({ ok: true, status: 200, headers: new Headers(), text: async () => text });
  check(() => assert.equal(largeAccount.balances.length, 900));
  const nativeLarge = await stellarJSON('mainnet', async () => noStream(largeBody), `/accounts/${address}`, signal);
  check(() => assert.equal(nativeLarge.account_id, address));
  await assert.rejects(stellarJSON('mainnet', async () => noStream(JSON.stringify('ä'.repeat(1100000))),
    `/accounts/${address}`, signal), /INVALID_RESPONSE/);
  if (process.argv[2] === '--capture') {
    const capturedAccount = JSON.parse(readFileSync(process.argv[3], 'utf8'));
    const capturedLedger = JSON.parse(readFileSync(process.argv[4], 'utf8'));
    const captured = await fetchStellarAccount('mainnet', capturedAccount.account_id, signal, async url =>
      new Response(JSON.stringify(url.includes('/accounts/') ? capturedAccount : url.includes('/ledgers?') ?
        capturedLedger : { network_passphrase: NETWORKS.mainnet.passphrase })));
    check(() => assert.equal(captured.activated, true));
    console.log('PASS supplied public Mainnet snapshot through full bounded fetch/parser; no keys, writes or balance logging.');
  }
  check(() => assert.equal(parsed.reserve, '2'));
  check(() => assert.equal(parsed.balances[0].available, '7'));
  check(() => assert.equal(parsed.balances[1].total, '12.34', 'counterfeit ticker ignored'));
  check(() => assert.equal(parsed.balances[1].available, '10.34'));
  check(() => assert.equal(parsed.balances[1].capacity, '84.66'));
  check(() => assert.equal(parsed.balances[2].total, null));
  check(() => assert.equal(parsed.balances[2].state, 'missing-trustline'));
  const unactivated = parseAccount('mainnet', address, null, ledger);
  check(() => assert.equal(unactivated.activated, false));
  check(() => assert.ok(unactivated.balances.every(row => row.total === null)));
  check(() => assert.equal(parseAccount('mainnet', address, account, ledger).balances[1].total, null, 'network-specific issuer'));
  const unauthorized = parseAccount('testnet', address, { ...account, balances: [native, { ...usdc, is_authorized: false }] }, ledger);
  check(() => assert.equal(unauthorized.balances[1].state, 'unauthorized'));
  check(() => assert.equal(unauthorized.balances[1].available, null));
  const full = parseAccount('testnet', address, { ...account, balances: [native, { ...usdc, limit: '15.34' }] }, ledger);
  check(() => assert.equal(full.balances[1].state, 'limit-reached'));
  for (const patch of [{ account_id: other }, { balances: [] }, { balances: [native, native] },
    { num_sponsoring: -1 }, { last_modified_ledger: 101 }, { balances: [native, { ...usdc, balance: 'bad' }] },
    { balances: [native, usdc, usdc] }]) {
    check(() => assert.throws(() => parseAccount('testnet', address, { ...account, ...patch }, ledger)));
  }
  const response = (value, status = 200) => new Response(JSON.stringify(value), { status });
  for (const network of ['testnet', 'mainnet']) {
    const calls = [];
    const fetcher = async (url, init) => {
      calls.push({ url, init });
      return url.endsWith('/') ? response({ network_passphrase: NETWORKS[network].passphrase }) :
        url.includes('/ledgers?') ? response({ _embedded: { records: [ledger] } }) : response(account);
    };
    const result = await fetchStellarAccount(network, address, new AbortController().signal, fetcher);
    check(() => assert.equal(result.network, network));
    check(() => assert.equal(calls.length, 3));
    check(() => assert.ok(calls.every(call => call.url.startsWith(NETWORKS[network].horizon + '/') && call.init.method === 'GET' && call.init.credentials === 'omit')));
  }
  let sent = 0;
  await assert.rejects(fetchStellarAccount('testnet', 'S'.repeat(56), new AbortController().signal, async () => { sent++; }));
  check(() => assert.equal(sent, 0, 'invalid input never sent'));
  await assert.rejects(fetchStellarAccount('testnet', address, new AbortController().signal, async () => {
    sent++; return response({ network_passphrase: NETWORKS.mainnet.passphrase });
  }), /WRONG_NETWORK/);
  check(() => assert.equal(sent, 1, 'stop before leaking address to wrong-network response'));
  const missing = await fetchStellarAccount('testnet', address, new AbortController().signal, async url =>
    url.endsWith('/') ? response({ network_passphrase: NETWORKS.testnet.passphrase }) :
      url.includes('/accounts/') ? response({}, 404) : response({ _embedded: { records: [ledger] } }));
  check(() => assert.equal(missing.activated, false));
  await assert.rejects(fetchStellarAccount('testnet', address, new AbortController().signal, async url =>
    url.endsWith('/') ? response({ network_passphrase: NETWORKS.testnet.passphrase }) : response({}, 503)), /NETWORK/);
  await assert.rejects(fetchStellarAccount('testnet', address, new AbortController().signal, async () =>
    new Response('{"bad":', { status: 200 })), /INVALID_RESPONSE/);
  await assert.rejects(fetchStellarAccount('testnet', address, new AbortController().signal, async () =>
    new Response('x'.repeat(262145))), /INVALID_RESPONSE/);
  const pending = [];
  const session = createAccountSession((network, addr, signal) => new Promise((resolve, reject) => pending.push({ network, addr, signal, resolve, reject })));
  const first = session.inspect('testnet', address);
  const second = session.inspect('mainnet', other);
  check(() => assert.equal(pending[0].signal.aborted, true));
  pending[1].resolve({ ...parsed, network: 'mainnet', address: other });
  await second;
  pending[0].resolve(parsed);
  await first;
  check(() => assert.equal(session.snapshot().account.address, other, 'late response cannot replace new account'));
  const refreshed = session.inspect('mainnet', other);
  pending[2].reject(Error('NETWORK'));
  await refreshed;
  check(() => assert.equal(session.snapshot().account.address, other, 'stale balance retained with error, not zero'));
  check(() => assert.equal(session.snapshot().error, 'NETWORK'));
  const locked = session.inspect('mainnet', other);
  session.clear();
  pending[3].resolve(parsed);
  await locked;
  check(() => assert.equal(session.snapshot().account, null, 'late result cannot reopen after clear'));
  check(() => assert.equal(session.snapshot().updatedAt, null));
  const switched = session.inspect('testnet', address);
  pending[4].reject(Error('INVALID_RESPONSE'));
  await switched;
  check(() => assert.equal(session.snapshot().account, null));
  check(() => assert.equal(session.snapshot().error, 'INVALID_RESPONSE'));
  console.log(`PASS Stellar public account: ${checks} checks plus async rejections; exact amounts, issuer/network identity, reserves, trustlines, bounded GETs, errors, race/lock cancellation. No signing or native device evidence.`);
} finally { await rm(dir, { recursive: true, force: true }); }

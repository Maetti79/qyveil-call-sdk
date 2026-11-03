import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const dir = await mkdtemp(path.join(tmpdir(), 'qyveil-payments-'));
const require = createRequire(import.meta.url);
const root = new URL('../', import.meta.url).pathname;
let checks = 0;
const check = fn => { fn(); checks++; };
try {
  const out = path.join(dir, 'test.cjs');
  await build({ stdin: { contents: `
    export * from './lib/wallet/payment';
    export * from './lib/wallet/payment-query';
    export * from './lib/wallet/stellar';
    export {StrKey,TransactionBuilder} from '@stellar/stellar-sdk/base';
  `, resolveDir: root }, outfile: out, bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent' });
  const { preparePayment, fetchPaymentEvidence, StrKey, NETWORKS, assetsFor, TransactionBuilder } = require(out);
  const source = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(1));
  const destination = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(2));
  const now = Math.floor(Date.now() / 1000);
  for (const network of ['testnet', 'mainnet']) {
    const assets = assetsFor(network);
    const account = (address, nativeBalance = '10') => ({
      account_id: address, sequence: '9007199254740993', last_modified_ledger: 99,
      subentry_count: 2, num_sponsoring: 0, num_sponsored: 0, data: {},
      thresholds: { low_threshold: 0, med_threshold: 0, high_threshold: 0 },
      signers: [{ key: address, type: 'ed25519_public_key', weight: 1 }],
      balances: [{ asset_type: 'native', balance: nativeBalance, selling_liabilities: '0', buying_liabilities: '0' },
        ...assets.filter(a => a.issuer).map(a => ({
          asset_type: 'credit_alphanum4', asset_code: a.code, asset_issuer: a.issuer,
          balance: '25', limit: '100', is_authorized: true, selling_liabilities: '1', buying_liabilities: '2',
        }))],
    });
    const input = { network, source, destination, asset: 'XLM', amount: '1',
      memo: { type: 'none' }, activateDestination: false };
    const evidence = {
      source: account(source), destination: account(destination),
      ledger: { sequence: 100, base_reserve_in_stroops: 5000000, base_fee_in_stroops: 100, closed_at: new Date().toISOString() },
      observedAt: now,
    };
    const prepare = (changes = {}, proof = {}) => preparePayment({ ...input, ...changes }, { ...evidence, ...proof }, now);
    for (const asset of assets) {
      const draft = prepare({ asset: asset.code, amount: '1.0000001', memo: { type: 'text', value: 'Café' } });
      const tx = TransactionBuilder.fromXDR(draft.xdr, NETWORKS[network].passphrase);
      check(() => assert.equal(draft.issuer, asset.issuer));
      check(() => assert.equal(draft.sequence, '9007199254740994'));
      check(() => assert.equal(tx.sequence, draft.sequence));
      check(() => assert.equal(tx.operations.length, 1));
      check(() => assert.equal(tx.operations[0].type, 'payment'));
      check(() => assert.equal(tx.operations[0].amount, '1.0000001'));
      check(() => assert.equal(tx.operations[0].destination, destination));
      check(() => assert.equal(tx.operations[0].asset.getIssuer() ?? null, asset.issuer));
      check(() => assert.equal(tx.signatures.length, 0));
      check(() => assert.equal(tx.timeBounds.maxTime, String(now + 120)));
      check(() => assert.equal(Buffer.from(tx.hash()).toString('hex'), draft.hash));
    }
    check(() => assert.throws(() => prepare({ amount: '0' }), /INVALID_AMOUNT/));
    check(() => assert.throws(() => prepare({ amount: '1.00000001' }), /INVALID_AMOUNT/));
    check(() => assert.throws(() => prepare({ amount: '8' }), /INSUFFICIENT_XLM/));
    check(() => assert.throws(() => prepare({ asset: 'XRP' }), /UNSUPPORTED_ASSET/));
    check(() => assert.throws(() => prepare({ destination: source }), /SAME_ACCOUNT/));
    check(() => assert.throws(() => prepare({ activateDestination: 'true' }), /INVALID_OPERATION/));
    for (const memo of [
      { type: 'text', value: 'a'.repeat(29) }, { type: 'text', value: '€'.repeat(10) },
      { type: 'text', value: '\u202eevil' }, { type: 'text', value: '\ud800' },
      { type: 'id', value: '-1' }, { type: 'id', value: '01' },
      { type: 'id', value: '18446744073709551616' }, { type: 'none', value: 'ignored' },
    ]) check(() => assert.throws(() => prepare({ memo }), /INVALID_MEMO/));
    check(() => assert.equal(prepare({ memo: { type: 'id', value: '18446744073709551615' } }).memo.value, '18446744073709551615'));
    check(() => assert.throws(() => prepare({}, { observedAt: now - 31 }), /STALE_ACCOUNT/));
    check(() => assert.throws(() => prepare({}, { observedAt: now + 1 }), /STALE_ACCOUNT/));
    check(() => assert.throws(() => prepare({}, { ledger: { ...evidence.ledger, base_fee_in_stroops: 10001 } }), /FEE_LIMIT/));
    check(() => assert.throws(() => prepare({}, { source: { ...evidence.source, sequence: '9223372036854775807' } }), /INVALID_SEQUENCE/));
    check(() => assert.throws(() => prepare({}, { source: { ...evidence.source, thresholds: { low_threshold: 0, med_threshold: 2, high_threshold: 2 } } }), /UNSUPPORTED_ACCOUNT/));
    check(() => assert.throws(() => prepare({}, { source: { ...evidence.source, signers: [] } }), /UNSUPPORTED_ACCOUNT/));
    check(() => assert.throws(() => prepare({}, { destination: null }), /DESTINATION_NOT_ACTIVE/));
    check(() => assert.throws(() => prepare({ activateDestination: true }), /DESTINATION_ALREADY_ACTIVE/));
    check(() => assert.throws(() => prepare({ activateDestination: true, amount: '0.5' }, { destination: null }), /ACTIVATION_RESERVE/));
    check(() => assert.throws(() => prepare({ activateDestination: true, asset: 'USDC' }, { destination: null }), /INVALID_ACTIVATION/));
    const activation = prepare({ activateDestination: true }, { destination: null });
    check(() => assert.equal(TransactionBuilder.fromXDR(activation.xdr, NETWORKS[network].passphrase).operations[0].type, 'createAccount'));
    const noTrust = account(destination); noTrust.balances = noTrust.balances.slice(0, 1);
    check(() => assert.throws(() => prepare({ asset: 'USDC' }, { destination: noTrust }), /DESTINATION_TRUSTLINE/));
    const notAuthorized = account(destination); notAuthorized.balances[1].is_authorized = false;
    check(() => assert.throws(() => prepare({ asset: 'USDC' }, { destination: notAuthorized }), /DESTINATION_UNAUTHORIZED/));
    const full = account(destination); full.balances[1].limit = '27';
    check(() => assert.throws(() => prepare({ asset: 'USDC' }, { destination: full }), /DESTINATION_CAPACITY/));
    const custodial = account(destination); custodial.data['config.memo_required'] = 'MQ==';
    check(() => assert.throws(() => prepare({}, { destination: custodial }), /MEMO_REQUIRED/));
    check(() => assert.equal(prepare({ memo: { type: 'id', value: '0' } }, { destination: custodial }).memo.value, '0'));
    const calls = [];
    const fetcher = async (url, init) => {
      calls.push({ url, init });
      return new Response(JSON.stringify(url.endsWith('/') ? { network_passphrase: NETWORKS[network].passphrase }
        : url.includes('ledgers?') ? { _embedded: { records: [evidence.ledger] } }
        : url.endsWith(source) ? evidence.source : evidence.destination), { status: 200 });
    };
    const proof = await fetchPaymentEvidence(network, source, destination, new AbortController().signal, fetcher);
    check(() => assert.equal(preparePayment(input, proof, Math.floor(Date.now() / 1000)).network, network));
    check(() => assert.ok(calls.every(c => c.url.startsWith(NETWORKS[network].horizon) && c.init.method === 'GET')));
    const wrongCalls = [];
    await assert.rejects(fetchPaymentEvidence(network, source, destination, new AbortController().signal, async url => {
      wrongCalls.push(url); return new Response(JSON.stringify({ network_passphrase: 'wrong' }));
    }), /WRONG_NETWORK/); checks++;
    check(() => assert.equal(wrongCalls.length, 1, 'no address disclosed before network verification'));
    await assert.rejects(fetchPaymentEvidence(network, source, destination, AbortSignal.abort(), fetcher), /CANCELLED/); checks++;
  }
  console.log(`PASS ${checks} payment checks: exact amounts, unsigned SDK XDR, issuer/network pins, reserves, fees, trustlines, activation, memo, consent-ready bounded GET evidence. No signer or submission exercised.`);
} finally { await rm(dir, { recursive: true, force: true }); }

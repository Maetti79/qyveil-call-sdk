import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const root = new URL('../', import.meta.url).pathname;
const dir = await mkdtemp(path.join(tmpdir(), 'qyveil-browser-wallet-'));
const require = createRequire(import.meta.url);
let checks = 0;
const check = f => { f(); checks++; };
const storage = new Map();
globalThis.window = globalThis;
const life = new EventTarget();
globalThis.document = Object.assign(new EventTarget(), { hidden: false });
globalThis.addEventListener = life.addEventListener.bind(life);
globalThis.localStorage = {
  getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v), removeItem: k => storage.delete(k),
};
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { locks: { request: async (_name, fn) => fn() } } });
try {
  const file = path.join(dir, 'wallet.cjs');
  await build({ stdin: { contents: `
    export * from './lib/wallet/browser-wallet.web';
    export * from './lib/wallet/browser-session';
    export * from './lib/wallet/browser-store.web';
    export * from './lib/wallet/chat-payment';
    export * from './lib/wallet/stellar';
    export { Keypair, TransactionBuilder } from '@stellar/stellar-sdk/base';
  `, resolveDir: root }, bundle: true, platform: 'node', format: 'cjs', outfile: file, logLevel: 'silent' });
  const m = require(file), w = m.browserWallet;
  let pin = '12345678', proofs = 0, proofGate, proofEntered;
  const owner = '11'.repeat(32);
  const login = (id = owner) => m.startBrowserWalletSession(id, async submitted => {
    proofs++;
    if (submitted !== pin) throw Error('WRONG_PIN');
    proofEntered?.();
    await proofGate;
  }, pin);
  await login(); m.setBrowserWalletPolicy(true);
  check(() => assert.equal(w.available(), true));
  const recoveryVector = 'illness spike retreat truth genius clock brain pass fit cave bargain toe';
  const recovered = await m.recoverBrowserMaterial(recoveryVector);
  // Independent published SEP-0005 vector also covered by native Swift tests.
  const nativeVectors = await readFile(path.join(root, 'scripts/fixtures/WalletRecoveryTests.swift'), 'utf8');
  check(() => assert.ok(nativeVectors.includes(Buffer.from(recovered.seed).toString('hex')), 'same native/browser derivation vector'));
  recovered.seed.fill(0);
  const created = {};
  for (const network of ['testnet', 'mainnet']) {
    const beforeCreate = proofs;
    created[network] = await w.create(network);
    check(() => assert.equal(proofs, beforeCreate, 'creation requires no second PIN proof'));
    check(() => assert.equal(m.publicAccount(created[network].address), created[network].address));
    check(() => assert.equal([...storage.values()].some(v => v.includes(created[network].backup.value)), false));
    check(() => assert.equal(w.wallet(network).backedUp, false));
    await w.confirmBackup(network);
  }
  check(() => assert.notEqual(created.testnet.address, created.mainnet.address, 'independent random wallets'));
  await assert.rejects(w.backup('testnet', '00000000'), /WRONG_PIN/);
  const beforeViews = proofs;
  w.wallet('testnet'); w.activity('testnet'); w.pending('testnet');
  check(() => assert.equal(proofs, beforeViews, 'no PIN for public views'));
  const receiver = m.Keypair.fromRawEd25519Seed(new Uint8Array(32).fill(2)).publicKey();
  const ledger = () => ({ sequence: 200, base_reserve_in_stroops: 5000000, base_fee_in_stroops: 100, closed_at: new Date().toISOString() });
  let posts = 0, mode = 'accepted', wrongNetwork = false, missingTrust = false, lastTx, mockFailure;
  const sequences = { testnet: 100n, mainnet: 100n };
  const transactions = new Map();
  const response = (data, status = 200) => new Response(JSON.stringify(data), { status });
  function account(network, address) {
    return { account_id: address, sequence: sequences[network].toString(), subentry_count: 2, num_sponsoring: 0, num_sponsored: 0, last_modified_ledger: 100,
      thresholds: { low_threshold: 0, med_threshold: 0, high_threshold: 0 },
      signers: [{ key: address, type: 'ed25519_public_key', weight: 1 }], data: {},
      balances: [{ asset_type: 'native', balance: '100.0000000', buying_liabilities: '0.0000000', selling_liabilities: '0.0000000' },
        ...m.assetsFor(network).filter(a => a.issuer && !(missingTrust && address === created[network].address)).map(a =>
          ({ asset_type: 'credit_alphanum4', asset_code: a.code, asset_issuer: a.issuer, balance: '50.0000000', limit: '1000.0000000',
            buying_liabilities: '0.0000000', selling_liabilities: '0.0000000', is_authorized: true }))] };
  }
  globalThis.fetch = async (url, init = {}) => {
    const network = url.startsWith(m.NETWORKS.testnet.horizon) ? 'testnet' : 'mainnet';
    assert.ok(url.startsWith(m.NETWORKS[network].horizon + '/'));
    assert.equal(init.credentials, 'omit'); assert.equal(init.redirect, 'error');
    const endpoint = url.slice(m.NETWORKS[network].horizon.length);
    if (endpoint === '/') return response({ network_passphrase: wrongNetwork ? 'bad' : m.NETWORKS[network].passphrase });
    if (endpoint.startsWith('/accounts/')) return response(account(network, endpoint.split('/').at(-1)));
    if (endpoint.startsWith('/ledgers?')) return response({ _embedded: { records: [ledger()] } });
    if (endpoint === '/transactions') {
      try {
      assert.equal(init.method, 'POST'); posts++;
      lastTx = m.TransactionBuilder.fromXDR(new URLSearchParams(init.body).get('tx'), m.NETWORKS[network].passphrase);
      const hash = Buffer.from(lastTx.hash()).toString('hex');
      check(() => assert.equal(lastTx.signatures.length, 1));
      check(() => assert.equal(m.Keypair.fromPublicKey(lastTx.source).verify(lastTx.hash(), lastTx.signatures[0].signature), true));
      const journal = w.pending(network);
      check(() => assert.equal(journal.hash, hash, 'pending persisted before POST'));
      if (mode === 'accepted') {
        transactions.set(hash, { hash, successful: true, envelope_xdr: lastTx.toXDR() });
        sequences[network] = BigInt(lastTx.sequence);
      }
      if (mode === 'uncertain') throw Error('network timeout');
      return response({ hash });
      } catch (e) { if (e.message !== 'network timeout') mockFailure = e; throw e; }
    }
    if (endpoint.startsWith('/transactions/')) return transactions.has(endpoint.split('/').at(-1)) ?
      response(transactions.get(endpoint.split('/').at(-1))) : response({}, 404);
    throw Error('UNEXPECTED_ENDPOINT');
  };
  const input = (network, asset = 'XLM') => ({ network, source: created[network].address, destination: receiver, asset, amount: '1.25',
    memo: { type: 'none' }, activateDestination: false });
  const review = await w.prepare(input('testnet'));
  await assert.rejects(w.submit(review.token, '00000000'), /WRONG_PIN/);
  await assert.rejects(w.submit(review.token, pin), /REVIEW_REQUIRED/);
  check(() => assert.equal(posts, 0, 'wrong PIN cannot sign or submit; approval consumed'));
  const makeOffer = (id, network = 'testnet', asset = 'XLM') => ({ domain: 'qyveil-stellar-payment-v1', kind: 'offer', id: id.repeat(16),
    network, source: created[network].address, destination: '', asset, amount: '1.25', expiresAt: Math.floor(Date.now() / 1000) + 300 });
  const offer = makeOffer('51'), acceptance = { ...offer, kind: 'accept', destination: receiver };
  await assert.rejects(w.authorizeOffer('A', offer, '00000000'), /WRONG_PIN/);
  await assert.rejects(w.acceptOffer('A', acceptance), /OFFER_REAUTHORIZE_REQUIRED/);
  await w.authorizeOffer('A', offer, pin);
  check(() => assert.equal(posts, 0, 'offer approval does not move funds'));
  await assert.rejects(w.acceptOffer('B', acceptance), /OFFER_REAUTHORIZE_REQUIRED/);
  for (const mutation of [{ amount: '2' }, { asset: 'USDC' }, { network: 'mainnet' }, { source: receiver },
    { expiresAt: offer.expiresAt + 1 }]) {
    await assert.rejects(w.acceptOffer('A', { ...acceptance, ...mutation }), /OFFER_MISMATCH|INVALID_OFFER/); checks++;
  }
  const proofCount = proofs;
  const [offerResult, duplicateResult] = await Promise.all([w.acceptOffer('A', acceptance), w.acceptOffer('A', acceptance)]);
  check(() => assert.equal(offerResult.status, 'confirmed'));
  check(() => assert.equal(offerResult.hash, duplicateResult.hash));
  check(() => assert.equal(posts, 1, 'duplicate acceptance signs/posts only once'));
  check(() => assert.equal(proofs, proofCount, 'preapproved acceptance needs no second PIN'));
  await assert.rejects(w.acceptOffer('A', { ...acceptance, destination: m.Keypair.random().publicKey() }), /OFFER_MISMATCH/);
  for (const [id, action] of [['52', 'cancel'], ['53', 'background'], ['54', 'policy'], ['55', 'expired']]) {
    const p = makeOffer(id), a = { ...p, kind: 'accept', destination: receiver };
    await w.authorizeOffer('A', p, pin);
    if (action === 'cancel') w.cancelOffer('A', p.id);
    if (action === 'background') {
      document.hidden = true; document.dispatchEvent(new Event('visibilitychange')); document.hidden = false;
    }
    if (action === 'policy') { m.setBrowserWalletPolicy(false); m.setBrowserWalletPolicy(true); }
    const realNow = Date.now;
    if (action === 'expired') Date.now = () => realNow() + 301_000;
    try { await assert.rejects(w.acceptOffer('A', a), /OFFER_REAUTHORIZE_REQUIRED|EXPIRED/); checks++; }
    finally { Date.now = realNow; }
    check(() => assert.equal(posts, 1, `${action} invalidates offer before network submission`));
  }
  for (const [index, [network, asset]] of [['testnet', 'USDC'], ['mainnet', 'EURC']].entries()) {
    const p = makeOffer(index === 0 ? '56' : '57', network, asset);
    await w.authorizeOffer('A', p, pin);
    const r = await w.acceptOffer('A', { ...p, kind: 'accept', destination: receiver });
    check(() => assert.equal(r.status, 'confirmed'));
    check(() => assert.equal(lastTx.operations[0].asset.getIssuer(), m.assetsFor(network).find(a => a.code === asset).issuer));
  }
  {
    const p = makeOffer('58'), a = { ...p, kind: 'accept', destination: receiver };
    let release, entered;
    const reached = new Promise(resolve => { entered = resolve; });
    proofEntered = entered; proofGate = new Promise(resolve => { release = resolve; });
    const approving = w.authorizeOffer('A', p, pin);
    await reached;
    w.cancelOffer('A', p.id);
    proofEntered = undefined; proofGate = undefined; release();
    await assert.rejects(approving, /EXPIRED/);
    await assert.rejects(w.acceptOffer('A', a), /OFFER_REAUTHORIZE_REQUIRED/); checks += 2;
  }
  {
    const p = makeOffer('59'), a = { ...p, kind: 'accept', destination: receiver };
    await w.authorizeOffer('A', p, pin);
    const realNow = Date.now, descriptor = Object.getOwnPropertyDescriptor(globalThis, 'performance'), actual = performance;
    Date.now = () => realNow() - 3_600_000;
    Object.defineProperty(globalThis, 'performance', { configurable: true, value: { now: () => actual.now() + 301_000 } });
    try { await assert.rejects(w.acceptOffer('A', a), /EXPIRED/, 'clock rollback cannot extend approval'); checks++; }
    finally { Date.now = realNow; Object.defineProperty(globalThis, 'performance', descriptor); }
  }
  {
    const p = makeOffer('5a'), a = { ...p, kind: 'accept', destination: receiver };
    await w.authorizeOffer('A', p, pin);
    const key = m.walletStorageKey('testnet'), raw = localStorage.getItem(key), altered = JSON.parse(raw);
    altered.backedUp = false; localStorage.setItem(key, JSON.stringify(altered));
    await assert.rejects(w.acceptOffer('A', a), /WALLET_CHANGED/); checks++;
    localStorage.setItem(key, raw); w.cancelOffer('A', p.id);
  }
  for (const network of ['testnet', 'mainnet']) {
    const previous = proofs;
    const snapshot = await w.sync(network);
    check(() => assert.equal(snapshot.activated, true));
    check(() => assert.equal(proofs, previous, 'sync no fresh PIN'));
    for (const asset of ['XLM', 'USDC', 'EURC']) {
      const p = await w.prepare(input(network, asset));
      p.amount = '999'; // mutating a public review cannot alter the private plan
      const result = await w.submit(p.token, pin);
      if (mockFailure) throw mockFailure;
      check(() => assert.equal(result.status, 'confirmed'));
      check(() => assert.equal(result.amount, '1.25'));
      check(() => assert.equal(lastTx.operations[0].amount, '1.2500000'));
      if (asset !== 'XLM') check(() => assert.equal(lastTx.operations[0].asset.getIssuer(), m.assetsFor(network).find(a => a.code === asset).issuer));
      await assert.rejects(w.submit(p.token, pin), /REVIEW_REQUIRED/);
    }
  }
  missingTrust = true;
  const trust = await w.prepareTrustline('testnet', 'USDC');
  check(() => assert.equal(trust.kind, 'trustline'));
  const trustResult = await w.submit(trust.token, pin);
  check(() => assert.equal(trustResult.status, 'confirmed'));
  check(() => assert.equal(lastTx.operations[0].type, 'changeTrust'));
  missingTrust = false;
  const request = { domain: 'qyveil-stellar-payment-v1', kind: 'request', id: 'ab'.repeat(16), network: 'testnet',
    destination: receiver, asset: 'XLM', amount: '1.25' };
  check(() => assert.ok(m.parseChatPayment(m.encodeChatPayment(request))));
  check(() => assert.equal(m.parseChatPayment(JSON.stringify({ ...request, issuer: receiver })), null));
  check(() => assert.equal(m.parseChatPayment(JSON.stringify({ ...request, network: undefined })), null));
  const chatReview = await w.prepare({ ...input('testnet'), memo: { type: 'text', value: m.paymentMemo(request.id) } });
  const paid = await w.submit(chatReview.token, pin);
  const receipt = { ...request, kind: 'receipt', hash: paid.hash };
  assert.equal(await m.verifyChatPaymentReceipt(receipt), true); checks++;
  assert.equal(await m.verifyChatPaymentReceipt({ ...receipt, amount: '999' }), false); checks++;
  assert.equal(await m.verifyChatPaymentReceipt({ ...receipt, network: 'mainnet' }), false); checks++;
  await assert.rejects(w.prepare({ ...input('testnet'), memo: { type: 'text', value: m.paymentMemo(request.id) } }), /REQUEST_ALREADY_PAID/);
  mode = 'uncertain';
  const unknown = await w.prepare(input('testnet'));
  const uncertain = await w.submit(unknown.token, pin);
  check(() => assert.equal(uncertain.status, 'pending'));
  const postCount = posts;
  await assert.rejects(w.prepare(input('testnet')), /ALREADY_PENDING/);
  check(() => assert.equal((w.pending('testnet')).hash, uncertain.hash));
  const acceptedXDR = lastTx.toXDR();
  transactions.set(uncertain.hash, { hash: uncertain.hash, successful: true, envelope_xdr: acceptedXDR });
  sequences.testnet = BigInt(lastTx.sequence);
  const reconciled = await w.reconcile('testnet');
  check(() => assert.equal(reconciled.status, 'confirmed'));
  check(() => assert.equal(posts, postCount, 'reconcile is GET only, no duplicate payment'));
  mode = 'accepted'; wrongNetwork = true;
  await assert.rejects(w.sync('testnet'), /WRONG_NETWORK/);
  wrongNetwork = false;
  const stagedReview = await w.prepare(input('testnet'));
  m.stopBrowserWalletSession();
  check(() => assert.equal(w.available(), false));
  check(() => assert.throws(() => w.wallet('testnet'), /WALLET_LOCKED/));
  await login();
  await assert.rejects(w.submit(stagedReview.token, pin), /WALLET_CHANGED/);
  await login('22'.repeat(32));
  check(() => assert.equal(w.wallet('testnet'), null, 'reset cannot adopt funds using identical PIN digits'));
  await assert.rejects(w.create('testnet'), /WALLET_EXISTS/);
  await assert.rejects(w.backup('testnet', pin), /WALLET_RECOVERY_REQUIRED/);
  await w.restore('testnet', created.testnet.backup.value, pin);
  check(() => assert.equal(w.wallet('testnet').address, created.testnet.address, 'actual recovery words prove ownership'));
  await login();
  await w.restore('testnet', created.testnet.backup.value, pin);
  // Simulate an interrupted PIN transition, then a second attempt.
  await assert.rejects(m.changeBrowserWalletPIN(pin, '23456789', async () => {
    pin = '23456789'; throw Error('SIMULATED_AFTER_CREDENTIAL_COMMIT');
  }), /SIMULATED_AFTER_CREDENTIAL_COMMIT/);
  await w.backup('testnet', pin);
  await assert.rejects(m.changeBrowserWalletPIN(pin, '34567890', async () => {
    throw Error('SIMULATED_BEFORE_CREDENTIAL_COMMIT');
  }), /SIMULATED_BEFORE_CREDENTIAL_COMMIT/);
  await w.backup('testnet', pin); // current PIN must still work
  const oldStamp = m.browserWalletCredentialStamp();
  await m.changeBrowserWalletPIN(pin, '45678901', async () => { pin = '45678901'; });
  await assert.rejects(m.startBrowserWalletSession(owner, async () => {}, pin, oldStamp), /WALLET_LOCKED/);
  for (const network of ['testnet', 'mainnet']) {
    check(() => assert.equal(m.loadBrowserRecord(network).record.wraps.length, 1));
    await w.backup(network, pin);
  }
  m.setBrowserWalletPolicy(false);
  check(() => assert.equal(w.available(), false));
  await assert.rejects(w.backup('testnet', pin), /WALLET_LOCKED/);
  await m.changeBrowserWalletPIN(pin, '56789012', async () => { pin = '56789012'; }); // app PIN changes preserve disabled wallets
  m.setBrowserWalletPolicy(true);
  const key = m.walletStorageKey('testnet'), saved = storage.get(key), tampered = JSON.parse(saved);
  tampered.payload.cipher = (tampered.payload.cipher[0] === '0' ? '1' : '0') + tampered.payload.cipher.slice(1);
  storage.set(key, JSON.stringify(tampered));
  await assert.rejects(w.backup('testnet', pin));
  storage.set(key, saved);
  m.stopBrowserWalletSession();
  await assert.rejects(w.remove('testnet'), /WALLET_LOCKED/);
  await login();
  const beforeDeletion = proofs;
  await w.remove('testnet');
  check(() => assert.equal(proofs, beforeDeletion, 'confirmed deletion requires no second PIN proof'));
  check(() => assert.equal(w.wallet('testnet'), null));
  check(() => assert.ok(w.wallet('mainnet'), 'delete only selected network'));
  await w.create('testnet');
  await w.backup('testnet', pin); // new wallet remains recoverable under changed app PIN
  await w.remove('testnet');
  await w.restore('testnet', created.testnet.backup.value, pin);
  check(() => assert.equal(w.wallet('testnet').address, created.testnet.address));
  check(() => assert.equal([...storage.values()].some(v => Object.values(created).some(c => v.includes(c.backup.value))), false));
  console.log(`PASS ${checks} browser wallet checks plus async rejection guards: real AES-GCM/PBKDF2, SEP-0005/native vector, normal-session PIN proofs, both networks and all three assets, SDK signatures, trustline, pending-before-POST/idempotent status, receipt proof, PIN rotation/recovery, no plaintext private storage. All network submissions mocked; no real funds spent.`);
} finally { await rm(dir, { recursive: true, force: true }); }

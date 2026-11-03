import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const React = require('react'), { create, act } = require('react-test-renderer');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const root = new URL('../', import.meta.url).pathname;
const dir = await mkdtemp(path.join(tmpdir(), 'qyveil-wallet-chat-ui-'));
const f = { network: 'testnet', platform: 'web', calls: [], checks: 0, receipt: true, address: '', approvals: [], accepts: [], messages: [] };
globalThis.__walletChatUI = f;
const stubs = {
  'react-native': `export const Modal='Modal',View='View',ScrollView='ScrollView',Switch='Switch',TextInput='TextInput',Pressable='Pressable',
    StyleSheet={create:x=>x,hairlineWidth:1},Platform={get OS(){return globalThis.__walletChatUI.platform}},
    AppState={currentState:'active',addEventListener:(e,fn)=>{const l=(globalThis.__walletChatUI.app??=new Set());l.add(fn);return {remove(){l.delete(fn)}}}};`,
  '@expo/vector-icons': `export const Feather='Feather';`,
  'expo-crypto': `export function getRandomBytes(n){return new Uint8Array(n).fill(3)}`,
  '@/hooks/useColors': 'export const useColors=()=>({});',
  '@/providers/LanguageProvider': `export const useLanguage=()=>({language:'en'});`,
  '@/providers/VaultProvider': `export const useVault=()=>({settings:{stellarWallet:true,walletNetwork:globalThis.__walletChatUI.network}});`,
  '@/components/ui': `export const Action='Action',AppText='AppText',Card='Card',Notice='Notice';`,
  '@/lib/wallet/browser-wallet': `
    export const browserWallet={
      available:()=>true,wallet:n=>({address:globalThis.__walletChatUI.address,network:n,backedUp:true}),pending:()=>null,
      authorizeOffer:async(c,o,p)=>{const f=globalThis.__walletChatUI;if(p!=='12345678')throw Error('WRONG_PIN');f.approvals.push({c,o});},
      cancelOffer:()=>{},
      acceptOffer:async(c,p)=>{globalThis.__walletChatUI.accepts.push({c,p});return {kind:'payment',status:'confirmed',hash:'a'.repeat(64)};},
      prepare:async i=>{const f=globalThis.__walletChatUI;f.calls.push(i);return {token:'one-use',kind:'payment',network:i.network,
        source:i.source,destination:i.destination,asset:i.asset,amount:i.amount,memo:i.memo.value,fee:'0.00001',issuer:null,expiresAt:Math.floor(Date.now()/1000)+30}},
      submit:async(t,p)=>{globalThis.__walletChatUI.calls.push({token:t,pin:p});return {kind:'payment',status:'confirmed',hash:'a'.repeat(64)}}
    };
    export async function verifyChatPaymentReceipt(){const f=globalThis.__walletChatUI;f.checks++;return f.receipt}
  `,
  // Shared adapter mock: web routes to the browser wallet, native to a protected-signer stub.
  // Shared adapter mock. Web routes to the browser-wallet mock; native records every
  // protected-signer call so tests can assert arguments (never a JS PIN) and counts.
  '@/lib/wallet/chat-wallet': `
    import { browserWallet as b, verifyChatPaymentReceipt } from '@/lib/wallet/browser-wallet';
    import { encodeChatPayment } from '@/lib/wallet/chat-payment';
    import { sendChatPayment } from '@/components/wallet/chat-payment-draft';
    const f=()=>globalThis.__walletChatUI, n=()=>f().native;
    const ok=()=>({kind:'payment',status:'confirmed',hash:'b'.repeat(64)});
    export const useChatWallet=net=>f().wallet??({own:{address:f().address,network:net,backedUp:true},available:true,ready:true,error:null});
    export const chatOfferAvailable=()=>true;
    export const authorizeChatOffer=async(...a)=>{const [c,o,pin,en]=a;
      if(f().platform==='web')return b.authorizeOffer(c,o,pin);
      n().auth.push({c,o,pin,en,args:a.length}); if(n().authError)throw n().authError; };
    export const cancelChatOffer=(c,id)=>{ if(f().platform!=='web')n().cancels.push({c,id}); return b.cancelOffer(c,id); };
    export const acceptChatOffer=async(c,p,en)=>{
      if(f().platform==='web')return b.acceptOffer(c,p);
      n().accepts.push({c,p,en}); return n().acceptImpl?n().acceptImpl(p):ok(); };
    export const payNativeChatRequest=async(...a)=>{const [p,en]=a;
      if(f().platform==='web')throw Error('NATIVE_ONLY');
      n().pays.push({p,en,args:a.length}); return n().payImpl?n().payImpl(p):ok(); };
    export async function sendPaymentReceipt(c,p,paid){
      if(paid.status!=='confirmed'||!/^[0-9a-f]{64}$/.test(paid.hash))throw Error('INVALID_PAYMENT_REQUEST');
      if(f().native)n().receipts.push({c,id:p.id,hash:paid.hash});
      await sendChatPayment(c,encodeChatPayment({domain:p.domain,kind:'receipt',id:p.id,network:p.network,destination:p.destination,asset:p.asset,amount:p.amount,hash:paid.hash}));
    }
    export const verifyChatReceipt=p=>verifyChatPaymentReceipt(p);
    export const useNativeChatScope=()=>{};
  `,
};
try {
  const outfile = path.join(dir, 'ui.cjs');
  await build({ stdin: { contents: `
    export * from './components/wallet/RequestPaymentModal';
    export * from './components/wallet/ChatPaymentCard';
    export * from './components/wallet/chat-payment-draft';
    export * from './lib/wallet/chat-payment';
    export { StrKey } from '@stellar/stellar-sdk/base';
  `, resolveDir: root }, outfile, bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent',
    plugins: [{ name: 'wallet-chat-fixtures', setup(b) {
      b.onResolve({ filter: /^react(?:\/.*)?$/ }, args => ({ path: require.resolve(args.path), external: true }));
      b.onResolve({ filter: /.*/ }, args => args.path in stubs ? { path: args.path, namespace: 'fixture' } : undefined);
      b.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: stubs[args.path], loader: 'js', resolveDir: root }));
    } }] });
  const m = require(outfile);
  f.address = m.StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(1));
  const destination = m.StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(2));
  let tree, draft, closed = 0;
  await act(async () => { tree = create(React.createElement(m.RequestPaymentModal, {
    network: 'testnet', connection: 'A', onSend: async text => { draft = text; }, onClose: () => closed++,
  })); });
  const byId = id => tree.root.findByProps({ testID: id });
  const action = label => tree.root.findAllByType('Action').find(n => n.props.label === label);
  assert.equal(tree.root.findAllByType('TextInput').length, 0, 'choice menu first');
  await act(async () => byId('payment-action-request').props.onPress());
  const paymentModal = tree.root.findByProps({ testID: 'chat-payment-modal' });
  assert.equal(paymentModal.props.accessibilityViewIsModal, true);
  const overlay = tree.root.findAllByType('Modal').find(node => node.props.transparent);
  assert(overlay, 'chat payments open in a transparent dialog like message options');
  assert.equal(overlay.props.animationType, 'fade');
  assert.equal(overlay.props.presentationStyle, undefined, 'chat payments must not open as a page sheet');
  assert.equal(tree.root.findAllByType('TextInput').some(n => n.props.secureTextEntry), false, 'requests require no PIN');
  await act(async () => byId('request-amount').props.onChangeText('7,25'));
  await act(async () => byId('request-create').props.onPress());
  const ownRequest = m.parseChatPayment(draft);
  assert.equal(ownRequest.amount, '7.25'); assert.equal(ownRequest.destination, f.address);
  assert.equal(ownRequest.network, 'testnet'); assert.equal(closed, 1); assert.equal(f.calls.length, 0);
  await act(async () => tree.unmount());
  const request = { ...ownRequest, destination };
  await act(async () => { tree = create(React.createElement(m.ChatPaymentCard, { payment: request, connection: 'A', english: true })); });
  assert.equal(tree.root.findAllByType('Modal').length, 0);
  assert.doesNotMatch(JSON.stringify(tree.toJSON()), /domain|qyveil-stellar|Payment request|Stellar Testnet/, 'chat only shows compact asset, amount and arrow');
  await act(async () => byId('chat-payment-summary').props.onPress());
  assert.equal(f.calls.length, 0, 'opening a request never prepares or sends automatically');
  await act(async () => byId('chat-payment-pay').props.onPress());
  assert.equal(byId('pay-destination').props.value, destination);
  assert.equal(byId('pay-destination').props.editable, false);
  assert.equal(byId('pay-amount').props.value, '7.25');
  assert.equal(byId('pay-amount').props.editable, false);
  assert.equal(byId('pay-memo').props.value, m.paymentMemo(request.id));
  assert.equal(byId('pay-memo').props.editable, false);
  await act(async () => tree.unmount());
  f.network = 'mainnet';
  await act(async () => { tree = create(React.createElement(m.ChatPaymentCard, { payment: request, connection: 'A', english: true })); });
  await act(async () => byId('chat-payment-summary').props.onPress());
  assert.equal(tree.root.findAllByProps({ testID: 'chat-payment-pay' }).length, 0, 'no silent network switch for chat requests');
  assert.ok(JSON.stringify(tree.toJSON()).includes('Switch network'));
  await act(async () => tree.unmount());
  f.network = 'testnet';
  const receipt = { ...request, kind: 'receipt', hash: 'a'.repeat(64) };
  await act(async () => { tree = create(React.createElement(m.ChatPaymentCard, { payment: receipt, connection: 'A', english: true })); });
  await act(async () => byId('chat-payment-summary').props.onPress());
  assert.equal(f.checks, 0, 'receipts do not auto-query Horizon');
  assert.ok(JSON.stringify(tree.toJSON()).includes('Unverified claim'));
  await act(async () => action('Verify via Horizon').props.onPress());
  assert.equal(f.checks, 1); assert.ok(JSON.stringify(tree.toJSON()).includes('Verified on ledger'));
  await act(async () => tree.unmount());
  f.platform = 'ios';
  await act(async () => { tree = create(React.createElement(m.ChatPaymentCard, { payment: request, connection: 'A', english: true })); });
  assert.equal(tree.root.findAllByProps({ testID: 'chat-payment-pay' }).length, 0, 'native never falls back to a browser signer');
  await act(async () => tree.unmount());
  f.platform = 'web';
  await act(async () => { tree = create(React.createElement(m.RequestPaymentModal, {
    network: 'testnet', connection: 'A', onSend: async text => { f.messages.push(text); }, onClose() {},
  })); });
  await act(async () => byId('payment-action-offer').props.onPress());
  await act(async () => byId('request-amount').props.onChangeText('2.5'));
  await act(async () => byId('offer-pin').props.onChangeText('00000000'));
  await act(async () => byId('request-create').props.onPress());
  assert.equal(f.approvals.length, 0); assert.equal(f.messages.length, 0, 'wrong PIN cannot send offer');
  await act(async () => byId('offer-pin').props.onChangeText('12345678'));
  assert.equal(byId('offer-pin').props.secureTextEntry, true);
  await act(async () => byId('offer-pin-reveal').props.onPress());
  assert.equal(byId('offer-pin').props.secureTextEntry, false);
  await act(async () => byId('request-create').props.onPress());
  assert.equal(f.approvals.length, 1);
  const offer = m.parseChatPayment(f.messages[0]);
  assert.equal(offer.kind, 'offer'); assert.equal(offer.destination, '');
  assert.equal(offer.source, f.address); assert.equal(offer.amount, '2.5');
  assert.equal(byId('offer-pin').props.value, '', 'PIN cleared after approval');
  await act(async () => tree.unmount());
  function Sender({ children, id = 'A' }) {
    m.useChatPaymentSender(id, async text => { f.messages.push(text); }); return children ?? null;
  }
  const card = (p, outgoing = false) => React.createElement(Sender, null,
    React.createElement(m.ChatPaymentCard, { payment: p, connection: 'A', english: true, outgoing }));
  await act(async () => { tree = create(card(offer, true)); });
  await act(async () => byId('chat-payment-summary').props.onPress());
  assert.equal(tree.root.findAllByProps({ testID: 'chat-payment-accept' }).length, 0, 'own outgoing offer cannot be accepted');
  await act(async () => tree.unmount());
  f.address = destination;
  await act(async () => { tree = create(card(offer)); });
  await act(async () => byId('chat-payment-summary').props.onPress());
  await act(async () => byId('chat-payment-accept').props.onPress());
  const acceptance = m.parseChatPayment(f.messages.at(-1));
  assert.equal(acceptance.kind, 'accept'); assert.equal(acceptance.destination, destination);
  assert.equal(acceptance.source, offer.source); assert.equal(acceptance.id, offer.id);
  assert.equal(f.accepts.length, 0, 'recipient acceptance only sends address, never spends');
  await act(async () => tree.unmount());
  f.address = offer.source;
  await act(async () => { tree = create(card(acceptance)); });
  assert.equal(f.accepts.length, 1, 'incoming acceptance redeems preapproval once');
  const automaticReceipt = m.parseChatPayment(f.messages.at(-1));
  assert.equal(automaticReceipt.kind, 'receipt'); assert.equal(automaticReceipt.id, offer.id);
  assert.equal(automaticReceipt.source, undefined, 'receipt uses strict original schema');
  await act(async () => tree.unmount());
  await act(async () => { tree = create(card(acceptance, true)); });
  assert.equal(f.accepts.length, 1, 'own outgoing acceptance never spends');
  await act(async () => tree.unmount());
  await assert.rejects(m.sendChatPayment('A', draft), /CONVERSATION_NOT_OPEN/);
  await act(async () => { tree = create(React.createElement(React.Fragment, null, React.createElement(Sender), React.createElement(Sender))); });
  await assert.rejects(m.sendChatPayment('A', draft), /CONVERSATION_NOT_OPEN/, 'ambiguous sender must fail closed');
  await act(async () => tree.unmount());

  // ---------------- Native iOS parity (Testnet + Mainnet) ----------------
  const defer = () => { let resolve, reject; const p = new Promise((a, b) => { resolve = a; reject = b; }); return { p, resolve, reject }; };
  const text = () => JSON.stringify(tree.toJSON());
  const bg = async () => { await act(async () => { for (const l of [...(f.app ?? [])]) l('background'); }); };
  const vary = (id, n) => id.slice(0, 30) + n.toString(16).padStart(2, '0');
  const sendOf = sent => m.parseChatPayment(sent);
  const resetNative = () => { f.native = { auth: [], cancels: [], accepts: [], pays: [], receipts: [] }; f.messages.length = 0; };
  f.platform = 'ios';
  const me = m.StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(5));
  const peerAddr = m.StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(6));
  let seq = 16;
  for (const net of ['testnet', 'mainnet']) {
    f.network = net; f.address = me; resetNative();
    // Request: no PIN anywhere, own native address disclosed, no signer call.
    let reqText, closes = 0;
    await act(async () => { tree = create(React.createElement(m.RequestPaymentModal, { network: net, connection: 'A', onSend: async t => { reqText = t; }, onClose: () => closes++ })); });
    await act(async () => byId('payment-action-request').props.onPress());
    assert.equal(tree.root.findAllByType('TextInput').some(x => x.props.secureTextEntry !== undefined), false, `${net}: native request has no PIN input`);
    await act(async () => byId('request-amount').props.onChangeText('3.1'));
    await act(async () => byId('request-create').props.onPress());
    const nreq = sendOf(reqText);
    assert.equal(nreq.kind, 'request'); assert.equal(nreq.network, net); assert.equal(nreq.destination, me);
    assert.equal(f.native.auth.length + f.native.pays.length, 0, `${net}: request never touches the signer`);
    assert.equal(closes, 1);
    await act(async () => tree.unmount());

    // Offer: JS PIN hidden, protected native confirmation, empty PIN forwarded, preapproval before send.
    const offerSends = []; let failSend = null;
    await act(async () => { tree = create(React.createElement(m.RequestPaymentModal, { network: net, connection: 'A',
      onSend: async t => { assert.equal(f.native.auth.length > 0, true, 'preapproval completes before encrypted send'); if (failSend) throw failSend; offerSends.push(t); }, onClose() {} })); });
    await act(async () => byId('payment-action-offer').props.onPress());
    assert.equal(tree.root.findAllByProps({ testID: 'offer-pin' }).length, 0, `${net}: JS PIN input hidden on native`);
    assert.equal(tree.root.findAllByProps({ testID: 'offer-pin-reveal' }).length, 0);
    assert.ok(tree.root.findAllByProps({ testID: 'offer-native-pin' }).length > 0, 'native PIN confirmation notice');
    await act(async () => byId('request-amount').props.onChangeText('1.75'));
    assert.equal(byId('request-create').props.disabled, false, 'native offer button not gated on JS PIN');
    f.native.authError = Error('PIN_CANCELLED');
    await act(async () => byId('request-create').props.onPress());
    assert.equal(f.native.auth.length, 1); assert.equal(offerSends.length, 0, 'failed native authorization never sends');
    assert.equal(f.native.cancels.length, 1, 'failed authorization is cancelled');
    assert.ok(tree.root.findAllByType('Notice').length > 0, 'native error shown');
    const firstId = f.native.auth[0].o.id;
    f.native.authError = null; failSend = Error('SEND_DOWN');
    await act(async () => byId('request-create').props.onPress());
    assert.equal(f.native.auth.length, 2); assert.equal(f.native.cancels.length, 2, 'send failure revokes preapproval');
    assert.equal(f.native.auth[1].o.id, firstId, 'retry preserves offer id');
    failSend = null;
    await act(async () => byId('request-create').props.onPress());
    assert.equal(offerSends.length, 1);
    for (const a of f.native.auth) { assert.equal(a.args, 4); assert.equal(a.pin, '', 'no JS PIN forwarded to native'); assert.equal(a.c, 'A'); assert.equal(a.o.network, net); }
    const noffer = sendOf(offerSends[0]);
    assert.equal(noffer.kind, 'offer'); assert.equal(noffer.id, firstId); assert.equal(noffer.source, me); assert.equal(noffer.network, net);
    await act(async () => tree.unmount());

    // Pay (modalOnly): single in-flight native call, PIN never in args, confirmed -> receipt.
    const nr = { ...nreq, id: vary(nreq.id, seq++), destination: peerAddr };
    let closed2 = 0; const d1 = defer(); f.native.payImpl = () => d1.p;
    const modal = (p, extra = {}) => React.createElement(Sender, null, React.createElement(m.ChatPaymentCard, { payment: p, connection: 'A', english: true, modalOnly: true, onClose: () => closed2++, ...extra }));
    await act(async () => { tree = create(modal(nr)); });
    assert.equal(tree.root.findAllByProps({ testID: 'chat-payment-summary' }).length, 0, 'modalOnly omits summary');
    assert.equal(tree.root.findAllByType('Modal').length, 1, 'modalOnly starts open');
    assert.equal(tree.root.findAllByType('BrowserPaymentModal').length, 0);
    await act(async () => { byId('chat-payment-pay').props.onPress(); byId('chat-payment-pay').props.onPress(); });
    assert.equal(f.native.pays.length, 1, 'no duplicate in-flight native pay');
    assert.equal(byId('chat-payment-pay').props.disabled, true);
    assert.equal(tree.root.findAllByType('BrowserPaymentModal').length, 0, 'native never opens browser signer');
    assert.equal(f.native.pays[0].args, 2); assert.deepEqual(Object.keys(f.native.pays[0]).sort(), ['args', 'en', 'p']);
    assert.equal(f.native.pays[0].p.id, nr.id); assert.equal(f.native.pays[0].p.network, net);
    await act(async () => { d1.resolve({ kind: 'payment', status: 'confirmed', hash: 'c'.repeat(64) }); await d1.p; });
    await act(async () => {});
    const rc = sendOf(f.messages.at(-1));
    assert.equal(rc.kind, 'receipt'); assert.equal(rc.id, nr.id); assert.equal(rc.hash, 'c'.repeat(64)); assert.equal(rc.network, net);
    assert.equal(f.native.receipts.length, 1);
    assert.match(text(), /Paid\. Confirmed on ledger/);
    await act(async () => byId('chat-payment-details-close').props.onPress());
    assert.equal(closed2, 1, 'closing modalOnly calls onClose');
    assert.equal(tree.root.findAllByType('Modal').length, 0);
    await act(async () => tree.unmount());

    // Pending result: never a fake receipt.
    f.native.payImpl = async () => ({ kind: 'payment', status: 'pending', hash: 'd'.repeat(64) });
    const before = f.messages.length;
    await act(async () => { tree = create(modal({ ...nr, id: vary(nr.id, seq++) })); });
    await act(async () => byId('chat-payment-pay').props.onPress());
    assert.equal(f.native.pays.length, 2); assert.equal(f.messages.length, before, 'pending sends no receipt');
    assert.match(text(), /NOT confirmed/);
    await act(async () => tree.unmount());

    // Native backend error: shown, no receipt, retry possible.
    f.native.payImpl = async () => { throw Error('WALLET_UPDATE_REQUIRED'); };
    await act(async () => { tree = create(modal({ ...nr, id: vary(nr.id, seq++) })); });
    await act(async () => byId('chat-payment-pay').props.onPress());
    assert.equal(f.native.pays.length, 3); assert.equal(f.messages.length, before, 'error sends no receipt');
    assert.ok(tree.root.findAllByType('Notice').length > 0, 'backend error visible');
    assert.equal(byId('chat-payment-pay').props.disabled, false, 'retry allowed after error');
    await act(async () => tree.unmount());

    // Background while paying: closes, late result never sends a receipt.
    const d2 = defer(); f.native.payImpl = () => d2.p; closed2 = 0;
    await act(async () => { tree = create(modal({ ...nr, id: vary(nr.id, seq++) })); });
    await act(async () => byId('chat-payment-pay').props.onPress());
    await bg();
    assert.ok(closed2 >= 1, 'background closes modal'); assert.equal(tree.root.findAllByType('Modal').length, 0);
    await act(async () => { d2.resolve({ kind: 'payment', status: 'confirmed', hash: 'e'.repeat(64) }); await d2.p; });
    await act(async () => {});
    assert.equal(f.messages.length, before, 'no late receipt after background');
    await act(async () => tree.unmount());

    // Network mismatch: no Pay, no signer, switch notice.
    const pays = f.native.pays.length; f.network = net === 'testnet' ? 'mainnet' : 'testnet';
    await act(async () => { tree = create(modal({ ...nr, id: vary(nr.id, seq++) })); });
    assert.equal(tree.root.findAllByProps({ testID: 'chat-payment-pay' }).length, 0, `${net}: mismatch hides Pay`);
    assert.match(text(), /Switch network/);
    await act(async () => tree.unmount());
    f.network = net;

    // Missing/old native wallet: no Pay.
    f.wallet = { own: null, available: false, ready: true, error: null };
    await act(async () => { tree = create(modal({ ...nr, id: vary(nr.id, seq++) })); });
    assert.equal(tree.root.findAllByProps({ testID: 'chat-payment-pay' }).length, 0, 'unavailable native wallet cannot pay');
    assert.match(text(), /Update the app/);
    await act(async () => tree.unmount());
    f.wallet = { own: null, available: true, ready: false, error: null };
    await act(async () => { tree = create(modal({ ...nr, id: vary(nr.id, seq++) })); });
    assert.match(text(), /Loading wallet/);
    await act(async () => tree.unmount());
    f.wallet = undefined;
    assert.equal(f.native.pays.length, pays);

    // Recipient accepts native offer: sends address only, never spends.
    f.address = peerAddr;
    const inOffer = { ...noffer, id: vary(noffer.id, seq++), source: me };
    await act(async () => { tree = create(modal(inOffer)); });
    await act(async () => byId('chat-payment-accept').props.onPress());
    const nacc = sendOf(f.messages.at(-1));
    assert.equal(nacc.kind, 'accept'); assert.equal(nacc.destination, peerAddr); assert.equal(nacc.network, net);
    assert.equal(f.native.accepts.length + f.native.pays.length - pays, 0, 'accepting spends nothing');
    await act(async () => tree.unmount());

    // Offerer receives acceptance: one native accept, receipt; remount does not repeat.
    f.address = me; const rcBefore = f.native.receipts.length;
    await act(async () => { tree = create(modal(nacc)); });
    await act(async () => {});
    assert.equal(f.native.accepts.length, 1); assert.equal(f.native.accepts[0].p.id, nacc.id); assert.equal(f.native.accepts[0].c, 'A');
    assert.equal(sendOf(f.messages.at(-1)).kind, 'receipt'); assert.equal(f.native.receipts.length, rcBefore + 1);
    await act(async () => tree.unmount());
    await act(async () => { tree = create(modal(nacc)); });
    assert.equal(f.native.accepts.length, 1, 'remount never re-accepts');
    await act(async () => tree.unmount());
    // Pending acceptance: no receipt. Outgoing acceptance: never spends.
    f.native.acceptImpl = async () => ({ kind: 'payment', status: 'pending', hash: 'f'.repeat(64) });
    const m0 = f.messages.length;
    await act(async () => { tree = create(modal({ ...nacc, id: vary(nacc.id, seq++) })); });
    await act(async () => {});
    assert.equal(f.native.accepts.length, 2); assert.equal(f.messages.length, m0, 'pending accept: no receipt');
    await act(async () => tree.unmount());
    await act(async () => { tree = create(modal({ ...nacc, id: vary(nacc.id, seq++) }, { outgoing: true })); });
    assert.equal(f.native.accepts.length, 2, 'own outgoing acceptance never spends');
    await act(async () => tree.unmount());
    f.native.acceptImpl = null;
  }
  f.platform = 'web'; f.network = 'testnet'; delete f.native;
  const composer = await readFile(path.join(root, 'components/RatchetScreen.tsx'), 'utf8');
  const controls = composer.indexOf('<View testID="pair-send-controls"');
  const payment = composer.indexOf('<Pressable testID="pair-payment-request"');
  const counter = composer.indexOf('<AppText literal testID="pair-text-remaining"');
  assert.ok(controls >= 0 && payment > controls && counter > payment, 'payment control belongs in footer beside options, not inside text input');
  assert.equal(composer.match(/testID="pair-payment-request"/g)?.length, 1, 'no old duplicate payment icon');
  for (const column of ['options', 'payment', 'counter']) {
    assert.match(composer, new RegExp(`testID="pair-send-${column}-column" style=\\{\\{ flex: 1, minWidth: 0`), 'equal-width columns keep payment geometrically centered');
  }
  assert.match(composer, /testID="pair-send-payment-column" style=\{\{ flex: 1, minWidth: 0, alignItems: 'center'/);
  const paymentControl = composer.slice(payment, counter);
  assert.match(paymentControl, /t\('Zahlung', 'Payment'\)/);
  assert.match(paymentControl, /busy \|\| !peer\.can_send \|\| !appLock\.unlocked/);
  assert.match(paymentControl, /setRequestOpen\(true\)/, 'payment menu remains wired');
  assert.match(composer, /sendFields\(NO_OPTIONS\)/, 'control messages do not inherit one-time/password options');
  assert.doesNotMatch(composer, /applyPaymentDraft|useChatDraftTarget/, 'payment JSON never enters the message textbox');
  console.log('PASS real wallet/chat components: request/offer choice, fresh offer PIN/reveal, automatic address response and receipt, compact asset/amount/direction with modal details, scoped encrypted sends, no JSON composer, network and native gates; native iOS Testnet/Mainnet request, offer (hidden JS PIN, empty PIN forwarded, retry same id), modalOnly pay/accept with single in-flight calls, pending/error without receipts, mismatch, unavailable wallet, background close. No real funds; crypto transaction tests mock Horizon separately.');
} finally { await rm(dir, { recursive: true, force: true }); }

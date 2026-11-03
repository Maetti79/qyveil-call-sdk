import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import React from 'react';
import { create, act } from 'react-test-renderer';
import { build } from 'esbuild';
import { StrKey } from '@stellar/stellar-sdk/base';
const require = createRequire(import.meta.url);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const from = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(3));
const to = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(4));
const connection = 'c'.repeat(32);
const f = globalThis.__chatAdapter = {
  network: 'testnet', enabled: true, version: 1, session: true, state: 'active',
  listeners: new Set(), calls: [], address: from, fail: null, sent: [],
};
const dir = await mkdtemp(path.join(tmpdir(), 'qyveil-chat-adapter-'));
const mocks = {
  'react-native': `const f=globalThis.__chatAdapter; export const Platform={OS:'ios'};
    export const AppState={get currentState(){return f.state},addEventListener:(n,fn)=>{f.listeners.add(fn);return{remove:()=>f.listeners.delete(fn)}}};`,
  'expo-router': `import {useEffect} from 'react'; export const useFocusEffect=fn=>useEffect(fn,[fn]);`,
  'expo': `const f=globalThis.__chatAdapter;
    const result=p=>JSON.stringify({status:'confirmed',hash:'d'.repeat(64),network:p.network,source:f.address});
    const native={walletSecurityVersion:()=>1,walletCustodyVersion:()=>3,walletMainnetVersion:()=>1,walletPaymentVersion:()=>1,
      walletReadAccess:async()=>f.session,walletCancelAuthorization:async()=>{},
      walletOpenNative:async(mode,network)=>{f.calls.push({kind:'address',mode,network});return f.address},
      walletExecutePayment:async()=>{throw Error('Wrong bridge')},
      walletChatVersion:()=>f.version,walletChatScope:async(connection,network)=>{f.calls.push({kind:'scope',connection,network})},
      walletChatAuthorize:async(raw,english)=>{f.calls.push({kind:'authorize',raw,english});if(f.fail)throw {code:f.fail};return true},
      walletChatCancel:async(connection,id)=>{f.calls.push({kind:'cancel',connection,id})},
      walletChatAccept:async(raw,english)=>{const {payment}=JSON.parse(raw);f.calls.push({kind:'accept',raw,english});if(f.fail)throw {code:f.fail};return result(payment)},
      walletChatPay:async(raw,english)=>{const {payment}=JSON.parse(raw);f.calls.push({kind:'pay',raw,english});if(f.fail)throw {code:f.fail};return result(payment)}};
    export const requireOptionalNativeModule=()=>native;`,
  '@/providers/VaultProvider': `export const useVault=()=>({settings:{walletNetwork:globalThis.__chatAdapter.network,stellarWallet:globalThis.__chatAdapter.enabled}});`,
  '@/providers/LanguageProvider': `export const useLanguage=()=>({language:'en'});`,
  '@/hooks/useWalletAvailability': `export const useWalletAvailability=()=>globalThis.__chatAdapter.enabled;`,
  '@/components/wallet/browser-wallet-ui': `export const walletError=e=>e.message;`,
  '@/components/wallet/chat-payment-draft': `export async function sendChatPayment(c,text){globalThis.__chatAdapter.sent.push({c,text})}`,
};
try {
  const outfile = path.join(dir, 'adapter.cjs');
  await build({ entryPoints: ['lib/wallet/chat-wallet.ts'], outfile, bundle: true, platform: 'node', format: 'cjs',
    alias: { react: require.resolve('react') }, external: [require.resolve('react')], plugins: [{ name: 'fixtures', setup(b) {
      b.onResolve({filter: /.*/}, a => a.path in mocks ? {path:a.path,namespace:'fixture'} : undefined);
      b.onLoad({filter: /.*/,namespace:'fixture'}, a => ({contents:mocks[a.path],loader:'js',resolveDir:process.cwd()}));
    }}] });
  const adapter = require(outfile);
  let shown, view;
  function Probe() {
    adapter.useNativeChatScope(connection, f.network, f.enabled);
    shown = adapter.useChatWallet(f.network);
    return null;
  }
  for (const network of ['testnet', 'mainnet']) {
    f.network = network; f.calls = []; f.sent = [];
    await act(async () => { view = create(React.createElement(Probe)); });
    assert.equal(shown.own.address, from);
    assert.equal(shown.own.network, network);
    assert.equal(shown.ready, true);
    const offer = { domain:'qyveil-stellar-payment-v1', kind:'offer', id:(network==='testnet'?'a':'b').repeat(32),
      network, destination:'', source:from, asset:'XLM', amount:'0.1', expiresAt:Math.floor(Date.now()/1000)+300 };
    await adapter.authorizeChatOffer(connection, offer, '12345678', true);
    const raw = f.calls.find(x=>x.kind==='authorize').raw;
    assert.deepEqual(Object.keys(JSON.parse(raw)).sort(), ['connection','payment']);
    assert.equal(raw.includes('12345678'), false, 'native preapproval never forwards PIN');
    const accepted = {...offer, kind:'accept', destination:to};
    const [one,two] = await Promise.all([adapter.acceptChatOffer(connection, accepted, true),adapter.acceptChatOffer(connection, accepted, true)]);
    assert.equal(f.calls.filter(x=>x.kind==='accept').length, 1, 'read and modal join one native operation');
    assert.equal(one.hash,two.hash);
    await Promise.all([adapter.sendPaymentReceipt(connection,accepted,one),adapter.sendPaymentReceipt(connection,accepted,two)]);
    assert.equal(f.sent.length,1,'one encrypted receipt');
    assert.equal(JSON.parse(f.sent[0].text).kind,'receipt');
    const request = {domain:offer.domain,kind:'request',id:'e'.repeat(32),network,destination:to,asset:'XLM',amount:'0.1'};
    const paid = await adapter.payNativeChatRequest(request,true);
    assert.equal(paid.source,from); assert.equal(paid.destination,to);
    assert.equal(f.calls.filter(x=>x.kind==='pay').length,1);
    f.session=false;
    await assert.rejects(adapter.payNativeChatRequest({...request,id:'f'.repeat(32)},true),/WALLET_LOCKED/);
    f.session=true; f.fail='WALLET_CANCELLED';
    await assert.rejects(adapter.payNativeChatRequest({...request,id:'f'.repeat(32)},true),/WALLET_CANCELLED/);
    f.fail=null;
    f.state='background'; for(const listener of f.listeners)listener('background');
    await assert.rejects(adapter.authorizeChatOffer(connection,offer,'',true),/WALLET_LOCKED/);
    f.state='active'; for(const listener of f.listeners)listener('active');
    await adapter.authorizeChatOffer(connection,offer,'',true);
    await act(async()=>view.unmount());
    await assert.rejects(adapter.payNativeChatRequest(request,true),/WALLET_LOCKED/);
  }
  f.version=0;
  await act(async()=>{view=create(React.createElement(Probe))});
  assert.equal(adapter.chatOfferAvailable('mainnet'),false);
  assert.equal(shown.own,null);
  await act(async()=>view.unmount());
  console.log('PASS real chat adapter with mocked native bridge: both networks, no PIN/seed forwarding, same-operation coalescing, one receipt, native request results, old binary/lock/background/closed-conversation denial and foreground recovery. No real transfers.');
} finally { delete globalThis.__chatAdapter; await rm(dir,{recursive:true,force:true}); }

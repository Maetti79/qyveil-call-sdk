import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
const require = createRequire(import.meta.url);
const mocks = {
  'react-native': `export const Platform={OS:'web'}; export const Share={};
    const listeners=new Set();
    export const AppState={currentState:'active',addEventListener:(_,fn)=>{listeners.add(fn);return {remove(){listeners.delete(fn)}}}};
    export const emitState=value=>{AppState.currentState=value;for(const fn of listeners)fn(value)};`,
  '@react-native-async-storage/async-storage': `const data=new Map(); export default {
    getItem:async k=>data.get(k)??null, setItem:async(k,v)=>{data.set(k,v)},
    multiGet:async ks=>ks.map(k=>[k,data.get(k)??null]) };`,
  '@/lib/key-storage': `const keys=new Map(); export const getItemAsync=async k=>keys.get(k)??null;
    export const setItemAsync=async(k,v)=>{keys.set(k,v)};`,
  'expo-crypto': `import {randomBytes,createHash} from 'node:crypto';
    export const getRandomBytesAsync=async n=>new Uint8Array(randomBytes(n));
    export const CryptoDigestAlgorithm={SHA256:'sha256'};
    export const digestStringAsync=async(a,s)=>createHash(a).update(s).digest('hex');`,
  'expo-constants': `export default {};`,
  '@/lib/guard': `export const lockMessages=async()=>{}; export const requirePrivacy=async()=>{};`,
  './AppLockProvider': `export const useAppLock=()=>({unlocked:true});`,
  '@/lib/device-storage': `export const STORE='test-vault',KEY='test-key',legacyStores=[],secureOptions={};`,
};
const result = await build({
  stdin: { resolveDir: new URL('..', import.meta.url).pathname, loader: 'tsx', contents: `
    import React from 'react';
    import {create,act} from 'react-test-renderer';
    import assert from 'node:assert/strict';
    import {randomBytes} from 'node:crypto';
    import {VaultProvider,useVault} from './providers/VaultProvider';
    import {encode,decode,publicKeyFor,qrFor,sealMessage,messageLink,openVault,sealVault} from './lib/protocol';
    import {validateHistory} from './lib/history';
    import {readDeadline} from './lib/reading';
    import {emitState} from 'react-native';
    import storage from '@react-native-async-storage/async-storage';
    import * as keys from '@/lib/key-storage';
    globalThis.IS_REACT_ACT_ENVIRONMENT=true;
    let api,root;
    function Probe(){api=useVault();return null;}
    const mount=async()=>{await act(async()=>{root=create(<VaultProvider><Probe/></VaultProvider>);});assert.equal(api.ready,true);assert.equal(api.error,null);};
    const call=async f=>{let result,error;await act(async()=>{try{result=await f();}catch(e){error=e;}});if(error)throw error;return result;};
    await mount();
    for (const seconds of [1,2,5,10,15,30,60,120,300]) {
      const deadline=readDeadline(100,1000,seconds);
      assert.equal(deadline.remaining(100,1000),seconds);
      assert.equal(deadline.expired(100+seconds*1000-1,1000),false);
      assert.equal(deadline.expired(100+seconds*1000,1000),true);
      assert.equal(deadline.expired(100,1000+seconds*1000),true);
      assert.equal(deadline.expired(100,999),true);
      await call(()=>api.saveSettings({...api.settings,readSeconds:seconds}));
      assert.equal(api.settings.readSeconds,seconds);
    }
    // Zero enables automatic reading; it is a valid preference, not a timed deadline.
    assert.throws(()=>readDeadline(0,0,0));
    await call(()=>api.saveSettings({...api.settings,readSeconds:0}));
    assert.equal(api.settings.readSeconds,0);
    await call(()=>api.saveSettings({...api.settings,readSeconds:300}));
    for(const seconds of [-1,301,1.5,NaN,Infinity]) {
      assert.throws(()=>readDeadline(0,0,seconds));
      await assert.rejects(()=>call(()=>api.saveSettings({...api.settings,readSeconds:seconds})));
    }
    await act(async()=>root.unmount());await mount();
    assert.equal(api.settings.readSeconds,300);
     // Old settings inherit their old pairing choices once, never on later changes.
     const prefMaster=decode(await keys.getItemAsync('test-key'),32);
     const legacyPrefs=openVault(await storage.getItem('test-vault'),prefMaster);
     delete legacyPrefs.settings.pairing;
     legacyPrefs.settings.transfers={qr:false,local:false,push:false,audio:false};
     await storage.setItem('test-vault',sealVault(legacyPrefs,prefMaster,new Uint8Array(randomBytes(12))));
     await act(async()=>root.unmount());await mount();
     assert.deepEqual(api.settings.pairing,{qr:false,local:false});
     await call(()=>api.saveSettings({transfers:{qr:true,local:true,push:false,audio:false}}));
     assert.deepEqual(api.settings.pairing,{qr:false,local:false});
     await act(async()=>root.unmount());await mount();
     assert.deepEqual(api.settings.pairing,{qr:false,local:false});
     await call(()=>api.saveSettings({pairing:{qr:true,local:true}}));
     await call(()=>api.saveSettings({transfers:{qr:false,local:false,push:false,audio:false}}));
     await act(async()=>root.unmount());await mount();
     assert.deepEqual(api.settings.pairing,{qr:true,local:true});
     assert.deepEqual(api.settings.transfers,{qr:false,local:false,push:false,audio:false});
     await assert.rejects(()=>call(()=>api.saveSettings({pairing:{qr:'false',local:true}})));
     prefMaster.fill(0);
    const id=await call(()=>api.createConnection('Test'));
    const local=api.contacts[0],secret=new Uint8Array(randomBytes(32));
    const peer={...local,publicKey:publicKeyFor(secret),peerPublicKey:local.publicKey};
    await call(()=>api.acceptQR(qrFor(peer)));
    const text='Transport storage regression';
    const {packet,body}=sealMessage(peer,secret,text,new Uint8Array(randomBytes(24)),new Uint8Array(randomBytes(16)),Date.now());
    const link=messageLink(packet,'custom','');
    await call(()=>api.importMessage(link));
    const messageID=api.messages[0].id;
    assert.equal(api.messages[0].status,'pending');
    assert.equal(await call(()=>api.readMessage(messageID)),text);
    assert.equal(api.messages[0].status,'received');
    assert.equal(api.messages[0].record,undefined);
    assert.deepEqual(api.messages[0].packet,packet);
    validateHistory(api.messages[0]);
    const master=decode(await keys.getItemAsync('test-key'),32);
    const stored=await storage.getItem('test-vault');
    assert.ok(!stored.includes(text));
    assert.deepEqual(openVault(stored,master).messages[0].packet,packet);
    await act(async()=>root.unmount());await mount();
    assert.equal(await call(()=>api.readMessage(messageID)),text);
    assert.equal((await call(()=>api.importMessage(link))).duplicate,true);
    // A different nonce wrapping the same authenticated message ID is still a duplicate.
    const repeated=sealMessage(peer,secret,text,new Uint8Array(randomBytes(24)),decode(body.id,16),body.createdAt).packet;
    await call(()=>api.importMessage(messageLink(repeated,'custom','')));
    const repeatedID=api.messages.find(m=>m.id!==messageID).id;
    await assert.rejects(()=>call(()=>api.readMessage(repeatedID)));
    await call(()=>api.deleteMessage(repeatedID));
    await call(()=>api.deleteMessage(messageID));
    assert.equal((await call(()=>api.importMessage(link))).duplicate,false);
    const newID=api.messages[0].id;
    assert.equal(await call(()=>api.readMessage(newID)),text);
    // Previously authenticated messages survive a confirmed peer key change.
    const replacement={...peer,publicKey:publicKeyFor(new Uint8Array(randomBytes(32)))};
    await call(()=>api.acceptQR(qrFor(replacement),true));
    assert.equal(await call(()=>api.readMessage(newID)),text);
    const outgoing=await call(()=>api.prepareMessage(id,'Outgoing remains local'));
    assert.ok(outgoing.record);assert.equal(outgoing.packet,undefined);
    assert.equal(await call(()=>api.readMessage(outgoing.id)),'Outgoing remains local');
    // Seed a legacy locally encrypted incoming record and verify compatibility after reload.
    const vault=openVault(await storage.getItem('test-vault'),master);
    const oldID=encode(new Uint8Array(randomBytes(16))),recordID=id+'.incoming.'+oldID;
    const record=JSON.stringify({v:3,id:recordID,cipher:sealVault({id:recordID,payload:{...body,id:oldID,text:'Legacy message'}},master,new Uint8Array(randomBytes(12)))});
    vault.messages.push({id:oldID,connection:id,createdAt:body.createdAt,direction:'incoming',status:'received',record});
    await act(async()=>root.unmount());
    await storage.setItem('test-vault',sealVault(vault,master,new Uint8Array(randomBytes(12))));
    await mount();
    assert.equal(await call(()=>api.readMessage(oldID)),'Legacy message');
    // Optional per-connection access gate: persisted, independent, and never plaintext.
    await call(()=>api.setConnectionPin(id,'654321'));
    assert.equal(api.hasConnectionPin(id),true);
    await call(()=>api.lockConnection(id));
    await assert.rejects(()=>call(()=>api.readMessage(oldID)),/PIN/);
    await assert.rejects(()=>call(()=>api.prepareMessage(id,'Blocked')),/PIN/);
    await assert.rejects(()=>call(()=>api.deleteMessage(oldID)),/PIN/);
    await assert.rejects(()=>call(()=>api.unlockConnection(id,'000000')),/PIN/);
    await call(()=>api.unlockConnection(id,'654321'));
    assert.equal(await call(()=>api.readMessage(oldID)),'Legacy message');
    // Backgrounding revokes grants and interrupts pending authentication.
    await call(()=>emitState('background'));
    assert.equal(api.connectionUnlocked(id),false);
    await assert.rejects(()=>call(()=>api.readMessage(oldID)),/PIN/);
    await call(()=>emitState('active'));
    let pending;
    await act(async()=>{
      pending=api.unlockConnection(id,'654321');
      // Wait for the durable attempt write, then interrupt the running KDF.
      while (openVault(await storage.getItem('test-vault'),master).connectionPins[id].failures === 0) {
        await new Promise(resolve=>setTimeout(resolve,1));
      }
      api.lockConnection(id);
      await assert.rejects(()=>pending,/PIN/);
    });
    assert.equal(api.connectionUnlocked(id),false);
    // Interrupted attempts are recorded before verification and survive remount.
    const counted=openVault(await storage.getItem('test-vault'),master);
    assert.ok(counted.connectionPins[id].failures>=1);
    await act(async()=>root.unmount());await mount();
    assert.equal(api.connectionUnlocked(id),false);
    await call(()=>api.unlockConnection(id,'654321'));
    await assert.rejects(()=>call(()=>api.setConnectionPin(id,null,'000000')),/PIN/);
    await call(()=>api.setConnectionPin(id,'123456','654321'));
    await act(async()=>root.unmount()); await mount();
    assert.equal(api.connectionUnlocked(id),false);
    for(let i=0;i<3;i++) await assert.rejects(()=>call(()=>api.unlockConnection(id,'654321')),/PIN/);
    await assert.rejects(()=>call(()=>api.unlockConnection(id,'123456')),/Sekunden/);
    const blockedUntil=api.connectionBlockedUntil(id);
    assert.ok(blockedUntil>Date.now());
    await act(async()=>root.unmount());await mount();
    assert.equal(api.connectionBlockedUntil(id),blockedUntil);
    await assert.rejects(()=>call(()=>api.unlockConnection(id,'123456')),/Sekunden/);
    // Advance the persisted test cooldown, then verify correct PIN and removal.
    const pinVault=openVault(await storage.getItem('test-vault'),master);
    assert.ok(!JSON.stringify(pinVault.connectionPins).includes('123456'));
    pinVault.connectionPins[id].blockedUntil=0;
    await act(async()=>root.unmount());
    await storage.setItem('test-vault',sealVault(pinVault,master,new Uint8Array(randomBytes(12))));
    await mount();
    await call(()=>api.unlockConnection(id,'123456'));
    await call(()=>api.setConnectionPin(id,null,'123456'));
    await call(()=>api.lockConnection(id));
    assert.equal(api.connectionUnlocked(id),true);
    assert.equal(await call(()=>api.readMessage(oldID)),'Legacy message');
    const incoming=api.messages.find(m=>m.id===newID);
    assert.throws(()=>validateHistory({...incoming,record}));
    assert.throws(()=>validateHistory({...incoming,direction:'outgoing'}));
    assert.throws(()=>validateHistory({...incoming,sourceMessageID:undefined}));
    // Corrupted retained ciphertext never opens.
    await act(async()=>root.unmount());
    const damaged=openVault(await storage.getItem('test-vault'),master);
    const target=damaged.messages.find(m=>m.id===newID);
    const bytes=decode(target.packet.cipher);bytes[0]^=1;target.packet.cipher=encode(bytes);
    await storage.setItem('test-vault',sealVault(damaged,master,new Uint8Array(randomBytes(12))));
    await mount();
    await assert.rejects(()=>call(()=>api.readMessage(newID)));
    await act(async()=>root.unmount());
    console.log('Transport storage: retention, reload, repeat reads, duplicate detection, reimport, key changes, outgoing, legacy and tamper checks passed.');
  ` },
  bundle: true, write: false, platform: 'node', format: 'esm',
  plugins: [{
    name: 'native-test-adapters',
    setup(build) {
      build.onResolve({ filter: /.*/ }, args => {
        if (mocks[args.path]) return { path: args.path, namespace: 'mock' };
        if (['react','react-test-renderer','react/jsx-runtime'].includes(args.path)) return { path: pathToFileURL(require.resolve(args.path)).href, external: true };
      });
      build.onLoad({ filter: /.*/, namespace: 'mock' }, args => ({ contents: mocks[args.path], loader: 'js' }));
    },
  }],
});
await import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64'));
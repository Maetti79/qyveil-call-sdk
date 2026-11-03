import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
import {randomBytes} from 'node:crypto';
import {readFile} from 'node:fs/promises';
const H={data:new Map([['cryptlink.pin-secret.v1','01'.repeat(32)]]),random:n=>new Uint8Array(randomBytes(n)),guards:0};
const bundle=await build({entryPoints:[new URL('../lib/panic-pin.ts',import.meta.url).pathname],bundle:true,
  write:false,format:'cjs',platform:'node',plugins:[{name:'boundary',setup(b){
    b.onResolve({filter:/^(react-native|expo|expo-crypto|\.\/key-storage|\.\/contact-avatars|\.\/transport\/service|\.\/transport\/background|\.\/ratchet-lab)$/},a=>({path:a.path,namespace:'mock'}));
    b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:{
      'react-native':`export const Platform={OS:'web'};`,
      'expo':`export const requireOptionalNativeModule=()=>null;`,
      'expo-crypto':`export const getRandomBytesAsync=async n=>H.random(n);`,
      './key-storage':`export const getItemAsync=async k=>H.data.get(k)??null,setItemAsync=async(k,v)=>H.data.set(k,v),deleteItemAsync=async k=>H.data.delete(k);`,
      './transport/service':`export const pauseTransportForPanic=async()=>{H.paused=true;};`,
      './transport/background':`export const setBackgroundEnabled=async()=>{};`,
      './contact-avatars':`export const clearContactAvatars=async()=>{H.avatarsCleared=true;};`,
      './ratchet-lab':`export const labRequest=async request=>{if(H.fail)throw Error('storage failed');H.request=request;};`,
    }[a.path]}));
  }}]});
const module={exports:{}};
new Function('H','module','exports','require',bundle.outputFiles[0].text)(H,module,module.exports,createRequire(import.meta.url));
const api=module.exports,guard=()=>{H.guards++;};
assert.equal(await api.panicEnabled(),false);
await assert.rejects(api.configurePanicPin('12345678','12345678',guard));
await api.configurePanicPin('12345678','87654321',guard);
assert.equal(await api.panicEnabled(),true);
const saved=H.data.get(api.PANIC_CONFIG);
assert.ok(!saved.includes('87654321')&&!saved.includes('12345678'),'PINs are not persisted in plaintext');
assert.equal(await api.webPanicLogin('00000000'),false);
assert.equal(await api.webPanicPending(),false);
await assert.rejects(api.assertDifferentPanicPin('87654321'));
await api.assertDifferentPanicPin('11223344');
assert.equal(await api.webPanicLogin('87654321'),true);
assert.equal(await api.webPanicPending(),true);
H.fail=true;await assert.rejects(api.finishPanicCleanup(true,guard));
assert.equal(await api.webPanicPending(),true,'failed cleanup cannot clear its durable intent');
H.fail=false;await api.finishPanicCleanup(true,guard);
assert.equal(H.paused,true);
assert.deepEqual(H.request,{operation:'PanicClear',name_prefix:'Contact'});
assert.equal(await api.webPanicPending(),false);
assert.equal(await api.panicEnabled(),true,'using Panic PIN does not disable it');
await api.configurePanicPin('12345678',null,guard);
assert.equal(await api.panicEnabled(),false);
const base=new URL('../modules/qyveil-ratchet-probe/ios/',import.meta.url);
const pin=await readFile(new URL('PinMessageStore.swift',base),'utf8');
const lab=await readFile(new URL('IsolatedRatchetLab.swift',base),'utf8');
const config=await readFile(new URL('PanicPIN.swift',base),'utf8');
assert.match(pin,/NativePinAttempts\.verify[\s\S]*allowPanic[\s\S]*PanicPIN\.markPending/);
assert.ok(lab.indexOf('operation\\":\\"PanicClear')<lab.indexOf('self.owner = candidate'),'purge precedes publishing the native vault owner');
assert.match(lab,/PanicPIN\.rejectCollision\(next\)/);
assert.match(config,/kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly/);
assert.match(config,/PinMessageStore\.open\(normalRecord, pin: normal\)/);
const settings=await readFile(new URL('../components/PanicPinSettings.tsx',import.meta.url),'utf8');
assert.ok(settings.includes('Wenn du gezwungen wirst, Qyveil zu entsperren'));
assert.ok(settings.includes('If you are forced to unlock Qyveil'));
assert.ok(settings.includes('instead of your normal PIN'));
assert.ok(settings.includes('permanently delete all local messages'));
assert.ok(settings.includes('Copies on other devices are not deleted.'));
console.log('PASS: real browser PIN KDF, configuration/disable/collision, pending marker and retry ordering; native source guards. Native Apple runtime not exercised.');

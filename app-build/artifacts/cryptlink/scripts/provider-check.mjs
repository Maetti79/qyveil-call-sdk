import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
const require = createRequire(import.meta.url);
const web = process.argv.includes('--web');
const temp = await mkdtemp(resolve(tmpdir(), 'cryptlink-check-'));
const mocks = `
import { randomBytes, createHash } from 'node:crypto';
export const secure = new Map(), disk = new Map();
export const listeners = new Set();
export const AppState = { currentState: 'active', addEventListener: (_, cb) => {listeners.add(cb);return {remove:()=>listeners.delete(cb)}} };
export function background(){ AppState.currentState='background'; for(const cb of listeners)cb('background'); }
export function active(){ AppState.currentState='active'; for(const cb of listeners)cb('active'); }
export const Platform = { OS: '${web ? 'web' : 'ios'}' }, Share = {share:async()=>({})};
export const Text='Text', View='View', Pressable='Pressable', ActivityIndicator='ActivityIndicator';
export const useColorScheme=()=> 'dark';
export const getItemAsync = async k => secure.get(k) ?? null;
export const setItemAsync = async(k,v)=>{secure.set(k,v)};
export const deleteItemAsync = async k=>{secure.delete(k)};
export const WHEN_UNLOCKED_THIS_DEVICE_ONLY = 1;
export const storage = {getItem:async k=>disk.get(k)??null,setItem:async(k,v)=>{disk.set(k,v)},removeItem:async k=>{disk.delete(k)},multiGet:async keys=>keys.map(k=>[k,disk.get(k)??null]),multiRemove:async keys=>{keys.forEach(k=>disk.delete(k))}};
export const getRandomBytesAsync = async n=>new Uint8Array(randomBytes(n));
export const CryptoDigestAlgorithm={SHA256:'sha256'};
export const digestStringAsync=async(_,s)=>createHash('sha256').update(s).digest('hex');
export const ExecutionEnvironment={StoreClient:'storeClient'};
export const constants={executionEnvironment:'storeClient',expoConfig:{extra:{}}};
export const requireOptionalNativeModule=()=>null;
export const hasHardwareAsync=async()=>false, isEnrolledAsync=async()=>false,getEnrolledLevelAsync=async()=>0,authenticateAsync=async()=>({success:false});
export const SecurityLevel={BIOMETRIC_STRONG:3};
export function LockScreen(){return null}
`;
const entry = `
import React from 'react';
import {create,act} from 'react-test-renderer';
import assert from 'node:assert/strict';
import {AppLockProvider,useAppLock} from '@/providers/AppLockProvider';
import {LanguageProvider,LANGUAGE_KEY} from '@/providers/LanguageProvider';
import {VaultProvider,useVault} from '@/providers/VaultProvider';
import {LockScreen,secure,disk,background,active} from 'test-mocks';
import {encode,publicKeyFor,qrFor,sealMessage,messageLink,openMessage,parseMessageLink} from '@/lib/protocol';
import {randomBytes} from 'node:crypto';
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
let auth,vault,root;
function Capture(){auth=useAppLock();vault=useVault();return null}
async function mount(){await act(async()=>{root=create(<LanguageProvider><AppLockProvider><VaultProvider><Capture/></VaultProvider></AppLockProvider></LanguageProvider>)});await act(async()=>{await new Promise(r=>setTimeout(r,20))});}
async function unlock(pin,confirm=''){await act(async()=>{await root.root.findByType(LockScreen).props.unlock(pin,confirm)});await act(async()=>{await new Promise(r=>setTimeout(r,20))});}
await mount();
assert.equal(root.root.findAllByType(LockScreen).length,0,'Language must precede PIN setup');
await act(async()=>{root.root.findByProps({testID:'language-en'}).props.onPress()});
assert.equal(disk.get(LANGUAGE_KEY),'en');
await unlock('012345','012345');
assert.ok(auth.unlocked);assert.equal(vault.native,${!web});assert.ok(vault.available);assert.ok(vault.ready);
if (${web}) {assert.equal(secure.size,0);assert.ok([...disk.keys()].some(k=>k.startsWith('cryptlink.web-test.keys.')));}
let id;await act(async()=>{id=await vault.createConnection('Bob')});
const own=vault.contacts[0],peerSecret=new Uint8Array(randomBytes(32));
const peer={id,name:'Alice',publicKey:publicKeyFor(peerSecret),peerPublicKey:own.publicKey,createdAt:1};
await act(async()=>{await vault.acceptQR(qrFor(peer))});
let outgoing;await act(async()=>{outgoing=await vault.prepareMessage(id,'Vertraulich 123')});
assert.equal(openMessage(parseMessageLink(outgoing.link,''),peer,peerSecret).text,'Vertraulich 123');
let text;await act(async()=>{text=await vault.readMessage(outgoing.id)});
assert.equal(text,'Vertraulich 123');
const {packet}=sealMessage(peer,peerSecret,'Antwort 456',new Uint8Array(randomBytes(24)),new Uint8Array(randomBytes(16)),Date.now());
const link=messageLink(packet,'custom','');
await act(async()=>{await vault.importMessage(link)});
const incoming=vault.messages.find(m=>m.direction==='incoming');
assert.equal(incoming.status,'pending');
await act(async()=>{text=await vault.readMessage(incoming.id)});
assert.equal(text,'Antwort 456');
await act(async()=>{text=await vault.readMessage(incoming.id)});
assert.equal(text,'Antwort 456');
let duplicate;await act(async()=>{duplicate=await vault.importMessage(link)});
assert.ok(duplicate.duplicate);
assert.ok(!JSON.stringify(vault.messages).includes('Antwort 456'));
assert.ok(!JSON.stringify([...disk.values()]).includes('Vertraulich 123'));
await act(async()=>{background()});active();
assert.equal(root.root.findAllByType(Capture).length,0);
await assert.rejects(()=>unlock('999999'));
await unlock('012345');assert.equal(vault.messages.length,2);
// Upgrade with an existing PIN but no saved language: choose language, never replace the PIN.
await act(async()=>{root.unmount()});disk.delete(LANGUAGE_KEY);
await mount();assert.equal(root.root.findAllByType(LockScreen).length,0);
await act(async()=>{root.root.findByProps({testID:'language-de'}).props.onPress()});
assert.equal(root.root.findByType(LockScreen).props.setup,false);
await unlock('012345');assert.equal(vault.messages.length,2);
await act(async()=>{await auth.changePin('012345','654321')});
await act(async()=>{auth.lock()});
await assert.rejects(()=>unlock('012345'));
await unlock('654321');
// Deletion preserves other copies and allows importing the removed packet again.
await act(async()=>{await vault.deleteMessage(incoming.id)});
assert.equal(vault.messages.length,1);assert.equal(vault.messages[0].id,outgoing.id);assert.equal(vault.contacts.length,1);
await assert.rejects(()=>vault.readMessage(incoming.id));
await act(async()=>{duplicate=await vault.importMessage(link)});
assert.ok(!duplicate.duplicate);assert.equal(vault.messages.length,2);
const reimported=vault.messages.find(m=>m.direction==='incoming');
await act(async()=>{text=await vault.readMessage(reimported.id)});assert.equal(text,'Antwort 456');
await act(async()=>{duplicate=await vault.importMessage(link)});assert.ok(duplicate.duplicate);
await act(async()=>{await vault.deleteMessage(reimported.id)});
await act(async()=>{root.unmount()});await mount();await unlock('654321');
assert.equal(vault.messages.length,1);assert.equal(vault.messages[0].id,outgoing.id);
await act(async()=>{text=await vault.readMessage(outgoing.id)});assert.equal(text,'Vertraulich 123');
await act(async()=>{await vault.deleteMessage(outgoing.id)});assert.equal(vault.messages.length,0);
const pendingPacket=sealMessage(peer,peerSecret,'Unread test',new Uint8Array(randomBytes(24)),new Uint8Array(randomBytes(16)),Date.now()).packet;
const pendingLink=messageLink(pendingPacket,'custom','');
await act(async()=>{await vault.importMessage(pendingLink)});
assert.equal(vault.messages[0].status,'pending');
await act(async()=>{await vault.deleteMessage(vault.messages[0].id)});
await act(async()=>{duplicate=await vault.importMessage(pendingLink)});
assert.ok(!duplicate.duplicate);assert.equal(vault.messages.length,1);assert.equal(vault.contacts.length,1);
await act(async()=>{duplicate=await vault.importMessage(pendingLink)});assert.ok(duplicate.duplicate);
await act(async()=>{text=await vault.readMessage(vault.messages[0].id)});assert.equal(text,'Unread test');
// Older v3 records lack receipt metadata: verify duplicates at read, not import.
const legacyMessage=vault.messages[0];delete legacyMessage.packetDigest;delete legacyMessage.sourceMessageID;
await act(async()=>{duplicate=await vault.importMessage(pendingLink)});assert.ok(!duplicate.duplicate);
const legacyDuplicate=vault.messages.find(m=>m.id!==legacyMessage.id);
await assert.rejects(()=>vault.readMessage(legacyDuplicate.id),/bereits übernommen/);
await act(async()=>{await vault.deleteMessage(legacyMessage.id)});
await act(async()=>{text=await vault.readMessage(legacyDuplicate.id)});assert.equal(text,'Unread test');
await act(async()=>{root.unmount()});await mount();await unlock('654321');
await act(async()=>{duplicate=await vault.importMessage(pendingLink)});assert.ok(duplicate.duplicate);
await act(async()=>{await vault.clearHistory()});assert.equal(vault.messages.length,0);assert.equal(vault.contacts.length,1);
await act(async()=>{await auth.resetEverything()});assert.equal(secure.size,0);assert.equal(disk.size,1);assert.equal(disk.get(LANGUAGE_KEY),'de');
assert.ok(root.root.findByType(LockScreen).props.setup);
await act(async()=>{root.unmount()});
// Existing records are not silently adopted or deleted.
disk.set('cryptlink.encrypted-vault.v2','legacy-ciphertext');
await mount();await unlock('123456','123456');
assert.equal(vault.legacyBlocked,${!web});
await act(async()=>{await vault.beginStrictVault()});
assert.equal(disk.get('cryptlink.encrypted-vault.v2'),'legacy-ciphertext');
assert.ok(!vault.error);
await act(async()=>{root.unmount()});
console.log('Provider integration passed: PIN setup/relock/change/reset, key exchange, encrypted send/import/reread, duplicates, deletion and preserved legacy archive. Device APIs were mocked; not native acceptance.');
`;
try {
  await writeFile(resolve(temp, 'mocks.mjs'), mocks);
  const result = await build({
    stdin: { contents: entry, loader: 'tsx', resolveDir: resolve('artifacts/cryptlink'), sourcefile: 'provider-test.tsx' },
    bundle: true, platform: 'node', format: 'esm', write: false,
    plugins: [{ name: 'device-mocks', setup(b) {
      b.onResolve({ filter: /^(react|react-test-renderer)$/ }, args => ({path:require.resolve(args.path),external:true}));
      b.onResolve({ filter: /^(@\/components\/LockScreen|react-native|expo|expo-crypto|expo-secure-store|expo-local-authentication|expo-constants|@react-native-async-storage\/async-storage|test-mocks)$/ }, args => ({path:args.path,namespace:'mock'}));
      b.onLoad({filter:/.*/,namespace:'mock'}, args => ({contents:
        'export * from '+JSON.stringify(resolve(temp,'mocks.mjs'))+';'+
        (args.path==='expo-constants' ? 'export {constants as default} from '+JSON.stringify(resolve(temp,'mocks.mjs'))+';' :
        args.path.includes('async-storage') ? 'export {storage as default} from '+JSON.stringify(resolve(temp,'mocks.mjs'))+';' : ''),loader:'js',resolveDir:temp}));
      b.onResolve({filter:/^@\//},args=>({path:resolve('artifacts/cryptlink',args.path.slice(2)+ (args.path.includes('Provider')?'.tsx':'.ts'))}));
    }}],
  });
  await writeFile(resolve(temp,'test.mjs'),result.outputFiles[0].contents);
  await import(resolve(temp,'test.mjs'));
} finally { await rm(temp, { recursive: true, force: true }); }
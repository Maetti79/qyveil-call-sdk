import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const root = new URL('../', import.meta.url);
const dir = await mkdtemp(path.join(tmpdir(), 'qyveil-file-exposure-'));
try {
  // Execute the very same policy used by the UIKit preview, without claiming a
  // UIKit/Apple SDK run. Missing view, background, close and restart reset time.
  const policy = await readFile(new URL('modules/cryptlink-guard/ios/QyveilFileExposure.swift', root), 'utf8');
  const swift = policy + `
var p = QyveilFileExposure()
assert(!p.sample(visible: false, now: 0))
assert(!p.sample(visible: true, now: 1))
assert(!p.sample(visible: true, now: 1.99))
assert(!p.sample(visible: false, now: 2)) // lock/failed presentation
assert(!p.sample(visible: true, now: 3))
assert(!p.sample(visible: true, now: 3.99))
p = QyveilFileExposure() // close, process restart, reopen
assert(!p.sample(visible: true, now: 9))
assert(!p.sample(visible: true, now: 9.99))
assert(p.sample(visible: true, now: 10))
assert(!p.sample(visible: true, now: 11)) // ack exactly once
var invalid = QyveilFileExposure()
assert(!invalid.sample(visible: true, now: 4))
assert(!invalid.sample(visible: true, now: 3)) // backwards clock
assert(!invalid.sample(visible: true, now: .nan))
assert(!invalid.sample(visible: true, now: 9))
assert(invalid.sample(visible: true, now: 10))
print("PASS production Swift file exposure policy: successful display only, early close/lock/restart, invalid clock, single acknowledgement")
`;
  const input = path.join(dir, 'main.swift'); await writeFile(input, swift);
  const result = spawnSync(process.env.SWIFTC_BIN ?? '/nix/store/vfh0ykchqadjb9kdnlmppp0rc3r1b2a9-swift-5.8/bin/swiftc',
    ['-frontend', '-interpret', input], {encoding:'utf8',timeout:120000});
  assert.equal(result.status, 0, result.stderr); console.log(result.stdout.trim());

  // Real attachment loader/crypto; replace disk only. Failure must not write a
  // plaintext fallback or acknowledge anything. A restored cipher is retryable.
  const store = globalThis.__fileSidecar = { cipher: null, saved: [], failWrite: false };
  const bundle = await build({stdin:{contents:`export * from './lib/file-attachments/message'; export * from './lib/file-attachments/crypto';`,
    resolveDir:root.pathname,loader:'ts'}, bundle:true,write:false,format:'esm',platform:'node',
    plugins:[{name:'encrypted-storage-boundary',setup(b){
      b.onResolve({filter:/image-attachments\/store|expo-crypto$/}, a=>({path:a.path,namespace:'fixture'}));
      b.onLoad({filter:/.*/,namespace:'fixture'}, a=>({contents:a.path==='expo-crypto'
        ? 'export const getRandomBytes=()=>{throw Error("unused")}'
        : `const s=globalThis.__fileSidecar;
           export const imageBytes=async()=>{if(!s.cipher)throw Error('missing sidecar');return s.cipher.slice()};
           export const putImage=async(c,m,d,bytes)=>{if(s.failWrite)throw Error('storage failure');s.saved.push(bytes.slice())};`}));
    }}]});
  const helpers = await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
  const binding={connection:'a'.repeat(32),message:'b'.repeat(32),sender:'c'.repeat(96),recipient:'d'.repeat(96)};
  const plain=new TextEncoder().encode('private file fixture');
  const sealed=helpers.encryptFile(plain,'fixture.txt',binding,n=>new Uint8Array(randomBytes(n)));
  const text='QYVEIL_IMAGE_V1\n'+JSON.stringify(sealed.manifest);
  const payload={...binding,id:binding.message};
  await assert.rejects(helpers.readFileMessage(text,payload),/missing sidecar/);
  assert.equal(store.saved.length,0);
  store.cipher=sealed.ciphertext.slice(); store.cipher[0]^=1;
  await assert.rejects(helpers.readFileMessage(text,payload),/Corrupted file/);
  assert.equal(store.saved.length,0);
  store.cipher=sealed.ciphertext.slice(); store.failWrite=true;
  await assert.rejects(helpers.readFileMessage(text,payload),/storage failure/);
  assert.equal(store.saved.length,0);
  store.failWrite=false;
  const opened=await helpers.readFileMessage(text,payload);
  assert.equal(Buffer.from(opened.base64,'base64').toString(), 'private file fixture');
  assert.deepEqual(store.saved,[sealed.ciphertext], 'only encrypted attachment bytes may be persisted');

  // Wiring tripwires complement executed policy/core/UI tests, not Apple proof.
  const native=await readFile(new URL('modules/cryptlink-guard/ios/CryptLinkPrivacyView.swift',root),'utf8');
  assert.match(native,/func openFile[\s\S]*preview\.onQualified[\s\S]*qualifyMedia/);
  assert.match(native,/func conceal\(\)[\s\S]*filePreview\?\.revoke/);
  assert.match(native,/QyveilCompleteMedia[\s\S]*result\["consumed"\][\s\S]*onMediaConsumed/);
  assert.match(native,/guard !restrictedMedia, deadline != nil/);
  const preview=await readFile(new URL('modules/cryptlink-guard/ios/QyveilFilePreview.swift',root),'utf8');
  assert.match(preview,/override func viewDidAppear[\s\S]*exposure\.sample/);
  assert.match(preview,/foregroundActive/);
  assert.doesNotMatch(preview,/FileManager|write\(to:|UIActivityViewController|QLPreview/);
  // Execute the browser content preview too. Only DOM visibility and time are
  // replaced; opening, rendering text/hex, timer reset and unmount are real.
  const require = createRequire(import.meta.url);
  const React = require('react'), { act, create } = require('react-test-renderer');
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const state = globalThis.__filePreview = { visible: false, now: 0 };
  const outfile = path.join(dir, 'preview.cjs');
  await build({entryPoints:[new URL('components/BrowserFilePreview.tsx',root).pathname],
    bundle:true,platform:'node',format:'cjs',outfile,
    plugins:[{name:'preview-platform',setup(b){
      b.onResolve({filter:/^react$/},()=>({path:require.resolve('react'),external:true}));
      b.onResolve({filter:/^\.\/ui$|^@\/lib\/media-viewing$/},a=>({path:a.path,namespace:'fixture'}));
      b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:a.path==='./ui'
        ? "export const Action='Action';"
        : "export const imageFullyVisible=()=>globalThis.__filePreview.visible;"}));
    }}]});
  const { BrowserFilePreview } = require(outfile);
  const original = { performance: globalThis.performance, setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval };
  const timers = new Map(); let next = 0, tree, acks = 0;
  globalThis.performance = new Proxy(original.performance, {get(target,key) {
    if(key === 'now')return ()=>state.now;
    const value = Reflect.get(target,key,target);
    return typeof value === 'function' ? value.bind(target) : value;
  }});
  globalThis.setInterval = fn => { timers.set(++next,fn); return next; };
  globalThis.clearInterval = id => timers.delete(id);
  const tick = async (time, visible) => { state.now=time; state.visible=visible;
    await act(async()=>{for(const fn of [...timers.values()])fn();}); };
  try {
    await act(async()=>{tree=create(React.createElement(BrowserFilePreview,{
      data:Buffer.from('private file fixture').toString('base64'),english:true,onQualified:()=>acks++,onClose(){},
    }));});
    assert.equal(tree.root.findAllByType('pre').length,0, 'card/open button is not content exposure');
    await act(async()=>tree.root.findByProps({testID:'file-preview-open'}).props.onPress());
    assert.equal(tree.root.findByType('pre').props.children,'private file fixture');
    await tick(0,true); await tick(999,true); assert.equal(acks,0);
    await tick(1000,false); await tick(2000,true); await tick(2999,true); assert.equal(acks,0);
    await act(async()=>tree.unmount()); tree=null;
    assert.equal(timers.size,0,'close/restart must discard viewing progress');
    await act(async()=>{tree=create(React.createElement(BrowserFilePreview,{
      data:'/wA=',english:true,onQualified:()=>acks++,onClose(){},
    }));});
    await act(async()=>tree.root.findByProps({testID:'file-preview-open'}).props.onPress());
    assert.equal(tree.root.findByType('pre').props.children,'ff 00','binary formats have a literal hex preview');
    await tick(3000,true); await tick(3999,true); assert.equal(acks,0);
    await tick(4000,true); assert.equal(acks,1);
    await tick(5000,true); assert.equal(acks,1);
  } finally {
    if(tree)await act(async()=>tree.unmount());
    Object.assign(globalThis,original); delete globalThis.__filePreview;
  }
  console.log('PASS real file sidecar failures/retry and ciphertext-only writes; native preview/ack/export wiring. Host checks, not UIKit or iPhone evidence.');
} finally { delete globalThis.__fileSidecar; await rm(dir,{recursive:true,force:true}); }

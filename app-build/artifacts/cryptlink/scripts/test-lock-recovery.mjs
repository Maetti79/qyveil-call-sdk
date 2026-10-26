// Executes the actual provider with a deterministic hook harness and mock native
// boundary. Does NOT assert actual Apple Keychain or Swift behavior.
import { build } from 'esbuild';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const bundled = await build({
  entryPoints: [new URL('../providers/AppLockProvider.tsx', import.meta.url).pathname],
  bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'transform',
  tsconfigRaw: { compilerOptions: { jsx: 'react' } },
  plugins: [{ name: 'boundary', setup(b) {
    b.onResolve({ filter: /^(react$|react-native$|expo-crypto$|@noble\/|@react-native-|@\/)/ }, a => ({ path: a.path, namespace: 'mock' }));
    b.onLoad({ filter: /.*/, namespace: 'mock' }, a => {
      const p = a.path;
      let contents;
      if (p === 'react') contents = `
        export const createContext=()=>({Provider:'provider'}),useContext=()=>null;
        export const useState=v=>{const i=H.i++; if(!(i in H.states))H.states[i]=v;return [H.states[i],v=>{H.states[i]=v}];};
        export const useRef=v=>{const i=H.i++;return H.refs[i]??=( {current:v} );};
        export const useEffect=f=>{if(H.mount)H.effects.push(f);};
        export default {createElement:(type,props,...children)=>({type,props:{...props,children}})};
      `;
      else if (p === 'react-native') contents = `export const Platform={OS:'ios'}, AppState={currentState:'active',addEventListener:()=>({remove(){}})};`;
      else if (p.endsWith('/LanguageProvider')) contents = `export const useLanguage=()=>({language:'de'});`;
      else if (p.endsWith('/app-privacy')) contents = `export const appPrivacy=null;`;
      else if (p.endsWith('/panic-pin')) contents = `
        export const panicSupported=!!H.panicSupport,panicEnabled=async()=>!!H.enabled;
        export const configurePanicPin=async(normal,next,guard)=>{guard();H.events.push('configure');H.enabled=next!==null;};
        export const nativePanicLogin=async pin=>{
          if(pin!=='12345678'&&pin!=='87654321')throw Error('PIN_REJECTED');
          if(pin==='87654321')H.pending=true;
          H.grant=true;H.events.push('login');return !!H.pending;
        };
        export const webPanicLogin=async()=>false,webPanicPending=async()=>false;
        export const finishPanicCleanup=async(en,guard)=>{
          H.events.push('cleanup');if(H.failCleanup)throw Error('interrupted cleanup');
          if(H.interrupt)H.lock();guard();H.pending=false;
        };
        export const assertDifferentPanicPin=async pin=>{if(pin==='87654321')throw Error('collision');};
      `;
      else if (p.endsWith('/key-storage')) contents = `export const getItemAsync=async k=>H.data[k]??null,setItemAsync=async(k,v)=>{if(H.writeFailure)throw Error('write failed');H.events.push('write:'+k);H.data[k]=v};`;
      else if (p === 'expo-crypto') contents = `export const getRandomBytesAsync=async n=>new Uint8Array(n).fill(1);`;
      else if (p.startsWith('@noble/')) contents = `export const bytesToHex=()=> '01'.repeat(32);`;
      else if (p.startsWith('@react-native-')) contents = `export default {getItem:async()=>null};`;
      else if (p.endsWith('/device-storage')) contents = `export const KEY='key',STORE='store',LOCK='lock',PEPPER='pepper',secureOptions={},eraseDeviceData=async()=>{throw Object.assign(Error('cancelled'),{code:'ERASE_CANCELLED'});};`;
      else if (p.endsWith('/app-lock')) contents = `export const parseLockConfig=JSON.parse,validAppPin=p=>/^\\d{8}$/.test(p),validUnlockPin=validAppPin,pinVerifier=async()=> 'hash',equalVerifier=(a,b)=>a===b,nextFailure=v=>v;`;
      else if (p.endsWith('/pin-storage')) contents = `
        export const lockPinStorage=async()=>{H.events.push('lock');H.grant=false;if(H.lockFailure)throw Error('lock failed');};
        export const pinStorageProtected=async()=>{H.events.push('protected');return true;};
        export const unlockPinStorage=async p=>{H.events.push('proof');if(p!=='12345678')throw Error('PIN_REJECTED');H.grant=true;};
        export const unlockExistingPinStorage=unlockPinStorage;
        export const changePinStorage=async()=>{};
      `;
      else if (p.endsWith('/reading')) contents = `export const hideRead=()=>{};`;
      else if (p.endsWith('/LockScreen')) contents = `export const LockScreen='lockscreen';`;
      else throw Error('Unexpected mock '+p);
      return { contents };
    });
  }}],
});
async function scenario(data, lockFailure=false) {
  const H={i:0,states:[],refs:[],effects:[],mount:true,data:{...data},events:[],grant:true,lockFailure};
  const ctx={H,module:{exports:{}},console};
  vm.runInNewContext(bundled.outputFiles[0].text,ctx);
  const render=()=>{H.i=0;return ctx.module.exports.AppLockProvider({children:'content'});};
  render(); H.mount=false;
  const cleanups=H.effects.map(f=>f());
  await new Promise(r=>setImmediate(r));
  let screen=render().props.children[0];
  assert.equal(H.grant,false);
  assert.equal(H.events[0],'lock');
  if(lockFailure) {
    assert.match(screen.props.storageError,/lock failed/);
    assert.ok(!H.events.includes('protected'));
    return;
  }
  assert.equal(screen.props.setup,false);
  assert.equal(screen.props.storageError,null);
  await assert.rejects(screen.props.unlock('00000000',''),/PIN_REJECTED/);
  assert.ok(!H.events.some(e=>e.startsWith('write:')));
  screen=render().props.children[0];
  await assert.rejects(screen.props.reset(),/cancelled/);
  screen=render().props.children[0];
  assert.equal(screen.props.storageError,null);
  H.writeFailure=true;
  await assert.rejects(screen.props.unlock('12345678',''),/write failed/);
  assert.equal(H.grant,false);
  H.writeFailure=false;
  screen=render().props.children[0];
  await screen.props.unlock('12345678','');
  assert.equal(render().props.children[0],'content');
  assert.ok(H.events.indexOf('proof') < H.events.findIndex(e=>e.startsWith('write:')));
  assert.equal(JSON.parse(H.data.lock).failures,0);
  const n=H.events.filter(e=>e==='lock').length;
  cleanups.forEach(f=>f?.());
  assert.equal(H.grant,false);
  assert.equal(H.events.filter(e=>e==='lock').length,n+1);
}
await scenario({});
await scenario({lock:'{broken'});
await scenario({lock:JSON.stringify({v:1,verifier:'stale',blockedUntil:9e15}),pepper:'stale'});
await scenario({},true);
console.log('PASS: actual provider startup/cleanup revocation, lock failure, missing/corrupt/stale metadata, wrong-PIN no writes, native proof before repair.');

async function panicScenario(failCleanup=false,interrupt=false){
  const H={i:0,states:[],refs:[],effects:[],mount:true,data:{},events:[],grant:false,
    panicSupport:true,enabled:true,failCleanup,interrupt};
  const ctx={H,module:{exports:{}},console};
  vm.runInNewContext(bundled.outputFiles[0].text,ctx);
  const render=()=>{H.i=0;return ctx.module.exports.AppLockProvider({children:'content'});};
  render();H.mount=false;H.effects.map(f=>f());
  await new Promise(resolve=>setImmediate(resolve));
  let tree=render();H.lock=tree.props.value.lock;
  await assert.rejects(tree.props.children[0].props.unlock('00000000',''));
  assert.ok(!H.events.includes('cleanup'),'a wrong PIN cannot delete data');
  tree=render();
  if(failCleanup||interrupt){
    await assert.rejects(tree.props.children[0].props.unlock('87654321',''));
    assert.notEqual(render().props.children[0],'content','cleanup must complete before showing contacts');
    assert.equal(H.pending,true,'interrupted cleanup remains pending');
    H.failCleanup=false;H.interrupt=false;
    await render().props.children[0].props.unlock('12345678','');
  }else await tree.props.children[0].props.unlock('87654321','');
  assert.equal(render().props.children[0],'content');
  assert.equal(H.pending,false);
  assert.ok(H.events.includes('cleanup'));
  H.lock();const count=H.events.filter(e=>e==='cleanup').length;
  await render().props.children[0].props.unlock('12345678','');
  assert.equal(render().props.children[0],'content','normal PIN remains usable');
  assert.equal(H.events.filter(e=>e==='cleanup').length,count,'normal login does not clear new messages');
  const configured=H.events.filter(e=>e==='configure').length;
  await assert.rejects(render().props.value.setPanicPin('87654321','11223344'));
  assert.equal(H.events.filter(e=>e==='configure').length,configured,'Panic PIN cannot authorize settings changes');
}
await panicScenario();await panicScenario(true);await panicScenario(false,true);
console.log('PASS: Panic login gate, wrong-PIN non-destruction, fail-closed/resumable cleanup, normal-PIN preservation and normal-only settings proof. Native boundary mocked.');

import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
const root = new URL('../',import.meta.url);
for(const scenario of ['web','missing','older-build','ready','capturing']) {
  const calls=[];
  globalThis.__appPrivacyTest={
    platform:scenario==='web'?'web':'ios',
    native:scenario==='missing'?null:scenario==='older-build'?{}:{
      appProtectionState:async()=>scenario==='capturing',
      addListener:()=>({remove(){}}),
    },calls,
  };
  const mocks={
    'react-native':`export const Platform={OS:globalThis.__appPrivacyTest.platform};`,
    expo:`export const requireOptionalNativeModule=name=>{globalThis.__appPrivacyTest.calls.push(name);return globalThis.__appPrivacyTest.native;};`,
  };
  const result=await build({
    stdin:{contents:`export {appPrivacy} from './lib/app-privacy';`,resolveDir:root.pathname},
    bundle:true,write:false,platform:'node',format:'esm',
    banner:{js:`//${scenario}`},
    plugins:[{name:'display-only',setup(b){
      b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'mock'}:undefined);
      b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'js'}));
    }}],
  });
  const api=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
  if(['web','missing','older-build'].includes(scenario)) assert.equal(api.appPrivacy,null);
  else assert.equal(await api.appPrivacy.appProtectionState(),scenario==='capturing');
  assert.deepEqual(calls,scenario==='web'?[]:['CryptLinkPrivacy'],'never activate the legacy biometric/key-policy module');
}
delete globalThis.__appPrivacyTest;
const read=p=>readFileSync(new URL(p,root),'utf8');
const swift=read('modules/cryptlink-guard/ios/CryptLinkPrivacyModule.swift');
for(const token of ['OnCreate','PrivacySession.install()','Events("appProtection")','userDidTakeScreenshotNotification',
  'capturedDidChangeNotification','willResignActiveNotification','didBecomeVisibleNotification',
  'PrivacyBrandCover(frame: window.bounds)','onProtection?("capture")','onProtection?("screenshot")',
  'GuardClock.now >= screenshotUntil','cancel(); coverWindows()']) assert.ok(swift.includes(token),token);
assert.match(swift,/reports screenshots AFTER capture/,'do not misrepresent post-screenshot detection as prevention');
assert.doesNotMatch(swift,/GuardCrypto\.|SecureStore|migrat\w*\(/);
const brand=read('modules/cryptlink-guard/ios/PrivacyBrandCover.swift');
for(const token of ['CFBundleIconFiles','title.text = "Qyveil"','accessibilityViewIsModal = true']) assert.ok(brand.includes(token));
const provider=read('providers/AppLockProvider.tsx');
assert.match(provider,/addListener\('appProtection',.*lock\(\)/);
assert.match(provider,/appProtectionState!\(\)/);
console.log('PASS: display-only native capability detection, browser/older-build boundaries, startup/capture/screenshot/lifecycle/branding/PIN source wiring. Source checks do not compile Swift or verify iOS capture behavior.');

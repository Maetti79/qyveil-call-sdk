// Real LinkOut/NearbyTransfer UI, mocked platform/transport. Not an iPhone test.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { messageCardPlatform } from './fixtures/message-card-platform.mjs';
const require = createRequire(import.meta.url);
const React = require('react');
const { create, act } = require('react-test-renderer');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
assert.doesNotMatch(
  await readFile(new URL('../components/RatchetScreen.tsx', import.meta.url), 'utf8'),
  /\bStepRail\b/,
  'the Add / Codes / Messages progress row is removed from every app screen',
);
assert.doesNotMatch(
  await readFile(new URL('../components/RatchetScreen.tsx', import.meta.url), 'utf8'),
  /Message ready to share\.|Nachricht bereit zum Teilen\./,
  'encryption succeeds without the redundant ready-to-share notice in either language',
);
const temp = await mkdtemp(path.join(tmpdir(), 'qyveil-message-qr-ui-'));
const H = { React, focused: true, state: 'active', listeners: new Set(), awake: new Set(), change: null,
  resolve: null, reject: null, payload: null, copied: null, shared: null };
globalThis.__messageQrTest = H;
const timers = new Set();
const originalSet = globalThis.setInterval, originalClear = globalThis.clearInterval;
globalThis.setInterval = fn => { timers.add(fn); return fn; };
globalThis.clearInterval = fn => timers.delete(fn);
const importTimers = new Set();
const markerTimers = new Set();
const timeoutSet = globalThis.setTimeout, timeoutClear = globalThis.clearTimeout;
globalThis.setTimeout = (fn, ms, ...args) => {
  if (ms === 1300) { markerTimers.add(fn); return fn; }
  if (ms !== 350) return timeoutSet(fn, ms, ...args);
  importTimers.add(fn); return fn;
};
globalThis.clearTimeout = id => { if (typeof id === 'function') { importTimers.delete(id); markerTimers.delete(id); } else timeoutClear(id); };
let tree;
try {
  const output = path.join(temp, 'ui.cjs');
  const stubs = {
    'react-native': messageCardPlatform + `
      export const Keyboard={dismiss:()=>{}};
      export const Modal=p=>p.visible?h.React.createElement('Modal',p,p.children):null;
      export const Platform={get OS(){return h.os??'ios'},select:o=>o.ios??o.default},StyleSheet={create:x=>x};
      export const useWindowDimensions=()=>({fontScale:1});
      export const Share={dismissedAction:'dismissed',sharedAction:'shared',share:async x=>{h.shared=x.message;return{action:'shared'}}};
      export const AppState={get currentState(){return h.state},addEventListener:(e,fn)=>{h.listeners.add(fn);return{remove:()=>h.listeners.delete(fn)}}};`,
    'expo-router': `export const useFocusEffect=fn=>h.React.useEffect(()=>h.focused?fn():undefined,[fn,h.focused]);
      export const useLocalSearchParams=()=>h.params||{};
      export const useRouter=()=>({push:()=>{},replace:()=>{},back:()=>{}});`,
    'react-native-reanimated': `export default {View:'AnimatedView'}; export const FadeIn={duration:()=>undefined},FadeInDown=FadeIn;`,
    '@expo/vector-icons': `export const Feather='Feather';`,
    'expo-camera': `export const CameraView='CameraView',useCameraPermissions=()=>[{granted:true},async()=>({granted:true})];`,
    'expo-clipboard': `export const setStringAsync=async v=>{h.copied=v};export const getStringAsync=async()=>h.clipboard||'';`,
    'react-native-qrcode-svg': `export default 'QRCode';`,
    '@/hooks/useColors': `export const useColors=()=>h.palette||{};`,
    '@/lib/transport/background': `export const backgroundStatus=async()=>h.backgroundStatus??null;
      export const setBackgroundEnabled=async enabled=>{if(h.backgroundFail)throw Error('unavailable');h.backgroundEnabled=enabled;};
      export const openBackgroundSettings=async()=>{};
      export const requestPushPermission=async()=>{h.permissionRequests=(h.permissionRequests||0)+1;return h.notificationPermission||'authorized'};
      export const retryBackgroundRegistration=async()=>{};
      export const testPushNotification=async()=>{};
      export const testRemotePushNotification=async()=>{if(h.remoteTestError)throw Error('unavailable');return{providerAccepted:h.remoteTestAccepted!==false,deliveryConfirmed:false}};`,
    '@/lib/transport/service': `export const transportService={
      prepareAutomatic:async()=>{h.automaticPrepared=true},synchronizeAutomatic:async()=>{},
      noteRegistration:ready=>{h.registrationReady=ready},
      start:()=>()=>{},subscribe:()=>()=>{},send:async(id,message)=>{h.pushSent={id,message}},view:async()=>{throw Error('Native module unavailable in UI mock');}
    };`,
    '@/components/ui': `export const AppText='AppText',Action='Action',Card='Card',Notice='Notice',Screen='Screen',layout={row:{},input:{}};`,
    '@/components/LocalizedTextInput': `export const TextInput='TextInput';`,
    '@/hooks/usePairingAwake': `export function usePairingAwake(enabled){const id=h.React.useId();
      h.React.useEffect(()=>{if(enabled)h.awake.add(id);return()=>h.awake.delete(id)},[enabled,id]);return false}`,
    '@/lib/nearby': `export const nearbyPairingAvailable=true;export const nearby={
      addListener:(e,fn)=>{h.change=fn;return{remove:()=>{if(h.change===fn)h.change=null}}},
      start:async()=> 'Qyveil-LOCAL',startPairing:async()=> 'Qyveil-PAIR',stop:async()=>{},
      send:(id,packet)=>{h.payload=packet;return new Promise((resolve,reject)=>{h.resolve=resolve;h.reject=reject})}
    };`,
    '@/lib/pairing-frames': `export const pairingFrames=v=>[v],messageFrames=v=>[v+'-frame1',v+'-frame2'];
      export class PairingCollector{received=0;total=2;seen=new Set();reset(){this.received=0;this.seen.clear()}
        accept(v){if(this.seen.has(v))return null;this.seen.add(v);this.received++;return this.received<2?null:h.scannedLink}}`,
    '@/lib/ratchet-lab': `export const MAX_LAB_LINK=32768,unpackLabInput=x=>x.startsWith('cryptlink:')?new URL(x).searchParams.get('packet'):x;
      export const labAvailable=true,ratchetAvailable=true,messageOptionsAvailable=true;
      export const labLink=(x,production=false)=>'cryptlink://'+(production?'message?packet=':'ratchet-lab?test=')+encodeURIComponent(x),
        labRequest=v=>h.engine(v),eraseRatchetLab=()=>h.engine({operation:'Erase'});`,
    '@/components/KeyboardAwareScrollViewCompat': `export const KeyboardAwareScrollViewCompat='ScrollView';`,
    'react-native-keyboard-controller': `export const KeyboardAvoidingView='KeyboardAvoidingView';
      export const useKeyboardState=selector=>selector({isVisible:!!h.keyboardVisible});`,
    'react-native-safe-area-context': `export const useSafeAreaInsets=()=>({top:0,bottom:34,left:0,right:0});`,
    '@/components/LabReader': `export const LabReader=p=>h.React.createElement('LabReader',p,typeof p.actions==='function'?p.actions(h.React.createElement('Info',{testID:'message-reader-info'})):p.actions);`,
    '@/providers/LanguageProvider': `export const useLanguage=()=>({language:h.language||'en'});`,
    '@/lib/security-profile': `const rules={remote:false,captureException:false,media:true,calls:true,audioEncoding:true,messageQr:true};
      export const useSecurityProfile=()=>({profile:'secure',ready:true,busy:false,rules});
      export const securityProfiles={rules:()=>rules};`,
    '@/providers/VaultProvider': `export const useVault=()=>({settings:{readSeconds:15,transfers:h.transfers},
      saveSettings:async patch=>{if(h.failSettings)throw Error('storage');h.savedSettings=patch;h.transfers=patch.transfers??h.transfers}});`,
    '@/providers/AppLockProvider': `export const useAppLock=()=>({unlocked:h.unlocked!==false,lock:()=>{h.unlocked=false}});`,
    '@/lib/audio/device': `export const audioAvailable=true,audioProfilesAvailable=true;export const audioDevice=fn=>{h.audioEvent=fn;return{
      prepare:async(profile=0)=>{h.audioProfile=profile;return profile===0?512:256},
      info:()=>({capacity:h.audioProfile===0?512:256,samples:h.audioProfile===2?101888:56832,low:600,high:[10000,6000,4000][h.audioProfile||0]}),
      play:async frames=>{h.audioFrames=frames;fn({kind:'playing'})},
      listen:async()=>{h.listens=(h.listens||0)+1},stop:async()=>{h.audioStops=(h.audioStops||0)+1}}};`,
    '@/lib/browser-ratchet': `export const browserFailureReason=()=>undefined;`,
    '@/lib/reading': `export const hideRead=()=>{h.readHides=(h.readHides||0)+1};`,
    '@/lib/qr-pairing': `export const acceptScannedPairing=async()=>{throw Error('not a pairing test')};`,
    'expo-crypto': `export const randomUUID=()=>String(++h.operationId);`,
    // These features are not exercised by the transport UI suite. Fail loudly
    // if a test starts using them, instead of traversing Expo/RTC native code.
    '@/lib/live-calls/controller': `export const liveCalls={available:()=>false,
      choose:()=>{throw Error('calls outside transport fixture')}};`,
    '@/lib/image-attachments/picker': `export const pickImage=async()=>{
      if(!h.nextImage)throw Error('image picker outside transport fixture');
      return h.nextImage;};`,
    '@/lib/file-attachments/picker': `export const pickFile=async()=>{throw Error('file picker outside transport fixture')};`,
    '@/lib/image-attachments/message': `export const prepareImage=async()=>{throw Error('image preparation outside transport fixture')};`,
    '@/lib/file-attachments/message': `export const prepareFile=async()=>{throw Error('file preparation outside transport fixture')};`,
    '@/lib/image-attachments/store': `export const imageTransferPacket=async(_contact,_message,packet)=>packet;`,
    '@/lib/voice-messages/recording': `export const voiceAvailable=()=>false;
      export const discardVoiceRecording=async()=>{},stopVoicePreview=async()=>{};
      const unavailable=async()=>{throw Error('voice recording outside transport fixture')};
      export const previewVoiceRecording=unavailable,startVoiceRecording=unavailable,
        stopVoiceRecording=unavailable,voiceRecordingStatus=unavailable;`,
    'expo-location': `const unavailable=async()=>{throw Error('location outside transport fixture')};
      export const requestForegroundPermissionsAsync=unavailable,getCurrentPositionAsync=unavailable,
        Accuracy={Balanced:3};`,
  };
  stubs['./ui'] = stubs['@/components/ui'];
  stubs['react-native'] = stubs['react-native'].replace(
    "openURL:async()=>{}", "openURL:async url=>{h.openedURL=url}");
  await build({
    stdin: { contents: `export * from ${JSON.stringify(new URL('../components/pairing/kit.tsx', import.meta.url).pathname)};
      export {RatchetScreen} from ${JSON.stringify(new URL('../components/RatchetScreen.tsx', import.meta.url).pathname)};
      export {TransferSettings} from ${JSON.stringify(new URL('../components/TransferSettings.tsx', import.meta.url).pathname)};
      export {PushMessageAction} from ${JSON.stringify(new URL('../components/PushTransportPanel.tsx', import.meta.url).pathname)};
      export {BackgroundTransportSettings} from ${JSON.stringify(new URL('../components/BackgroundTransportSettings.tsx', import.meta.url).pathname)};
      export {AudioTransfer} from ${JSON.stringify(new URL('../components/AudioTransfer.tsx', import.meta.url).pathname)};
      export {audioFrames} from ${JSON.stringify(new URL('../lib/audio/framing.ts', import.meta.url).pathname)};
      export {transferPreferences} from ${JSON.stringify(new URL('../lib/transfer-preferences.ts', import.meta.url).pathname)};
      export {NearbyPairingWizard} from ${JSON.stringify(new URL('../components/NearbyPairingWizard.tsx', import.meta.url).pathname)};
      export {default as appColors} from ${JSON.stringify(new URL('../constants/colors.ts', import.meta.url).pathname)};
      export {qrDetectionRect} from ${JSON.stringify(new URL('../lib/qr-detection.ts', import.meta.url).pathname)};
      export {useReaderVisibility} from ${JSON.stringify(new URL('../hooks/useReaderVisibility.ts', import.meta.url).pathname)};`,
      resolveDir: process.cwd(), loader: 'tsx' },
    outfile: output, bundle: true, platform: 'node', format: 'cjs',
    plugins: [{ name: 'platform-boundaries', setup(b) {
      b.onResolve({ filter: /^react$/ }, () => ({ path: require.resolve('react'), external: true }));
      b.onResolve({ filter: /.*/ }, a => Object.hasOwn(stubs, a.path) ? { path: a.path, namespace: 'stub' } : undefined);
      b.onLoad({ filter: /.*/, namespace: 'stub' }, a => ({ contents: 'const h=globalThis.__messageQrTest;' + stubs[a.path] }));
    }}],
  });
  const { LinkOut, LinkIn, RatchetScreen, NearbyPairingWizard, PairScanner, appColors, shortLink, useReaderVisibility, qrDetectionRect, TransferSettings, BackgroundTransportSettings, PushMessageAction, transferPreferences, AudioTransfer, audioFrames } = require(output);
  H.palette=appColors.light;
  const luminance=hex=>{
    const rgb=hex.slice(1).match(/../g).map(v=>parseInt(v,16)/255)
      .map(v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4);
    return rgb[0]*0.2126+rgb[1]*0.7152+rgb[2]*0.0722;
  };
  for(const [text,bg] of [
    [H.palette.receiveForeground,H.palette.receive],
    [H.palette.foreground,H.palette.receiveSurface],
    [H.palette.receive,H.palette.receiveSecondary],
    [H.palette.receiveMuted,H.palette.receiveSurface],
  ]){
    const a=luminance(text),b=luminance(bg);
    assert.ok((Math.max(a,b)+0.05)/(Math.min(a,b)+0.05)>=4.5,'blue receive text must retain readable contrast');
  }
  assert.equal(H.palette.primary,'#5BFF45','outgoing green is unchanged');
  assert.deepEqual(qrDetectionRect({cornerPoints:[{x:100,y:120},{x:100,y:20},{x:10,y:120},{x:10,y:20}]},300,260),
    {x:10,y:20,width:90,height:100},'iOS point ordering must not change marker extents');
  assert.deepEqual(qrDetectionRect({bounds:{origin:{x:-10,y:5},size:{width:40,height:400}}},300,260),
    {x:0,y:5,width:30,height:255},'geometry is clipped to the actual preview');
  assert.equal(qrDetectionRect({bounds:{origin:{x:400,y:10},size:{width:40,height:40}}},300,260),null);
  assert.equal(qrDetectionRect({cornerPoints:[{x:NaN,y:0}]},300,260),null);
  assert.equal(qrDetectionRect({data:'QR with no geometry'},300,260),null,'never fabricate a location');
  let link = 'cryptlink://message?packet=' + 'test-A'.repeat(200);
  const render = async () => act(async () => {
    const element = React.createElement(LinkOut, { link, t: (_de, en) => en, browser: false, testID: 'out' });
    if (tree) tree.update(element); else tree = create(element);
  });
  const find = id => tree.root.findAll(n => typeof n.type === 'string' && n.props.testID === id)[0];
  const tap = async id => {
    const node = find(id); assert.ok(node, `missing ${id}`);
    assert.notEqual(node.props.disabled, true, `${id} is disabled`);
    await act(async () => node.props.onPress());
  };
  const qrCount = () => tree.root.findAllByType('QRCode').length;
  const emit = async state => act(async () => { H.state = state; for (const fn of [...H.listeners]) fn(state); });
  const openNearby = async () => {
    await tap('out-nearby');
    await act(async () => H.change({kind: 'peers', peers: [{ id: 'peer', name: 'Qyveil-REMOTE' }]}));
  };
  await render();
  const full = 'cryptlink://message?packet=' + 'abcdef0123456789'.repeat(100);
  assert.ok(shortLink(full).length < 45); assert.ok(shortLink(full).includes(' … '));
  assert.ok(shortLink(full).startsWith(full.slice(0, 22))); assert.ok(shortLink(full).endsWith(full.slice(-10)));
  assert.equal(qrCount(), 0, 'creating a message must not open QR');
  assert.equal(H.awake.size, 0);
  await tap('out-copy'); await tap('out-share');
  assert.equal(H.copied, link); assert.equal(H.shared, link);
  assert.equal(qrCount(), 0, 'other carriers must not open QR');
  await tap('out-qr-toggle');
  assert.equal(qrCount(), 1); assert.equal(timers.size, 1); assert.equal(H.awake.size, 1);
  assert.equal(find('out-qr-toggle').props.accessibilityLabel, 'Close QR code');
  await tap('out-qr-toggle');
  assert.equal(qrCount(), 0); assert.equal(timers.size, 0); assert.equal(H.awake.size, 0);
  await tap('out-qr-toggle');
  link = 'cryptlink://message?packet=test-B'; await render();
  assert.equal(qrCount(), 0, 'a new outgoing packet requires a new QR choice');
  await tap('out-qr-toggle'); await emit('background'); await emit('active');
  assert.equal(qrCount(), 0, 'backgrounded QR must not reopen itself');
  await tap('out-qr-toggle');
  H.focused = false; await render();
  assert.equal(qrCount(), 0, 'leaving the screen closes QR');
  H.focused = true; await render();
  assert.equal(qrCount(), 0);
  await tap('out-qr-toggle'); await openNearby(); await tap('out-nearby-peer-peer');
  assert.equal(H.payload, link, 'nearby must use the identical encrypted link');
  await act(async () => H.reject(Error('transport failure')));
  assert.equal(qrCount(), 1, 'a failed transfer must not count as delivered');
  await tap('out-nearby-cancel');
  await openNearby(); await tap('out-nearby-peer-peer');
  await act(async () => H.resolve());
  assert.equal(qrCount(), 0, 'confirmed nearby receipt closes an open QR');
  assert.equal(timers.size, 0, 'closed multi-QR must stop animation');
  assert.equal(tree.root.findAllByType('Modal').length, 1, 'receipt remains visible until explicitly closed');
  await tap('out-nearby-cancel');
  assert.equal(H.awake.size, 0);
  await tap('out-qr-toggle'); await openNearby(); await tap('out-nearby-peer-peer');
  await tap('out-nearby-cancel');
  await act(async () => H.resolve());
  assert.equal(qrCount(), 1, 'a late result from a cancelled session must not change QR choice');
  await act(async () => tree.unmount()); tree = null;
  assert.equal(timers.size, 0); assert.equal(H.listeners.size, 0); assert.equal(H.awake.size, 0);
  H.inputs = []; H.disabled = false;
  function Receiver() {
    const [value, setValue] = React.useState('');
    return React.createElement(LinkIn, { value, t: (_de, en) => en, disabled: H.disabled,
      placeholder: 'Message', testID: 'in', onChange: v => { H.inputs.push(v); setValue(v); } });
  }
  await act(async () => { tree = create(React.createElement(Receiver)); });
  H.clipboard = 'packet-from-clipboard';
  await tap('in-paste');
  assert.deepEqual(H.inputs, [H.clipboard], 'paste immediately reaches the import input');
  await tap('in-clear'); H.inputs = []; H.scannedLink = 'assembled-message-packet';
  await tap('in-scan');
  const camera = tree.root.findByType('CameraView');
  await act(async () => camera.props.onLayout({nativeEvent:{layout:{width:300,height:260}}}));
  const scanned = camera.props.onBarcodeScanned;
  const geometry = {cornerPoints:[{x:20,y:30},{x:120,y:30},{x:120,y:130},{x:20,y:130}]};
  await act(async () => scanned({data:'first-frame',...geometry}));
  assert.ok(find('in-detected'),'real detection shows corner marker');
  const expiredMarker = [...markerTimers][0];
  await act(async () => scanned({data:'first-frame',bounds:{origin:{x:50,y:40},size:{width:80,height:80}}}));
  assert.equal(find('in-detected').props.children[0].props.style.left,50,'already-scanned frame still updates marker geometry');
  await act(async () => expiredMarker());
  assert.ok(find('in-detected'),'stale expiry cannot clear refreshed marker');
  await act(async () => { const pending=[...markerTimers];markerTimers.clear();pending.forEach(fn=>fn()); });
  assert.equal(find('in-detected'),undefined,'marker expires when detections stop');
  assert.deepEqual(H.inputs, [], 'incomplete QR must not reach import input');
  await act(async () => scanned({data:'second-frame'}));
  assert.deepEqual(H.inputs, [H.scannedLink]);
  await act(async () => scanned({data:'late-frame'}));
  assert.equal(H.inputs.length, 1, 'late scanner callback must not duplicate import');
  await tap('in-clear'); H.inputs = [];
  await tap('in-nearby');
  const received = H.change;
  await act(async () => received({kind:'packet',packet:'nearby-message-packet'}));
  assert.deepEqual(H.inputs, ['nearby-message-packet'], 'nearby reception requires no Use/Open button');
  assert.equal(find('in-nearby-use'), undefined);
  assert.equal(tree.root.findAllByType('Modal').length, 1, 'receipt window stays until Close');
  H.disabled = true;
  await act(async () => tree.update(React.createElement(Receiver)));
  assert.equal(tree.root.findAllByType('Modal').length, 1, 'import busy must not tear down a queued transport receipt');
  await act(async () => received({kind:'packet',packet:'duplicate-receive-event'}));
  assert.equal(H.inputs.length, 1);
  await tap('in-nearby-cancel');
  await act(async () => received({kind:'packet',packet:'late-receive-event'}));
  assert.equal(H.inputs.length, 1);
  await act(async () => tree.unmount()); tree = null;
  assert.equal(H.listeners.size, 0); assert.equal(H.awake.size, 0);
  const visibilityEvents = [];
  let shown = false;
  function VisibilityOwner() { useReaderVisibility(shown,'message-key',v=>visibilityEvents.push(v)); return null; }
  await act(async () => { tree=create(React.createElement(VisibilityOwner)); });
  assert.equal(visibilityEvents.at(-1),false);
  shown=true; await act(async () => tree.update(React.createElement(VisibilityOwner)));
  assert.equal(visibilityEvents.at(-1),true);
  shown=false; await act(async () => tree.update(React.createElement(VisibilityOwner)));
  assert.equal(visibilityEvents.at(-1),false,'hide/expiry must revoke action visibility');
  shown=true; await act(async () => tree.update(React.createElement(VisibilityOwner)));
  await act(async () => tree.unmount()); tree=null;
  assert.equal(visibilityEvents.at(-1),false,'viewer unmount must revoke action visibility');
  // Actual parent + transport components, with a deterministic engine boundary.
  // Real engine authentication/storage is tested separately; no native network is simulated as a pass.
  H.operationId = 0; H.unlocked = true; H.params = {}; H.language = 'en';
  const id = 'aaaaaaaa11111111';
  const packet = JSON.stringify({domain:'qyveil-messages-mls3',version:3,suite:0x52,connection:id,body:'opaque-ciphertext-'.repeat(100)});
  const peer = {id,name:'Fixture peer',confirmed:true,role:'offer',can_send:true,pending:[],archives:[],outbox:[],bundle:'{}',code:'1234',
    message_time_support:1,message_times:{}};
  H.peers = [peer]; H.operations = [];
  H.engine = async op => {
    H.operations.push({...op});
    if (op.operation === 'List') {
      if (H.failList) throw Error('fixture list failure');
      return {connections:JSON.parse(JSON.stringify(H.peers))};
    }
    if (op.operation === 'Send') {
      if (H.failSend) throw Error('fixture encryption failure');
      peer.outbox=['sent-fixture']; peer.archives=['sent-fixture'];
      peer.message_times['sent-fixture']=op.created_at;
      return {packet};
    }
    if (op.operation === 'Import') {
      assert.ok(Number.isSafeInteger(op.received_at),'updated engine receives a local arrival time');
      if (H.failImport) throw Error('fixture import failure');
      const target = H.peers.find(p=>p.id===JSON.parse(op.packet).connection);
      assert.ok(target,'Import must target an existing peer');
      target.pending = ['received-fixture']; target.message_times['received-fixture'] ??= op.received_at;
      return {id:target.id,receipt:'received-fixture',duplicate:false};
    }
    if (op.operation === 'UpdateKeys' || op.operation === 'Resend') return {packet};
    throw Error('unexpected fixture operation '+op.operation);
  };
  const screen = async () => act(async () => {
    const el = React.createElement(RatchetScreen,{production:true});
    if (tree) tree.update(el); else tree = create(el);
  });
  const imports = async () => act(async () => {
    const pending = [...importTimers]; importTimers.clear(); pending.forEach(fn=>fn());
  });
  await screen();
  assert.equal(find('pair-accept'),undefined,'saved contacts skip intro Continue');
  assert.ok(find('pair-peer-aaaaaaaa')); assert.ok(find('pair-add'));
  assert.equal(find('pair-start'),undefined,'pairing method choices are not on contact overview');
  await tap('pair-add'); assert.ok(find('pair-qr'));
  await tap('pair-qr'); assert.ok(find('pair-start')); assert.ok(find('pair-join'));
  assert.equal(find('pair-peer-aaaaaaaa'),undefined);
  await tap('pair-back'); await tap('pair-back'); await tap('pair-peer-aaaaaaaa');
  assert.equal(find('mode-send').props.accessibilityLabel,'Encrypt');
  assert.equal(find('mode-receive').props.accessibilityLabel,'Decrypt');
  assert.equal(find('mode-send').props.accessibilityRole,'tab');
  assert.equal(find('mode-send').props.accessibilityState.selected,false);
  assert.equal(find('mode-receive').props.accessibilityState.selected,false);
  assert.equal(find('pair-text'),undefined,'contact opens with both composer tabs collapsed');
  await tap('mode-send');
  assert.equal(find('mode-send').props.accessibilityState.selected,true);
  assert.equal(find('pair-send-panel').type,'View','send fields have no padded outer card');
  assert.equal(find('pair-composer').findAll(n=>n.type==='Card').length,0);
  assert.equal(find('pair-composer-capsule').props.style.alignItems,'flex-end');
  assert.equal(find('pair-send').type,'Pressable','plane is an accessible icon button');
  assert.equal(find('pair-send').props.accessibilityLabel,'Encrypt');
  assert.equal(find('pair-send').props.disabled,true,'empty draft cannot be encrypted');
  const attachmentPicker = () => tree.root.find(n => typeof n.type === 'function' && n.type.name === 'LocationAttachment');
  H.nextImage = {base64:'AAEC',width:1600,height:900};
  await act(async()=>attachmentPicker().props.onImage('library'));
  assert.ok(find('composer-attachment'));
  assert.equal(find('pair-text'),undefined,'attachment replaces the input inside the capsule');
  assert.equal(find('pair-text-remaining'),undefined,'plaintext counter is not shown for media');
  assert.equal(find('pair-send').props.disabled,false);
  assert.ok(find('pair-composer-capsule').findAll(n=>n.props.testID==='composer-attachment-remove').length);
  await tap('composer-attachment-remove'); assert.ok(find('pair-text'));
  H.nextImage = null;
  const voiceModal = () => tree.root.find(n => typeof n.type === 'function' && n.type.name === 'VoiceRecordingModal');
  assert.equal(voiceModal().props.useLabel,'Use recording');
  const sendsBeforeVoice = H.operations.filter(o=>o.operation==='Send').length;
  await act(async()=>voiceModal().props.onUse({base64:'AAEC',name:'private-recording.m4a',voice:true,duration:75}));
  await act(async()=>voiceModal().props.onClose());
  assert.ok(find('composer-attachment'),'recording remains staged after recording modal closes');
  const attachmentText = find('composer-attachment').findAllByType('AppText').map(n=>n.props.children).join(' ');
  assert.ok(attachmentText.includes('Voice message'));
  assert.ok(!attachmentText.includes('private-recording.m4a'),'voice filename is hidden');
  assert.equal(H.operations.filter(o=>o.operation==='Send').length,sendsBeforeVoice,'using recording does not send it automatically');
  await tap('composer-attachment-remove'); assert.ok(find('pair-text'));
  assert.equal(find('pair-send').props.disabled,true);
  assert.equal(find('pair-renew-keys'),undefined,'renewal is not a primary message action');
  await act(async () => find('pair-text').props.onChangeText('Keep this unsent draft'));
  assert.equal(find('pair-send').props.disabled,false);
  assert.equal(find('pair-text-remaining').props.children,700-'Keep this unsent draft'.length);
  await tap('mode-receive'); await tap('mode-send');
  assert.equal(find('pair-text').props.value,'Keep this unsent draft');
  H.failSend = true; await tap('pair-send');
  assert.equal(find('pair-text').props.value,'Keep this unsent draft','failure must retain plaintext');
  H.failSend = false; await tap('pair-send');
  const sends = H.operations.filter(o=>o.operation==='Send');
  assert.ok(sends.every(o=>o.reply_to===null),'ordinary sends do not require a manual reply reference');
  assert.equal(sends.length,2); assert.equal(sends[0].operation_id,sends[1].operation_id);
  assert.equal(find('pair-text').props.value,'','success clears plaintext');
  assert.match(find('pair-origin-sent-fixture').props.accessibilityLabel,/^\d{2}:\d{2} · You · Outgoing$/,'local creation timestamp precedes the outgoing label');
  assert.equal(find('pair-origin-sent-fixture').props.accessibilityHint,'Encrypted locally');
  const sendComposer=find('pair-composer');
  assert.equal(find('pair-reply-ref'),undefined,'manual reply-ID field is removed');
  for(const testID of ['mode-send','mode-receive','pair-text','pair-send'])
    assert.ok(sendComposer.findAll(n=>n.props.testID===testID).length,`${testID} belongs to the lower composer`);
  const hostOrder=tree.root.findAll(n=>typeof n.type==='string');
  assert.ok(hostOrder.indexOf(find('pair-messages'))<hostOrder.indexOf(sendComposer),'conversation appears before all composer controls');
  assert.ok(find('pair-messages').findAll(n=>n.props.testID==='transfer-sent-f-actions').length,
    'ciphertext transfer choices belong to the sent message, not the composer');
  assert.equal(find('pair-history-scroll').findAll(n=>n.props.testID==='pair-composer').length,0,
    'composer must be outside the scrolling history');
  assert.ok(find('pair-composer-dock').findAll(n=>n.props.testID==='pair-composer').length,'controls belong to the fixed sibling dock');
  assert.equal(find('pair-history-scroll').props.enabled,false,'history does not react to focus in the separate composer');
  assert.equal(find('pair-keyboard-layout').props.enabled,true);
  assert.equal(find('pair-keyboard-layout').props.behavior,'padding');
  assert.equal(find('pair-composer-scroll').props.keyboardShouldPersistTaps,'handled');
  await act(async()=>{
    find('pair-conversation-layout').props.onLayout({nativeEvent:{layout:{height:600}}});
    find('pair-composer-scroll').props.onContentSizeChange(360,900);
  });
  assert.equal(find('pair-composer-dock').props.style.height,330,'long transfer/QR controls cannot consume the whole history viewport');
  assert.equal(find('pair-composer-scroll').props.contentContainerStyle.paddingBottom,46,'standalone view protects the home indicator');
  H.keyboardVisible=true;
  await act(async()=>find('pair-conversation-layout').props.onLayout({nativeEvent:{layout:{height:320}}}));
  assert.equal(find('pair-composer-dock').props.style.height,176,'dock is bounded again when the keyboard reduces space');
  assert.equal(find('pair-composer-scroll').props.contentContainerStyle.paddingBottom,12,'no tab/safe-area gap above an open keyboard');
  H.keyboardVisible=false;
  await act(async()=>find('pair-conversation-layout').props.onLayout({nativeEvent:{layout:{height:600}}}));
  assert.equal(find('pair-message-preview'),undefined,'no obsolete duplicate ciphertext output in the composer');
  assert.equal(find('transfer-sent-f-copy'),undefined,'iPhone uses Copy in the share menu');
  const beforeResend=H.operations.filter(o=>o.operation==='Resend').length;
  await tap('transfer-sent-f-share');
  assert.equal(H.shared,'cryptlink://message?packet='+encodeURIComponent(packet),'Share must carry the full packet for the iPhone share menu');
  assert.equal(H.operations.filter(o=>o.operation==='Resend').length,beforeResend+1,'transfer retrieves existing ciphertext on demand');
  assert.equal(H.operations.filter(o=>o.operation==='Read').length,0,'sharing ciphertext must never decrypt');
  assert.equal(find('transfer-sent-f-actions').props.style.display,'none','started transfer collapses the quick-action row');
  H.os='web'; await screen();
  assert.ok(find('transfer-sent-f-copy'),'web retains its separate Copy button');
  await tap('transfer-sent-f-copy');
  assert.equal(H.copied,'cryptlink://message?packet='+encodeURIComponent(packet),'web Copy carries the full packet');
  H.os='ios'; await screen();
  assert.equal(find('transfer-sent-f-copy'),undefined,'iPhone uses Copy in the share menu instead');
  await tap('mode-receive');
  await act(async () => find('pair-import-link-input').props.onChangeText(packet.replace(id,'bbbbbbbb22222222')));
  await imports();
  assert.equal(H.operations.filter(o=>o.operation==='Import').length,0,'wrong contact must not reach Import');
  assert.ok(find('pair-import-retry'));
  await act(async () => find('pair-import-link-input').props.onChangeText(packet));
  await imports();
  assert.equal(H.operations.filter(o=>o.operation==='Import').length,1);
  assert.equal(find('pair-import-link-input').props.value,'');
  assert.equal(find('pair-import'),undefined);
  assert.equal(H.operations.filter(o=>o.operation==='Read').length,0,'import must never decrypt');
  const readers=()=>tree.root.findAllByType('LabReader');
  assert.ok(readers().some(n=>n.props.receipt==='received-fixture'),'explicit reader remains available');
  assert.match(find('pair-origin-received-fixture').props.accessibilityLabel,/^\d{2}:\d{2} · Other side · Received$/,'local receive timestamp precedes the incoming label');
  assert.ok(find('message-unread-received-fixture'),'unread incoming message has the separate localized marker');
  assert.match(readers().find(n=>n.props.receipt==='received-fixture').props.localTime,/Received locally: \d{2}:\d{2}/);
  assert.equal(find('pair-origin-received-fixture').props.accessibilityHint,'Received locally');
  assert.ok(find('pair-composer').findAll(n=>n.props.testID==='pair-import-link-input').length,'receive input stays in the lower composer too');
  const byTime=['received-fixture','sent-fixture'].sort((a,b)=>peer.message_times[a]-peer.message_times[b]);
  assert.deepEqual(readers().map(n=>n.props.receipt),byTime,'actual parent mixes received and sent cards oldest first');
  assert.equal(find('pair-delete-receiv'),undefined);
  const sentTransfers=()=>readers().find(n=>n.props.receipt==='sent-fixture').props.transferActions;
  assert.equal(sentTransfers().props.messageId,'sent-fixture','re-sharing ciphertext is available through the reader menu even when hidden');
  const sentReader=()=>readers().find(n=>n.props.receipt==='sent-fixture');
  await act(async()=>sentReader().props.onVisibilityChange(true));
  assert.ok(find('pair-delete-sent-f'));
  assert.equal(sentTransfers().props.contactId,id,'transfer menu is bound to its own contact');
  assert.ok(sentReader().findAll(n=>n.props.testID==='pair-delete-sent-f').length,'Delete belongs to its message card');
  await act(async()=>sentReader().props.onVisibilityChange(false));
  assert.equal(find('pair-delete-sent-f'),undefined);
  const receivedReader=()=>readers().find(n=>n.props.receipt==='received-fixture');
  await act(async()=>receivedReader().props.onVisibilityChange(true));
  assert.ok(find('pair-delete-receiv'));
  await act(async()=>receivedReader().props.onVisibilityChange(false));
  assert.equal(find('pair-delete-receiv'),undefined,'previously opened is not enough; text must currently be visible');
  assert.equal(find('pair-back').props.accessibilityLabel,'Back: Contacts');
  assert.equal(find('pair-connection-manage').props.accessibilityLabel,'Manage');
  assert.equal(find('pair-back').parent.props.style.alignItems,'flex-start','Contacts stays left');
  assert.equal(find('pair-connection-manage').props.style.at(-1).alignSelf,'flex-end','Manage stays right');
  assert.equal(find('pair-sticky-navigation').children[1].props.testID,'pair-call','Call stays between the equal-width side columns');
  await act(async()=>receivedReader().props.onVisibilityChange(true));
  const hidesBeforeManagement=H.readHides;
  await tap('pair-connection-manage');
  assert.ok(H.readHides>hidesBeforeManagement,'opening management revokes visible plaintext');
  assert.ok(find('pair-manage-screen')); assert.ok(find('pair-name')); assert.ok(find('pair-retire')); assert.ok(find('pair-renew-keys'));
  assert.equal(readers().length,0,'management unmounts message readers');
  assert.equal(find('mode-send'),undefined); assert.equal(find('mode-receive'),undefined,'management is a separate screen');
  await tap('pair-renew-keys'); assert.ok(find('pair-renewal-preview'),'renewal output is reachable on management screen');
  assert.equal(find('pair-message-preview'),undefined);
  H.language = 'de'; await screen();
  assert.equal(find('pair-manage-back').props.accessibilityLabel,'Zurück zur Unterhaltung');
  await tap('pair-manage-back');
  assert.equal(find('pair-manage-screen'),undefined); assert.equal(find('pair-name'),undefined); assert.equal(find('pair-renew-keys'),undefined);
  assert.equal(find('pair-renewal-preview'),undefined,'management output is not duplicated in conversation');
  assert.equal(find('pair-delete-receiv'),undefined,'returning does not reopen plaintext or its actions');
  assert.equal(find('mode-send').props.accessibilityLabel,'Verschlüsseln');
  assert.equal(find('mode-receive').props.accessibilityLabel,'Entschlüsseln');
  assert.equal(find('mode-receive').props.accessibilityState.selected,true,'back preserves Receive mode');
  assert.equal(find('pair-connection-manage').props.accessibilityLabel,'Verwalten');
  await tap('mode-send');
  await act(async () => find('pair-text').props.onChangeText('Draft survives same-contact deeplink'));
  await tap('pair-connection-manage');
  assert.ok(find('pair-renewal-preview'),'renewal remains shareable after management is reopened');
  await tap('pair-retire'); assert.ok(find('remove:Retire:-confirm'));
  await tap('pair-manage-back');
  assert.equal(find('pair-text').props.value,'Draft survives same-contact deeplink','management round-trip preserves the draft');
  await tap('pair-connection-manage');
  assert.equal(find('remove:Retire:-confirm'),undefined,'navigation clears contact-delete confirmation');
  H.params = {packet}; await screen(); await imports();
  assert.equal(find('pair-manage-screen'),undefined,'valid message deeplink leaves management');
  assert.ok(find('pair-import-link-input')); assert.equal(find('pair-text'),undefined);
  await tap('mode-send'); assert.equal(find('pair-text').props.value,'Draft survives same-contact deeplink');
  await tap('pair-connection-manage');
  H.unlocked=false; await screen();
  H.unlocked=true; await screen();
  assert.equal(find('pair-manage-screen'),undefined,'unlock does not reopen stale management');
  await tap('pair-back'); assert.ok(find('pair-peer-aaaaaaaa'));
  await tap('pair-peer-aaaaaaaa');
  assert.equal(find('pair-manage-screen'),undefined,'contact selection starts in conversation');
  // A complete packet for another known contact routes there only after Import.
  const otherId='cccccccc33333333';
  const other={...peer,id:otherId,name:'Other fixture peer',pending:[],archives:[],outbox:[],message_times:{}};
  H.peers.push(other);
  await tap('pair-back');
  await act(async()=>find('pair-history-scroll').props.refreshControl.props.onRefresh());
  assert.ok(find('pair-peer-cccccccc'),'pull-to-refresh loads new contacts');
  await tap('pair-peer-aaaaaaaa');
  await tap('mode-receive');
  const otherPacket=packet.replace(id,otherId);
  const beforeRouteImports=H.operations.filter(o=>o.operation==='Import').length;
  H.failImport=true;
  await act(async()=>find('pair-import-link-input').props.onChangeText(otherPacket));
  await imports();
  assert.ok(find('pair-import-retry'),'failed import retains explicit retry');
  assert.ok(readers().length && readers().every(n=>n.props.connection===id),'failed import must not change the selected contact');
  assert.equal(find('pair-import-link-input').props.value,otherPacket,'failed import retains the packet');
  H.failImport=false;
  await tap('pair-import-retry');
  assert.equal(H.operations.filter(o=>o.operation==='Import').length,beforeRouteImports+2,'one failed attempt plus one successful retry, no auto-loop');
  assert.ok(readers().some(n=>n.props.connection===otherId),'successful import switches to the matching contact');
  assert.equal(find('pair-import-link-input').props.value,'','successful switch clears the receive box');
  assert.equal(find('mode-receive').props.accessibilityState.selected,true);
  assert.equal(H.operations.filter(o=>o.operation==='Read').length,0,'cross-contact routing never decrypts automatically');
  await imports();
  assert.equal(H.operations.filter(o=>o.operation==='Import').length,beforeRouteImports+2,'contact switch does not import twice');
  await act(async()=>find('pair-import-link-input').props.onChangeText(packet));
  await imports();
  assert.ok(readers().some(n=>n.props.connection===id),'a paste for another known contact routes automatically without retry or Open');
  assert.equal(find('pair-import-link-input').props.value,'');
  assert.equal(H.operations.filter(o=>o.operation==='Import').length,beforeRouteImports+3,'automatic routing imports exactly once');
  assert.equal(H.operations.filter(o=>o.operation==='Read').length,0,'automatic routing still never exposes plaintext');
  await act(async () => tree.unmount()); tree = null;
  H.peers = []; H.params = {}; H.failList = true; await screen();
  assert.ok(find('pair-probe-retry')); assert.equal(find('pair-accept'),undefined);
  H.failList = false; await tap('pair-probe-retry'); assert.ok(find('pair-accept'),'empty first run retains introduction');
  await act(async () => tree.unmount()); tree = null;
  H.unlocked = false; const beforeLocked = H.operations.length; await screen();
  assert.equal(H.operations.length,beforeLocked,'locked state must not probe contacts');
  await act(async () => tree.unmount()); tree = null;
  assert.equal(importTimers.size,0); assert.equal(H.listeners.size,0);
  assert.equal(markerTimers.size,0);
  // Real wizard and transfer components, mocked native network and verification
  // callback. Real PQ cryptography/proof gate is covered in test-nearby-pairing.
  H.focused=true;H.state='active';
  const connection='a'.repeat(32);
  const bundle=role=>JSON.stringify({domain:'qyveil-messages-mls3',version:3,suite:0x52,connection,role,data:'fixture'});
  const confirmed={id:connection,confirmed:true,role:'answer',bundle:bundle('answer')};
  const verifies=[],completed=[];
  await act(async()=>{tree=create(React.createElement(NearbyPairingWizard,{
    t:(de,en)=>en,createOffer:async()=>{throw Error('Recipient cannot create Offer');},
    verify:async(stage,qr)=>{verifies.push({stage,qr});return confirmed;},
    onDone:p=>completed.push(p),onCancel:()=>{},
  }));});
  await tap('nearby-receive');await tap('nearby-offer-rx');
  const pairingReceiver=H.change;
  await act(async()=>pairingReceiver({kind:'packet',packet:'cryptlink://message?packet='+encodeURIComponent(bundle('offer'))}));
  assert.equal(tree.root.findAllByType(PairScanner).length,0,'message-channel packets cannot enter pairing');
  await act(async()=>pairingReceiver({kind:'pairing',packet:'cryptlink://message?packet='+encodeURIComponent(bundle('offer'))}));
  assert.deepEqual(verifies,[],'network receipt cannot confirm identity');
  assert.equal(tree.root.findAllByType('Modal').length,1,'staging must keep receiving modal alive for ACK');
  assert.equal(tree.root.findAllByType('QRCode').length,0,'never display a proof of the received unverified bundle');
  await tap('nearby-offer-rx-cancel');
  const proofScanner=tree.root.findAllByType(PairScanner)[0];assert.ok(proofScanner);
  await act(async()=>proofScanner.props.onScan('camera-proof'));
  assert.equal(verifies.length,1);assert.equal(verifies[0].stage.kind,'offer');
  assert.equal(verifies[0].qr,'camera-proof');
  assert.equal(tree.root.findAllByType('QRCode')[0].props.value.startsWith('QVPVERIFY1|answer|'+connection+'|'),true,'show only own engine Answer proof');
  assert.ok(find('nearby-offer-rx'),'completed receiver remains mounted');
  await tap('nearby-answer-tx');
  await act(async()=>H.change({kind:'peers',peers:[{id:'peer',name:'Other iPhone'}]}));
  await tap('nearby-answer-tx-peer-peer');
  await act(async()=>H.resolve());
  assert.equal(completed.length,0,'transport ACK is not completion of the mutual physical check');
  assert.equal(tree.root.findAllByType('QRCode').length,1,'own answer proof remains visible after delivery');
  await tap('nearby-answer-tx-cancel');await tap('nearby-done');
  assert.deepEqual(completed,[confirmed]);
  await act(async()=>tree.unmount());tree=null;
  assert.equal(H.listeners.size,0);
  if(tree)await act(async()=>tree.unmount());tree=null;
  H.transfers=undefined;H.language='en';
  H.backgroundStatus={available:true,enabled:false,registered:false,state:'idle',
    notificationFeatures:true,automaticSetup:true,notificationPermission:'authorized',canRegister:false};
  await act(async()=>{tree=create(React.createElement(TransferSettings));});
  assert.equal(find('transfer-setting-qr').props.value,true);
  assert.equal(find('transfer-setting-local').props.value,true);
  assert.equal(find('transfer-setting-audio').props.value,false);
  assert.equal(find('transfer-setting-push').props.value,false);
  assert.equal(find('transfer-setting-push').props.disabled,false,'Push can be explicitly enabled');
  H.backgroundStatus={...H.backgroundStatus,automaticSetup:false};
  H.permissionRequests=0;
  await act(async()=>find('transfer-setting-push').props.onValueChange(true));
  assert.equal(H.permissionRequests,0,'an older native build must not be treated as automatic-setup capable');
  assert.equal(H.transfers,undefined,'unsupported native build never enables Push');
  assert.equal(H.automaticPrepared,undefined,'unsupported native build never creates transport records');
  H.backgroundStatus={...H.backgroundStatus,automaticSetup:true};
  H.notificationPermission='denied';
  await act(async()=>find('transfer-setting-push').props.onValueChange(true));
  assert.equal(H.transfers,undefined,'denying native permission must not enable Push');
  assert.equal(tree.root.findAll(n=>n.props.testID==='push-open-settings').length,1);
  H.notificationPermission='authorized';
  await act(async()=>find('transfer-setting-push').props.onValueChange(true));
  assert.equal(H.transfers.push,true);
  assert.equal(transferPreferences(H.transfers).push,true,'Push opt-in survives normalization');
  H.backgroundStatus={...H.backgroundStatus,enabled:true};
  H.backgroundFail=true;
  await act(async()=>find('transfer-setting-push').props.onValueChange(false));
  assert.equal(H.transfers.push,true,'failed native opt-out must not report success');
  H.backgroundFail=false;
  await act(async()=>find('transfer-setting-push').props.onValueChange(false));
  assert.equal(H.backgroundEnabled,false,'global opt-out stops native background reception');
  assert.equal(H.transfers.push,false);
  await act(async()=>tree.unmount());tree=null;
  H.backgroundStatus={available:true,enabled:true,registered:true,state:'registered',
    notificationFeatures:true,notificationPermission:'authorized',canRegister:true,
    apnsRegistered:true,serverRegistered:true};
  await act(async()=>{tree=create(React.createElement(BackgroundTransportSettings,{t:(de,en)=>en,ready:true,disabled:false}));});
  assert.ok(JSON.stringify(tree.toJSON()).includes('Apple APNs token: confirmed'));
  assert.ok(JSON.stringify(tree.toJSON()).includes('Server subscription: confirmed'));
  await tap('background-transport-test-remote');
  assert.ok(JSON.stringify(tree.toJSON()).includes('Apple accepted'));
  H.remoteTestAccepted=false;
  await tap('background-transport-test-remote');
  assert.ok(!JSON.stringify(tree.toJSON()).includes('Apple accepted'),'provider rejection cannot retain earlier success');
  H.remoteTestAccepted=true;H.remoteTestError=true;
  await tap('background-transport-test-remote');
  assert.ok(JSON.stringify(tree.toJSON()).includes('60'),'remote test failure offers rate-limit retry guidance');
  H.remoteTestError=false;
  await act(async()=>tree.unmount());tree=null;
  await act(async()=>{tree=create(React.createElement(TransferSettings));});
  H.backgroundStatus=null;
  await act(async()=>find('transfer-setting-audio').props.onValueChange(true));
  assert.equal(H.transfers.audio,true);
  await act(async()=>find('transfer-setting-qr').props.onValueChange(false));
  assert.equal(H.transfers.qr,false);
  H.failSettings=true;
  await act(async()=>find('transfer-setting-local').props.onValueChange(false));
  assert.equal(H.transfers.local,true,'failed persistence does not turn a method off');
  H.failSettings=false;
  assert.equal(find('transfer-onepager'),undefined,'website help moved to Settings');
  await act(async()=>tree.unmount());tree=null;
  const methods=transferPreferences({qr:false,local:false,audio:true});
  const t=(_de,en)=>en;
  let setupCount=0;
  const push={view:null,running:false,unavailable:false,reload:()=>{}};
  const pushAction=()=>React.createElement(PushMessageAction,{contactId:'contact',messageId:'abc123message',push,t,onSetup:()=>setupCount++});
  await act(async()=>{tree=create(React.createElement(LinkOut,{link:'opaque-link',t,browser:true,testID:'push-menu',methods:{...methods,push:true},dropdown:true,extraMethods:pushAction()}));});
  assert.equal(find('push-send-abc123'),undefined,'Push stays inside collapsed Send menu');
  await tap('push-menu-send-menu');
  assert.equal(find('push-send-abc123').props.disabled,false,'enabled preference exposes actionable Push before route setup');
  await tap('push-send-abc123');
  assert.equal(setupCount,0);assert.equal(H.pushSent,undefined,'missing registration explains Settings, never queues or starts manual setup');
  assert.ok(JSON.stringify(tree.toJSON()).includes('Enable Push in Settings'),'show actionable registration feedback');
  push.view={enabled:true,routeReady:true,deliveries:{}};push.running=true;
  await act(async()=>tree.update(React.createElement(LinkOut,{link:'opaque-link',t,browser:true,testID:'push-menu',methods:{...methods,push:true},dropdown:true,extraMethods:pushAction()})));
  await tap('push-send-abc123');
  assert.deepEqual(H.pushSent,{id:'contact',message:'abc123message'},'Push sends the original encrypted operation ID');
  await act(async()=>tree.update(React.createElement(LinkOut,{link:'opaque-link',t,browser:true,testID:'push-menu',methods:{...methods,push:false},dropdown:true,extraMethods:pushAction()})));
  assert.equal(find('push-send-abc123'),undefined,'disabling Push removes the sending option');
  await act(async()=>tree.unmount());tree=null;
  await act(async()=>{tree=create(React.createElement(LinkOut,{link:'opaque-link',t,browser:true,testID:'prefs',methods,dropdown:true}));});
  assert.equal(find('prefs-share'),undefined);
  await tap('prefs-send-menu');
  assert.ok(find('prefs-share'));assert.ok(find('prefs-copy'));assert.ok(find('prefs-audio'));
  assert.equal(find('prefs-qr-toggle'),undefined);assert.equal(find('prefs-nearby'),undefined);
  await act(async()=>tree.unmount());tree=null;
  const audioLink='cryptlink://message?packet='+encodeURIComponent(JSON.stringify({domain:'qyveil-messages-mls3',version:3,suite:82,body:'x'.repeat(1200)}));
  const audioReceived=[];
  await act(async()=>{tree=create(React.createElement(AudioTransfer,{t,testID:'audio-rx',onReceive:s=>audioReceived.push(s)}));});
  await tap('audio-rx');assert.ok(find('audio-rx-stop'));const audioEvent=H.audioEvent;
  const audioParts=audioFrames(audioLink,'message',512);
  await act(async()=>audioEvent({kind:'frame',frame:audioParts[0]}));
  assert.equal(audioReceived.length,0);
  assert.equal(find('audio-rx-profile-1').props.disabled,true,'profile cannot change while receiving');
  await act(async()=>audioEvent({kind:'frame',frame:audioParts[0]}));
  assert.ok(JSON.stringify(tree.toJSON()).includes('Duplicates: 1'));
  await act(async()=>audioParts.slice(1).forEach(frame=>audioEvent({kind:'frame',frame})));
  assert.deepEqual(audioReceived,[audioLink]);assert.equal(find('audio-rx-stop'),undefined);
  assert.ok(JSON.stringify(tree.toJSON()).includes('Fully received'));
  assert.ok(JSON.stringify(tree.toJSON()).includes('Unique packets: '+audioParts.length+'/'+audioParts.length),'completion does not reset statistics to zero');
  await act(async()=>audioParts.forEach(frame=>audioEvent({kind:'frame',frame})));
  assert.equal(audioReceived.length,1,'late audio frames cannot import twice');
  await act(async()=>tree.unmount());tree=null;
  await act(async()=>{tree=create(React.createElement(AudioTransfer,{t,testID:'audio-profile-rx',onReceive:s=>audioReceived.push(s)}));});
  assert.ok(JSON.stringify(tree.toJSON()).includes('Fully received'),'payload-free last-run summary survives closing the receiver');
  await tap('audio-profile-rx-profile-1');await tap('audio-profile-rx');
  assert.equal(H.audioProfile,1,'selected bandwidth reaches device.prepare');
  const mediumParts=audioFrames(audioLink,'message',256);
  const mediumEvent=H.audioEvent;
  await act(async()=>mediumEvent({kind:'frame',frame:mediumParts[0]}));
  await tap('audio-profile-rx-stop');
  assert.ok(JSON.stringify(tree.toJSON()).includes('Stopped'));
  await act(async()=>mediumParts.forEach(frame=>mediumEvent({kind:'frame',frame})));
  assert.equal(audioReceived.length,1,'stopped profile cannot finish a late transfer');
  await act(async()=>tree.unmount());tree=null;
  await act(async()=>{tree=create(React.createElement(AudioTransfer,{t,testID:'audio-profile-tx',link:audioLink}));});
  await tap('audio-profile-tx-profile-2');await tap('audio-profile-tx');
  assert.equal(H.audioProfile,2);
  assert.equal(H.audioFrames.length,mediumParts.length,'narrow preset uses its own payload capacity');
  assert.ok(JSON.stringify(tree.toJSON()).includes('One complete loop duration'));
  await tap('audio-profile-tx-stop');
  await tap('audio-profile-tx-profile-0');
  assert.equal(find('audio-profile-tx-statistics'),undefined,'choosing another profile clears the displayed old-run statistics');
  await act(async()=>tree.unmount());tree=null;
  H.transfers=undefined;
  console.log('PASS: transfer defaults/save failure, Send dropdown filtering, website link, mocked audio Listen complete-only handoff and late-event rejection.');
  console.log('PASS: actual nearby pairing wizard stages network data without confirmation, isolates message channel, retains ACK modal, requires camera callback and keeps own Answer proof through delivery. Mocked platform/engine; not iPhone verification.');
  console.log('PASS: explicit QR choice, close/reopen, packet/focus/background reset, unchanged Share/Copy, nearby success/failure/cancelled receipt and timer/wake cleanup. Mocked platform only.');
  console.log('PASS: paste, complete-QR-only and immediate one-shot nearby handoff without Use/Open, receipt lifetime and stale receiver rejection. Mocked transport only.');
  console.log('PASS: actual parent modes, DE/EN labels/icons, intro skip/empty/error/lock, separate Add, draft preservation, idempotent send failure/success, full-payload copy, wrong-peer/automatic ciphertext-only import, explicit reader and separate contact management, renewal output, back/deeplink/lock navigation and delete-confirmation cleanup. Mocked engine/platform, not a signed-device test.');
  console.log('PASS: marker geometry refreshes on duplicate frames, stale expiry is rejected and absent detection expires; Delete requires current plaintext visibility; ciphertext re-sharing is bound to its contact/message independently.');
} finally {
  if (tree) await act(async () => tree.unmount());
  globalThis.setInterval = originalSet; globalThis.clearInterval = originalClear;
  globalThis.setTimeout = timeoutSet; globalThis.clearTimeout = timeoutClear;
  delete globalThis.__messageQrTest;
  await rm(temp, { recursive: true, force: true });
}

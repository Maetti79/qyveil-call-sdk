import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const React = require('react'), { act, create } = require('react-test-renderer');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const root = new URL('../', import.meta.url).pathname;
const dir = await mkdtemp(path.join(tmpdir(), 'qyveil-settings-layout-'));
const fixture = {
  language: 'de', profile: 'secure',
  prefs: { qr: true, local: true, push: false, pull: false, audio: false },
  pairing: { qr: true, local: true }, saves: [], failSave: false, revision: 0, listeners: new Set(),
};
globalThis.__settingsLayout = fixture;
const stubs = {
  'react-native': "export const Platform={OS:'web'},Switch='Switch',View='View',Linking={};",
  '@/providers/VaultProvider': `import {useSyncExternalStore} from 'react';
    const subscribe=fn=>{globalThis.__settingsLayout.listeners.add(fn);return()=>globalThis.__settingsLayout.listeners.delete(fn);};
    export const useVault=()=>{useSyncExternalStore(subscribe,()=>globalThis.__settingsLayout.revision);
      return {ready:true,settings:{transfers:globalThis.__settingsLayout.prefs,pairing:globalThis.__settingsLayout.pairing},
    saveSettings:async value=>{const h=globalThis.__settingsLayout;h.saves.push(value);
      if(h.failSave)throw Error('save failed');
      if(value.transfers)h.prefs=value.transfers;if(value.pairing)h.pairing=value.pairing;
      h.revision++;for(const fn of h.listeners)fn();}};};`,
  '@/providers/LanguageProvider': "export const useLanguage=()=>({language:globalThis.__settingsLayout.language});",
  '@/hooks/useColors': 'export const useColors=()=>({});',
  '@/lib/security-profile': `export const useSecurityProfile=()=>({profile:globalThis.__settingsLayout.profile,busy:false,
    rules:{audioEncoding:globalThis.__settingsLayout.profile==='experimental',messageQr:globalThis.__settingsLayout.profile!=='paranoid'}});`,
  '@/lib/transfer-preferences': 'export const transferPreferences=value=>value;',
  '@/lib/transport/background': `export const backgroundStatus=async()=>null,
    setBackgroundEnabled=async()=>{},requestPushPermission=async()=>{},openBackgroundSettings=async()=>{};`,
  '@/lib/transport/service': 'export const transportService={noteRegistration(){},notePull(){},async prepareAutomatic(){}};',
  '@/lib/transport/default-origin': "export const defaultTransportOrigin=()=>'';",
  '@/components/BackgroundTransportSettings': "export const BackgroundTransportSettings='BackgroundTransportSettings';",
  '@/components/pairing/kit': "export const Details='Details';",
  '@/components/ui': "export const AppText='Text',Action='Action',Notice='Notice',Card='Card';",
  './ui': "export const AppText='Text',Action='Action',Notice='Notice',Card='Card';",
  './RemotePairingSettings': "export const RemotePairingSettings='RemotePairingSettings';",
};
let tree;
try {
  const output = path.join(dir, 'settings.cjs');
  await build({
    stdin: { contents: `export {TransferSettings} from './components/TransferSettings';
      export {PairingSettings} from './components/PairingSettings';
      export {pairingPreferences} from './lib/pairing-preferences';`, resolveDir: root },
    outfile: output, bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent',
    plugins: [{ name: 'settings-fixtures', setup(b) {
      b.onResolve({ filter: /^react(?:\/.*)?$/ }, args => ({ path: require.resolve(args.path), external: true }));
      b.onResolve({ filter: /.*/ }, args => args.path in stubs ? { path: args.path, namespace: 'fixture' } : undefined);
      b.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: stubs[args.path], loader: 'js' }));
    } }],
  });
  const { TransferSettings, PairingSettings, pairingPreferences } = require(output);
  assert.deepEqual(pairingPreferences(), { qr: true, local: true });
  const migrated = pairingPreferences(undefined, { qr: false, local: false });
  assert.deepEqual(migrated, { qr: false, local: false });
  assert.deepEqual(pairingPreferences(migrated, { qr: true, local: true }), migrated,
    'Existing separate pairing settings never follow later transfer changes');
  for (const value of [null, [], {}, { qr: 'false', local: true }]) {
    assert.throws(() => pairingPreferences(value));
  }
  const ids = () => tree.root.findAllByType('Switch').map(node => node.props.testID);
  const render = async element => {
    await act(async () => { if (tree) tree.unmount(); tree = create(element); });
  };
  await render(React.createElement(TransferSettings, { section: 'messages' }));
  assert.deepEqual(ids(), ['transfer-setting-qr', 'transfer-setting-local', 'transfer-setting-push', 'transfer-setting-pull']);
  assert.equal(tree.root.findAllByType('Switch')[2].props.disabled, true, 'No native Push toggle on web');
  await act(async () => tree.root.findAllByType('Switch')[1].props.onValueChange(false));
  assert.equal(fixture.prefs.local, false);
  assert.equal(fixture.pairing.local, true, 'Message transfer does not change pairing');
  await render(React.createElement(PairingSettings));
  assert.deepEqual(ids(), ['pairing-setting-qr', 'pairing-setting-local']);
  assert.equal(tree.root.findAllByType('Switch')[1].props.value, true);
  await act(async () => tree.root.findAllByType('Switch')[0].props.onValueChange(false));
  assert.equal(fixture.pairing.qr, false);
  assert.equal(fixture.prefs.qr, true, 'Pairing QR does not change message QR');
  await act(async () => tree.root.findAllByType('Switch')[1].props.onValueChange(false));
  assert.deepEqual(fixture.pairing, { qr: false, local: false });
  assert.deepEqual(Object.keys(fixture.saves.at(-1)), ['pairing']);
  assert.equal(tree.root.findByType('RemotePairingSettings').props.embedded, true);
  await render(React.createElement(TransferSettings, { section: 'messages' }));
  await act(async () => tree.root.findAllByType('Switch')[1].props.onValueChange(true));
  assert.equal(fixture.pairing.local, false);
  await act(async () => tree.root.findAllByType('Switch')[0].props.onValueChange(false));
  assert.equal(fixture.pairing.qr, false);
  await render(React.createElement(PairingSettings));
  await act(async () => tree.root.findAllByType('Switch')[0].props.onValueChange(true));
  assert.equal(fixture.prefs.qr, false, 'Pairing can be on while message QR stays off');
  fixture.failSave = true;
  await act(async () => tree.root.findAllByType('Switch')[1].props.onValueChange(true));
  assert.equal(fixture.pairing.local, false);
  assert.ok(tree.root.findByType('Notice').props.error);
  fixture.failSave = false;
  await render(React.createElement(TransferSettings, { section: 'audio', embedded: true }));
  assert.deepEqual(ids(), ['transfer-setting-audio']);
  assert.equal(tree.root.findByType('Switch').props.disabled, true, 'Secure profile keeps audio encoding unavailable');
  fixture.profile = 'experimental'; fixture.language = 'en';
  await render(React.createElement(TransferSettings, { section: 'audio', embedded: true }));
  assert.equal(tree.root.findByType('Switch').props.disabled, false);
  assert.match(JSON.stringify(tree.toJSON()), /Audio transfer & pairing/);
  await act(async () => tree.root.findByType('Switch').props.onValueChange(true));
  assert.equal(fixture.prefs.audio, true);
  fixture.profile = 'paranoid';
  await render(React.createElement(TransferSettings, { section: 'messages' }));
  assert.equal(tree.root.findAllByType('Switch')[0].props.value, false, 'Paranoid does not allow QR message delivery');
  assert.equal(tree.root.findAllByType('Switch')[0].props.disabled, true);
  await render(React.createElement(PairingSettings));
  assert.equal(tree.root.findAllByType('Switch')[0].props.value, true);
  assert.equal(tree.root.findAllByType('Switch')[0].props.disabled, true, 'Paranoid requires QR pairing only');
  const saves = fixture.saves.length;
  await act(async () => tree.root.findAllByType('Switch')[0].props.onValueChange(false));
  assert.equal(fixture.saves.length, saves);
  const screen = await readFile(path.join(root, 'app/(tabs)/settings.tsx'), 'utf8');
  assert.ok(screen.includes(`<SettingsTypography><Screen title={t('Einstellungen', 'Settings')} literalTitle`), 'Translated Settings header inside SettingsTypography');
  assert.equal(screen.split("t('Einstellungen', 'Settings')").length - 1, 1, 'No duplicate body Settings heading');
  assert.doesNotMatch(screen, /variant="title"/);
  const ratchet = await readFile(path.join(root, 'components/RatchetScreen.tsx'), 'utf8');
  assert.ok(ratchet.includes("label(peer) : home ? t('Kontakte', 'Contacts') : t('Verbindungen', 'Connections')"),
    'Contacts list uses Kontakte/Contacts; the separate connection flow keeps Verbindungen/Connections');
  assert.doesNotMatch(ratchet, /Qyveil · /);
  const wallet = await readFile(path.join(root, 'components/WalletHome.tsx'), 'utf8');
  assert.ok(wallet.includes('<Screen title={s.title} literalTitle'));
  assert.doesNotMatch(wallet, /Qyveil · Wallet/);
  const order = ['<InstalledBuildInfo', 'testID="transfer-onepager"', '<LanguageDropdown',
    '<SecurityProfileSettings', '<TransferSettings section="messages"', '<PairingSettings',
    "t('Sicherheit'", "t('Anrufe'", '<LiveCallSettings embedded />', 'testID="settings-diagnostics"', "t('Experimentell'", "t('Gerätedaten löschen'"];
  let previous = -1;
  for (const token of order) {
    const index = screen.indexOf(token);
    assert.ok(index > previous, `Settings order: ${token}`);
    previous = index;
  }
  for (const id of ['settings-app-pin', 'settings-panic-pin', 'settings-screen-protection', 'settings-map-preview', 'settings-message-display', 'settings-diagnostics']) {
    assert.ok(screen.includes(`<Details testID="${id}"`), `${id} starts collapsed`);
  }
  assert.ok(screen.includes('<CaptureProtectionSettings embedded'));
  assert.ok(screen.includes('<MapPreviewSettings embedded'));
  assert.match(screen, /<Details testID="settings-screen-protection"[^>]*>[\s]*<CaptureProtectionSettings embedded \/>[\s]*<\/Details>/);
  assert.match(screen, /<Details testID="settings-map-preview"[^>]*>[\s]*<MapPreviewSettings embedded \/>[\s]*<\/Details>/);
  const callsSection = screen.slice(screen.indexOf("t('Anrufe'"), screen.indexOf("t('Experimentell'"));
  assert.match(callsSection, /<LiveCallSettings embedded \/>[\s]*<Details testID="settings-diagnostics"/);
  assert.equal(screen.split('testID="settings-diagnostics"').length - 1, 1);
  const callSettings = await readFile(path.join(root, 'components/LiveCallSettings.tsx'), 'utf8');
  assert.match(callSettings, /t\('Anrufe', 'Calls'\)/);
  assert.doesNotMatch(callSettings, /Calls · Experimental|Anrufe · Experimentell/);
  console.log('PASS: settings order, independent pairing toggles, legacy snapshot, save errors, transfer filters and profile restrictions.');
} finally {
  if (tree) await act(async () => tree.unmount());
  delete globalThis.__settingsLayout;
  await rm(dir, { recursive: true, force: true });
}

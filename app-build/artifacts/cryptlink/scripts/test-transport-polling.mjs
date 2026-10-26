import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';
const result = await build({entryPoints:[new URL('../lib/transport/poll-routes.ts',import.meta.url).pathname],bundle:true,format:'esm',platform:'node',write:false});
const {pollRoutes} = await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
for (const failed of [0,1,2]) {
  const visited=[], successful=[];
  await pollRoutes([0,1,2], async id => {
    visited.push(id); await Promise.resolve();
    if(id===failed)throw Error('server unavailable');
    successful.push(id);
  });
  assert.deepEqual(visited,[0,1,2]);
  assert.deepEqual(successful,[0,1,2].filter(id=>id!==failed));
}
const audio=await readFile(new URL('../components/AudioTransfer.tsx',import.meta.url),'utf8');
const wizard=await readFile(new URL('../components/NearbyPairingWizard.tsx',import.meta.url),'utf8');
assert.match(audio,/onPress=\{\(\) => \{ stop\(\); onSent\(\); \}\}/);
assert.match(audio,/disabled=\{disabled \|\| state!=='playing'\}/);
const playing=audio.match(/if\(e\.kind==='playing'\)([^\n]+)/)[1];
assert(!playing.includes('onSent'),'playback does not claim receipt');
assert.match(wizard,/onSent=\{\(\) => setSent\(true\)\}/);
assert.match(wizard,/\{sent && <Card>/,'explicit confirmation unlocks answer receiver');
assert.match(wizard,/\{sent && scannerBlock/,'explicit confirmation unlocks answer scanning');
assert.match(wizard,/testID="nearby-done"[^>]*disabled=\{!sent \|\| disabled\}/,
  'responder cannot finish before explicit receipt confirmation for every carrier');
const lifetimeBuild=await build({entryPoints:[new URL('../lib/transport/shared-lifetime.ts',import.meta.url).pathname],bundle:true,format:'esm',platform:'node',write:false});
const {sharedLifetime}=await import('data:text/javascript;base64,'+Buffer.from(lifetimeBuild.outputFiles[0].text).toString('base64'));
let starts=0,stops=0,active=false;
const acquire=sharedLifetime(()=>{starts++;active=true;},()=>{stops++;active=false;});
const home=acquire(),conversation=acquire();
assert.equal(starts,1);
home();home();
assert.equal(active,true,'navigation cleanup cannot stop a remaining route or its send');
assert.equal(stops,0);
conversation();
assert.equal(active,false);
assert.equal(stops,1);
const resumed=acquire();
assert.equal(starts,2,'returning to a foreground route resumes polling');
resumed();
let tries=0;
const failing=sharedLifetime(()=>{tries++;throw Error('unavailable');},()=>{});
assert.throws(failing);assert.throws(failing);assert.equal(tries,2,'failed start acquires no phantom owner');
console.log('PASS: failing routes do not starve healthy contacts; explicit audio-confirmation wiring advances the initiator, playback does not acknowledge receipt.');

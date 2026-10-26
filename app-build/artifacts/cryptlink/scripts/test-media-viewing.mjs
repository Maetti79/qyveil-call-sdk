import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';

const root = new URL('../', import.meta.url);
const bundle = await build({ entryPoints: [new URL('lib/media-viewing.ts', root).pathname], bundle: true, write: false, format: 'esm', platform: 'node' });
const { PlaybackCoverage, imageFullyVisible } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const cases = [
  [10, [[0,0,true], [9.49,9.49,true]], false],
  [10, [[0,0,true], [9.5,9.5,true]], true],
  [5, [[0,0,true], [4.75,4.75,true]], true],
  [4.99, [[0,0,true], [4.8,4.8,true]], false],
  [4.99, [[0,0,true], [4.99,4.99,false]], false],
  [4.99, [[0,0,true], [4.99,4.99,false,true]], true],
  [4, [[0,0,true], [3.8,3.8,false,true]], false],
  [4, [[0,0,true], [3.99,3.99,false,true]], false],
  [300, [[0,0,true], [284.99,284.99,true]], false],
  [300, [[0,0,true], [285,285,true]], true],
  // Jump to the end, pauses, accelerated/invalid time, or replayed intervals.
  [100, [[0,0,true], [99,0.1,true], [100,1.1,false,true]], false],
  [10, [[0,0,true], [0,100,false], [0,200,true], [9.5,209.5,true]], true],
  [10, [[0,0,true], [0,100,false], [9.5,110,false]], false],
  [10, [[0,0,true], [9.5,1,true]], false],
  [10, [[0,0,true], [6,6,true], [0,6,true], [6,12,true], [0,12,true], [6,18,true]], false],
  [10, [[0,0,true], [6,6,true], [0,6,true], [9.5,15.5,true]], true],
  [10, [[0,0,true], [9.5,-1,true]], false],
];
for (const [duration, steps, expected] of cases) {
  const meter = new PlaybackCoverage(duration);
  let result;
  for (const [position, clock, playing, ended = false] of steps) result = meter.sample(position, clock, playing, ended);
  assert.equal(result, expected, JSON.stringify({ duration, steps }));
}
assert.equal(new PlaybackCoverage(NaN).sample(1,1,true,true), false);

// Real browser visibility helper: offscreen, clipping, hidden document and
// overlaying modals must not qualify as image viewing.
const rect = { left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100 };
const element = { getBoundingClientRect: () => rect, contains: value => value === element, parentElement: null };
globalThis.document = { hidden: false, hasFocus: () => true, elementFromPoint: () => element };
globalThis.window = { innerWidth: 100, innerHeight: 100 };
globalThis.getComputedStyle = () => ({ visibility: 'visible', opacity: '1', display: 'block', overflow: 'visible' });
assert.equal(imageFullyVisible(element), true);
document.hidden = true; assert.equal(imageFullyVisible(element), false); document.hidden = false;
document.elementFromPoint = () => ({}); assert.equal(imageFullyVisible(element), false);
document.elementFromPoint = () => element;
window.innerHeight = 90; assert.equal(imageFullyVisible(element), false); window.innerHeight = 100;
element.parentElement = { getBoundingClientRect: () => ({ ...rect, bottom: 50 }), parentElement: null };
globalThis.getComputedStyle = node => ({ visibility: 'visible', opacity: '1', display: 'block', overflow: node === element ? 'visible' : 'hidden' });
assert.equal(imageFullyVisible(element), false);

const dir = await mkdtemp(path.join(tmpdir(), 'qyveil-media-coverage-'));
// Even a tiny explicit seek near the end must not qualify as playback.
const seekMeter = new PlaybackCoverage(4);
seekMeter.sample(0, 0, true);
assert.equal(seekMeter.sample(3.99, 3.99, true), false);
seekMeter.discontinuity(4, 4, false);
assert.equal(seekMeter.sample(4, 4, false, true), false);
try {
  const coverage = await readFile(new URL('modules/cryptlink-guard/ios/QyveilPlaybackCoverage.swift', root), 'utf8');
  const swift = coverage.replace('import Foundation', '') + '\n' + cases.map(([duration, steps, expected], index) =>
    `var p${index} = QyveilPlaybackCoverage(duration: ${duration})\n` +
    steps.map(([p, t, active, ended = false], n) => `${n === steps.length - 1 ? `assert(p${index}.sample` : `_ = p${index}.sample`}(position: ${p}, clock: ${t}, playing: ${active}, ended: ${ended})${n === steps.length - 1 ? ` == ${expected})` : ''}`).join('\n')
  ).join('\n') + `
var seekMeter = QyveilPlaybackCoverage(duration: 4)
_ = seekMeter.sample(position: 0, clock: 0, playing: true)
assert(seekMeter.sample(position: 3.99, clock: 3.99, playing: true) == false)
seekMeter.discontinuity(position: 4, clock: 4, playing: false)
assert(seekMeter.sample(position: 4, clock: 4, playing: false, ended: true) == false)
print("PASS: production Swift playback coverage matches browser boundary fixtures")
`;
  const input = path.join(dir, 'main.swift'); await writeFile(input, swift);
  const run = spawnSync(process.env.SWIFTC_BIN ?? '/nix/store/vfh0ykchqadjb9kdnlmppp0rc3r1b2a9-swift-5.8/bin/swiftc',
    ['-frontend', '-interpret', input], { encoding: 'utf8', timeout: 120000 });
  assert.equal(run.status, 0, run.stderr); console.log(run.stdout.trim());
  const reader = await readFile(new URL('modules/cryptlink-guard/ios/CryptLinkPrivacyView.swift', root), 'utf8');
  assert.match(reader, /GuardClock\.now - since >= 1/);
  assert.match(reader, /visible\.width \* visible\.height >= rect\.width \* rect\.height \* 0\.95/);
  assert.match(reader, /QyveilCompleteMedia[\s\S]*result\["consumed"\][\s\S]*onMediaConsumed/);
  assert.match(reader, /guard !restrictedMedia, deadline != nil/);
  const adapter = await readFile(new URL('modules/qyveil-ratchet-probe/ios/IsolatedRatchetLab.swift', root), 'utf8');
  assert.match(adapter, /operation != "Read", operation != "CompleteMedia"/);
  assert.match(adapter, /func completeMedia[\s\S]*guard production, active\(\), !keyBusy/);
} finally { await rm(dir, { recursive: true, force: true }); }
console.log('PASS: 1-second image visibility guards; 95% audio, full playback below 5 seconds, seek/pause/replay rejection; durable-native-ack tripwires. Not UIKit/device evidence.');

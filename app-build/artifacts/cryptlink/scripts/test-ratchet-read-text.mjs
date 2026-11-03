import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';
const root = new URL('../', import.meta.url);
const compiled = await build({ entryPoints: [new URL('lib/ratchet-read-text.ts', root).pathname],
  bundle: true, platform: 'node', format: 'esm', write: false, logLevel: 'silent' });
const { ratchetReadText } = await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64'));
for (const english of [true, false]) {
  const notice = ratchetReadText({kind:'key-update',text:'Keys renewed. Share the confirmation.'},english);
  assert.ok(notice.includes('Keys renewed. Share the confirmation.'));
  assert.doesNotMatch(notice,/undefined|NaN|Sender time|Absenderzeit/);
  const ack = ratchetReadText({kind:'key-update-ack',text:'Confirmed',id:'a'.repeat(32),metadata:{created_at:0,reply_to:null}},english);
  assert.ok(ack.includes('Confirmed'));
  assert.doesNotMatch(ack,/Sender time|Absenderzeit/);
  const created_at=new Date(2026,9,22,14,32).getTime();
  const fixture={kind:'text',text:'Meet me at 4pm',id:'b'.repeat(32),metadata:{created_at,reply_to:'c'.repeat(32)}};
  const message = ratchetReadText(fixture,english);
  assert.ok(message.includes('Meet me at 4pm') && message.includes('c'.repeat(32)));
  assert.ok(message.includes(english?'Sender time:':'Absenderzeit:'),'localized sender time label');
  assert.doesNotMatch(message,/\(unverified\)|\(ungeprüft\)/,'sender time label has no qualifier');
  assert.match(message,english?/22\s+Oct\s+2026/:/22\.\s+Okt\.?\s+2026/,'full localized date');
  assert.match(message,/14:32/,'human-readable local time');
  assert.ok(!message.includes(String(created_at)),'raw Unix milliseconds are not displayed');
  const unknown=ratchetReadText({...fixture,metadata:{created_at:0,reply_to:null}},english);
  assert.ok(unknown.includes(english?'Unknown time':'Unbekannte Zeit'),'missing sender time is not a fabricated 1970 date');
  for (const invalid of [null,{}, {kind:'text',text:'Missing metadata'}, {kind:'key-update',text:''}]) {
    assert.throws(()=>ratchetReadText(invalid,english));
  }
}
for (const file of ['components/LabReader.tsx','components/BrowserLabReader.tsx']) {
  const source = await readFile(new URL(file,root),'utf8');
  assert.ok(source.includes('ratchetReadDetails(payload, english)'), `${file} must use the shared metadata formatter`);
}
console.log('PASS: shared formatter handles renewal notices, acknowledgements and normal messages; both readers use shared metadata formatting; invalid results fail closed.');

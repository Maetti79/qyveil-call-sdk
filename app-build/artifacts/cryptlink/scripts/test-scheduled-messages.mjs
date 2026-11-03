import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { reserveSchedule, releaseSchedule, cancelSchedule, scheduledMayDispatch, schedules, scheduleKey } from '../lib/transport/scheduled-delivery.ts';
import { sendFields, optionsKey } from '../lib/message-options.ts';
const root = new URL('../', import.meta.url);
const wasmCode = await readFile(new URL('public/ratchet-wasm/qyveil_lab.js', root), 'utf8');
const wasm = await import('data:text/javascript;base64,' + Buffer.from(wasmCode).toString('base64'));
await wasm.default({ module_or_path: await readFile(new URL('public/ratchet-wasm/qyveil_lab_bg.wasm', root)) });
const a = new wasm.BrowserLab(true), b = new wasm.BrowserLab(true);
const core = (engine, value) => JSON.parse(engine.request(JSON.stringify(value)));
const offer = core(a, { operation: 'Offer', production: true });
const answer = core(b, { operation: 'Join', bundle: offer.bundle });
const accepted = core(a, { operation: 'Answer', id: offer.id, bundle: answer.bundle });
for (const engine of [a, b]) core(engine, { operation: 'Confirm', id: offer.id, code: accepted.code });
const id = offer.id, msg = 'b'.repeat(32), due = 1_800_000_060_000;
const contact = { connection: id, enabled: true, automatic: true, guard: 'g'.repeat(64),
  origin: 'https://fixture.invalid', local: { address: 'local' }, remote: { address: 'remote' },
  outbound: JSON.stringify({ type: 'qyveil-routing-v1', control: 'fixture' }) };
const initial = () => ({ contacts: { [id]: structuredClone(contact) } });
let state = initial();
const row = reserveSchedule(state, id, msg, due, due - 60000);
assert.equal(scheduledMayDispatch(row, due + 1000, contact.guard), false, 'time alone never releases ciphertext');
assert.throws(() => releaseSchedule(state, id, msg, due - 1), /NOT_DUE/);
cancelSchedule(state, id, msg);
assert.throws(() => releaseSchedule(state, id, msg, due + 1), /NOT_DUE/);
assert.equal(scheduledMayDispatch(row, due + 1, contact.guard), false, 'persisted cancellation remains terminal');
state = initial();
reserveSchedule(state, id, msg, due, due - 1);
releaseSchedule(state, id, msg, due);
assert.ok(scheduledMayDispatch(schedules(state)[scheduleKey(id, msg)], due, contact.guard));
assert.ok(!scheduledMayDispatch(schedules(state)[scheduleKey(id, msg)], due - 1, contact.guard), 'clock rollback cannot bypass timestamp check');
assert.ok(!scheduledMayDispatch(schedules(state)[scheduleKey(id, msg)], due + 1, 'replaced guard'));
assert.throws(() => cancelSchedule(state, id, msg), /ALREADY_DISPATCHED/);
assert.deepEqual(sendFields({ oneTime: true, password: '12345678', sendAt: due }), { one_time: true, password: '12345678' }, 'schedule never enters encrypted message schema or remote metadata');
assert.notEqual(optionsKey({ oneTime: false, password: '', sendAt: due }), optionsKey({ oneTime: false, password: '' }));
assert.throws(() => schedules({ contacts: {}, schedules: { malformed: { notBefore: NaN } } }), /INVALID/);

// Real service and real PQ engine, with only network/device APIs replaced.
let now = due - 60000, stored = JSON.stringify(initial()), writes = 0, failSave = false, failReminder = false;
const operations = [], reminders = new Map(), timers = new Map();
let nextTimer = 0, sendCalls = 0;
globalThis.__scheduleFixture = {
  nativeRows: [],
  nativeCancelBlocked: false,
  load: () => stored,
  save: text => { if (failSave) throw Error('disk full'); writes++; stored = text; },
  engine: async value => { operations.push(value.operation); return core(a, value); },
  remind: async (message, at) => { if (failReminder) throw Error('notification denied'); reminders.set(message, at); },
  remove: async message => { reminders.delete(message); },
  Client: class { stop() {} async exchangeRouting() { return { peerReady: true }; } },
};
const f = 'globalThis.__scheduleFixture';
const mocks = {
  '../image-attachments/store': 'export const imageTransferPacket=async(c,m,p)=>p;',
  'expo-crypto': 'export const getRandomBytes=n=>new Uint8Array(n).fill(1);',
  'expo/fetch': 'export const fetch=()=>{throw Error("unexpected network")};',
  './credentials': `export const transportAvailable=true,transportCredentials={current:async()=>({address:'local'}),erase:async()=>{}};
    export const loadTransportState=async()=>${f}.load(),saveTransportState=async text=>${f}.save(text);`,
  './client': `export const TransportClient=${f}.Client;export class TransportClientError extends Error {}`,
  '../ratchet-lab': `export const labRequest=${f}.engine; export const scheduledTransportPacket=async()=>({packet:'opaque-test-ciphertext'});`,
  './inbox': 'export const grantTransportInbox=async()=>{},revokeTransportInbox=async()=>{},clearCiphertext=async()=>{},receiveTransportCiphertext=async()=>{};',
  './rtc': 'export const createPeer=()=>{throw Error("unexpected peer")};',
  './peer-session': 'export const peerSession=()=>{throw Error("unexpected peer")};',
  './inbox-events': 'export const notifyCiphertextQueued=()=>{};',
  './poll-routes': 'export const pollRoutes=async()=>{};',
  './routing-discovery': 'export const routingSlot=()=>"slot",verifiedRoute=()=>{throw Error("unexpected route replacement")};',
  './online-renewal': 'export const onlineRenewal=async()=>undefined,renewalNeedsConnection=async()=>false;',
  './background': `export const setScheduledReminder=${f}.remind,removeScheduledReminder=${f}.remove;`,
  './background-scheduled': `export const backgroundScheduledStatus=async()=>${f}.nativeRows,stageBackgroundScheduled=async()=>false,
    cancelBackgroundScheduled=async()=>{if(${f}.nativeCancelBlocked)throw Error('native dispatch already released')},
    forgetBackgroundScheduled=async()=>{};`,
  '../live-calls/bus': 'export const callBus={emit(){}};',
};
const output = await build({ entryPoints: [new URL('lib/transport/service.ts', root).pathname],
  bundle: true, write: false, platform: 'node', format: 'esm', logLevel: 'silent',
  plugins: [{ name: 'schedule-fixtures', setup(builder) {
    builder.onResolve({ filter: /.*/ }, args => args.path in mocks ? { path: args.path, namespace: 'fixture' } : undefined);
    builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: mocks[args.path], loader: 'js' }));
  } }],
});
const dateNow = Date.now, interval = globalThis.setInterval, clear = globalThis.clearInterval;
const flush = async () => { for (let i = 0; i < 35; i++) await new Promise(resolve => setImmediate(resolve)); };
Date.now = () => now;
globalThis.setInterval = fn => { const token = ++nextTimer; timers.set(token, fn); return token; };
globalThis.clearInterval = token => { timers.delete(token); };
let release;
try {
  const { transportService: service } = await import('data:text/javascript;base64,' + Buffer.from(output.outputFiles[0].text).toString('base64'));
  release = service.start(true); service.noteRegistration(true); await flush();
  const encrypt = message => async () => {
    sendCalls++;
    return core(a, { operation: 'Send', id, operation_id: message, text: 'Only at the chosen time', created_at: now, reply_to: null });
  };
  failSave = true;
  await assert.rejects(service.schedule(id, msg, due, encrypt(msg)), /disk full/);
  assert.equal(sendCalls, 0, 'failed reservation cannot encrypt or send');
  failSave = false;
  await service.schedule(id, msg, due, encrypt(msg)); await flush();
  assert.equal(sendCalls, 1);
  assert.equal(reminders.get(msg), due);
  await assert.rejects(service.assertResendAllowed(id, msg), /NOT_RELEASED/);
  await assert.rejects(service.send(id, msg), /NOT_DUE/);
  assert.deepEqual(core(a, { operation: 'TransportDeliveries', id }), {}, 'no transport queue entry before deadline');
  // Persisted tombstone blocks all retry/reload paths, even if deletion fails.
  await service.cancelScheduled(id, msg);
  assert.ok(!reminders.has(msg));
  const restored = JSON.parse(stored);
  assert.equal(restored.schedules[scheduleKey(id, msg)].phase, 'cancelled');
  now = due + 1;
  await assert.rejects(service.send(id, msg), /NOT_DUE/);
  await assert.rejects(service.assertResendAllowed(id, msg), /NOT_RELEASED/);
  const second = 'c'.repeat(32), secondDue = now + 60000;
  failReminder = true;
  assert.deepEqual(await service.schedule(id, second, secondDue, encrypt(second)), { reminder: false }, 'reminder failure is separate from committed encryption');
  assert.equal(sendCalls, 2);
  failReminder = false;
  globalThis.__scheduleFixture.nativeCancelBlocked = true;
  await assert.rejects(service.cancelScheduled(id, second), /native dispatch already released/);
  assert.equal(JSON.parse(stored).schedules[scheduleKey(id, second)].phase, 'waiting',
    'a failed native cancellation must not claim a cancelled foreground message');
  globalThis.__scheduleFixture.nativeCancelBlocked = false;
  await service.retryReminder(id, second);
  assert.equal(reminders.get(second), secondDue);
  globalThis.__scheduleFixture.nativeRows = [{ connection: id, message: second, guard: contact.guard, phase: 'released' }];
  assert.equal((await service.scheduled(id))[second].phase, 'released', 'native release is reconciled before rendering');
  globalThis.__scheduleFixture.nativeRows = [];
  release(); release = undefined; await flush();
  now = secondDue + 1;
  await assert.rejects(service.send(id, second), /local|LOCAL|ready/i);
  release = service.start(true); await flush();
  for (const tick of timers.values()) tick(); await flush();
  const rows = core(a, { operation: 'TransportDeliveries', id });
  assert.equal(rows[msg], undefined, 'cancelled message stays unsent after resume');
  assert.equal(rows[second].state, 'queued', 'due schedule resumes without another Send');
  assert.equal(sendCalls, 2);
  await service.assertResendAllowed(id, second);
  const packet = core(a, { operation: 'Resend', id, message: second }).packet;
  await service.send(id, second);
  assert.equal(core(a, { operation: 'Resend', id, message: second }).packet, packet, 'transport retry preserves ciphertext bytes');
  const incoming = core(b, { operation: 'Import', packet });
  assert.equal(core(b, { operation: 'Read', id, receipt: incoming.receipt }).text, 'Only at the chosen time');
  await assert.rejects(service.cancelScheduled(id, second), /ALREADY_DISPATCHED/);
  // Durable native receipt survives foreground handover/restart reconciliation,
  // and must not be overwritten by an identical manual retry.
  globalThis.__scheduleFixture.nativeRows = [{ connection: id, message: second, guard: contact.guard, phase: 'stored' }];
  await service.send(id, second);
  assert.equal(core(a, { operation: 'TransportDeliveries', id })[second].state, 'stored',
    'native receipt is imported before a foreground retry can queue the same message again');
  assert.ok(!reminders.has(second), 'durably stored messages no longer need a due reminder');
  assert.equal(sendCalls, 2, 'native reconciliation never creates a new MLS Send');
  globalThis.__scheduleFixture.nativeRows = [];
  assert.ok(!operations.some(op => ['Read', 'ReadAutomatic'].includes(op)), 'scheduler never opens messages');
  assert.ok(writes > 0);
} finally {
  release?.(); Date.now = dateNow; globalThis.setInterval = interval; globalThis.clearInterval = clear;
  delete globalThis.__scheduleFixture; a.free(); b.free();
}
const native = await readFile(new URL('modules/qyveil-ratchet-probe/ios/QyveilBackgroundTransport.swift', root), 'utf8');
assert.ok(native.includes('Function("scheduledReminderVersion") { 1 }'));
assert.ok(native.includes('UNTimeIntervalNotificationTrigger(timeInterval: max(1, at / 1000'));
assert.ok(native.includes('removePendingNotificationRequests(withIdentifiers: ids)'));
assert.ok(native.includes('removeDeliveredNotifications(withIdentifiers: ids)'));
const reminderCode = native.slice(native.indexOf('AsyncFunction("backgroundScheduleReminder")'), native.indexOf('AsyncFunction("backgroundStatus")'));
assert.ok(!reminderCode.includes('content.userInfo ='), 'reminders carry no contact or routing metadata');
assert.ok(reminderCode.includes('pending.count < 60'), 'do not silently exceed iOS pending-notification capacity');
console.log('PASS: scheduled service + real PQ engine, no early export/send, durable cancellation, storage/reminder failure, foreground resume and byte-identical retries; native reminder source guards.');

import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = await mkdtemp(path.join(os.tmpdir(), 'qyveil-rendezvous-'));
try {
  const modules = [
    ['verification', path.join(root, 'lib/remote-pairing/verification.ts')],
    ['session', path.join(root, 'lib/remote-pairing/session.ts')],
    ['rooms', path.join(root, '../api-server/src/remote-pairing/prototype.ts')],
  ];
  for (const [name, entry] of modules) await build({
    entryPoints: [entry], outfile: path.join(tmp, `${name}.mjs`), bundle: true, format: 'esm', platform: 'node',
  });
  await build({
    entryPoints: [path.join(root, '../api-server/src/remote-pairing/router.ts')],
    outfile: path.join(tmp, 'router.cjs'), bundle: true, format: 'cjs', platform: 'node',
  });
  const { PrototypeVerification: Proof, commitment, TAN_ALPHABET } = await import(pathToFileURL(path.join(tmp, 'verification.mjs')));
  const { PrototypeSession: Session } = await import(pathToFileURL(path.join(tmp, 'session.mjs')));
  const { PrototypeRooms: Rooms, parsePrototypeInput: parse,
    PROTOTYPE_TTL: TTL, PROTOTYPE_CLEANUP_INTERVAL: INTERVAL } = await import(pathToFileURL(path.join(tmp, 'rooms.mjs')));
  let checks = 0;
  const check = (condition, message) => { assert.ok(condition, message); checks++; };
  const fresh = () => new Uint8Array(randomBytes(32));
  const controlled = () => {
    let now = 1000, wall = 1000, next = 0, callback, unrefs = 0, clears = 0;
    const timer = { unref() { unrefs++; } };
    const scheduler = {
      setInterval(fn, interval) {
        assert.equal(interval, INTERVAL);
        assert.equal(callback, undefined, 'only one cleanup timer');
        callback = fn; next = now + interval;
        return timer;
      },
      clearInterval(value) { assert.equal(value, timer); callback = undefined; clears++; },
    };
    const rooms = new Rooms(() => now, () => wall);
    rooms.startCleanup(scheduler);
    const advance = n => {
      const target = now + n;
      while (callback && next <= target) {
        wall += next - now; now = next; next += INTERVAL; callback();
      }
      wall += target - now; now = target;
    };
    return { rooms, scheduler, advance, get unrefs() { return unrefs; }, get clears() { return clears; },
      rollback: clock => { if (clock === 'wall') wall = 0; else now = 0; },
      sweep: () => callback?.() };
  };
  const prepared = env => {
    const send = body => env.rooms.handle(parse(body));
    const a = send({ action: 'create', mode: 'contacts-v1' });
    const act = (p, action, data = {}) => send({ action, id: a.id, token: p.token, ...data });
    act(a, 'commit', { commitment: 'a'.repeat(96) });
    const b = send({ action: 'join', mode: 'contacts-v1', code: a.code });
    act(b, 'commit', { commitment: 'b'.repeat(96) });
    for (const p of [a, b]) act(p, 'reveal', { publicKey: '1'.repeat(64), nonce: '2'.repeat(64) });
    act(a, 'payload', { payload: '3'.repeat(50000) });
    act(b, 'payload', { payload: '4'.repeat(50000) });
    return { a, b, act };
  };
  {
    const env = controlled(), { rooms } = env;
    rooms.startCleanup(env.scheduler);
    check(env.unrefs === 1, 'cleanup starts idempotently and does not keep process alive');
    const first = rooms.handle(parse({ action: 'create' }));
    env.advance(1);
    const second = prepared(env);
    env.advance(TTL - 1);
    check(!rooms.rooms.has(first.id) && !rooms.codes.has(first.code), 'idle expiry removes room and invitation without a request');
    check(rooms.rooms.has(second.a.id), 'cleanup does not expire newer room early');
    env.advance(INTERVAL);
    check(rooms.rooms.size === 0 && rooms.codes.size === 0, 'idle joined room and participant references removed within one interval');
    assert.throws(() => second.act(second.b, 'poll'), e => e.status === 410); checks++;
    assert.throws(() => rooms.handle(parse({ action: 'join', code: first.code })), e => e.status === 409); checks++;
    rooms.dispose();
    rooms.dispose();
    rooms.startCleanup(env.scheduler);
    check(env.clears === 1, 'dispose clears timer once and cannot restart disposed store');
    assert.throws(() => rooms.handle(parse({ action: 'create' })), e => e.status === 503); checks++;
  }
  for (const reason of ['attempts', 'cancel']) {
    const env = controlled(), { a, b, act } = prepared(env);
    act(b, 'attempt', { attempt: 1, confirmation: 'b'.repeat(96) });
    env.advance(12_345);
    let result;
    if (reason === 'attempts') {
      for (let attempt = 1; attempt <= 3; attempt++) result = act(a, 'attempt', { attempt });
    } else result = act(a, 'cancel');
    check(result.closed, `${reason}: closed immediately`);
    const room = env.rooms.rooms.get(a.id);
    check(room.code === '' && env.rooms.codes.size === 0, `${reason}: invitation reference released`);
    for (const p of [room.a, room.b]) {
      check(['commitment', 'reveal', 'payload', 'confirmation'].every(key => !Object.hasOwn(p, key)),
        `${reason}: participant material actually removed, not only hidden in snapshots`);
    }
    assert.throws(() => act(b, 'poll'), e => e.status === 410); checks++;
    assert.throws(() => act(a, 'attempt', { attempt: 1 }), e => e.status === 410); checks++;
    check(act(a, 'cancel').closed, `${reason}: cancellation is idempotent`);
    env.advance(TTL - 12_345);
    check(env.rooms.rooms.size === 0, `${reason}: tombstone expires at original deadline`);
    env.rooms.dispose();
  }
  {
    const env = controlled(), { a, b, act } = prepared(env);
    const confirmation = 'a'.repeat(96);
    env.advance(TTL - 2);
    act(a, 'attempt', { attempt: 1, confirmation });
    const done = act(b, 'attempt', { attempt: 1, confirmation: 'b'.repeat(96) });
    check(!done.closed && done.a.confirmation === confirmation, 'mutual completion does not close room prematurely');
    env.advance(1);
    const receipt = act(a, 'poll');
    check(receipt.b.confirmation === 'b'.repeat(96) && receipt.a.payload === '3'.repeat(50000)
      && receipt.b.reveal && receipt.remainingMs === 1, 'finishing peer retains receipt and bound transcript until original deadline');
    check(act(b, 'attempt', { attempt: 1, confirmation: 'b'.repeat(96) }).remainingMs === 1,
      'successful retry is idempotent and never extends deadline');
    env.advance(1);
    check(env.rooms.rooms.size === 0 && env.rooms.codes.size === 0, 'successful room also expires without a follow-up request');
    env.rooms.dispose();
  }
  for (const clock of ['wall', 'monotonic']) {
    const env = controlled();
    env.rooms.handle(parse({ action: 'create' }));
    env.rollback(clock); env.sweep();
    check(env.rooms.rooms.size === 0 && env.rooms.codes.size === 0, `${clock} rollback fails closed in scheduled sweep`);
    env.rooms.dispose();
  }
  {
    const env = controlled();
    const { a } = prepared(env);
    env.rooms.dispose(); env.advance(TTL);
    check(env.rooms.rooms.size === 0 && env.rooms.codes.size === 0 && env.clears === 1,
      'shutdown releases live rooms and invitations immediately');
    assert.throws(() => env.rooms.handle(parse({ action: 'poll', id: a.id, token: a.token })), e => e.status === 503); checks++;
  }
  {
    const env = controlled();
    for (let i = 0; i < 256; i++) env.rooms.handle(parse({ action: 'create' }));
    assert.throws(() => env.rooms.handle(parse({ action: 'create' })), e => e.status === 503); checks++;
    check(env.rooms.rooms.size === 256 && env.rooms.codes.size === 256, 'capacity remains bounded to 256 rooms and invitation entries');
    env.advance(TTL);
    check(env.rooms.rooms.size === 0 && env.rooms.codes.size === 0, 'idle sweep releases full capacity without another request');
    check(env.rooms.handle(parse({ action: 'create' })).remainingMs === TTL, 'expired capacity is reusable');
    env.rooms.dispose();
  }
  {
    // Exercise actual router lifecycle wiring without opening a network listener.
    const { default: routerModule } = await import(pathToFileURL(path.join(tmp, 'router.cjs')));
    const originalSet = globalThis.setInterval, originalClear = globalThis.clearInterval;
    let starts = 0, stops = 0, unrefs = 0;
    const timer = { unref() { unrefs++; } };
    globalThis.setInterval = (_fn, interval) => { assert.equal(interval, INTERVAL); starts++; return timer; };
    globalThis.clearInterval = value => { assert.equal(value, timer); stops++; };
    try {
      const server = createServer();
      const stop = routerModule.startRemotePairing(server);
      check(starts === 1 && unrefs === 1 && server.listenerCount('close') === 1, 'router starts unreferenced cleanup and attaches server-close hook');
      server.emit('close'); stop();
      check(stops === 1 && server.listenerCount('close') === 0, 'server close stops maintenance and removes lifecycle hook');
      const index = await readFile(path.join(root, '../api-server/src/index.ts'), 'utf8');
      check(index.includes('const stopRemotePairing = startRemotePairing(server)')
        && /shuttingDown = true;\s+stopRemotePairing\(\)/.test(index),
      'process signal shutdown stops rendezvous before waiting for server close');
    } finally {
      globalThis.setInterval = originalSet; globalThis.clearInterval = originalClear;
    }
  }
  const make = () => {
    let time = 1000;
    const rooms = new Rooms(() => time, () => time);
    const requests = [];
    const request = async body => { requests.push(structuredClone(body)); return rooms.handle(parse(body)); };
    const a = new Session(request, fresh, () => {}, () => time, () => time);
    const b = new Session(request, fresh, () => {}, () => time, () => time);
    return { rooms, request, requests, a, b, advance: n => { time += n; } };
  };
  const exchange = async env => {
    await env.a.start();
    check(env.a.state.phase === 'waiting', 'creator waits, not confirmed');
    await env.b.start(env.a.state.invitation);
    await env.a.tick(); await env.b.tick(); await env.a.tick();
    check(env.a.state.phase === 'verify' && env.b.state.phase === 'verify', 'both reach mutual TAN verification');
    check(env.a.state.tan.length === 8 && env.b.state.tan.length === 8, 'eight-character TANs');
    check([...env.a.state.tan + env.b.state.tan].every(c => TAN_ALPHABET.includes(c)), 'exact requested alphabet');
  };
  {
    const env = make(); await exchange(env);
    const aTan = env.a.state.tan, bTan = env.b.state.tan;
    await env.a.verify(bTan);
    check(env.a.state.phase === 'verify' && env.a.state.ownConfirmed, 'one local confirmation cannot complete pairing');
    await env.b.verify(aTan); await env.a.tick();
    check(env.a.state.phase === 'complete' && env.b.state.phase === 'complete', 'both mutually verify and authenticate completion');
    check(!env.a.state.tan && !env.b.state.tan, 'completed display no longer exposes TAN');
    check(env.requests.every(r => !Object.hasOwn(r, 'tan')), 'typed and displayed TANs never uploaded');
    check(env.requests.every(r => !Object.hasOwn(r, 'privateKey')), 'private keys never uploaded');
    const other = env.b.state.phase;
    env.a.dispose(); check(env.b.state.phase === other, 'closing a completed side does not cancel peer');
    env.b.dispose();
  }
  {
    const env = make(); await exchange(env);
    const aTan = env.a.state.tan, bTan = env.b.state.tan;
    await env.a.verify(bTan);
    await env.b.verify(aTan);
    check(env.b.state.phase === 'complete', 'second confirmer completes first');
    env.b.dispose();
    env.advance(5_000);
    await env.a.tick();
    check(env.a.state.phase === 'complete', 'completed page can leave while delayed peer still retrieves final receipt');
    env.a.dispose();
  }
  {
    const env = make(); await exchange(env);
    const right = env.b.state.tan, wrong = (right[0] === '0' ? '1' : '0') + right.slice(1);
    await env.a.verify(wrong); check(env.a.state.attemptsLeft === 2 && env.a.state.phase === 'verify', 'first wrong TAN leaves two attempts');
    await env.a.tick(); check(env.a.state.attemptsLeft === 2, 'poll does not reset attempts');
    await env.a.verify(wrong); check(env.a.state.attemptsLeft === 1, 'second wrong TAN leaves one attempt');
    await env.a.verify(wrong); check(env.a.state.phase === 'error' && env.a.state.error === 'attempts', 'third wrong TAN closes experiment');
    await env.b.tick(); check(env.b.state.phase === 'error', 'peer cannot continue exhausted session');
    env.a.dispose(); env.b.dispose();
  }
  {
    const env = make(); await exchange(env);
    const aTan = env.a.state.tan, bTan = env.b.state.tan;
    env.a.setActive(false);
    await env.a.verify(bTan);
    check(!env.a.state.ownConfirmed && env.a.state.attemptsLeft === 3, 'inactive app cannot submit verification');
    await env.b.verify(aTan);
    await env.a.tick();
    check(env.a.state.phase !== 'complete', 'inactive app cannot complete through polling');
    env.a.setActive(true); await env.a.verify(bTan);
    check(env.a.state.phase === 'complete', 'active return can complete within original deadline');
    env.a.dispose(); env.b.dispose();
  }
  {
    const env = make(); await exchange(env);
    const right = env.b.state.tan, wrong = (right[0] === '0' ? '1' : '0') + right.slice(1);
    await env.a.verify(wrong); await env.a.verify(wrong); await env.a.verify(right);
    check(env.a.state.ownConfirmed && env.a.state.attemptsLeft === 0, 'correct third attempt is allowed');
    env.a.dispose(); env.b.dispose();
  }
  {
    const env = make(); await exchange(env);
    env.advance(300_000);
    await env.a.verify(env.b.state.tan);
    check(env.a.state.phase === 'error' && env.a.state.error === 'expired', 'deadline enforced even before next poll');
    await env.b.tick(); check(env.b.state.phase === 'error', 'both expire at fixed deadline');
    env.a.dispose(); env.b.dispose();
  }
  {
    const env = make(); await env.a.start(); const invite = env.a.state.invitation;
    env.a.dispose(); await env.b.start(invite);
    check(env.b.state.phase === 'error', 'creator cancellation invalidates invitation');
    env.b.dispose();
  }
  {
    const env = make(); await exchange(env);
    await env.a.verify(env.b.state.tan); env.a.dispose(); await env.b.tick();
    check(env.b.state.phase === 'error', 'creator departure before mutual completion cancels room');
    env.b.dispose();
  }
  {
    const rooms = new Rooms(), first = rooms.handle(parse({ action: 'create' }));
    assert.throws(() => rooms.handle(parse({ action: 'join', code: first.code })));
    checks++;
    rooms.handle(parse({ action: 'commit', id: first.id, token: first.token, commitment: 'a'.repeat(96) }));
    const joined = rooms.handle(parse({ action: 'join', code: first.code }));
    assert.throws(() => rooms.handle(parse({ action: 'join', code: first.code }))); checks++;
    assert.throws(() => rooms.handle(parse({ action: 'poll', id: first.id, token: joined.token.replace(/./g, '0') }))); checks++;
    assert.throws(() => rooms.handle(parse({ action: 'reveal', id: first.id, token: first.token, publicKey: '1'.repeat(64), nonce: '2'.repeat(64) }))); checks++;
    assert.throws(() => rooms.handle(parse({ action: 'commit', id: first.id, token: first.token, commitment: 'b'.repeat(96) }))); checks++;
    check(!JSON.stringify(rooms.handle(parse({ action: 'poll', id: first.id, token: first.token }))).includes(joined.token), 'poll never exposes peer capability');
    for (const body of [{ action: 'constructor' }, { action: 'poll', id: 'x', token: 'x' },
      { action: 'create', arbitrary: true }, { action: 'join', code: 'I'.repeat(12) },
      { action: 'attempt', id: first.id, token: first.token, attempt: 4 }]) {
      assert.throws(() => parse(body)); checks++;
    }
  }
  {
    let now = 10, wall = 10;
    const rooms = new Rooms(() => now, () => wall);
    const s = rooms.handle(parse({ action: 'create' }));
    now = 20; wall = 9;
    assert.throws(() => rooms.handle(parse({ action: 'poll', id: s.id, token: s.token }))); checks++;
  }
  {
    const id = 'f'.repeat(32), a = new Proof(id, 'a', fresh(), fresh()), b = new Proof(id, 'b', fresh(), fresh());
    const original = b.commitment;
    assert.throws(() => a.accept({ ...b.reveal, nonce: '0'.repeat(64) }, original)); checks++;
    assert.throws(() => a.accept(b.reveal, commitment(id, 'a', b.reveal))); checks++;
    a.accept(b.reveal, original); b.accept(a.reveal, a.commitment);
    check(a.tan('a') === b.tan('a') && a.tan('b') === b.tan('b'), 'both derive identical role-bound TANs');
    check(a.confirmation('a') !== a.confirmation('b'), 'confirmation cannot be reflected across roles');
    check(!a.checkConfirmation('0'.repeat(96), 'b'), 'forged peer completion rejected');
    const c = new Proof(id, 'b', fresh(), fresh());
    assert.throws(() => a.accept(c.reveal, c.commitment)); checks++;
    a.destroy(); b.destroy(); c.destroy();
    assert.throws(() => a.tan('a')); checks++;
  }
  {
    const env = make();
    // A malicious server may relay bytes but may not reset local attempt
    // counters or substitute a commitment without forcing a closed failure.
    let tamper = false;
    const request = async body => {
      const s = await env.request(body);
      return tamper && body.action === 'poll' ? { ...s, a: { ...s.a, attempts: 0 } } : s;
    };
    const a = new Session(request, fresh, () => {});
    await a.start(); await env.b.start(a.state.invitation);
    await a.tick(); await env.b.tick(); await a.tick();
    const right = env.b.state.tan, wrong = (right[0] === '0' ? '1' : '0') + right.slice(1);
    await a.verify(wrong); tamper = true; await a.tick();
    check(a.state.phase === 'error', 'server cannot reset local TAN attempt counter');
    a.dispose(); env.b.dispose();
  }
  {
    const env = make(); let tamper = false;
    const request = async body => {
      const s = await env.request(body);
      if (tamper && body.action === 'poll' && s.b) return {
        ...s, b: { ...s.b, confirmation: '0'.repeat(96) },
      };
      return s;
    };
    const a = new Session(request, fresh, () => {});
    await a.start(); await env.b.start(a.state.invitation);
    await a.tick(); await env.b.tick(); await a.tick();
    await a.verify(env.b.state.tan); tamper = true; await a.tick();
    check(a.state.phase === 'error', 'server cannot forge peer completion');
    a.dispose(); env.b.dispose();
  }
  {
    const sessionSource = await readFile(path.join(root, 'lib/remote-pairing/session.ts'), 'utf8');
    const cryptoSource = await readFile(path.join(root, 'lib/remote-pairing/verification.ts'), 'utf8');
    check(!/ratchet-lab|browser-ratchet|VaultProvider|operation:\s*['"]Confirm/.test(sessionSource + cryptoSource),
      'prototype cannot import or confirm production contacts');
    const settings = await readFile(path.join(root, 'components/RemotePairingSettings.tsx'), 'utf8');
    check(settings.includes('remotePairingPrototype === true'), 'setting defaults off without a saved opt-in');
  }
  console.log(`PASS: rendezvous prototype (${checks} checks); no PQ or production-pairing qualification claimed.`);
} finally {
  await rm(tmp, { recursive: true, force: true });
}

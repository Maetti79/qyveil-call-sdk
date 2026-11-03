import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import { getRandomBytes } from 'expo-crypto';
import { bytesToHex } from '@noble/hashes/utils.js';
import { base64urlnopad } from '@scure/base';
import { labRequest } from '../ratchet-lab';
import { renewalActivity } from '../renewal-activity';
import { transportService } from '../transport/service';
import { callBus, type CallLink } from './bus';
import { callPreferences } from './preferences';
import { idleCall, type CallMode, type CallState } from './state';
import { callSetupMessage } from './setup-errors';
import { SystemCallError, systemDiagnostic } from './system-errors';
import { parseAudioDiagnostics } from './audio-diagnostics';
import { parseCallSignal, callContext, deriveCallMaterial, callProof, verifyCallProof, type CallSignal } from './protocol';

type NativeCalls = {
  liveCallVersion(): number;
  callCommand(value: Record<string, unknown>): Promise<Record<string, unknown>>;
  addListener(event: 'callEvent', fn: (value: Record<string, unknown>) => void): { remove(): void };
  systemCallVersion?(): number;
  systemCallCommand?(value: Record<string, unknown>): Promise<Record<string, unknown>>;
  systemCallPending?(): Promise<Record<string, unknown>>;
  systemCallPreferences?(audio: boolean, video: boolean): Promise<Record<string, unknown>>;
};
type Active = {
  id: string; connection: string; name: string; caller: boolean; mode: CallMode;
  link?: CallLink; nonceA: string; nonceB: string; offer: string; answer: string;
  confirmation?: Uint8Array; context?: string; epoch?: number; remote: boolean;
  stage: 'link' | 'offer' | 'incoming' | 'accepting' | 'answer' | 'confirm' | 'ready' | 'active';
  ice: unknown[]; localICE: unknown[]; signalReady: boolean; expires: number;
  systemConnected?: boolean;
  remoteRing?: boolean; stopRingWatch?: () => void;
  releaseRenewalActivity?: () => void;
};
const listeners = new Set<() => void>();
let state: CallState = idleCall, active: Active | undefined;
let native: NativeCalls | null = null, initialized = false, awake = false, engineReady = false;
let lifecycle = 0;
let timer: ReturnType<typeof setTimeout> | undefined, incoming = Promise.resolve();
let pendingSystem: {id: string; mode: CallMode; session: string; expires: number} | undefined;
const endedSystem = new Map<string, number>();
function systemRetired(id: string) {
  for (const [key, until] of endedSystem) if (until <= Date.now()) endedSystem.delete(key);
  return endedSystem.has(id);
}
function retireSystem(id: string) {
  systemRetired(id);
  endedSystem.set(id, Date.now() + 150000);
  if (endedSystem.size > 256) endedSystem.delete(endedSystem.keys().next().value!);
}
const seen = new Map<string, number>();
const randomHex = (length: number) => bytesToHex(getRandomBytes(length));
function update(value: Partial<CallState>) {
  state = { ...state, ...value };
  for (const fn of listeners) fn();
}
async function command(value: Record<string, unknown>) {
  if (!native) throw Error('New iOS build required for live calls');
  return native.callCommand({ ...value, callId: value.callId ?? active?.id ?? '' });
}
async function system(c: Active, action: 'start' | 'incoming' | 'answer' | 'authorize' | 'connected' | 'mute' | 'end',
  extra: Record<string, unknown> = {}) {
  // Older signed builds keep their existing foreground-only bridge. A declared
  // but incompatible/broken CallKit implementation must fail, never fall back.
  if (!native?.systemCallVersion) return;
  if (native.systemCallVersion() !== 1 || !native.systemCallCommand)
    throw new SystemCallError(action,{message:'bridge-unavailable'});
  try {
    const result = await native.systemCallCommand({ ...extra, action, callId: c.id, mode: c.mode,
      expires: c.expires, ...(c.link ? {session:c.link.session} : {}) });
    const field = action === 'incoming' ? 'reported' : action === 'authorize' ? 'authorized'
      : action === 'connected' ? 'connected' : action === 'end' ? 'ended' : 'requested';
    if (result?.[field] !== true) throw {message:'invalid-response'};
    return result;
  } catch (error) { throw new SystemCallError(action,error); }
}
async function syncSystemPreferences() {
  if (!native?.systemCallPreferences) return;
  const value = callPreferences.current();
  const result = await native.systemCallPreferences(value.audio,value.video);
  if (result.configured !== true) throw Error('System call control failed');
}
async function connected(c: Active) {
  if (active !== c || c.stage !== 'active' || c.systemConnected) return;
  c.systemConnected = true;
  await system(c, 'connected'); current(c);
  c.stopRingWatch?.(); c.stopRingWatch = undefined;
  update({ phase: 'active', startedAt: Date.now() });
}
function current(c: Active) {
  if (!awake || active !== c) throw Error('Call is no longer active');
  if (!callPreferences.current()[c.mode]) throw Error('Call type was disabled');
}
function send(c: Active, value: Record<string, unknown>) {
  // Revocation must still send an authenticated rejection/end before teardown.
  if (!awake || active !== c) throw Error('Call is no longer active');
  if (!c.link) throw Error('Call signaling unavailable');
  c.link.send({ v: 1, id: c.id, ...value });
}
function close(phase: 'ended' | 'error', error?: string, notify = true) {
  const c = active;
  if (c) retireSystem(c.id);
  else if (pendingSystem) retireSystem(pendingSystem.id);
  if (c && notify) { try { send(c, { kind: 'end' }); } catch { /* Local close is unconditional. */ } }
  active = undefined;
  clearTimeout(timer); timer = undefined;
  if (c) {
    void system(c, 'end', { failed: phase === 'error' }).catch(() => {});
    c.confirmation?.fill(0); c.ice.length = 0; c.localICE.length = 0;
    c.offer = ''; c.answer = ''; callBus.release(c.connection);
    c.stopRingWatch?.();
    if (c.remoteRing) void transportService.endCall?.(c.connection,c.id).catch(() => {});
  } else if (pendingSystem) {
    void native?.systemCallCommand?.({action:'end',callId:pendingSystem.id}).catch(() => {});
  }
  pendingSystem = undefined;
  renewalActivity.setSystemPending(false);
  void command({ action: 'stop', callId: c?.id ?? '' }).catch(() => {})
    .finally(() => c?.releaseRenewalActivity?.());
  update({ phase, error, audioDiagnostics: undefined, systemDiagnostic: undefined });
}
function fail(error: unknown) {
  // User-facing fixed errors only. No SDP, TURN credentials, keys or provider internals.
  close('error', typeof error === 'string' ? error : 'Call could not be secured or connected');
}
function failSystem(error: unknown, action: unknown) {
  fail('System call control failed');
  update({systemDiagnostic:systemDiagnostic(error,action)});
}
function deadline(ms: number) {
  clearTimeout(timer);
  timer = setTimeout(() => fail('Call timed out'), ms);
}
async function prepare(c: Active) {
  current(c);
  if (!c.link) throw Error('Missing call signaling');
  await command({ action: 'prepare', callId: c.id, mode: c.mode, caller: c.caller, iceServers: c.link.iceServers });
  current(c);
}
async function localDescription(c: Active, type: 'offer' | 'answer') {
  const result = await command({ action: type }); current(c);
  if (typeof result.sdp !== 'string' || result.sdp.length > 7500) throw Error('Call SDP limit exceeded');
  return result.sdp;
}
async function remoteDescription(c: Active, type: 'offer' | 'answer', sdp: string) {
  await command({ action: 'remote', type, sdp }); current(c); c.remote = true;
  for (const candidate of c.ice.splice(0)) {
    await command({ action: 'candidate', candidate }); current(c);
  }
}
function flushICE(c: Active) {
  c.signalReady = true;
  for (const candidate of c.localICE.splice(0)) send(c, { kind: 'ice', candidate });
}
async function install(c: Active) {
  current(c);
  const link = c.link!;
  const context = callContext({
    connection: c.connection, session: link.session,
    caller: c.caller ? link.own : link.peer, callee: c.caller ? link.peer : link.own,
    id: c.id, nonceA: c.nonceA, nonceB: c.nonceB, mode: c.mode,
    offer: c.offer, answer: c.answer,
  });
  const exported = await labRequest<{ key: string; epoch: number; own: string; peer: string }>(
    { operation: 'CallExport', id: c.connection, context }, true);
  current(c);
  if (exported.own !== link.own || exported.peer !== link.peer ||
      !Number.isSafeInteger(exported.epoch) || exported.epoch < 0) throw Error('Call identity mismatch');
  const root = base64urlnopad.decode(exported.key);
  exported.key = '';
  try {
    const material = deriveCallMaterial(root, context);
    c.confirmation = material.confirmation; c.context = context; c.epoch = exported.epoch;
    try { await command({ action: 'install', keys: material.tracks }); }
    finally { for (const name of Object.keys(material.tracks)) material.tracks[name] = ''; }
    current(c);
  } finally { root.fill(0); }
}
async function activate(c: Active) {
  current(c);
  const result = await command({ action: 'activate' }); current(c);
  c.stage = 'active'; c.confirmation?.fill(0); c.confirmation = undefined;
  if (result.connected === true) await connected(c);
  // Finite session lifetime, with disconnect/expiry fail-closed by the transport.
  deadline(60 * 60 * 1000);
}
async function beginOffer(c: Active) {
  if (c.stage !== 'link') return;
  c.stage = 'offer';
  await prepare(c);
  c.offer = await localDescription(c, 'offer');
  // Preserve the exact expiry bound to the native/server ring.
  if (c.expires <= Date.now()) throw Error('Call timed out');
  send(c, { kind: 'offer', mode: c.mode, nonce: c.nonceA, expires: c.expires, sdp: c.offer });
  flushICE(c); update({ phase: 'ringing' }); deadline(Math.max(1,c.expires-Date.now()));
}
async function receive(link: CallLink, raw: unknown) {
  const message = parseCallSignal(raw);
  if (!awake || !engineReady) return;
  if (message.kind === 'offer') {
    const seenId = `${link.session}:${message.id}`;
    for (const [id, expires] of seen) if (expires < Date.now()) seen.delete(id);
    if (seen.has(seenId)) return;
    if (seen.size >= 256) { link.send({ v: 1, id: message.id, kind: 'reject', reason: 'unavailable' }); return; }
    seen.set(seenId, message.expires as number);
    const mode = message.mode as CallMode;
    if (pendingSystem && (pendingSystem.id !== message.id || pendingSystem.session !== link.session
      || pendingSystem.mode !== mode || pendingSystem.expires !== message.expires)) {
      link.send({v:1,id:message.id,kind:'reject',reason:'busy'}); return;
    }
    if (!callPreferences.current()[mode] || active) {
      link.send({ v: 1, id: message.id, kind: 'reject', reason: active ? 'busy' : 'disabled' }); return;
    }
    let releaseRenewalActivity: () => void;
    try { releaseRenewalActivity = renewalActivity.holdCall(); }
    catch {
      try { link.send({v:1,id:message.id,kind:'reject',reason:'busy'}); }
      finally { if (pendingSystem?.id === message.id) close('ended', undefined, false); }
      return;
    }
    active = {
      id: message.id, connection: link.connection, name: '', caller: false, mode, link,
      nonceA: message.nonce as string, nonceB: '', offer: message.sdp as string, answer: '',
      remote: false, stage: 'incoming', ice: [], localICE: [], signalReady: false,
      expires: message.expires as number,
      releaseRenewalActivity,
    };
    // Resolve a local name only, never trust a display name from the caller.
    const c = active;
    deadline(Math.max(1, c.expires - Date.now()));
    let systemAnswered = false;
    try { const result = await system(c, 'incoming'); current(c); systemAnswered = result?.answered === true; }
    catch (error) { if (active === c) failSystem(error,'incoming'); return; }
    if (c.stage === 'incoming') update({ phase: 'incoming', connection: link.connection, mode, name: '',
      error: undefined, muted: false, camera: mode === 'video', speaker: mode === 'video', startedAt: undefined, audioDiagnostics: undefined });
    try {
      const list = await labRequest<{ connections: { id: string; name?: string }[] }>({ operation: 'List' }, true);
      if (active === c) { c.name = list.connections.find(p => p.id === c.connection)?.name || ''; update({ name: c.name }); }
    } catch { /* Display uses localized generic contact name. */ }
    if (active === c) { pendingSystem = undefined; renewalActivity.setSystemPending(false); }
    if (systemAnswered && active === c && c.stage === 'incoming') await liveCalls.accept(true);
    return;
  }
  const c = active;
  if (!c || c.id !== message.id || c.link !== link) return;
  if (message.kind === 'end') { close('ended', undefined, false); return; }
  if (message.kind === 'reject') {
    close('error', message.reason === 'disabled' ? 'The recipient disabled this call type'
      : message.reason === 'busy' ? 'The recipient is already in a call'
      : message.reason === 'declined' ? 'The call was declined' : 'The recipient cannot accept calls', false);
    return;
  }
  if (message.kind === 'ice') {
    if (c.ice.length >= 64) throw Error('Too many call ICE candidates');
    if (c.remote) { await command({ action: 'candidate', candidate: message.candidate }); current(c); }
    else c.ice.push(message.candidate);
    return;
  }
  if (message.kind === 'answer' && c.caller && c.stage === 'offer') {
    c.stage = 'confirm'; c.nonceB = message.nonce as string; c.answer = message.sdp as string;
    update({ phase: 'securing' });
    await remoteDescription(c, 'answer', c.answer);
    await install(c);
    if (c.epoch !== message.epoch ||
        !verifyCallProof(c.confirmation!, c.context!, 'callee', message.proof)) throw Error('Call key confirmation failed');
    send(c, { kind: 'confirm', proof: callProof(c.confirmation!, c.context!, 'caller') });
    deadline(30000); return;
  }
  if (message.kind === 'confirm' && !c.caller && c.stage === 'answer') {
    if (!verifyCallProof(c.confirmation!, c.context!, 'caller', message.proof)) throw Error('Call key confirmation failed');
    send(c, { kind: 'ready', proof: callProof(c.confirmation!, c.context!, 'ready') });
    await activate(c); return;
  }
  if (message.kind === 'ready' && c.caller && c.stage === 'confirm') {
    if (!verifyCallProof(c.confirmation!, c.context!, 'ready', message.proof)) throw Error('Call key confirmation failed');
    await activate(c); return;
  }
  // No renegotiation or fallback on unrecognized/out-of-order security messages.
  throw Error('Out-of-order call signal');
}
function nativeEvent(event: Record<string, unknown>) {
  if ((event.type === 'system-end' || event.type === 'system-failure') &&
      typeof event.callId === 'string' && /^[a-f0-9]{32}$/.test(event.callId)) retireSystem(event.callId);
  if (!active && pendingSystem?.id === event.callId &&
      (event.type === 'system-end' || event.type === 'system-failure')) {
    close('ended',undefined,false); return;
  }
  const c = active;
  if (!c || event.callId !== c.id || !awake) return;
  if (typeof event.type === 'string' && event.type.startsWith('system-') && native?.systemCallVersion?.() === 1) {
    if (event.type === 'system-answer' && !c.caller && c.stage === 'incoming') void liveCalls.accept(true);
    else if (event.type === 'system-end') {
      if (c.stage === 'incoming') liveCalls.decline(); else liveCalls.hangup();
    } else if (event.type === 'system-failure') failSystem({message:event.reason},event.action);
    else if (event.type === 'system-muted' && c.stage === 'active' && typeof event.muted === 'boolean') update({ muted: event.muted });
    return;
  }
  if (event.type === 'failure') { fail('Call media protection or connection failed'); return; }
  if (event.type === 'connected') {
    // Native connected can arrive while activate() is awaiting its promise.
    if (c.stage === 'active') void connected(c).catch(error => { if (active === c) failSystem(error,'connected'); });
    else if (c.stage === 'confirm' || c.stage === 'answer') {
      queueMicrotask(() => {
        if (active === c && c.stage === 'active') void connected(c).catch(error => { if (active === c) failSystem(error,'connected'); });
      });
    }
  }
  if (event.type === 'candidate') {
    try {
      if (c.signalReady) send(c, { kind: 'ice', candidate: event.candidate });
      else {
        if (c.localICE.length >= 64) throw Error('Too many call candidates');
        c.localICE.push(event.candidate);
      }
    } catch { fail('Call signaling failed'); }
  }
}
export const liveCalls = {
  getSnapshot: () => state,
  subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
  available: () => Platform.OS === 'ios' && native?.liveCallVersion?.() === 1 && engineReady,
  async initialize() {
    const mine = ++lifecycle;
    renewalActivity.setSystemPending(true);
    awake = true; engineReady = false;
    if (!initialized) {
      initialized = true;
      callPreferences.subscribe(() => {
        void syncSystemPreferences().catch(() => { engineReady = false; if (active) fail('System call control failed'); });
        const c = active;
        if (!c || callPreferences.current()[c.mode]) return;
        if (c.stage === 'incoming') {
          try { send(c, { kind: 'reject', reason: 'disabled' }); } catch { /* Local shutdown is unconditional. */ }
          close('ended', undefined, false);
        } else close('ended');
      });
      native = Platform.OS === 'ios' ? requireOptionalNativeModule<NativeCalls>('QyveilCallCandidate') : null;
      if (native?.liveCallVersion?.() === 1) native.addListener('callEvent', nativeEvent);
      callBus.subscribe(event => {
        if (event.type === 'close') {
          if (active?.link === event.link) fail('Peer-to-peer connection ended');
        } else if (event.type === 'open') {
          const c = active;
          if (c?.caller && c.connection === event.link.connection && c.stage === 'link') {
            c.link = event.link;
            void beginOffer(c).catch(() => { if (active === c) fail('Call setup failed'); });
          }
        } else {
          incoming = incoming.then(() => receive(event.link, event.value)).catch(error => {
            if (active?.link === event.link) {
              if (error instanceof SystemCallError) failSystem(error,'connected');
              else fail('Invalid or unverified call signal');
            }
          });
        }
      });
    }
    await callPreferences.load();
    if (!awake || mine !== lifecycle) return;
    await syncSystemPreferences();
    if (!awake || mine !== lifecycle) return;
    if (Platform.OS === 'ios' && native?.liveCallVersion?.() === 1) {
      let ready = false;
      try { ready = (await labRequest<{ version: number }>({ operation: 'CallStatus' }, true)).version === 1; }
      catch { /* A locked/unavailable MLS engine never authorizes media. */ }
      if (!awake || mine !== lifecycle) return;
      engineReady = ready;
    }
    if (!active && engineReady && native?.systemCallPending) {
      let value: Record<string, unknown>;
      try { value = await native.systemCallPending(); }
      catch {
        if (awake && mine === lifecycle) { engineReady = false; fail('System call control failed'); }
        return;
      }
      if (!awake || mine !== lifecycle || active) return;
      if (typeof value.callId === 'string' && systemRetired(value.callId)) {
        pendingSystem = undefined; renewalActivity.setSystemPending(false);
        clearTimeout(timer); timer = undefined;
        if (state.phase === 'connecting') update({phase:'ended'});
        return;
      }
      if (value.pending === true && typeof value.callId === 'string' && /^[a-f0-9]{32}$/.test(value.callId)
        && (value.mode === 'audio' || value.mode === 'video') && typeof value.session === 'string'
        && typeof value.expires === 'number' && Number.isSafeInteger(value.expires)
        && value.expires > Date.now() && value.expires <= Date.now()+120000) {
        pendingSystem = {id:value.callId,mode:value.mode,session:value.session,expires:value.expires};
        renewalActivity.setSystemPending(true);
        deadline(value.expires-Date.now());
        update({phase:'connecting',mode:value.mode,name:'',error:undefined});
      } else { pendingSystem = undefined; renewalActivity.setSystemPending(false); }
    }
    renewalActivity.setSystemPending(!!pendingSystem);
    update({});
  },
  choose(connection: string, name: string) {
    if (!awake || !liveCalls.available()) throw Error('New iOS build required for live calls');
    if (active || pendingSystem) throw Error('A call is already running');
    if (!callPreferences.current().audio && !callPreferences.current().video)
      throw Error('Enable this call type in Settings');
    // Opening the picker must not generate an offer, acquire a link, ask for
    // microphone/camera permission, or activate native capture.
    state = { ...idleCall, phase: 'selecting', connection, name };
    for (const fn of listeners) fn();
  },
  async start(connection: string, name: string, mode: CallMode) {
    if (!awake || !liveCalls.available()) throw Error('New iOS build required for live calls');
    if (!['audio', 'video'].includes(mode)) throw Error('Invalid call type');
    if (!callPreferences.current()[mode]) throw Error('Enable this call type in Settings');
    if (active || pendingSystem) throw Error('A call is already running');
    const releaseRenewalActivity = renewalActivity.holdCall();
    const c: Active = {
      id: randomHex(16), connection, name, mode, caller: true, nonceA: randomHex(32),
      nonceB: '', offer: '', answer: '', remote: false, stage: 'link',
      ice: [], localICE: [], signalReady: false, expires: Date.now() + 120000,
      releaseRenewalActivity,
    };
    active = c;
    update({ phase: 'connecting', connection, name, mode, muted: false, camera: mode === 'video', speaker: mode === 'video',
      startedAt: undefined, error: undefined, audioDiagnostics: undefined, systemDiagnostic: undefined });
    deadline(120000);
    try { await system(c, 'start'); current(c); await system(c, 'authorize'); current(c); }
    catch (error) { if (active === c) failSystem(error,'start'); return; }
    try {
      const existing = callBus.get(connection);
      if (!existing) {
        const ring = native?.systemCallPending ? {callId:c.id,mode:c.mode,expires:c.expires} : undefined;
        // The server may accept the ring even if its HTTP response is lost.
        // Retire attempted rings on failure too, not just acknowledged ones.
        c.remoteRing = !!ring;
        await transportService.openCall(connection,ring);
        if (!awake || active !== c) {
          callBus.release(connection);
          if (ring) void transportService.endCall(connection,c.id).catch(() => {});
          return;
        }
        if (ring) {
          const stop = await transportService.watchCall(connection,c.id,() => {
            if (active === c && c.stage !== 'active') close('ended',undefined,false);
          });
          if (active !== c || !awake || c.systemConnected) stop(); else c.stopRingWatch = stop;
        }
      }
      current(c);
      const link = callBus.get(connection);
      if (link && c.stage === 'link') { c.link = link; await beginOffer(c); }
    } catch (error) {
      if (active === c) fail(callSetupMessage(error));
      else if (c.remoteRing) void transportService.endCall(connection,c.id).catch(() => {});
    }
  },
  async accept(fromSystem = false) {
    const c = active;
    if (!c || c.stage !== 'incoming') return;
    if (Date.now() > c.expires || !callPreferences.current()[c.mode]) { liveCalls.decline(); return; }
    c.stage = 'accepting'; c.nonceB = randomHex(32); update({ phase: 'securing' }); deadline(60000);
    try {
      if (!fromSystem) { await system(c, 'answer'); current(c); }
      await system(c, 'authorize'); current(c);
      await prepare(c);
      await remoteDescription(c, 'offer', c.offer);
      c.answer = await localDescription(c, 'answer');
      await install(c); c.stage = 'answer';
      send(c, { kind: 'answer', nonce: c.nonceB, sdp: c.answer, epoch: c.epoch,
        proof: callProof(c.confirmation!, c.context!, 'callee') });
      flushICE(c);
    } catch (error) { if (active === c) {
      if (error instanceof SystemCallError) failSystem(error,'answer');
      else fail('Call permissions, media protection or key establishment failed');
    } }
  },
  decline() {
    if (active) { try { send(active, { kind: 'reject', reason: 'declined' }); } catch {} }
    close('ended', undefined, false);
  },
  hangup() { close('ended'); },
  async refreshAudioDiagnostics() {
    const c = active;
    if (c?.stage !== 'active') return;
    try {
      const result = await command({ action: 'audio-diagnostics', callId: c.id });
      const audioDiagnostics = parseAudioDiagnostics(result);
      if (active === c && c.stage === 'active') update({ audioDiagnostics });
    } catch {
      // Diagnostic failure must never interrupt protected media.
      if (active === c) update({ audioDiagnostics: undefined });
    }
  },
  suspend() { lifecycle++; awake = false; engineReady = false; if (active) close('ended', undefined, false); else {
    void command({ action: 'stop' }).catch(() => {});
    if (state.phase === 'selecting') { state = idleCall; for (const fn of listeners) fn(); }
  } },
  dismiss() { if (pendingSystem) close('ended',undefined,false);
    else if (!active) { state = idleCall; for (const fn of listeners) fn(); } },
  mute() { const c = active; if (c?.stage !== 'active') return; const muted = !state.muted;
    if (native?.systemCallVersion) {
      void system(c, 'mute', { muted }).catch(() => { if (active === c) fail('Microphone control failed'); });
      return;
    }
    void command({ action: 'mute', callId: c.id, muted }).then(() => { if (active === c) update({ muted }); })
      .catch(() => { if (active === c) fail('Microphone control failed'); }); },
  speaker() { const c = active; if (c?.stage !== 'active') return; const speaker = !state.speaker;
    void command({ action: 'speaker', callId: c.id, enabled: speaker }).then(() => { if (active === c) update({ speaker }); })
      .catch(() => { if (active === c) fail('Audio output control failed'); }); },
  camera() { const c = active; if (c?.stage !== 'active' || c.mode !== 'video') return; const camera = !state.camera;
    void command({ action: 'camera', callId: c.id, enabled: camera }).then(() => { if (active === c) update({ camera }); })
      .catch(() => { if (active === c) fail('Camera control failed'); }); },
  switchCamera() { const c = active; if (c?.stage === 'active' && c.mode === 'video')
    void command({ action: 'switch', callId: c.id }).catch(() => { if (active === c) fail('Camera switch failed'); }); },
};

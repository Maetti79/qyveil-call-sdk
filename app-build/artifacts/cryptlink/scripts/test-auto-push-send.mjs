import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';

// Exercise the actual Encrypt handler with a fake committed engine and transport.
// This verifies orchestration, not APNs/WebRTC/device delivery.
const source = await readFile(new URL('../components/RatchetScreen.tsx', import.meta.url), 'utf8');
const handler = source.slice(source.indexOf('  const send = (p:'), source.indexOf('  const openMsg ='));
assert(handler.includes('transportService.send'));
const js = ts.transpileModule(`${handler}\nglobalThis.invoke = send;`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText;

async function scenario({ enabled, engineError = false, transportError = false }) {
  const events = [];
  const draft = { current: null };
  let error;
  const sandbox = {
    t: (_de, en) => en, Hint: Error,
    opts: {}, optionsActive: () => false, messageOptionsAvailable: true,
    sendFields: () => ({}), optionsKey: () => '', NO_OPTIONS: {},
    draft, image: null, setImage: () => {}, text: 'Message body', Crypto: { randomUUID: () => 'stable-message-id' },
    pushOn: enabled, push: { reload: () => events.push('reload') },
    setText: value => events.push(`text:${value}`), setOpts: () => {},
    setOp: (key, op) => events.push(`error:${key}:${op.text}`),
    pushFailure: () => ({ state: 'error', text: 'transport failed' }),
    run: async (_key, _label, work) => { try { await work(); } catch (e) { error = e; } },
    labRequest: async request => {
      events.push('encrypt');
      assert.equal(request.id, 'contact-A');
      if (engineError) throw new Error('engine failed');
      events.push('committed');
      return { packet: 'existing-ciphertext' };
    },
    transportService: { send: async (id, message) => {
      assert.equal(id, 'contact-A');
      assert.equal(message, 'stablemessageid');
      assert.equal(draft.current, null, 'draft cleared after commit, before transport');
      assert(events.includes('committed'), 'never push before encryption commit');
      events.push('push');
      if (transportError) throw new Error('transport failed');
    } },
  };
  vm.createContext(sandbox); vm.runInContext(js, sandbox);
  await sandbox.invoke({ id: 'contact-A' });
  return { events, error, draft };
}
let result = await scenario({ enabled: true });
assert.deepEqual(result.events, ['encrypt', 'committed', 'text:', 'push', 'reload']);
result = await scenario({ enabled: false });
assert(!result.events.includes('push'));
result = await scenario({ enabled: true, engineError: true });
assert(result.error); assert(result.draft.current); assert(!result.events.includes('push'));
result = await scenario({ enabled: true, transportError: true });
assert.equal(result.error, undefined, 'transport failure must not become an encryption failure');
assert.equal(result.draft.current, null);
assert.equal(result.events.filter(x => x === 'encrypt').length, 1);
assert(result.events.includes('error:msg:stablemessageid:transport failed'));
console.log('PASS: auto Push after commit, disabled opt-out, encryption failure, and isolated transport failure.');

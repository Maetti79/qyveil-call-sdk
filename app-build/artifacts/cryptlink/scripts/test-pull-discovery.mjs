import assert from 'node:assert/strict';

// Reuses the reconnect suite's deterministic clock and real service bundler.
// Only device/network/RTC boundaries are replaced; discovery runs shipped code.
export async function testPullDiscovery({ compile, flush, advance, deferred, contact, getNow }) {
  const slow = deferred(), connections = [];
  const ids = ['1', '2', '3'].map(n => n.repeat(32));
  const contacts = Object.fromEntries(ids.map((id, i) => [id, {
    ...contact, connection: id, enabled: true, automatic: true,
    origin: i === 0 ? 'https://slow.invalid' : 'https://fast.invalid',
    remote: { address: ['b', 'c', 'd'][i].repeat(64) },
  }]));
  const offered = ids.slice(1).map((id, i) => ({
    id: `00000000-0000-0000-0000-00000000000${i + 1}`,
    peer: contacts[id].remote.address, expiresAt: getNow() + 120000,
    ttl: 120, iceServers: [],
  }));
  const pulls = new Map(), seen = new Set();
  let aborted = false;
  globalThis.__pullDiscovery = {
    noOffers: false,
    state: { contacts },
    credentials: { current: async () => contact.local },
    Client: class {
      constructor(origin) { this.origin = origin; }
      async pending() {
        pulls.set(this.origin, (pulls.get(this.origin) ?? 0) + 1);
        if (globalThis.__pullDiscovery.noOffers) return [];
        if (this.origin.includes('slow')) { this.waiting = true; return slow.promise; }
        // Repeated/unsolicited rows cannot become additional contact sessions.
        return [...offered, offered[0], { ...offered[0], peer: 'f'.repeat(64) }];
      }
      async exchangeRouting() { throw Error('Pull must precede an unnecessary discovery refresh'); }
      async createTransfer() { throw Error('No outgoing work: Pull must not create a request'); }
      async update() { throw Error('An active or unknown session must not be cancelled'); }
      stop() {
        if (this.waiting) { aborted = true; slow.reject(Error('aborted on stop')); }
      }
    },
    async engine(request) {
      assert.equal(request.operation, 'TransportDeliveries', 'discovery must not read/decrypt/send messages');
      return {};
    },
    createPeer: () => ({ close() {} }),
    async peerSession({ contact: c, session, live }) {
      assert(live()); assert.equal(session.peer, c.remote.address);
      assert(!seen.has(session.id), 'Push/Pull duplicate cannot start a second handshake');
      seen.add(session.id); connections.push(c.connection);
      let closed = false;
      return { close() { closed = true; }, isClosed: () => closed };
    },
  };
  const ref = 'globalThis.__pullDiscovery';
  const { transportService: service } = await compile('../lib/transport/service.ts', {
    'expo-crypto': 'export const getRandomBytes=n=>crypto.getRandomValues(new Uint8Array(n));',
    'expo/fetch': 'export const fetch=globalThis.fetch;',
    './credentials': `const a=${ref};export const transportAvailable=true;export const transportCredentials=a.credentials;
      export const loadTransportState=async()=>JSON.stringify(a.state);
      export const saveTransportState=async text=>{a.state=JSON.parse(text)};`,
    './client': `export const TransportClient=${ref}.Client;export class TransportClientError extends Error{}`,
    '../ratchet-lab': `export const labRequest=${ref}.engine;`,
    './inbox': 'export const grantTransportInbox=async()=>{};export const revokeTransportInbox=async()=>{};export const clearCiphertext=async()=>{};export const receiveTransportCiphertext=async()=>{};',
    './inbox-events': 'export const notifyCiphertextQueued=()=>{};',
    './rtc': `export const createPeer=${ref}.createPeer;`,
    './peer-session': `export const peerSession=${ref}.peerSession;`,
    './online-renewal': 'export const onlineRenewal=async()=>undefined;export const renewalNeedsConnection=async()=>false;',
    './background': 'export const setScheduledReminder=async()=>{};export const removeScheduledReminder=async()=>{};',
  });
  // A mounted worker alone is not permission to poll automatic routes.
  let release = service.start();
  try {
    await flush(); assert.equal(pulls.size, 0, 'local opt-out prevents automatic Pull');
    service.notePull(true);
    await advance(4000);
    assert.deepEqual(connections.sort(), ids.slice(1),
      'a stalled origin must not prevent either other contact from accepting a pulled request');
    assert.equal(pulls.get('https://fast.invalid'), 1, 'one Pull serves both contacts on the same origin');
    await advance(8000);
    assert.equal(connections.length, 2, 'active sessions and duplicate pending rows are not processed twice');
    release(); release = undefined;
    await flush();
    assert(aborted, 'foreground worker stop aborts its in-flight Pull');
    await advance(1000);
    assert.equal(connections.length, 2, 'stopped generations cannot open another connection');
    globalThis.__pullDiscovery.noOffers = true;
    globalThis.__pullDiscovery.state.contacts = { [ids[1]]: contacts[ids[1]] };
    release = service.start();
    await flush();
    const baseline = pulls.get('https://fast.invalid');
    await advance(299999);
    assert.equal(pulls.get('https://fast.invalid'), baseline,
      'worker ticks must not Pull again before five minutes');
    // The four-second worker cadence may run just after the five-minute boundary.
    await advance(4001);
    assert.equal(pulls.get('https://fast.invalid'), baseline + 1,
      'periodic Pull resumes after five minutes');
    console.log('PASS: real service pulls without a Push callback or discovery refresh, coalesces origins, isolates slow servers, deduplicates sessions and aborts on stop; local consent remains required.');
  } finally { release?.(); delete globalThis.__pullDiscovery; }
}

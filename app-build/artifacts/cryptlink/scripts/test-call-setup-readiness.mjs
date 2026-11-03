import assert from 'node:assert/strict';
import { build } from 'esbuild';

// Real service; isolated route/network/credential fixtures. No phone, live server
// or production storage is touched.
const h = { ready: false, rings: 0, exchange: null };
const contact = { connection: 'fixture', enabled: true, automatic: false,
  origin: 'https://fixture.invalid', local: {address:'a'.repeat(64)},
  remote: {address:'b'.repeat(64)},
  outbound: JSON.stringify({type:'qyveil-routing-v1',control:'fixture'}) };
h.state = {contacts:{fixture:contact}};
globalThis.__callSetupReadiness = h;
const base = 'const h=globalThis.__callSetupReadiness;';
const stubs = {
  'expo-crypto': 'export const getRandomBytes=n=>new Uint8Array(n);',
  'expo/fetch': 'export const fetch=()=>{throw Error("Real network forbidden")};',
  './credentials': `${base} export const transportAvailable=true;
    export const transportCredentials={current:async()=>h.state.contacts.fixture.local};
    export const loadTransportState=async()=>JSON.stringify(h.state);
    export const saveTransportState=async()=>{throw Error("Unexpected storage write")};`,
  './client': `${base} export class TransportClientError extends Error {}
    export class TransportClient {
      origin='https://fixture.invalid'; stop() {}
      async pending(){return []}
      async exchangeRouting(){if(h.exchange)await h.exchange;return {peerReady:h.ready}}
      async ring(){h.rings++}
    }`,
  '../ratchet-lab': 'export const labRequest=async()=>({});',
  './routing-discovery': 'export const routingSlot=()=>"fixture"; export const verifiedRoute=()=>{throw Error("Unexpected route")};',
  '../image-attachments/store': 'export const imageTransferPacket=async(c,m,p)=>p;',
  './inbox': 'export const grantTransportInbox=async()=>{};export const revokeTransportInbox=async()=>{};export const clearCiphertext=async()=>{};export const receiveTransportCiphertext=async()=>{};',
  './rtc': 'export const createPeer=()=>{throw Error("Unexpected media")};',
  './peer-session': 'export const peerSession=()=>{throw Error("Unexpected media")};',
  './online-renewal': 'export const onlineRenewal=async()=>undefined; export const renewalNeedsConnection=async()=>false;',
  './inbox-events': 'export const notifyCiphertextQueued=()=>{};',
  '../live-calls/bus': 'export const callBus={wanted:()=>false,request:()=>{}};',
};
let release;
try {
  const result = await build({
    entryPoints:[new URL('../lib/transport/service.ts',import.meta.url).pathname],
    bundle:true,write:false,platform:'node',format:'esm',
    plugins:[{name:'call-setup-fixtures',setup(b){
      b.onResolve({filter:/.*/},args=>Object.hasOwn(stubs,args.path)?{path:args.path,namespace:'fixture'}:undefined);
      b.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:stubs[args.path],loader:'js'}));
    }}],
  });
  const {transportService:service}=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
  release=service.start(); service.noteRegistration(true);
  const ring={callId:'c'.repeat(32),mode:'audio',expires:Date.now()+120000};
  await assert.rejects(service.openCall('fixture',ring),e=>e.reason==='peer');
  assert.equal(h.rings,0);
  h.ready=true;
  await service.openCall('fixture',ring);
  assert.equal(h.rings,1,'Fresh peer readiness replaces a cached not-ready result immediately');
  let finish;
  h.exchange=new Promise(resolve=>{finish=resolve});
  const pending=service.openCall('fixture',ring);
  await new Promise(resolve=>setImmediate(resolve));
  release(); release=undefined; finish();
  await assert.rejects(pending,e=>e.reason==='local');
  assert.equal(h.rings,1,'A delayed readiness response cannot send a ring after suspension');
  console.log('PASS call setup refreshes stale readiness and fails closed across suspension; isolated transport fixtures, not device evidence.');
} finally {
  release?.(); delete globalThis.__callSetupReadiness;
}

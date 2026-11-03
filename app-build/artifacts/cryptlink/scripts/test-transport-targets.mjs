import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';

const result=await build({entryPoints:[new URL('../../../lib/transport-protocol/src/index.ts',import.meta.url).pathname],
  bundle:true,write:false,platform:'node',format:'esm'});
const {assertRequestTarget,TRANSPORT_PREFIX:prefix}=await import(
  'data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
const swift=await readFile(new URL('../modules/qyveil-ratchet-probe/ios/QyveilTransportCredentialsModule.swift',import.meta.url),'utf8');
const helper=swift.slice(swift.indexOf('private func validTarget('),swift.indexOf('func proof('));
// Source parity check of the actual native lists/patterns; not an Apple runtime
// test or native Ed25519 signing evidence.
const lists=[...helper.matchAll(/\[("[^\n]*?)\]\.contains\(relative\)/g)].map(m=>JSON.parse('['+m[1]+']'));
assert.equal(lists.length,2);
const patterns=[...helper.matchAll(/#"\^(.*?)"#/g)].map(m=>new RegExp('^'+m[1]));
assert.equal(patterns.length,2);
assert(helper.includes('path.hasPrefix(prefix)'));
assert(helper.includes(String.raw`[\x00-\x20\x7f]`));
const nativeTarget=(method,path)=>{
  if(!path.startsWith(prefix)||/[\x00-\x20\x7f]/.test(path))return false;
  const relative=path.slice(prefix.length);
  return method==='WSS'?relative==='/signaling':method==='PUT'?lists[0].includes(relative):
    method==='POST'&&(lists[1].includes(relative)||patterns.some(p=>p.test(relative)));
};
const id='a'.repeat(32);
const valid=[['POST','/calls'],['POST',`/calls/${id}/status`],['POST',`/calls/${id}/end`],
  ['POST','/contacts/rendezvous'],['POST','/transfers/pending'],['PUT','/devices/push-subscription'],['WSS','/signaling']];
for(const [method,path]of valid){
  assert.doesNotThrow(()=>assertRequestTarget(method,prefix+path));
  assert.equal(nativeTarget(method,prefix+path),true,`Native signer must allow ${method} ${path}`);
}
const invalid=[
  ...['GET','PUT','DELETE','WSS'].map(method=>[method,prefix+'/calls']),
  ...['/calls/','/calls?x=1',`/calls/${id}`,`/calls/${id}/start`,`/calls/${id}/status?x=1`,
    `/calls/${id.toUpperCase()}/end`,`/calls/${id.slice(1)}/end`,`/calls/${id}a/end`,
    `/calls/${id}/end/`,`/calls/${id}/end\n`,`/calls/${id}/end\r`,`/calls/${id}/end\0`,
    `/calls/${id}/end/../status`].map(path=>['POST',prefix+path]),
  ['POST','https://example.invalid'+prefix+'/calls'],['POST','/evil'+prefix+'/calls'],
];
for(const [method,path]of invalid){
  assert.throws(()=>assertRequestTarget(method,path));
  assert.equal(nativeTarget(method,path),false,`Native signer must reject ${method} ${JSON.stringify(path)}`);
}
console.log('PASS shared signing target validation and native source parity: exact call routes only, with method/ID/query/control-character rejection. Not native runtime evidence.');

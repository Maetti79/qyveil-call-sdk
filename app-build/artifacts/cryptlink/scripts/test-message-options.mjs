import assert from 'node:assert/strict';
import {build} from 'esbuild';
async function load(file){
  const output=await build({entryPoints:[new URL(`../lib/${file}.ts`,import.meta.url).pathname],
    bundle:true,write:false,platform:'node',format:'cjs'});
  const module={exports:{}};new Function('module','exports',output.outputFiles[0].text)(module,module.exports);
  return module.exports;
}
const options=await load('message-options'),{readWithPassword}=await load('read-with-password');
assert.deepEqual(options.sendFields(options.NO_OPTIONS),{},'ordinary sends keep their legacy request shape');
assert.deepEqual(options.sendFields({oneTime:true,password:' pass 123 '}),{one_time:true,password:' pass 123 '});
assert.equal(options.passwordValid('1234567'),false);
assert.equal(options.passwordValid('12345678'),true);
assert.equal(options.passwordValid('a'.repeat(20)),true);
assert.equal(options.passwordValid('a'.repeat(21)),false);
assert.equal(options.passwordValid('😀'.repeat(8)),true);
let prompts=0;
assert.deepEqual(await readWithPassword(async()=>JSON.stringify({text:'ordinary'}),
  async()=>{prompts++;return null;},()=>true),{text:'ordinary'});
assert.equal(prompts,0);
assert.equal(await readWithPassword(async()=>JSON.stringify({password_required:true}),async()=>null,()=>true),null);
const attempts=[];let retry=0;
const result=await readWithPassword(async password=>{
  attempts.push(password);
  if(password===undefined)return JSON.stringify({password_required:true});
  if(password==='wrongpass')throw Error('rejected');
  assert.equal(password,' exact 123 ');
  return JSON.stringify({text:'protected',one_time:true});
},async isRetry=>{assert.equal(isRetry,retry>0);return retry++===0?'wrongpass':' exact 123 ';},()=>true);
assert.deepEqual(result,{text:'protected',one_time:true});
assert.deepEqual(attempts,[undefined,'wrongpass',' exact 123 ']);
console.log('PASS: message option combinations, exact Unicode length bounds, legacy Send shape, password prompt/cancel/retry without secret mutation.');

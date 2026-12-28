'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('crypto');
const zlib=require('zlib');
const Module=require('module');
// Pure protocol tests can run without a Mongo connection or the production
// dependency tree. Actual transaction behavior requires a replica-set test.
const original=Module._load;
Module._load=function(name,...args){
  if(name==='mongoose')return {};
  return original.call(this,name,...args);
};
let service;
try{service=require('../services/posIncrementalBackup');}finally{Module._load=original;}
process.env.POS_BACKUP_ENCRYPTION_KEY=crypto.randomBytes(32).toString('base64');
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
function manifest(entries){return {version:3,savedAt:'2026-12-18T12:00:00.000Z',digest:sha(JSON.stringify(entries)),entries};}
function block(raw){const bytes=zlib.gzipSync(raw);return {bytes,ref:{hash:sha(bytes),raw:raw.length,bytes:bytes.length}};}
test('200 MiB logical snapshot represented without a 200 MiB Mongo document',()=>{
  const b=block(Buffer.alloc(1024*1024,65));
  const payload=manifest([{key:'quick_billing.v1',type:'string',blocks:Array(200).fill(b.ref)}]);
  const parsed=service.parseManifest(payload);
  assert.equal(parsed.rawBytes,200*1024*1024);
  assert.equal(parsed.refs.length,1);
  assert.equal(parsed.compressedBytes,b.bytes.length);
  assert.ok(parsed.encoded.length<100000);
});
test('valid unique blocks, encryption and account-bound authentication',async()=>{
  const b=block(crypto.randomBytes(512*1024));
  const bytes=await service.checkChunk(b.ref,b.bytes.toString('base64'));
  const encrypted=service.seal('account-a','chunk',b.ref.hash,bytes);
  assert.deepEqual(service.open('account-a','chunk',b.ref.hash,encrypted),bytes);
  assert.throws(()=>service.open('account-b','chunk',b.ref.hash,encrypted));
  const damaged=Buffer.from(b.bytes);damaged[damaged.length-1]^=1;
  await assert.rejects(service.checkChunk(b.ref,damaged.toString('base64')));
  await assert.rejects(service.checkChunk({...b.ref,raw:1},b.bytes.toString('base64')));
});
test('invalid digest, private preference, invalid block sizes and >1 GiB rejected',()=>{
  const b=block(Buffer.alloc(1024*1024,65));
  const input=[{key:'quick_billing.v1',type:'string',blocks:[b.ref]}];
  assert.throws(()=>service.parseManifest({...manifest(input),digest:'0'.repeat(64)}));
  assert.throws(()=>service.parseManifest(manifest([{key:'password',type:'string',blocks:[b.ref]}])));
  assert.throws(()=>service.parseManifest(manifest([{...input[0],blocks:[{...b.ref,bytes:1e6,raw:1}]}])));
  assert.throws(()=>service.parseManifest(manifest([{...input[0],blocks:Array(1025).fill(b.ref)}])));
});
test('manifest contains exact stable digest and valid deletion of previously listed records',()=>{
  const a=block(Buffer.from('{"bills":[{"id":1},{"id":2}]}'));
  const b=block(Buffer.from('{"bills":[{"id":2}]}'));
  const one=service.parseManifest(manifest([{key:'quick_billing.v1',type:'string',blocks:[a.ref]}]));
  const two=service.parseManifest(manifest([{key:'quick_billing.v1',type:'string',blocks:[b.ref]}]));
  assert.notEqual(one.digest,two.digest);assert.equal(two.refs[0].hash,b.ref.hash);
});
test('legacy migration archive is an accepted account-scoped backup key',()=>{
  const b=block(Buffer.from('{"format":"native-quick-billing-v7","tables":{}}'));
  const p=manifest([{key:'quick_billing.legacy_archive.v1',type:'string',blocks:[b.ref]}]);
  assert.equal(service.parseManifest(p).manifest.entries[0].key,'quick_billing.legacy_archive.v1');
});

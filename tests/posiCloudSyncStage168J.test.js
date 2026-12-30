'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const v=require('../cloud-sync-v3/domain'), d=require('../cloud-premium/domain'), b=require('../cloud-backup-v2/domain');
const key=Buffer.alloc(32,42), owner='a'.repeat(24), other='b'.repeat(24), id='1'.repeat(32);
const label=name=>JSON.stringify({name,w:50,h:25,items:[{type:'text',text:'नमस्ते'}]});
const prefs=(bills=[{id:'1'}])=>({label_project_a:label('a'),'quick_billing.v1':JSON.stringify({products:[],bills,kotPrinters:[]})});
const op=(p=prefs())=>v.putRequest({operationId:id,baseRevision:0,backup:require('node:zlib').gzipSync(JSON.stringify({version:2,savedAt:'2026-12-30T00:00:00Z',prefs:p})).toString('base64')});
test('sync requires distinct unexpired stage config and account allowlist',()=>{
 const env={POSIBOOK_SYNC_STAGE:'1',POSIBOOK_SYNC_STAGE_ACCOUNT_IDS:owner,POSIBOOK_SYNC_STAGE_KEY:key.toString('base64'),POSIBOOK_SYNC_STAGE_EXPIRES_AT:'2027-01-02T00:00:00Z'};
 assert.equal(v.config({}),null);const cfg=v.config(env,+new Date('2026-12-30'));assert(cfg.ids.has(owner));assert.throws(()=>d.assertPilot(other,cfg));assert.equal(v.config(env,+new Date('2027-01-03')),null);
});
test('snapshot canonicalization preserves records and rejects non-business data',()=>{
 const p=prefs(),a=op(p),bb=op(Object.fromEntries(Object.entries(p).reverse()));assert.equal(a.sha256,bb.sha256);
 assert.throws(()=>op({...p,accessToken:'secret'}));
 assert.throws(()=>op({...p,'quick_billing.v1':JSON.stringify({products:[],bills:[],kotPrinters:[{endpoint:'private'}]})}));
 assert.throws(()=>v.putRequest({owner,operationId:id,baseRevision:0,backup:'a'}));
});
test('compare and swap rejects outdated revisions and conflicting retries',()=>{
 const a=op(),row={revision:1,operationId:id,sha256:a.sha256};assert.deepEqual(v.decide(a,[]),{revision:1,replayed:false});
 assert.deepEqual(v.decide(a,[row]),{revision:1,replayed:true});assert.throws(()=>v.decide({...a,operationId:'2'.repeat(32)},[row]));assert.throws(()=>v.decide({...a,sha256:'different'},[row]));
 assert.equal(v.decide({...a,operationId:'2'.repeat(32),baseRevision:1},[row]).revision,2);
});
test('ciphertext authenticated to account, revision, operation and sync namespace',()=>{
 const a=op(),m=v.meta(owner,1,id),row={...v.seal(key,m,a.buf),sha256:a.sha256};
 assert.deepEqual(v.open(key,m,row),a.buf);
 for(const changed of [v.meta(other,1,id),v.meta(owner,2,id),v.meta(owner,1,'2'.repeat(32)),b.meta(owner,'1'.repeat(32),1,id)])assert.throws(()=>v.open(key,changed,row));
 const tampered=Buffer.from(row.ciphertext);tampered[0]^=1;assert.throws(()=>v.open(key,m,{...row,ciphertext:tampered}));
});
test('historic invoices cannot disappear; demo removal and appended real invoices allowed',()=>{
 const previous=op(prefs([{id:'1'},{id:'demo-2'}])).buf;
 assert.doesNotThrow(()=>v.assertLedgerContinuity(previous,op(prefs([{id:'1'},{id:'3'}])).buf));
 assert.throws(()=>v.assertLedgerContinuity(previous,op(prefs([{id:'3'}])).buf));
 assert.throws(()=>v.assertLedgerContinuity(null,op(prefs([{id:'1'},{id:'1'}])).buf));
});

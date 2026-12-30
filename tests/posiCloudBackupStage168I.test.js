'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const zlib=require('node:zlib');
const b=require('../cloud-backup-v2/domain');
const owner='a'.repeat(24),device='1'.repeat(32),op='2'.repeat(32),key=crypto.randomBytes(32);
const data=(prefs)=>zlib.gzipSync(JSON.stringify({version:2,savedAt:'2026-12-30T00:00:00Z',prefs})).toString('base64');
const sample=()=>data({'label_project_Test':JSON.stringify({w:50,h:25,name:'Test',items:[{type:'text',text:'नमस्ते'}]}),'quick_billing.v1':JSON.stringify({products:[{id:'p'}],bills:[{id:'b'}],kotPrinters:[]})});
test('off by default, expiry and account allowlist separate from synthetic pilot',()=>{
  assert.equal(b.config({}),null);
  const env={POSIBOOK_BACKUP_STAGE:'1',POSIBOOK_BACKUP_STAGE_ACCOUNT_IDS:owner,POSIBOOK_BACKUP_STAGE_KEY:key.toString('base64'),POSIBOOK_BACKUP_STAGE_EXPIRES_AT:'2027-01-02T00:00:00Z'};
  assert(b.config(env,+new Date('2026-12-30')).ids.has(owner));
  assert.equal(b.config(env,+new Date('2027-01-03')),null);
  assert.equal(b.config({...env,POSIBOOK_BACKUP_STAGE_KEY:'wrong'},+new Date('2026-12-30')),null);
});
test('actual saved label and billing snapshot format is accepted',()=>{
  const v=b.parseBackup(sample());
  assert.deepEqual(v.summary,{labels:1,bills:1,products:1,hasBilling:true,bytes:v.buf.length});
});
test('reject tokens, printer settings, malformed data, unexpected fields',()=>{
  for(const prefs of [
    {'backup.v2.account':'private'}, {'label_project_Test':JSON.stringify({w:50,h:25,name:'Test',items:[{password:'bad'}]})},
    {'quick_billing.v1':JSON.stringify({products:[],bills:[],kotPrinters:[{host:'local'}]})},
    {'quick_billing.v1':JSON.stringify({products:[],bills:[],kotPrinters:[],unknown:'bad'})},
    {'label_project_Test':JSON.stringify({w:50,h:25,name:'Test',items:[1]})},
  ])assert.throws(()=>b.parseBackup(data(prefs)));
  assert.throws(()=>b.parseBackup('!!bad!!'));assert.throws(()=>b.putRequest({owner,operationId:op,baseRevision:0,backup:sample()}));
});
test('compressed and expanded sizes enforced',()=>{
  assert.throws(()=>b.parseBackup('A'.repeat(6000000)));
  const huge=zlib.gzipSync(Buffer.alloc(b.MAX_EXPANDED+1,65)).toString('base64');
  assert.throws(()=>b.parseBackup(huge));
});
test('backup encryption binds owner, device, revision and operation id',()=>{
  const v=b.parseBackup(sample()),m=b.meta(owner,device,1,op),sealed=b.seal(key,m,v.buf);
  const row={...sealed,sha256:v.sha256};
  assert.deepEqual(b.open(key,m,row),v.buf);
  for(const changed of [{owner:'b'.repeat(24)},{deviceId:'3'.repeat(32)},{revision:2},{operationId:'4'.repeat(32)}])assert.throws(()=>b.open(key,{...m,...changed},row));
  const bad=Buffer.from(sealed.ciphertext);bad[0]^=1;
  assert.throws(()=>b.open(key,m,{...row,ciphertext:bad}));
});
test('CAS protects new backup, exact retry returns original and rejects modified content',()=>{
  const p=b.putRequest({operationId:op,baseRevision:0,backup:sample()});
  assert.deepEqual(b.decide(p,[]),{revision:1,replayed:false});
  const row={operationId:op,revision:1,sha256:p.sha256};
  assert.deepEqual(b.decide(p,[row]),{revision:1,replayed:true});
  assert.throws(()=>b.decide({...p,sha256:'incorrect'},[row]));
  assert.throws(()=>b.decide({...p,operationId:'a'.repeat(32)},[row]));
  assert.deepEqual(b.decide({...p,baseRevision:1,operationId:'a'.repeat(32)},[row]),{revision:2,replayed:false});
});

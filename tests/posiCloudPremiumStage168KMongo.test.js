'use strict';
// Optional real replica-set test. Dedicated TEST Atlas user only, no live data.
// The database is generated at runtime; no production DB is ever dropped.
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const uri=process.env.POSIBOOK_CLOUD_TEST_MONGO_URI;
test('Mongo stage subscription CAS, owner isolation and concurrent retry',{skip:!uri,timeout:120000},async()=>{
 const mongoose=require('mongoose'),repo=require('../cloud-stage-v4/repository');
 const db='posibook_stage_test_'+crypto.randomBytes(8).toString('hex'),a='a'.repeat(24),b='b'.repeat(24);
 await mongoose.connect(uri,{dbName:db,serverSelectionTimeoutMS:10000});
 try {
  assert.equal(mongoose.connection.name,db);await repo.ready();
  const x=await repo.read(a);
  const next={...x,pending:{ref:'pbk_'+'c'.repeat(32)}};
  const result=await Promise.all([repo.cas(a,x.version,next),repo.cas(a,x.version,next)]);
  assert.equal(result.filter(Boolean).length,1);
  assert.equal((await repo.read(a)).pending.ref,next.pending.ref);
  assert.equal((await repo.read(b)).pending,null);
 } finally {
  // Intentionally retain the disposable test DB for inspection. Delete only
  // from Atlas after confirming its generated name, never an app database.
  console.log('Disposable test DB:',db);await mongoose.disconnect();
 }
});

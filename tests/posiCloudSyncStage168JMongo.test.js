'use strict';
// Only a disposable replica-set staging instance. No live customer database.
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),zlib=require('node:zlib');
const uri=process.env.POSIBOOK_CLOUD_TEST_MONGO_URI;
test('Mongo transaction: separate account checkpoints, concurrent CAS and revision retention',{skip:!uri,timeout:120000},async()=>{
 const mongoose=require('mongoose'),v=require('../cloud-sync-v3/domain'),s=require('../cloud-sync-v3/service');
 const db='posicloud_sync_test_'+crypto.randomBytes(10).toString('hex'),owner='a'.repeat(24),other='b'.repeat(24),key=crypto.randomBytes(32);
 const make=(n,title='Test')=>v.putRequest({operationId:crypto.randomBytes(16).toString('hex'),baseRevision:n,backup:zlib.gzipSync(JSON.stringify({version:2,savedAt:'2026-12-30T00:00:00Z',prefs:{label_project_Test:JSON.stringify({w:50,h:25,name:title,items:[]})}})).toString('base64')});
 await mongoose.connect(uri,{dbName:db,serverSelectionTimeoutMS:10000});
 try{
  assert.equal(mongoose.connection.name,db);
  const a=make(0);assert.equal((await s.put(owner,a,key)).revision,1);assert((await s.put(owner,a,key)).replayed);
  assert.equal((await s.get(other,key)).revision,0);
  const otherOp=make(0,'Other');await s.put(other,otherOp,key);
  assert.equal((await s.get(other,key)).sha256,otherOp.sha256);
  assert.equal((await s.get(owner,key)).sha256,a.sha256);
  const results=await Promise.allSettled([s.put(owner,make(1,'A'),key),s.put(owner,make(1,'B'),key)]);
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
  await s.put(owner,make(2),key);await s.put(owner,make(3),key);
  assert.equal((await s.get(owner,key)).revision,4);
  assert.equal(await mongoose.model('PosiSyncStageV3Snapshot').countDocuments({owner}),3);
  assert.equal((await s.get(other,key)).revision,1);
 }finally{if(mongoose.connection.name===db)await mongoose.connection.dropDatabase();await mongoose.disconnect();}
});

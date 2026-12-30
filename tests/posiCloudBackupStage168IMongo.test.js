'use strict';
// Optional disposable staging database; never run with a production URI.
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),zlib=require('node:zlib');
const uri=process.env.POSIBOOK_CLOUD_TEST_MONGO_URI;
test('real MongoDB: separate owners, CAS, retention, download, revoke', {skip:!uri,timeout:120000},async()=>{
 const mongoose=require('mongoose'),d=require('../cloud-premium/domain'),b=require('../cloud-backup-v2/domain'),s=require('../cloud-backup-v2/service');
 const db='posicloud_backup_test_'+crypto.randomBytes(10).toString('hex'),owner='a'.repeat(24),other='b'.repeat(24),key=crypto.randomBytes(32);
 const creds=d.deviceCredentials('1'.repeat(32),'2'.repeat(64));
 const backup=zlib.gzipSync(JSON.stringify({version:2,savedAt:'2026-12-30T00:00:00Z',prefs:{label_project_Test:JSON.stringify({w:50,h:25,name:'Test',items:[]})}})).toString('base64');
 const make=(baseRevision)=>b.putRequest({operationId:crypto.randomBytes(16).toString('hex'),baseRevision,backup});
 await mongoose.connect(uri,{dbName:db,serverSelectionTimeoutMS:10000});
 try{
  assert.equal(mongoose.connection.name,db);
  await s.register(owner,creds,'Windows');
  const op=make(0);assert.equal((await s.put(owner,creds,op,key)).revision,1);assert((await s.put(owner,creds,op,key)).replayed);
  await assert.rejects(s.put(other,creds,make(0),key));await assert.rejects(s.download(other,creds.id,1,key));
  const results=await Promise.allSettled([s.put(owner,creds,make(1),key),s.put(owner,creds,make(1),key)]);
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
  await s.put(owner,creds,make(2),key);
  assert.equal((await s.list(owner)).backups.length,2);
  assert.equal((await s.list(other)).backups.length,0);
  assert.equal((await s.download(owner,creds.id,3,key)).backup,backup);
  await assert.rejects(s.download(owner,creds.id,1,key));
  await s.remove(owner,creds.id);assert.equal((await s.list(owner)).backups.length,0);
  await assert.rejects(s.register(owner,creds,'Windows'));
 }finally{if(mongoose.connection.name===db)await mongoose.connection.dropDatabase();await mongoose.disconnect();}
});

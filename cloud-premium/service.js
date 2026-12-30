'use strict';
const d=require('./domain');
const m=require('./models');
async function lock(owner,s){
  // All register/revoke/push operations serialize through one workspace doc,
  // preventing races on device count, quota, sequence and per-record CAS.
  const row=await m.Workspace.findOneAndUpdate({_id:owner},{$inc:{lock:1},$setOnInsert:{sequence:0,historyBytes:0}},{upsert:true,new:true,session:s,setDefaultsOnInsert:false});
  return row;
}
async function assertDevice(owner,sid,creds,s){
  const q=m.Device.findOne({owner,deviceId:creds.id,revoked:false}).select('+secretHash +sessionId');
  if(s)q.session(s);
  const row=await q;
  d.check(row&&row.sessionId===sid&&d.safeEq(row.secretHash,creds.secretHash),403,'This cloud device is not authorized.');
  return row;
}
async function register(owner,sid,creds,name){
  return m.transaction(async s=>{
    await lock(owner,s);
    const old=await m.Device.findOne({owner,deviceId:creds.id}).select('+secretHash +sessionId').session(s);
    if(old){
      d.check(!old.revoked&&d.safeEq(old.secretHash,creds.secretHash),403,'This cloud device is revoked or unavailable.');
      old.sessionId=sid;old.name=name;old.lastSeenAt=new Date();await old.save({session:s});
    }else{
      const count=await m.Device.countDocuments({owner,revoked:false}).session(s);
      const historical=await m.Device.countDocuments({owner}).session(s);
      d.check(historical<50,409,'Pilot device enrollment limit reached. Contact support.');
      d.check(count<d.MAX_DEVICES,409,'Device limit reached. Remove an old cloud device first.');
      await m.Device.create([{owner,deviceId:creds.id,secretHash:creds.secretHash,sessionId:sid,name,revoked:false,lastSeenAt:new Date()}],{session:s});
    }
    return {registered:true,maxDevices:d.MAX_DEVICES};
  });
}
async function listDevices(owner){
  await m.ready();
  const rows=await m.Device.find({owner,revoked:false}).select('deviceId name lastSeenAt -_id').limit(d.MAX_DEVICES).lean();
  return rows;
}
async function revoke(owner,target){
  d.check(d.hex(target,32),400,'Invalid device ID.');
  return m.transaction(async s=>{
    await lock(owner,s);
    const r=await m.Device.updateOne({owner,deviceId:target,revoked:false},{$set:{revoked:true}},{session:s});
    return {revoked:r.matchedCount===1};
  });
}
async function push(owner,sid,creds,op,key){
  return m.transaction(async s=>{
    const workspace=await lock(owner,s);
    await assertDevice(owner,sid,creds,s);
    const prior=await m.Event.findOne({owner,operationId:op.operationId}).select('requestHash sequence revision').session(s).lean();
    if(prior){
      d.check(d.safeEq(prior.requestHash,op.requestHash),409,'Operation ID was reused for a different change.');
      return {sequence:prior.sequence,revision:prior.revision,replayed:true};
    }
    const head=await m.Head.findOne({owner,kind:op.kind,recordId:op.recordId}).session(s).lean();
    const revision=d.nextRevision(op,head),sequence=workspace.sequence+1,cost=d.quotaCost(op.bytes);
    d.assertQuota(workspace,cost);
    const meta={owner,kind:op.kind,recordId:op.recordId,revision,sequence,action:op.action};
    const sealed=d.encrypt(key,meta,op.bytes);
    await m.Event.create([{...meta,operationId:op.operationId,requestHash:op.requestHash,...sealed}],{session:s});
    await m.Head.findOneAndUpdate({owner,kind:op.kind,recordId:op.recordId},
      {$set:{revision,sequence,deleted:op.action==='delete'}},{session:s,upsert:true});
    await m.Workspace.updateOne({_id:owner},{$set:{sequence},$inc:{historyBytes:cost}},{session:s});
    return {sequence,revision,replayed:false};
  });
}
async function pull(owner,sid,creds,after,limit,key){
  // Transaction read gives a consistent feed + device permission decision.
  return m.transaction(async s=>{
    await assertDevice(owner,sid,creds,s);
    const w=await m.Workspace.findById(owner).session(s).lean();
    const highWater=w?.sequence||0;
    d.check(after<=highWater,409,'Cursor is ahead of the cloud workspace.');
    const rows=await m.Event.find({owner,sequence:{$gt:after,$lte:highWater}}).sort({sequence:1}).limit(limit).session(s);
    const events=rows.map(row=>d.viewEvent(key,row));
    const next=events.at(-1)?.sequence??after;
    return {events,next,highWater,more:next<highWater};
  });
}
async function metrics(owner){
  await m.ready();
  const w=await m.Workspace.findById(owner).lean();
  return {sequence:w?.sequence||0,historyBytes:w?.historyBytes||0,devices:await m.Device.countDocuments({owner,revoked:false}),storageLimitBytes:d.MAX_HISTORY};
}
module.exports={register,listDevices,revoke,push,pull,metrics};

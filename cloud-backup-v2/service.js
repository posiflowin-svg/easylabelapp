'use strict';
const mongoose=require('mongoose');
const d=require('../cloud-premium/domain');
const b=require('./domain');
const opts={strict:'throw',autoIndex:false,timestamps:true,minimize:false};
const {Schema}=mongoose;
const model=(name,schema)=>mongoose.models[name]||mongoose.model(name,schema);
const Owner=model('PosiBackupStageV2Owner',new Schema({_id:String,lock:{type:Number,default:0}},opts));
const ds=new Schema({owner:String,deviceId:String,secretHash:{type:String,select:false},name:String,revoked:{type:Boolean,default:false}},opts);
ds.index({owner:1,deviceId:1},{unique:true});
const Device=model('PosiBackupStageV2Device',ds);
const bs=new Schema({owner:String,deviceId:String,revision:Number,operationId:String,sha256:String,summary:Schema.Types.Mixed,
  iv:{type:Buffer,select:false},tag:{type:Buffer,select:false},ciphertext:{type:Buffer,select:false}},opts);
bs.index({owner:1,deviceId:1,revision:-1},{unique:true});
bs.index({owner:1,deviceId:1,operationId:1},{unique:true});
const Backup=model('PosiBackupStageV2Snapshot',bs);
let readiness;
async function ready(){
  return readiness??=(async()=>{
    const h=await mongoose.connection.db.admin().command({hello:1});
    if(!h.setName&&h.msg!=='isdbgrid')throw Error('Transactions required');
    for(const m of [Owner,Device,Backup]){await m.createCollection().catch(e=>{if(e.code!==48)throw e;});await m.createIndexes();}
  })().catch(e=>{readiness=null;throw e;});
}
async function tx(fn){
  await ready();const s=await mongoose.startSession();
  try{return await s.withTransaction(()=>fn(s),{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},readPreference:'primary'});}
  finally{await s.endSession();}
}
async function lock(owner,s){await Owner.findOneAndUpdate({_id:owner},{$inc:{lock:1}},{upsert:true,session:s,setDefaultsOnInsert:false});}
async function device(owner,creds,s){
  return Device.findOne({owner,deviceId:creds.id}).select('+secretHash').session(s);
}
async function register(owner,creds,name){
  return tx(async s=>{
    await lock(owner,s);const prior=await device(owner,creds,s);
    if(prior){d.check(!prior.revoked&&d.safeEq(prior.secretHash,creds.secretHash),403,'Device not authorized.');return;}
    d.check(await Device.countDocuments({owner,revoked:false}).session(s)<b.MAX_DEVICES,409,'Five backup devices are already registered.');
    d.check(await Device.countDocuments({owner}).session(s)<50,409,'Device enrollment limit reached. Contact support.');
    await Device.create([{owner,deviceId:creds.id,secretHash:creds.secretHash,name,revoked:false}],{session:s});
  });
}
async function put(owner,creds,op,key){
  return tx(async s=>{
    await lock(owner,s);const dev=await device(owner,creds,s);
    d.check(dev&&!dev.revoked&&d.safeEq(dev.secretHash,creds.secretHash),403,'Device not authorized.');
    const rows=await Backup.find({owner,deviceId:creds.id}).sort({revision:-1}).limit(2).session(s).lean();
    const result=b.decide(op,rows);
    if(result.replayed)return result;
    const revision=result.revision;
    const sealed=b.seal(key,b.meta(owner,creds.id,revision,op.operationId),op.buf);
    await Backup.create([{owner,deviceId:creds.id,revision,operationId:op.operationId,summary:op.summary,sha256:op.sha256,...sealed}],{session:s});
    // Retention keeps the last two completed versions per installation.
    await Backup.deleteMany({owner,deviceId:creds.id,revision:{$lt:revision-1}}).session(s);
    return result;
  });
}
async function list(owner){
  return tx(async s=>{
    const devices=await Device.find({owner,revoked:false}).select('deviceId name -_id').session(s).lean();
    const rows=await Backup.find({owner}).sort({createdAt:-1}).limit(2*b.MAX_DEVICES).session(s).lean();
    return {devices,backups:rows.map(x=>({deviceId:x.deviceId,revision:x.revision,createdAt:x.createdAt,summary:x.summary}))};
  });
}
async function download(owner,id,rev,key){
  await ready();
  const row=await Backup.findOne({owner,deviceId:id,revision:rev}).select('+iv +tag +ciphertext');
  d.check(row,404,'Backup not found.');
  const buf=b.open(key,b.meta(owner,id,rev,row.operationId),row);
  return {backup:buf.toString('base64'),sha256:row.sha256};
}
async function remove(owner,id){
  return tx(async s=>{
    await lock(owner,s);
    await Backup.deleteMany({owner,deviceId:id}).session(s);
    await Device.updateOne({owner,deviceId:id},{$set:{revoked:true}}).session(s);
    return {removed:true};
  });
}
module.exports={register,put,list,download,remove,ready};

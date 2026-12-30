'use strict';
const mongoose=require('mongoose');
const d=require('../cloud-premium/domain'),v=require('./domain');
const {Schema}=mongoose;
const opts={strict:'throw',autoIndex:false,timestamps:true,minimize:false};
const model=(n,s)=>mongoose.models[n]||mongoose.model(n,s);
const Owner=model('PosiSyncStageV3Owner',new Schema({_id:String,lock:{type:Number,default:0}},opts));
const ss=new Schema({owner:String,revision:Number,operationId:String,sha256:String,summary:Schema.Types.Mixed,
  iv:{type:Buffer,select:false},tag:{type:Buffer,select:false},ciphertext:{type:Buffer,select:false}},opts);
ss.index({owner:1,revision:-1},{unique:true});
ss.index({owner:1,operationId:1},{unique:true});
const Snapshot=model('PosiSyncStageV3Snapshot',ss);
let readiness;
async function ready(){return readiness??=(async()=>{
  const h=await mongoose.connection.db.admin().command({hello:1});
  if(!h.setName&&h.msg!=='isdbgrid')throw Error('Transactions required');
  for(const m of [Owner,Snapshot]){await m.createCollection().catch(e=>{if(e.code!==48)throw e;});await m.createIndexes();}
})().catch(e=>{readiness=null;throw e;});}
async function tx(fn){await ready();const s=await mongoose.startSession();try{return await s.withTransaction(()=>fn(s),{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},readPreference:'primary'});}finally{await s.endSession();}}
async function get(owner,key){
  await ready();
  const row=await Snapshot.findOne({owner}).sort({revision:-1}).select('+iv +tag +ciphertext');
  if(!row)return {revision:0,backup:null,sha256:null};
  const bytes=v.open(key,v.meta(owner,row.revision,row.operationId),row);
  return {revision:row.revision,backup:bytes.toString('base64'),sha256:row.sha256};
}
async function put(owner,op,key){
  return tx(async s=>{
    await Owner.findOneAndUpdate({_id:owner},{$inc:{lock:1}},{upsert:true,session:s,setDefaultsOnInsert:false});
    const rows=await Snapshot.find({owner}).sort({revision:-1}).limit(3).session(s).lean();
    const decision=v.decide(op,rows);
    if(decision.replayed)return decision;
    // Never allow removal of an entire previously published ledger. Other
    // ledger edits require CAS; concurrent offline invoices are NOT merged.
    d.check(!rows[0]?.summary?.hasBilling||op.summary.hasBilling,409,'Existing cloud ledger cannot be removed.');
    const prior=rows[0] ? await Snapshot.findOne({owner,revision:rows[0].revision}).select('+iv +tag +ciphertext').session(s) : null;
    v.assertLedgerContinuity(prior?v.open(key,v.meta(owner,prior.revision,prior.operationId),prior):null,op.buf);
    const revision=decision.revision;
    const sealed=v.seal(key,v.meta(owner,revision,op.operationId),op.buf);
    await Snapshot.create([{owner,revision,operationId:op.operationId,sha256:op.sha256,summary:op.summary,...sealed}],{session:s});
    await Snapshot.deleteMany({owner,revision:{$lt:revision-2}}).session(s);
    return decision;
  });
}
module.exports={ready,get,put};

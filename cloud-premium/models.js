'use strict';
const mongoose=require('mongoose');
const {Schema}=mongoose;
const opts={timestamps:true,autoIndex:false,strict:'throw',minimize:false};
function model(name,schema){return mongoose.models[name]||mongoose.model(name,schema);}
const Workspace=model('PosiCloudPilotWorkspace',new Schema({
  _id:{type:String,required:true},sequence:{type:Number,default:0,required:true},historyBytes:{type:Number,default:0,required:true},
  lock:{type:Number,default:0,required:true},
},opts));
const devices=new Schema({
  owner:{type:String,required:true},deviceId:{type:String,required:true},secretHash:{type:String,required:true,select:false},
  sessionId:{type:String,required:true,select:false},name:{type:String,required:true},revoked:{type:Boolean,default:false},
  lastSeenAt:{type:Date,required:true}
},opts);
devices.index({owner:1,deviceId:1},{unique:true});devices.index({owner:1,revoked:1});
const Device=model('PosiCloudPilotDevice',devices);
const heads=new Schema({
  owner:{type:String,required:true},kind:{type:String,required:true},recordId:{type:String,required:true},
  revision:{type:Number,required:true},sequence:{type:Number,required:true},deleted:{type:Boolean,required:true}
},opts);
heads.index({owner:1,kind:1,recordId:1},{unique:true});
const Head=model('PosiCloudPilotHead',heads);
const events=new Schema({
  owner:{type:String,required:true},kind:{type:String,required:true},recordId:{type:String,required:true},
  revision:{type:Number,required:true},sequence:{type:Number,required:true},action:{type:String,enum:['put','delete'],required:true},
  operationId:{type:String,required:true},requestHash:{type:String,required:true},
  iv:{type:Buffer,required:true},tag:{type:Buffer,required:true},ciphertext:{type:Buffer,required:true},
},opts);
events.index({owner:1,sequence:1},{unique:true});events.index({owner:1,operationId:1},{unique:true});
events.index({owner:1,kind:1,recordId:1,revision:1},{unique:true});
const Event=model('PosiCloudPilotEvent',events);
let readiness;
async function ready(){
  if(!readiness){
    readiness=(async()=>{
      // No transaction fallback or unsafe index disabling. Replica set and
      // unique indexes are required. Never rebuild/drop other collections.
      const h=await mongoose.connection.db.admin().command({hello:1});
      if(!h.setName&&!h.msg?.includes('isdbgrid'))throw Error('Pilot requires transaction-capable MongoDB.');
      for(const m of [Workspace,Device,Head,Event]){await m.createCollection().catch(e=>{if(e.code!==48)throw e;});await m.createIndexes();}
    })().catch(e=>{readiness=null;throw e;});
  }
  return readiness;
}
async function transaction(work){
  await ready();
  const session=await mongoose.startSession();
  try{return await session.withTransaction(()=>work(session),{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},readPreference:'primary'});}
  finally{await session.endSession();}
}
module.exports={Workspace,Device,Head,Event,ready,transaction};

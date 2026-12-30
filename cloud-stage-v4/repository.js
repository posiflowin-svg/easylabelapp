'use strict';
const mongoose=require('mongoose');
const schema=new mongoose.Schema({_id:String,version:{type:Number,required:true},state:{type:mongoose.Schema.Types.Mixed,required:true}},{strict:'throw',minimize:false,autoIndex:false,timestamps:true});
const State=mongoose.models.PosiCloudStageV4Subscription||mongoose.model('PosiCloudStageV4Subscription',schema);
const initial=()=>({pending:null,grants:[],validUntil:null,suspended:false});
async function ready(){await State.createCollection().catch(e=>{if(e.code!==48)throw e;});await State.createIndexes();}
async function read(owner){
  let row=await State.findById(owner).lean();
  if(!row){
    try{await State.create({_id:owner,version:0,state:initial()});}
    catch(e){if(e.code!==11000)throw e;}
    row=await State.findById(owner).lean();
  }
  if(!row)throw Error('Subscription unavailable');
  return {...row.state,version:row.version};
}
async function cas(owner,version,next){
  const {version:ignored,...state}=next;
  const changed=await State.updateOne({_id:owner,version},{$set:{state},$inc:{version:1}});
  return changed.modifiedCount===1;
}
module.exports={ready,read,cas};

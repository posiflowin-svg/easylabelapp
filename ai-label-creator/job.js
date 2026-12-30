'use strict';
const mongoose=require('mongoose');
const schema=new mongoose.Schema({
  _id:{type:String,required:true},userId:{type:mongoose.Schema.Types.ObjectId,required:true,index:true},
  requestHash:{type:String,required:true},
  state:{type:String,enum:['pending','success','failed'],required:true},
  startedAt:{type:Date,required:true},deleteAt:{type:Date,required:true},
  result:{type:mongoose.Schema.Types.Mixed},errorCode:{type:String},
  elapsedMs:Number,style:String,mode:{type:String,enum:['create','refine']},
  size:String
},{minimize:false,versionKey:false});
schema.index({deleteAt:1},{expireAfterSeconds:0});
schema.index({userId:1,state:1},{unique:true,partialFilterExpression:{state:'pending'}});
schema.index({userId:1,startedAt:-1});
module.exports=mongoose.models.AILabelCreatorJob||mongoose.model('AILabelCreatorJob',schema);

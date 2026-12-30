'use strict';
const mongoose=require('mongoose');
const {Schema}=mongoose;
const model=(name,s)=>mongoose.models[name]||mongoose.model(name,s);
const challengeSchema=new Schema({
  phone:{type:String,required:true,unique:true},challengeId:{type:String,required:true,unique:true},
  otpHash:String,widgetRequestId:String,state:String,attempts:Number,registrationHash:String,
  expiresAt:Date,nextSendAt:Date,deleteAt:Date
},{collection:'easy_label_account_otp'});
challengeSchema.index({deleteAt:1},{expireAfterSeconds:0});
const rateSchema=new Schema({_id:String,count:Number,expiresAt:Date},{collection:'easy_label_account_rate'});
rateSchema.index({expiresAt:1},{expireAfterSeconds:0});
const sessionSchema=new Schema({
  userId:{type:Schema.Types.ObjectId,required:true,index:true},
  phone:{type:String,required:true},refreshHash:{type:String,required:true,unique:true,select:false},
  expiresAt:Date,lastUsedAt:Date,revokedAt:{type:Date,default:null}
},{timestamps:true,collection:'easy_label_account_sessions'});
sessionSchema.index({expiresAt:1},{expireAfterSeconds:0});
const claimSchema=new Schema({
  _id:{type:String,required:true},userId:{type:Schema.Types.ObjectId,required:true,unique:true}
},{timestamps:true,collection:'easy_label_account_phone_claims'});
// Unverified claims are NOT User records or login credentials.
const registrationSchema=new Schema({
  _id:{type:String,required:true},name:{type:String,required:true},
  phone:{type:String,required:true,index:true},countryIso:{type:String,required:true},dialCode:{type:String,required:true},
  mobileRevision:{type:Number,default:0},
  mobileVerified:{type:Boolean,default:false,index:true},linkedUserId:{type:Schema.Types.ObjectId,index:true},verifiedAt:Date,
  businessCategory:String,businessSubcategory:String
},{timestamps:true,collection:'easy_label_account_registrations'});
const Registration=model('EasyLabelAccountRegistration',registrationSchema);
const Challenge=model('EasyLabelOtpChallenge',challengeSchema),Rate=model('EasyLabelAccountRate',rateSchema),Session=model('EasyLabelAccountSession',sessionSchema),Claim=model('EasyLabelPhoneClaim',claimSchema);
let init;
function ready(){
  if(!init)init=Promise.all([Challenge,Rate,Session,Claim,Registration].map(m=>m.createIndexes())).catch(e=>{init=null;throw e});
  return init;
}
async function transaction(fn){
  await ready();const s=await mongoose.startSession();
  try{return await s.withTransaction(()=>fn(s),{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});}
  finally{await s.endSession();}
}
module.exports={Challenge,Rate,Session,Claim,Registration,ready,transaction};

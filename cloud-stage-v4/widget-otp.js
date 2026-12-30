'use strict';
const d=require('../account-v1/domain');
const MIN=60000,DAY=86400000;
// Injected dependencies allow offline regression tests without a live SMS or DB.
function stageOtp({Challenge,ready,rate,completeVerifiedOtp,gate,provider,now=Date.now}){
 function approved(phone){
   const cfg=gate();
   d.check(cfg&&cfg.phones.has(phone),403,'Only approved staging phone numbers are accepted.');
 }
 async function requestOtp(raw,ip){
   d.secret();
   const phone=d.phoneNumber(raw);
   approved(phone);await ready();
   await rate('widget-ip:'+ip,30);await rate('widget-phone:'+phone,4);
   await rate('widget-day:'+phone,20,DAY);await rate('widget-total',100,DAY);
   approved(phone);
   const challengeId=d.randomToken(),t=now();
   try{
     await Challenge.findOneAndUpdate({phone,$or:[{nextSendAt:{$lte:new Date(t)}},{nextSendAt:{$exists:false}}]},{
       $set:{phone,challengeId,state:'widget_pending',attempts:0,expiresAt:new Date(t+5*MIN),nextSendAt:new Date(t+MIN),deleteAt:new Date(t+20*MIN)},
       $unset:{registrationHash:1,otpHash:1,widgetRequestId:1}
     },{upsert:true,new:true});
   }catch(e){if(e.code===11000)d.fail(429,'Please wait 60 seconds before requesting another OTP.');throw e;}
   try{
     const widgetRequestId=await provider.send(phone);
     approved(phone);
     const sent=await Challenge.updateOne({phone,challengeId,state:'widget_pending',expiresAt:{$gt:new Date(now())}},{$set:{state:'widget_sent',widgetRequestId}});
     d.check(sent.modifiedCount===1,409,'Please request a new OTP.');
   }catch(e){
     await Challenge.updateOne({phone,challengeId,state:'widget_pending'},{$set:{state:'widget_failed'},$unset:{widgetRequestId:1}});
     throw e;
   }
   return {challengeId,expiresIn:300,resendAfter:60};
 }
 async function verifyOtp(challengeId,code,ip,registration){
   d.secret();d.check(d.validToken(challengeId)&&typeof code==='string'&&/^\d{6}$/.test(code),400,'Enter the 6-digit OTP.');
   await ready();await rate('widget-verify:'+ip,60);
   const cfg=gate();d.check(cfg,503,'Private staging unavailable.');
   // Atomic lock: one provider verification at a time, max 5 attempts.
   const row=await Challenge.findOneAndUpdate({challengeId,state:'widget_sent',expiresAt:{$gt:new Date(now())},attempts:{$lt:5},phone:{$in:[...cfg.phones]}},{$set:{state:'widget_verifying'},$inc:{attempts:1}},{new:true}).lean();
   d.check(row,400,'OTP expired, in use or too many attempts. Request a new OTP.');
   try{
     approved(row.phone);
     const valid=await provider.verify(row.widgetRequestId,code,row.phone);
     if(!valid){
       await Challenge.updateOne({challengeId,state:'widget_verifying'},{$set:{state:row.attempts>=5?'widget_failed':'widget_sent'}});
       d.fail(400,'Incorrect or expired OTP. Please try again or request a new OTP.');
     }
     approved(row.phone);
     // Reuses the existing single-consumption account transaction after proof.
     return await completeVerifiedOtp(challengeId,registration,row.phone);
   }catch(e){
     // Unknown outcome, provider/token mismatch, transaction failure: no retry
     // of an already-consumed provider token. New challenge required.
     await Challenge.updateOne({challengeId,state:'widget_verifying'},{$set:{state:'widget_failed'},$unset:{widgetRequestId:1}});
     throw e;
   }
 }
 return {requestOtp,verifyOtp};
}
module.exports={stageOtp};

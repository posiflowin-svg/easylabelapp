'use strict';
const jwt=require('jsonwebtoken');
const User=require('../models/User');
const AccountDeletionRequest=require('../models/AccountDeletionRequest');
const d=require('./domain');
const {Challenge,Rate,Session,Claim,Registration,ready,transaction}=require('./models');
const {sendOtp}=require('./provider');
const MIN=60000,DAY=86400000;
const accessSeconds=20*60;
const expires=()=>new Date(Date.now()+365*DAY);
const invalid='Session needs verification. Please verify your registered mobile number again.';
async function rate(key,limit,window=15*MIN){
  const now=Date.now(),bucket=Math.floor(now/window);
  const id=d.hash(key+':'+bucket+':'+window);
  let row;
  try{row=await Rate.findOneAndUpdate({_id:id},{$inc:{count:1},$setOnInsert:{expiresAt:new Date((bucket+2)*window)}},{new:true,upsert:true});}
  catch(e){if(e.code!==11000)throw e;row=await Rate.findOneAndUpdate({_id:id},{$inc:{count:1}},{new:true});}
  d.check(row&&row.count<=limit,429,'Too many verification requests. Please try again later.');
}
async function requestOtp(raw,ip){
  d.secret();const phone=d.phoneNumber(raw);await ready();
  await rate('ip:'+ip,60);await rate('phone:'+phone,4);
  const challengeId=d.randomToken(),code=d.otp(),now=new Date();
  try{
    await Challenge.findOneAndUpdate({phone,$or:[{nextSendAt:{$lte:now}},{nextSendAt:{$exists:false}}]},{
      $set:{phone,challengeId,otpHash:d.digest(challengeId,code),state:'pending',attempts:0,expiresAt:new Date(Date.now()+5*MIN),nextSendAt:new Date(Date.now()+MIN),deleteAt:new Date(Date.now()+20*MIN)},$unset:{registrationHash:1}
    },{upsert:true,new:true});
  }catch(e){if(e.code===11000)d.fail(429,'Please wait 60 seconds before requesting another OTP.');throw e;}
  try{await sendOtp(phone,code);}
  catch(e){await Challenge.updateOne({phone,challengeId},{$set:{state:'failed'},$unset:{otpHash:1}});throw e;}
  const sent=await Challenge.updateOne({phone,challengeId,state:'pending'},{$set:{state:'sent',expiresAt:new Date(Date.now()+5*MIN)}});
  d.check(sent.modifiedCount===1,409,'Please request a new OTP.');
  return {challengeId,expiresIn:300,resendAfter:60};
}
// Match legacy normalized numbers and commonly formatted historical numbers. Never
// silently select between distinct legacy users with the same verified number.
async function findLegacy(phone,s){
  const matches=await User.find({phone:d.legacyPhonePattern(phone)}).select('_id name phone email referralCode businessCategory businessSubcategory').limit(2).session(s);
  d.check(matches.length<=1,409,'More than one old account uses this number. Please contact POSIFLOW support to recover your account.');
  const claim=await Claim.findById(phone).session(s);
  if(claim){
    d.check(matches.length===1&&String(matches[0]._id)===String(claim.userId),409,'This number requires account recovery. Please contact POSIFLOW support.');
  }
  return {user:matches[0]||null,claim};
}
async function bind(phone,user,claim,s){
  if(!claim)await Claim.create([{_id:phone,userId:user._id}],{session:s});
  // Keep old phone and password exactly as stored; only mark verification.
  await User.updateOne({_id:user._id},{$set:{mobileVerifiedAt:new Date()}},{session:s});
}
function accessToken(row){
  return jwt.sign({sid:String(row._id),purpose:'easy-label-account'},d.secret(),{algorithm:'HS256',subject:String(row.userId),issuer:'easy-label-account-v1',audience:'easy-label-app',expiresIn:accessSeconds});
}
async function startSession(user,phone,s){
  const refreshToken=d.randomToken();
  const [row]=await Session.create([{userId:user._id,phone,refreshHash:d.hash(refreshToken),expiresAt:expires(),lastUsedAt:new Date()}],{session:s});
  return {status:'authenticated',profile:d.profile(user,phone),refreshToken,accessToken:accessToken(row),expiresIn:accessSeconds};
}
async function verifyOtp(challengeId,code,ip,registration){
  d.secret();d.check(d.validToken(challengeId)&&typeof code==='string'&&/^\d{6}$/.test(code),400,'Enter the 6-digit OTP.');
  await ready();await rate('verify:'+ip,100);
  // Consume a try atomically before checking the secret.
  const attempt=await Challenge.findOneAndUpdate({challengeId,state:'sent',expiresAt:{$gt:new Date()},attempts:{$lt:5}},{$inc:{attempts:1}},{new:true}).lean();
  d.check(attempt,400,'OTP expired or too many attempts. Request a new OTP.');
  d.check(d.equal(attempt.otpHash,d.digest(challengeId,code)),400,'Incorrect OTP. Please try again.');
  return completeVerifiedOtp(challengeId,registration);
}
// Internal transaction only: callers must establish OTP proof first.
// Stage-only widget path uses a distinct state and binds the verified phone.
async function completeVerifiedOtp(challengeId,registration,widgetPhone){
  const filter={challengeId,state:widgetPhone===undefined?'sent':'widget_verifying',expiresAt:{$gt:new Date()}};
  if(widgetPhone!==undefined)filter.phone=d.phoneNumber(widgetPhone);
  return transaction(async s=>{
    const row=await Challenge.findOneAndUpdate(filter,{$set:{state:'verified'},$unset:{otpHash:1,widgetRequestId:1}},{new:true,session:s});
    d.check(row,409,'OTP already used or expired. Request a new OTP.');
    const {user,claim}=await findLegacy(row.phone,s);
    if(user){
      await bind(row.phone,user,claim,s);
      row.state='consumed';await row.save({session:s});
      if(registration){const data=registrationInput(registration);await linkVerifiedRegistration(data,row.phone,String(user._id),s);Object.assign(user,businessInput(data));}
      return startSession(user,row.phone,s);
    }
    const registrationToken=d.randomToken();
    row.registrationHash=d.hash(registrationToken);row.expiresAt=new Date(Date.now()+10*MIN);row.deleteAt=new Date(Date.now()+20*MIN);
    await row.save({session:s});
    return {status:'registration_required',registrationToken,phone:row.phone};
  });
}
async function register(token,rawName,registration){
  d.secret();d.check(d.validToken(token),400,'Verify your mobile number first.');
  const name=d.nameValue(rawName);
  return transaction(async s=>{
    const row=await Challenge.findOneAndUpdate({registrationHash:d.hash(token),state:'verified',expiresAt:{$gt:new Date()}},{$set:{state:'consumed'},$unset:{registrationHash:1}},{new:true,session:s});
    d.check(row,400,'Verification expired. Please request a new OTP.');
    let {user,claim}=await findLegacy(row.phone,s);
    if(!user){
      user=new User({name,phone:row.phone,mobileVerifiedAt:new Date()});
      user.referralCode=String(user._id).slice(-4)+Date.now().toString().slice(-6);
      await user.save({session:s});
    }
    await bind(row.phone,user,claim,s);
    if(registration){const data=registrationInput(registration);await linkVerifiedRegistration(data,row.phone,String(user._id),s);Object.assign(user,businessInput(data));}
    return startSession(user,row.phone,s);
  });
}
async function checkedUser(row){
  d.check(row,401,invalid);
  const u=await User.findById(row.userId).select('_id name phone email referralCode businessCategory businessSubcategory');
  let mobile=null;try{if(u)mobile=d.phoneNumber(u.phone);}catch(_){}
  d.check(u&&mobile===row.phone,401,invalid);
  return u;
}
async function refresh(token){
  d.secret();d.check(d.validToken(token),401,invalid);await ready();
  const row=await Session.findOne({refreshHash:d.hash(token),revokedAt:null,expiresAt:{$gt:new Date()}});
  const u=await checkedUser(row);
  const renewed=await Session.updateOne({_id:row._id,revokedAt:null,expiresAt:{$gt:new Date()}},{$set:{expiresAt:expires(),lastUsedAt:new Date()}});
  d.check(renewed.matchedCount===1,401,invalid);
  return {status:'authenticated',profile:d.profile(u,row.phone),accessToken:accessToken(row),expiresIn:accessSeconds};
}
// Refresh credential is high-entropy and stored hashed. Uniform response
// makes repeat/logout-after-lost-response safe and does not enumerate accounts.
async function revokeSession(token,ip){
  d.secret();d.check(d.validToken(token),400,'Invalid session credential.');await ready();
  await rate('revoke:'+ip,60);
  await Session.updateOne({refreshHash:d.hash(token),revokedAt:null},{$set:{revokedAt:new Date()}});
  return {success:true};
}
async function authenticate(token){
  const secret=d.secret();
  let payload;
  try{payload=jwt.verify(token||'',secret,{algorithms:['HS256'],issuer:'easy-label-account-v1',audience:'easy-label-app'});}catch(_){d.fail(401,invalid);}
  d.check(payload?.purpose==='easy-label-account'&&/^[a-f0-9]{24}$/.test(payload.sid||'')&&/^[a-f0-9]{24}$/.test(payload.sub||''),401,invalid);
  await ready();
  const row=await Session.findOne({_id:payload.sid,userId:payload.sub,revokedAt:null,expiresAt:{$gt:new Date()}});
  const u=await checkedUser(row);
  return d.profile(u,row.phone);
}
async function updateProfile(token,rawName){
  const p=await authenticate(token),name=d.nameValue(rawName);
  const u=await User.findByIdAndUpdate(p.id,{$set:{name}},{new:true}).select('_id name phone email businessCategory businessSubcategory');
  d.check(u,401,invalid);return d.profile(u,p.phone);
}
async function requestDeletion(token){
  const p=await authenticate(token);
  const request=await AccountDeletionRequest.findOneAndUpdate({userId:p.id,status:{$in:['pending','processing']}},
    {$setOnInsert:{userId:p.id,name:p.name,email:p.email,phone:p.phone,reason:'Requested from the verified Easy Label account',status:'pending',requestedAt:new Date()}},
    {new:true,upsert:true,setDefaultsOnInsert:true});
  return {success:true,status:request.status};
}
const {registrationInput,businessInput,storedMobileRevision,provisionalMobileDecision,verifiedMobileDecision}=require('./registration-domain');
async function provisional(body,ip){
  const data=registrationInput(body);await ready();
  await rate('registration-ip:'+ip,120);await rate('registration-key:'+data.id,30);
  const {id,...fields}=data;
  // A device secret may update only its own unverified registration.
  // A stale request is ignored; it cannot revert a later correction or
  // demote a verified row. Never look up or merge records by phone alone.
  for(let attempt=0;attempt<5;attempt++){
    let row=await Registration.findById(id);
    if(!row){
      try{
        await Registration.create({_id:id,...fields,mobileVerified:false});
        return {success:true};
      }catch(e){if(e.code!==11000)throw e;continue;}
    }
    if(provisionalMobileDecision(row,data)==='ignore')return {success:true};
    const revision=storedMobileRevision(row);
    const filter={_id:id,mobileVerified:false,linkedUserId:null,phone:row.phone,
      countryIso:row.countryIso,dialCode:row.dialCode,
      ...(revision===0?{$or:[{mobileRevision:0},{mobileRevision:{$exists:false}}]}:{mobileRevision:revision})};
    const updated=await Registration.updateOne(filter,{$set:fields});
    if(updated.matchedCount===1)return {success:true};
    // A concurrent correction or OTP transaction won. Read the new revision
    // and re-evaluate instead of overwriting it.
  }
  d.fail(409,'Registration changed. Please retry.');
}
// This is called inside the verified OTP transaction and is also safe to
// retry using an authenticated session when synchronising business choices.
async function linkVerifiedRegistration(data,phone,userId,s){
  d.check(data.countryIso==='IN'&&data.dialCode==='91'&&data.phone===phone,403,'Mobile verification does not match this profile.');
  const {id,...fields}=data;
  let row=await Registration.findById(id).session(s);
  if(!row){
    [row]=await Registration.create([{_id:id,...fields,mobileVerified:false}],{session:s});
  }
  verifiedMobileDecision(row,data,phone,userId);
  const business=businessInput(data);
  // OTP is for the corrected number. The correction and verification become
  // one transaction, including when provisional sync was delayed/offline.
  const pending=!row.mobileVerified&&!row.linkedUserId;
  await Registration.updateOne({_id:id},{$set:{mobileVerified:true,linkedUserId:userId,verifiedAt:row.verifiedAt||new Date(),
    ...(pending?{name:fields.name,phone:fields.phone,countryIso:fields.countryIso,dialCode:fields.dialCode,mobileRevision:fields.mobileRevision}:{}),
    ...business}},{session:s});
  if(business.businessCategory)await User.updateOne({_id:userId},{$set:business},{session:s});
  return {success:true};
}
async function linkRegistration(token,body,ip){
  const p=await authenticate(token),data=registrationInput(body);
  await rate('registration-link:'+p.id,30);
  return transaction(s=>linkVerifiedRegistration(data,p.phone,p.id,s));
}
async function updateBusiness(token,body){
  const p=await authenticate(token), business=businessInput(body);
  d.check(business.businessCategory,400,'Choose your business category and subcategory.');
  const u=await User.findByIdAndUpdate(p.id,{$set:business},{new:true}).select('_id name phone email businessCategory businessSubcategory');
  d.check(u,401,invalid);
  return {profile:d.profile(u,p.phone)};
}
module.exports={provisional,linkRegistration,updateBusiness,requestOtp,verifyOtp,register,refresh,revokeSession,authenticate,updateProfile,requestDeletion,findLegacy,bind,completeVerifiedOtp,rate};

'use strict';
const d=require('../cloud-premium/domain');
const {annualExpiry}=require('../cloud-premium/payment-domain');
const STAGE_DB=/^posibook_stage_[a-z0-9_]{3,50}$/;
const paymentId=s=>typeof s==='string'&&/^pay_[A-Za-z0-9]{3,80}$/.test(s);
const linkId=s=>typeof s==='string'&&/^plink_[A-Za-z0-9]{3,80}$/.test(s);
const reference=s=>typeof s==='string'&&/^pbk_[a-f0-9]{32}$/.test(s);
function safeLink(url){
  try{const u=new URL(url);return u.protocol==='https:'&&u.hostname==='rzp.io'&&!u.port&&!u.username&&!u.password&&!u.hash&&u.pathname.length>1&&typeof url==='string'&&url.length<=512;}
  catch(_){return false;}
}
function config(env=process.env,now=Date.now()){
  if(env.POSIBOOK_STAGE_V4!=='1')return null;
  const phones=String(env.POSIBOOK_STAGE_PHONES||'').split(',').map(x=>x.trim()).filter(Boolean);
  const expires=Date.parse(env.POSIBOOK_STAGE_EXPIRES_AT||'');
  const keyText=env.POSIBOOK_STAGE_DATA_KEY||'',key=Buffer.from(keyText,'base64');
  const db=env.POSIBOOK_STAGE_DB||'',id=env.POSIBOOK_STAGE_RAZORPAY_KEY_ID||'',secret=env.POSIBOOK_STAGE_RAZORPAY_SECRET||'';
  if(!STAGE_DB.test(db)||!phones.length||phones.length>10||!phones.every(p=>/^[6-9][0-9]{9}$/.test(p))||
    !Number.isFinite(expires)||expires<=now||expires>now+30*86400000||key.length!==32||key.toString('base64')!==keyText||
    !/^rzp_test_[A-Za-z0-9]{5,80}$/.test(id)||secret.length<16||/replace|placeholder|example|changeme/i.test(secret))return null;
  return {phones:new Set(phones),expires,key,db,id,secret};
}
function assertStage(cfg,db,profile){
  d.check(cfg&&cfg.db===db,503,'Private cloud staging unavailable.');
  const owner=d.account(profile);
  d.check(cfg.phones.has(profile.phone),403,'This account is not on the staging allowlist.');
  return owner;
}
function linkMatches(pending,link){
  d.check(reference(pending?.ref)&&linkId(link?.id)&&(!pending.linkId||pending.linkId===link.id)&&link.reference_id===pending.ref&&
    link.amount===d.PRICE_PAISE&&link.currency===d.CURRENCY&&link.accept_partial===false,409,'Test checkout could not be verified.');
}
function validPayment(payment,id){
  return paymentId(id)&&payment?.id===id&&payment.amount===d.PRICE_PAISE&&payment.currency===d.CURRENCY&&
    payment.status==='captured'&&payment.captured===true&&payment.amount_refunded===0&&
    (payment.refund_status===null||payment.refund_status===undefined);
}
function paidGrant(pending,link,payment){
  linkMatches(pending,link);
  d.check(link.status==='paid'&&link.amount_paid===d.PRICE_PAISE&&Array.isArray(link.payments)&&link.payments.length===1,409,'Test payment has not been completed.');
  const part=link.payments[0],id=part.payment_id;
  d.check(validPayment(payment,id),409,'Test payment is not captured or was refunded.');
  return {ref:pending.ref,linkId:link.id,paymentId:id};
}
function applyGrant(state,grant,now){
  if(state.grants.some(x=>x.paymentId===grant.paymentId||x.ref===grant.ref))return null;
  d.check(state.pending?.ref===grant.ref&&state.grants.length<4,409,'Test purchase requires review.');
  return {...state,pending:null,grants:[...state.grants,{...grant,verifiedAt:new Date(now).toISOString()}],
    validUntil:annualExpiry(state.validUntil,new Date(now)).toISOString()};
}
function entitlement(state,now=Date.now()){
 const until=Date.parse(state.validUntil||'');
 return {active:!state.suspended&&state.grants.length>0&&Number.isFinite(until)&&until>now,
   validUntil:Number.isFinite(until)?new Date(until).toISOString():null,
   renewalDue:Number.isFinite(until)&&until-now<=30*86400000,
   suspended:!!state.suspended};
}
module.exports={config,assertStage,safeLink,linkMatches,validPayment,paidGrant,applyGrant,entitlement,paymentId,linkId,reference};

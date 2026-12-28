'use strict';
const crypto=require('node:crypto');
function fail(status,message){throw Object.assign(new Error(message),{status});}
function check(condition,status,message){if(!condition)fail(status,message);}
function phoneNumber(input){
  check(typeof input==='string'&&/^[+0-9\s()-]{10,32}$/.test(input.trim()),400,'Enter a valid Indian mobile number.');
  let value=input.replace(/[^0-9]/g,'');
  if(value.length===12&&value.startsWith('91'))value=value.slice(2);
  if(value.length===11&&value.startsWith('0'))value=value.slice(1);
  check(/^[6-9][0-9]{9}$/.test(value),400,'Enter a valid 10-digit Indian mobile number.');
  return value;
}
function legacyPhonePattern(phone){
  const n=phoneNumber(phone),sep='[\\s()\\-]*';
  return new RegExp('^'+sep+'(?:(?:\\+?9'+sep+'1|0)'+sep+')?'+n.split('').join(sep)+sep+'$');
}
function nameValue(input){
  check(typeof input==='string',400,'Enter your name.');
  const v=input.trim().replace(/\s+/g,' ');
  check(v.length>=2&&v.length<=100&&!/[\x00-\x1f\x7f]/.test(v),400,'Enter a name between 2 and 100 characters.');
  return v;
}
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
const randomToken=()=>crypto.randomBytes(32).toString('hex');
const otp=()=>crypto.randomInt(100000,1000000).toString();
const validToken=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function secret(){
  const key=process.env.ACCOUNT_SESSION_SECRET||'';
  check(Buffer.byteLength(key)>=32&&!/replace|change.?me|example|placeholder/i.test(key),503,'Mobile login is not configured yet. Please contact support.');
  return key;
}
const digest=(challenge,code,key=secret())=>crypto.createHmac('sha256',key).update('otp:'+challenge+':'+code).digest('hex');
function equal(a,b){return typeof a==='string'&&typeof b==='string'&&a.length===b.length&&crypto.timingSafeEqual(Buffer.from(a),Buffer.from(b));}
const profile=(u,phone)=>({id:String(u._id),name:u.name||'',phone:phone||phoneNumber(u.phone),email:u.email||'',mobileVerified:true,...(u.businessCategory&&u.businessSubcategory?{businessCategory:u.businessCategory,businessSubcategory:u.businessSubcategory}:{})});
module.exports={fail,check,phoneNumber,legacyPhonePattern,nameValue,hash,randomToken,otp,validToken,secret,digest,equal,profile};

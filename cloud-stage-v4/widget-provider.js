'use strict';
const d=require('../account-v1/domain');
const BASE='https://api.msg91.com/api/v5/widget/';
const REQ=/^[A-Za-z0-9_-]{12,128}$/;
const JWT=/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
function widgetConfig(env=process.env){
 const authkey=env.ACCOUNT_MSG91_AUTHKEY||'',widgetId=env.ACCOUNT_MSG91_WIDGET_ID||'';
 if(!/^[A-Za-z0-9_-]{12,256}$/.test(authkey)||/replace|placeholder|changeme|example/i.test(authkey)||!/^([a-f0-9]{24})$/.test(widgetId))return null;
 return {authkey,widgetId};
}
function provider(cfg,fetcher=global.fetch){
 d.check(cfg&&cfg.authkey&&cfg.widgetId,503,'Staging OTP is not configured.');
 async function post(path,body){
   try{
     const r=await fetcher(BASE+path,{method:'POST',redirect:'error',headers:{authkey:cfg.authkey,'content-type':'application/json',accept:'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(12000)});
     const data=await r.json();
     d.check(r.ok&&data&&typeof data==='object',503,'OTP provider unavailable.');
     return data;
   }catch(_){d.fail(503,'OTP provider unavailable. Please request a new OTP.');}
 }
 return {
   async send(phone){
     const identifier='91'+d.phoneNumber(phone);
     const result=await post('sendOtp',{widgetId:cfg.widgetId,identifier});
     d.check(result.type==='success'&&result.hasError!==true&&typeof result.message==='string'&&REQ.test(result.message),503,'Could not send OTP. Check staging OTP configuration or balance.');
     return result.message;
   },
   async verify(reqId,code,phone){
     d.check(typeof reqId==='string'&&REQ.test(reqId)&&typeof code==='string'&&/^\d{6}$/.test(code),400,'Invalid OTP challenge.');
     const result=await post('verifyOtp',{widgetId:cfg.widgetId,reqId,otp:code});
     if(result.type==='error')return false; // no login from HTTP 200 alone
     d.check(result.type==='success'&&result.hasError!==true&&typeof result.message==='string'&&result.message.length<=8192&&JWT.test(result.message),503,'OTP verification could not be confirmed.');
     const proof=await post('verifyAccessToken',{'access-token':result.message});
     d.check(proof.type==='success'&&proof.hasError!==true&&proof.message==='91'+d.phoneNumber(phone),403,'OTP verification does not match this mobile number.');
     return true;
   }
 };
}
module.exports={widgetConfig,provider};

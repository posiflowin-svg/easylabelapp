'use strict';
const d=require('./domain');
// MSG91 SendOTP accepts a caller-generated OTP. We validate our own HMAC-bound
// challenge, never trust a client-supplied number or provider response alone.
async function sendOtp(phone,code){
  const authkey=process.env.ACCOUNT_MSG91_AUTHKEY,template=process.env.ACCOUNT_MSG91_OTP_TEMPLATE_ID;
  d.check(authkey&&template,503,'SMS verification is not configured. Please contact support.');
  const url=new URL('https://control.msg91.com/api/v5/otp');
  url.search=new URLSearchParams({template_id:template,mobile:'91'+phone,otp:code,otp_length:'6',otp_expiry:'5',invisible:'0'});
  let res,data;
  try{
    res=await fetch(url,{method:'POST',headers:{authkey,'content-type':'application/json','accept':'application/json'},body:'{}',signal:AbortSignal.timeout(12000)});
    data=await res.json();
  }catch(_){d.fail(503,'Could not send the OTP. Please try again shortly.');}
  d.check(res.ok&&data?.type==='success',503,'Could not send the OTP. Please try again shortly.');
}
module.exports={sendOtp};

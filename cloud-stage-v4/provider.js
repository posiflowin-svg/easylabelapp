'use strict';
const d=require('../cloud-premium/domain'),v=require('./domain');
function provider(cfg,fetcher=fetch){
 d.check(/^rzp_test_[A-Za-z0-9]{5,80}$/.test(cfg?.id||''),503,'Only Razorpay test keys are supported.');
 async function call(path,body){
   let response,data;
   try{
     response=await fetcher('https://api.razorpay.com/v1'+path,{method:body?'POST':'GET',redirect:'error',
       headers:{authorization:'Basic '+Buffer.from(cfg.id+':'+cfg.secret).toString('base64'),'content-type':'application/json'},
       body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(15000)});
     const raw=await response.text();
     if(raw.length>1024*1024)throw Error('Oversized response');
     data=JSON.parse(raw);
   }catch(_){throw new d.CloudError(503,'Test checkout unavailable. Check again before creating another payment.');}
   d.check(response.ok,503,'Razorpay test service could not confirm the request.');
   return data;
 }
 return {
   create:pending=>call('/payment_links',{amount:d.PRICE_PAISE,currency:d.CURRENCY,accept_partial:false,reference_id:pending.ref,
     description:'PosiBook Cloud Premium annual TEST purchase – no real money',expire_by:Math.floor(Date.now()/1000)+3600,
     notify:{sms:false,email:false},reminder_enable:false}),
   async find(ref){
     d.check(v.reference(ref),400,'Invalid test checkout reference.');
     const data=await call('/payment_links?reference_id='+encodeURIComponent(ref));
     d.check(Array.isArray(data.payment_links),503,'Test checkout lookup unavailable.');
     const matches=data.payment_links.filter(x=>x.reference_id===ref);
     d.check(matches.length<=1,409,'Test checkout requires review.');
     return matches[0]||null;
   },
   link:id=>{d.check(v.linkId(id),400,'Invalid checkout identity.');return call('/payment_links/'+id);},
   payment:id=>{d.check(v.paymentId(id),400,'Invalid payment identity.');return call('/payments/'+id);}
 };
}
module.exports={provider};

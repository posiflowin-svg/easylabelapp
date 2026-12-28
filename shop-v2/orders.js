'use strict';
const crypto=require('node:crypto');
const {Product,Order,Outbox,PaymentEvent,transaction,ready}=require('./models');
const d=require('./domain');
const env=process.env;
const orderToken=req=>{
  const t=(req.get('authorization')||'').replace(/^Bearer /,'');
  d.check(/^[a-f0-9]{64}$/.test(t),'Order access token required.',401);return t;
};
const publicOrder=o=>({id:o.id,status:o.status,payment:o.payment,total:o.total,paymentUrl:o.status==='awaiting_payment'?o.linkUrl||null:null,trackingNumber:o.trackingNumber||'',carrier:o.carrier||'',created:o.createdAt,updated:o.updatedAt});
const reserved=['creating_payment','payment_review','awaiting_payment','confirmed_cod'];
async function productsFor(body,session){
  const skus=d.requestItems(body).map(v=>v.sku);
  const q=Product.find({active:true,'variants.sku':{$in:skus}}).lean();
  if(session)q.session(session);
  return q;
}
async function quote(body){
  const cfg=d.config();
  return d.quote(body,await productsFor(body),cfg);
}
async function orderEvent(o,type,session){
  const eventId=o.id+':'+type;
  await Outbox.updateOne({eventId},{$setOnInsert:{eventId,orderId:o.id,payload:{eventId,type,source:'easy_label_shop',orderId:o.id,status:o.status,payment:o.payment,paymentId:o.paymentId||'',created:o.createdAt,order:o.details,trackingNumber:o.trackingNumber||'',carrier:o.carrier||''},nextAt:new Date()}},{upsert:true,session});
}
async function razorpay(path,method='GET',data){
  const response=await fetch('https://api.razorpay.com/v1'+path,{method,headers:{Authorization:'Basic '+Buffer.from(env.SHOP_V2_RAZORPAY_KEY_ID+':'+env.SHOP_V2_RAZORPAY_KEY_SECRET).toString('base64'),'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined,signal:AbortSignal.timeout(15000)});
  if(!response.ok)throw Error('Payment provider unavailable.');
  return response.json();
}
const sameOwner=(o,accountUserId)=>String(o.accountUserId||'')===String(accountUserId||'');
async function createOrder(body,token,accountUserId=null){
  const tokenHash=d.sha(token),requestHash=d.requestFingerprint(body);
  let existing=await Order.findOne({tokenHash}).select('+requestHash').lean();
  if(existing){d.check(sameOwner(existing,accountUserId)&&existing.requestHash===requestHash,'An earlier checkout attempt exists. Open My Orders to recover it.',409);return publicOrder(existing);}
  const cfg=d.config();
  let result;
  try{
    result=await transaction(async session=>{
      existing=await Order.findOne({tokenHash}).select('+requestHash').session(session).lean();
      if(existing){
        d.check(sameOwner(existing,accountUserId)&&existing.requestHash===requestHash,'An earlier checkout attempt exists. Open My Orders to recover it.',409);
        return {order:existing,created:false};
      }
      const q=d.quote(body,await productsFor(body,session),cfg);
      d.check(body.expectedTotal===q.total,'Price or shipping changed. Review the total again.',409);
      for(const l of q.items){
        const upd=await Product.updateOne({_id:l.productId,active:true,variants:{$elemMatch:{sku:l.sku,active:true,stock:{$gte:l.quantity},price:l.price}}},
          {$inc:{'variants.$.stock':-l.quantity,revision:1}},{session});
        d.check(upd.modifiedCount===1,'Stock or product price changed. Review your cart.',409);
      }
      const [order]=await Order.create([{id:'PSF-'+crypto.randomBytes(9).toString('hex').toUpperCase(),tokenHash,requestHash,accountUserId,details:q,payment:q.payment,status:q.payment==='cod'?'confirmed_cod':'creating_payment',total:q.total}],{session});
      if(q.payment==='cod')await orderEvent(order,'order.confirmed',session);
      return {order:order.toObject(),created:true};
    });
  }catch(e){
    if(e.code===11000){
      existing=await Order.findOne({tokenHash}).select('+requestHash').lean();
      if(existing){d.check(sameOwner(existing,accountUserId)&&existing.requestHash===requestHash,'An earlier checkout attempt exists. Open My Orders to recover it.',409);return publicOrder(existing);}
    }
    throw e;
  }
  const o=result.order;
  if(!result.created||o.payment==='cod')return publicOrder(o);
  try{
    const q=o.details;
    const link=await razorpay('/payment_links','POST',{
      amount:o.total,currency:'INR',accept_partial:false,reference_id:o.id,description:'POSIFLOW Shop '+o.id,
      customer:{name:q.customer.name,contact:'+91'+q.customer.phone,...(q.customer.email?{email:q.customer.email}:{})},
      notify:{sms:false,email:false},reminder_enable:false,expire_by:Math.floor(Date.now()/1000)+3600,
    });
    if(!/^plink_[A-Za-z0-9]+$/.test(link.id||'')||!/^https:\/\//.test(link.short_url||''))throw Error('Invalid payment link.');
    await Order.updateOne({id:o.id,status:'creating_payment'},{$set:{linkId:link.id,linkUrl:link.short_url,status:'awaiting_payment'}});
  }catch(_){
    // The provider may have accepted a request despite a connection failure.
    // Keep reservation; never blindly create a second link or release stock.
    await Order.updateOne({id:o.id,status:'creating_payment'},{$set:{status:'payment_review'}});
  }
  return publicOrder(await Order.findOne({id:o.id}).lean());
}
async function myOrders(accountUserId){
  const rows=await Order.find({accountUserId}).sort({createdAt:-1,_id:-1}).limit(100).lean();
  return {orders:rows.map(publicOrder)};
}
async function current(token,accountUserId=null){
  const o=await Order.findOne({tokenHash:d.sha(token)}).lean();
  d.check(o&&(!o.accountUserId||sameOwner(o,accountUserId)),'No order exists for this attempt.',404);return publicOrder(o);
}
async function restoreStock(o,session){
  for(const l of o.details.items){
    const upd=await Product.updateOne({_id:l.productId,'variants.sku':l.sku},{$inc:{'variants.$.stock':l.quantity,revision:1}},{session});
    d.check(upd.modifiedCount===1,'Reserved SKU needs manual stock reconciliation.',409);
  }
}
async function release(o,status,session) {
  if(!reserved.includes(o.status))return;
  await restoreStock(o,session);
  o.status=status;await o.save({session});
  if(o.payment==='cod')await orderEvent(o,'order.cancelled',session);
}
async function webhook(raw,signature,eventId){
  d.check(Buffer.isBuffer(raw)&&env.SHOP_V2_RAZORPAY_WEBHOOK_SECRET&&d.equal(d.sign(env.SHOP_V2_RAZORPAY_WEBHOOK_SECRET,raw),signature),'Invalid webhook signature.',401);
  let body;try{body=JSON.parse(raw);}catch(_){throw d.err(400,'Invalid webhook body.');}
  if(!['payment_link.paid','payment_link.expired','payment_link.cancelled'].includes(body.event))return {ok:true};
  const link=body.payload?.payment_link?.entity,pay=body.payload?.payment?.entity;
  d.check(link&&/^PSF-[0-9A-F]{18}$/.test(link.reference_id||'')&&/^plink_[A-Za-z0-9]+$/.test(link.id||''),'Invalid payment link reference.');
  const eid=typeof eventId==='string'&&eventId.length<=160&&eventId?eventId:d.sha(raw);
  try{
    await transaction(async session=>{
      if(await PaymentEvent.exists({eventId:eid}).session(session))return;
      const o=await Order.findOne({id:link.reference_id}).session(session);
      d.check(o&&o.payment==='prepaid','Shop order not found.',404);
      d.check((!o.linkId||o.linkId===link.id)&&link.currency==='INR'&&link.amount===o.total,'Payment reference or amount mismatch.',409);
      if(body.event==='payment_link.paid'){
        d.check(link.status==='paid'&&link.amount_paid===o.total&&pay&&pay.status==='captured'&&pay.currency==='INR'&&pay.amount===o.total&&/^pay_[A-Za-z0-9]+$/.test(pay.id||''),'Payment not fully captured.',409);
        if(['creating_payment','payment_review','awaiting_payment'].includes(o.status)){
          o.status='paid';o.paymentId=pay.id;o.linkId=link.id;
          await o.save({session});await orderEvent(o,'order.confirmed',session);
        }else d.check(['paid','processing','shipped','delivered'].includes(o.status)&&o.paymentId===pay.id,'Payment requires reconciliation.',409);
      }else{
        const status=body.event==='payment_link.expired'?'expired':'cancelled';
        d.check(link.status===status&&link.amount_paid===0,'Payment requires reconciliation.',409);
        await release(o,status==='expired'?'payment_expired':'cancelled',session);
      }
      await PaymentEvent.create([{eventId:eid}],{session});
    });
  }catch(e){
    if(e.code===11000&&await PaymentEvent.exists({eventId:eid}))return {ok:true};
    throw e;
  }
  return {ok:true};
}
async function statusChange(body){
  d.check(body&&/^PSF-[0-9A-F]{18}$/.test(body.id||''),'Invalid order ID.');
  return transaction(async session=>{
    const o=await Order.findOne({id:body.id}).session(session);
    d.check(o,'Order not found.',404);
    if(body.status==='cancelled'&&o.status==='confirmed_cod'){await release(o,'cancelled',session);return publicOrder(o);}
    const allowed={confirmed_cod:['processing'],paid:['processing'],processing:['shipped'],shipped:['delivered']};
    d.check(allowed[o.status]?.includes(body.status),'Invalid status transition. Prepaid refunds require payment reconciliation.',409);
    if(body.status==='shipped'){
      d.check(typeof body.trackingNumber==='string'&&body.trackingNumber.trim().length<=100&&typeof body.carrier==='string'&&body.carrier.trim().length<=100,'Invalid tracking details.');
      o.trackingNumber=body.trackingNumber.trim();o.carrier=body.carrier.trim();
    }
    o.status=body.status;await o.save({session});await orderEvent(o,'order.'+o.status,session);
    return publicOrder(o);
  });
}
let worker,working=false;
async function flushOutbox(){
  const url=env.SHOP_V2_CRM_ORDER_WEBHOOK_URL,secret=env.SHOP_V2_CRM_ORDER_WEBHOOK_SECRET;
  if(working||!url?.startsWith('https://')||!secret)return;
  working=true;
  try{
    await ready();
    const candidates=await Outbox.find({sentAt:null,nextAt:{$lte:new Date()},$or:[{leaseUntil:null},{leaseUntil:{$lt:new Date()}}]}).sort({createdAt:1,_id:1}).limit(15).lean();
    for(const row of candidates){
      const earlier=await Outbox.exists({orderId:row.orderId,sentAt:null,$or:[{createdAt:{$lt:row.createdAt}},{createdAt:row.createdAt,_id:{$lt:row._id}}]});
      if(earlier)continue;
      const leaseId=crypto.randomUUID(),now=new Date();
      const claim=await Outbox.findOneAndUpdate({_id:row._id,sentAt:null,nextAt:{$lte:now},$or:[{leaseUntil:null},{leaseUntil:{$lt:now}}]},{$set:{leaseId,leaseUntil:new Date(Date.now()+60000)}},{new:true}).lean();
      if(!claim)continue;
      try{
        const raw=JSON.stringify(claim.payload);
        const res=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json','X-Posiflow-Signature':d.sign(secret,raw),'Idempotency-Key':claim.eventId},body:raw,signal:AbortSignal.timeout(10000)});
        if(!res.ok)throw Error('CRM did not acknowledge event.');
        await Outbox.updateOne({_id:claim._id,leaseId},{$set:{sentAt:new Date(),leaseUntil:null},$unset:{leaseId:1}});
      }catch(_){
        await Outbox.updateOne({_id:claim._id,leaseId},{$inc:{attempts:1},$set:{nextAt:new Date(Date.now()+Math.min(3600000,5000*2**Math.min(claim.attempts,10))),leaseUntil:null},$unset:{leaseId:1}});
      }
    }
  }catch(e){console.error('[SHOP_V2_CRM]',e.code||e.name);}
  finally{working=false;}
}
function startWorker(){
  if(worker||!env.SHOP_V2_CRM_ORDER_WEBHOOK_URL||!env.SHOP_V2_CRM_ORDER_WEBHOOK_SECRET)return;
  worker=setInterval(()=>void flushOutbox(),15000);worker.unref();
}
module.exports={orderToken,publicOrder,quote,createOrder,current,myOrders,webhook,statusChange,startWorker,reserved,flushOutbox};

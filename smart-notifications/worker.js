'use strict';
const crypto=require('node:crypto'),firebase=require('firebase-admin');
const legacyFirebase=require('../services/firebaseService');
const {Device,Campaign,Delivery,Daily,Conversion,Cursor,ready}=require('./models');
const {Order,Outbox}=require('../shop-v2/models');
const d=require('./domain');
const BATCH=150;
const base=()=> (process.env.SMART_NOTIFICATION_PUBLIC_BASE||'https://easylabelapp.onrender.com').replace(/\/+$/,'')+'/api/smart-notifications/v1';
let running=false,timer;
// A unique daily reservation is shared by every worker. An interrupted send
// is never blindly retried; its status becomes unknown, not a second push.
async function reserve(device,c,now){
  if(c.type==='orders'||c.testDevice)return true;
  const _id=device._id+':'+d.day(now);
  try{await Daily.create({_id,campaignId:String(c._id),expiresAt:new Date(now+2*d.DAY)});return true;}
  catch(e){if(e.code!==11000)throw e;const old=await Daily.findById(_id).lean();return old?.campaignId===String(c._id);}
}
async function dispatch(c, devices, now){
  const rows=[];
  for(const device of devices){
    if(!await reserve(device,c,now))continue;
    const campaignId=String(c._id),_id=d.sha(campaignId+':'+device._id);
    const old=await Delivery.findOneAndUpdate({_id},{$setOnInsert:{
      campaignId,deviceId:device._id,platform:device.platform,accountId:device.accountId||null,privateAccount:c.type==='orders'?c.accountId:null,
      notification:d.publicCampaign(c),status:'pending',expiresAt:c.expiresAt
    }},{upsert:true,new:true,setDefaultsOnInsert:true});
    if(old.status!=='pending')continue;
    // Check preference/token again immediately before enqueueing.
    const current=await Device.findOne({...d.eligible(c,now),_id:device._id}).select('+token').lean();
    if(!current){await Delivery.updateOne({_id,status:'pending'},{$set:{status:'skipped'}});continue;}
    const claimed=await Delivery.updateOne({_id,status:'pending'},{$set:{status:'sending',attemptAt:new Date()}});
    if(claimed.modifiedCount===1)rows.push({_id,token:current.token,deviceId:device._id});
  }
  if(!rows.length)return;
  const bulk=d.payload(c,base(),now);
  try{
    const result=await firebase.messaging().sendEachForMulticast({...bulk,tokens:rows.map(x=>x.token)});
    await Delivery.bulkWrite(rows.map((r,i)=>{
      const outcome=result.responses[i];
      return {updateOne:{filter:{_id:r._id,status:'sending'},update:{$set:outcome?.success?{status:'accepted',acceptedAt:new Date()}:{status:outcome?'failed':'unknown'}}}};
    }));
    const bad=new Set(['messaging/registration-token-not-registered','messaging/invalid-registration-token']);
    const invalid=rows.filter((r,i)=>bad.has(result.responses[i]?.error?.code));
    if(invalid.length)await Device.bulkWrite(invalid.map(r=>({updateOne:{filter:{_id:r.deviceId,token:r.token},update:{$set:{enabled:false}}}})));
  }catch(e){
    // FCM may have accepted some of a timed-out batch. Do not replay it.
    await Delivery.updateMany({_id:{$in:rows.map(x=>x._id)},status:'sending'},{$set:{status:'unknown'}});
    console.warn('[SMART_NOTIFY] Push batch outcome unknown',e.code||e.name);
  }
}
async function runCampaign(now=Date.now()){
  await Campaign.updateMany({status:{$in:['scheduled','sending']},expiresAt:{$lte:new Date(now)},$or:[{leaseUntil:null},{leaseUntil:{$lt:new Date(now)}}]},{$set:{status:'expired',finishedAt:new Date(now)}});
  const leaseId=crypto.randomUUID();
  const c=await Campaign.findOneAndUpdate({status:{$in:['scheduled','sending']},scheduleAt:{$lte:new Date(now)},expiresAt:{$gt:new Date(now)},
    $or:[{leaseUntil:null},{leaseUntil:{$lt:new Date(now)}}],...(d.quiet(now)?{$and:[{$or:[{type:'orders'},{testDevice:{$type:'string'}}]}]}:{})
  },{$set:{status:'sending',leaseId,leaseUntil:new Date(now+15*60000)}},{sort:{scheduleAt:1,_id:1},new:true}).lean();
  if(!c)return;
  const filter={_id:c._id,leaseId,status:'sending'};
  try{
    if(!legacyFirebase.initialize()){
      await Campaign.updateOne(filter,{$set:{status:'scheduled',leaseUntil:new Date(now+60000)},$unset:{leaseId:1}});return;
    }
    // Mark abandoned in-flight deliveries from a previous worker unknown.
    await Delivery.updateMany({campaignId:String(c._id),status:'sending',attemptAt:{$lt:new Date(now-15*60000)}},{$set:{status:'unknown'}});
    const q=d.eligible(c,now);
    if(c.cursor)q._id=q._id?{$eq:q._id,$gt:c.cursor}:{$gt:c.cursor};
    const devices=await Device.find(q).select('+token').sort({_id:1}).limit(BATCH).lean();
    if(!devices.length){
      await Campaign.updateOne(filter,{$set:{status:'sent',finishedAt:new Date()},$unset:{leaseId:1,leaseUntil:1}});return;
    }
    if(+c.expiresAt>Date.now())await dispatch(c,devices,now);
    await Campaign.updateOne(filter,{$set:{cursor:devices.at(-1)._id,status:devices.length<BATCH?'sent':'scheduled',...(devices.length<BATCH?{finishedAt:new Date()}:{})},$unset:{leaseId:1,leaseUntil:1}});
  }catch(e){
    console.error('[SMART_NOTIFY] Campaign worker',e.code||e.name);
    await Campaign.updateOne(filter,{$set:{status:'scheduled',leaseUntil:new Date(Date.now()+60000)},$unset:{leaseId:1}});
  }
}
const orderTypes={'order.confirmed':['Order confirmed','Your POSIFLOW order is confirmed. View its status in My Orders.'],
  'order.shipped':['Your order is on its way','Your POSIFLOW order has been dispatched. Open My Orders for tracking.'],
  'order.delivered':['Order delivered','Your POSIFLOW order has been marked delivered. Open My Orders.'],
  'order.cancelled':['Order status updated','Please open My Orders to review your order status.']};
async function orderEvents(now=Date.now()){
  // Independent reader of the existing CRM outbox. Never changes order,
  // payment or CRM delivery records. Start from rollout, not old orders.
  let cursor=await Cursor.findById('shop-outbox').lean();
  if(!cursor){
    const latest=await Outbox.findOne().sort({_id:-1}).select('_id').lean();
    await Cursor.updateOne({_id:'shop-outbox'},{$setOnInsert:{lastId:latest?String(latest._id):''}},{upsert:true});return;
  }
  const rows=await Outbox.find(cursor.lastId?{_id:{$gt:cursor.lastId}}:{}).sort({_id:1}).limit(100).select('orderId payload.type createdAt').lean();
  for(const row of rows){
    const type=row.payload?.type;
    if(orderTypes[type]||type==='order.processing'){
      const order=await Order.findOne({id:row.orderId}).select('id accountUserId status total createdAt').lean();
      if(order?.accountUserId){
        const accountId=String(order.accountUserId);
        if(type==='order.confirmed'){
          // Last actual server-recorded CTA click in the 24 hours BEFORE
          // checkout. Only verified account-linked clicks are eligible.
          const click=await Delivery.findOne({clickAccountId:accountId,clickedAt:{$gte:new Date(+order.createdAt-d.DAY),$lte:order.createdAt},'notification.target':{$in:['shop','shop_category','shop_product']},privateAccount:null,'notification.test':{$ne:true}}).sort({clickedAt:-1}).lean();
          if(click)await Conversion.updateOne({_id:order.id},{$setOnInsert:{campaignId:click.campaignId,platform:click.platform,orderValue:order.total,orderCreatedAt:order.createdAt},$set:{status:order.status}},{upsert:true});
        }else await Conversion.updateOne({_id:order.id},{$set:{status:order.status,orderValue:order.total}});
        if(orderTypes[type]&&process.env.SMART_NOTIFICATION_ORDER_PUSH==='true'&&+row.createdAt>now-d.DAY){
          // Do not send old intermediate statuses. Order pushes contain no
          // customer/order identifiers on the lock screen.
          const valid=type==='order.confirmed'?['confirmed_cod','paid'].includes(order.status):order.status===type.slice(6);
          if(valid){
            const [title,body]=orderTypes[type];
            await Campaign.updateOne({eventKey:'order:'+order.id+':'+type},{$setOnInsert:{
              name:title,title,body,type:'orders',mascot:'guide',target:'orders',value:'',accountId,
              platform:'all',verification:'verified',scheduleAt:new Date(now),expiresAt:new Date(now+d.DAY),status:'scheduled'
            }},{upsert:true});
          }
        }
      }
    }
    await Cursor.updateOne({_id:'shop-outbox',lastId:cursor.lastId},{$set:{lastId:String(row._id)}});
    cursor.lastId=String(row._id);
  }
}
async function tick(){
  if(running)return;running=true;
  try{await ready();await orderEvents();await runCampaign();}catch(e){console.error('[SMART_NOTIFY] Worker',e.code||e.name);}
  finally{running=false;}
}
function startWorker(){if(timer)return;timer=setInterval(tick,15000);timer.unref?.();const t=setTimeout(tick,7000);t.unref?.();}
module.exports={startWorker,dispatch,reserve,runCampaign,orderEvents};

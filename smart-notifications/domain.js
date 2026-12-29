'use strict';
const crypto=require('node:crypto');
const DAY=86400000, IST=19800000;
const TYPES=['offers','tips','updates'];
const MASCOTS=['guide','welcome','none'];
const PLATFORMS=['android','ios'];
const TARGETS=['none','label_designer','quick_billing','templates','printer_connection','shop','shop_category','shop_product','projects','guide'];
const SHOP_CATEGORIES=['Label printers','Receipt & mobile printers','Thermal & label rolls','Barcode scanners','POS & accessories'];
const ID=/^[a-f0-9]{24}$/, KEY=/^[a-f0-9]{64}$/;
const sha=s=>crypto.createHash('sha256').update(s).digest('hex');
const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
const check=(valid,message,status=400)=>{if(!valid)fail(status,message);};
const day=(now=Date.now())=>new Date(+now+IST).toISOString().slice(0,10);
const hour=(now=Date.now())=>new Date(+now+IST).getUTCHours();
const quiet=now=>hour(now)<9||hour(now)>=21;
const strictString=(v,max,required=false)=>{check(typeof v==='string'&&v.trim().length<=max&&(!required||v.trim()),'Invalid text field.');return v.trim();};
const integer=(v,max)=>{check(/^(0|[1-9]\d*)$/.test(String(v))&&Number(v)<=max,'Invalid numeric filter.');return Number(v);};
const asDate=v=>{check(typeof v==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?(?:Z|[+-]\d\d:\d\d)$/.test(v),'Choose a valid schedule.');const x=new Date(v);check(Number.isFinite(+x),'Choose a valid schedule.');return x;};
function campaign(body, taxonomy, now=Date.now()){
  const type=body.type, mascot=body.mascot, target=body.target, platform=body.platform, verification=body.verification;
  check(TYPES.includes(type)&&MASCOTS.includes(mascot)&&TARGETS.includes(target),'Choose a notification type, guide and destination.');
  check(['all',...PLATFORMS].includes(platform)&&['all','verified','unverified'].includes(verification),'Invalid audience.');
  const businessCategory=strictString(body.businessCategory||'',120), businessSubcategory=strictString(body.businessSubcategory||'',120);
  check(!businessCategory? !businessSubcategory : Object.hasOwn(taxonomy,businessCategory)&&(!businessSubcategory||taxonomy[businessCategory].includes(businessSubcategory)),'Choose a valid business category.');
  let value=strictString(body.value||'',120);
  if(target==='shop_category')check(SHOP_CATEGORIES.includes(value),'Choose a valid shop category.');
  else if(target==='shop_product')check(ID.test(value),'Choose a valid active shop product.');
  else value='';
  const scheduleAt=asDate(body.scheduleAt),expiresAt=asDate(body.expiresAt);
  check(+expiresAt>Math.max(now,+scheduleAt)&&+expiresAt-now<=30*DAY,'Expiry must be after the scheduled time and within 30 days.');
  check(+scheduleAt<=now+30*DAY,'Schedule within 30 days.');
  return {name:strictString(body.name,80,true),title:strictString(body.title,70,true),body:strictString(body.body,220,true),type,mascot,target,value,
    platform,verification,businessCategory,businessSubcategory,minDaily:integer(body.minDaily||0,1000000),minTotal:integer(body.minTotal||0,100000000),
    inactiveDays:integer(body.inactiveDays||0,29),neverBilling:body.neverBilling==='true'||body.neverBilling===true,
    printerModel:strictString(body.printerModel||'',80).toLowerCase(),scheduleAt,expiresAt};
}
function key(raw){check(typeof raw==='string'&&KEY.test(raw),'Device authorization required.',401);return sha(raw);}
function registration(body,taxonomy,profile,now=Date.now()){
  check(PLATFORMS.includes(body.platform),'Unsupported device.');
  check(typeof body.marketing==='boolean'&&typeof body.orders==='boolean'&&typeof body.permission==='boolean','Invalid notification preference.');
  const token=body.token==null||body.token===''?null:strictString(body.token,4096,true);
  check(!token||token.length>=20,'Invalid device token.');
  let category=profile?.businessCategory??body.businessCategory??'',sub=profile?.businessSubcategory??body.businessSubcategory??'';
  if(!Object.hasOwn(taxonomy,category)||!taxonomy[category].includes(sub)){category='';sub='';}
  const today=day(now);
  const reportedDay=typeof body.printDay==='string'&&body.printDay===today?today:'';
  return {platform:body.platform,version:strictString(body.version||'',60),token,permission:body.permission,
    marketing:body.marketing,orders:body.orders,accountId:profile?.id||null,accountCheckedAt:profile?new Date(now):null,
    businessCategory:category,businessSubcategory:sub,printDay:reportedDay,dailyCopies:reportedDay?integer(body.dailyCopies||0,1000000):0,
    totalCopies:integer(body.totalCopies||0,100000000),popupDay:body.popupDay===today?today:'',
    usedBilling:body.usedBilling===true,printerModel:strictString(body.printerModel||'',80).toLowerCase(),lastSeenAt:new Date(now),
    enabled:!!token&&body.permission&&(body.marketing||body.orders)};
}
function eligible(c, now=Date.now()){
  const q={enabled:true,permission:true,token:{$type:'string'},lastSeenAt:{$gte:new Date(now-30*DAY)}};
  if(c.testDevice){q._id=c.testDevice;return q;}
  if(c.type==='orders'){
    Object.assign(q,{orders:true,accountId:c.accountId,accountCheckedAt:{$gte:new Date(now-30*DAY)}});
    return q;
  }
  q.marketing=true;q.popupDay={$ne:day(now)};
  // The daily reservation is claimed atomically immediately before sending.
  if(c.platform!=='all')q.platform=c.platform;
  if(c.verification==='verified')q.accountId={$ne:null};
  if(c.verification==='unverified')q.accountId=null;
  if(c.businessCategory)q.businessCategory=c.businessCategory;
  if(c.businessSubcategory)q.businessSubcategory=c.businessSubcategory;
  if(c.minDaily){q.printDay=day(now);q.dailyCopies={$gte:c.minDaily};}
  if(c.minTotal)q.totalCopies={$gte:c.minTotal};
  if(c.inactiveDays)q.lastSeenAt.$lte=new Date(now-c.inactiveDays*DAY);
  if(c.neverBilling)q.usedBilling=false;
  if(c.printerModel)q.printerModel={$regex:c.printerModel.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')};
  return q;
}
function publicCampaign(c){return {id:String(c._id),title:c.title,body:c.body,type:c.type,mascot:c.mascot,target:c.target,value:c.value||'',image:c.imagePath||'',createdAt:c.createdAt,expiresAt:c.expiresAt,test:!!c.testDevice};}
function payload(c,base,now=Date.now()){
  const image=c.imagePath?base+c.imagePath: c.mascot!=='none'?base+(c.mascot==='welcome'?'/welcome.png':'/guide.png'):'';
  const ttl=Math.max(0,Math.min(24*3600000,+new Date(c.expiresAt)-now));
  const isOrder=c.type==='orders';
  return {notification:{title:c.title,body:c.body},data:{kind:'posiflow_smart_v1',notificationId:String(c._id)},
    android:{priority:'high',ttl,notification:{channelId:isOrder?'easylabel_v2_orders':'easylabel_v2_marketing',icon:'ic_stat_posiflow',color:'#FF681C',tag:String(c._id),...(image?{imageUrl:image}:{})}},
    apns:{headers:{'apns-expiration':String(Math.floor((now+ttl)/1000)),'apns-collapse-id':String(c._id)},
      payload:{aps:{sound:'default',...(image?{mutableContent:true}:{})}},...(image?{fcmOptions:{imageUrl:image}}:{})}};
}
const rate=(a,b)=>b?Math.round(1000*a/b)/10:0;
function summarize(rows){
  const p={android:{},ios:{}};
  for(const row of rows){if(!PLATFORMS.includes(row._id))continue;p[row._id]=row;}
  const fields=['accepted','failed','unknown','inAppShown','opened','clicked','productViews','cartAdds'];
  for(const v of Object.values(p))for(const k of fields)v[k]=Number(v[k]||0);
  const total=Object.fromEntries(fields.map(k=>[k,p.android[k]+p.ios[k]]));
  return {...total,openRate:rate(rows.reduce((a,b)=>a+Number(b.acceptedOpened||0),0),total.accepted),clickRate:rate(rows.reduce((a,b)=>a+Number(b.acceptedClicked||0),0),total.accepted),platforms:p};
}
module.exports={DAY,TYPES,MASCOTS,PLATFORMS,TARGETS,SHOP_CATEGORIES,ID,KEY,sha,day,hour,quiet,check,integer,campaign,key,registration,eligible,publicCampaign,payload,summarize};

'use strict';
const express=require('express'),multer=require('multer'),path=require('node:path'),crypto=require('node:crypto');
const {requireAdmin}=require('../middleware/adminSecurity');
const {authenticate}=require('../account-v1/service');
const taxonomy=require('../account-v1/business-taxonomy.json');
const {imageAsset}=require('../home-banners/domain');
const {Product}=require('../shop-v2/models');
const LegacyDevice=require('../models/DeviceToken');
const legacyFirebase=require('../services/firebaseService');
const {Device,Campaign,Artwork,Delivery,Daily,Conversion,ready}=require('./models');
const {startWorker}=require('./worker');
const d=require('./domain'),router=express.Router();
const wrap=fn=>(req,res,next)=>Promise.resolve().then(()=>fn(req,res)).catch(next);
const uploads=multer({storage:multer.memoryStorage(),limits:{fileSize:800*1024,files:1,fields:30,fieldSize:4096}}).single('image');
const hits=new Map();
function limit(req,res,next){
  const now=Date.now(),k=req.ip||'unknown';
  if(hits.size>5000)for(const [k,v] of hits)if(now-v.start>=60000)hits.delete(k);
  if(!hits.has(k)&&hits.size>=10000)return res.status(429).json({error:'Please retry later.'});
  let row=hits.get(k);if(!row||now-row.start>=60000){row={start:now,n:0};hits.set(k,row);}
  if(++row.n>500)return res.status(429).json({error:'Please retry later.'});next();
}
function sameOrigin(req,res,next){
  const origin=req.get('Origin');let valid=true;
  try{if(origin)valid=new URL(origin).host===req.get('host');}catch{valid=false;}
  if(!valid||req.get('Sec-Fetch-Site')==='cross-site')return res.status(403).json({error:'Cross-origin request rejected.'});next();
}
async function identity(req){const auth=req.get('Authorization');return auth?authenticate(auth.replace(/^Bearer /,'')):null;}
function deviceId(req){return d.key(req.get('X-Installation-Key'));}
async function getDevice(req){
  const id=deviceId(req),device=await Device.findById(id).lean();
  d.check(device,'Register notifications first.',401);return device;
}
function ownerFilter(device,profile){return {deviceId:device._id,$or:[{privateAccount:null},...(profile&&profile.id===device.accountId?[{privateAccount:profile.id}]:[])]};}
router.get(['/guide.png','/welcome.png'],(req,res)=>{res.set('Cache-Control','public,max-age=86400');res.sendFile(path.join(__dirname,req.path==='/welcome.png'?'welcome.png':'guide.png'));});
router.get('/art/:filename',wrap(async(req,res)=>{
  const m=/^([a-f0-9]{64})\.(png|jpg)$/.exec(req.params.filename);
  if(!m)return res.sendStatus(404);
  const a=await Artwork.findById(m[1]).select('+data');
  if(!a||a.mime!==(m[2]==='png'?'image/png':'image/jpeg'))return res.sendStatus(404);
  res.set({'Cache-Control':'public,max-age=31536000,immutable','Content-Type':a.mime,'X-Content-Type-Options':'nosniff'}).send(Buffer.from(a.data));
}));
router.use((req,res,next)=>{res.set('Cache-Control','no-store');next();});
router.post('/register',limit,wrap(async(req,res)=>{
  await ready();const _id=deviceId(req),profile=await identity(req),values=d.registration(req.body||{},taxonomy,profile);
  const old=await Device.findById(_id).select('+token').lean();
  // An omitted token on disabled/temporarily unavailable devices must not
  // reassign another install. Retain old token only for matching installation.
  if(!values.token&&old?.token){values.token=old.token;values.enabled=false;}
  if(values.token){
    // A token belongs to a single V2 installation; detach stale association
    // on refresh/reinstall. Never bind any account from a client-supplied id.
    await Device.updateMany({_id:{$ne:_id},token:values.token},{$unset:{token:1},$set:{enabled:false}});
  }
  const prefsChanged=!old||old.marketing!==values.marketing||old.orders!==values.orders||old.permission!==values.permission;
  if(prefsChanged)values.consentAt=new Date();
  const update={$set:{...values}};if(!values.token){delete update.$set.token;update.$unset={token:1};}
  await Device.updateOne({_id},update,{upsert:true});
  // Only an exact FCM token now registered with Flutter is retired from the
  // legacy sender. Other old-app tokens/campaigns remain untouched. A legacy
  // client can re-register its own token as before.
  if(values.token)await LegacyDevice.updateOne({token:values.token},{$set:{enabled:false}});
  res.json({ok:true,testCode:_id.slice(0,16)});
}));
router.get('/inbox',limit,wrap(async(req,res)=>{
  const device=await getDevice(req),profile=await identity(req);
  const items=await Delivery.find({...ownerFilter(device,profile),status:{$in:['sending','accepted','unknown']},createdAt:{$gte:new Date(Date.now()-30*d.DAY)}}).sort({createdAt:-1}).limit(100).lean();
  res.json({notifications:items.map(r=>({...r.notification,private:!!r.privateAccount,receivedAt:r.createdAt,read:!!r.readAt,opened:!!r.openedAt,clicked:!!r.clickedAt,shown:!!r.inAppShownAt}))});
}));
router.post('/events',limit,wrap(async(req,res)=>{
  const device=await getDevice(req),profile=await identity(req),events=req.body?.events;
  d.check(Array.isArray(events)&&events.length<=100,'Invalid event batch.');
  const map={open:'openedAt',click:'clickedAt',show:'inAppShownAt',read:'readAt',view:'productViewAt',cart:'cartAt'};
  for(const e of events){
    d.check(d.ID.test(e?.id||'')&&Object.hasOwn(map,e?.type),'Invalid notification event.');
    const row=await Delivery.findOne({...ownerFilter(device,profile),campaignId:e.id,status:{$in:['sending','accepted','unknown']}}).lean();
    if(!row)continue;
    const field=map[e.type],now=new Date();
    if((e.type==='view'||e.type==='cart')&&(!row.clickedAt||+now-+row.clickedAt>d.DAY||!['shop','shop_category','shop_product'].includes(row.notification?.target)))continue;
    const set={[field]:now};if(e.type==='open'||e.type==='click')set.readAt=now;
    if(e.type==='click'&&profile&&profile.id===device.accountId)set.clickAccountId=profile.id;
    // A timestamp is set only once, so retrying or repeated taps cannot
    // inflate a campaign's unique installation-level counts.
    await Delivery.updateOne({_id:row._id,[field]:null},{$set:set});
  }
  res.json({ok:true});
}));
router.use('/admin',requireAdmin);
router.get('/admin/config',wrap(async(req,res)=>{
  const [devices,legacy]=await Promise.all([Device.aggregate([{$match:{enabled:true,permission:true}},{$group:{_id:'$platform',count:{$sum:1},marketing:{$sum:{$cond:['$marketing',1,0]}},orders:{$sum:{$cond:['$orders',1,0]}}}}]),LegacyDevice.countDocuments({enabled:true})]);
  const firebase=legacyFirebase.getConfigurationStatus();
  res.json({taxonomy,targets:d.TARGETS,categories:d.SHOP_CATEGORIES,devices,legacy,firebase:!!firebase.configured,orderPush:process.env.SMART_NOTIFICATION_ORDER_PUSH==='true'});
}));
router.get('/admin/products',wrap(async(req,res)=>res.json({products:(await Product.find({active:true}).select('name category').sort({name:1}).limit(500).lean()).map(p=>({id:String(p._id),name:p.name,category:p.category}))})));
router.get('/admin/campaigns',wrap(async(req,res)=>{
  const items=await Campaign.find({type:{$ne:'orders'},testDevice:{$exists:false}}).select('-accountId -leaseId -cursor').sort({createdAt:-1}).limit(100).lean();
  res.json({campaigns:items.map(c=>({...c,id:String(c._id)}))});
}));
router.post('/admin/campaigns',sameOrigin,uploads,wrap(async(req,res)=>{
  const values=d.campaign(req.body,taxonomy);
  if(values.target==='shop_product')d.check(await Product.exists({_id:values.value,active:true}),'Select an active product.');
  if(req.file){
    let a;try{a=imageAsset(req.file.buffer);}catch{d.check(false,'Upload a valid JPG or PNG.');}d.check(['image/png','image/jpeg'].includes(a.mime)&&a.bytes<=800*1024,'Use a JPG or PNG up to 800 KB.');
    await Artwork.updateOne({_id:a.hash},{$setOnInsert:{mime:a.mime,data:a.data,bytes:a.bytes}},{upsert:true});
    values.imageHash=a.hash;values.imagePath='/art/'+a.hash+(a.mime==='image/png'?'.png':'.jpg');
  }
  const row=await Campaign.create(values);
  res.status(201).json({id:String(row._id)});
}));
router.get('/admin/campaigns/:id/preview',wrap(async(req,res)=>{
  d.check(d.ID.test(req.params.id),'Invalid campaign.');
  const c=await Campaign.findById(req.params.id).lean();d.check(c&&c.type!=='orders'&&!c.testDevice,'Campaign not found.',404);
  const q=d.eligible(c),day=d.day(),result=await Device.aggregate([{$match:q},{$lookup:{from:Daily.collection.name,let:{key:{$concat:['$_id',':',day]}},pipeline:[{$match:{$expr:{$eq:['$_id','$$key']}}}],as:'daily'}},{$match:{daily:{$size:0}}},{$group:{_id:'$platform',count:{$sum:1}}}]);
  res.json({platforms:result,eligible:result.reduce((a,b)=>a+b.count,0),quietHours:d.quiet()});
}));
router.post('/admin/campaigns/:id/action',sameOrigin,wrap(async(req,res)=>{
  const id=req.params.id;d.check(d.ID.test(id),'Invalid campaign.');
  const c=await Campaign.findById(id);d.check(c&&c.type!=='orders'&&!c.testDevice,'Campaign not found.',404);
  const action=req.body?.action;
  if(action==='test'){
    d.check(/^[a-f0-9]{16}$/.test(req.body?.testCode||''),'Enter the installation test code from the app.');
    const matches=await Device.find({_id:{$regex:'^'+req.body.testCode},enabled:true,permission:true}).limit(2).lean();
    d.check(matches.length===1,'One enabled test device must match the code.');
    const raw=c.toObject();for(const k of ['_id','createdAt','updatedAt','__v','leaseId','leaseUntil','finishedAt','cursor'])delete raw[k];
    const now=new Date();const test=await Campaign.create({...raw,testDevice:matches[0]._id,status:'scheduled',scheduleAt:now,expiresAt:new Date(+now+3600000)});
    return res.json({ok:true,testId:String(test._id)});
  }
  if(action==='cancel'){
    const r=await Campaign.updateOne({_id:id,status:{$in:['draft','scheduled']},$or:[{leaseUntil:null},{leaseUntil:{$lt:new Date()}}]},{$set:{status:'cancelled',finishedAt:new Date()}});
    d.check(r.modifiedCount===1,'Campaign is sending or already finished. Retry after the current batch.',409);
  }else{
    d.check(['send','schedule'].includes(action)&&c.expiresAt>new Date(),'Choose a valid action or expiry.');
    const update={status:'scheduled'};if(action==='send')update.scheduleAt=new Date();
    const r=await Campaign.updateOne({_id:id,status:'draft'},{$set:update});d.check(r.modifiedCount===1,'Only drafts can be scheduled or sent.',409);
  }
  res.json({ok:true});
}));
router.get('/admin/campaigns/:id/stats',wrap(async(req,res)=>{
  const id=req.params.id;d.check(d.ID.test(id),'Invalid campaign.');
  const range=String(req.query.range||'all');d.check(['today','7','30','all'].includes(range),'Invalid period.');
  const start=range==='all'?null:new Date(d.day()+'T00:00:00+05:30').getTime()-(range==='today'?0:Number(range)-1)*d.DAY;
  const dateFilter=start===null?{}:{createdAt:{$gte:new Date(start)}};
  const count=field=>({$sum:{$cond:[{$ne:[{$ifNull:['$'+field,null]},null]},1,0]}});
  const rows=await Delivery.aggregate([{$match:{campaignId:id,...dateFilter}},{$group:{_id:'$platform',accepted:{$sum:{$cond:[{$eq:['$status','accepted']},1,0]}},failed:{$sum:{$cond:[{$eq:['$status','failed']},1,0]}},unknown:{$sum:{$cond:[{$eq:['$status','unknown']},1,0]}},inAppShown:count('inAppShownAt'),opened:count('openedAt'),clicked:count('clickedAt'),acceptedOpened:{$sum:{$cond:[{$and:[{$eq:['$status','accepted']},{$ne:[{$ifNull:['$openedAt',null]},null]}]},1,0]}},acceptedClicked:{$sum:{$cond:[{$and:[{$eq:['$status','accepted']},{$ne:[{$ifNull:['$clickedAt',null]},null]}]},1,0]}},productViews:count('productViewAt'),cartAdds:count('cartAt')}}]);
  const orders=await Conversion.aggregate([{$match:{campaignId:id,...(start===null?{}:{orderCreatedAt:{$gte:new Date(start)}}),status:{$in:['confirmed_cod','paid','processing','shipped','delivered']}}},{$group:{_id:null,orders:{$sum:1},orderValue:{$sum:'$orderValue'}}}]);
  res.json({...d.summarize(rows),orders:orders[0]?.orders||0,orderValue:orders[0]?.orderValue||0});
}));
router.use((err,req,res,next)=>{
  if(res.headersSent)return next(err);
  if(err instanceof multer.MulterError)return res.status(400).json({error:'Upload one JPG/PNG image up to 800 KB.'});
  if(err.status>=400&&err.status<600)return res.status(err.status).json({error:err.message});
  if(err.code===11000)return res.status(409).json({error:'Registration/campaign changed. Retry.'});
  console.error('[SMART_NOTIFY]',req.method,req.path,err.code||err.name);
  res.status(503).json({error:'Notification service temporarily unavailable.'});
});
module.exports={router,startWorker,adminPage:(req,res)=>res.sendFile(path.join(__dirname,'admin.html')),adminScript:(req,res)=>res.sendFile(path.join(__dirname,'admin.js'))};

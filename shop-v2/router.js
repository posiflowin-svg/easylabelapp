'use strict';
const express=require('express'),multer=require('multer'),path=require('path');
const security=require('../middleware/adminSecurity');
const d=require('./domain');
const {Product,Media,Order,Outbox,ready,transaction}=require('./models');
const orders=require('./orders');
const accounts=require('../account-v1/service');
const router=express.Router();
function errorResponse(err,req,res){
  if(err.code===11000)return res.status(409).json({error:'SKU or order ID already exists. Please use unique SKUs.'});
  if(err instanceof multer.MulterError)return res.status(400).json({error:'Invalid upload. Use one optimized image and one thumbnail.'});
  if(err.status&&err.status>=400&&err.status<600)return res.status(err.status).json({error:err.message});
  // Do not send database details, credentials, or customer data to clients/logs.
  console.error('[SHOP_V2]',req.method,req.path,err.code||err.name);
  return res.status(500).json({error:'Shop request could not be completed. Please try again.'});
}
const wrap=fn=>(req,res)=>Promise.resolve().then(()=>fn(req,res)).catch(e=>errorResponse(e,req,res));
function publicBase(req){
  const explicit=String(process.env.SHOP_V2_PUBLIC_BASE_URL||process.env.PUBLIC_BASE_URL||'').trim();
  const value=explicit||`${req.protocol}://${req.get('host')}`;
  const url=new URL(value);d.check(['https:','http:'].includes(url.protocol)&&!url.username&&!url.password,'Invalid public Shop URL.',503);
  return url.origin;
}
const mediaIds=p=>[...new Set([...p.gallery.map(String),...p.variants.filter(v=>v.imageId).map(v=>String(v.imageId))])];
const adminProduct=p=>({...p,id:String(p._id),gallery:(p.gallery||[]).map(String),variants:(p.variants||[]).map(v=>({...v,imageId:v.imageId?String(v.imageId):null}))});
router.use((req,res,next)=>{
  res.set('X-Content-Type-Options','nosniff');
  res.set('Cache-Control','no-store');
  ready().then(()=>next()).catch(e=>errorResponse(e,req,res));
});
router.get('/catalog',wrap(async(req,res)=>{
  const cfg=d.config();
  const products=await Product.find({active:true}).sort({featured:-1,sortOrder:1,_id:1}).lean();
  const body=d.manifest(products,publicBase(req),cfg),raw=JSON.stringify(body),etag='"'+d.sha(raw)+'"';
  res.set('ETag',etag).set('Cache-Control','public, max-age=60');
  if(req.get('if-none-match')===etag)return res.status(304).end();
  res.type('application/json').send(raw);
}));
router.get('/media/:id/:kind',wrap(async(req,res)=>{
  d.check(d.objectId(req.params.id)&&['full','thumb'].includes(req.params.kind),'Image not found.',404);
  const thumbnail=req.params.kind==='thumb',field=thumbnail?'thumb':'data';
  const m=await Media.findOne({_id:req.params.id,productId:{$ne:null}}).select('+'+field);
  d.check(m&&m[field],'Image not found.',404);
  // Product photos are immutable once uploaded. IDs change on replacement.
  res.set('Content-Type',thumbnail?m.thumbMime:m.mime).set('Cache-Control','public, max-age=31536000, immutable').send(Buffer.from(m[field]));
}));
const limitByIp=new Map();
function limitCheckout(req,res,next){
  const now=Date.now(),key=req.ip||'unknown';
  if(limitByIp.size>4096)for(const [k,v] of limitByIp)if(now-v.start>=60000)limitByIp.delete(k);
  if(limitByIp.size>8192&&!limitByIp.has(key))return res.status(429).json({error:'Too many requests. Try again later.'});
  const old=limitByIp.get(key),v=old&&now-old.start<60000?old:{start:now,count:0};
  v.count++;limitByIp.set(key,v);
  if(v.count>40)return res.status(429).json({error:'Too many checkout attempts. Try again later.'});
  next();
}
router.post('/quote',limitCheckout,wrap(async(req,res)=>res.json(await orders.quote(req.body))));
async function shopAccount(req,required=false){
  const token=req.get('x-easy-label-account');
  if(!token&&!required)return null; // old guest clients continue to work
  d.check(token,'Please verify your mobile number before shopping.',401);
  return accounts.authenticate(token);
}
router.post('/orders',limitCheckout,wrap(async(req,res)=>{
  const account=await shopAccount(req,process.env.SHOP_V2_REQUIRE_ACCOUNT==='true');
  res.status(201).json(await orders.createOrder(req.body,orders.orderToken(req),account?.id||null));
}));
router.get('/orders/current',limitCheckout,wrap(async(req,res)=>{
  const account=await shopAccount(req);
  res.json(await orders.current(orders.orderToken(req),account?.id||null));
}));
router.get('/my-orders',limitCheckout,wrap(async(req,res)=>{
  const account=await shopAccount(req,true);
  res.json(await orders.myOrders(account.id));
}));

// Reuse existing Easy Label administrator session and enforce same-origin writes.
router.use('/admin',security.requireAdmin,(req,res,next)=>{
  if(!['GET','HEAD','OPTIONS'].includes(req.method)){
    const origin=req.get('origin'),site=req.get('sec-fetch-site');
    if(site==='cross-site'||(origin&&origin!==publicBase(req)&&origin!==`${req.protocol}://${req.get('host')}`))return res.status(403).json({error:'Cross-site admin request denied.'});
  }
  next();
});
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:4*1024*1024,files:2,fields:0,parts:4}}).fields([{name:'image',maxCount:1},{name:'thumbnail',maxCount:1}]);
router.post('/admin/media',(req,res,next)=>upload(req,res,e=>e?errorResponse(e,req,res):next()),wrap(async(req,res)=>{
  const full=req.files?.image?.[0]?.buffer,thumb=req.files?.thumbnail?.[0]?.buffer;
  const {mime,thumbMime}=d.validateMedia(full,thumb);
  const m=await Media.create({data:full,thumb,mime,thumbMime,size:full.length,expiresAt:new Date(Date.now()+86400000)});
  res.status(201).json({id:String(m._id),url:'/api/shop/v1/admin/media/'+m._id,thumbBytes:thumb.length});
}));
router.get('/admin/media/:id',wrap(async(req,res)=>{
  d.check(d.objectId(req.params.id),'Image not found.',404);
  const m=await Media.findById(req.params.id).select('+thumb');d.check(m?.thumb,'Image not found.',404);
  res.type(m.thumbMime).send(Buffer.from(m.thumb));
}));
router.get('/admin/products',wrap(async(req,res)=>{
  const products=await Product.find().sort({featured:-1,sortOrder:1,_id:1}).lean();
  res.json({products:products.map(adminProduct),categories:d.categories});
}));
router.get('/admin/products/:id',wrap(async(req,res)=>{
  d.check(d.objectId(req.params.id),'Product not found.',404);
  const p=await Product.findById(req.params.id).lean();d.check(p,'Product not found.',404);
  res.json(adminProduct(p));
}));
async function saveProduct(id,body){
  const fields=d.validateProduct(body),ids=mediaIds(fields);
  return transaction(async session=>{
    let product,oldIds=[];
    if(id){
      product=await Product.findById(id).session(session);
      d.check(product,'Product not found.',404);
      d.check(body.expectedRevision===product.revision,'Product or stock changed while editing. Reopen the product before saving.',409);
      oldIds=mediaIds(product);
      const retained=new Set(fields.variants.map(v=>v.sku));
      const removed=product.variants.filter(v=>!retained.has(v.sku)).map(v=>v.sku);
      if(removed.length){
        const held=await Order.exists({status:{$in:orders.reserved},'details.items':{$elemMatch:{productId:String(product._id),sku:{$in:removed}}}}).session(session);
        d.check(!held,'A variation has an outstanding order/reservation. Disable it instead of removing it.',409);
      }
    }else product=new Product({revision:0});
    // Only unassigned staged images or this product's own immutable images may be attached.
    const media=await Media.find({_id:{$in:ids},$or:[{productId:null,expiresAt:{$gt:new Date()}},{productId:product._id}]}).select('_id').session(session).lean();
    d.check(media.length===ids.length,'One or more images are expired or assigned to another product.',409);
    product.set(fields);product.revision=(product.revision||0)+1;
    await product.save({session});
    await Media.updateMany({_id:{$in:ids}},{$set:{productId:product._id},$unset:{expiresAt:1}},{session});
    const removedIds=oldIds.filter(id=>!ids.includes(id));
    if(removedIds.length)await Media.updateMany({_id:{$in:removedIds},productId:product._id},{$set:{productId:null,expiresAt:new Date(Date.now()+86400000)}},{session});
    return adminProduct(product.toObject());
  });
}
router.post('/admin/products',wrap(async(req,res)=>res.status(201).json(await saveProduct(null,req.body))));
router.put('/admin/products/:id',wrap(async(req,res)=>{
  d.check(d.objectId(req.params.id),'Product not found.',404);res.json(await saveProduct(req.params.id,req.body));
}));
router.post('/admin/products/:id/archive',wrap(async(req,res)=>{
  d.check(d.objectId(req.params.id),'Product not found.',404);
  // Hide without deleting stock, images, or historical order references.
  const p=await Product.findOneAndUpdate({_id:req.params.id,revision:req.body?.expectedRevision},{$set:{active:false},$inc:{revision:1}},{new:true}).lean();
  d.check(p,'Product changed. Refresh before hiding.',409);res.json(adminProduct(p));
}));
router.get('/admin/orders',wrap(async(req,res)=>{
  const data=await Order.find().sort({createdAt:-1}).limit(300).lean();
  const pendingCrm=await Outbox.countDocuments({sentAt:null});
  res.json({orders:data.map(o=>({...orders.publicOrder(o),details:o.details})),pendingCrm});
}));
router.post('/admin/order-status',wrap(async(req,res)=>res.json(await orders.statusChange(req.body))));
router.get('/admin/outbox',wrap(async(req,res)=>{
  const events=await Outbox.find().select('eventId orderId attempts sentAt nextAt').sort({createdAt:-1}).limit(300).lean();
  res.json({events});
}));
router.use((req,res)=>res.status(404).json({error:'Shop endpoint not found.'}));
const webhook=wrap(async(req,res)=>res.json(await orders.webhook(req.body,req.get('x-razorpay-signature'),req.get('x-razorpay-event-id'))));
const adminPage=(req,res)=>res.sendFile(path.join(__dirname,'admin.html'));
const adminScript=(req,res)=>res.type('application/javascript').sendFile(path.join(__dirname,'admin.js'));
module.exports={router,webhook,adminPage,adminScript,startWorker:orders.startWorker};

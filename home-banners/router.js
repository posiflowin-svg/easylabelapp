'use strict';
const express = require('express');
const mongoose = require('mongoose');
const multer = require('multer');
const path = require('node:path');
const crypto = require('node:crypto');
const {requireAdmin} = require('../middleware/adminSecurity');
const {MAX_BYTES,TARGETS,CATEGORIES,slotNumber,settings,imageAsset,publicBanner,manifest} = require('./domain');
const assetSchema = new mongoose.Schema({hash:String,bytes:Number,width:Number,height:Number,mime:String,data:Buffer},{_id:false});
const schema = new mongoose.Schema({_id:{type:Number,min:1,max:10},name:String,active:{type:Boolean,default:false},target:String,category:String,mobile:assetSchema,landscape:assetSchema},{timestamps:true,collection:'home_banners_v1'});
const Slot = mongoose.models.HomeBannerV1 || mongoose.model('HomeBannerV1',schema);
const router=express.Router();
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:MAX_BYTES,files:2,fields:4,parts:7,fieldSize:1024}}).fields([{name:'mobile',maxCount:1},{name:'landscape',maxCount:1}]);
const asyncRoute=fn=>(req,res,next)=>Promise.resolve(fn(req,res,next)).catch(next);
const withoutData='-mobile.data -landscape.data';
function sameOrigin(req,res,next) {
  // Admin browser mutations must originate from our page, not a foreign site.
  const origin=req.get('Origin');
  if (req.get('Sec-Fetch-Site') === 'cross-site' || (origin && (()=>{try{return new URL(origin).host!==req.get('host');}catch{return true;}})())) return res.status(403).json({message:'Cross-origin admin requests are not allowed.'});
  next();
}
router.get('/catalogue',asyncRoute(async(req,res)=>{
  const docs=await Slot.find({active:true}).select(withoutData).sort({_id:1}).lean();
  const json=JSON.stringify(manifest(docs));
  const etag='"'+crypto.createHash('sha256').update(json).digest('hex')+'"';
  res.set({'Cache-Control':'no-cache','ETag':etag});
  if(req.get('If-None-Match')===etag) return res.status(304).end();
  res.type('application/json').send(json);
}));
function serveImage(isAdmin) {return asyncRoute(async(req,res)=>{
  let slot; try{slot=slotNumber(req.params.slot);}catch{return res.sendStatus(404);}
  const {variant,hash}=req.params;
  if (!['mobile','landscape'].includes(variant)||!/^[a-f0-9]{64}$/.test(hash)) return res.sendStatus(404);
  const criteria={_id:slot,[variant+'.hash']:hash,...(!isAdmin?{active:true}:{})};
  const doc=await Slot.findOne(criteria).select(variant);
  const asset=doc?.[variant];
  if(!asset?.data) return res.sendStatus(404);
  res.set({'Content-Type':asset.mime,'X-Content-Type-Options':'nosniff','Cache-Control':isAdmin?'no-store':'public, max-age=31536000, immutable','ETag':'"'+hash+'"','Content-Length':String(asset.bytes)});
  res.send(Buffer.from(asset.data));
});}
router.get('/image/:slot/:variant/:hash',serveImage(false));
router.use('/admin',requireAdmin);
router.get('/admin/slots',asyncRoute(async(req,res)=>{
  const docs=await Slot.find().select(withoutData).sort({_id:1}).lean();
  res.json({slots:docs.map(x=>({...publicBanner(x),name:x.name||'',active:x.active})),targets:TARGETS,categories:CATEGORIES});
}));
router.get('/admin/preview/:slot/:variant/:hash',serveImage(true));
router.put('/admin/slots/:slot',sameOrigin,upload,asyncRoute(async(req,res)=>{
  let slot,values;
  try {
    slot=slotNumber(req.params.slot); values=settings(req.body);
    for(const variant of ['mobile','landscape']) {
      if(req.files?.[variant]?.[0]) values[variant]=imageAsset(req.files[variant][0].buffer);
    }
    if(!values.mobile&&!values.landscape) {
      const existing=await Slot.findById(slot).select(withoutData).lean();
      if(!existing?.mobile?.hash&&!existing?.landscape?.hash) throw new Error('Upload at least one banner image.');
    }
  } catch(err) {return res.status(400).json({message:err.message});}
  // A fixed primary key is the slot: concurrent requests cannot exceed ten.
  await Slot.updateOne({_id:slot},{$set:values},{upsert:true,runValidators:true});
  res.json({success:true});
}));
router.delete('/admin/slots/:slot',sameOrigin,asyncRoute(async(req,res)=>{
  let slot;try{slot=slotNumber(req.params.slot);}catch(err){return res.status(400).json({message:err.message});}
  await Slot.deleteOne({_id:slot});
  res.json({success:true});
}));
router.use((err,req,res,next)=>{
  if(res.headersSent)return next(err);
  if(err instanceof multer.MulterError)return res.status(400).json({message:'Invalid upload. Each image may be up to 2 MB.'});
  console.error('Home banners request failed:',err.message);
  res.status(500).json({message:'Home banners could not be saved or loaded. Please try again.'});
});
module.exports={router,adminPage:(req,res)=>res.sendFile(path.join(__dirname,'admin.html')),adminScript:(req,res)=>res.sendFile(path.join(__dirname,'admin.js'))};

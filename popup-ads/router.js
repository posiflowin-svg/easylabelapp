'use strict';
const express=require('express'),mongoose=require('mongoose'),multer=require('multer'),path=require('node:path'),crypto=require('node:crypto');
const {requireAdmin}=require('../middleware/adminSecurity');
const d=require('./domain');
const analytics=require('./analytics');
const imageSchema=new mongoose.Schema({hash:String,bytes:Number,width:Number,height:Number,mime:String,data:Buffer},{_id:false});
const schema=new mongoose.Schema({_id:{type:Number,min:1,max:10},campaignId:{type:String,required:true},
  name:String,active:{type:Boolean,default:false},target:String,category:String,audience:String,start:String,end:String,weekdays:[Number],
  repeatDays:Number,minDailyCopies:Number,minTotalCopies:Number,priority:Number,mobile:imageSchema,landscape:imageSchema},
  {timestamps:true,collection:'popup_ads_v1'});
const Campaign=mongoose.models.PopupAdV1||mongoose.model('PopupAdV1',schema);
const router=express.Router(),metadata='-mobile.data -landscape.data';
const run=fn=>(req,res,next)=>Promise.resolve(fn(req,res,next)).catch(next);
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:d.MAX_BYTES,files:2,fields:13,parts:16,fieldSize:1024}})
  .fields([{name:'mobile',maxCount:1},{name:'landscape',maxCount:1}]);
function sameOrigin(req,res,next){
  const origin=req.get('Origin');
  if(req.get('Sec-Fetch-Site')==='cross-site'||(origin&&(()=>{try{return new URL(origin).host!==req.get('host');}catch{return true;}})()))
    return res.status(403).json({message:'Cross-origin admin request rejected.'});
  next();
}
router.get('/catalogue',run(async(req,res)=>{
  const docs=await Campaign.find({active:true}).select(metadata).lean();
  res.set('Cache-Control','no-store').json(analytics.catalogTokens(d.manifest(docs)));
}));
function image(admin){return run(async(req,res)=>{
  let slot;try{slot=d.slotNumber(req.params.slot);}catch{return res.sendStatus(404);}
  const {id,variant,hash}=req.params;
  if(!/^[a-f0-9-]{36}$/.test(id)||!['mobile','landscape'].includes(variant)||!/^[a-f0-9]{64}$/.test(hash))return res.sendStatus(404);
  const criteria={_id:slot,campaignId:id,[variant+'.hash']:hash,...(admin?{}:{active:true})};
  const doc=await Campaign.findOne(criteria).select(variant);
  const a=doc?.[variant];if(!a?.data)return res.sendStatus(404);
  res.set({'Content-Type':a.mime,'X-Content-Type-Options':'nosniff','Cache-Control':admin?'no-store':'public, max-age=31536000, immutable','Content-Length':String(a.bytes),'ETag':'"'+hash+'"'});
  res.send(Buffer.from(a.data));
});}
router.get('/image/:slot/:id/:variant/:hash',image(false));
router.post('/events',analytics.rateLimit,run(analytics.record));
router.use('/admin',requireAdmin);
router.get('/admin/analytics/:id',run(analytics.stats));
router.get('/admin/slots',run(async(req,res)=>{
  const docs=await Campaign.find().select(metadata).sort({_id:1}).lean();
  res.json({slots:docs.map(x=>({...d.publicCampaign(x),name:x.name,active:x.active})),targets:d.TARGETS,categories:d.CATEGORIES,audiences:d.AUDIENCES});
}));
router.get('/admin/preview/:slot/:id/:variant/:hash',image(true));
router.put('/admin/slots/:slot',sameOrigin,upload,run(async(req,res)=>{
  let slot,values,old;
  try{
    slot=d.slotNumber(req.params.slot);values=d.settings(req.body);
    old=await Campaign.findById(slot).select(metadata).lean();
    for(const variant of ['mobile','landscape'])if(req.files?.[variant]?.[0])values[variant]=d.artwork(req.files[variant][0].buffer,variant);
    d.validatePublish({...old,...values});
  }catch(err){return res.status(400).json({message:err.message});}
  // Retain the campaign identity for edits. Deleting and creating a slot starts a new campaign.
  await Campaign.updateOne({_id:slot},{$set:values,$setOnInsert:{campaignId:crypto.randomUUID()}},{upsert:true,runValidators:true});
  res.json({success:true});
}));
router.delete('/admin/slots/:slot',sameOrigin,run(async(req,res)=>{
  let slot;try{slot=d.slotNumber(req.params.slot);}catch(err){return res.status(400).json({message:err.message});}
  await Campaign.deleteOne({_id:slot});res.json({success:true});
}));
router.use((err,req,res,next)=>{
  if(res.headersSent)return next(err);
  if(err instanceof multer.MulterError)return res.status(400).json({message:'Invalid upload. Maximum 2 MB per static image.'});
  console.error('Popup ads request failed:',err.message);res.status(500).json({message:'Popup campaign could not be saved or loaded.'});
});
module.exports={router,adminPage:(req,res)=>res.sendFile(path.join(__dirname,'admin.html')),adminScript:(req,res)=>res.sendFile(path.join(__dirname,'admin.js'))};

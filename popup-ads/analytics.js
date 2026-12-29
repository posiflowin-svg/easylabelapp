'use strict';
const mongoose=require('mongoose');
const a=require('./analytics-domain');
const schema=new mongoose.Schema({
  _id:{type:String,required:true},campaignId:{type:String,required:true},platform:{type:String,enum:a.PLATFORMS,required:true},
  shownAt:{type:Date,required:true},day:{type:String,required:true},click:{type:Number,min:0,max:1,required:true}
},{versionKey:false,collection:'popup_ad_impressions_v1'});
schema.index({campaignId:1,day:1,platform:1});
const Event=mongoose.models.PopupAdImpressionV1||mongoose.model('PopupAdImpressionV1',schema);
const hits=new Map();
function rateLimit(req,res,next){
  const key=req.ip||'unknown',now=Date.now();
  if(hits.size>5000)for(const [k,v] of hits)if(now-v.start>=60000)hits.delete(k);
  let h=hits.get(key);
  if(!h||now-h.start>=60000){if(hits.size>=10000&&!hits.has(key))return res.status(429).json({message:'Please retry later.'});h={start:now,count:0};hits.set(key,h);}
  if(++h.count>240)return res.status(429).json({message:'Please retry later.'});
  next();
}
const noStore=(res)=>res.set('Cache-Control','no-store');
function catalogTokens(manifest){
  const secret=process.env.SESSION_SECRET,now=Date.now();
  // Analytics is optional for compatibility: never break the ad catalogue.
  if(secret)for(const c of manifest.campaigns){if(a.UUID.test(c.id))c.analyticsToken=a.issueToken(c.id,secret,now);}
  return manifest;
}
async function record(req,res){
  noStore(res);
  let e;
  try{e=a.validEvent(req.body,process.env.SESSION_SECRET);}catch(err){return res.status(400).json({message:err.message});}
  // Both impression and click share a random ID. A retry or click arriving
  // before its impression cannot add a second impression; click is monotonic.
  if(!await a.persistEvent(Event,e))return res.status(409).json({message:'Conflicting impression ID.'});
  res.status(200).json({success:true});
}
async function stats(req,res){
  noStore(res);
  const id=req.params.id;
  if(!a.UUID.test(id))return res.status(400).json({message:'Invalid campaign ID.'});
  let p;
  try{p=a.period(String(req.query.range||'today'));}catch(err){return res.status(400).json({message:err.message});}
  const match={campaignId:id,day:{$lte:p.end,...(p.start?{$gte:p.start}:{})}};
  const rows=await Event.aggregate([{$match:match},{$group:{_id:'$platform',impressions:{$sum:1},clicks:{$sum:'$click'}}}]);
  res.json({campaignId:id,period:p,...a.summarize(rows)});
}
module.exports={catalogTokens,rateLimit,record,stats};

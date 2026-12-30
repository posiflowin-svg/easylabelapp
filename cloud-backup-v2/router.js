'use strict';
const express=require('express');
const account=require('../account-v1/service');
const d=require('../cloud-premium/domain');
const b=require('./domain');
const svc=require('./service');
const router=express.Router();
const hits=new Map();
function limit(key,max){
  const minute=Math.floor(Date.now()/60000);
  if(hits.size>=3000)for(const [k,v] of hits)if(v.minute!==minute)hits.delete(k);
  const old=hits.get(key);const value=old?.minute===minute?old:{minute,count:0};
  d.check(hits.size<3000||hits.has(key),429,'Cloud is busy.');
  hits.set(key,value);d.check(++value.count<=max,429,'Please wait before retrying.');
}
const wrap=fn=>(req,res,next)=>Promise.resolve().then(()=>fn(req,res,next)).catch(e=>{
  if(e instanceof d.CloudError)return res.status(e.status).json({error:e.message});
  if(Number.isInteger(e.status)&&e.status>=400&&e.status<500)return res.status(e.status).json({error:'Verified account required.'});
  if(e.code===11000)return res.status(409).json({error:'Cloud changed. Refresh and retry.'});
  console.error('[POSIBOOK_BACKUP_STAGE]',e.name||'Error',e.code||'');
  return res.status(503).json({error:'Cloud backup is temporarily unavailable. Local data was not changed.'});
});
router.use(wrap(async(req,res,next)=>{
  res.set('Cache-Control','no-store');res.set('X-Content-Type-Options','nosniff');
  limit('ip:'+d.digest(req.ip||'unknown'),60);
  const token=/^Bearer ([A-Za-z0-9._-]+)$/.exec(req.get('Authorization')||'')?.[1];
  d.check(token,401,'Sign in with a verified account.');
  req.owner=d.account(await account.authenticate(token));
  limit('owner:'+req.owner,30);
  req.cfg=b.config();next();
}));
router.get('/status',wrap(async(req,res)=>res.json({available:!!req.cfg?.ids.has(req.owner),pricePaise:599900,purchaseAvailable:false,liveSyncAvailable:false,maxDevices:b.MAX_DEVICES,maxBytes:b.MAX_COMPRESSED,expiresAt:req.cfg?.ids.has(req.owner)?req.cfg.expires.toISOString():null})));
router.use(wrap(async(req,res,next)=>{d.assertPilot(req.owner,req.cfg);next();}));
const creds=req=>d.deviceCredentials(req.get('X-Cloud-Device'),req.get('X-Cloud-Device-Secret'));
const id=x=>{d.check(d.hex(x,32),400,'Invalid device ID.');return x;};
router.post('/devices/register',wrap(async(req,res)=>{d.fields(req.body,['name']);await svc.register(req.owner,creds(req),d.deviceName(req.body.name));res.json({registered:true});}));
router.get('/backups',wrap(async(req,res)=>res.json(await svc.list(req.owner))));
router.post('/backups',wrap(async(req,res)=>{limit('put:'+req.owner,4);res.json(await svc.put(req.owner,creds(req),b.putRequest(req.body),req.cfg.key));}));
router.get('/backups/:device/:revision',wrap(async(req,res)=>{limit('download:'+req.owner,8);res.json(await svc.download(req.owner,id(req.params.device),d.queryInt(req.params.revision,0,1000000000),req.cfg.key));}));
router.post('/devices/remove',wrap(async(req,res)=>{d.fields(req.body,['deviceId']);res.json(await svc.remove(req.owner,id(req.body.deviceId)));}));
module.exports=router;

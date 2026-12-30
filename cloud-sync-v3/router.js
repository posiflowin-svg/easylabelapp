'use strict';
const express=require('express'),account=require('../account-v1/service'),d=require('../cloud-premium/domain'),v=require('./domain'),svc=require('./service');
const router=express.Router(),hits=new Map();
function limit(key,max){
 const minute=Math.floor(Date.now()/60000);
 if(hits.size>=3000)for(const [k,x] of hits)if(x.minute!==minute)hits.delete(k);
 const old=hits.get(key),x=old?.minute===minute?old:{minute,count:0};
 d.check(hits.size<3000||hits.has(key),429,'Cloud busy. Retry shortly.');
 hits.set(key,x);d.check(++x.count<=max,429,'Retry shortly.');
}
const wrap=fn=>(req,res,next)=>Promise.resolve().then(()=>fn(req,res,next)).catch(e=>{
 if(e instanceof d.CloudError)return res.status(e.status).json({error:e.message});
 if(Number.isInteger(e.status)&&e.status>=400&&e.status<500)return res.status(e.status).json({error:'Verified account required.'});
 if(e.code===11000)return res.status(409).json({error:'Workspace changed. Sync again.'});
 console.error('[POSIBOOK_SYNC_STAGE]',e.name||'Error',e.code||'');
 return res.status(503).json({error:'Sync unavailable. Your local records are unchanged.'});
});
router.use(wrap(async(req,res,next)=>{
 res.set('Cache-Control','no-store');res.set('X-Content-Type-Options','nosniff');
 limit('ip:'+d.digest(req.ip||'unknown'),60);
 const token=/^Bearer ([A-Za-z0-9._-]+)$/.exec(req.get('Authorization')||'')?.[1];
 d.check(token,401,'Verified account required.');
 req.owner=d.account(await account.authenticate(token));limit('owner:'+req.owner,30);
 req.cfg=v.config();next();
}));
router.get('/status',wrap(async(req,res)=>res.json({available:!!req.cfg?.ids.has(req.owner),purchaseAvailable:false,mode:'workspace-stage',maxBytes:v.MAX})));
router.use(wrap(async(req,res,next)=>{d.assertPilot(req.owner,req.cfg);next();}));
router.get('/workspace',wrap(async(req,res)=>{limit('get:'+req.owner,12);res.json(await svc.get(req.owner,req.cfg.key));}));
router.post('/workspace',wrap(async(req,res)=>{limit('put:'+req.owner,6);res.json(await svc.put(req.owner,v.putRequest(req.body),req.cfg.key));}));
module.exports=router;

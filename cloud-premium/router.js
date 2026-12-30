'use strict';
const express=require('express');
const jwt=require('jsonwebtoken');
const account=require('../account-v1/service');
const d=require('./domain');
const svc=require('./service');
const router=express.Router();
// Bounded, process-local pilot throttle. Production will need a shared
// datastore limiter across replicas. No private identifiers in log output.
const hits=new Map();
function throttle(key,limit){
  const now=Date.now(),window=Math.floor(now/60000);
  if(hits.size>=5000){
    for(const [k,v] of hits)if(v.window!==window)hits.delete(k);
  }
  let entry=hits.get(key);
  if(!entry||entry.window!==window){
    d.check(hits.size<5000||hits.has(key),429,'Cloud is busy. Try again shortly.');
    entry={window,count:0};hits.set(key,entry);
  }
  d.check(++entry.count<=limit,429,'Too many cloud requests. Try again shortly.');
}
const wrap=fn=>(req,res,next)=>Promise.resolve().then(()=>fn(req,res,next)).catch(e=>{
  if(e instanceof d.CloudError||Number.isInteger(e.status)&&e.status>=400&&e.status<500)return res.status(e.status).json({error:e.message});
  if(e.code===11000)return res.status(409).json({error:'Cloud changed on another device. Retry the original operation.'});
  console.error('[POSIBOOK_CLOUD_PILOT]',e.name||'Error',e.code||'');
  return res.status(503).json({error:'Cloud pilot is unavailable. Existing local projects are unaffected.'});
});
router.use((req,res,next)=>{res.set('Cache-Control','no-store');res.set('X-Content-Type-Options','nosniff');next();});
router.use(wrap(async(req,res,next)=>{
  throttle('ip:'+d.digest(req.ip||'unknown'),120);
  const token=/^Bearer ([A-Za-z0-9._-]+)$/.exec(req.get('Authorization')||'')?.[1];
  d.check(token,401,'Sign in with a verified account.');
  const profile=await account.authenticate(token); // existing OTP session verification, never accept account IDs in body
  req.owner=d.account(profile);
  throttle('account:'+req.owner,90);
  const sid=jwt.decode(token)?.sid; // verified by authenticate() above
  d.check(d.isId(sid),401,'Invalid account session.');
  req.cloudSession=sid;req.cloudConfig=d.pilotConfig();next();
}));
router.get('/status',wrap(async(req,res)=>{
  const status=d.statusFor(req.owner,req.cloudConfig);
  // Default off and no DB contact unless a test account is explicitly allowed.
  res.json(status);
}));
router.use(wrap(async(req,res,next)=>{
  d.assertPilot(req.owner,req.cloudConfig);next();
}));
router.get('/pilot/metrics',wrap(async(req,res)=>res.json(await svc.metrics(req.owner))));
router.get('/pilot/devices',wrap(async(req,res)=>res.json({devices:await svc.listDevices(req.owner)})));
router.post('/pilot/devices/register',wrap(async(req,res)=>{
  d.fields(req.body,['name']);
  const creds=d.deviceCredentials(req.get('X-Cloud-Device'),req.get('X-Cloud-Device-Secret'));
  res.json(await svc.register(req.owner,req.cloudSession,creds,d.deviceName(req.body.name)));
}));
router.post('/pilot/devices/revoke',wrap(async(req,res)=>{
  d.fields(req.body,['deviceId']);res.json(await svc.revoke(req.owner,req.body.deviceId));
}));
router.post('/pilot/push',wrap(async(req,res)=>{
  const creds=d.deviceCredentials(req.get('X-Cloud-Device'),req.get('X-Cloud-Device-Secret'));
  const op=d.pilotMutation(req.body);
  res.json(await svc.push(req.owner,req.cloudSession,creds,op,req.cloudConfig.key));
}));
router.get('/pilot/pull',wrap(async(req,res)=>{
  const creds=d.deviceCredentials(req.get('X-Cloud-Device'),req.get('X-Cloud-Device-Secret'));
  const after=d.queryInt(req.query.after,0,d.MAX_EVENTS),limit=d.queryInt(req.query.limit,10,20);
  d.check(limit>=1,400,'Invalid page size.');
  res.json(await svc.pull(req.owner,req.cloudSession,creds,after,limit,req.cloudConfig.key));
}));
module.exports=router;

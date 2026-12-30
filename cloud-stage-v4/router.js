'use strict';
const express=require('express'),mongoose=require('mongoose'),account=require('../account-v1/service');
const d=require('../cloud-premium/domain'),v=require('./domain'),repo=require('./repository');
const {engine}=require('./subscription'),{provider}=require('./provider');
const sync=require('../cloud-sync-v3/service'),sdom=require('../cloud-sync-v3/domain');
const router=express.Router(),hits=new Map();
function limit(key,max){
 const minute=Math.floor(Date.now()/60000);
 if(hits.size>=500)for(const [k,x] of hits)if(x.minute!==minute)hits.delete(k);
 const old=hits.get(key),x=old?.minute===minute?old:{minute,count:0};
 d.check(hits.size<500||hits.has(key),429,'Stage busy. Retry shortly.');
 hits.set(key,x);d.check(++x.count<=max,429,'Too many staging requests. Retry shortly.');
}
const wrap=fn=>(req,res,next)=>Promise.resolve().then(()=>fn(req,res,next)).catch(e=>{
 if(e instanceof d.CloudError)return res.status(e.status).json({error:e.message});
 if(Number.isInteger(e.status)&&e.status>=400&&e.status<500)return res.status(e.status).json({error:'Verified staging account required.'});
 if(e.code===11000)return res.status(409).json({error:'Workspace changed. Refresh and retry.'});
 console.error('[POSIBOOK_STAGE_V4]',e.name||'Error',e.code||'');
 return res.status(503).json({error:'Staging temporarily unavailable. Local data retained.'});
});
router.use(wrap(async(req,res,next)=>{
 res.set('Cache-Control','no-store');
 const cfg=v.config();d.check(cfg&&mongoose.connection.name===cfg.db,503,'Private stage unavailable.');
 const token=/^Bearer ([A-Za-z0-9._-]+)$/.exec(req.get('authorization')||'')?.[1];
 d.check(token,401,'Verified staging account required.');
 limit('ip:'+d.digest(req.ip||'unknown'),60);
 const p=await account.authenticate(token);
 req.owner=v.assertStage(cfg,mongoose.connection.name,p);req.stage=cfg;req.token=token;
 limit('owner:'+req.owner,30);req.subscription=engine(repo,provider(cfg));next();
}));
async function recheck(req){
 const cfg=v.config();
 const owner=v.assertStage(cfg,mongoose.connection.name,await account.authenticate(req.token));
 d.check(owner===req.owner&&d.safeEq(cfg.key.toString('hex'),req.stage.key.toString('hex')),403,'Staging access changed.');
}
router.get('/status',wrap(async(req,res)=>res.json(await req.subscription.status(req.owner))));
router.post('/checkout',wrap(async(req,res)=>{
 d.fields(req.body,[]);limit('checkout:'+req.owner,4);res.json(await req.subscription.create(req.owner));
}));
router.use(wrap(async(req,res,next)=>{await req.subscription.active(req.owner);await recheck(req);next();}));
router.get('/workspace',wrap(async(req,res)=>{limit('get:'+req.owner,12);res.json(await sync.get(req.owner,req.stage.key));}));
router.post('/workspace',wrap(async(req,res)=>{
 limit('put:'+req.owner,6);const op=sdom.putRequest(req.body);await recheck(req);res.json(await sync.put(req.owner,op,req.stage.key));
}));
router.get('/history',wrap(async(req,res)=>{
 await sync.ready();
 const snapshots=await mongoose.model('PosiSyncStageV3Snapshot').find({owner:req.owner}).sort({revision:-1}).limit(3)
   .select('revision summary createdAt -_id').lean();
 res.json({snapshots});
}));
module.exports=router;

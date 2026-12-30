'use strict';
const express=require('express');
const mongoose=require('mongoose');
const d=require('./domain');
const policy=require('./test-policy');
const provider=require('../services/aiProviderService');
const router=express.Router();
let initialized;
const collection=()=>mongoose.connection.collection('ai_label_creator_test_windows');
async function ready(){
  if(!initialized)initialized=collection().createIndex({deleteAt:1},{expireAfterSeconds:0}).catch(err=>{initialized=null;throw err;});
  await initialized;
}
const wrap=fn=>(req,res)=>Promise.resolve().then(()=>fn(req,res)).catch(err=>{
  const status=Number(err.statusCode||err.status)||500;
  if(status>=500)console.error('[AI_LABEL_PRIVATE_TEST]',err.code||err.name||'error');
  res.status(status>=400&&status<=599?status:500).json({success:false,
    code:typeof err.code==='string'&&/^[A-Z0-9_]{2,64}$/.test(err.code)?err.code:'TEST_ERROR',
    message:status>=500?'Private AI test could not complete. Check the same request or try again.':err.message||'Private AI test unavailable.'});
});
// Not an alternative customer login. This router never touches account-v1,
// production credits, subscriptions, customer records or printer limits.
router.use((req,res,next)=>wrap(async(req,res)=>{
  req.privateTest=policy.authorize(req.get('authorization'),process.env);
  await ready();
  next();
})(req,res));
async function windowRow(cfg){
  const c=collection(),deleteAt=new Date(cfg.until+86400000);
  try{
    await c.updateOne({_id:cfg.key},{$setOnInsert:{attempts:0,active:null,jobs:{}},$max:{deleteAt}},{upsert:true});
  }catch(err){if(err.code!==11000)throw err;}
  return c.findOne({_id:cfg.key});
}
async function expireStalled(cfg,row){
  const active=row?.active;
  if(!active||!active.startedAt||Date.now()-new Date(active.startedAt).getTime()<20*60000)return row;
  if(!/^[a-f0-9]{32}$/.test(active.id))return row;
  await collection().updateOne({_id:cfg.key,'active.id':active.id,'active.startedAt':active.startedAt,
    ['jobs.'+active.id+'.state']:'pending'},{$set:{active:null,['jobs.'+active.id+'.state']:'failed',
      ['jobs.'+active.id+'.errorCode']:'REQUEST_EXPIRED'}});
  return collection().findOne({_id:cfg.key});
}
function reply(res,row,id,cfg){
  const job=row?.jobs?.[id],credits=policy.balance(row,cfg.limit);
  if(!job)d.fail(404,'REQUEST_NOT_FOUND','This test request was not found. Retry the same request.');
  if(job.state==='success')return res.json({success:true,state:'success',...job.result,requestId:id,credits,testMode:true});
  if(job.state==='pending')return res.status(202).json({success:true,state:'pending',requestId:id,credits,testMode:true});
  return res.status(409).json({success:false,state:'failed',code:job.errorCode||'DESIGN_FAILED',
    message:'This test attempt did not complete. No customer credit was used. Refresh the remaining test attempts.',credits,testMode:true});
}
router.get('/balance',wrap(async(req,res)=>{
  const cfg=req.privateTest,row=await expireStalled(cfg,await windowRow(cfg));
  res.json({success:true,credits:policy.balance(row,cfg.limit),cost:1,designsPerRequest:3,testMode:true,expiresAt:new Date(cfg.until).toISOString()});
}));
router.get('/jobs/:requestId',wrap(async(req,res)=>{
  const id=req.params.requestId;
  if(!/^[a-f0-9]{32}$/.test(id))d.fail(400,'INVALID_REQUEST_ID','Invalid request ID.');
  const cfg=req.privateTest,row=await expireStalled(cfg,await windowRow(cfg));
  return reply(res,row,id,cfg);
}));
router.post('/generate',wrap(async(req,res)=>{
  const cfg=req.privateTest,input=d.validate(req.body),id=input.requestId,hash=d.digest(input);
  const c=collection();
  let row=await expireStalled(cfg,await windowRow(cfg));
  const check=()=>{const old=row?.jobs?.[id];if(old&&old.requestHash!==hash)d.fail(409,'REQUEST_CONFLICT','This request ID belongs to a different request.');return old;};
  if(check())return reply(res,row,id,cfg);
  let prior=null;
  if(input.priorRequestId){
    const prev=row.jobs?.[input.priorRequestId];
    if(prev?.state!=='success')d.fail(404,'PRIOR_NOT_FOUND','The previous test result is not available.');
    prior=prev.result.brief;
  }
  // Atomic single-document reservation: cap is consumed at attempt start (even
  // if Gemini fails), so restarts and parallel calls cannot overspend the budget.
  const q=policy.reservation(cfg,id,hash);
  const reserved=await c.updateOne(q.query,q.update);
  if(reserved.modifiedCount!==1){
    row=await c.findOne({_id:cfg.key});
    if(check())return reply(res,row,id,cfg);
    if(policy.balance(row,cfg.limit).totalAvailable===0)d.fail(429,'TEST_LIMIT_REACHED','The private test attempt limit has been reached.');
    d.fail(409,'AI_BUSY','Another private test request is running. Check again shortly.');
  }
  const match={_id:cfg.key,'active.id':id,['jobs.'+id+'.state']:'pending'};
  try{
    const got=await provider.generateJson({prompt:d.makePrompt(input,prior)});
    const result=d.build(got.json,input,prior);
    const done=await c.updateOne(match,{$set:{active:null,['jobs.'+id+'.state']:'success',['jobs.'+id+'.result']:result}});
    if(done.modifiedCount!==1)d.fail(409,'REQUEST_EXPIRED','The private test request expired.');
  }catch(err){
    // Check durable state even if the prior update returned an uncertain error.
    row=await c.findOne({_id:cfg.key});
    if(row?.jobs?.[id]?.state==='success')return reply(res,row,id,cfg);
    await c.updateOne(match,{$set:{active:null,['jobs.'+id+'.state']:'failed',['jobs.'+id+'.errorCode']:typeof err.code==='string'&&/^[A-Z0-9_]{2,64}$/.test(err.code)?err.code:'DESIGN_FAILED'}});
  }
  row=await c.findOne({_id:cfg.key});
  return reply(res,row,id,cfg);
}));
router.use((req,res)=>res.status(404).json({success:false,code:'TEST_NOT_FOUND',message:'Private test route not found.'}));
module.exports=router;

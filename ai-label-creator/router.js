'use strict';
const express=require('express');
const mongoose=require('mongoose');
const account=require('../account-v1/service');
const credits=require('../services/aiCreditService');
const provider=require('../services/aiProviderService');
const AICredit=require('../models/AICredit');
const AITransaction=require('../models/AITransaction');
const AIUsage=require('../models/AIUsage');
const Job=require('./job');
const adminOnly=require('../middleware/adminOnly');
const d=require('./domain');
const router=express.Router();
const DAY=86400000;
let initial;
function ready(){return initial||(initial=Promise.all([Job.createIndexes(),AITransaction.createIndexes(),AIUsage.createIndexes(),AICredit.createIndexes()]).catch(err=>{initial=null;throw err;}));}
const wrap=fn=>(req,res)=>Promise.resolve().then(()=>fn(req,res)).catch(err=>{
  const status=err.statusCode||err.status||500;
  if(status>=500)console.error('[AI_LABEL_164]',err.code||err.name||'error');
  const safeCode=typeof err.code==='string'&&/^[A-Z0-9_]{2,64}$/.test(err.code)?err.code:'AI_LABEL_FAILED';
  res.status(status>=400&&status<=599?status:500).json({success:false,code:safeCode,
    message:status>=500?'AI Label Creator is temporarily unavailable. Your request can be safely checked again.':(err.message||'Unable to complete request.'),...(err.balance?{credits:err.balance}:{})});
});
router.use((req,res,next)=>{res.set('Cache-Control','no-store');res.set('X-Content-Type-Options','nosniff');next();});
async function metrics(){
  const from=new Date(Date.now()-30*DAY);
  const [results,breakdown,users]=await Promise.all([
    AIUsage.aggregate([{$match:{createdAt:{$gte:from},notes:'AI Label Creator Phase 164'}},{$group:{_id:'$status',count:{$sum:1},avgMs:{$avg:'$generationTimeMs'}}}]),
    AITransaction.aggregate([{$match:{createdAt:{$gte:from},type:'usage',status:'completed','metadata.phase':164}},{$group:{_id:{style:'$metadata.style',mode:'$metadata.mode'},requests:{$sum:1},designs:{$sum:'$metadata.designCount'}}}]),
    AIUsage.aggregate([{$match:{createdAt:{$gte:from},notes:'AI Label Creator Phase 164',status:'success'}},{$group:{_id:'$userId'}},{$count:'count'}])
  ]);
  return {days:30,successful:results.find(x=>x._id==='success')?.count||0,failed:results.find(x=>x._id==='failed')?.count||0,
    averageSeconds:Math.round((results.find(x=>x._id==='success')?.avgMs||0)/100)/10,activeUsers:users[0]?.count||0,
    breakdown:breakdown.map(x=>({style:x._id.style,mode:x._id.mode,requests:x.requests,designs:x.designs}))};
}
router.get('/admin/metrics',adminOnly,wrap(async(req,res)=>res.json({success:true,...await metrics()})));
router.get('/admin/dashboard',adminOnly,wrap(async(req,res)=>{
  const m=await metrics();
  const safe=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  res.type('html').send('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>AI Label Creator analytics</title><style>body{font:15px system-ui;margin:0;background:#f3f5f8;color:#17233c}main{max-width:1050px;margin:auto;padding:28px}h1{font-size:28px}section{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:14px}.card,table{background:white;border:1px solid #e4e7ed;border-radius:14px;padding:18px}.card strong{display:block;font-size:33px;color:#e95e14;margin-top:8px}table{width:100%;margin-top:20px;border-collapse:separate;overflow:hidden}td,th{text-align:left;padding:12px;border-bottom:1px solid #e4e7ed}</style><main><h1>AI Label Creator</h1><p>Last 30 days · completed requests and usage</p><section>'+[['Successful requests',m.successful],['Failed requests',m.failed],['Active users',m.activeUsers],['Avg generation time',m.averageSeconds+' s']].map(([k,v])=>'<div class="card">'+safe(k)+'<strong>'+safe(v)+'</strong></div>').join('')+'</section><table><thead><tr><th>Style</th><th>Mode</th><th>Requests</th><th>Designs</th></tr></thead><tbody>'+m.breakdown.map(r=>'<tr>'+[r.style,r.mode,r.requests,r.designs].map(v=>'<td>'+safe(v)+'</td>').join('')+'</tr>').join('')+'</tbody></table></main></html>');
}));

// Private, expiring QA access. Separate from customer authentication.
router.use('/test',require('./test-router'));

router.use((req,res,next)=>wrap(async(req,res)=>{
  if(String(process.env.AI_LABEL_CREATOR_ENABLED||'true').toLowerCase()==='false')d.fail(503,'AI_LABEL_DISABLED','AI Label Creator is temporarily unavailable.');
  const auth=req.get('authorization')||'';
  if(!auth.startsWith('Bearer '))d.fail(401,'VERIFY_REQUIRED','Verify your mobile number to use AI credits.');
  const p=await account.authenticate(auth.slice(7));
  if(!p||p.mobileVerified!==true||!mongoose.Types.ObjectId.isValid(p.id))d.fail(401,'VERIFY_REQUIRED','Verify your mobile number to use AI credits.');
  req.creatorUserId=p.id;
  await ready();
  next();
})(req,res));
const identity=(user,id)=>user+':'+id;
const transactionId=(user,id)=>'label164:'+user+':'+id;
function reply(res,row){
  if(row.state==='success')return res.json({success:true,state:'success',...row.result});
  if(row.state==='pending')return res.status(202).json({success:true,state:'pending',requestId:row._id.split(':').pop()});
  return res.status(409).json({success:false,state:'failed',code:row.errorCode||'DESIGN_FAILED',message:'This design was not completed. Start a new request. No credit was charged by this feature.'});
}
router.get('/balance',wrap(async(req,res)=>{
  const {account:balance}=await credits.ensureAccount(req.creatorUserId);
  res.json({success:true,credits:credits.balancePayload(balance),cost:1,designsPerRequest:3});
}));
router.get('/jobs/:requestId',wrap(async(req,res)=>{
  const id=req.params.requestId;
  if(!/^[a-f0-9]{32}$/.test(id))d.fail(400,'INVALID_REQUEST_ID','Invalid request identifier.');
  const row=await Job.findById(identity(req.creatorUserId,id)).lean();
  if(!row)d.fail(404,'REQUEST_NOT_FOUND','This request could not be found.');
  return reply(res,row);
}));
async function commit({req,user,job,design,model,usage,started}){
  const id=transactionId(user,req.requestId);
  // This uses the SAME credit account and plan rules as the old AI routes.
  // No credit is consumed until a validated design is ready to return.
  const entitlement=await credits.ensureAccount(user);
  const session=await mongoose.startSession();
  let result;
  try{
    await session.withTransaction(async()=>{
      const existing=await Job.findById(job._id).session(session).lean();
      if(!existing||existing.state!=='pending')d.fail(409,'REQUEST_EXPIRED','This request has expired. Start a new request.');
      // A prior response expired after its replay window; never charge twice.
      if(await AITransaction.exists({requestId:id}).session(session))d.fail(409,'REQUEST_ALREADY_USED','This request has already been completed.');
      const filter={_id:entitlement.account._id,monthKey:credits.monthKey()};
      let source='monthly',updated;
      if(entitlement.developerMode){
        updated=await AICredit.findOneAndUpdate({...filter,monthlyLimit:{$gt:0}},{$inc:{lifetimeUsed:1},$set:{lastUsageAt:new Date()}},{new:true,session});
      }else{
        updated=await AICredit.findOneAndUpdate({...filter,$expr:{$lt:['$monthlyUsed','$monthlyLimit']}},{$inc:{monthlyUsed:1,lifetimeUsed:1},$set:{lastUsageAt:new Date()}},{new:true,session});
        if(!updated){
          source='purchased';
          updated=await AICredit.findOneAndUpdate({...filter,purchasedCredits:{$gte:1}},{$inc:{purchasedCredits:-1,lifetimeUsed:1},$set:{lastUsageAt:new Date()}},{new:true,session});
        }
      }
      if(!updated)d.fail(429,'AI_CREDITS_EXHAUSTED','Your AI credits are finished. No new credit was charged.');
      const balance=credits.balancePayload(updated);
      const [tx]=await AITransaction.create([{userId:user,type:'usage',creditSource:source,feature:'design',
        credits:-1,balanceAfter:updated.purchasedCredits,monthlyRemainingAfter:balance.monthlyRemaining,
        requestId:id,metadata:{phase:164,designCount:design.designs.length,style:req.style,mode:job.mode},
        status:'completed'}],{session});
      await AIUsage.create([{userId:user,subscriptionId:entitlement.subscription?._id||null,
        requestType:'design',status:'success',creditSource:source,creditTransactionId:tx._id,requestId:id,
        modelName:String(model||'ai-label-creator').slice(0,100),inputTokens:Math.max(0,Number(usage?.promptTokenCount)||0),
        outputTokens:Math.max(0,Number(usage?.candidatesTokenCount)||0),
        generationTimeMs:Date.now()-started,labelSize:job.size,notes:'AI Label Creator Phase 164'}],{session});
      result={...design,requestId:req.requestId,credits:balance,cost:1};
      const changed=await Job.updateOne({_id:job._id,state:'pending'},{$set:{state:'success',result,elapsedMs:Date.now()-started}},{session});
      if(changed.modifiedCount!==1)d.fail(409,'REQUEST_CHANGED','This request has changed.');
    });
    return result;
  }finally{await session.endSession();}
}
router.post('/generate',wrap(async(req,res)=>{
  const input=d.validate(req.body), user=req.creatorUserId, key=identity(user,input.requestId),requestHash=d.digest(input),started=Date.now();
  let entry=await Job.findById(key).lean();
  if(entry){
    if(entry.requestHash!==requestHash)d.fail(409,'REQUEST_CONFLICT','This request ID belongs to a different description.');
    return reply(res,entry);
  }
  // A long-stalled job is not allowed to block the customer forever. Commit
  // checks state inside the transaction to prevent charging an expired job.
  await Job.updateMany({userId:user,state:'pending',startedAt:{$lt:new Date(started-20*60000)}},{$set:{state:'failed',errorCode:'REQUEST_EXPIRED'}});
  if(await AITransaction.exists({requestId:transactionId(user,input.requestId)}))d.fail(409,'REQUEST_ALREADY_USED','The old design replay has expired; it will not be charged again.');
  const recent=await Job.countDocuments({userId:user,startedAt:{$gte:new Date(started-10*60000)}});
  if(recent>=8)d.fail(429,'TRY_LATER','Please wait a few minutes before creating more AI designs.');
  let prior=null;
  if(input.priorRequestId){
    const prev=await Job.findOne({_id:identity(user,input.priorRequestId),state:'success'}).lean();
    if(!prev)d.fail(404,'PRIOR_NOT_FOUND','The previous AI design is no longer available. Generate a fresh design.');
    prior=prev.result?.brief;
  }
  const entitlement=await credits.ensureAccount(user);
  if(credits.balancePayload(entitlement.account).totalAvailable<1&&!entitlement.developerMode)d.fail(429,'AI_CREDITS_EXHAUSTED','Your AI credits are finished.');
  try{
    entry=await Job.create({_id:key,userId:user,requestHash,state:'pending',startedAt:new Date(started),
      deleteAt:new Date(started+7*DAY),style:input.style,mode:prior?'refine':'create',size:input.widthMm+'x'+input.heightMm});
  }catch(err){
    if(err.code!==11000)throw err;
    const same=await Job.findById(key).lean();
    if(same&&same.requestHash===requestHash)return reply(res,same);
    d.fail(409,'AI_BUSY','Another AI design request is in progress. Please wait.');
  }
  try{
    const generated=await provider.generateJson({prompt:d.makePrompt(input,prior)});
    const design=d.build(generated.json,input,prior);
    const output=await commit({req:input,user,job:entry,design,model:generated.model,usage:generated.usage,started});
    return res.json({success:true,state:'success',...output});
  }catch(err){
    // Unknown commit outcome: check durable state first; never refund a
    // successfully committed result or blindly retry a debit.
    const settled=await Job.findById(key).lean();
    if(settled?.state==='success')return reply(res,settled);
    // Provider failures occur before debit. Transactions roll back all writes
    // on failure. If the DB cannot be reached this update fails closed.
    const failed=await Job.updateOne({_id:key,state:'pending'},{$set:{state:'failed',errorCode:typeof err.code==='string'?err.code:'DESIGN_FAILED',elapsedMs:Date.now()-started}});
    if(failed.modifiedCount===1)await AIUsage.create({userId:user,requestType:'design',status:'failed',
      creditSource:'none',requestId:transactionId(user,input.requestId),generationTimeMs:Date.now()-started,
      labelSize:entry.size,notes:'AI Label Creator Phase 164'}).catch(()=>{});
    throw err;
  }
}));
module.exports=router;

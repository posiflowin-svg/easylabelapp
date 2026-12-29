'use strict';
const express=require('express');
const mongoose=require('mongoose');
const crypto=require('crypto');
const {validateQuestion,approvedHint,approvedLanguage,validateAnswer,selectCandidates,prompt,translationPrompt}=require('./domain');
const router=express.Router();
const schema=new mongoose.Schema({_id:String,count:{type:Number,required:true},expiresAt:Date},
  {collection:'posi_support_daily_limits_v1',versionKey:false});
schema.index({expiresAt:1},{expireAfterSeconds:0});
const Limit=mongoose.models.PosiSupportDailyLimitV1||mongoose.model('PosiSupportDailyLimitV1',schema);
let inflight=0;
let indexReady;
function boundedEnv(name, fallback,min,max){
  const n=Number(process.env[name]);
  return Number.isFinite(n)&&n>0?Math.max(min,Math.min(max,Math.floor(n))):fallback;
}
async function allowance(id,cap,expiresAt){
  try{
    const doc=await Limit.findOneAndUpdate({_id:id,count:{$lt:cap}},
      {$inc:{count:1},$setOnInsert:{expiresAt}},
      {upsert:true,new:true,setDefaultsOnInsert:false}).lean();
    return !!doc;
  }catch(e){
    if(e.code===11000)return false;
    throw e;
  }
}
async function askProvider(question,hint,languageHint,selected=false){
  const key=process.env.GEMINI_API_KEY||process.env.AI_PROVIDER_API_KEY;
  const model=process.env.POSI_GEMINI_MODEL||process.env.GEMINI_MODEL||'gemini-3.5-flash';
  if(!key||typeof fetch!=='function')return null;
  const abort=new AbortController();
  // Both calls share one deadline, concurrency slot and accepted question.
  const timer=setTimeout(()=>abort.abort(),17500);
  async function call(text){
    if(!text||abort.signal.aborted)return null;
    try{
      const response=await fetch('https://generativelanguage.googleapis.com/v1beta/models/'+encodeURIComponent(model)+':generateContent',{
        method:'POST',headers:{'Content-Type':'application/json','x-goog-api-key':key},
        body:JSON.stringify({contents:[{role:'user',parts:[{text}]}],
          generationConfig:{temperature:0.1,responseMimeType:'application/json',maxOutputTokens:2400}}),
        signal:abort.signal
      });
      if(!response.ok)return null;
      const body=await response.json();
      const raw=(body?.candidates?.[0]?.content?.parts||[]).map(p=>p.text||'').join('').trim();
      if(!raw||raw.length>20000)return null;
      return validateAnswer(JSON.parse(raw));
    }catch(_){return null;}
  }
  try{
    if(selected&&hint){
      const localized=await call(translationPrompt(question,hint,languageHint));
      return localized?.id===hint?localized:{id:hint};
    }
    const completeIds=new Set(selectCandidates(question,hint).map(a=>a.id));
    const picked=await call(prompt(question,hint,languageHint));
    if(!picked||!picked.id)return picked;
    if(completeIds.has(picked.id)&&picked.steps&&picked.language)return picked;
    // No translated instructions from the model are accepted for a lesson
    // whose steps were not supplied. Re-send only its actual canonical steps.
    const localized=await call(translationPrompt(question,picked.id,languageHint));
    return localized?.id===picked.id&&localized.steps?localized:{id:picked.id};
  }finally{clearTimeout(timer);}
}

router.use((_req,res,next)=>{res.set('Cache-Control','no-store');next();});
router.post('/ask',async(req,res)=>{
  // This public support entry also works for unverified app users.
  // Rate limit is durable + shared across processes via MongoDB.
  // Default off until the owner opts in and sets a provider key.
  if(process.env.POSI_AI_ENABLED!=='true'||
    !(process.env.GEMINI_API_KEY||process.env.AI_PROVIDER_API_KEY))
    return res.status(503).json({id:null});
  const question=validateQuestion(req.body?.question);
  if(!question)return res.status(400).json({id:null});
  const secret=process.env.POSI_SUPPORT_RATE_SECRET||process.env.SESSION_SECRET;
  if(!secret||inflight>=boundedEnv('POSI_AI_CONCURRENCY',3,1,12))
    return res.status(429).json({id:null});
  inflight++;
  try{
    indexReady ||= Limit.init().catch(e=>{indexReady=null;throw e;});
    await indexReady;
    const day=new Date().toISOString().slice(0,10);
    const expiresAt=new Date(Date.now()+2*86400000);
    const hashedIp=crypto.createHmac('sha256',secret).update(String(req.ip||'unknown')).digest('hex');
    const perIp=boundedEnv('POSI_AI_IP_DAILY',15,1,100);
    const daily=boundedEnv('POSI_AI_GLOBAL_DAILY',300,1,10000);
    // Consume the per-IP allowance before the shared budget. No query text,
    // identity, raw IP or conversation is written to the database.
    if(!await allowance('ip:'+day+':'+hashedIp,perIp,expiresAt)||
       !await allowance('global:'+day,daily,expiresAt))
      return res.status(429).json({id:null});
    const hint=approvedHint(req.body?.hint);
    const result=await askProvider(question,hint,approvedLanguage(req.body?.languageHint),req.body?.selected===true&&!!hint);
    return result?res.json(result):res.status(503).json({id:null});
  }catch(_){
    // Intentionally avoid logging the question, provider output or key.
    return res.status(503).json({id:null});
  }finally{inflight--;}
});
module.exports=router;

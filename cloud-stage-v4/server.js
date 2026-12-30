'use strict';
// Separate Render service, NOT the existing production server.js. No legacy
// billing, shop, CRM, scheduler, AI or previous ungated cloud routes mounted.
require('dotenv').config();
const express=require('express'),mongoose=require('mongoose'),v=require('./domain');
const {widgetConfig,provider}=require('./widget-provider');
const {stageOtp}=require('./widget-otp');
async function start(){
 const cfg=v.config(),widget=widgetConfig();
 if(!cfg)throw Error('Stage disabled or invalid configuration');
 const uri=process.env.POSIBOOK_STAGE_MONGO_URI||'';
 const session=process.env.POSIBOOK_STAGE_ACCOUNT_SECRET||'';
 if(!/^mongodb(?:\+srv)?:\/\//.test(uri)||session.length<32||/replace|example|placeholder|changeme/i.test(session)||
    !widget)throw Error('Missing dedicated stage database, session or OTP configuration');
 process.env.ACCOUNT_SESSION_SECRET=session;
 const app=express();app.disable('x-powered-by');app.set('trust proxy',1);
 app.use((req,res,next)=>{res.set('Cache-Control','no-store');res.set('X-Content-Type-Options','nosniff');res.set('Referrer-Policy','no-referrer');next();});
 app.get('/healthz',(_req,res)=>res.status(mongoose.connection.readyState===1&&v.config()?200:503).json({mode:'cloud-premium-stage-v4',testMode:true,ready:mongoose.connection.readyState===1&&!!v.config()}));
 app.use(express.json({limit:'6mb'}));
 const accountRouter=require('../account-v1/router');
 const accountService=require('../account-v1/service');
 const {Challenge,ready}=require('../account-v1/models');
 const otp=stageOtp({Challenge,ready,rate:accountService.rate,completeVerifiedOtp:accountService.completeVerifiedOtp,
   gate:()=>{const current=v.config();return current&&mongoose.connection.readyState===1&&mongoose.connection.name===current.db?current:null;},
   provider:provider(widget)});
 const stageAccountOtp=express.Router();
 const otpRoute=fn=>(req,res)=>Promise.resolve().then(()=>fn(req)).then(data=>res.json(data)).catch(err=>{
   if(err.status>=400&&err.status<600)return res.status(err.status).json({error:err.message});
   if(err.code===11000)return res.status(409).json({error:'Account changed. Please request a new OTP.'});
   console.error('[STAGE_WIDGET_OTP]',err.code||err.name||'Error');
   return res.status(503).json({error:'Staging OTP service unavailable. Please try again.'});
 });
 stageAccountOtp.post('/otp/request',otpRoute(req=>otp.requestOtp(req.body?.phone,req.ip||'unknown')));
 stageAccountOtp.post('/otp/verify',otpRoute(req=>otp.verifyOtp(req.body?.challengeId,req.body?.code,req.ip||'unknown',req.body?.registration)));
 const allowed=new Set(['POST /registration','POST /registration/link','PATCH /profile/business','POST /otp/request','POST /otp/verify','POST /register','POST /session/refresh','POST /session/revoke','GET /profile','PATCH /profile']);
 app.use('/api/account/v1',(req,res,next)=>{
   const current=v.config();
   if(!current||mongoose.connection.name!==current.db)return res.status(503).json({error:'Private stage unavailable.'});
   if(!allowed.has(req.method+' '+req.path))return res.status(404).json({error:'Not available in cloud staging.'});
   if(req.path==='/otp/request'||req.path==='/registration'){
     const phone=String(req.body?.phone||'');
     if(!current.phones.has(phone))return res.status(403).json({error:'Only approved staging phone numbers are accepted.'});
   }
   next();
 },stageAccountOtp,accountRouter);
 app.use('/api/cloud-premium/v4',require('./router'));
 app.use((_req,res)=>res.status(404).json({error:'Not available in cloud staging.'}));
 app.use((err,_req,res,_next)=>res.status(err.status===413?413:400).json({error:'Invalid or oversized request.'}));
 // dbName overrides any default DB in URI. Use a dedicated DB-scoped
 // credential with no permissions to production.
 await mongoose.connect(uri,{dbName:cfg.db,serverSelectionTimeoutMS:10000});
 if(mongoose.connection.name!==cfg.db)throw Error('Wrong database');
 await require('../account-v1/models').ready();
 await require('./repository').ready();await require('../cloud-sync-v3/service').ready();
 const port=Number(process.env.PORT||10000);
 app.listen(port,'0.0.0.0',()=>console.log('PosiBook private staging listening'));
}
if(require.main===module)start().catch(e=>{console.error('Staging startup failed:',e.name||'Error');process.exit(1);});
module.exports={start};

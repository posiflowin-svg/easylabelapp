'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {provider,widgetConfig}=require('../cloud-stage-v4/widget-provider');
const {stageOtp}=require('../cloud-stage-v4/widget-otp');
const A='9876543210',B='9123456789',ID='a'.repeat(24),REQ='b'.repeat(24);
const cfg={authkey:'unit-test-auth-secret',widgetId:ID};
const response=data=>({ok:true,json:async()=>data});
const success=message=>response({type:'success',message});
test('requires explicit widget configuration and rejects missing or placeholder key',()=>{
 assert.deepEqual(widgetConfig({ACCOUNT_MSG91_AUTHKEY:cfg.authkey,ACCOUNT_MSG91_WIDGET_ID:ID}),cfg);
 for(const env of [{},{ACCOUNT_MSG91_AUTHKEY:cfg.authkey,ACCOUNT_MSG91_OTP_TEMPLATE_ID:ID},{ACCOUNT_MSG91_AUTHKEY:'replace-this-key',ACCOUNT_MSG91_WIDGET_ID:ID}])assert.equal(widgetConfig(env),null);
});
test('provider sends and verifies server-bound widget challenge and verifies access-token mobile',async()=>{
 const calls=[],jwt='abc.def.ghi';
 const p=provider(cfg,async(url,opts)=>{
   calls.push([url,opts]);
   return success(url.endsWith('/sendOtp')?REQ:url.endsWith('/verifyOtp')?jwt:'91'+A);
 });
 assert.equal(await p.send(A),REQ);
 assert.equal(await p.verify(REQ,'123456',A),true);
 assert.deepEqual(calls.map(([url,opts])=>[url,JSON.parse(opts.body)]),[
  ['https://api.msg91.com/api/v5/widget/sendOtp',{widgetId:ID,identifier:'91'+A}],
  ['https://api.msg91.com/api/v5/widget/verifyOtp',{widgetId:ID,reqId:REQ,otp:'123456'}],
  ['https://api.msg91.com/api/v5/widget/verifyAccessToken',{'access-token':jwt}]
 ]);
 for(const [,opts] of calls){assert.equal(opts.redirect,'error');assert.equal(opts.headers.authkey,cfg.authkey);assert.equal(opts.method,'POST');}
});
test('provider denies HTTP 200 errors, malformed proof, replay, incorrect mobile and network failure',async()=>{
 const bad=provider(cfg,async()=>response({type:'error',message:'Invalid OTP'}));
 assert.equal(await bad.verify(REQ,'123456',A),false);
 await assert.rejects(bad.send(A),{status:503});
 for(const result of [{type:'success',message:'91'+B},{type:'error',message:'access-token already verified'},{type:'success',message:'91'+A,hasError:true}]){
   const p=provider(cfg,async url=>url.endsWith('/verifyOtp')?success('abc.def.ghi'):response(result));
   await assert.rejects(p.verify(REQ,'123456',A),{status:403});
 }
 const p=provider(cfg,async()=>success('not-a-token'));
 await assert.rejects(p.verify(REQ,'123456',A),{status:503});
 await assert.rejects(provider(cfg,async()=>{throw Error('network down');}).verify(REQ,'123456',A),{status:503});
});
function harness(){
 let row=null,t=Date.now(),phones=new Set([A]),sent=0,verifications=0,completed=0,proof=true,paused=null;
 process.env.ACCOUNT_SESSION_SECRET='unit-test-session-key-'.repeat(3);
 function matches(filter){
   if(!row)return false;
   return Object.entries(filter).every(([k,v])=>{
     if(k==='$or')return v.some(matches);
     if(v&&typeof v==='object'&&!(v instanceof Date))return Object.entries(v).every(([op,x])=>op==='$lt'?row[k]<x:op==='$gt'?row[k]>x:op==='$lte'?row[k]<=x:op==='$exists'?(row[k]!==undefined)===x:op==='$in'?x.includes(row[k]):false);
     return row[k]===v;
   });
 }
 function change(update){
   Object.assign(row,update.$set||{});
   for(const k of Object.keys(update.$unset||{}))delete row[k];
   for(const [k,v] of Object.entries(update.$inc||{}))row[k]=(row[k]||0)+v;
 }
 const Challenge={
   findOneAndUpdate(filter,update,opts){
     if(!matches(filter)){
       if(opts.upsert){if(row)throw Object.assign(Error('duplicate'),{code:11000});row={};}
       else return {lean:async()=>null};
     }
     change(update);const result=structuredClone(row);return {lean:async()=>result};
   },
   async updateOne(filter,update){if(!matches(filter))return {modifiedCount:0};change(update);return {modifiedCount:1};}
 };
 const rates=new Map();
 const otp=stageOtp({Challenge,ready:async()=>{},rate:async(key,limit)=>{rates.set(key,(rates.get(key)||0)+1);if(rates.get(key)>limit)throw Object.assign(Error('rate'),{status:429});},
   gate:()=>({phones}),provider:{send:async()=>{sent++;return REQ;},verify:async()=>{verifications++;if(paused)await paused;return proof;}},
   completeVerifiedOtp:async(id,registration,phone)=>{assert.equal(row.challengeId,id);assert.equal(row.state,'widget_verifying');assert.equal(phone,A);row.state='consumed';completed++;return {status:'authenticated'};},now:()=>t});
 return {otp,get row(){return row;},sent:()=>sent,verifications:()=>verifications,completed:()=>completed,proof:v=>proof=v,pause:p=>paused=p,advance:ms=>t+=ms,phones:v=>phones=new Set(v)};
}
test('only allowed number sends; cooldown, rate, five attempts and expiration enforced',async()=>{
 const h=harness();
 await assert.rejects(h.otp.requestOtp(B,'ip'),{status:403});
 assert.equal(h.sent(),0);
 const result=await h.otp.requestOtp(A,'ip');
 assert.match(result.challengeId,/^[a-f0-9]{64}$/);assert.equal(result.expiresIn,300);assert.equal(result.resendAfter,60);
 assert(!Object.hasOwn(result,'widgetRequestId'));
 await assert.rejects(h.otp.requestOtp(A,'ip'),{status:429});
 h.proof(false);
 for(let i=0;i<5;i++)await assert.rejects(h.otp.verifyOtp(result.challengeId,'123456','ip'),{status:400});
 await assert.rejects(h.otp.verifyOtp(result.challengeId,'123456','ip'),{status:400});
 assert.equal(h.verifications(),5);assert.equal(h.completed(),0);
 h.advance(61000);const newId=(await h.otp.requestOtp(A,'ip')).challengeId;
 await assert.rejects(h.otp.verifyOtp(result.challengeId,'123456','ip'),{status:400});
 h.advance(301000);await assert.rejects(h.otp.verifyOtp(newId,'123456','ip'),{status:400});
 assert.equal(h.verifications(),5);
});
test('one concurrent proof and account completion; replays rejected',async()=>{
 const h=harness();const {challengeId}=await h.otp.requestOtp(A,'ip');
 let release;h.pause(new Promise(r=>release=r));
 const first=h.otp.verifyOtp(challengeId,'123456','ip');
 await new Promise(r=>setImmediate(r));
 await assert.rejects(h.otp.verifyOtp(challengeId,'123456','ip'),{status:400});
 release();assert.equal((await first).status,'authenticated');
 await assert.rejects(h.otp.verifyOtp(challengeId,'123456','ip'),{status:400});
 assert.equal(h.verifications(),1);assert.equal(h.completed(),1);
});
test('allowlist removal before or during provider verification never issues session',async()=>{
 const h=harness();const {challengeId}=await h.otp.requestOtp(A,'ip');
 h.phones([B]);await assert.rejects(h.otp.verifyOtp(challengeId,'123456','ip'),{status:400});
 assert.equal(h.verifications(),0);
 h.phones([A]);let release;h.pause(new Promise(r=>release=r));
 const first=h.otp.verifyOtp(challengeId,'123456','ip');
 await new Promise(r=>setImmediate(r));h.phones([B]);release();
 await assert.rejects(first,{status:403});assert.equal(h.completed(),0);assert.equal(h.row.state,'widget_failed');
});
test('stage OTP routes precede original account router; original SendOTP still present',()=>{
 const fs=require('node:fs'),path=require('node:path');
 const stage=fs.readFileSync(path.join(__dirname,'../cloud-stage-v4/server.js'),'utf8');
 const service=fs.readFileSync(path.join(__dirname,'../account-v1/service.js'),'utf8');
 assert(stage.includes('},stageAccountOtp,accountRouter)'));
 assert(!stage.includes('ACCOUNT_MSG91_OTP_TEMPLATE_ID'));
 assert(service.includes('await sendOtp(phone,code)'));
 assert(service.includes("widgetPhone===undefined?'sent':'widget_verifying'"));
});

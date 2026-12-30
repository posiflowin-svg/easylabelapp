'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const Module=require('node:module');
const policy=require('../ai-label-creator/test-policy');
const now=Date.now();
const code='a'.repeat(48);
const env={AI_LABEL_CREATOR_TEST_ENABLED:'true',AI_LABEL_CREATOR_TEST_CODE:code,
  AI_LABEL_CREATOR_TEST_UNTIL:new Date(now+86400000).toISOString(),AI_LABEL_CREATOR_TEST_LIMIT:'2'};
test('private access is off by default, expires, and rejects malformed/incorrect secrets',()=>{
  assert.equal(policy.config({},now),null);
  assert.equal(policy.config({...env,AI_LABEL_CREATOR_ENABLED:'false'},now),null);
  assert.equal(policy.config({...env,AI_LABEL_CREATOR_TEST_LIMIT:'31'},now),null);
  assert.equal(policy.config({...env,AI_LABEL_CREATOR_TEST_UNTIL:new Date(now+8*86400000).toISOString()},now),null);
  assert.throws(()=>policy.authorize('AI-Test '+code,env,now+2*86400000),{code:'TEST_DISABLED'});
  assert.throws(()=>policy.authorize('Bearer '+code,env,now),{code:'TEST_CODE_INVALID'});
  assert.throws(()=>policy.authorize('AI-Test '+'b'.repeat(48),env,now),{code:'TEST_CODE_INVALID'});
  const cfg=policy.authorize('AI-Test '+code,env,now);
  assert.equal(cfg.limit,2);assert.ok(!('code' in cfg));
  assert.equal(policy.authorize('AI-Test '+code,{...env,AI_LABEL_CREATOR_TEST_UNTIL:new Date(now+2*86400000).toISOString()},now).key,cfg.key);
});
test('reservation query atomically restricts attempts, active request and duplicate ID',()=>{
  const cfg=policy.authorize('AI-Test '+code,env,now),id='b'.repeat(32);
  const {query,update}=policy.reservation(cfg,id,'hash',new Date(now));
  assert.equal(query._id,cfg.key);
  assert.equal(query.active,null);
  assert.deepEqual(query.attempts,{$lt:2});
  assert.deepEqual(query['jobs.'+id],{$exists:false});
  assert.equal(update.$inc.attempts,1);
  assert.equal(update.$set.active.id,id);
  assert.equal(policy.balance({attempts:3},2).totalAvailable,0);
  assert.throws(()=>policy.reservation(cfg,'a.$bad','hash'));
});
// Exercise the real router using a small in-memory collection and a fake
// AI provider. Mongo's actual driver/transactions are tested on staging.
test('real test routes isolate auth, reserve once, replay, enforce cap, refine and do not access customer credits',async()=>{
  const registered={get:new Map(),post:new Map(),use:[]};
  const router={get:(p,h)=>registered.get.set(p,h),post:(p,h)=>registered.post.set(p,h),use:h=>registered.use.push(h)};
  let row=null,providerCalls=0,dbCalls=0,failNext=false,releaseProvider=null;
  const get=(o,path)=>path.split('.').reduce((a,b)=>a?.[b],o);
  const set=(o,path,v)=>{const a=path.split('.');const key=a.pop();for(const k of a)o=o[k]??=( {} );o[key]=structuredClone(v);};
  const matches=(q)=>row&&Object.entries(q).every(([k,v])=>{
    const a=get(row,k);
    if(v&&typeof v==='object'&&!(v instanceof Date)){
      if('$lt' in v)return a<v.$lt;
      if('$exists' in v)return (a!==undefined)===v.$exists;
    }
    if(v instanceof Date)return a?.getTime()===v.getTime();
    return a===v;
  });
  const c={
    createIndex:async()=>{},
    findOne:async(q)=>matches(q)?structuredClone(row):null,
    updateOne:async(q,u,opt={})=>{
      if(opt.upsert&&!row)row={_id:q._id,...structuredClone(u.$setOnInsert||{})};
      if(!matches(q))return {modifiedCount:0};
      for(const [k,v] of Object.entries(u.$set||{}))set(row,k,v);
      for(const [k,v] of Object.entries(u.$max||{}))if(get(row,k)==null||v>get(row,k))set(row,k,v);
      for(const [k,v] of Object.entries(u.$inc||{}))set(row,k,(get(row,k)||0)+v);
      return {modifiedCount:1};
    },
  };
  const mockProvider={generateJson:async()=>{
    providerCalls++;
    if(releaseProvider)await new Promise(r=>{releaseProvider=r;});
    if(failNext){failNext=false;throw Object.assign(new Error('simulated'),{code:'AI_PROVIDER_FAILED'});}
    return {json:{titleLabel:'Product name',titleValue:'Shirt',fields:[{label:'MRP',value:'199',kind:'price'}],icon:'shirt'}};
  }};
  const oldLoad=Module._load;
  const envOld={};for(const k of Object.keys(env)){envOld[k]=process.env[k];process.env[k]=env[k];}
  delete process.env.AI_LABEL_CREATOR_TEST_ENABLED;
  try{
    Module._load=function(name,parent,isMain){
      if(parent?.filename?.endsWith('/test-router.js')||parent?.filename?.endsWith('\\test-router.js')){
        if(name==='express')return {Router:()=>router};
        if(name==='mongoose')return {connection:{collection:()=>{dbCalls++;return c;}}};
        if(name==='../services/aiProviderService')return mockProvider;
      }
      return oldLoad.call(this,name,parent,isMain);
    };
    const resolved=require.resolve('../ai-label-creator/test-router');
    delete require.cache[resolved];require(resolved);
    Module._load=oldLoad;
    const call=(method,path,body={},auth='AI-Test '+code)=>{
      const isJob=path.startsWith('/jobs/');
      const route=registered[method].get(isJob?'/jobs/:requestId':path);
      const req={body,params:isJob?{requestId:path.slice(6)}:{},get:()=>auth};
      return new Promise((resolve,reject)=>{
        const res={n:200,status(n){this.n=n;return this;},json(data){resolve({status:this.n,data});return this;}};
        Promise.resolve(registered.use[0](req,res,()=>route(req,res))).catch(reject);
      });
    };
    assert.equal((await call('get','/balance')).status,404);assert.equal(dbCalls,0);
    process.env.AI_LABEL_CREATOR_TEST_ENABLED='true';
    assert.equal((await call('get','/balance',{},'Bearer bad')).status,401);assert.equal(dbCalls,0);
    assert.equal((await call('get','/balance')).data.credits.totalAvailable,2);
    const input={requestId:'1'.repeat(32),widthMm:50,heightMm:25,prompt:'Shirt MRP 199',language:'en',style:'premium'};
    releaseProvider=()=>{};
    const first=call('post','/generate',input);
    for(let i=0;i<100&&providerCalls===0;i++)await new Promise(r=>setImmediate(r));
    assert.equal(providerCalls,1);
    assert.equal((await call('post','/generate',input)).status,202);
    assert.equal((await call('post','/generate',{...input,requestId:'2'.repeat(32)})).data.code,'AI_BUSY');
    const release=releaseProvider;releaseProvider=null;release();
    const done=await first;
    assert.equal(done.data.designs.length,3);assert.equal(done.data.testMode,true);assert.equal(done.data.credits.totalAvailable,1);
    assert.equal((await call('get','/jobs/'+input.requestId)).data.state,'success');
    assert.equal((await call('post','/generate',input)).data.state,'success');assert.equal(providerCalls,1);
    assert.equal((await call('post','/generate',{...input,prompt:'other'})).data.code,'REQUEST_CONFLICT');
    const next={...input,requestId:'2'.repeat(32),priorRequestId:input.requestId,instruction:'Make text larger',priorVariant:0};
    failNext=true;
    const failed=await call('post','/generate',next);
    assert.equal(failed.data.state,'failed');assert.equal(failed.data.credits.totalAvailable,0);
    assert.equal((await call('post','/generate',{...input,requestId:'3'.repeat(32)})).data.code,'TEST_LIMIT_REACHED');
    assert.equal(providerCalls,2);assert.equal(row.attempts,2);
  } finally{
    Module._load=oldLoad;
    for(const [k,v] of Object.entries(envOld)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
  }
});

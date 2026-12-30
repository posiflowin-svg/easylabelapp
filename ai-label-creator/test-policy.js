'use strict';
const crypto=require('node:crypto');
const d=require('./domain');
const MAX_DAYS=7*86400000;
const sha=s=>crypto.createHash('sha256').update(s).digest('hex');
function config(env,now=Date.now()){
  if(String(env.AI_LABEL_CREATOR_ENABLED||'true').toLowerCase()==='false' ||
     env.AI_LABEL_CREATOR_TEST_ENABLED!=='true')return null;
  const code=env.AI_LABEL_CREATOR_TEST_CODE||'';
  const until=Date.parse(env.AI_LABEL_CREATOR_TEST_UNTIL||'');
  const limit=Number(env.AI_LABEL_CREATOR_TEST_LIMIT||'15');
  if(!/^[a-f0-9]{48,64}$/.test(code)||!Number.isFinite(until)||until<=now||until-now>MAX_DAYS||
     !Number.isInteger(limit)||limit<1||limit>30)return null;
  // One isolated shared budget per code; extending the date does not reset it.
  return {key:sha('phase164-test:'+code),code,until,limit};
}
function authorize(header,env,now=Date.now()){
  const cfg=config(env,now);
  if(!cfg)d.fail(404,'TEST_DISABLED','Private AI testing is not enabled or has expired.');
  const match=/^AI-Test ([a-f0-9]{48,64})$/.exec(header||'');
  if(!match||!crypto.timingSafeEqual(Buffer.from(sha(match[1]),'hex'),Buffer.from(sha(cfg.code),'hex')))
    d.fail(401,'TEST_CODE_INVALID','Enter the private test code configured in the backend.');
  return {key:cfg.key,until:cfg.until,limit:cfg.limit};
}
function balance(row,limit){return {totalAvailable:Math.max(0,limit-(row?.attempts||0))};}
function reservation(cfg,requestId,requestHash,now=new Date()){
  if(!/^[a-f0-9]{32}$/.test(requestId))d.fail(400,'INVALID_REQUEST_ID','Invalid request ID.');
  const field='jobs.'+requestId;
  return {
    query:{_id:cfg.key,attempts:{$lt:cfg.limit},active:null,[field]:{$exists:false}},
    update:{$inc:{attempts:1},$set:{active:{id:requestId,startedAt:now},[field]:{state:'pending',requestHash,startedAt:now}}}
  };
}
module.exports={config,authorize,balance,reservation};

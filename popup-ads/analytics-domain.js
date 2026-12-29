'use strict';
const crypto=require('node:crypto');
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const PLATFORMS=Object.freeze(['android','ios','windows','macos','linux']);
const DAY=86400000, SKEW=5*60*1000, TTL=7*DAY, VIEW_WINDOW=10*60*1000;
const sign=(text,secret)=>crypto.createHmac('sha256',secret).update(text).digest('hex');
function issueToken(id,secret,now=Date.now()){
  if(!UUID.test(id)||!secret)throw new Error('Invalid analytics signing configuration.');
  const payload=id+'.'+now+'.'+(now+TTL);
  return payload+'.'+sign(payload,secret);
}
function decodeToken(token,secret,now=Date.now()){
  if(typeof token!=='string'||token.length>200||!secret)return null;
  const p=token.split('.');
  if(p.length!==4||!UUID.test(p[0])||!/^\d{13}$/.test(p[1])||!/^\d{13}$/.test(p[2])||!/^[a-f0-9]{64}$/.test(p[3]))return null;
  const issued=Number(p[1]),expiry=Number(p[2]);
  if(expiry-issued!==TTL||issued>now+SKEW||expiry<now)return null;
  const expected=Buffer.from(sign(p.slice(0,3).join('.'),secret),'hex'),actual=Buffer.from(p[3],'hex');
  if(!crypto.timingSafeEqual(expected,actual))return null;
  return {id:p[0],issued,expiry};
}
function indiaDay(ms){return new Date(ms+19800000).toISOString().slice(0,10);}
function validEvent(body,secret,now=Date.now()){
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==6||
    typeof body.id!=='string'||!UUID.test(body.id)||typeof body.campaignId!=='string'||!UUID.test(body.campaignId)||
    !PLATFORMS.includes(body.platform)||typeof body.clicked!=='boolean'||!Number.isSafeInteger(body.shownAt))
    throw new Error('Invalid popup event.');
  const token=decodeToken(body.token,secret,now);
  if(!token||token.id!==body.campaignId)throw new Error('Invalid or expired event token.');
  // A view belongs to a fresh catalogue, not an arbitrary historical date.
  if(body.shownAt<token.issued-SKEW||body.shownAt>token.issued+VIEW_WINDOW||body.shownAt>now+SKEW)
    throw new Error('Invalid popup event time.');
  return {id:body.id,campaignId:body.campaignId,platform:body.platform,
    shownAt:new Date(body.shownAt),day:indiaDay(body.shownAt),click:body.clicked?1:0};
}
function period(range,now=Date.now()){
  const ranges={today:1,'7d':7,'30d':30,all:null};
  if(!Object.hasOwn(ranges,range))throw new Error('Invalid report period.');
  const days=ranges[range],end=indiaDay(now);
  return {start:days==null?null:indiaDay(now-(days-1)*DAY),end};
}
function metrics(impressions,clicks){return {impressions,clicks,ctr:impressions?Math.round(clicks/impressions*10000)/100:0};}
function summarize(rows){
  const platforms=PLATFORMS.map(p=>{
    const x=rows.find(r=>r._id===p);
    return {platform:p,...metrics(x?.impressions||0,x?.clicks||0)};
  });
  return {...metrics(platforms.reduce((n,p)=>n+p.impressions,0),platforms.reduce((n,p)=>n+p.clicks,0)),platforms};
}
async function persistEvent(Model,e){
  const filter={_id:e.id,campaignId:e.campaignId,platform:e.platform,shownAt:e.shownAt,day:e.day};
  const update={$setOnInsert:{_id:e.id,campaignId:e.campaignId,platform:e.platform,shownAt:e.shownAt,day:e.day},$max:{click:e.click}};
  try{await Model.updateOne(filter,update,{upsert:true,runValidators:true});return true;}
  catch(err){
    if(err.code!==11000)throw err;
    const result=await Model.updateOne(filter,{$max:{click:e.click}},{runValidators:true});
    return Boolean(result.matchedCount);
  }
}
module.exports={UUID,PLATFORMS,TTL,issueToken,decodeToken,validEvent,period,metrics,summarize,indiaDay,persistEvent};

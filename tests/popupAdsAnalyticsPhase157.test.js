'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const a=require('../popup-ads/analytics-domain');
const now=Date.parse('2026-12-29T06:00:00Z'),secret='test-only-secret';
const campaignId='11111111-1111-4111-8111-111111111111',id='22222222-2222-4222-8222-222222222222';
const body=()=>({id,campaignId,platform:'android',shownAt:now,clicked:false,token:a.issueToken(campaignId,secret,now)});
test('token signed, campaign scoped, tampering/expiration rejected',()=>{
 const token=a.issueToken(campaignId,secret,now);
 assert.equal(a.decodeToken(token,secret,now).id,campaignId);
 assert.equal(a.decodeToken(token,'wrong',now),null);
 assert.equal(a.decodeToken(token.slice(0,-1)+(token.endsWith('0')?'1':'0'),secret,now),null);
 assert.equal(a.decodeToken(token,secret,now+a.TTL+1),null);
 assert.throws(()=>a.validEvent({...body(),campaignId:id},secret,now));
});
test('event validates privacy fields, platform, boolean, timestamp and token',()=>{
 const e=a.validEvent(body(),secret,now);assert.equal(e.click,0);assert.equal(e.day,'2026-12-29');
 assert.equal(a.validEvent({...body(),clicked:true},secret,now).click,1);
 for(const [key,value] of Object.entries({id:'bad',platform:'bogus',clicked:'true',shownAt:now-86400000,token:'bad'}))
   assert.throws(()=>a.validEvent({...body(),[key]:value},secret,now),key);
 assert.throws(()=>a.validEvent({...body(),phone:'private'},secret,now));
});
test('delayed retry valid for seven days but wrong event window rejected',()=>{
 assert.equal(a.validEvent(body(),secret,now+86400000).day,'2026-12-29');
 assert.throws(()=>a.validEvent({...body(),shownAt:now+3600000},secret,now+3600000));
 assert.throws(()=>a.validEvent(body(),secret,now+a.TTL+1));
});
test('today and rolling period boundaries India time',()=>{
 const midnight=Date.parse('2026-12-29T18:30:00Z');
 assert.deepEqual(a.period('today',midnight),{start:'2026-12-30',end:'2026-12-30'});
 assert.deepEqual(a.period('7d',midnight),{start:'2026-12-24',end:'2026-12-30'});
 assert.deepEqual(a.period('all',midnight),{start:null,end:'2026-12-30'});
 assert.throws(()=>a.period('bad',now));
});
test('CTR = clicks/impressions with correct total, zero case and platforms',()=>{
 const result=a.summarize([{_id:'android',impressions:1000,clicks:50},{_id:'ios',impressions:200,clicks:16}]);
 assert.equal(result.impressions,1200);assert.equal(result.clicks,66);assert.equal(result.ctr,5.5);
 assert.equal(result.platforms.find(x=>x.platform==='android').ctr,5);
 assert.equal(a.summarize([]).ctr,0);
});
test('idempotent view/click out of order: one impression, at most one click, conflict rejected',async()=>{
 const docs=new Map();
 const model={async updateOne(filter,update,options){
   const old=docs.get(filter._id);
   if(old&&Object.keys(filter).every(k=>String(old[k])===String(filter[k]))){
     old.click=Math.max(old.click,update.$max.click);return {matchedCount:1};
   }
   if(!options.upsert)return {matchedCount:0};
   if(old){const error=Error('duplicate');error.code=11000;throw error;}
   docs.set(filter._id,{...update.$setOnInsert,click:update.$max.click});return {matchedCount:0,upsertedCount:1};
 }};
 const e=a.validEvent(body(),secret,now);
 assert.equal(await a.persistEvent(model,e),true);
 assert.equal(await a.persistEvent(model,e),true);
 assert.equal(await a.persistEvent(model,{...e,click:1}),true);
 assert.equal(await a.persistEvent(model,e),true);
 assert.equal(docs.size,1);assert.equal(docs.get(id).click,1);
 assert.equal(await a.persistEvent(model,{...e,platform:'ios'}),false);
 const e2={...e,id:'33333333-3333-4333-8333-333333333333',click:1};
 assert.equal(await a.persistEvent(model,e2),true);await a.persistEvent(model,{...e2,click:0});
 assert.equal(docs.get(e2.id).click,1);assert.equal(docs.size,2);
});

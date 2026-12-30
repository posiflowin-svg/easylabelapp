'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const v=require('../cloud-stage-v4/domain'),{engine}=require('../cloud-stage-v4/subscription'),{provider}=require('../cloud-stage-v4/provider');
const A='a'.repeat(24),B='b'.repeat(24),NOW=Date.UTC(2026,11,30,12);
const env={POSIBOOK_STAGE_V4:'1',POSIBOOK_STAGE_DB:'posibook_stage_private',POSIBOOK_STAGE_PHONES:'9876543210,9123456789',POSIBOOK_STAGE_EXPIRES_AT:new Date(NOW+86400000).toISOString(),POSIBOOK_STAGE_DATA_KEY:Buffer.alloc(32,6).toString('base64'),POSIBOOK_STAGE_RAZORPAY_KEY_ID:'rzp_test_123456789',POSIBOOK_STAGE_RAZORPAY_SECRET:'unit-test-secret-123'};
function harness(){
 const db=new Map(),links=new Map(),payments=new Map();
 let count=0,failCreate=false,now=NOW;
 const repo={
   async read(owner){return structuredClone(db.get(owner)||{version:0,pending:null,grants:[],validUntil:null,suspended:false});},
   async cas(owner,version,next){
     if((db.get(owner)?.version||0)!==version)return false;
     db.set(owner,structuredClone({...next,version:version+1}));return true;
   }
 };
 const pay={
   async create(pending){count++;
     const link={id:'plink_test'+count,reference_id:pending.ref,amount:599900,currency:'INR',accept_partial:false,status:'created',amount_paid:0,short_url:'https://rzp.io/i/test'+count,payments:null};
     links.set(link.id,link);
     if(failCreate)throw Error('lost response');return structuredClone(link);
   },
   async find(ref){return structuredClone([...links.values()].find(x=>x.reference_id===ref)||null);},
   async link(id){return structuredClone(links.get(id));},
   async payment(id){return structuredClone(payments.get(id));}
 };
 function complete(owner){
   const p=db.get(owner).pending;
   const link=[...links.values()].find(x=>x.reference_id===p.ref);
   const id='pay_test'+count;
   link.status='paid';link.amount_paid=599900;link.payments=[{payment_id:id}];
   payments.set(id,{id,amount:599900,currency:'INR',status:'captured',captured:true,amount_refunded:0,refund_status:null});
   return id;
 }
 return {engine:engine(repo,pay,()=>now),repo,links,payments,complete,count:()=>count,fail:()=>failCreate=true,time:t=>now=t};
}
test('stage fails closed for live keys, wrong database, expired config and unknown or unverified tester',()=>{
 const cfg=v.config(env,NOW);
 assert(cfg);assert.equal(v.config({},NOW),null);
 assert.equal(v.config({...env,POSIBOOK_STAGE_RAZORPAY_KEY_ID:'rzp_live_123456'},NOW),null);
 assert.equal(v.config({...env,POSIBOOK_STAGE_DB:'production'},NOW),null);
 assert.equal(v.config({...env,POSIBOOK_STAGE_DATA_KEY:'abc'},NOW),null);
 assert.equal(v.config(env,NOW+86400000),null);
 const p={id:A,phone:'9876543210',mobileVerified:true};
 assert.equal(v.assertStage(cfg,cfg.db,p),A);
 assert.throws(()=>v.assertStage(cfg,'production',p));
 assert.throws(()=>v.assertStage(cfg,cfg.db,{...p,phone:'9988776655'}));
 assert.throws(()=>v.assertStage(cfg,cfg.db,{...p,mobileVerified:false}));
});
test('safe checkout URLs and exact payment-link binding',()=>{
 assert(v.safeLink('https://rzp.io/i/test'));
 for(const u of ['http://rzp.io/i/test','https://rzp.io.evil.test/i/x','https://attacker@rzp.io/i/x','https://rzp.io:345/i/x','https://example.org'])assert(!v.safeLink(u));
 const pending={ref:'pbk_'+'a'.repeat(32),linkId:'plink_test1'};
 const link={id:pending.linkId,reference_id:pending.ref,amount:599900,currency:'INR',accept_partial:false,status:'paid',amount_paid:599900,payments:[{payment_id:'pay_test1'}]};
 const payment={id:'pay_test1',amount:599900,currency:'INR',status:'captured',captured:true,amount_refunded:0};
 assert.equal(v.paidGrant(pending,link,payment).paymentId,payment.id);
 for(const wrong of [{...link,amount_paid:1},{...link,reference_id:'pbk_'+'b'.repeat(32)},{...link,id:'plink_other'},{...link,payments:[{payment_id:'pay_other'}]},{...link,accept_partial:true}])assert.throws(()=>v.paidGrant(pending,wrong,payment));
 for(const wrong of [{...payment,amount:1},{...payment,amount_refunded:1},{...payment,status:'authorized'},{...payment,captured:false},{...payment,currency:'USD'}])assert.throws(()=>v.paidGrant(pending,link,wrong));
});
test('owner isolation; no entitlement before capture, exactly one annual grant',async()=>{
 const h=harness(),e=h.engine;
 assert.equal((await e.status(A)).active,false);await assert.rejects(e.active(A));
 assert.equal((await e.create(A)).checkoutPending,true);
 assert.equal((await e.create(A)).active,false);assert.equal(h.count(),1);
 h.complete(A);
 const a=await e.status(A);assert.equal(a.active,true);assert.equal(a.validUntil,'2027-12-30T12:00:00.000Z');
 assert.equal((await e.status(A)).validUntil,a.validUntil);assert.equal((await h.repo.read(A)).grants.length,1);
 assert.equal((await e.status(B)).active,false);await assert.rejects(e.active(B));
});
test('concurrent reservation creates at most one link',async()=>{
 const h=harness();await Promise.allSettled([h.engine.create(A),h.engine.create(A)]);
 assert.equal(h.count(),1);assert.equal((await h.repo.read(A)).pending.ref.length,36);
});
test('lost response reconciled by reference without duplicate create',async()=>{
 const h=harness();h.fail();await assert.rejects(h.engine.create(A));
 const retry=await h.engine.create(A);
 assert.equal(retry.checkoutPending,true);assert(retry.checkoutUrl);assert.equal(h.count(),1);
 h.complete(A);assert.equal((await h.engine.status(A)).active,true);
});
test('early renewal extends once, expiry denies sync without removing grants',async()=>{
 const h=harness();await h.engine.create(A);h.complete(A);await h.engine.status(A);
 h.time(NOW+10*86400000);await h.engine.create(A);h.complete(A);
 assert.equal((await h.engine.status(A)).validUntil,'2028-12-30T12:00:00.000Z');
 h.time(Date.UTC(2028,11,30,12));await assert.rejects(h.engine.active(A));
 assert.equal((await h.repo.read(A)).grants.length,2);
});
test('refund suspends access, no automatic reactivation',async()=>{
 const h=harness();await h.engine.create(A);const id=h.complete(A);await h.engine.status(A);
 h.payments.get(id).amount_refunded=1;
 assert.equal((await h.engine.status(A)).suspended,true);await assert.rejects(h.engine.active(A));
 h.payments.get(id).amount_refunded=0;
 assert.equal((await h.engine.status(A)).active,false);await assert.rejects(h.engine.create(A));
});
test('provider uses fixed amount, test key and rejects redirects',async()=>{
 const cfg=v.config(env,NOW);let seen;
 const p=provider(cfg,async(url,options)=>{seen={url,options};return {ok:true,text:async()=>JSON.stringify({id:'plink_test1'})};});
 await p.create({ref:'pbk_'+'c'.repeat(32)});
 assert.equal(seen.url,'https://api.razorpay.com/v1/payment_links');assert.equal(seen.options.redirect,'error');
 const body=JSON.parse(seen.options.body);assert.equal(body.amount,599900);assert.equal(body.currency,'INR');assert.equal(body.accept_partial,false);
 assert.deepEqual(body.notify,{sms:false,email:false});assert.throws(()=>provider({...cfg,id:'rzp_live_ABC123'}));
});
test('separate server excludes production entrypoint and ungated older cloud mounts',()=>{
 const fs=require('node:fs'),path=require('node:path');
 const s=fs.readFileSync(path.join(__dirname,'../cloud-stage-v4/server.js'),'utf8');
 assert(s.includes("'/api/cloud-premium/v4'"));assert(s.includes('dbName:cfg.db'));
 assert(!s.includes("'/api/cloud-premium/v3'"));assert(!s.includes('notificationScheduler'));
 const r=fs.readFileSync(path.join(__dirname,'../cloud-stage-v4/router.js'),'utf8');
 assert(r.indexOf('req.subscription.active(req.owner)')<r.indexOf("router.get('/workspace'"));
 assert(r.includes('await account.authenticate(token)'));
});

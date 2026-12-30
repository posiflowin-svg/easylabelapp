'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const d=require('../cloud-premium/domain');
const p=require('../cloud-premium/payment-domain');
const A='a'.repeat(24), B='b'.repeat(24), device='d'.repeat(32);
const key=Buffer.alloc(32,7);
const now=Date.UTC(2026,11,30);
const env={POSIBOOK_CLOUD_PILOT:'1',POSIBOOK_CLOUD_PILOT_ACCOUNT_IDS:A,POSIBOOK_CLOUD_PILOT_EXPIRES_AT:new Date(now+86400000).toISOString(),POSIBOOK_CLOUD_PILOT_KEY:key.toString('base64')};
function testMarker(overrides={}){
  return {operationId:'1'.repeat(32),kind:'label',recordId:'2'.repeat(32),baseRevision:0,action:'put',
    value:{pilotOnly:true,message:'PosiBook Cloud test',createdAt:'2026-12-30T10:00:00.000Z'},...overrides};
}
function rejected(fn,code){assert.throws(fn,e=>e.status===code);}
test('pilot defaults OFF, is time limited, and cannot expose checkout or real sync',()=>{
  assert.equal(d.pilotConfig({},now),null);
  assert.equal(d.pilotConfig({...env,POSIBOOK_CLOUD_PILOT_KEY:'bad'},now),null);
  assert.equal(d.pilotConfig({...env,POSIBOOK_CLOUD_PILOT_EXPIRES_AT:new Date(now+31*86400000).toISOString()},now),null);
  assert.equal(d.pilotConfig(env,now+2*86400000),null);
  const cfg=d.pilotConfig(env,now);assert.ok(cfg);
  assert.equal(d.statusFor(A,cfg).pilotAvailable,true);
  assert.equal(d.statusFor(B,cfg).pilotAvailable,false);
  assert.equal(d.statusFor(A,cfg).purchaseAvailable,false);
  assert.equal(d.statusFor(A,cfg).liveSyncAvailable,false);
  assert.equal(d.statusFor(A,cfg).backupAvailable,false);
  assert.equal(d.statusFor(A,cfg).pricePaise,599900);
  rejected(()=>d.assertPilot(B,cfg),403);
});
test('OTP verified owner required; client-supplied account and unexpected fields denied',()=>{
  assert.equal(d.account({id:A,mobileVerified:true}),A);
  rejected(()=>d.account({id:A,mobileVerified:false}),401);
  rejected(()=>d.account({id:'local_abc',mobileVerified:true}),401);
  rejected(()=>d.mutation({...testMarker(),owner:B}),400);
  rejected(()=>d.mutation(testMarker({recordId:{$ne:null}})),400);
  rejected(()=>d.mutation(testMarker({baseRevision:'0'})),400);
  rejected(()=>d.mutation(testMarker({operationId:'bad'})),400);
});
test('synthetic-only pilot, no actual data, secrets, oversized or unsafe fields',()=>{
  assert.equal(d.pilotMutation(testMarker()).kind,'label');
  rejected(()=>d.pilotMutation(testMarker({value:{name:'Actual label',password:'secret'}})),400);
  rejected(()=>d.pilotMutation(testMarker({value:{...testMarker().value,customer:'Actual customer'}})),400);
  rejected(()=>d.pilotMutation(testMarker({kind:'customer'})),400);
  rejected(()=>d.pilotMutation(testMarker({value:{...testMarker().value,message:'Private bill'}})),400);
  rejected(()=>d.mutation(testMarker({value:{x:'x'.repeat(d.MAX_RECORD)}})),413);
  rejected(()=>d.mutation(testMarker({value:JSON.parse('{"__proto__":{"x":1}}')})),400);
  rejected(()=>d.mutation(testMarker({value:{refreshToken:'secret'}})),400);
});
test('revision checks, tombstones and immutable transaction rules',()=>{
  const op=d.mutation(testMarker());
  assert.equal(d.nextRevision(op,null),1);
  rejected(()=>d.nextRevision(op,{revision:1}),409);
  assert.equal(d.nextRevision(d.mutation(testMarker({baseRevision:1})),{revision:1}),2);
  const del=d.mutation({...testMarker(),action:'delete',value:undefined,baseRevision:1});
  assert.equal(d.nextRevision(del,{revision:1}),2);
  rejected(()=>d.nextRevision(del,null),409);
  const sale=d.mutation(testMarker({kind:'sale'}));
  rejected(()=>d.nextRevision(sale,{revision:1}),409);
  rejected(()=>d.mutation(testMarker({kind:'sale',baseRevision:1})),409);
});
test('deterministic retry fingerprint, quotas and strict pagination',()=>{
  const x=testMarker(), y={...x,value:{createdAt:x.value.createdAt,message:x.value.message,pilotOnly:true}};
  assert.equal(d.mutation(x).requestHash,d.mutation(y).requestHash);
  assert.notEqual(d.mutation(x).requestHash,d.mutation({...x,baseRevision:1}).requestHash);
  assert.doesNotThrow(()=>d.assertQuota({historyBytes:0,sequence:0},100));
  rejected(()=>d.assertQuota({historyBytes:d.MAX_HISTORY,sequence:1},1),507);
  rejected(()=>d.assertQuota({historyBytes:0,sequence:d.MAX_EVENTS},1),507);
  rejected(()=>d.queryInt('1.5',0,10),400);
  rejected(()=>d.queryInt('100',0,10),400);
  assert.equal(d.queryInt('9',0,10),9);
});
test('encryption authenticated against owner, sequence, revision and tampering',()=>{
  const op=d.mutation(testMarker()), meta={owner:A,kind:op.kind,recordId:op.recordId,revision:1,sequence:1,action:'put'};
  const boxed=d.encrypt(key,meta,op.bytes);
  assert.deepEqual(d.decrypt(key,meta,boxed),testMarker().value);
  const again=d.encrypt(key,meta,op.bytes);
  assert.notDeepEqual(boxed.iv,again.iv);
  for(const tampered of [{...meta,owner:B},{...meta,sequence:2},{...meta,revision:2},{...meta,recordId:'different'}]){
    assert.throws(()=>d.decrypt(key,tampered,boxed));
  }
  const bad=Buffer.from(boxed.ciphertext);bad[0]^=1;
  assert.throws(()=>d.decrypt(key,meta,{...boxed,ciphertext:bad}));
  assert.throws(()=>d.decrypt(Buffer.alloc(32,8),meta,boxed));
});
test('device IDs and secrets validated, hashes cannot be compared as raw secrets',()=>{
  const secret='e'.repeat(64);
  const creds=d.deviceCredentials(device,secret);
  assert.equal(creds.id,device);
  assert.notEqual(creds.secretHash,secret);
  assert.equal(d.safeEq(creds.secretHash,d.deviceCredentials(device,secret).secretHash),true);
  assert.equal(d.safeEq('abc','å'),false);
  rejected(()=>d.deviceCredentials(device,'weak'),400);
  rejected(()=>d.deviceName(''),400);
  assert.equal(d.MAX_DEVICES,5);
});
test('Razorpay checkout and raw webhook verification reject forged input',()=>{
  const secret='test_only_secret_123456';
  const mac=data=>crypto.createHmac('sha256',secret).update(data).digest('hex');
  const signature=mac('order_abc|pay_def');
  assert.equal(p.verifyCheckout(secret,'order_abc','pay_def',signature),true);
  assert.equal(p.verifyCheckout(secret,'order_other','pay_def',signature),false);
  assert.equal(p.verifyCheckout(secret,'order_abc','pay_def','0'.repeat(64)),false);
  const raw=Buffer.from('{ "event": "payment.captured" }');
  assert.equal(p.verifyWebhook(secret,raw,mac(raw)),true);
  assert.equal(p.verifyWebhook(secret,Buffer.from(JSON.stringify(JSON.parse(raw))),mac(raw)),false);
});
test('payment ownership, amount, currency, capture and refund checks',()=>{
  const internal={owner:A,provider:'razorpay',providerOrderId:'order_abc',amount:599900,currency:'INR'};
  const order={id:'order_abc',amount:599900,amount_paid:599900,currency:'INR',status:'paid'};
  const payment={id:'pay_def',order_id:'order_abc',amount:599900,currency:'INR',status:'captured',amount_refunded:0};
  assert.equal(p.verifiedPayment(A,internal,order,payment).owner,A);
  rejected(()=>p.verifiedPayment(B,internal,order,payment),409);
  rejected(()=>p.verifiedPayment(A,internal,{...order,amount_paid:1},payment),409);
  rejected(()=>p.verifiedPayment(A,internal,order,{...payment,amount:1}),409);
  rejected(()=>p.verifiedPayment(A,internal,order,{...payment,amount_refunded:1}),409);
  rejected(()=>p.verifiedPayment(A,internal,order,{...payment,status:'authorized'}),409);
});
test('one calendar year, early renewal and leap year',()=>{
  assert.equal(p.annualExpiry(null,'2026-12-30T08:00:00Z').toISOString(),'2027-12-30T08:00:00.000Z');
  assert.equal(p.annualExpiry('2027-01-10T08:00:00Z','2026-12-30T08:00:00Z').toISOString(),'2028-01-10T08:00:00.000Z');
  assert.equal(p.annualExpiry(null,'2028-02-29T08:00:00Z').toISOString(),'2029-02-28T08:00:00.000Z');
});
test('router exposes no charge, activation, import or customer backup routes',()=>{
  const fs=require('node:fs'),path=require('node:path');
  const src=fs.readFileSync(path.join(__dirname,'../cloud-premium/router.js'),'utf8');
  assert.ok(src.includes('account.authenticate(token)'));
  assert.ok(src.includes('d.assertPilot(req.owner,req.cloudConfig)'));
  assert.ok(src.includes('d.pilotMutation(req.body)'));
  assert.ok(!/router\.(?:post|put)\(['"][^'"]*(?:checkout|payment|activate|restore|import)/i.test(src));
});

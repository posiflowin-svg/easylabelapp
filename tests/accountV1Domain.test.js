'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const d=require('../account-v1/domain'),provider=require('../account-v1/provider');
test('normalizes valid legacy Indian mobile formats',()=>{
  for(const p of ['9876543210','919876543210','+91 98765-43210','09876543210','(98765) 43210']) assert.equal(d.phoneNumber(p),'9876543210');
  for(const p of ['','12345','5876543210','+19876543210','a9876543210','98765432109'])assert.throws(()=>d.phoneNumber(p),{status:400});
});
test('matches historical phone formats without matching a different or longer number',()=>{
  const p=d.legacyPhonePattern('9876543210');
  for(const v of ['9876543210','+91 98765-43210','919876543210','09876543210','(98765) 43210'])assert.ok(p.test(v));
  for(const v of ['9876543211','9198765432100','9876543210foo','19876543210','abc9876543210'])assert.ok(!p.test(v));
});
test('OTP digest bound to both challenge and code; tokens are unpredictable format',()=>{
  const key='x'.repeat(48),id=d.randomToken(),other=d.randomToken();
  assert.ok(d.validToken(id)&&d.validToken(other)&&id!==other);
  const h=d.digest(id,'123456',key);
  assert.ok(d.equal(h,d.digest(id,'123456',key)));
  assert.ok(!d.equal(h,d.digest(other,'123456',key)));
  assert.ok(!d.equal(h,d.digest(id,'654321',key)));
  for(let i=0;i<100;i++)assert.match(d.otp(),/^[1-9]\d{5}$/);
});
test('new account name validation and safe public profile',()=>{
  assert.equal(d.nameValue('  Mitesh   Chaurasia '),'Mitesh Chaurasia');
  assert.equal(d.nameValue('मितेश'),'मितेश');
  for(const x of ['', 'A','x'.repeat(101),{},null])assert.throws(()=>d.nameValue(x),{status:400});
  assert.deepEqual(d.profile({_id:'123',name:'Test',phone:'919876543210',password:'secret',email:'test@example.com'}),
   {id:'123',name:'Test',phone:'9876543210',email:'test@example.com',mobileVerified:true});
});
test('MSG91 send uses 6-digit custom OTP and server auth; provider error fails closed',async()=>{
  const previous=global.fetch;
  process.env.ACCOUNT_MSG91_AUTHKEY='fake-test-key';process.env.ACCOUNT_MSG91_OTP_TEMPLATE_ID='fake-test-template';
  try{
    global.fetch=async(url,init)=>{
      assert.equal(url.origin,'https://control.msg91.com');assert.equal(url.pathname,'/api/v5/otp');
      assert.equal(url.searchParams.get('mobile'),'919876543210');assert.equal(url.searchParams.get('otp'),'456789');
      assert.equal(url.searchParams.get('otp_expiry'),'5');assert.equal(init.headers.authkey,'fake-test-key');
      return {ok:true,json:async()=>({type:'success',request_id:'mock'})};
    };
    await provider.sendOtp('9876543210','456789');
    global.fetch=async()=>({ok:true,json:async()=>({type:'error'})});
    await assert.rejects(provider.sendOtp('9876543210','456789'),{status:503});
    global.fetch=async()=>{throw Error('network down');};
    await assert.rejects(provider.sendOtp('9876543210','456789'),{status:503});
  }finally{global.fetch=previous;delete process.env.ACCOUNT_MSG91_AUTHKEY;delete process.env.ACCOUNT_MSG91_OTP_TEMPLATE_ID;}
});

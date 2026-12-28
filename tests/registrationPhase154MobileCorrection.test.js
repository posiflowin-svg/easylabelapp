'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {registrationInput,provisionalMobileDecision,verifiedMobileDecision,storedMobileRevision}=require('../account-v1/registration-domain');
const sample={registrationKey:'a'.repeat(64),name:'Test Customer',phone:'9000000001',countryIso:'IN',dialCode:'91'};
const data=(overrides={})=>registrationInput({...sample,...overrides});
test('legacy registration keys default to revision zero and preserve identity',()=>{
  const old=data(),next=data({phone:'9000000002',mobileRevision:1});
  assert.equal(old.id,next.id);assert.equal(old.mobileRevision,0);
  assert.equal(storedMobileRevision({phone:old.phone}),0);
  assert.equal(provisionalMobileDecision({...old,mobileVerified:false},next),'update');
});
test('pending number cannot change without a newer revision',()=>{
  assert.throws(()=>provisionalMobileDecision({...data(),mobileVerified:false},data({phone:'9000000002'})),{status:409});
});
test('late requests are ignored, and offline corrections can skip revisions',()=>{
  const current={...data({phone:'9000000002',mobileRevision:2}),mobileVerified:false};
  assert.equal(provisionalMobileDecision(current,data()),'ignore');
  assert.equal(provisionalMobileDecision(current,data({phone:'9000000003',mobileRevision:4})),'update');
});
test('country cannot change and verified row cannot be rewritten',()=>{
  const old={...data(),mobileVerified:false};
  assert.throws(()=>provisionalMobileDecision(old,data({countryIso:'US',dialCode:'1',phone:'2025550123',mobileRevision:1})),{status:409});
  assert.throws(()=>provisionalMobileDecision({...old,mobileVerified:true},data({phone:'9000000002',mobileRevision:1})),{status:409});
  assert.throws(()=>provisionalMobileDecision({...old,linkedUserId:'existing'},data({phone:'9000000002',mobileRevision:1})),{status:409});
  assert.equal(provisionalMobileDecision({...old,mobileVerified:true},data()),'ignore');
});
test('correct OTP can finish correction even before provisional sync',()=>{
  const old={...data(),mobileVerified:false},next=data({phone:'9000000002',mobileRevision:1});
  assert.doesNotThrow(()=>verifiedMobileDecision(old,next,next.phone,'user'));
  assert.throws(()=>verifiedMobileDecision(old,next,old.phone,'user'),{status:403});
});
test('stale OTP and verified account takeover rejected',()=>{
  const corrected={...data({phone:'9000000002',mobileRevision:1}),mobileVerified:false};
  assert.throws(()=>verifiedMobileDecision(corrected,data(),sample.phone,'user'),{status:409});
  assert.throws(()=>verifiedMobileDecision({...corrected,mobileVerified:true,linkedUserId:'one'},data({phone:'9000000002',mobileRevision:1}),'9000000002','two'),{status:403});
  assert.throws(()=>verifiedMobileDecision({...corrected,mobileVerified:true,linkedUserId:'one'},data({phone:'9000000003',mobileRevision:2}),'9000000003','one'),{status:403});
});
test('reject invalid revision and ignore unrelated protected fields',()=>{
  for(const v of [-1,1.2,'1',1e10,null])assert.throws(()=>data({mobileRevision:v}),{status:400});
  assert.equal(data({mobileVerified:true,linkedUserId:'bad'}).mobileVerified,undefined);
});

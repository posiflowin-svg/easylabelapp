'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {registrationInput,businessInput}=require('../account-v1/registration-domain');
const sample={registrationKey:'a'.repeat(64),name:' Test User ',phone:'9876543210',countryIso:'IN',dialCode:'91'};
test('Indian pending record validates without OTP secret',()=>{const x=registrationInput(sample);assert.equal(x.name,'Test User');assert.notEqual(x.id,sample.registrationKey);assert.equal(x.phone,'9876543210');assert.equal(x.mobileVerified,undefined);});
test('other countries accepted without authentication',()=>assert.equal(registrationInput({...sample,countryIso:'US',dialCode:'1',phone:'2025550123'}).dialCode,'1'));
test('invalid country, phone and token rejected',()=>{for(const x of [{countryIso:'US'},{dialCode:'1'},{phone:'123'},{registrationKey:'x'}])assert.throws(()=>registrationInput({...sample,...x}));});
test('uses catalogue taxonomy and rejects mismatched subcategory',()=>{const t=require('../account-v1/business-taxonomy.json');const c=Object.keys(t)[0],s=t[c][0];assert.deepEqual(businessInput({businessCategory:c,businessSubcategory:s}),{businessCategory:c,businessSubcategory:s});assert.throws(()=>businessInput({businessCategory:c,businessSubcategory:'fake'}));});
test('client cannot set verification state or protected account ID',()=>{const r=registrationInput({...sample,mobileVerified:true,linkedUserId:'fake'});assert.equal(r.mobileVerified,undefined);assert.equal(r.linkedUserId,undefined);});

'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const {businessInput, registrationInput} = require('../account-v1/registration-domain');
const taxonomy=require('../account-v1/business-taxonomy.json');
const base={registrationKey:'a'.repeat(64),name:'Test Customer',phone:'9876543210',countryIso:'IN',dialCode:'91'};
test('Other/General is a valid preference for deferred and verified registration',()=>{
  const fields={businessCategory:'Other',businessSubcategory:'General'};
  assert.deepEqual(businessInput(fields),fields);
  assert.deepEqual({...fields},Object.fromEntries(Object.entries(registrationInput({...base,...fields})).filter(([k])=>k.startsWith('business'))));
});
test('Other cannot be used with another speciality; General belongs only to Other',()=>{
  assert.throws(()=>businessInput({businessCategory:'Other',businessSubcategory:'Restaurant'}));
  assert.throws(()=>businessInput({businessCategory:'Food & Beverage',businessSubcategory:'General'}));
});
test('all previous catalogue choices remain valid',()=>{
  for(const [category,subs] of Object.entries(taxonomy)){
    for(const sub of subs)assert.deepEqual(businessInput({businessCategory:category,businessSubcategory:sub}),{businessCategory:category,businessSubcategory:sub});
  }
});

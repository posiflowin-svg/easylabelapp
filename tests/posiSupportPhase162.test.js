'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {catalogue,byId,selectCandidates,validateAnswer,prompt}=require('../posi-support/domain');
test('260 additional Quick Billing topics use actual allowlisted control selectors',()=>{
  const added=catalogue.filter(a=>a.id.startsWith('qb-'));
  assert.equal(added.length,260);
  assert.equal(catalogue.filter(a=>!a.id.startsWith('pc-')).length,549);
  assert.equal(new Set(catalogue.map(a=>a.id)).size,catalogue.length);
  assert.equal(new Set(added.map(a=>a.section)).size,21);
  assert.ok(added.every(a=>a.destination==='billing'&&a.category==='Quick Billing'&&a.steps.some(s=>s.targets.length)));
  assert.ok(added.every(a=>a.steps.every(s=>s.targets.every(t=>/^(text|tooltip|field|prefix|key):.+/.test(t)))));
});
test('popular billing queries and Bluetooth intent are routed to actual lessons',()=>{
  for(const [q,id] of Object.entries({
    'Bluetooth printer connection':'printer-connect',
    'connect printer':'printer-connect',
    'split payment':'qb-split-pay',
    'receipt logo':'qb-receipt-logo',
    'day closing':'qb-shift-close',
    'barcode studio export excel':'qb-barcode-excel',
    'how to check stock':'qb-stock-search',
    'GST report':'qb-gst-period',
    'how to add variants':'billing-variants',
    'purchase invoice':'qb-purchase-new',
    'udhar bill':'qb-credit-sale',
    'खर्च जोड़ना':'qb-expense-record',
  }))assert.equal(selectCandidates(q)[0]?.id,id,q);
});
test('billing receipt guide anchors its exact manage card instead of random Manage',()=>{
  const a=byId.get('qb-receipt-logo');
  assert.ok(a.steps.some(s=>s.targets.includes('key:posi-printer-Billing receipt settings')));
  assert.ok(a.steps.some(s=>s.targets.includes('text:Upload logo')));
});
test('AI classification cannot inject device status, actions or target locations',()=>{
  const a=byId.get('qb-split-pay');
  const result=validateAnswer({id:a.id,title:a.title,steps:a.steps.map(s=>s.text),deviceStatus:'off',targets:['text:Delete'],destination:'home'});
  assert.equal(result.id,a.id);
  for(const key of ['deviceStatus','targets','destination'])assert.ok(!(key in result));
  const p=prompt('receipt logo',null,'en');
  assert.ok(p.includes('Never claim device Bluetooth status'));
  assert.ok(!p.includes('"targets":'));
  assert.ok(!p.includes('"destination":'));
});

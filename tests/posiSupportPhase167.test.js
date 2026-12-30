'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const d=require('../posi-support/domain');
const intents=require('../posi-support/connection_intents_phase167.json');
test('50 distinct printer lessons (25 each); 599 total',()=>{
  const topics=d.catalogue.filter(t=>t.id.startsWith('pc-'));
  assert.equal(topics.length,50);
  assert.equal(topics.filter(t=>t.id.startsWith('pc-usb-')).length,25);
  assert.equal(topics.filter(t=>t.id.startsWith('pc-bluetooth-')).length,25);
  assert.equal(d.catalogue.length,599);
  assert.equal(new Set(d.catalogue.map(t=>t.id)).size,d.catalogue.length);
  assert.ok(topics.every(t=>t.destination==='printer'&&t.steps.length>=3&&t.steps.every(s=>s.text&&s.targets.every(x=>/^(text|tooltip):.+$/.test(x)))));
  assert.ok(intents.rules.every(r=>d.byId.has(r.id)));
  for(const [q,id] of Object.entries(intents.exact))assert.equal(d.priorityId(q),id,q);
});
test('transport, model, symptoms, multilingual and existing intents',()=>{
  for(const [q,id] of Object.entries({
    'Connect printer via USB':'pc-usb-connect',
    'connect PSF-20 via USB':'pc-usb-connect',
    'connect KP307 via USB':'pc-usb-receipt',
    'USB setup in iPhone':'pc-usb-ios',
    'USB printer not showing':'pc-usb-not-detected',
    'USB se printer kaise connect kare':'pc-usb-connect',
    'USB થી પ્રિન્ટર કેવી રીતે જોડવું':'pc-usb-connect',
    'यूएसबी से प्रिंटर कनेक्ट कैसे करें':'pc-usb-connect',
    'bluetooth printer not showing':'pc-bluetooth-not-found',
    'bluetooth is off':'pc-bluetooth-off',
    'Bluetooth printer already paired but not connected':'pc-bluetooth-paired-not-connected',
    'switch from USB to Bluetooth printer':'pc-bluetooth-switch',
    'connect a bluetooth receipt printer':'pc-bluetooth-receipt',
    'blank print on bluetooth':'blank-label',
    'USB printer skips labels':'skip-label',
    'Bluetooth printer connection':'printer-connect',
    'connect printer':'printer-connect',
    'receipt logo':'qb-receipt-logo',
  }))assert.equal(d.selectCandidates(q)[0]?.id,id,q);
});
test('remote only translates existing topic, cannot inject status, selectors or routing',()=>{
  const a=d.byId.get('pc-usb-connect');
  const result=d.validateAnswer({id:a.id,title:a.title,steps:a.steps.map(s=>s.text),targets:['text:Delete'],destination:'billing',status:'connected',language:'en'});
  assert.deepEqual(Object.keys(result).sort(),['id','language','steps','title']);
  assert.deepEqual(d.validateAnswer({id:a.id,title:'Wrong',steps:['wrong']}),{id:a.id});
  assert.deepEqual(d.validateAnswer({id:'pc-fake'}),{id:null});
  assert.ok(d.prompt('usb kaise connect kare',a.id,'hi-Latn').includes(a.id));
});

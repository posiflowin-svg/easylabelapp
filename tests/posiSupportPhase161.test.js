'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {catalogue,byId,knownDestinations,priorityId,selectCandidates,prompt,translationPrompt,validateAnswer,validateQuestion,approvedLanguage}=require('../posi-support/domain');
test('expanded catalogue has 100+ additional distinct live guides',()=>{
  assert.ok(catalogue.length>=244);
  assert.equal(byId.size,catalogue.length);
  // New topics were appended, preserving existing IDs for older clients.
  assert.ok(catalogue.slice(144).length>=100);
  assert.ok(catalogue.slice(144).every(a=>a.steps.some(s=>s.targets.length>0)));
  assert.ok(catalogue.every(a=>knownDestinations.has(a.destination)&&a.steps.every(s=>s.targets.every(t=>/^(text|key|tooltip|field|prefix):.+/.test(t)))));
});
test('regional language guide uses Font style and Add Regional Language, never the old direct keyboard shortcut',()=>{
  for(const id of ['regional','hindi','gujarati','marathi','tamil','telugu','bengali','urdu','arabic','punjabi','kannada','malayalam','odia']){
    const a=byId.get(id);
    assert.equal(a.destination,'editor');
    assert.ok(a.steps[1].targets.includes('key:posi-font-style'),id);
    assert.ok(a.steps[2].targets.includes('text:Add Regional Language'),id);
    assert.ok(a.steps.every(s=>!s.targets.includes('key:paragraph-regional-keyboard')),id);
  }
});
test('blank and skip print requests start at real Size and stay in Label Designer',()=>{
  for(const [q,id] of [['printer is printing blank paper','blank-label'],['blank printing','blank-label'],['blank print ho raha hai','blank-label'],['खाली प्रिंट','blank-label'],['printer skips labels','skip-label'],['label skip kar raha hai','skip-label'],['લેબલ છોડે છે','skip-label']]){
    assert.equal(priorityId(q),id,q);
    const a=selectCandidates(q)[0];
    assert.equal(a.id,id,q);
    assert.equal(a.destination,'editor');
    assert.ok(a.steps[0].targets.includes('text:Size'));
    assert.ok(a.steps.some(s=>s.targets.includes('text:Print')));
  }
});
test('new catalogue retains original core recognition and prioritizes specific language',()=>{
  for(const [q,id] of Object.entries({
    'bold letter':'bold','increase font size':'font-larger','add circle':'circle',
    'add triangle':'triangle','print from excel':'excel-print','multiple languages':'regional',
    'बोल्ड':'bold','ગુજરાતી પ્રિન્ટ':'gujarati','hindi me label kaise banaye':'hindi',
    'मुझे हिंदी में लेबल कैसे बनाना है':'hindi','ગુજરાતી માં લેબલ કેવી રીતે બનાવવું':'gujarati',
    'garbage print':'garbage-print','excel mrp prefix':'excel-prefix','zoom minus':'zoom-out-canvas'
  }))assert.equal(selectCandidates(q)[0].id,id,q);
});
test('wrong hint cannot remove other topics and prompt never exposes live selectors',()=>{
  const p=prompt('label skip','bold','hi-Latn');
  assert.ok(p.includes('topicIndex')&&p.includes('"id":"skip-label"'));
  assert.ok(p.includes('Roman Hindi/Hinglish'));
  assert.ok(!p.includes('"targets":')&&!p.includes('"destination":'));
  assert.ok(selectCandidates('label skip','bold').some(a=>a.id==='skip-label'));
  assert.ok(selectCandidates('label skip','bold').length<=6);
});
test('approved translation step counts, language tags, privacy and lesson-only prompt',()=>{
  const a=byId.get('skip-label');
  const result=validateAnswer({id:a.id,language:'hi-Latn',title:'Label skip',steps:a.steps.map(s=>s.text),destination:'delete'});
  assert.equal(result.language,'hi-Latn');
  assert.equal(result.id,a.id);
  assert.ok(!('destination' in result));
  assert.deepEqual(validateAnswer({id:'skip-label',steps:['wrong count']}),{id:'skip-label'});
  assert.equal(approvedLanguage('ar'),'ar');
  assert.equal(approvedLanguage('hi-Latn'),'hi-Latn');
  assert.equal(approvedLanguage('https://wrong'),null);
  const t=translationPrompt('skip label kaise theek kare','skip-label','hi-Latn');
  assert.ok(t.includes('"lesson"')&&t.includes('"id":"skip-label"')&&!t.includes('"topicIndex"'));
  assert.equal(translationPrompt('x','unknown'),null);
  assert.equal(validateQuestion('मोबाइल ९८७६५४३२१०'),null);
  assert.equal(validateQuestion('OTP १२३४५६'),null);
});

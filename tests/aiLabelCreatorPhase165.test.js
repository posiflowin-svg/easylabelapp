'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const d=require('../ai-label-creator/domain');
const engine=require('../ai-label-creator/premium-engine');
const layout=require('../ai-label-creator/premium-layout');
const input=(extra={})=>d.validate({requestId:'a'.repeat(32),widthMm:50,heightMm:25,style:'premium',language:'auto',
 prompt:'Clothing shop Urban Attire, MRP ₹999, Size L, SKU ABC123. Add shirt icon and barcode ABC123.',...extra});
const concepts=[
 {layout:'signature',emphasis:'title',accent:'rule',alignment:'left',artPosition:'left',order:[1,2,0,3]},
 {layout:'editorial',emphasis:'price',accent:'none',alignment:'center',artPosition:'right',order:[0,2,1,3]},
 {layout:'badge',emphasis:'balanced',accent:'frame',alignment:'center',artPosition:'top',order:[0,1,2,3]}];
const raw={titleLabel:'Product name',titleValue:'Urban Attire',fields:[
 {label:'MRP',value:'₹999',kind:'price'},{label:'Size',value:'L',kind:'text'},
 {label:'SKU',value:'ABC123',kind:'text'},{label:'Barcode',value:'ABC123',kind:'barcode'}],
 icon:'shirt',hierarchy:'price',artwork:[],concepts};
test('AI-directed compositions use native elements; exact dimensions and no collisions on 126 stock/style combinations',()=>{
 for(const w of [15,20,38,50,75,100,300])for(const h of [8,12,25,50,150,300])for(const style of ['premium','minimal','creative']){
  const req=input({widthMm:w,heightMm:h,style});
  const result=engine.design(raw,req);
  assert.equal(result.version,1);assert.equal(result.designs.length,3);
  assert.equal(new Set(result.designs.map(v=>JSON.stringify(v.items))).size,3,JSON.stringify({w,h,style}));
  for(const design of result.designs){
   assert.equal(design.widthMm,w);assert.equal(design.heightMm,h);
   assert.ok(layout.check(design.items,w,h),JSON.stringify({w,h,style,design}));
   assert.ok(design.items.every(x=>x.locked===false&&['Text','Rectangle','Icon','Line','Barcode','QR'].includes(x.type)));
   assert.ok(design.items.some(x=>x.fieldId==='title'&&x.value==='Urban Attire'));
  }
 }
});
test('different compositions, visual hierarchy, stock illustration and native fields on typical MRP label',()=>{
 const r=engine.design(raw,input());
 assert.equal(r.designs[0].name,'Signature');
 assert.ok(r.designs[0].items.some(x=>x.type==='Icon'&&x.art==='shirt'));
 assert.ok(r.designs[1].items.some(x=>x.fieldId==='f0'&&x.bold));
 assert.ok(r.designs[2].items.some(x=>x.type==='Rectangle'));
 assert.ok(r.designs.every(v=>v.items.some(x=>x.fieldId==='f0')));
});
test('real barcode and QR on roomy stock; missing facts and multilingual text remain editable',()=>{
 const r=engine.design({...raw,titleLabel:'नाम',titleValue:'कल्पना',fields:[
 {label:'मूल्य',value:'₹999',kind:'price'},{label:'Barcode',value:'ABC123',kind:'barcode'},
 {label:'QR',value:'ABC123',kind:'qr'},{label:'तिथि',value:'2029',kind:'text'}]},input({widthMm:100,heightMm:150,prompt:'कल्पना मूल्य ₹999 Barcode ABC123 QR ABC123'}));
 assert.ok(r.designs.some(v=>v.items.some(x=>x.type==='Barcode')));
 assert.ok(r.designs.some(v=>v.items.some(x=>x.type==='QR')));
 assert.ok(r.designs.every(v=>v.items.some(x=>x.value==='कल्पना')));
 assert.equal(r.brief.fields[3].value,'');
 const missing=engine.design({...raw,fields:[{label:'Barcode',value:'9991221212',kind:'barcode'}]},input());
 assert.ok(missing.designs.every(v=>v.items.every(x=>x.type!=='Barcode')));
});
test('strict bounded custom vector illustration, no external data and no flattened label',()=>{
 const r=engine.design({...raw,icon:'custom',artwork:[
 {kind:'polyline',points:[[.2,.2],[.8,.2],[.8,.8],[.2,.8],[.2,.2]],radius:0},
 {kind:'line',points:[[.2,.2],[.8,.8]],radius:0}]},input());
 assert.equal(Buffer.from(r.customIcon,'base64').readUInt32BE(16),128);
 assert.ok(r.designs[0].items.some(x=>x.type==='Icon'&&x.art==='custom'));
 const bad=engine.design({...raw,icon:'custom',artwork:[{kind:'line',points:[[0,0],[1,1]]},{kind:'external',url:'https://evil.test'}]},input());
 assert.equal(bad.customIcon,undefined);
});
test('bad recipe and untrusted field values safely normalized; prior literal values permitted',()=>{
 const r=engine.design({...raw,titleValue:'FAKE',fields:[{label:'MRP',value:'99',kind:'price'}],concepts:[{layout:'evil',order:[-1,999]}]},input());
 assert.equal(r.brief.titleValue,'');assert.equal(r.brief.fields[0].value,'');
 const prior=engine.design(raw,input()).brief;
 const refined=engine.design({...raw,titleValue:'Urban Attire'},input({prompt:'Clothing tag',instruction:'Make price bigger',priorRequestId:'b'.repeat(32)}),prior);
 assert.equal(refined.brief.titleValue,'Urban Attire');
});
const success={status:'completed',model:'gpt-5.4',output:[{type:'message',role:'assistant',content:[{type:'output_text',text:JSON.stringify(raw)}]}],usage:{input_tokens:450,output_tokens:1300}};
const response=(body,status=200)=>new Response(JSON.stringify(body),{status});
test('OpenAI Responses structured schema, server-only key, usage and no fallback on success',async()=>{
 const opts={env:{OPENAI_API_KEY:'test-only',AI_LABEL_CREATOR_PROVIDER:'openai'},fetcher:async(url,options)=>{
  assert.equal(url,'https://api.openai.com/v1/responses');assert.equal(options.headers.Authorization,'Bearer test-only');
  const body=JSON.parse(options.body);assert.equal(body.model,'gpt-5.4');assert.equal(body.store,false);
  assert.equal(body.text.format.strict,true);assert.deepEqual(body.text.format.schema,engine.schema);
  assert.ok(body.max_output_tokens<=5500);return response(success);
 },legacyProvider:{generateJson:()=>assert.fail('Unexpected fallback')}};
 const got=await engine.generate(input(),null,opts);
 assert.equal(got.design.designs.length,3);assert.equal(got.usage.promptTokenCount,450);assert.equal(got.usage.candidatesTokenCount,1300);assert.equal(got.model,'gpt-5.4');
});
test('missing API key, provider rate limit, incomplete, refusal and invalid JSON fail safely without fallback',async()=>{
 for(const [env,body,status,code] of [
  [{AI_LABEL_CREATOR_PROVIDER:'openai'},null,200,'OPENAI_NOT_CONFIGURED'],
  [{OPENAI_API_KEY:'test'},null,429,'OPENAI_BUSY'],
  [{OPENAI_API_KEY:'test'},{status:'incomplete'},200,'OPENAI_INCOMPLETE'],
  [{OPENAI_API_KEY:'test',AI_LABEL_CREATOR_FALLBACK:'gemini'},{status:'completed',output:[{type:'message',role:'assistant',content:[{type:'refusal',refusal:'no'}]}]},200,'OPENAI_REFUSAL'],
  [{OPENAI_API_KEY:'test'},{status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text:'bad json'}]}]},200,'OPENAI_INVALID_DESIGN']
 ])await assert.rejects(engine.generate(input(),null,{env,fetcher:async()=>response(body,status),legacyProvider:{generateJson:()=>assert.fail('Unexpected fallback')}}),e=>e.code===code);
});
test('only explicitly configured availability fallback; backwards compatibility when no OpenAI key configured',async()=>{
 let calls=0;const legacyProvider={generateJson:async()=>{calls++;return {json:raw,model:'gemini',usage:{}};}};
 const opts={env:{OPENAI_API_KEY:'test',AI_LABEL_CREATOR_FALLBACK:'gemini'},fetcher:async()=>response({},429),legacyProvider};
 assert.equal((await engine.generate(input(),null,opts)).model,'gemini');
 assert.equal((await engine.generate(input(),null,{env:{},legacyProvider})).model,'gemini');
 assert.equal(calls,2);
});

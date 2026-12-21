'use strict';
const assert=require('node:assert/strict'),test=require('node:test'),fs=require('node:fs');
const {rows,taxonomy,pageTemplates,previewKind,isFree,legacyMeta,legacyFilter}=require('../routes/labelTemplatesV2Data');
const {installMount,MOUNT}=require('../scripts/installLabelTemplatesV2');
const offline=require('../data/industryOffline.json').items,art=require('../data/industryArtwork.json');
test('exact original 11-category structure: 103 subcategories, 122 offline, 1320 online',()=>{
 assert.equal(taxonomy.length,11);assert.equal(taxonomy.reduce((n,r)=>n+r.subcategories.length,0),103);
 assert.equal(offline.length,122);assert.equal(rows.length,1320);
 for(const g of taxonomy){
  const off=offline.filter(t=>t.mainCategory===g.name),online=rows.filter(t=>t.mainCategory===g.name);
  assert.ok(off.length>=10);assert.equal(online.length,120);
  for(const s of g.subcategories){assert.ok(off.some(t=>t.subCategory===s));assert.ok(online.some(t=>t.subCategory===s));}
  assert.ok(new Set(online.map(t=>t.style)).size>=10);assert.ok(new Set(online.map(t=>t.width+'x'+t.height)).size>=12);
 }
});
test('editable element geometry, artwork references, nonduplicate design layouts',()=>{
 const ids=new Set(),designs=new Set();
 for(const t of [...offline,...rows]){
  assert.ok(!ids.has(t.id));ids.add(t.id);
  assert.ok(t.items.some(i=>i.type==='Text'));
  const sig=JSON.stringify([t.mainCategory,t.subCategory,t.width,t.height,t.items.map(m=>['Barcode','QR'].includes(m.type)?{...m,value:''}:m)]);
  assert.ok(!designs.has(sig),'Duplicate layout '+t.id);designs.add(sig);
  for(const m of t.items){
   assert.ok(m.x>=0&&m.y>=0&&m.width>0&&m.height>0&&m.x+m.width<=1.0001&&m.y+m.height<=1.0001,t.id);
   if(m.type==='Icon')assert.ok(art[m.art]);
   if(m.type==='Barcode'){assert.match(m.value,/^\d{4,6}$/);assert.equal(m.format,'Code 128');assert.ok(m.width*t.width>=15);}
   if(m.type==='QR')assert.ok(Math.min(m.width*t.width,m.height*t.height)>=12);
  }
 }
});
test('pagination is bounded and each group has complete, unique traversal',()=>{
 for(const g of taxonomy){
  let offset=0,all=[];
  while(offset!==null){const p=pageTemplates({mainCategory:g.name,offset:String(offset),limit:'24'});assert.equal(p.total,120);assert.ok(p.items.length<=24);all.push(...p.items);offset=p.nextOffset;}
  assert.equal(all.length,120);assert.equal(new Set(all.map(x=>x.id)).size,120);
 }
 assert.equal(pageTemplates({limit:'999'}).items.length,24);
 assert.equal(pageTemplates({mainCategory:'missing'}).total,0);
 const example=rows.find(r=>r.width===50&&r.height===25);
 const p=pageTemplates({mainCategory:example.mainCategory,subCategory:example.subCategory,size:'50x25',q:example.name.split(' · ')[0]});
 assert.ok(p.items.some(r=>r.id===example.id));assert.ok(p.items.every(r=>r.width===50&&r.height===25&&r.subCategory===example.subCategory));
});
test('legacy metadata does not leak payload or unlock paid designs',()=>{
 const row={_id:'abc',name:'old',mainCategory:'x',templateCategory:'y',labelWidthMm:38,labelHeightMm:25,accessType:'premium',requiredPlan:'premium',previewImageUrl:'/template-assets-v2/example.png',jsonData:'PRIVATE'};
 const meta=legacyMeta(row);assert.equal(meta.locked,true);assert.equal(meta.hasPreview,false);assert.ok(!('jsonData' in meta));assert.ok(!('previewImageUrl' in meta));
 assert.equal(isFree({...row,accessType:'free'}),false);
 assert.equal(isFree({...row,accessType:'free',requiredPlan:'free'}),true);
 assert.equal(previewKind('https://external.example/image.png'),null);
 assert.equal(previewKind('/template-assets-v2/../secret.png'),null);
 assert.equal(previewKind('/template-assets-v2/example.svg'),null);
 assert.equal(previewKind('/template-assets-v2/example.png').path,'/template-assets-v2/example.png');
 assert.equal(legacyFilter({q:'.*'}).filter.$or[0].name.$regex,'\\.\\*');
});
test('safe installer preserves existing routes and idempotence',()=>{
 const source="app.use(adminSecurity.apiPolicy);\napp.use('/api/template', TemplateRoute);\napp.use('/api/label-borders-v2', oldRouter);\n";
 const updated=installMount(source);assert.ok(updated.includes(MOUNT));assert.ok(updated.includes("app.use('/api/template', TemplateRoute);"));assert.ok(updated.includes("app.use('/api/label-borders-v2', oldRouter);"));assert.equal(installMount(updated),updated);assert.throws(()=>installMount('app.use(otherPolicy);'));
});

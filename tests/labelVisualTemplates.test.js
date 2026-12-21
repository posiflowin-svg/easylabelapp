'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {pageTemplates,rows,taxonomy}=require('../routes/labelTemplatesV2Data');
const visual=require('../routes/labelTemplatesV2.visual.catalogue.json'),offline=require('../data/visualOffline.json'),art=require('../data/visualArtwork.json'),manifest=require('../data/visualArtworkManifest.json'),fonts=require('../data/labelFontFamilies.json');
test('revision 88 opt-in preserves older clients exactly',()=>{
 assert.equal(rows.length,1320);assert.equal(pageTemplates({}).total,1320);
 assert.deepEqual(pageTemplates({}).items,rows.slice(0,24));
 assert.deepEqual(pageTemplates({revision:'87'}),pageTemplates({}));
 assert.equal(pageTemplates({revision:'88'}).total,1650);
 assert.deepEqual(pageTemplates({revision:'88'}).items,visual.slice(0,24));
});
test('every industry receives four new offline styles and thirty new online designs',()=>{
 assert.equal(offline.length,44);assert.equal(visual.length,330);
 for(const g of taxonomy){
  assert.equal(offline.filter(t=>t.mainCategory===g.name).length,4);
  assert.equal(visual.filter(t=>t.mainCategory===g.name).length,30);
  const result=[];let offset=0;
  while(offset!==null){const p=pageTemplates({revision:'88',mainCategory:g.name,offset:String(offset),limit:'24'});assert.equal(p.total,150);result.push(...p.items);offset=p.nextOffset;}
  assert.equal(new Set(result.map(t=>t.id)).size,150);
 }
});
test('art, fonts, unique IDs and geometry are valid',()=>{
 assert.equal(manifest.length,48);assert.equal(Object.keys(art).length,48);
 for(const x of manifest){assert.equal(Buffer.from(art[x.id],'base64').subarray(0,8).toString('hex'),'89504e470d0a1a0a');}
 const ids=new Set(rows.map(t=>t.id));const sigs=new Set();
 for(const t of [...offline,...visual]){
  assert.ok(!ids.has(t.id));ids.add(t.id);assert.match(t.id,/^(off|on)-\d{2}-\d{3}$/);
  assert.ok(taxonomy.find(g=>g.name===t.mainCategory).subcategories.includes(t.subCategory));
  assert.equal(t.items.filter(m=>m.type==='Icon').length,1);
  assert.ok(t.items.some(m=>fonts.includes(m.fontFamily)));
  const sig=JSON.stringify([t.mainCategory,t.subCategory,t.width,t.height,t.items.map(m=>m.type==='Barcode'?{...m,value:''}:m)]);
  assert.ok(!sigs.has(sig),t.id);sigs.add(sig);
  for(const m of t.items){
   assert.ok(m.x>=0&&m.y>=0&&m.width>0&&m.height>0&&m.x+m.width<=1.0001&&m.y+m.height<=1.0001,t.id);
   assert.ok(m.fontFamily==='ReceiptSans'||fonts.includes(m.fontFamily));
   if(m.type==='Icon')assert.ok(art[m.art]);
   if(m.type==='Barcode'){assert.match(m.value,/^\d{6}$/);assert.ok(m.width*t.width>=20);}
  }
 }
});
test('filter and pagination work for new layouts',()=>{
 const item=visual[0];const p=pageTemplates({revision:'88',mainCategory:item.mainCategory,subCategory:item.subCategory,size:item.width+'x'+item.height,q:item.name.split(' · ')[0]});
 assert.ok(p.items.some(t=>t.id===item.id));
 assert.ok(p.items.every(t=>t.mainCategory===item.mainCategory&&t.subCategory===item.subCategory&&t.width===item.width&&t.height===item.height));
});

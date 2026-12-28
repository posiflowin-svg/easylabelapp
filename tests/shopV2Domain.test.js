'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const d=require('../shop-v2/domain');
const id='0123456789abcdef01234567',img='abcdef0123456789abcdef01',variantImg='abcdef0123456789abcdef02';
const input={name:'Test printer',category:d.categories[0],gallery:[img],active:true,description:'Demo',highlights:['Demo'],compatibility:['Android'],specs:{DPI:'203'},variants:[{sku:'demo-01',name:'Standard',price:519900,mrp:599900,stock:10,active:true,imageId:variantImg,attributes:{Colour:'Black'}}]};
const cfg=d.config({SHOP_V2_ENABLE_ORDERS:'true',SHOP_V2_ENABLE_COD:'true',SHOP_V2_SERVICEABLE_PIN_PREFIXES:'400',SHOP_V2_SHIPPING_PAISE:'5000',SHOP_V2_COD_FEE_PAISE:'2000',SHOP_V2_COUPONS_JSON:'{"SAVE":{"percent":10,"maxPaise":10000}}'});
const customer={name:'Test',phone:'9876543210',address:'Test road',city:'Mumbai',state:'Maharashtra',pin:'400001',email:'test@example.com'};
test('Product validation normalizes SKU and prevents duplicate/invalid variants',()=>{
  const p=d.validateProduct(input);assert.equal(p.variants[0].sku,'DEMO-01');assert.equal(p.variants[0].imageId,variantImg);
  assert.throws(()=>d.validateProduct({...input,variants:[input.variants[0],{...input.variants[0],sku:'DEMO-01'}]}),/unique/);
  assert.throws(()=>d.validateProduct({...input,variants:[{...input.variants[0],mrp:1}]}),/valid selling price/);
  assert.throws(()=>d.validateProduct({...input,gallery:[]}),/1–8/);
  assert.throws(()=>d.validateProduct({...input,category:'Wrong'}),/five/);
});
test('Catalogue contract matches Flutter, does not reveal exact stock, includes immutable thumbnail and variant image',()=>{
  const product={_id:id,...d.validateProduct(input)};
  const m=d.manifest([product,{...product,active:false}],'https://example.test',cfg);
  assert.equal(m.schema,1);assert.equal(m.products.length,1);assert.equal(m.products[0].variants[0].price,519900);
  assert.equal(m.products[0].variants[0].available,true);assert.equal(m.products[0].variants[0].stock,undefined);
  assert.equal(m.products[0].thumb,'https://example.test/api/shop/v1/media/'+img+'/thumb');
  assert.equal(m.products[0].images.length,2);assert.ok(m.products[0].images.includes(m.products[0].variants[0].imageUrl));
  assert.equal(d.sha(JSON.stringify(m)),d.sha(JSON.stringify(d.manifest([product],'https://example.test',cfg))));
});
test('Quote uses server prices and stock, validates PIN, COD and coupon',()=>{
  const product={_id:id,...d.validateProduct(input)};
  const body={customer,items:[{sku:'demo-01',quantity:2,price:1}],payment:'cod',coupon:'SAVE'};
  const q=d.quote(body,[product],cfg);assert.equal(q.subtotal,1039800);assert.equal(q.discount,10000);assert.equal(q.total,1036800);
  assert.throws(()=>d.quote({...body,items:[{sku:'DEMO-01',quantity:11}]},[product],cfg),/Stock/);
  assert.throws(()=>d.quote({...body,customer:{...customer,pin:'110001'}},[product],cfg),/PIN code/);
  assert.throws(()=>d.quote({...body,payment:'prepaid'},[product],cfg),/Payment option/);
  assert.throws(()=>d.quote({...body,coupon:'bad'},[product],cfg),/Coupon/);
  assert.throws(()=>d.quote(body,[product],d.config({})),/not enabled/);
});
test('Image limits and signatures (no SVG, HTML, or oversized thumbnails)',()=>{
  const png=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),Buffer.alloc(20)]);
  assert.deepEqual(d.validateMedia(png,png),{mime:'image/png',thumbMime:'image/png'});
  assert.throws(()=>d.validateMedia(Buffer.from('<svg onload="bad">'),png),/valid JPEG/);
  assert.throws(()=>d.validateMedia(png,Buffer.alloc(121*1024)),/thumbnail/);
});
test('Payment signature is exact for raw webhook bytes and request idempotency stable by SKU',()=>{
  const raw=Buffer.from('{"event":"payment_link.paid"}');const sign=d.sign('secret',raw);
  assert.equal(d.equal(d.sign('secret',raw),sign),true);
  assert.equal(d.equal(d.sign('other',raw),sign),false);
  const body={customer,items:[{sku:'A',quantity:1},{sku:'B',quantity:2}],payment:'cod',expectedTotal:100};
  assert.equal(d.requestFingerprint(body),d.requestFingerprint({...body,items:[...body.items].reverse()}));
});

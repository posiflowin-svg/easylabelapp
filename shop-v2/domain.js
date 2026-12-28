'use strict';
const crypto = require('node:crypto');
const categories = Object.freeze(['Label printers','Receipt & mobile printers','Thermal & label rolls','Barcode scanners','POS & accessories']);
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const sign = (secret,value) => crypto.createHmac('sha256',secret).update(value).digest('hex');
const equal = (a,b) => typeof a==='string'&&typeof b==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&crypto.timingSafeEqual(Buffer.from(a),Buffer.from(b));
const err = (status,message) => Object.assign(new Error(message),{status});
const check = (ok,message,status=400) => { if(!ok) throw err(status,message); };
const integer = (v,min=0,max=100000000) => Number.isSafeInteger(v)&&v>=min&&v<=max;
const objectId = v => typeof v==='string'&&/^[a-f0-9]{24}$/.test(v);
const skuKey = v => typeof v==='string'?v.trim().toUpperCase():'';
const validSku = v => typeof v==='string'&&/^[A-Z0-9][A-Z0-9_.-]{0,63}$/.test(v);
function text(v,max,required=false) {
  check(typeof v==='string'&&v.length<=max&&(!required||v.trim()),'Invalid text field.');
  return v.trim();
}
function lines(v,max,limit=40) {
  check(Array.isArray(v)&&v.length<=limit,'Too many list entries or invalid list.');
  return v.map(v=>text(v,max)).filter(Boolean);
}
function pairs(v,max=50) {
  check(v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length<=max,'Invalid specifications or attributes.');
  const out=Object.create(null);
  for (const [k,x] of Object.entries(v)) {
    const key=text(k,80,true);
    check(!['__proto__','prototype','constructor'].includes(key)&&!key.startsWith('$')&&!key.includes('.'),'Invalid specification name.');
    out[key]=text(x,500,true);
  }
  return out;
}
function validateProduct(b) {
  check(b&&typeof b==='object'&&!Array.isArray(b),'Product is required.');
  check(categories.includes(b.category),'Choose one of the five Shop V2 categories.');
  check(Array.isArray(b.gallery)&&b.gallery.length>=1&&b.gallery.length<=8&&b.gallery.every(objectId)&&new Set(b.gallery).size===b.gallery.length,'Upload 1–8 different gallery images.');
  check(Array.isArray(b.variants)&&b.variants.length>=1&&b.variants.length<=100,'Add 1–100 variants, including Standard for a single SKU.');
  const seen=new Set();
  const variants=b.variants.map(v=>{
    check(v&&typeof v==='object','Invalid variant.');
    const sku=skuKey(v.sku);
    check(validSku(sku)&&!seen.has(sku),'Each SKU must be unique, 1–64 letters, numbers, dot, dash or underscore.');
    seen.add(sku);
    check(integer(v.price,1)&&integer(v.mrp,v.price)&&integer(v.stock,0,1000000),'Enter valid selling price, MRP and available stock.');
    check(!v.imageId||objectId(v.imageId),'Invalid variation image.');
    return {sku,name:text(v.name,120,true),price:v.price,mrp:v.mrp,stock:v.stock,active:v.active!==false,imageId:v.imageId||null,attributes:pairs(v.attributes||{},15)};
  });
  return {
    name:text(b.name,160,true),category:b.category,subtitle:text(b.subtitle||'',200),
    description:text(b.description||'',10000),highlights:lines(b.highlights||[],500),
    compatibility:lines(b.compatibility||[],100,25),specs:pairs(b.specs||{}),
    featured:b.featured===true,active:b.active===true,sortOrder:integer(b.sortOrder,0,1000000)?b.sortOrder:0,
    gallery:b.gallery,variants
  };
}
function config(env=process.env) {
  const money=(k,d=0)=>{const n=Number(env[k]??d);check(integer(n),`Invalid ${k} setting.`,503);return n;};
  let coupons={};try{coupons=JSON.parse(env.SHOP_V2_COUPONS_JSON||'{}');}catch(_){throw err(503,'Invalid Shop V2 coupon configuration.');}
  check(coupons&&typeof coupons==='object'&&!Array.isArray(coupons),'Invalid coupon configuration.',503);
  const live=env.SHOP_V2_ENABLE_ORDERS==='true';
  return {
    live,cod:live&&env.SHOP_V2_ENABLE_COD==='true',
    prepaid:live&&env.SHOP_V2_ENABLE_PREPAID==='true'&&!!env.SHOP_V2_RAZORPAY_KEY_ID&&!!env.SHOP_V2_RAZORPAY_KEY_SECRET&&!!env.SHOP_V2_RAZORPAY_WEBHOOK_SECRET,
    shipping:money('SHOP_V2_SHIPPING_PAISE'),freeAbove:money('SHOP_V2_FREE_SHIPPING_ABOVE_PAISE'),codFee:money('SHOP_V2_COD_FEE_PAISE'),
    deliveryPrefixes:String(env.SHOP_V2_SERVICEABLE_PIN_PREFIXES||'').split(',').map(s=>s.trim()).filter(s=>/^[1-9][0-9]{0,5}$/.test(s)),
    allIndia:env.SHOP_V2_ALLOW_ALL_VALID_PINS==='true',coupons
  };
}
function normalizeCustomer(x,cfg) {
  check(x&&typeof x==='object','Delivery details are required.');
  const c={};for(const [k,max] of Object.entries({name:120,phone:10,email:160,address:500,city:100,state:100,pin:6,gstin:15})) c[k]=text(x[k]||'',max);
  check(c.name&&c.address&&c.city&&c.state&&/^[6-9][0-9]{9}$/.test(c.phone)&&/^[1-9][0-9]{5}$/.test(c.pin)&&(!c.email||/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.email))&&(!c.gstin||/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/.test(c.gstin.toUpperCase())),'Please check your delivery details.');
  check(cfg.allIndia||cfg.deliveryPrefixes.some(p=>c.pin.startsWith(p)),'Delivery is unavailable for this PIN code.',422);
  c.gstin=c.gstin.toUpperCase();return c;
}
function requestItems(body) {
  check(Array.isArray(body?.items)&&body.items.length>=1&&body.items.length<=100,'Invalid cart.');
  const seen=new Set();
  return body.items.map(x=>{
    const sku=skuKey(x?.sku);
    check(validSku(sku)&&integer(x?.quantity,1,99)&&!seen.has(sku),'Invalid or duplicate SKU or quantity.');
    seen.add(sku);return {sku,quantity:x.quantity};
  }).sort((a,b)=>a.sku.localeCompare(b.sku));
}
function quote(body,products,cfg) {
  check(body&&typeof body==='object'&&!Array.isArray(body),'Checkout details are required.');
  check(cfg.live,'Shop ordering is not enabled yet.',503);
  check(body.payment==='cod'?cfg.cod:body.payment==='prepaid'&&cfg.prepaid,'Payment option is not available.');
  const customer=normalizeCustomer(body.customer,cfg), requested=requestItems(body), bySku=new Map();
  for(const p of products||[])if(p.active)for(const v of p.variants||[])if(v.active)bySku.set(v.sku,{p,v});
  const items=requested.map(x=>{
    const hit=bySku.get(x.sku);
    check(hit&&hit.v.stock>=x.quantity,'Stock or availability changed: '+x.sku,409);
    return {sku:x.sku,productId:String(hit.p._id),name:hit.p.name,variant:hit.v.name,attributes:hit.v.attributes||{},quantity:x.quantity,price:hit.v.price};
  });
  const subtotal=items.reduce((a,b)=>a+b.price*b.quantity,0);
  check(integer(subtotal,1,100000000),'Invalid order amount.');
  const coupon=text(body.coupon||'',40).toUpperCase();let discount=0;
  if(coupon){
    const cp=Object.hasOwn(cfg.coupons,coupon)?cfg.coupons[coupon]:null;
    check(cp&&integer(cp.percent,1,90)&&subtotal>=(cp.minPaise||0),'Coupon is not applicable.');
    discount=Math.floor(subtotal*cp.percent/100);
    if(integer(cp.maxPaise,1))discount=Math.min(discount,cp.maxPaise);
  }
  const shipping=cfg.freeAbove>0&&subtotal-discount>=cfg.freeAbove?0:cfg.shipping;
  const codFee=body.payment==='cod'?cfg.codFee:0;
  const total=subtotal-discount+shipping+codFee;
  check(integer(total,1,100000000),'Invalid total amount.');
  return {customer,items,payment:body.payment,coupon,subtotal,discount,shipping,codFee,total};
}
function requestFingerprint(body) {
  check(body&&typeof body==='object'&&!Array.isArray(body),'Checkout details are required.');
  const c=body.customer||{};
  const customer=Object.fromEntries(['name','phone','email','address','city','state','pin','gstin'].map(k=>[k,typeof c[k]==='string'?c[k].trim():c[k]||'']));
  return sha(JSON.stringify({items:requestItems(body),payment:body.payment,coupon:text(body.coupon||'',40).toUpperCase(),customer,expectedTotal:body.expectedTotal}));
}
function imageMime(data) {
  if(!Buffer.isBuffer(data)||data.length<16)return '';
  if(data[0]===0xff&&data[1]===0xd8&&data[2]===0xff)return 'image/jpeg';
  if(data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return 'image/png';
  if(data.toString('ascii',0,4)==='RIFF'&&data.toString('ascii',8,12)==='WEBP')return 'image/webp';
  return '';
}
function validateMedia(full,thumb) {
  check(Buffer.isBuffer(full)&&full.length<=4*1024*1024&&Buffer.isBuffer(thumb)&&thumb.length<=120*1024,'Image must be ≤4 MB; thumbnail ≤120 KB.');
  const mime=imageMime(full),thumbMime=imageMime(thumb);
  check(mime&&thumbMime,'Use valid JPEG, PNG or WebP images.');
  return {mime,thumbMime};
}
function manifest(products,base,flags) {
  const url=(id,kind)=>id?`${base}/api/shop/v1/media/${id}/${kind}`:'';
  return {schema:1,cod:flags.cod,prepaid:flags.prepaid,products:products.filter(p=>p.active).map(p=>{
    const gallery=(p.gallery||[]).map(String);
    const variants=(p.variants||[]).filter(v=>v.active).map(v=>({sku:v.sku,name:v.name,price:v.price,mrp:v.mrp,available:v.stock>0,imageUrl:url(v.imageId,'full'),thumbUrl:url(v.imageId,'thumb'),attributes:v.attributes||{}}));
    const imageIds=[...new Set([...gallery,...(p.variants||[]).filter(v=>v.active&&v.imageId).map(v=>String(v.imageId))])];
    return {id:String(p._id),name:p.name,category:p.category,subtitle:p.subtitle||'',description:p.description||'',thumb:url(gallery[0],'thumb'),images:imageIds.map(id=>url(id,'full')),imageThumbs:imageIds.map(id=>url(id,'thumb')),highlights:p.highlights||[],compatibility:p.compatibility||[],specs:p.specs||{},featured:!!p.featured,variants};
  })};
}
module.exports={categories,sha,sign,equal,err,check,integer,objectId,validSku,validateProduct,config,requestItems,quote,requestFingerprint,validateMedia,manifest};

'use strict';
const crypto = require('node:crypto');
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_PIXELS = 8_000_000;
const TARGETS = Object.freeze({
  label_designer: 'Label Designer', quick_billing: 'Quick Billing',
  templates: 'Templates', printer_connection: 'Printer Connection',
  shop: 'Easy Label Shop', shop_category: 'Shop category', projects: 'Projects',
});
const CATEGORIES = Object.freeze(['Label printers', 'Receipt & mobile printers', 'Thermal & label rolls', 'Barcode scanners', 'POS & accessories']);
function slotNumber(value) {
  if (!/^(?:[1-9]|10)$/.test(String(value))) throw new Error('Choose a banner slot from 1 to 10.');
  return Number(value);
}
function settings(body) {
  const target = String(body.target || '');
  if (!Object.hasOwn(TARGETS, target)) throw new Error('Select a valid internal destination.');
  const category = target === 'shop_category' ? String(body.category || '') : '';
  if (target === 'shop_category' && !CATEGORIES.includes(category)) throw new Error('Select a valid shop category.');
  const active = String(body.active);
  if (!['true', 'false'].includes(active)) throw new Error('Choose an active or draft status.');
  return {target, category, active: active === 'true', name: String(body.name || '').trim().slice(0, 80)};
}
function jpegDimensions(b) {
  if (b.length < 4 || b[0] !== 255 || b[1] !== 216 || b[b.length-2] !== 255 || b[b.length-1] !== 217) return null;
  let p=2;
  const sof = new Set([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf]);
  while (p < b.length-3 && b[p++] === 255) {
    while (p < b.length && b[p] === 255) p++;
    const mark = b[p++];
    if (mark === 0xda || mark === 0xd9 || p+2 > b.length) return null;
    const len=b.readUInt16BE(p);
    if (len < 2 || p+len > b.length) return null;
    if (sof.has(mark) && len >= 8) return {mime:'image/jpeg',width:b.readUInt16BE(p+5),height:b.readUInt16BE(p+3)};
    p+=len;
  }
  return null;
}
function dimensions(b) {
  if (b.length >= 33 && b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])) && b.readUInt32BE(8) === 13 && b.toString('ascii',12,16)==='IHDR' && b.subarray(b.length-8,b.length-4).toString()==='IEND' && !b.includes(Buffer.from('acTL'))) {
    return {mime:'image/png',width:b.readUInt32BE(16),height:b.readUInt32BE(20)};
  }
  if (b.length >= 30 && b.toString('ascii',0,4)==='RIFF' && b.toString('ascii',8,12)==='WEBP' && b.readUInt32LE(4)+8===b.length) {
    const type = b.toString('ascii',12,16);
    if (type === 'VP8X' && !(b[20]&2)) return {mime:'image/webp',width:1+b.readUIntLE(24,3),height:1+b.readUIntLE(27,3)};
    if (type === 'VP8L' && b[20] === 0x2f) {const x=b.readUInt32LE(21); return {mime:'image/webp',width:1+(x&0x3fff),height:1+((x>>>14)&0x3fff)};}
    if (type === 'VP8 ' && b[23]===0x9d && b[24]===1 && b[25]===0x2a) return {mime:'image/webp',width:b.readUInt16LE(26)&0x3fff,height:b.readUInt16LE(28)&0x3fff};
    return null;
  }
  return jpegDimensions(b);
}
function imageAsset(buffer) {
  if (!Buffer.isBuffer(buffer) || !buffer.length || buffer.length > MAX_BYTES) throw new Error('Each banner image must be up to 2 MB.');
  const dim=dimensions(buffer);
  if (!dim || !dim.width || !dim.height || dim.width>4096 || dim.height>4096 || dim.width*dim.height>MAX_PIXELS) throw new Error('Upload a static JPG, PNG or WebP image, up to 4096 px and 8 megapixels.');
  return {...dim, bytes:buffer.length, hash:crypto.createHash('sha256').update(buffer).digest('hex'), data:buffer};
}
function descriptor(asset) {
  if (!asset || !asset.hash) return null;
  const {hash, bytes, width, height, mime} = asset;
  return {hash,bytes,width,height,mime};
}
function publicBanner(doc) {
  return {slot:doc._id,target:doc.target,category:doc.category || '', mobile:descriptor(doc.mobile),landscape:descriptor(doc.landscape)};
}
function manifest(docs) {
  return {schemaVersion:1,banners:docs.filter(x=>x.active&&(x.mobile?.hash||x.landscape?.hash)).sort((a,b)=>a._id-b._id).slice(0,10).map(publicBanner)};
}
module.exports={MAX_BYTES,TARGETS,CATEGORIES,slotNumber,settings,imageAsset,descriptor,publicBanner,manifest};

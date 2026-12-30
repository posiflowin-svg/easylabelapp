'use strict';
// Private, explicitly allowlisted backup staging. Not a paid entitlement.
const crypto=require('node:crypto');
const zlib=require('node:zlib');
const d=require('../cloud-premium/domain');
const MAX_COMPRESSED=4*1024*1024, MAX_EXPANDED=32*1024*1024, MAX_DEVICES=5;
const billingFields=new Set(['suppliers','purchaseInvoices','supplierPayments','cashMovements','closingShifts','pnlEntries','tables','kotPrinters','tableId','guests','customers','customer','customerId','fixedDiscount','products','cart','bills','held','fnb','startupMode','receiptFormat','discount','orderType']);
const rowFields=['suppliers','purchaseInvoices','supplierPayments','cashMovements','closingShifts','pnlEntries','tables','customers','products','cart','bills','held'];
function config(env=process.env,now=Date.now()){
  return d.pilotConfig({POSIBOOK_CLOUD_PILOT:env.POSIBOOK_BACKUP_STAGE,
    POSIBOOK_CLOUD_PILOT_ACCOUNT_IDS:env.POSIBOOK_BACKUP_STAGE_ACCOUNT_IDS,
    POSIBOOK_CLOUD_PILOT_EXPIRES_AT:env.POSIBOOK_BACKUP_STAGE_EXPIRES_AT,
    POSIBOOK_CLOUD_PILOT_KEY:env.POSIBOOK_BACKUP_STAGE_KEY},now);
}
const check=d.check;
const plain=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.getPrototypeOf(x)===Object.prototype;
function scan(x,depth=0,budget={n:0}){
  check(++budget.n<=800000&&depth<=32,400,'Backup is too complex.');
  if(x===null||typeof x==='boolean'||typeof x==='string')return;
  if(typeof x==='number'){check(Number.isFinite(x),400,'Invalid numeric value.');return;}
  if(Array.isArray(x)){for(const v of x)scan(v,depth+1,budget);return;}
  check(plain(x),400,'Invalid backup data.');
  for(const [k,v] of Object.entries(x)){
    check(!['__proto__','prototype','constructor'].includes(k)&&!k.startsWith('$')&&!/^(password|accessToken|refreshToken|sessionToken|otp|apiKey|keySecret|authorization|registrationKey|deviceSecret)$/i.test(k),400,'Unsupported private field in backup.');
    scan(v,depth+1,budget);
  }
}
function parseBackup(input){
  check(typeof input==='string'&&input.length>0&&input.length<=Math.ceil(MAX_COMPRESSED/3)*4,413,'Backup exceeds staging size limit.');
  const buf=Buffer.from(input,'base64');
  check(buf.length<=MAX_COMPRESSED&&buf.toString('base64')===input,400,'Invalid backup encoding.');
  let value;
  try{value=JSON.parse(zlib.gunzipSync(buf,{maxOutputLength:MAX_EXPANDED}).toString('utf8'));}catch(_){d.invalid('Invalid or oversized backup contents.');}
  d.fields(value,['version','savedAt','prefs']);
  check(value.version===2&&typeof value.savedAt==='string'&&Number.isFinite(Date.parse(value.savedAt))&&plain(value.prefs),400,'Unsupported backup format.');
  let labels=0,bills=0,products=0,hasBilling=false;
  const entries=Object.entries(value.prefs);
  check(entries.length>0&&entries.length<=3000,400,'Backup contains no data or too many projects.');
  for(const [k,v] of entries){
    check(typeof v==='string'&&k.length<=256&&!/[\x00-\x1f\x7f]/.test(k),400,'Unsupported backup field.');
    check(k==='quick_billing.v1'||k==='quick_billing.categories'||k.startsWith('label_project_')&&k.length>14,400,'Only saved labels and billing records are accepted.');
    let doc;try{doc=JSON.parse(v);}catch(_){d.invalid('Invalid saved record.');}
    check(plain(doc),400,'Invalid saved record.');
    scan(doc);
    if(k.startsWith('label_project_')){
      check(typeof doc.w==='number'&&Number.isFinite(doc.w)&&doc.w>0&&doc.w<=300&&typeof doc.h==='number'&&Number.isFinite(doc.h)&&doc.h>0&&doc.h<=300&&typeof doc.name==='string'&&Array.isArray(doc.items)&&doc.items.every(plain),400,'Invalid label document.');
      labels++;
    }else if(k==='quick_billing.v1'){
      check(Object.keys(doc).every(f=>billingFields.has(f)),400,'Unsupported billing schema.');
      check(Array.isArray(doc.products)&&Array.isArray(doc.bills)&&Array.isArray(doc.kotPrinters)&&doc.kotPrinters.length===0,400,'Billing backup must exclude printer setup.');
      for(const f of rowFields)if(f in doc)check(Array.isArray(doc[f])&&doc[f].every(plain),400,'Invalid billing rows.');
      hasBilling=true;products=doc.products.length;bills=doc.bills.length;
    }else{
      check(Object.values(doc).every(a=>Array.isArray(a)&&a.every(v=>typeof v==='string')),400,'Invalid category catalog.');
    }
  }
  return {buf,sha256:d.digest(buf),summary:{labels,bills,products,hasBilling,bytes:buf.length}};
}
function meta(owner,deviceId,revision,operationId){return {owner,deviceId,revision,operationId};}
function aad(m){return Buffer.from(JSON.stringify(['posibook-backup-stage-v2',m.owner,m.deviceId,m.revision,m.operationId]));}
function seal(key,m,buf){
  const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',key,iv);c.setAAD(aad(m));
  const ciphertext=Buffer.concat([c.update(buf),c.final()]);return {iv,ciphertext,tag:c.getAuthTag()};
}
function open(key,m,row){
  const c=crypto.createDecipheriv('aes-256-gcm',key,row.iv);c.setAAD(aad(m));c.setAuthTag(row.tag);
  const buf=Buffer.concat([c.update(row.ciphertext),c.final()]);
  check(d.safeEq(d.digest(buf),row.sha256),503,'Backup integrity verification failed.');return buf;
}
function putRequest(raw){
  d.fields(raw,['operationId','baseRevision','backup']);
  check(d.hex(raw.operationId,32),400,'Invalid operation ID.');
  return {...parseBackup(raw.backup),operationId:raw.operationId,baseRevision:d.integer(raw.baseRevision,0,1000000000)};
}
function decide(op,rows){
  const old=rows.find(x=>x.operationId===op.operationId);
  if(old){check(old.sha256===op.sha256&&old.revision===op.baseRevision+1,409,'Operation ID already used.');return {revision:old.revision,replayed:true};}
  const live=rows[0]?.revision||0;
  check(op.baseRevision===live,409,'Backup changed. Refresh and try again.');
  return {revision:live+1,replayed:false};
}
module.exports={MAX_COMPRESSED,MAX_EXPANDED,MAX_DEVICES,config,parseBackup,putRequest,decide,meta,seal,open};

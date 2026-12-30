'use strict';
// Phase 168 foundation: synthetic pilot only, not a production entitlement.
const crypto=require('node:crypto');
const PRICE_PAISE=599900, CURRENCY='INR', MAX_DEVICES=5;
const MAX_RECORD=128*1024, MAX_HISTORY=16*1024*1024, MAX_EVENTS=10000;
const KINDS=new Set(['label','product','customer','supplier','category','table','sale','stockMovement','payment','refund','expense','purchase','heldOrder']);
const IMMUTABLE=new Set(['sale','stockMovement','payment','refund','expense','purchase']);
class CloudError extends Error {constructor(status,message){super(message);this.status=status;}}
function check(ok,status,msg){if(!ok)throw new CloudError(status,msg);}
function invalid(msg='Invalid request.'){throw new CloudError(400,msg);}
const isId=s=>typeof s==='string'&&/^[a-f0-9]{24}$/.test(s);
const hex=(s,n)=>typeof s==='string'&&s.length===n&&/^[a-f0-9]+$/.test(s);
function safeEq(a,b){return typeof a==='string'&&typeof b==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&crypto.timingSafeEqual(Buffer.from(a),Buffer.from(b));}
const digest=s=>crypto.createHash('sha256').update(s).digest('hex');
function account(profile){check(profile?.mobileVerified===true&&isId(profile.id),401,'Verify your mobile number first.');return profile.id;}
function pilotConfig(env=process.env,now=Date.now()){
  if(env.POSIBOOK_CLOUD_PILOT!=='1')return null;
  const ids=String(env.POSIBOOK_CLOUD_PILOT_ACCOUNT_IDS||'').split(',').map(s=>s.trim()).filter(Boolean);
  const expires=new Date(env.POSIBOOK_CLOUD_PILOT_EXPIRES_AT||'');
  const keyText=env.POSIBOOK_CLOUD_PILOT_KEY||'', key=Buffer.from(keyText,'base64');
  // Explicit synthetic accounts only; no defaults, and no accidental production
  // access. A pilot expires in at most 30 days.
  if(!ids.length||ids.length>10||!ids.every(isId)||!Number.isFinite(+expires)||
     +expires<=now||+expires>now+30*86400000||key.length!==32||key.toString('base64')!==keyText)return null;
  return {ids:new Set(ids),expires,key};
}
function statusFor(id,cfg){return {plan:'cloud-premium',pricePaise:PRICE_PAISE,currency:CURRENCY,billingPeriod:'year',purchaseAvailable:false,pilotAvailable:!!cfg?.ids.has(id),pilotExpiresAt:cfg?.ids.has(id)?cfg.expires.toISOString():null,maxDevices:MAX_DEVICES,liveSyncAvailable:false,backupAvailable:false};}
function assertPilot(id,cfg){check(cfg?.ids.has(id),403,'Cloud is not available for this account.');}
function deviceCredentials(id,secret){
  check(hex(id,32)&&hex(secret,64),400,'Invalid device credentials.');
  return {id,secretHash:digest('posibook-cloud-device-v1:'+secret)};
}
function deviceName(value){
  check(typeof value==='string'&&value.trim().length>0&&value.trim().length<=48&&!/[\x00-\x1f\x7f]/.test(value),400,'Enter a valid device name.');
  return value.trim();
}
function integer(value,min=0,max=Number.MAX_SAFE_INTEGER){check(Number.isSafeInteger(value)&&value>=min&&value<=max,400,'Invalid sequence or revision.');return value;}
function queryInt(raw,def,max){if(raw===undefined)return def;if(typeof raw!=='string'||!/^\d{1,12}$/.test(raw))invalid('Invalid paging parameter.');return integer(Number(raw),0,max);}
function fields(o,allowed){
  check(o&&typeof o==='object'&&!Array.isArray(o)&&Object.getPrototypeOf(o)===Object.prototype,400,'Invalid request object.');
  check(Object.keys(o).every(k=>allowed.includes(k)),400,'Unexpected request field.');
}
function normalized(v,depth=0){
  check(depth<=16,400,'Record is nested too deeply.');
  if(v===null||typeof v==='boolean'||typeof v==='string')return v;
  if(typeof v==='number'){check(Number.isFinite(v),400,'Invalid number.');return v;}
  if(Array.isArray(v)){check(v.length<=5000,400,'Record array is too large.');return v.map(e=>normalized(e,depth+1));}
  check(v&&typeof v==='object'&&Object.getPrototypeOf(v)===Object.prototype,400,'Invalid JSON value.');
  const keys=Object.keys(v).sort();
  check(keys.length<=3000,400,'Too many record fields.');
  const result=Object.create(null);
  for(const k of keys){
    check(k.length<=160&&!['__proto__','prototype','constructor'].includes(k)&&!k.startsWith('$')&&!/[\x00-\x1f\x7f]/.test(k),400,'Invalid record field.');
    // No credentials, printer bindings or session tokens in the sync protocol.
    check(!/^(?:password|accessToken|refreshToken|sessionToken|otp|apiKey|keySecret|authorization|registrationKey)$/i.test(k),400,'Credentials cannot be synchronized.');
    result[k]=normalized(v[k],depth+1);
  }
  return result;
}
function mutation(raw){
  // No client-supplied owner/account ID, state or arbitrary database filter.
  fields(raw,['operationId','kind','recordId','baseRevision','action','value']);
  check(hex(raw.operationId,32),400,'Invalid operation ID.');
  check(KINDS.has(raw.kind)&&typeof raw.recordId==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(raw.recordId),400,'Invalid record identity.');
  const baseRevision=integer(raw.baseRevision,0,MAX_EVENTS);
  check(raw.action==='put'||raw.action==='delete',400,'Invalid operation.');
  check(raw.action==='put'?raw.value&&typeof raw.value==='object'&&!Array.isArray(raw.value):raw.value===undefined,400,'Invalid record data.');
  if(IMMUTABLE.has(raw.kind))check(raw.action==='put'&&baseRevision===0,409,'Posted transactions cannot be changed or deleted.');
  const value=raw.action==='put'?normalized(raw.value):null;
  const bytes=Buffer.from(JSON.stringify(value),'utf8');
  check(bytes.length<=MAX_RECORD,413,'Pilot record is too large.');
  const canonical=JSON.stringify([raw.kind,raw.recordId,baseRevision,raw.action,value]);
  return {operationId:raw.operationId,kind:raw.kind,recordId:raw.recordId,baseRevision,action:raw.action,value,bytes,requestHash:digest(canonical)};
}
// The public pilot endpoint accepts synthetic canary records only. The general
// version protocol is not permission to ingest real labels, bills or customer data.
function pilotMutation(raw){
  const op=mutation(raw);
  check(hex(op.recordId,32)&&(op.kind==='label'||op.kind==='sale'),400,'Only synthetic pilot records are accepted.');
  if(op.action==='put'){
    fields(raw.value,['pilotOnly','message','createdAt']);
    const t=raw.value.createdAt;
    check(raw.value.pilotOnly===true&&raw.value.message==='PosiBook Cloud test'&&typeof t==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(t)&&Number.isFinite(+new Date(t)),400,'Only synthetic pilot records are accepted.');
  }
  return op;
}
function nextRevision(op,head){
  const live=head?.revision||0;
  check(op.baseRevision===live,409,'Record changed on another device. Pull changes before retrying.');
  if(!head&&op.action==='delete')throw new CloudError(409,'Record does not exist.');
  check(!head||!IMMUTABLE.has(op.kind),409,'Posted transactions are immutable.');
  return live+1;
}
function aad({owner,kind,recordId,revision,sequence,action}){
  return Buffer.from(JSON.stringify(['posibook-cloud-pilot-v1',owner,kind,recordId,revision,sequence,action]));
}
function seal(key,meta,bytes){
  const iv=crypto.randomBytes(12), cipher=crypto.createCipheriv('aes-256-gcm',key,iv);
  cipher.setAAD(aad(meta));return {iv,tag:null,ciphertext:Buffer.concat([cipher.update(bytes),cipher.final()]),getTag:()=>cipher.getAuthTag()};
}
function encrypt(key,meta,bytes){const s=seal(key,meta,bytes);return {iv:s.iv,tag:s.getTag(),ciphertext:s.ciphertext};}
function decrypt(key,meta,record){
  const c=crypto.createDecipheriv('aes-256-gcm',key,record.iv);c.setAAD(aad(meta));c.setAuthTag(record.tag);
  return JSON.parse(Buffer.concat([c.update(record.ciphertext),c.final()]).toString('utf8'));
}
function quotaCost(bytes){return bytes.length+512;}
function assertQuota(workspace,cost){
  check(workspace.historyBytes+cost<=MAX_HISTORY&&workspace.sequence<MAX_EVENTS,507,'Pilot storage limit reached. Existing records remain available.');
}
function eventMeta(row){return {owner:row.owner,kind:row.kind,recordId:row.recordId,revision:row.revision,sequence:row.sequence,action:row.action};}
function viewEvent(key,row){
  const meta=eventMeta(row);
  return {kind:meta.kind,recordId:meta.recordId,revision:meta.revision,sequence:meta.sequence,action:meta.action,value:decrypt(key,meta,row),operationId:row.operationId};
}
module.exports={PRICE_PAISE,CURRENCY,MAX_DEVICES,MAX_RECORD,MAX_HISTORY,MAX_EVENTS,KINDS,IMMUTABLE,CloudError,check,invalid,isId,hex,safeEq,digest,account,pilotConfig,statusFor,assertPilot,deviceCredentials,deviceName,integer,queryInt,fields,mutation,pilotMutation,nextRevision,encrypt,decrypt,quotaCost,assertQuota,eventMeta,viewEvent};

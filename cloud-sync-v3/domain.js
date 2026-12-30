'use strict';
const d=require('../cloud-premium/domain');
const b=require('../cloud-backup-v2/domain');
const zlib=require('node:zlib');
const MAX=b.MAX_COMPRESSED;
function config(env=process.env,now=Date.now()){
  return d.pilotConfig({POSIBOOK_CLOUD_PILOT:env.POSIBOOK_SYNC_STAGE,
    POSIBOOK_CLOUD_PILOT_ACCOUNT_IDS:env.POSIBOOK_SYNC_STAGE_ACCOUNT_IDS,
    POSIBOOK_CLOUD_PILOT_EXPIRES_AT:env.POSIBOOK_SYNC_STAGE_EXPIRES_AT,
    POSIBOOK_CLOUD_PILOT_KEY:env.POSIBOOK_SYNC_STAGE_KEY},now);
}
function encode(prefs){
  return zlib.gzipSync(JSON.stringify({version:2,savedAt:'2000-01-01T00:00:00.000Z',prefs})).toString('base64');
}
function parse(encoded){
  // The existing backup validator checks actual saved label and billing schemas,
  // credential exclusions, nested JSON, printer removal and compression bounds.
  const v=b.parseBackup(encoded);
  const document=JSON.parse(zlib.gunzipSync(v.buf,{maxOutputLength:b.MAX_EXPANDED}).toString('utf8'));
  const sorted=Object.fromEntries(Object.entries(document.prefs).sort(([a],[b])=>a<b?-1:a>b?1:0));
  const bytes=Buffer.from(encode(sorted),'base64');
  d.check(bytes.length<=MAX,413,'Workspace exceeds sync limit.');
  return {buf:bytes,sha256:d.digest(bytes),summary:v.summary};
}
function putRequest(raw){
  d.fields(raw,['operationId','baseRevision','backup']);
  d.check(d.hex(raw.operationId,32),400,'Invalid operation ID.');
  return {...parse(raw.backup),operationId:raw.operationId,baseRevision:d.integer(raw.baseRevision,0,1000000000)};
}
// Distinct AAD domain and storage collection from backup staging.
function meta(owner,revision,operationId){return b.meta(owner,'sync-v3-workspace',revision,operationId);}
function decide(op,rows){return b.decide(op,rows);}
function realInvoiceIds(bytes){
  const doc=JSON.parse(zlib.gunzipSync(bytes,{maxOutputLength:b.MAX_EXPANDED}).toString('utf8'));
  const ledger=doc.prefs['quick_billing.v1'];
  if(!ledger)return new Set();
  const ids=new Set();
  for(const bill of JSON.parse(ledger).bills){
    if(bill.demo===true||String(bill.id).startsWith('demo-')||(Array.isArray(bill.items)&&bill.items.some(i=>i?.demo===true||String(i?.id).startsWith('demo-'))))continue;
    d.check(typeof bill.id==='string'&&bill.id.length>0&&!ids.has(bill.id),409,'Invoice IDs require review before sync.');
    ids.add(bill.id);
  }
  return ids;
}
function assertLedgerContinuity(previous,next){
  const incoming=realInvoiceIds(next);
  if(previous)for(const id of realInvoiceIds(previous))d.check(incoming.has(id),409,'A previous invoice is missing. Resolve the ledger before syncing.');
}
module.exports={MAX,config,parse,putRequest,meta,decide,assertLedgerContinuity,seal:b.seal,open:b.open};

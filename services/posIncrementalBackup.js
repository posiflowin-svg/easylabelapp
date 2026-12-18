'use strict';
const crypto=require('crypto');
const zlib=require('zlib');
const {promisify}=require('util');
const mongoose=require('mongoose');
const unzip=promisify(zlib.gunzip);
const RAW_LIMIT=1024*1024*1024;
const BLOCK_LIMIT=1024*1024;
const MANIFEST_LIMIT=2*1024*1024;
const REF_LIMIT=10000;
const HASH=/^[a-f0-9]{64}$/;
const ID=/^[a-f0-9]{32}$/;
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
class BackupError extends Error{
  constructor(status,message){super(message);this.status=status;}
}
const fail=(status,message)=>{throw new BackupError(status,message);};
function validKey(k){
  return ['quick_billing.v1','quick_billing.categories','quick_billing.legacy_archive.v1','printer.profiles.v1','barcode.studio.format.v1','billing.catalog.showSubcategories'].includes(k)||
    k.startsWith('label_project_')||/^billing\.selector\.grid\.(desktop|tablet|mobile)$/.test(k);
}
function parseManifest(input){
  if(!input||input.version!==3||typeof input.savedAt!=='string'||!Number.isFinite(Date.parse(input.savedAt))||
     !Array.isArray(input.entries)||!input.entries.length||input.entries.length>REF_LIMIT)fail(400,'Invalid backup manifest.');
  const entries=[],refs=new Map();
  let count=0,rawBytes=0,previous=null,compressedBytes=0;
  for(const e of input.entries){
    if(!e||typeof e.key!=='string'||e.key.length>512||!validKey(e.key)||
       (previous!==null&&previous>=e.key)||
       e.type!==(e.key==='billing.catalog.showSubcategories'?'bool':e.key.startsWith('billing.selector.grid.')?'int':'string')||
       !Array.isArray(e.blocks)||!e.blocks.length)fail(400,'Invalid backup field.');
    previous=e.key;
    const blocks=[];
    for(const b of e.blocks){
      if(!b||typeof b.hash!=='string'||!HASH.test(b.hash)||!Number.isInteger(b.raw)||b.raw<1||b.raw>BLOCK_LIMIT||
         !Number.isInteger(b.bytes)||b.bytes<1||b.bytes>b.raw+Math.ceil(b.raw/100)+1024)fail(400,'Invalid backup block.');
      const clean={hash:b.hash,raw:b.raw,bytes:b.bytes},old=refs.get(b.hash);
      if(old&&(old.raw!==clean.raw||old.bytes!==clean.bytes))fail(400,'Inconsistent backup block.');
      if(!old){refs.set(b.hash,clean);compressedBytes+=clean.bytes;}
      blocks.push(clean);count++;rawBytes+=clean.raw;
      if(rawBytes>RAW_LIMIT||count>REF_LIMIT||compressedBytes>RAW_LIMIT+32*1024*1024)fail(413,'Recovery point exceeds 1 GiB or 10,000 blocks.');
    }
    entries.push({key:e.key,type:e.type,blocks});
  }
  const digest=sha(Buffer.from(JSON.stringify(entries),'utf8'));
  if(input.digest!==digest)fail(400,'Backup manifest checksum mismatch.');
  // Preserve the ISO timestamp exactly as the client provided.
  const manifest={version:3,savedAt:input.savedAt,digest,entries};
  const encoded=Buffer.from(JSON.stringify(manifest),'utf8');
  if(encoded.length>MANIFEST_LIMIT)fail(413,'Backup index exceeds supported size.');
  return {manifest,encoded,refs:[...refs.values()],rawBytes,compressedBytes,digest};
}
function encryptionKey(){
  const k=Buffer.from(process.env.POS_BACKUP_ENCRYPTION_KEY||'','base64');
  if(k.length!==32)fail(503,'Secure cloud backup is not configured.');
  // Domain separation from Phase 80 ciphertext.
  return crypto.createHmac('sha256',k).update('easy-label-incremental-v3').digest();
}
const aad=(owner,purpose,id)=>Buffer.from('ELB3|'+String(owner)+'|'+purpose+'|'+id,'utf8');
function seal(owner,purpose,id,bytes){
  const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',encryptionKey(),iv);
  c.setAAD(aad(owner,purpose,id));
  const ciphertext=Buffer.concat([c.update(bytes),c.final()]);
  return {iv,tag:c.getAuthTag(),ciphertext};
}
function asBuffer(v){
  if(Buffer.isBuffer(v))return v;
  if(v&&typeof v.value==='function')return Buffer.from(v.value(true));
  return Buffer.from(v);
}
function open(owner,purpose,id,sealed){
  const c=crypto.createDecipheriv('aes-256-gcm',encryptionKey(),asBuffer(sealed.iv));
  c.setAAD(aad(owner,purpose,id));c.setAuthTag(asBuffer(sealed.tag));
  return Buffer.concat([c.update(asBuffer(sealed.ciphertext)),c.final()]);
}
async function checkChunk(ref,data){
  if(typeof data!=='string'||data.length>Math.ceil(ref.bytes/3)*4)fail(400,'Invalid backup block encoding.');
  const bytes=Buffer.from(data,'base64');
  if(bytes.length!==ref.bytes||bytes.toString('base64')!==data||sha(bytes)!==ref.hash)fail(400,'Backup block checksum mismatch.');
  let raw;
  try{raw=await unzip(bytes,{maxOutputLength:ref.raw});}catch(_){fail(400,'Invalid compressed backup block.');}
  if(raw.length!==ref.raw)fail(400,'Wrong backup block length.');
  return bytes;
}
const states=()=>mongoose.connection.db.collection('posBackupV3States');
const chunks=()=>mongoose.connection.db.collection('posBackupV3Chunks');
let indexed;
async function ensureIndexes(){
  if(!indexed)indexed=Promise.all([chunks().createIndex({owner:1,hash:1},{unique:true}),states().createIndex({'latest.revision':1},{sparse:true})]).catch(e=>{indexed=null;throw e;});
  await indexed;
}
async function transaction(work){
  const session=mongoose.connection.getClient().startSession();
  try{return await session.withTransaction(()=>work(session),{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});}
  finally{await session.endSession();}
}
async function lock(owner,session,projection){
  // This write is the per-account serialization point for all uploads,
  // commits, pruning and legacy writes. Native driver 6 returns the document.
  return states().findOneAndUpdate({_id:owner},{$inc:{fence:1},$setOnInsert:{latest:null,previous:null,stage:null}},
    {upsert:true,returnDocument:'after',includeResultMetadata:false,session,...(projection?{projection}:{})});
}
async function legacyRevision(Legacy,owner,session){
  const q=Legacy.findById(owner).select('revision latest.savedAt latest.bytes previous.revision').lean();
  if(session)q.session(session);
  return await q;
}
function publicHead(state,legacy){
  const latest=state?.latest;
  if(latest)return {format:3,revision:latest.revision,savedAt:latest.savedAt,bytes:latest.compressedBytes,
    rawBytes:latest.rawBytes,hasPrevious:!!state.previous,digest:latest.digest};
  return {format:legacy?.revision?2:3,revision:legacy?.revision||0,savedAt:legacy?.latest?.savedAt||null,
    bytes:legacy?.latest?.bytes||0,hasPrevious:!!legacy?.previous};
}
async function head(owner,Legacy){
  const state=await states().findOne({_id:owner},{projection:{stage:0,'latest.encrypted':0,'previous.encrypted':0,'latest.refs':0,'previous.refs':0}});
  return publicHead(state,state?.latest?null:await legacyRevision(Legacy,owner));
}
async function serialLegacy(owner,fn){
  await ensureIndexes();
  return transaction(async session=>{
    const state=await lock(owner,session);
    if(state.latest||state.stage)fail(409,'Update Easy Label to use incremental backup. Your existing recovery is protected.');
    return fn(session);
  });
}
function refHashes(snapshot){return (snapshot?.refs||[]).map(r=>r.hash);}
async function prune(owner,transferId=null){
  // Bounded deletion batches, serialized with writers. Never delete a
  // referenced chunk, including blocks uploaded to the active staging index.
  for(;;){
    const deleted=await transaction(async session=>{
      const state=await lock(owner,session);
      if(transferId&&state.stage?.id!==transferId)fail(409,'Backup transfer changed. Reconnect and try again.');
      const keep=[...new Set([...refHashes(state.latest),...refHashes(state.previous),...refHashes(state.stage)])];
      const rows=await chunks().find({owner,hash:{$nin:keep}},{session,projection:{_id:1}}).limit(128).toArray();
      if(!rows.length)return 0;
      return (await chunks().deleteMany({owner,_id:{$in:rows.map(r=>r._id)}},{session})).deletedCount;
    });
    if(!deleted)return;
  }
}
async function missing(owner,refs,session){
  const hashes=refs.map(r=>r.hash),present=new Set();
  // Batches keep queries modest and avoid large command documents.
  for(let i=0;i<hashes.length;i+=500){
    const wanted=hashes.slice(i,i+500);
    const cursor=chunks().find({owner,hash:{$in:wanted}},{session,projection:{hash:1,raw:1,bytes:1}});
    const expected=new Map(refs.slice(i,i+500).map(r=>[r.hash,r]));
    for await(const row of cursor){
      const r=expected.get(row.hash);
      if(r&&row.raw===r.raw&&row.bytes===r.bytes)present.add(row.hash);
    }
  }
  return hashes.filter(h=>!present.has(h));
}
async function begin(owner,Legacy,expected,input){
  if(!Number.isSafeInteger(expected)||expected<0||expected>=Number.MAX_SAFE_INTEGER)fail(400,'Invalid backup revision.');
  await ensureIndexes();
  const parsed=parseManifest(input);
  const result=await transaction(async session=>{
    const state=await lock(owner,session);
    const current=publicHead(state,state.latest?null:await legacyRevision(Legacy,owner,session));
    // Idempotent success for a retry after the commit response was lost.
    if(state.latest?.digest===parsed.digest&&(expected===current.revision||expected===current.revision-1)){
      return {...current,committed:true};
    }
    if(current.revision!==expected)fail(409,'Backup changed on another device. Review or restore the latest copy.');
    if(state.stage?.digest===parsed.digest&&state.stage.expected===expected)return {id:state.stage.id};
    const id=crypto.randomBytes(16).toString('hex');
    const stage={id,expected,digest:parsed.digest,savedAt:new Date(),rawBytes:parsed.rawBytes,
      compressedBytes:parsed.compressedBytes,refs:parsed.refs,encrypted:seal(owner,'manifest',parsed.digest,parsed.encoded),ready:false};
    await states().updateOne({_id:owner},{$set:{stage}},{session});
    return {id};
  });
  if(result.committed)return result;
  // A replacement staging index releases its unreferenced abandoned chunks
  // before more data can be uploaded. A failed cleanup never enables writes.
  await prune(owner,result.id);
  return transaction(async session=>{
    const state=await lock(owner,session);
    if(state.stage?.id!==result.id)fail(409,'Backup transfer changed. Try again.');
    await states().updateOne({_id:owner},{$set:{'stage.ready':true}},{session});
    return {format:3,transferId:result.id,missing:await missing(owner,state.stage.refs,session)};
  });
}
async function upload(owner,id,hash,data){
  if(typeof id!=='string'||!ID.test(id)||!HASH.test(hash))fail(400,'Invalid backup transfer.');
  await ensureIndexes();
  // Read only the authenticated account's staging index. Re-check under lock
  // after bounded decompression, avoiding long CPU work inside transactions.
  const state=await states().findOne({_id:owner},{projection:{'stage.id':1,'stage.ready':1,'stage.refs':1}});
  if(state?.stage?.id!==id||!state.stage.ready)fail(409,'Backup transfer expired or changed. Try again.');
  const ref=state.stage.refs.find(r=>r.hash===hash);
  if(!ref)fail(400,'Block is not part of this recovery point.');
  const bytes=await checkChunk(ref,data);
  const encrypted=seal(owner,'chunk',hash,bytes);
  return transaction(async session=>{
    const locked=await lock(owner,session,{'stage.id':1,'stage.ready':1});
    if(locked.stage?.id!==id||!locked.stage.ready)fail(409,'Backup transfer changed. Try again.');
    await chunks().updateOne({owner,hash},{$set:{raw:ref.raw,bytes:ref.bytes,encrypted},$setOnInsert:{owner,hash,createdAt:new Date()}},{upsert:true,session});
    return {hash};
  });
}
async function commit(owner,Legacy,id){
  if(typeof id!=='string'||!ID.test(id))fail(400,'Invalid backup transfer.');
  await ensureIndexes();
  const result=await transaction(async session=>{
    const state=await lock(owner,session);
    if(state.latest?.transferId===id)return publicHead(state,null);
    if(state.stage?.id!==id||!state.stage.ready)fail(409,'Backup transfer changed. Try again.');
    const stage=state.stage,current=publicHead(state,state.latest?null:await legacyRevision(Legacy,owner,session));
    if(current.revision!==stage.expected)fail(409,'Cloud backup changed on another device.');
    if((await missing(owner,stage.refs,session)).length)fail(422,'Backup is incomplete. Retry upload before committing.');
    const latest={revision:current.revision+1,transferId:id,digest:stage.digest,savedAt:new Date(),
      rawBytes:stage.rawBytes,compressedBytes:stage.compressedBytes,refs:stage.refs,encrypted:stage.encrypted};
    const previous=state.latest||null;
    await states().updateOne({_id:owner},{$set:{latest,previous,stage:null}},{session});
    return publicHead({latest,previous},null);
  });
  // The committed manifest is already durable. Orphan cleanup retries on
  // next begin if the database is temporarily unavailable.
  try{await prune(owner);}catch(e){console.error('Incremental backup cleanup pending:',e.name);}
  return result;
}
async function latest(owner){
  const state=await states().findOne({_id:owner},{projection:{latest:1,previous:1}});
  if(!state?.latest)fail(404,'No incremental backup exists.');
  const m=state.latest,manifest=JSON.parse(open(owner,'manifest',m.digest,m.encrypted).toString('utf8'));
  return {...publicHead(state,null),manifest};
}
async function download(owner,revision,hash){
  if(!Number.isSafeInteger(revision)||revision<=0||!HASH.test(hash))fail(400,'Invalid recovery block.');
  const state=await states().findOne({_id:owner},{projection:{'latest.revision':1,'latest.refs':1,'previous.revision':1,'previous.refs':1}});
  const m=[state?.latest,state?.previous].find(x=>x?.revision===revision);
  if(!m||!m.refs.some(r=>r.hash===hash))fail(404,'Recovery point is no longer available. Retry recovery.');
  const row=await chunks().findOne({owner,hash});
  if(!row)fail(404,'Recovery block is missing. Retry recovery.');
  const bytes=open(owner,'chunk',hash,row.encrypted);
  if(sha(bytes)!==hash)fail(500,'Recovery block could not be verified.');
  return {data:bytes.toString('base64')};
}
module.exports={BackupError,parseManifest,checkChunk,seal,open,head,begin,upload,commit,latest,download,serialLegacy};

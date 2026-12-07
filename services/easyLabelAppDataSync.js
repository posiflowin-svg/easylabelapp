const mongoose=require('mongoose');
const Contact=require('../models/WhatsAppDataBankContact');
const Dataset=require('../models/BroadcastDataset');
const crypto=require('crypto');
const SOURCE='APP Data', NAME='App Data';
const priority=['CRM Customers','Walk-in Leads','Meta Leads','Uploaded Database','Old Database','Exhibition','Dealer','Website','Other'];
const db=()=>mongoose.connection.db;
const states=()=>db().collection('easylabel_app_sync_state');
const stage=()=>db().collection('easylabel_app_sync_stage');
const backup=()=>db().collection('easylabel_app_sync_backup');
const configured=()=>Boolean(process.env.EASYLABEL_CRM_USERS_KEY && process.env.EASYLABEL_BACKEND_URL);
const phone=v=>{let n=String(v||'').replace(/\D/g,'');if(n.length===12&&n.startsWith('91'))n=n.slice(2);if(n.length===11&&n.startsWith('0'))n=n.slice(1);return /^[6-9]\d{9}$/.test(n)?n:null;};
let running=false,started=false;
async function status(){const s=await states().findOne({_id:'sync'});return {configured:configured(),state:s?.state||'pending',lastSuccess:s?.lastSuccess||null,lastFull:s?.lastFull||null,processed:s?.processed||0,invalid:s?.invalid||0,error:s?.error||null};}
async function sync(force=false){
 if(running||!configured())return;running=true;
 const owner=crypto.randomUUID();let locked=false;
 try{
  await states().updateOne({_id:'sync'},{$setOnInsert:{state:'pending',leaseUntil:new Date(0)}},{upsert:true});
  const lease=await states().findOneAndUpdate({_id:'sync',leaseUntil:{$lt:new Date()}},{$set:{owner,leaseUntil:new Date(Date.now()+3600000),state:'running',error:null}},{returnDocument:'after'});
  if(!lease)return;locked=true;
  const full=force||!lease.lastFull||Date.now()-new Date(lease.lastFull).getTime()>86400000;
  const began=new Date();const run=owner;let after='',processed=0,invalid=0;
  const base=new URL(process.env.EASYLABEL_BACKEND_URL);if(base.protocol!=='https:')throw Error('Easy Label URL must use HTTPS');
  if(full)await stage().deleteMany({});
  do{
   const url=new URL('/api/crm/registered-users',base);url.searchParams.set('limit','1000');if(after)url.searchParams.set('after',after);if(!full)url.searchParams.set('since',new Date(new Date(lease.lastSuccess).getTime()-120000).toISOString());
   const r=await fetch(url,{headers:{'x-easylabel-users-key':process.env.EASYLABEL_CRM_USERS_KEY},signal:AbortSignal.timeout(60000),redirect:'error'});
   if(!r.ok)throw Error('Easy Label API HTTP '+r.status);const data=await r.json();if(data.success!==true||!Array.isArray(data.users)||data.users.length>1000|| (data.next&&(!/^[a-f0-9]{24}$/.test(data.next)||data.next<=after||!data.users.length)))throw Error('Invalid API page');
   const rows=[];for(const u of data.users){const mobile=phone(u.phone);if(!mobile){invalid++;continue;}rows.push({mobile,name:String(u.name||''),email:String(u.email||''),registeredAt:u.createdAt&&Number.isFinite(Date.parse(u.createdAt))?new Date(u.createdAt):null});}
   if(full&&rows.length)await stage().bulkWrite(rows.map(v=>({updateOne:{filter:{_id:v.mobile},update:{$set:v},upsert:true}})),{ordered:true});
   if(!full)await apply(rows,null);
   processed+=data.users.length;after=data.next||'';
   await states().updateOne({_id:'sync',owner},{$set:{processed,invalid,leaseUntil:new Date(Date.now()+3600000)}});
  }while(after);
  if(full){
   if(!await stage().countDocuments({}))throw Error('Empty registration snapshot: old APP Data retained');
   let batch=[];for await(const v of stage().find({}).batchSize(1000)){batch.push(v);if(batch.length===1000){await apply(batch,run);batch=[];}}if(batch.length)await apply(batch,run);
   // Remove only old APP membership, retaining all other source history and contact data.
   batch=[];for await(const c of Contact.find({$or:[{activeSource:SOURCE},{'sources.type':SOURCE}],easyLabelSyncRun:{$ne:run}}).lean().cursor({batchSize:1000})){batch.push(c);if(batch.length===1000){await retire(batch);batch=[];}}if(batch.length)await retire(batch);
   await Dataset.collection.updateMany({sourceName:NAME,easyLabelSyncRun:{$ne:run}},{$set:{isActive:false}}); // legacy dataset rows not in the verified snapshot
  }
  await states().updateOne({_id:'sync',owner},{$set:{state:'success',lastSuccess:began,processed,invalid,...(full?{lastFull:began}:{})}});
 }catch(e){if(locked)await states().updateOne({_id:'sync',owner},{$set:{state:'failed',error:String(e.message).slice(0,250)}});console.error('Easy Label APP sync failed:',e.message);}
 finally{if(locked)await states().updateOne({_id:'sync',owner},{$set:{leaseUntil:new Date(0)}});running=false;}
}
async function apply(rows,run){if(!rows.length)return;
 const existing=await Contact.find({normalizedMobile:{$in:rows.map(v=>v.mobile)}}).lean();
 const ops=rows.map(v=>{const set={activeSource:SOURCE,isActive:true,appRecordedAt:v.registeredAt,easyLabelRegistered:true,...(run?{easyLabelSyncRun:run}:{})};if(v.name)set.name=v.name;if(v.email)set.email=v.email;return {updateOne:{filter:{normalizedMobile:v.mobile},update:{$set:set,$addToSet:{sources:{type:SOURCE,name:NAME},datasetNames:NAME}},upsert:true}};});
 if(existing.length)await backup().bulkWrite(existing.map(v=>({updateOne:{filter:{_id:v._id},update:{$setOnInsert:{snapshot:v,backedUpAt:new Date()}},upsert:true}})).concat([{updateOne:{filter:{_id:'metadata'},update:{$setOnInsert:{createdAt:new Date()}},upsert:true}}]),{ordered:false});
 await Contact.bulkWrite(ops,{ordered:true});
 await Dataset.collection.bulkWrite(rows.map(v=>({updateOne:{filter:{mobile:v.mobile,sourceName:NAME},update:{$set:{name:v.name,isActive:true,...(run?{easyLabelSyncRun:run}:{})}},upsert:true}})),{ordered:true});
}
async function retire(rows){
 await backup().bulkWrite(rows.map(v=>({updateOne:{filter:{_id:v._id},update:{$setOnInsert:{snapshot:v,backedUpAt:new Date()}},upsert:true}})),{ordered:false});
 await Contact.bulkWrite(rows.map(v=>{const old=(v.sources||[]).filter(s=>s.type===SOURCE);const remain=(v.sources||[]).filter(s=>s.type!==SOURCE);const source=priority.find(p=>remain.some(s=>s.type===p))||(v.activeSource!==SOURCE?v.activeSource:'');const names=(v.datasetNames||[]).filter(n=>!old.some(s=>s.name===n)||remain.some(s=>s.name===n));return {updateOne:{filter:{_id:v._id},update:{$set:{sources:remain,datasetNames:names,activeSource:source,isActive:Boolean(source),easyLabelRegistered:false},$unset:{appRecordedAt:1,easyLabelSyncRun:1}}}};}),{ordered:true});
}
function start(){if(started||!configured())return;started=true;setTimeout(()=>sync(),5000).unref();setInterval(()=>sync(),60000).unref();}
module.exports={start,sync,status,configured};

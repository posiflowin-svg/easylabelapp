'use strict';
const {TARGETS,CATEGORIES,MAX_BYTES,imageAsset,descriptor,slotNumber,settings:targetSettings}=require('../home-banners/domain');
const AUDIENCES=Object.freeze({all:'All devices',mobile:'Android / iOS',desktop:'Windows / Mac'});
const IST=19800000;
function integer(value,min,max,label) {
  if(!/^\d+$/.test(String(value)))throw new Error(label+' must be a whole number.');
  const n=Number(value);if(!Number.isSafeInteger(n)||n<min||n>max)throw new Error(label+' must be '+min+'–'+max+'.');
  return n;
}
function date(value,label) {
  const s=String(value||'');if(!s)return '';
  if(!/^\d{4}-\d{2}-\d{2}$/.test(s))throw new Error('Invalid '+label+'.');
  const d=new Date(s+'T00:00:00Z');
  if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==s||s<'2000-01-01'||s>'2100-12-31')throw new Error('Invalid '+label+'.');
  return s;
}
function settings(body) {
  const target=targetSettings(body);
  const audience=String(body.audience||'');
  if(!Object.hasOwn(AUDIENCES,audience))throw new Error('Select valid devices.');
  const name=target.name;if(!name)throw new Error('Enter a campaign name.');
  const start=date(body.start,'start date'),end=date(body.end,'end date');
  if(start&&end&&end<start)throw new Error('End date must be on or after start date.');
  const raw=String(body.weekdays||'').split(',');
  if(raw.some(x=>!(/^[1-7]$/.test(x))))throw new Error('Select at least one weekday.');
  const weekdays=[...new Set(raw.map(Number))].sort((a,b)=>a-b);
  return {...target,audience,start,end,weekdays,
    repeatDays:integer(body.repeatDays,0,365,'Repeat interval'),
    minDailyCopies:integer(body.minDailyCopies,0,1000000,'Daily copies'),
    minTotalCopies:integer(body.minTotalCopies,0,100000000,'Lifetime copies'),
    priority:integer(body.priority,1,100,'Priority')};
}
function artwork(buffer,variant) {
  const a=imageAsset(buffer);
  if(variant==='mobile'&&a.height<=a.width)throw new Error('Mobile artwork must be portrait.');
  if(variant==='landscape'&&a.width<=a.height)throw new Error('Desktop artwork must be landscape.');
  return a;
}
function validatePublish(values) {
  if(!values.active)return;
  if(values.audience!=='desktop'&&!values.mobile?.hash)throw new Error('Upload a portrait mobile image before publishing.');
  if(values.audience!=='mobile'&&!values.landscape?.hash)throw new Error('Upload a landscape desktop image before publishing.');
}
function istDay(now=Date.now()) {return new Date(now+IST).toISOString().slice(0,10);}
function publicCampaign(doc) {
  return {slot:doc._id,id:doc.campaignId,target:doc.target,category:doc.category||'',audience:doc.audience,
    start:doc.start||'',end:doc.end||'',weekdays:doc.weekdays,repeatDays:doc.repeatDays,
    minDailyCopies:doc.minDailyCopies,minTotalCopies:doc.minTotalCopies,priority:doc.priority,
    mobile:descriptor(doc.mobile),landscape:descriptor(doc.landscape)};
}
function manifest(docs,now=Date.now()) {
  const today=istDay(now);
  return {schemaVersion:1,campaigns:docs.filter(x=>x.active&&(!x.end||x.end>=today)&&
    (x.audience==='desktop'||x.mobile?.hash)&&(x.audience==='mobile'||x.landscape?.hash))
    .sort((a,b)=>b.priority-a.priority||a._id-b._id).slice(0,10).map(publicCampaign)};
}
module.exports={TARGETS,CATEGORIES,AUDIENCES,MAX_BYTES,slotNumber,settings,artwork,validatePublish,istDay,publicCampaign,manifest};

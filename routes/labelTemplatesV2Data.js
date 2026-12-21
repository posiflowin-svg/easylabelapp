'use strict';
const rows=require('./labelTemplatesV2.catalogue.json');
const visualRows=require('./labelTemplatesV2.visual.catalogue.json');
const taxonomy=require('../data/industryTaxonomy.json');
function str(value,max=120){return typeof value==='string'?value.trim().slice(0,max):'';}
function filters(q={}){
 const offset=/^\d+$/.test(str(q.offset,10))?Math.min(Number(q.offset),100000):0;
 const limit=/^\d+$/.test(str(q.limit,3))?Math.max(1,Math.min(24,Number(q.limit))):24;
 return {offset,limit,main:str(q.mainCategory),sub:str(q.subCategory),size:str(q.size,30),q:str(q.q).toLowerCase()};
}
function pageTemplates(query){
 const f=filters(query);
 const catalogue=String(query?.revision)==='88'?[...visualRows,...rows]:rows;
 const matches=catalogue.filter(r=>(!f.main||r.mainCategory===f.main)&&(!f.sub||r.subCategory===f.sub)&&(!f.size||r.width+'x'+r.height===f.size)&&(!f.q||[r.name,r.mainCategory,r.subCategory,r.style,r.width+'x'+r.height,...r.items.filter(i=>i.type==='Text').map(i=>i.value)].join(' ').toLowerCase().includes(f.q)));
 const items=matches.slice(f.offset,f.offset+f.limit);
 return {version:1,total:matches.length,nextOffset:f.offset+items.length<matches.length?f.offset+items.length:null,items};
}
function isFree(r){return (r.accessType===undefined||r.accessType===null||r.accessType==='free')&&(r.requiredPlan===undefined||r.requiredPlan===null||r.requiredPlan==='free');}
const safeFile=/^\/template-assets-v2\/[a-zA-Z0-9_.-]+\.(?:png|jpe?g|webp)$/i;
const safeData=/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/;
function previewKind(value,decode=true){
 if(typeof value!=='string'||value.length>3000000)return null;
 if(safeFile.test(value))return {path:value};
 const m=safeData.exec(value);if(!m)return null;
 return {mime:'image/'+m[1],...(decode?{bytes:Buffer.from(m[2],'base64')}:{})};
}
function legacyMeta(r){return {id:String(r._id),name:r.name,mainCategory:r.mainCategory,subCategory:r.templateCategory,width:r.labelWidthMm??r.sizeWidthMm,height:r.labelHeightMm??r.sizeHeightMm,locked:!isFree(r),hasPreview:isFree(r)&&Boolean(previewKind(r.previewImageUrl,false))};}
function legacyFilter(query){
 const f=filters(query), filter={isActive:{$ne:false},$and:[]};
 const valid={$gte:5,$lte:300};let w=valid,h=valid;
 if(f.main)filter.mainCategory=f.main;
 if(f.sub)filter.templateCategory=f.sub;
 if(f.size){const s=/^(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)$/.exec(f.size);if(!s||Number(s[1])<5||Number(s[1])>300||Number(s[2])<5||Number(s[2])>300)filter._id={$exists:false};else {w=Number(s[1]);h=Number(s[2]);}}
 // Support both historical field pairs; prefer the standard pair.
 filter.$and.push({$or:[{labelWidthMm:w,labelHeightMm:h},{labelWidthMm:null,labelHeightMm:null,sizeWidthMm:w,sizeHeightMm:h}]});
 if(f.q){const escaped=f.q.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');filter.$or=['name','mainCategory','templateCategory'].map(k=>({[k]:{$regex:escaped,$options:'i'}}));}
 return {f,filter};
}
module.exports={rows,taxonomy,filters,pageTemplates,isFree,previewKind,legacyMeta,legacyFilter};

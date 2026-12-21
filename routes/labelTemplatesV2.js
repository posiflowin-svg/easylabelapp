'use strict';
const express=require('express');
const router=express.Router();
const {pageTemplates,taxonomy,legacyFilter,legacyMeta,isFree,previewKind}=require('./labelTemplatesV2Data');
router.get('/',(req,res)=>{res.set('Cache-Control','public, max-age=300');res.json(pageTemplates(req.query));});
router.get('/taxonomy',(_req,res)=>res.json({version:1,taxonomy}));
router.get('/legacy',async(req,res)=>{
 try {
  const Template=require('../models/Template');
  const {f,filter}=legacyFilter(req.query);
  const active={isActive:{$ne:false}};
  const [total,docs,categories,subcategories]=await Promise.all([
   Template.collection.countDocuments(filter),
   Template.collection.find(filter,{projection:{name:1,mainCategory:1,templateCategory:1,labelWidthMm:1,labelHeightMm:1,sizeWidthMm:1,sizeHeightMm:1,accessType:1,requiredPlan:1,previewImageUrl:1}}).sort({displayOrder:1,_id:1}).skip(f.offset).limit(f.limit).toArray(),
   f.offset===0?Template.collection.distinct('mainCategory',active):[],
   f.offset===0?Template.collection.distinct('templateCategory',{...active,...(f.main?{mainCategory:f.main}:{})}):[]
  ]);
  res.set('Cache-Control','no-store');
  res.json({version:1,total,nextOffset:f.offset+docs.length<total?f.offset+docs.length:null,items:docs.map(legacyMeta),categories,subcategories});
 }catch(err){console.error('Legacy template catalogue:',err.message);res.status(503).json({message:'Existing catalogue is temporarily unavailable'});}
});
router.get('/legacy/:id/preview',async(req,res)=>{
 try{
  if(!/^[a-f0-9]{24}$/i.test(req.params.id))return res.sendStatus(404);
  const Template=require('../models/Template');
  const doc=await Template.findOne({_id:req.params.id,isActive:{$ne:false}},'accessType requiredPlan previewImageUrl').lean();
  if(!doc||!isFree(doc))return res.sendStatus(404);
  const preview=previewKind(doc.previewImageUrl);
  if(!preview)return res.sendStatus(404);
  res.set('Cache-Control','no-store');res.set('X-Content-Type-Options','nosniff');
  if(preview.path)return res.redirect(302,preview.path);
  res.type(preview.mime).send(preview.bytes);
 }catch(err){console.error('Legacy preview:',err.message);res.sendStatus(503);}
});
module.exports=router;

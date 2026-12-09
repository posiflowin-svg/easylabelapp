const crypto = require('crypto');
const mongoose = require('mongoose');
const User = require('../models/User');
const {eligible}=require('../utils/whatsappMarketing');
module.exports = async function registeredUsers(req,res) {
  res.set('Cache-Control','no-store');
  const key = process.env.EASYLABEL_CRM_USERS_KEY || '';
  const supplied = String(req.get('x-easylabel-users-key') || '');
  if (!key || supplied.length !== key.length || !crypto.timingSafeEqual(Buffer.from(crypto.createHash('sha256').update(supplied).digest()),Buffer.from(crypto.createHash('sha256').update(key).digest()))) return res.sendStatus(403);
  try {
    const limit = Math.min(1000, Math.max(1, Math.floor(Number(req.query.limit))||1000));
    const filter = {};
    if(req.query.after){if(!mongoose.isValidObjectId(req.query.after))return res.sendStatus(400);filter._id={$gt:new mongoose.Types.ObjectId(req.query.after)};}
    if(req.query.since){const since=new Date(req.query.since);if(!Number.isFinite(+since))return res.sendStatus(400);filter.updatedAt={$gte:since};}
    const rows=await User.find(filter).sort({_id:1}).limit(limit+1).select('_id name phone email createdAt updatedAt whatsappMarketing').lean();
    const more=rows.length>limit; const users=rows.slice(0,limit);
    res.json({success:true,consentVersion:1,users:users.map(({whatsappMarketing,...u})=>({...u,whatsappOptIn:eligible({...u,whatsappMarketing})})),next:more?String(users[users.length-1]._id):null});
  }catch(e){console.error('CRM registered user export failed');res.sendStatus(500);}
};

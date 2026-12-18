const express = require('express');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const zlib = require('zlib');
const User = require('../models/User');
const UserSubscription = require('../models/UserSubscription');
const Backup = require('../models/PosBackupV2');
const incremental = require('../services/posIncrementalBackup');

const router = express.Router();
const LIMIT = 6 * 1024 * 1024;
const EXPANDED = 64 * 1024 * 1024;
const PURPOSE = 'easy-label-v2-backup';
const ttl = '90d';
const attempts = new Map();

const status = (res, code, message) => res.status(code).json({success:false,message});
const wrap = (fn) => async (req,res,next) => {
  try { await fn(req,res,next); }
  catch (e) {
    if (e instanceof incremental.BackupError) return status(res,e.status,e.message);
    if (e.code === 11000) return status(res,409,'Backup changed on another device. Restore the latest copy before uploading.');
    console.error('POS Backup V2:', e.name); // Do not log customer data, credentials or payloads.
    if (!res.headersSent) status(res,500,'Backup service could not complete the request.');
  }
};
function key() {
  const raw = process.env.POS_BACKUP_ENCRYPTION_KEY || '';
  const bytes = Buffer.from(raw,'base64');
  if (bytes.length !== 32 || bytes.toString('base64') !== raw ||
      !process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) return null;
  return bytes;
}
router.use((req,res,next) => {
  res.set('Cache-Control','no-store');
  if (!key()) return status(res,503,'Secure cloud backup is not configured.');
  next();
});
function passwordBinding(user) {
  return crypto.createHmac('sha256',process.env.JWT_SECRET)
    .update(PURPOSE+'|'+String(user._id)+'|'+String(user.password||'')).digest('hex');
}
function token(user) {
  return jwt.sign({sub:String(user._id),pwd:passwordBinding(user)},process.env.JWT_SECRET,
    {algorithm:'HS256',audience:PURPOSE,issuer:PURPOSE,expiresIn:ttl});
}
function loginAllowed(ip, username) {
  const now=Date.now(), windowMs=15*60*1000;
  if (attempts.size >= 10000) {
    for (const [k,v] of attempts) if(v.until<=now) attempts.delete(k);
  }
  for(const k of ['ip:'+ip,'account:'+username]){
    let a=attempts.get(k);
    if(!a || a.until<=now) {
      if(attempts.size>=10000 && !a) return false;
      a={count:0,until:now+windowMs};attempts.set(k,a);
    }
    if(++a.count>(k.startsWith('ip:')?40:10)) return false;
  }
  return true;
}
router.post('/login',wrap(async(req,res)=>{
  const username=typeof req.body?.username==='string'?req.body.username.trim().toLowerCase():'';
  const password=typeof req.body?.password==='string'?req.body.password:'';
  if(!username||username.length>254||!password||password.length>256) return status(res,400,'Enter account email/mobile and password.');
  const phone=username.replace(/[^0-9]/g,'');
  const filter=username.includes('@') ? {email:username} :
    (/^[+0-9() -]+$/.test(username)&&phone.length>=7&&phone.length<=15 ? {phone} : null);
  if(!filter) return status(res,400,'Enter a valid account email or mobile.');
  if(!loginAllowed(req.ip,JSON.stringify(filter))) return status(res,429,'Too many sign-in attempts. Try again later.');
  const user=await User.findOne(filter).select('_id name email phone password').lean();
  if(!user || !user.password || !await bcrypt.compare(password,user.password)) return status(res,401,'Incorrect sign-in details.');
  res.json({success:true,sessionToken:token(user),accountId:String(user._id),displayName:user.name||user.email||user.phone});
}));
router.use(wrap(async(req,res,next)=>{
  const header=String(req.get('Authorization')||'');
  const bearer=/^Bearer ([A-Za-z0-9._-]+)$/.exec(header)?.[1];
  if(!bearer) return status(res,401,'Sign in to your Easy Label account.');
  let payload;
  try { payload=jwt.verify(bearer,process.env.JWT_SECRET,{algorithms:['HS256'],audience:PURPOSE,issuer:PURPOSE}); }
  catch (_) { return status(res,401,'Backup session expired. Sign in again.'); }
  if(!/^[a-f0-9]{24}$/i.test(String(payload.sub||''))) return status(res,401,'Invalid account session.');
  const user=await User.findById(payload.sub).select('_id password').lean();
  if(!user||!user.password||payload.pwd!==passwordBinding(user)) return status(res,401,'Sign in again.');
  req.backupUser=user;
  next();
}));
async function canUpload(userId) {
  return !!await UserSubscription.exists({userId,planKey:{$regex:/business/i},
    status:{$in:['active','trial','grace_period']},expiryDate:{$gt:new Date()}});
}
function meta(doc) {
  return {revision:doc?.revision||0,savedAt:doc?.latest?.savedAt||null,
    bytes:doc?.latest?.bytes||0,hasPrevious:!!doc?.previous};
}
function validKey(k) {
  return ['quick_billing.v1','quick_billing.categories','quick_billing.legacy_archive.v1','printer.profiles.v1','barcode.studio.format.v1','billing.catalog.showSubcategories'].includes(k)
    || k.startsWith('label_project_') || /^billing\.selector\.grid\.(desktop|tablet|mobile)$/.test(k);
}
function parseData(encoded) {
  if(typeof encoded!=='string'||!encoded||encoded.length>Math.ceil(LIMIT/3)*4) throw Error('size');
  const bytes=Buffer.from(encoded,'base64');
  if(!bytes.length||bytes.length>LIMIT||bytes.toString('base64')!==encoded) throw Error('encoding');
  const parsed=JSON.parse(zlib.gunzipSync(bytes,{maxOutputLength:EXPANDED}).toString('utf8'));
  if(parsed?.version!==2||!parsed.prefs||typeof parsed.prefs!=='object'||Array.isArray(parsed.prefs)||
    !Object.keys(parsed.prefs).length || !Object.entries(parsed.prefs).every(([k,v])=>validKey(k)&&['string','boolean','number'].includes(typeof v))) throw Error('format');
  return bytes;
}
function aad(user,revision) {return Buffer.from(PURPOSE+'|'+String(user)+'|'+revision);}
function seal(bytes,user,revision) {
  const iv=crypto.randomBytes(12), c=crypto.createCipheriv('aes-256-gcm',key(),iv);
  c.setAAD(aad(user,revision));
  return {revision,savedAt:new Date(),bytes:bytes.length,ciphertext:Buffer.concat([c.update(bytes),c.final()]),iv,tag:c.getAuthTag()};
}
function unseal(copy,user) {
  const d=crypto.createDecipheriv('aes-256-gcm',key(),copy.iv);
  d.setAAD(aad(user,copy.revision));d.setAuthTag(copy.tag);
  return Buffer.concat([d.update(copy.ciphertext),d.final()]);
}
// Use the same Phase 80 authentication and Business-plan eligibility.
// New endpoints support account-scoped delta blocks, not monolithic uploads.
router.get('/incremental/status',wrap(async(req,res)=>{
  const user=req.backupUser;
  res.json({success:true,...await incremental.head(user._id,Backup),
    uploadAllowed:await canUpload(user._id),sessionToken:token(user)});
}));
router.post('/incremental/begin',wrap(async(req,res)=>{
  const user=req.backupUser;
  if(!await canUpload(user._id))return status(res,403,'Cloud uploads require the Business plan. Local backup remains available.');
  const result=await incremental.begin(user._id,Backup,req.body?.expectedRevision,req.body?.manifest);
  res.json({success:true,...result,sessionToken:token(user)});
}));
router.put('/incremental/chunk/:hash',wrap(async(req,res)=>{
  const user=req.backupUser;
  if(!await canUpload(user._id))return status(res,403,'Cloud uploads require the Business plan.');
  res.json({success:true,...await incremental.upload(user._id,req.body?.transferId,req.params.hash,req.body?.data)});
}));
router.post('/incremental/commit',wrap(async(req,res)=>{
  const user=req.backupUser;
  if(!await canUpload(user._id))return status(res,403,'Cloud uploads require the Business plan.');
  res.json({success:true,...await incremental.commit(user._id,Backup,req.body?.transferId),sessionToken:token(user)});
}));
router.get('/incremental/latest',wrap(async(req,res)=>{
  const user=req.backupUser;
  res.json({success:true,...await incremental.latest(user._id),sessionToken:token(user)});
}));
router.get('/incremental/chunk/:hash',wrap(async(req,res)=>{
  const user=req.backupUser;
  const revision=Number(req.query.revision);
  res.json({success:true,...await incremental.download(user._id,revision,req.params.hash)});
}));

router.get('/status',wrap(async(req,res)=>{
  const user=req.backupUser;
  const current=await incremental.head(user._id,Backup);
  if(current.format===3&&current.revision>0)return status(res,409,'Update Easy Label to recover your incremental backup.');
  const doc=await Backup.findById(user._id).select('revision latest.savedAt latest.bytes previous.revision').lean();
  res.json({success:true,...meta(doc),uploadAllowed:await canUpload(user._id),sessionToken:token(user)});
}));
router.get('/latest',wrap(async(req,res)=>{
  const user=req.backupUser;
  // Recovery of a previously paid backup remains accessible after expiry.
  // Write access is still restricted to the existing Business plan.
  const current=await incremental.head(user._id,Backup);
  if(current.format===3&&current.revision>0)return status(res,409,'Update Easy Label to recover your incremental backup.');
  const doc=await Backup.findById(user._id);
  if(!doc) return status(res,404,'No cloud backup exists for this account.');
  const data=unseal(doc.latest,user._id);
  res.json({success:true,...meta(doc),data:data.toString('base64'),sessionToken:token(user)});
}));
router.put('/latest',wrap(async(req,res)=>{
  const user=req.backupUser;
  if(!await canUpload(user._id)) return status(res,403,'Cloud uploads require the Business plan. Local backup remains available.');
  const expected=req.body?.expectedRevision;
  if(!Number.isSafeInteger(expected)||expected<0||expected>=Number.MAX_SAFE_INTEGER) return status(res,400,'Invalid backup revision.');
  let bytes;
  try { bytes=parseData(req.body?.data); }
  catch (_) { return status(res,400,'Invalid snapshot or 6 MiB compressed cloud limit exceeded.'); }
  // Fence legacy updates against incremental migration in the same Mongo
  // transaction. Old clients cannot overwrite an account after migration.
  const doc=await incremental.serialLegacy(user._id,async session=>{
    const previous=await Backup.findById(user._id).session(session);
    if((previous?.revision||0)!==expected)throw new incremental.BackupError(409,'Backup changed on another device. Review or restore the latest copy.');
    const latest=seal(bytes,user._id,expected+1);
    let next;
    if(!previous)next=(await Backup.create([{_id:user._id,revision:1,latest}],{session}))[0];
    else next=await Backup.findOneAndUpdate({_id:user._id,revision:expected},
      {$set:{revision:expected+1,latest,previous:previous.latest}},{new:true,runValidators:true,session});
    if(!next)throw new incremental.BackupError(409,'Backup changed on another device. Review or restore the latest copy.');
    return next;
  });
  res.json({success:true,...meta(doc),sessionToken:token(user)});
}));
module.exports=router;

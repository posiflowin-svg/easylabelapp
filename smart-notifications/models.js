'use strict';
const mongoose=require('mongoose'),S=mongoose.Schema;
const model=(name,fields,collection,indexes=[])=>{
  const s=new S(fields,{timestamps:true,collection});
  for(const [key,opts] of indexes)s.index(key,opts||{});
  return mongoose.models[name]||mongoose.model(name,s);
};
const Device=model('SmartNotifyDeviceV1',{_id:String,token:{type:String,select:false},platform:String,version:String,permission:Boolean,marketing:Boolean,orders:Boolean,
  accountId:String,accountCheckedAt:Date,businessCategory:String,businessSubcategory:String,printDay:String,dailyCopies:Number,totalCopies:Number,popupDay:String,
  usedBilling:Boolean,printerModel:String,lastSeenAt:Date,enabled:Boolean,consentAt:Date},
  'smart_notification_devices_v1',[[{token:1},{unique:true,partialFilterExpression:{token:{$type:'string'}}}],[{enabled:1,marketing:1,lastSeenAt:1}],[{accountId:1,enabled:1}],[{lastSeenAt:1},{expireAfterSeconds:90*86400}]]);
const Campaign=model('SmartNotifyCampaignV1',{name:String,title:String,body:String,type:String,mascot:String,target:String,value:String,platform:String,verification:String,
  businessCategory:String,businessSubcategory:String,minDaily:Number,minTotal:Number,inactiveDays:Number,neverBilling:Boolean,printerModel:String,
  scheduleAt:Date,expiresAt:Date,status:{type:String,default:'draft'},imagePath:String,imageHash:String,testDevice:String,accountId:String,eventKey:String,
  cursor:String,leaseId:String,leaseUntil:Date,finishedAt:Date},
  'smart_notification_campaigns_v1',[[{status:1,scheduleAt:1,leaseUntil:1}],[{eventKey:1},{unique:true,sparse:true}]]);
const Artwork=model('SmartNotifyArtworkV1',{_id:String,mime:String,data:{type:Buffer,select:false},bytes:Number},'smart_notification_artwork_v1');
const Delivery=model('SmartNotifyDeliveryV1',{_id:String,campaignId:String,deviceId:String,platform:String,accountId:String,privateAccount:String,
  notification:S.Types.Mixed,status:String,attemptAt:Date,acceptedAt:Date,expiresAt:Date,
  openedAt:Date,clickedAt:Date,clickAccountId:String,inAppShownAt:Date,productViewAt:Date,cartAt:Date,readAt:Date},
  'smart_notification_deliveries_v1',[[{deviceId:1,createdAt:-1}],[{campaignId:1,platform:1}],[{clickAccountId:1,clickedAt:-1}],[{expiresAt:1},{expireAfterSeconds:30*86400}]]);
const Daily=model('SmartNotifyDailyV1',{_id:String,campaignId:String,expiresAt:Date},'smart_notification_daily_v1',[[{expiresAt:1},{expireAfterSeconds:0}]]);
const Conversion=model('SmartNotifyConversionV1',{_id:String,campaignId:String,platform:String,orderValue:Number,status:String,orderCreatedAt:Date},
  'smart_notification_conversions_v1',[[{campaignId:1,orderCreatedAt:1}]]);
const Cursor=model('SmartNotifyCursorV1',{_id:String,lastId:String},'smart_notification_cursors_v1');
let initialized;
function ready(){return initialized||=(Promise.all([Device,Campaign,Artwork,Delivery,Daily,Conversion,Cursor].map(m=>m.init())).catch(e=>{initialized=null;throw e;}));}
module.exports={Device,Campaign,Artwork,Delivery,Daily,Conversion,Cursor,ready};

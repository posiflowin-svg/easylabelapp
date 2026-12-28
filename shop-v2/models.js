'use strict';
const mongoose=require('mongoose');
const {Schema}=mongoose;
const {categories}=require('./domain');
const variant=new Schema({
  sku:{type:String,required:true},name:{type:String,required:true},price:{type:Number,required:true},mrp:{type:Number,required:true},
  stock:{type:Number,required:true,min:0},active:{type:Boolean,default:true},imageId:{type:Schema.Types.ObjectId,default:null},attributes:{type:Schema.Types.Mixed,default:{}}
},{_id:false});
const productSchema=new Schema({
  name:{type:String,required:true},category:{type:String,enum:categories,required:true},subtitle:String,description:String,
  highlights:[String],compatibility:[String],specs:{type:Schema.Types.Mixed,default:{}},
  featured:{type:Boolean,default:false},active:{type:Boolean,default:false},sortOrder:{type:Number,default:0},
  gallery:[Schema.Types.ObjectId],variants:[variant],revision:{type:Number,default:1}
},{timestamps:true,collection:'easy_label_shop_v2_products'});
// Multikey unique index enforces a SKU across different product documents.
// Domain validation also prevents duplicate SKUs inside one document.
productSchema.index({'variants.sku':1},{unique:true});
productSchema.index({active:1,featured:-1,sortOrder:1,_id:1});
const mediaSchema=new Schema({
  data:{type:Buffer,required:true,select:false},thumb:{type:Buffer,required:true,select:false},
  mime:{type:String,required:true},thumbMime:{type:String,required:true},size:Number,
  productId:{type:Schema.Types.ObjectId,default:null,index:true},expiresAt:{type:Date,default:()=>new Date(Date.now()+86400000)}
},{timestamps:true,collection:'easy_label_shop_v2_media'});
mediaSchema.index({expiresAt:1},{expireAfterSeconds:0});
const orderSchema=new Schema({
  id:{type:String,required:true,unique:true},tokenHash:{type:String,required:true,unique:true,select:false},requestHash:{type:String,required:true,select:false},
  accountUserId:{type:Schema.Types.ObjectId,default:null},
  details:{type:Schema.Types.Mixed,required:true},status:{type:String,required:true,index:true},payment:{type:String,required:true},total:{type:Number,required:true},
  linkId:{type:String,unique:true,sparse:true},linkUrl:String,paymentId:{type:String,unique:true,sparse:true},trackingNumber:String,carrier:String
},{timestamps:true,collection:'easy_label_shop_v2_orders'});
orderSchema.index({accountUserId:1,createdAt:-1});
const outboxSchema=new Schema({
  eventId:{type:String,required:true,unique:true},orderId:{type:String,required:true,index:true},payload:{type:Schema.Types.Mixed,required:true},
  attempts:{type:Number,default:0},nextAt:{type:Date,default:Date.now,index:true},sentAt:{type:Date,default:null},leaseUntil:{type:Date,default:null},leaseId:String
},{timestamps:true,collection:'easy_label_shop_v2_outbox'});
const eventSchema=new Schema({eventId:{type:String,unique:true,required:true}},{timestamps:true,collection:'easy_label_shop_v2_payment_events'});
const model=(name,schema)=>mongoose.models[name]||mongoose.model(name,schema);
const Product=model('ShopV2Product',productSchema),Media=model('ShopV2Media',mediaSchema),Order=model('ShopV2Order',orderSchema),Outbox=model('ShopV2Outbox',outboxSchema),PaymentEvent=model('ShopV2PaymentEvent',eventSchema);
let initialized;
function ready(){
  // Establish indexes even when the host disables automatic index creation.
  if(!initialized) initialized=Promise.all([Product,Media,Order,Outbox,PaymentEvent].map(m=>m.createIndexes())).catch(e=>{initialized=null;throw e;});
  return initialized;
}
async function transaction(fn) {
  await ready();
  const session=await mongoose.startSession();
  try{return await session.withTransaction(()=>fn(session),{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});}
  finally{await session.endSession();}
}
module.exports={Product,Media,Order,Outbox,PaymentEvent,ready,transaction};

const mongoose = require('mongoose');
const schema = new mongoose.Schema({
 registrationId:{type:String,required:true,unique:true}, mobileNumber:{type:String,required:true,index:true},
 model:{type:String,required:true,index:true}, bluetoothAddress:{type:String,default:null}, connectionType:{type:String,default:null},
 firstName:String,lastName:String,purchaseFrom:String,serialNumber:String,hostname:String,
 printerIdentity:{type:String},
 registeredAt:{type:Date,required:true,index:true}, clientRegisteredAt:Date
},{timestamps:true});
schema.index({printerIdentity:1},{unique:true,partialFilterExpression:{printerIdentity:{$type:'string'}}});
module.exports=mongoose.model('WarrantyRegistration',schema);

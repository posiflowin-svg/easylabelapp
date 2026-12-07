const mongoose = require('mongoose');
const schema = new mongoose.Schema({
 registrationId:{type:String,required:true,unique:true}, mobileNumber:{type:String,required:true,index:true},
 model:{type:String,required:true,index:true}, bluetoothAddress:{type:String,default:null}, connectionType:{type:String,default:null},
 registeredAt:{type:Date,required:true,index:true}, clientRegisteredAt:Date, firstName:String, lastName:String, purchaseFrom:String, serialNumber:String, hostname:String, driverTypes:[String]
},{timestamps:true});
module.exports=mongoose.model('WarrantyRegistration',schema);

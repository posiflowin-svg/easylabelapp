const mongoose = require('mongoose');
const schema = new mongoose.Schema({
 registrationId:{type:String,required:true,unique:true}, mobileNumber:{type:String,required:true,index:true},
 model:{type:String,required:true,index:true}, bluetoothAddress:{type:String,default:null}, connectionType:{type:String,default:null},
 registeredAt:{type:Date,required:true,index:true}, clientRegisteredAt:Date
},{timestamps:true});
module.exports=mongoose.model('WarrantyRegistration',schema);

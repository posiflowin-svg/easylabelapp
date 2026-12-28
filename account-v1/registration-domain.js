'use strict';
const d=require('./domain');
const taxonomy=require('./business-taxonomy.json');
const countryCodes=require('./country-calling-codes.json');
function businessInput(body={}){
  const {businessCategory:c,businessSubcategory:s}=body||{};
  if((c===undefined||c==='')&&(s===undefined||s===''))return {};
  d.check(typeof c==='string'&&typeof s==='string'&&Object.hasOwn(taxonomy,c)&&taxonomy[c].includes(s),400,'Choose a valid business category and subcategory.');
  return {businessCategory:c,businessSubcategory:s};
}
function registrationInput(body={}){
  const {registrationKey,name,phone,countryIso,dialCode,mobileRevision=0}=body||{};
  d.check(d.validToken(registrationKey),400,'Invalid registration key.');
  d.check(typeof countryIso==='string'&&/^[A-Z]{2}$/.test(countryIso)&&typeof dialCode==='string'&&/^[1-9]\d{0,2}$/.test(dialCode)&&typeof phone==='string'&&/^\d{4,14}$/.test(phone)&&!/^0+$/.test(phone)&&dialCode.length+phone.length<=15,400,'Enter a valid mobile number.');
  d.check(Object.hasOwn(countryCodes,countryIso)&&countryCodes[countryIso]===dialCode,400,'Invalid country calling code.');
  if(dialCode==='91')d.check(d.phoneNumber(phone)===phone,400,'Enter a valid Indian mobile number.');
  d.check(Number.isSafeInteger(mobileRevision)&&mobileRevision>=0&&mobileRevision<=1000000000,400,'Invalid mobile correction revision.');
  return {id:d.hash(registrationKey),name:d.nameValue(name),phone,countryIso,dialCode,mobileRevision,...businessInput(body)};
}
// Old Phase149 clients and records have an implicit revision of zero.
function storedMobileRevision(row){return row.mobileRevision??0;}
function sameMobile(row,data){
  return row.phone===data.phone&&row.countryIso===data.countryIso&&row.dialCode===data.dialCode;
}
function mayCorrectIndian(row,data){
  return row.countryIso==='IN'&&row.dialCode==='91'&&data.countryIso==='IN'&&data.dialCode==='91';
}
// This decision is pure; the service uses a compare-and-swap write to ensure
// a provisional update cannot race a newer correction or OTP verification.
function provisionalMobileDecision(row,data){
  if(row.mobileVerified||row.linkedUserId){
    d.check(sameMobile(row,data),409,'A verified mobile number cannot be changed here.');
    return 'ignore';
  }
  d.check(row.countryIso===data.countryIso&&row.dialCode===data.dialCode,409,'Registration country cannot be changed here.');
  const previous=storedMobileRevision(row);
  if(data.mobileRevision<previous)return 'ignore';
  if(data.mobileRevision===previous){
    d.check(sameMobile(row,data),409,'A mobile number correction requires the latest registration revision.');
    return 'update';
  }
  d.check(mayCorrectIndian(row,data),409,'Only an unverified Indian mobile number can be corrected here.');
  return 'update';
}
// Called only after OTP proves ownership of the requested Indian mobile.
function verifiedMobileDecision(row,data,phone,userId){
  d.check(data.countryIso==='IN'&&data.dialCode==='91'&&data.phone===phone,403,'Mobile verification does not match this profile.');
  d.check(!row.linkedUserId||String(row.linkedUserId)===String(userId),403,'Mobile verification does not match this profile.');
  if(row.mobileVerified||row.linkedUserId){
    d.check(sameMobile(row,data),403,'A verified mobile number cannot be changed here.');
    return;
  }
  d.check(data.mobileRevision>=storedMobileRevision(row),409,'The mobile number was changed. Request a new OTP for the current number.');
  if(!sameMobile(row,data)){
    d.check(mayCorrectIndian(row,data)&&data.mobileRevision>storedMobileRevision(row),403,'Mobile verification does not match this profile.');
  }
}
module.exports={businessInput,registrationInput,storedMobileRevision,provisionalMobileDecision,verifiedMobileDecision};

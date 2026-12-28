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
  const {registrationKey,name,phone,countryIso,dialCode}=body||{};
  d.check(d.validToken(registrationKey),400,'Invalid registration key.');
  d.check(typeof countryIso==='string'&&/^[A-Z]{2}$/.test(countryIso)&&typeof dialCode==='string'&&/^[1-9]\d{0,2}$/.test(dialCode)&&typeof phone==='string'&&/^\d{4,14}$/.test(phone)&&!/^0+$/.test(phone)&&dialCode.length+phone.length<=15,400,'Enter a valid mobile number.');
  d.check(Object.hasOwn(countryCodes,countryIso)&&countryCodes[countryIso]===dialCode,400,'Invalid country calling code.');
  if(dialCode==='91')d.check(d.phoneNumber(phone)===phone,400,'Enter a valid Indian mobile number.');
  return {id:d.hash(registrationKey),name:d.nameValue(name),phone,countryIso,dialCode,...businessInput(body)};
}
module.exports={businessInput,registrationInput};

'use strict';
// Payment verification foundation only. No checkout or capture endpoint is
// registered by this pilot; do not take customer money for an unfinished app.
const crypto=require('node:crypto');
const d=require('./domain');
function hmac(secret,bytes){
  d.check(typeof secret==='string'&&secret.length>=16,503,'Payment verification unavailable.');
  return crypto.createHmac('sha256',secret).update(bytes).digest('hex');
}
function verifyCheckout(secret,serverOrderId,providerPaymentId,signature){
  if(!/^order_[A-Za-z0-9]+$/.test(serverOrderId||'')||!/^pay_[A-Za-z0-9]+$/.test(providerPaymentId||'')||!d.hex(signature,64))return false;
  return d.safeEq(hmac(secret,serverOrderId+'|'+providerPaymentId),signature);
}
function verifyWebhook(secret,raw,signature){
  return Buffer.isBuffer(raw)&&raw.length<=256*1024&&d.hex(signature,64)&&d.safeEq(hmac(secret,raw),signature);
}
function verifiedPayment(owner,internal,order,payment){
  d.check(d.isId(owner)&&internal?.owner===owner&&internal.amount===d.PRICE_PAISE&&internal.currency===d.CURRENCY&&internal.provider==='razorpay',409,'Purchase does not belong to this cloud account.');
  d.check(order?.id===internal.providerOrderId&&order.amount===d.PRICE_PAISE&&order.currency===d.CURRENCY&&order.status==='paid'&&order.amount_paid===d.PRICE_PAISE,409,'Cloud order is not fully paid.');
  d.check(payment?.order_id===order.id&&payment.amount===d.PRICE_PAISE&&payment.currency===d.CURRENCY&&payment.status==='captured'&&payment.amount_refunded===0&&/^pay_[A-Za-z0-9]+$/.test(payment.id||''),409,'Cloud payment is not captured or has been refunded.');
  return {owner,provider:'razorpay',orderId:order.id,paymentId:payment.id,amount:d.PRICE_PAISE,currency:d.CURRENCY};
}
function annualExpiry(current,now){
  const base=new Date(Math.max(+new Date(current||0),+new Date(now)));
  d.check(Number.isFinite(+base),400,'Invalid renewal date.');
  const targetMonth=base.getUTCMonth();
  const next=new Date(base);next.setUTCFullYear(base.getUTCFullYear()+1);
  // 29 February -> 28 February in non-leap renewal year.
  if(next.getUTCMonth()!==targetMonth)next.setUTCDate(0);
  return next;
}
module.exports={verifyCheckout,verifyWebhook,verifiedPayment,annualExpiry};

const VERSION = 'whatsapp-marketing-v1';
const NOTICE = 'I agree to receive POSIFLOW / Easy Label product offers and marketing messages on WhatsApp at my registered mobile number. Optional; I can withdraw at any time in settings.';
function eligible(user) {
 const c=user.whatsappMarketing;
 return Boolean(c?.optedIn === true && c.noticeVersion === VERSION && c.recordedAt && /^[6-9]\d{9}$/.test(user.phone || '') && c.phone === user.phone);
}
module.exports={VERSION,NOTICE,eligible};

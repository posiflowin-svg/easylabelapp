'use strict';
const crypto=require('node:crypto'),d=require('../cloud-premium/domain'),v=require('./domain');
// All state transitions use an owner-keyed version CAS. Never hold a Mongo
// transaction open during an external payment request. Ambiguous create errors
// retain the reference and only perform lookups on subsequent attempts.
function engine(repo,provider,clock=Date.now){
 const update=async(owner,state,next)=>{
   d.check(await repo.cas(owner,state.version,next),409,'Account changed on another device. Refresh and try again.');
   return {...next,version:state.version+1};
 };
 async function reconcile(owner){
   let state=await repo.read(owner);
   const p=state.pending;
   if(p){
     const link=p.linkId?await provider.link(p.linkId):await provider.find(p.ref);
     if(link){
       v.linkMatches(p,link);
       if(link.status==='paid'){
         const id=link.payments?.[0]?.payment_id;
         const grant=v.paidGrant(p,link,await provider.payment(id));
         const next=v.applyGrant(state,grant,clock());
         d.check(next,409,'Duplicate test payment requires review.');
         state=await update(owner,state,next);
       }else if(['expired','cancelled'].includes(link.status)&&link.amount_paid===0){
         state=await update(owner,state,{...state,pending:null});
       }else if(!p.linkId){
         d.check(v.safeLink(link.short_url),503,'Invalid test checkout address.');
         state=await update(owner,state,{...state,pending:{...p,linkId:link.id,url:link.short_url}});
       }
     }
   }
   // For this small staging allowlist, verify each recorded grant on demand.
   // A refund or invalidated captured payment suspends all cloud access;
   // do not alter/delete any synced workspace. No automatic reinstatement.
   if(!state.suspended){
     const payments=await Promise.all(state.grants.map(g=>provider.payment(g.paymentId)));
     if(payments.some((payment,i)=>!v.validPayment(payment,state.grants[i].paymentId))){
       state=await update(owner,state,{...state,suspended:true});
     }
   }
   return state;
 }
 function view(state){
   const right=v.entitlement(state,clock());
   const pending=state.pending;
   return {...right,mode:'cloud-premium-stage-v4',testMode:true,pricePaise:d.PRICE_PAISE,currency:d.CURRENCY,
     purchaseAvailable:!state.suspended&&state.grants.length<4&&!pending,
     checkoutPending:!!pending,checkoutUrl:!state.suspended&&pending&&v.safeLink(pending.url)?pending.url:null,
     available:right.active,maxBytes:4*1024*1024};
 }
 async function create(owner){
   let state=await reconcile(owner);
   d.check(!state.suspended,409,'Test subscription suspended. Contact support.');
   if(state.pending)return view(state);
   d.check(!state.suspended&&state.grants.length<4,409,'Test subscription requires review.');
   const pending={ref:'pbk_'+crypto.randomBytes(16).toString('hex'),createdAt:new Date(clock()).toISOString()};
   state=await update(owner,state,{...state,pending});
   const link=await provider.create(pending); // never repeat POST after unknown result
   v.linkMatches(pending,link);
   d.check(link.status==='created'&&link.amount_paid===0&&v.safeLink(link.short_url),503,'Test checkout could not be opened.');
   state=await update(owner,state,{...state,pending:{...pending,linkId:link.id,url:link.short_url}});
   return view(state);
 }
 async function active(owner){
   const state=await reconcile(owner);
   d.check(v.entitlement(state,clock()).active,403,'An active test subscription is required. Renew to resume cloud sync.');
   return state;
 }
 return {status:async owner=>view(await reconcile(owner)),create,active};
}
module.exports={engine};

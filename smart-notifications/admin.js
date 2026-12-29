'use strict';
const $=id=>document.getElementById(id),base='/api/smart-notifications/v1/admin';
let config,products=[],selected=null,artUrl=null;
function note(msg,error=false){$('notice').hidden=false;$('notice').textContent=msg;$('notice').classList.toggle('error',error);}
async function api(path,options={}){const r=await fetch(base+path,{credentials:'same-origin',...options});const j=await r.json().catch(()=>({}));if(!r.ok)throw Error(j.error||'Request failed. Check administrator session.');return j;}
const json=body=>({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
function option(select,value,label){const o=document.createElement('option');o.value=value;o.textContent=label;select.append(o);}
function textElement(tag,text,cls){const el=document.createElement(tag);el.textContent=text;if(cls)el.className=cls;return el;}
function btn(label,fn){const b=textElement('button',label);b.type='button';b.onclick=async()=>{b.disabled=true;try{await fn();}catch(e){note(e.message,true);}finally{b.disabled=false;}};return b;}
function indiaLocal(ts){return new Date(ts+19800000).toISOString().slice(0,16);}
function indiaDisplay(ts){return new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'medium',timeStyle:'short'}).format(new Date(ts));}
const targetNames={none:'Notification centre',label_designer:'Label Designer',quick_billing:'Quick Billing',templates:'Templates',printer_connection:'Printer Connection',shop:'Shop',shop_category:'Shop category',shop_product:'Shop product',projects:'Saved projects',guide:'User guide'};
function targetChanged(){const el=$('value');el.replaceChildren();el.disabled=true;el.required=false;
  if($('target').value==='shop_category'){el.disabled=false;el.required=true;option(el,'','Choose category');for(const c of config.categories)option(el,c,c);}
  if($('target').value==='shop_product'){el.disabled=false;el.required=true;option(el,'','Choose active product');for(const p of products)option(el,p.id,p.name+' · '+p.category);}
  $('previewAction').hidden=$('target').value==='none';
}
function subChanged(){const el=$('businessSubcategory');el.replaceChildren();option(el,'','Any subcategory');for(const s of config.taxonomy[$('businessCategory').value]||[])option(el,s,s);}
function preview(){$('previewTitle').textContent=$('title').value||'Your notification title';$('previewBody').textContent=$('body').value||'Your message appears here.';$('guidePreview').hidden=$('mascot').value==='none';$('guidePreview').src='/api/smart-notifications/v1/'+($('mascot').value==='welcome'?'welcome.png':'guide.png');}
function artwork(){if(artUrl)URL.revokeObjectURL(artUrl);const f=$('image').files[0];$('previewArt').hidden=!f;if(f){artUrl=URL.createObjectURL(f);$('previewArt').src=artUrl;}}
async function loadConfig(){config=await api('/config');products=(await api('/products')).products;
  for(const p of ['android','ios'])$(p).textContent=(config.devices.find(v=>v._id===p)?.count||0).toLocaleString('en-IN');
  $('legacy').textContent=config.legacy.toLocaleString('en-IN');$('firebase').textContent=config.firebase?'Ready':'Setup needed';
  $('target').replaceChildren();for(const t of config.targets)option($('target'),t,targetNames[t]||t);
  for(const c of Object.keys(config.taxonomy))option($('businessCategory'),c,c);
  targetChanged();subChanged();
}
async function stats(id,name){selected={id,name};$('statsTitle').textContent=name;const v=await api('/campaigns/'+id+'/stats?range='+$('range').value);
  const fields=[['Accepted',v.accepted],['Open rate',v.openRate+'%'],['Action clicks',v.clicked],['In-app shown',v.inAppShown],['Opened',v.opened],['Click rate',v.clickRate+'%'],['Viewers',v.productViews],['Cart users',v.cartAdds],['Orders',v.orders],['Order value','₹'+(v.orderValue/100).toLocaleString('en-IN')],['Failed',v.failed],['Unknown',v.unknown]];
  $('metrics').replaceChildren();for(const [label,n] of fields){const box=document.createElement('div');box.append(textElement('small',label),textElement('b',String(n)));$('metrics').append(box);}
  $('platformStats').replaceChildren();for(const [key,p] of Object.entries(v.platforms))$('platformStats').append(textElement('p',key.toUpperCase()+' · '+p.accepted+' accepted · '+p.opened+' opens · '+p.clicked+' clicks'));
}
async function history(){const j=await api('/campaigns');$('history').replaceChildren();
  for(const c of j.campaigns){const tr=$('history').insertRow(),a=tr.insertCell();a.append(textElement('strong',c.name),textElement('div',c.title,'hint'));tr.insertCell().textContent=[c.platform,c.businessCategory,c.verification].filter(Boolean).join(' · ');
    tr.insertCell().append(textElement('span',c.status,'pill'));tr.insertCell().textContent=indiaDisplay(c.scheduleAt)+' / '+indiaDisplay(c.expiresAt);
    const actions=tr.insertCell();actions.className='row';
    actions.append(btn('Analytics',()=>stats(c.id,c.name)),btn('Preview audience',async()=>{const x=await api('/campaigns/'+c.id+'/preview');note(x.eligible.toLocaleString('en-IN')+' currently eligible V2 installations'+(x.quietHours?' · promotional quiet hours, will wait':'')+'.');}));
    if(c.status==='draft'){for(const [action,label] of [['send','Send now'],['schedule','Schedule']])actions.append(btn(label,async()=>{const x=await api('/campaigns/'+c.id+'/preview');if(!confirm(label+' this campaign? Currently eligible: '+x.eligible+'. Only opted-in V2 installations will receive it.'))return;await api('/campaigns/'+c.id+'/action',json({action}));note('Campaign queued.');await history();}));}
    if(['scheduled','draft'].includes(c.status))actions.append(btn('Cancel',async()=>{if(!confirm('Cancel remaining sends?'))return;await api('/campaigns/'+c.id+'/action',json({action:'cancel'}));await history();}));
    actions.append(btn('Test device',async()=>{const testCode=prompt('Enter the exact test code shown in the Flutter Notification settings.');if(!testCode)return;await api('/campaigns/'+c.id+'/action',json({action:'test',testCode:testCode.trim().toLowerCase()}));note('Single-device test queued. Separate from live campaign statistics.');}));
  }
  if(!j.campaigns.length){const tr=$('history').insertRow();const td=tr.insertCell();td.colSpan=5;td.textContent='No campaigns yet.';}
}
$('scheduleAt').value=indiaLocal(Date.now());$('expiresAt').value=indiaLocal(Date.now()+86400000);
$('title').oninput=preview;$('body').oninput=preview;$('mascot').onchange=preview;$('image').onchange=artwork;$('target').onchange=targetChanged;$('businessCategory').onchange=subChanged;
$('form').onsubmit=async e=>{e.preventDefault();const b=e.submitter;b.disabled=true;try{const data=new FormData($('form'));for(const k of ['scheduleAt','expiresAt'])data.set(k,new Date(data.get(k)+':00+05:30').toISOString());await api('/campaigns',{method:'POST',body:data});note('Draft saved. Preview the audience or test a device before sending.');await history();}catch(err){note(err.message,true);}finally{b.disabled=false;}};
$('reload').onclick=()=>history().catch(e=>note(e.message,true));$('refreshStats').onclick=()=>selected&&stats(selected.id,selected.name).catch(e=>note(e.message,true));$('range').onchange=$('refreshStats').onclick;
loadConfig().then(history).catch(e=>note(e.message,true));

'use strict';
const {Registration,ready}=require('./models');
const escape=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const path='/api/account/v1/admin/registrations';
async function renderRegistrations(req,res){
  await ready();
  const status=['verified','unverified'].includes(req.query.status)?req.query.status:'all';
  const filter=status==='all'?{}:{mobileVerified:status==='verified'};
  const requested=Number(req.query.page||1);
  const page=Number.isSafeInteger(requested)?Math.max(1,Math.min(requested,10000)):1;
  const size=50;
  const [rows,total,verified,unverified]=await Promise.all([
    Registration.find(filter).sort({createdAt:-1}).skip((page-1)*size).limit(size)
      .select('name phone dialCode countryIso mobileVerified businessCategory businessSubcategory verifiedAt createdAt -_id').lean(),
    Registration.countDocuments(filter),Registration.countDocuments({mobileVerified:true}),Registration.countDocuments({mobileVerified:false})]);
  const link=p=>path+'?status='+status+'&page='+p;
  res.type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Easy Label registrations</title><style>
  *{box-sizing:border-box}body{font:15px system-ui,sans-serif;background:#f4f6fa;color:#17233c;margin:0}header{background:#17233c;color:#fff;padding:20px 5vw;display:flex;justify-content:space-between;align-items:center}header a{color:#fff;text-decoration:none}main{max-width:1400px;margin:28px auto;padding:0 22px}h1{margin:0 0 6px;font-size:27px}p{color:#64748b;margin:0 0 20px}.summary{display:flex;gap:14px;flex-wrap:wrap;margin-bottom:20px}.summary div{flex:1;min-width:160px;background:#fff;padding:18px;border:1px solid #e4e8ef;border-radius:15px}.summary strong{display:block;font-size:29px;margin-top:5px}.filters{display:flex;gap:8px;margin:18px 0}.filters a,.paging a{padding:10px 15px;background:white;border:1px solid #e4e8ef;border-radius:9px;text-decoration:none;color:#17233c}.filters .active{background:#ff681c;color:white;border-color:#ff681c}.table{overflow:auto;border:1px solid #e4e8ef;border-radius:15px;background:#fff}table{width:100%;border-collapse:collapse;min-width:780px}td,th{text-align:left;padding:13px;border-bottom:1px solid #edf0f5}th{background:#f8f9fb;color:#64748b;font-size:12px}.verified,.unverified{display:inline-block;border-radius:7px;padding:5px 9px;font-weight:700;font-size:12px}.verified{background:#e5f5e9;color:#147a40}.unverified{background:#fff0dd;color:#9a531b}.paging{display:flex;gap:12px;align-items:center;margin-top:16px}small{color:#64748b}</style></head><body>
  <header><strong>POSIFLOW · Easy Label</strong><a href="/">Main administration</a></header><main><h1>Mobile registrations</h1><p>Profiles submitted in the new app. Unverified registrations do not grant access to customer accounts.</p>
  <div class="summary"><div>Total registrations<strong>${verified+unverified}</strong></div><div>Verified<strong>${verified}</strong></div><div>Unverified<strong>${unverified}</strong></div></div>
  <nav class="filters">${['all','verified','unverified'].map(s=>`<a class="${s===status?'active':''}" href="${path}?status=${s}">${s[0].toUpperCase()+s.slice(1)}</a>`).join('')}</nav>
  <div class="table"><table><thead><tr><th>NAME</th><th>MOBILE</th><th>STATUS</th><th>BUSINESS CATEGORY</th><th>SUBCATEGORY</th><th>REGISTERED</th></tr></thead><tbody>${rows.map(r=>`<tr><td>${escape(r.name)}</td><td>+${escape(r.dialCode)} ${escape(r.phone)}<br><small>${escape(r.countryIso)}</small></td><td><span class="${r.mobileVerified?'verified':'unverified'}">${r.mobileVerified?'Verified':'Unverified'}</span></td><td>${escape(r.businessCategory||'Not selected')}</td><td>${escape(r.businessSubcategory||'—')}</td><td>${escape(r.createdAt?.toISOString().slice(0,10)||'—')}</td></tr>`).join('')||'<tr><td colspan="6">No matching registrations.</td></tr>'}</tbody></table></div><div class="paging">${page>1?`<a href="${link(page-1)}">Previous</a>`:''}<small>Page ${page} · ${total} registrations</small>${page*size<total?`<a href="${link(page+1)}">Next</a>`:''}</div></main></body></html>`);
}
module.exports={renderRegistrations};

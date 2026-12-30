'use strict';
const d=require('./domain');
const m=require('./models');
function shell({enabled,workspaces=0,devices=0,events=0,bytes=0,error=false}){
  const money='₹5,999';
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>PosiBook Cloud Premium — Pilot</title><style>body{margin:0;background:#f4f6fa;font:15px system-ui;color:#17233c}main{max-width:1100px;margin:32px auto;padding:0 20px}header{background:#12223b;color:#fff;border-radius:24px;padding:32px}h1{margin:12px 0 6px;font-size:34px}p{line-height:1.5}small{color:#ffb382;font-weight:700}a{color:#e35b0b;font-weight:700}section{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:14px;margin:20px 0}article{background:#fff;border:1px solid #e4e9f1;padding:20px;border-radius:18px}strong{font-size:30px;display:block;margin-top:8px}.note{background:#fff4e8;border-radius:15px;padding:18px}</style></head><body><main><p><a href="/">← Admin dashboard</a></p><header><small>PRIVATE TEST ENVIRONMENT</small><h1>PosiBook Cloud Premium</h1><p>Proposed annual price: '+money+' · Customer purchasing disabled</p><p>'+ (enabled?'Synthetic pilot configured':'Pilot disabled')+'</p></header><section><article>Pilot workspaces<strong>'+workspaces+'</strong></article><article>Authorized devices<strong>'+devices+'</strong></article><article>Recorded changes<strong>'+events+'</strong></article><article>History usage<strong>'+Math.round(bytes/1024)+' KB</strong></article></section><div class="note">'+(error?'Metrics unavailable. Check the separate pilot database configuration.':'This page shows operational counts only. No real billing data, customer details, payment collection, or production cloud activation.')+'</div></main></body></html>';
}
async function page(req,res){
  res.set('Cache-Control','no-store');res.set('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'");
  const cfg=d.pilotConfig();
  if(!cfg)return res.type('html').send(shell({enabled:false}));
  try{
    await m.ready();
    const ids=[...cfg.ids];
    const rows=await m.Workspace.aggregate([{$match:{_id:{$in:ids}}},{$group:{_id:null,count:{$sum:1},events:{$sum:'$sequence'},bytes:{$sum:'$historyBytes'}}}]);
    const r=rows[0]||{};
    const devices=await m.Device.countDocuments({owner:{$in:ids},revoked:false});
    res.type('html').send(shell({enabled:true,workspaces:r.count||0,devices,events:r.events||0,bytes:r.bytes||0}));
  }catch(_){res.status(503).type('html').send(shell({enabled:true,error:true}));}
}
module.exports={page};

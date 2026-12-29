'use strict';
const api='/api/popup-ads/v1/admin',$=id=>document.getElementById(id);
const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;};
let data,selected=1,urls=[],analyticsRange='today';
async function request(path,options={}){const res=await fetch(api+path,{credentials:'same-origin',...options});const j=await res.json().catch(()=>({}));if(!res.ok)throw new Error(j.message||'Request failed ('+res.status+').');return j;}
function select(options,value){const n=el('select');for(const [v,label] of options){const o=el('option','',label);o.value=v;n.append(o);}n.value=value;return n;}
function input(type,value,options={}){const n=el('input');n.type=type;n.value=value??'';Object.assign(n,options);return n;}
function field(label,n,hint){const box=el('label','field',label);box.append(n);if(hint)box.append(el('small','',hint));return box;}
function grid(...children){const n=el('div','grid');n.append(...children);return n;}
function section(title){const n=el('section','section');n.append(el('h2','',title));return n;}
function analyticsPanel(campaign){
  const box=el('section','analytics'),top=el('div','analytics-top'),title=el('div');
  title.append(el('h2','','Campaign performance'),el('p','','Actual views and taps · India time'));
  const controls=el('div','analytics-controls'),range=select([['today','Today'],['7d','Last 7 days'],['30d','Last 30 days'],['all','All time']],analyticsRange);
  range.setAttribute('aria-label','Analytics period');
  const refresh=el('button','analytics-refresh','Refresh');refresh.type='button';
  controls.append(range,refresh);top.append(title,controls);box.append(top);
  const content=el('div','analytics-body'),notice=el('p','analytics-notice');notice.setAttribute('role','status');box.append(content,notice);
  const nf=new Intl.NumberFormat('en-IN'),fmt=n=>nf.format(Number(n)||0),pct=n=>Number(n||0).toFixed(2)+'%';
  let version=0;
  async function refreshStats(){
    const req=++version;refresh.disabled=true;notice.textContent='Loading campaign performance…';content.replaceChildren();
    try{
      const result=await request('/analytics/'+encodeURIComponent(campaign.id)+'?range='+encodeURIComponent(range.value));
      if(req!==version||!box.isConnected)return;
      const summary=el('div','analytics-metrics');
      for(const [label,value] of [['Impressions',fmt(result.impressions)],['Clicks',fmt(result.clicks)],['Click-through rate',pct(result.ctr)]]){
        const tile=el('div','analytics-metric');tile.append(el('span','',label),el('strong','',value));summary.append(tile);
      }
      const table=el('table','analytics-table'),head=el('thead'),hr=el('tr');
      for(const label of ['Platform','Impressions','Clicks','CTR']){const th=el('th','',label);th.scope='col';hr.append(th);}
      head.append(hr);const body=el('tbody'),names={android:'Android',ios:'iOS',windows:'Windows',macos:'macOS',linux:'Linux'};
      for(const p of result.platforms||[]){
        if(p.platform==='linux'&&!p.impressions)continue;
        const row=el('tr');
        for(const v of [names[p.platform]||p.platform,fmt(p.impressions),fmt(p.clicks),pct(p.ctr)])row.append(el('td','',v));
        body.append(row);
      }
      table.append(head,body);const scroll=el('div','analytics-table-wrap');scroll.append(table);
      content.append(summary,scroll);
      const period=result.period;notice.textContent=(period.start?period.start+' to '+period.end:'Through '+period.end)+' · Phase 157+ app activity only. Clicks count once per impression.';
    }catch(err){if(req===version&&box.isConnected)notice.textContent='Analytics unavailable: '+err.message;}
    finally{if(req===version)refresh.disabled=false;}
  }
  range.onchange=()=>{analyticsRange=range.value;void refreshStats();};refresh.onclick=()=>void refreshStats();
  // The panel is appended by render before the asynchronous response resolves.
  void refreshStats();return box;
}

function render(){
  urls.forEach(URL.revokeObjectURL);urls=[];
  const slots=new Map(data.slots.map(s=>[s.slot,s]));
  $('count').textContent=data.slots.filter(s=>s.active).length+' published / 10 slots';
  $('slots').replaceChildren(...Array.from({length:10},(_,i)=>{
    const slot=i+1,s=slots.get(slot),b=el('button','slot'+(slot===selected?' selected':''));b.type='button';
    b.append(el('b','',s?.name||'New campaign '+slot),el('small','',s?(s.active?'Published':'Draft')+' · slot '+slot:'Empty slot'));
    b.onclick=()=>{selected=slot;render();};return b;
  }));
  const old=slots.get(selected),form=el('form');form.append(el('h2','',old?'Edit campaign':'Create campaign'));
  if(old)form.append(analyticsPanel(old));
  const name=input('text',old?.name,{required:true,maxLength:80,placeholder:'e.g. Thermal roll offer'});
  const target=select(Object.entries(data.targets),old?.target||'shop');
  const category=select(data.categories.map(c=>[c,c]),old?.category||data.categories[0]);if(!category.value)category.value=data.categories[0];
  const categoryField=field('Shop category',category);
  const showCategory=()=>categoryField.style.display=target.value==='shop_category'?'flex':'none';
  target.onchange=showCategory;showCategory();
  form.append(grid(field('Campaign name',name),field('Tap opens',target)),categoryField);
  const artwork=section('Campaign artwork'),images=el('div','artwork'),files={};
  for(const v of ['mobile','landscape']){
    const box=el('div'),preview=el('div','preview'+(v==='landscape'?' wide':'')),file=input('file','',{accept:'image/jpeg,image/png,image/webp'});files[v]=file;
    function show(src){preview.replaceChildren();if(src){const img=el('img');img.src=src;img.alt=v+' ad preview';preview.append(img);}else preview.textContent='No image uploaded';}
    const existing=old?.[v]?api+'/preview/'+selected+'/'+old.id+'/'+v+'/'+old[v].hash:null;show(existing);
    file.onchange=()=>{if(file.files[0]){const url=URL.createObjectURL(file.files[0]);urls.push(url);show(url);}else show(existing);};
    box.append(el('h2','',v==='mobile'?'Android / iOS':'Windows / Mac'),preview,field('Upload image',file,v==='mobile'?'1080 × 1920 (portrait)':'1920 × 1080 (landscape)'));images.append(box);
  }
  artwork.append(images,el('p','','WebP recommended. JPG, PNG and WebP up to 2 MB each. Images remain unchanged when editing rules.'));form.append(artwork);
  const rules=section('Display rules');
  const audience=select(Object.entries(data.audiences),old?.audience||'all');
  const priority=input('number',old?.priority??50,{required:true,min:1,max:100,step:1});
  const repeat=input('number',old?.repeatDays??1,{required:true,min:0,max:365,step:1});
  const daily=input('number',old?.minDailyCopies??0,{required:true,min:0,max:1000000,step:1});
  const total=input('number',old?.minTotalCopies??0,{required:true,min:0,max:100000000,step:1});
  const start=input('date',old?.start),end=input('date',old?.end);
  rules.append(grid(field('Show on devices',audience),field('Priority',priority,'Higher number wins when multiple ads qualify.')),
    grid(field('Start date (IST)',start,'Leave blank to start immediately.'),field('End date (IST)',end,'Inclusive; blank = no end date.')));
  const days=el('div','days'),checks=[];
  ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].forEach((day,i)=>{const c=input('checkbox',i+1,{checked:!old||old.weekdays.includes(i+1)});checks.push(c);const l=el('label');l.append(c,document.createTextNode(day));days.append(l);});
  rules.append(field('Allowed weekdays',days),grid(field('Repeat every N days',repeat,'1 = daily; 0 = once ever on this device.'),field('Minimum copies today',daily,'0 = any activity; 500 = at least 500 successful submissions today.')),
    field('Minimum lifetime copies',total,'0 = any activity; counts start with this app update.'));
  form.append(rules);
  const active=input('checkbox','',{checked:old?.active??false}),action=el('div','actions'),label=el('label');label.append(active,document.createTextNode('Publish campaign'));
  const save=el('button','','Save campaign');save.type='submit';const del=el('button','secondary','Delete');del.type='button';del.hidden=!old;
  const status=el('p','status');status.setAttribute('role','status');action.append(label,save,del);form.append(action,status);
  const busy=v=>{save.disabled=v;del.disabled=v;};
  function failure(err){status.className='status error';status.textContent=err.message;}
  form.onsubmit=async e=>{e.preventDefault();busy(true);try{
    const weekdays=checks.filter(c=>c.checked).map(c=>c.value).join(',');if(!weekdays)throw new Error('Select at least one weekday.');
    const body=new FormData();for(const [k,v] of Object.entries({name:name.value,target:target.value,category:category.value,audience:audience.value,priority:priority.value,repeatDays:repeat.value,minDailyCopies:daily.value,minTotalCopies:total.value,start:start.value,end:end.value,weekdays,active:String(active.checked)}))body.set(k,v);
    for(const [v,f] of Object.entries(files))if(f.files[0]){if(f.files[0].size>2*1024*1024)throw new Error('Each image must be below 2 MB.');body.set(v,f.files[0]);}
    await request('/slots/'+selected,{method:'PUT',body});await load('Campaign saved.');}catch(err){failure(err);}finally{busy(false);}};
  del.onclick=async()=>{if(!confirm('Delete this campaign and its images?'))return;busy(true);try{await request('/slots/'+selected,{method:'DELETE'});await load('Campaign deleted.');}catch(err){failure(err);}finally{busy(false);}};
  $('editor').replaceChildren(form);
}
async function load(message=''){try{data=await request('/slots');render();$('global').textContent=message;}catch(err){$('global').textContent=err.message;}}
load();

'use strict';
const api='/api/home-banners/v1/admin';
const $=(id)=>document.getElementById(id);
const el=(tag,cls,txt)=>{const node=document.createElement(tag);if(cls)node.className=cls;if(txt!==undefined)node.textContent=txt;return node;};
async function request(url,options={}) {
  const res=await fetch(api+url,{credentials:'same-origin',...options});
  const result=await res.json().catch(()=>({}));
  if(!res.ok)throw new Error(result.message||'Request failed ('+res.status+').');
  return result;
}
function select(options,value) {
  const node=el('select');
  for(const [key,label] of options){const opt=el('option','',label);opt.value=key;node.append(opt);}
  node.value=value;return node;
}
function field(label,node){const box=el('label','field',label);box.append(node);return box;}
function card(index,existing,targets,categories) {
  const slot=el('form','slot'), head=el('div','head'), status=el('span','status'+(existing?.active?' live':''),existing?(existing.active?'Published':'Draft'):'Empty');
  head.append(el('h2','', 'Banner '+index),status);slot.append(head);
  const files={},objectUrls=[],images=el('div','images');
  for(const variant of ['mobile','landscape']){
    const wrap=el('div'), preview=el('div','preview'+(variant==='landscape'?' wide':'')), file=el('input');
    file.type='file';file.accept='image/jpeg,image/png,image/webp';
    const old=existing?.[variant];
    function show(url){preview.replaceChildren();if(url){const img=el('img');img.src=url;img.alt=variant+' image preview';preview.append(img);}else preview.textContent='No image uploaded';}
    show(old?api+'/preview/'+index+'/'+variant+'/'+old.hash:null);
    file.addEventListener('change',()=>{if(file.files[0]){const url=URL.createObjectURL(file.files[0]);objectUrls.push(url);show(url);}else show(old?api+'/preview/'+index+'/'+variant+'/'+old.hash:null);});
    files[variant]=file;wrap.append(el('label','',variant==='mobile'?'Mobile image':'Desktop / Mac image'),preview,file);images.append(wrap);
  }
  slot.append(images);
  const name=el('input');name.type='text';name.maxLength=80;name.placeholder='Optional admin-only name';name.value=existing?.name||'';
  const target=select(Object.entries(targets),existing?.target||'shop');
  const category=select(categories.map(c=>[c,c]),existing?.category||categories[0]);if(!category.value)category.value=categories[0];
  const catField=field('Shop category',category);
  const fields=el('div','fields');fields.append(field('Banner name',name),field('Tap opens',target));slot.append(fields,catField);
  function changeTarget(){catField.style.display=target.value==='shop_category'?'flex':'none';}
  target.addEventListener('change',changeTarget);changeTarget();
  const actions=el('div','actions'), active=el('input'), toggle=el('label','toggle');active.type='checkbox';active.checked=existing?.active??true;toggle.append(active,document.createTextNode('Publish banner'));
  const save=el('button','','Save banner');save.type='submit';const remove=el('button','secondary','Delete');remove.type='button';remove.hidden=!existing;
  const msg=el('div','message');msg.setAttribute('role','status');
  actions.append(toggle,save,remove);slot.append(actions,msg);
  function busy(v){save.disabled=v;remove.disabled=v;}
  function error(err){msg.className='message error';msg.textContent=err.message;}
  slot.addEventListener('submit',async e=>{
    e.preventDefault();busy(true);msg.textContent='';
    try{
      const data=new FormData();
      data.set('name',name.value);data.set('target',target.value);data.set('category',category.value);data.set('active',String(active.checked));
      for(const variant of Object.keys(files)){const f=files[variant].files[0];if(f){if(f.size>2*1024*1024)throw new Error('Each image must be up to 2 MB.');data.set(variant,f);}}
      await request('/slots/'+index,{method:'PUT',body:data});objectUrls.forEach(URL.revokeObjectURL);await load('Banner '+index+' saved.');
    }catch(err){error(err);}finally{busy(false);}
  });
  remove.addEventListener('click',async()=>{if(!confirm('Delete banner '+index+' and both uploaded images?'))return;busy(true);try{await request('/slots/'+index,{method:'DELETE'});objectUrls.forEach(URL.revokeObjectURL);await load('Banner '+index+' deleted.');}catch(err){error(err);}finally{busy(false);}});
  return slot;
}
async function load(message='') {
  try{const data=await request('/slots');$('count').textContent=data.slots.filter(s=>s.active).length+' / 10 published';$('global').textContent=message;
    const slots=new Map(data.slots.map(s=>[s.slot,s]));$('slots').replaceChildren(...Array.from({length:10},(_,i)=>card(i+1,slots.get(i+1),data.targets,data.categories)));
  }catch(err){$('global').textContent=err.message;$('count').textContent='Unavailable';}
}
load();

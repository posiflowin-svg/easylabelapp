'use strict';
const $=id=>document.getElementById(id);
const base='/api/shop/v1/admin';
const categoryNames=['Label printers','Receipt & mobile printers','Thermal & label rolls','Barcode scanners','POS & accessories'];
let products=[],editing=null,gallery=[],uploading=0,saving=false;
const money=n=>'₹'+(n/100).toLocaleString('en-IN',{maximumFractionDigits:2,minimumFractionDigits:0});
const media=id=>base+'/media/'+encodeURIComponent(id);
function make(tag,text,cls){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;}
function button(text,handler,cls='compact'){const b=make('button',text,cls);b.type='button';b.addEventListener('click',()=>Promise.resolve().then(handler).catch(e=>notice(e.message,'error')));return b;}
function td(tr,content){const el=tr.insertCell();if(content instanceof Node)el.append(content);else el.textContent=content??'';return el;}
function note(el,msg,kind='error'){el.hidden=!msg;el.className='notice '+kind;el.textContent=msg||'';}
function notice(msg,kind){note($('notice'),msg,kind);}
function editorNotice(msg){note($('editorNotice'),msg,'error');}
async function api(path,options={}){
  const res=await fetch(base+path,{...options,credentials:'same-origin',headers:{...(options.body instanceof FormData?{}:{'Content-Type':'application/json'}),...(options.headers||{})}});
  let payload;try{payload=await res.json();}catch(_){throw Error('Invalid server response. Check backend deployment.');}
  if(res.status===401){location.assign('/admin-login');throw Error('Please sign in again.');}
  if(!res.ok)throw Error(payload.error||payload.message||'Request failed.');
  return payload;
}
function safe(fn){return (...a)=>Promise.resolve().then(()=>fn(...a)).catch(e=>notice(e.message,'error'));}
function option(select,label,value=label){const o=make('option',label);o.value=value;select.append(o);}
categoryNames.forEach(x=>{option($('category'),x);option($('categoryFilter'),x);});
function renderProducts(){
  $('total').textContent=products.length;$('published').textContent=products.filter(p=>p.active).length;
  $('outOfStock').textContent=products.flatMap(p=>p.variants).filter(v=>v.active&&v.stock===0).length;
  const q=$('search').value.trim().toLowerCase(),cat=$('categoryFilter').value,st=$('statusFilter').value;
  const rows=products.filter(p=>(!cat||cat===p.category)&&(!st||(st==='live')===p.active)&&(!q||(p.name+' '+p.category+' '+p.variants.map(v=>v.sku+' '+v.name).join(' ')).toLowerCase().includes(q)));
  $('productRows').replaceChildren();$('empty').hidden=rows.length!==0;
  for(const p of rows){
    const r=$('productRows').insertRow(),prod=make('div',undefined,'prod');
    if(p.gallery?.[0]){const im=make('img',undefined,'photo');im.src=media(p.gallery[0]);im.alt='';im.loading='lazy';prod.append(im);}
    const info=make('div');info.append(make('b',p.name),make('small',p.variants.length+' SKU'+(p.variants.length!==1?'s':'')));prod.append(info);
    td(r,prod);td(r,p.category);const prices=p.variants.map(v=>v.price);td(r,(prices.length>1?'From ':'')+money(Math.min(...prices)));
    td(r,p.variants.reduce((n,v)=>n+v.stock,0));
    const flags=make('div',undefined,'toolbar');flags.append(make('span',p.active?'Published':'Draft / hidden','pill '+(p.active?'live':'')));if(p.featured)flags.append(make('span','Featured','pill warn'));td(r,flags);
    const actions=make('div',undefined,'toolbar');actions.append(button('Edit',()=>openExisting(p.id)));
    if(p.active)actions.append(button('Hide',async()=>{if(!confirm('Hide this product from the new shop? Existing order records will be preserved.'))return;await api('/products/'+p.id+'/archive',{method:'POST',body:JSON.stringify({expectedRevision:p.revision})});await loadProducts();notice('Product hidden.','ok');}));td(r,actions);
  }
}
async function loadProducts(){products=(await api('/products')).products;renderProducts();}
async function openExisting(id){const p=await api('/products/'+id);openEditor(p);}
function pairsToText(x){return Object.entries(x||{}).map(([k,v])=>k+': '+v).join('\n');}
function textToPairs(x){
  const out=Object.create(null);
  for(const l of splitLines(x)){const i=l.indexOf(':');if(i<=0||!l.slice(i+1).trim())throw Error('Use Name: Value on each specification or attribute line.');const k=l.slice(0,i).trim();if(Object.hasOwn(out,k))throw Error('Duplicate specification: '+k);out[k]=l.slice(i+1).trim();}
  return out;
}
const splitLines=t=>t.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
function openEditor(p=null){
  if($('editor').open)return;
  editing=p;gallery=[...(p?.gallery||[])];$('productForm').reset();
  $('editorTitle').textContent=p?'Edit product':'Add product';
  for(const k of ['name','subtitle','description'])$(k).value=p?.[k]||'';
  $('category').value=p?.category||categoryNames[0];$('highlights').value=(p?.highlights||[]).join('\n');$('compatibility').value=(p?.compatibility||[]).join('\n');$('specs').value=pairsToText(p?.specs);
  $('sortOrder').value=p?.sortOrder||0;$('active').checked=!!p?.active;$('featured').checked=!!p?.featured;
  $('variants').replaceChildren();for(const v of p?.variants||[{name:'Standard',sku:'',price:0,mrp:0,stock:0,active:true}])addVariant(v);
  renderGallery();editorNotice('');$('uploadStatus').textContent='';$('editor').showModal();
}
function closeEditor(){if(uploading||saving){editorNotice('Please wait until the upload or save is complete.');return;}$('editor').close();}
function renderGallery(){
  $('gallery').replaceChildren();
  gallery.forEach((id,i)=>{
    const tile=make('div',undefined,'media-tile'),img=make('img');img.src=media(id);img.alt='Product photo '+(i+1);tile.append(img);
    if(i===0)tile.append(make('span','Main','main'));
    const t=make('div',undefined,'tools');
    const left=button('←',()=>{if(i>0){[gallery[i-1],gallery[i]]=[gallery[i],gallery[i-1]];renderGallery();}});left.title='Move earlier';left.disabled=i===0;
    const right=button('→',()=>{if(i<gallery.length-1){[gallery[i+1],gallery[i]]=[gallery[i],gallery[i+1]];renderGallery();}});right.title='Move later';right.disabled=i===gallery.length-1;
    const del=button('×',()=>{gallery.splice(i,1);renderGallery();});del.title='Remove photo';t.append(left,right,del);tile.append(t);$('gallery').append(tile);
  });
}
function field(parent,label,key,value,type='text',cls=''){
  const wrap=make('div',undefined,'field '+cls),lab=make('label',label),input=make('input');input.type=type;input.dataset.field=key;input.value=value??'';if(type==='number'){input.min='0';input.step=key==='stock'?'1':'0.01';}if(['name','sku','price','mrp','stock'].includes(key))input.required=true;wrap.append(lab,input);parent.append(wrap);return input;
}
function addVariant(v={}){
  if($('variants').children.length>=100){editorNotice('Maximum 100 variations per product.');return;}
  const row=make('div',undefined,'variant');row.dataset.imageId=v.imageId||'';
  const head=make('div',undefined,'variant-head'),activeLabel=make('label',undefined,'checkrow'),active=make('input');active.type='checkbox';active.dataset.field='active';active.checked=v.active!==false;activeLabel.append(active,document.createTextNode(' Available'));
  head.append(activeLabel,button('Remove variation',()=>{if($('variants').children.length<=1){editorNotice('At least one variation is required.');return;}row.remove();},'danger'));
  const grid=make('div',undefined,'variant-grid');
  field(grid,'Variation name *','name',v.name||'','text','span2');field(grid,'SKU *','sku',v.sku||'','text','span2');
  field(grid,'Selling price ₹ *','price',v.price?String(v.price/100):'','number');
  field(grid,'MRP ₹ *','mrp',v.mrp?String(v.mrp/100):'','number');
  field(grid,'Available stock *','stock',v.stock??0,'number');
  const attrs=make('div',undefined,'field span2'),at=make('textarea');at.dataset.field='attributes';at.rows=2;at.value=pairsToText(v.attributes);attrs.append(make('label','Attributes (Name: Value)'),at);grid.append(attrs);
  const pic=make('div',undefined,'field span2'),pg=make('div',undefined,'variant-image'),im=make('img');im.alt='Variation image';
  if(row.dataset.imageId)im.src=media(row.dataset.imageId);else im.hidden=true;
  const inp=make('input');inp.type='file';inp.accept='image/jpeg,image/png,image/webp';
  const clear=button('Remove photo',()=>{row.dataset.imageId='';im.hidden=true;im.removeAttribute('src');inp.value='';});
  inp.addEventListener('change',async()=>{const f=inp.files?.[0];if(!f)return;try{const id=await uploadPhoto(f);row.dataset.imageId=id;im.src=media(id);im.hidden=false;}catch(e){editorNotice(e.message);}finally{inp.value='';}});
  pg.append(im,inp,clear);pic.append(make('label','Variation photo (optional)'),pg);grid.append(pic);
  row.append(head,grid);$('variants').append(row);
}
function changeBusy(){const busy=uploading>0||saving;for(const id of ['saveProduct','closeEditor','cancelEditor','galleryInput','addVariant'])$(id).disabled=busy;$('uploadStatus').textContent=uploading?'Optimizing and uploading '+uploading+' photo(s)…':saving?'Saving catalogue…':'';}
function canvasBlob(canvas,type,quality){return new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('Unable to encode image.')),type,quality));}
async function optimize(bitmap,target,maxBytes){
  let edge=target;
  for(let i=0;i<7;i++){
    const scale=Math.min(1,edge/Math.max(bitmap.width,bitmap.height)),canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
    const ctx=canvas.getContext('2d');ctx.fillStyle='#ffffff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
    for(const q of [.88,.75,.62,.48]){
      let b=await canvasBlob(canvas,'image/webp',q);
      if(b.type!=='image/webp')b=await canvasBlob(canvas,'image/jpeg',q);
      if(b.size<=maxBytes)return b;
    }
    edge=Math.round(edge*.73);
  }
  throw Error('Unable to optimize this photo. Try a smaller image.');
}
async function uploadPhoto(file){
  if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>15*1024*1024)throw Error('Use JPG, PNG or WebP up to 15 MB.');
  uploading++;changeBusy();
  let bitmap;
  try{
    bitmap=await createImageBitmap(file);
    if(!bitmap.width||!bitmap.height||bitmap.width*bitmap.height>60000000)throw Error('Image dimensions are too large. Choose a smaller photo.');
    const full=await optimize(bitmap,1400,760*1024),thumb=await optimize(bitmap,400,100*1024);
    const fd=new FormData();fd.append('image',full,'product.'+(full.type==='image/webp'?'webp':'jpg'));fd.append('thumbnail',thumb,'thumb.'+(thumb.type==='image/webp'?'webp':'jpg'));
    const result=await api('/media',{method:'POST',body:fd});return result.id;
  }finally{bitmap?.close();uploading--;changeBusy();}
}
$('galleryInput').addEventListener('change',async()=>{
  const files=Array.from($('galleryInput').files||[]);if(gallery.length+files.length>8){editorNotice('Maximum eight product photos.');$('galleryInput').value='';return;}
  editorNotice('');uploading++;changeBusy();
  try{for(const f of files){gallery.push(await uploadPhoto(f));renderGallery();}}catch(e){editorNotice(e.message);}finally{uploading--;$('galleryInput').value='';changeBusy();}
});
function asPaise(t){if(!/^\d+(\.\d{1,2})?$/.test(t.trim()))throw Error('Enter valid rupee amounts with at most two decimal places.');const n=Math.round(Number(t)*100);if(!Number.isSafeInteger(n))throw Error('Invalid amount.');return n;}
$('productForm').addEventListener('submit',async e=>{
  e.preventDefault();if(uploading||saving)return;editorNotice('');
  try{
    if(!gallery.length)throw Error('Upload at least one product photo.');
    const variants=[...$('variants').querySelectorAll('.variant')].map(r=>{
      const get=k=>r.querySelector('[data-field="'+k+'"]');
      return {name:get('name').value.trim(),sku:get('sku').value.trim(),price:asPaise(get('price').value),mrp:asPaise(get('mrp').value),stock:Number(get('stock').value),active:get('active').checked,imageId:r.dataset.imageId||null,attributes:textToPairs(get('attributes').value)};
    });
    const payload={name:$('name').value,category:$('category').value,subtitle:$('subtitle').value,description:$('description').value,highlights:splitLines($('highlights').value),compatibility:splitLines($('compatibility').value),specs:textToPairs($('specs').value),sortOrder:Number($('sortOrder').value||0),active:$('active').checked,featured:$('featured').checked,gallery,variants,...(editing?{expectedRevision:editing.revision}:{})};
    saving=true;changeBusy();await api('/products'+(editing?'/'+editing.id:''),{method:editing?'PUT':'POST',body:JSON.stringify(payload)});
    $('editor').close();await loadProducts();notice('Product saved successfully. Published products appear on the next catalogue refresh.','ok');
  }catch(e){editorNotice(e.message);}finally{saving=false;changeBusy();}
});
async function loadOrders(){
  const j=await api('/orders');$('orderRows').replaceChildren();$('ordersEmpty').hidden=j.orders.length!==0;
  for(const o of j.orders){
    const r=$('orderRows').insertRow();td(r,button(o.id,()=>{$('orderDetail').hidden=false;$('orderJson').textContent=JSON.stringify(o,null,2);}));
    td(r,o.details?.customer?.name||'');td(r,money(o.total));td(r,o.payment);td(r,make('span',o.status,'pill '+(['paid','confirmed_cod','delivered'].includes(o.status)?'live':'')));
    const actions=make('div',undefined,'toolbar'),next={confirmed_cod:'processing',paid:'processing',processing:'shipped',shipped:'delivered'}[o.status];
    if(next)actions.append(button(next,async()=>{let trackingNumber='',carrier='';if(next==='shipped'){carrier=prompt('Carrier name (optional)','')??'';trackingNumber=prompt('Tracking / AWB (optional)','')??'';}if(!confirm('Mark order '+next+'?'))return;await api('/order-status',{method:'POST',body:JSON.stringify({id:o.id,status:next,carrier,trackingNumber})});await loadOrders();}));
    if(o.status==='confirmed_cod')actions.append(button('Cancel',async()=>{if(!confirm('Cancel this COD order and restore reserved stock?'))return;await api('/order-status',{method:'POST',body:JSON.stringify({id:o.id,status:'cancelled'})});await loadOrders();}));td(r,actions);
  }
}
async function loadSync(){
  const j=await api('/outbox');$('syncRows').replaceChildren();$('syncEmpty').hidden=j.events.length!==0;
  for(const o of j.events){const r=$('syncRows').insertRow();td(r,o.eventId);td(r,o.attempts);td(r,make('span',o.sentAt?'Acknowledged':'Pending','pill '+(o.sentAt?'live':'warn')));td(r,o.sentAt?'—':new Date(o.nextAt).toLocaleString());}
}
function tab(name){for(const k of ['catalogue','orders','sync'])$(k).hidden=k!==name;document.querySelectorAll('[data-tab]').forEach(b=>b.classList.toggle('active',b.dataset.tab===name));$('newProduct').hidden=name!=='catalogue';$('pageTitle').textContent={catalogue:'Product catalogue',orders:'Shop orders',sync:'CRM sync'}[name];$('pageSub').textContent={catalogue:'Manage the new Easy Label storefront.',orders:'Monitor and fulfil new Shop V2 orders.',sync:'Review delivery events sent to POSIFLOW CRM.'}[name];notice('');return name==='catalogue'?loadProducts():name==='orders'?loadOrders():loadSync();}
document.querySelectorAll('[data-tab]').forEach(b=>b.addEventListener('click',safe(()=>tab(b.dataset.tab))));
$('newProduct').addEventListener('click',()=>openEditor());$('closeEditor').addEventListener('click',closeEditor);$('cancelEditor').addEventListener('click',closeEditor);$('editor').addEventListener('cancel',e=>{if(uploading||saving)e.preventDefault();});
$('addVariant').addEventListener('click',()=>addVariant());$('reloadProducts').addEventListener('click',safe(loadProducts));$('reloadOrders').addEventListener('click',safe(loadOrders));$('reloadSync').addEventListener('click',safe(loadSync));
$('search').addEventListener('input',renderProducts);$('categoryFilter').addEventListener('change',renderProducts);$('statusFilter').addEventListener('change',renderProducts);
safe(loadProducts)();

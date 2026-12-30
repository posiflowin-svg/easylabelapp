'use strict';
const d=require('./domain');
const names={signature:'Signature',split:'Modern split',editorial:'Price editorial',badge:'Boutique frame',catalogue:'Retail grid',minimal:'Minimal'};
const defaults=[
  {layout:'signature',emphasis:'title',accent:'rule',alignment:'left',artPosition:'left'},
  {layout:'editorial',emphasis:'price',accent:'none',alignment:'center',artPosition:'right'},
  {layout:'badge',emphasis:'balanced',accent:'frame',alignment:'center',artPosition:'top'}
];
const pick=(v,allowed,fallback)=>allowed.includes(v)?v:fallback;
const round=n=>Math.round(n*1e6)/1e6;
function concepts(raw,style){
  const used=new Set(),out=[];
  for(let index=0;index<3;index++){
    const c=Array.isArray(raw)&&raw[index]&&typeof raw[index]==='object'?raw[index]:{},base=defaults[index];
    const layout=Object.hasOwn(names,c.layout)&&!used.has(c.layout)?c.layout:
      [base.layout,...Object.keys(names)].find(n=>!used.has(n));
    used.add(layout);
    out.push({layout,emphasis:pick(c.emphasis,['title','price','balanced'],base.emphasis),
      accent:pick(c.accent,['frame','rule','none'],style==='minimal'?'none':base.accent),
      alignment:pick(c.alignment,['left','center'],base.alignment),
      artPosition:pick(c.artPosition,['left','right','top','none'],style==='minimal'?'none':base.artPosition),
      order:(Array.isArray(c.order)?c.order:[]).filter(n=>Number.isInteger(n)&&n>=0&&n<5).slice(0,5)});
  }
  return out;
}
const physical=(m,W,H)=>({x:m.x*W,y:m.y*H,w:m.width*W,h:m.height*H});
function check(items,W,H){
  if(!items.length||items.length>24||!items.some(x=>x.type==='Text'))return false;
  for(const m of items){
    if(![m.x,m.y,m.width,m.height,m.font].every(Number.isFinite)||m.x<0||m.y<0||m.width<=0||m.height<=0||m.x+m.width>1.000002||m.y+m.height>1.000002||m.font<.0001||m.font>.8)return false;
  }
  const content=items.filter(x=>x.type!=='Rectangle');
  for(let i=0;i<content.length;i++)for(let j=i+1;j<content.length;j++){
    const a=physical(content[i],W,H),b=physical(content[j],W,H);
    if(Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x)>.002&&Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y)>.002)return false;
  }
  return true;
}
function layout(p,req,c){
  const W=req.widthMm,H=req.heightMm,S=Math.min(W,H);
  const margin=Math.min(2.7,Math.max(.7,S*.045)),gap=Math.min(1.35,Math.max(.42,S*.028));
  const items=[],warnings=[],shown=new Set();
  const push=(type,value,r,more={})=>{
    if(r.w<=0||r.h<=0)return;
    items.push({type,value,x:round(r.x/W),y:round(r.y/H),width:round(r.w/W),height:round(r.h/H),
      angle:0,font:.09,bold:false,italic:false,underline:false,align:0,locked:false,format:'Code 128',wrap:false,
      fontFamily:'Default',stroke:2,showText:false,autoFit:true,...more});
  };
  const framed=(c.accent==='frame'||c.layout==='badge')&&S>=13;
  const inset=margin+(framed?Math.max(.65,S*.012):0);
  const area={x:inset,y:inset,w:W-inset*2,h:H-inset*2};
  if(framed)push('Rectangle','',{x:margin*.5,y:margin*.5,w:W-margin,h:H-margin},{stroke:2});
  const order=[...new Set([...c.order,...p.fields.map((_,i)=>i)])];
  const ordered=order.map(i=>p.fields[i]).filter(Boolean);
  const price=ordered.find(f=>f.kind==='price');
  const heroPrice=c.emphasis==='price'||c.layout==='editorial';
  const text=(r,value,opts={})=>{
    // Let the native shared paragraph fitter handle actual glyph shaping.
    // Conservative estimated width keeps long Latin/regional strings readable.
    const chars=[...value].reduce((n,v)=>n+(/\p{Script=Latin}|\p{N}|\s|[\p{P}\p{S}]/u.test(v)?.55:1),0);
    const target=Math.min(r.h*(opts.bold?.76:.66),opts.bold?10:5.2,r.w/Math.max(1,chars)*.95);
    const effective=Math.max(.7,target);
    if(effective<1.5)warnings.push('Small text: check the actual print or choose a larger label.');
    push('Text',value,r,{font:round(Math.min(.8,Math.max(.0001,effective/H))),wrap:false,...opts});
  };
  const title=r=>text(r,p.titleValue||'['+p.titleLabel+']',{bold:true,align:c.alignment==='center'?1:0,fieldId:'title',placeholder:!p.titleValue});
  function field(f,r,emph=false,align=c.alignment==='center'?1:0){
    shown.add(f.id);
    const code=f.kind==='barcode'||f.kind==='qr';
    if(f.kind==='barcode'&&/^[\x20-\x7e]{1,24}$/.test(f.value)&&r.h>=8&&r.w>=((11*(f.value.length+2)+13+20)*2/8)+4){
      push('Barcode',f.value,{x:r.x+2,y:r.y,w:r.w-4,h:r.h},{fieldId:f.id});
      return;
    }
    if(f.kind==='qr'&&f.value&&Buffer.byteLength(f.value,'utf8')<=48&&Math.min(r.w,r.h)>=18){
      const side=Math.min(r.w,r.h)-4;
      push('QR',f.value,{x:r.x+(r.w-side)/2,y:r.y+(r.h-side)/2,w:side,h:side},{fieldId:f.id});return;
    }
    if(code)warnings.push(f.label+': '+(f.value?'Code requires a larger print area; add the real code in Label Designer.':'Enter real code data in Label Designer; no sample code generated.'));
    // A hero price has a separate small caption and large, editable value.
    // The native editor can move, resize and restyle either object.
    if(f.kind==='price'&&emph&&r.h>=8.5&&r.w>=15){
      const captionHeight=Math.min(3.2,r.h*.29);
      text({x:r.x,y:r.y,w:r.w,h:captionHeight},f.label,{align});
      text({x:r.x,y:r.y+captionHeight+gap*.35,w:r.w,h:r.h-captionHeight-gap*.35},
        f.value||'['+f.label+']',{bold:true,align,fieldId:f.id,prefix:'',placeholder:!f.value});
      return;
    }
    const prefix=f.label+': ';
    text(r,prefix+(f.value||'['+f.label+']'),{bold:emph,align,fieldId:f.id,prefix,placeholder:!f.value});
  }
  function icon(r){if(p.icon==='none'||r.w<4.5||r.h<4.5)return false;const side=Math.min(r.w,r.h,18);push('Icon','',{x:r.x+(r.w-side)/2,y:r.y+(r.h-side)/2,w:side,h:side},{art:p.icon});return true;}
  function rule(x,y,w){push('Line','',{x,y,w,h:Math.max(.3,gap*.62)},{stroke:2});}
  // Assign field rows greedily: pair short ordinary fields; reserve dedicated
  // rows for codes and prices. No row is reduced below minimum geometry.
  function groups(fields,w,pairs){
    const rows=[];
    for(const f of fields){
      const isCode=(f.kind==='barcode'||f.kind==='qr')&&f.value;
      const min=f.kind==='qr'&&isCode&&w>=18?18:f.kind==='barcode'&&isCode&&w>=24?8:2.65;
      const last=rows.at(-1);
      const short=f.kind==='text'&&(f.label.length+(f.value||f.label).length)<=30;
      if(pairs&&w>=30&&short&&last?.pairable&&last.fields.length===1){last.fields.push(f);last.pairable=false;continue;}
      rows.push({fields:[f],min,pairable:short&&min===2.65});
    }
    return rows;
  }
  function details(fields,r,pairs){
    const rows=groups(fields,r.w,pairs),chosen=[];let required=0;
    for(const row of rows){
      let min=row.min;
      if(required+(chosen.length?gap:0)+min>r.h+.00001){
        // A code can still be represented as editable text with warning.
        min=2.65;if(required+(chosen.length?gap:0)+min>r.h+.00001)continue;
      }
      required+=(chosen.length?gap:0)+min;chosen.push({...row,min});
    }
    const spare=Math.max(0,r.h-required),extra=chosen.length?spare/chosen.length:0;
    let y=r.y;
    for(const row of chosen){
      const h=row.min+extra;
      const cw=(r.w-gap*(row.fields.length-1))/row.fields.length;
      row.fields.forEach((f,i)=>field(f,{x:r.x+i*(cw+gap),y,w:cw,h},f.kind==='price'));
      y+=h+gap;
    }
  }
  function header(r,withArt=true){
    const want=withArt&&c.artPosition!=='none'&&p.icon!=='none'&&r.w>=25&&r.h>=5;
    const side=want?Math.min(r.h,r.w*.23,18):0;
    if(side>=4.5){
      const left=c.artPosition!=='right';
      icon({x:left?r.x:r.x+r.w-side,y:r.y,w:side,h:r.h});
      title({x:left?r.x+side+gap:r.x,y:r.y,w:r.w-side-gap,h:r.h});
    }else title(r);
  }
  const {x,y,w,h}=area;
  // Compact stocks are intentionally simple: use width to maintain legibility.
  if(h<10.5){
    if(w>=25&&ordered.length>=1&&c.layout!=='badge'){
      const first=heroPrice&&price?price:ordered[0],left=w*(c.layout==='split'?.53:.58)-gap/2;
      title({x,y,w:left,h});
      field(first,{x:x+left+gap,y,w:w-left-gap,h},true);
    }else{
      const hh=ordered.length?Math.max(2.4,h*.54):h;
      title({x,y,w,h:hh});
      if(ordered.length&&h-hh-gap>=2.65)details(ordered,{x,y:y+hh+gap,w,h:h-hh-gap},true);
    }
  }else if((c.layout==='split'||c.layout==='editorial')&&w>=32&&h>=13&&ordered.length){
    // Two independent columns, hero title/illustration or price on the left.
    const left=w*(c.layout==='split'?.43:.46)-gap/2,right=w-left-gap;
    const hero={x,y,w:left,h};
    const heroField=heroPrice?price:null;
    const rest=ordered.filter(f=>f!==heroField);
    const hasIcon=p.icon!=='none'&&c.artPosition!=='none'&&h>=18&&!heroField;
    const top=heroField?Math.max(3.6,h*.37):hasIcon?h*.5:h;
    if(hasIcon){icon({x,y,w:left,h:top-gap});title({x,y:y+top,w:left,h:h-top});}
    else {title({...hero,h:top});if(heroField)field(heroField,{x,y:y+top+gap,w:left,h:h-top-gap},true,1);}
    if(rest.length)details(rest,{x:x+left+gap,y,w:right,h},false);
    else if(p.icon!=='none'&&c.artPosition!=='none')icon({x:x+left+gap,y,w:right,h});
  }else{
    const topArt=c.artPosition==='top'&&p.icon!=='none'&&h>=25&&w>=18;
    const iconH=topArt?Math.min(12,h*.22):0;
    let yy=y;
    if(topArt){icon({x,y,w,h:iconH});yy+=iconH+gap;}
    const avail=y+h-yy;
    const feature=heroPrice&&price&&avail>=15?price:null;
    const rest=ordered.filter(f=>f!==feature);
    const rowMin=rest.length?Math.min(avail*.58,groups(rest,w,true).reduce((n,row)=>n+row.min+gap,0)):0;
    const titleH=Math.max(3,Math.min(avail*(c.emphasis==='title'?.38:.28),avail-rowMin-(feature?4.5:0)-gap));
    const th=ordered.length?titleH:avail;
    header({x,y:yy,w,h:th},!topArt);yy+=th;
    if(c.accent==='rule'&&ordered.length&&y+h-yy>=5){yy+=gap*.28;rule(x,yy,w);yy+=gap*.62;}
    if(feature){
      yy+=gap;
      const remaining=y+h-yy;
      const ph=Math.max(3,Math.min(remaining*.48,remaining-(rest.length?3.1:0)));
      field(feature,{x,y:yy,w,h:ph},true,1);yy+=ph;
    }
    if(rest.length&&y+h-yy-gap>=2.65)details(rest,{x,y:yy+gap,w,h:y+h-yy-gap},c.layout!=='minimal');
  }
  if(shown.size<p.fields.length)warnings.push('Some requested fields do not fit this size. Choose a larger label to include them.');
  if(items.some(m=>m.placeholder))warnings.push('Bracketed values are editable placeholders. Enter real details before printing.');
  if(!check(items,W,H))return null;
  return {name:names[c.layout],widthMm:W,heightMm:H,items,warnings:[...new Set(warnings)]};
}
function compose(brief,req,raw){
  const selected=concepts(raw,req.style);
  const designs=selected.map((c,i)=>layout(brief,req,c)||d.layout(brief,req,i));
  // Even compact labels should offer visibly different compositions.
  const fingerprints=new Set();
  for(let i=0;i<designs.length;i++){
    const key=JSON.stringify(designs[i].items);
    if(fingerprints.has(key))designs[i]=d.layout(brief,req,i);
    fingerprints.add(JSON.stringify(designs[i].items));
  }
  if(designs.some(v=>!check(v.items,req.widthMm,req.heightMm)))d.fail(502,'INVALID_GEOMETRY','Try a larger label size.');
  return designs;
}
module.exports={compose,concepts,layout,check};

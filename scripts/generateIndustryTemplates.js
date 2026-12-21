'use strict';
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..');
const taxonomy=require('../data/industryTaxonomy.json');
const art=require('../data/industryArtwork.json');
const concepts=fs.readFileSync(path.join(root,'data/industryConcepts.txt'),'utf8').split(/\r?\n/).filter(x=>x.trim()&&!x.startsWith('#')).map(x=>x.split('|'));
let cursor=0;
const sizes=[
 [[50,25],[48,23],[75,30]], [[50,50],[38,38],[75,75]], [[50,30],[75,50],[100,50]],
 [[75,50],[100,75],[100,100]], [[50,12],[50,15],[75,20]], [[50,30],[75,50],[100,75]],
 [[38,25],[50,25],[75,50]], [[50,75],[75,100],[100,150]], [[50,30],[75,30],[100,50]],
 [[50,50],[75,50],[100,100]], [[75,50],[100,50],[100,150]], [[50,25],[50,30],[75,50]]
];
const styles=['Signature','Emblem','Split price','Specification','Compact strip','QR reference','Classic frame','Portrait','Ticket','Stock card','Dispatch','Editorial'];
const round=v=>Math.round(v*100000)/100000;
function build(main,sub,concept,variant,id){
 const [artKey,a,b,eyebrow,d1,d2,highlight]=concept;
 if(!art[artKey])throw Error('Unknown artwork '+artKey);
 const style=variant%12, s=Math.floor(variant/12)%3, product=Math.floor(variant/36)%2?b:a;
 const alt=Math.floor(variant/36)%2;
 const [w,h]=(alt&&style===4?[[38,15],[75,25],[100,15]]:alt&&style===0?[[50,25],[48,28],[75,30]]:sizes[style])[s];
 const items=[];
 const typeScale=Math.min(2.1,Math.max(1,Math.min(w/50,h/25)));
 const base=(type,value,x,y,width,height,extra={})=>items.push({type,value,x:round(x),y:round(y),width:round(width),height:round(height),angle:0,font:.09,bold:false,italic:false,underline:false,align:0,locked:false,format:'Code 128',wrap:false,fontFamily:'ReceiptSans',stroke:2,showText:true,...extra});
 const t=(value,x,y,ww,hh,mm,bold=false,align=0,spacing=0)=>base('Text',value,x,y,ww,hh,{font:round(Math.min(mm*typeScale,hh*h*.74)/h),bold,align,autoFit:true,lineSpacing:1,letterSpacing:round(spacing/h)});
 const ic=(x,y,ww,hh)=>base('Icon','',x,y,ww,hh,{art:artKey});
 const line=(x,y,ww,hh=.015)=>base('Line','',x,y,ww,hh,{stroke:2});
 const frame=(frameName='single',motif='none')=>base('Border','',.018,.018,.964,.964,{borderDesign:{id:'tpl-'+frameName+'-'+motif,name:'Template frame',category:'Classic',frame:frameName,motif,placement:'corners',weight:1,version:1},borderThickness:1,borderInset:0});
 const code=(x,y,ww,hh)=>base('Barcode',String((w===38&&h===15?1000:100000)+Number(id.replace(/\D/g,'').slice(w===38&&h===15?-3:-5))),x,y,ww,hh,{showText:true,codeTextScale:round(Math.max(.25,Math.min(.43,2/(hh*h)))),codeTextBold:true});
 const qr=(x,y,ww,hh)=>base('QR','DEMO:'+id,x,y,ww,hh);
 const top=(x=.07,y=.07,ww=.86)=>t(eyebrow,x,y,ww,.1,2.05,true,0,.12);
 switch(style){
 case 0: ic(.055,.13,.27,.56); top(.36,.07,.58);t(product,.36,.18,.59,.20,4.5,true);t(d1,.36,.39,.59,.11,2.5);t(d2,.36,.50,.59,.11,2.5);t(highlight,.36,.61,.59,.125,3.2,true);line(.055,.75,.89);code(.20,.78,.60,.18);break;
 case 1: frame('roundDouble','diamond');ic(.33,.08,.34,.27);t(eyebrow,.09,.36,.82,.09,2.6,true,1,.16);t(product,.07,.46,.86,.17,5.4,true,1);t(d1,.10,.65,.80,.08,2.7,false,1);t(highlight,.10,.74,.80,.12,3.6,true,1);line(.22,.88,.56);break;
 case 2: frame('cut');top(.06,.08,.88);t(product,.06,.20,.88,.19,4.8,true);line(.06,.42,.88);ic(.06,.49,.21,.29);t(d1,.29,.49,.64,.12,2.6);t(d2,.29,.63,.64,.12,2.6);t(highlight,.06,.82,.39,.13,3.1,true);code(.49,.78,.44,.17);break;
 case 3: frame('single');top(.06,.055,.88); t(product,.06,.16,.88,.18,5.2,true);line(.06,.36,.88);t(d1,.06,.40,.88,.12,3.3);t(d2,.06,.53,.88,.12,3.3);t(highlight,.06,.66,.88,.13,3.7,true);code(.20,.82,.60,.13);break;
 case 4: t(product,.035,.08,.47,.43,4,true);t(highlight,.035,.54,.47,.38,3,true);code(.56,.12,.40,.76);break;
 case 5: frame('rounded');top(.06,.07,.88);t(product,.06,.19,.88,.20,4.8,true);line(.06,.42,.88);t(d1,.06,.48,.55,.13,2.9);t(d2,.06,.61,.55,.13,2.9);t(highlight,.06,.75,.55,.16,3.4,true);qr(.65,.46,.28,.47);break;
 case 6: frame('corner','diamond');t(eyebrow,.10,.08,.80,.11,2.2,true,1,.12);t(product,.10,.20,.80,.21,4,true,1);ic(.10,.46,.24,.39);t(d1,.38,.47,.51,.13,2.6);t(highlight,.38,.63,.51,.21,3.2,true);break;
 case 7: frame('double');ic(.28,.10,.44,.26);t(eyebrow,.08,.39,.84,.08,3.2,true,1,.18);t(product,.08,.49,.84,.15,6.0,true,1);line(.10,.65,.80);t(d1,.10,.69,.80,.065,3.2,false,1);t(d2,.10,.76,.80,.065,3.2,false,1);t(highlight,.10,.84,.80,.08,4,true,1);break;
 case 8: frame('ticket');ic(.06,.12,.25,.52);t(product,.35,.10,.59,.23,4.6,true);t(eyebrow,.35,.35,.59,.11,2.2,true);t(highlight,.35,.48,.59,.19,3.5,true);line(.06,.71,.88);code(.20,.75,.60,.21);break;
 case 9: frame('bar');t(eyebrow,.08,.06,.84,.10,2.5,true,1,.12);t(product,.08,.18,.84,.17,4.7,true,1);line(.09,.38,.82);t(d1,.09,.42,.82,.12,3);t(d2,.09,.55,.82,.12,3);t(highlight,.09,.68,.82,.12,3.4,true);code(.23,.83,.54,.13);break;
 case 10: top(.06,.055,.88);t(product,.06,.17,.88,.20,5.6,true);line(.06,.38,.88);t(d1,.06,.42,.88,.115,3.6);t(d2,.06,.55,.88,.115,3.6);t(highlight,.06,.69,.88,.11,3.9,true);code(.20,.83,.60,.13);break;
 case 11: ic(.39,.06,.22,.31);t(eyebrow,.06,.38,.88,.10,2.2,true,1,.17);t(product,.06,.50,.88,.24,4.6,true,1);line(.25,.76,.50);t(highlight,.06,.81,.88,.14,3.0,true,1);break;
 }
 return {id,name:product+' · '+styles[style],mainCategory:main,subCategory:sub,width:w,height:h,style:styles[style],items,version:1};
}
// Advance through concepts by subcategory. Interleave category groups for the All view.
const offlineGroups=[],onlineGroups=[];
taxonomy.forEach((group,g)=>{
 const rows=group.subcategories.map(sub=>({sub,concept:concepts[cursor++]}));
 const make=(i,off)=>{
  const row=rows[i%rows.length],k=Math.floor(i/rows.length);
  // Offline uses an alternative product and curated initial style per subcategory.
  const offlineVariant=j=>36+((j*5+g*3)%36);
  const blocked=new Set(Array.from({length:Math.max(10,rows.length)},(_,j)=>j).filter(j=>j%rows.length===i%rows.length).map(offlineVariant));
  const options=Array.from({length:72},(_,j)=>((i%rows.length)*7+j)%72).filter(j=>!blocked.has(j));
  const v=off?offlineVariant(i):options[k];
  return build(group.name,row.sub,row.concept,v,(off?'off':'on')+'-'+String(g+1).padStart(2,'0')+'-'+String(i+1).padStart(3,'0'));
 };
 // A non-repeating sequence per subcategory, with every size family represented.
 offlineGroups.push(Array.from({length:Math.max(10,rows.length)},(_,i)=>make(i,true)));
 onlineGroups.push(Array.from({length:120},(_,i)=>make(i,false)));
});
if(cursor!==concepts.length)throw Error('Concept count mismatch');
const mix=groups=>Array.from({length:Math.max(...groups.map(x=>x.length))},(_,i)=>groups.map(x=>x[i]).filter(Boolean)).flat();
const offline=mix(offlineGroups), online=mix(onlineGroups);
fs.writeFileSync(path.join(root,'routes','labelTemplatesV2.catalogue.json'),JSON.stringify(online));
fs.writeFileSync(path.join(root,'data','industryOffline.json'),JSON.stringify({version:1,taxonomy,items:offline}));
console.log({offline:offline.length,online:online.length,subcategories:cursor,sizes:[...new Set([...offline,...online].map(x=>x.width+'x'+x.height))]});

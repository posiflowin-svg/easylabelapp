'use strict';
// Append, not replace, Phase 87 records. Requires the Phase 87 taxonomy/concepts.
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..');
const taxonomy=require('../data/industryTaxonomy.json');
const concepts=fs.readFileSync(path.join(root,'data/industryConcepts.txt'),'utf8').split(/\r?\n/).filter(x=>x.trim()&&!x.startsWith('#')).map(x=>x.split('|'));
const art=require('../data/visualArtwork.json');
const fonts=new Set(require('../data/labelFontFamilies.json'));
const heading=['ELFBodoniModa','ELFFraunces','ELFPlayfairDisplay','ELFPoppins','ELFSpaceGrotesk','ELFCormorantGaramond','ELFLora','ELFBarlowCondensed','ELFFraunces','ELFOswald','ELFIBMPlexSans'];
const layoutNames=['Illustrated signature','Illustrated boutique','Illustrated split','Illustrated portrait','Illustrated editorial','Illustrated ticket'];
const sizeSets=[[[50,25],[48,23],[75,30],[38,25],[48,28],[75,25]],[[50,50],[75,75],[38,38],[100,100],[75,50],[50,75]],[[75,50],[50,30],[100,50],[75,30],[100,75],[50,50]],[[50,75],[75,100],[100,150],[75,75],[100,100],[50,50]],[[75,50],[100,75],[100,100],[100,50],[75,75],[50,50]],[[75,25],[50,25],[100,50],[48,23],[75,30],[50,30]]];
const round=x=>Math.round(x*100000)/100000;
function build(g,group,sub,c,i,offline,k){
 const [key,a,b,eyebrow,d1,d2,price]=c;
 let motif=key;
 if(key==='dress'&&eyebrow.includes('SAREE'))motif='saree';
 if(key==='dress'&&eyebrow.includes('ETHNIC'))motif='kurta';
 if(key==='shirt'&&eyebrow.includes('KIDS'))motif='tee';
 const artKey='illustrated-'+motif;if(!art[artKey])throw Error('No artwork '+artKey);
 const id=(offline?'off':'on')+'-'+String(g+1).padStart(2,'0')+'-'+String(i+(offline?101:121)).padStart(3,'0');
 const style=offline?[0,1,2,3][i]:[0,2,1,4,5,3][i%6];
 const [w,h]=sizeSets[style][offline?0:1+Math.floor(i/6)];
 const product=offline?a:(k%2===0?b:a);
 const items=[];
 const font=heading[g];if(!fonts.has(font))throw Error(font);
 const s=Math.max(1,Math.min(2.15,Math.min(w/50,h/25)));
 const el=(type,value,x,y,width,height,extra={})=>items.push({type,value,x:round(x),y:round(y),width:round(width),height:round(height),angle:0,font:.09,bold:false,italic:false,underline:false,align:0,locked:false,format:'Code 128',wrap:false,fontFamily:'ReceiptSans',stroke:2,showText:true,...extra});
 const t=(v,x,y,ww,hh,mm,{family='ReceiptSans',bold=false,italic=false,align=0,space=0}={})=>el('Text',v,x,y,ww,hh,{font:round(Math.min(mm*s,hh*h*.74)/h),fontFamily:family,bold,italic,align,autoFit:true,lineSpacing:1,letterSpacing:round(space/h)});
 const title=(x,y,ww,hh,mm,align=0)=>t(product.toUpperCase(),x,y,ww,hh,mm,{family:font,bold:true,align});
 const subtitle=(x,y,ww,hh,align=0)=>t(eyebrow,x,y,ww,hh,2.5,{family:'ELFBarlowCondensed',bold:true,italic:true,align,space:.12});
 const detail=(v,x,y,ww,hh,align=0)=>t(v,x,y,ww,hh,2.7,{align});
 const strong=(x,y,ww,hh,align=0)=>t(price,x,y,ww,hh,3.4,{family:'ELFDMSans',bold:true,align});
 const ic=(x,y,ww,hh)=>el('Icon','',x,y,ww,hh,{art:artKey});
 const line=(x,y,ww)=>el('Line','',x,y,ww,.012,{stroke:2});
 const barcode=(x,y,ww,hh)=>el('Barcode',String((offline?600000:800000)+g*1000+i),x,y,ww,hh,{showText:false});
 const frame=(f='rounded')=>el('Border','',.02,.02,.96,.96,{borderDesign:{id:'visual-'+f,name:'Fine frame',category:'Classic',frame:f,motif:'none',placement:'corners',weight:1,version:1},borderThickness:1,borderInset:0});
 switch(style){
 case 0: // Hero illustration and prominent editorial typography, no decorative clutter.
  ic(.035,.08,.34,.84);title(.39,.075,.565,.26,5.25);subtitle(.39,.35,.565,.13);
  detail(d1,.39,.49,.565,.105);strong(.39,.60,.565,.13);barcode(.40,.77,.54,.17);break;
 case 1:
  frame('roundDouble');ic(.30,.065,.40,.38);subtitle(.08,.46,.84,.09,1);title(.08,.56,.84,.16,5.4,1);
  detail(d1,.08,.73,.84,.09,1);strong(.08,.83,.84,.10,1);break;
 case 2:
  frame('corner');title(.06,.065,.88,.18,5.3);subtitle(.06,.25,.88,.10);line(.06,.36,.88);
  ic(.055,.41,.32,.49);detail(d1,.40,.42,.54,.11);detail(d2,.40,.54,.54,.11);strong(.40,.66,.54,.12);barcode(.41,.80,.51,.13);break;
 case 3:
  frame('single');subtitle(.08,.06,.84,.08,1);ic(.18,.16,.64,.36);title(.075,.54,.85,.13,6.1,1);
  line(.10,.69,.80);detail(d1,.09,.71,.82,.07,1);detail(d2,.09,.79,.82,.07,1);strong(.09,.87,.82,.075,1);break;
 case 4:
  title(.055,.06,.89,.22,6.2,1);subtitle(.055,.29,.89,.10,1);line(.06,.40,.88);ic(.08,.43,.39,.51);
  detail(d1,.50,.44,.45,.11);detail(d2,.50,.56,.45,.11);strong(.50,.69,.45,.13);barcode(.50,.84,.44,.11);break;
 case 5:
  frame('ticket');ic(.04,.10,.28,.78);title(.35,.08,.61,.26,5.25);subtitle(.35,.36,.61,.13);strong(.35,.50,.61,.18);barcode(.36,.72,.58,.21);break;
 }
 // A few genuinely bilingual examples, with editable regional script.
 if(!offline && i===12 && [0,1,2].includes(g)){
  const regional=[['वस्त्र संग्रह','ELFNotoSansDevanagari'],['કરિયાણા','ELFNotoSansGujarati'],['खाद्य पदार्थ','ELFNotoSansDevanagari']][g];
  const subText=items.find(m=>m.type==='Text'&&m.value===eyebrow);if(subText){subText.value=regional[0];subText.fontFamily=regional[1];subText.italic=false;subText.letterSpacing=0;}
 }
 return {id,name:product+' · '+layoutNames[style],mainCategory:group.name,subCategory:sub,width:w,height:h,style:layoutNames[style],items,version:1};
}
let cursor=0;
const offline=[],online=[];
for(let g=0;g<taxonomy.length;g++){
 const group=taxonomy[g],rows=group.subcategories.map(sub=>({sub,c:concepts[cursor++]}));
 offline.push(Array.from({length:4},(_,i)=>{const row=rows[Math.floor(i*rows.length/4)];return build(g,group,row.sub,row.c,i,true,0)}));
 online.push(Array.from({length:30},(_,i)=>{const row=rows[i%rows.length];return build(g,group,row.sub,row.c,i,false,Math.floor(i/rows.length));}));
}
if(cursor!==concepts.length)throw Error('Taxonomy mismatch');
const mix=groups=>Array.from({length:groups[0].length},(_,i)=>groups.map(group=>group[i])).flat();
const of=mix(offline),on=mix(online);
fs.writeFileSync(path.join(root,'data','visualOffline.json'),JSON.stringify(of));
fs.writeFileSync(path.join(root,'routes','labelTemplatesV2.visual.catalogue.json'),JSON.stringify(on));
console.log({offline:of.length,online:on.length,illustrations:Object.keys(art).length});

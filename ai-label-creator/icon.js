'use strict';
const zlib=require('node:zlib');
const N=128;
const isNum=n=>typeof n==='number'&&Number.isFinite(n)&&n>=.06&&n<=.94;
function clean(raw){
  if(!Array.isArray(raw)||raw.length<2||raw.length>18)return null;
  const out=[];
  for(const e of raw){
    if(!e||typeof e!=='object')return null;
    if(e.kind==='line'&&[e.x1,e.y1,e.x2,e.y2].every(isNum))out.push({kind:e.kind,x1:e.x1,y1:e.y1,x2:e.x2,y2:e.y2});
    else if(e.kind==='circle'&&[e.cx,e.cy].every(isNum)&&typeof e.r==='number'&&e.r>=.03&&e.r<=.4&&
        [e.cx-e.r,e.cx+e.r,e.cy-e.r,e.cy+e.r].every(isNum))out.push({kind:e.kind,cx:e.cx,cy:e.cy,r:e.r});
    else if(e.kind==='polyline'&&Array.isArray(e.points)&&e.points.length>=2&&e.points.length<=12&&
      e.points.every(p=>Array.isArray(p)&&p.length===2&&p.every(isNum)))out.push({kind:e.kind,points:e.points.map(p=>[p[0],p[1]])});
    else return null;
  }
  return out;
}
function crc32(buffer){let crc=0xffffffff;for(const b of buffer){crc^=b;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}return (crc^0xffffffff)>>>0;}
function chunk(type,data){const name=Buffer.from(type),len=Buffer.alloc(4),crc=Buffer.alloc(4);len.writeUInt32BE(data.length);crc.writeUInt32BE(crc32(Buffer.concat([name,data])));return Buffer.concat([len,name,data,crc]);}
function raster(shapes){
  const cleanShapes=clean(shapes);if(!cleanShapes)return null;
  // Fixed-size, stroke-only, transparent monochrome icon. No arbitrary
  // SVG, script, background, external resource, user-supplied raster or URL.
  const rgba=Buffer.alloc(N*N*4);let ink=0;
  function dot(x,y){
    for(let yy=Math.round(y)-2;yy<=Math.round(y)+2;yy++)for(let xx=Math.round(x)-2;xx<=Math.round(x)+2;xx++){
      if(xx<0||yy<0||xx>=N||yy>=N||(xx-x)**2+(yy-y)**2>5.2)continue;
      const p=(yy*N+xx)*4;if(!rgba[p+3]){rgba[p+3]=255;ink++;}
    }
  }
  function line(a,b,c,d){const steps=Math.max(1,Math.ceil(Math.hypot(c-a,d-b)*N*2));for(let i=0;i<=steps;i++)dot((a+(c-a)*i/steps)*(N-1),(b+(d-b)*i/steps)*(N-1));}
  for(const e of cleanShapes){
    if(e.kind==='line')line(e.x1,e.y1,e.x2,e.y2);
    if(e.kind==='polyline')for(let i=1;i<e.points.length;i++)line(...e.points[i-1],...e.points[i]);
    if(e.kind==='circle')for(let i=0;i<=360;i++){const a=i*Math.PI/180;dot((e.cx+e.r*Math.cos(a))*(N-1),(e.cy+e.r*Math.sin(a))*(N-1));}
  }
  if(ink<N*N*.006||ink>N*N*.32)return null;
  const data=Buffer.alloc(N*(N*4+1));for(let y=0;y<N;y++)rgba.copy(data,y*(N*4+1)+1,y*N*4,(y+1)*N*4);
  const header=Buffer.alloc(13);header.writeUInt32BE(N,0);header.writeUInt32BE(N,4);header[8]=8;header[9]=6;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',zlib.deflateSync(data)),chunk('IEND',Buffer.alloc(0))]).toString('base64');
}
module.exports={clean,raster};

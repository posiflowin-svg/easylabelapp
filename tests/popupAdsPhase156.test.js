'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const d=require('../popup-ads/domain');
const valid={name:'Roll offer',target:'shop_category',category:'Thermal & label rolls',active:'true',audience:'all',start:'2026-12-29',end:'2027-01-05',weekdays:'1,2,3,4,5,6,7',repeatDays:'1',minDailyCopies:'500',minTotalCopies:'0',priority:'80'};
const image={hash:'a'.repeat(64),width:1080,height:1920,bytes:100,mime:'image/webp',data:Buffer.alloc(100)};
test('campaign rules parse daily threshold, schedule and priority',()=>{
 const c=d.settings(valid);assert.equal(c.minDailyCopies,500);assert.equal(c.repeatDays,1);assert.equal(c.priority,80);assert.equal(c.category,'Thermal & label rolls');assert.equal(c.weekdays.length,7);
 assert.equal(d.settings({...valid,repeatDays:'0'}).repeatDays,0);
 assert.deepEqual(d.settings({...valid,weekdays:'7,1,1'}).weekdays,[1,7]);
});
test('reject invalid numeric values, date, platform, weekdays and destinations',()=>{
 for(const [key,value] of Object.entries({minDailyCopies:'-1',minTotalCopies:'1.1',repeatDays:'366',priority:'101',start:'2026-02-30',end:'2026-12-01',weekdays:'0',audience:'web',target:'https://example.org',name:''}))assert.throws(()=>d.settings({...valid,[key]:value}),key);
 assert.throws(()=>d.settings({...valid,weekdays:''}));
 assert.throws(()=>d.settings({...valid,category:'unknown'}));
});
test('publish requires correct variants for selected devices; draft can be empty',()=>{
 assert.throws(()=>d.validatePublish({...d.settings(valid),mobile:image}));
 assert.doesNotThrow(()=>d.validatePublish({...d.settings({...valid,audience:'mobile'}),mobile:image}));
 assert.doesNotThrow(()=>d.validatePublish({...d.settings({...valid,audience:'desktop'}),landscape:image}));
 assert.doesNotThrow(()=>d.validatePublish({...d.settings({...valid,active:'false'})}));
});
test('validates static portrait vs horizontal images and invalid payload',()=>{
 // Header-valid VP8X fixture, just as Phase 155 checks header shape.
 function webp(w,h){const b=Buffer.alloc(30);b.write('RIFF');b.writeUInt32LE(22,4);b.write('WEBP',8);b.write('VP8X',12);b.writeUInt32LE(10,16);b.writeUIntLE(w-1,24,3);b.writeUIntLE(h-1,27,3);return b;}
 assert.equal(d.artwork(webp(1080,1920),'mobile').height,1920);
 assert.equal(d.artwork(webp(1920,1080),'landscape').width,1920);
 assert.throws(()=>d.artwork(webp(1920,1080),'mobile'));
 assert.throws(()=>d.artwork(webp(1080,1920),'landscape'));
 assert.throws(()=>d.artwork(Buffer.from('<svg/>'),'mobile'));
});
test('IST day rollover and campaign catalogue no binary/private name',()=>{
 const before=Date.parse('2026-12-28T18:29:59Z'),after=before+1000;
 assert.equal(d.istDay(before),'2026-12-28');assert.equal(d.istDay(after),'2026-12-29');
 const base={...d.settings(valid),campaignId:'11111111-1111-4111-8111-111111111111',mobile:image,landscape:{...image,width:1920,height:1080}};
 const result=d.manifest([{...base,_id:1,priority:40},{...base,_id:2,priority:90},{...base,_id:3,active:false},{...base,_id:4,end:'2026-12-28'},{...base,_id:5,mobile:null}],after);
 assert.deepEqual(result.campaigns.map(x=>x.slot),[2,1]);assert.equal(result.campaigns[0].mobile.data,undefined);assert.equal(result.campaigns[0].name,undefined);
});
test('fixed ten slots only',()=>{for(let i=1;i<=10;i++)assert.equal(d.slotNumber(i),i);for(const n of [0,11,'01',1.4])assert.throws(()=>d.slotNumber(n));});

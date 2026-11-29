const W=(process.env.WIREWEAVE_DIR||new URL('../../../wireweave',import.meta.url).pathname)+'/src';
const E=await import(W+'/hub-election.js');
const F=await import(W+'/voice-segment-frames.js');
const A=await import(W+'/voice-activity.js');
const L=await import(W+'/hub-liveness.js');
let failed=0;
const ok=(c,l)=>{console.log((c?'ok   ':'FAIL ')+l);if(!c)failed++;};
const self='aa'.repeat(32), p1='bb'.repeat(32), p2='cc'.repeat(32), p3='dd'.repeat(32);
const now=1_000_000;
const seen=(o)=>new Map(Object.entries(o).map(([k,v])=>[k,{at:now-(v.age||0),claim:v.claim||null,cls:v.cls||0,stable:!!v.stable,ts:v.ts??now,joinTs:v.joinTs||0}]));
const live=(s,extra={})=>E.buildLiveSet({now,selfPk:self,selfClaim:null,selfClass:0,selfStable:false,selfJoinTs:0,seen:seen(s),hub:null,suspect:new Map(),peerOf:()=>null,...extra});
// 1 fresh room: class then pubkey
let l=live({[p1]:{cls:3},[p2]:{cls:5},[p3]:{cls:5}});
ok(E.pickHub({live:l,stableBan:null,now})===p3,'no claims: highest uplink class wins, equal class falls to highest pubkey ('+p3.slice(0,2)+')');
// 2 agreement beats class
l=live({[p1]:{cls:1,claim:p1},[p2]:{cls:9,claim:p1},[p3]:{cls:9,claim:p1}});
ok(E.pickHub({live:l,stableBan:null,now})===p1,'most claims win over class (3 of 4 name p1)');
// 3 stale claim void before the claimed peer's join
l=live({[p1]:{cls:1,joinTs:now},[p2]:{cls:2,claim:p1,ts:now-5000},[p3]:{cls:2,claim:p1,ts:now-5000}});
ok(E.pickHub({live:l,stableBan:null,now})===p3,'claims older than the joinTs of the claimed peer are void: class and pubkey decide, not the stale votes');
// 4 stable relay preferred, lapsed and banned skipped
l=live({[p1]:{cls:1,stable:true},[p2]:{cls:9},[p3]:{cls:9}});
ok(E.pickHub({live:l,stableBan:null,now})===p1,'a stable relay peer is preferred over higher class peers');
l=live({[p1]:{cls:1,stable:true,age:11000},[p2]:{cls:9},[p3]:{cls:8}});
ok(l.get(p1).lapsed===true&&E.pickHub({live:l,stableBan:null,now})===p2,'a stable peer silent for 11 s is lapsed and the normal election takes over');
l=live({[p1]:{cls:1,stable:true},[p2]:{cls:9}});
ok(E.pickHub({live:l,stableBan:new Map([[p1,now+30000]]),now})===p2,'a banned stable peer is skipped');
ok(E.pickHub({live:l,stableBan:new Map([[p1,now-1]]),now})===p1,'an expired ban no longer applies');
// 5 hold-over: current stable hub kept in the live set while silent under 12 s, dropped at 16 s
l=live({[p1]:{stable:true,age:11000}},{hub:p1});
ok(l.has(p1)&&l.get(p1).lapsed===false,'the current stable hub is held (not lapsed) at 11 s of presence silence, where a non-stable hub would be lapsed');
l=live({[p1]:{age:11000}},{hub:p1});
ok(l.has(p1)&&l.get(p1).lapsed===true,'a non-stable hub at 11 s is lapsed');
l=live({[p1]:{stable:true,age:14000}},{hub:p1});
ok(l.has(p1)&&l.get(p1).lapsed===true,'past the 12 s hold (14 s) the stable hub is lapsed but still in the live set until 15 s');
l=live({[p1]:{stable:true,age:16000}},{hub:p1});
ok(!l.has(p1),'and dropped once presence is older than the hold and the stale limit (16 s)');
l=live({[p1]:{age:16000}},{hub:p1});
ok(!l.has(p1),'a non-stable hub silent for 16 s is dropped');
l=live({[p1]:{age:1000}},{suspect:new Map([[p1,now-500]])});
ok(!l.has(p1),'a suspect peer is excluded until it publishes a newer heartbeat');
// 6 ownClaim latch
let c=E.ownClaim({hub:p1,selfPk:self,hubConnected:false,confirmed:false});
ok(c.claim===null&&c.confirmed===false,'a hub never connected to is not claimed');
c=E.ownClaim({hub:p1,selfPk:self,hubConnected:true,confirmed:false});
ok(c.claim===p1&&c.confirmed===true,'connecting to the hub latches the claim');
c=E.ownClaim({hub:p2,selfPk:self,hubConnected:false,confirmed:true});
ok(c.claim===p2,'once latched, later hubs are claimed from the start');
// 7 contradiction
const base={live:live({[p2]:{claim:p3},[p3]:{}}),hub:p1,selfPk:self,hubConnected:false,hubLink:null,hubStable:false,hubAt:now-5000,confirmed:false,now,seenAt:()=>now-100};
ok(E.hubContradicted({...base,hubConnected:true})===false,'a connected hub is never contradicted');
ok(E.hubContradicted({...base,hubAt:now-1000})===false,'not before 3 s after the election');
ok(E.hubContradicted({...base,live:live({[p1]:{},[p2]:{claim:p3},[p3]:{}})})===true,'an unconnected hub is contradicted by a live peer whose newer presence claims another live hub');
ok(E.hubContradicted({...base,live:live({[p2]:{claim:p1},[p3]:{}}),confirmed:true,hubAt:now-4500})===true,'a hub still unconnected 4 s after election is lost once a hub was confirmed earlier');
ok(E.hubContradicted({...base,live:live({[p2]:{claim:p1}}),confirmed:true,hubAt:now-4500,hubStable:true})===false,'a stable hub gets 12 s, not 4 s, before that rule applies');
ok(E.hubContradicted({...base,live:live({[p2]:{claim:p1}}),confirmed:true,hubAt:now-12500,hubStable:true})===true,'a stable hub unconnected for 12.5 s is lost');
const link={hbAt:now-2000,netAt:now-1000};
ok(E.hubContradicted({...base,hubStable:true,hubLink:link,confirmed:true,hubAt:now-20000})===false,'a stable hub with link evidence inside the hold is not contradicted');
ok(E.holdsDisconnectedHub({stable:true,connectionState:'disconnected',link,now})===true&&E.holdsDisconnectedHub({stable:true,connectionState:'disconnected',link:{hbAt:now-13000,netAt:now-13000},now})===false&&E.holdsDisconnectedHub({stable:false,connectionState:'disconnected',link,now})===false,'ICE disconnected is held for a stable hub for 12 s of silence and not for others');
ok(E.reelectDelayMs(true)===12100&&E.reelectDelayMs(false)===4100,'re-election timer: 12.1 s for a stable hub, 4.1 s otherwise');
// frames
const seg=new Uint8Array(40000).map((_,i)=>i%251);const total=Math.ceil(seg.length/F.DC_CHUNK_MAX);
const inbox=new Map();
const meta={type:'seg-meta',segId:'s1',total,from:'x'};
const fm=F.decodeFrame(F.encodeJson(meta));ok(fm.kind==='json'&&fm.obj.segId==='s1','json frame round trip');
F.beginSegment(inbox,fm.obj);
const frames=[];for(let i=0;i<total;i++)frames.push(F.encodeBytes('s1',i,total,seg.subarray(i*F.DC_CHUNK_MAX,Math.min((i+1)*F.DC_CHUNK_MAX,seg.length))));
for(const f of frames.slice().reverse()){const d=F.decodeFrame(f);F.addSegmentPart(inbox,d.segId,d.idx,d.payload);}
const done=F.finishSegment(inbox,'s1');
ok(done&&done.bytes.length===seg.length&&done.bytes.every((b,i)=>b===seg[i]),'a '+seg.length+' byte segment in '+total+' chunks arrives intact even when the chunks arrive in reverse');
F.beginSegment(inbox,{segId:'s2',total:3});F.addSegmentPart(inbox,'s2',0,new Uint8Array(2));
ok(F.finishSegment(inbox,'s2')===null&&!inbox.has('s2'),'an incomplete segment is dropped at seg-end');
ok(F.decodeFrame('XX1Jabc')===null&&F.decodeFrame('WW1J{bad')===null&&F.decodeFrame('WW1Xzzz')===null,'foreign and malformed text frames are ignored');
ok(F.decodeFrame(new Uint8Array([1,2,3]).buffer)===null&&F.decodeFrame(new Uint8Array([0x57,0x57,0x32,0x42,0,0,0,0]).buffer)===null&&F.decodeFrame(new TextEncoder().encode('WW1Bnocolons').buffer)===null,'foreign, short and header-less binary frames are ignored');
F.addSegmentPart(inbox,'unknown',0,new Uint8Array(1));ok(true,'a part for an unknown segment is ignored without throwing');
// activity
const an={lastActive:0,speaking:false};
let st=A.stepSpeaking(an,true,1000);ok(st.speaking&&st.changed,'speech starts');
st=A.stepSpeaking(an,false,1200);ok(st.speaking&&!st.changed,'speech holds for 350 ms after the last active frame');
st=A.stepSpeaking(an,false,1400);ok(!st.speaking&&st.changed,'and stops after the hold');
ok(Math.abs(A.frameRms(new Uint8Array(256).fill(128)))===0&&A.frameRms(new Uint8Array(256).fill(255))>0.99,'frame RMS of silence is 0 and of full scale about 1');
ok(A.meterLevel(0.35)===1&&A.meterLevel(0.175)===0.5&&A.meterLevel(-1)===0,'meter level scales to the 0.35 ceiling and clamps');
ok(A.isActive({key:'local',rms:0.01,micSensitivity:0.045,clipVad:{isReady:true,voiceActive:true}})===true&&A.isActive({key:'x',rms:0.05,micSensitivity:0.045,clipVad:{isReady:true,voiceActive:false}})===true,'the clip VAD decides for the local key, energy for remote keys');
console.log(failed?'HUB_ELECTION_FAIL '+failed:'HUB_ELECTION_OK');
process.exit(failed?1:0);

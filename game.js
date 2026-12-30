'use strict';
const $ = id => document.getElementById(id);
const DIRS = ['N','E','S','W'];
const NAMES = {N:'צפון',E:'מזרח',S:'דרום',W:'מערב'};
const OPP = {N:'S',S:'N',E:'W',W:'E'};
const MAX_CRASHES = 5, SPAWN = 175, STOP = 44, RING = 24;
const TYPES = {
  car:{len:15,wid:9,h:6,speed:58},
  police:{len:16,wid:9,h:7,speed:80,name:'ניידת משטרה',time:14,bonus:40},
  ambulance:{len:18,wid:10,h:11,speed:74,name:'אמבולנס',time:13,bonus:50},
  fire:{len:26,wid:11,h:11,speed:64,name:'כבאית',time:16,bonus:60}
};

const store = {
  get(k){ try { return +localStorage.getItem(k) || 0; } catch { return 0; } },
  set(k,v){ try { localStorage.setItem(k,v); } catch {} }
};

let S;
let night = !!store.get('night');
function newState(mode){
  const sig = {};
  for (const d of DIRS) {
    const g = d==='N'||d==='S';
    sig[d] = {red:!g, yellow:false, green:g, blink:null};
  }
  return {mode, running:false, over:false, dir:'N', score:0, crashes:0, passed:0, level:1,
          signals:sig, cars:[], fx:[], t:0, spawn:0.5, nextEm:12, note:'', noteT:0, best:store.get('best-'+mode)};
}
S = newState('junction');

/* ---------- sound ---------- */
let audio, soundOn = true;
function beep(f=520,d=0.06,type='square'){
  if (!soundOn) return;
  try {
    audio = audio || new (window.AudioContext||window.webkitAudioContext)();
    if (audio.state==='suspended') audio.resume();
    const o = audio.createOscillator(), g = audio.createGain();
    o.type=type; o.frequency.value=f; g.gain.value=0.04;
    o.connect(g); g.connect(audio.destination); o.start(); o.stop(audio.currentTime+d);
  } catch {}
}

/* ---------- paths (world: x east, y south; right-hand traffic) ---------- */
// base path is for a car arriving from the north, then rotated
const ROT = {N:0, E:1, S:2, W:3};
function rot(p,n){ let {x,y,z=0}=p; for(let i=0;i<n;i++) [x,y]=[-y,x]; return {x,y,z}; }
function makePath(dir, mode, bridge){
  let pts = [];
  let stopAt = SPAWN - STOP, ringFrom = null, ringTo = null;
  if (mode==='roundabout') {
    const a0 = Math.atan2(-RING, -10);            // entry point, west half
    const turns = [0.5, 1, 1.5][Math.random()*3|0]; // right / straight / left (x PI)
    const enter = {x:RING*Math.cos(a0), y:RING*Math.sin(a0)};
    pts = [{x:-14,y:-SPAWN},{x:-14,y:-40},enter];
    stopAt = SPAWN - STOP - 2;
    ringFrom = lengthOf(pts);
    // counter-clockwise on screen = decreasing angle when y points south
    const sweep = turns*Math.PI - 0.55;
    for (let i=1;i<=14;i++){ const a=a0 - sweep*i/14; pts.push({x:RING*Math.cos(a), y:RING*Math.sin(a)}); }
    ringTo = lengthOf(pts);
    // exit straight out on the outbound lane
    const q = turns===0.5 ? 3 : turns===1 ? 0 : 1;
    const outA = rot({x:-14,y:40},q), outB = rot({x:-14,y:SPAWN},q);
    pts.push(outA, outB);
  } else if (mode==='interchange' && bridge) {
    pts = [{x:-9,y:-SPAWN},{x:-9,y:-110},{x:-9,y:-44,z:20},{x:-9,y:44,z:20},{x:-9,y:110},{x:-9,y:SPAWN}];
    stopAt = null;
  } else {
    const off = mode==='interchange' && (dir==='N'||dir==='S') ? -26 : -14;
    pts = [{x:off,y:-SPAWN},{x:off,y:SPAWN}];
  }
  pts = pts.map(p=>rot(p,ROT[dir]));
  return {pts, len:lengthOf(pts), stopAt, ringFrom, ringTo};
}
function lengthOf(p){ let l=0; for(let i=1;i<p.length;i++) l+=Math.hypot(p[i].x-p[i-1].x,p[i].y-p[i-1].y); return l; }
function posAt(path,s){
  const p=path.pts;
  for(let i=1;i<p.length;i++){
    const a=p[i-1], b=p[i], l=Math.hypot(b.x-a.x,b.y-a.y);
    if (s<=l || i===p.length-1) {
      const k=l?s/l:0;
      return {x:a.x+(b.x-a.x)*k, y:a.y+(b.y-a.y)*k, z:(a.z||0)+((b.z||0)-(a.z||0))*k, ux:(b.x-a.x)/(l||1), uy:(b.y-a.y)/(l||1)};
    }
    s-=l;
  }
}

/* ---------- simulation ---------- */
function spawnCar(){
  const dir = DIRS[Math.random()*4|0];
  let type='car';
  if (S.nextEm<=0 && !S.cars.some(c=>c.type!=='car'&&!c.done)) type=['police','ambulance','fire'][Math.random()*3|0];
  const bridge = S.mode==='interchange' && (dir==='N'||dir==='S') && type==='car' && Math.random()<0.5;
  const lane = dir+(bridge?'b':'');
  const T=TYPES[type];
  if (S.cars.some(c=>c.lane===lane && c.s < (c.len+T.len)/2+6)) return; // lane is full
  const c = {dir, lane, type, len:T.len, wid:T.wid, h:T.h, speed:T.speed, path:makePath(dir,S.mode,bridge), s:0,
    color:['#d9534f','#3f8fd6','#8e5bb5','#e8a33d','#4fae8b','#d8d8d8'][Math.random()*6|0],
    stopped:false, done:false, wreck:0, left:T.time||0, late:false};
  Object.assign(c, posAt(c.path,0));
  S.cars.push(c);
  if (type!=='car') { S.nextEm = 14+Math.random()*9; beep(940,.14,'sawtooth'); }
}

const inBox = c => Math.abs(c.x)<34 && Math.abs(c.y)<34 && c.z<6;

function canEnter(c){
  const s=S.signals[c.dir];
  if (s.blink==='green') return true;
  if (s.blink==='yellow') // caution: enter only if no crossing traffic is in the junction
    return !S.cars.some(o=>o!==c && o.dir!==c.dir && o.dir!==OPP[c.dir] && inBox(o));
  return s.green;
}

function blockedAhead(c){
  for (const o of S.cars) {
    if (o===c || Math.abs(o.z-c.z)>6) continue;
    const dx=o.x-c.x, dy=o.y-c.y;
    const ahead=dx*c.ux+dy*c.uy, side=Math.abs(dx*c.uy-dy*c.ux);
    const same = o.lane===c.lane;
    const onRing = S.mode==='roundabout' && onCircle(c) && onCircle(o);
    if ((same||onRing) && ahead>0.1 && side<9 && ahead < (c.len+o.len)/2+6) return true;
  }
  return false;
}
const onCircle = c => c.path.ringFrom!==null && c.s>=c.path.ringFrom-2 && c.s<=c.path.ringTo+2;

function update(dt){
  S.t+=dt; S.noteT-=dt; S.spawn-=dt; S.nextEm-=dt;
  if (S.spawn<=0) {
    spawnCar();
    S.spawn = Math.max(0.55, 1.6 - S.level*0.12) * (0.7+Math.random()*0.6);
  }
  for (const c of S.cars) {
    if (c.wreck>0) { c.wreck-=dt; c.stopped=true; if (Math.random()<dt*9) S.fx.push({x:c.x,y:c.y,z:8,vx:0,vy:0,vz:18,life:1,smoke:true}); continue; }
    if (c.type!=='car' && !c.done) {
      c.left-=dt;
      if (c.left<=0 && !c.late) { c.late=true; S.score=Math.max(0,S.score-20); note(TYPES[c.type].name+' התעכב/ה! ‎-20'); }
    }
    let speed = c.speed * (S.signals[c.dir].blink==='yellow' && c.s<SPAWN+30 && c.path.stopAt!==null ? 0.6 : 1);
    let stop = blockedAhead(c);
    const st=c.path.stopAt;
    if (!stop && st!==null) {
      const front=c.s+c.len/2;
      if (front<=st && front+speed*dt>=st) {
        if (!canEnter(c)) stop=true;
        // yield to traffic already on the roundabout
        else if (S.mode==='roundabout') {
          const e=c.path.pts[2];
          if (S.cars.some(o=>o!==c && onCircle(o) && Math.hypot(o.x-e.x,o.y-e.y)<22) ||
              S.cars.filter(onCircle).length>=5) stop=true;
        }
      }
    }
    c.stopped=stop;
    if (!stop) { c.s+=speed*dt; Object.assign(c,posAt(c.path,c.s)); }
    const passAt = st===null ? SPAWN+20 : st+2*STOP;
    if (!c.done && c.s>passAt) {
      c.done=true; S.passed++;
      let pts=10;
      if (c.type!=='car') { pts = c.late?10:TYPES[c.type].bonus; beep(1040,.12); }
      S.score+=pts;
      const lvl=1+Math.floor(S.passed/15);
      if (lvl>S.level) { S.level=lvl; S.score+=50; note('שלב '+lvl+' הושלם! בונוס 50 · התנועה מתגברת'); beep(880,.2,'triangle'); }
    }
  }
  if (S.mode!=='roundabout') collide(0); else collide(1);
  S.cars = S.cars.filter(c => c.s<c.path.len && !(c.wreck<0));
  for (const p of S.fx) { p.x+=p.vx*dt; p.y+=p.vy*dt; p.z+=p.vz*dt; p.life-=dt; }
  S.fx = S.fx.filter(p=>p.life>0);
  if (S.crashes>=MAX_CRASHES) gameOver();
}

function collide(){
  for (let i=0;i<S.cars.length;i++) for (let j=i+1;j<S.cars.length;j++) {
    const a=S.cars[i], b=S.cars[j];
    if (a.lane===b.lane || a.wreck>0 || b.wreck>0 || Math.abs(a.z-b.z)>6) continue;
    if (S.mode==='roundabout' && (onCircle(a)||onCircle(b))) continue; // drivers yield on the ring
    if (Math.hypot(a.x-b.x,a.y-b.y)>=12) continue;
    a.wreck=b.wreck=4; a.done=b.done=true;
    S.crashes++; S.score=Math.max(0,S.score-25); beep(140,.3,'sawtooth');
    for (let k=0;k<14;k++) S.fx.push({x:(a.x+b.x)/2,y:(a.y+b.y)/2,z:6,vx:(Math.random()-.5)*90,vy:(Math.random()-.5)*90,vz:(Math.random()-.3)*40,life:.5});
  }
}
function note(t){ S.note=t; S.noteT=2.5; }

function gameOver(){
  S.running=false; S.over=true;
  if (S.score>S.best) { S.best=S.score; store.set('best-'+S.mode,S.score); }
  openMenu('המשמרת נגמרה', `ניקוד: ${S.score} · שלב: ${S.level} · שיא: ${S.best}`);
}

/* ---------- isometric pixel-art map ---------- */
const cv=$('map'), cx=cv.getContext('2d');
let W=0,H=0, ground=null;
const iso=(x,y,z=0)=>[Math.round(W/2+(x-y)), Math.round(H/2+(x+y)/2-z)];

function resize(){
  const r=cv.parentElement.getBoundingClientRect(), dpr=window.devicePixelRatio||1;
  const scale=Math.max(1, Math.floor(Math.min(r.width*dpr/300, r.height*dpr/190)));
  W=cv.width=Math.ceil(r.width*dpr/scale); H=cv.height=Math.ceil(r.height*dpr/scale);
  buildGround();
}
const hash=(a,b)=>{ let n=(a*374761393+b*668265263)|0; n=(n^(n>>>13))*1274126177|0; return ((n^(n>>>16))>>>0)%100; };

function groundColor(x,y){
  const ax=Math.abs(x), ay=Math.abs(y), r=Math.hypot(x,y);
  const h=hash(Math.floor(x/2),Math.floor(y/2));
  if (S.mode==='roundabout') {
    if (r<13) return r>11?'#d8d2c0':(h<12?'#e86a92':h<60?'#4f9a3f':'#5aa848');
    if (r<38) return h<8?'#585d66':'#50555e';
  }
  const road = ax<34||ay<34;
  if (road) {
    const along = ax<34 ? ay : ax, across = ax<34 ? ax : ay;
    if (!(ax<34&&ay<34) && (S.mode!=='roundabout'||r>40)) {
      if (across<1.5 && along>44) return '#f0c630';
      if (along>35 && along<42 && Math.floor(across/4)%2===0) return '#e8e8e0'; // crosswalk
      if (Math.abs(across-20)<1 && Math.floor(along/8)%2===0 && along>46) return '#c9cdd3';
    }
    return h<8?'#585d66':'#50555e';
  }
  if (ax<43||ay<43) return (Math.floor(x/5)+Math.floor(y/5))&1 ? '#b9b4a6':'#aca798';
  return h<10?'#4a8c3b':h<14?'#62b04c':'#549d42';
}
function buildGround(){
  ground=document.createElement('canvas'); ground.width=W; ground.height=H;
  const g=ground.getContext('2d'), img=g.createImageData(W,H), cache={};
  for (let sy=0;sy<H;sy++) for (let sx=0;sx<W;sx++) {
    const u=sx-W/2, v=(sy-H/2)*2;
    const col=groundColor((u+v)/2,(v-u)/2);
    const c=cache[col]||(cache[col]=[1,3,5].map(i=>parseInt(col.slice(i,i+2),16)));
    const k=(sy*W+sx)*4; img.data[k]=c[0]; img.data[k+1]=c[1]; img.data[k+2]=c[2]; img.data[k+3]=255;
  }
  g.putImageData(img,0,0);
}

// crisp scanline polygon (no anti-aliasing)
function poly(pts,color){
  cx.fillStyle=color;
  const ys=pts.map(p=>p[1]);
  for (let y=Math.min(...ys); y<Math.max(...ys); y++) {
    const xs=[], m=y+0.5;
    for (let i=0;i<pts.length;i++){
      const a=pts[i], b=pts[(i+1)%pts.length];
      if ((a[1]<=m&&b[1]>m)||(b[1]<=m&&a[1]>m)) xs.push(a[0]+(m-a[1])/(b[1]-a[1])*(b[0]-a[0]));
    }
    xs.sort((p,q)=>p-q);
    for (let i=0;i+1<xs.length;i+=2) cx.fillRect(Math.round(xs[i]),y,Math.max(1,Math.round(xs[i+1])-Math.round(xs[i])),1);
  }
}
const shade=(hex,f)=>'#'+[1,3,5].map(i=>Math.min(255,parseInt(hex.slice(i,i+2),16)*f|0).toString(16).padStart(2,'0')).join('');
// box with centre (x,y), forward vector (ux,uy)
function box(x,y,z,len,wid,h,col,ux=1,uy=0){
  const at=(f,s)=>[x+ux*f-uy*s, y+uy*f+ux*s];
  const c=[at(len/2,wid/2),at(-len/2,wid/2),at(-len/2,-wid/2),at(len/2,-wid/2)];
  for (let i=0;i<4;i++){
    const a=c[i], b=c[(i+1)%4];
    const nx=(a[0]+b[0])/2-x, ny=(a[1]+b[1])/2-y;
    if (nx+ny<=0.01) continue; // face points away from camera
    poly([iso(a[0],a[1],z),iso(b[0],b[1],z),iso(b[0],b[1],z+h),iso(a[0],a[1],z+h)], shade(col, ny>nx?0.72:0.52));
  }
  poly(c.map(p=>iso(p[0],p[1],z+h)),col);
}

function carSprite(c){
  const {x,y,z,ux,uy}=c, blink=Math.floor(S.t*8)%2;
  const b=(f,dz,l,w,h,col)=>box(x+ux*f,y+uy*f,z+dz,l,w,h,col,ux,uy);
  box(x+2,y+2,z,c.len,c.wid,0,'#2b3038',ux,uy); // shadow
  if (c.type==='car') { b(0,1,c.len,c.wid,4,c.color); b(-1,5,8,c.wid-1,3,'#9fd3ee'); b(-1,8,7,c.wid-1,1,c.color); }
  else if (c.type==='police') { b(0,1,c.len,c.wid,4,'#f4f6f8'); b(0,3,6,c.wid,2,'#2f62c9'); b(-1,5,8,c.wid-1,3,'#9fd3ee'); b(-1,8,3,c.wid-3,2,blink?'#ff3b30':'#1a84ff'); }
  else if (c.type==='ambulance') { b(0,1,c.len,c.wid,3,'#f4f6f8'); b(0,4,c.len,c.wid,2,'#e03a3e'); b(-3,6,11,c.wid,5,'#f4f6f8'); b(5,6,6,c.wid-1,3,'#9fd3ee'); b(-3,11,7,2,1,'#e03a3e'); b(-3,11,2,7,1,'#e03a3e'); b(5,9,2,6,2,blink?'#ff3b30':'#1a84ff'); }
  else { b(-4,1,18,c.wid,7,'#d2302c'); b(9,1,8,c.wid,9,'#e8423a'); b(10,6,6,c.wid,3,'#9fd3ee'); b(-4,8,17,2,2,'#d5d9de'); b(9,10,2,7,2,blink?'#ff3b30':'#ffd23a'); }
  if (c.wreck>0 && blink) box(x,y,z+c.h+3,4,4,3,'#ff8c1a');
  if (c.type!=='car' && !c.done) { const [sx,sy]=iso(x,y,z+24); cx.fillStyle='#111'; cx.fillRect(sx-9,sy,18,4); cx.fillStyle=c.late?'#e03a3e':'#35d07f'; cx.fillRect(sx-8,sy+1,Math.max(1,16*c.left/TYPES[c.type].time|0),2); }
}

const lit = (s,color)=> s.blink ? (s.blink===color && (S.t*2.2)%1<0.5) : s[color];
const POSTS={N:[-40,-52],E:[52,-40],S:[40,52],W:[-52,40]};
function signalSprite(d){
  const [x,y]=POSTS[d], s=S.signals[d];
  box(x,y,0,3,3,20,'#77808f');
  box(x,y,18,7,7,22,S.dir===d?'#3d7fd0':'#252a33');
  const [sx,sy]=iso(x,y,29);
  [['red','#ff3b3f',-8],['yellow','#ffcc22',-1],['green','#2ee57a',6]].forEach(([n,col,dy])=>{
    cx.fillStyle=lit(s,n)?col:'#0d0f13'; cx.beginPath(); cx.arc(sx,sy+dy+2,2.6,0,7); cx.fill();
  });
}
function glowLamps(d){
  const [x,y]=POSTS[d], s=S.signals[d], [sx,sy]=iso(x,y,29);
  [['red','#ff3b3f',-8],['yellow','#ffcc22',-1],['green','#2ee57a',6]].forEach(([n,col,dy])=>{
    if (!lit(s,n)) return;
    cx.fillStyle=col+'55'; cx.beginPath(); cx.arc(sx,sy+dy+2,7,0,7); cx.fill();
    cx.fillStyle=col; cx.beginPath(); cx.arc(sx,sy+dy+2,2.6,0,7); cx.fill();
  });
}
function building(x,y,w,d,h,col){
  box(x,y,0,w,d,h,col);
  for (let z=4;z<h-4;z+=7) for (let k=-w/2+4;k<w/2-2;k+=7) {
    poly([iso(x+k,y+d/2,z),iso(x+k+3,y+d/2,z),iso(x+k+3,y+d/2,z+4),iso(x+k,y+d/2,z+4)],'#bfe4f5');
  }
  box(x,y,h,w-6,d-6,2,shade(col,0.8));
}
function tree(x,y){ box(x,y,0,3,3,6,'#7a5332'); box(x,y,6,11,11,7,'#2f7a34'); box(x,y,13,7,7,5,'#3c9440'); }
const SCENERY=[
  [-78,-78,34,34,30,'#c8654f'],[82,-74,30,40,20,'#d9c27a'],[-84,80,40,30,18,'#7f97bd'],[84,86,32,32,34,'#b9b2c6'],
  [-135,-60,26,26,14,'#d18f52'],[-60,-135,26,26,16,'#8fb59a'],[135,62,26,26,16,'#c8654f'],[62,135,26,26,14,'#d9c27a']
];
const TREES=[[-55,-105],[-108,-52],[58,-60],[60,-112],[118,-55],[-60,58],[-58,115],[-120,60],[60,60],[120,115],[-125,-125],[130,-120],[-130,130]];

function render(){
  cx.drawImage(ground,0,0);
  const items=[];
  const add=(x,y,draw,z=0)=>items.push({k:x+y+z*4,draw});
  for (const b of SCENERY) add(b[0],b[1],()=>building(...b));
  for (const t of TREES) add(t[0],t[1],()=>tree(...t));
  for (const d of DIRS) add(...POSTS[d],()=>signalSprite(d));
  for (const c of S.cars) add(c.x,c.y,()=>carSprite(c),c.z);
  if (S.mode==='roundabout') add(0,0,()=>tree(0,0));
  if (S.mode==='interchange') {
    // bridge: pillars + deck segments, depth-sorted with the cars
    for (const py of [-40,40]) for (const px of [-18,18]) add(px,py,()=>box(px,py,0,5,5,17,'#8b8f98'));
    for (let y=-105;y<105;y+=10) {
      const h=a=>Math.max(0,Math.min(20,(110-Math.abs(a))/66*20));
      add(0,y+5,()=>{
        poly([iso(-18,y,h(y)),iso(18,y,h(y)),iso(18,y+10,h(y+10)),iso(-18,y+10,h(y+10))],'#646a75');
        for (const px of [-18,17]) poly([iso(px,y,h(y)+2),iso(px,y+10,h(y+10)+2),iso(px,y+10,h(y+10)-3),iso(px,y,h(y)-3)],'#a7abb3');
      }, h(y+5)-1.5);
    }
  }
  items.sort((a,b)=>a.k-b.k).forEach(i=>i.draw());
  if (night) {
    cx.fillStyle='rgba(12,22,60,0.58)'; cx.fillRect(0,0,W,H);
    for (const d of DIRS) glowLamps(d);
    for (const c of S.cars) if (!c.wreck) { const [hx,hy]=iso(c.x+c.ux*(c.len/2+1),c.y+c.uy*(c.len/2+1),c.z+2); cx.fillStyle='#fff6c4'; cx.fillRect(hx-1,hy-1,2,2); }
  }
  for (const p of S.fx) {
    const [sx,sy]=iso(p.x,p.y,p.z), n=p.smoke?2+(1-p.life)*5|0:2;
    cx.fillStyle=p.smoke?`rgba(90,94,102,${p.life*.7})`:'#ffd166'; cx.fillRect(sx,sy,n,n);
  }
  // direction tags
  cx.font='bold 10px Arial'; cx.textAlign='center'; cx.textBaseline='middle';
  for (const d of DIRS) {
    const [sx,sy]=tagPos(d);
    cx.fillStyle=S.dir===d?'#2b6cb8':'#1b2029'; cx.fillRect(sx-17,sy-8,34,15);
    cx.fillStyle='#fff'; cx.fillText(NAMES[d],sx,sy);
  }
}
function tagPos(d){
  const v={N:[0,-1],E:[1,0],S:[0,1],W:[-1,0]}[d];
  let k=110; const p=()=>iso(v[0]*k+v[1]*44, v[1]*k-v[0]*44);
  while (k>50) { const [x,y]=p(); if (x>18&&x<W-18&&y>30&&y<H-10) break; k-=5; }
  return p();
}
cv.addEventListener('pointerdown',e=>{
  const r=cv.getBoundingClientRect(), x=(e.clientX-r.left)/r.width*W, y=(e.clientY-r.top)/r.height*H;
  let best=null, bd=30;
  for (const d of DIRS) for (const [px,py] of [tagPos(d), iso(...POSTS[d],28)]) {
    const dist=Math.hypot(px-x,py-y); if (dist<bd) { bd=dist; best=d; }
  }
  if (best) selectDir(best);
});

/* ---------- dashboard ---------- */
const dc=$('dash').getContext('2d');
function plate(pts,fill,stroke){ dc.beginPath(); pts.forEach((p,i)=>i?dc.lineTo(...p):dc.moveTo(...p)); dc.closePath(); dc.fillStyle=fill; dc.fill(); dc.lineWidth=5; dc.strokeStyle=stroke; dc.stroke(); }
function disc(x,y,r,f){ dc.beginPath(); dc.arc(x,y,r,0,7); dc.fillStyle=f; dc.fill(); }
function screw(x,y){ disc(x,y,7,'#1b1e24'); disc(x,y,5,'#8b929d'); dc.fillStyle='#343942'; dc.fillRect(x-4,y-1,8,2); dc.fillRect(x-1,y-4,2,8); }
function gauge(x,y,r,value,max,label,opts={}){
  disc(x,y,r+7,'#16191f'); disc(x,y,r+4,'#9aa1ab'); disc(x,y,r,'#4a505b'); disc(x,y,r-4,'#565d69');
  const a0=Math.PI*0.75, sweep=Math.PI*1.5, ang=v=>a0+sweep*Math.max(0,Math.min(1,v/max));
  const arc=(f,t,c)=>{ dc.beginPath(); dc.arc(x,y,r-9,a0+sweep*f,a0+sweep*t); dc.lineWidth=r>40?6:4; dc.strokeStyle=c; dc.stroke(); };
  arc(0,.4,'#4fbf6a'); arc(.4,.7,'#d8dde4'); arc(.7,1,'#e5484d');
  dc.textAlign='center'; dc.textBaseline='middle'; dc.fillStyle='#fff';
  for (let i=0;i<=10;i++) {
    const a=a0+sweep*i/10, c=Math.cos(a), s=Math.sin(a);
    dc.beginPath(); dc.moveTo(x+c*(r-13),y+s*(r-13)); dc.lineTo(x+c*(r-6),y+s*(r-6)); dc.lineWidth=2; dc.strokeStyle='#fff'; dc.stroke();
    if (opts.numbers && i%2===0) { dc.font='bold 13px Arial'; dc.fillText(Math.round(max*i/10),x+c*(r-24),y+s*(r-24)); }
  }
  dc.font=`bold ${r>40?15:11}px Arial`; dc.fillText(label,x,y+r*0.62);
  const a=ang(value);
  dc.beginPath(); dc.moveTo(x-Math.cos(a)*8,y-Math.sin(a)*8); dc.lineTo(x+Math.cos(a)*(r-10),y+Math.sin(a)*(r-10));
  dc.lineCap='round'; dc.lineWidth=r>40?5:3; dc.strokeStyle='#ff5a2a'; dc.stroke(); dc.lineCap='butt';
  disc(x,y,r>40?9:5,'#1b1e24');
}
function lamp(x,y,on,col){ disc(x,y,16,'#16191f'); disc(x,y,13,'#777f8a'); disc(x,y,9,on?col:shade(col,.3)); if(on){disc(x-3,y-3,3,'#eafff0');} }
function sideLever(x,down,col,text){
  dc.fillStyle='#14171c'; dc.fillRect(x-6,78,12,80);
  const y=down?142:100;
  dc.fillStyle='#8b929d'; dc.fillRect(x-4,Math.min(y,120),8,Math.abs(120-y)+1);
  disc(x,y,24,'#1b1e24'); disc(x,y,20,col); disc(x-6,y-7,6,'#ffffff77');
  dc.fillStyle='#e8ecf2'; dc.font='bold 12px Arial'; dc.textAlign='center'; dc.fillText(text,x,186);
}
function drawDash(){
  dc.clearRect(0,0,640,210);
  plate([[4,48],[176,48],[212,6],[428,6],[464,48],[636,48],[636,204],[4,204]],'#434955','#1d2027');
  plate([[14,58],[180,58],[216,16],[424,16],[460,58],[626,58],[626,194],[14,194]],'#353b46','#6d7582');
  const stopped=S.cars.filter(c=>c.stopped);
  const lane=stopped.filter(c=>c.dir===S.dir).length;
  const em=S.cars.find(c=>c.type!=='car'&&!c.done);
  gauge(242,128,66,stopped.length,20,'עומס בצומת',{numbers:true});
  gauge(398,128,66,lane,8,'תור '+NAMES[S.dir],{numbers:false});
  gauge(320,48,34,em?Math.max(0,em.left):0,em?TYPES[em.type].time:1,'חירום');
  gauge(122,128,40,S.crashes,MAX_CRASHES,'תאונות');
  gauge(518,128,40,S.passed%15,15,'לשלב הבא');
  const s=S.signals[S.dir];
  lamp(160,50,lit(s,'green'),'#2ee57a'); lamp(480,50,!!em && Math.floor(S.t*5)%2===0,'#ff4a4a');
  sideLever(45,s.blink==='green','#4d8ee0','הבהוב ירוק');
  sideLever(595,s.blink==='yellow','#f0b62a','הבהוב צהוב');
  for (const [x,y] of [[198,62],[442,62],[24,70],[616,70],[190,184],[320,184],[450,184]]) screw(x,y);
}
$('dash').addEventListener('pointerdown',e=>{
  const r=e.target.getBoundingClientRect(), x=(e.clientX-r.left)/r.width*640;
  if (x<90) blink('green'); else if (x>550) blink('yellow');
});

/* ---------- controls ---------- */
const LEVERS=[['red','#e5373b','אדום'],['yellow','#f5bd12','צהוב'],['green','#22bd66','ירוק']];
for (const [color,hex,label] of LEVERS) {
  const d=document.createElement('div'); d.className='lever'; d.style.setProperty('--c',hex);
  d.innerHTML=`<button class="bulb" id="bulb-${color}" aria-label="${label}"></button><div class="track" id="track-${color}"><div class="knob" id="knob-${color}"></div></div>`;
  $('signals').appendChild(d);
  d.querySelector('.bulb').addEventListener('click',()=>setSignal(color,!S.signals[S.dir][color]));
  const track=d.querySelector('.track');
  let startY=null, dragged=false;
  track.addEventListener('pointerdown',e=>{ startY=e.clientY; dragged=false; track.setPointerCapture(e.pointerId); });
  track.addEventListener('pointermove',e=>{
    if (startY===null || Math.abs(e.clientY-startY)<10) return;
    dragged=true; setSignal(color, e.clientY<startY);
  });
  track.addEventListener('pointerup',()=>{ if (startY!==null && !dragged) setSignal(color,!S.signals[S.dir][color]); startY=null; });
  track.addEventListener('pointercancel',()=>startY=null);
}
function setSignal(color,val){
  if (!S.running) return;
  const cur=S.signals[S.dir];
  if (cur[color]===val && !cur.blink) return;
  for (const d of [S.dir,OPP[S.dir]]) {
    const s=S.signals[d]; s.blink=null; s[color]=val;
    if (val && color==='green') s.red=s.yellow=false;
    else if (val) s.green=false;
  }
  beep({red:340,yellow:500,green:680}[color]);
}
function blink(c){
  if (!S.running) return;
  const next=S.signals[S.dir].blink===c?null:c;
  S.signals[S.dir].blink=S.signals[OPP[S.dir]].blink=next;
  beep(c==='green'?720:460);
}
function selectDir(d){ S.dir=d; beep(580,.04); }
document.querySelectorAll('#dirs button').forEach(b=>b.addEventListener('click',()=>selectDir(b.dataset.dir)));
$('bBlinkY').onclick=()=>blink('yellow');
$('bBlinkG').onclick=()=>blink('green');
$('bSound').onclick=()=>{ soundOn=!soundOn; store.set('mute',soundOn?0:1); };
soundOn=!store.get('mute');

function openMenu(title,msg){
  $('title').textContent=title; if (msg) $('msg').textContent=msg;
  $('bResume').hidden=!(S.cars.length && !S.over);
  $('menu').classList.remove('hidden');
}
function pause(){ if (S.running) { S.running=false; openMenu('המשחק מושהה'); } }
$('bMenu').onclick=pause;
$('bNight').onclick=()=>{ night=!night; store.set('night',night?1:0); };
$('bResume').onclick=()=>{ S.running=true; $('menu').classList.add('hidden'); };
document.querySelectorAll('[data-mode]').forEach(b=>b.addEventListener('click',()=>{
  S=newState(b.dataset.mode); S.running=true; $('menu').classList.add('hidden'); buildGround(); beep(780,.08);
}));
document.addEventListener('visibilitychange',()=>{ if (document.hidden) pause(); });

function syncUI(){
  const s=S.signals[S.dir];
  for (const [c] of LEVERS) {
    $('bulb-'+c).classList.toggle('lit',!!lit(s,c));
    $('knob-'+c).style.top=s[c]?'0px':`${$('track-'+c).clientHeight-$('knob-'+c).offsetHeight}px`;
  }
  document.querySelectorAll('#dirs button').forEach(b=>b.classList.toggle('on',b.dataset.dir===S.dir));
  $('bBlinkY').classList.toggle('on',s.blink==='yellow');
  $('bNight').classList.toggle('on',night);
  $('bBlinkG').classList.toggle('on',s.blink==='green');
  $('bSound').textContent=soundOn?'🔊 קול':'🔇 שקט';
  $('bNight').textContent=night?'☀️ יום':'🌙 לילה';
  $('hScore').textContent='ניקוד: '+S.score;
  $('hLevel').textContent='שלב: '+S.level;
  $('hCrash').textContent=`תאונות: ${S.crashes}/${MAX_CRASHES}`;
  $('hBest').textContent='שיא: '+Math.max(S.best,S.score);
  $('hMission').textContent=`משימה: עבור ${15-S.passed%15} רכבים`;
  const em=S.cars.find(c=>c.type!=='car'&&!c.done);
  const text=S.noteT>0?S.note:em?`🚨 ${TYPES[em.type].name} מכיוון ${NAMES[em.dir]} – פנו לו נתיב!`:'';
  $('banner').textContent=text; $('banner').style.display=text?'block':'none';
}

new ResizeObserver(resize).observe(cv.parentElement);
resize();
let last=performance.now();
function loop(now){
  const dt=Math.min(0.05,(now-last)/1000); last=now;
  if (S.running) update(dt);
  render(); drawDash(); syncUI();
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
if ('serviceWorker' in navigator && location.protocol==='https:' && location.hostname!=='appassets.androidplatform.net')
  navigator.serviceWorker.register('sw.js').catch(()=>{});

"use strict";

// Exercise the same movement controller used in both browser windows.
// This check only needs Node and runs without a WebGL context.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const source = fs.readFileSync(path.join(__dirname, "behavior.js"), "utf8");
const make = vm.runInNewContext(source + "\nfoxBehavior");
function controller(gust={value:0}) {
  return make({gust,
    mix: (a,b,u) => a + (b-a)*u,
    ease(a,b,x) {
      const u = Math.min(1, Math.max(0, (x-a)/(b-a)));
      return u*u*(3-2*u);
    }
  });
}

// A tap while the moth is visible must not restart its flight or snap
// the paw back to the rock. Check both sides of each change of direction.
for (const fps of [24, 30, 60, 144]) {
  const dt = 1/fps;
  const fox = controller();
  const visits = [];
  const changes=[];
  let wasUp=false;
  for (let i = 0; i < 415*fps; i++) {
    const pose = fox.sample(i*dt,dt,0,0,false);
    for (const key of ["open","rise","reach","breath"]) {
      assert(pose[key] >= -.001 && pose[key] <= 1.001, key);
    }
    if (Math.abs(pose.moth-4.48)<.5*dt) visits.push(pose.reach);
    if ((pose.rise>.5)!==wasUp) {
      wasUp=!wasUp;
      changes.push(i*dt);
    }
  }
  assert(changes.length>=6);
  const durations=changes.slice(1).map((t,i)=>t-changes[i]);
  assert(Math.min(...durations)>19,"Allow time to rest and stay alert");
  assert(new Set(durations.map(Math.round)).size>3,"Vary the quiet intervals");
  assert(visits[0] > .95, "The first swipe should meet the moth");
  assert(visits.some(x => x < .01), "The fox should sometimes just watch");
  for (const tap of [4.91,5.14,5.38,5.62,5.92,6.12,6.43]) {
    const interrupted = controller(), reference = controller();
    for (let i = 4*fps; i <= 8*fps; i++) {
      const time = 4+i*dt;
      if (i === Math.round(tap*fps)) interrupted.wake(time);
      const expected = reference.sample(time,dt,0,0,false);
      const actual = interrupted.sample(time,dt,0,0,false);
      for (const key of ["moth","reach","reachOut","curl"]) {
        assert.equal(actual[key],expected[key],key + " interrupted at " + tap);
      }
    }
  }
  const sleeping = controller();
  sleeping.wake(62);
  let lastAge = 0;
  for (let i = 0; i <= 3.3*fps; i++) {
    const pose = sleeping.sample(62+i*dt,dt,0,0,false);
    assert(pose.moth > lastAge, "A summoned flight should continue until departure");
    lastAge = pose.moth;
    if (i === Math.round(1.61*fps)) assert(pose.reach > .86);
  }
  const still = sleeping.sample(20,dt,0,0,true);
  const later = sleeping.sample(29,dt,0,0,true);
  for (const key of ["breath","rise","reach","tilt","turn","nod","open"]) {
    assert.equal(still[key], later[key]);
  }
}
console.log("Fox timing, interrupted reaches, wake-up and reduced motion passed.");

// The forward paw must finish moving before it takes the chin's weight.
for (const fps of [24,60,144]) {
  const dt=1/fps;
  const settle=48.30107192835203;
  for (const interrupt of [false,true]) {
    const fox=controller();
    let firstStep,firstContact,previous;
    for(let tick=0;tick<5*fps;tick++){
      const time=settle-1+tick*dt;
      if(interrupt&&tick===Math.round(2.5*fps))fox.wake(time);
      const pose=fox.sample(time,dt,0,0,false);
      if(firstStep===undefined&&pose.step>.1)firstStep=time;
      if(firstContact===undefined&&pose.chinLoad>.5)firstContact=time;
      if(previous)assert(Math.abs(pose.chinLoad-previous.chinLoad)<4*dt);
      if(pose.chinLoad>.8)assert(pose.tuck>.85&&pose.step<.18);
      previous=pose;
    }
    assert(firstStep<firstContact&&firstContact-firstStep>.6, JSON.stringify({fps,interrupt,firstStep,firstContact}));
    assert(interrupt?previous.chinLoad<.01:previous.chinLoad>.98);
    assert.equal(fox.sample(settle,dt,0,0,true).chinLoad,0);
  }
}
console.log("Paw placement, chin contact and interrupted settling passed.");

// Sweep the production tail meshes through a reach, long rest and wake-up.
// Inspect the rings before adding the fine hairs. The outside of a plume
// must advance along its centre line even on the inside of a tight curve.
const read = name => fs.readFileSync(path.join(__dirname, name), "utf8");
const T = vm.runInNewContext(read("vendor/three.min.js") + "\nTHREE");
const V = (...xyz) => new T.Vector3(...xyz);
const surfaces = [];
const tails = vm.runInNewContext(read("kitsune.js") + "\nmoonTails", {plumeFibres:()=>()=>{}});
const sweep = tails({
  V, mesh:()=>({}),
  ease(a,b,x) {
    const u = Math.min(1, Math.max(0, (x-a)/(b-a)));
    return u*u*(3-2*u);
  },
  grid(cols,rows) {
    const position = new T.BufferAttribute(new Float32Array(3*(cols+1)*(rows+1)),3);
    surfaces.push({cols,rows,position});
    return {attributes:{position},computeVertexNormals(){}};
  }
}, {});
const fox = controller();
const temp = V(), axis = V(), previous = V();
for (let frame = 0; frame < 1200; frame++) {
  const t = frame / 12;
  if (frame === 12*62) fox.wake(t);
  sweep(t, fox.sample(t,1/12,0,0,false), 1/12);
  if (frame%4) continue;
  const shapes = surfaces.map(({cols,rows,position}) => {
    const rings = [];
    for (let j = 0; j <= rows; j++) {
      const k = j*(cols+1);
      const center = V();
      for (let a = 0; a < cols; a++) center.add(temp.fromBufferAttribute(position,k+a));
      center.divideScalar(cols);
      if (j) {
        axis.subVectors(center,rings[j-1].center);
        for (let a = 0; a < cols; a++) {
          const edge = temp.fromBufferAttribute(position,k+a);
          edge.sub(previous.fromBufferAttribute(position,k+a-cols-1));
          assert(edge.dot(axis)>0,"Tail folded back at "+t);
        }
      }
      rings.push({center,radius:temp.fromBufferAttribute(position,k).distanceTo(center)});
    }
    return rings.slice(Math.ceil(rows/2));
  });
  for (let i = 1; i <= 4; i++) {
    for (const a of shapes[i]) for (const b of shapes[i+1]) {
      assert(a.center.distanceTo(b.center)>a.radius+b.radius,"Rear plumes crossed at "+t);
    }
  }
}
console.log("Tail sweep and separation passed.");

// Subtract the undisturbed swell to isolate the motion from a single tap.
// A centred impact lifts both sides equally. An off-centre wave must tip
// the raft towards opposite banks depending on its direction of travel.
const buoy = vm.runInNewContext(read("river.js") + "\nlanternMotion");
function response(x, z, fps) {
  const rest = buoy(), struck = buoy();
  const hits = [{x,y:z,z:0,w:1.37}];
  const base = {x:0,z:0}, dt = 1/fps;
  const samples = [];
  for (let i=0; i<=5*fps; i++) {
    const a = rest(i*dt,dt,base,.53,[]);
    const b = struck(i*dt,dt,base,.53,hits);
    const sample = {};
    for (const k of ["x","y","z","sx","sz"]) {
      sample[k] = b[k]-a[k];
      assert(Number.isFinite(sample[k]));
    }
    samples.push(sample);
  }
  for (const delta of Object.values(samples.at(-1))) assert(Math.abs(delta)<1e-6);
  return samples;
}
for (const fps of [24,30,60,144]) {
  const centre = response(0,0,fps);
  assert(centre.every(p=>Math.abs(p.sx)+Math.abs(p.sz)<1e-8));
  assert(centre.some(p=>p.y>.014));
  for (const [x,z,tilt,drift] of [[1,0,"sx","x"],[0,1,"sz","z"]]) {
    const left = response(-x,-z,fps), right = response(x,z,fps);
    // Tilt saturates on a steep swell, so compare the direction of the
    // full response, including the rebound and the small phase lag.
    let dot=0, energyL=0, energyR=0;
    for (let i=0; i<left.length; i++) {
      assert(Math.abs(left[i].y-right[i].y)<1e-8);
      dot+=left[i][tilt]*right[i][tilt];
      energyL+=left[i][tilt]**2;
      energyR+=right[i][tilt]**2;
      assert(Math.abs(left[i][drift]+right[i][drift])<1e-8);
    }
    assert(dot<-.95*Math.sqrt(energyL*energyR),"Opposing waves should reverse the tilt");
    assert(left.some(p=>p[tilt]>.025) && left.some(p=>p[tilt]<-.025));
    assert(left.some(p=>p[drift]>.008) && left.some(p=>p[drift]<-.008));
  }
}
console.log("Lantern lift, directional pitch, roll, drift and settling passed.");

// Refresh rates need not be divisible by the selected limit.
{
  const {framePacer,sceneScale}=vm.runInNewContext(read("shrine.js")+"\n({framePacer,sceneScale})");
  for(const hz of [60,75,120,144])for(const cap of [0,30,60]){
    const due=framePacer(cap);
    let count=0;
    for(let i=0;i<hz*10;i++)if(due(i*1000/hz))count++;
    assert.ok(Math.abs(count-10*(cap||hz))<=1, [hz,cap,count].join("/"));
    assert.ok(due(20000));
    if(cap)assert.ok(!due(20004));
  }
  const wide=mode=>sceneScale(3440,1440,1,mode);
  assert.ok(wide("eco")<wide("auto")&&wide("auto")<wide("high"));
  assert.equal(sceneScale(1920,1080,1,"auto"),1);
}
console.log("Frame limits and ultrawide pixel budgets passed.");

// Roll results and private state must never be forwarded as scene events.
{
  const code = fs.readFileSync(path.join(__dirname, "offerings.js"), "utf8");
  function display() {
    const events = [];
    return {
      events,
      CustomEvent: class { constructor(type, {detail}) { this.type = type; this.detail = detail; } },
      document: {dispatchEvent(event) { events.push(event.detail.kind); }}
    };
  }
  const window = display(), table = display(), reduceMotion = {matches:false};
  const signal = vm.runInNewContext(code + "\nsignalPool", {window,table,reduceMotion});
  const health = vm.runInNewContext(code + "\nhpCue");
  assert.deepEqual([[1,0],[0,7],[5,6],[6,5]].map(([a,b])=>health(a,b)),["fall","revive","heal","damage"]);
  const kinds=["heal","damage","critical","fall","revive","release","round","victory"];
  for (const kind of kinds) signal(kind);
  assert.deepEqual(window.events, kinds);
  assert.deepEqual(table.events, ["round","victory"]);
  reduceMotion.matches = true;
  signal("round");
  signal("victory");
  assert.equal(window.events.length, kinds.length);
  assert.equal(table.events.length, 2);
}
console.log("Private effects, public round cues and reduced motion passed.");

// The moving window includes the previous boat even at the round boundary.
{
  const order=vm.runInNewContext(read("procession.js")+read("encounter.js")+"\npoolOrder");
  for(const n of [1,2,8,9,17,24,32,99,318]){
    const rows=Array.from({length:n},(_,i)=>({id:i+1}));
    for(const size of [3,5,6,8])for(let first=0;first<n;first+=1){
      const previous=rows[(first+n-1)%n].id;
      const actor=rows[(first+3*n-3)%n].id;
      const target=rows[(first+2*n-2)%n].id;
      const {near,far}=order(rows,first,size,actor,target);
      assert.deepEqual([...near],rows.concat(rows).slice(first,first+Math.min(size,n)));
      assert.equal(far.length,Math.min(n-near.length,24));
      const ids=new Set(near.map(r=>r.id));
      for(const {row,index} of far){
        assert.equal(rows[index],row);
        assert(!ids.has(row.id));
        ids.add(row.id);
      }
      for(const id of [actor,target,previous])assert(ids.has(id));
    }
  }
}
console.log("Turn continuity and distant lantern limits passed.");

// A leaf or fish must never pull the animal out of a nap or interrupt
// the paw trajectory. A sustained target should draw both eyes and muzzle.
{
  const visitor={weight:1,point:{x:.35,y:.1,z:3.84}};
  for(const fps of [24,60,144]){
    const tracking=controller(),plain=controller();
    for(let i=0;i<65*fps;i++){
      const t=i/fps;
      const a=tracking.sample(t,1/fps,0,0,false,visitor);
      const b=plain.sample(t,1/fps,0,0,false);
      assert.equal(a.rise,b.rise);
      assert.equal(a.reach,b.reach);
      assert.equal(a.open,b.open);
      if(t<11||t===62)assert.equal(a.turn,b.turn);
      if(t===16){
        assert(a.turn<-.35 && a.nod>.28 && a.gazeX<-.4 && a.gazeY<-.4);
      }
    }
    assert.equal(tracking.sample(63,1/fps,1,1,true,visitor).watchWeight,0);
  }
}
// A tap near a sleeping fox draws a short look, with no paw gesture.
for (const fps of [24,60,144]) {
  const fox=controller(), quiet=controller(), dt=1/fps;
  const point={x:-1,y:0,z:4.5};
  let look,recovered;
  for(let i=0;i<=4*fps;i++){
    const age=i*dt,t=62+age;
    const pose=fox.sample(t,dt,0,0,false,{point,weight:1,splashAge:age});
    const idle=quiet.sample(t,dt,0,0,false);
    assert.equal(pose.reach,idle.reach);
    if(i===Math.round(.3*fps)){
      assert(pose.gazeX<idle.gazeX-.1,"Eyes should turn first");
      assert(Math.abs(pose.turn-idle.turn)<Math.abs(pose.gazeX-idle.gazeX));
    }
    if(i===fps)look=pose;
    if(i===4*fps)recovered=[pose,idle];
  }
  assert(look.open>.38&&look.rise>.33&&look.turn<-.3);
  assert(Math.abs(recovered[0].turn-recovered[1].turn)<.001);
  assert.equal(fox.sample(63,dt,0,0,true,{point,weight:1,splashAge:1}).watchWeight,0);
}
{
  const {shrineWeather,driftLeaf}=vm.runInNewContext(read("weather.js")+"\n({shrineWeather,driftLeaf})");
  const ease=(a,b,x)=>{const t=Math.min(1,Math.max(0,(x-a)/(b-a)));return t*t*(3-2*t)};
  let stars=0,lit=false,cloud=false;
  for(let tick=0;tick<3600*8;tick++){
    const sky=shrineWeather(tick/8,ease);
    assert(sky.cover>=0&&sky.cover<=1&&sky.breeze>=0&&sky.breeze<=1);
    if(sky.cover>.59)cloud=true;
    if(sky.meteor>=0&&!lit)stars++;
    lit=sky.meteor>=0;
  }
  assert(cloud&&stars>20&&stars<35);
  const hull={x:0,y:0,z:.6,w:1};
  for(const fps of [24,60,144]){
    const p={x:-.64,z:.023,lane:.023,spin:0,phase:.6,radius:.068};
    let nearest=Infinity;
    for(let i=0;i<18*fps;i++){
      driftLeaf(p,1/fps,i/fps,[hull],0);
      nearest=Math.min(nearest,Math.hypot(p.x,p.z));
    }
    assert(nearest>=.368-1e-7&&nearest<.41);
    assert(p.x>.54,"Leaf must float past the lantern without lodging underneath");
    const hit={x:0,y:0,z:0,w:1.37};
    const drift={x:1,z:.3,lane:.3,spin:0,phase:1,radius:.07};
    const lifted={...drift};
    let peak=0;
    for(let i=0;i<3*fps;i++){
      driftLeaf(drift,1/fps,i/fps,[],0);
      driftLeaf(lifted,1/fps,i/fps,[],0,[hit]);
      peak=Math.max(peak,lifted.y-drift.y);
    }
    assert(peak>.016&&lifted.x>drift.x+.06);
    assert.equal(lifted.y,drift.y,"The leaf must settle after the ripple passes");

  }
}
console.log("Splash attention, gaze priority, weather timing and floating leaf motion passed.");

// Private health, turn order and weather use the same pure rules in the
// browser and in Node. Test at the last-to-first turn, too.
{
  const {adjustHealth,processionStart,poolOrder}=vm.runInNewContext(read("procession.js")+read("encounter.js")+
    "\n({adjustHealth,processionStart,poolOrder})");
  const row={hp:12,max:14,temp:7};
  assert.equal(adjustHealth(row,-3),3);
  assert.deepEqual([row.hp,row.temp],[12,4]);
  assert.equal(adjustHealth(row,-8),4);
  assert.deepEqual([row.hp,row.temp],[8,0]);
  adjustHealth(row,-20);
  row.failures=2;row.passes=1;row.temp=3;
  adjustHealth(row,-3);
  assert.deepEqual([row.hp,row.failures,row.passes],[0,2,1]);
  adjustHealth(row,20);
  assert.deepEqual([row.hp,row.failures,row.passes],[14,0,0]);
  for(const n of [9,24,318]){
    const rows=Array.from({length:n},(_,i)=>({id:i+1}));
    let previous;
    for(let i=0;i<=n;i++){
      const id=rows[i%n].id;
      const {near}=poolOrder(rows,processionStart(rows,id,8),8,id,null);
      assert.equal(near[1].id,id);
      if(previous)assert.deepEqual(previous.slice(1),near.slice(0,-1));
      previous=near;
    }
  }
  console.log("Temporary HP, recovery and continuous procession passed.");
}
{
  const shower=vm.runInNewContext(read("weather.js")+"\nshowerLevel");
  const ease=(a,b,x)=>Math.min(1,Math.max(0,(x-a)/(b-a)));
  assert.equal(shower("clear",32,ease),0);
  assert.equal(shower("auto",0,ease),0);
  assert(shower("auto",32,ease)>.4);
  assert(shower("rain",0,ease)>.7);
  for(const fps of [24,60,144]){
    const fox=controller();
    let peak=0,bow=0,lead=0,trail=0,release=0;
    for(let i=0;i<=120*fps;i++){
      const p=fox.sample(i/fps,1/fps,0,0,false);
      assert(p.groom*p.reach<.001);
      peak=Math.max(peak,p.rub);
      bow=Math.max(bow,p.bowStretch);
      lead=Math.max(lead,p.bowStretch-p.trail);
      trail=Math.max(trail,p.trail-p.bowStretch);
      release=Math.max(release,p.withdraw*(1-p.reachOut));
    }
    assert(peak>.9&&bow>.99);
    assert(lead>.18 && trail>.15,"Stagger the forepaws through the stretch");
    assert(release>.48,"Roll the wrist back before planting the pad");
    const pose=fox.sample(21.6,1/fps,0,0,true);
    assert.equal(pose.groom+pose.bowStretch+pose.trail+pose.withdraw,0);
  }
  console.log("Showers, grooming and foreleg stretch passed.");
}

// Let the fox test the breeze between encounters. Reaching, sleeping,
// following a splash and reduced motion all have priority over scent.
for(const fps of [24,60,144]){
  const gust={value:0}, fox=controller(gust);
  let high=0,sniff=0,low=0;
  for(let i=0;i<65*fps;i++){
    const t=i/fps;
    gust.value = (t>13 && t<17 || t>58 || t<10) ? .9 : 0;
    const pose=fox.sample(t,1/fps,0,0,false);
    if(t>13&&t<17){
      high=Math.max(high,pose.scent);
      sniff=Math.max(sniff,pose.quiver);
    }
    if(t>60)low=Math.max(low,pose.quiver);
    if(t>55||pose.reach>.1)assert(pose.scent<.001);
    assert(Number.isFinite(pose.ear(-1).flick));
  }
  assert(high>.95&&sniff>.61,"Catch the scent with the muzzle");
  assert(low<.51,"Sleeping whiskers twitch less than a full sniff");
  const watching=controller(gust).sample(15,1/fps,0,0,false,{
    point:{x:1,y:0,z:3},weight:1,splashAge:1
  });
  assert(watching.watchWeight>.95 && watching.scent<.001,"A splash takes priority over the breeze");
  const still=fox.sample(64,1/fps,0,0,true);
  assert.equal(still.wind+still.scent+still.quiver+still.shift,0);
}
const flight=vm.runInNewContext(read("wildlife.js")+"\ncraneFlight");
for(let i=0;i<4;i++){
  assert(flight(3.45,i).y < 0,"Cranes should arrive below the pool");
  assert.equal(flight(56,i),null);
  let previous;
  for(let tick=0;tick<47*24;tick++){
    const bird=flight(tick/24,i);
    assert(Object.values(bird).every(Number.isFinite));
    if(previous){
      assert(bird.x>previous.x && bird.x-previous.x<.17);
      assert(Math.abs(bird.shoulder-previous.shoulder)<.32);
    }
    previous=bird;
  }
}
console.log("Wind response, sleep, reduced motion and crane flight passed.");

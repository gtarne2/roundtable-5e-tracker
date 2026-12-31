"use strict";

// Project a swimming fish in a shallow arc. The lateral wave travels aft,
// gaining amplitude from the shoulders to the forked tail.
function koi(ctx, x, y, size, turn, phase, light, direction) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size * direction, size);
  ctx.rotate(turn);
  const beat = Math.sin(phase);
  const bend = Math.sin(phase - 1.3);
  const tail = Math.sin(phase - 2.4);
  const hip = 6 * bend;
  const tip = 15 * tail;
  ctx.globalAlpha = light * .4;
  ctx.fillStyle = "#062220";
  ctx.beginPath();
  ctx.ellipse(-3, 13, 55, 8, 0, 0, 2 * Math.PI);
  ctx.fill();
  ctx.translate(0, 1.6 * beat);
  ctx.fillStyle = "#ffe9c5";
  ctx.globalAlpha = light * .43;
  ctx.beginPath();
  ctx.moveTo(-33, hip - 2);
  ctx.quadraticCurveTo(-46, hip, -72, tip - 10);
  ctx.quadraticCurveTo(-69, tip - 4, -57, tip);
  ctx.quadraticCurveTo(-63, tip + 5, -70, tip + 8);
  ctx.quadraticCurveTo(-57, tip + 11, -33, hip + 2);
  ctx.fill();
  function fin(left, right, width, lift) {
    ctx.beginPath();
    ctx.moveTo(left, lift);
    ctx.quadraticCurveTo(left - width, lift * 3.15, left - width * 1.56, lift * 2.6);
    ctx.lineTo(left - width * 1.36, lift * 2.15);
    ctx.quadraticCurveTo(left - width, lift * 1.25, right, lift * .51);
    ctx.fill();
  }
  fin(21, 6, 12 - 1.5 * beat, -5);
  const fish = new Path2D();
  fish.moveTo(45, -1);
  fish.bezierCurveTo(37, -12, 13, -13, -4, -9);
  fish.bezierCurveTo(-21, -6, -28, hip - 3, -45, hip - 2);
  fish.lineTo(-45, hip + 2);
  fish.bezierCurveTo(-27, hip + 4, -7, 12, 13, 10);
  fish.quadraticCurveTo(40, 9, 45, 1);
  fish.closePath();
  ctx.globalAlpha = light;
  const scales = ctx.createLinearGradient(-40, -4, 44, 6);
  for (const [offset, tone] of [[0, "#b33d14"], [.07, "#f35c16"], [.21, "#efeedf"], [.39, "#dedfcf"],
    [.42, "#d93908"], [.56, "#fa4308"], [.59, "#e4e5d4"], [.72, "#f8e6bd"], [.74, "#f34605"], [1, "#f9560d"]]) {
    scales.addColorStop(offset, tone);
  }
  ctx.fillStyle = scales;
  ctx.fill(fish);
  ctx.save();
  ctx.clip(fish);
  ctx.fillStyle = "#ed3500";
  for (const [cx,cy,rx,ry] of [[34,-3,11,9],[22,-6,7,10],[7,1,8,13],[-4,-7,6,9],[-26,hip-1,9,5]]) {
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, .24, 0, Math.PI * 2);
    ctx.fill();
  }
  const shade = ctx.createLinearGradient(0, -11, 0, 10);
  shade.addColorStop(0, "#c4600c55");
  shade.addColorStop(.14, "#fff4caaa");
  shade.addColorStop(.33, "#ffb24900");
  shade.addColorStop(1, "#00352fe3");
  ctx.globalAlpha = .9;
  ctx.fillStyle = shade;
  ctx.fillRect(-45, -14, 95, 28);
  ctx.restore();
  ctx.globalAlpha = .82 * light;
  ctx.fillStyle = "#271d0c";
  ctx.beginPath();
  ctx.arc(36, 1.7, 1.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#fff4c8";
  ctx.beginPath();
  ctx.arc(36.5, 1.4, .59, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = light * .56;
  fin(20, 9, 12 + 2 * beat, 6.2);
  fin(-12, -19, 8, 4);
  ctx.beginPath();
  ctx.moveTo(7, -8);
  ctx.quadraticCurveTo(0, -14 - beat, -12, -14);
  ctx.quadraticCurveTo(-6, -12, -17, -5);
  ctx.fill();
  ctx.restore();
}

function shoal(ctx, tick, x, y, scale) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  for (const [offset, depth, size, direction, speed] of [
    [108, 703, .83, 1, 34], [142, 755, 1.25, 1, 39], [119, 835, 1.12, -1, 47],
  ]) {
    const phase = offset + tick * .47;
    const glide = (offset + tick * speed + 9 * Math.sin(phase) + 140) % 1960 - 140;
    const cx = direction > 0 ? glide : 1672 - glide;
    const cy = depth + 29 * Math.sin(.46 * phase) + 9 * Math.cos(phase);
    const turn = .19 * Math.cos(.46 * phase) - .1 * Math.sin(phase);
    const surface = .5 + .5 * Math.sin(phase * .51);
    koi(ctx, cx, cy, size, turn, phase * 9, .31 + surface * .52, direction);
  }
  ctx.restore();
}

// A few moths follow the glint on the collar when the guardian stirs.
function moths(ctx, state, tick, x, y, scale, speck) {
  if (!state || state.since > 5.1) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  const {roll, ruff, bell} = state.pose;
  const bx = 1171 - roll * 4 - bell * 38;
  const by = 435 - ruff * 8 - roll * 9;
  const flare = Math.max(0, 1 - Math.abs(.43 - state.since) * 2.6);
  ctx.globalCompositeOperation = "lighter";
  ctx.globalAlpha = flare;
  ctx.drawImage(speck, bx - 55, by - 55, 110, 110);
  for (let i = 0; i < 4; i++) {
    const age = (state.since - .37 - .155 * i) / 4.2;
    if (age < 0 || age > 1) continue;
    const seed = tick + i * 2.39;
    const spread = 1 - Math.exp(-3 * age);
    const cx = bx + spread * ((i - 1.7) * 125 + 53 * Math.sin(4 * seed));
    const cy = by - 350 * age + spread * 26 * Math.cos(seed * 6) - 49 * spread;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.globalAlpha = Math.min(1, age * 12, 5 * (1 - age));
    ctx.drawImage(speck, -27, -27, 54, 54);
    ctx.rotate(.72 * Math.cos(seed * 4) + .29);
    ctx.fillStyle = "#fff6be";
    for (let sign of [-1, 1]) {
      ctx.save();
      const wingspan = .62 + .45 * Math.sin(28 * seed);
      ctx.scale(sign * wingspan, 1);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.bezierCurveTo(5, -13, 16, -10, 6, -1);
      ctx.bezierCurveTo(14, 4, 5, 9, 0, 0);
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }
  ctx.restore();
}

// Long-necked silhouettes cross the distant saddle in loose formation.
// The wrist trails the shoulder as a wing folds, then opens on the glide.
function craneFlight(time,index){
  const {sin,cos}=Math;
  const cycle=Math.floor(time/83);
  const age=time-cycle*83+(cycle? -13-9*sin(cycle*5.77):4.8);
  if(age<0||age>52)return null;
  const elapsed=age-index*(.46+.06*sin(4*cycle+index));
  const phase=elapsed*(6.78+.16*index)+index*4.57+1.34;
  const side=index%2?-1:1;
  const bank=.17*sin(elapsed*.74+index)+.16*side;
  const glide=Math.min(1,Math.max(0,.72+sin(elapsed*1.45+index*1.42)));
  const stroke=.78*cos(phase)*glide;
  return {
    x:-17.31+elapsed*.91-1.14*index,
    y:-5.89+.273*elapsed+.26*sin(.59*elapsed)+.283*index*side+.069*stroke,
    z:-15-elapsed*.45+.41*index,
    bank,shoulder:.087+.85*stroke,wrist:-.26+glide*.41*cos(phase-.98)
  };
}

function moonCranes(s){
  const {scene,group,line,ball,mesh,grid,blend,bake}=s;
  const birds=[];
  const ink=0x1d1f38,down=0xfff6ee;
  for(let i=0;i<4;i++){
    const bird=group(scene);
    const body=group(bird);
    ball(body,0,0,0,.31,.083,.084,down,"CRANE",9);
    line(body,[[.19,.01,0],[.34,.052,0],[.53,.071,0],[.69,.116,0]],t=>.061-.034*t,ink,"CRANE",9,7);
    line(body,[[.19,.041,0],[.34,.078,0],[.53,.098,0],[.69,.141,0]],t=>.028-.011*t,down,"CRANE",9,5);
    ball(body,.713,.119,0,.087,.062,.051,ink,"CRANE",9);
    ball(body,.708,.163,0,.068,.031,.043,0xc93127,"CRANE",8);
    ball(body,-.261,-.006,0,.179,.052,.092,ink,"CRANE",8);
    line(body,[[.785,.12,0],[1.01,.096,0]],t=>.023-.022*t,ink,"CRANE",4,4);
    for(const z of [-.018,.018])
      line(body,[[-.16,-.031,z],[-.47,-.054,z],[-.906,-.116,z]],t=>.023-.013*t,ink,"CRANE",5,3);
    bake(body);
    const wings=[];
    for(const sign of [-1,1]){
      const arm=group(bird),hand=group(arm,0,0,sign*.43);
      mesh(arm,grid(3,7,(u,v)=>[.173-u*(.342+.08*v),.065*Math.sin(v*Math.PI),sign*.43*v],
        (u,v)=>blend(down,ink,.13*u+.14*v)),"CRANE");
      mesh(hand,grid(22,7,(u,v)=>{
        const span=.56*(1-.33*(u-.31)**2-.034*Math.cos(44*u));
        return [.173-.422*u-.19*v*v+.064*v,-.061*v*v,sign*v*span];
      },(u,v)=>blend(down,ink,.38*u+.9*v*v)),"CRANE");
      // Spread the outer flight feathers into an open fan.
      for(let j=0;j<7;j++){
        const a=j/6;
        mesh(hand,grid(3,6,(u,v)=>{
          const dx=.126-a*.413-v*v*(.089+.16*a);
          const length=.403+.249*(1-a*a)+.092*Math.sin(a*3.14);
          return [dx+(u-.5)*.113*Math.sin(3.14*v),-.049*v+.08*v**3,sign*(.106+v*length)];
        },(u,v)=>blend(0x414058,ink,.31+.65*v)),"CRANE");
      }
      bake(hand);
      wings.push({arm,hand,sign});
    }
    bird.traverse(node=>node.layers.set(2));
    bird.rotation.order="YXZ";bird.rotation.y=-.26;
    birds.push({bird,wings});
  }
  return t=>birds.forEach(({bird,wings},i)=>{
    const p=craneFlight(t,i);
    bird.visible=!!p;
    if(!p)return;
    bird.position.set(p.x,p.y,p.z);
    const age=t%83+(t<83?4.8:-13-9*Math.sin(Math.floor(t/83)*5.77));
    bird.scale.setScalar(.966*s.ease(0,3,age)*s.ease(52,47,age));
    bird.rotation.x=p.bank;
    for(const {arm,hand,sign} of wings){
      arm.rotation.x=-sign*p.shoulder;
      hand.rotation.x=-sign*p.wrist;
    }
  });
}

"use strict";

// Only round changes and a deliberate DM celebration reach the table.
function hpCue(before,after){
  if(after===0&&before>0)return "fall";
  if(before===0&&after>0)return "revive";
  return after>before?"heal":"damage";
}
function signalPool(kind,id,delay=0){
  if(reduceMotion.matches)return;
  const shared=kind==="round"||kind==="victory";
  for(const view of shared?[window,table]:[window]){
    if(!view||view.closed)continue;
    view.document.dispatchEvent(new view.CustomEvent("pool-cue",{detail:{kind,id,delay}}));
  }
}

// These markers share the lantern's world coordinates, including in
// the mirrored render. They stay vertical as the wooden hull pitches.
function lanternSigns(s){
  const {scene,group,mesh,grid,glow,blend,bake,ring}=s;
  const {PI,cos,sin}=Math,tau=PI*2;
  const spirit=group(scene);
  const fire=mesh(spirit,grid(18,18,(u,v)=>{
    const a=tau*u,r=.076*Math.pow(sin(v*PI),.68)*(1.32-v);
    return [cos(a)*r+.076*v*v,.256*v,sin(a)*r];
  },(u,v)=>blend([.97,1.55,1.22],[.13,.85,.89],v**1.72)),"PAINT");
  const aura=glow(spirit,0,.11,.019,.86,.85,0x62ffe1,.87);
  glow(spirit,0,.066,.082,.27,.29,0xfffcce,.79);
  // The lotus under an aimed lantern: red round a foe, green round a friend.
  function lotus(rim,deep,tip,light){
    const crown=group(scene);
    ring(crown,0,.023,0,.527,.009,rim,"PAINT",60).rotation.x=PI/2;
    for(let j=0;j<12;j++){
      const a=j*tau/12;
      mesh(crown,grid(4,6,(u,v)=>{
        const f=u*2-1,w=sin(v*PI)*.106*f;
        const r=.456+(j%2?.21:.287)*v;
        return [r*cos(a)-w*sin(a),.014+.049*v+.061*v**4+.145*Math.abs(w),r*sin(a)+w*cos(a)];
      },(u,v)=>blend(deep,tip,v**2.8+.11*Math.abs(u*2-1))),"PETAL");
    }
    bake(crown);
    glow(crown,0,.029,.212,2.9,.59,light,.68);
    return crown;
  }
  const crowns={foe:lotus(0xff945f,0xd41432,[1.44,.72,.382],0xff2d17),friend:lotus(0x8fffc0,0x0f8a58,[.62,1.42,.8],0x21e578)};
  const thread=mesh(scene,grid(64,1,(u,v)=>{
    const a=tau*u;
    return [.483*cos(a),.157+.081*sin(a*2.)+.019*v,.483*sin(a)];
  },(u,v)=>blend(0x25cba3,[1.17,1.31,.916],.45+.42*cos(tau*u))),"PAINT");
  const bead=glow(scene,0,0,0,.22,.22,0x71ffed,1);
  const bands=Array.from({length:8},()=>{
    const band=group(scene);
    band.add(thread.clone(),bead.clone());
    return band;
  });
  scene.remove(thread,bead);
  function update(t,lamps,entries,wall,waiting){
    spirit.visible=crowns.foe.visible=crowns.friend.visible=false;
    for(const lamp of s.lamps)lamp.w=0;
    if(wall<.49)for(const {acting,aimed,pos,scale} of waiting){
      if(acting){
        spirit.visible=true;spirit.scale.setScalar(scale);
        spirit.position.copy(pos);
        spirit.position.y+=scale*(1.09+.04*cos(t*2.65));
        fire.rotation.y=.91*sin(t*3.12);
      }
      if(aimed){
        const crown=crowns.foe;
        crown.visible=true;crown.scale.setScalar(scale);
        crown.position.copy(pos);crown.position.y+=.012;
        crown.rotation.y=t*.108;
      }
    }
    bands.forEach((band,i)=>{
      const entry=entries[i];
      band.visible=false;
      if(!entry||wall>.49)return;
      const {boat}=lamps[i],scale=boat.scale.x;
      const {node,acting,aimed}=entry;
      const size=scale*(1-s.ease(0,.5,wall));
      if(acting||aimed){
        const p=boat.position;
        const power=node.classList.contains("down")?.1:1;
        s.lamps[acting?0:1].set(p.x,p.y+.73*size,p.z,size*power*(.97+.06*sin(6*t+p.x)));
      }
      if(acting){
        spirit.visible=true;spirit.scale.setScalar(size);
        spirit.position.copy(boat.position);
        spirit.position.y+=boat.scale.y*1.09+size*(.032+.042*cos(t*2.65));
        fire.rotation.y=.91*sin(t*3.12)+.45*cos(t*5);
        fire.scale.y=1+.11*cos(t*4.86);
        aura.material.opacity=.86+.095*sin(5.1*t);
      }
      if(aimed){
        const crown=crowns[node.dataset.side==="friend"?"friend":"foe"];
        crown.visible=true;crown.scale.setScalar(size);
        crown.position.copy(boat.position);crown.position.y+=.009;
        crown.rotation.y=t*.108;
      }
      if(node.classList.contains("focused")&&!node.classList.contains("down")){
        band.visible=true;band.scale.setScalar(size);
        band.position.copy(boat.position);band.rotation.y=t*.82;
        band.children[1].position.set(.483,.165,0);
      }
    });
  }
  return update;
}

// What a lantern wears: paper charms for its conditions, a pennant on the
// viewer's own, and gauze over a creature the players cannot see yet.
// Every part is read from data attributes, so a bare lantern has none.
function lanternDress(s,boat){
  const {T,mesh,group,grid,post,ball,blend}=s;
  const {sin,cos,PI}=Math;
  s.dressing??={
    charm:grid(3,6,(u,v)=>[(u-.5)*.105,-.225*v,.012*sin(v*PI*1.6)],
      (u,v)=>v<.1||v>.93||Math.abs(u-.5)>.42?[.36,.1,.12]:[1.04,.97,.8]),
    cloth:grid(10,5,(u,v)=>[.4*u,.2*(v-.5)*(1-.62*u),.035*sin(u*7)],
      (u,v)=>Math.abs(v-.5)>.4?[1.2,1.06,.62]:blend(0x0d8f86,0x25d6c2,u)),
    gauze:grid(40,10,(u,v)=>{
      const a=2*PI*u,r=.1+.47*Math.pow(v,.62)+.028*v*sin(9*a);
      return [r*sin(a),1.09-1.04*v,r*cos(a)];
    },0xffffff),
    haze:new T.MeshBasicMaterial({color:0x9fb2e8,transparent:true,opacity:.3,depthWrite:false,side:T.DoubleSide})
  };
  const {charm,cloth,gauze,haze}=s.dressing;
  const dyes=[0xffffff,0xffb7a3,0xa7e8d0,0xd9b8ff];
  const charms=dyes.map((dye,j)=>{
    const a=(j-1.5)*.52,hook=group(boat,.4*sin(a),.84,.4*cos(a));
    hook.rotation.y=a;
    const paper=mesh(hook,charm,"PAINT");
    ball(hook,0,.012,0,.02,.02,.02,dye,"PAINT",6);
    hook.visible=false;
    return {hook,paper};
  });
  const pennant=group(boat,.05,.98,0);
  post(pennant,0,.31,0,.012,.016,.66,0xf3c069,"BRASS",7);
  ball(pennant,0,.66,0,.034,.034,.034,0xffd987,"BRASS",9);
  const flag=mesh(pennant,cloth,"PAINT",.01,.52,0);
  pennant.visible=false;
  const veil=mesh(boat,gauze,haze);
  veil.visible=false;
  return {dress(node,wall,t,phase){
    const count=wall>.49?0:Number(node.dataset.charms||0);
    charms.forEach(({hook,paper},j)=>{
      // They hang to either side, clear of the mark on the front.
      const a=(j%2?1:-1)*(j<2?.98:1.42);
      hook.visible=j<count;
      hook.position.set(.4*sin(a),.84,.4*cos(a));hook.rotation.y=a;
      paper.rotation.x=.12*sin(t*2.1+j+phase)+.3*s.gust.value;
      paper.rotation.z=.09*sin(t*1.7+j*2+phase);
    });
    pennant.visible="own" in node.dataset&&wall<.5&&!node.classList.contains("down");
    flag.rotation.y=.24*sin(t*2.2)-.3*s.gust.value;
    veil.visible="veiled" in node.dataset&&wall<.5;
  }};
}

// A bounded pool of petals, sparks and embers. One instanced draw for
// each kind of particle, with a separate clock for each occurrence.
function poolReactions(s){
  const {scene,T,view,grid,blend,ease}=s;
  const {sin,cos,PI}=Math;
  const petal=grid(3,5,(u,v)=>{
    const w=(u-.5)*sin(PI*v);
    return [w*.68,v-.5,.25*v*v+.32*w*w];
  },(u,v)=>blend(0xffae59,[1.35,1.29,.782],v));
  const spark=new T.OctahedronGeometry(1);
  const capacity=96;
  const particles=[petal,spark].map((shape,i)=>{
    const mat=new T.MeshBasicMaterial({side:T.DoubleSide,blending:i?T.AdditiveBlending:T.NormalBlending,transparent:!!i,depthWrite:!i});
    const batch=new T.InstancedMesh(shape,mat,capacity);
    batch.frustumCulled=false;batch.layers.set(1);
    // Coloured from the start, so the shader made at opening is the one a hit uses.
    batch.setColorAt(0,new T.Color());batch.count=0;
    scene.add(batch);
    return batch;
  });
  // Soft halos share a single draw call and only appear for a victory.
  const halos=new T.InstancedMesh(new T.PlaneGeometry(1,1),new T.MeshBasicMaterial({
    map:s.lightMap,transparent:true,blending:T.AdditiveBlending,depthWrite:false
  }),18);
  halos.layers.set(1);halos.frustumCulled=false;
  halos.setColorAt(0,new T.Color());halos.count=0;
  scene.add(halos);
  const temp=new T.Object3D(),color=new T.Color();
  function rise(age){
    const batch=particles[1];
    for(let i=0;i<18;i++){
      const f=i*2.39996,seed=(i*.61803)%1;
      const time=age-1.34*seed;
      for(let k=0;k<5&&batch.count<capacity;k++){
        const u=(time-k*.046)/(2.76+.78*seed);
        if(u<=0||u>=1)continue;
        const a=u*6.8+f;
        const size=ease(0,.1,u)*ease(1,.65,u)*(1-.2*k);
        temp.position.set(4.4*cos(f)*(1-.42*u)+.33*sin(a),.14+4.9*u*u+.86*u,2.8+1.27*sin(f)-4.2*u+.29*cos(a));
        if(!k){
          temp.quaternion.copy(s.camera.quaternion);
          temp.scale.setScalar(.95*size);
          temp.updateMatrix();
          halos.setMatrixAt(halos.count,temp.matrix);
          halos.setColorAt(halos.count++,color.setRGB(1,.52,.106));
        }
        temp.rotation.set(0,a,.28*cos(a));
        temp.scale.set(.047*size,.096*size,.047*size);
        temp.updateMatrix();
        batch.setMatrixAt(batch.count,temp.matrix);
        batch.setColorAt(batch.count++,color.setRGB(1,.88-.086*k,.49-.09*k));
      }
    }
  }
  let events=[],clock=0;
  const cue=({detail})=>{
    if(detail.kind==="clear"){events=[];return}
    if(detail.kind==="victory")events=events.filter(e=>e.kind!=="victory");
    if(detail.kind==="fall"||detail.kind==="revive"){
      events=events.filter(e=>e.id!==detail.id||!["fall","revive"].includes(e.kind));
    }
    events.push({...detail,start:clock+detail.delay/1000});
    if(events.length>8)events.shift();
  };
  view.document.addEventListener("pool-cue",cue);
  function update(t,lookup,wall){
    clock=t;
    s.gust.value=s.alert.value=0;
    if(reduceMotion.matches||wall>.5)events=[];
    events=events.filter(e=>t-e.start<5);
    halos.count=0;
    for(const batch of particles)batch.count=0;
    for(const e of events){
      const age=t-e.start;
      if(age<0)continue;
      if(e.kind==="victory"){rise(age);continue}
      const revive=e.kind==="revive",fall=e.kind==="fall",release=e.kind==="release";
      const breeze=e.kind==="round",heal=e.kind==="heal"||revive,crit=e.kind==="critical";
      if(breeze)s.gust.value=ease(0,.67,age)*ease(3.57,1.21,age);
      if(crit)s.alert.value=ease(0,.145,age)*ease(1.74,.45,age);
      const origin=breeze?null:lookup(e.id);
      if(!breeze&&!origin)continue;
      if(revive&&!e.splashed){
        s.waterHits.unshift(s.waterHits.pop().set(origin.x,origin.z,t,1.46));
        e.splashed=true;
      }
      const batch=particles[breeze||heal?0:1];
      for(let i=0;i<(breeze?62:release?48:revive?38:heal?25:crit?36:17)&&batch.count<capacity;i++){
        const f=i*2.399963,seed=(i*.61803)%1;
        const u=(age-(release?i/68:.38*seed))/(breeze?3.11+seed:heal?1.86:1.17);
        if(u<0||u>1)continue;
        const scale=ease(0,.13,u)*ease(1,.58,u);
        let r;
        if(breeze){
          temp.position.set(-8+13*u+2.6*cos(f),3.75+1.29*sin(f)-u*3.32+.3*cos(u*14+f),-2+3.8*sin(f*3.1));
          r=(.075+.13*seed)*scale;color.setRGB(1,.13+.5*seed,.054);
        }else if(release){
          // The turquoise concentration thread peels open around the rim.
          const a=i*2*PI/48+u*2.2-t*.82,radial=.245+.41*u;
          temp.position.copy(origin);
          temp.position.x+=radial*cos(a);
          temp.position.z+=radial*sin(a);
          temp.position.y+=.094+.042*sin(2*a)+u*(.83+.22*seed);
          r=.025*scale;color.setRGB(.14,1,.83);
        }else if(fall){
          const radial=.24*(1-u);
          temp.position.copy(origin);
          temp.position.x+=radial*cos(f);
          temp.position.z+=radial*sin(f);
          temp.position.y+=.06+.49*(1-u)+.13*sin(u*PI+seed);
          r=.028*scale;color.setRGB(1,.23+.26*seed,.041);
        }else{
          const a=f+u*(heal?4.8:1.3);
          const radial=heal?.23+.25*u:(.17+.56*seed)*u;
          temp.position.copy(origin);
          temp.position.x+=radial*cos(a);
          temp.position.z+=radial*sin(a);
          temp.position.y+=.15+(heal?u*(.58+.66*seed):u*(1.23+seed)-1.59*u*u);
          r=(revive?.15:heal?.105:crit?.043:.029)*scale;
          color.setRGB(1,heal?.84+seed*.16:crit?.76:.31+seed*.34,heal?.47:crit?.39:.083);
        }
        temp.rotation.set(3*u+f,9*u+f,6*u+f);
        temp.scale.set(r,r*(heal||breeze?1:2),r);
        temp.updateMatrix();
        batch.setMatrixAt(batch.count,temp.matrix);
        batch.setColorAt(batch.count++,color);
      }
    }
    for(const batch of [...particles,halos]){
      batch.visible=batch.count>0;
      if(batch.visible){batch.instanceMatrix.needsUpdate=true;batch.instanceColor.needsUpdate=true}
    }
  }
  return {update,dispose:()=>view.document.removeEventListener("pool-cue",cue)};
}

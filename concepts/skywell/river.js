"use strict";

// A little circular hull rides a patch of water. Its centre follows the
// mean height while differences between opposite edges set pitch and roll.
// Positive X is right, positive Z is towards the near shore.
function lanternMotion(){
  const {cos,sin,exp,hypot,tanh}=Math;
  const state={x:0,y:0,z:0,sx:0,sz:0};
  const velocity={x:0,y:0,z:0,sx:0,sz:0};
  const goal={...state};
  const rates={x:9,y:16,z:9,sx:12,sz:12};
  function surface(x,z,time,hits,center){
    const a=2.1*x+3.57*z-time*1.97,b=-3.84*x+1.59*z-time*2.32;
    let height=.015*sin(a)+.009*sin(b);
    // Water at the crest travels with the wave and returns in the trough.
    if(center){
      goal.x=-.011*cos(a)+.012*cos(b);
      goal.z=-.018*cos(a)-.005*cos(b);
    }
    for(const hit of hits){
      const age=time-hit.z;
      if(age<=0||age>=3.2)continue;
      const dx=x-hit.x,dz=z-hit.y,r=hypot(dx,dz);
      const d=r-1.67*age;
      const envelope=hit.w*(1-exp(-16*age))*exp(-3.4*d*d-.61*age);
      height+=.034*envelope*cos(6.4*d);
      if(center){
        const surge=-.032*envelope*sin(6.4*d)/Math.max(.12,r);
        goal.x+=dx*surge;
        goal.z+=dz*surge;
      }
    }
    return height;
  }
  let initialized=false;
  return (t,dt,base,size,hits)=>{
    const reset=!initialized||dt>.35;
    const steps=reset?1:Math.max(1,Math.ceil(dt*90)),h=dt/steps;
    const r=.39*size;
    for(let j=1;j<=steps;j++){
      const time=t-h*(steps-j),{x,z}=base;
      const mid=surface(x,z,time,hits,true);
      const left=surface(x-r,z,time,hits),right=surface(x+r,z,time,hits);
      const near=surface(x,z+r,time,hits),far=surface(x,z-r,time,hits);
      goal.y=(2*mid+left+right+near+far)/6;
      goal.sx=.104*tanh((right-left)/(.34*r));
      goal.sz=.104*tanh((near-far)/(.34*r));
      for(const key in rates){
        if(reset){state[key]=goal[key];velocity[key]=0;continue}
        const rate=rates[key];
        velocity[key]+=h*(rate*rate*(goal[key]-state[key])-1.56*rate*velocity[key]);
        state[key]+=h*velocity[key];
      }
    }
    initialized=true;
    state.vx=velocity.x;state.vz=velocity.z;
    return state;
  };
}

// A second camera sits below the pool and sees every object above the waterline.
// Surface gradients offset this projection and break the reflections into glints.
function moonRiver(s){
  const {T,scene,camera,renderer,view,reflection,mesh,clock,V,group,box,post,grid,bake,glow,texture,clamp,mix,ease}=s;
  const doc=view.document;
  const koi=moonKoi(s);
  const mirror=new T.WebGLRenderTarget(1024,576);
  reflection.layers.enable(1);
  const sources=Array.from({length:8},()=>new T.Vector4());
  const colors=Array.from({length:8},()=>new T.Color());
  const ripples=Array.from({length:4},()=>new T.Vector4(0,0,-100,0));
  s.waterHits=ripples;
  const leaves=fallenMaples(s);
  const drift=Array.from({length:8},()=>new T.Vector2());
  const contact=Array.from({length:8},()=>V());
  const surface=new T.ShaderMaterial({side:T.DoubleSide,
    uniforms:{wind:s.gust,cover:s.cover,drift:{value:drift},contact:{value:contact},shoal:{value:koi.texture},sky:{value:mirror.texture},time:clock,lamps:{value:sources},hue:{value:colors},hits:{value:ripples}},
    vertexShader:`varying vec3 pos;varying vec4 projected;
      uniform vec4 lamps[8];
      uniform vec3 contact[8];
      void main(){
        pos=(modelMatrix*vec4(position,1.)).xyz;
        // Join the surface to each hull at its actual moving waterline.
        // Keep the mirror lookup on the undisturbed reference plane.
        projected=projectionMatrix*viewMatrix*vec4(pos,1.);
        for(int i=0;i<8;i++){
          if(lamps[i].w<=0.)continue;
          vec2 delta=pos.xz-lamps[i].xy;
          float r=length(delta)/lamps[i].z;
          pos.y+=(contact[i].y+dot(delta,contact[i].xz))*(1.-smoothstep(.51,.91,r));
          // The water draws upward where it wets the rim.
          pos.y+=lamps[i].z*.028*exp(-17.*abs(r-.46));
        }
        gl_Position=projectionMatrix*viewMatrix*vec4(pos,1.);
      }`,
    fragmentShader:`
      uniform float time,wind,cover;
      uniform vec2 drift[8];
      uniform sampler2D sky,shoal;
      uniform vec4 lamps[8],hits[4];
      uniform vec3 hue[8];
      varying vec4 projected;varying vec3 pos;
      float noise(vec2 p){
        vec3 a=fract(p.xyx*vec3(.163,.124,.129));a+=dot(a,a.yzx+15.7);return fract((a.x+a.y)*a.z);
      }
      float perlin(vec2 p){
        vec2 i=floor(p),f=fract(p);
        f=f*f*(3.-2.*f);
        return mix(mix(noise(i),noise(i+vec2(1,0)),f.x),mix(noise(i+vec2(0,1)),noise(i+1.),f.x),f.y);
      }
      void main(){
        vec2 uv=projected.xy/projected.w*.5+.5;
        uv.y=1.-uv.y;
        vec2 p=pos.xz;
        float t=time;
        float slow=sin(dot(p,vec2(2.1,3.57))-t*1.97)+sin(dot(p,vec2(-3.84,1.59))-t*2.32);
        float crossWave=perlin(p*vec2(4.2,10.4)+vec2(t*.8,-t*1.8)+slow*.51)-.5;
        float grain=perlin(p*vec2(15.,32.)-vec2(t*1.45,t*1.6)+crossWave*1.16)-.5;
        vec2 n=vec2(slow*.31+crossWave*1.2+grain,.23*slow+crossWave*2.58+1.1*grain);
        n*=1.+wind*.27;
        float wave=0.;
        for(int i=0;i<4;i++){
          float age=time-hits[i].z;
          if(age<0.||age>3.2)continue;
          vec2 offset=p-hits[i].xy;
          float d=length(offset)-1.67*age;
          float a=sin(6.4*d)*(1.-exp(-16.*age))*exp(-3.4*d*d-.61*age)*hits[i].w;
          n+=offset/max(.01,length(offset))*a*4.;
          // Pick up the light in broken crescents along the ripple.
          wave+=max(0.,a)*(.09+.34*smoothstep(.06,.58,grain+crossWave));
        }
        vec3 glow=vec3(0.);
        vec2 eye=normalize(cameraPosition.xz-p);
        vec2 lateral=vec2(-eye.y,eye.x);
        for(int i=0;i<8;i++){
          if(lamps[i].w<=0.)continue;
          vec2 delta=p-lamps[i].xy;
          float d=length(delta)/lamps[i].z;
          if(d>4.6)continue;
          // The reflected flame fans out toward the viewer, fragmented by
          // the same ripples as the mirrored paper and cedar foot.
          vec2 offsetToLight=delta/lamps[i].z;
          float along=dot(offsetToLight,eye);
          float side=dot(offsetToLight,lateral)+.18*n.x;
          float streak=exp(-side*side*7.)*smoothstep(.36,.8,along)*(1.-smoothstep(.8,4.5,along));
          glow+=hue[i]*streak*(.088+.52*clamp(.37+n.y*.57+grain,.0,1.))*lamps[i].w;
          if(d>2.2)continue;
          vec2 axis=offsetToLight/max(d,.01);
          float speed=length(drift[i]);
          float lee=-dot(axis,drift[i])/max(speed,.001);
          float seam=exp(-22.*abs(d-.491));
          float r=d-.48;
          float wake=sin(23.*r-5.5*t+.37*float(i)+grain+.87*lee)
            *smoothstep(0.,.2,r)*exp(-max(0.,r)*2.7);
          float push=min(1.,speed*11.)*smoothstep(-.57,.96,lee);
          n+=axis*(wake*(.52+3.16*push)+seam*.81);
          float caustic=seam*(.56+.33*grain+.36*dot(axis,eye));
          glow+=hue[i]*lamps[i].w*(.64*caustic+max(0.,wake)*push*.31);
          float light=exp(-d*2.3)*(.87+.47*crossWave+.25*grain);
          glow+=hue[i]*(.59*light+.13*pow(max(0.,wake),3.))*lamps[i].w;
        }
        float angle=clamp((cameraPosition.y-pos.y)/length(cameraPosition-pos),0.,1.);
        vec2 displacement=n*vec2(.006,.013)*min(1.,angle*4.);
        vec3 reflection=texture2D(sky,clamp(uv+displacement,vec2(.002),vec2(.998))).rgb;
        // Break up the vertical mirror image in the troughs of short waves.
        vec2 smear=vec2(.0022*n.x,.009*n.y)*angle;
        reflection=mix(reflection,texture2D(sky,clamp(uv+displacement+smear,vec2(.002),vec2(.998))).rgb,
          .19+.14*crossWave);
        vec3 depth=mix(vec3(.063,.114,.183),vec3(.012,.184,.193),angle);
        float sparkle=pow(clamp(.59*n.y+.31*grain,0.,1.),9.);
        vec3 res=mix(reflection*vec3(.76,.87,1.03),depth,.2+.76*angle);
        // Moonlight breaks into a path of highlights on crests facing
        // the viewer. World bearing keeps it under the moon during an orbit.
        vec3 sight=normalize(pos-cameraPosition);
        float bearing=abs(sight.x-.116*sight.z+.045*n.x);
        float facing=exp(-84.*bearing*bearing)*(1.-smoothstep(.28,.61,angle));
        float silver=pow(clamp(.46+.49*n.y+.16*grain,0.,1.),5.);
        res+=vec3(.72,.71,.85)*facing*(.017+.33*silver)*(1.-.84*cover);
        float crest=1.-smoothstep(.04,.88,abs(pos.x-(-4.78-.64*max(0.,1.-pos.z)))+.13*grain);
        res+=vec3(.39,.56,.71)*crest*(.25+silver)*smoothstep(-5.,-3.,pos.z)*(1.-smoothstep(.7,1.5,pos.z));
        vec2 belowUV=vec2(uv.x,1.-uv.y)+n*vec2(.0021,.0026);
        vec3 carp=texture2D(shoal,belowUV).rgb;
        float clearWater=smoothstep(.065,.33,angle)*(.65+.17*crossWave);
        res+=carp*vec3(.97,.93,.82)*clearWater;
        float blush=exp(-pow(abs(sight.x+.051)*5.2,2.));
        res+=vec3(.34,.118,.058)*blush*(.094+silver*.25)*(1.-cover*.7);
        res+=wave*vec3(.65,.88,.92)+glow+vec3(.074,.114,.149)*(sparkle+.34*crossWave);
        gl_FragColor=vec4(res,1.);
      }`
  });
  const pond=grid(238,240,(u,v)=>{
    const z=-10+v*21+Math.max(0,v-.92)*155, rim=cliffLine(z);
    return [mix(rim,12,u),0,z];
  },0xffffff);
  const plane=mesh(scene,pond,surface);
  plane.layers.set(1);
  const ray=new T.Raycaster(),water=new T.Plane(V(0,1,0),0);
  function place(x,y){
    ray.setFromCamera(new T.Vector2(x/view.innerWidth*2-1,1-y/view.innerHeight*2),camera);
    const p=ray.ray.intersectPlane(water,V());
    return p && p.z>=-10 && p.x>=cliffLine(p.z)?p:null;
  }
  const distant=distantLanterns(s);
  function positionOf(id){
    return lamps.find(l=>l.id===id&&l.boat.visible)?.boat.position || distant.positionOf(id);
  }
  function ripple(x,y,t,strength=1,id){
    const p=id===undefined?place(x,y):positionOf(id);
    if(!p)return;
    ripples.unshift(ripples.pop().set(p.x,p.z,t,strength));
    return p;
  }

  const paperCache=new Map();
  function paper(mark,color){
    const key=mark+color;
    if(paperCache.has(key))return paperCache.get(key);
    // Unwrap washi around the entire frame. The selected design stays in
    // the centre of the outward-facing panel as the lantern turns.
    const tex=texture(768,256,(ctx,w,h)=>{
      const light=ctx.createLinearGradient(0,0,0,h);
      const dye=parseInt(color.slice(1),16);
      const wash=(a,t)=>"rgb("+s.blend(a,dye,t).map(q=>Math.round(255*q)).join(",")+")";
      for(const [at,c] of [[0,0x782731],[.12,0xb6412b],[.34,0xffac4a],[.55,0xffce67],
        [.72,0xff9949],[.92,0xb93922],[1,0x711e2a]]){
        const role=color==="#36162a"||color==="#91ffef"||color==="#ff442b"||color==="#3fe58c";
        light.addColorStop(at,wash(c,at>.15&&at<.8?(role?.85:.35):.16));
      }
      ctx.fillStyle=light;ctx.fillRect(0,0,w,h);
      ctx.fillStyle="#54233844";
      for(let j=0;j<16;j++)ctx.fillRect(0,16*j,w,2.5);
      for(let j=0;j<12;j++)ctx.fillRect(j*64+31,0,1.4,h);
      ctx.fillStyle="#ffe7a1";
      for(const y of [18,231]){
        ctx.fillRect(0,y,w,2);
        for(let j=0;j<24;j++){
          ctx.save();ctx.translate(32*j,y+(y<40?6:-4));ctx.rotate(Math.PI/4);
          ctx.fillRect(-3,-3,6,6);ctx.restore();
        }
      }
      if(!mark)return;
      // Repeat a crest-specific brocade around both edges of the paper.
      const weave=mark.charCodeAt(0)%3;
      ctx.strokeStyle="#ffdf99b8";ctx.lineWidth=2.6;
      for(const y of [27,229]){
        ctx.save();ctx.translate(0,y);ctx.scale(1,y===27?1:-1);
        for(let j=0;j<24;j++){
          ctx.beginPath();ctx.moveTo(0,0);
          if(weave===0)ctx.quadraticCurveTo(16,19,32,0);
          else if(weave===1){ctx.lineTo(16,9);ctx.lineTo(32,0)}
          else {ctx.lineTo(8,6);ctx.lineTo(24,6);ctx.lineTo(32,0)}
          ctx.stroke();ctx.translate(32,0);
        }
        ctx.restore();
      }
      ctx.translate(298,51);ctx.scale(172/24,154/24);
      ctx.lineCap="round";ctx.lineJoin="round";ctx.lineWidth=1.72;
      ctx.strokeStyle=ctx.fillStyle="#301120";
      const tpl=doc.createElement("template");
      tpl.innerHTML=icon(mark);
      for(const shape of tpl.content.querySelectorAll("path,circle")){
        const p=new Path2D(shape.getAttribute("d")||"");
        if(shape.hasAttribute("r"))p.arc(+shape.getAttribute("cx"),+shape.getAttribute("cy"),+shape.getAttribute("r"),0,2*Math.PI);
        if(shape.getAttribute("fill"))ctx.fill(p);
        if(shape.getAttribute("stroke")!=="none")ctx.stroke(p);
      }
    });
    tex.anisotropy=Math.min(4,renderer.capabilities.getMaxAnisotropy());
    const mat=s.material("PAPER",tex);
    paperCache.set(key,mat);
    return mat;
  }
  // Exchangeable gilt caps and shades on the same circular hull. A crest
  // always keeps its silhouette, including after targeting and paging.
  function lanternStyle(mark){
    if(["tower","shield","crown"].includes(mark))return 1;
    if(["ogre","fang","skull","fire"].includes(mark))return 2;
    if(["leaf","lotus","wind","moon"].includes(mark))return 3;
    return 0;
  }
  function fittings(style){
    const wood=new T.Group();
    const cedar=0x451c26,rim=0xb97339,gilt=0xf5b468;
    for(const [y,r1,r2,h,c] of [[.021,.485,.413,.081,cedar],[.068,.461,.478,.016,rim],
      [.095,.328,.442,.042,cedar],[.127,.214,.296,.023,rim],[.165,.21,.21,.064,cedar],
      [.866,.18,.212,.072,cedar],[.91,.198,.218,.022,rim],[.936,.095,.194,.033,cedar]]){
      post(wood,0,y,0,r1,r2,h,c,c===rim?"METAL":"SILK",32);
    }
    s.ring(wood,0,.995,0,.063,.013,rim);
    for(let j=0;j<12;j++){
      const a=j*Math.PI/6;
      const petal=s.ball(wood,.306*Math.sin(a),.098,.306*Math.cos(a),.077,.012,.114,rim,"SILK",7);
      petal.rotation.set(-.157,a,0,"YXZ");
    }
    if(style===1){
      // Curved temple eaves with tiny copper bells at the corners.
      post(wood,0,.166,0,.35,.29,.075,rim,"METAL",8);
      post(wood,0,.844,0,.39,.328,.052,cedar,"SILK",8);
      mesh(wood,grid(32,5,(u,v)=>{
        const a=u*2*Math.PI,d=.128+.295*v;
        return [d*Math.sin(a),.98-.124*(2*v-v*v)+.072*Math.cos(4*a)**8*v**3,d*Math.cos(a)];
      },(u,v)=>s.blend(0x2a192a,gilt,v**7)),"SILK");
      for(const dir of [-1,1]){
        post(wood,.397*dir,.788,0,.009,.01,.214,rim,"METAL",5);
        s.ball(wood,.397*dir,.679,0,.034,.044,.034,gilt,"METAL",7);
      }
    }else if(style===2){
      for(const y of [.212,.799]){
        post(wood,0,y,0,.294,.294,.068,cedar,"SILK",24);
        post(wood,0,y,0,.298,.298,.022,gilt,"METAL",24);
      }
      for(const dir of [-1,1]){
        s.line(wood,[[.191*dir,.849,0],[.31*dir,.895,0],[.391*dir,1.035,0]],
          t=>.068*(1-t)+.004,gilt,"METAL",8,6);
      }
    }else if(style===3){
      for(let k=0;k<9;k++){
        const a=k*2*Math.PI/9;
        mesh(wood,grid(5,7,(u,v)=>{
          const w=(u-.5)*.202*Math.sin(Math.PI*v);
          const d=.185+.24*Math.sin(v*1.7)+.41*w*w;
          return [d*Math.sin(a)+w*Math.cos(a),.122+.266*v*v,d*Math.cos(a)-w*Math.sin(a)];
        },(u,v)=>s.blend(0x115442,0xffd889,v*v)),"SILK");
      }
    }
    bake(wood);
    const geometry=grid(48,48,(u,v)=>{
      const a=(u-.5)*2*Math.PI,d=2*v-1;
      let r=.395*Math.sqrt(1-.7625*d*d);
      if(style===1)r=(.335-.021*d*d)*Math.cos(Math.PI/8)/Math.cos(a-Math.round(a*4/Math.PI)*Math.PI/4);
      if(style===2)r=.426-.202*d*d;
      if(style===3)r*=1-.174*d;
      r*=1+.012*Math.cos(Math.PI*32*v);
      return [r*Math.sin(a),.176+.685*v,r*Math.cos(a)];
    },0xffffff);
    return {wood,geometry};
  }
  const styles=Array.from({length:4},(_,index)=>fittings(index));
  function buildLantern(){
    const boat=group(scene);
    const panel=mesh(boat,styles[0].geometry,paper("","#ffb65e"));
    const flame=glow(boat,0,.49,.05,2.02,1.92,0xff8535);
    const halo=glow(boat,0,.038,.18,1.66,.27,0xff8535,.4);
    const lamp={boat,panel,flame,halo,kind:-1,lit:-1,fill:1,tilt:0};
    lamp.smoke=[0,1,2].map(()=>{const puff=glow(scene,0,0,0,.2,.3,0xaab4d8,0);puff.visible=false;return puff});
    // Two lanterns can share a paper, so each sets its own level as it is drawn.
    panel.onBeforeRender=(_r,_s,_c,_g,mat)=>{
      if(!mat.uniforms?.fill)return;
      mat.uniforms.fill.value=lamp.fill;
      mat.uniformsNeedUpdate=true;
    };
    Object.assign(lamp,lanternDress(s,boat));
    return lamp;
  }
  const lamps=Array.from({length:8},buildLantern);
  const signs=lanternSigns(s);
  const glints=Array.from({length:18},()=>glow(scene,0,0,0,.18,.18,0xffbb56));
  function arc(wall){
    const trail=trails.get(view);
    const p=trail&&positionOf(trail.from),q=trail&&positionOf(trail.to);
    const age=p&&q?(view.performance.now()-trail.start)/trail.duration:5;
    for(let i=0;i<glints.length;i++){
      const m=glints[i],u=age-i*.017;
      m.visible=!!trail&&u>0&&u<1&&wall<.4;
      if(!m.visible)continue;
      m.position.lerpVectors(p,q,u);m.position.y=.62+4*u*(1-u)*(trail.turn?.5:1.14);
      m.material.color.set(trail.color);m.material.opacity=1-i/18;
      m.scale.setScalar(i?.33-i*.014:.62);
    }
  }
  const {cos,sin,exp}=Math;
  // Carry a boat's own wave response between berths. On consecutive
  // steps the shared boats move in parallel, including across round one.
  let entries=[];
  // After a victory the lights climb out of the pool, then drift back down.
  let rising=-100;
  function lift(t){rising=t}
  function layout(){
    const nodes=Array.from(doc.querySelectorAll(".float"));
    const aspect=camera.aspect;
    const step=Math.min(1.08,mix(3.76,4.34,ease(1,1.72,aspect))*aspect/Math.max(3,nodes.length-.35));
    const old=entries;
    const ids=nodes.map(n=>Number(n.dataset.id));
    const moved=old.length===ids.length && old.length>1;
    const shift=!moved?0:old.slice(1).every((e,i)=>e.id===ids[i])?1:
      old.slice(0,-1).every((e,i)=>e.id===ids[i+1])?-1:0;
    distant.layout(old,shift);
    const ordered=ids.map(id=>lamps.find(l=>l.id===id));
    const spare=lamps.filter(l=>!ordered.includes(l));
    lamps.splice(0,8,...ordered.map(l=>l||spare.shift()),...spare);
    entries=nodes.map((node,i)=>{

      const id=Number(node.dataset.id),phase=id*2.38;
      // Skywell's lanterns make one sweep round the pool in turn order: along the
      // near water, then back up the far side. Next is always the next one along.
      const slots=doc.body.classList.contains("skywell")
        ?[[-5.74,8.31,.88],[-4.13,8.25,.87],[-2.58,7.69,.86],[-1,6.45,.84],[.31,3.55,.82],[-.86,1.09,.81],[-2.52,-.82,.8],[-4.1,-2.2,.79]]
        :[[-5.7,8.25,.88],[-3.76,7.94,.87],[-1.97,7.22,.86],[-.28,5.93,.83],[-1.05,3.55,.8],[-2.95,2.2,.82],[-3.93,-.52,.79],[-1.72,-2.85,.77]];
      const [x,z,r]=slots[i];
      const base=V(x,0,z);
      const acting=node.classList.contains("active"),aimed=node.classList.contains("aimed");
      const together=node.classList.contains("together");
      const size=r;
      const prior=old.find(e=>e.id===id);
      const berth=base.clone();
      if(shift && !reduceMotion.matches){
        if(prior)base.copy(prior.base);
        else {base.x+=step*shift*(aspect>1.66?.89:.54);base.z-=.76}
      }else if(prior && prior.berth.equals(berth))base.copy(prior.base);
      // The lantern that has just acted goes round to the back of the line. It
      // dims out over the near water and lights again upstream.
      const wrap=shift===1&&prior===old[0]&&i===nodes.length-1&&nodes.length<=8&&!!prior;
      const keep=!shift&&prior?.berth.equals(berth);
      const start=keep?prior.start:clock.value,origin=keep?prior.origin:base.clone();
      return {node,id,phase,base,berth,origin,start,size,acting,together,aimed,point:V(),top:V(),
        wrap:keep?prior.wrap:wrap,span:keep?prior.span:shift?1.55:.76};
    });
  }
  function project(){
    const w=view.innerWidth,h=view.innerHeight;
    for(const [i,{point,top}] of entries.entries()){
      const boat=lamps[i].boat;
      top.set(0,1.065*boat.scale.y,0);
      // A capsized lantern keeps the hit area and label of an upright one.
      if(lamps[i].tilt<.2)top.applyQuaternion(boat.quaternion);
      top.add(boat.position);
      top.project(camera);
      point.copy(boat.position).project(camera);
    }
    entries.forEach(({node,point,top},i)=>{
      const x=(1+point.x)*w/2,y=(1-point.y)*h/2;
      const size=(top.y-point.y)*h/2;
      node.style.setProperty("--lean",((top.x-point.x)*w/2).toFixed(2)+"px");

      node.style.setProperty("--size",size.toFixed(2)+"px");
      node.style.width=Math.max(36,size*1.02)+"px";
      node.style.transform="translate3d("+x+"px,"+y+"px,0) translate(-50%,-100%)";
    });
  }
  function update(t,dt,wall,aim){
    const passing=doc.querySelector('footer [data-action=end]')?.matches(':hover,:focus-visible');
    lamps.forEach(({boat,panel,flame,halo},i)=>{
      const entry=entries[i];
      boat.visible=!!entry;sources[i].w=0;
      if(!entry)for(const puff of lamps[i].smoke)puff.visible=false;
      if(!entry)return;
      const {node,id,phase,base,size,acting,together,aimed}=entry;
      const lamp=lamps[i];
      if(lamp.id!==id){
        if(lamp.id!==undefined)lamp.lit=t+i*.039;
        lamp.motion=lanternMotion();
        lamp.id=id;
        lamp.size=size;
      }
      lamp.size+=(size-lamp.size)*(reduceMotion.matches?1:1-exp(-dt*9));
      const startX=base.x,startZ=base.z;
      const progress=reduceMotion.matches?1:ease(0,entry.span,t-entry.start);
      let ferry=1;
      if(entry.wrap&&progress<1){
        const away=progress<.5;
        ferry=away?1-ease(0,.46,progress):ease(.54,1,progress);
        base.copy(away?entry.origin:entry.berth);
        if(away){base.x-=.5*progress;base.z+=.9*progress}
        else base.z-=1.1*(1-progress);
      }else base.lerpVectors(entry.origin,entry.berth,progress);
      // Its name goes and returns with it, clear of the neighbour it passes.
      node.style.opacity=ferry<1?ferry.toFixed(2):"";
      const motion=lamp.motion(t,dt,base,lamp.size,ripples);
      const {side}=node.dataset,veiled="veiled" in node.dataset;
      const lanternColor=wall>.49?"#ff9a38":acting||together?"#91ffef":aimed?side==="friend"?"#3fe58c":"#ff442b":side==="foe"?"#c56bff":"#ffbb63";
      const tint=colors[i].setRGB(...s.blend(0xff922c,parseInt(lanternColor.slice(1),16),(acting || together || aimed && side==="friend") && wall<.49 ? .93 : .63));
      const down=node.classList.contains("down")&&wall<.49;
      const ember=phase+3.1*t+.56*sin(5.73*t-phase);
      const fire=.053*sin(ember)+.032*cos(2.38*ember+phase)+.012*sin(11.52*t+id);
      const pulse=.5+.5*cos(2.43*t+phase);
      const health=wall>.49||down?1:Number(node.dataset.fill??1);
      lamp.fill+=((health>.995?1:.13+.7*health)-lamp.fill)*(reduceMotion.matches?1:1-exp(-dt*3.4));
      if(health>.995&&lamp.fill>.98)lamp.fill=1;
      // A bloodied flame gutters. It dips now and then instead of burning steadily.
      const gutter=health<=.5?.62+.2*sin(ember*1.7)*sin(ember*.43)+.1*cos(3.1*ember):1;
      const climb=t-rising-i*.27;
      const up=reduceMotion.matches||down?0:ease(0,4.6,climb)*ease(11.5,8.2,climb);
      node.classList.toggle("rising",up>.02);
      const power=(1-lamp.tilt)*(1+fire)*gutter*ferry*(veiled?.55:1)*(1-up);
      const mark=wall>.49?"":node.dataset.crest;
      const kind=lanternStyle(mark);
      if(kind!==lamp.kind){
        if(lamp.wood)boat.remove(lamp.wood);
        lamp.kind=kind;
        lamp.wood=styles[kind].wood.clone();
        boat.add(lamp.wood);
        panel.geometry=styles[kind].geometry;
      }
      panel.material=paper(mark,down?"#36162a":lanternColor);
      const targetScale=lamp.size*(1-wall*.57)*Math.max(.001,ferry)*(acting?1.09:1)*(1-.45*up);
      lamp.dress(node,wall,t,phase);
      boat.scale.setScalar(targetScale);
      boat.position.set(base.x+motion.x+.018*sin(phase+t*.64),motion.y-targetScale*.023,
        base.z+motion.z+.022*cos(phase+t*.573));
      // A fallen lantern goes out, takes on water and floats low on its side. It
      // rights itself a little after each wave and turns slowly with the current.
      const heel=id%2?1:-1,swell=reduceMotion.matches?0:1;
      const list=lamp.tilt*-heel*(.6+swell*(.075*sin(t*.93+phase)+.04*sin(t*1.71+phase*2)+1.4*Math.abs(motion.sx)));
      // Tilt in world axes before turning the crest on its own axis.
      lamp.tilt+=((down?1:0)-lamp.tilt)*(reduceMotion.matches?1:1-exp(-dt*2.6));
      boat.rotation.set(-motion.sz+lamp.tilt*(.16+swell*.05*sin(t*.77+phase)),-.061*(base.x+2.92)+.083*sin(phase+t*.61)+lamp.tilt*swell*.3*sin(t*.17+phase),motion.sx+list,"ZXY");
      boat.position.y+=lamp.tilt*targetScale*(-.2+swell*.032*sin(t*1.13+phase))+up*(5.4+.5*sin(phase));
      boat.position.x-=heel*.2*targetScale*lamp.tilt;
      boat.position.x+=up*(1.1*sin(phase)+.35*sin(t*.7+phase));
      boat.position.z-=up*3.4;
      contact[i].set(motion.sx,motion.y,motion.sz);
      drift[i].set(motion.vx+(base.x-startX)*.84,motion.vz+(base.z-startZ)*.84);
      flame.position.x=.042*sin(ember);
      flame.position.y=.479+.066*cos(.71*ember);
      flame.scale.set(2.02,1.92,1);
      const age=t-lamp.lit;
      const flash=reduceMotion.matches?0:.63*ease(0,.153,age)*ease(.64,.16,age);
      const emphasis=(node.matches(":focus-visible,:hover")?.31:0)+flash+
        (passing&&node.dataset.next ? .33+.14*pulse : 0);
      for(const sprite of [flame,halo]){
        sprite.material.color.copy(tint);
        sprite.material.opacity=((sprite===halo?.33:.61)+.061*sin(phase+4*t)+emphasis)*power;
      }
      sources[i].set(boat.position.x,boat.position.z,targetScale,power);
      // A last thread of smoke climbs from the drowned wick.
      lamp.smoke.forEach((puff,j)=>{
        const rise=(t*.19+j/3+phase)%1;
        puff.visible=lamp.tilt>.5&&!reduceMotion.matches;
        puff.position.set(boat.position.x+targetScale*(heel*.42+.16*rise*sin(t*.8+j*2)),
          .5*targetScale+rise*1.05*targetScale,boat.position.z);
        puff.scale.set((.16+.34*rise)*targetScale,(.3+.42*rise)*targetScale,1);
        puff.material.opacity=.15*sin(Math.PI*rise)*lamp.tilt;
      });
    });
    leaves(t,dt,sources);
    signs(t,lamps,entries,wall,distant.update(t,dt,wall,ripples));
    project();
    arc(wall);
    plane.visible=false;
    koi.draw(t,dt,ripples);
    const w=Math.max(1,Math.min(s.economy?640:1440,Math.floor(renderer.domElement.width*(s.economy?.49:.62))));
    const h=Math.max(1,Math.min(880,Math.floor(w/camera.aspect)));
    mirror.setSize(w,h);
    reflection.projectionMatrix.copy(camera.projectionMatrix);
    reflection.position.copy(camera.position);reflection.position.y*=-1;
    reflection.lookAt(aim.x,-aim.y,aim.z);
    renderer.setRenderTarget(mirror);
    renderer.render(scene,reflection);
    renderer.setRenderTarget(null);
    plane.visible=true;
  }
  return {update,ripple,plane,layout,lift,positionOf,fish:koi.fish};
}

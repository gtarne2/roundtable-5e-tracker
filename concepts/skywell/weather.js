"use strict";

// Share one wind field and one moon shadow across every part of the valley.
// Events have quiet margins. Seeking the clock never replays a backlog.
function shrineWeather(t,ease) {
  const {sin,floor}=Math;
  const noise=i=>{const n=sin(i*83.92+7.17)*7352.08;return n-floor(n)};
  const pulse=(age,rise,fall,end)=>ease(0,rise,age)*ease(end,fall,age);
  const gust=floor(t/29),cloud=floor(t/82),star=floor(t/123);
  const age=t-29*gust-(gust?3+16*noise(gust):13.4);
  const passage=t-82*cloud-(cloud?5+34*noise(cloud+15):18);
  const meteor=(t-123*star-(star?9+88*noise(star+64):28.7))/1.31;
  return {
    breeze:pulse(age,1.7,2.35,6.4)*(.52+.26*sin(age*1.67)**2),
    cover:pulse(passage,10,13,26)*(.68+.32*noise(cloud+52)),
    meteor:meteor>=0&&meteor<1?meteor:-1,
    drift:noise(star+9)
  };
}

// One low, curling leaf separates from the overhead canopy. Its position
// is shared with the fox, then with the pool at the point of impact.
function mapleVisitor(s){
  const {T,scene,mesh,grid,blend,ease}=s;
  const {sin,cos,floor,PI}=Math;
  const leaf=new T.Group();scene.add(leaf);
  for(let j=-3;j<=3;j++){
    const length=[.179,.165,.136,.087][Math.abs(j)];
    const a=j*.663;
    mesh(leaf,grid(6,12,(u,v)=>{
      const radius=length*v;
      const side=(u-.5)*length*.296*Math.pow(sin(PI*v),.7)*(1+.18*cos(v*12*PI));
      return [sin(a)*radius+cos(a)*side,cos(a)*radius-sin(a)*side,
        -.021*v*v+.012*Math.abs(u*2-1)+.011*sin(a*2)*v];
    },(u,v)=>blend(0xc0210a,0xffb22c,.78*v*v+.18*(u===.5))),"PETAL");
  }
  s.line(leaf,[[0,0,0],[0,-.052,.012],[.016,-.113,.009]],.004,0xffb037,"PAINT",5,4);
  s.bake(leaf);leaf.traverse(o=>o.layers.set(1));
  let landed=-1;
  return (t,calm)=>{
    const cycle=floor(t/63);
    const age=t-63*cycle-(cycle?12+8*sin(cycle*5.6):13.83);
    leaf.visible=!calm&&age>0&&age<10;
    if(!leaf.visible)return null;
    const f=Math.min(age,5.12),u=f/5.12;
    const onWater=Math.max(0,age-f);
    const x=.89+.69*sin(2.46*f-.75)+.36*u+.12*sin(cycle*6.1);
    const y=.037+(1-u)*(5.41+.23*sin(f*4.9));
    const z=2.18+.71*u+.18*sin(f*2.1);
    leaf.position.set(x+onWater*.16,y+.009*sin(onWater*4),z+.09*onWater);
    leaf.rotation.set(.56*sin(f*4.71)-1.51*ease(.89,1,u),.71*cos(f*5.1)*(1-ease(.91,1,u)),f*2+.46*cos(f*6)+onWater*.28);
    leaf.scale.setScalar(ease(0,.34,age)*ease(10,8.14,age));
    if(u===1&&landed!==cycle){
      landed=cycle;
      if(onWater<.3)s.waterHits.unshift(s.waterHits.pop().set(x,z,t,.52));
    }
    return {point:leaf.position,weight:ease(.78,1.49,age)*ease(6.04,5.09,age)};
  };
}

// Advect the fallen leaves in pool coordinates. Split the current around
// each moving hull and keep the tip of the leaf outside the cedar rim.
function driftLeaf(p,dt,t,boats,wind,hits=[]){
  const {sin,cos,hypot}=Math;
  const h=Math.min(dt,.12);
  const flow=.082+.047*sin(p.phase)+.09*wind;
  p.x+=h*(flow+.03*sin(2*t+p.z*4));
  p.z+=h*((p.lane-p.z)*.32+.032*cos(p.x*4-1.54*t));
  p.spin+=h*(.25+.3*cos(p.phase+t));
  p.y=.017+.006*sin(t*2+p.phase);
  // The moving crest lifts the leaf and carries it away from the splash.
  // Apply it before the hull test so a wave cannot push a leaf through a boat.
  for(const hit of hits){
    const age=t-hit.z;
    if(age<0||age>2.7)continue;
    const x=p.x-hit.x,z=p.z-hit.y,d=hypot(x,z);
    const offset=d-1.67*age;
    if(d<.001||Math.abs(offset)>.85)continue;
    const wave=hit.w*(1-Math.exp(-16*age))*Math.exp(-8*offset*offset-1.05*age);
    p.x+=h*.32*wave*x/d;
    p.z+=h*.32*wave*z/d;
    p.spin+=h*wave*1.29*sin(p.phase+z);
    p.y+=.051*wave*cos(offset*7);
  }
  for(const boat of boats){
    if(!boat.w)continue;
    const x=p.x-boat.x,z=p.z-boat.y;
    const radius=boat.z*.5+p.radius;
    const d=hypot(x,z);
    if(d>radius+.24)continue;
    const w=Math.min(1,1-(d-radius)/.24);
    const side=z>=0?1:-1;
    p.spin-=side*h*w*1.42;
    p.z+=side*h*flow*w;
    const length=hypot(x,p.z-boat.y);
    if(length<1e-8){p.z=boat.y+radius;continue}
    if(length<radius){
      p.x=boat.x+x*radius/length;
      p.z=boat.y+(p.z-boat.y)*radius/length;
    }
  }
  if(p.x>6.8){p.x=-6.8;p.z=p.lane}
}

function fallenMaples(s){
  const {T,scene}=s;
  const shape=new T.Shape();
  shape.moveTo(0,-.4);
  for(const [x,y] of [[-.57,-.44],[-.39,-.09],[-.97,.19],[-.47,.25],[-.61,.68],[-.19,.41],
    [0,1],[.19,.41],[.61,.68],[.47,.25],[.97,.19],[.39,-.09],[.57,-.44],[0,-.4]])shape.lineTo(x,y);
  const geometry=new T.ShapeGeometry(shape);
  const attr=geometry.attributes.position;
  for(let i=0;i<attr.count;i++)attr.setZ(i,.27*attr.getX(i)**2+.16*attr.getY(i)**2);
  const leaf=new T.InstancedMesh(geometry,new T.MeshBasicMaterial({side:T.DoubleSide}),21);
  leaf.layers.set(1);leaf.frustumCulled=false;scene.add(leaf);
  const tile=new T.Object3D(),tint=new T.Color();
  const leaves=Array.from({length:leaf.count},(_,i)=>{
    const lane=3.25+((i*3.73)%6.32);
    const phase=2.4*i;
    leaf.setColorAt(i,tint.setRGB(...s.blend(0x962833,0xff902c,.46+.43*Math.sin(phase))));
    return {x:-6.41+i*.64,z:lane,lane,spin:phase,phase,radius:.057+.031*Math.cos(phase)};
  });
  return (t,dt,boats)=>{
    leaves.forEach((p,i)=>{
      driftLeaf(p,dt,t,boats,s.gust.value,s.waterHits);
      tile.position.set(p.x,p.y,p.z);
      tile.rotation.set(-1.48+.097*Math.sin(t*2+p.phase),.1,p.spin);
      tile.scale.setScalar(p.radius*s.ease(6.8,6.25,Math.abs(p.x))*s.ease(.05,.4,p.x-cliffLine(p.z)));
      tile.updateMatrix();leaf.setMatrixAt(i,tile.matrix);
    });
    leaf.instanceMatrix.needsUpdate=true;
  };
}

// Fine spray and slower plumes originate on both shelves of the gorge.
// Draw the droplets together and let the scene depth hide them behind rock.
function cascadeMist(s){
  const {T,scene,clock,gust,lightMap}=s;
  const data=[],seeds=[];
  for(let i=0;i<222;i++){
    const f=i*.61803399%1,g=i*.413648%1;
    const high=i%3===1,foam=i%4===0;
    data.push(high?-1.41+.58*f:-2.07+1.17*f,high?.632:.066,high?-13.65:-12.51+g*.26);
    seeds.push(f,g,foam?1:0);
  }
  const geo=new T.BufferGeometry();
  geo.setAttribute("position",new T.Float32BufferAttribute(data,3));
  geo.setAttribute("seed",new T.Float32BufferAttribute(seeds,3));
  const mat=new T.ShaderMaterial({
    uniforms:{time:clock,gust,map:{value:lightMap}},depthWrite:false,transparent:true,
    vertexShader:`attribute vec3 seed;
      uniform float time,gust;
      varying float opacity;
      void main(){
        float mist=seed.z;
        float age=fract(seed.x+time*mix(1.66+seed.y,.24+.18*seed.y,mist));
        vec3 p=position;
        p.x+=age*(seed.y-.45)*(.26+.93*mist)+gust*age*.34;
        p.y+=mix(age*(1.-age)*(.17+.4*seed.x),age*(.21+.39*seed.x),mist);
        p.z+=age*(.13+.27*seed.y);
        vec4 pt=modelViewMatrix*vec4(p,1.);
        gl_Position=projectionMatrix*pt;
        gl_PointSize=mix(81.,1270.+age*977.,mist)/max(1.,-pt.z);
        opacity=sin(3.141593*age)*mix(.94,.086,mist);
      }`,
    fragmentShader:`varying float opacity;
      uniform sampler2D map;
      void main(){gl_FragColor=vec4(.81,.908,1.,opacity*texture2D(map,gl_PointCoord).a);}`
  });
  const spray=new T.Points(geo,mat);spray.layers.set(1);scene.add(spray);
}

// A passing shower shares its envelope with the clouds, pool and audio.
function showerLevel(mode,t,ease){
  if(mode==="clear")return 0;
  if(mode==="rain")return .84+.13*Math.sin(t*.31);
  const cycle=Math.floor(t/109);
  const age=t-cycle*109-16-11*Math.sin(cycle*3.58);
  return ease(0,9,age)*ease(49,31,age)*(.66+.16*Math.cos(age*.4));
}

// Streaks and surface rings sample the same seeded impacts in world space.
// Each drop travels to its own pool coordinate before the ring opens.
function shrineRain(s){
  const {T,scene,clock,gust}=s;
  const intensity={value:0};
  const count=1950;
  const locations=new Float32Array(count*3);
  for(let i=0;i<count;i++){
    const z=s.random(-9.1,9.7);
    locations[3*i]=s.random(cliffLine(z)+.6,8);
    locations[3*i+1]=z;
    locations[3*i+2]=s.rand();
  }
  const seed=new T.InstancedBufferAttribute(locations,3);
  const draws=[false,true].map(ring=>{
    const shape=ring?new T.RingGeometry(.89,1,16):new T.PlaneGeometry(1,1);
    const geo=new T.InstancedBufferGeometry();
    geo.setIndex(shape.index);geo.setAttribute("position",shape.attributes.position);
    geo.setAttribute("seed",seed);
    const mat=new T.ShaderMaterial({
      transparent:true,depthWrite:false,side:T.DoubleSide,blending:T.AdditiveBlending,
      uniforms:{time:clock,gust,intensity},
      defines:ring?{RING:1}:{},
      vertexShader:`attribute vec3 seed;
        uniform float time,gust,intensity;
        varying float alpha;
        void main(){
          float rate=.63+.29*seed.z;
          float beat=time*rate+seed.z*113.;
          float age=fract(beat);
          float angle=floor(beat)*2.399+seed.z*64.;
          vec2 xz=seed.xy+.48*vec2(cos(angle),sin(angle));
          vec3 p=vec3(xz.x,0.,xz.y);
          #ifdef RING
            float u=(age-.69)/.31;
            if(u<=0.) {gl_Position=vec4(2.,2.,2.,1.);return;}
            p.xz+=position.xy*(.018+.174*u);
            p.y=.018;
            alpha=intensity*.35*(1.-u)*(1.-u);
          #else
            if(age>.69){gl_Position=vec4(2.,2.,2.,1.);return;}
            float h=(.69-age)*11.+position.y*(.093+.115*seed.z);
            p.y=h;
            p.x+=position.x*.009-h*(.105+gust*.157);
            alpha=intensity*(.12+.24*seed.z)*smoothstep(.0,.11,h);
          #endif
          gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
        }`,
      fragmentShader:`varying float alpha;
        void main(){gl_FragColor=vec4(.60,.72,1.,alpha);}`
    });
    const layer=new T.Mesh(geo,mat);
    layer.frustumCulled=false;layer.layers.set(1);scene.add(layer);
    return layer;
  });
  return value=>{
    intensity.value=value;
    for(const layer of draws){
      layer.visible=value>.005;
      layer.geometry.instanceCount=s.economy?810:count;
    }
  };
}

"use strict";

// The open channel between the lilies and the torii. Smaller lanterns
// share a single turned profile, one draw call per camera and the same
// buoyancy model as the foreground. No character sheets enter this layer.
function distantLanterns(s) {
  const {T,scene,view,camera,clock,V,blend,grid}=s;
  const moorings=Array.from({length:24},(_,i)=>[-.89-4.23*(i%12)/11 +.084*Math.cos(i*3),-4.99-1.46*Math.floor(i/12)+.48*Math.sin(.48*i)]);
  // Height, radius, amount of light transmitted by the paper.
  const lathe=[[0,.44,0],[.09,.49,0],[.12,.49,.56],[.14,.31,0],[.19,.23,0],
    [.21,.24,.52],[.32,.34,.82],[.53,.395,1],[.72,.34,.88],[.84,.22,.51],
    [.86,.25,0],[.92,.26,.25],[.965,.1,0],[1,.033,.83],[1.073,.051,.35],[1.087,0,.95]];
  const geo=grid(16,lathe.length-1,(u,v)=>{
    const [y,r]=lathe[Math.round(v*(lathe.length-1))],a=2*Math.PI*u;
    return [r*Math.sin(a),y,r*Math.cos(a)];
  },(u,v)=>[lathe[Math.round(v*(lathe.length-1))][2],0,0]);
  const mat=new T.ShaderMaterial({
    uniforms:{time:clock},
    vertexShader:`attribute vec3 tint;
      varying vec3 dye;
      varying vec3 p;
      varying float light;
      void main(){
        dye=instanceColor;
        light=tint.x;
        p=position;
        gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);
      }`,
    fragmentShader:`uniform float time;
      varying vec3 dye;
      varying vec3 p;
      varying float light;
      void main(){
        float ribs=.94+.063*sin(116.*p.y);
        float pulse=.91+.076*sin(time*3.3+9.*dye.x);
        float seam=smoothstep(.94,.999,cos(12.*atan(p.x,p.z)));
        float shade=.43+1.03*clamp(p.z+.18,0.,1.);
        vec3 silk=dye*ribs*pulse*shade*(1.-.14*seam)+.38*vec3(1.,.72,.34)*max(0.,p.z*2.4);
        vec3 rim=vec3(.38,.13,.08)+vec3(.59,.56,.27)*pow(max(0.,p.z*.83-p.x*.46)*2.,4.);
        vec3 lacquer=mix(vec3(.17,.069,.08),rim,clamp(light*1.95,0.,1.));
        vec3 paper=mix(lacquer,silk,smoothstep(.16,.35,p.y)*(1.-smoothstep(.78,.9,p.y)));
        float gold=1.-smoothstep(.01,.039,abs(abs(p.y-.534)-.246));
        gl_FragColor=vec4(paper+vec3(.35,.235,.109)*gold,1.);
      }`
  });
  const flotilla=new T.InstancedMesh(geo,mat,moorings.length);
  flotilla.frustumCulled=false;
  flotilla.layers.set(1);
  // Its shader reads a colour for each lantern, even before the first one arrives.
  flotilla.setColorAt(0,new T.Color());
  flotilla.count=0;
  scene.add(flotilla);
  const tile=new T.Object3D(),tint=new T.Color(),point=V();
  const slots=moorings.map(([x,z])=>V(x,0,z));
  let boats=[];
  // Soft penumbra over the pooled reflection, drawn as one collection.
  const haze=new T.InstancedMesh(new T.PlaneGeometry(),new T.MeshBasicMaterial({
    map:s.lightMap,transparent:true,opacity:.57,depthWrite:false,blending:T.AdditiveBlending
  }),moorings.length);
  haze.layers.set(1);haze.frustumCulled=false;haze.setColorAt(0,new T.Color());haze.count=0;scene.add(haze);
  function layout(previous,step){
    const old=boats;
    // A departing lantern rounds the left bank, then follows its own
    // place in the channel. Reversing the order keeps adjacent boats close.
    boats=Array.from(view.document.querySelectorAll(".waiting")).reverse().map((node,i)=>{
      const acting=node.classList.contains("active"),aimed=node.classList.contains("aimed");
      const together=node.classList.contains("together");
      const dye=acting||together?0xffeea7:aimed?0xff3728:parseInt(node.style.getPropertyValue("--glow").slice(1),16);
      const shade=blend(0xff942d,dye,acting||together||aimed?1:.67);
      const id=Number(node.dataset.id),prior=old.find(b=>b.id===id);
      const berth=slots[i],departing=step===1&&previous.find(e=>e.id===id);
      const boat=prior||{id,base:berth.clone(),pos:V(),ride:lanternMotion()};
      if(departing){boat.base.copy(departing.base);boat.scale=departing.size}
      if(reduceMotion.matches||boat.base.distanceTo(berth)>3.7)boat.base.copy(berth);
      if(boat.berth!==berth||!prior){
        boat.origin=boat.base.clone();
        boat.start=clock.value;
      }
      return Object.assign(boat,{node,acting,aimed,shade,berth});
    });
  }
  function update(t,dt,wall,hits){
    haze.count=flotilla.count=boats.length;
    haze.visible=flotilla.visible=boats.length>0 && wall<.95;
    for(const [i,boat] of boats.entries()){
      const {node,base,ride,pos,shade,acting,aimed}=boat;
      const lit=node.matches(":hover") && view===window;
      const progress=reduceMotion.matches?1:s.ease(0,.92,t-boat.start);
      base.lerpVectors(boat.origin,boat.berth,progress);
      const size=(lit?.346:acting||aimed?.323:.224+.019*Math.sin(i*7.8))*(1-.94*wall);
      const r=s.mix(boat.scale??size,size,reduceMotion.matches||wall>.5?1:1-Math.exp(-dt*6.5));
      const m=ride(t,dt,base,r,hits);
      pos.set(base.x+m.x+.031*Math.sin(t*.58+i),m.y-.009,base.z+m.z);
      boat.scale=r;
      tile.position.copy(pos);
      tile.scale.setScalar(r);
      tile.rotation.set(-m.sz,.08*Math.sin(i+t),m.sx);
      tile.updateMatrix();
      flotilla.setMatrixAt(i,tile.matrix);
      tint.setRGB(...shade).multiplyScalar(lit?1.44:acting||aimed?1.26:.94);
      flotilla.setColorAt(i,tint);
      tile.position.y+=.49*r;tile.position.z+=.18*r;
      tile.scale.set(r*3.15,r*2.84,1);
      tile.quaternion.copy(camera.quaternion);tile.updateMatrix();
      haze.setColorAt(i,tint);haze.setMatrixAt(i,tile.matrix);
      if(view===window && view.innerWidth>=900 && camera.aspect>=1.25){
        point.copy(pos);point.y+=.14;
        point.project(camera);
        const x=(1+point.x)*view.innerWidth/2,y=(1-point.y)*view.innerHeight/2;
        const reach=Math.min(38,Math.max(18,view.innerHeight*.033));
        node.style.setProperty("--reach",reach+"px");
        node.style.transform="translate3d("+x+"px,"+y+"px,0) translate(-50%,-50%)";
      }
    }
    if(boats.length){
      haze.instanceMatrix.needsUpdate=haze.instanceColor.needsUpdate=true;
      flotilla.instanceMatrix.needsUpdate=true;
      flotilla.instanceColor.needsUpdate=true;
    }
    return boats;
  }
  return {layout,update,positionOf:id=>boats.find(b=>b.id===id)?.pos};
}

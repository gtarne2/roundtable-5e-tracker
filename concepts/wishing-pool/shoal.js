"use strict";

// Submerged geometry has its own inexpensive depth pass. The river samples
// it through the moving surface, independently of the reflected sky.
function moonKoi(s) {
  const {T,V,camera,renderer,mesh,grid,blend,ball,group,bake,ease}=s;
  const {PI,sin,cos,pow,abs}=Math;
  const water=new T.Scene();
  const below=new T.WebGLRenderTarget(1,1);
  // Local +X is nose first. A travelling wave bends the keel, with most
  // lateral motion at the tail fork. Fin rays flex behind their roots.
  function carp(index,size,base,patch){
    const mat=new T.ShaderMaterial({side:T.DoubleSide,uniforms:{beat:{value:0},depth:{value:1}},
      vertexShader:`attribute vec3 tint; varying vec3 dye;
        uniform float beat,depth;
        void main(){
          vec3 p=position;
          float along=.5-p.x;
          float phase=beat-7.1*along;
          p.z+=sin(phase)*(.009+.13*along*along);
          p.x+=.036*along*along*cos(2.*phase);
          p.y+=.012*cos(phase)+.16*abs(position.z)*sin(beat+.9);
          dye=tint*(.43+.48*max(0.,normal.y)+.12*sin(75.*position.x+position.z*14.))*depth;
          gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
        }`,
      fragmentShader:`varying vec3 dye;
        void main(){gl_FragColor=vec4(dye,1.);}`});
    const fish=group(water);
    // Paint across the back and down the flanks, leaving the belly pale.
    mesh(fish,grid(28,46,(u,v)=>{
      const a=u*2*PI;
      const r=.132*pow(Math.max(0,sin(v*PI)),.51)*(1.26-.76*v)+.024*v;
      return [.51-.802*v,r*cos(a),r*.78*sin(a)];
    },(u,v,x,y,z)=>{
      const m=sin(21*v+7*z+index)+.42*cos(58*z-11*v)+.19*sin(v*48+z*40);
      return blend(base,patch,ease(.2,.54,m)*ease(-.1,.02,y));
    },true),mat);
    // Two lobes of the caudal fin, pectorals and a dorsal crest.
    for(const d of [-1,1]){
      mesh(fish,grid(7,8,(u,v)=>{
        const x=-.262-v*(.157+.085*u);
        return [x,.019*v+d*(.016+v*.064)*u,d*.11*v*u];
      },(u,v)=>blend(base,0xffdeaa,v*.84)),mat);
      mesh(fish,grid(7,8,(u,v)=>{
        const reach=.148*v;
        return [.212-reach*(.32+u),-.029-.04*v+.016*sin(u*PI),d*(.064+reach*(.74+.2*sin(u*PI)))];
      },(u,v)=>blend(patch,base,v)),mat);
      ball(fish,.392,.037,d*.076,.016,.018,.012,0x161423,mat,6);
    }
    mesh(fish,grid(14,2,(u,v)=>[.236-.38*u-.05*v,.038+(.092+.057*v)*sin(PI*u),.01*v],base),mat);
    bake(fish);fish.scale.setScalar(size);
    return {fish,mat,pace:0,kick:0,here:V(),ahead:V()};
  }
  const school=[
    carp(0,1.08,0xffedd5,0xfa4b20),
    carp(1,.79,0xffb02a,0xfff3b8),
    carp(2,.92,0xfee1bf,0xbc3621)
  ];
  // Stagger wide, curved passes across open water in front of the island.
  function course(p,i,t){
    const a=t*[.155,-.193,.169][i]+[.81,3.5,2.41][i];
    return p.set(3.79*cos(a)+.31*sin(2*a),-.172-.065*cos(3*a+i),
      4.23+.38*i+1.07*sin(a)+.22*sin(3*a+i));
  }
  function draw(t,dt,hits){
    for(const [i,f] of school.entries()){
      const {fish,mat,here,ahead}=f;
      if(reduceMotion.matches)f.kick=f.pace=0;
      f.kick*=Math.exp(-dt*2.1);
      for(const hit of hits){
        const age=t-hit.z;
        if(age<0||age>1.45)continue;
        const radius=Math.hypot(fish.position.x-hit.x,fish.position.z-hit.y);
        if(abs(radius-age*1.67)<.32)f.kick=Math.max(f.kick,Math.exp(-radius*.86));
      }
      f.pace+=dt*f.kick*2.35;
      const time=t+f.pace;
      course(here,i,time);course(ahead,i,time+.06);
      fish.position.copy(here);fish.rotation.y=-Math.atan2(ahead.z-here.z,ahead.x-here.x);
      mat.uniforms.beat.value=time*(4.54+.38*i)+i*2.1;
      mat.uniforms.depth.value=.61+.33*sin(time*.71+i*2)+.17*f.kick;
    }
    const w=Math.min(960,Math.ceil(renderer.domElement.width*.66));
    below.setSize(w,Math.min(960,Math.ceil(w/camera.aspect)));
    renderer.setRenderTarget(below);
    renderer.render(water,camera);
  }
  return {draw,texture:below.texture,fish:school.map(f=>f.here)};
}

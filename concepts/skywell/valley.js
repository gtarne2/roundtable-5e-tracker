'use strict';
function moonValley(s) {
  const {scene,T,V,mesh,group,grid,solid,bake,blend,random}=s;
  const {sin,cos,PI}=Math;
  const land=group(scene);
  function rock(p,x,y,z,w,h,d,c){
    const geo=new T.DodecahedronGeometry(1,w>.8?3:1);
    const pos=geo.attributes.position;
    for(let i=0;i<pos.count;i++){
      const a=pos.getX(i),b=pos.getY(i),f=pos.getZ(i);
      const warp=1+.071*sin(a*5+b*8+f*6+x)+.042*cos(a*11+f*8-z)+.023*sin(b*18+a*8);
      const top=.69+.032*sin(a*6+f*3+x)+.013*cos(a*11+f*7);
      pos.setXYZ(i,a*w*warp,h*Math.min(top,b*warp),f*d*warp);
    }
    geo.computeVertexNormals();
    // Round the facet normals while preserving breaks in the strata.
    const normal=geo.attributes.normal;
    const rounded=V(),flat=V();
    for(let i=0;i<pos.count;i++){
      rounded.fromBufferAttribute(pos,i);
      rounded.set(rounded.x/(w*w),rounded.y/(h*h),rounded.z/(d*d)).normalize();
      flat.fromBufferAttribute(normal,i).lerp(rounded,.57).normalize();
      normal.setXYZ(i,flat.x,flat.y,flat.z);
    }
    const boulder=solid(p,geo,(a,b,f)=>blend(c,0x494658,Math.min(1,Math.max(0,b/h*.93))),"RIVERSTONE",x,y,z);
    boulder.rotation.y=random(-.32,.32);
  }
  rock(land,2.56,-.131,-.23,3.68,.683,2.63,0x211d3e);
  rock(land,2.21,-.143,.958,1.911,.674,1.16,0x151831);
  // A level shelf under the guardian's feet, tapering into the bank.
  mesh(land,grid(64,16,(u,v)=>{
    const a=2*PI*u, r=(1-v)*(1+.036*sin(a*7)+.023*cos(11*a));
    return [2.22+1.962*r*sin(a),.323-.41*Math.pow(r,12),1.09+1.224*r*cos(a)];
  },(u,v,x,y,z)=>blend(0x214353,0x317572,easeBank(x,z,v))),"MOSS");
  function easeBank(x,z,v){return .47+.21*sin(x*7+z*13)+.2*cos(x*11-z*4)+.1*v}
  for(let i=0;i<36;i++){
    const a=random(.03,PI*2),r=random(.14,.49);
    rock(land,2.72+3.15*cos(a),-.036,1.91*sin(a)-.16,r*1.6,r*.83,r,0x111b34);
  }
  // Tapered moss shelf under the tucked leg and curled plume.
  mesh(land,grid(72,15,(u,v)=>{
    const a=2*PI*u,r=(1-v)*(1+.051*cos(7*a));
    return [4.74+1.83*r*sin(a),.301-.42*r**9+.008*sin(a*13)*r,.394+1.43*r*cos(a)];
  },(u,v,x,y,z)=>blend(0x132c37,0x416247,easeBank(x,z,v))),"MOSS");
  bake(land);

  return shrineGarden(s,rock);
}
function shrineGarden(s,rock){
  const {scene,T,V,mesh,grid,line,group,solid,bake,glow,post,ring,box,ball,rand,random,blend,clock}=s;
  const {sin,cos,PI,pow,sqrt}=Math,tau=2*PI;

  const timber=group(scene),lanterns=[],glimmers=[],ribbons=[],streamers=[];
  const red=0xc62927, lacquer=0x501429,black=0x170d21,gold=0xe88734,flame=[1.62,1.04,.43];
  function torch(p,x,y,z,size,hang=false){
    const holder=group(p,x,y,z);holder.scale.setScalar(size);
    if(hang){
      line(holder,[[0,1.23,0],[0,.78,0],[0,.43,0]],.017,gold,"METAL",4);
      ball(holder,0,0,0,.355,.476,.355,flame,"SHRINE_LAMP",24);
      for(let j=-3;j<=3;j++)ring(holder,0,j*.113,0,.355*sqrt(1-j*j*.056),.006,red,"SILK",24).rotation.x=PI/2;
      for(const a of [-1,1])post(holder,0,.438*a,0,.203,.203,.082,black);
      // Turned collars, a crest cut in the shade and silk below the lamp.
      for(const sign of [-1,1]){
        ring(holder,0,.403*sign,0,.207,.017,gold,"METAL",24).rotation.x=PI/2;
        post(holder,0,.465*sign,0,.151,.16,.017,gold,"METAL",20);
      }
      for(let j=0;j<6;j++){
        const seal=group(holder);seal.rotation.y=j*PI/3;
        ring(seal,0,0,.36,.108,.011,lacquer,"SILK",24);
        for(let n=0;n<5;n++){
          const petal=group(seal);petal.rotation.z=n*2*PI/5;
          ball(petal,0,.051,.358,.02,.046,.009,lacquer,"SILK",7);
        }
      }
      const tie=group(scene);
      holder.updateWorldMatrix(true,false);
      tie.position.set(0,-.479,0).applyMatrix4(holder.matrixWorld);
      holder.getWorldScale(tie.scale);
      ball(tie,0,-.038,0,.051,.058,.051,red,"SILK",8);
      post(tie,0,-.089,0,.046,.044,.034,gold,"METAL",10);
      for(let n=-3;n<=3;n++){
        line(tie,[[n*.01,-.097,0],[n*.014,-.214,.013],[n*.027,-.436+.026*cos(n*4),.03*sin(n)]],
          u=>.013-.007*u,n%2?red:0xfc4828,"SILK",6,3);
      }
      bake(tie);tie.traverse(o=>o.layers.set(1));
      streamers.push(tie);
    }else{
      post(holder,0,-.261,0,.243,.079,.2,black);
      post(holder,0,-1,0,.087,.117,1.47,lacquer);
      box(holder,0,0,0,.35,.455,.35,flame,"PAINT");
      for(let i of [-1,1])for(let j of [-1,1])box(holder,.176*i,0,.176*j,.034,.497,.034,black);
      post(holder,0,.304,0,.092,.502,.157,0x140d2b,"SILK",4).rotation.y=PI/4;
      ball(holder,0,.439,0,.071,.106,.071,gold,"METAL",6);
    }
    holder.updateWorldMatrix(true,false);
    const pos=holder.getWorldPosition(V());
    const r=holder.getWorldScale(V()).x;
    const sprite=glow(scene,pos.x,pos.y,pos.z+.32*r,r*3.47,r*3.74,0xff661a,.74);
    glimmers.push(sprite);
  }
  function tower(x,y,z,levels,size){
    const shrine=group(timber,x,y,z);shrine.scale.setScalar(size);shrine.rotation.y=.44;
    for(let i=0;i<levels;i++){
      const terrace=group(shrine,0,i*1.085,0),w=1-i*.092;
      terrace.scale.set(w,1,w);
      box(terrace,0,.367,0,2.294,.881,2.294,0x371832);
      // Projecting eaves and uneven room light keep the windows from
      // reading as a strip of identical rectangles across the mountain.
      for(const sign of [-1,1]){
        box(terrace,0,.198,1.19*sign,2.67,.05,.121,0xb9563b,"SILK");
        box(terrace,1.19*sign,.198,0,.121,.05,2.67,0xb9563b,"SILK");
        for(const k of [-1,1]){
          box(terrace,1.115*k,.415,1.124*sign,.118,.866,.118,0xad3428,"LACQUER");
        }
      }
      for(let j=-3;j<=3;j++){
        for(let n of [-1,1]){
          box(terrace,j*.289,.41,n*1.152,.174,.43,.042,blend(0x732231,flame,.6+.37*sin(x*7+j*4+i*2.3)),"WINDOW");
          box(terrace,n*1.152,.41,j*.289,.042,.43,.174,blend(0x913441,flame,.58+.41*cos(j*4+i+x)),"WINDOW");
        }
      }
      for(let side=0;side<4;side++){
        const roof=group(terrace);
        roof.rotation.y=PI*side*.5;
        mesh(roof,grid(32,7,(u,v)=>{
          const x=2*u-1;
          return [x*(1.73-.96*v),.684+.601*v*v+.225*x**4*(1-v)+.011*cos(94*u),1.73-.96*v];
        },(u,v)=>blend(0x15142e,0x60435a,.26+.17*cos(94*u)+.49*v)),"SILK");
        line(roof,[[-1.73,.914,1.73],[-1.22,.736,1.73],[0,.701,1.73],[1.22,.736,1.73],[1.73,.914,1.73]],.022,0xe09b51,"METAL",18,4);
      }
      post(terrace,0,1.016,0,.749,2.38,.693,0x140d2c,"SILK",4).rotation.y=.785;
      for(let a of [-1,1])for(let n of [-1,1]){
        const top=group(terrace,0,0,0);top.rotation.y=(a*(n+2))*PI/4;
        line(top,[[0,.72,1.96],[0,.724,2.253],[0,1.047,2.743]],t=>.121*(1-t)+.02,black,"SILK",5,4);
        ball(top,0,1.045,2.743,.056,.075,.056,gold,"METAL",5);
      }
    }
    post(shrine,0,levels*1.08+.848,0,.014,.093,1.716,gold,"SILK",8);
    for(let i=0;i<7;i++)post(shrine,0,levels*1.08+.416+.132*i,0,.034,.245-i*.023,.122,black);
  }

  buildTerrace(s,timber,rock,tower,torch);
  bake(timber);
  passForest(s);
  const plants=groveTrees(s,torch);
  const fall=mapleWind(s);
  const cranes=moonCranes(s);
  mossBank(s);
  const breeze=makePass(s);
  return (t,dt)=>{
    breeze(t,dt);
    glimmers.forEach((m,i)=>m.material.opacity=.671+.109*sin(3*t+i)+.06*sin(6*t-i));
    streamers.forEach((tie,i)=>{
      const a=2.86*t+.739*i;
      tie.rotation.set(.071*sin(a)+.087*s.gust.value,.19*cos(a*.82),.069*cos(a)+s.gust.value*(.51+.173*sin(a)));
    });
    ribbons.forEach((m,i)=>m.rotation.set(.166*sin(4*t+i),.655*sin(3*t+i),.32*cos(2.7*t+i*.55)+.8*s.gust.value));
    plants(t,dt);fall(t,dt);cranes(t);
  };
}

function groveTrees(s,torch){
  const {scene,T,V,mesh,group,line,ball,bake,rand,random,blend,glow,box,grid}=s;
  const {PI,cos,sin,sqrt}=Math;
  const crown=autumnCrown(s);
  const wood=group(scene),tint=[],positions=[],normals=[];
  function tri(a,b,c,color) {
    const n=V().crossVectors(b.clone().sub(a),c.clone().sub(a)).normalize();
    for(const v of [a,b,c]){
      positions.push(v.x,v.y,v.z);normals.push(n.x,n.y,n.z);tint.push(...s.rgb(color));
    }
  }
  function tuft(center,r){
    for(let i=0;i<86;i++){
      const a=random(0,PI*2),d=r*sqrt(rand()),h=random(-.24,.24);
      const p=V(cos(a)*d,h*r+.26*(r-d),sin(a)*d).add(center);
      const c=blend(0x5a0b33,0xff341a,rand()*.71+h+.22);
      const u=V(cos(a),random(-.85,.55),sin(a)).multiplyScalar(r*random(.116,.241));
      const v=V(-sin(a),random(-.6,.37),cos(a)).multiplyScalar(r*.095);
      const gold=rand();
      const dye=blend(c,0xff9426,gold**5*.88);
      const span=i%7===0?1.74:1.21;
      crown.add(p,u.multiplyScalar(span),v.multiplyScalar(span*1.1),dye);
    }
  }
  const bark=0x351728;
  const boughs=s.boughs=[];
  function branch(pt,dir,r,depth){
    const step=dir.clone().multiplyScalar(.59),bend=V(random(-.25,.25),random(-.119,.419),random(-.21,.21));
    const mid=pt.clone().add(step).add(bend);
    const end=pt.clone().add(dir);
    line(wood,[pt.toArray(),mid.toArray(),end.toArray()],u=>r*(1-u*.66),bark,"BARK",12,9);
    boughs.push({points:[pt.clone(),mid.clone(),end.clone()],r});
    // Small crooked laterals taper into the leaf clusters.
    if(depth===0){
      for(const side of [-1,1]){
        const tip=end.clone().add(V(side*.39,.18+.12*side,.3*side));
        const joint=mid.clone().lerp(tip,.48);joint.y+=.132;
        line(wood,[mid.toArray(),joint.toArray(),tip.toArray()],u=>.021-.018*u,bark,"BARK",6,5);
        for(let i=0;i<6;i++){
          const a=side*i*2.4+end.x;
          const root=joint.clone().lerp(tip,i/5);
          crown.add(root,V(.207*cos(a),-.16-.095*sin(a),.17*sin(a)),V(-.107*sin(a),.031,.113*cos(a)),
            blend(0x9b1024,0xff7020,.52+.46*sin(a*3.2)));
        }
      }
    }
    if(depth>0){
      for(let i of [-1,1]){
        const fork=V(dir.x*.56+i*random(.38,.837),random(.307,.776),random(-.78,.78));
        branch(end,fork,r*.57,depth-1);
      }
      if(depth===1)tuft(mid,random(.413,.842));
    }else tuft(end,random(.58,1.23));
  }
  const spine=[[5.5,.4,-5.4],[4.9,1.78,-5.3],[5.1,2.38,-5.25],[4.7,3.47,-5.04],[3.48,4.87,-4.9],[2.61,5.36,-4.88],[-.35,5.84,-4.6],[-2.41,6.37,-4.82]];
  line(wood,spine,u=>.51*(1-u)**1.12+.027,bark,"BARK",56,17);
  for(let j=0;j<7;j++){
    const a=j*1.11;
    line(wood,[[5.01,1.82,-5.28],[5.38+.34*cos(a),.96,-5.31+.27*sin(a)],
      [5.41+1.52*cos(a),.53,-5.12+1.44*sin(a)],[5.59+1.82*cos(a),0,-5.18+1.68*sin(a)]],
      u=>.199*(1-u)+.016,bark,"BARK",17,9);
  }
  branch(V(...spine[3]),V(2.26,1.75,1.78),.212,3);
  branch(V(...spine[4]),V(-2.37,-.46,2.34),.177,2);
  branch(V(...spine[5]),V(-2.93,.69,1.17),.152,2);
  branch(V(...spine[6]),V(-1.43,-.42,1.26),.084,1);
  branch(V(...spine[4]),V(-.06,1.14,-1.9),.211,2);
  // Skywell's slips need somewhere to hang: one long bough reaching out over the pool.
  if(s.view.document.body.classList.contains("skywell")){
    const reach=[[1.3,5.55,-4.75],[-.55,5.72,-3.3],[-2.5,5.58,-2.45],[-3.9,5.36,-2.2],[-4.9,5.04,-2.15]].map(p=>V(...p));
    line(wood,reach.map(p=>p.toArray()),u=>.13*(1-u)**1.1+.014,bark,"BARK",40,9);
    for(let i=0;i<reach.length-1;i++)boughs.push({points:[reach[i],reach[i].clone().lerp(reach[i+1],.5),reach[i+1]],r:.13*(1-i/4)**1.1+.014});
    for(const [i,u,size] of [[1,.2,.5],[1,.8,.42],[2,.55,.46],[3,.3,.36],[3,.95,.4]])
      tuft(reach[i].clone().lerp(reach[i+1],u).add(V(0,.2,-.12)),size);
  }
  // A few narrow sprays from the maple below frame the near lip.
  line(wood,[[-10.6,.052,7.49],[-9.1,.72,7.32],[-8.64,.84,7.26],[-8.19,1.13,7.07]],t=>.11*(1-t)+.012,bark,"BARK",19,9);
  for(let i=0;i<6;i++){
    const x=-8.87+.14*i,y=.73+.052*i,z=7.29-i*.05;
    const end=V(x+random(.19,.69),y+random(-.23,.58),z+.29*cos(i));
    line(wood,[[x,y,z],[x+.09,y+.09,z],end.toArray()],u=>.027-.024*u,bark,"BARK",9,5);
    tuft(end,random(.26,.57));
  }
  // Glossy rushes, red spider lilies and gold pollen around the bank.
  for(let i=0;i<164;i++){
    const a=random(0,PI*2),z=-.09+sin(a)*1.83;
    let x=2.66+cos(a)*2.84;
    if(x>.92&&x<3.46&&z>0)continue;
    // Slide the rushes to the outside of the curled hind paw.
    if(z>0&&x>=3.46&&x<4.78)x=4.78+(x-3.46)*.49;
    const p=V(x,random(.15,.324),z);
    if(i%4===0){
      const y=random(.162,.565),c=i%8?0xff562c:0xffb539;
      line(wood,[p.toArray(),[x-.05,p.y+y*.5,z],[x,p.y+y,z]],.008,0x487669,"SILK",4,3);
      // Recurved petals and projecting stamens catch the last warm light.
      for(let j=0;j<7;j++){
        const b=j*2.399+i*1.44,offset=p.y+y;
        mesh(wood,grid(3,8,(u,v)=>{
          const a=b+v*.54;
          const radius=(.113+.032*sin(i+j))*v;
          const w=(u-.5)*.046*sin(PI*v)*(.82+.29*sin(13*v));
          return [x+radius*cos(a)-w*sin(a),offset+.093*sin(PI*v)-.047*v+.013*sin(11*v+u),
            z+radius*sin(a)+w*cos(a)];
        },(u,v)=>blend(c,0xffe7a3,.11+.69*v*v)),"PETAL");
        const tip=[x+.118*cos(b),offset+.077+.066*cos(b*3.32),z+.118*sin(b)];
        line(wood,[[x,offset,z],[x+.047*cos(b),offset+.096,z+.047*sin(b)],tip],
          .0034,c,"PAINT",6,3);
        ball(wood,...tip,.012,.009,.009,0xffdf7d,"PAINT",4);
      }
    }
    for(let j=0;j<7;j++){
      const b=random(0,6.28),len=random(.112,.47);
      const m=p.clone().add(V(.21*cos(b),len*.73,.124*sin(b)));
      const tip=p.clone().add(V(.36*cos(b),len,.212*sin(b)));
      const side=V(sin(b),0,-cos(b)).multiplyScalar(.048);
      const c=blend(0x114557,0x55ab86,rand());
      tri(p,m.clone().add(side),tip,c);
      tri(p,tip,m.clone().sub(side),blend(c,0xffbf5d,.22));
    }
  }
  const geometry=new T.BufferGeometry();
  for(const [name,data] of [["position",positions],["normal",normals],["tint",tint]])geometry.setAttribute(name,new T.Float32BufferAttribute(data,3));
  mesh(scene,geometry,"WIND").layers.set(1);
  bake(wood);
  wood.traverse(o=>o.layers.set(1));
  crown.finish();
  return pondLotuses(s);
}

function mapleWind(s){
  const {T,scene,V,group,mesh,rand,random,clock,lightMap}=s;
  const {PI,sin,cos}=Math;
  const geo=new T.BufferGeometry(),pos=[],params=[];
  for(let i=0;i<102;i++){
    pos.push(random(-5,8),random(.17,6.58),random(-14,5));
    params.push(random(0,43),random(.047,.128),rand());
  }
  geo.setAttribute("position",new T.Float32BufferAttribute(pos,3));
  geo.setAttribute("seed",new T.Float32BufferAttribute(params,3));
  const m=new T.ShaderMaterial({uniforms:{time:clock,glow:{value:lightMap},gust:s.gust},transparent:true,
    depthWrite:false,blending:T.AdditiveBlending,
    vertexShader:`attribute vec3 seed;uniform float time,gust;varying vec3 c;
      void main(){
        vec3 p=position+vec3(.43*sin(time*.93+seed.x),.271*cos(time*1.12+seed.x),.21*cos(time*.65+seed.x));
        // Small wandering clusters periodically return to the moss.
        float gather=smoothstep(.19,.93,sin(.103*time+sin(.052*time)+.014*seed.x));
        if(seed.z>.75){
          vec3 bank=vec3(2.23+2.23*cos(seed.x),.45+.8*seed.y+.28*sin(seed.x*6.+time*1.61),1.32+1.2*sin(seed.x));
          p=mix(p,bank+.29*vec3(cos(seed.x+time),.6,sin(seed.x+time*.88)),gather);
        }
        p.x+=gust*(.27+.44*seed.z);
        c=mix(vec3(.29,.94,1.),vec3(1.,.56,.128),step(.28,seed.z))*(.75+.55*sin(time*2.+seed.x));
        vec4 v=modelViewMatrix*vec4(p,1.);
        gl_Position=projectionMatrix*v;
        gl_PointSize=seed.y*1450./(-v.z);
      }`,
    fragmentShader:`varying vec3 c;uniform sampler2D glow;void main(){gl_FragColor=vec4(c*1.4,texture2D(glow,gl_PointCoord).a);}`});
  const fireflies=new T.Points(geo,m);scene.add(fireflies);fireflies.layers.set(1);
  // A single instanced mesh shares the canopy's hand-veined lobes.
  const leaf=new T.PlaneGeometry(2,2,4,4),v=leaf.attributes.position;
  for(let i=0;i<v.count;i++)v.setZ(i,.23*v.getX(i)**2+.14*v.getY(i)**2);
  leaf.computeVertexNormals();
  const leaves=new T.InstancedMesh(leaf,new T.MeshBasicMaterial({
    map:s.mapleArt,alphaTest:.44,side:T.DoubleSide
  }),31);
  leaves.layers.set(1);leaves.frustumCulled=false;scene.add(leaves);
  const tile=new T.Object3D(),color=new T.Color(),falling=[];
  for(let i=0;i<31;i++){
    leaves.setColorAt(i,color.setRGB(random(.84,1.25),random(.043,.35),.054));
    falling.push({size:random(.055,.153),x:random(-5.1,6),z:random(-8,6.32),speed:random(.048,.093),theta:random(0,2*PI)});
  }
  return t=>{
    for(const [i,{size,x,z,speed,theta}] of falling.entries()){
      const age=(t*speed+theta)%1,settle=s.ease(.74,.793,age);
      const flutter=theta+age*17;
      const px=x+3.5*age+sin(flutter)*.6+.53*s.gust.value;
      const py=Math.max(.032,6.71-age*8.48);
      const wind=s.ease(-1,.24,px)*s.ease(5.5,4,px)*s.ease(5.9,4.5,py);
      tile.position.set(px,py,z+.267*sin(flutter*.68)-wind*Math.max(0,z+.68));
      tile.rotation.set(s.mix(1.22*sin(flutter*.87),-1.57,settle),cos(flutter)*1.34*(1-settle),flutter);
      tile.scale.setScalar(size*s.ease(1,.91,age));
      tile.updateMatrix();leaves.setMatrixAt(i,tile.matrix);
    }
    leaves.instanceMatrix.needsUpdate=true;
  };
}

function passForest(s){
  const {T,scene,blend,grid,mesh,group,bake}=s;
  const {sin,cos,PI}=Math;
  let seed=1278;
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  const positions=[],colors=[],indices=[],uv=[];
  function point(x,y,z,color,h,tip){
    positions.push(x,y,z); colors.push(...color);uv.push(h,tip);
    return positions.length/3-1;
  }
  function tree(x,y,z,h,variation=rand()){
    const lean=(rand()-.5)*.21,phi=6.28*rand(),r=h*(.136+.095*rand());
    const shade=blend(0x091431,0x0f343d,variation);
    const light=blend(0x34536c,0x387579,rand());
    const layers=h>2?14:9;
    const at=(t,dx,dz,color,f)=>point(x+h*lean*t*t+dx,y+h*t,z+dz,color,t,f);
    // A narrow conical heart prevents the sky showing through the trunk.
    const peak=at(1,0,0,light,0);
    const base=at(-.21,0,0,shade,0);
    for(let i=0;i<6;i++){
      const a=PI/3*i;
      const j=at(.21,.32*r*sin(a),.32*r*cos(a),shade,0);
      const k=i===0?base+6:j-1;
      indices.push(j,k,peak,k,j,base);
    }
    for(let j=0;j<layers;j++){
      const v=j/layers,t=.16+.785*v;
      const span=r*(1-.84*v)*(.84+.26*rand());
      const top=at(Math.min(1.013,t+.148),0,0,blend(shade,light,.35+.48*v),0);
      const count=h>2?19:11;
      for(let k=0;k<count;k++){
        const a=phi+j*2.23+k*2*PI/count;
        const d=span*(.42+rand()*.79);
        const drop=t-(.012+rand()*.086)*(1-.53*v);
        const edge=blend(shade,light,(.09+.39*v+.32*rand())*(.72-.27*sin(a)));
        const branch=at(drop,d*sin(a),d*cos(a),edge,1);
        const under=at(t+.038,.61*d*sin(a+.31),.61*d*cos(a+.31),shade,.3);
        const prev=k===0?top+3*count-2:branch-3;
        indices.push(top,prev,branch,top,branch,under);
        const fork=at(drop-.032,.84*d*sin(a+.08),.84*d*cos(a+.08),shade,.81);
        indices.push(branch,under,fork,branch,fork,prev);
      }
    }
  }

  for(let i=0;i<72;i++){
    const x=7.36+rand()*7,z=1.3-rand()*12;
    tree(x,.09,z,1.71+rand()*3.13+.126*x);
  }
    const g=new T.BufferGeometry();
    for(const [key,data,n] of [["position",positions,3],["tint",colors,3],["uv",uv,2]])
      g.setAttribute(key,new T.Float32BufferAttribute(data,n));
    g.setIndex(indices);g.computeVertexNormals();
    mesh(scene,g,"CEDAR").layers.set(1);
}

"use strict";
function alpine(s){
  const {T,mesh,scene,grid,clock,blend,group,ball,post,box,bake,glow}=s;
  const {sin,cos,exp,abs,max,min,floor,PI}=Math;
  let state=79151;
  const random=()=>((state=Math.imul(state,1664525)+1013904223>>>0)/4294967296);
  const field=Uint8Array.from({length:65536},()=>random()*256);
  const tex=new T.DataTexture(field,256,256,T.RedFormat);
  tex.wrapS=tex.wrapT=T.RepeatWrapping;tex.magFilter=tex.minFilter=T.LinearFilter;tex.needsUpdate=true;
  const common=`
  uniform sampler2D grain;
  uniform float time,rain;
  float noise(vec2 p){return texture2D(grain,(p+.5)/256.).r;}
  float cloud(vec2 p){
    mat2 m=mat2(1.79,1.05,-1.05,1.79);
    return .5*noise(p)+.26*noise(m*p)+.14*noise(m*m*p)+.07*noise(m*m*m*p)+.03*noise(m*m*m*m*p);
  }`;
  const uniforms={grain:{value:tex},time:clock,rain:s.cover,meteor:s.meteor};
  const dome=mesh(scene,new T.SphereGeometry(136,48,32),new T.ShaderMaterial({
    uniforms,side:T.BackSide,depthWrite:false,
    vertexShader:`varying vec3 ray;void main(){ray=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:common+`
    uniform vec2 meteor;
    varying vec3 ray;
    void main(){
      vec3 d=normalize(ray);
      vec2 p=vec2(atan(d.x,-d.z),asin(d.y));
      float sky=smoothstep(-.137,.076,p.y);
      float sun=exp(-5.8*abs(p.x-.047)-13.*abs(p.y+.115));
      vec3 c=mix(vec3(.913,.396,.453),vec3(.025,.101,.319),pow(sky,.49));
      c+=vec3(.37,.253,.107)*sun+vec3(.008,.073,.19)*exp(-26.*abs(p.y+.012));
      vec2 cell=p*224.;
      float star=noise(floor(cell));
      c+=vec3(.76,.85,1.)*smoothstep(.915,1.,star)*exp(-58.*dot(fract(cell)-.5,fract(cell)-.5))*sky*(.78+.22*sin(310.*star+time*1.46));
      vec2 m=(p-vec2(-.109,.014))/.0157;
      float r=length(m);
      c+=vec3(.826,.594,.448)*(.34*exp(-.42*r)+.25*exp(-2.*abs(r-1.)));
      float mare=cloud(m*3.5+cloud(m*7.));
      c=mix(c,vec3(1.04,.944,.838)*(.78+.26*smoothstep(.28,.63,mare)+.24*pow(min(r,1.),6.)),1.-smoothstep(.96,1.02,r));
      vec2 uv=vec2(p.x*21.-.026*time,p.y*93.+1.42*sin(p.x*6.)+.74*sin(p.x*20.));
      float puff=cloud(uv*.392);
      float wisp=cloud(uv+vec2(3.1*puff,1.97*cloud(uv*.82)));
      float vapor=wisp*.57+puff*.32+cloud(uv*3.4)*.11+.068*sun;
      vec3 silk=mix(vec3(.156,.245,.502),vec3(.885,.428,.44),smoothstep(.012,.14,-p.y));
      silk+=vec3(.52,.297,.165)*smoothstep(.52,.655,vapor)*(.27+1.33*sun);
      c=mix(c,silk,.92*smoothstep(.465,.657,vapor));
      if(meteor.x>=0.){
        vec2 q=p-vec2(-.32+meteor.y*.32+meteor.x*.18,.065-.08*meteor.x);
        c+=vec3(.9,.87,.67)*sin(3.14159*meteor.x)*exp(-2450.*abs(q.y+.44*q.x)-43.*abs(q.x))*step(q.x,0.);
      }
      c=mix(c,vec3(.445,.546,.763),1.-smoothstep(-.36,-.14,p.y));
      gl_FragColor=vec4(c*mix(vec3(1.),vec3(.61,.7,.86),rain),1.);
    }`
  }));
  dome.layers.set(1);dome.renderOrder=-50;dome.frustumCulled=false;
  function noise(x,z){
    const a=floor(x),b=floor(z),u=x-a,v=z-b;
    const at=(i,j)=>field[(i&255)+256*(j&255)]/255;
    return (1-v)*((1-u)*at(a,b)+u*at(a+1,b))+v*((1-u)*at(a,b+1)+u*at(a+1,b+1));
  }
  const stone=new T.ShaderMaterial({side:T.DoubleSide,uniforms,
    vertexShader:`varying vec3 p,n;varying vec3 data;
      attribute vec3 tint;
      void main(){p=position;n=normal;data=tint;gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);}`,
    fragmentShader:common+`
      varying vec3 p,n,data;
      void main(){
        float dist=data.x;
        vec2 q=vec2(p.x+.32*p.y,p.z+.24*p.y);
        float ledge=cloud(q*.97);
        float slab=cloud(mat2(4.1,1.2,-1.9,4.3)*q+ledge*2.+p.y);
        float dust=noise(q*17.8);
        vec3 face=normalize(cross(dFdx(p),dFdy(p)));
        vec3 normal=normalize(mix(n*sign(n.y),face,.45));
        float light=dot(normal,normalize(vec3(.942,.26,-.33)))+.55*(slab-.47);
        float wash=smoothstep(.17,.76,light)*smoothstep(.38,.97,data.z+.55*(slab-.5));
        float crag=.39*ledge+.42*slab+.19*dust;
        vec3 c=vec3(.053,.112,.228)*(.4+1.17*crag+.34*normal.y);
        c+=vec3(.395,.191,.128)*wash*(.26+.74*smoothstep(-5.,5.,p.y));
        float frost=smoothstep(.714,.911,.55*normal.y+.89*crag+.047*p.y);
        frost*=smoothstep(-5.,3.6,p.y+4.*ledge);
        vec3 snow=mix(vec3(.385,.551,.825)*(.67+crag*.41),vec3(1.08,.753,.651),wash);
        c=mix(c,snow,frost);
        float low=1.-smoothstep(-15.,3.,p.y);
        float dusk=exp(-.046*abs(p.x-3.))*pow(dist,1.8);
        vec3 air=mix(vec3(.232,.412,.68),vec3(.983,.561,.655),dusk);
        c=mix(c,air,min(.92,.045+.1*dist+low*(.13+dist*.46)+.25*step(.99,dist)));
        vec2 drift=vec2(p.x*.324-time*.036,p.y*.842+.41*sin(p.x*.54));
        float fog=.71*cloud(drift+cloud(drift*.43)*2.)+.29*cloud(drift*4.3);
        float bank=exp(-pow(abs(p.y+data.y+1.07*sin(p.x*.23)+3.25*(fog-.5))*.59,1.6));
        float mist=bank*smoothstep(.26,.69,fog)*.58+.31*smoothstep(.49,.74,fog)*low;
        c=mix(c,mix(vec3(.472,.556,.815),vec3(.81,.789,.931),fog),min(.9,mist));
        gl_FragColor=vec4(c*(1.-.23*rain),1.);
      }`});
  // Ridged multifractal relief. Each range has its own actual depth.
  for(const [i,depth] of [104,83,62,44,29].entries()){
    const W=i===1?716:300,H=i===1?162:53;
    const range=grid(W,H,(u,v)=>{
      const x=i===1?-25+35*(u*2-1)+71*(u*2-1)**5:(u-.5)*depth*1.97;
      const z=19-depth+v*(i===1?25:15)-6;
      const ridge=x+.64*sin(z*.31)+i*73;
      let a=ridge*.119,b=z*.14,f=0,amp=1;
      for(let k=0;k<7;k++){
        f+=amp*(.43-abs(2*noise(a,b)-1));
        [a,b]=[1.8*a+.873*b,-.873*a+1.8*b];amp*=.608;
      }
      const side=min(1,abs(x-2)/(.45*depth));
      let y=[-7.6,-10.8,-8.6,-6.97,-5.86][i]+side*[4.5,4.63,4.65,3.78,2.32][i]+f*(i===1?3.19:1.94)-10.2*abs(v-.36)-38*max(0,v-.7);
      if(i===1){
        const t=x+26+.18*(z+61)+.57*sin(z*.92+x*.37)+.53*f;
        y+=max(0,12.24-.604*abs(t)-.19*abs(z+61),9.36-.79*abs(t+9)-.41*abs(z+63),6.3-.77*abs(t-8)-.23*abs(z+60));
        const split=abs(noise(x*.36+f*.25,z*.19)-.5);
        y+=1.49*(.29-split)+.49*sin(t*.9+f+z*.43);
        y-=2.15*max(0,(t-5)/12);
        y+=.84*max(0,1-abs(t-1)*.13);
      }
      if(i===3)y+=2.48*exp(-abs(x+5)*.32);
      if(i>=2)y-=min(1,max(0,-(x+2)/5))*(i===4?9.2:i===3?5.8:2.5);
      if(i===2)y+=1.64*exp(-abs(x+5)*.49);
      if(i===4)y+=1.12*exp(-abs(x+4)*.91);
      return [x,y,z];
    },[1-i*.2,[11.3,1.21,6.28,7.84,9.51][i],0]);
    const {position,tint}=range.attributes;
    for(let j=0;j<=H;j++){
      let shade=-100;
      for(let k=W;k>=0;k--){
        const id=j*(W+1)+k;
        const h=position.getY(id)-.26*position.getX(id);
        tint.setZ(id,s.ease(-.71,.055,h-shade));
        shade=max(shade,h);
      }
    }
    const peak=mesh(scene,range,stone);peak.layers.set(2);
  }
  const spur=grid(670,29,(u,v)=>{
    const x=-27+u*37,z=-27+v*11-15*s.ease(-9,-14,x);
    const ridge=-6.39+4.57*exp(-.206*abs(x+9.97))+1.54*exp(-.41*abs(x+3.37));
    const h=ridge-10*v+.52*noise(x*1.3,z)+.29*noise(x*6.,z)+.17*noise(x*14,z)+.31*(noise(x*26,z) ** 2)*exp(-88*v);
    return [x,h,z];
  },[.42,5.2,.4]);
  mesh(scene,spur,stone).layers.set(2);
  mountainShrine(s,random,common,uniforms);
  // Long banks of valley cloud pass in front of the foothills and behind
  // the nearer cedars. Their movement is independent of the camera.
  for(const [x,y,z,w,h] of [[-22,-3.32,-37,41,5],[-18,-9.29,-21,28,6],[-10,-6.28,-53,49,4]]){
    const blanket=mesh(scene,new T.PlaneGeometry(w,h),new T.ShaderMaterial({
      uniforms,transparent:true,depthWrite:false,
      vertexShader:`varying vec2 st;varying vec3 pos;
      void main(){st=uv;pos=(modelMatrix*vec4(position,1.)).xyz;
      gl_Position=projectionMatrix*viewMatrix*vec4(pos,1.);}`,
      fragmentShader:common+`
      varying vec2 st;varying vec3 pos;
      void main(){
        vec2 q=pos.xy*vec2(.38,.87)-vec2(.036*time,.035*pos.z);
        float w=cloud(q*.58);
        float a=cloud(q+2.81*w)+.23*cloud(4.7*q+w);
        float rim=1.-smoothstep(.04,.5,abs(st.y-.47+.18*(w-.5)));
        float haze=smoothstep(.39,.74,a)*rim*(1.-smoothstep(.27,.49,abs(st.x-.5)));
        gl_FragColor=vec4(mix(vec3(.372,.518,.774),vec3(.979,.832,.856),w),haze*.44);
      }`
    }),x,y,z);
    blanket.layers.set(2);
  }
  return dome;
}

function mountainShrine(s,random,common,uniforms){
  const {T,mesh,scene,grid,clock,blend,group,ball,post,box,bake,glow,line}=s;
  const {sin,cos,PI,pow}=Math;
  const mat=new T.ShaderMaterial({side:T.DoubleSide,uniforms,
    vertexShader:`varying vec3 p,n,c;attribute vec3 tint;void main(){
      p=(modelMatrix*vec4(position,1.)).xyz;n=normal;c=tint;
      gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);}`,
    fragmentShader:common+`varying vec3 p,n,c;void main(){
      float speck=cloud(vec2(p.x*6.+p.z*3.,p.y*1.5+p.x*.86));
      float vein=cloud(p.xy*vec2(2.4,.97)+speck*2.71);
      float f=.033+.88*speck+.68*vein+.39*dot(normalize(n),vec3(.7,.63,.35));
      vec3 color=c.r>1.?c*(1.+.068*sin(time*3.+p.x*13.)):c*f;
      if(p.y< -2.77)color*=.64+.49*smoothstep(.32,.62,vein);
      float haze=.102+.08*speck+.66*smoothstep(1.,10.,-p.y+1.32*sin(.82*p.x+time*.2)+.32*sin(5.*p.z+p.y));
      gl_FragColor=vec4(mix(color,vec3(.344,.473,.724),min(.97,haze+.13*cloud(p.xy*1.35+time*.017))),1.);}`});
  const shrine=group(scene,-16.67,-2.64,-27.6);
  shrine.scale.setScalar(.78);
  const red=0xce3525,black=0x161835,light=[1.68,.96,.36];
  const lamp=(x,y,z,r)=>{
    ball(shrine,x,y,z,r,r*1.25,r,light,mat,7);
    const a=glow(scene,x*.78-16.67,y*.78-2.64,z*.78-27.6+r,r*12,r*12,0xff7826,.77);
    a.layers.set(2);
  };
  const edge=(a,v)=>3.27+.56*sin(a*4+v*1.78)+.23*sin(a*6)+.19*cos(11*a+.51*sin(9*v))+.106*cos(33*a+.62*sin(7*v))+v*3.27;
  mesh(shrine,grid(224,52,(u,v)=>{
    const a=2*PI*u,d=edge(a,v);
    return [-1.86+d*cos(a),-14*v+.054*sin(a*21),.81*d*sin(a)];
  },(u,v)=>blend(0x0c1b3d,0x5a6378,.35+.14*cos(238*u)+.25*sin(u*67+v*4)+random()*.18)),mat);
  post(shrine,-1.87,-.16,0,3.32,3.46,.31,0x234042,mat,48).scale.z=.82;
  // Vermilion gate with a tiled cap in silhouette.
  for(const sign of [-1,1]){
    post(shrine,.63*sign,.89,.57,.074,.105,1.94,red,mat);
    post(shrine,.63*sign,.16,.57,.111,.119,.32,black,mat);
    lamp(.99*sign,.46,.74,.062);
  }
  box(shrine,0,1.48,.57,1.94,.105,.13,red,mat);
  for(const [y,w,c] of [[1.842,.088,red],[1.957,.055,black]])
    line(shrine,[[-1.19,y+.135,.57],[-.71,y+.03,.57],[0,y,.57],[.71,y+.03,.57],[1.19,y+.135,.57]],w,c,mat,28,7);
  const hall=group(shrine,-2.46,0,-.13);hall.rotation.y=.28;
  box(hall,0,.59,0,2.28,1.23,1.61,black,mat);
  for(let j=-5;j<=5;j++){
    box(hall,.19*j,.658,.832,.144,.44,.052,j%4?[1.22,.691,.29]:red,mat);
  }
  for(let k=0;k<4;k++){
    const wing=group(hall);wing.rotation.y=k*PI/2;
    mesh(wing,grid(36,8,(u,v)=>{
      const x=u*2-1,r=1.51*(1-v);
      return [x*r,1.12+.925*v*v+.295*x**4*(1-v)+.018*cos(u*108),r];
    },(u,v)=>blend(0x141832,0x63567c,.29+.18*cos(u*108)+v*.34)),mat);
    line(wing,[[-1.51,1.42,1.51],[-.91,1.16,1.51],[0,1.11,1.51],[.91,1.16,1.51],[1.51,1.42,1.51]],.047,red,mat);
  }
  post(hall,0,2.19,0,.018,.089,.59,0xcb8443,mat);
  for(const sign of [-1,1])lamp(-2.34+sign,.84,1.17,.091);
  line(shrine,[[-3.6,0,.64],[-3.68,1.27,.61],[-4.08,2.14,.72],[-3.96,3.18,.64]],u=>.137-.109*u,0x211833,mat);
  for(let i=0;i<10;i++){
    const side=i%2?1:-1,h=1.53+i*.18,x=-4+side*(1.19-.076*i);
    line(shrine,[[-3.95,h-.35,.63],[x-.22*side,h-.24,.67],[x,h,.66]],u=>.056-.037*u,0x211833,mat);
    for(let j=0;j<14;j++)ball(shrine,x+.45*sin(8*j),h+.19*sin(j*6.8),.67+.31*cos(j),.34,.16,.34,blend(0x0c1c30,0x245051,random()),mat,7);
  }
  for(let j=0;j<43;j++){
    const v=j/42,x=-1.44-6.96*v+.83*sin(10*v),z=2.31+5*v,y=-.023-5.37*v;
    ball(shrine,x,y-.47,z,.91,.439,.58,0x293751,mat,8);
    if(j%2===0)lamp(x+.28,y+.131,z+.35,.05);
  }
  // Group tapered boughs in a single mesh, with a broken treeline.
  const pos=[],dye=[],idx=[];
  function pine(x,y,z,h){
    for(let j=0;j<6;j++){
      const f=j/6,r=h*(.187-.14*f),k=pos.length/3;
      pos.push(x,y+h*(.46+.65*f),z);dye.push(.174,.288,.345);
      for(let m=0;m<10;m++){
        const a=m*.62832+j,d=r*(.52+.56*random());
        pos.push(x+d*cos(a),y+h*(.152+.769*f+.082*random()),z+d*sin(a));
        dye.push(.042,.094,.162);idx.push(k,k+1+m,k+1+(m+1)%10);
      }
    }
  }
  for(let j=0;j<792;j++){
    const x=-29+random()*26,z=-8+random()*8;
    pine(x,-1.8-.29*(x+7)-random()*1.91,z,.83+random()**2*1.74);
  }
  mesh(shrine,grid(117,37,(u,v)=>{
    const x=-30+27*u;
    return [x,-1.89-.29*(x+7)-13*v+.37*sin(x*3),-1.83+6*v+sin(x*.78)+.36*cos(x*3.4+v)];
  },(u,v)=>blend(0x10233a,0x283e53,random())),mat);
  for(let i=0;i<305;i++){
    const a=PI*random(),v=random()**1.9,d=edge(a,v);
    const x=-1.86+d*cos(a),z=d*.81*sin(a),y=-v*12;
    const r=.07+random()*.32;
    ball(shrine,x,y-.31,z,r,.32+random()*.79,r*.81,blend(0x182442,0x445575,random()),mat,6);
    ball(shrine,x,y+.017,z,r*1.12,.082,r,0x254438,mat,7);
    if(i%2===0)pine(x,y,z,.35+random()*.68);
  }
  for(let j=0;j<100;j++){
    const v=j/100,x=-1.44-6.96*v+.83*sin(10*v),z=2.31+5*v,y=-.023-5.37*v;
    const r=.37+random()*.54;
    ball(shrine,x,y-1.43,z,r,1.42,r,blend(0x0e2138,0x38476a,random()),mat,8);
    if(j%4===1)pine(x-.31,y-.33,z-.29,.41+random()*.64);
  }
  for(let i=0;i<17;i++)pine(-4.36+random()*2.33,-.24,-random()*2.18,.75+random()*2.35);
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute(pos,3));
  geo.setAttribute('tint',new T.Float32BufferAttribute(dye,3));
  geo.setAttribute('uv',new T.Float32BufferAttribute(new Float32Array(pos.length/3*2),2));
  geo.setIndex(idx);geo.computeVertexNormals();mesh(shrine,geo,mat);
  bake(shrine);shrine.traverse(o=>o.layers.set(2));
}

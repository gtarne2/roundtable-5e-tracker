"use strict";
// The lip is shared by the top surface, rapids, spray, touch tests and rocks.
function cliffLine(z){
  const t=Math.max(0,Math.min(1,(z-2.45)/6.18));
  return -4.78-.64*Math.max(0,Math.min(4.65,1-z))+5.8*Math.pow(Math.max(0,Math.min(1,(-3.65-z)/5.72)),1.4)-7.2*t*t*(3-2*t)
    +.093*Math.sin(1.76*z)+.038*Math.sin(5.43*z)+.014*Math.sin(15*z);
}
function buildTerrace(s,land,rock,tower,torch){
  const {T,scene,V,mesh,bake,group,box,post,line,grid,ball,rand,random,blend,glow}=s;
  const {sin,cos,PI}=Math;
  const stone=0x474051;
  // Stairway and retaining wall behind the maple.
  const hall=group(land,1.46,0,-7.52);hall.rotation.y=-.67;
  for(let j=0;j<14;j++){
    const z=1.84-j*.356,y=j*.147;
    box(hall,0,y-.164,z,2.27,.372,.409,stone,"RIVERSTONE");
    for(let i=-1;i<2;i++){
      box(hall,.752*i,y+.014,z,.741,.082,.36,blend(0x525063,0x757084,rand()),"RIVERSTONE");
    }
    for(const sign of [-1,1]){
      box(hall,1.27*sign,y-.232,z,.277,.76,.352,stone,"RIVERSTONE");
      if(j%4===0){
        post(hall,1.27*sign,y+.45,z,.087,.108,.72,0x9a2926,"LACQUER");
        post(hall,1.27*sign,y+.83,z,.112,.125,.072,0x87342c,"SILK");
        ball(hall,1.27*sign,y+.923,z,.072,.096,.072,0xe09845,"METAL",9);
      }
    }
  }
  for(const a of [-1,1])line(hall,[[a*1.27,.69,2.01],[a*1.27,1.61,-.22],[a*1.27,2.636,-2.78]],.069,0x942422,"LACQUER",17,9);
  tower(8.94,2.04,-11.51,2,2.28);
  for(let i=0;i<7;i++)rock(land,3.22+i*1.21,-.6,-10,2.81,3.86,2.67,0x353858);
  for(let i=0;i<25;i++){
    const x=random(8.08,12),z=random(-7.1,2.1);
    rock(land,x,-.23,z,random(.82,2.4),random(.63,1.51)+.15*x,random(1.37,2.73),0x283852);
  }
  for(let j=0;j<13;j++){
    const x=-1.82+.68*j;
    rock(land,x,-.31,-9.69+.21*cos(x),random(.9,1.67),random(.54,1.12),1.22,stone);
  }
  torch(land,-1.62,1.18,-7.78,.73);
  torch(hall,-1.62,2.32,-1.82,.64);torch(hall,1.62,2.32,-1.82,.64);
  torch(land,5.27,3.83,-9.42,.92,true);
  torch(land,7.48,3.83,-7.42,.94,true);
  // A jagged skyline on the near side of the precipice.
  for(let j=0;j<19;j++){
    const z=-9.62+j*.303,x=cliffLine(z);
    rock(land,x+.28,-.166,z,random(.33,.731),random(.224,.523),.411,0x3b4957);
  }
  for(let j=0;j<16;j++){
    const z=1.2+j*.17,x=cliffLine(z);
    rock(land,x+.053,-.239,z,random(.15,.34),random(.27,.441),.312,stone);
  }
  // Break the long straight run of the lip below the falls with worn stones.
  // They sit in small groups, with gaps where the pool slips over.
  for(let j=0;j<34;j++){
    const z=2.3+j*.2+.07*sin(j*5.1),x=cliffLine(z),swell=.5+.5*sin(j*1.27+.8);
    if(swell<.23)continue;
    rock(land,x+.05+.12*cos(j*2.3),-.21,z,(.2+.3*swell)*(1+.2*sin(j*7)),.25+.27*swell,.2+.2*swell,j%3?0x3b4559:stone);
  }
  rock(land,1.32,-.25,8.21,1.34,.57,.886,0x312739);
  rock(land,2.51,-.181,8.58,.51,.472,.466,0x312739);
  // Wild anemones, old moss and scattered stone along the tide line.
  for(let i=0;i<114;i++){
    const front=i<73;
    let z=front?random(5.4,10.3):random(-9.3,-3.91);
    let x=front?4.84-(z-2)*.463+.31*sin(z*4):cliffLine(z)+.28;
    if(front&&z>7.38&&z<8.63)x+=.69;
    if(front&&z>7.32)x=Math.max(x,2.59);
    const r=random(.054,.237),y=front?.25+.087*cos(z*5):.061;
    x+=random(-.29,.37);
    ball(land,x,y,z,r*1.58,r*.77,r*1.19,blend(0x182334,0x587038,rand()),"MOSS",9);
    for(let j=0;j<12;j++){
      const a=2.4*j,h=random(.074,.32),d=random(.07,.18);
      mesh(land,grid(2,4,(u,v)=>{
        const w=(2*u-1)*sin(v*PI)*.031;
        return [x+(r+d*v)*cos(a)+w*sin(a),y+.07+h*sin(2.52*v),z+(r+d*v)*sin(a)-w*cos(a)];
      },(u,v)=>blend(0x182b35,0x888536,v*.54+u*.18)),"HERB");
    }
    if(i%5===0){
      for(let j=0;j<8;j++){
        const a=j*PI/4;
        const petal=ball(land,x+.045*sin(a),y+.249,z+.045*cos(a),.024,.013,.049,0xffebcb,"PETAL",6);
        petal.rotation.set(-.46,a,0,"YXZ");
      }
      ball(land,x,y+.252,z,.029,.027,.029,0xffbe36,"PAINT",7);
    }
  }
  // A moss-covered outcrop anchors the maple and interrupts the water edge.
  for(let i=0;i<18;i++){
    const a=i*2.4,r=.48+random(.1,.61);
    const x=-8.95+.76*cos(a),z=7.93+.57*sin(a);
    rock(land,x,.02,z,r,random(.33,.93),r*.84,0x232744);
    ball(land,x,.35,z,r*.71,.144,r*.65,0x324830,"MOSS",9);
  }
  // Shore within arm's reach, framing the drifting lamps.
  for(const side of [-1,1])for(let j=0;j<25;j++){
    const z=1.89+j*.304,x=side===1?5.8+1.6*Math.max(0,1-(z-1.89)/2.7)-(z-2)*.51+.037*cos(z*1.52)+(z>8.25?.31:0):-11.78+Math.max(0,z-6.31)*1.06;
    const radius=random(.71,1.38);
    rock(land,x,.012,z,radius,random(.35,.76),.93,0x27314c);
    if(j%2 || (side>0 && z>6.18))continue;
    const p=group(land,x-.31*side,.31,z);
    for(let n=0;n<11;n++){
      const a=2.4*n,h=random(.18,.51),b=random(.21,.46);
      mesh(p,grid(4,8,(u,v)=>{
        const w=(2*u-1)*.089*sin(PI*v),r=b*v;
        return [r*cos(a)-w*sin(a),h*sin(2.08*v)-.38*Math.abs(w),r*sin(a)+w*cos(a)];
      },(u,v)=>blend(0x07273b,0x7d953c,v*v*.68+.24*u)),"HERB");
    }
  }
}
function makePass(s){
  const {T,scene,clock,mesh,grid,random,glow,blend,V}=s;
  const {sin,cos}=Math;
  const panorama=alpine(s);
  // Columnar basalt, occluded by the falling streams except between ribbons.
  const cliffMaterial=new T.ShaderMaterial({side:T.DoubleSide,
    vertexShader:`varying vec2 v;void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`varying vec2 v;void main(){
      float x=363.*v.x+v.y*3.+sin(64.*v.y+211.*v.x)*.28;
      float s=sin(x)+.54*cos(2.7*x)+.28*sin(11.*x+v.y*13.);
      vec3 c=mix(vec3(.037,.065,.109),vec3(.24,.34,.46),.46+.25*s);
      gl_FragColor=vec4(mix(c,vec3(.42,.52,.68),smoothstep(.03,.55,v.y)),1.);
    }`});
  const wall=mesh(scene,grid(420,16,(u,v)=>{
    const z=-10+u*19;
    return [cliffLine(z)-v*(1.7+.37*sin(u*135))+.05,-.019-16*v,z];
  },0xffffff),cliffMaterial);
  wall.layers.set(2);s.camera.layers.enable(2);
  // Parameter v is time since the stream left the ledge. It accelerates
  // vertically, while the crosswind pulls fine spray out over the valley.
  const fallMat=new T.ShaderMaterial({side:T.DoubleSide,uniforms:{time:clock},transparent:true,depthWrite:false,
    vertexShader:`varying vec2 v;void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`varying vec2 v;uniform float time;
      float h(vec2 a){vec3 p=fract(a.xyx*.107);p+=dot(p,p.zxy+19.19);return fract((p.x+p.y)*p.z);}
      float n(vec2 p){vec2 a=floor(p),f=fract(p);f=f*f*(3.-2.*f);
        return mix(mix(h(a),h(a+vec2(1,0)),f.x),mix(h(a+vec2(0,1)),h(a+1.),f.x),f.y);}
      void main(){
        float f=v.y-.47*time;
        float x=v.x+.008*n(vec2(v.x*13.,f*6.));
        float mass=n(vec2(x*21.,time*.53));
        float ribbon=.48*n(vec2(x*69.,f*13.))+.32*n(vec2(x*158.,f*33.))+.2*n(vec2(x*271.,f*57.));
        float jet=smoothstep(.23,.86,ribbon+.32*(mass-.43));
        float rim=exp(-19.*v.y);
        vec3 dye=mix(vec3(.17,.305,.48),vec3(.87,.94,1.),jet*.81+rim*.43);
        float alpha=smoothstep(.03,.28,mass+.19*ribbon-.105*v.y)*(1.-smoothstep(.35,.98,v.y));
        gl_FragColor=vec4(dye,alpha*(.49+.49*jet+.45*rim));
      }`});
  const cataract=mesh(scene,grid(219,63,(u,v)=>{
    const z=-3.76+5.11*u;
    const speed=1.2+.24*sin(u*34)+.21*cos(u*67)+.061*cos(u*131);
    return [cliffLine(z)+.043-speed*v,.011-11.4*v*v,z+.81*v];
  },0xffffff),fallMat);
  cataract.layers.set(2);
  const vapors=[];
  for(let j=0;j<34;j++){
    const mist=glow(scene,0,0,0,random(2,6),random(1,4),0x9ebfe3,.19);
    mist.layers.set(2);vapors.push(mist);
  }
  return t=>{
    panorama.position.copy(s.camera.position);
    vapors.forEach((m,i)=>{
      const a=(i*.617+t*(.13+.05*sin(i)))%1,z=-3.73+4.72*(.5+.5*sin(i*37));
      m.position.set(cliffLine(z)-.45-a*2,-.28-a*(2.8+1.63*cos(i)),z+1.22*a);
      m.material.opacity=.106*sin(3.14159*a);
    });
  };
}

// A bronze bonshō and round tablet share a little cedar stand on the bank.
// Their HTML buttons are transparent projected hit areas, like the boats.
function turnBell(s){
  const {scene,view,V,mesh,ball,post,grid,ring,bake,group,box,line,glow,blend,T}=s;
  const {sin,cos,PI,exp}=Math;
  const doc=view.document;
  const end=doc.querySelector('footer [data-action=end]'),order=doc.querySelector('footer #round');
  const altar=group(scene,1.23,.103,8.24);
  altar.rotation.y=-.368;
  const frame=group(altar),hinge=group(altar,0,1.645,0);
  const metal=0xffca6a,bronze=0xa5582b,mulberry=0x4b1722;
  const b=group(hinge);
  for(const sign of [-1,1]){
    const x=.54*sign;
    box(frame,x,.9,0,.108,1.78,.132,mulberry,'LACQUER');
    for(const y of [.19,.545,1.39,1.59,1.77]){
      box(frame,x,y,0,.144,.053,.16,metal,'METAL');
      ball(frame,x,y,.08,.018,.017,.009,metal,'BRASS',8);
    }
    line(frame,[[x,1.27,0],[x*.87,1.47,0],[x*.54,1.569,0]],.041,bronze,'LACQUER');
    ball(frame,x,1.87,0,.062,.085,.066,metal,'BRASS',14);
    line(frame,[[x,.88,0],[x+.07*sign,.8,.14],[x+.093*sign,.63,.18]],.015,0xca2420,'SILK');
    for(let j=0;j<9;j++){
      const f=j*.006;
      line(frame,[[x+.093*sign,.64,.18],[x+.098*sign,.518,.18+f],[x+.085*sign+f,.312+.026*sin(j),.172+f]],
        .008,0xd52521,'SILK',6,4);
    }
    post(frame,x+.093*sign,.61,.18,.037,.039,.035,metal,'BRASS');
    post(frame,x,.092,0,.108,.14,.155,0x431f24,'SILK',24);
    for(const y of [.055,.162])ring(frame,x,y,0,y<.1?.133:.108,.012,metal,'BRASS',24).rotation.x=PI/2;
  }
  for(const [h,d,r,c] of [[1.62,.15,.162,mulberry],[1.71,.043,.184,metal],[1.745,.04,.194,0x231625]]){
    line(frame,[[-.774,h+.106,0],[-.56,h+.021,0],[0,h,0],[.56,h+.021,0],[.774,h+.106,0]],d*.62,c,c===metal?'BRASS':'LACQUER',32,8);
  }
  ring(b,0,-.102,0,.084,.026,metal,"BRASS");
  const lathe=[[.024,-.135],[.128,-.164],[.173,-.194],[.213,-.209],[.23,-.241],[.265,-.267],
    [.271,-.314],[.302,-.563],[.333,-.686],[.38,-.743],[.388,-.774],[.362,-.795],[.342,-.78],[.322,-.73],[.279,-.674],[.227,-.315],[.023,-.25]];
  mesh(b,grid(64,lathe.length-1,(u,v)=>{
    const [r,y]=lathe[Math.round(v*(lathe.length-1))],a=2*PI*u;
    return [r*sin(a),y,r*cos(a)];
  },(u,v)=>blend(0x30202b,0xc79351,.44+.13*cos(u*6.28*3)+.23*sin(v*8.)),true),"BELL");
  for(const [y,r,g] of [[-.196,.182,.014],[-.279,.27,.012],[-.325,.277,.007],[-.593,.314,.011],[-.657,.325,.006],[-.761,.386,.024]]){
    ring(b,0,y,0,r,g,metal,'BRASS',54).rotation.x=PI/2;
  }
  for(let i=0;i<30;i++){
    const a=i*PI/15;
    for(let j=0;j<2;j++)ball(b,.308*sin(a),-.63-j*.047,.308*cos(a),.014,.015,.015,metal,'BRASS',6);
  }
  const stamp=group(b,0,-.458,.294);
  ring(stamp,0,0,0,.115,.01,metal,"BRASS",36);
  for(let i=0;i<8;i++){
    const m=group(stamp);m.rotation.z=i*PI/4;
    ball(m,0,.056,0,.019,.041,.018,metal,"BRASS",10);
  }
  ball(stamp,0,0,.014,.026,.026,.014,metal,"BRASS",10);
  const pull=group(hinge,0,-.53,0);
  line(pull,[[0,0,0],[0,-.29,0],[0,-.456,0]],.018,0xd43221,'SILK');
  ball(pull,0,-.278,0,.072,.075,.064,metal,'BRASS');
  for(let i=0;i<14;i++){
    const a=i*PI/7;
    line(pull,[[0,-.394,0],[.029*sin(a),-.47,.029*cos(a)],[.069*sin(a),-.614+.021*cos(i),.069*cos(a)]],.011,0xee3621,'SILK',6,4);
  }
  post(pull,0,-.43,0,.049,.052,.034,metal,"BRASS");
  box(frame,0,.296,.12,1.05,.398,.134,mulberry,"LACQUER");
  for(const y of [.084,.505]){
    box(frame,0,y,.127,1.2,.062,.203,0x351323,"LACQUER");
    box(frame,0,y,.238,1.19,.012,.016,metal,"BRASS");
  }
  bake(frame);bake(b);bake(pull);
  const tablet=group(altar,0,.297,.21);
  tablet.rotation.x=-.18;
  const ink=s.texture(640,240,()=>{});
  ink.anisotropy=4;
  mesh(tablet,new T.PlaneGeometry(1.044,.396),new T.MeshBasicMaterial({map:ink}));
  let mark='';
  const face=order.querySelector('strong');
  function updateInk(){
    const num=order.dataset.tablet||'Round '+face.textContent;
    const over=order.matches(':hover,:focus-visible');
    if(mark===num+over)return;
    mark=num+over;
    const c=ink.image.getContext('2d');
    const grad=c.createLinearGradient(0,0,540,220);
    grad.addColorStop(0,'#44171d');grad.addColorStop(.43,over?'#a24126':'#772a1d');grad.addColorStop(1,'#301521');
    c.fillStyle=grad;c.fillRect(0,0,640,240);
    for(let i=0;i<157;i++){
      c.strokeStyle=i%2?'#10092019':'#ffb45711'; c.lineWidth=2;
      c.beginPath();c.moveTo(0,i*1.6);c.bezierCurveTo(270,i*1.6+7*sin(i),300,i*1.6-4,640,i*1.6);c.stroke();
    }
    c.fillStyle=c.strokeStyle=over?'#fff5bc':'#ffdc93';
    c.lineWidth=5;c.strokeRect(12,12,616,216);
    c.lineWidth=2;c.strokeRect(22,22,596,196);
    c.textAlign='center';c.textBaseline='middle';
    c.font='bold 101px Georgia, serif';c.fillText(num,320,127,515);
    for(const x of [49,591]){c.beginPath();c.arc(x,120,9,0,PI*2);c.fill()}
    ink.needsUpdate=true;
  }
  const light=glow(hinge,0,-.537,.334,1.37,1.15,0xff9735,.19);
  const halo=glow(altar,0,.63,.1,2.17,1.96,0xff9721,.12);
  const p=V();
  function place(node,obj,y,z,w,h){
    p.set(0,y,z).applyMatrix4(obj.matrixWorld);
    const unit=view.innerHeight*.5*s.camera.projectionMatrix.elements[5]/-p.applyMatrix4(s.camera.matrixWorldInverse).z;
    p.applyMatrix4(s.camera.projectionMatrix);
    node.style.transform='translate3d('+((p.x+1)*.5*view.innerWidth)+'px,'+((1-p.y)*.5*view.innerHeight)+'px,0) translate(-50%,-50%)';
    node.style.width=Math.max(38,w*unit)+'px';
    node.style.height=Math.max(31,h*unit)+'px';
  }
  let struck=-20;
  doc.addEventListener('strike',()=>{struck=s.clock.value});
  return (t,wall)=>{
    updateInk();
    tablet.visible=wall<.48;
    const age=reduceMotion.matches?100:t-struck;
    const ring=exp(-1.59*age);
    hinge.rotation.z=.021*sin(t*1.74)+.061*s.gust.value+.55*ring*sin(9.7*age);
    pull.rotation.z=-.077*cos(t*2.06)+.21*s.gust.value-.94*ring*sin(11.7*age);
    hinge.rotation.x=.171*ring*sin(age*8.51);
    altar.position.y=.103;
    altar.updateWorldMatrix(true,true);
    if(end){
      place(end,hinge,-.583,.081,1.125,1.035);
      place(order,tablet,0,0,1.174,.501);
    }
    light.material.opacity=(end?.matches(':hover,:focus-visible')?.45:.089)+ring*.6;
    halo.material.opacity=.085+.021*sin(3.6*t)+ring*.59;
  };
}

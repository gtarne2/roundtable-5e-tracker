"use strict";
function moonValley(s) {
  const {T,V,scene,group,ball,box,post,ring,mesh,grid,line,solid,glow,blend,bake,rand,random,texture,clock}=s;
  const {sin,cos,PI}=Math;
  const sky=new T.ShaderMaterial({uniforms:{time:clock,cover:s.cover,meteor:s.meteor},side:T.BackSide,depthWrite:false,
    vertexShader:`varying vec3 p;
      void main(){p=position;gl_Position=projectionMatrix*viewMatrix*vec4(cameraPosition+position,1.);}`,
    fragmentShader:`varying vec3 p;uniform float time,cover;uniform vec2 meteor;
    float hash(vec2 x){
      vec3 a=fract(x.xyx*vec3(.113,.142,.177));a+=dot(a,a.yzx+19.19);return fract((a.x+a.y)*a.z);
    }
    float noise(vec2 v){
      vec2 i=floor(v), f=fract(v);f=f*f*(3.-2.*f);
      return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
    }
    void main(){
      vec3 ray=normalize(p);
      vec2 uv=ray.xy/(-ray.z);
      vec2 wind=uv*vec2(5.,22.)-vec2(time*.027,0.);
      float waves=noise(wind)+noise(wind*2.65)*.42+noise(wind*5.6)*.18+noise(wind*13.)*.088;
      vec3 c=mix(vec3(.045,.04,.18),vec3(.17,.31,.56),smoothstep(.23,.014,uv.y));
      c=mix(c,vec3(.89,.375,.39),smoothstep(.07,-.135,uv.y)*.95);
      c+=vec3(.27,.12,.235)*waves*waves*.39;
      c+=vec3(.15,.29,.44)*smoothstep(.58,1.45,waves)*smoothstep(.08,.22,uv.y);
      vec2 cell=uv*129.;
      float star=hash(floor(cell));
      if(star>.901){
        float point=length(fract(cell)-.5);
        c+=vec3(.98,.89,.69)*smoothstep(.148,.0,point)*(.77+.46*sin(1222.*star+time*1.61));
      }
      vec2 m=uv-vec2(-.181,.011);
      float d=length(m);
      c+=vec3(.82,.35,.125)*exp(-9.2*d);
      c+=vec3(1.,.58,.26)*.65*exp(-90.*abs(d-.085));
      vec2 lunar=m/.085;
      vec2 stone=lunar/(1.+sqrt(max(0.,1.-dot(lunar,lunar))));
      stone+=.074*vec2(noise(stone*7.),noise(stone*11.));
      float maria=.56*noise(stone*5.+.7)+.27*noise(stone*13.)+.13*noise(stone*32.)+.065*noise(stone*78.);
      vec3 disc=mix(vec3(1.16,1.08,.838),vec3(.91,.516,.39),smoothstep(.39,.82,maria));
      disc+=vec3(.09,.135,.095)*(1.-smoothstep(.55,1.,length(lunar)));
      c=mix(c,disc,1.-smoothstep(.084,.085,d));
      vec2 veil=vec2(uv.x*11.-time*.038,uv.y*67.+waves*1.14);
      float cirrus=.63*noise(veil)+.24*noise(veil*2.8)+.13*noise(veil*7.4);
      c=mix(c,vec3(.72,.389,.483)+vec3(.36,.33,.24)*exp(-7.*d),.36*smoothstep(.52,.79,cirrus));
      float ring=1.-smoothstep(.00019,.00062,min(abs(d-.097),abs(d-.101)));
      c+=vec3(.75,.49,.23)*ring;
      c+=vec3(1.,.76,.46)*exp(-260.*length(m-vec2(-.101,0.)));
      // The silver front of the cloud and its shadow arrive together.
      float bank=smoothstep(.21,.67,cirrus*.66+.29*waves+.13*cover);
      vec3 mist=mix(vec3(.16,.17,.39),vec3(.65,.54,.68),.58*bank+.28*exp(-6.*d));
      c=mix(c,mist,cover*(.21+.57*bank));
      if(meteor.x>=0.){
        float u=meteor.x;
        vec2 velocity=vec2(-.191,-.064);
        vec2 rel=uv-vec2(.069+.052*meteor.y,.135-.012*meteor.y)-velocity*u;
        float tail=clamp(-dot(rel,velocity)/dot(velocity,velocity),0.,.42);
        float dist=length(rel+velocity*tail);
        float flash=smoothstep(0.,.18,u)*(1.-smoothstep(.52,1.,u));
        c+=vec3(.81,.96,1.)*flash*((1.-smoothstep(.0,.0012,dist))*exp(-8.*tail)
          +1.41*exp(-326.*length(rel))+.26*exp(-320.*dist-8.*tail));
      }
      gl_FragColor=vec4(c,1.);
    }`});
  const heavens=mesh(scene,new T.SphereGeometry(95,32,20),sky);
  heavens.frustumCulled=false;heavens.renderOrder=-5;
  heavens.layers.set(1);
  // Curved ridges keep the entire lake enclosed during a camera orbit.
  // Open a saddle on the bearing of the moon, then stagger the nearer spurs.
  const cliffs=group(scene);
  for(let l=0;l<4;l++){
    const count=234,r=68-l*11;
    const ridge=Array.from({length:count+1},(_,i)=>{
      const a=3.84*(i/count-.5),phase=l*3.759;
      const folds=.56*sin(16*a+phase)+.32*cos(31*a-phase)+.16*sin(65*a+phase);
      const notch=s.ease(.018,.30,Math.abs(a+.181+.046*sin(phase)));
      const crest=Math.pow(.5+.5*cos(a*8.7+phase),1.74);
      return 1.15+r*(.004+.017*l*.15+(.045+.093*crest+.05*folds+.02*rand())*(.15+.85*notch)*(1-l*.167));
    });
    mesh(cliffs,grid(count,6,(u,v)=>{
      const a=(u-.5)*3.84;
      const spur=.033*sin(28*a+v*2.6+l)+.023*cos(53*a+v*4)+.013*rand();
      const d=r*(.84+.16*v+spur);
      return [d*sin(a),v*(ridge[Math.round(u*count)]+.34)-.34,4-d*cos(a)];
    },(u,v)=>blend(0x847fb6,l>1?0x131937:0x322653,v*(.65+l*.093)+.1*rand())),"RIDGE");
  }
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
    const boulder=solid(p,geo,(a,b,f)=>blend(c,0x327068,Math.min(1,Math.max(0,b/h*.93))),"RIVERSTONE",x,y,z);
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
  bake(land);bake(cliffs);
  const garden=shrineGarden(s,rock);
  return garden;
}

function shrineGarden(s,rock){
  const {scene,T,V,mesh,grid,line,group,solid,bake,glow,post,ring,box,ball,rand,random,blend,clock}=s;
  const {sin,cos,PI,pow,sqrt}=Math,tau=2*PI;
  const forest=cedarForest(s);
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
  // The cross-beam, curved tiled roof and twisted rice-straw rope are
  // independent pieces so the hanging paper can swing from actual knots.
  const gate=group(timber,-3.96,0,-5.85);
  gate.rotation.y=.165;
  for(let a of [-1,1]){
    const column=group(gate,a*1.108,0,0);column.rotation.z=.048*a;
    post(column,0,1.603,0,.115,.16,3.36,red,"LACQUER",28);
    // Flared bronze shoes and turned collars on each timber.
    for(const y of [.067,.125,.484,.545,2.524,2.62,3.065]){
      const r=y<1?.195:.144;
      post(column,0,y,0,r,r+.013,.018,gold,"METAL",24);
    }
    for(let i=0;i<12;i++){
      const theta=i*tau/12;
      ball(column,.192*sin(theta),.42,.192*cos(theta),.016,.021,.016,gold,"METAL",6);
    }
    for(const [y,h,r,c] of [[.269,.61,.192,black],[.596,.03,.198,gold],[2.58,.051,.129,gold],[3.11,.097,.181,black],[3.22,.102,.214,gold]]){
      post(column,0,y,0,r,r,h,c,c===gold?"METAL":"SILK");
    }
    torch(gate,a*1.49,2.331,0,.471,true);
  }
  box(gate,0,2.73,0,3.282,.169,.154,red,"LACQUER");
  box(gate,0,3.142,0,3.69,.167,.26,red,"LACQUER");
  for(const d of [-1,1]){
    for(const [span,y,h,z] of [[1.61,2.73,.19,.171],[1.79,3.142,.184,.281]]){
      box(gate,d*span,y,0,.098,h,z,black,"SILK");
      box(gate,d*(span-.061),y,0,.025,h,z,gold,"METAL");
      ball(gate,d*span,y,z*.5,.029,.029,.012,gold,"METAL",8);
    }
    line(gate,[[.965*d,2.84,0],[1.196*d,2.96,0],[1.28*d,3.081,0]],.054,lacquer,"LACQUER");
    box(gate,.969*d,2.742,.117,.163,.173,.061,black,"SILK");
    ring(gate,.969*d,2.742,.152,.054,.009,gold,"METAL",12);
    for(let j=0;j<3;j++){
      const x=d*(1.837+.068*j);
      box(gate,x,3.457+.021*j,0,.043,.14,.49,j===1?black:gold,"METAL").rotation.z=d*.246;
    }
  }
  for(const [y,h,d,c] of [[3.27,.096,.45,0x1e132a],[3.351,.07,.49,lacquer],[3.399,.023,.51,gold]]){
    mesh(gate,grid(40,4,(u,v)=>{
      const bend=pow(Math.abs(u*2-1),3);
      return [(u-.5)*4.16,y+bend*.25+(v>=.5&&v<=.75?h:0),(v>=.25&&v<=.5?d:-d)*.5];
    },c),c===gold?"METAL":"SILK");
  }
  for(let a of [-1,1]){
    box(gate,0,2.965,.114*a,.347,.571,.13,gold,"METAL");
    box(gate,0,2.965,.135*a,.296,.526,.141,black);
  }
  ring(gate,0,2.969,.216,.091,.013,gold);
  box(gate,0,2.969,.221,.078,.078,.025,flame,"PAINT").rotation.z=.785;
  const rope=(u)=>[u,2.371+.233*u*u,.108];
  for(let strand=0;strand<3;strand++){
    const points=Array.from({length:145},(_,i)=>{
      const [x,y,z]=rope(-1+i/72),a=tau*(i/8+strand/3);
      return [x,y+.021*cos(a),z+.021*sin(a)];
    });
    line(gate,points,.023,[0xb16c37,0xffcb78,0xe7a456][strand],"SILK",180,6);
  }
  for(let i=-1;i<=1;i++){
    const [x,y,z]=rope(.78*i);
    for(let k=-3;k<=3;k++){
      line(gate,[[x+.006*k,y,z],[x+.009*k,y-.102,z+.024],[x+.014*k,y-.18-.017*cos(k),z+.032]],
        .006,0xf9b952,"SILK",6,4);
    }
  }
  for(let i=-2;i<=2;i++){
    const [x,y,z]=rope(i*.329);
    const paper=group(scene);
    gate.updateWorldMatrix(true,false);paper.position.copy(gate.localToWorld(V(x,y,z)));
    for(let j=0;j<4;j++)box(paper,j%2*.032,-.055-.071*j,0,.053,.12,.009,0xffe8c5,"PAINT").rotation.z=j%2?.636:-.342;
    ribbons.push(paper);
  }
  // Bridge and a pair of distant, inhabited towers.
  const bridge=group(timber,-8.19,0,-11.22);bridge.rotation.y=.16;
  const arch=x=>.43+1.02*(1-x*x/29);
  for(let i=0;i<37;i++){
    const x=(i-18)*.287;
    box(bridge,x,arch(x),0,.282,.175,1.32,i%3?0x6b2931:0x502035,"LACQUER").rotation.z=-.069*x;
    if(i%3){
      post(bridge,x,arch(x)+.261,.544,.018,.024,.391,red,"LACQUER",8);
      continue;
    }
    box(bridge,x,arch(x)-.178,0,.21,.198,1.604,0x591c2c,"LACQUER");
    box(bridge,x,arch(x)-.178,.804,.161,.119,.033,gold,"METAL");
    for(const d of [-1,1]){
      line(bridge,[[x,arch(x)-.55,.34],[x+.196*d,arch(x)-.312,.416],
        [x+.412*d,arch(x+.412*d)-.151,.473]],.052,0x602333,"LACQUER",5,5);
    }
    for(let a of [-1,1]){
      post(bridge,x,arch(x)+.289,.54*a,.047,.057,.731,red,"SILK",6);
      ball(bridge,x,arch(x)+.667,.54*a,.072,.079,.072,gold,"METAL",6);
    }
    if(i%6===0)torch(bridge,x,arch(x)+.949,.48,.425);
    box(bridge,x,arch(x)*.38,0,.163,arch(x),.81,0x211529);
  }
  for(const [w,off,z,c] of [[.149,-.17,.4,lacquer],[.04,.529,.55,red],[.016,.583,.56,gold],[.032,.248,.56,red]]){
    line(bridge,Array.from({length:15},(_,i)=>{const x=(i-7)*.748;return[x,arch(x)+off,z]}),w,c,"SILK",31);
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
  for(const [x,y,z,n,r] of [[-11.7,1.55,-20,4,.8],[-6.5,.46,-28,3,.57],[-.16,1.62,-18.3,3,.31],[14.7,1.61,-25,5,1.26]]){
    rock(timber,x,-.3,z,4.64,(y+.3)/.69,3.56,0x162344);tower(x,y,z,n,r);
  }
  for(let k=0;k<35;k++){
    const x=-15+k*.96;
    if(x>-5&&x<.61)continue;
    const z=random(-18,-11),h=random(.46,1.27);
    rock(timber,x,-.19,z,random(.9,2.64),h*1.4,1.4,0x0f2130);
    for(let j=0;j<3;j++){
      const height=random(.42,2.44);
      forest.tree(x+(j-1)*.53,h-.58,z+.3*cos(j*4+x),height*1.39);
    }
  }
  for(const a of [-1,1]){
    for(let j=0;j<5;j++)torch(timber,-3.96+a*(1.18+.106*j),.86,-7.8-j*1.468,.403);
  }
  for(let i=0;i<16;i++)rock(timber,-7.9+random(-1.32,1.45),0,random(-2.1,2.32),random(.297,1.09),random(.418,1.159),.722,0x121832);
  // Small drifting offerings extend into the pass beyond the player lanterns.
  for(let i=0;i<42;i++){
    const x=random(-9,8),z=random(-15,-1.83);
    if(x>-.35&&z>-5)continue;
    const boat=group(scene,x,.047,z);const size=random(.077,.192);
    post(boat,0,0,0,size*.71,size*.61,.053,0x341329,"SILK",12);
    ball(boat,0,size*.66,0,size*.53,size*.626,size*.53,flame,"SHRINE_LAMP",12);
    post(boat,0,size*1.251,0,size*.25,size*.29,.021,0xab3625,"SILK",8);
    glow(boat,0,size*.64,size*.48,1.16,.94,0xff811d,.74);
    lanterns.push({boat,x,z});
  }
  bake(timber);
  const plants=groveTrees(s,torch);
  const fall=mapleWind(s);
  moonGorge(s,rock,forest);
  forest.finish();
  const cranes=moonCranes(s);
  cascadeMist(s);
  bankFlowers(s);
  mossBank(s);
  return (t,dt)=>{
    lanterns.forEach(({boat,x,z},i)=>{
      boat.position.set(x+.371*sin(t*.518+i),.046+.035*cos(t*2.21+i),z+.3*sin(t*.582+i*.51));
      boat.rotation.set(.058*cos(i+t),t*.215+i,.126*sin(i-t*1.46));
    });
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
  function branch(pt,dir,r,depth){
    const step=dir.clone().multiplyScalar(.59),bend=V(random(-.25,.25),random(-.119,.419),random(-.21,.21));
    const mid=pt.clone().add(step).add(bend);
    const end=pt.clone().add(dir);
    line(wood,[pt.toArray(),mid.toArray(),end.toArray()],u=>r*(1-u*.66),bark,"BARK",12,9);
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
  for(const [x,y,z,flip] of [[-7.99,0,.43,1],[8.6,0,-1,-1],[-10.46,0,-8.21,1]]){
    line(wood,[[x,y,z],[x+.54*flip,1.6,z],[x-.04,3.37,z-.41],[x+flip*.97,4.24,z-.51]],t=>.54-.33*t,bark,"BARK",22,14);
    for(let j=0;j<5;j++){
      const foot=x+flip*(.88+.35*j),f=z+.83*cos(j*2.2);
      line(wood,[[x,.86+.09*j,z],[x+flip*.45,.48,f],[foot,.216,f+.26*sin(j)],
        [foot+.28*flip,-.019,f+.39*sin(j)]],u=>.21*(1-u)+.016,bark,"BARK",17,9);
      if(j%2===0){
        for(let n=0;n<4;n++){
          const a=n/4;
          ball(wood,foot+flip*.28*a,.258*(1-a),f+(.26+.13*a)*sin(j),
            .17,.071,.104,0x334e40,"MOSS",7);
        }
      }
    }
    for(let j=0;j<5;j++)branch(V(x+flip*(j<2?.16:.873),j<2?2.6:4,z-.42),
      V(flip*(j%2?2.32:-1.26),.68+.37*j,1.427-j*.617),.193,2);
  }
  branch(V(-6.55,4.18,3.1),V(2.84,.135,-.827),.288,2);
  branch(V(8.59,4.02,2.06),V(-3.95,.22,.93),.255,2);
  for(let i=0;i<9;i++)tuft(V(-5.72+i*.357,4.68+.47*sin(i*.47),3.13),.613);
  torch(wood,-5.28,3.37,1.511,.72,true);
  torch(wood,-5.98,3.084,1.472,.524,true);
  torch(wood,-6.7,2.91,1.031,.61,true);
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
  for(let i=0;i<396;i++){
    pos.push(random(-11,11),random(.17,6.58),random(-14,5));
    params.push(random(0,43),random(.05,.185),rand());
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
  }),65);
  leaves.layers.set(1);leaves.frustumCulled=false;scene.add(leaves);
  const tile=new T.Object3D(),color=new T.Color(),falling=[];
  for(let i=0;i<65;i++){
    leaves.setColorAt(i,color.setRGB(random(.84,1.25),random(.043,.35),.054));
    falling.push({size:random(.055,.153),x:random(-11,9),z:random(-8,6.32),speed:random(.048,.093),theta:random(0,2*PI)});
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

// The pass behind the gate. Three staggered ledges keep the stream in
// silhouette even from the oblique viewpoints in wallpaper mode.
function moonGorge(s,rock,forest){
  const {scene,group,ball,line,mesh,grid,post,bake,random,rand,blend}=s;
  const bank=group(scene);
  function pine(x,y,z,height,lean){
    const tree=group(bank,x,y,z);
    tree.scale.setScalar(height);
    const trunk=t=>[lean*(t+.28*Math.sin(6*t)),t,.1*Math.sin(5*t)];
    line(tree,[0,.38,.61,1].map(trunk),u=>.038*(1-u)+.009,0x170f2a,"PAINT",8,5);
    for(let j=0;j<8;j++){
      const p=trunk(.32+j*.084),q=trunk(.49+j*.073);
      const dx=(j%2?1:-1)*(.36-.041*j);
      q[0]+=dx;q[2]+=.11*Math.cos(j*4);
      line(tree,[p,[q[0]-.32*dx,p[1]+.028,q[2]],q],u=>.018-.015*u,0x22183a,"PAINT",5,4);
      for(let k=0;k<4;k++){
        const a=q[0]+.08*(k-2),b=q[1]+.044*Math.cos(2*k);
        ball(tree,a,b,q[2],.156-.006*j,.072,.129,0x111d34,"PAINT",6);
        ball(tree,a,b+.04,q[2],.115,.056,.13,blend(0x254364,0x366d73,rand()),"PAINT",6);
      }
    }
  }
  for(const [x,z,h,w] of [[-2.2,-15,1.47,1.13],[-1.46,-15.1,1.39,.65],[-.4,-15,1.5,.85],
    [-.13,-13.7,1.13,.82],[.95,-12.67,.73,1.45],[-2.73,-13.9,.86,.66],[-2.46,-12.9,.36,.72]]){
    rock(bank,x,-.16,z,w,(h+.16)/.69,.72,0x151a33);
    for(let i=0;i<8;i++){
      const a=x+random(-w,w),r=random(.04,.29);
      rock(bank,a,.026,z+.7,r*1.32,r*1.55,r,0x1e2840);
      ball(bank,a,h+.04,z,.31,.133,.33,0x1f364d,"PAINT",7);
    }
  }
  pine(-2.12,1.45,-15.18,1.24,-.31);
  pine(-2.87,.78,-13.77,.83,-.34);
  pine(-.09,1.03,-13.44,.68,.21);
  const flow=s.material("CASCADE");
  for(const [x,y,z,w,h] of [[-1.27,1.62,-14.35,.49,1.03],[-.866,1.605,-14.31,.195,1.012],
    [-1.86,.72,-13.5,.16,.735],[-1.446,.8,-13.31,.45,.82],[-1.13,.828,-13.26,.26,.84]]){
    mesh(bank,grid(16,24,(u,v)=>{
      const t=1-v;
      const lip=.04*Math.sin(x*19+u*5)+.024*Math.sin(u*17);
      return [x+(u-.5)*w*(1.14+.45*t*t)-.124*t+lip*t,
        y-h*t*t+lip*.62,z+(.67+.082*Math.sin(10*x+u*6))*t+.038*Math.sin(u*19)];
    },(u,v)=>blend(0x4379a5,0xb4dfe2,.3*v+.52*rand())),flow);
    for(let i=0;i<6;i++){
      ball(bank,x+random(-w*.65,w*.65)-.12,y-h,z+.55+random(-.1,.15),w*.41,random(.03,.114),.14,0x8cbed0,"PAINT",6);
    }
  }
  rock(bank,-1.36,-.155,-13.85,1.05,1.25,.65,0x16213a);
  for(let j=0;j<12;j++){
    const x=-2.98+.247*j,y=.52+Math.sin(.36*j)*.25;
    const z=-18.93+.166*j;
    post(bank,x,.905+y,z,.021,.028,.94,0x321933);
    ball(bank,x,1.36+y,z,.036,.054,.036,0xffb045,"PAINT",6);
  }
  // Dark cedars stepping up the ravine leave a slit of moonlit water.
  for(let i=0;i<40;i++){
    const x=random(-4.6,1.14),h=random(.34,1.43)*(.45+Math.min(1,Math.abs(x+1.35)*.44));
    if(x>-.79&&x<.6)continue;
    const z=random(-23,-20.7);
    forest.tree(x,1.28,z,h*1.44,(rand()+rand()+rand()+rand())*.25);
  }
  for(let j=0;j<35;j++){
    const x=-1.55+random(-.58,.68),y=random(.017,.086);
    ball(bank,x,y,-12.647+random(-.224,.161),random(.053,.149),y,.097,blend(0x47739a,0xb1d4e3,rand()),"PAINT",7);
  }
  s.glow(scene,-1.525,.125,-12.44,2.57,1.22,0x88c2ff,.29);
  bake(bank);
}


// Low clumps of bellflowers rooted in the soil, with a few fallen petals
// at the water's edge. Leave the reach of the guardian's paws clear.
function bankFlowers(s){
  const {scene,group,line,ball,grid,mesh,blend,bake,random,rand}=s;
  const {cos,sin,PI}=Math;
  const bank=group(scene);
  function flowers(x,y,z,r){
    const h=r*random(.92,2.16);
    const p=group(bank,x,y,z);
    for(let k=0;k<7;k++){
      const angle=k*2.4,extent=random(.83,2.03)*r;
      const c=blend(0x135461,0x60a880,rand());
      mesh(p,grid(2,5,(u,v)=>{
        const blade=(u-.5)*sin(PI*v)*r*.51;
        return [cos(angle)*extent*v-sin(angle)*blade,
          r*(.88*sin(v*2.46)+.32*v)-.52*Math.abs(blade),sin(angle)*extent*v+cos(angle)*blade];
      },(u,v)=>blend(c,0xf6cf65,.42*v**4+.09*(u===.5))),"SILK");
    }
    line(p,[[0,0,0],[0,h*.51,r*.23],[r*.3,h,r*.06]],r*.054,0x7b973f,"SILK",5,3);
    const base=rand()<.73?0xffd88e:0xfd876f;
    for(let k=0;k<6;k++){
      const a=k*PI/3;
      const petal=ball(p,(.3+.275*sin(a))*r,h+.276*r*cos(a),.1*r,.157*r,.31*r,.146*r,
        (x,y)=>blend(base,0xfff2ca,.53*(y+1)),"PAINT",7);
      petal.rotation.z=-a;
    }
    ball(p,.3*r,h,.243*r,.14*r,.14*r,.114*r,0xfaa532,"PAINT",7);
  }
  for(const [x,z] of [[.48,1.37],[.825,1.614],[2.173,1.96],[3.238,1.83],[4.37,1.43]]){
    for(let i=0;i<6;i++){
      const a=x+random(-.173,.166),b=z+random(-.18,.14),r=random(.039,.12);
      flowers(a,.242,b,r);
      ball(bank,a,.243,b,r*1.73,r*.64,r*1.61,0x255d63,"STONE",8);
    }
  }
  for(let j=0;j<79;j++){
    const x=random(.79,3.66),z=2.1-.181*(x-2.2)**2+random(-.16,.077);
    const r=random(.012,.058);
    const y=.325-.41*Math.pow(Math.hypot((x-2.22)/1.962,(z-1.09)/1.224),12);
    ball(bank,x,y,z,r*1.65,r*.47,r*.89,j%6?0x2e6661:0xb34728,"STONE",6);
  }
  bake(bank);
}

// Each cedar is a stack of uneven, folded sprays. The entire stand shares
// one mesh and a private seed so it never changes the garden's placement.
function cedarForest(s){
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
    const layers=h>2?9:6;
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
      const top=at(Math.min(1.013,t+.226),0,0,blend(shade,light,.35+.48*v),0);
      const count=h>2?10:7;
      for(let k=0;k<count;k++){
        const a=phi+j*2.23+k*2*PI/count;
        const d=span*(.69+rand()*.42);
        const drop=t-(.012+rand()*.086)*(1-.53*v);
        const edge=blend(shade,light,(.09+.39*v+.32*rand())*(.72-.27*sin(a)));
        const branch=at(drop,d*sin(a),d*cos(a),edge,1);
        const under=at(t+.038,.61*d*sin(a+.31),.61*d*cos(a+.31),shade,.3);
        const prev=k===0?top+2*count:branch-1;
        indices.push(top,prev,branch,top,branch,under);
      }
    }
  }
  function finish(){
    const shore=group(scene);
    const coast=a=>26.4+2.1*cos(a*5)+1.39*sin(a*11);
    const banks=a=>.86+.49*cos(14*a)+.4*sin(7*a)+.11*sin(38*a);
    mesh(shore,grid(240,9,(u,v)=>{
      const a=3.86*(u-.5),d=coast(a)+v*6;
      return [sin(a)*d,-.21+(banks(a)+.41*rand())*s.ease(0,.35,v)+1.26*v,4-d*cos(a)];
    },(u,v)=>blend(0x12162e,0x264546,.21+v*.42+.33*rand())),"RIVERSTONE");
    for(let i=0;i<290;i++){
      const a=3.81*((i+rand())/290-.5),d=coast(a)+1.25+rand()*3.9;
      const size=s.ease(.31,1.03,Math.abs(a));
      const h=(.6+2.2*rand()**2)*(.44+size+.18*sin(a*17));
      tree(d*sin(a),banks(a)-.39,d*-cos(a)+4,h);
    }
    // A chain of small islands breaks up the open water at each end.
    for(const side of [-1,1])for(let i=0;i<9;i++){
      const x=side*(12.9+rand()*5),z=1.3-i*1.67,h=.37+rand()*1.14;
      mesh(shore,grid(23,6,(u,v)=>{
        const a=2*PI*u,r=(1-v**3)*(1+.07*sin(a*5)+.064*cos(a*7+z));
        return [x+r*2.3*sin(a),-.26+h*v*(1+.14*cos(a*3)*r),z+r*1.92*cos(a)];
      },(u,v)=>blend(0x131730,0x25444d,v*.85+.13*rand())),"RIVERSTONE");
      for(let j=0;j<5;j++)tree(x+rand()*2-1,h*.65-.36,z+rand()-.5,.86+rand()*2.56);
    }
    const g=new T.BufferGeometry();
    for(const [key,data,n] of [["position",positions,3],["tint",colors,3],["uv",uv,2]])
      g.setAttribute(key,new T.Float32BufferAttribute(data,n));
    g.setIndex(indices);g.computeVertexNormals();
    mesh(scene,g,"CEDAR").layers.set(1);
    bake(shore);shore.traverse(node=>node.layers.set(1));
  }
  return {tree,finish};
}

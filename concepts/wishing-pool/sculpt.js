"use strict";

// Local space runs from the nape towards the nose (+Z). Build the coat
// once in bind pose. An independent seed keeps the forest layout stable.
function foxSculpt(s){
  const {T,V,mesh,grid,blend,ease,texture,line,ball,group,bake}=s;
  const {PI,sin,cos,sqrt,exp,pow,max,min,abs}=Math, tau=PI*2;
  let seed=1229;
  const chance=()=>((seed=Math.imul(16807,seed)>>>0)/4294967296);
  const jitter=()=>chance()-.5;
  const pearl=0xfffaf2;
  const bell=(x,y=0)=>exp(-x*x-y*y);

  // The atlas is laid out in face coordinates so fine dye strokes cross
  // the brow and cheek, with no decal planes or floating painted parts.
  function faceAtlas(){
    return texture(1280,1024,(ctx,w,h)=>{
      ctx.fillStyle="#fffdf8";ctx.fillRect(0,0,w,h);
      ctx.translate(w*.5,h*.5);ctx.scale(w/2.5,-h/2);
      function wash(x,y,rx,ry,color){
        ctx.save();ctx.translate(x,y);ctx.scale(rx,ry);
        const grad=ctx.createRadialGradient(0,0,0,0,0,1);
        grad.addColorStop(0,color);grad.addColorStop(1,color.slice(0,7)+"00");
        ctx.fillStyle=grad;ctx.fillRect(-1,-1,2,2);ctx.restore();
      }
      function brush(color,d){
        ctx.fillStyle=color;ctx.fill(new Path2D(d));
      }
      for(const side of [-1,1]){
        ctx.save();ctx.scale(side,1);
        wash(.84,.59,.49,.77,"#f6abc237");
        wash(.83,-.22,.36,.3,"#fb857554");
        wash(.47,.045,.394,.295,"#bc565779");
        wash(.54,.069,.32,.207,"#8e365972");
        wash(.46,-.182,.295,.107,"#fffdfbeb");
        wash(.17,-.36,.185,.32,"#ffc69a8d");
        wash(.21,-.54,.253,.145,"#fffefeef");
        wash(.16,-.716,.321,.082,"#9155796b");
        brush("#b8273b","M.239 .234 C.35 .374 .471 .32 .6 .394 Q.55 .323 .49 .306 C.613 .316 .671 .368 .729 .396 C.591 .212 .401 .323 .239 .234");
        brush("#ffa24e","M.34 .359 Q.457 .429 .521 .421 Q.428 .411 .34 .359");
        brush("#ad1634","M.334 -.238 C.59 -.33 .778 -.121 1.046 -.093 C.863 -.147 .824 -.319 .593 -.336 Q.653 -.335 .704 -.357 C.549 -.352 .427 -.344 .334 -.238");
        brush("#df3627","M.39 -.27 Q.497 -.357 .706 -.274 Q.811 -.183 .936 -.15 C.746 -.15 .589 -.342 .39 -.27");
        brush("#bf2332","M.567 -.378 C.784 -.375 .826 -.241 .981 -.272 Q.862 -.288 .775 -.38 L.815 -.37 Q.68 -.433 .567 -.378");
        brush("#e89335","M.41 -.33 C.546 -.383 .501 -.459 .79 -.445 Q.67 -.431 .614 -.458 Q.51 -.442 .41 -.33");
        brush("#ffb546","M.689 .14 Q.713 .24 .773 .246 Q.758 .192 .689 .14");
        brush("#b52332","M.068 .218 C.109 .421 .277 .433 .247 .644 Q.317 .489 .199 .387 L.27 .429 Q.187 .364 .068 .218");
        brush("#ef692c","M.128 .552 C.06 .682 .207 .704 .164 .789 Q.262 .71 .128 .552");
        ctx.restore();
      }
      brush("#b41936","M0 .158 C-.032 .288 -.195 .367 -.078 .519 Q.003 .61 0 .679 C.045 .552 .12 .542 .119 .453 C.136 .359 .022 .273 0 .158");
      brush("#ff7b28","M0 .231 Q-.149 .391 0 .542 Q.146 .399 0 .231");
      brush("#ffd264","M0 .255 Q-.083 .39 0 .519 Q.08 .39 0 .255");
      brush("#fff4c2","M0 .348 L-.023 .404 L0 .466 L.023 .404 Z");
      // Lay a directional undercoat, then a sparse layer of guard hairs.
      ctx.lineCap="round";
      for(let i=0;i<18900;i++){
        const side=i%2?-1:1,x=chance()*1.15,y=jitter()*1.9;
        const angle=1.46*bell(x/.36)+.43*y-.24*bell((y+.49)/.16)+jitter()*.56;
        const l=(.021+.116*chance())*(.46+.78*x),dx=l*cos(angle),dy=l*sin(angle);
        const start=i<7900;
        ctx.strokeStyle=start?"#ab646613":i%3?"#fffef42e":"#ffdebc30";
        ctx.lineWidth=start?.002+chance()*.002:.0018;
        ctx.beginPath();ctx.moveTo(side*x,y);
        ctx.quadraticCurveTo(side*(x+dx*.46),y+.31*dy-.009,side*(x+dx),y+dy);
        ctx.stroke();
      }
    });
  }
  const taper=y=>.982*(1+.067*bell((y+.137)/.206)-.38*ease(-.127,-.797,y));
  const width=y=>taper(y)*sqrt(max(.00001,1-(y/.935)**2));
  function skin(x,y){
    const a=abs(x);
    const f=sqrt(max(0,1-(x/width(y))**2));
    const base=.902*sqrt(max(0,1-(y/.935)**2))*f;
    const socket=bell((a-.49)/.272,(y-.012)/.176);
    const brow=bell((a-.392)/.32,(y-.227)/.134);
    const bridge=bell(x/.246,(y+.218)/.429);
    const jowl=bell((a-.14)/.185,(y+.539)/.146);
    const chin=bell(x/.239,(y+.733)/.11);
    const snout=bell(x/(.279+.132*ease(-.15,-.604,y)),(y+.486)/.342);
    return base+ease(0,.59,f)*(.623*snout+.149*bridge+.156*jowl+.158*chin
      -.076*socket+.045*brow+.055*bell((a-.63)/.26,(y+.223)/.18));
  }
  let earFur;
  function mask(face){
    const grain=headCoat(s,face,skin,taper,faceAtlas());
    earFur=s.material("PINNA");
    earFur.uniforms.grain={value:grain};
    s.material("PELT").uniforms.grain={value:grain};
    s.material("PLUME").uniforms.grain={value:grain};
    const whiskers=group(face.parent);
    for(const side of [-1,1]){
      for(let j=0;j<15;j++){
        const x=.146+j%5*.041,y=-.479-Math.floor(j/5)*.041-.024*sin(j);
        ball(face,x*side,y,skin(x,y),.007,.007,.012,0x985d62,"SILK",6);
      }
      for(let j=0;j<4;j++){
        const x=.237+.013*j,y=-.484-.023*j;
        line(whiskers,[[side*x,y,skin(x,y)],[side*.479,y+.043-.014*j,1.408-j*.05],
          [side*.844,y+.094-.059*j,1.319-j*.087],[side*(1.265-j*.066),y+.087-.099*j,.92]],
          u=>.0049*(1-u**1.56),0xffe4d1,"VIBRISSA",18,4);
      }
    }
    bake(whiskers);
    const vibrissa=s.material("VIBRISSA");
    vibrissa.uniforms.tension={value:0};
    const nose=muzzle(face);
    bake(face);
    return p=>{
      // The roots stay put. The muzzle lifts the whiskers during a sniff.
      vibrissa.uniforms.tension.value=.65*p.quiver+.23*p.scent+.54*p.reach+.14*p.breath;
      nose.scale.set(1+.046*p.quiver,1-.051*p.quiver,1+.037*p.quiver);
      nose.position.y=-.429+.009*p.quiver;
    };
  }

  function muzzle(face){
    const ink=0x2b1428;
    for(const sgn of [-1,1]){
      const lip=Array.from({length:14},(_,k)=>{
        const u=k/13,x=sgn*.302*u,y=-.618-.054*sin(PI*u)+.03*u*u;
        return [x,y,skin(x,y)+.006];
      });
      line(face,lip,u=>.009+.004*sin(PI*u)-.008*u**5,ink,"PAINT",20,5);
    }
    line(face,[-.479,-.531,-.577,-.618].map(y=>[0,y,skin(0,y)+.008]),.008,ink,"PAINT",10,5);
    const nose=group(face.parent,0,-.429,1.561);
    mesh(nose,grid(54,27,(u,v)=>{
      const a=(u-.5)*tau,b=(v-.5)*PI;
      return [.151*sin(a)*cos(b)*(1+.426*sin(b)),.094*sin(b)+.014*abs(sin(a))-.012*cos(5*a)*cos(b)**3,
        .106*cos(a)*cos(b)+.035*sin(b)];
    },(u,v)=>blend(0x170f21,0x583346,ease(.43,1,v))),"SILK");
    for(const sign of [-1,1]){
      const nostril=ball(nose,.095*sign,.011,.087,.045,.022,.012,0x170d21,"PAINT",12);
      nostril.rotation.set(.07,.486*sign,.37*sign);
      line(nose,[[sign*.047,.002,.094],[sign*.068,.03,.106],[sign*.109,.038,.084],[sign*.137,.009,.049]],
        t=>.007*sin(PI*t),0x593144,"PAINT",10,4);
    }
    ball(nose,-.032,.048,.113,.029,.007,.005,0xb68a89,"PAINT",8);
    bake(nose);
    return nose;
  }

  function pinna(parent,side){
    const ear=group(parent,side*.598,.462,-.143);
    const shell=(x,y,z)=>{
      const r=.497*(.84+.363*sin(PI*y))*pow(1-y,.798)*(.71+.29*ease(0,.23,y));
      return [side*(r*x+.475*y+.143*sin(PI*y)),1.34*y-.16,
        .066-.216*y+.148*sin(PI*y)+z*sqrt(1-y)];
    };
    // A bowl backed by cartilage, with an inward curl at the helix.
    const lining=(x,y)=>.317*sqrt(max(0,1-x*x))-.29*bell(x/.56)*ease(.066,.31,y);
    mesh(ear,grid(60,40,(u,v)=>{
      const a=(u-.5)*tau,x=sin(a),f=cos(a);
      return shell(x,v,f>0?lining(x,v):.25*f);
    },(u,v)=>{
      const x=abs(sin((u-.5)*tau));
      const rim=blend(pearl,0xd13a25,ease(.788,.989,v)*.62);
      const inside=blend(0x672145,0xff8865,ease(.18,.79,v)*.976+.024*x);
      return blend(rim,inside,ease(.88,.626,x)*ease(.941,.829,v)*ease(.092,.265,v)*ease(.25,.33,.5-abs(u-.5)));
    },side<0),earFur);
    // The fringe grows inside the helix. Narrow overlapping points fan
    // out from the temple and follow the ear when it flicks back.
    function fringe(x,y,bow,lean,h,w,loft){
      const g=grid(3,8,(u,v)=>{
        const t=y+h*v;
        const p=x+lean*v+bow*sin(PI*v)+(u*2-1)*w*(1-v)*(.89+sin(PI*v));
        const ridge=.016*sin(PI*u)*sin(PI*v);
        const height=loft*ease(.05,.9,v)+ridge-.022*(1-v);
        return shell(p,t,lining(p,t)+height);
      },(u,v)=>blend(0xf6e0dc,pearl,ease(.047,.91,v)),side<0);
      const {position,normal,uv}=g.attributes;
      for(let k=0;k<position.count;k++){
        const u=uv.getX(k),v=uv.getY(k);
        const across=.22*x+.186*(u-.5);
        const n=V(side*across,.27-.346*v,1);
        // Blend into the rim's curved surface at the base of each hair.
        const t=y+h*v;
        function sample(a,b){
          return V(...shell(a,b,lining(a,b)));
        }
        const tangent=sample(x+.002,t).sub(sample(x-.002,t));
        const slope=sample(x,t+.002).sub(sample(x,t-.002));
        const base=tangent.cross(slope).normalize().multiplyScalar(side);
        n.lerp(base,.83*ease(.64,.08,v)).normalize();
        normal.setXYZ(k,n.x,n.y,n.z);
        uv.setXY(k,.5+.33*(x+w*(u-.5)),y+h*v);
      }
      mesh(ear,g,earFur);
    }
    for(let i=0;i<32;i++){
      const x=(i+.45)/32*1.52-.78;
      const h=.164+.18*bell((x+.154)/.496)+.127*chance();
      fringe(x,.078+jitter()*.067,-.115,.184,h,i%3?.078:.149,.108+chance()*.082);
    }
    for(const sign of [-1,1])for(let j=0;j<23;j++){
      const t=.119+chance()*.628;
      fringe(sign*(.781+.074*chance()),t,sign*.033,-sign*(.095+.251*chance()),
        (.112+chance()*.168)*(1-.5*t),.024+chance()*.086,.017+.034*chance());
    }
    if(side>0){
      for(const y of [.204,.28]){
        const [x,h,z]=shell(.925,y,.055);
        const hoop=s.ring(ear,x,h,z,.091,.018,0xe48f35);
        hoop.rotation.set(1.26,.071,-.21);
      }
    }
    bake(ear);
    return {ear,side};
  }

  function eye(head,side){
    const eyeMaterial=new T.ShaderMaterial({
      uniforms:{alert:s.alert,cover:s.cover,aperture:{value:1},look:{value:new T.Vector2()},side:{value:side}},side:T.DoubleSide,
      vertexShader:`varying vec2 pt,shine;
        void main(){
          pt=uv;
          vec3 v=normalize(cameraPosition-(modelMatrix*vec4(position,1.)).xyz);
          vec3 ray=normalize(v+vec3(-.61,.65,.35));
          shine=vec2(dot(ray,modelMatrix[0].xyz),dot(ray,modelMatrix[1].xyz));
          gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
        }`,
      fragmentShader:`
        varying vec2 pt,shine; uniform vec2 look;uniform float side,alert,aperture,cover;
        float glow(vec2 q,vec2 centre,vec2 stretch){
          vec2 d=(q-centre)/stretch;
          return exp(-dot(d,d));
        }
        void main(){
          vec2 p=pt-look;
          float r=length(p);
          float a=atan(p.y,p.x);
          float streak=sin(47.*a+6.*r+1.8*cos(a*18.))+sin(89.*a+7.*r)+sin(111.*a-7.*r);
          float fire=(1.-smoothstep(.03,.88,r))*.34+.89*(1.-smoothstep(-.85,.43,p.y));
          vec3 iris=mix(vec3(.33,.045,.076),vec3(1.1,.58,.071),fire);
          iris+=vec3(.31,.49,.18)*glow(p,vec2(.05,-.61),vec2(.65,.26));
          iris+=vec3(.084,.073,.022)*streak*fire*smoothstep(.31,.63,r);
          iris=mix(iris,vec3(.18,.053,.113),smoothstep(.8,.975,r));
          vec3 color=mix(iris,vec3(.325,.13,.19),smoothstep(.95,1.07,r));
          color+=vec3(.22,.135,.091)*smoothstep(.99,1.34,r);
          float pupil=length(p*vec2(2.47/aperture,1.29));
          color=mix(vec3(.053,.028,.112),color,smoothstep(.866,.935,pupil));
          color=mix(color,vec3(.097,.021,.108),smoothstep(.09,.614,pt.y)*.86);
          // Cool reflection from the sky and a broken crescent of moonlight.
          // The amber iris travels under a curved, wet cornea. The moon
          // and reflected paper lights move with the viewer and the skull.
          vec2 glass=pt-.25*look-.54*shine;
          vec2 spec=glass-vec2(-.17-.064*side,.158);
          float arc=glass.y-.19+.28*glass.x*glass.x;
          color+=vec3(.107,.105,.276)*glow(vec2(glass.x,arc),vec2(0.),vec2(.87,.194));
          color+=vec3(.257,.168,.259)*glow(spec,vec2(0.),vec2(.33,.205));
          color+=vec3(1.,.993,.886)*(1.-smoothstep(.102,.161,length(spec)))*(1.-.36*cover);
          color+=vec3(1.,.805,.51)*(1.-smoothstep(.037,.074,length(spec+vec2(.21,.208))));
          color+=vec3(.92,.76,.5)*glow(glass,vec2(.37,-.49),vec2(.079,.088));
          color+=vec3(.84,.62,.25)*glow(p,vec2(.15,-.637),vec2(.163,.048));
          color+=vec3(.22,.107,.016)*(1.-smoothstep(.01,.041,abs(r-.796)))*fire;
          color+=alert*vec3(.45,.26,.07)*fire;
          gl_FragColor=vec4(color,1.);
        }`});
    const steps=40;
    const pieces=[[16,eyeMaterial,0xffffff],[4,"PAINT",0x291329],[3,"PAINT",0x592038],[3,"PAINT",0xba2932]]
      .map(([rows,mat,c])=>{
        const m=mesh(head,grid(steps,rows,()=>[0,0,0],c),mat);
        m.frustumCulled=false;
        return {rows,...m.geometry.attributes};
      });
    return (pose,dt)=>{
      const {gazeX:dx,gazeY:dy}=pose;
      const open=pose.open*(1-.073*pose.scent*(1+side));
      const pupil=eyeMaterial.uniforms.aperture;
      const target=1+.174*s.cover.value+.129*pose.chase+.109*pose.interest+.07*pose.watchWeight;
      pupil.value+=(target-pupil.value)*(pose.calm||dt<=0?1:1-exp(-dt*4.3));
      eyeMaterial.uniforms.look.value.set(.229*dx-.023*side,.041+.17*dy);
      for(let k=0;k<pieces.length;k++){
        const {rows,position,uv}=pieces[k];
        for(let i=0;i<=steps;i++){
          const t=i/steps,u=k===3?.38+t*.92:k===1?t*1.221:t;
          const f=pow(max(0,sin(PI*min(u,1))),.884);
          const x=side*(.225+.534*u),center=-.078+.105*u;
          const lift=open*.053*bell((u-1)/.108);
          const lower=center-f*(.078+open*(.041+.02*u))+lift;
          const upper=center+f*(-.078+open*(.262-.028*u))+lift;
          const wing=max(u-1,0);
          const taper=pow(max(0,sin(PI*t)),.62);
          for(let j=0;j<=rows;j++){
            const v=j/rows;
            let y=s.mix(lower,upper,v);
            const swoop=.37*wing;
            if(k===1)y=upper+swoop+taper*(v-.171)*(.035+.02*u);
            if(k===2)y=lower+.021*(v-.67)*taper;
            if(k===3)y=upper+swoop+.077*(1-t)+.015+.022*taper*v;
            const at=j*(steps+1)+i;
            const cornea=.055*f*sin(PI*v)*open;
            position.setXYZ(at,x,y,skin(x,y)+[.013+cornea,.039,.022,.015][k]);
            uv.setXY(at,side*(u-.483)*2.758,(y+.016)*5.23);
          }
        }
        position.needsUpdate=true;uv.needsUpdate=true;
      }
    };
  }

  // Fuse the wrist, metacarpals and four arched digits before meshing.
  // Surface nets place one vertex at the mean crossing in each occupied
  // cell. A single bind mesh can serve both sides of the rig.
  const wrist=V(0,.092,-.21),reach=1.34;
  function pawSkin(){
    function form(x,y,z){
      const axial=.8*(y-wrist.y)-.6*(z-wrist.z);
      const t=max(0,min(axial,reach));
      let d=sqrt(x*x+(y-wrist.y-.8*t)**2+(z-wrist.z+.6*t)**2)
        -(.225+.145*ease(.129,1.13,t));
      if(y>.445||z<-.761)return d;
      const lobe=(cx,cy,cz,w,h,r,k)=>{
        const t=(Math.hypot((x-cx)/w,(y-cy)/h,(z-cz)/r)-1)*h;
        d=min(t,d)-max(0,k-abs(t-d))**2/(4*k);
      };
      lobe(0,.046,-.143,.319,.231,.441,.05);
      lobe(0,.126,-.318,.252,.226,.282,.09);
      lobe(0,-.036,.102,.327,.14,.264,.069);
      for(let i=-1.5;i<=1.5;i++){
        const outer=abs(i)>1;
        lobe(.173*i,outer?-.066:-.041,outer?.241:.318,outer?.115:.122,outer?.15:.174,outer?.223:.253,.036);
      }
      return d;
    }
    return surfaceNet([52,106,126],.019,V(-.48,-.315,-1.66),form,(x,y,z)=>{
      const crease=bell(sin(x*PI/.173)*2.68)*ease(.21,.436,z);
      return blend(pearl,0x97677d,.58*crease+.32*ease(-.095,-.218,y)+.23*ease(.38,1.29,y));
    });
  }

  function surfaceNet(dims,step,a,form,color){
    const stride=[1,dims[0],dims[0]*dims[1]];
    const size=stride[2]*dims[2],field=new Float32Array(size),ids=new Uint32Array(size);
    const vertices=[],tints=[],indices=[];
    for(let z=0,n=0;z<dims[2];z++)for(let y=0;y<dims[1];y++)for(let x=0;x<dims[0];x++){
      field[n++]=form(a.x+step*x,a.y+step*y,a.z+step*z);
    }
    const corner=Array.from({length:8},(_,i)=>(i&1)+((i>>1)&1)*stride[1]+(i>>2)*stride[2]);
    const edges=[];
    for(let i=0;i<8;i++)for(let j=0;j<3;j++)if(!(i&(1<<j)))edges.push([i,j]);
    const q=[0,0,0];
    for(let z=0;z<dims[2]-1;z++)for(let y=0;y<dims[1]-1;y++)for(let x=0;x<dims[0]-1;x++){
      const n=z*stride[2]+y*stride[1]+x;
      let mask=0;
      for(let k=0;k<8;k++)if(field[n+corner[k]]<0)mask|=1<<k;
      if(mask===0||mask===255)continue;
      let count=0;
      q.fill(0);
      for(const [i,j] of edges){
        const base=n+corner[i],f=field[base],g=field[base+stride[j]];
        if((f<0)===(g<0))continue;
        count++;
        for(let k=0;k<3;k++)q[k]+=(i>>k)&1;
        q[j]+=f/(f-g);
      }
      const X=a.x+step*(x+q[0]/count),Y=a.y+step*(y+q[1]/count),Z=a.z+step*(z+q[2]/count);
      const index=ids[n]=vertices.length/3;
      vertices.push(X,Y,Z);
      tints.push(...color(X,Y,Z));
      for(let d=0;d<3;d++){
        if((field[n]<0)===(field[n+stride[d]]<0))continue;
        const j=stride[(d+1)%3],k=stride[(d+2)%3];
        const left=ids[n-j],right=ids[n-k],back=ids[n-j-k];
        if(field[n]<0)indices.push(index,left,back,index,back,right);
        else indices.push(index,right,back,index,back,left);
      }
    }
    const g=new T.BufferGeometry();
    g.setAttribute("position",new T.Float32BufferAttribute(vertices,3));
    g.setAttribute("tint",new T.Float32BufferAttribute(tints,3));
    g.setAttribute("uv",new T.Float32BufferAttribute(new Float32Array(vertices.length/3*2),2));
    g.setIndex(indices);
    g.computeVertexNormals();
    return g;
  }

  // The short coat shares the wrist and elbow deformation with the
  // surface underneath. Sweep each lock downhill on the tapered limb,
  // with a few longer guard hairs on its outer and trailing edges.
  function forelegCoat(skin){
    let state=921;
    const rand=()=>((state=Math.imul(48271,state)>>>0)/4294967296);
    const points=Array.from(skin.attributes.position.array);
    const tints=Array.from(skin.attributes.tint.array);
    const indices=Array.from(skin.index.array);
    for(let i=0;i<265;i++){
      const a=i*2.399963+.18*rand(),d=.48+.84*rand();
      const edge=.5-.5*cos(a);
      const length=Math.min(d-.22,(.168+.168*rand())*(.81+.45*edge));
      const width=.062+.136*rand(),bend=.38*(rand()-.5)-.14*sin(a);
      const hue=.96+.07*rand();
      for(let j=0;j<=6;j++)for(let k=0;k<=3;k++){
        const u=k/1.5-1,v=j/6,arc=sin(PI*v);
        const angle=a+width*u*(1-v*v)+v*bend;
        const t=d-v*length;
        const radius=.225+.145*ease(.129,1.13,t);
        const lift=-.022*(1-v)+.014*arc*(1-u*u)+(.015+.053*edge)*v*v;
        const x=(radius+lift)*sin(angle),r=(radius+lift)*cos(angle);
        const y=wrist.y+.8*t+.6*r,z=wrist.z-.6*t+.8*r;
        const q=points.length/3;
        points.push(x,y,z);
        const color=blend(pearl,0x97677d,.23*ease(.38,1.29,y));
        const highlight=hue+.021*arc+.038*v;
        tints.push(...color.map(c=>c*highlight));
        if(k&&j)indices.push(q-5,q-1,q-4,q-1,q,q-4);
      }
    }
    skin.setAttribute("position",new T.Float32BufferAttribute(points,3));
    skin.setAttribute("tint",new T.Float32BufferAttribute(tints,3));
    skin.setAttribute("uv",new T.BufferAttribute(new Float32Array(points.length/3*2),2));
    skin.setIndex(indices);
    skin.computeVertexNormals();
    return skin;
  }

  let foot,bindSkin;
  function limb(root,side){
    const paw=group(root,side*.655-.059,.161,1.255+.094*side);
    if(!foot){
      const bind=group(paw);
      bindSkin=forelegCoat(pawSkin());
      // The central cushion has a broad heel and one forward lobe.
      const rose=(x,y,z)=>blend(0x8a3851,0xfa998f,ease(.16,-.78,y));
      for(let i=-1.5;i<=1.5;i++){
        const outer=abs(i)>1;
        const pad=ball(bind,.175*i,-.188,outer?.276:.368,.065,.041,.096,rose,"SILK",16);
        pad.rotation.y=i*.167;pad.rotation.x=.26;
      }
      mesh(bind,grid(38,16,(u,v)=>{
        const a=tau*u,b=PI*(v-.5);
        const r=cos(b)*(1+.139*cos(3*a));
        return [.186*r*sin(a),-.175+.061*sin(b),.047+.161*r*cos(a)];
      },(u,v)=>blend(0x913349,0xf39894,ease(.77,.12,v))),"SILK");
      bake(bind);
      foot=bind;
    }else paw.add(foot.clone());
    // The toe pads are rigid in paw space. Transport the upper sections
    // along a flexible elbow, blending the frames through the carpus.
    const skin=bindSkin.clone();
    // Bind the grain before the wrist flexes so it follows the coat.
    const base=bindSkin.attributes.position;
    for(let k=0;k<base.count;k++){
      const x=base.getX(k),y=base.getY(k),z=base.getZ(k);
      skin.attributes.uv.setXY(k,.55+x*.77+.012*sin(12*y+z*7),.59+.31*y-.29*z);
    }
    const skinMesh=mesh(paw,skin,"PELT");
    skinMesh.frustumCulled=false;
    const fixed=bindSkin.attributes.position,pos=skin.attributes.position;
    const parts=[];
    for(let i=0;i<pos.count;i++){
      const y=fixed.getY(i)-wrist.y,z=fixed.getZ(i)-wrist.z;
      const d=.8*y-.6*z;
      if(d<=.04)continue;
      const v=min(1,d/reach);
      parts.push({i,x:fixed.getX(i),z:.6*y+.8*z,v,extension:max(0,d-reach),
        weight:ease(.04,.529,d),curve:4*v*(1-v)});
    }
    const across=V(),axis=V(),depth=V(),worldX=V(1,0,0);
    const curve=V(),inv=new T.Quaternion();
    function flex(shoulder){
      inv.copy(paw.quaternion).invert();
      axis.copy(shoulder).sub(paw.position).applyQuaternion(inv).sub(wrist);
      const length=axis.length();
      axis.normalize();
      depth.crossVectors(worldX,axis).normalize();across.crossVectors(axis,depth);
      curve.set(.064*side,-.021,-.115).applyQuaternion(inv);
      for(const p of parts){
        const t=length*p.v+p.extension;
        const x=p.x*across.x+t*axis.x+p.curve*curve.x;
        const y=p.x*across.y+t*axis.y+p.z*depth.y+p.curve*curve.y;
        const z=p.x*across.z+t*axis.z+p.z*depth.z+p.curve*curve.z;
        pos.setXYZ(p.i,s.mix(fixed.getX(p.i),x+wrist.x,p.weight),
          s.mix(fixed.getY(p.i),y+wrist.y,p.weight),s.mix(fixed.getZ(p.i),z+wrist.z,p.weight));
      }
      pos.needsUpdate=true;skin.computeVertexNormals();
    }
    return {paw,side,flex};
  }
  return {mask,pinna,eye,limb,surfaceNet};
}

// Bind each guard hair to the four nearest vertices of the swept tail.
// Only the last few centimetres lift free. Reuse the attachment weights
// for positions and normals to avoid lighting seams during a bend.
function plumeFibres(s,parent,surface,cols,rows,dye,seed){
  const {mesh,T}=s;
  const {sin,cos,floor,PI}=Math;
  const geo=new T.BufferGeometry();
  let state=seed+35;
  const rand=()=>((state=Math.imul(1664525,state)+1013904223>>>0)/4294967296);
  const uv=[],idx=[],weights=[],base=[],offset=[],tint=[],phase=[];
  for(let i=0;i<108;i++){
    const angle=rand(),root=.21+.61*rand(),len=.061+.112*rand();
    const width=.003+.018*rand()**2;
    const height=.022+.077*rand(),bend=(rand()-.5)*.076;
    const hue=.925+rand()*.164;
    for(let j=0;j<=6;j++)for(let a=0;a<=1;a++){
      const t=j/6;
      const u=(1+angle+(2*a-1)*width*(1-t)+bend*sin(t*2.06))%1,v=root+t*len;
      const x=u*cols,y=v*rows,b=floor(x),c=floor(y),k=uv.length/2;
      base.push(3*(b+(cols+1)*c));
      const f=x-b,g=y-c;
      weights.push((1-f)*(1-g),f*(1-g),(1-f)*g,f*g);
      offset.push(-.026+t*(height+.027)+.024*sin(PI*t));
      phase.push(angle*33+root*71+t);
      tint.push(...dye(u,v).map(c=>c*hue));
      uv.push(u,v);
      if(j&&a)idx.push(k-3,k-2,k-1,k-1,k-2,k);
    }
  }
  const total=base.length;
  const data=new Float32Array(total*3),normal=new Float32Array(total*3);
  geo.setAttribute("uv",new T.Float32BufferAttribute(uv,2));
  geo.setAttribute("tint",new T.Float32BufferAttribute(tint,3));
  geo.setAttribute("position",new T.BufferAttribute(data,3));
  geo.setAttribute("normal",new T.BufferAttribute(normal,3));
  geo.setIndex(idx);
  const hair=mesh(parent,geo,"PLUME");
  hair.frustumCulled=false;
  const stride=3*(cols+1);
  const p=surface.attributes.position.array,n=surface.attributes.normal.array;
  return t=>{
    for(let i=0;i<total;i++){
      const k=4*i;
      const lift=offset[i]*(1+.155*sin(3.8*t+phase[i]));
      for(let d=0;d<3;d++){
        const a=base[i]+d,b=a+stride;
        const f=weights[k],g=weights[k+1],h=weights[k+2],l=weights[k+3];
        const dir=n[a]*f+n[a+3]*g+n[b]*h+n[b+3]*l;
        normal[3*i+d]=dir;
        data[3*i+d]=p[a]*f+p[a+3]*g+p[b]*h+p[b+3]*l+lift*dir;
      }
    }
    geo.attributes.position.needsUpdate=geo.attributes.normal.needsUpdate=true;
  };
}

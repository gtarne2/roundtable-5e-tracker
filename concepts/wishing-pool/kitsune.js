"use strict";

// The face, markings and eyelids all use the same curved facial surface.
// Local +Z points out of the muzzle and +Y points towards the ears.
function moonFox(s) {
  const {T,scene,V,ease,group,ball,post,ring,grid,mesh,line,bake}=s;
  const {sin,cos,PI}=Math, tau=2*PI;
  const root=group(scene,2.23,.34,.04);
  const red=0xc32130,ink=0x190e27,gold=0xfeb640;
  const chest=group(root),head=group(root),face=group(head),ears=[],eyes=[];
  const sculpt=foxSculpt(s),{mask,pinna,eye,limb}=sculpt;
  const sniff=mask(face);
  for(const side of [-1,1]){
    ears.push(pinna(head,side));
    eyes.push(eye(head,side));
  }
  const body=recliningFox(s,root,sculpt);
  const behavior=foxBehavior(s);
  const collar=group(chest,0,.217,0);
  // Braid the strands around the throat, with a shallow dip at the knot.
  for(let strand=0;strand<3;strand++){
    mesh(collar,grid(12,252,(u,v)=>{
      const a=tau*v,b=a*18+strand*tau/3;
      const r=1.008+.085*ease(.13,1,cos(a))+.043*cos(b)+.061*cos(tau*u);
      return [r*sin(a),.05*sin(b)+.062*sin(tau*u)+.128*(1-cos(a)),r*cos(a)];
    },strand===0?0xdf1522:strand===1?0xb90b23:0xee3423,true),"SILK");
  }
  bake(chest);
  const bell=group(root);
  ring(bell,0,-.055,.008,.088,.028,gold);
  ball(bell,0,-.319,0,.248,.244,.247,gold,"BRASS",40);
  for(const y of [-.307,-.339])ring(bell,0,y,0,.246,.012,0xffd988,"BRASS").rotation.x=PI/2;
  ball(bell,0,-.432,.22,.043,.044,.011,ink,"PAINT",16).rotation.x=.48;
  line(bell,[[0,-.43,.221],[0,-.488,.182],[0,-.552,.081],[0,-.564,.007]],.009,ink,"PAINT",10,4);
  for(let j=0;j<15;j++){
    const a=tau*j/15;
    const gem=group(bell);
    gem.rotation.y=a;
    line(gem,[[-.043,-.27,.241],[0,-.223,.228],[.043,-.27,.241]],.007,0xffdf86,"BRASS",6,4);
    ball(gem,0,-.269,.243,.011,.011,.011,0xffedae,"PAINT",6);
  }
  const tassels=[];
  for(const side of [-1,1]){
    line(bell,[[0,0,0],[.245*side,.11,0],[.333*side,.05,0],[.28*side,-.063,.02],[.046*side,0,.034]],.04,red);
    const fringe=new T.Group();
    fringe.position.set(.28*side,-.095,-.049);
    ball(fringe,0,-.043,-.005,.064,.09,.059,red,"SILK",12);
    post(fringe,.015*side,-.132,.002,.078,.085,.063,gold,"METAL");
    for(let j=0;j<11;j++){
      const x=(j-5)*.012;
      line(fringe,[[.02*side+x,-.151,.003],[.074*side+x*1.48,-.33,.017],[.127*side+x*1.96,-.61+.045*cos(j*6.6),.049+.031*sin(j)]],
        u=>.018-.011*u**4,j%2?0xe82622:0xb2131b,"SILK",8,4);
    }
    bake(fringe);
    tassels.push({fringe,side,pitch:0,velocity:0});
  }
  bake(bell);
  for(const {fringe} of tassels)bell.add(fringe);
  const legs=[limb(root,-1),limb(root,1)];
  const tails=moonTails(s,root);
  const shoulder=V(),hook=V(),previous=V(),chin=V(),pillow=V();
  let swing=0,speed=0,pitch=0,pitchSpeed=0;
  function update(t,dt,focusX,focusY,calm){
    const p=behavior.sample(t,dt,focusX,focusY,calm,s.subject);
    const {turn,nod,tilt,rise,breath,rest,lean,reach,reachOut,curl,brace,land,roll}=p;
    const {groom,rub,bowStretch,tuck,step,chinLoad,withdraw,trail}=p;
    const lift=1-rest;
    const height=1.028+lift*1.31+.031*p.slowBreath*lift+.017*breath+.069*p.stretch-
      .086*reach-.067*land+.061*p.scent+.091*p.pass-.034*p.sniff-.064*p.anticipate-.67*groom+.082*rub-.67*bowStretch;
    head.position.set(-.162+.509*lean+turn*.313-.092*reachOut,height,
      .347+.621*rest+p.forward+.079*lift*(1-rise));
    head.rotation.set(nod-.064*chinLoad,turn-.147*chinLoad,tilt+.096*chinLoad,"YXZ");
    if(chinLoad>0){
      // Seat the underside of the jaw over the pad in rock coordinates.
      // Keep this contact through the small motion of a sleeping breath.
      chin.set(0,-.749,1.045).applyQuaternion(head.quaternion);
      pillow.set(-.793+.285*tuck,.398+.127*step,1.475+.262*tuck).sub(chin);
      head.position.lerp(pillow,chinLoad*.98);
      chin.add(head.position).add(root.position);
      s.chinContact.set(chin.x,chin.y,chin.z,chinLoad);
    }else{
      s.chinContact.w=0;
    }
    chest.position.set(.042+lean,.589+.762*rise+.058*breath-.084*brace-.066*land-.22*groom-.42*bowStretch-.052*chinLoad,
      -.127+.157*rest+.527*p.forward);
    chest.rotation.set(.015+nod*.137,turn*.424,roll,"YXZ");
    chest.scale.set(1+.021*breath,.736+.264*rise,.985+.016*breath);
    body(p,dt,chest,head);
    hook.set(0,.218,1.173).multiply(chest.scale).applyQuaternion(chest.quaternion).add(chest.position);
    if(calm||dt>.22||dt<=0){
      swing=speed=pitch=pitchSpeed=0;
      for(const cloth of tassels)cloth.pitch=cloth.velocity=0;
    }else{
      const steps=Math.ceil(dt*90),h=dt/steps;
      const target=Math.max(-.39,Math.min(.39,1.99*(hook.x-previous.x)/dt));
      const depth=Math.max(-.28,Math.min(.28,1.34*(hook.z-previous.z)/dt));
      for(let i=0;i<steps;i++){
        pitchSpeed+=h*(61*(depth-pitch)-8.1*pitchSpeed);
        pitch+=pitchSpeed*h;
        for(const cloth of tassels){
          const pull=.143*p.wind*sin(3*t+cloth.side)-.092*pitchSpeed-.038*cloth.side*speed;
          cloth.velocity+=h*(36*(pull-cloth.pitch)-6.3*cloth.velocity);
          cloth.pitch+=cloth.velocity*h;
        }
        speed+=h*(82*(target-swing)-8.7*speed);
        swing+=speed*h;
      }
    }
    previous.copy(hook);
    bell.position.copy(hook);
    bell.rotation.set(-.316+.044*p.slowBreath-.079*reach+pitch-.13*chinLoad,.418*turn,swing+.13*p.recoil);
    for(const {fringe,side,pitch} of tassels){
      fringe.rotation.set(pitch+.11*chinLoad,side*.37*pitch,side*.06*chinLoad-.42*pitch+.183*p.wind);
    }
    bell.scale.setScalar(.796+.204*lift);
    for(const {flex,paw,side} of legs){
      const leading=side<0;
      const stride=leading ? bowStretch : trail;
      const swingStep=4*stride*(1-stride);
      const load=leading ? chinLoad : Math.max(brace,groom,step);
      const fold=leading ? .68*curl+.56*groom+.38*withdraw : 0;
      if(leading){
        // Lead the sweep with the elbow. The pad rolls open just
        // before contact, folds inward and lands beside the muzzle.
        const liftPaw=.686*reach+.21*curl+.106*withdraw+.695*groom+.383*rub+.127*step;
        paw.position.set(
          -.714+.285*tuck-.31*reach-.309*reachOut+.108*curl+.164*withdraw-.105*groom-.231*rub-.065*step,
          .161+liftPaw+.073*swingStep,
          1.161+.262*tuck+.733*reachOut-.21*curl-.108*withdraw+.393*groom+.36*stride+.07*step
        );
        paw.rotation.set(
          -1.014*reachOut+.49*curl-.93*groom-.173*rub-.197*step-.12*swingStep,
          -.29*reachOut-.14*tuck+.252*withdraw-.089*step,
          -.314*reach+.253*curl-.29*groom+.106*rub+.124*withdraw
        );
      }else{
        paw.position.set(.596+.042*swingStep,.161+.059*swingStep,1.349+.282*stride);
        paw.rotation.set(-.115*swingStep,.067*stride,.047*load);
      }
      const spread=leading ? .043*reachOut : 0;
      paw.scale.set(1+.045*load+spread,1-.058*load,1+.026*load);
      shoulder.set(chest.position.x+(.616-.13*rest)*side,
        chest.position.y-.071+.064*roll*side-.035*load,
        .134+p.forward*.45+(leading?.333*reach:0)-.125*rest);
      flex(shoulder,fold,load,rest);
      s.contacts[side<0?0:1].set(root.position.x+paw.position.x,paw.position.z+root.position.z+.16,
        1-ease(.162,.43,paw.position.y));
    }
    for(const {ear,side} of ears){
      const e=p.ear(side);
      ear.rotation.set(-.101-.416*(1-e.lift)+.306*e.flick+.153*e.orient+.156*s.alert.value,
        side*(.353+e.orient-.174*e.flick-.194*s.alert.value),side*(-.045-.273*(1-e.lift)-.427*e.flick+.16*e.orient));
    }
    sniff(p);
    for(const eye of eyes)eye(p,dt);
    tails(t,p,dt);
    return p;
  }
  return {root,head,update,wake:behavior.wake};
}
// Independent, tapered tail volumes swept along articulated centre lines.
// The bend lags progressively from the hip to the tip.
function moonTails(s,root){
  const {V,grid,mesh,ease,blend}=s;
  const {cos,sin,PI,pow}=Math;
  const paths=[
    [[2.39,.601,-1.03],[.1,.53,-1.51],[-1.43,.59,-1.33],[-2.86,1.01,-1.12],[-3.54,2.13,-.8]],
    [[2.39,.63,-1.08],[.2,.88,-2.1],[-.82,2.56,-2],[-2.24,3.08,-1.72],[-3.32,2.38,-1.3]],
    [[2.43,.646,-1.12],[.33,1.78,-2.87],[-.09,3.33,-3.25],[-1.2,4.12,-2.85],[-2.39,4.31,-2.48]],
    [[2.48,.681,-1.13],[1.94,1.91,-2.37],[1.96,3.33,-2.25],[1.33,4.26,-1.91],[.48,4.49,-1.54]],
    [[2.55,.67,-1.09],[2.82,1.6,-1.94],[3.69,2.93,-1.7],[3.88,4.02,-1.37],[3.08,4.94,-1.05]],
    [[2.62,.657,-.964],[2.96,.931,-1.07],[3.98,1.33,-.85],[4.92,2.28,-.41],[5.09,3.38,-.3]],
    [[2.68,.63,-.566],[3.49,.746,-.238],[3.86,.645,.576],[3.19,.437,1.163],[2.041,.271,1.527]],
  ];
  const n=48,m=28;
  // Cubic B-spline with mirrored end controls. Keep velocity and
  // curvature continuous as the bend travels through the plume.
  const rings=Array.from({length:n+1},(_,j)=>{
    const k=Math.min(3,Math.floor(4*j/n)),u=4*j/n-k;
    const weights=[(1-u)**3,4-6*u*u+3*u**3,1+3*u+3*u*u-3*u**3,u**3].map(x=>x/6);
    return {k,weights,mid:V(),axis:V(),radius:0};
  });
  const plumes=paths.map((points,i)=>{
    const path=Array.from({length:7},()=>V());
    function dye(u,v){
      const fringe=.038*sin(PI*8*u+v*9)+.015*cos(PI*18*u);
      const cap=ease(.71,.78,v+fringe);
      const base=blend(0x968abb,0xfff5eb,ease(.08,.61,v));
      return blend(base,blend(0xff8757,[1.57,1.29,.77],ease(.74,.96,v)),cap);
    }
    const geo=grid(m,n,()=>[0,0,0],dye);
    const obj=mesh(root,geo,"PLUME");
    obj.frustumCulled=false;
    const groom=plumeFibres(s,root,geo,m,n,dye,i);
    return {path,geo,points,groom,bend:points.map(()=>({x:0,v:0}))};
  });
  const across=V(),depth=V(),up=V(0,0,1),edge=V();
  return (t,p,dt)=>{
    const steps=Math.max(1,Math.ceil(dt*90)),h=dt/steps;
    plumes.forEach(({path,geo,points,groom,bend},i)=>{
      const floor=i===6;
      // Drive from the pelvis. Each successive section follows the
      // preceding one, so the tip is still in flight as the paw lands.
      const impulse=(p.wind||0)*.163+.451*p.reach+.164*p.listen+.213*p.interest-.19*p.anticipate;
      for(let j=0;j<steps;j++){
        bend[0].x=impulse;
        for(let k=1;k<bend.length;k++){
          const b=bend[k],rate=32-k*3+3.07*sin(i);
          if(p.calm||dt<=0||dt>.22){b.x=impulse;b.v=0;continue}
          b.v+=h*((bend[k-1].x-b.x)*rate*rate-1.42*rate*b.v);
          b.x+=h*b.v;
        }
      }
      for(let k=0;k<5;k++){
        const [x,y,z]=points[k],a=k/4;
        const phase=t*(.823+.061*i)-2.63*a+i*2.18+.214*sin(.963*t+i);
        const motion=a*a*(.233+.426*p.rise+.17*p.interest+.069*sin(t*.18+i*1.73));
        const swish=bend[k].x;
        const tip=sin(phase)+.448*cos(phase*1.63+i);
        const waveHeight=floor?.134:.24;
        path[k+1].set(x+motion*(.24*cos(phase)+.128*sin(.712*t+i)+swish*(i-2)*.183),
          y*(floor?1:1-a*(.214-.163*p.rise))+motion*waveHeight*tip+a*swish*(floor?.198:.283),
          z+motion*(.19*sin(phase*1.31)+.127*p.rise));
      }
      path[0].copy(path[1]).multiplyScalar(2).sub(path[2]);
      path[6].copy(path[5]).multiplyScalar(2).sub(path[4]);
      for(const {mid,k,weights} of rings){
        mid.set(0,0,0);
        for(let j=0;j<4;j++)mid.addScaledVector(path[k+j],weights[j]);
      }
      for(let j=0;j<=n;j++){
        const ring=rings[j],v=j/n;
        const prev=rings[Math.max(0,j-1)].mid,next=rings[Math.min(n,j+1)].mid;
        ring.axis.subVectors(next,prev).normalize();
        const fullness=floor?.472:i>=2&&i<=4?.574:.636;
        const natural=fullness*pow(Math.max(0,sin(PI*pow(v,1.2))),.9)*(1-.72*ease(.6,1,v))+.18*(1-v);
        // Leave room on the inside for both the core and raised fibres.
        const bend=edge.copy(prev).add(next).addScaledVector(ring.mid,-2).cross(ring.axis).length();
        ring.radius=j&&j<n?Math.min(natural,.17*next.distanceToSquared(prev)/Math.max(1e-6,bend)):natural;
      }
      // Feather a tighter radius into its neighbours on both sides.
      for(let j=1;j<=n;j++)rings[j].radius=Math.min(rings[j].radius,rings[j-1].radius+.057);
      for(let j=n-1;j>=0;j--)rings[j].radius=Math.min(rings[j].radius,rings[j+1].radius+.054);
      const {position}=geo.attributes;
      for(let j=0;j<=n;j++){
        const {mid,axis:tangent,radius}=rings[j],v=j/n;
        // Transport the previous frame to avoid twisting the combed fur.
        if(!j)across.crossVectors(up,tangent).normalize();
        else across.addScaledVector(tangent,-across.dot(tangent)).normalize();
        depth.crossVectors(tangent,across).normalize();
        const r=j&&j<n?(rings[j-1].radius+2*radius+rings[j+1].radius)/4:radius;
        for(let a=0;a<=m;a++){
          const theta=2*PI*a/m;
          const wave=r*(1+.047*sin(8*theta+4*v+i)+.036*cos(5*theta-6*v));
          const u=cos(theta)*wave,w=sin(theta)*wave*.92;
          position.setXYZ(j*(m+1)+a,mid.x+u*across.x+w*depth.x,mid.y+u*across.y+w*depth.y,mid.z+u*across.z+w*depth.z);
        }
      }
      position.needsUpdate=true;
      geo.computeVertexNormals();
      groom(t);
    });
  };
}

// A small lantern spirit against which the animal's change of gaze and
// reach can be read. The two wings hinge in opposite directions.
function foxMoth(s){
  const {scene,T,mesh,ball,group,glow,V,ease}=s;
  const moth=group(scene);
  const hinges=[];
  for(const sign of [-1,1]){
    const hinge=group(moth);
    const main=ball(hinge,sign*.102,.036,0,.071,.159,.012,[1.6,1.19,.41],"PAINT",9);
    main.rotation.z=-sign*.72;
    ball(hinge,sign*.091,-.063,0,.074,.055,.013,0xff8823,"PAINT",9);
    hinges.push(hinge);
  }
  ball(moth,0,0,0,.018,.073,.024,0xffcd43,"PAINT",9);
  glow(moth,0,0,.034,1.33,1.33,0xffab26,.8);
  const dust=Array.from({length:21},()=>glow(scene,0,0,0,.156,.156,0xffcc54));
  const {cos,sin}=Math;
  const path=new T.CatmullRomCurve3([[ -6.3,2.96,-6.51],[-4,1.72,-3.52],[-2.58,.96,-1.04],
    [-1.4,2.17,.48],[-.52,1.55,1.46],[.613,1.637,2.34],[.203,2.976,2.04],[-1.4,4.91,1.83]].map(a=>V(...a)));
  function position(age,index){
    const a=age-index*.028;
    const pt=path.getPoint(Math.max(0,Math.min(1,a/6.29)));
    pt.x+=.133*sin(a*5.82)+index*.002*sin(55*index);
    pt.y+=.136*cos(a*7.41)+index*.004*cos(index);
    return pt;
  }
  return ({moth:age,summoned,calm,time:t})=>{
    moth.visible=!calm&&age>=0&&age<=6.29;
    if(moth.visible){
      moth.position.copy(position(age,0));moth.rotation.z=.67*sin(t*5.12);
      moth.scale.setScalar(ease(0,.39,summoned?age-2.87:age)*ease(6.29,6.04,age));
      hinges.forEach((o,i)=>o.rotation.y=(i?1:-1)*(.56+.71*sin(26*t)));
    }
    dust.forEach((g,i)=>{
      g.visible=moth.visible;
      if(g.visible){g.position.copy(position(age,i));g.material.opacity=(1-i/22)*moth.scale.x;}
    });
  };
}

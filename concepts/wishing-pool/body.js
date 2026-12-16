"use strict";

// The ribcage turns away from the camera to the fox's left hip.
// Coordinates are relative to the rock. The belly and folded feet
// stay on the rock when the forequarters lift.
function recliningFox(s,root,sculpt){
  const {T,V,mesh,grid,ease,blend,mix}=s;
  const {sin,cos,PI,abs,sqrt,max,min}=Math;
  const tau=2*PI;
  const white=0xfff7ee;
  const pelt=s.material("PELT");
  let seed=91249;
  const random=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296);

  // Stations along the spine give the withers, ribs, waist and pelvis
  // distinct profiles. The two sets of heights are for sleep and sitting.
  const stations=[
    // X, Z, half width, underside, low back, raised back
    [-.89,-.04,.008,.41,.43,1.13],
    [-.72,-.11,.51,.118,.958,1.74],
    [-.32,-.23,.841,-.021,1.241,2.082],
    [.202,-.38,1.016,-.07,1.368,2.04],
    [.82,-.586,1.051,-.08,1.361,1.796],
    [1.39,-.767,.887,-.052,1.296,1.433],
    [1.924,-.882,.78,.042,1.262,1.312],
    [2.39,-.791,.865,.087,1.362,1.39],
    [2.817,-.628,.684,.158,1.216,1.235],
    [3.035,-.539,.421,.342,.946,.952],
    [3.146,-.44,.005,.626,.63,.63]
  ];
  function section(v){
    const x=v*(stations.length-1),i=min(Math.floor(x),stations.length-2),f=x-i;
    const a=stations[max(i-1,0)],b=stations[i],c=stations[i+1],d=stations[min(i+2,stations.length-1)];
    return b.map((y,k)=>y+.5*f*((c[k]-a[k])+f*(2*a[k]-5*y+4*c[k]-d[k]+f*(3*(y-c[k])+d[k]-a[k]))));
  }
  const ribs=grid(60,54,(u,v)=>{
    const [x,z,r,base,low]=section(v),a=tau*u;
    return [x,mix(base,low,.5+.5*cos(a)),z+r*sin(a)];
  },(u,v,x,y)=>blend(0xb4a9cb,white,.23+.77*ease(.067,1.09,y)));
  // Run the grain along the back and round toward the belly.
  const skin=ribs.attributes,bind=skin.position.clone(),weights=[];
  for(let i=0;i<bind.count;i++){
    const x=bind.getX(i),a=tau*skin.uv.getX(i),h=(1+cos(a))*.5;
    const [,z,,base,lo,hi]=section(skin.uv.getY(i));
    const shoulder=ease(1.88,.22,x),rib=ease(2.38,.99,x);
    weights.push({h,raise:hi-lo,shoulder,rib,z,base});
    skin.uv.setXY(i,.489+.27*cos(a)+.068*x,.227+.14*x+.139*sin(a));
  }
  mesh(root,ribs,pelt);
  // One folded leg. The femur slopes from the pelvis down and forward
  // to the stifle. The shin returns under it, with the hock on the ground.
  // The long metatarsals then bring the toes forward beside the forepaw.
  function fold(x,y,z){
    let d=10;
    function lobe(X,Y,Z,w,h,r,angle,k){
      const dx=x-X,dy=y-Y,dz=z-Z;
      const u=(dx*cos(angle)+dy*sin(angle))/w;
      const v=(dy*cos(angle)-dx*sin(angle))/h;
      const f=(sqrt(u*u+v*v+dz*dz/(r*r))-1)*min(w,h,r);
      d=min(d,f)-max(0,k-abs(d-f))**2/(4*k);
    }
    lobe(2.347,.841,-.182,.839,.622,.755,.237,.179);
    lobe(2.057,.811,.287,.729,.487,.542,.551,.227);
    lobe(1.706,.595,.458,.381,.34,.397,.45,.14);
    lobe(2.407,.396,.342,.733,.287,.423,-.231,.146);
    lobe(2.825,.241,.297,.288,.247,.298,.013,.134);
    if(y>.616||z<-.244)return d;
    // Local axis points diagonally forward across the shelf.
    const along=(2.797-x)*.833+(z-.39)*.553;
    const side=(x-2.797)*.553+(z-.39)*.833;
    function foot(s,t,Y,w,h,r,k){
      const a=(along-s)/w,b=(y-Y)/h,c=(side-t)/r;
      const f=(sqrt(a*a+b*b+c*c)-1)*h;
      d=min(d,f)-max(0,k-abs(d-f))**2/(4*k);
    }
    foot(.586,0,.163,.763,.199,.239,.084);
    foot(1.185,.015,.171,.416,.208,.284,.081);
    for(let j=-1.5;j<=1.5;j++){
      const outer=abs(j)>1;
      foot(outer?1.488:1.57,j*.163,outer?.117:.142,outer?.209:.229,outer?.183:.203,.106,.026);
    }
    return d;
  }
  function shade(x,y,z){
    const side=(x-2.797)*.553+(z-.39)*.833;
    const toe=ease(1.376,1.577,(2.797-x)*.833+(z-.39)*.553);
    const crease=toe*ease(.372,.981,cos(side*38.55));
    const under=ease(.577,.244,y)*ease(.937,.731,z);
    const rim=ease(2.71,3.15,x)*ease(.37,.84,y);
    const shadow=.51*under+.62*crease+.381*ease(.18,0,y)+.22*ease(.45,-.44,z);
    // A narrow, curved shadow at the fold of the hock, above the foot.
    const arc=.38+.048*sin(3.7*x)-.094*(x-2);
    const foldShade=Math.exp(-((y-arc)**2)/.006)*ease(.839,.59,z);
    return blend(blend(white,0xff9979,.35*rim+.065*toe),0x706096,min(shadow+.38*foldShade,.91));
  }
  const leg=sculpt.surfaceNet([99,77,121],.024,V(1.069,-.139,-1.07),fold,shade);
  const {position,normal,uv}=leg.attributes;
  function lay(x,y,z){
    const upper=ease(.325,.728,y);
    const a=.157*(x-2.128),b=.171*z;
    return [mix(.354+.14*y+.073*z,.542+a+.118*y-.049*y*y,upper),.686-.197*y+b*.41-.063*x];
  }
  for(let i=0;i<position.count;i++){
    uv.setXY(i,...lay(position.getX(i),position.getY(i),position.getZ(i)));
  }
  // The pelvis can roll a little independently of the planted hock.
  mesh(root,leg,pelt);
  // Only the far side of the folded foot shows from the raised camera.
  const far=mesh(root,leg,pelt,.253,.015,-1.218);
  far.scale.set(.849,.922,-.818);
  s.contacts[2].set(root.position.x+1.496,root.position.z+1.253,1);
  s.contacts[3].set(root.position.x+2.32,root.position.z+.614,.83);

  // Sweep short locks tangentially from the thigh. Take each root's
  // pigment, grain and normal from the leg itself, then comb toward
  // the heel. Only the guard hairs lift clear of the underlying coat.
  const fall=V(),across=V(),n=V(),start=V(),q=V(),dir=V();
  const hair=[],tints=[],normals=[],tex=[],indices=[];
  for(let i=0;i<position.count;i++){
    start.fromBufferAttribute(position,i);
    if(start.y<.702||start.z<-.28||random()>.031)continue;
    n.fromBufferAttribute(normal,i);
    if(n.z<.112||n.y<-.41)continue;
    const flank=ease(1.54,2.771,start.x);
    const len=(.157+.222*random())*(.65+flank*.567);
    const width=.047+random()*.048;
    fall.set(.098+flank*.688+.153*random(),-1,0);
    fall.addScaledVector(n,-fall.dot(n)).normalize();
    across.crossVectors(fall,n).normalize();
    const pigment=shade(start.x,start.y,start.z);
    const hue=random()*.109-.072;
    for(let strand=-1;strand<=1;strand++){
      const fine=strand!==0,cols=fine?1:4;
      const reach=len*(fine?.84+.32*random():1);
      for(let j=0;j<=8;j++){
        const t=j/8,arc=sin(PI*t),r=width*(1-t)*(.87+1.039*arc);
        for(let k=0;k<=cols;k++){
          const u=k/cols*2-1,off=fine?.7*strand+.071*u:u;
          const index=hair.length/3;
          q.copy(start).addScaledVector(across,r*off+.018*t*t*strand)
            .addScaledVector(fall,reach*t);
          // A circular arc round the knee keeps the inner layers flush.
          const curve=reach*reach*t*t*.572;
          const lift=-.028*(1-t)+.012*arc*(1-off*off)+.039*t*t;
          q.addScaledVector(n,lift-curve);
          dir.copy(n).addScaledVector(fall,reach*t*.938)
            .addScaledVector(across,.135*off*arc).normalize();
          hair.push(q.x,q.y,q.z);normals.push(dir.x,dir.y,dir.z);
          tex.push(...lay(q.x,q.y,q.z));
          const f=1+hue*t+.047*arc*(1-abs(off));
          tints.push(pigment[0]*f,pigment[1]*f,pigment[2]*f);
          if(j&&k)indices.push(index-cols-2,index-1,index-cols-1,index-1,index,index-cols-1);
        }
      }
    }
  }
  const veil=new T.BufferGeometry();
  for(const [name,data,size] of [["position",hair,3],["normal",normals,3],["tint",tints,3],["uv",tex,2]]){
    veil.setAttribute(name,new T.Float32BufferAttribute(data,size));
  }
  veil.setIndex(indices);
  mesh(root,veil,pelt);
  const pliant=[leg,veil].map(g=>{
    const pos=g.attributes.position;
    const rest=pos.clone(),weight=new Float32Array(pos.count);
    for(let i=0;i<pos.count;i++)weight[i]=ease(.327,1.16,pos.getY(i));
    pos.setUsage(T.DynamicDrawUsage);
    return {pos,rest,weight};
  });
  const ruff=chestFur(s,root);
  return (p,dt,chest,head)=>{
    const shift=.062*p.brace-.039*p.reach+.037*p.rise-.022*p.stretch;
    const lift=.022*p.breath+.036*p.rise-.039*p.brace-.031*p.land;
    for(const {pos,rest,weight} of pliant){
      for(let i=0;i<pos.count;i++){
        const w=weight[i];
        pos.setXYZ(i,rest.getX(i)+shift*w,rest.getY(i)+lift*w,rest.getZ(i)+w*(.5*shift+.019*p.breath));
      }
      pos.needsUpdate=true;
    }
    for(let i=0;i<weights.length;i++){
      const {h,raise,shoulder,rib,z,base}=weights[i];
      const load=p.brace*shoulder;
      skin.position.setXYZ(i,bind.getX(i)+h*shoulder*p.lean*.72,
        max(base,bind.getY(i)+h*(raise*p.rise+.077*rib*p.breath-.094*load)),
        z+(bind.getZ(i)-z)*(1+.064*rib*p.breath)+h*shoulder*p.forward*.38);
    }
    skin.position.needsUpdate=true;
    ribs.computeVertexNormals();
    ruff(p,dt,chest,head);
  };
}

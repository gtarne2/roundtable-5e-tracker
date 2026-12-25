"use strict";

// Comb from the bridge of the nose over the skull, including the back of
// the head. 'a' follows a ring around the muzzle, 't' is the distance along
// a meridian in radians. The short hairs, long coat and painted grain use
// these same coordinates, even where the cheek turns away from the camera.
function headCoat(s,face,skin,taper,markings){
  const {T,V,mesh,texture,ease,material,mix}=s;
  const {sin,cos,PI,abs,exp,min,max,pow}=Math;
  const tau=2*PI;
  let seed=6511;
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  const scatter=()=>rand()-.5;
  const gauss=x=>exp(-x*x);

  // A gentle part above the eyes. Flow fans out over the temples and
  // curves down the jaw into the neck. The central part is asymmetric.
  function direction(a,t){
    const arc=ease(.26,1.76,t);
    return a+arc*(.147*sin(2*a)+.159*cos(a)*gauss(a/.61))
      +.052*sin(4.2*t+.8)*sin(3*a)+.02*sin(a*9+2*t)*arc;
  }
  function polar(a,t){
    const angle=direction(a,t),r=sin(t);
    const x=r*sin(angle),y=.935*r*cos(angle),z=cos(t);
    const q=x*taper(y);
    const point=V(q,y,z>0?skin(q,y):.96*z);
    // Fill the transition from brow to ear base, then flare outward
    // below the temples. Keep the eye sockets and lips on the bind shape.
    const crown=gauss(angle/.83);
    const cheek=gauss((abs(angle)-1.68)/.61);
    const swell=ease(.83,1.54,t)*ease(2.68,1.48,t);
    const depth=swell*(.029+.009*cheek-.037*crown+
      .009*cos(22*a+1.5*t)+.011*sin(13*a-t));
    point.x+=x*depth;
    point.y+=y*depth-.051*crown*swell;
    point.z+=z*depth;
    return point;
  }
  const normal=(a,t)=>{
    const cross=polar(a+.002,t).sub(polar(a-.002,t));
    const along=polar(a,t+.002).sub(polar(a,t-.002));
    return cross.cross(along).normalize();
  };

  // Vary the width, value and taper of actual brush strokes. At distance
  // the thin strokes average away, leaving the broad sweep of the coat.
  const grain=texture(2048,1024,(ctx,w,h)=>{
    ctx.fillStyle="#808080";ctx.fillRect(0,0,w,h);
    function stroke(x,y,length,width,bow,lean,c){
      const mid=x+bow+.48*lean;
      ctx.fillStyle=c;
      ctx.beginPath();ctx.moveTo(x,y);
      ctx.quadraticCurveTo(mid-width,y+.47*length,x+lean,y+length);
      ctx.quadraticCurveTo(mid+width,y+.41*length,x,y);
      ctx.fill();
    }
    for(let layer=0;layer<3;layer++){
      const count=[950,5100,16800][layer];
      for(let i=0;i<count;i++){
        const x=rand()*w,y=h*(.047+rand()*.761);
        const length=(.4+rand())*[161,91,44][layer];
        const width=(.42+rand())*[17,4.6,1.65][layer];
        const bow=length*(.124*sin(.035*x+y*.014)+.13*scatter());
        const lean=length*(.067*cos(x*.016)+.105*scatter());
        stroke(x,y,length,width,bow,lean,i%2?"#10001c38":"#ffe9cb49");
        if(layer<2)stroke(x+width*.41,y+1,length*.92,width*.24,bow,lean,"#fffdee45");
      }
    }
  });
  // Canvas strokes taper down the page, from small t to large t.
  grain.flipY=false;
  grain.wrapS=T.RepeatWrapping;
  const fur=material("MASK",markings);
  fur.uniforms.grain={value:grain};

  const position=[],normals=[],tint=[],uv=[],index=[];
  function vertex(p,n,a,t,value){
    position.push(p.x,p.y,p.z);
    normals.push(n.x,n.y,n.z);
    // Preserve the design in face space. Its colour fades out before
    // the equator so nothing is projected twice on the back of the head.
    uv.push(.5+p.x/2.5,.5+p.y*.5);
    tint.push(.5+a/tau,t/PI,value);
  }
  function quad(k,row){
    index.push(k-row-1,k-row,k-1,k-1,k-row,k);
  }
  const around=192,along=112;
  for(let j=0;j<=along;j++){
    const t=max(.0001,min(PI-.0001,j/along*PI));
    for(let i=0;i<=around;i++){
      const a=(i/around-.5)*tau;
      const p=polar(a,t);
      const n=j===0||j===along?V(0,0,j===0?1:-1):normal(a,t);
      vertex(p,n,a,t,1);
      if(i&&j)quad(position.length/3-1,around+1);
    }
  }

  // A lock is a curved wedge rooted just under the coat. At emergence
  // both the normal and pigment are sampled from the same meridian as
  // the skin. Only the free ends take a new direction and catch the rim.
  function wisp(a,from,to,width,lift,bend,lean,shade,detail,hook=0){
    const steps=detail?6:10,cols=detail?1:4;
    const start=position.length/3;
    const volume=detail?.004:.022;
    for(let j=0;j<=steps;j++){
      const v=j/steps;
      const t=mix(from,to,v);
      const arc=sin(PI*v);
      const sweep=bend*arc+lean*v*v;
      const half=width*(1-v)*(.98+1.01*arc)+.0001;
      const f=ease(.16,.95,v);
      for(let i=0;i<=cols;i++){
        const u=i/cols*2-1;
        const angle=a+sweep+u*half;
        const p=polar(angle,t);
        const n=normal(angle,t);
        const ridge=volume*(1-u*u)*arc;
        const h=-.019*(1-f)+lift*pow(v,1.85)+ridge;
        p.addScaledVector(n,h);
        // Let the tips fan out and trail along the skull instead of
        // turning under as soon as they pass its widest point.
        const release=ease(1.18,1.92,t)*lift;
        p.x+=release*sin(direction(angle,t))*.26;
        p.y+=release*cos(direction(angle,t))*.26;
        p.z+=release*.38;
        p.y+=hook*pow(v,3);
        const across=V(cos(angle),-sin(angle),0);
        n.addScaledVector(across,.14*u*arc).normalize();
        vertex(p,n,angle,t,1+f*shade+.044*arc*(1-abs(u)));
        if(i&&j)quad(start+j*(cols+1)+i,cols+1);
      }
    }
  }
  // Overlapping layers run continuously between the ears and around
  // the cheeks. Stagger the tips and scatter short companion hairs near
  // each guide so the silhouette stays soft in profile.
  for(let layer=0;layer<3;layer++){
    const count=[46,62,89][layer];
    for(let i=0;i<count;i++){
      const a=((i+rand()*.85)/count-.5)*4.92;
      const cheek=gauss((abs(a)-1.766)/.412),crest=gauss(a/.542);
      const scale=.39+.37*cheek+.305*crest;
      const from=[1.12,.938,.726][layer]+.188*scatter();
      const to=from+[.913,.757,.615][layer]+scatter()*.296;
      const lift=scale*[.198,.123,.067][layer]*(.68+.49*rand());
      const bend=.069*scatter()-.031*crest,lean=.105*scatter()+.108*crest;
      const width=(.85+.63*rand())*5.3/count;
      const shade=.106*scatter();
      wisp(a,from,to,width,lift,bend,lean,shade,false);
      for(let k=0;k<5;k++){
        const da=width*1.51*scatter();
        wisp(a+da,from+.07,to+.123*scatter(),.0022+rand()*.009,
          lift*(.94+.21*rand()),bend+scatter()*.028,lean+.61*da,shade+.13*scatter(),true);
      }
    }
  }
  // Longer cheek hairs form a shallow S as they lift away from the
  // cheekbone. The short nap remains visible between the curled ends.
  for(const side of [-1,1]){
    for(const [a,end,reach,curl] of [
      [1.34,1.78,.156,.106],[1.515,1.696,.266,.126],
      [1.666,1.887,.345,.098],[1.812,1.763,.293,.011],
      [1.995,1.927,.317,-.035],[2.15,1.843,.282,-.082],
      [2.285,1.865,.195,-.118]
    ]){
      const drift=.047*scatter();
      for(let j=0;j<11;j++){
        const shift=j===0?0:.158*scatter();
        const span=j===0?.175:j<4?.062:.003+rand()*.014;
        wisp(side*(a+shift),.864+rand()*.218,end+.143*scatter(),span,
          reach+.056*scatter(),side*.082,drift-.074*side,.062*scatter(),j>=4,curl+.079*scatter());
      }
    }
  }
  const geo=new T.BufferGeometry();
  for(const [name,data,size] of [["position",position,3],["normal",normals,3],["tint",tint,3],["uv",uv,2]]){
    geo.setAttribute(name,new T.Float32BufferAttribute(data,size));
  }
  geo.setIndex(index);
  mesh(face,geo,fur);
  return grain;
}

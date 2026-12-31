"use strict";

// A single cutout shared by the maple crown. The leaf folds along its
// midrib in 3D and each lobe has a little serration and a backlit vein.
function autumnCrown(s){
  const {T,V,scene,mesh,texture,blend}=s;
  const {sin,cos}=Math;
  const art=texture(256,256,c=>{
    c.translate(128,166);
    c.lineCap="round";
    c.strokeStyle="#e99c5f";c.lineWidth=3;
    c.beginPath();c.moveTo(0,0);c.quadraticCurveTo(-3,39,11,86);c.stroke();
    for(let j=-3;j<=3;j++){
      c.save();c.rotate(j*.635);
      const len=[163,145,129,76][Math.abs(j)];
      c.scale(len/148,len/148);
      const g=c.createLinearGradient(0,0,0,-148);
      g.addColorStop(0,"#a28882");g.addColorStop(.49,"#ecdbcc");g.addColorStop(1,"#ffffdd");
      c.fillStyle=g;c.beginPath();c.moveTo(0,6);
      for(const side of [-1,1]){
        const edge=[[18,20],[17,27],[27,42],[22,40],[29,57],[23,55],[28,73],
          [21,69],[22,88],[17,84],[14,105],[10,102],[0,148]];
        if(side>0)edge.reverse();
        for(const [x,y] of edge)c.lineTo(side*x,-y);
      }
      c.closePath();c.fill();
      c.strokeStyle="#fffdee9c";c.lineWidth=1.5;
      c.beginPath();c.moveTo(0,0);c.lineTo(0,-138);c.stroke();
      c.lineWidth=.94;
      for(let i=0;i<5;i++)for(const side of [-1,1]){
        const y=16+14*i;
        c.beginPath();c.moveTo(0,-y);c.lineTo((23-i)*side,-y-22);c.stroke();
      }
      c.restore();
    }
  });
  s.mapleArt=art;
  const p=[],uv=[],tint=[],idx=[];
  function add(root,u,v,dye){
    const k=p.length/3;
    for(let j=0;j<=2;j++)for(let i=-1;i<=1;i++){
      const a=root.clone().addScaledVector(u,j*.55-.08).addScaledVector(v,i*1.1);
      a.y+=u.length()*(.095*j*j-.18*i*i);
      p.push(a.x,a.y,a.z);uv.push(.5+i*.5,j*.5);
      tint.push(...dye);
      const n=k+j*3+i+1;
      if(i>-1&&j)idx.push(n-4,n-3,n-1,n-3,n,n-1);
    }
  }
  function finish(){
    const geo=new T.BufferGeometry();
    for(const [name,a,n] of [["position",p,3],["uv",uv,2],["tint",tint,3]])
      geo.setAttribute(name,new T.Float32BufferAttribute(a,n));
    geo.setIndex(idx);geo.computeVertexNormals();
    mesh(scene,geo,s.material("MAPLE",art)).layers.set(1);
  }
  return {add,finish};
}

// Folded lily pads with a radial split and overlapping whorls of petals.
function pondLotuses(s){
  const {scene,mesh,group,grid,ball,bake,glow,blend}=s;
  const {PI,cos,sin,pow}=Math;
  const groups=[];
  for(const [cx,cz] of [[2.21,5.44],[-4.94,-2.19],[-3.73,-5.15]]){
    const pads=group(scene,cx,0,cz);
    for(let j=0;j<10;j++){
      const a=j*2.4+cx,r=.278*Math.sqrt(j);
      const x=r*cos(a),z=r*sin(a)*.84;
      const radius=.23+.085*cos(a*2.1);
      const color=blend(0x12536a,0x65a668,.45+.38*cos(j*4.5));
      mesh(pads,grid(40,6,(u,v)=>{
        const b=u*6.01+a;
        const w=v*radius*(1+.056*sin(6*b)+.026*sin(13*b));
        return [x+w*cos(b),.014+.004*j+.027*v**3*(1+.54*sin(4*b)),z+.86*w*sin(b)];
      },(u,v)=>blend(color,0xbfe983,.29*v**6+.16*(Math.round(u*40)%4===0))),"PAD");
      if(j!==0&&j!==5)continue;
      const flower=group(pads,x,.058,z),size=j===0?1:.68;
      flower.scale.setScalar(size);
      for(let k=0;k<21;k++){
        const b=k*2.4,fold=k/20;
        mesh(flower,grid(4,8,(u,v)=>{
          const t=u*2-1;
          const width=.069*t*pow(sin(v*PI),.76);
          const reach=(.239-.165*fold)*v+.026*sin(v*PI);
          return [reach*cos(b)-width*sin(b),.021+(.055+.154*fold)*v+.066*v**3+.027*t*t*sin(v*PI),reach*sin(b)+width*cos(b)];
        },(u,v)=>blend(0xffedd0,0xe74a88,.23*fold+.74*v*v+.16*Math.abs(2*u-1))),"PETAL");
      }
      ball(flower,0,.14,0,.061,.058,.061,0xffc352,"PAINT",8);
    }
    // The glow is attached after baking, so it rides with its flower.
    const blooms=pads.children.filter(child=>child.isGroup).map(g=>g.position.clone());
    bake(pads);
    for(const [i,bloom] of blooms.entries()){
      const size=i===0?1:.68;
      glow(pads,bloom.x,.258,bloom.z,.9*size,.68*size,0xff9673,.43);
    }
    groups.push({pads,base:{x:cx,z:cz},float:lanternMotion()});
  }
  return (t,dt)=>{
    for(const {pads,base,float} of groups){
      const m=float(t,dt,base,1.22,s.waterHits);
      pads.position.set(base.x+m.x,.007+m.y*.57,base.z+m.z);
      pads.rotation.z=m.sx*.49;
      pads.rotation.x=-m.sz*.49;
    }
  };
}

// Tufts, creeping moss, exposed roots and young fiddleheads along the
// waterline. Use a separate random stream so this detail never changes
// the layout of the distant shrine or lanterns.
function mossBank(s){
  const {scene,mesh,group,grid,line,ball,bake,blend,V,T}=s;
  const {PI,sin,cos,sqrt,abs,pow}=Math;
  let seed=617;
  const rand=()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296);
  const bank=group(scene),pos=[],colors=[],idx=[];
  function sprig(x,y,z,dx,dy,dz,w,c){
    // Keep tall fronds from growing over the letter tray (courier.js).
    if(x>.08&&x<1.36&&z>1.62&&z<2.5&&y+Math.max(0,dy)>.36)return;
    const k=pos.length/3;
    const d=Math.hypot(dx,dy)+.001;
    const sx=dy*w/d,sy=-dx*w/d;
    for(const [t,f,l] of [[0,0,.05],[.48,1,.18],[.53,0,.36],[.45,-1,.07],[1,0,.46]]){
      pos.push(x+t*dx+sx*f,y+dy*t+sy*f+.19*abs(dy)*sin(t*PI),z+dz*t+w*(f===0?.5:0));
      colors.push(...blend(c,0xc6d970,l));
    }
    idx.push(k,k+1,k+2,k,k+2,k+3,k+1,k+4,k+2,k+2,k+4,k+3);
  }
  const edge=x=>1.1+1.224*sqrt(Math.max(0,1-((x-2.22)/1.962)**2))+.058*sin(x*8)+.051*cos(x*17);
  for(let j=0;j<102;j++){
    const x=.31+j*.038,z=edge(x)+.082*(rand()-.4);
    const r=.063+.17*rand();
    const y=.077+.058*sin(x*5.1)+.086*rand();
    const rock=ball(bank,x,y,z,r*1.72,r*.68,r,blend(0x142036,0x455368,rand()),"RIVERSTONE",8);
    rock.rotation.y=rand()*2;
    rock.rotation.z=.26*sin(5*x+3*z);
    // Break up repeated rounded stones with shallow planes and fine seams.
    const stone=rock.geometry.attributes.position;
    for(let k=0;k<stone.count;k++){
      const a=stone.getX(k),b=stone.getY(k),f=stone.getZ(k);
      const crag=1+.11*sin(a*6+b*3+z*11)+.074*cos(f*6+x*17);
      stone.setXYZ(k,a*crag,Math.min(.74,b*crag),f*crag);
    }
    rock.geometry.computeVertexNormals();
    if(j%4===0)continue;
    const c=blend(0x10434a,0x528244,rand());
    const h=Math.min(.31,y+.56*r);
    ball(bank,x,h,z-.032,r*1.56,r*.46,r*1.06,c,"MOSS",9);
    for(let n=0;n<21;n++){
      const a=rand()*6.28,f=sqrt(rand()),b=f*r;
      const px=x+cos(a)*b*1.42,pz=z-.032+sin(a)*b;
      const py=h+.41*r*sqrt(1-f*f);
      sprig(px,py,pz,.054*(rand()-.45),.022+rand()*.067,.036*rand(),.007+.009*rand(),c);
      if(n<3)ball(bank,px,py+.009,pz,.012,.01,.011,n===1?0xeab24e:0xe0ce8c,"PAINT",4);
    }
    if(j%3===1){
      const count=3+Math.floor(rand()*6);
      const az=z+.92*r;
      for(let n=0;n<count;n++){
        const dx=.022*sin(j+n*.74);
        const py=h+.02-n*.031;
        if(py<.012)break;
        sprig(x+dx,py,az,n%2?.062:-.062,-.047,.042,.026,0x408049);
      }
    }
  }
  for(const [x,z,sign] of [[.33,1.48,-1],[4.19,1.64,1],[.86,2.05,-1],[3.62,1.96,1]]){
    const foot=x+.144*sign;
    line(bank,[[x,.246,z-.49],[foot,.232,z-.057],[foot+.224*sign,.148,z+.07],
      [foot+.294*sign,.091,z+.174],[foot+.379*sign,-.016,z+.257]],
      t=>.069*(1-t)+.009,0x352335,"BARK",17,7);
    for(let n=0;n<17;n++){
      const t=rand();
      const dx=foot+sign*.495*t,dz=z-.09+.39*t+.19*(rand()-.46);
      const r=.068+.118*rand();
      ball(bank,dx,.15*(1-t),dz,r*1.21,r*.87,r,0x213547,"STONE",9);
      ball(bank,dx,.15*(1-t)+.061,dz,r*1.26,r*.69,r*.985,blend(0x10535b,0x486638,rand()),"MOSS",9);
    }
    for(let j=0;j<8;j++){
      const dx=(rand()-.37)*sign*.82,h=rand()*.32+.14;
      for(let m=0;m<14;m++){
        const u=m/14;
        const px=x+u*dx,py=.216+h*sin(2.25*u),pz=z+u*.19;
        for(let d of [-1,1])sprig(px,py,pz,(.1*d+.036*dx)*(1-.75*u),.073*(1-.6*u)-.026*u,.06*d,.014*(1-.58*u),blend(0x11525c,0x548f4b,rand()));
      }
    }
  }

  // Bind fine ground cover to the same sloping lip as the planted paws.
  // Broad leaves alternate with sprays of bronze-tipped grass.
  for(let i=0;i<158;i++){
    const x=.29+rand()*3.89;
    const r=.62+.296*rand(),d=(x-2.22)/1.962;
    if(Math.abs(d)>r)continue;
    const z=1.09+1.224*sqrt(r*r-d*d);
    const y=.305-.34*pow(r,12);
    const tall=abs(x-2.21)>1.35||x>1.83&&x<2.34;
    const scale=(tall?.128:.058)*(.55+rand());
    const green=blend(0x104145,0x5b8843,rand());
    for(let k=0;k<9;k++){
      const a=2.4*k+i*.71;
      const len=scale*(.39+rand());
      sprig(x,y,z,.71*cos(a)*len,len*(1+.34*sin(a)),sin(a)*len,.007+rand()*.009,green);
    }
  }
  for(const [x,z,side] of [[.71,1.71,-1],[1.18,2.064,-1],[2.32,2.25,1],[3.47,2.05,1],[3.97,1.72,1]]){
    for(let j=0;j<4;j++){
      const stem=x+side*(j-.8)*.08,reach=(.22+.22*rand())*side;
      const h=.11+.18*rand(),pitch=.04+.15*rand();
      for(let k=0;k<10;k++){
        const t=k/10,px=stem+t*reach,py=.176+h*sin(t*2.68);
        for(const d of [-1,1]){
          const r=(1-.82*t)*.116;
          sprig(px,py,z+t*pitch,r*(d+.37*side),r*(.57-t*.81),.074*d,.017-.009*t,
            blend(0x12555a,0x8ab052,.12+.42*t));
        }
      }
    }
  }
  const geo=new T.BufferGeometry();
  geo.setAttribute("position",new T.Float32BufferAttribute(pos,3));
  geo.setAttribute("tint",new T.Float32BufferAttribute(colors,3));
  geo.setIndex(idx);geo.computeVertexNormals();
  mesh(scene,geo,"HERB").layers.set(1);
  bake(bank);
}

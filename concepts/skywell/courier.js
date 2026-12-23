"use strict";

// The guardian keeps the table's post. A note waiting for the viewer stands on a
// lacquer tray beside its paw with its title written on it, and the viewer's
// abilities hang by name from the maple, and the one pointed at grows to show its
// cost. The page sets `data-notes` and `data-slips` on the body. Invisible
// buttons (#note-spot, `#slips.strung button` on a wide screen, #slip-spot on a
// narrow one) follow the papers on screen.
function foxCourier(s){
  const {T,scene,view,camera,V,group,mesh,grid,line,ball,box,glow,bake,blend}=s;
  const {sin,cos,PI,min,max,exp,abs}=Math;
  const doc=view.document,body=doc.body;
  const reader=V(-3.4,2.1,15);
  const ink="#33180f",red="#a5231f";

  // A sheet of washi with its own picture. Only a change of words redraws it.
  function sheet(w,h,paint){
    const canvas=doc.createElement("canvas");
    canvas.width=w;canvas.height=h;
    const map=new T.CanvasTexture(canvas);
    map.anisotropy=min(8,s.renderer.capabilities.getMaxAnisotropy());
    const material=s.material("WASHI",map);
    let shown;
    return {material,write(words,...rest){
      const key=JSON.stringify([words,rest,doc.fonts?.status]);
      if(shown===key)return;
      shown=key;
      const c=canvas.getContext("2d");
      c.setTransform(1,0,0,1,0,0);
      c.fillStyle="#f3e3c2";c.fillRect(0,0,w,h);
      for(let i=0;i<w*h/900;i++){
        const x=(i*197.3)%w,y=(i*91.7+i*i*.37)%h,a=i*2.4;
        c.strokeStyle=i%3?"#fff8e455":"#99683a30";c.lineWidth=1;
        c.beginPath();c.moveTo(x,y);c.quadraticCurveTo(x+9*cos(a)+3,y+9*sin(a),x+17*cos(a+.5),y+17*sin(a+.5));c.stroke();
      }
      paint(c,w,h,words,...rest);
      map.needsUpdate=true;
    }};
  }
  // The largest size at which the words fit, on as many lines as allowed.
  function fit(c,words,width,height,most,lines=1){
    for(let size=most;;size-=2){
      c.font="700 "+size+"px Garamond, Georgia, serif";
      const rows=[""];
      for(const word of words.split(/\s+/)){
        const longer=(rows.at(-1)+" "+word).trim();
        if(rows.at(-1)&&c.measureText(longer).width>width)rows.push(word);
        else rows[rows.length-1]=longer;
      }
      if(size<=20||rows.length<=lines&&rows.length*size*1.02<=height&&rows.every(row=>c.measureText(row).width<=width))return {rows,size};
    }
  }

  // A low lacquer tray on the moss, set out when there is post. Letters lean on its back rail.
  const tray=group(scene,.72,.3,1.93);
  tray.rotation.y=-.17;
  box(tray,0,.055,0,1.06,.035,.42,0x5a1420,"SILK");
  for(const z of [-.205,.205])box(tray,0,.09,z,1.08,.055,.022,0x7a1a24,"SILK");
  for(const x of [-.53,.53])box(tray,x,.09,0,.022,.055,.42,0x7a1a24,"SILK");
  for(const z of [-.205,.205])box(tray,0,.122,z,1.1,.012,.03,0xe0a44e,"METAL");
  for(const x of [-.53,.53])box(tray,x,.122,0,.03,.012,.44,0xe0a44e,"METAL");
  for(const x of [-.42,.42])for(const z of [-.13,.13])box(tray,x,.0,z,.09,.12,.06,0x3a0f1a,"SILK");
  bake(tray);
  // Moss and grass close over its feet.
  const tuft=group(scene,.72,.25,1.93);
  for(let i=0;i<34;i++){
    const side=i%3,x=side===0?-.62+.05*sin(i):side===1?.62+.05*cos(i):-.6+1.2*((i*.37)%1),z=side<2?-.2+.45*((i*.61)%1):.27+.05*sin(i*3);
    const tall=.13+.1*((i*.73)%1),lean=.08*sin(i*2.1);
    mesh(tuft,grid(1,4,(u,v)=>[x+(u-.5)*.035*(1-v)+lean*v*v,tall*v,z+.05*v*cos(i)],
      (u,v)=>blend(0x174b3c,i%4?0x6fae62:0xb9b45a,v)),"HERB");
  }
  bake(tuft);

  const letters=[0,1,2].map(j=>{
    const note=group(scene,.72+.1*j,.4+.03*j,1.95-.075*j),page=sheet(512,300,(c,w,h,words)=>{
      const edge=c.createLinearGradient(0,0,w,0);
      for(const [at,shade] of [[0,"#8a552e55"],[.05,"#8a552e00"],[.331,"#8a552e00"],[.334,"#7a4a2a66"],[.34,"#fff6"],[.36,"#fff0"],[.664,"#8a552e00"],[.667,"#7a4a2a66"],[.673,"#fff6"],[.7,"#fff0"],[.95,"#8a552e00"],[1,"#8a552e66"]])edge.addColorStop(at,shade);
      const text=fit(c,words,w-88,h-104,104,2);
      c.fillStyle=ink;c.textAlign="center";c.textBaseline="middle";
      text.rows.forEach((row,i)=>c.fillText(row,w/2,h*.45+(i-(text.rows.length-1)/2)*text.size));
      // One brush stroke under the words, and the sender's seal.
      c.fillStyle=red;c.beginPath();c.moveTo(70,h-52);c.quadraticCurveTo(w*.45,h-66,w-150,h-50);c.quadraticCurveTo(w*.4,h-52,70,h-45);c.fill();
      c.beginPath();c.arc(w-72,h-52,27,0,7);c.fill();
      c.strokeStyle="#f0b79c";c.lineWidth=4;c.beginPath();c.arc(w-72,h-52,16,.5,5.6);c.stroke();
      c.fillStyle=edge;c.fillRect(0,0,w,h);
    });
    // Folded in three, so it stands with a slight zigzag.
    mesh(note,grid(12,6,(u,v)=>[(u-.5)*.96,v*.56,.03*abs(((u*3)%2)-1)-.012*sin(PI*v)],0xffffff),page.material);
    note.rotation.set(-.3,-.19+.07*j,-.13*j,"YXZ");
    const light=glow(scene,.6,.62,2.05,1.5,1.05,0xffb75e,0);
    return {note,light,page,home:note.position.clone(),shown:0};
  });

  // Seven slips, each on its own cord, knotted round the lowest bough above it.
  const slipMaterial=()=>sheet(112,512,(c,w,h,words,ready)=>{
    c.fillStyle=red;c.fillRect(0,0,w,26);c.fillRect(0,h-18,w,18);
    c.fillStyle="#2a120c";c.beginPath();c.arc(w/2,13,6,0,7);c.fill();
    c.save();c.translate(w/2+2,h/2+4);c.rotate(PI/2);
    const text=fit(c,words,h-78,w-12,74,1);
    c.textAlign="center";c.textBaseline="middle";c.fillStyle=ink;
    text.rows.forEach((row,i)=>c.fillText(row,0,(i-(text.rows.length-1)/2)*text.size));
    c.restore();
    if(!ready){c.fillStyle="#4a3d5490";c.fillRect(0,0,w,h)}
  });
  function hold(x){
    let best;
    for(const {points,r} of s.boughs||[]){
      const curve=new T.CatmullRomCurve3(points);
      for(let u=0;u<=1;u+=.005){
        const p=curve.getPoint(u);
        if(abs(p.x-x)<.015&&p.z>-3&&p.z<-2&&p.y>4.5&&(!best||p.y<best.p.y))best={p,r:r*(1-.66*u),along:curve.getTangent(u)};
      }
    }
    return best;
  }
  const middle=V(-1.58,3.95,-2.6);
  const slips=Array.from({length:7},(_,j)=>{
    const x=middle.x+(j-3)*.392,bough=hold(x)||{p:V(x,5.1,-2.6),r:.05,along:V(1,0,0)};
    const cord=group(scene,bough.p.x,bough.p.y,bough.p.z);
    // Three turns of cord round the bark, and the loose ends of the knot.
    for(let k=-1;k<2;k++){
      const turn=s.ring(cord,bough.along.x*.03*k,bough.along.y*.03*k,bough.along.z*.03*k,bough.r+.014,.014,0xc52f2a,"SILK",18);
      turn.quaternion.setFromUnitVectors(V(0,0,1),bough.along.clone().normalize());
    }
    line(cord,[[0,-bough.r,bough.r*.5],[-.05,-bough.r-.07,.05],[-.07,-bough.r-.17,.04]],.01,0xc52f2a,"SILK",5,4);
    line(cord,[[0,-bough.r,bough.r*.5],[.05,-bough.r-.05,.05],[.09,-bough.r-.13,.04]],.01,0xc52f2a,"SILK",5,4);
    const swing=group(cord,0,-bough.r,0);
    const top=4.62+.1*sin(j*2.4),drop=max(.12,bough.p.y-bough.r-top);
    line(swing,[[0,0,0],[.006,-drop*.5,.004],[0,-drop-.03,0]],.0105,0xc52f2a,"SILK",8,5);
    const page=slipMaterial();
    const paper=group(swing,0,-drop,0);
    mesh(paper,grid(3,14,(u,v)=>[(u-.5)*.33,-1.5*(1-v),.05*sin((1-v)*3.4+j)*(1-v)],0xffffff),page.material);
    return {cord,swing,paper,page,drop};
  });
  const lit=glow(scene,middle.x,middle.y,middle.z+.2,3.6,2.2,0xffc06a,0);

  // The wide screen's slips. Each is a paper on a cord from a real bough, with the
  // page's button laid over it. The one pointed at grows and turns up its cost.
  const DEPTH=.6,TOP=4.66,GAP=.045;
  const SIZE={ability:[.365,1.5],tag:[.295,.92]};
  const hungSheet=kind=>sheet(kind==="tag"?112:128,kind==="tag"?346:524,(c,w,h,name,hint,ready)=>{
    c.fillStyle=red;c.fillRect(0,0,w,24);c.fillRect(0,h-16,w,16);
    c.fillStyle="#2a120c";c.beginPath();c.arc(w/2,12,6,0,7);c.fill();
    c.textAlign="center";c.textBaseline="middle";
    const down=(words,x,most,lines,colour,width)=>{
      c.save();c.translate(x,h/2+4);c.rotate(PI/2);
      const text=fit(c,words,h-68,width,most,lines);
      c.fillStyle=colour;
      text.rows.forEach((row,i)=>c.fillText(row,0,(i-(text.rows.length-1)/2)*text.size));
      c.restore();
    };
    if(!hint)down(name,w/2,kind==="tag"?60:80,1,ink,w-14);
    else{
      down(name,w*.64,66,1,ink,w*.56);
      down(hint,w*.2,34,1,"#7a3e28",w*.3);
    }
    if(!ready){c.fillStyle="#4a3d5496";c.fillRect(0,0,w,h)}
  });
  const hung={ability:[],tag:[]};
  function make(kind){
    const [w,h]=SIZE[kind];
    const cord=group(scene);
    line(cord,[[0,0,0],[0,-.5,0],[0,-1,0]],.0105,0xc52f2a,"SILK",2,5);
    const knot=s.ring(scene,0,0,0,.06,.014,0xc52f2a,"SILK",18);
    const page=hungSheet(kind);
    const paper=group(scene);
    // Only the main camera sees the paper. In the water it broke into pale blocks.
    const strip=grid(3,14,(u,v)=>[(u-.5)*w,-h*(1-v),.05*sin((1-v)*3.4)*(1-v)],0xffffff);
    mesh(paper,strip,page.material).layers.set(2);
    const light=glow(scene,0,0,0,w*2.2,h*1.2,0xffc06a,0);
    const item={cord,knot,paper,page,light,w,h,grow:0,hang:0,size:1};
    item.show=on=>{cord.visible=knot.visible=paper.visible=on;if(!on){light.visible=false;item.grow=item.hang=0}};
    // Unrolling uncovers the words from the top. It never squeezes them.
    const {uv}=strip.attributes,flat=uv.array.slice();
    item.unroll=size=>{
      const k=item.hang>.995?1:max(.02,item.hang);
      paper.scale.set(size,size*k,size);
      item.size=size;
      if(item.open===k)return;
      item.open=k;
      for(let i=1;i<flat.length;i+=2)uv.array[i]=1-(1-flat[i])*k;
      uv.needsUpdate=true;
    };
    item.show(false);
    hung[kind].push(item);
    return item;
  }
  // Somewhere on the maple to tie a cord: the lowest twig above the slip, or the
  // closest one there is.
  let twigs;
  const q=V();
  const onScreen=point=>{q.copy(point).project(camera);return [(q.x+1)*.5*view.innerWidth,(1-q.y)*.5*view.innerHeight]};
  function knotFor(top){
    twigs||=(s.boughs||[]).flatMap(({points})=>{
      const curve=new T.CatmullRomCurve3(points);
      return Array.from({length:41},(_,i)=>curve.getPoint(i/40));
    }).filter(point=>point.z>-5.3&&point.z<-1.2&&point.y>top.y+.25);
    const [x,y]=onScreen(top);
    let best,least=1e9;
    for(const point of twigs){
      const [sx,sy]=onScreen(point);
      if(sy>y-12||sy<-10)continue;
      const cost=abs(sx-x)*6+(y-sy);
      if(cost<least){least=cost;best=point}
    }
    return best||V(top.x,top.y+2.4,top.z);
  }
  let held="";
  const down=V(0,-1,0),way=V();
  function strung(t,dt,wall,calm,rate){
    const buttons=wall<.45?[...doc.querySelectorAll("#slips.strung:not([hidden]) button")]:[];
    const counts={ability:0,tag:0};
    const items=buttons.map(node=>{
      const kind=node.classList.contains("tag-slip")?"tag":"ability";
      const item=hung[kind][counts[kind]++]||make(kind);
      return {node,item,kind};
    });
    // Paper that is no longer wanted rolls up to its cord before it goes.
    for(const kind in hung)hung[kind].forEach((item,i)=>{
      if(i<counts[kind]||!item.paper.visible)return;
      item.light.visible=false;
      item.hang-=item.hang*rate(13);
      item.unroll(item.size);
      if(calm||item.hang<.03)item.show(false);
    });
    if(!items.length){held="";return}
    let x=-2.3-items.reduce((sum,{item})=>sum+item.w+GAP,-GAP)/2;
    const key=view.innerWidth+"x"+view.innerHeight+":"+items.length;
    const retie=key!==held;held=key;
    items.forEach(({node,item,kind},j)=>{
      const {cord,knot,paper,page,light,w,h}=item;
      const over=node.matches(":hover,:focus-visible");
      const ready=!node.disabled,cost=node.querySelector("small")?.textContent||"";
      const name=node.querySelector("strong")?.textContent||"";
      page.write(name,over?cost:"",ready);
      // A new name comes on fresh paper, which unrolls.
      if(item.name!==name){item.name=name;item.hang=0}
      item.hang+=(1-item.hang)*(calm?1:rate(9));
      item.show(true);
      const cx=x+w/2;x+=w+GAP;
      const rest=TOP+.09*sin(j*2.4)-(kind==="tag"?.08:0);
      item.grow+=((over&&kind!=="tag"?1:0)-item.grow)*(calm?1:rate(11));
      const size=1+.6*item.grow,depth=DEPTH+.3*item.grow;
      const top=V(cx,rest,depth);
      if(retie||!item.tie)item.tie=knotFor(V(cx,rest,DEPTH));
      way.copy(top).sub(item.tie);
      cord.position.copy(item.tie);
      cord.scale.set(1,way.length(),1);
      cord.quaternion.setFromUnitVectors(down,way.normalize());
      knot.position.copy(item.tie);
      paper.position.copy(top);
      item.unroll(size);
      const still=calm?0:1-item.grow;
      paper.rotation.set(0,still*(-.05+.14*sin(t*.7+j*1.7)),still*(.022*sin(t*1.05+j*.8)+.1*s.gust.value*sin(t*3+j)));
      light.visible=ready&&over;
      light.position.set(cx,rest-h*size/2,depth-.05);
      light.material.opacity=.22;
      spot(node,cx,rest-h*size/2,depth,w*size,h*size);
    });
  }

  const p=V();
  function spot(node,x,y,z,w,h){
    if(!node)return;
    p.set(x,y,z).applyMatrix4(camera.matrixWorldInverse);
    const unit=view.innerHeight*.5*camera.projectionMatrix.elements[5]/-p.z;
    p.applyMatrix4(camera.projectionMatrix);
    // Whole pixels, so a button does not shimmer as the camera drifts.
    node.style.transform="translate3d("+Math.round((p.x+1)*.5*view.innerWidth)+"px,"+Math.round((1-p.y)*.5*view.innerHeight)+"px,0) translate(-50%,-50%)";
    node.style.width=Math.round(max(44,w*unit))+"px";
    node.style.height=Math.round(max(44,h*unit))+"px";
  }
  const count=key=>Number(body.dataset[key]||0);
  const words=node=>{try{return JSON.parse(node?.dataset.words||"[]")}catch{return []}};
  function update(t,dt,wall,calm){
    const rate=k=>calm?1:1-exp(-dt*k);
    const wish=body.dataset.fox==="rest"?-1:body.dataset.fox==="up"||body.dataset.fight||count("notes")?1:0;
    s.mood.value+=(wish-s.mood.value)*rate(1.7);
    const dawn=Number(body.dataset.dawn||0);
    s.dawn.value+=(dawn-s.dawn.value)*rate(.85);
    const notes=wall>.45?0:count("notes");
    strung(t,dt,wall,calm,rate);
    const noteSpot=doc.getElementById("note-spot"),slipSpot=doc.getElementById("slip-spot");
    const over=noteSpot?.matches(":hover,:focus-visible"),titles=words(noteSpot);
    letters.forEach((letter,j)=>{
      const {note,light,home,page}=letter;
      if(j<notes&&titles[j])page.write(titles[j]);
      letter.shown+=((j<notes?1:0)-letter.shown)*rate(3.2);
      const k=letter.shown,off=1-k;
      note.visible=k>.02;light.visible=note.visible&&!j;
      // It comes down on the air, tips upright and settles against the rail.
      note.position.set(home.x-1.5*off*off,home.y+2.3*off+(over&&!j?.035:0),home.z+.5*off);
      note.rotation.x=-.3-1.1*off+.012*sin(t*1.3+j)*(calm?0:1);
      note.rotation.z=-.13*j+.8*off;
      light.material.opacity=k*(.13+.035*sin(t*2.2)+(over?.2:0));
    });
    tray.visible=tuft.visible=letters.some(letter=>letter.note.visible);
    if(notes)spot(noteSpot,.72,.7,1.93,1.15,.8);
    const list=words(slipSpot),shown=wall<.45&&count("slips")>0?min(slips.length,list.length):0;
    const near=slipSpot?.matches(":hover,:focus-visible"),first=(slips.length-shown)>>1;
    slips.forEach(({cord,swing,paper,page},j)=>{
      const item=list[j-first];
      cord.visible=!!item&&j-first<shown;
      if(!cord.visible)return;
      page.write(item[0],item[1]);
      if(calm)return;
      swing.rotation.z=.03*sin(t*1.05+j*.8)+.2*s.gust.value*(1+.3*sin(t*4+j));
      swing.rotation.x=.03*sin(t*.83+j*1.9);
      paper.rotation.z=.025*sin(t*1.6+j*1.3);
      paper.rotation.y=-.08+.2*sin(t*.7+j*1.7);
    });
    lit.visible=shown>0;
    lit.material.opacity=near?.17:0;
    if(shown)spot(slipSpot,middle.x+(shown%2?0:-.2),middle.y-.08,middle.z,shown*.392+.1,1.75);
  }
  return {update,reader,waiting:()=>count("notes")>0};
}

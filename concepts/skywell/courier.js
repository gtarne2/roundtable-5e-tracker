"use strict";

// The guardian keeps the table's post. Notes waiting for the viewer lie folded
// at its paws, and the viewer's paper slips hang from the maple. The page sets
// `data-notes` and `data-slips` on the body; both props stay away without them.
// Their invisible buttons (#note-spot, #slip-spot) follow them on screen.
function foxCourier(s){
  const {T,scene,view,camera,V,group,mesh,grid,line,ball,glow,blend,bake,ease,mix}=s;
  const {sin,cos,PI,min,max,exp}=Math;
  const doc=view.document,body=doc.body;
  const reader=V(-3.4,2.1,15);

  // Three folded sheets with a wax seal, fanned on the moss before the paws.
  const sheets=[0,1,2].map(j=>{
    const note=group(scene,.55+.3*j,.5,3.02-.05*j);
    const fold=(sign)=>mesh(note,grid(6,4,(u,v)=>[(u-.5)*.86,(v-.5)*.56+(sign>0?.012:0),.02*sin(PI*u)+sign*.012],
      (u,v)=>blend(0xd9b98c,[1.08,1.02,.87],.45+.55*sin(PI*min(1,max(0,v))))),"PAINT");
    fold(-1);
    // The flap, a shade darker, points down to the seal.
    mesh(note,grid(10,5,(u,v)=>[(u-.5)*.86*(1-v),.28-.33*v,.035],(u,v)=>blend([.98,.88,.7],0xc79a68,v)),"PAINT");
    ball(note,0,-.05,.05,.078,.078,.022,0xb01d28,"PAINT",16);
    ball(note,0,-.05,.066,.044,.044,.014,0xe0525a,"PAINT",12);
    bake(note);
    note.rotation.set(-.62,-.22+.13*j,.1-.15*j,"YXZ");
    const light=glow(scene,note.position.x,.62,3.1,1.7,1.25,0xffcf73,0);
    return {note,light,home:note.position.clone(),shown:0};
  });

  // A cluster of narrow papers on red cord, tied to a low branch.
  const knot=group(scene,-.28,4.42,-1.6);
  line(knot,[[.9,.62,-.3],[.45,.12,-.1],[0,0,0],[-.52,.09,.05],[-1.02,.5,-.15]],.026,0xb22a24,"SILK",22,6);
  // Brushed columns on washi. One small picture serves every slip.
  const writing=s.texture(96,512,(c,w,h)=>{
    c.fillStyle="#f6e8c9";c.fillRect(0,0,w,h);
    c.fillStyle="#b3262a";c.fillRect(0,0,w,30);c.fillRect(0,h-22,w,22);
    c.strokeStyle="#4a2a24";c.lineCap="round";
    for(let y=62;y<h-58;y+=38)for(let k=0;k<4;k++){
      const a=y*3.1+k*2.3;
      c.lineWidth=3+2*sin(a);
      c.beginPath();c.moveTo(w*.5+17*sin(a),y+k*7);
      c.quadraticCurveTo(w*.5+8*cos(a*2),y+k*6-6,w*.5+19*cos(a),y+k*7+5);c.stroke();
    }
  });
  const script=new T.MeshBasicMaterial({map:writing,side:T.DoubleSide});
  const papers=Array.from({length:7},(_,j)=>{
    const x=-.75+.25*j,hang=group(knot,x,.24*x*x-.01,.03*(j%2));
    const long=.92+.16*sin(j*2.4);
    line(hang,[[0,.02,0],[.004,-.07,0],[0,-.15,0]],.011,0xcf3527,"SILK",5,4);
    mesh(hang,grid(3,12,(u,v)=>[(u-.5)*.185,-.14-long*(1-v),.045*sin((1-v)*4+j)],0xffffff),script);
    return hang;
  });
  const lit=glow(knot,0,-.62,.12,2.5,2,0xffc06a,.16);

  const p=V();
  function spot(node,x,y,z,w,h){
    if(!node)return;
    p.set(x,y,z).applyMatrix4(camera.matrixWorldInverse);
    const unit=view.innerHeight*.5*camera.projectionMatrix.elements[5]/-p.z;
    p.applyMatrix4(camera.projectionMatrix);
    node.style.transform="translate3d("+(p.x+1)*.5*view.innerWidth+"px,"+(1-p.y)*.5*view.innerHeight+"px,0) translate(-50%,-50%)";
    node.style.width=max(44,w*unit)+"px";
    node.style.height=max(44,h*unit)+"px";
  }
  const count=key=>Number(body.dataset[key]||0);
  function update(t,dt,wall,calm){
    const rate=k=>calm?1:1-exp(-dt*k);
    const wish=body.dataset.fox==="rest"?-1:body.dataset.fox==="up"||count("notes")?1:0;
    s.mood.value+=(wish-s.mood.value)*rate(1.7);
    const dawn=Number(body.dataset.dawn||0);
    s.dawn.value+=(dawn-s.dawn.value)*rate(.85);
    const notes=wall>.45?0:count("notes");
    const noteSpot=doc.getElementById("note-spot"),slipSpot=doc.getElementById("slip-spot");
    const over=noteSpot?.matches(":hover,:focus-visible");
    sheets.forEach((sheet,j)=>{
      const {note,light,home}=sheet;
      sheet.shown+=((j<notes?1:0)-sheet.shown)*rate(3.6);
      const k=sheet.shown;
      note.visible=light.visible=k>.02;
      // It comes down on the air and settles, then stirs with the breeze.
      note.position.set(home.x-1.3*(1-k)*(1-k),home.y+2.2*(1-k)+.02*sin(t*1.9+j)+(over?.05:0),home.z);
      note.rotation.z=.1-.15*j+.9*(1-k)+.03*sin(t*1.4+j*2);
      light.material.opacity=k*((j?0:.3)+.07*sin(t*2.6)+(over?.22:0));
    });
    if(notes)spot(noteSpot,.55+.15*(min(3,notes)-1),.55,3.05,1.05+.3*(min(3,notes)-1),.72);
    knot.visible=wall<.45&&count("slips")>0;
    if(knot.visible){
      const near=slipSpot?.matches(":hover,:focus-visible");
      papers.forEach((hang,j)=>{
        hang.rotation.z=.07*sin(t*1.25+j*.8)+.32*s.gust.value*(1+.3*sin(t*5+j));
        hang.rotation.y=.35*sin(t*.8+j*1.7);
      });
      lit.material.opacity=(near?.42:.16)+.03*sin(t*2);
      spot(slipSpot,knot.position.x,knot.position.y-.55,knot.position.z,2,1.5);
    }
  }
  return {update,reader,waiting:()=>count("notes")>0};
}

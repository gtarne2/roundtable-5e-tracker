"use strict";

// Each guide runs from the skin through a curved lock to a free tip.
// Broad hairs share the guide with the fine fibres along their edges.
// Keep them in one mesh so a lock doesn't cost an extra draw call.
function chestFur(s,root){
  const {T,V,mesh,grid,mix,ease,blend}=s;
  const {cos,sin,PI,min,max,abs,sqrt}=Math;
  const bib=grid(52,26,(u,v)=>{
    const a=2*PI*u,b=PI*(v-.5),r=cos(b)*(.991-.105*v+.042*sin(4*b));
    return [r*sin(a),1.19*sin(b),.944*r*cos(a)];
  },(u,v)=>blend(0xb1a1c1,0xfff5f2,ease(0,.746,v)));
  const throat=mesh(root,bib,"PELT");
  const guides=[],vertices=[],tint=[],uv=[],indices=[];
  let seed=9731;
  const rand=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296);
  const jitter=()=>rand()-.5;
  for(let layer=0;layer<4;layer++){
    const count=[14,15,19,22][layer];
    for(let i=0;i<count;i++){
      const a=3.957*((i+.5+.32*jitter())/count-.5);
      const x=sin(a),z=cos(a),side=abs(x);
      const length=[.89,.838,.769,.682][layer]*(1+.259*jitter())*(1-.083*side);
      const y=-.428+.205*layer+.127*side+.106*jitter();
      const sweep=.174*jitter()+x*(.132+.048*layer);
      const width=(.316-.032*layer)*(1+.476*jitter());
      const energy=12.4/length+3*jitter();
      const tone=blend(0xd6c7df,0xfff9ef,.643+.195*rand()+.056*layer);
      const guide={a,x,z,layer,y,sweep,length,energy,begin:vertices.length,
        dx:0,dz:0,dy:0,vx:0,vz:0,vy:0,phase:i*1.568+layer*3.6};
      // A rounded, fluted cross-section splits into finer tapering wisps.
      for(let strand=0;strand<5;strand++){
        const main=strand===0;
        const cols=main?9:1,rows=main?10:6;
        const offset=main?0:(strand%2?-1:1)*(.35+.61*rand());
        const drift=main?0:jitter()*.245;
        const size=main?1:.902+.17*rand();
        const tiny=.016+.071*rand();
        const origin=.187+.565*rand();
        for(let j=0;j<=rows;j++){
          const t=j/rows,q=t*size;
          const arc=sin(PI*t),r=width*(1-t)*(.72+1.14*arc);
          for(let k=0;k<=cols;k++){
            const u=k/cols,theta=2*PI*u;
            const across=main?sin(theta):offset+(2*u-1)*tiny;
            const ridge=main?cos(theta)*(.935+.093*cos(theta*3+q*2)):sqrt(max(0,1-offset*offset))+.192;
            const index=vertices.length;
            vertices.push({q,dx:across*r+drift*t*t,dz:r*.477*ridge+.005,
              nx:across*.426,nz:.846+.166*ridge,ny:-.124-.37*q+.125*arc});
            uv.push(origin+.028*across+.005*arc,.223+.427*q);
            const shade=(main?.943:1.025)+.067*ridge+.024*q;
            tint.push(...tone.map(c=>c*shade));
            if(j&&k)indices.push(index-cols-2,index-1,index-cols-1,index-1,index,index-cols-1);
          }
        }
      }
      guide.end=vertices.length;
      guides.push(guide);
    }
  }
  const hair=new T.BufferGeometry();
  const pos=new T.BufferAttribute(new Float32Array(3*vertices.length),3);
  const norm=new T.BufferAttribute(new Float32Array(3*vertices.length),3);
  for(const a of [pos,norm])a.setUsage(T.DynamicDrawUsage);
  hair.setAttribute("position",pos);
  hair.setAttribute("normal",norm);
  hair.setAttribute("uv",new T.Float32BufferAttribute(uv,2));
  hair.setAttribute("tint",new T.Float32BufferAttribute(tint,3));
  hair.setIndex(indices);
  mesh(root,hair,"PELT").frustumCulled=false;
  const last=V(),velocity=V(),drift=V();
  let lastTurn;
  return (p,dt,chest,head)=>{
    const c=chest.position;
    const height=.691+.309*p.rise;
    throat.position.copy(c);
    throat.scale.set(1+.032*p.breath,height,1);
    throat.rotation.copy(chest.rotation);
    // Inertia follows the collar. The tip is a damped spring driven in
    // the root's frame, so it trails a turn, catches up and settles.
    const reset=lastTurn===undefined||dt>.22||p.calm;
    const turn=head.rotation.y;
    if(reset)velocity.set(0,0,0);
    else if(dt>0){
      drift.copy(c).sub(last);
      drift.x+=.317*(turn-lastTurn);
      velocity.lerp(drift.divideScalar(dt).clampLength(0,3.5),1-Math.exp(-22*dt));
    }
    last.copy(c);lastTurn=turn;
    const steps=max(1,Math.ceil(dt*90)),h=dt/steps;
    for(const g of guides){
      const {x,z,y,layer,length,phase,energy}=g;
      const follow=.082+.086*layer;
      const a=g.a+follow*turn;
      const nx=sin(a),nz=cos(a);
      const spread=abs(x);
      const radius=.758-.211*y*y+.028*p.breath;
      const rx=c.x+nx*radius,rz=c.z+nz*radius;
      const ry=c.y+y*height+spread*.053+p.roll*nx*.75+follow*p.nod*.27;
      const breeze=(.038*sin(p.time*2.79+g.a*2)+.015*sin(p.time*4.91+phase))*(.52+p.breath*.42);
      // Air reaches the exposed cheek first and then rolls through the
      // outer locks. The inner coat stays sheltered behind the collar.
      const gust=p.wind*(.065+.028*layer)*(.77+.23*sin(phase+3.2*p.time))*(1-.36*x);
      const lag=.91+.25*sin(phase);
      const tx=breeze+gust-lag*.122*velocity.x-.045*turn+.10*p.reach*min(0,x);
      const ty=.28*gust-.122*velocity.y+.041*p.breath+.017*cos(p.time*2+phase);
      const tz=.052*p.breath-.126*velocity.z+.165*p.reach*max(0,-x);
      if(reset){g.dx=tx;g.dy=ty;g.dz=tz;g.vx=g.vy=g.vz=0}
      else for(let j=0;j<steps;j++){
        const damping=1.31*energy;
        g.vx+=h*(energy*energy*(tx-g.dx)-damping*g.vx);
        g.vy+=h*(energy*energy*(ty-g.dy)-damping*g.vy);
        g.vz+=h*(energy*energy*(tz-g.dz)-damping*g.vz);
        g.dx+=g.vx*h;g.dy+=g.vy*h;g.dz+=g.vz*h;
      }
      // The chin presses into the upper locks. The lower tips fan out
      // against the legs and shelf instead of scaling with the torso.
      const jaw=1-ease(.19,.69,abs(rx-head.position.x));
      const pressure=p.chinLoad*jaw*ease(0,.8,z);
      const press=ease(1.98,.96,head.position.y)*max(0,z);
      const curl=.373+.052*layer;
      const end=.029+.077*layer+.191*spread;
      const dy=length*(1-.084*press-.075*pressure);
      for(let i=g.begin;i<g.end;i++){
        const v=vertices[i],q=v.q,q2=q*q,mid=2*q*(1-q);
        const r=mid*curl+q2*end;
        const across=v.dx+g.sweep*q2;
        const out=r+v.dz+.061*q*spread;
        const Y=ry-dy*(.77*q+.23*q2)+g.dy*q2-.084*press*q-.137*pressure*mid;
        const floor=.054+.312*ease(.27,.678,spread)*max(0,z);
        const cushion=max(0,floor-Y);
        const X=rx+nx*out+nz*across+g.dx*q2+nx*(cushion*.42+press*.119*q+pressure*.099*mid);
        const Z=rz+nz*out-nx*across+g.dz*q2-nz*(.387*cushion+.098*press*q);
        // At rest the outer locks slide over the near wrist. The loft
        // varies by strand so their ends break up the shoulder outline.
        const overWrist=ease(.22,.47,X)*ease(.99,.71,X)*max(0,nz);
        const drape=overWrist*ease(.79,.32,Y)*ease(.06,.46,q);
        const loft=drape*(.22+.23*p.rest)*(.8+.23*sin(phase));
        pos.setXYZ(i,X,Y+cushion*.964+.072*loft,Z+loft);
        norm.setXYZ(i,nx*v.nz+nz*v.nx+q*g.dx,v.ny+.147*mid+q*g.dy,nz*v.nz-nx*v.nx+q*g.dz);
      }
    }
    pos.needsUpdate=norm.needsUpdate=true;
  };
}

"use strict";
// Keep fractional deadlines on high-refresh displays and discard missed
// frames after a stall. Animation still integrates actual elapsed time.
function framePacer(fps){
  let next;
  const period=1000/fps;
  return ms=>{
    if(!fps)return true;
    if(next!==undefined&&ms+.35<next)return false;
    next=(next===undefined||ms-next>=period?ms:next)+period;
    return true;
  };
}
function sceneScale(width,height,dpr,preset){
  // Budget pixels by area so a wide monitor keeps vertical detail.
  const budget=preset==="high"?4400000:preset==="eco"?1450000:2550000;
  return Math.min(1.5,dpr,4096/width,1920/height,Math.sqrt(budget/(width*height)));
}

function startShrine(view){
  const doc=view.document;
  const canvas=doc.createElement("canvas");
  const context=canvas.getContext("webgl2",{alpha:false,antialias:false,powerPreference:"high-performance"});
  if(!context)return false;
  const s=moonStage(view,canvas,context);
  const {T,scene,renderer,camera,clock,ease,mix,clamp,V}=s;
  camera.layers.enable(1);camera.layers.enable(2);
  const fox=moonFox(s);
  const flutter=foxMoth(s);
  const world=moonValley(s);
  const river=moonRiver(s);
  const bell=turnBell(s);
  const reactions=poolReactions(s);
  const lens=moonLens(s);
  const visitor=mapleVisitor(s);
  const rain=shrineRain(s);
  const courier=foxCourier(s);
  s.mood={value:0};
  const weatherMode=document.getElementById("weather");
  let wet=0;
  let splash=null;
  const splashPoint=V();
  let lastMove=-20,noticed=-20,litAt=-20,actorId;
  function attention(a,calm,dt){
    const weather=shrineWeather(a,ease);
    s.gust.value=Math.max(s.gust.value,calm?0:weather.breeze);
    const intensity=showerLevel(weatherMode.value,a,ease);
    wet=calm?0:wet+(intensity-wet)*(dt>0?1-Math.exp(-dt*.93):1);
    rain(wet);
    s.cover.value=calm?0:Math.max(weather.cover,wet*.84);
    if(view===window)weatherMix?.(wet,s.gust.value);
    s.meteor.value.set(calm?-1:weather.meteor,weather.drift);
    const leaf=visitor(a,calm);
    if(calm)return null;
    // With a note to deliver it looks out of the picture, at the reader.
    if(wall<.5&&courier.waiting())return {point:courier.reader,weight:.74};
    if(wall<.5&&splash){
      const age=a-splash.at;
      if(age>=0&&age<2.7)return {point:splashPoint,weight:splash.strength,splashAge:age};
    }
    const lamp=river.positionOf(actorId);
    // In a fight it keeps its eyes on whoever is acting.
    if(wall<.5&&lamp&&doc.body.dataset.fight)return {point:lamp,weight:.8};
    if(leaf?.weight)return leaf;
    const age=a-litAt;
    if(age>=0&&age<5.2&&wall<.5&&lamp&&lamp.z>2.1){
      return {point:lamp,weight:.78*ease(.07,.5,age)*ease(5.2,3.9,age)};
    }
    const interval=Math.floor(a/21.7);
    const seconds=a-interval*21.7-2.41-2.03*Math.sin(interval*5.74);
    if(seconds<0||seconds>4.86)return null;
    const fish=river.fish[(interval+2)%3];
    return {point:fish,weight:.84*ease(0,.73,seconds)*ease(4.86,3.64,seconds)};
  }
  canvas.id="shrine";
  doc.getElementById("scenery").append(canvas);
  doc.body.classList.add("moonlit");
  let width,height,last=0,t=0,frame,wall=0,autoMotion=1;
  let pointerX=0,pointerY=0,orbit=0,zoom=0,pan=0,raise=0,tilt=0,dolly=0;
  let drag=null,skipClick=false,touch=-30,manual=false;
  const aim=V();
  const framePoints=[[-6.18,0,8.62],[1.96,.14,8.51],[1.93,1.94,8.49]].map(p=>V(...p));
  const samplePoint=V();
  const {cos,sin}=Math;
  const controls=document.getElementById("graphics");
  const detail=document.getElementById("detail"),limit=document.getElementById("fps");
  let quality,slowFrames,fastFrames,paced,shadowStep;
  function settings(event){
    if(event?.target===weatherMode)return;
    quality=detail.value==="eco"?.78:1;
    slowFrames=fastFrames=shadowStep=0;
    s.economy=detail.value==="eco";
    size();
    reset();
  }
  function size(){
    width=view.innerWidth;height=view.innerHeight;
    camera.aspect=width/height;
    camera.fov=360/Math.PI*Math.atan(.2773*Math.max(1,Math.min(1.64,1.65/camera.aspect)));
    const scale=sceneScale(width,height,view.devicePixelRatio,detail.value);
    renderer.setSize(width*scale*quality,height*scale*quality,false);
    camera.updateProjectionMatrix();
    river.layout();
  }
  function paint(ms){
    if(view.closed||doc.hidden||doc.body.hasAttribute("data-paused"))return;
    if(ms&&!paced(ms)){
      frame=view.requestAnimationFrame(paint);
      return;
    }
    const calm=reduceMotion.matches;
    const dt=last?Math.min(.35,(ms-last)/1000):0;
    if(!calm&&dt>0&&detail.value==="auto"){
      const target=limit.value==="30"?1/30:1/60;
      slowFrames=dt>target+.019?slowFrames+1:Math.max(0,slowFrames-1);
      fastFrames=dt<target+.008?fastFrames+1:Math.max(0,fastFrames-3);
      if(slowFrames>16&&quality>.72){quality-=.1;slowFrames=fastFrames=0;size()}
      if(fastFrames>240&&quality<.99){quality+=.1;fastFrames=slowFrames=0;size()}
    }
    last=ms;
    t+=dt;
    const a=calm?3.45:t;
    clock.value=a;
    const rate=calm?1:1-Math.exp(-dt*3.18);
    wall+=((doc.body.classList.contains("wallpaper")?1:0)-wall)*rate;
    const narrow=1-ease(.75,1.69,camera.aspect);
    const cx=-2.92+.57*narrow+.77*wall;
    const responsiveness=calm?1:1-Math.exp(-dt*8);
    orbit+=(pan-orbit)*responsiveness;
    tilt+=(raise-tilt)*responsiveness;
    zoom+=(dolly-zoom)*responsiveness;
    // Keep the combat framing quiet and let a deliberate orbit or zoom
    // hold its composition. A reset returns to the slow wallpaper drift.
    autoMotion+=((manual||calm?0:1)-autoMotion)*rate;
    const travel=autoMotion;
    const sway=travel*(.016*sin(a*.181)+wall*(.055*sin(a*.123)+.036*sin(a*.235)));
    const sweep=mix(Math.min(1,camera.aspect*mix(.35,.61,ease(.65,1.5,camera.aspect))),1,wall);
    const turn=sweep*(orbit*(.267+.212*wall)+sway);
    const close=calm?0:ease(0,1.43,t-touch)*ease(5.91,3.36,t-touch);
    const zoomLimit=wall*ease(.4,3.22,zoom);
    const radius=18.93-zoom*mix(.36-.34*narrow,1,wall)-wall*1.57-close*(.39+.8*wall)*(1-zoomLimit)+travel*(.112+.2*wall)*cos(a*.153)+.17*zoomLimit;
    const follow=wall*(1-narrow)*Math.min(1,.76*wall+.57*close+zoom*.21);
    aim.set(cx+(1-wall)*(.174*zoom-6.65*sin(turn))+follow*1.79+wall*zoom*.124,.794+wall*.51+close*.12-zoom*.213,0);
    const height=4.76+travel*(.046+.105*wall)*sin(a*.209)+wall*.31+tilt*(.63+.19*wall);
    aim.y-=(1-wall)*tilt*.225;
    // Orbit around the playing area. Zooming keeps the near boats and
    // bell in reach. The free wallpaper camera may look past them.
    aim.x+=(1-wall)*(.245+Math.max(0,zoom)*.037+Math.max(0,-turn)*2.3);
    aim.y+=wall*.21;

    camera.position.set(aim.x+sin(turn)*radius,height,cos(turn)*radius);
    camera.lookAt(aim);
    camera.updateMatrixWorld();
    // Fit the closest edges, even on an oblique approach. Use fixed
    // landmarks so the lens never pumps as a hull moves with a wave.
    camera.zoom=1;
    camera.updateProjectionMatrix();
    let extent=1;
    for(const pt of framePoints){
      samplePoint.copy(pt).project(camera);
      extent=Math.max(extent,Math.abs(samplePoint.x)/.965,-samplePoint.y/.944);
    }
    camera.zoom=mix(1/extent,1,wall);
    camera.updateProjectionMatrix();
    reactions.update(a,river.positionOf,wall);
    s.subject=attention(a,calm,dt);
    const curiosity=calm?0:ease(3.9,.88,a-lastMove)*ease(6.22,3.73,a-noticed)*ease(0,.32,a-noticed);
    const pose=fox.update(a,dt,pointerX*curiosity,pointerY*curiosity,calm);
    flutter(pose);
    courier.update(a,dt,wall,calm);
    world(a,dt);bell(a,wall);
    if(!s.economy||calm||shadowStep++%2===0)s.shadows();
    river.update(a,dt,wall,aim);
    lens(radius-4.6,quality);
    if(!calm)frame=view.requestAnimationFrame(paint);
  }
  function refresh(){if(reduceMotion.matches)paint(0)}
  doc.addEventListener("skywell-lift",()=>{river.lift(t);refresh()});
  doc.addEventListener("skywell-refresh",refresh);
  function reset(){
    view.cancelAnimationFrame(frame);
    last=shadowStep=0;
    paced=framePacer(Number(limit.value));
    if(!doc.hidden)paint(0);
  }
  doc.addEventListener("pointermove",e=>{
    if(!drag&&!e.target.closest?.("button,dialog,#scroll,.aloft,#tools,input")){
      if(t-lastMove>2.55||t-noticed>13.7)noticed=t;
      lastMove=t;
      pointerX=clamp(e.clientX/width)*2-1;
      pointerY=clamp(e.clientY/height)*2-1;
    }
    if(!drag||drag.id!==e.pointerId)return;
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
    if(Math.abs(dx)+Math.abs(dy)>6)drag.moved=true;
    if(drag.moved){
      manual=true;
      pan=Math.max(-.61,Math.min(.61,drag.pan-dx/width*1.48));
      raise=Math.max(-1.05,Math.min(1.62,drag.raise+dy/height*3.24));
      refresh();
    }
  });
  doc.addEventListener("pointerdown",e=>{
    skipClick=false;
    if(e.target.closest("button,dialog,#scroll,.aloft,#tools")||e.button!==0)return;
    drag={x:e.clientX,y:e.clientY,id:e.pointerId,pan,raise};
  });
  doc.addEventListener("pointercancel",()=>{drag=null});
  doc.addEventListener("pointerup",e=>{
    if(!drag||e.pointerId!==drag.id)return;
    skipClick=drag.moved;drag=null;
    if(skipClick||reduceMotion.matches||doc.body.classList.contains("wallpaper"))return;
    const ray=new T.Raycaster();
    ray.setFromCamera({x:e.clientX/width*2-1,y:1-e.clientY/height*2},camera);
    const hit=ray.intersectObject(fox.root,true)[0];
    if(hit){
      if(t-touch>3.6){
        touch=t;fox.wake(t);
        if(view===window)chime("touch",489);
      }
      skipClick=true;
    }else if(e.clientY>height*.31){
      const point=river.ripple(e.clientX,e.clientY,t,1.37);
      if(!point)return;
      // Keep one glance coherent while repeated taps still disturb the water.
      const distance=Math.hypot(point.x-fox.root.position.x,point.z-fox.root.position.z);
      if(distance<8&&(!splash||t-splash.at>=2.7)){
        splashPoint.copy(point);
        splash={at:t,strength:mix(.53,1,ease(8,2.5,distance))};
      }
      if(view===window)waterDrop(e.clientX/width*2-1);
      skipClick=true;
    }
  });
  doc.addEventListener("click",e=>{
    if(skipClick&&e.detail>0){e.stopImmediatePropagation();skipClick=false}
  },true);
  doc.addEventListener("wheel",e=>{
    if(e.target.closest("#scroll,.aloft,dialog,button,#tools"))return;
    manual=true;
    dolly=Math.min(3.22,Math.max(-1.88,dolly-e.deltaY*.0039));refresh();
  },{passive:true});
  doc.addEventListener("reset-camera",()=>{manual=false;pan=dolly=raise=0;refresh()});
  doc.addEventListener("dblclick",e=>{
    if(e.target.closest("#scroll,.aloft,dialog,button,#tools"))return;
    manual=false;pan=dolly=raise=0;refresh();
  });
  doc.addEventListener("keydown",e=>{
    if(e.key.toLowerCase()==="r"&&!e.target.closest("input,textarea,select")&&!doc.querySelector("dialog[open]")&&!e.ctrlKey&&!e.metaKey){
      manual=false;pan=dolly=raise=0;refresh();
    }
  });
  if(view===window)createRipple=(x,y,id)=>river.ripple(x,y,t,1,id);
  const currentActor=()=>Number(doc.querySelector("#lanterns .active")?.dataset.id);
  actorId=currentActor();
  const monitor=new view.MutationObserver(()=>{
    const id=currentActor();
    if(id!==actorId){actorId=id;litAt=t}
    river.layout();refresh();
  });
  monitor.observe(doc.getElementById("lanterns"),{childList:true});
  monitor.observe(doc.body,{attributes:true,attributeFilter:["class"]});
  doc.addEventListener("scene-pause",reset);
  reduceMotion.addEventListener("change",reset);
  controls.addEventListener("change",settings);
  doc.addEventListener("visibilitychange",reset);
  view.addEventListener("resize",()=>{size();refresh()});
  const cleanup=()=>{
    controls.removeEventListener("change",settings);
    doc.removeEventListener("visibilitychange",reset);
    reactions.dispose();
    view.cancelAnimationFrame(frame);monitor.disconnect();
    doc.removeEventListener("scene-pause",reset);
    reduceMotion.removeEventListener("change",reset);
  };
  view.addEventListener("pagehide",()=>{cleanup();renderer.dispose()},{once:true});
  settings();
  canvas.addEventListener("webglcontextlost",event=>{
    event.preventDefault();cleanup();canvas.remove();
    doc.body.classList.remove("moonlit");startPoolIllustration(view);
  },{once:true});
  return true;
}

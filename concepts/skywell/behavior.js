"use strict";

// The animal can watch, reach, or stay curled
// up. A tap interrupts the current activity, even in the middle of a nap.
function foxBehavior(s){
  const {mix,ease}=s;
  const {sin,cos,exp,max,floor}=Math;
  const hold=(t,a,b,c,d)=>ease(a,b,t)*ease(d,c,t);
  const pulse=(t,start,up,down)=>hold(t,start,start+up,start+up,start+up+down);
  const twitch=t=>t<=0||t>.77?0:sin(21.6*t)*exp(-t*6.35)*1.59;
  const blink=(t,at,speed=1)=>hold((t-at)/speed,-.084,0,.025,.171);
  // A stable sequence of irregular intervals keeps both windows quiet
  // when reduced motion is requested and avoids random jumps on redraw.
  function sequence(i){
    const n=sin(i*71.37+5.837)*7654.829;
    return n-floor(n);
  }
  // Keep the quick gestures at their natural speed, with a much longer
  // unscripted-looking pause between bouts. Cache the current interval.
  let cycle=0,start=4;
  const watch=i=>22+26*sequence(i+13);
  const next=i=>watch(i)+28+34*sequence(i+67);
  function elapsed(t){
    if(t<start&&cycle){cycle=0;start=4}
    while(t>=start+next(cycle)){
      start+=next(cycle);
      cycle++;
    }
    return t-start;
  }
  let touch=-40,called=false,focusX=0,focusY=0,slowX=0,slowY=0;
  // An interruption can arrive during a swipe. Preserve momentum and
  // smoothly decelerate out of the previous pose on the way to the next.
  const state={},speeds={};
  const joints={scent:11,quiver:31,shift:8,turn:25,tilt:18,nod:28,lean:17,roll:15,forward:20,
    groom:22,rub:32,bowStretch:16,tuck:22,step:29,chinLoad:17,brace:22,reach:31,reachOut:35,curl:32,withdraw:24,trail:18,chase:32,pass:27,gazeX:58,gazeY:58};
  function respond(p,dt){
    const steps=Math.max(1,Math.ceil(dt*160)),h=dt/steps;
    for(const key in joints){
      if(p.calm||dt>.19||state[key]===undefined){
        state[key]=p[key];speeds[key]=0;
        continue;
      }
      const rate=joints[key];
      let x=state[key],v=speeds[key];
      const drag=key==="tilt"||key==="turn"?1.43:1.91;
      for(let j=0;j<steps;j++){
        v+=h*(rate*rate*(p[key]-x)-rate*drag*v);
        x+=h*v;
      }
      p[key]=state[key]=x;
      speeds[key]=v;
    }
    return p;
  }
  function wake(time){
    if(time-touch<=3.6)return;
    const a=elapsed(time);
    // Don't start a second flight if a visitor is already approaching.
    called=a>=7.43||a< -2.28;
    touch=time;
  }
  function sample(time,dt,x,y,calm,subject){
    const t=calm?3.45:time,a=elapsed(t);
    const since=calm?50:t-touch;
    const touchRise=hold(since,0,.94,5.41,7.19);
    const interest=hold(since,.07,.37,4.5,5.52);
    // The first visit is a game. Later visits alternate between a
    // tentative bat, a tracking look, and a sleepy glance over one paw.
    const mood=sequence(cycle*3.13);
    const hunt=cycle%3===0||mood>.674;
    const sleepy=!hunt&&mood<.265;
    const delay=cycle===0?0:sequence(cycle)*.97;
    const settle=watch(cycle);
    const riseAt=v=>(sleepy?.276:1)*hold(v,1.27+delay,2.43+delay,settle,settle+1.57);
    const splashAge=calm?undefined:subject?.splashAge;
    const alert=splashAge==null?0:subject.weight*hold(splashAge,.22,.83,1.54,2.7)*
      (1-interest)*ease(6.8,8.1,a);
    // The table can ask it to sit up (a note to deliver, a victory) or to
    // curl up (the party rests). Zero leaves the animal to itself.
    const wish=calm?0:(s.mood?.value||0);
    const swayed=value=>wish>0?mix(value,1,wish):value*(1+wish);
    const lift=swayed(max(riseAt(a),touchRise,.52*alert));
    const rise=calm?.925:swayed(max(riseAt(a-.14),hold(since,.12,1.07,5.53,7.26),.42*alert));
    const awake=calm?1:swayed(max(hold(a,.985+delay,1.47+delay,settle+.29,settle+1.36),
      hold(since,.01,.215,5.81,6.78),.91*alert));
    const vigilance=calm?1:lift;
    const rest=1-vigilance;
    // Keep the current flight on a mid-swipe tap. A sleeping fox can
    // summon a new moth, which gets time to leave before the next visit.
    // Gaze, paw and insect all use this same clock.
    const arrival=start+1.14;
    const summoned=called&&since>=0&&since<3.42;
    const moth=summoned?since+2.87:a-1.14;
    const catchTime=moth-4.48;
    const active=cycle===0?1:.798+.202*sequence(cycle+23);
    const effort=calm?0:summoned?.948:hunt?active:
      !called&&touch>=arrival&&touch<arrival+3.56?.926:0;
    const stretch=calm?0:pulse(a,1.561+delay,.426,.785)*vigilance;
    // Swing the nose off the supporting paw first. On the descent the
    // chin searches across the paws before settling into the chest fur.
    const stand=calm?0:(1-max(0,wish))*hold(a,1.117+delay,1.684+delay,1.788+delay,2.519+delay);
    const settleIn=calm?0:hold(a,settle-.28,settle+.496,settle+.623,settle+1.745)*(1-interest)*(1-max(0,wish));
    const nuzzle=calm?0:pulse(a,settle+1.453,.276,.584)*(1-interest)*(1-max(0,wish));
    // Slide one paw under the jaw before the shoulders come down.
    // Leave the paw planted through a small splash or a sleepy look.
    const nap = 1-hold(a,.61+delay,1.82+delay,settle-.52,settle+.71);
    const pawAwake = hold(since,.09,.87,5.24,6.48);
    const tuck = calm ? 0 : nap*(1-pawAwake)*(1-max(0,wish));
    // The pad lifts through the transfer and comes down at the end
    // of its arc. A tap while already standing leaves both feet planted.
    const step = 4*tuck*(1-tuck);
    // The chin lands after the paw, then its weight stays there through a breath.
    const chinLoad = calm ? 0 : tuck*ease(.44,.075,vigilance)*
      (1-hold(since,0,.32,5.44,6.9))*(1-.64*nuzzle);
    // Brace on the opposite paw, flex the wrist, extend the toes,
    // withdraw to the body, then let the weight settle onto the pad.
    const brace=effort*hold(catchTime,-.947,-.543,.449,1.003);
    const reach=effort*hold(catchTime,-.731,-.086,.088,.927);
    const reachOut=effort*hold(catchTime,-.441,.019,.126,.651);
    const curl=effort*(.92*pulse(catchTime,-.73,.32,.38)+
      .74*pulse(catchTime,.081,.28,.48));
    const withdraw=effort*pulse(catchTime,.068,.43,.463);
    const land=effort*pulse(catchTime,.793,.156,.36);
    const listenAt=9.46+(settle-12.1)*sequence(cycle+38);
    // Independent quiet looks, half blinks and sleepy ear flicks. Each
    // window has enough empty time on both ends to leave poses continuous.
    const beat=floor(t/8.7),local=t-beat*8.7;
    const glanceAt=1.1+4.28*sequence(beat+17);
    const sideBias=sequence(beat+62)*2-1;
    const glanceWeight=ease(8,10,a)*vigilance*(1-interest);
    const look=hold(local,glanceAt,glanceAt+.38,glanceAt+1.77,glanceAt+2.83)*sideBias*glanceWeight;
    const eyes=hold(local,glanceAt-.15,glanceAt+.046,glanceAt+1.59,glanceAt+2.38)*sideBias*glanceWeight;
    const listen=hold(a,listenAt,listenAt+.321,listenAt+1.27,listenAt+1.94)*(1-interest)*vigilance;
    const cock=hold(a,listenAt+.148,listenAt+.639,listenAt+1.102,listenAt+1.731)*(1-interest)*vigilance;
    const listenSide=cycle===0||sequence(cycle+51)>.5?1:-1;
    // The eyes pick up the moth before the muzzle moves. Keep the
    // shoulders nearly still during the smaller corrections.
    const follow=lead=>hold(moth+lead,1.726,2.71,4.237,5.94)*(summoned?ease(0,.215,since):1);
    const chase=calm?0:follow(0)*vigilance;
    const pass=calm?0:hold(moth,4.789,5.364,5.638,6.291)*vigilance;
    const sniffAt=cycle===0?2.71:2.68+delay;
    const sniff=calm?0:(pulse(a,sniffAt,.105,.147)+.74*pulse(a,sniffAt+.271,.097,.161)+
      .91*pulse(since,.93,.097,.173)+.85*pulse(a,listenAt+.612,.103,.172))*vigilance;
    // Slow change of depth plus a longer exhale and a pause. Keep the
    // centre of breathing in the ribs, with a much smaller head response.
    const clock=t*.273+.030*sin(t*.84)+.049*sin(.273*t);
    const breath=(.852+.13*cos(.453*t))*hold(clock-floor(clock),0,.368,.399,.938);
    const slowBreath=sin(t*1.74-.73+.18*sin(.57*t));
    // Let the eyes lead the head. Preserve the moth flight, the waking
    // stretch and the descent to the paws ahead of any incidental look.
    // Shift onto the planted paw before washing a cheek. Leave a
    // beat between strokes and drop the wrist before lifting the chin.
    const quiet=calm||sleepy?0:ease(3.8,5.1,since)*vigilance*(1-max(0,wish));
    const washAt=cycle===0?16.35:11.4+sequence(cycle+71)*(settle-18);
    const wash=a-washAt;
    const groom=quiet*(cycle%3===1?0:1)*hold(wash,0,.87,3.51,4.52);
    const rub=groom*(pulse(wash,.92,.34,.53)+.81*pulse(wash,2.12,.43,.64));
    const stretchAge=a-settle+7.86;
    const bowStretch=quiet*(cycle===0||washAt<settle-13||cycle%3===1?1:0)*
      hold(stretchAge,.13,1.67,2.58,4.34)*(1-groom);
    // One forepaw steps out to support the bow, the other follows.
    const trail=quiet*hold(stretchAge,.48,1.84,2.94,4.51)*(1-groom);
    const relax=1-max(groom,bowStretch);
    // Asked to keep watch, it does not wait for its own waking hours.
    const ambientWatch=calm||!subject||splashAge!=null?0:subject.weight*relax*vigilance*(1-interest)*
      max(max(0,wish),ease(7.94,9,a)*ease(settle-.22,settle-1.42,a));
    const watchWeight=ambientWatch+alert*relax;
    const splashEyes=splashAge==null?0:subject.weight*hold(splashAge,.09,.34,1.37,2.48)*
      (1-interest)*relax*ease(6.8,8.1,a);
    const eyeWeight=max(watchWeight,splashEyes);
    // A smell on the breeze. Tip the nose up, draw two short breaths,
    // then let the weight return to the opposite shoulder. An actual
    // stimulus always takes priority over sampling the air.
    const wind=calm?0:(s.gust?.value||0);
    const quietLook=quiet*relax*ease(8.3,10.2,a)*ease(settle-1,settle-3,a)*
      (1-listen)*(1-eyeWeight)*(1-interest);
    const scent=quietLook*ease(.09,.66,wind);
    const inhale=sin(13.4*t+1.8*sin(t*2.14));
    const sampling=scent*max(0,inhale)**2;
    const shift=quietLook*(.74*sin(.71*t+.73*cos(t*.38))+.26*sin(1.03*t+1.54));
    const dream=calm?0:chinLoad*hold(local,5.2,5.56,6.14,6.64)*sequence(beat+16);
    const quiver=sniff+.82*sampling+dream*(.48+.48*sin(23*t));
    const wisp=dream*twitch(local-5.62);
    const dx=subject?subject.point.x-2.07:0,dy=subject?2.64-subject.point.y:0;
    const distance=subject?max(1.18,subject.point.z-.82):1;
    const yaw=Math.atan2(dx,distance),pitch=Math.atan2(dy,Math.hypot(distance,dx));
    const track=(value,limit)=>limit*Math.tanh(value/limit);
    const fast=calm?1:1-exp(-21*dt),slow=calm?1:1-exp(-5.95*dt);
    focusX=mix(focusX,x,fast);focusY=mix(focusY,y,fast);
    slowX=mix(slowX,focusX,slow);slowY=mix(slowY,focusY,slow);
    const onYou=hold(since,0,.57,4.705,5.34);
    const glance=calm?0:hold(a,2.16,2.26,2.565,2.715);
    const lookSide=calm?0:hold(a,listenAt-.139,listenAt+.036,listenAt+1.32,listenAt+1.81)*listenSide;
    const gazeX=.48*eyes+focusX*.64-.821*follow(.172)+.513*lookSide+.334*glance+.325*pass-.62*stand-.449*settleIn;
    const gazeY=-focusY*.592-.533*follow(.123)+.86*pass+.27*Math.abs(lookSide)-.661*settleIn;
    const turn=mix(-.159,
      -.132+.216*look+.352*slowX+onYou*(.137+.191*slowX)-.619*chase+.549*listen*listenSide+
      .079*pass+.036*stretch+.017*slowBreath,vigilance)-.184*stand-.164*settleIn+.054*nuzzle;
    const pause=calm?0:hold(a,2.353+delay,2.672+delay,3.11+delay,3.476+delay);
    const tilt=.167*rest-.057*look-.102*chase+.204*cock*listenSide+
      .065*pause+.131*onYou-.089*reachOut+.074*stretch-.039*land-.084*stand+.087*settleIn;
    const nod=.154*rest+vigilance*(.046+.129*slowY+.162*chase+.099*reach-.181*pass-
      .109*listen-.101*onYou+.034*sniff-.053*stretch+.031*land)+.083*stand+.133*settleIn-.045*nuzzle;
    const forward=.19*chase+.104*reachOut+.047*sniff+.164*stretch-.087*pass+.069*stand+.125*settleIn;
    const lean=.247*brace-.114*reachOut+.133*turn-.078*chase+.033*listenSide*listen+.086*stand-.114*settleIn;
    const roll=-.093*brace+.039*reachOut+.038*turn;
    // Different durations, occasional half blinks and independent ear
    // rotations break the coupling between the two sides of the face.
    const flinch=blink(a,3.23+delay,.86);
    const blinkAmount=max(blink(local,.59+6.92*sequence(beat+3),.91+.74*sequence(beat+4)),flinch,blink(a,6.793+delay*.5,1.19),
      blink(a,listenAt+1.51,.94),.542*blink(a,settle+.126,1.73),
      blink(since,1.062,.81),.62*blink(since,3.572,1.18));
    const open=calm?1:awake*(1-.94*groom-.74*bowStretch)*(1-blinkAmount)*(1-.29*stretch-.163*rest);
    const ear=side=>{
      const left=side<0;
      const prick=twitch(a-(left?.79:1.174)-delay)+twitch(since-(left?.012:.276));
      const sound=twitch(a-listenAt+(side===listenSide?.263:-.269));
      const splashEar=splashAge==null?0:subject.weight*twitch(splashAge-(left?.04:.12))*
        ease(6.8,8.1,a)*(1-interest);
      const nap=sequence(beat+side+23)>.61?twitch(local-.64-6.87*sequence(beat+side+74)):0;
      const flick=(left?rub*.43+.48*wisp:0)+prick+.686*sound+.707*nap+.64*splashEar+(left?.679*twitch(a-4.11):.717*twitch(a-6.963));
      const seek=hold(a,listenAt-.273,listenAt+.095,listenAt+.916,listenAt+1.559);
      const earLift=calm?1:max(hold(a,.854+delay+(left?0:.18),1.598+delay,settle+.839,settle+1.929),
        hold(since,0,left?.261:.443,6.041,7.27),.73*alert);
      return {lift:earLift,flick:calm?0:flick,orient:calm?0:
        .18*chase*side+.165*watchWeight*side*Math.sin(yaw)+.359*seek*(side===listenSide?1:-.47)+.089*stretch+.186*scent};
    };
    const looking=mix(mix(turn,-.24+.092*rub,groom),track(yaw,.68),watchWeight);
    const bow=mix(mix(nod,.47-.14*rub,groom)+.141*bowStretch,track(pitch,.44),watchWeight);
    return respond({time:t,moth,summoned,calm,rise,rest,breath,brace,reach,reachOut,curl,withdraw,land,trail,
      groom,rub,bowStretch,tuck,step,chinLoad,scent,quiver,shift,wind,
      lean:lean*relax+.142*(looking-turn)*relax+.12*groom+.134*shift,turn:looking-.115*scent+.036*shift,
      tilt:tilt*relax-.19*groom-.1*rub+.105*watchWeight*sin(t*2.05),nod:bow-.263*scent+.033*sampling,roll:roll-.073*groom-.045*shift,
      forward:forward*relax+.096*watchWeight+.18*groom+.34*bowStretch+.12*scent,open:open*(1-.51*scent),
      gazeX:mix(gazeX,track(1.49*yaw,.98),eyeWeight),gazeY:mix(gazeY,-track(pitch*1.8,.97),eyeWeight),
      ear,interest,chase,pass,listen,sniff,stretch,slowBreath,watchWeight,
      recoil:effort*twitch(catchTime-.668),anticipate:effort*pulse(catchTime,-.946,.263,.406)},dt);
  }
  return {sample,wake};
}

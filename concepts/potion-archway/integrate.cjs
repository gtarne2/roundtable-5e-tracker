"use strict";

// Turns the exported Potion Archway artifact (artifact.html) into a combat scene
// frame. Every edit must match exactly once, so a re-export that moves code fails
// here instead of shipping a half-patched scene. The artifact's sample fight,
// role selector and demo buttons stay in artifact.html only.
const fs = require("node:fs");
const path = require("node:path");
const here = file => path.join(__dirname, file);

function replaceOnce(source, from, to, label = from.slice(0, 60)) {
  const count = source.split(from).length - 1;
  if (count !== 1) throw new Error("Potion Archway patch matched " + count + " times: " + label);
  return source.replace(from, () => to);
}

// Replace everything from `start` up to (not including) `end`.
function replaceSpan(source, start, end, to) {
  const i = source.indexOf(start);
  if (i < 0 || source.indexOf(start, i + 1) >= 0) throw new Error("Potion Archway span start: " + start.slice(0, 60));
  const j = source.indexOf(end, i);
  if (j < 0) throw new Error("Potion Archway span end: " + end.slice(0, 60));
  return source.slice(0, i) + to + source.slice(j);
}

const FONTS = [
  ["IM Fell English SC", "normal", 400, "im-fell-english-sc"],
  ["IM Fell English", "normal", 400, "im-fell-english"],
  ["IM Fell English", "italic", 400, "im-fell-english-italic"],
  ["Alegreya Sans", "normal", 400, "alegreya-sans-400"],
  ["Alegreya Sans", "normal", 500, "alegreya-sans-500"],
  ["Alegreya Sans", "normal", 700, "alegreya-sans-700"]
];

function fontFaces() {
  return FONTS.map(([family, style, weight, file]) => {
    const data = fs.readFileSync(here("fonts/" + file + ".woff2")).toString("base64");
    return `@font-face{font-family:"${family}";font-style:${style};font-weight:${weight};font-display:swap;src:url(data:font/woff2;base64,${data}) format("woff2")}`;
  }).join("\n");
}

function head(html) {
  const marker = '<script type="importmap">';
  let top = html.slice(0, html.indexOf(marker));
  top = replaceOnce(top, '<link rel="preconnect" href="https://fonts.googleapis.com">', "");
  top = replaceOnce(top, '<link href="https://fonts.googleapis.com/css2?family=IM+Fell+English+SC&family=IM+Fell+English:ital@0;1&family=Alegreya+Sans:wght@400;500;700&display=swap" rel="stylesheet">',
    "<style>\n" + fontFaces() + "\n</style>");
  top = top.replace(/<title>[^<]*<\/title>/, "<title>Potion Archway</title>");
  top = replaceOnce(top, "<p>Cinematic edition · a cozy first-person mode for Roundtable: 5e Tracker · concept mockup, sample fight</p>",
    "<p>Roundtable: 5e Tracker</p>");
  // Demo controls stay in the DOM (the artifact's code binds them) but never show.
  for (const id of ["addBtn", "noteBtn", "finBtn", "photoBtn"]) {
    top = replaceOnce(top, '<button id="' + id + '" class="small" type="button" style="background:var(--panel)">',
      '<button id="' + id + '" class="small" type="button" hidden style="display:none!important">');
  }
  top = replaceOnce(top, '<div id="hint" class="hud">You\'re seated at the table. Drag up or down to look. Your parchment lies on the table below you: tap it to hold it up and read it. Tap a bottle to target it. Space passes the turn. Turn on Sound for the room.</div>',
    '<div id="hint" class="hud">Tap a bottle to target it. Tap the parchment for Actions and the journal for Turn order and History. Ring the bell to start the fight and pass each turn. Drag up or down to look.</div>');
  top = replaceOnce(top, '<button id="lookBtn" class="hud" type="button">Look down at your parchment</button>',
    '<button id="lookBtn" class="hud" type="button">Look down at the table</button>');
  top = replaceOnce(top, '<div id="photoBar">', '<div id="photoBar" hidden style="display:none!important">');
  top = replaceOnce(top, '<section id="card" class="hud" aria-live="polite">', '<section id="card" class="hud" hidden>');
  return top;
}

function body(html) {
  const start = html.indexOf('<script type="module">');
  let js = html.slice(start + '<script type="module">'.length, html.lastIndexOf("</script>"));
  const edit = (from, to) => { js = replaceOnce(js, from, to); };

  // Libraries come from the bundled vendor script, not a CDN import map.
  js = replaceSpan(js, "import * as THREE from 'three';", "window.__paOK=true;",
    "const {THREE,EffectComposer,RenderPass,ShaderPass,UnrealBloomPass,OutputPass,FullScreenQuad,RoundedBoxGeometry,mergeGeometries}=PA3;\n");

  // No sample roster: the shelf is filled from Roundtable's projection.
  js = replaceSpan(js, "const F=[\n", "let N=F.length;", "const F=[];\n");
  edit("let N=F.length;let active=1,round=1,sel=1,openCards=false;", "let N=0;let active=-1,round=1,sel=-1,openCards=false;");
  edit("let PSL=Math.min(.4,rowW()/(N-1));", "let PSL=.4;");
  edit("wTo=topOf(F[1]).add(new THREE.Vector3(.1,.19,.15))", "wTo=new THREE.Vector3(0,1.2,-1)");
  edit("const CINE=localStorage.getItem('pa-quality')!=='smooth';", "const CINE=PREFS.quality!=='smooth';");
  edit("+localStorage.getItem('pa-step')|0", "PREFS.step|0");
  edit("function saveTier(){localStorage.setItem('pa-step',tier)}", "function saveTier(){savePrefs()}");

  // Names keep the host's duplicate suffix (" · 2") on the tags and in banners.
  edit("const short=o=>o.side=='ally'?o.n.split(' ')[0]:o.n;", "const short=o=>shortName(o);");
  edit("const me=F.indexOf(o)===VIEW;", "const me=!!o.mine&&o.known;");
  edit("let s='';if(o.hp<=0&&o.side!='lair')s=o.side=='ally'?'Resting':'Corked';else if(me)s='You · '+o.hp+' / '+o.max;",
    "let s='';if(o.hp<=0&&o.side!='lair')s=o.side=='ally'?downWord(o):'Defeated';else if(me)s=o.hp+' / '+o.max+' HP'+(o.tmp?' +'+o.tmp+' temp':'');s=tagStatus(o,s);");
  // A creature at 0 HP stays standing in its place (dim and frosted), so it never falls across its neighbours.
  edit("const tp=down&&o.side=='ally'?1:0;", "const tp=0;");
  // The quill stands in the ink: its shaft passes through the middle of the inkwell's neck (the old
  // lean went through the glass shoulder, which shows plainly on large screens).
  edit("const nib=new THREE.Vector3(IWP.x-.01,TY+.02,IWP.z+.005),dir=new THREE.Vector3(.56,.8,-.16).normalize()",
    "const dir=new THREE.Vector3(.48,.85,-.14).normalize(),nib=new THREE.Vector3(IWP.x,TY+.15,IWP.z).addScaledVector(dir,-.115/dir.y)");
  // A hidden DM turn is a bare name tag: no bottle, so no bubbles rise from its place.
  edit("bubbles.visible=A.side!='lair'&&A.hp>0}", "bubbles.visible=A.side!='lair'&&A.hp>0&&!A.masked}");
  edit("let nm=short(o).replace('The ','');while(x.measureText(nm).width>w-70&&nm.length>3)nm=nm.slice(0,-1);",
    "const nm=fitName(x,short(o).replace(/^The /,''),w-70);");
  edit("if(s){x.font='italic 40px \"IM Fell English\", serif';x.fillStyle=me?'#8a3a10':'#5a4228';",
    "if(s){x.font='italic 40px \"IM Fell English\", serif';x.fillStyle=tagInk(o,me);while(x.measureText(s).width>w-60&&parseInt(x.font)>24)x.font='italic '+(parseInt(x.font)-2)+'px \"IM Fell English\", serif';");

  // Temporary HP: a layer of warm gold floats on top of the potion, and bleeds a little into it
  // where the potion's own HP ends. With temp HP the bottle holds HP + temp, so a full potion has room.
  edit("dk:{value:0},hl:{value:0}};o.u=u;", "dk:{value:0},hl:{value:0},tw:{value:99},tA:{value:0}};o.u=u;");
  edit("uniform float t,glow,down,seed,star,fill,conc,ftop,lv,dk,hl,sl;", "uniform float t,glow,down,seed,star,fill,conc,ftop,lv,dk,hl,sl,tw,tA;");
  edit(" // a wound: a dark cloud billows", ` float tg=fbmP(5.,vec2(t*.05+seed,vP.y*5.-t*.07)),tz=smoothstep(tw-.035,tw+.045,vP.y+(fbmP(4.,vec2(seed+7.,vP.y*3.+t*.06))-.5)*.16)*tA;
 col=mix(col,mix(col*vec3(1.1,.8,.4),mix(vec3(.20,.085,.012),vec3(.60,.36,.085),clamp(tg*1.5-.22,0.,1.)),.8)*(.35+.95*core),tz)+vec3(.9,.55,.16)*pow(max(tg,0.),4.)*tz*.35;
 // a wound: a dark cloud billows`);
  edit("uniform float t,glow,down,seed,star,conc,dk,hl,rS;", "uniform float t,glow,down,seed,star,conc,dk,hl,rS,tA;");
  edit(" col=mix(col,col*vec3(.28,.24,.34),dk*.6);col+=vec3(1.,.78,.4)*hl*.08;", " col=mix(col,mix(vec3(.24,.11,.02),vec3(.58,.36,.10),sw),tA*.85);\n col=mix(col,col*vec3(.28,.24,.34),dk*.6);col+=vec3(1.,.78,.4)*hl*.08;");
  edit("dk:u.dk,hl:u.hl,rS:o.su.rS}", "dk:u.dk,hl:u.hl,tA:u.tA,rS:o.su.rS}");
  edit("const v0=volAt(o,o.lvF),f=o.hp>0?Math.max(.03,hf):-.04;tl=lvAt(o,Math.max(0,v0+f*(1-v0)))}",
    "const tp=o.hp>0?o.tmp||0:0,D=Math.max(o.max,Math.max(0,o.hp)+tp),v0=volAt(o,o.lvF),f=o.hp>0?Math.max(.03,o.hp/D):-.04;tl=lvAt(o,Math.max(0,v0+(tp?Math.min(1,(o.hp+tp)/D):f)*(1-v0)));tw=tp?lvAt(o,Math.max(0,v0+f*(1-v0))):tl+.05}");
  edit("o.dk=Math.max(0,(o.dk||0)-dt*.3);", "if(o.twC==null)o.twC=tw;o.twC+=(tw-o.twC)*Math.min(1,dt*1.6);o.u.tw.value=o.twC;o.tA=(o.tA||0)+(((show&&o.tmp>0&&o.hp>0)?1:0)-(o.tA||0))*Math.min(1,dt*1.2);o.u.tA.value=o.tA;o.dk=Math.max(0,(o.dk||0)-dt*.3);");
  edit("let tl=o.fillTop+.03;", "let tl=o.fillTop+.03,tw=99;");

  // R127: a companion is a small vial leaning on its owner's bottle, in the owner's place on the sill.
  edit("const slotX=i=>(i-(N-1)/2)*PSL,slotZ=i=>WZ-.36+(i%2?.06:-.06);", "const slotX=i=>rtSlot(i).x,slotZ=i=>rtSlot(i).z;");
  edit("const bs=BS*(o.side=='foe'&&o.max>40?1.15:1)*(o.shape=='jug'?.86:1);", "const bs=BS*rtSize(o);");
  edit("o.g.rotation.set(0,0,0);liftO=null", "o.g.rotation.set(0,0,o.lean||0);liftO=null");

  // Potion fill shows health only where the projection includes HP.
  edit("const show=(VIEW<0||i===VIEW)&&!(o.side=='foe'&&o.hp<=0)", "const show=o.known&&!(o.side=='foe'&&o.hp<=0)");

  // The frame keeps running without anyone acting (setup, after a fight, or an off-shelf turn).
  js = replaceSpan(js, " const A=F[active];\n turnLight.position", " F.forEach((o,i)=>{\n  const isA=i==active",
    ` const A=F[active];beam.visible=pool.visible=!!A;
 if(!A){turnLight.intensity=0;bubbles.visible=false}else{
 turnLight.position.copy(topOf(A)).add(new THREE.Vector3(0,.05,.25));turnLight.color.copy(A.u.c1.value);turnLight.intensity=.3;
 beamTo.copy(A.g.position);aimBeam(beam,beamTo);beamMat.uniforms.t.value=T;
 beam.children[0].rotation.z=T*.03;
 pool.position.set(A.g.position.x,SY+.006,A.g.position.z+.12);pool.material.opacity=(.2+.05*Math.sin(T*1.3))*moonDim;
 {const base=A.g.position,hh=Math.max(.02,Math.min(A.H*.5,A.lvC!=null?A.lvC*A.bs-.07:99));for(let i=0;i<BB;i++){const q=bbS[i];q[1]+=dt*q[3]*.5;if(q[1]>1){q[1]=0;if(Math.random()<.03)sfx('bubble')}bbP[i*3]=base.x+q[0];bbP[i*3+1]=SY+.04+q[1]*hh;bbP[i*3+2]=base.z+q[2]}bbG.attributes.position.needsUpdate=true;bubbles.visible=A.side!='lair'&&A.hp>0}}
`);
  edit("  wFrom.copy(wisp.position);wTo=topOf(F[active]).add(new THREE.Vector3(.1,.19,.15));wT=0}",
    "  if(F[active]){wFrom.copy(wisp.position);wTo=topOf(F[active]).add(new THREE.Vector3(.1,.19,.15));wT=0}}");
  edit("function frame(){\n", "function frame(){if(PAUSED){looping=false;return}\n");
  edit("nTick(dt);paperFlush();", "nTick(dt);bridgeTick(dt);paperFlush();");

  // Roundtable owns state: the sample card, view selector and HP buttons go.
  edit("function hud(){", "function hudDemo(){");
  edit("$('dmg').onclick=()=>setHP(F[sel],-amt());\n$('heal').onclick=()=>setHP(F[sel],amt());\n$('next').onclick=nextTurn;\n", "");
  // R242: the rest of a group that shares the turn glows with it.
  edit("const isA=i==active,", "const isA=i==active||o.acts,");
  edit("VIEW=1;fillView();$('view').onchange=e=>{VIEW=+e.target.value;F.forEach(o=>label(o));hud()};\n", "");
  edit("\nsel=1;hud();\n// what the glass", "\n// what the glass");
  edit("function dsUI(){", "function dsUI(){return;");

  // Bottles target or inspect, the parchment opens Actions, the journal opens Turn order.
  edit("if(h){sel=h.object.userData.i;F[sel].wobT=0;sfx('clink',F[sel]);hud();note('Target: '+F[sel].n+'.')}else putDown();return}",
    "if(h)bottleTap(F[h.object.userData.i]);else putDown();return}");
  edit(" if(ph){pickUp();return}\n const h=ray.intersectObjects(pick)[0];if(h){sel=h.object.userData.i;F[sel].wobT=0;sfx('clink',F[sel]);hud();note('Target: '+F[sel].n+'.')}else if(teaG",
    " if(ph){paperTap(ph);return}\n const h=ray.intersectObjects(pick)[0];if(h){bottleTap(F[h.object.userData.i])}else if(teaG");
  edit(" if(e.code=='Space'&&e.target.tagName!='BUTTON'){e.preventDefault();nextTurn()}", " if(e.code=='Space'&&e.target.tagName!='BUTTON'){e.preventDefault();ringBell()}");
  edit("else if(e.code=='KeyP')holding?putDown():pickUp();else if(e.code=='KeyF'&&holding)flip();", "else if(e.code=='KeyP')paperTap();");
  edit("function drawFront0(){", "function drawFrontDemo(){");
  edit("function drawBack0(){", "function drawBackDemo(){");
  edit("function sigF(){", "function sigFDemo(){");
  edit("function sigB(){", "function sigBDemo(){");
  edit("function ringBell(){if(restPh>=0)return;bellT=0;sfx('bell');bellNow=1;try{nextTurn()}finally{bellNow=0}}",
    "function ringBell(){if(restPh>=0)return;if(!requestTurn())return;bellT=0;sfx('bell');bellRang=performance.now()}");
  edit("if(hbook&&!ph){bookUp();down0=null;e.stopImmediatePropagation();return}", "if(hbook&&!ph){openBook();down0=null;e.stopImmediatePropagation();return}");
  edit("if(e.key=='b'||e.key=='B'){bookHold?bookDown():bookUp();return}", "if(e.key=='b'||e.key=='B'){bookHold?bookDown():openBook();return}");

  // The grimoire is the journal: Turn order, each combatant's page and the DM's HP
  // controls, inked on its pages. Its open page is separate from the target.
  edit("function drawLeft(c,o,i){", "function drawLeftDemo(c,o,i){");
  edit("function drawRight(c,o,i){", "function drawRightDemo(c,o,i){");
  edit(" if(!bOpen){if(sel!==bookPrev){bookPrev=-1;bookDirty=true}}\n else if(sel!==bookPrev&&turnK<0){if(bookPrev<0){drawSpread(F[sel],sel);bookPrev=sel;bookDirty=false}else turnTo(sel,sel>bookPrev?1:-1)}",
    " if(!bOpen){if(bookSel!==bookPrev){bookPrev=-1;bookDirty=true}}\n else if(bookSel!==bookPrev&&turnK<0){if(bookPrev<0){drawSpread(F[bookSel],bookSel);bookPrev=bookSel;bookDirty=false}else turnTo(bookSel,bookSel>bookPrev?1:-1)}");
  edit(" else if(bookDirty&&bOpen){bookDirty=false;drawSpread(F[sel],sel)}}", " else if(bookDirty&&bOpen){bookDirty=false;drawSpread(F[bookSel],bookSel)}}");
  edit("function drawSpread(o,i){bookHits=[];drawLeft(cvL,o,i);drawRight(cvR,o,i);", "function drawSpread(o,i){bookHits=[];drawLeft(cvL,o,i);drawRight(cvR,o,i);rtSlipBook();");
  edit("function turnTo(i,dir){if(turnK>=0)return;const o=F[i];if(!o)return;", "function turnTo(i,dir){if(turnK>=0)return;const o=F[i];if(!o&&!rtExtra(i)){bookPrev=i;bookDirty=true;return}");
  edit("if(cy>BPY-130&&(side=='L'?cx<240:cx>BPX-240)){const n=F.length,j=(sel+(side=='L'?n-1:1))%n;sel=j;hud();return true}",
    "if(cy>BPY-130&&(side=='L'?cx<240:cx>BPX-240)&&!bookHits.some(q=>q.side==side&&cx>=q.x0&&cx<=q.x1&&cy>=q.y0&&cy<=q.y1)){bookStep(side=='L'?-1:1);return true}");
  edit("if(hb){sel=hb.object.userData.i;sfx('clink',F[sel]);hud()}else bookDown()}", "if(hb){bookPage(F[hb.object.userData.i]);}else bookDown()}");
  edit("else if(e.key=='Enter'){setHP(F[sel],-bookAmt);sfx('scratch')}", "else if(e.key=='Enter'){bookHP('damage')}");
  edit("else if(e.key=='ArrowLeft'||e.key=='ArrowRight'){e.preventDefault();const n=F.length;sel=(sel+(e.key=='ArrowLeft'?n-1:1))%n;hud()}});",
    "else if(e.key=='ArrowLeft'||e.key=='ArrowRight'){e.preventDefault();bookStep(e.key=='ArrowLeft'?-1:1)}});");

  edit("_bp.set(0,-.022,-.3)", "_bp.set(0,-.022,-.3+rtBookNear(dt))");

  // Lifting a bottle is a look, never a target or an action; masked turns stay on the sill.
  edit("function liftCard(o){", "function liftCardDemo(o){");
  // R125: the parchment's rows and the letters run on Roundtable's abilities, prompts and forms.
  edit("function useAbility(j,point){", "function useAbilityDemo(j,point){");
  // A line has more than one place to tap (R143): the open book beside it, and More and Back share the footer.
  edit("const rowAt=cy=>rows.findIndex(r=>cy>=r.y0&&cy<r.y1);", "const rowAt=(cy,cx)=>rows.findIndex(r=>cy>=r.y0&&cy<r.y1&&(!r.hit||cx>=r.hit.x0&&cx<r.hit.x1));");
  edit("else r=hiddenFor(caster)?-1:rowAt(ph.cy)}", "else r=hiddenFor(caster)?-1:rowAt(ph.cy,ph.cx)}");
  edit("else{const r=rowAt(ph.cy);if(r>=0)", "else{const r=rowAt(ph.cy,ph.cx);if(r>=0)");
  edit("paperHLF.value.set(50/PW,(r.y0+4)/PH,(PW-50)/PW,(r.y1-4)/PH)", "paperHLF.value.set((r.hit?r.hit.x0:50)/PW,(r.y0+4)/PH,(r.hit?r.hit.x1:PW-50)/PW,(r.y1-4)/PH)");
  edit("function useSkill(s,point){", "function useSkillDemo(s,point){");
  edit("function ltDraw(L){", "function ltDrawDemo(L){");
  edit("function ltResult(L){", "function ltResultDemo(L){");
  edit("function ltChoose(L,i){", "function ltChooseDemo(L,i){");
  edit("function liftUp(o){if(holding||", "function liftUp(o){if(!o||o.masked)return;if(holding||");
  edit("liftO=o;liftTo=1;liftRot=0;sel=F.indexOf(o);o.sl=1;hud();", "liftO=o;liftTo=1;liftRot=0;o.sl=1;");

  // Rests follow Roundtable: holding a candle or the cup asks for a real rest (rtRestAsk), and the
  // time-lapse plays once it is called or taken. HP, slots and powers come back from the sheets.
  edit("const k=holdC.k;holdC=null;eatUp=true;drag=null;k=='candle'?longRest():shortRest()}}", "const k=holdC.k;holdC=null;eatUp=true;drag=null;rtRestAsk(k=='candle'?'long':'short')}}");
  edit("function wakeRested(){", "function wakeRestedDemo(){");
  edit("function shortRested(){", "function shortRestedDemo(){");
  // The tale's corner turns to the back of the parchment, not the demo's brewing notes.
  edit("watch.',c,PORT?PH-108:PH-56)}\n inkify(x);dogEar(x,'Brewing notes');", "watch.',c,PORT?PH-108:PH-56)}\n inkify(x);dogEar(x,'Turn over');");

  // Presentation settings go through the controller (the frame has no storage).
  edit("const bottlesIn=async()=>null;", "const bottlesIn=()=>rtBottlesIn();");
  edit("$('qBtn').onclick=e=>{e.stopPropagation();localStorage.setItem('pa-quality',CINE?'smooth':'cinematic');location.reload()};",
    "$('qBtn').onclick=e=>{e.stopPropagation();toggleQuality()};");
  edit("$('sndBtn').onclick=e=>{e.stopPropagation();", "$('sndBtn').onclick=e=>{e.stopPropagation();setTimeout(saveSound);");
  edit("function setSaver(v){saver=v;", "function setSaver(v){if(saver!==v)scene.setWallpaper(v);saver=v;");
  edit("try{if(window.claude&&window.claude.use)window.claude.use('downloads').then(n=>{dlNS=n}).catch(()=>{})}catch(e){}\n", "");
  return js;
}

// Returns the frame document. `scripts` are the shared contract and controller.
module.exports = function potionArchway(scripts, adapter) {
  // Git on Windows may check text out with CRLF; the edits are written with LF.
  const html = fs.readFileSync(here("artifact.html"), "utf8").replace(/\r\n/g, "\n");
  const css = fs.readFileSync(path.join(__dirname, "../../src/scenes/potion-archway.css"), "utf8");
  const vendor = fs.readFileSync(here("vendor/three-r187-archway.js"), "utf8");
  const notices = [here("vendor/three-LICENSE.txt"), here("fonts/OFL-IM-Fell-English.txt"), here("fonts/OFL-Alegreya-Sans.txt"),
    path.join(__dirname, "../../LICENSE")].map(file => fs.readFileSync(file, "utf8"));
  const [before, after] = adapter.split("/* archway */");
  const boot = before + "\nfunction bootArchway(PREFS){\n" + body(html) + "\n" + after + "\n}\n";
  return head(html).replace("</head>", () => "<style>" + css + "</style></head>")
    + '<script type="application/json" id="notices">' + JSON.stringify(notices).replaceAll("<", "\\u003c") + "</script>\n"
    + [vendor, ...scripts, boot].map(js => "<script>\n" + js.replaceAll("</script", "<\\/script") + "\n</script>").join("\n")
    + "\n</body>\n</html>\n";
};

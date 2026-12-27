"use strict";

// Potion Archway as a Roundtable combat scene. The archway (concepts/potion-archway)
// draws the room; this file feeds it the projected encounter and routes every
// control through the shared controller. Bottles are keyed by opaque row ID.
// Where a rules word explains itself on a narrow screen (R163). The book and the letters ink their own.
document.documentElement.dataset.ruleWords = ".rt-prose, .rt-ails";
let archway = null;
const scene = connectCombatScene({
  onConnect(preferences) {
    try { archway = bootArchway(preferences && typeof preferences === "object" ? preferences : {}); }
    catch (error) {
      // No WebGL (or a driver failure): say so and leave the host's Classic exit in charge.
      const load = document.getElementById("load");
      if (load) load.textContent = "Potion Archway needs 3D graphics this computer could not start. Use Classic to continue.";
      console.warn("Potion Archway did not start", error);
    }
  },
  onView(view, meta) { archway?.view(view, meta); },
  onPause(paused) { archway?.pause(paused); },
  onReply(error, submitted) { archway?.reply(error, submitted); },
  onTarget(id) { archway?.target(id); },
  onCue(cue) { archway?.cue(cue); }
});

/* archway */

/* ---------- Roundtable bridge (runs inside bootArchway, after the room is built) ---------- */
var PAUSED = false, looping = true, bellRang = 0;
var rtPaperFor = null, rtView = null, rtPanel = null, rtInspect = null, rtOpener = null, rtTimer = 0;
var rtSound = PREFS.sound === "on";
const rtById = new Map();
const rtEsc = value => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const rtRow = id => (rtView?.shelf || rtView?.rows)?.find(row => row.id === id);
const rtMine = row => row.kind === "You" || row.kind === "Your companion";
const rtSide = row => row.kind === "Lair" ? "lair" : row.kind === "Enemy" || row.masked || row.kind === "DM turn" ? "foe" : "ally";
const rtLooks = [["flask", .62], ["jug", .6], ["square", .6], ["cone", .55], ["vial", .72], ["tiny", .6], ["tear", .6]];
const rtInks = [["#9fd0ff", "#3b4fd8"], ["#ff9ad0", "#8a2a7a"], ["#ffd27a", "#d0601c"], ["#d4a8ff", "#5a2aa8"], ["#9fffd4", "#178a6a"],
  ["#ffc49a", "#c04a3a"], ["#fff4b0", "#c99a1a"], ["#cfe0ff", "#4a6a9a"], ["#ffe08a", "#b05a2a"], ["#ffb0a0", "#8a3a2a"]];
function rtHash(id) {
  let h = 2166136261;
  for (const c of String(id)) h = Math.imul(h ^ c.codePointAt(0), 16777619);
  h ^= h >>> 16; h = Math.imul(h, 2246822507); h ^= h >>> 13; h = Math.imul(h, 3266489909); h ^= h >>> 16;
  return h >>> 0;
}
function rtConditions(row) {
  const list = String(row.conditions || "").split(/\s*[,;]\s*/).map(item => item.trim()).filter(Boolean)
    .map(item => item[0].toUpperCase() + item.slice(1));
  for (const name of list) if (!COND[name]) COND[name] = "hsl(" + rtHash(name) % 360 + ",70%,68%)";
  if (row.concentration) list.push("Concentrating");
  return list;
}

// Tag text: the host's " · 2" suffix survives truncation so duplicates stay apart.
function shortName(o) {
  if (o.masked) return "DM turn";
  const match = / · (\d+)$/.exec(o.n), base = match ? o.n.slice(0, match.index) : o.n;
  return (o.side === "ally" && !o.masked ? base.split(" ")[0] : base) + (match ? " " + match[1] : "");
}
function fitName(x, name, width) {
  // Write a long name a little smaller before cutting any of it off.
  for (let size = parseInt(x.font); size > 64 && x.measureText(name).width > width;) x.font = x.font.replace(/^\d+/, size -= 2);
  if (x.measureText(name).width <= width) return name;
  const match = /\s\d+$/.exec(name), tail = match ? match[0] : "";
  let base = match ? name.slice(0, match.index) : name;
  while (base.length > 2 && x.measureText(base + "…" + tail).width > width) base = base.slice(0, -1);
  return base.trimEnd() + "…" + tail;
}
function tagStatus(o, status) {
  const marks = [(o.id === rtView?.acting || o.acts) && "Acting", o.id === scene.target && "Target", o.id === rtView?.next && o.id !== rtView?.acting && "Next",
    o.row?.revealed === false && "Hidden", o.row?.skipped && o.side === "lair" && "Skipped"].filter(Boolean);
  // The owner's tag speaks for a companion's vial.
  for (const r of rtRiderRows(o)) {
    const full = r.name.replace(/^The /, ""), name = full.length <= 14 ? full : shortName({n:r.name, side:"ally"});
    if (r.id === rtView.acting) marks.unshift(name + " acting");
    else if (r.id === rtView.next) marks.push(name + " next");
    if (r.id === scene.target) marks.push(name + " targeted");
  }
  return [...marks, status].filter(Boolean).join(" · ");
}
// A friend at 0 HP: unconscious while the death saves run, then stable or dead.
function downWord(o) {
  const saves = o.row?.deathSaves;
  return saves?.dead ? "Dead" : saves?.stable ? "Stable" : "Unconscious";
}
function tagInk(o, mine) {
  if (o.id === scene.target) return "#8a4a00";
  if (o.id === rtView?.acting || o.acts) return "#2c4c86";
  return mine ? "#8a3a10" : "#5a4228";
}

function rtSync(o, row) {
  o.row = row; o.n = row.name; o.masked = Boolean(row.masked); o.acts = Boolean(row.acts); o.mine = rtMine(row);
  o.known = row.hp != null && row.max > 0;
  // Death saves reach only the DM and the player whose saves they are; the seals show what they share.
  o.ds = row.deathSaves ? [Math.min(3, row.deathSaves.successes || 0), Math.min(3, row.deathSaves.failures || 0)] : [0, 0];
  const hp = o.known ? row.hp : 1, max = o.known ? row.max : 1;
  if (o.known && o.hp != null && o.mine && o.lab && hp !== o.hp) {
    if (hp < o.hp) { o.dk = 1; o.flick = 1; sfx("hit"); } else { o.hl = 1; sfx("heal"); }
    o.sl = Math.max(o.sl || 0, .9);
  }
  o.hp = hp; o.max = max; o.sub = row.kind;
  // Temporary HP floats on the potion as a gold layer (lvTick); a gain glints and chimes.
  const tmp = o.known ? Math.max(0, Number(row.temp) || 0) : 0;
  if (o.lab && o.tmp != null && tmp < o.tmp && o.mine) { o.flick = 1; o.sl = Math.max(o.sl || 0, .6); sfx("hit"); }
  else if (o.lab && o.tmp != null && tmp > o.tmp && o.hp > 0) { o.hl = 1; o.sl = Math.max(o.sl || 0, .7); sfx("warm"); burst(topOf(o), 0xffd890, 40, true, 1.6); }
  o.tmp = tmp;
  const conditions = rtConditions(row);
  const sign = JSON.stringify([o.n, o.known, o.hp, o.max, o.tmp, rtRiderRows(o).map(r => [r.name, r.id === rtView.acting, r.id === rtView.next, r.id === scene.target]), conditions, row.revealed, row.skipped, row.deathSaves, o.id === rtView?.acting, o.acts, o.id === scene.target, o.id === rtView?.next]);
  if (o.lab && sign !== o.sign) { o.c = conditions; label(o); buildBugs(o); }
  o.c = conditions; o.sign = sign;
  // A hidden DM turn shows only its tag ("DM turn") on the sill.
  for (const node of [o.g, o.cs, o.caus]) if (node) node.visible = !o.masked;
  if (o.rider != null) for (const node of [o.lab, o.str]) if (node) node.visible = false;
}
// Every screen works a bottle out for itself from what the room already shares, so scenes never talk to
// each other. A character's comes from their name and is the same on every screen in every fight; other
// creatures go by row ID, which every screen has too. Two characters who land on the very same shape and
// colour are told apart in name order, which every screen agrees on.
var rtPeople = new Map();
function rtDress() {
  const taken = new Set();
  rtPeople = new Map();
  for (const row of rtView.shelf.filter(row => row.look).sort((a, b) => a.look < b.look ? -1 : a.look > b.look ? 1 : a.id < b.id ? -1 : 1)) {
    let seed = rtHash(row.look.trim().toLowerCase());
    const key = () => seed % rtLooks.length + "/" + (seed >>> 8) % rtInks.length;
    for (let n = 0; taken.has(key()) && n < 50; n++) seed = rtHash(seed);
    taken.add(key()); rtPeople.set(row.id, seed);
  }
}
const rtLookOf = id => rtPeople.get(id) ?? rtHash(id);
function rtBottle(row) {
  const seed = rtLookOf(row.id), [shape, frac] = rtLooks[seed % rtLooks.length], own = rtHash(row.id);
  // A companion: a stoppered vial in its owner's colours.
  const rider = row.owner != null && rtView.rows.some(item => item.id === row.owner) ? row.owner : null;
  const o = rider != null ? {id:row.id, rider, side:"ally", fl:rtInks[(rtLookOf(rider) >>> 8) % rtInks.length], shape:"vial", frac:.72, c:[], ds:[0, 0], ab:[], ap:1}
    : {id:row.id, side:rtSide(row), fl:rtInks[(seed >>> 8) % rtInks.length], shape, frac, c:[], ds:[0, 0], ab:[], ap:1};
  o.dress = rtLookOf(rider ?? row.id); o.turn = (own % 81 - 40) / 100; o.tilt = ((own >>> 8) % 101 - 50) / 1000;
  rtSync(o, row);
  return o;
}
function rtDrop(o) {
  if (liftO === o) { liftO = null; liftK = liftTo = 0; $("liftCard").classList.remove("on"); document.body.classList.remove("lifting"); }
  if (brewing === o) { brewing = null; brewBeam.visible = false; }
  const at = pick.indexOf(o.hit); if (at >= 0) pick.splice(at, 1);
  const kill = node => {
    if (!node) return;
    node.parent?.remove(node);
    node.traverse(m => {
      m.geometry?.dispose();
      for (const mat of [].concat(m.material || [])) if (mat !== corkM && mat !== brassM) mat.dispose();
    });
  };
  o.lab?.material.map?.dispose();
  [o.g, o.caus, o.cs, o.lab, ...(o.seals || [])].forEach(kill);
}

// R127: places on the sill, left to right. A companion vial stands just right of its owner's bottle, leaning
// toward it. PSL is the usual step between neighbours; wide bottles get as much more as they need, so glass
// never runs into glass.
var rtSeats = [];
function rtSize(o) { return o.rider != null ? .55 : (o.side === "foe" && o.max > 40 ? 1.15 : 1) * (o.shape === "jug" && o.side !== "lair" ? .86 : 1); }
const rtReach = o => (o.side === "lair" ? .55 : Math.max(...SHAPES[o.shape].map(p => p[0]))) * (o.bs || BS * rtSize(o));
// How far forward of the sill's middle line a bottle stands: seats alternate, and a wide one is held back
// far enough that its glass stays behind its own name tag, which stands .26 in front of that line.
const rtDepth = (o, s, dz) => Math.min((s % 2 ? .06 : -.06) + dz, o ? .225 - rtReach(o) : Infinity);
function rtSlot(i) {
  const at = rtSeats[i] || {s:i, x:(i - (N - 1) / 2) * PSL, dz:0};
  return {s:at.s, x:at.x, z:WZ - .36 + rtDepth(F[i], at.s, at.dz)};
}
function rtLayout() {
  const here = new Map(F.map(o => [o.id, o]));
  const rides = o => o.rider != null && here.has(o.rider) && here.get(o.rider).rider == null;
  const line = [];
  let place = 0;
  F.forEach((o, i) => {
    if (rides(o)) return;
    o.lean = 0; line.push({o, i, s:place, dz:0, step:line.at(-1)?.rode ? .95 : 1});
    F.forEach((r, k) => {
      if (r.rider !== o.id || !rides(r)) return;
      line.push({o:r, i:k, s:place, dz:.05, step:line.at(-1).rode ? .45 : .58, rode:true}); r.lean = .11;
      if (r.g && r !== liftO) r.g.rotation.z = r.lean;
    });
    place++;
  });
  const depth = p => rtDepth(p.o, p.s, p.dz);
  const need = (a, b) => {
    const apart = rtReach(a.o) + rtReach(b.o) + (b.rode ? .035 : .02), dz = depth(a) - depth(b);
    return Math.sqrt(Math.max(0, apart * apart - dz * dz));
  };
  const span = step => { let x = 0; line.forEach((p, n) => { if (n) x += Math.max(step * p.step, need(line[n - 1], p)); p.x = x; }); return x; };
  // Name tags are cut to PSL, so it stops shrinking while they are still easy to read; a sill fuller than that closes up.
  PSL = .4;
  while (span(PSL) > rowW() && PSL > .29) PSL -= .005;
  const wide = span(PSL), fit = Math.min(1, rowW() / (wide || 1));
  rtSeats = [];
  for (const p of line) rtSeats[p.i] = {s:p.s, x:(p.x - wide / 2) * fit, dz:p.dz};
}
const rtRiderRows = o => (rtView?.shelf || []).filter(row => row.owner === o.id && row.id !== o.id);

// Every row stands on the sill in initiative order (no paging yet).
function rtRoster(fresh, previous) {
  const shown = rtView.shelf, keep = new Set(shown.map(row => row.id));
  for (const [id, o] of rtById) if (!keep.has(id)) { rtDrop(o); rtById.delete(id); }
  const known = new Set(previous?.rows.map(row => row.id));
  rtDress();
  // Someone joining can, rarely, change who has which bottle; that one is made again.
  for (const [id, o] of rtById) if (o.dress !== rtLookOf(o.rider ?? id)) { rtDrop(o); rtById.delete(id); }
  F.length = 0;
  const added = [];
  for (const row of shown) {
    let o = rtById.get(row.id);
    if (o) rtSync(o, row); else { o = rtBottle(row); rtById.set(row.id, o); added.push(o); }
    F.push(o);
  }
  N = F.length;
  rtLayout();
  for (const o of added) {
    makeBottle(o, F.indexOf(o)); makeSeals(o); rtSync(o, o.row);
    // A vial is small and leans on its owner; its own tag and string stay hidden (the owner's tag speaks for it).
    if (o.rider != null) { o.hit.scale.set(.5, .55, .5); o.hit.position.y = .2; o.g.rotation.z = o.lean || 0; }
    if (ENVT) { o.glassM.envMap = ENVT; o.glassM.envMapIntensity = .4; }
    // A creature that joins a running fight brews itself on the sill.
    if (!fresh && previous && !known.has(o.id) && rtView.phase === "fight" && o.side === "foe" && !brewing && !RM) {
      o.ap = 0; o.popped = false; o.u.fill.value = -1; o.gu.rev.value = -1; o.cork.visible = o.rib.visible = false; o.lab.material.opacity = 0;
      brewing = o; brewBeam.visible = true; sfx("round"); banner("A new potion is brewing…", o.n + " joins the fight");
    }
  }
  F.forEach((o, i) => { o.hit.userData.i = i; });
  active = F.findIndex(o => o.id === rtView.acting);
  sel = F.findIndex(o => o.id === scene.target);
  if (rtHistOn) bookSel = F.length; else if (rtAbOn) bookSel = F.length + 1;
}

// The first shelf usually arrives while the room is still getting ready. Waiting a moment for it lets the bottles'
// shaders be built with everything else; an empty shelf is stood in for by samples that are gone before anyone looks.
var rtViewIn = null;
async function rtBottlesIn() {
  if (!rtView) await new Promise(done => { rtViewIn = done; setTimeout(done, 1500); });
  if (F.length) return null;
  const samples = ["Player", "Enemy", "Lair"].map((kind, i) => {
    const o = rtBottle({id:"sample-" + i, name:"", kind, hp:1, max:2, conditions:""});
    makeBottle(o, i); makeSeals(o);
    return o;
  });
  return () => samples.forEach(rtDrop);
}

function rtMoth(id) {
  const o = rtById.get(id);
  if (!o) return;
  wFrom.copy(wisp.position); wTo = topOf(o).add(new THREE.Vector3(.1, .19, .15)); wT = 0;
}

/* ---------- the tale of the fight ---------- */
// When Roundtable ends a fight, the parchment rolls up and unrolls with the room's own
// recap, written line by line. It stays until the next fight starts or the log is cleared.
var rtTaleKey = null;
function rtTaleLines(t) {
  const first = name => String(name || "").split(" ")[0];
  const people = t.people || [];
  const top = value => people.reduce((best, who) => value(who) > 0 && (!best || value(who) > value(best)) ? who : best, null);
  const tally = list => list.map(({name, n}) => n > 1 ? name + " ×" + n : name).join(" · ");
  const lines = [];
  lines.push(["cork", "Defeated", t.defeated?.length ? tally(t.defeated) : "Nobody fell tonight"]);
  const blows = top(who => who.dealt);
  lines.push(["blade", "Heaviest blows", blows ? first(blows.name) + ", " + blows.dealt + " damage all told" +
    (blows.best ? " · best " + blows.best.amount + (blows.best.what ? " (" + blows.best.what + ")" : "") : "") : "Shared fairly round the table"]);
  const kind = top(who => who.healed + who.temp);
  lines.push(["drop", "Kindest hands", !kind ? "Nobody needed mending" : first(kind.name) +
    (kind.healed ? " mended " + kind.healed + " hit points" + (kind.temp ? " and gave " + kind.temp + " temporary" : "") : " gave " + kind.temp + " temporary hit points")]);
  const down = (rtView?.rows || []).filter(row => ["Player", "You"].includes(row.kind) && row.hp != null && row.hp <= 0);
  const hurt = top(who => who.taken);
  lines.push(["seal", "Closest call", down.length ? down.map(row => first(row.name) + (row.deathSaves?.dead ? " fell" : row.deathSaves?.stable ? " is stable" : " is still unconscious")).join(" · ")
    : hurt ? first(hurt.name) + " took " + hurt.taken + " damage and kept standing" : "Nobody took a scratch. Splendid."]);
  const spells = people.reduce((n, who) => n + who.spells.reduce((m, s) => m + s.n, 0), 0), caster = top(who => who.spells.reduce((m, s) => m + s.n, 0));
  lines.push(["spark", "Magic spent", spells ? spells + " spell" + (spells > 1 ? "s" : "") + " cast · " + first(caster.name) + ": " + tally(caster.spells) : "Not a drop. Saving it for later?"]);
  const r = Math.max(1, t.rounds || 1);
  lines.push(["moon", "The night", r + " round" + (r > 1 ? "s" : "") + " under a full moon · " + (teaW < .7 ? "the tea went cold" : "the tea is still warm")]);
  return lines;
}
// loud: the fight just ended here (banner, gust, the friends glow, the quill writes). Otherwise
// the scene opened after a fight, and the tale is simply on the parchment.
function rtTaleShow(tale, loud) {
  const key = rtTaleKey = tale.key;
  taleL = rtTaleLines(tale); fightOver = true;
  if (loud) { sfx("end"); banner("The fight is over", "The parchment tells the tale."); }
  // Opened after the fight, or with reduced motion: the tale is simply there, already written.
  if (!loud || RM) { taleOn = true; taleW = taleL.length; taleD = -1; drawParch(); return; }
  endG = 1.15; gust = 1.3;
  F.forEach((o, i) => { if (o.side === "ally" && !o.masked && o.hp > 0) setTimeout(() => { o.hl = 1; burst(topOf(o), 0xffe2a0, 40, true, 1.6); }, 700 + i * 240); });
  setTimeout(() => {
    if (rtTaleKey !== key) return;
    if (holding) putDown();
    rollSwap(() => { if (rtTaleKey === key) { taleOn = true; taleW = 0; taleD = -1; drawFront(); } });
    if (!saver && !photo && !bookHold && !ltHeld && restPh < 0) pitchT = LD();
  }, 2300);
}
function rtTaleOff() {
  if (rtTaleKey == null && !taleOn) return;
  rtTaleKey = null; fightOver = false; taleL = [];
  if (taleOn && RM) { taleOn = false; drawParch(); }
  else if (taleOn) rollSwap(() => { if (rtTaleKey == null) { taleOn = false; drawParch(); } });
}
function rtTale(fresh, previous) {
  const tale = rtView.phase !== "fight" ? rtView.tale : null;
  if (!tale) { rtTaleOff(); return; }
  if (tale.key === rtTaleKey) return;
  // The log grew after the end (a late heal, say): the tale rewrites quietly.
  if (rtTaleKey != null && taleOn) { rtTaleKey = tale.key; taleL = rtTaleLines(tale); taleW = taleL.length; drawParch(); return; }
  rtTaleShow(tale, !fresh && previous?.phase === "fight");
}

/* ---------- rests ---------- */
// Hold a candle (long rest) or the teacup (short rest) once the fight is over. The DM calls
// the party's rest; a player opens their sheet's rest, whose form comes as a letter.
function rtRestAsk(kind) {
  if (!rtView || restPh >= 0) return;
  if (rtView.phase === "fight") { rtNotify("Rest once the fight is over."); return; }
  if (!rtView.canRest) { rtNotify(rtView.role === "dm" ? "No players at the table to rest." : "Join the table to rest."); return; }
  sfx(kind === "long" ? "snuff" : "cup");
  rtRequest("rest", undefined, undefined, {kind});
}
function rtRestPlay(kind) {
  if (restPh >= 0) return;
  kind === "long" ? longRest() : shortRest();
}
// The time-lapse is the room's: real HP, slots and powers arrive from the sheets.
function wakeRested() {
  F.forEach(o => { if (o.side === "ally" && !o.masked) { o.hl = 1; o.sl = .8; } });
  for (const c of cands) { for (const d of c.dr) d.ms.forEach(m => { S.remove(m); }); c.dr = []; spawnDrip(c, undefined, rnd(.2, .4)); }
  burnT0 = T; burnTick(0); teaW = 1; sfx("heal"); setTimeout(() => sfx("birds"), 300); hud();
}
function shortRested() { drawParch(); }

/* ---------- interface ---------- */
document.body.insertAdjacentHTML("beforeend", `
<button type="button" id="rtJournal" class="hud" data-rt="ledger" aria-expanded="false">Journal</button>
<aside id="rtPanel" class="hud" hidden aria-live="polite"></aside>
<div id="rtNotice" class="hud" role="status" hidden></div>
<div id="rtResult" class="rt-sr" aria-live="polite"></div>`);
const rtBox = $("rtPanel");

// Move focus only while this frame already has it (a paused or unfocused frame may not take it).
function rtFocus(node) { if (node && document.hasFocus()) node.focus({preventScroll:true}); }
function rtNotify(message) {
  const box = $("rtNotice");
  box.textContent = message; box.hidden = false;
  clearTimeout(rtTimer); rtTimer = setTimeout(() => { box.hidden = true; }, 4200);
}
// No floating panels: Acting, Target and Next live on the tags, the moonbeam and the
// ring; the round on the wax seal; everything else on the parchment and in the book.
function hud() {
  if (!rtView) return;
  $("rnd").textContent = rtView.phase === "fight" ? String(rtView.round) : "–";
  for (const node of rtBox.querySelectorAll("[data-edit],#rtAmount")) node.disabled = Boolean(rtView.busy || scene.pending);
  bookDirty = true;
  drawParch();
}

// Which panel Actions opens: the player's own sheet, or the DM's acting or chosen monster.
function rtActionsId() {
  if (!rtView) return {ok:false};
  if (rtView.role === "player") return {ok:true, id:undefined};
  const pickable = row => row && row.kind === "Enemy" && row.actions === true && !row.masked;
  for (const id of [rtPaperFor, rtInspect, rtView.acting, scene.target]) if (pickable(rtRow(id))) return {ok:true, id};
  return {ok:false};
}
function rtRequest(action, id, amount, detail) {
  if (scene.request(action, id, amount, detail)) { hud(); rtRender(); return true; }
  if (rtView?.busy || scene.pending) rtNotify("Waiting for the room to confirm the previous change.");
  return false;
}
// The parchment comes up to read; taps on it while held are the artifact's own (rows, corner).
function paperTap() {
  if (holding) { putDown(); return; }
  if (ltHeld) return;
  pickUp();
}
// No fight is running: the DM's bell starts it. After a fight it takes a second ring, so a stray one
// never replaces the tale. With nobody left to fight, Classic is where the next one is set up.
var startAsked = -1e9;
function requestStart() {
  if (!rtView.rows.some(row => row.kind === "Enemy" && row.hp !== 0)) { rtRequest("classic"); return false; }
  if (rtView.tale && performance.now() - startAsked > 8000) {
    startAsked = performance.now();
    rtNotify("This fight is over. Ring again to start a new one with everyone here.");
    return false;
  }
  startAsked = -1e9;
  return rtRequest("start");
}
function requestTurn() {
  if (!rtView) return false;
  if (rtView.role === "dm" && rtView.phase !== "fight") return requestStart();
  if (!sceneCanEndTurn(rtView)) { rtNotify(rtView.role === "player" ? "The bell rings for your turn only." : "Start the fight in Classic first."); return false; }
  // The last enemy is down: the bell ends the fight.
  if (sceneWon(rtView) && rtView.role === "dm") return rtRequest("end");
  // A player's turn is theirs to end: the DM's bell stays still (Classic can still move a stuck turn on).
  const acting = rtRow(rtView.acting);
  if (rtView.role === "dm" && acting?.kind === "Player" && !acting.guest) { rtNotify(shortName({n:acting.name, side:"ally"}) + " rings the bell to end their own turn."); return false; }
  return rtRequest("next", rtView.acting);
}
function bottleTap(o) {
  if (!o || !rtView || o.masked) return;
  // A companion that acts on its owner's turn has no turn of its own to target: its page opens.
  if (o.row.rides) { o.wobT = 0; sfx("clink", o); if (!narrow()) { bookSel = F.indexOf(o); openBook(); } return; }
  const row = o.row, intent = sceneRowAction(rtView, row, scene.target);
  o.wobT = 0; sfx("clink", o);
  if (intent === "inspect") { if (narrow()) rtOpen("inspect", row.id); else { bookSel = F.indexOf(o); openBook(); } }
  else if (intent === "target") scene.setTarget(row.id);
  else if (intent === "clear") scene.setTarget(null);
}
function openLedger() { rtPanel === "ledger" ? rtClose() : rtOpen("ledger"); }

/* ---------- the grimoire: Turn order and each combatant's page ---------- */
var bookSel = -1, bookText = [];
const rtPageable = o => Boolean(o && !o.masked);
function openBook() {
  if (!rtView) return;
  if (narrow()) { openLedger(); return; }
  if (bookHold) return;
  // Opened afresh, the book shows a combatant.
  rtSlip = null;
  rtHistOn = rtAbOn = false;
  if (!rtPageable(F[bookSel])) {
    const start = [scene.target, rtView.acting].map(id => F.findIndex(o => o.id === id)).find(i => rtPageable(F[i]));
    bookSel = start ?? F.findIndex(rtPageable);
  }
  bookDirty = true; bookUp();
}
function bookPage(o) { if (rtPageable(o)) { rtHistOn = rtAbOn = false; bookSel = F.indexOf(o); sfx("clink", o); } }
function bookStep(dir) {
  if (rtAbOn) { rtAbStep(dir); return; }
  rtHistOn = false;
  for (let k = 1; k <= F.length; k++) {
    const i = (bookSel + dir * k + F.length * 2) % F.length;
    if (rtPageable(F[i])) { bookSel = i; return; }
  }
}
// The DM changes HP straight from a page: an enemy's own HP, or a player's (it reaches their sheet, as from Classic).
// A player changes their own HP from their own page, as with the sheet's HP box.
const rtHpPage = o => Boolean(o && (rtView?.role === "dm" ? (o.row.kind === "Enemy" && o.row.hp != null) || o.row.kind === "Player" && !(o.row.guest && o.row.hp == null)
  : o.row.kind === "You" && o.row.hp != null));
function bookHP(kind) {
  const o = F[bookSel];
  if (!rtHpPage(o)) return;
  if (rtRequest(kind, o.id, bookAmt)) sfx("scratch");
}
function bookInk(x, txt, px, py, font, col, align = "left") { inkT(x, txt, px, py, font, col, align); bookText.push(txt); }
function bookButton(x, side, label, cx, cy, w, col, act, on = true) {
  x.globalAlpha = on ? 1 : .35; x.strokeStyle = col; x.lineWidth = 3; x.beginPath();
  x.roundRect ? x.roundRect(cx - w / 2, cy - 42, w, 62, 12) : x.rect(cx - w / 2, cy - 42, w, 62); x.stroke();
  bookInk(x, label, cx, cy, '34px "IM Fell English SC", serif', col, "center"); x.globalAlpha = 1;
  if (on) { hitBox(side, cx - w / 2, cy - 42, cx + w / 2, cy + 20, act); bookHits.at(-1).label = label; }
}

/* Rules words (R163): in the grimoire and in a letter, a word such as "paralyzed" has a dotted line of
   ink under it. Tapping it lays a slip of paper with its meaning on the page; the next tap takes it away. */
var rtSlip = null;
// The rules words in wrapped lines. A term can run over a line's end, so the lines are read as one text.
function rtRuleLines(lines) {
  const found = ruleWords.find(lines.join(" "));
  let from = 0;
  return lines.map(line => {
    const at = from, to = at + line.length;
    from = to + 1;
    return found.filter(word => word.index < to && word.index + word.word.length > at)
      .map(word => ({name:word.name, rule:word.rule, start:Math.max(0, word.index - at), end:Math.min(line.length, word.index + word.word.length - at)}));
  });
}
// Underline a line's words where it was inked, and hand each one's box to `tap`.
function rtUnderline(x, line, words, px, py, tap) {
  for (const word of words) {
    const x0 = px + x.measureText(line.slice(0, word.start)).width, x1 = px + x.measureText(line.slice(0, word.end)).width;
    x.save(); x.shadowBlur = 0; x.strokeStyle = "rgba(122,58,16,.85)"; x.lineWidth = 2.4; x.lineCap = "round"; x.setLineDash([.1, 5.5]);
    x.beginPath(); x.moveTo(x0 + 1, py + 7); x.lineTo(x1, py + 7); x.stroke(); x.restore();
    tap(word, [x0 - 4, py - 25, x1 + 4, py + 9]);
  }
}
// The slip itself, under the word or over it, inside [x0, y0, x1, y1]. Returns the box it covers.
function rtSlipDraw(x, slip, [x0, y0, x1, y1]) {
  const w = x1 - x0, body = '26px "Alegreya Sans", sans-serif';
  x.save(); x.font = body;
  const lines = wrap(x, slip.rule, w - 60), h = 74 + lines.length * 32;
  const top = Math.max(y0, slip.y + 20 + h <= y1 ? slip.y + 20 : slip.y - 38 - h);
  x.translate(x0 + w / 2, top + h / 2); x.rotate(-.008); x.translate(-w / 2, -h / 2);
  const paper = x.createLinearGradient(0, 0, w, h);
  paper.addColorStop(0, "#f8edd0"); paper.addColorStop(1, "#ead7ab");
  x.shadowColor = "rgba(50,26,8,.6)"; x.shadowBlur = 20; x.shadowOffsetY = 7; x.fillStyle = paper;
  // Torn along its lower edge.
  const r = rtSeed(slip.name);
  x.beginPath(); x.moveTo(0, 0); x.lineTo(w, 2);
  for (let k = 0; k <= 22; k++) x.lineTo(w - w * k / 22, h - r() * 7);
  x.closePath(); x.fill();
  x.shadowColor = "transparent"; x.strokeStyle = "rgba(110,70,30,.4)"; x.lineWidth = 1.4; x.stroke();
  inkT(x, slip.name, 30, 42, '33px "IM Fell English SC", serif', "#7a1f16");
  lines.forEach((line, k) => inkT(x, line, 30, 78 + k * 32, body, "#2a1708"));
  x.restore();
  return [x0, top, x1, top + h];
}
const rtSlipOff = () => { rtSlip = null; sfx("paper"); };
// One inked line of a page, with its rules words.
function bookRules(x, side, line, words, px, py, font, col) {
  bookInk(x, line, px, py, font, col);
  rtUnderline(x, line, words, px, py, (word, box) => {
    hitBox(side, ...box, () => { rtSlip = {side, name:word.name, rule:word.rule, y:py, page:rtSlipPage()}; sfx("paper"); });
    Object.assign(bookHits.at(-1), {label:"rule " + word.name, word:true});
  });
}
// A slip belongs to the page it was laid on.
const rtSlipPage = () => [bookSel, rtAbOn, rtAbId, rtAbPart, F[bookSel]?.id].join("/");
function rtSlipBook() {
  if (rtSlip && rtSlip.page !== rtSlipPage()) rtSlip = null;
  if (!rtSlip) return;
  const box = rtSlipDraw((rtSlip.side === "L" ? cvL : cvR).getContext("2d"), rtSlip, [70, 40, BPX - 78, BPY - 130]);
  bookText.push(rtSlip.name, rtSlip.rule);
  const all = {act:rtSlipOff, x0:0, x1:BPX, y0:0, y1:BPY - 130};
  // The slip covers what it lies on. Everything else still works, and a tap on bare paper takes the slip away.
  bookHits.unshift({side:rtSlip.side, x0:box[0], y0:box[1], x1:box[2], y1:box[3], act:rtSlipOff, label:"rules slip"});
  bookHits.push({...all, side:"L"}, {...all, side:"R"});
}
// Left page: the combatant the book is open at.
/* History: the room's log (DM) or the player's own activity, newest first, inked across the
   spread after the last combatant's page. "older" and "newer" turn through it. */
var rtHistOn = false, rtHistSpread = 0, rtHistBack = -1;
function rtHistory() {
  if (!rtView) return;
  if (narrow()) { rtRequest("history"); return; }
  rtHistBack = rtHistOn ? rtHistBack : bookSel; rtHistOn = true; rtAbOn = false; rtHistSpread = 0;
  bookSel = F.length; bookDirty = true;
  if (!bookHold) bookUp();
}
function rtHistPages(x) {
  // Left pages start under the title and its rule; right pages start near the top edge.
  const topL = 250, topR = 120, bottom = BPY - 150, w = BPX - 86 - 150, pages = [[]];
  let y = topL;
  x.font = '26px "Alegreya Sans", sans-serif';
  for (const entry of (rtView?.history || []).slice().reverse()) {
    const lines = wrap(x, String(entry.label || ""), w).slice(0, 3), h = lines.length * 32 + 16;
    if (y + h > bottom && pages.at(-1).length) { pages.push([]); y = pages.length % 2 ? topL : topR; }
    pages.at(-1).push({round:entry.round, lines, y}); y += h;
  }
  return pages;
}
function rtHistPage(c, side) {
  const x = c.getContext("2d"); x.drawImage(side === "L" ? baseL : baseR, 0, 0);
  const L = 86, pages = rtHistPages(x), last = Math.max(0, Math.ceil(pages.length / 2) - 1);
  rtHistSpread = Math.min(rtHistSpread, last);
  const page = pages[rtHistSpread * 2 + (side === "L" ? 0 : 1)] || [];
  if (side === "L") {
    bookText = [];
    bookInk(x, rtView?.role === "player" ? "Your activity" : "History", L, 122, '58px "IM Fell English SC", serif', "#2a1708");
    bookInk(x, rtHistSpread ? "earlier still" : "newest first", L + 2, 164, 'italic 27px "IM Fell English", serif', "#6a4a28");
    x.strokeStyle = "rgba(90,50,20,.45)"; x.lineWidth = 3; x.beginPath(); x.moveTo(L, 188); x.quadraticCurveTo(BPX / 2, 200, BPX - 90, 186); x.stroke();
    if (!pages[0].length) bookInk(x, "Nothing has happened yet.", L, 240, 'italic 30px "IM Fell English", serif', "#5a3414");
  }
  for (const entry of page) {
    bookInk(x, entry.round ? "R" + entry.round : "·", L, entry.y, 'italic 24px "IM Fell English", serif', "#7a5a38");
    entry.lines.forEach((line, k) => bookInk(x, line, L + 64, entry.y + k * 32, '26px "Alegreya Sans", sans-serif', "#2a1708"));
  }
  if (side === "L" && rtHistSpread > 0) bookButton(x, "L", "‹ Newer", L + 90, BPY - 96, 170, "#5a3414", () => { rtHistSpread--; sfx("paper"); bookDirty = true; });
  if (side === "R") {
    if (rtHistSpread < last) bookButton(x, "R", "Older ›", BPX - 180, BPY - 96, 170, "#5a3414", () => { rtHistSpread++; sfx("paper"); bookDirty = true; });
    const back = F[rtHistBack] && rtPageable(F[rtHistBack]) ? F[rtHistBack] : null;
    bookButton(x, "R", back ? "Back to " + shortName(back) : "Back to the turn order", 260, BPY - 96, 360, "#2c4c86",
      () => { rtHistOn = false; bookSel = back ? F.indexOf(back) : Math.max(0, F.findIndex(rtPageable)); sfx("paper"); bookDirty = true; });
  }
  corner(x, side === "L", side === "L" ? "back" : "next");
}
// Spreads after the last combatant's page: History, and the player's abilities.
const rtExtra = i => (rtHistOn && i === F.length) || (rtAbOn && i === F.length + 1);

/* Spells and abilities (R143): the player's own, in the sheet's words. The left page lists them under
   every slot and resource; the right page is the one being read, with what it can do from here. A small
   open book beside a line on the parchment opens the book at that page. */
var rtNear = 0;
// The book comes closer while it is being read.
function rtBookNear(dt) { rtNear += ((rtAbOn && bookHold ? 1 : 0) - rtNear) * Math.min(1, dt * 5); return rtNear * .065; }
var rtAbOn = false, rtAbId = null, rtAbPart = 0, rtAbParts = 1, rtAbList = -1;
const rtPages = () => rtView?.pages || [];
const rtAbPage = () => rtPages().find(page => page.id === rtAbId) || rtPages()[0];
const rtOrdinal = n => n + (["th", "st", "nd", "rd"][n] || "th");
const rtPoolName = pool => pool.slot ? (pool.pact ? "Pact " : "") + rtOrdinal(pool.slot) : pool.name;
// Read one ability; without an ID, the page last read.
function rtRead(id) {
  if (!rtPages().length) return;
  if (id != null) { rtAbId = id; rtAbPart = 0; }
  rtAbList = -1;
  if (narrow()) { rtOpen("read"); return; }
  rtHistOn = false; rtAbOn = true; bookSel = F.length + 1; bookDirty = true;
  if (bookHold) sfx("paper"); else { rtSlip = null; bookUp(); }
}
// The folded corners read on through a long text, then turn to the next ability.
function rtAbStep(dir) {
  const pages = rtPages(), at = pages.indexOf(rtAbPage());
  if (dir > 0 && rtAbPart + 1 < rtAbParts) rtAbPart++;
  else if (dir < 0 && rtAbPart > 0) rtAbPart--;
  else if (pages.length) { rtAbId = pages[(at + dir + pages.length) % pages.length].id; rtAbPart = 0; rtAbList = -1; }
  sfx("paper"); bookDirty = true;
}
function rtAbUse(use) {
  if (!rtRequest("use", undefined, undefined, {ability:use.id})) return;
  rtUsing = performance.now(); sfx("whoosh");
  if (bookHold) bookDown(); else if (rtPanel) rtClose();
}
// Resources as they would be ticked off in ink: a ring for each, filled while it is left.
function rtAbPools(x, px, y, width) {
  const font = '26px "Alegreya Sans", sans-serif', right = px + width;
  let cx = px, rows = 1;
  for (const pool of rtView?.pools || []) {
    x.font = font;
    const name = fitName(x, rtPoolName(pool), 330), count = pool.capacity > 6 ? pool.remaining + " / " + pool.capacity : "";
    const w = x.measureText(name).width + 10 + (count ? x.measureText(count).width : pool.capacity * 20);
    if (cx > px && cx + w > right) { if (rows === 5) break; cx = px; y += 36; rows++; }
    bookInk(x, name, cx, y, font, pool.remaining ? "#3e2a14" : "#8a7458");
    let rx = cx + x.measureText(name).width + 10;
    if (count) bookInk(x, count, rx, y, font, "#7a3a10");
    else for (let k = 0; k < pool.capacity; k++, rx += 20) {
      x.strokeStyle = "#7a3a10"; x.fillStyle = "#7a3a10"; x.lineWidth = 2; x.beginPath(); x.arc(rx + 8, y - 9, 7, 0, 7);
      if (k < pool.remaining) x.fill(); x.stroke();
    }
    cx += w + 26;
  }
  return y;
}
function rtAbLeft(c) {
  const x = c.getContext("2d"), L = 86, pages = rtPages(), open = rtAbPage(), own = F.find(o => o.row.kind === "You");
  x.drawImage(baseL, 0, 0); bookText = [];
  bookInk(x, "Spells & abilities", L, 118, '54px "IM Fell English SC", serif', "#2a1708");
  if (own) {
    x.font = 'italic 26px "IM Fell English", serif';
    bookInk(x, fitName(x, "‹ " + shortName(own) + "’s page", 230), BPX - 90, 160, 'italic 26px "IM Fell English", serif', "#2c4c86", "right");
    hitBox("L", BPX - 330, 130, BPX - 60, 176, () => bookPage(own)); bookHits.at(-1).label = "own page";
  }
  bookInk(x, "What you have left", L + 2, 160, 'italic 26px "IM Fell English", serif', "#6a4a28");
  let y = rtView?.pools?.length ? rtAbPools(x, L, 206, BPX - L - 90) : 170;
  y += 22; x.strokeStyle = "rgba(90,50,20,.45)"; x.lineWidth = 3; x.beginPath(); x.moveTo(L, y); x.quadraticCurveTo(BPX / 2, y + 10, BPX - 90, y - 2); x.stroke();
  // The list, under its headings, as many lines to a page as fit.
  const top = y + 44, lists = [[]];
  let ly = top, group = null;
  for (const page of pages) {
    const need = page.group === group ? 40 : 86;
    if (ly + need > BPY - 142 && lists.at(-1).length) { lists.push([]); ly = top; group = null; }
    if (page.group !== group) { group = page.group; lists.at(-1).push({head:group, y:ly}); ly += 40; }
    lists.at(-1).push({page, y:ly}); ly += 40;
  }
  const at = rtAbList >= 0 ? Math.min(rtAbList, lists.length - 1) : Math.max(0, lists.findIndex(list => list.some(line => line.page === open)));
  for (const {head, page, y:py} of lists[at]) {
    if (head) { bookInk(x, head, L, py, '29px "IM Fell English SC", serif', "#6a3a14"); continue; }
    const usable = page.uses.some(use => use.ok), font = (page === open ? "600 " : "") + '28px "Alegreya Sans", sans-serif';
    x.font = font;
    const name = fitName(x, page.name, BPX - L - 120);
    bookInk(x, name, L + 18, py, font, usable ? "#2a1708" : "#7a6448");
    if (page === open) { x.strokeStyle = "rgba(40,20,8,.5)"; x.lineWidth = 2; x.beginPath(); x.moveTo(L + 18, py + 7); x.lineTo(L + 18 + x.measureText(name).width, py + 8); x.stroke(); }
    hitBox("L", L, py - 29, BPX - 80, py + 11, () => { rtAbList = at; rtAbId = page.id; rtAbPart = 0; sfx("paper"); });
    bookHits.at(-1).label = "read " + page.name;
  }
  if (at > 0) bookButton(x, "L", "‹ Earlier", 350, BPY - 82, 160, "#5a3414", () => { rtAbList = at - 1; sfx("paper"); });
  if (at + 1 < lists.length) bookButton(x, "L", "More ›", 540, BPY - 82, 160, "#5a3414", () => { rtAbList = at + 1; sfx("paper"); });
  corner(x, true, "back");
}
function rtAbRight(c) {
  const x = c.getContext("2d"), page = rtAbPage(), L = 82, W = BPX - L - 96;
  x.drawImage(baseR, 0, 0);
  if (!page) { bookInk(x, "Nothing written here yet.", L, 140, 'italic 30px "IM Fell English", serif', "#5a3414"); corner(x, false, "next"); return; }
  x.font = '50px "IM Fell English SC", serif';
  bookInk(x, fitName(x, page.name, W), L, 118, x.font, "#2a1708");
  x.font = 'italic 27px "IM Fell English", serif';
  bookInk(x, fitName(x, page.hint, W), L + 2, 158, x.font, "#6a4a28");
  x.strokeStyle = "rgba(90,50,20,.45)"; x.lineWidth = 3; x.beginPath(); x.moveTo(L, 180); x.quadraticCurveTo(BPX / 2, 190, BPX - 92, 178); x.stroke();
  // What it can do from here stands at the foot of the page, whichever part of the text is open.
  const why = page.uses.find(use => !use.ok && use.why)?.why || "";
  let foot = BPY - 142 - page.uses.length * 74 - (why ? 34 : 0);
  // The text: the numbers first, then the rules, cut into parts that fit.
  const lines = [], put = (text, font, col, gap) => {
    x.font = font;
    const wrapped = wrap(x, text, W), words = rtRuleLines(wrapped);
    wrapped.forEach((line, k) => lines.push({line, words:words[k], font, col, gap:k ? 0 : gap}));
  };
  const bold = '600 25px "Alegreya Sans", sans-serif';
  let run = "";
  x.font = bold;
  for (const [label, value] of page.facts) {
    const fact = label + " " + value, joined = run ? run + "  ·  " + fact : fact;
    if (run && x.measureText(joined).width > W) { put(run, bold, "#5a2a0a", 0); run = fact; } else run = joined;
  }
  if (run) put(run, bold, "#5a2a0a", 0);
  page.text.forEach((text, k) => put(text, '26px "Alegreya Sans", sans-serif', "#2a1708", k ? 9 : page.facts.length ? 14 : 0));
  if (!page.text.length) put("Your sheet has no description for this one.", 'italic 26px "IM Fell English", serif', "#6a4a28", 14);
  const parts = [[]];
  let y = 226;
  for (const item of lines) {
    if (y + item.gap > foot && parts.at(-1).length) { parts.push([]); y = 226; }
    y += parts.at(-1).length ? item.gap : 0;
    parts.at(-1).push({...item, y}); y += 32;
  }
  rtAbParts = parts.length; rtAbPart = Math.min(rtAbPart, parts.length - 1);
  for (const item of parts[rtAbPart]) bookRules(x, "R", item.line, item.words, L, item.y, item.font, item.col);
  if (parts.length > 1) bookInk(x, rtAbPart + 1 + " of " + parts.length, BPX / 2, BPY - 58, 'italic 24px "IM Fell English", serif', "#7a5a38", "center");
  if (why) { x.font = 'italic 25px "IM Fell English", serif'; bookInk(x, fitName(x, why, W), BPX / 2, foot + 40, x.font, "#8a3a1a", "center"); foot += 34; }
  const free = !rtView.busy && !scene.pending;
  page.uses.forEach((use, k) => bookButton(x, "R", use.label, BPX / 2, foot + 66 + k * 74, 380, "#2c4c86", () => rtAbUse(use), use.ok && free));
  corner(x, false, rtAbPart + 1 < parts.length ? "read on" : "next");
}
function drawLeft(c, o, i) {
  if (rtHistOn && i === F.length) return rtHistPage(c, "L");
  if (rtAbOn && i === F.length + 1) return rtAbLeft(c);
  const x = c.getContext("2d"); x.drawImage(baseL, 0, 0); bookText = [];
  const L = 86;
  if (!o || !rtView) { bookInk(x, "No one at the table yet", L, 140, 'italic 34px "IM Fell English", serif', "#5a3414"); corner(x, true, "back"); return; }
  const row = o.row;
  let nf = 58; x.font = nf + 'px "IM Fell English SC", serif';
  while (x.measureText(o.n).width > BPX - 170 && nf > 34) { nf -= 2; x.font = nf + 'px "IM Fell English SC", serif'; }
  bookInk(x, o.n, L, 122, nf + 'px "IM Fell English SC", serif', "#2a1708");
  const marks = [row.kind, row.ac != null && "AC " + row.ac, (o.id === rtView.acting || o.acts) && "acting", o.id === scene.target && "target",
    o.id === rtView.next && o.id !== rtView.acting && "next", row.revealed === false && "hidden from players", row.skipped && o.side === "lair" && "skipped"].filter(Boolean);
  bookInk(x, marks.join(" · "), L + 2, 164, 'italic 27px "IM Fell English", serif', "#6a4a28");
  x.strokeStyle = o.side === "foe" ? "rgba(150,40,30,.6)" : o.side === "lair" ? "rgba(40,90,140,.6)" : "rgba(40,110,60,.6)";
  x.lineWidth = 3; x.beginPath(); x.moveTo(L, 188); x.quadraticCurveTo(BPX / 2, 200, BPX - 90, 186); x.stroke();
  let y = 262;
  if (o.side === "lair") bookInk(x, "Acts on initiative 20 and loses ties.", L, y, '26px "Alegreya Sans", sans-serif', "#3e2a14");
  else if (o.known) {
    const f = Math.max(0, o.hp) / o.max;
    const big = o.hp + " of " + o.max;
    bookInk(x, big, L, y + 6, '52px "IM Fell English", serif', "#2a1708");
    x.font = '52px "IM Fell English", serif';
    const after = L + x.measureText(big).width + 18;
    const saves = row.deathSaves && o.hp <= 0 && !row.deathSaves.dead && !row.deathSaves.stable
      ? " · saves " + (row.deathSaves.successes || 0) + "✓ " + (row.deathSaves.failures || 0) + "✗" : "";
    bookInk(x, "hit points" + (row.temp ? " · +" + row.temp + " temporary" : "") + (o.hp > 0 && f <= .5 ? " · bloodied" : o.hp <= 0 ? (o.side === "foe" ? " · defeated" : " · " + downWord(o).toLowerCase() + saves) : ""), after, y + 4,
      'italic 27px "IM Fell English", serif', f <= .5 ? "#8a3a1a" : "#6a4a28");
    const bw = BPX - L - 100; x.strokeStyle = "#5a3a1a"; x.lineWidth = 2; x.strokeRect(L, y + 32, bw, 20);
    const g = x.createLinearGradient(L, 0, L + bw, 0); g.addColorStop(0, o.fl[1]); g.addColorStop(1, o.fl[0]);
    x.globalAlpha = .75; x.fillStyle = g; x.fillRect(L + 3, y + 35, (bw - 6) * f, 14); x.globalAlpha = 1;
  } else bookInk(x, o.side === "foe" ? "How hurt it is stays with the DM." : "Their health is theirs to share.", L, y, 'italic 29px "IM Fell English", serif', "#5a3414");
  y = 400;
  if (row.kind === "You" && rtView.pools?.length) y = rtAbPools(x, L, y, BPX - L - 90) + 64;
  else if (row.resources?.length) {
    for (const item of row.resources.slice(0, 4)) {
      bookInk(x, item.name, L, y, '28px "Alegreya Sans", sans-serif', "#3e2a14");
      bookInk(x, item.remaining + " / " + item.capacity, BPX - 100, y, '28px "Alegreya Sans", sans-serif', "#3e2a14", "right"); y += 40;
    }
    y += 20;
  }
  if (row.budget) { bookInk(x, row.budget.map((ready, i) => ["Action", "Bonus", "Reaction"][i] + (ready ? " ready" : " used")).join(" · "), L, y, 'italic 26px "IM Fell English", serif', "#5a3414"); y += 60; }
  if (o.side !== "lair") {
    bookInk(x, "What ails them", L, y, '36px "IM Fell English SC", serif', "#3a220e"); y += 54;
    if (!o.c.length) bookInk(x, o.known || o.mine || rtView.role === "dm" ? "Nothing at the moment." : "Nothing you can see.", L, y, 'italic 26px "IM Fell English", serif', "#5a3414");
    for (const k of o.c.slice(0, 7)) {
      x.fillStyle = COND[k]; x.strokeStyle = "#4a3018"; x.lineWidth = 1.5; x.beginPath(); x.arc(L + 12, y - 9, 10, 0, 7); x.fill(); x.stroke();
      const line = k === "Concentrating" && row.concentration ? "Concentrating · " + row.concentration : k;
      bookRules(x, "L", line, rtRuleLines([line])[0].slice(0, 1), L + 34, y, '600 27px "Alegreya Sans", sans-serif', "#2a1708"); y += 46;
    }
  }
  corner(x, true, "back");
}
// Right page: what can be done from here, then the turn order.
function drawRight(c, o, i) {
  if (rtHistOn && i === F.length) return rtHistPage(c, "R");
  if (rtAbOn && i === F.length + 1) return rtAbRight(c);
  const x = c.getContext("2d"); x.drawImage(baseR, 0, 0);
  const M = BPX / 2 + 6, dm = rtView?.role === "dm", row = o?.row;
  let y = 110;
  if (rtHpPage(o)) {
    // Whose HP this changes is said plainly, so a monster's own page never reads like an attack.
    bookInk(x, "Hit points", M, y, '42px "IM Fell English SC", serif', "#3a220e", "center");
    x.font = 'italic 24px "IM Fell English", serif';
    bookInk(x, fitName(x, "of " + o.n + (row.guest ? "" : row.kind === "Player" ? " · goes to their sheet" : row.kind === "You" ? " · goes to your sheet" : " · after resistances"), BPX - 150), M, y + 34, 'italic 24px "IM Fell English", serif', "#6a4a28", "center");
    const ay = y + 130;
    bookInk(x, String(bookAmt), M, ay, '104px "IM Fell English", serif', "#2a1708", "center");
    for (const [d, cx] of [[-5, M - 240], [-1, M - 150], [1, M + 150], [5, M + 240]]) {
      x.strokeStyle = "#6a4512"; x.lineWidth = 2; x.beginPath(); x.arc(cx, ay - 36, d * d > 1 ? 28 : 34, 0, 7); x.stroke();
      inkT(x, (d > 0 ? "+" : "−") + Math.abs(d), cx, ay - 26, (d * d > 1 ? "22" : "28") + 'px "Alegreya Sans", sans-serif', "#4a2a10", "center");
      hitBox("R", cx - 38, ay - 74, cx + 38, ay + 2, () => { bookAmt = Math.max(1, Math.min(999, bookAmt + d)); amtBuf = ""; sfx("paper"); bookDirty = true; });
    }
    const busy = !rtView.busy && !scene.pending;
    bookButton(x, "R", "Damage", M - 130, ay + 86, 210, "#8a2a1a", () => bookHP("damage"), busy);
    bookButton(x, "R", "Heal", M + 130, ay + 86, 210, "#2a6a3a", () => bookHP("heal"), busy);
    y = ay + 128;
    if (row.kind === "Enemy") { bookButton(x, "R", row.revealed ? "Hide from players" : "Reveal to players", M, y + 36, 420, "#4a3a6a", () => rtRequest("reveal", o.id), busy); y += 76; }
  }
  if (row && !row.rides) {
    const actions = dm ? row.kind === "Enemy" && row.actions === true : row.kind === "You";
    bookButton(x, "R", scene.target === o.id ? "Clear target" : "Set target", actions ? M - 130 : M, y + 40, actions ? 230 : 300, "#8a4a00",
      () => { scene.setTarget(scene.target === o.id ? null : o.id); bookDirty = true; });
    if (actions) bookButton(x, "R", "Actions", M + 130, y + 40, 230, "#2c4c86", () => { bookDown(); rtPaperFor = dm ? o.id : null; rtPage = 0; pickUp(); });
    y += 96;
  }
  if (row?.kind === "You" && rtPages().length) { bookButton(x, "R", "Spells & abilities", M, y + 18, 490, "#5a3414", () => rtRead(null)); y += 74; }
  // A companion's own bonus action, such as an Eldritch Cannon's, with what it does.
  for (const page of rtPages().filter(item => row && item.companion === row.id)) {
    bookInk(x, "What it does", M, y, '38px "IM Fell English SC", serif', "#3a220e", "center"); y += 40;
    x.font = '25px "Alegreya Sans", sans-serif';
    const lines = page.text.flatMap(text => wrap(x, text, BPX - 176));
    const words = rtRuleLines(lines);
    lines.slice(0, 8).forEach((line, k) => { bookRules(x, "R", line + (k === 7 && lines.length > 8 ? " …" : ""), words[k], 78, y, '25px "Alegreya Sans", sans-serif', "#2a1708"); y += 31; });
    if (page.hint) { bookInk(x, page.hint, 78, y + 4, 'italic 25px "IM Fell English", serif', "#6a4a28"); y += 34; }
    if (lines.length > 8) { bookInk(x, "Read all ›", BPX - 100, y - 30, 'italic 26px "IM Fell English", serif', "#2c4c86", "right"); hitBox("R", BPX - 260, y - 62, BPX - 80, y - 16, () => rtRead(page.id)); }
    const use = page.uses[0];
    if (use.why) { bookInk(x, use.why, M, y + 14, 'italic 25px "IM Fell English", serif', "#8a3a1a", "center"); y += 32; }
    bookButton(x, "R", use.label, M, y + 46, 440, "#2c4c86", () => rtAbUse(use), use.ok && !rtView.busy && !scene.pending); y += 96;
  }
  // The order, top to bottom; the open page is underlined.
  x.strokeStyle = "rgba(90,50,20,.3)"; x.lineWidth = 1.5; x.beginPath(); x.moveTo(70, y - 20); x.lineTo(BPX - 90, y - 20); x.stroke();
  bookInk(x, "Turn order", 70, y + 22, '32px "IM Fell English SC", serif', "#3a220e");
  bookButton(x, "R", "History", BPX - 170, y + 22, 170, "#5a3414", () => rtHistory());
  y += 64;
  const rows = rtView?.shelf || [], room = Math.max(1, Math.floor((BPY - 126 - y) / 42));
  const at = Math.max(0, Math.min(rows.length - room, rows.findIndex(r => r.id === o?.id) - Math.floor(room / 2)));
  for (const r of rows.slice(at, at + room)) {
    const fo = rtById.get(r.id), open = r.id === o?.id;
    const mark = r.id === rtView.acting || r.acts ? "☾ " : r.id === scene.target ? "◎ " : "";
    x.globalAlpha = r.masked ? .5 : 1;
    inkT(x, String(r.score ?? ""), 78, y, '24px "Alegreya Sans", sans-serif', "#6a4a28");
    if (r.rides) { bookInk(x, "and " + mark + r.name, 150, y, 'italic 26px "IM Fell English", serif', "#5a3a1a"); }
    else bookInk(x, mark + r.name, 122, y, (open ? "600 " : "") + '30px "Alegreya Sans", sans-serif', r.id === rtView.acting || r.acts ? "#2c4c86" : r.id === scene.target ? "#8a4a00" : "#2a1708");
    const nx = r.rides ? 150 : 122;
    if (open) { x.strokeStyle = "rgba(40,20,8,.5)"; x.lineWidth = 2; x.beginPath(); x.moveTo(nx, y + 7); x.lineTo(nx + x.measureText((r.rides ? "and " : "") + mark + r.name).width, y + 8); x.stroke(); }
    x.globalAlpha = 1;
    if (fo && !r.masked) { hitBox("R", 70, y - 30, BPX - 90, y + 11, () => bookPage(fo)); bookHits.at(-1).label = "page " + r.name; }
    y += 42;
  }
  if (rows.length > room) inkT(x, at + room < rows.length ? "…" : "", 122, y, '26px "Alegreya Sans", sans-serif', "#6a4a28");
  bookInk(x, dm ? "Full card in Classic ›" : "Combat sheet ›", 70, BPY - 56, '26px "Alegreya Sans", sans-serif', "#4a2a10");
  hitBox("R", 60, BPY - 96, 380, BPY - 30, () => { bookDown(); if (dm && o) rtRequest("card", o.id); else rtRequest(dm ? "classic" : "sheet"); });
  bookHits.at(-1).label = dm ? "Full card" : "Combat sheet";
  corner(x, false, "next");
}

function rtEntry(row) {
  const marks = [(row.id === rtView.acting || row.acts) && "Acting", row.id === rtView.next && "Next", row.id === scene.target && "Target",
    row.skipped && "Skipped", row.revealed === false && "Hidden"].filter(Boolean);
  const cls = [(row.id === rtView.acting || row.acts) && "is-acting", row.id === scene.target && "is-target", "side-" + rtSide(row)].filter(Boolean).join(" ");
  return `<button type="button" class="rt-entry ${cls}" data-rt="entry" data-id="${rtEsc(row.id)}" ${row.masked ? "disabled" : ""}
    ${row.id === rtView.acting ? 'aria-current="step"' : ""}><span class="rt-score">${row.score ?? ""}</span>
    <span class="rt-name">${rtEsc(row.name)}</span><small>${marks.join(" · ") || rtEsc(row.kind || "")}</small></button>`;
}
function rtLedger() {
  const rows = rtView.rows;
  return `<header><h2>Turn order</h2><button type="button" data-rt="history">${rtView.role === "player" ? "My activity" : "History"}</button>
    <button type="button" data-rt="close" aria-label="Close">×</button></header>
    <div class="rt-list">${rows.map(rtEntry).join("") || "<p>Add combatants in Classic to fill the shelf.</p>"}</div>
    <button type="button" class="rt-wide" data-rt="classic">${rtView.role === "player" ? "Combat sheet" : "Manage in Classic"} ›</button>`;
}
function rtInspector(row) {
  const enemy = row.kind === "Enemy", dm = rtView.role === "dm";
  const meta = [row.kind, row.ac != null && "AC " + row.ac, row.skipped && "Skipped", enemy && (row.revealed ? "Revealed" : "Hidden from players")].filter(Boolean);
  const hp = row.hp != null ? `<p class="rt-hpline">${row.hp}${row.max != null ? " / " + row.max : ""} HP${row.temp ? " · +" + row.temp + " temporary" : ""}${row.max && row.hp <= row.max / 2 && row.hp > 0 ? " · Bloodied" : ""}</p>` : "";
  return `<header><h2>${rtEsc(row.name)}</h2>${rtPanelBack ? '<button type="button" data-rt="back">Back</button>' : ""}
    <button type="button" data-rt="close" aria-label="Close">×</button></header>
    <p class="rt-meta">${rtEsc(meta.join(" · "))}</p>${hp}
    ${row.shared ? "<p>Sharing · " + rtEsc(row.shared) + "</p>" : ""}
    ${row.resources?.length ? '<dl class="rt-res">' + row.resources.map(item => `<dt>${rtEsc(item.name)}</dt><dd>${item.remaining} / ${item.capacity}</dd>`).join("") + "</dl>" : ""}
    ${row.conditions ? '<p class="rt-ails">' + rtEsc(row.conditions) + "</p>" : ""}
    ${row.concentration ? '<p class="rt-ails">Concentrating · ' + rtEsc(row.concentration) + "</p>" : ""}
    ${row.budget ? '<p class="rt-budget">' + row.budget.map((ready, i) => ["Action", "Bonus", "Reaction"][i] + (ready ? " ready" : " used")).join(" · ") + "</p>" : ""}
    ${dm && enemy && row.hp != null ? `<div class="rt-adjust"><label for="rtAmount">HP change after defenses</label>
      <input id="rtAmount" type="number" inputmode="numeric" min="1" max="100000" required placeholder="Amount">
      <button type="button" data-rt="adjust" data-edit="damage" class="hit">Damage</button><button type="button" data-rt="adjust" data-edit="heal" class="heal">Heal</button></div>` : ""}
    <div class="rt-choices">
      ${rtPages().filter(page => page.companion === row.id).map(page => rtUseButton(page.uses[0])).join("")}
      ${row.kind === "You" && rtPages().length ? '<button type="button" data-rt="reads">Spells &amp; abilities</button>' : ""}
      ${(dm ? row.actions === true && enemy : row.kind === "You") ? '<button type="button" data-rt="actions-row">Actions</button>' : ""}
      <button type="button" data-rt="aim">${scene.target === row.id ? "Clear target" : "Set target"}</button>
      ${dm && enemy ? `<button type="button" data-rt="reveal" data-edit="reveal">${row.revealed ? "Hide from players" : "Reveal to players"}</button>` : ""}
    </div>
    <button type="button" class="rt-wide" data-rt="${dm ? "card" : "sheet"}">${dm ? "Full card in Classic" : "Combat sheet"} ›</button>`;
}
// Phones read in the drawer: every ability, then the one that was tapped.
const rtUseButton = use => `<button type="button" data-rt="use" data-edit data-id="${rtEsc(use.id)}" ${use.ok ? "" : "data-off"}>${rtEsc(use.label)}</button>`;
function rtReader(page) {
  return `<header><h2>${rtEsc(page.name)}</h2><button type="button" data-rt="reads">All</button><button type="button" data-rt="close" aria-label="Close">×</button></header>
    <p class="rt-meta">${rtEsc(page.hint || page.group)}</p>
    ${page.uses.length ? `<div class="rt-choices">${page.uses.map(rtUseButton).join("")}</div>` : ""}
    ${page.uses.filter(use => !use.ok && use.why).slice(0, 1).map(use => `<p class="rt-meta">${rtEsc(use.why)}</p>`).join("")}
    <dl class="rt-res">${page.facts.map(([label, value]) => `<dt>${rtEsc(label)}</dt><dd>${rtEsc(value)}</dd>`).join("")}</dl>
    <div class="rt-prose">${page.text.map(text => `<p>${rtEsc(text)}</p>`).join("") || "<p>Your sheet has no description for this one.</p>"}</div>`;
}
function rtReaderList() {
  return `<header><h2>Spells &amp; abilities</h2><button type="button" data-rt="close" aria-label="Close">×</button></header>
    <dl class="rt-res">${(rtView.pools || []).map(pool => `<dt>${rtEsc(pool.name)}</dt><dd>${pool.remaining} / ${pool.capacity}</dd>`).join("")}</dl>
    <div class="rt-list">${rtPages().map(page => `<button type="button" class="rt-entry" data-rt="read" data-id="${rtEsc(page.id)}"><span class="rt-score"></span>
      <span class="rt-name">${rtEsc(page.name)}</span><small>${rtEsc(page.hint || page.group)}</small></button>`).join("")}</div>`;
}
var rtPanelBack = false, rtLastPanel = "";
function rtRender() {
  if (!rtView) return;
  const row = rtPanel === "inspect" ? rtRow(rtInspect) : null;
  if (rtPanel === "inspect" && (!row || !sceneCanInspect(rtView, row))) { rtPanel = rtPanelBack ? "ledger" : null; rtInspect = null; }
  $("rtJournal").setAttribute("aria-expanded", String(rtPanel === "ledger"));
  rtBox.hidden = !rtPanel;
  document.body.classList.toggle("rt-reading", Boolean(rtPanel));
  const html = rtPanel === "ledger" ? rtLedger() : rtPanel === "inspect" ? rtInspector(rtRow(rtInspect))
    : rtPanel === "read" && rtAbPage() ? rtReader(rtAbPage()) : rtPanel === "reads" ? rtReaderList() : "";
  if (html === rtLastPanel) return;
  const focus = document.activeElement, amount = $("rtAmount")?.value, top = rtBox.querySelector(".rt-list")?.scrollTop;
  rtBox.innerHTML = rtLastPanel = html;
  if (top && rtBox.querySelector(".rt-list")) rtBox.querySelector(".rt-list").scrollTop = top;
  if (amount && $("rtAmount")) $("rtAmount").value = amount;
  if (focus?.dataset?.rt && rtBox.contains(focus) === false && focus.isConnected === false) {
    const same = focus.dataset.id ? rtBox.querySelector('[data-id="' + CSS.escape(focus.dataset.id) + '"]') : rtBox.querySelector('[data-rt="' + focus.dataset.rt + '"]');
    rtFocus(same);
  }
  for (const node of rtBox.querySelectorAll("[data-edit],#rtAmount")) node.disabled = Boolean(rtView.busy || scene.pending);
}
function rtOpen(kind, id) {
  if (!rtPanel) rtOpener = document.activeElement;
  if (kind === "inspect") { rtPanelBack = rtPanel === "ledger"; rtInspect = id; }
  else { rtInspect = null; rtPanelBack = false; }
  rtPanel = kind; rtLastPanel = "";
  if (holding) putDown();
  rtRender();
  rtFocus(rtBox.querySelector(".rt-entry.is-acting") || rtBox.querySelector('[data-rt="close"]'));
}
function rtClose() {
  rtPanel = null; rtInspect = null; rtLastPanel = "";
  rtRender();
  rtFocus(rtOpener?.isConnected && rtOpener !== document.body ? rtOpener : $("rtJournal"));
  rtOpener = null;
}
document.addEventListener("click", event => {
  const button = event.target.closest("[data-rt]");
  if (!button || !rtView) return;
  event.stopPropagation();
  const id = button.dataset.id;
  switch (button.dataset.rt) {
    case "actions-row": return rtRequest("actions", rtView.role === "player" ? undefined : rtInspect);
    case "ledger": return openLedger();
    case "history": return rtRequest("history");
    case "reads": return rtOpen("reads");
    case "read": return rtRead(id);
    case "use": {
      const use = rtPages().flatMap(page => page.uses).find(item => item.id === id);
      if (use?.ok) rtAbUse(use); else rtNotify(use?.why || "That is not available right now.");
      return;
    }
    case "close": return rtClose();
    case "back": rtPanel = "ledger"; rtInspect = null; rtLastPanel = ""; return rtRender();
    case "classic": return rtRequest("classic");
    case "sheet": return rtRequest("sheet");
    case "card": return rtRequest("card", rtInspect);
    case "reveal": return rtRequest("reveal", rtInspect);
    case "aim": return scene.setTarget(scene.target === rtInspect ? null : rtInspect);
    case "adjust": {
      const input = $("rtAmount");
      if (input.reportValidity()) rtRequest(button.dataset.edit, rtInspect, input.valueAsNumber);
      return;
    }
    case "entry": {
      const row = rtRow(id);
      if (sceneCanInspect(rtView, row)) rtOpen("inspect", id);
      else if (row && !row.masked) scene.setTarget(scene.target === id ? null : id);
      return;
    }
  }
}, true);
addEventListener("keydown", event => {
  if (!rtView || event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
  const key = event.key.toLowerCase();
  if (key === "escape" && rtPanel) {
    event.preventDefault(); event.stopImmediatePropagation();
    if (rtPanel === "inspect" && rtPanelBack) { rtPanel = "ledger"; rtInspect = null; rtLastPanel = ""; rtRender(); }
    else rtClose();
    return;
  }
  if (key === "enter" && event.target.id === "rtAmount") { event.preventDefault(); rtBox.querySelector('[data-edit="damage"]')?.click(); return; }
  if (event.target.closest("input,select,textarea") || rtTyping) return;
  if (key === "h") rtHistory();
  else if (key === "a") paperTap();
  else if (key === "o" || key === "t") openBook();
}, true);

/* ---------- the parchment: this turn's abilities, in ink (R125) ---------- */
// Pick it up to read it; tap a line to use that ability through Roundtable. The DM's
// parchment lists the acting or targeted monster's rules. The back holds the next page.
// A player's abilities page on the front; the back holds their saves, checks and skills.
var rtPage = 0, rtSay = null;
function rtPaperState() {
  if (!rtView) return null;
  const player = rtView.role === "player", own = player ? rtView.rows.find(row => row.kind === "You") : null;
  const pickActions = rtActionsId(), who = player ? own : rtRow(pickActions.id);
  const read = new Set(rtPages().map(page => page.id));
  const list = player ? (rtView.abilities || []).map(a => ({read:read.has(a.id), id:a.id, name:a.name, hint:[a.hint, a.cost].filter(Boolean).join(" · "), ok:a.ok, kind:a.kind}))
    : (who?.rules || []).map(r => ({id:r.id, name:r.name, hint:[{action:"action", bonus:"bonus", reaction:"reaction", legendary:"legendary", manual:"free"}[r.cost] || r.cost,
      r.uses && r.uses[0] + " of " + r.uses[1] + " left"].filter(Boolean).join(" · "), ok:r.ready, kind:"rule"}));
  return {player, who:who?.id ?? null, title:player ? (own ? own.name : "Your sheet") : who ? who.name : "Monster actions",
    acting:rtRow(rtView.acting)?.name || "", target:rtRow(scene.target)?.name || "", list, holding, flipped, page:rtPage,
    purse:player ? rtPurse(own) : [], budget:who?.budget || null, news:rtView.news || "", PORT, fontsDone,
    checks:player ? rtView.checks || null : null, say:rtSay,
    flash:flashRow, f:flashT > 0 ? Math.round(flashT * 30) : 0};
}
// What is left to spend, in one line or two at the head of the parchment: spell slots, then the rest.
function rtPurse(own) {
  const pools = rtView.pools || own?.resources || [], left = pool => rtPoolName(pool) + " " + pool.remaining + "/" + pool.capacity;
  const slots = pools.filter(pool => pool.slot), parts = pools.filter(pool => !pool.slot).map(left);
  if (slots.length) parts.unshift("Slots " + slots.map(left).join(", "));
  px.save(); px.font = 'italic 24px "IM Fell English", serif';
  const width = PW - 2 * (PORT ? 60 : 70), lines = [];
  for (const part of parts) {
    const joined = lines.length ? lines.at(-1) + "   ·   " + part : part;
    if (lines.length && px.measureText(joined).width <= width) lines[lines.length - 1] = joined;
    else if (lines.length < 2) lines.push(fitName(px, part, width));
    else { lines[1] = fitName(px, joined, width); break; }
  }
  px.restore();
  return lines;
}
const rtPer = (purse = 1) => Math.max(3, Math.floor((PH - (PORT ? 330 : 270) - (purse > 1 ? 26 : 0)) / (PORT ? 66 : 56)));
// The open book beside a line: tap it to read what the ability does.
function rtBookMark(x, cx, cy) {
  x.save(); x.translate(cx, cy); x.strokeStyle = "rgba(110,58,20,.85)"; x.fillStyle = "rgba(255,248,226,.55)"; x.lineWidth = 2.2; x.lineJoin = "round";
  for (const s of [-1, 1]) {
    x.beginPath(); x.moveTo(0, -7); x.quadraticCurveTo(s * 8, -14, s * 17, -9); x.lineTo(s * 17, 9); x.quadraticCurveTo(s * 8, 4, 0, 11); x.closePath(); x.fill(); x.stroke();
    x.lineWidth = 1.3; x.beginPath(); x.moveTo(s * 5, -4); x.lineTo(s * 13, -4.5); x.moveTo(s * 5, 1); x.lineTo(s * 13, .5); x.stroke(); x.lineWidth = 2.2;
  }
  x.restore();
}
function sigF() { return JSON.stringify(rtPaperState()); }
function sigB() { return JSON.stringify([rtPaperState(), "back"]); }
// One side of the parchment: a header, a page of ability lines, and a footer.
function rtPaperSide(x, st, side) {
  x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, x.canvas.width, x.canvas.height); x.drawImage(pBase, 0, 0); x.setTransform(PSC, 0, 0, PSC, 0, 0);
  const hits = [];
  if (!st) return hits;
  if (side === "back" && st.player) return rtChecksSide(x, st);
  const L = PORT ? 60 : 70, per = rtPer(st.purse.length), pages = Math.max(1, Math.ceil(st.list.length / per));
  const page = Math.min(pages - 1, st.page + (side === "back" && !st.player ? 1 : 0));
  x.textAlign = "left"; x.fillStyle = "#3a220e"; x.font = (PORT ? 50 : 56) + 'px "IM Fell English SC", serif';
  x.fillText(fitName(x, st.player ? st.title.split(" ")[0] + "’s abilities" : st.title, PW - 2 * L - (PORT ? 0 : 330)), L, PORT ? 96 : 100);
  x.font = 'italic 28px "IM Fell English", serif'; x.fillStyle = "#6a4a28";
  const aim = st.target ? "Target: " + st.target : "No target yet";
  if (PORT) x.fillText(fitName(x, aim, PW - 2 * L), L, 140); else { x.textAlign = "right"; x.fillText(fitName(x, aim, 320), PW - L, 98); x.textAlign = "left"; }
  let top = PORT ? 162 : 126;
  const extra = st.budget ? st.budget.map((ready, i) => ["Action", "Bonus", "Reaction"][i] + (ready ? " ready" : " spent")).join("   ·   ") : "";
  for (const line of extra ? [extra] : st.purse) { x.font = 'italic 24px "IM Fell English", serif'; x.fillStyle = "#7a4a1a"; x.fillText(fitName(x, line, PW - 2 * L), L, top + 6); top += 26; }
  x.strokeStyle = "rgba(90,50,20,.45)"; x.lineWidth = 2; x.beginPath(); x.moveTo(60, top); x.lineTo(PW - 60, top); x.stroke();
  const shown = side === "back" && page === st.page ? [] : st.list.slice(page * per, page * per + per), rh = PORT ? 66 : 56;
  let y = top + 14;
  if (!st.list.length) {
    x.textAlign = "center"; x.font = 'italic 32px "IM Fell English", serif'; x.fillStyle = "#6a4a28";
    const say = st.player ? "Nothing to use from your sheet right now." : st.who ? "This creature has no actions written down." : "Target a monster, or wait for one to act.";
    wrap(x, say, PW - 160).forEach((line, k) => x.fillText(line, PW / 2, y + 90 + k * 40));
  }
  shown.forEach((a, k) => {
    const y0 = y + k * rh, y1 = y0 + rh, j = page * per + k, ny = y0 + rh * .62, nx = L + (a.read ? 50 : 4), nw = PW - L - nx - (PORT ? 196 : 296);
    if (a.read) { rtBookMark(x, L + 18, y0 + rh / 2); hits.push({x0:50, x1:L + 44, y0, y1, read:a.id}); }
    if (j === flashRow && flashT > 0) { x.fillStyle = `rgba(255,190,80,${.45 * flashT})`; x.fillRect(50, y0 + 3, PW - 100, rh - 6); }
    x.textAlign = "left"; x.fillStyle = a.ok ? "#2a1708" : "rgba(70,45,20,.42)"; x.font = (PORT ? 38 : 36) + 'px "IM Fell English SC", serif';
    x.fillText(fitName(x, a.name, nw), nx, ny);
    x.textAlign = "right"; x.font = 'italic 24px "IM Fell English", serif'; x.fillStyle = a.ok ? "#7a4a1a" : "rgba(90,60,30,.4)";
    x.fillText(fitName(x, a.hint || "", PORT ? 190 : 290), PW - L, ny);
    if (!a.ok) {
      x.font = (PORT ? 38 : 36) + 'px "IM Fell English SC", serif';
      const w = Math.min(nw, x.measureText(a.name).width);
      x.strokeStyle = "rgba(110,60,30,.5)"; x.lineWidth = 2.4; x.beginPath(); x.moveTo(nx - 4, ny - 11); x.lineTo(nx + 6 + w, ny - 13); x.stroke();
    }
    if (k < shown.length - 1) { x.strokeStyle = "rgba(90,50,20,.16)"; x.lineWidth = 1; x.beginPath(); x.moveTo(80, y1); x.lineTo(PW - 80, y1); x.stroke(); }
    hits.push({x0:a.read ? L + 44 : 50, x1:PW - 50, y0, y1, ab:a, j});
  });
  // Footer: what happened last, and the way to more pages.
  x.textAlign = "left"; x.font = 'italic 25px "IM Fell English", serif'; x.fillStyle = "#7a5a38";
  const foot = st.news ? "“" + st.news + "”" : st.holding ? (st.player ? pages > 1 && !PORT ? "Tap to use · tap its book to read" : "Tap a line to use it · tap its book to read it" : "Tap a line to use it · tap a bottle to aim") : "Tap the parchment to pick it up";
  x.fillText(fitName(x, foot, PW - 2 * L - (!st.player ? 300 : PORT ? 0 : pages > 1 ? 490 : 420)), L, PH - (PORT ? 118 : 56));
  if (st.player) {
    // A player's pages turn on the front; the back is kept for checks and saves.
    // Both words stand clear of the folded corner, whose whole foot of the sheet turns it over.
    const fy = PH - 56, hy0 = PH - (PORT ? 98 : 96), hy1 = PH - 30, mx = PORT ? 340 : PW - 370, bx1 = mx - 110;
    x.font = 'italic 28px "IM Fell English SC", serif'; x.fillStyle = "#7a3a10"; x.textAlign = "right";
    if (page + 1 < pages) { x.fillText("More ›", mx, fy); hits.push({x0:mx - 96, x1:mx + 14, y0:hy0, y1:hy1, more:1}); }
    if (page > 0) { x.fillText("‹ Back", bx1, fy); hits.push({x0:bx1 - 110, x1:bx1 + 14, y0:hy0, y1:hy1, more:-1}); }
    x.textAlign = "left";
    return hits;
  }
  if (side === "back" && page + 1 < pages) {
    x.textAlign = "right"; x.font = 'italic 28px "IM Fell English SC", serif'; x.fillStyle = "#7a3a10";
    x.fillText("More ›", PW - L, PH - (PORT ? 118 : 56));
    hits.push({x0:PW - 260, x1:PW - 40, y0:PH - (PORT ? 160 : 96), y1:PH - (PORT ? 96 : 30), more:1});
  }
  if (side === "front" && st.page > 0) {
    x.textAlign = "right"; x.font = 'italic 28px "IM Fell English SC", serif'; x.fillStyle = "#7a3a10";
    x.fillText("‹ First page", PW - L - 330, PH - (PORT ? 118 : 56));
    hits.push({x0:PW - 640, x1:PW - 360, y0:PH - (PORT ? 160 : 96), y1:PH - (PORT ? 96 : 30), more:-1});
  }
  return hits;
}
// The back of a player's parchment: saving throws and ability checks, then skills. A tap
// inks what to roll (players roll their own dice); a save the DM asks for arrives as a letter.
function rtChecksSide(x, st) {
  const hits = [], c = st.checks, L = PORT ? 56 : 64;
  x.textAlign = "left"; x.fillStyle = "#3a220e"; x.font = (PORT ? 48 : 52) + 'px "IM Fell English SC", serif';
  x.fillText("Checks and saves", L, PORT ? 92 : 96);
  if (c?.passive) { x.font = 'italic 26px "IM Fell English", serif'; x.fillStyle = "#6a4a28"; x.textAlign = "right"; x.fillText("Passive Perception " + c.passive, PW - L, PORT ? 92 : 94); x.textAlign = "left"; }
  const top = PORT ? 124 : 122, bottom = PH - (PORT ? 170 : 112);
  x.strokeStyle = "rgba(90,50,20,.45)"; x.lineWidth = 2; x.beginPath(); x.moveTo(60, top); x.lineTo(PW - 60, top); x.stroke();
  if (!c || !c.abilities.length) {
    x.textAlign = "center"; x.font = 'italic 32px "IM Fell English", serif'; x.fillStyle = "#6a4a28";
    x.fillText("Your sheet has no bonuses to show yet.", PW / 2, top + 120);
    return hits;
  }
  // Abilities as a small table (check and save side by side), then the skills in two columns.
  const skills = c.skills.map(s => ({name:s.name, bonus:s.bonus, what:s.name + " check"}));
  const half = Math.ceil(skills.length / 2), W = PW - 2 * L;
  const aw = PORT ? W : Math.round(W * .38), sw = PORT ? W / 2 : (W - aw) / 2;
  const lines = PORT ? c.abilities.length + 1.4 + half + 1.4 : Math.max(c.abilities.length, half) + 1.4;
  const rh = Math.min(50, (bottom - top - 16) / lines);
  // Names are never cut short: the ink gets a little smaller until the longest skill fits,
  // and abilities are written Str, Dex, Con… when their full names would not.
  const nameW = aw - 150, skillW = (PORT ? sw : sw - 12) - 18 - 50;
  let fs = Math.round(Math.min(28, rh * .64));
  for (; fs > 18; fs--) {
    x.font = fs + 'px "IM Fell English", serif';
    if (skills.every(s => x.measureText(s.name).width <= skillW)) break;
  }
  x.font = fs + 'px "IM Fell English", serif';
  const shortAbility = !c.abilities.every(a => x.measureText(a.name).width <= nameW);
  const head = (text, hx, hy, align = "left") => { x.font = '600 ' + Math.round(fs * .72) + 'px "Alegreya Sans", sans-serif'; x.fillStyle = "#6a3a14"; x.textAlign = align; x.fillText(text, hx, hy); x.textAlign = "left"; };
  const line = (item, x0, x1, y, rightX) => {
    if (st.say?.what === item.what) { x.fillStyle = "rgba(255,190,80,.35)"; x.fillRect(x0 - 6, y + 3, x1 - x0, rh - 4); }
    hits.push({x0:x0 - 6, x1, y0:y, y1:y + rh, check:item});
  };
  let y = top + 8;
  // The ability table.
  head("ABILITY", L, y + rh * .9); head("CHECK", L + aw - 86, y + rh * .9, "right"); head("SAVE", L + aw - 16, y + rh * .9, "right");
  y += rh * 1.4;
  for (const a of c.abilities) {
    const check = {name:a.name, bonus:a.check, what:a.name + " check"}, save = {name:a.name, bonus:a.save, what:a.name + " saving throw"};
    line(check, L, L + aw - 74, y); line(save, L + aw - 74, L + aw - 4, y);
    const ny = y + rh * .72;
    x.fillStyle = "#2a1708"; x.font = fs + 'px "IM Fell English", serif'; x.fillText(shortAbility ? a.name.slice(0, 3) : a.name, L, ny, nameW);
    x.font = '600 ' + fs + 'px "Alegreya Sans", sans-serif'; x.fillStyle = "#5a2a0a"; x.textAlign = "right";
    x.fillText(a.check || "—", L + aw - 86, ny); x.fillText(a.save || "—", L + aw - 16, ny); x.textAlign = "left";
    y += rh;
  }
  // The skills.
  const sy = PORT ? y + rh * .4 : top + 8, sx = PORT ? L : L + aw + 24;
  head("SKILLS", sx, sy + rh * .9);
  [skills.slice(0, half), skills.slice(half)].forEach((list, ci) => {
    const x0 = sx + ci * (PORT ? sw : sw - 12), x1 = x0 + (PORT ? sw : sw - 12) - 18;
    let ly = sy + rh * 1.4;
    for (const item of list) {
      line(item, x0, x1, ly);
      const ny = ly + rh * .72;
      x.fillStyle = "#2a1708"; x.font = fs + 'px "IM Fell English", serif'; x.fillText(item.name, x0, ny, x1 - x0 - 50);
      x.font = '600 ' + fs + 'px "Alegreya Sans", sans-serif'; x.fillStyle = "#5a2a0a"; x.textAlign = "right"; x.fillText(item.bonus || "—", x1 - 6, ny); x.textAlign = "left";
      ly += rh;
    }
  });
  if (!PORT) { x.strokeStyle = "rgba(90,50,20,.22)"; x.lineWidth = 1.5; x.beginPath(); x.moveTo(L + aw + 8, top + 18); x.lineTo(L + aw + 8, bottom - 6); x.stroke(); }
  // What to roll, inked large at the foot after a tap.
  const fy = PH - (PORT ? 118 : 56);
  x.font = 'italic 25px "IM Fell English", serif'; x.fillStyle = "#7a5a38"; x.textAlign = "left";
  if (st.say) {
    const n = parseInt(st.say.bonus, 10);
    x.font = '34px "IM Fell English", serif'; x.fillStyle = "#3a1a08";
    x.fillText(fitName(x, st.say.what + ": roll a d20" + (Number.isFinite(n) && n ? (n > 0 ? " + " + n : " − " + -n) : ""), PW - 2 * L), L, fy);
  } else x.fillText(fitName(x, st.holding ? "Tap a line for what to roll. Saves the DM calls for come as letters." : "Tap the parchment to pick it up", PW - 2 * L), L, fy);
  return hits;
}
function drawFront0() {
  if (taleOn) { drawTale(); return; }
  const st = rtPaperState(), hits = rtPaperSide(px, st, "front");
  rows = hits.map(h => ({y0:h.y0, y1:h.y1, hit:h}));
  inkify(px);
  if (st?.player) { if (st.checks?.abilities?.length) dogEar(px, "Checks & saves"); }
  else if (st && st.list.length > rtPer() * (st.page + 1)) dogEar(px, "Turn over");
  parchTex.needsUpdate = true;
}
function drawBack0() {
  const st = rtPaperState(), hits = rtPaperSide(bx, st, "back");
  skillHits = hits.map(h => ({x0:h.x0, x1:h.x1, y0:h.y0, y1:h.y1, hit:h}));
  inkify(bx); backTex.needsUpdate = true;
}
// The artifact's row and skill taps land here (its demo versions are renamed at build).
function useAbility(j, point) { rtUseHit(rows[j]?.hit, point); }
function useSkill(s, point) { rtUseHit(s?.hit, point); }
function rtUseHit(hit, point) {
  if (!hit || !rtView) return;
  const st = rtPaperState();
  if (hit.read != null) { rtRead(hit.read); return; }
  if (hit.check) { rtSay = {what:hit.check.what, bonus:hit.check.bonus}; sfx("scratch"); drawParch(); return; }
  if (hit.more) {
    if (st.player) { rtPage = Math.max(0, rtPage + hit.more); sfx("paper"); }
    else { rtPage = Math.max(0, rtPage + hit.more * 2); if (hit.more > 0) flip(); }
    drawParch(); return;
  }
  const a = hit.ab;
  if (a.kind === "open") { rtRead(a.id); return; }
  if (!a.ok) { note(a.name + " is not available right now."); sfx("paper"); return; }
  const sent = st.player ? rtRequest("use", undefined, undefined, {ability:a.id}) : rtRequest("use", st.who, undefined, {ability:a.id});
  if (!sent) return;
  rtUsing = performance.now();
  flashRow = hit.j; flashT = 1;
  const tgt = F[sel], col = new THREE.Color(rtView.role === "dm" ? 0xff8a6a : 0xffc070);
  if (tgt && point) { comet(point, topOf(tgt), col); setTimeout(() => burst(topOf(tgt), col, 40, true, 1), 1500); }
  sfx("whoosh");
  rtLowering = true;
  setTimeout(() => { rtLowering = false; putDown(); rtLtPump(); }, 450);
}

/* ---------- letters: the table's real prompts and forms (R125) ---------- */
// Each letter is a card or form Roundtable is showing this viewer. Prompts drift in
// through the arch; a form opened from the parchment comes straight to hand. Tapping
// inked words sets or presses the real control; Roundtable checks and applies it.
var rtLt = new Map(), rtLtQ = [], rtOps = [], rtUsing = 0, rtLowering = false, rtTyping = null;
LSEAL.form = ["#5a3a1a", "#a8743c"]; LSEAL.note = LSEAL.offer;
const rtLtData = id => rtView?.letters?.find(letter => letter.id === id);
function rtLetters() {
  const now = new Map((rtView?.letters || []).map(letter => [letter.id, letter]));
  for (const [id, L] of rtLt) {
    const d = now.get(id);
    if (!d) { rtLtGone(L); rtLt.delete(id); continue; }
    if (d.sig !== L.data.sig) { L.data = rtLtShape(L, d); L.err = ""; ltDraw(L); }
  }
  rtLtQ = rtLtQ.filter(id => now.has(id) && !rtLt.has(id));
  for (const id of now.keys()) if (!rtLt.has(id) && !rtLtQ.includes(id)) rtLtQ.push(id);
  rtLtPump();
  rtOpPump();
}
// Keep numbers and words the viewer is still writing until Roundtable has them.
function rtLtShape(L, d) {
  const data = {...d, items:d.items.map(item => ({...item}))};
  for (const item of data.items) if (L.local?.has(item.k)) {
    if (String(L.local.get(item.k)) === String(item.v)) L.local.delete(item.k); else item.v = L.local.get(item.k);
  }
  data.title = String(d.title || "").replace(/^(Manual|Assist) · /, "");
  data.from = d.kind === "form" ? "" : "From the table";
  data.to = rtView.role === "dm" ? "the Dungeon Master" : (rtView.rows.find(row => row.kind === "You")?.name || "you").split(" ")[0];
  return data;
}
function rtLtPump() {
  while (rtLtQ.length) {
    const d = rtLtData(rtLtQ[0]);
    if (!d) { rtLtQ.shift(); continue; }
    const L = letters.find(sheet => sheet.st8 === "off") || (letters.length < 6 ? ltMake() : null);
    if (!L) return;
    // The form you asked for can be ready before the parchment is back on the table: it waits for your hands to be free.
    if (d.kind === "form" && rtLowering) return;
    rtLtQ.shift();
    L.rid = d.id; L.local = new Map(); L.err = ""; L.scroll = 0; L.long = false; L.gone = false; L.pressed = null;
    L.data = rtLtShape(L, d); L.kind = d.kind in LSEAL ? d.kind : "offer"; L.data.kind = L.kind; L.choice = -1;
    rtLt.set(d.id, L);
    const used = new Set(letters.filter(sheet => sheet !== L && sheet.st8 !== "off").map(sheet => sheet.spot));
    let spot = 0; while (used.has(spot) && spot < 2) spot++;
    L.spot = spot; L.cracked = false; L.hk = 0; ltDraw(L);
    const R0 = LSPOT[spot], yaw = rnd(-.35, .25), ex = rnd(-.9, .9);
    L.restP.copy(R0);
    L.restQ.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2));
    L.t0 = performance.now(); L.t = 0; L.fold = 1; L.root.visible = true;
    if (d.kind === "form" && performance.now() - rtUsing < 20000 && !ltHeld && !holding) {
      // A form you just asked for: it comes straight up off the table into your hand. The window
      // is generous for a slow machine or a busy room, and closes once the form has come.
      rtUsing = 0;
      L.root.position.copy(R0); L.root.quaternion.copy(L.restQ); L.st8 = "rest"; L.path = {sl:new THREE.Vector3()};
      if (bookHold) bookDown();
      ltOpen(L);
    } else {
      const sl = new THREE.Vector3(rnd(-.03, .03), 0, rnd(.02, .045));
      L.path = {P:[new THREE.Vector3(ex * 1.4, 1.3, -6), new THREE.Vector3(ex * .5, .9, -2.2), new THREE.Vector3(.15 + rnd(-.1, .1), .5, -.1), R0.clone().sub(sl)],
        sl, D:RM ? 1.2 : rnd(4, 4.6), sa:rnd(-.45, .45), ph:rnd(0, 6.28), f:rnd(.62, .74), y0:rnd(0, 6.28), A:rnd(.14, .2), out:false};
      L.st8 = "fly";
      if (brPh < 0) brPh = 1.2;
      setTimeout(() => { gust = Math.max(gust, 1); if (sndOn && AC) noiseHit(0, 1.4, "bandpass", 900, .7, .05, 2600); }, 700);
    }
  }
}
// Roundtable no longer shows it (answered, withdrawn or closed): the wind takes it.
function rtLtGone(L) {
  L.gone = true; L.rid = null;
  if (rtTyping?.L === L) rtTyping = null;
  if (L.st8 === "held") { L.choice = Math.max(0, L.choice); ltHeld = null; L.st8 = "fold"; L.t = 0; }
  else if (L.st8 === "closing") L.choice = Math.max(0, L.choice);
  else if (L.st8 === "rest") ltOut(L);
}
function ltResult() {}
// The sheet's own control decides: tapping an inked word sends one answer.
function ltChoose(L, i) {
  const act = L.acts?.[i];
  if (act) act();
}
function rtAnswer(L, key, value, press) {
  if (!L.rid) return;
  // A choice that opens a form (a reminder's legendary action) gets it straight to hand.
  if (press) { rtUsing = performance.now(); L.pressed = key; L.choice = 0; ltDraw(L); sfx("scratch"); }
  rtOps.push({id:L.rid, key, value, L});
  rtOpPump();
}
function rtOpPump() {
  while (rtOps.length && !scene.pending) {
    const op = rtOps[0], d = rtLtData(op.id);
    if (!d) { rtOps.shift(); continue; }
    if (scene.request("answer", undefined, undefined, {letter:op.id, sig:d.sig, key:op.key, value:op.value})) { rtOps.shift(); return; }
    rtOps.shift();
    if (rtView?.busy) { op.L.err = "The room is busy. Try again in a moment."; ltDraw(op.L); }
  }
}
function rtLtReply(error, submitted) {
  const L = rtLt.get(submitted?.detail?.letter);
  if (L && error) { L.err = error; L.scroll = 0; L.pressed = null; L.choice = -1; if (L.local) L.local.clear(); ltDraw(L); }
  rtOpPump();
}
// Numbers and words: edit locally, then send once the hand pauses.
function rtLocal(L, item, value) {
  L.local.set(item.k, value); item.v = value; ltDraw(L);
  clearTimeout(L.commit);
  L.commit = setTimeout(() => rtAnswer(L, item.k, value), 650);
}
addEventListener("keydown", event => {
  if (!rtTyping || event.ctrlKey || event.metaKey || event.altKey) return;
  const {L, item} = rtTyping;
  if (!L.rid || ltHeld !== L) { rtTyping = null; return; }
  let v = String(item.v ?? "");
  if (event.key === "Enter" || event.key === "Escape" || event.key === "Tab") { rtTyping = null; ltDraw(L); }
  else if (event.key === "Backspace") v = v.slice(0, -1);
  else if (event.key.length === 1 && (item.t === "write" || /[0-9-]/.test(event.key))) v = (v + event.key).slice(0, 120);
  else return;
  event.preventDefault(); event.stopImmediatePropagation();
  if (event.key !== "Enter" && event.key !== "Escape" && event.key !== "Tab") rtLocal(L, item, v);
}, true);

// Drawing: the letter is laid out like a short handwritten note. Long forms scroll.
const RT_INK = "#2a1a10", RT_DIM = "rgba(42,26,16,.62)", RT_OFF = "rgba(42,26,16,.32)";
// Hand-drawn boxes wobble the same way every time they are redrawn: the wobble is seeded by the control.
function rtSeed(text) { let h = 2166136261; for (const c of String(text)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); h ^= h >>> 16; return (h >>> 0) / 4294967296; }; }
function rtInkBox(x, x0, y0, w, h, strong, seed) {
  const r = rtSeed(seed || "" + w + "x" + h);
  x.strokeStyle = strong ? "rgba(42,26,16,.75)" : "rgba(42,26,16,.5)"; x.lineWidth = strong ? 2.8 : 2.2; x.beginPath();
  const j = [];
  for (let k = 0; k < 4; k++) j.push([r() * 3 - 1.5, r() * 3 - 1.5]);
  for (let k = 0; k <= 4; k++) { const px = [x0, x0 + w, x0 + w, x0, x0][k] + j[k % 4][0], py = [y0, y0, y0 + h, y0 + h, y0][k] + j[k % 4][1]; k ? x.lineTo(px, py) : x.moveTo(px, py); }
  x.stroke();
}
function rtCircle(x, cx, cy, w, h) { x.strokeStyle = "rgba(120,20,20,.85)"; x.lineWidth = 3.4; x.beginPath(); x.ellipse(cx, cy, w, h, -.04, 0, Math.PI * 2); x.stroke(); }
function ltDraw(L) {
  if (!L.hi) { const c = mkC(LCW * 2, LCH * 2); L.mt.dispose(); L.mt.image = c; L.mc = c; L.hi = true; }
  const d = L.data, x = L.mc.getContext("2d"), hits = [], M = 48, W = LCW - 2 * M;
  x.setTransform(2, 0, 0, 2, 0, 0); ltPaper(x, LCW, LCH); ltCrease(x, LCW, LPH); ltCrease(x, LCW, LPH * 2);
  // A long form keeps a band at the foot (and, once scrolled, at the head) for turning onward or back.
  // Nothing is drawn or tapped under those bands, so a tap on "earlier" can never land on a box hidden under it.
  const foot = L.long ? RT_BAND : 14, head = L.scroll > 0 ? RT_BAND : 14, marks = [];
  x.save(); x.beginPath(); x.rect(0, head, LCW, LCH - head - foot); x.clip();
  x.shadowColor = "rgba(42,26,16,.5)"; x.shadowBlur = 1;
  let y = 58 - (L.scroll || 0);
  const hit = (x0, y0, x1, y1, act) => hits.push({box:[x0, y0, x1, y1], act});
  const mark = () => { if (marks.length) marks[marks.length - 1].b = y + (L.scroll || 0); marks.push({a: y + (L.scroll || 0), b: Infinity}); };
  x.textAlign = "center";
  if (d.from) { x.font = '24px "IM Fell English SC", serif'; x.fillStyle = RT_DIM; x.fillText(d.from, LCW / 2, y); y += 40; }
  x.font = '42px "IM Fell English SC", serif'; x.fillStyle = RT_INK;
  for (const line of wrap(x, d.title || "A note", W)) { x.fillText(line, LCW / 2, y + 30); y += 46; }
  x.strokeStyle = "rgba(42,26,16,.45)"; x.lineWidth = 2; x.beginPath(); x.moveTo(200, y + 4); x.lineTo(400, y + 4); x.stroke(); y += 30;
  if (L.err) { x.font = 'italic 25px "IM Fell English", serif'; x.fillStyle = "#8a1a12"; for (const line of wrap(x, L.err, W)) { y += 30; x.fillText(line, LCW / 2, y); } y += 16; }
  const items = d.items;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    mark();
    if (item.t === "text") {
      x.textAlign = "left"; x.font = '27px "IM Fell English", serif'; x.fillStyle = RT_INK;
      const lines = wrap(x, item.x, W), words = rtRuleLines(lines);
      lines.forEach((line, k) => {
        y += 33; x.fillText(line, M, y);
        const at = y;
        rtUnderline(x, line, words[k], M, y, (word, box) => hit(...box, () => { L.slip = {name:word.name, rule:word.rule, y:at, data:d, scroll:L.scroll || 0}; sfx("paper"); ltDraw(L); }));
      });
      y += 12;
    } else if (item.t === "press") {
      // A run of buttons becomes a row (or rows) of inked boxes.
      const run = [];
      while (i < items.length && items[i].t === "press") run.push(items[i++]);
      i--;
      x.font = '27px "IM Fell English SC", serif';
      const sizes = run.map(p => Math.min(W, Math.max(118, x.measureText(rtWord(p.x)).width + 44)));
      let k = 0;
      y += 14;
      while (k < run.length) {
        let n = 0, width = 0;
        while (k + n < run.length && width + sizes[k + n] + (n ? 18 : 0) <= W) { width += sizes[k + n] + (n ? 18 : 0); n++; }
        n = Math.max(1, n);
        let bx = (LCW - Math.min(W, width)) / 2;
        for (let m = 0; m < n; m++) {
          const p = run[k + m], w = sizes[k + m], h = 58;
          x.globalAlpha = p.off ? .4 : 1; rtInkBox(x, bx, y, w, h, p.main, p.k);
          if (p.main) rtInkBox(x, bx + 4, y + 4, w - 8, h - 8, false, p.k + "/in");
          x.textAlign = "center"; x.fillStyle = RT_INK; x.fillText(fitName(x, rtWord(p.x), w - 20), bx + w / 2, y + 38);
          x.globalAlpha = 1;
          if (L.pressed === p.k) rtCircle(x, bx + w / 2, y + h / 2, w * .58, h * .7);
          if (!p.off) hit(bx, y, bx + w, y + h, () => rtAnswer(L, p.k, null, true));
          bx += w + 18;
        }
        k += n; y += 74;
      }
    } else if (item.t === "pick") {
      x.textAlign = "left"; x.font = 'italic 23px "IM Fell English", serif'; x.fillStyle = RT_DIM;
      y += 30; x.fillText(item.x || "Choose", M, y); y += 8;
      x.font = '26px "IM Fell English", serif';
      const options = item.o, at = Math.max(0, options.findIndex(o => o[0] === item.v));
      if (options.length > 8) {
        // A long list: step through it.
        y += 40; x.textAlign = "center"; x.fillStyle = RT_INK;
        x.fillText(fitName(x, options[at]?.[1] || "", W - 140), LCW / 2, y);
        x.font = '34px "IM Fell English", serif';
        x.fillText("‹", M + 20, y); x.fillText("›", LCW - M - 20, y);
        const step = dir => { let n = at; do n = (n + dir + options.length) % options.length; while (options[n][2] && n !== at); rtAnswer(L, item.k, options[n][0]); item.v = options[n][0]; ltDraw(L); };
        if (!item.off) { hit(M - 10, y - 36, M + 60, y + 14, () => step(-1)); hit(LCW - M - 60, y - 36, LCW - M + 10, y + 14, () => step(1)); }
        y += 18;
      } else {
        let lx = M, ly = y + 36;
        for (const [value, text, off] of options) {
          const w = x.measureText(text).width + 26;
          if (lx + w > LCW - M && lx > M) { lx = M; ly += 42; }
          x.textAlign = "left"; x.fillStyle = off || item.off ? RT_OFF : RT_INK; x.fillText(text, lx + 13, ly);
          if (value === item.v) rtCircle(x, lx + w / 2, ly - 9, w / 2 + 4, 22);
          if (!off && !item.off) { const v = value; hit(lx, ly - 32, lx + w, ly + 12, () => { item.v = v; ltDraw(L); rtAnswer(L, item.k, v); }); }
          lx += w + 10;
        }
        y = ly + 16;
      }
    } else if (item.t === "tick") {
      y += 40; x.globalAlpha = item.off ? .4 : 1;
      rtInkBox(x, M, y - 24, 28, 28, false, item.k);
      if (item.v) { x.strokeStyle = "rgba(42,26,16,.9)"; x.lineWidth = 3.4; x.beginPath(); x.moveTo(M + 4, y - 10); x.lineTo(M + 12, y); x.lineTo(M + 34, y - 32); x.stroke(); }
      x.textAlign = "left"; x.font = '26px "IM Fell English", serif'; x.fillStyle = RT_INK;
      const lines = wrap(x, item.x || "", W - 50);
      lines.forEach((line, k) => x.fillText(line, M + 46, y + k * 32));
      x.globalAlpha = 1;
      if (!item.off) hit(M - 6, y - 34, LCW - M, y + 8 + (lines.length - 1) * 32, () => { item.v = !item.v; ltDraw(L); rtAnswer(L, item.k, item.v); });
      y += (lines.length - 1) * 32 + 6;
    } else if (item.t === "num" || item.t === "write") {
      y += 32; x.textAlign = "left"; x.font = 'italic 23px "IM Fell English", serif'; x.fillStyle = RT_DIM;
      x.fillText(fitName(x, item.x || (item.t === "num" ? "Amount" : "Note"), W), M, y);
      y += 46;
      const typing = rtTyping?.L === L && rtTyping.item.k === item.k;
      const shown = String(item.v ?? "") || (typing ? "" : item.t === "num" ? "—" : "…");
      x.globalAlpha = item.off ? .4 : 1;
      if (item.t === "num") {
        const cx = LCW / 2;
        x.textAlign = "center"; x.font = '44px "IM Fell English", serif'; x.fillStyle = RT_INK; x.fillText(shown + (typing ? "|" : ""), cx, y);
        x.strokeStyle = "rgba(42,26,16,.4)"; x.lineWidth = 1.6; x.beginPath(); x.moveTo(cx - 70, y + 10); x.lineTo(cx + 70, y + 10); x.stroke();
        const bump = d2 => { const n = Number(item.v) || 0, v = String(Math.max(item.min === "" ? -Infinity : Number(item.min), Math.min(item.max === "" ? Infinity : Number(item.max), n + d2))); rtLocal(L, item, v); };
        [[-5, cx - 220], [-1, cx - 140], [1, cx + 140], [5, cx + 220]].forEach(([d2, bx2]) => {
          x.font = '24px "IM Fell English SC", serif'; x.beginPath(); x.strokeStyle = "rgba(42,26,16,.5)"; x.lineWidth = 2; x.arc(bx2, y - 12, 26, 0, 7); x.stroke();
          x.fillText((d2 > 0 ? "+" : "−") + Math.abs(d2), bx2, y - 3);
          if (!item.off) hit(bx2 - 32, y - 44, bx2 + 32, y + 20, () => bump(d2));
        });
        if (!item.off) hit(cx - 90, y - 44, cx + 90, y + 16, () => { rtTyping = {L, item}; ltDraw(L); });
      } else {
        x.textAlign = "left"; x.font = '28px "IM Fell English", serif'; x.fillStyle = RT_INK;
        const lines = wrap(x, shown + (typing ? "|" : ""), W);
        lines.forEach((line, k) => x.fillText(line, M, y + k * 34));
        x.strokeStyle = "rgba(42,26,16,.4)"; x.lineWidth = 1.4; x.beginPath(); x.moveTo(M, y + 10 + (lines.length - 1) * 34); x.lineTo(LCW - M, y + 10 + (lines.length - 1) * 34); x.stroke();
        if (!item.off) hit(M, y - 34, LCW - M, y + 14 + (lines.length - 1) * 34, () => { rtTyping = {L, item}; ltDraw(L); });
        y += (lines.length - 1) * 34;
      }
      x.globalAlpha = 1; y += 14;
    } else if (item.t === "fold") {
      y += 38; x.textAlign = "left"; x.font = 'italic 25px "IM Fell English", serif'; x.fillStyle = "#6a3a14";
      x.fillText((item.v ? "▾ " : "▸ ") + item.x, M, y);
      hit(M - 6, y - 30, LCW - M, y + 10, () => rtAnswer(L, item.k, null));
    }
  }
  mark(); marks.pop();
  const end = y + (L.scroll || 0) + 40, s0 = L.scroll || 0;
  x.restore();
  if (!L.long && end > LCH - 14) { L.long = true; ltDraw(L); return; }
  if (s0 > 0 && end - s0 < (LCH - foot) * .45) { L.scroll = 0; ltDraw(L); return; }
  // Only what can be seen can be tapped: a box half under a band shrinks to its visible part,
  // and one that is mostly hidden is not tappable at all.
  const room = LCH - foot, shown = [];
  for (const h2 of hits) {
    const [x0, y0, x1, y1] = h2.box, c = (y0 + y1) / 2;
    if (c < head || c > room) continue;
    shown.push({box: [x0, Math.max(y0, head), x1, Math.min(y1, room)], act: h2.act});
  }
  // Turning: whole parts of the form move to the top, so nothing is ever cut in half at the head of the sheet.
  const bands = [];
  x.textAlign = "center"; x.fillStyle = RT_DIM; x.strokeStyle = "rgba(42,26,16,.28)"; x.lineWidth = 1.4;
  if (s0 > 0) {
    x.font = '30px "IM Fell English", serif'; x.fillText("⌃  earlier  ⌃", LCW / 2, head - 22);
    x.beginPath(); x.moveTo(M, head - 2); x.lineTo(LCW - M, head - 2); x.stroke();
    bands.push({box: [0, 0, LCW, head], act: () => { L.scroll = rtTurnBack(marks, s0, room - RT_BAND); ltDraw(L); }});
  }
  if (L.long && s0 + room < end) {
    x.font = '30px "IM Fell English", serif'; x.fillText("⌄  more  ⌄", LCW / 2, room + 44);
    x.beginPath(); x.moveTo(M, room + 2); x.lineTo(LCW - M, room + 2); x.stroke();
    bands.push({box: [0, room, LCW, LCH], act: () => { L.scroll = rtTurnOn(marks, s0, room); ltDraw(L); }});
  }
  let all = bands.concat(shown);
  // A slip with a word's meaning lies on top until the next tap, or until the letter changes under it.
  if (L.slip && (L.slip.data !== d || L.slip.scroll !== s0)) L.slip = null;
  if (L.slip) {
    rtSlipDraw(x, L.slip, [26, 20, LCW - 26, LCH - 20]);
    all = [{box:[0, 0, LCW, LCH], act:() => { L.slip = null; sfx("paper"); ltDraw(L); }}];
  }
  L.turnBack = s0 > 0 ? bands[0].act : null; L.turnOn = L.long && s0 + room < end ? bands.at(-1).act : null;
  x.shadowBlur = 0; L.mt.needsUpdate = true;
  L.boxes = all.map(h => h.box); L.acts = all.map(h => h.act);
  // The outside, and the seal.
  const a = L.ac.getContext("2d"); ltPaper(a, LCW, LPH); a.fillStyle = RT_INK; a.textAlign = "center";
  a.font = 'italic 54px "IM Fell English", serif'; a.fillText("To " + d.to, LCW / 2, 110);
  a.font = '26px "IM Fell English SC", serif'; a.fillStyle = "rgba(42,26,16,.6)"; a.fillText(d.kind === "form" ? "to be filled in" : "by the night wind", LCW / 2, 150); L.at.needsUpdate = true;
  const s = L.sc.getContext("2d"), [c0, c1] = LSEAL[d.kind] || LSEAL.offer, g = s.createRadialGradient(54, 50, 6, 64, 64, 64);
  g.addColorStop(0, c1); g.addColorStop(.6, c0); g.addColorStop(1, c0); s.fillStyle = g; s.fillRect(0, 0, 128, 128);
  s.strokeStyle = "rgba(0,0,0,.35)"; s.fillStyle = "rgba(0,0,0,.28)"; s.lineWidth = 5; s.beginPath(); s.arc(64, 64, 44, 0, 7); s.stroke(); s.lineWidth = 6; s.lineCap = "round"; s.beginPath();
  if (d.kind === "attack") { s.moveTo(40, 88); s.lineTo(88, 40); s.moveTo(88, 88); s.lineTo(40, 40); s.stroke(); }
  else if (d.kind === "save") { s.moveTo(44, 42); s.lineTo(84, 42); s.lineTo(84, 66); s.quadraticCurveTo(84, 86, 64, 94); s.quadraticCurveTo(44, 86, 44, 66); s.closePath(); s.stroke(); }
  else if (d.kind === "conc") { for (let k = 0; k < 40; k++) { const t = k / 40 * Math.PI * 3.4, r = 4 + k * .8; k ? s.lineTo(64 + Math.cos(t) * r, 64 + Math.sin(t) * r) : s.moveTo(64 + Math.cos(t) * r, 64 + Math.sin(t) * r); } s.stroke(); }
  else if (d.kind === "form") { s.moveTo(46, 90); s.lineTo(84, 40); s.moveTo(46, 90); s.lineTo(56, 86); s.stroke(); }
  else { s.moveTo(64, 90); s.bezierCurveTo(30, 64, 40, 36, 64, 52); s.bezierCurveTo(88, 36, 98, 64, 64, 90); s.fill(); }
  L.st.needsUpdate = true;
}
const rtWord = text => text === "×" ? "Set aside" : text;
// The head band is RT_BAND tall; a part that starts at sheet y `a` sits just under it when the scroll is a - RT_TOP.
const RT_BAND = 72, RT_TOP = RT_BAND - 22;
function rtTurnOn(marks, s0, room) {
  // The first part that does not fit whole goes to the top.
  // A part taller than the sheet, already at the top, turns by most of a sheet instead.
  if (marks.some(m => m.a - RT_TOP <= s0 + 1 && m.b - s0 > room - 6)) return s0 + room - RT_BAND * 2;
  const cut = marks.find(m => m.b - s0 > room - 6 && m.a - RT_TOP > s0);
  return cut ? cut.a - RT_TOP : s0 + room - RT_BAND * 2;
}
function rtTurnBack(marks, s0, page) {
  // The earliest part from which everything up to the current top still fits on one sheet.
  const top = s0 + RT_TOP;
  const m = marks.find(k => k.a >= top - page);
  if (!m || m === marks[0]) return 0;
  const s = m.a - RT_TOP;
  return s >= s0 ? Math.max(0, s0 - page) : s;
}
// Each frame: answered letters that are still landing leave once they touch down; free sheets take the next letter.
function rtLtTick() {
  for (const L of letters) if (L.gone && L.st8 === "rest") ltOut(L);
  if (rtLtQ.length) rtLtPump();
}

// Lifting a bottle shows only what the projection shares.
function liftCard(o) {
  const row = o.row || {};
  let h = "<h3>" + rtEsc(o.n) + "</h3><p class=\"ls\">" + rtEsc(row.kind || "") + (row.ac != null ? " · AC " + row.ac : "") + "</p>";
  if (o.side === "lair") h += "<p>Acts on initiative 20 and loses ties.</p>";
  else if (o.known) h += "<p>" + o.hp + " of " + o.max + " HP" + (o.hp > 0 && o.hp <= o.max / 2 ? " · Bloodied" : "") + "</p>";
  else h += "<p class=\"ls\">" + (o.side === "foe" ? "How hurt it is stays with the DM." : "Their health is theirs to share.") + "</p>";
  h += o.c.length ? o.c.map(k => "<div class=\"lc\"><i style=\"background:" + COND[k] + ";color:" + COND[k] + "\"></i><div><b>" + rtEsc(k) + "</b><span>" + rtEsc(conditionRule(k) || CDESC[k] || "") + "</span></div></div>").join("") : "";
  h += "<p class=\"lh\">Tap anywhere to set it back</p>";
  $("liftCard").innerHTML = h;
}

/* ---------- target ring, quality, sound ---------- */
const rtRing = new THREE.Mesh(new THREE.RingGeometry(.15, .19, 56), new THREE.MeshBasicMaterial({color:new THREE.Color(1.6, .95, .32), transparent:true,
  opacity:0, depthWrite:false, blending:THREE.AdditiveBlending, polygonOffset:true, polygonOffsetFactor:-4, polygonOffsetUnits:-4}));
rtRing.rotation.x = -Math.PI / 2; S.add(rtRing);
function bridgeTick(dt) {
  rtLtTick();
  const o = F[sel];
  rtRing.visible = Boolean(o);
  if (o) {
    rtRing.position.set(o.g.position.x, SY + .007, o.g.position.z);
    rtRing.scale.setScalar((o.bs || BS) / BS * (1 + .04 * Math.sin(T * 3)));
    rtRing.material.opacity = (.55 + .25 * Math.sin(T * 3)) * (o === liftO ? 1 - ease(liftK) : 1);
  }
}
// `step` is how far the picture had to shrink to hold a steady pace here (0 is the full picture), so the next visit starts there.
let rtQuality = CINE ? "cinematic" : "smooth";
function savePrefs(quality = rtQuality, step = tier) {
  rtQuality = quality;
  scene.savePreferences({quality, sound:rtSound ? "on" : "off", step});
}
function toggleQuality() {
  if (CINE && !degraded) {
    setTier(TIERS.length - 1);
    $("qBtn").textContent = "Quality: smooth";
    savePrefs("smooth", 0);
  } else {
    savePrefs("cinematic", 0);
    rtNotify("Cinematic quality returns the next time Potion Archway opens.");
  }
}
function saveSound() {
  rtSound = sndOn;
  savePrefs();
}
// Browsers start audio only after a gesture in this frame.
addEventListener("pointerdown", () => { if (PREFS.sound === "on" && !sndOn) $("sndBtn").click(); }, {once:true, capture:true});
addEventListener("resize", () => { if (rtView) { rtRoster(false); hud(); } });
addEventListener("pagehide", () => { try { AC?.close(); } catch {} R.dispose(); }, {once:true});

window.__archway = {
  shelf:() => F.map(o => o.id), acting:() => F[active]?.id ?? null, target:() => F[sel]?.id ?? null,
  fill:id => { const o = rtById.get(id); return o ? {known:o.known, level:o.u.lv.value, top:o.fillTop} : null; },
  tap:id => bottleTap(rtById.get(id)), paper:() => paperTap(), bell:() => ringBell(), pending:() => Boolean(rtView?.busy || scene.pending), journal:() => openBook(), closeBook:() => { if (bookHold) bookDown(); },
  book:() => ({open:bookHold, page:F[bookSel]?.id ?? null, text:bookText.slice(), buttons:bookHits.map(h => h.label).filter(Boolean)}),
  press:label => { const hit = bookHits.find(h => h.label === label); if (!hit) return false; hit.act(); bookDirty = true; return true; },
  hud:() => ({acting:rtRow(rtView?.acting)?.name ?? null, target:rtRow(scene.target)?.name ?? null, round:$("rnd").textContent,
    tags:F.map(o => [o.masked ? shortName(o) : o.n, tagStatus(o, "")])}),
  paused:() => PAUSED, loop:() => looping,
  // R125 hooks: the parchment's lines, the letters on the table, and writing on them as a tap would.
  parchment:() => ({holding, flipped, page:rtPage, list:rtPaperState()?.list.map(a => [a.name, a.ok]) || [], say:rtSay?.what || null,
    checks:skillHits.map(h => h.hit?.check?.what).filter(Boolean)}),
  read:name => { const hit = rows.find(r => r.hit?.read != null && rtPages().find(page => page.id === r.hit.read)?.name === name)?.hit; if (!hit) return false; rtUseHit(hit); return true; },
  reader:() => ({on:rtAbOn, name:rtAbPage()?.name ?? null, part:rtAbPart, parts:rtAbParts, pages:rtPages().map(page => page.name), pools:(rtView?.pools || []).map(pool => [rtPoolName(pool), pool.remaining, pool.capacity])}),
  turn:dir => bookStep(dir),
  flip:() => { if (holding) flip(); return flipped; },
  scroll:(id, dir) => { const L = rtLt.get(id), turn = dir > 0 ? L?.turnOn : L?.turnBack; if (!turn) return false; turn(); return L.scroll; },
  boxes:id => rtLt.get(id)?.boxes || null,
  check:what => { const h = skillHits.find(s => s.hit?.check?.what === what); if (!h) return false; rtUseHit(h.hit); return true; },
  use:name => { const st = rtPaperState(), j = st?.list.findIndex(a => a.name === name); if (!(j >= 0)) return false; rtUseHit({ab:st.list[j], j}); return true; },
  letters:() => [...rtLt.values()].map(L => ({id:L.rid, state:L.st8, kind:L.kind, title:L.data.title, err:L.err,
    items:L.data.items.map(item => [item.t, item.x, item.v ?? null, Boolean(item.off)])})),
  open:id => { const L = rtLt.get(id); if (!L || ltHeld) return false; if (L.st8 === "rest") ltOpen(L); return L.st8 === "held"; },
  ink:(id, label, value) => {
    const L = rtLt.get(id), item = L?.data.items.find(entry => entry.t !== "text" && entry.x === label && !entry.off);
    if (!item) return false;
    if (item.t === "num" || item.t === "write") { L.local.set(item.k, String(value)); rtAnswer(L, item.k, String(value)); }
    else rtAnswer(L, item.k, item.t === "press" || item.t === "fold" ? null : value, item.t === "press");
    return true;
  },
  looks:() => F.map(o => [o.id, o.shape, o.fl[0], o.u.c1.value.getHexString()]),
  // The least room between any two bottles where they stand, glass to glass.
  room:() => Math.min(...F.flatMap((a, i) => F.slice(i + 1).map((b, k) => { const p = rtSlot(i), q = rtSlot(i + 1 + k); return Math.hypot(p.x - q.x, p.z - q.z) - rtReach(a) - rtReach(b); }))),
  // The tale on the parchment (written out at once with done), rests, companions and temp HP.
  tale:done => { if (done && taleOn) { taleW = taleL.length; taleD = -1; drawFront(); } return {on:taleOn, rolling:rollK > 0, lines:taleL.map(line => line[1] + ": " + line[2])}; },
  rest:() => ({phase:restPh, kind:restKind}),
  hold:what => { rtRestAsk(what === "candle" ? "long" : "short"); return restPh; },
  vials:() => F.filter(o => o.rider != null).map(o => [o.id, o.rider, +(o.g.position.x - rtById.get(o.rider)?.g.position.x).toFixed(3), o.lab.visible]),
  temp:id => { const o = rtById.get(id); return o ? {tmp:o.tmp, tA:+(o.tA || 0).toFixed(2), tag:tagStatus(o, "")} : null; }
};

return {
  view(next, {previous, fresh}) {
    rtView = {...next, rows:next.rows.map(row => ({...row}))};
    // The sill: each row in turn order, with any companion that acts on its owner's turn just after.
    rtView.shelf = rtView.rows.flatMap(row => [row, ...(next.riders || []).filter(r => r.owner === row.id).map(r => ({...r, rides:true}))]);
    if (fresh) { rtPanel = null; rtInspect = null; rtLastPanel = ""; bookSel = -1; if (bookHold) bookDown(); }
    const turn = fresh || previous?.acting !== rtView.acting;
    if (turn) { rtPaperFor = null; rtPage = 0; rtSay = null; }
    rtRoster(fresh, previous); rtViewIn?.();
    for (const o of F) rtSync(o, o.row);
    if (fresh && rtView.acting != null) rtMoth(rtView.acting);
    rtTale(fresh, previous);
    // This sheet just finished a rest (seconds ago, not a rest from before the scene opened).
    const rest = rtView.rested;
    if (!fresh && rest && rest.n !== previous?.rested?.n && Date.now() - rest.at < 20000) rtRestPlay(rest.kind);
    hud(); rtRender(); rtLetters();
    if (turn || previous?.round !== rtView.round) {
      const acting = rtRow(rtView.acting), next2 = rtRow(rtView.next);
      $("rtResult").textContent = acting ? "Round " + rtView.round + ". Acting " + acting.name + (next2 ? ". Next " + next2.name : "") : "Encounter inactive";
    }
  },
  pause(paused) {
    PAUSED = paused;
    if (paused) { if (rtPanel) rtClose(); if (holding) putDown(); if (bookHold) bookDown(); }
    if (AC && sndOn) (paused ? AC.suspend() : AC.resume()).catch(() => {});
    if (!paused && !looping) { looping = true; lastNow = performance.now(); requestAnimationFrame(frame); }
    if (rtView) hud();
  },
  reply(error, submitted) {
    if (submitted?.action === "answer") rtLtReply(error, submitted);
    // The DM's call went out to the party: the night passes here.
    else if (submitted?.action === "rest" && !error && rtView?.role === "dm") rtRestPlay(submitted.detail.kind);
    else if (error) rtNotify(error);
    else if (submitted && ["damage", "heal"].includes(submitted.action) && $("rtAmount")) $("rtAmount").value = "";
    hud(); rtRender();
  },
  target() {
    sel = F.findIndex(o => o.id === scene.target);
    for (const o of F) rtSync(o, o.row);
    hud(); rtRender();
  },
  cue(cue) {
    const o = cue.id != null ? rtById.get(cue.id) : null;
    if (cue.kind === "round") { sfx("round"); banner("Round " + cue.round, "The moon climbs a little higher"); setTimeout(shootingStar, 700); }
    else if (cue.kind === "turn") {
      gust = 1; rtMoth(cue.id);
      if (performance.now() - bellRang > 2000) sfx("turn");
      if (o?.side === "lair") { surge = 1; banner("The lair stirs", "Lair action"); }
    } else if (o) {
      const p = topOf(o);
      if (cue.kind === "damage" || cue.kind === "fall") { o.dk = 1; o.flick = 1; o.sl = 1; sfx(cue.kind === "fall" ? "pop" : "hit"); burst(p, 0xffd38a, 70, true, 3); }
      if (cue.kind === "fall") { burst(p, 0xffc0e0, 160, true, 4); banner("Corked!", o.n + " is out of the fight."); }
      if (cue.kind === "heal" || cue.kind === "revive") { o.hl = 1; o.sl = .9; sfx("heal"); burst(p, 0x9bffb0, 70, true, 3); }
      if (cue.kind === "revive") banner(o.n + " is back in the fight", null);
    }
  }
};

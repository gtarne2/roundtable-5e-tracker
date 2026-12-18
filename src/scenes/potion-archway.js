"use strict";

// Potion Archway as a Roundtable combat scene. The archway (concepts/potion-archway)
// draws the room; this file feeds it the projected encounter and routes every
// control through the shared controller. Bottles are keyed by opaque row ID.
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
var rtView = null, rtPanel = null, rtInspect = null, rtOpener = null, rtTimer = 0;
var rtSound = PREFS.sound === "on";
const rtById = new Map();
const rtEsc = value => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const rtRow = id => rtView?.rows.find(row => row.id === id);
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
  const match = / · (\d+)$/.exec(o.n), base = match ? o.n.slice(0, match.index) : o.n;
  return (o.side === "ally" && !o.masked ? base.split(" ")[0] : base) + (match ? " " + match[1] : "");
}
function fitName(x, name, width) {
  if (x.measureText(name).width <= width) return name;
  const match = /\s\d+$/.exec(name), tail = match ? match[0] : "";
  let base = match ? name.slice(0, match.index) : name;
  while (base.length > 2 && x.measureText(base + "…" + tail).width > width) base = base.slice(0, -1);
  return base.trimEnd() + "…" + tail;
}
function tagStatus(o, status) {
  const marks = [o.id === rtView?.acting && "Acting", o.id === scene.target && "Target", o.id === rtView?.next && o.id !== rtView?.acting && "Next",
    o.row?.revealed === false && "Hidden", o.row?.skipped && o.side === "lair" && "Skipped"].filter(Boolean);
  return [...marks, status].filter(Boolean).join(" · ");
}
function tagInk(o, mine) {
  if (o.id === scene.target) return "#8a4a00";
  if (o.id === rtView?.acting) return "#2c4c86";
  return mine ? "#8a3a10" : "#5a4228";
}

function rtSync(o, row) {
  o.row = row; o.n = row.name; o.masked = Boolean(row.masked); o.mine = rtMine(row);
  o.known = row.hp != null && row.max > 0;
  const hp = o.known ? row.hp : 1, max = o.known ? row.max : 1;
  if (o.known && o.hp != null && o.mine && o.lab && hp !== o.hp) {
    if (hp < o.hp) { o.dk = 1; o.flick = 1; sfx("hit"); } else { o.hl = 1; sfx("heal"); }
    o.sl = Math.max(o.sl || 0, .9);
  }
  o.hp = hp; o.max = max; o.sub = row.kind;
  const conditions = rtConditions(row);
  const sign = JSON.stringify([o.n, o.known, o.hp, o.max, conditions, row.revealed, row.skipped, o.id === rtView?.acting, o.id === scene.target, o.id === rtView?.next]);
  if (o.lab && sign !== o.sign) { o.c = conditions; label(o); buildBugs(o); }
  o.c = conditions; o.sign = sign;
}
function rtBottle(row) {
  const seed = rtHash(row.id), [shape, frac] = rtLooks[seed % rtLooks.length];
  const o = {id:row.id, side:rtSide(row), fl:rtInks[(seed >>> 8) % rtInks.length], shape, frac, c:[], ds:[0, 0], ab:[], ap:1};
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

// Every row stands on the sill in initiative order (no paging yet).
function rtRoster(fresh, previous) {
  const shown = rtView.rows, keep = new Set(shown.map(row => row.id));
  for (const [id, o] of rtById) if (!keep.has(id)) { rtDrop(o); rtById.delete(id); }
  const known = new Set(previous?.rows.map(row => row.id));
  F.length = 0;
  const added = [];
  for (const row of shown) {
    let o = rtById.get(row.id);
    if (o) rtSync(o, row); else { o = rtBottle(row); rtById.set(row.id, o); added.push(o); }
    F.push(o);
  }
  N = F.length; PSL = N > 1 ? Math.min(.4, rowW() / (N - 1)) : .4;
  for (const o of added) {
    makeBottle(o, F.indexOf(o)); makeSeals(o);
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
}

function rtMoth(id) {
  const o = rtById.get(id);
  if (!o) return;
  wFrom.copy(wisp.position); wTo = topOf(o).add(new THREE.Vector3(.1, .35, .15)); wT = 0;
}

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
  for (const id of [rtInspect, rtView.acting, scene.target]) if (pickable(rtRow(id))) return {ok:true, id};
  return {ok:false};
}
function rtRequest(action, id, amount) {
  if (scene.request(action, id, amount)) { hud(); rtRender(); return true; }
  if (rtView?.busy || scene.pending) rtNotify("Waiting for the room to confirm the previous change.");
  return false;
}
function paperTap(hit) {
  // The inked "table is waiting" line on the parchment opens replies instead.
  if (hit && !hit.back && rtView?.attention && hit.cy > PH - (PORT ? 230 : 190) && hit.cy < PH - (PORT ? 160 : 128)) { sfx("paper"); rtRequest("responses"); return; }
  const pickActions = rtActionsId();
  if (!pickActions.ok) {
    rtNotify(rtView?.role === "dm" ? "Actions open for a monster with actions. Target one or wait for its turn." : "Actions are unavailable right now.");
    return;
  }
  sfx("paper");
  rtRequest("actions", pickActions.id);
}
function requestTurn() {
  if (!rtView) return false;
  if (rtView.role === "dm" && rtView.phase !== "fight") { rtRequest("classic"); return false; }
  if (!sceneCanEndTurn(rtView)) { rtNotify(rtView.role === "player" ? "The bell rings for your turn only." : "Start the fight in Classic first."); return false; }
  return rtRequest("next", rtView.acting);
}
function bottleTap(o) {
  if (!o || !rtView || o.masked) return;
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
  if (!rtPageable(F[bookSel])) {
    const start = [scene.target, rtView.acting].map(id => F.findIndex(o => o.id === id)).find(i => rtPageable(F[i]));
    bookSel = start ?? F.findIndex(rtPageable);
  }
  bookDirty = true; bookUp();
}
function bookPage(o) { if (rtPageable(o)) { bookSel = F.indexOf(o); sfx("clink", o); } }
function bookStep(dir) {
  for (let k = 1; k <= F.length; k++) {
    const i = (bookSel + dir * k + F.length * 2) % F.length;
    if (rtPageable(F[i])) { bookSel = i; return; }
  }
}
function bookHP(kind) {
  const o = F[bookSel];
  if (!o || rtView.role !== "dm" || o.row.kind !== "Enemy" || o.row.hp == null) return;
  if (rtRequest(kind, o.id, bookAmt)) sfx("scratch");
}
function bookInk(x, txt, px, py, font, col, align = "left") { inkT(x, txt, px, py, font, col, align); bookText.push(txt); }
function bookButton(x, side, label, cx, cy, w, col, act, on = true) {
  x.globalAlpha = on ? 1 : .35; x.strokeStyle = col; x.lineWidth = 3; x.beginPath();
  x.roundRect ? x.roundRect(cx - w / 2, cy - 42, w, 62, 12) : x.rect(cx - w / 2, cy - 42, w, 62); x.stroke();
  bookInk(x, label, cx, cy, '34px "IM Fell English SC", serif', col, "center"); x.globalAlpha = 1;
  if (on) { hitBox(side, cx - w / 2, cy - 42, cx + w / 2, cy + 20, act); bookHits.at(-1).label = label; }
}
// Left page: the combatant the book is open at.
function drawLeft(c, o) {
  const x = c.getContext("2d"); x.drawImage(baseL, 0, 0); bookText = [];
  const L = 86;
  if (!o || !rtView) { bookInk(x, "No one at the table yet", L, 140, 'italic 34px "IM Fell English", serif', "#5a3414"); corner(x, true, "back"); return; }
  const row = o.row;
  let nf = 58; x.font = nf + 'px "IM Fell English SC", serif';
  while (x.measureText(o.n).width > BPX - 170 && nf > 34) { nf -= 2; x.font = nf + 'px "IM Fell English SC", serif'; }
  bookInk(x, o.n, L, 122, nf + 'px "IM Fell English SC", serif', "#2a1708");
  const marks = [row.kind, row.ac != null && "AC " + row.ac, o.id === rtView.acting && "acting", o.id === scene.target && "target",
    o.id === rtView.next && o.id !== rtView.acting && "next", row.revealed === false && "hidden from players", row.skipped && o.side === "lair" && "skipped"].filter(Boolean);
  bookInk(x, marks.join(" · "), L + 2, 164, 'italic 27px "IM Fell English", serif', "#6a4a28");
  x.strokeStyle = o.side === "foe" ? "rgba(150,40,30,.6)" : o.side === "lair" ? "rgba(40,90,140,.6)" : "rgba(40,110,60,.6)";
  x.lineWidth = 3; x.beginPath(); x.moveTo(L, 188); x.quadraticCurveTo(BPX / 2, 200, BPX - 90, 186); x.stroke();
  let y = 262;
  if (o.side === "lair") bookInk(x, "Acts on initiative 20 and loses ties.", L, y, '26px "Alegreya Sans", sans-serif', "#3e2a14");
  else if (o.known) {
    const f = Math.max(0, o.hp) / o.max;
    bookInk(x, o.hp + " of " + o.max, L, y + 6, '52px "IM Fell English", serif', "#2a1708");
    bookInk(x, "hit points" + (row.temp ? " · +" + row.temp + " temporary" : "") + (o.hp > 0 && f <= .5 ? " · bloodied" : o.hp <= 0 ? (o.side === "foe" ? " · corked" : " · resting") : ""), L + 200, y + 4,
      'italic 27px "IM Fell English", serif', f <= .5 ? "#8a3a1a" : "#6a4a28");
    const bw = BPX - L - 100; x.strokeStyle = "#5a3a1a"; x.lineWidth = 2; x.strokeRect(L, y + 32, bw, 20);
    const g = x.createLinearGradient(L, 0, L + bw, 0); g.addColorStop(0, o.fl[1]); g.addColorStop(1, o.fl[0]);
    x.globalAlpha = .75; x.fillStyle = g; x.fillRect(L + 3, y + 35, (bw - 6) * f, 14); x.globalAlpha = 1;
  } else bookInk(x, o.side === "foe" ? "How hurt it is stays with the DM." : "Their health is theirs to share.", L, y, 'italic 29px "IM Fell English", serif', "#5a3414");
  y = 400;
  if (row.resources?.length) {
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
      bookInk(x, k === "Concentrating" && row.concentration ? "Concentrating · " + row.concentration : k, L + 34, y, '600 27px "Alegreya Sans", sans-serif', "#2a1708"); y += 46;
    }
  }
  corner(x, true, "back");
}
// Right page: what can be done from here, then the turn order.
function drawRight(c, o) {
  const x = c.getContext("2d"); x.drawImage(baseR, 0, 0);
  const M = BPX / 2 + 6, dm = rtView?.role === "dm", row = o?.row;
  let y = 110;
  if (row && dm && row.kind === "Enemy" && row.hp != null) {
    bookInk(x, "Strike or mend", M, y, '44px "IM Fell English SC", serif', "#3a220e", "center");
    bookInk(x, "after resistances", M, y + 34, 'italic 24px "IM Fell English", serif', "#6a4a28", "center");
    const ay = y + 150;
    bookInk(x, String(bookAmt), M, ay, '104px "IM Fell English", serif', "#2a1708", "center");
    for (const [d, cx] of [[-5, M - 240], [-1, M - 150], [1, M + 150], [5, M + 240]]) {
      x.strokeStyle = "#6a4512"; x.lineWidth = 2; x.beginPath(); x.arc(cx, ay - 36, d * d > 1 ? 28 : 34, 0, 7); x.stroke();
      inkT(x, (d > 0 ? "+" : "−") + Math.abs(d), cx, ay - 26, (d * d > 1 ? "22" : "28") + 'px "Alegreya Sans", sans-serif', "#4a2a10", "center");
      hitBox("R", cx - 38, ay - 74, cx + 38, ay + 2, () => { bookAmt = Math.max(1, Math.min(999, bookAmt + d)); amtBuf = ""; sfx("paper"); bookDirty = true; });
    }
    const busy = !rtView.busy && !scene.pending;
    bookButton(x, "R", "Strike", M - 130, ay + 96, 210, "#8a2a1a", () => bookHP("damage"), busy);
    bookButton(x, "R", "Mend", M + 130, ay + 96, 210, "#2a6a3a", () => bookHP("heal"), busy);
    y = ay + 150;
    bookButton(x, "R", row.revealed ? "Hide from players" : "Reveal to players", M, y + 40, 420, "#4a3a6a", () => rtRequest("reveal", o.id), busy);
    y += 90;
  }
  if (row) {
    const actions = dm ? row.kind === "Enemy" && row.actions === true : row.kind === "You";
    bookButton(x, "R", scene.target === o.id ? "Clear target" : "Set target", actions ? M - 130 : M, y + 40, actions ? 230 : 300, "#8a4a00",
      () => { scene.setTarget(scene.target === o.id ? null : o.id); bookDirty = true; });
    if (actions) bookButton(x, "R", "Actions", M + 130, y + 40, 230, "#2c4c86", () => { bookDown(); rtRequest("actions", dm ? o.id : undefined); });
    y += 110;
  }
  // The order, top to bottom; the open page is underlined.
  x.strokeStyle = "rgba(90,50,20,.3)"; x.lineWidth = 1.5; x.beginPath(); x.moveTo(70, y - 20); x.lineTo(BPX - 90, y - 20); x.stroke();
  bookInk(x, "Turn order", 70, y + 22, '32px "IM Fell English SC", serif', "#3a220e");
  bookButton(x, "R", "History", BPX - 170, y + 22, 170, "#5a3414", () => { bookDown(); rtRequest("history"); });
  y += 70;
  const rows = rtView?.rows || [], room = Math.max(1, Math.floor((BPY - 150 - y) / 46));
  const at = Math.max(0, Math.min(rows.length - room, rows.findIndex(r => r.id === o?.id) - Math.floor(room / 2)));
  for (const r of rows.slice(at, at + room)) {
    const fo = rtById.get(r.id), open = r.id === o?.id;
    const mark = r.id === rtView.acting ? "☾ " : r.id === scene.target ? "◎ " : "";
    x.globalAlpha = r.masked ? .5 : 1;
    inkT(x, String(r.score ?? ""), 78, y, '24px "Alegreya Sans", sans-serif', "#6a4a28");
    bookInk(x, mark + r.name, 122, y, (open ? "600 " : "") + '32px "Alegreya Sans", sans-serif', r.id === rtView.acting ? "#2c4c86" : r.id === scene.target ? "#8a4a00" : "#2a1708");
    if (open) { x.strokeStyle = "rgba(40,20,8,.5)"; x.lineWidth = 2; x.beginPath(); x.moveTo(122, y + 7); x.lineTo(122 + x.measureText(mark + r.name).width, y + 8); x.stroke(); }
    x.globalAlpha = 1;
    if (fo && !r.masked) { hitBox("R", 70, y - 32, BPX - 90, y + 12, () => bookPage(fo)); bookHits.at(-1).label = "page " + r.name; }
    y += 46;
  }
  if (rows.length > room) inkT(x, at + room < rows.length ? "…" : "", 122, y, '26px "Alegreya Sans", sans-serif', "#6a4a28");
  bookInk(x, dm ? "Full card in Classic ›" : "Combat sheet ›", 70, BPY - 56, '26px "Alegreya Sans", sans-serif', "#4a2a10");
  hitBox("R", 60, BPY - 96, 380, BPY - 30, () => { bookDown(); if (dm && o) rtRequest("card", o.id); else rtRequest(dm ? "classic" : "sheet"); });
  bookHits.at(-1).label = dm ? "Full card" : "Combat sheet";
  corner(x, false, "next");
}

function rtEntry(row) {
  const marks = [row.id === rtView.acting && "Acting", row.id === rtView.next && "Next", row.id === scene.target && "Target",
    row.skipped && "Skipped", row.revealed === false && "Hidden"].filter(Boolean);
  const cls = [row.id === rtView.acting && "is-acting", row.id === scene.target && "is-target", "side-" + rtSide(row)].filter(Boolean).join(" ");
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
    ${row.conditions ? "<p>" + rtEsc(row.conditions) + "</p>" : ""}
    ${row.concentration ? "<p>Concentrating · " + rtEsc(row.concentration) + "</p>" : ""}
    ${row.budget ? '<p class="rt-budget">' + row.budget.map((ready, i) => ["Action", "Bonus", "Reaction"][i] + (ready ? " ready" : " used")).join(" · ") + "</p>" : ""}
    ${dm && enemy && row.hp != null ? `<div class="rt-adjust"><label for="rtAmount">HP change after defenses</label>
      <input id="rtAmount" type="number" inputmode="numeric" min="1" max="100000" required placeholder="Amount">
      <button type="button" data-rt="adjust" data-edit="damage" class="hit">Damage</button><button type="button" data-rt="adjust" data-edit="heal" class="heal">Heal</button></div>` : ""}
    <div class="rt-choices">
      ${(dm ? row.actions === true && enemy : row.kind === "You") ? '<button type="button" data-rt="actions-row">Actions</button>' : ""}
      <button type="button" data-rt="aim">${scene.target === row.id ? "Clear target" : "Set target"}</button>
      ${dm && enemy ? `<button type="button" data-rt="reveal" data-edit="reveal">${row.revealed ? "Hide from players" : "Reveal to players"}</button>` : ""}
    </div>
    <button type="button" class="rt-wide" data-rt="${dm ? "card" : "sheet"}">${dm ? "Full card in Classic" : "Combat sheet"} ›</button>`;
}
var rtPanelBack = false, rtLastPanel = "";
function rtRender() {
  if (!rtView) return;
  const row = rtPanel === "inspect" ? rtRow(rtInspect) : null;
  if (rtPanel === "inspect" && (!row || !sceneCanInspect(rtView, row))) { rtPanel = rtPanelBack ? "ledger" : null; rtInspect = null; }
  $("rtJournal").setAttribute("aria-expanded", String(rtPanel === "ledger"));
  rtBox.hidden = !rtPanel;
  document.body.classList.toggle("rt-reading", Boolean(rtPanel));
  const html = rtPanel === "ledger" ? rtLedger() : rtPanel === "inspect" ? rtInspector(rtRow(rtInspect)) : "";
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
  if (event.target.closest("input,select,textarea")) return;
  if (key === "h") rtRequest("history");
  else if (key === "a") paperTap();
  else if (key === "o" || key === "t") openBook();
  else if (key === "r" && rtView.attention) rtRequest("responses");
}, true);

/* ---------- the parchment: this turn's Actions at a glance ---------- */
function rtPaperState() {
  if (!rtView) return null;
  const player = rtView.role === "player", own = player ? rtView.rows.find(row => row.kind === "You") : null;
  const pickActions = rtActionsId(), who = player ? own : rtRow(pickActions.id);
  return {player, title:player ? (own ? own.name : "Your sheet") : who ? who.name : "Actions",
    acting:rtRow(rtView.acting)?.name || "", target:rtRow(scene.target)?.name || "", ok:pickActions.ok,
    resources:(own?.resources || []).slice(0, 6), budget:who?.budget || null, attention:Boolean(rtView.attention), PORT, fontsDone};
}
function sigF() { return JSON.stringify(rtPaperState()); }
function sigB() { return [PORT, fontsDone].join("|"); }
function drawFront0() {
  const st = rtPaperState(), x = px;
  x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, pCv.width, pCv.height); x.drawImage(pBase, 0, 0); x.setTransform(PSC, 0, 0, PSC, 0, 0);
  rows = [];
  if (st) {
    const L = PORT ? 60 : 74;
    x.textAlign = "left"; x.fillStyle = "#3a220e"; x.font = (PORT ? 54 : 62) + 'px "IM Fell English SC", serif';
    x.fillText(fitName(x, st.title, PW - 2 * L), L, PORT ? 104 : 108);
    x.font = 'italic 30px "IM Fell English", serif'; x.fillStyle = "#6a4a28";
    const line = [st.acting && "Acting · " + st.acting, st.target && "Target · " + st.target].filter(Boolean).join("     ");
    x.fillText(fitName(x, line || "Nobody is acting yet", PW - 2 * L), L, PORT ? 152 : 156);
    x.strokeStyle = "rgba(90,50,20,.45)"; x.lineWidth = 2; x.beginPath(); x.moveTo(60, PORT ? 180 : 184); x.lineTo(PW - 60, PORT ? 180 : 184); x.stroke();
    let y = PORT ? 250 : 254;
    const items = st.resources.length ? st.resources.map(r => [r.name, r.remaining, r.capacity])
      : st.budget ? st.budget.map((ready, i) => [["Action", "Bonus action", "Reaction"][i], ready ? 1 : 0, 1]) : [];
    for (const [name, left, total] of items) {
      x.font = '38px "IM Fell English SC", serif'; x.fillStyle = left > 0 ? "#2a1708" : "rgba(70,45,20,.45)";
      x.fillText(fitName(x, name, PW - 2 * L - 260), L, y);
      const pips = Math.min(total, 8);
      for (let k = 0; k < pips; k++) {
        const cx = PW - 84 - k * 30, cy = y - 12, lit = k < Math.min(left, pips);
        x.fillStyle = "#f3ead2"; x.fillRect(cx - 6, cy - 6, 12, 24); x.strokeStyle = "#6a4512"; x.lineWidth = 2; x.strokeRect(cx - 6, cy - 6, 12, 24);
        if (lit) { x.fillStyle = "#ff9a2a"; x.beginPath(); x.ellipse(cx, cy - 15, 5, 9, 0, 0, 7); x.fill(); }
      }
      if (total > 8) { x.font = 'italic 24px "IM Fell English", serif'; x.textAlign = "right"; x.fillText(left + " / " + total, PW - 84 - 8 * 30, y); x.textAlign = "left"; }
      y += PORT ? 62 : 56;
    }
    if (st.attention) {
      x.textAlign = "center"; x.fillStyle = "#8a2a1a"; x.font = 'italic ' + (PORT ? 32 : 34) + 'px "IM Fell English", serif';
      x.fillText(st.player ? "The table is waiting on you · tap here" : "The table has news for you · tap here", PW / 2, PH - (PORT ? 180 : 146));
    }
    x.textAlign = "center"; x.fillStyle = st.ok ? "#7a3a10" : "#7a5a38"; x.font = 'italic ' + (PORT ? 36 : 40) + 'px "IM Fell English", serif';
    const call = st.ok ? "Tap the parchment to open Actions" : st.player ? "Actions open from your sheet" : "Target a monster to open its actions";
    x.fillText(call, PW / 2, PH - (PORT ? 120 : 84));
  }
  inkify(x); parchTex.needsUpdate = true;
}
function drawBack0() {
  const x = bx;
  x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, bCv.width, bCv.height); x.drawImage(pBase, 0, 0); x.setTransform(PSC, 0, 0, PSC, 0, 0);
  inkify(x); backTex.needsUpdate = true;
}

// Lifting a bottle shows only what the projection shares.
function liftCard(o) {
  const row = o.row || {};
  let h = "<h3>" + rtEsc(o.n) + "</h3><p class=\"ls\">" + rtEsc(row.kind || "") + (row.ac != null ? " · AC " + row.ac : "") + "</p>";
  if (o.side === "lair") h += "<p>Acts on initiative 20 and loses ties.</p>";
  else if (o.known) h += "<p>" + o.hp + " of " + o.max + " HP" + (o.hp > 0 && o.hp <= o.max / 2 ? " · Bloodied" : "") + "</p>";
  else h += "<p class=\"ls\">" + (o.side === "foe" ? "How hurt it is stays with the DM." : "Their health is theirs to share.") + "</p>";
  h += o.c.length ? o.c.map(k => "<div class=\"lc\"><i style=\"background:" + COND[k] + ";color:" + COND[k] + "\"></i><div><b>" + rtEsc(k) + "</b><span>" + rtEsc(CDESC[k] || "") + "</span></div></div>").join("") : "";
  h += "<p class=\"lh\">Tap anywhere to set it back</p>";
  $("liftCard").innerHTML = h;
}

/* ---------- target ring, quality, sound ---------- */
const rtRing = new THREE.Mesh(new THREE.RingGeometry(.15, .19, 56), new THREE.MeshBasicMaterial({color:new THREE.Color(1.6, .95, .32), transparent:true,
  opacity:0, depthWrite:false, blending:THREE.AdditiveBlending, polygonOffset:true, polygonOffsetFactor:-4, polygonOffsetUnits:-4}));
rtRing.rotation.x = -Math.PI / 2; S.add(rtRing);
function bridgeTick(dt) {
  const o = F[sel];
  rtRing.visible = Boolean(o);
  if (o) {
    rtRing.position.set(o.g.position.x, SY + .007, o.g.position.z);
    rtRing.scale.setScalar((o.bs || BS) / BS * (1 + .04 * Math.sin(T * 3)));
    rtRing.material.opacity = (.55 + .25 * Math.sin(T * 3)) * (o === liftO ? 1 - ease(liftK) : 1);
  }
}
function toggleQuality() {
  if (CINE && !degraded) {
    degraded = true; dof.enabled = false; R.setPixelRatio(1); comp.setPixelRatio(1); comp.setSize(innerWidth, innerHeight);
    $("qBtn").textContent = "Quality: smooth";
    scene.savePreferences({quality:"smooth", sound:rtSound ? "on" : "off"});
  } else {
    scene.savePreferences({quality:"cinematic", sound:rtSound ? "on" : "off"});
    rtNotify("Cinematic quality returns the next time Potion Archway opens.");
  }
}
function saveSound() {
  rtSound = sndOn;
  scene.savePreferences({quality:CINE && !degraded ? "cinematic" : "smooth", sound:rtSound ? "on" : "off"});
}
// Browsers start audio only after a gesture in this frame.
addEventListener("pointerdown", () => { if (PREFS.sound === "on" && !sndOn) $("sndBtn").click(); }, {once:true, capture:true});
addEventListener("resize", () => { if (rtView) { rtRoster(false); hud(); } });
addEventListener("pagehide", () => { try { AC?.close(); } catch {} R.dispose(); }, {once:true});

window.__archway = {
  shelf:() => F.map(o => o.id), acting:() => F[active]?.id ?? null, target:() => F[sel]?.id ?? null,
  fill:id => { const o = rtById.get(id); return o ? {known:o.known, level:o.u.lv.value, top:o.fillTop} : null; },
  tap:id => bottleTap(rtById.get(id)), paper:() => paperTap(), bell:() => ringBell(), journal:() => openBook(), closeBook:() => { if (bookHold) bookDown(); },
  book:() => ({open:bookHold, page:F[bookSel]?.id ?? null, text:bookText.slice(), buttons:bookHits.map(h => h.label).filter(Boolean)}),
  press:label => { const hit = bookHits.find(h => h.label === label); if (!hit) return false; hit.act(); bookDirty = true; return true; },
  hud:() => ({acting:rtRow(rtView?.acting)?.name ?? null, target:rtRow(scene.target)?.name ?? null, round:$("rnd").textContent,
    tags:F.map(o => [o.n, tagStatus(o, "")])}),
  paused:() => PAUSED, loop:() => looping,
  looks:() => F.map(o => [o.id, o.shape, o.fl[0], o.u.c1.value.getHexString()])
};

return {
  view(next, {previous, fresh}) {
    rtView = {...next, rows:next.rows.map(row => ({...row}))};
    if (fresh) { rtPanel = null; rtInspect = null; rtLastPanel = ""; bookSel = -1; if (bookHold) bookDown(); }
    const turn = fresh || previous?.acting !== rtView.acting;
    rtRoster(fresh, previous);
    for (const o of F) rtSync(o, o.row);
    if (fresh && rtView.acting != null) rtMoth(rtView.acting);
    hud(); rtRender();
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
    if (error) rtNotify(error);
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

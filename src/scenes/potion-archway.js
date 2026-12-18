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
  const marks = [o.id === rtView?.acting && "Acting", o.id === scene.target && "Target",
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
  const sign = JSON.stringify([o.n, o.known, o.hp, o.max, conditions, row.revealed, row.skipped, o.id === rtView?.acting, o.id === scene.target]);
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
<section id="rtHud" class="hud" aria-label="Encounter">
  <div class="rt-who">
    <button type="button" id="rtActing" class="rt-slot acting" data-rt="acting"></button>
    <button type="button" id="rtTarget" class="rt-slot target" data-rt="target"></button>
  </div>
  <div class="rt-tools">
    <button type="button" data-rt="actions">Actions</button>
    <button type="button" data-rt="ledger" aria-expanded="false">Turn order</button>
    <button type="button" data-rt="responses" id="rtAttention" hidden>Table updates</button>
    <button type="button" data-rt="next" id="rtNext" class="rt-next"></button>
  </div>
</section>
<aside id="rtPanel" class="hud" hidden aria-live="polite"></aside>
<div id="rtNotice" class="hud" role="status" hidden></div>
<div id="rtResult" class="rt-sr" aria-live="polite"></div>`);
const rtHud = $("rtHud"), rtBox = $("rtPanel");

// Move focus only while this frame already has it (a paused or unfocused frame may not take it).
function rtFocus(node) { if (node && document.hasFocus()) node.focus({preventScroll:true}); }
function rtNotify(message) {
  const box = $("rtNotice");
  box.textContent = message; box.hidden = false;
  clearTimeout(rtTimer); rtTimer = setTimeout(() => { box.hidden = true; }, 4200);
}
function rtSlot(row, label, empty) {
  if (!row) return `<small>${label}</small><b>${rtEsc(empty)}</b>`;
  const hp = row.hp != null ? `<span class="rt-hp">${row.hp}${row.max != null ? " / " + row.max : ""} HP${row.temp ? " +" + row.temp : ""}</span>` : "";
  return `<small>${label}</small><b>${rtEsc(row.name)}</b>${hp}`;
}
function hud() {
  if (!rtView) return;
  const acting = rtRow(rtView.acting), target = rtRow(scene.target), player = rtView.role === "player";
  const actingHtml = rtSlot(acting, "Acting", rtView.phase === "fight" ? "Waiting" : rtView.phase === "after" ? "Fight ended" : "Awaiting start");
  const targetHtml = rtSlot(target, "Target", rtView.rows.length ? "Tap a bottle" : "No combatants");
  if ($("rtActing").innerHTML !== actingHtml) $("rtActing").innerHTML = actingHtml;
  if ($("rtTarget").innerHTML !== targetHtml) $("rtTarget").innerHTML = targetHtml;
  $("rtActing").disabled = !acting || acting.masked;
  $("rtTarget").disabled = !target;
  $("rtActing").setAttribute("aria-label", "Acting: " + (acting?.name || "nobody") + (acting && !acting.masked ? ". Inspect" : ""));
  $("rtTarget").setAttribute("aria-label", "Target: " + (target?.name || "none") + (target ? ". Inspect or clear" : ""));
  const next = rtRow(rtView.next);
  const label = player ? (sceneCanEndTurn(rtView) ? "End turn" : "Waiting") : rtView.phase === "fight" ? "Next turn" : "Dashboard";
  const nextHtml = rtEsc(label) + (next ? `<small>Next · ${rtEsc(next.name)}</small>` : "");
  if ($("rtNext").innerHTML !== nextHtml) $("rtNext").innerHTML = nextHtml;
  $("rtNext").disabled = Boolean(rtView.busy || scene.pending || (player && !sceneCanEndTurn(rtView)));
  rtHud.querySelector('[data-rt="actions"]').disabled = !rtActionsId(false).ok;
  $("rtAttention").hidden = !rtView.attention;
  $("rtAttention").textContent = player ? "Table updates" : "Review table";
  $("rnd").textContent = rtView.phase === "fight" ? String(rtView.round) : "–";
  for (const node of rtBox.querySelectorAll("[data-edit],#rtAmount")) node.disabled = Boolean(rtView.busy || scene.pending);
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
function paperTap() {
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
  if (intent === "inspect") rtOpen("inspect", row.id);
  else if (intent === "target") scene.setTarget(row.id);
  else if (intent === "clear") scene.setTarget(null);
}
function openLedger() { rtPanel === "ledger" ? rtClose() : rtOpen("ledger"); }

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
  rtHud.querySelector('[data-rt="ledger"]').setAttribute("aria-expanded", String(rtPanel === "ledger"));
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
  rtFocus(rtOpener?.isConnected && rtOpener !== document.body ? rtOpener : rtHud.querySelector('[data-rt="ledger"]'));
  rtOpener = null;
}
document.addEventListener("click", event => {
  const button = event.target.closest("[data-rt]");
  if (!button || !rtView) return;
  event.stopPropagation();
  const id = button.dataset.id;
  switch (button.dataset.rt) {
    case "acting": return rtView.acting != null && bottleTapRow(rtRow(rtView.acting), true);
    case "target": return scene.target != null && bottleTapRow(rtRow(scene.target), true);
    case "actions": return paperTap();
    case "actions-row": return rtRequest("actions", rtView.role === "player" ? undefined : rtInspect);
    case "ledger": return openLedger();
    case "responses": return rtRequest("responses");
    case "history": return rtRequest("history");
    case "next": return ringBell();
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
function bottleTapRow(row, fromHud) {
  if (!row || row.masked) return;
  if (sceneCanInspect(rtView, row)) rtOpen("inspect", row.id);
  else if (fromHud && row.id === scene.target) scene.setTarget(null);
}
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
  else if (key === "o" || key === "t") openLedger();
  else if (key === "r" && rtView.attention) rtRequest("responses");
}, true);

/* ---------- the parchment: this turn's Actions at a glance ---------- */
function rtPaperState() {
  if (!rtView) return null;
  const player = rtView.role === "player", own = player ? rtView.rows.find(row => row.kind === "You") : null;
  const pickActions = rtActionsId(), who = player ? own : rtRow(pickActions.id);
  return {player, title:player ? (own ? own.name : "Your sheet") : who ? who.name : "Actions",
    acting:rtRow(rtView.acting)?.name || "", target:rtRow(scene.target)?.name || "", ok:pickActions.ok,
    resources:(own?.resources || []).slice(0, 6), budget:who?.budget || null, PORT, fontsDone};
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
  tap:id => bottleTap(rtById.get(id)), paper:() => paperTap(), bell:() => ringBell(), journal:() => openLedger(),
  paused:() => PAUSED, loop:() => looping,
  looks:() => F.map(o => [o.id, o.shape, o.fl[0], o.u.c1.value.getHexString()])
};

return {
  view(next, {previous, fresh}) {
    rtView = {...next, rows:next.rows.map(row => ({...row}))};
    if (fresh) { rtPanel = null; rtInspect = null; rtLastPanel = ""; }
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
    if (paused) { if (rtPanel) rtClose(); if (holding) putDown(); }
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

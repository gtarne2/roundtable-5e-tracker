"use strict";

const $ = selector => document.querySelector(selector);
const sheet = $("#sheet");
const scrollPanel = $("#scroll");
const dialog = $("dialog");
const compact = matchMedia("(max-aspect-ratio: 5/4)");
const escapeText = value => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const person = id => fight.rows.find(row => row.id === id);
const actor = () => person(fight.acting);
const target = () => person(fight.target);
const undoStack = [];
let fight;
let credits;
let inspected;
let pane = "abilities";
let expanded = -1;
let rosterReturn;
let rosterQuery = "";
let offset = 0;
let table;
let dismissTimer;

function notify(message) {
  const notice = $("#notice");
  notice.textContent = message;
  notice.hidden = false;
  clearTimeout(dismissTimer);
  dismissTimer = setTimeout(() => notice.hidden = true, 3000);
}

function remember(change) {
  undoStack.push({change, snapshot: structuredClone(fight)});
  if (undoStack.length > 40) undoStack.shift();
}

function undo() {
  const item = undoStack.pop();
  if (!item) return;
  signalPool("clear");
  fight = item.snapshot;
  showActorPage();
  inspect(fight.acting, !scrollPanel.hidden);
  notify("Undid " + item.change);
  chime("back");
}

function emblem(row) {
  return `<span class="emblem">${rosette(12, 26)}${icon(row.mark)}</span>`;
}

function abilityList(row) {
  const abilities = actionsFor(row);
  const entries = abilities.map((ability, index) => {
    const open = expanded === index;
    const canUse = ability.level || ability.dice || ability.recovery;
    const spent = ability.recovery ? row.recovered || row.slots.every(slot => slot.left === slot.capacity)
      : ability.level && !row.slots[ability.level - 1].left;
    const label = ability.recovery ? "Recover" : ability.heal || ability.level || ability.name === "Fire Bolt" ? "Cast" : "Roll";
    const use = canUse && row.id === fight.acting
      ? `<button data-action="use" class="cast" ${spent ? "disabled" : ""}>${spent ? "Spent" : label}</button>` : "";
    return `<div class="ability">
      <button data-action="expand" data-index="${index}" aria-expanded="${open}">
        ${icon(ability.mark)}<span>${escapeText(ability.name)}</span>
        <em>${escapeText(ability.meta)}</em><b>${open ? "−" : "+"}</b>
      </button>
      ${open ? `<div class="detail"><p>${escapeText(ability.text)}</p>${use}</div>` : ""}
    </div>`;
  });
  return entries.join("") || '<p class="empty">Add abilities with the edit button beside the character name.</p>';
}

function slotList(row) {
  if (!row.slots?.some(slot => slot.capacity)) return "";
  return `<div class="slots"><span>Spell slots</span>${row.slots.map((slot, i) => {
    if (!slot.capacity) return "";
    const pips = Array.from({length: slot.capacity}, (_, j) => `<i class="${j < slot.left ? "lit" : ""}"></i>`);
    return `<button data-action="slots" data-index="${i}" aria-label="Level ${i + 1} slots, ${slot.left} of ${slot.capacity} left">${levels[i]} ${pips.join("")}</button>`;
  }).join("")}</div>`;
}

function checksList(row) {
  const rollButton = (name, amount) => `<button data-action="check" data-roll="${escapeText(name)}" data-bonus="${amount}"
    aria-label="Roll ${escapeText(name)} ${signed(amount)}">${icon("die")}${signed(amount)}</button>`;
  const stats = library.get(row.template);
  const bonuses = Object.entries(stats?.skills || {});
  const skills = bonuses.map(([skill, bonus]) => `<div>${escapeText(skill)}${rollButton(skill, bonus)}</div>`).join("");
  const conditional = stats?.defenses.conditional_ac || [];
  const armorDetail = conditional.map(option => `<p>AC ${option.ac} ${escapeText(option.qualifier)}</p>`).join("");
  return `<div class="checks">
    <div><strong>Ability</strong><strong>Check</strong><strong>Save</strong></div>
    ${checksFor(row).map(a => `<div><span>${a.name} <small>${a.score}</small></span>
      ${rollButton(a.name + " check", a.check)}${rollButton(a.name + " save", a.save)}</div>`).join("")}
    <button data-action="concentration" data-id="${row.id}" aria-pressed="${!!row.concentrating}" class="focus-toggle">
      ${icon("lotus")}${row.concentrating ? "End concentration" : "Start concentration"}
    </button>
    <div class="defense">Armor Class ${armor(row)}${stats ? " · " + escapeText(stats.speed) : ""}</div>
    ${armorDetail}${skills ? '<div class="skills">' + skills + '</div>' : ""}
  </div>`;
}

function filterRoster() {
  const terms = rosterQuery.toLowerCase().trim().split(/\s+/);
  let matches = 0;
  for (const [i, member] of sheet.querySelectorAll(".member").entries()) {
    const row = fight.rows[i];
    const text = [row.name, row.template, row.role, row.short, ...(row.conditions||[])].join(" ").toLowerCase();
    member.hidden = !terms.every(term => text.includes(term));
    if (!member.hidden) matches++;
  }
  $("#no-matches").hidden = matches > 0;
  sheet.querySelector(".pages").scrollTop = 0;
}

function roster() {
  return `<div class="roster-title"><h1>Initiative</h1>
    ${fight.rows.length > 8 ? `<input type="search" id="find-member" autocomplete="off" maxlength="64"
      placeholder="Find in order" aria-label="Find by name, creature, role or condition" value="${escapeText(rosterQuery)}">` : ""}
    <button data-action="add" class="small">+ Add</button></div>
    <div class="pages">
      <p id="no-matches" class="empty" role="status" hidden>No matching combatants</p>
      ${fight.rows.map(row => `<div class="member ${row.id === fight.acting ? "current" : ""}" data-id="${row.id}">
        <strong>${row.score}</strong>
        <button data-action="inspect" title="Inspect ${escapeText(row.name)}" class="roster-name">
          <span style="color:${colors[row.color][1]}">${icon(row.mark)}</span><span>${escapeText(row.name)}${statusNote(row) ? "<small>"+statusNote(row)+"</small>" : ""}</span>
        </button>
        <button data-action="hp" class="roster-hp" aria-label="Adjust ${escapeText(row.name)} hit points, ${row.hp} of ${row.max}">
          <span>${row.hp}${row.temp?" +"+row.temp:""} HP<i style="width:${row.hp/row.max*100}%"></i></span>
        </button>
        <button data-action="act" ${row.id === fight.acting ? "disabled" : ""}>${row.id === fight.acting ? "Acting" : "Act"}</button>
        <button data-action="aim" aria-label="Target ${escapeText(row.name)}" aria-pressed="${row.id === fight.target}" ${row.id === fight.acting ? "disabled" : ""}>${icon("focus")}</button>
        <button data-action="edit" aria-label="Edit ${escapeText(row.name)}">${icon("edit")}</button>
      </div>`).join("")}
    </div>
    <div class="samples"><button data-action="sample">Load ${fight.rows.length === 8 ? 24 : 8} entries</button>
    <button data-action="history" aria-keyshortcuts="H">History</button>
    <button data-action="credits">Credits</button></div>`;
}

function statusNote(row) {
  return [...(row.conditions || []),row.exhaustion ? "Exhaustion "+row.exhaustion : ""].filter(Boolean).join(" · ");
}

function drawSheet() {
  if (scrollPanel.hidden) return;
  $('[data-action="back"]').hidden = !rosterReturn || pane === "roster";
  if (pane === "roster") {
    sheet.innerHTML = roster();
    const find = $("#find-member");
    if (find) {
      find.oninput = () => {
        rosterQuery = find.value;
        filterRoster();
      };
      if (rosterQuery) filterRoster();
    } else rosterQuery = "";
    sheet.querySelector(".current")?.scrollIntoView({block: "nearest"});
    return;
  }
  const row = person(inspected) || actor();
  sheet.innerHTML = `<div class="identity">
    ${emblem(row)}
    <div><h1 class="${row.name.length > 14 ? "long" : ""}" title="${escapeText(row.name)}">${escapeText(row.name)}</h1>
    <div class="subtitle">${escapeText(row.role)}${statusNote(row) ? " · "+statusNote(row) : ""}${row.concentrating ? "<span>·</span> Concentrating" : ""}</div></div>
    <button data-action="edit" data-id="${row.id}" aria-label="Edit ${escapeText(row.name)}">${icon("edit")}</button>
  </div>
  <div class="tabs">
    <button data-action="abilities-tab" aria-pressed="${pane === "abilities"}">Abilities</button>
    <button data-action="checks" aria-pressed="${pane === "checks"}">Checks &amp; saves</button>
    <button data-action="status" aria-keyshortcuts="S" aria-pressed="${pane === "status"}">Status</button>
  </div>
  <div class="pages">${pane === "checks" ? checksList(row) : pane === "status" ? statusSheet(row) : abilityList(row)}</div>
  ${pane === "abilities" ? slotList(row) : ""}
  <div class="seal">${icon("lotus")}</div>`;
}

function inspect(id, open = true, origin) {
  rosterReturn = origin;
  inspected = id;
  pane = "abilities";
  expanded = -1;
  scrollPanel.hidden = !open;
  render();
}

function backToInitiative() {
  const {id, top, page} = rosterReturn;
  rosterReturn = undefined;
  pane = "roster";
  offset = page;
  render();
  sheet.querySelector(".pages").scrollTop = top;
  sheet.querySelector(`.member[data-id="${id}"] .roster-name`)?.focus({preventScroll:true});
}

function closeScroll() {
  rosterReturn = undefined;
  scrollPanel.hidden = true;
  render();
}

function capacity(width = innerWidth, height = innerHeight) {
  if (width / height <= 1.25) return Math.max(3, Math.min(8, Math.floor((width - 64) / 78)));
  return width < 1050 ? 6 : 8;
}

function pageFor(id, size) {
  return processionStart(fight.rows,id,size);
}

function showActorPage() {
  offset = pageFor(fight.acting, capacity());
}

// Only this projection is rendered in the second window.
function caption(row) {
  const label = shortName(row);
  const same = fight.rows.filter(other => shortName(other) === label);
  return same.length < 2 ? label : label + " " + (same.findIndex(other=>other.id===row.id)+1);
}

function shortName(row) {
  if (row.short) return row.short;
  if (!row.template) return row.name.split(" ")[0];
  if (row.name.length <= 12) return row.name;
  return row.name.replace(/^(\w).+?\s(\w+)(\s\d+)?$/, "$1. $2$3");
}

function publicRow(row) {
  return {id: row.id, name: row.name, short: caption(row), mark: row.mark, color: row.color};
}

function lanterns(rows, isPublic) {
  return rows.map((row, index) => {
    const acting = row.id === fight.acting;
    const aimed = row.id === fight.target;
    const [angle, glow] = colors[row.color];
    const depth = rows.length > 1 ? Math.sin(Math.PI * index / (rows.length - 1)) : 0.5;
    const status = acting ? "Inspect actor" : aimed ? "Inspect target" : "Select target";
    const title = `${escapeText(row.name)}${row.concentrating ? " · Concentrating" : ""}`;
    const label = isPublic ? row.short : caption(row);
    const tag = isPublic ? "div" : "button";
    return `<${tag} class="float ${acting ? "active" : ""} ${aimed ? "aimed" : ""} ${row.hp === 0 ? "down" : ""} ${row.concentrating ? "focused" : ""}"
      ${isPublic ? "" : `data-action="select" data-caption="${title}"`} data-id="${row.id}" data-crest="${row.mark}" aria-label="${title}${isPublic ? "" : " · " + status + " · Shift+Enter to inspect"}" style="--tint:${angle}deg;--glow:${glow};--depth:${depth.toFixed(2)};--delay:-${row.id * 0.73}s">
      <span class="raft">
        <span class="case">
          <span class="side left"></span><span class="side right"></span>
          <span class="lid"></span>
          <span class="lamp">${icon(row.mark)}</span>
        </span>
      </span>
      <span class="caption">${escapeText(label)}</span>
    </${tag}>`;
  }).join("");
}

function vitals(row, role, isPublic = false) {
  if (!row) return '<span class="overline">Target</span><span class="name">Select a lantern</span>';
  const tag = isPublic ? "div" : "button";
  const name = escapeText(row.name);
  const hp = isPublic ? "" : `<button data-action="hp" data-id="${row.id}" class="hp" aria-label="Adjust ${name} hit points, ${row.hp} of ${row.max}">
    <span class="meter"><i style="width:${row.hp / row.max * 100}%"></i></span>${row.hp} / ${row.max} HP${row.temp ? "<small> +"+row.temp+"</small>" : ""}</button>`;
  return `<${tag} class="inspect" ${isPublic ? "" : `data-action="inspect" data-id="${row.id}" aria-label="Inspect ${name}"`}>
    <span class="overline">${role}</span>
    <span class="name ${row.name.length > 17 ? "long" : ""}">${name}</span>
  </${tag}>${hp}`;
}

// Retain focus and the last projected hit regions when opening a sheet.
const visibleLanterns = new WeakMap();
function showLanterns(container, first, size, isPublic) {
  const {rows, acting, target} = fight;
  const {near, far} = poolOrder(rows, first, size, acting, target);
  const tag = isPublic ? "span" : "button";
  const lights = far.map(({row, index}) => {
    const label = escapeText(`Show ${row.name} · ${index + 1} / ${rows.length}`);
    const command = isPublic ? 'aria-hidden="true"'
      : `data-action="find" tabindex="-1" aria-label="${label}"`;
    return `<${tag} class="waiting ${acting === row.id ? "active" : ""} ${target === row.id ? "aimed" : ""}"
      data-id="${row.id}" ${command} style="--glow:${colors[row.color][1]}"></${tag}>`;
  }).join("");
  const markup = lanterns(isPublic ? near.map(publicRow) : near, isPublic) + lights;
  if (visibleLanterns.get(container) === markup) return;
  container.innerHTML = markup;
  visibleLanterns.set(container, markup);
}

function drawOrder() {
  const size = capacity();
  const length = fight.rows.length;
  offset = length <= size ? 0 : (offset + length) % length;
  showLanterns($("#lanterns"), offset, size, false);
  $("#order").classList.toggle("paged", length > size);
  for (const action of ["previous", "next"]) {
    const button = $('#order [data-action="' + action + '"]');
    button.hidden = length <= size;
    button.disabled = length <= size;
    const start = (offset + (action === "previous" ? -1 : size) + length) % length;
    button.setAttribute("aria-label", "Bring " + fight.rows[start].name + " into view");
  }
  const last = (offset+size-1)%length+1;
  $("#range").textContent = length > size ? `${offset + 1}${last<=offset?"↻":"–"}${last} / ${length}` : "";
  $("#actor").innerHTML = vitals(actor(), "Acting");
  $("#target").innerHTML = vitals(target(), "Target");
  const index = fight.rows.indexOf(actor());
  const next = fight.rows[(index + 1) % length];
  $('[data-action="end"]').setAttribute("aria-label", "End turn · Next up is " + next.name);
  $(".up-next").textContent = length > 1 ? "Next · " + caption(next) : "";
  $("#round strong").textContent = String(fight.round).padStart(2, "0");
  updateTable();
}

function render() {
  $("#tip").hidden = true;
  $("#notice").hidden = true;
  $('[data-action="undo"]').hidden = !undoStack.length;
  $("main").classList.toggle("reading", !scrollPanel.hidden);
  $("#round").setAttribute("aria-expanded", String(!scrollPanel.hidden && pane === "roster"));
  syncOverlay();
  drawSheet();
  drawOrder();
}

function select(id) {
  if (id === fight.acting || id === fight.target) {
    inspect(id);
    return;
  }
  const wasReadingTarget = inspected === fight.target;
  fight.target = id;
  if (wasReadingTarget && pane !== "roster") inspect(id, !scrollPanel.hidden);
  else if (pane === "roster") render();
  else drawOrder();
  $("#result").textContent = "Targeting " + target().name;
  chime("target");
  burst(id);
}

function endTurn() {
  remember("Passed turn to " + fight.rows[(fight.rows.indexOf(actor())+1)%fight.rows.length].name);
  const round = fight.round;
  const previous = fight.acting;
  advance(fight);
  showActorPage();
  inspect(fight.acting, !scrollPanel.hidden);
  if (round !== fight.round) signalPool("round");
  chime(round === fight.round ? "turn" : "round");
  const delay = trace(previous, fight.acting, "gold");
  burst(fight.acting, null, delay);
  $("#result").textContent = `Round ${fight.round}. ${actor().name} acts.`;
}

function updateTable() {
  if (!table || table.closed) return;
  const size = capacity(table.innerWidth, table.innerHeight);
  const first = pageFor(fight.acting, size);
  const doc = table.document;
  showLanterns(doc.getElementById("lanterns"), first, size, true);
  doc.getElementById("actor").innerHTML = vitals(publicRow(actor()), "Acting", true);
  doc.getElementById("target").innerHTML = vitals(target() && publicRow(target()), "Target", true);
  const next = fight.rows[(fight.rows.indexOf(actor()) + 1) % fight.rows.length];
  doc.querySelector(".up-next").textContent = fight.rows.length > 1 ? "Next · " + caption(next) : "";
  doc.querySelector(".round-face strong").textContent = String(fight.round).padStart(2, "0");
}

function openTable() {
  if (table && !table.closed) return table.focus();
  table = window.open("about:blank", "_blank", "popup,width=1280,height=720");
  if (!table) return notify("Allow pop-ups to open the table display.");
  table.opener = null;
  const doc = table.document;
  doc.title = "Wishing Pool · Public table";
  doc.documentElement.lang = "en";
  for (const style of document.querySelectorAll("style,link[rel=stylesheet]")) doc.head.append(style.cloneNode(true));
  doc.body.className = "table";
  doc.body.innerHTML = `<div id="scenery"></div><main>
    <section id="order"><div id="lanterns"></div></section>
    <footer><section class="vitals" id="actor"></section>
      <div id="round">${$("#round").innerHTML}<small class="up-next"></small></div>
      <section class="vitals" id="target"></section></footer></main>`;
  doc.getElementById("scenery").append($("#landscape").cloneNode(), $("#water").cloneNode(), $("#grove").cloneNode());
  table.addEventListener("resize", updateTable);
  table.addEventListener("pagehide", () => table = null, {once: true});
  updateTable();
  startAtmosphere(table);
}

function displayOptions(open) {
  $("#options").hidden = !open;
  $('[data-action="options"]').setAttribute("aria-expanded", String(open));
}

function wallpaper(enabled) {
  displayOptions(false);
  document.body.classList.toggle("wallpaper", enabled);
  $("main").inert = enabled;
  $("#tip").hidden = true;
  if (enabled) $("#notice").hidden = true;
}

async function fullScreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    notify("Full screen is unavailable in this window.");
  }
}

function toggleEntry(button) {
  const index = Number(button.dataset.index);
  expanded = expanded === index ? -1 : index;
  const pages = $(".pages");
  const top = pages.scrollTop;
  pages.innerHTML = abilityList(person(inspected));
  pages.scrollTop = top;
  const control = pages.querySelector('[data-index="' + index + '"]');
  control.focus({preventScroll: true});
  if (expanded !== -1) control.parentElement.scrollIntoView({block: "nearest"});
}

function command(button) {
  const action = button.dataset.action;
  const id = Number(button.closest("[data-id]")?.dataset.id);
  const index = Number(button.dataset.index);
  switch (action) {
    case "close": return closeScroll();
    case "options": return displayOptions($("#options").hidden);
    case "back": return backToInitiative();
    case "reset": return document.dispatchEvent(new Event("reset-camera"));
    case "order":
      if (pane === "roster" && !scrollPanel.hidden) return closeScroll();
      rosterReturn = undefined;
      rosterQuery = "";
      pane = "roster";
      scrollPanel.hidden = false;
      return render();
    case "abilities":
      if (inspected === fight.acting && pane === "abilities" && !scrollPanel.hidden) return closeScroll();
      return inspect(fight.acting);
    case "history": return combatHistory();
    case "condition": {
      const row = person(id), name = conditions5e[index];
      const effects = new Set(row.conditions || []);
      const remove = effects.delete(name);
      if (!remove) effects.add(name);
      return setStatus(row,"conditions",[...effects],name+(remove?" ended":" applied"),'[data-action="condition"][data-index="'+index+'"]');
    }
    case "tally": {
      const row = person(id), key = button.dataset.key;
      const n = row[key]===index ? index-1 : index;
      return setStatus(row,key,n,"Death save "+key+" · "+n,'[data-key="'+key+'"][data-index="'+index+'"]');
    }
    case "status":
    case "abilities-tab":
    case "checks":
      pane = action === "abilities-tab" ? "abilities" : action;
      drawSheet();
      return sheet.querySelector('[data-action="' + action + '"]').focus({preventScroll: true});
    case "select": return select(id);
    case "inspect": {
      const origin = button.classList.contains("roster-name")
        ? {id, top: sheet.querySelector(".pages").scrollTop, page: offset} : undefined;
      if (origin) offset = pageFor(id, capacity());
      inspect(id, true, origin);
      if (origin) $('[data-action="back"]').focus({preventScroll:true});
      return;
    }
    case "aim":
      offset = pageFor(id, capacity());
      select(id);
      return inspect(fight.acting, !compact.matches);
    case "act":
      remember("Acting · " + person(id).name);
      chooseActor(fight, id);
      showActorPage();
      inspect(id);
      chime("turn");
      return burst(id);
    case "find":
      offset = pageFor(id, capacity());
      drawOrder();
      $(`.float[data-id="${id}"]`)?.focus({preventScroll:true});
      return;
    case "next":
    case "previous":
      offset += action === "next" ? 1 : -1;
      return drawOrder();
    case "expand": return toggleEntry(button);
    case "end": return endTurn();
    case "undo": return undo();
    case "audio": return toggleAudio(button);
    case "table": return openTable();
    case "victory": return signalPool("victory");
    case "wallpaper": return wallpaper(true);
    case "fullscreen": return fullScreen();
    case "hp": return adjustHp(person(id));
    case "concentration": {
      const row = person(id);
      remember(row.name + (row.concentrating ? " · End concentration" : " · Start concentration"));
      row.concentrating = !row.concentrating;
      if (!row.concentrating) signalPool("release", id);
      render();
      sheet.querySelector('[data-action="concentration"]').focus();
      return;
    }
    case "slots": return changeSlots(person(inspected), index);
    case "check": return check(button.dataset.roll, Number(button.dataset.bonus));
    case "use": return useAbility(actionsFor(actor())[expanded]);
    case "edit": return editEntry(person(id));
    case "add": return addEntry();
    case "credits": return showCredits();
    case "sample":
      rosterQuery = "";
      remember("sample change");
      signalPool("clear");
      fight = sample(fight.rows.length === 8);
      showActorPage();
      return inspect(fight.acting, !compact.matches);
  }
}

function tooltip(event) {
  const button = event.target.closest('#tools > button,.float,.waiting,#order > button,#round,.slots button,.identity button,.member button,[data-action="end"]');
  const tip = $("#tip");
  tip.hidden = true;
  if (!button || dialog.open || button.matches(".float.active,.float.aimed")) return;
  const label = event.target.closest(".caption") ? "Inspect " + person(Number(button.dataset.id)).name
    : button.dataset.caption || button.getAttribute("aria-label");
  if (!label) return;
  const rect = button.getBoundingClientRect();
  tip.textContent = label;
  tip.hidden = false;
  tip.style.left = Math.max(8, Math.min(innerWidth - tip.offsetWidth - 8, rect.left + (rect.width - tip.offsetWidth) / 2)) + "px";
  tip.style.top = (rect.top > tip.offsetHeight + 14 ? rect.top - tip.offsetHeight - 10 : rect.bottom + 10) + "px";
}

function syncOverlay() {
  for (const section of document.querySelectorAll("#tools, #order, footer")) {
    section.inert = compact.matches && !scrollPanel.hidden;
  }
}

function listen() {
  $("#volume").addEventListener("input", adjustVolume);
  for (const input of document.querySelectorAll("[data-bus]")) {
    input.addEventListener("input", () => mixChannel(input));
  }
  sheet.addEventListener("change", event => {
    if (event.target.id !== "exhaustion") return;
    const n=Number(event.target.value);
    setStatus(person(inspected),"exhaustion",n,"Exhaustion · "+n,"#exhaustion");
  });
  const menuButton = $('[data-action="options"]');
  const dismissOptions = event => {
    if (!event.target.closest("#tools")) displayOptions(false);
  };
  document.addEventListener("pointerdown", dismissOptions);
  document.addEventListener("focusin", dismissOptions);
  document.addEventListener("pointerover", tooltip);
  document.addEventListener("pointerout", () => $("#tip").hidden = true);
  document.addEventListener("focusin", e => {
    if (e.target.matches(":focus-visible")) tooltip(e);
  });
  document.addEventListener("focusout", () => $("#tip").hidden = true);
  document.addEventListener("contextmenu", event => {
    const lantern = event.target.closest("button.float");
    if (!lantern || dialog.open) return;
    event.preventDefault();
    inspect(Number(lantern.dataset.id));
  });
  document.addEventListener("click", event => {
    $("#tip").hidden = true;
    if (document.body.classList.contains("wallpaper")) return wallpaper(false);
    if (compact.matches && event.target === $("main") && !scrollPanel.hidden) return closeScroll();
    if (event.target.closest("#mixer,#graphics")) return;
    const control = event.target.closest("button[data-action]");
    if (control?.closest("#options")) menuButton.focus({preventScroll:true});
    if (control !== menuButton && !event.target.closest("#sound")) displayOptions(false);
    if (control?.matches(".float") && (event.shiftKey || event.target.closest(".caption"))) {
      return inspect(Number(control.dataset.id));
    }
    if (control && !dialog.open) command(control);
  });
  document.addEventListener("fullscreenchange", () => {
    const full = Boolean(document.fullscreenElement);
    const button = $('[data-action="fullscreen"]');
    button.firstElementChild.innerHTML = icon(full ? "shrink" : "expand");
    button.lastElementChild.textContent = full ? "Exit full screen" : "Full screen";
  });
  document.addEventListener("keydown", event => {
    if (dialog.open || event.repeat) return;
    if (document.body.classList.contains("wallpaper")) {
      if (["Escape", "w", " "].includes(event.key)) wallpaper(false);
      return;
    }
    if (event.target.matches("select") && event.key !== "Escape") return;
    if (event.target.id === "find-member") {
      if (event.isComposing) return;
      if (event.key === "Escape") {
        event.preventDefault();
        if (!rosterQuery) return closeScroll();
        event.target.value = rosterQuery = "";
        filterRoster();
      }
      if (event.key === "Enter") {
        event.preventDefault();
        sheet.querySelector(".member:not([hidden]) .roster-name")?.click();
      }
      return;
    }
    if (event.key === "Enter" && event.shiftKey && event.target.matches(".float")) {
      event.preventDefault();
      return inspect(Number(event.target.dataset.id));
    }
    if (event.metaKey || event.ctrlKey) {
      if (event.key === "z") {
        event.preventDefault();
        undo();
      }
      return;
    }
    if (!$("#options").hidden && event.key === "Escape") {
      displayOptions(false);
      return menuButton.focus({preventScroll:true});
    }
    if (event.key === "Escape") {
      if (event.target.closest("#sound")) return event.target.blur();
      if (rosterReturn && !scrollPanel.hidden) return backToInitiative();
      return closeScroll();
    }
    if (event.target.matches('input[type="range"]') && event.key.startsWith("Arrow")) return;
    if (event.key === "w") wallpaper(true);
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "h") return combatHistory();
    if (event.key === "s") {
      if (scrollPanel.hidden || pane === "roster") inspect(fight.acting);
      return $('[data-action="status"]').click();
    }
    if (event.key === "a") $('[data-action="abilities"]').click();
    if (event.key === "m") $('[data-action="audio"]').click();
    if (event.key === "i") $("#round").click();
    if (event.key === "ArrowRight") $('#order [data-action="next"]:not([hidden])')?.click();
    if (event.key === "ArrowLeft") $('#order [data-action="previous"]:not([hidden])')?.click();
  });
  window.addEventListener("resize", () => {
    showActorPage();
    syncOverlay();
    drawOrder();
  });
}

// Store only these presentation preferences. Local HTML or private browser
// sessions can disable storage, so no encounter operation depends on it.
function preferences(){
  const key="wishing-pool.presentation.1";
  const fields=[...document.querySelectorAll("#graphics select,#mixer input,#volume")];
  try {
    const saved=JSON.parse(localStorage.getItem(key)||"{}");
    for(const field of fields){
      const value=saved[field.id];
      if(typeof value!=="string")continue;
      if(field.options&&![...field.options].some(o=>o.value===value))continue;
      field.value=value;
      if(field.id==="volume")showLevel(field.valueAsNumber);
      else if(field.dataset.bus)mixChannel(field);
    }
  } catch {}
  function save(){
    try {localStorage.setItem(key,JSON.stringify(Object.fromEntries(fields.map(f=>[f.id,f.value]))))}
    catch {}
  }
  for(const field of fields)field.addEventListener("change",save);
}

async function start() {
  const embedded = $("#data");
  if (embedded) {
    const data = JSON.parse(embedded.textContent);
    for (const entry of data.monsters) library.set(entry.name, entry.stats);
    credits = data.credits;
  } else {
    const base = "../../content/monster-packs/";
    const pack = await fetch(base + "srd-5.1-monsters.json").then(res => res.json());
    for (const entry of pack.monsters) library.set(entry.name, entry.stats);
    credits = await Promise.all([base + "SRD-5.1-NOTICES.txt", "art/OFL.txt", "../../LICENSE"].map(file => fetch(file).then(res => res.text())));
  }
  for (const node of document.querySelectorAll("[data-icon]")) node.innerHTML = icon(node.dataset.icon);
  $(".round-flower").innerHTML = rosette(12, 30);
  fight = sample();
  showActorPage();
  inspect(fight.acting, false);
  preferences();
  listen();
  startAtmosphere();
}

start().catch(error => {
  console.error(error);
  notify("Unable to open the encounter. Use the built Wishing Pool HTML file.");
});

"use strict";

// A renderer gets one read-only projection and a port for requests. The numeric
// tokens are local to the water simulation. Room row IDs stay opaque throughout.
const $ = selector => document.querySelector(selector);
const table = null; // The private dashboard never opens a public copy.
const tokens = new Map();
const compact = matchMedia("(max-aspect-ratio: 5/4)");
const escapeText = value => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const sheet = $("#sheet");
const scrollPanel = $("#scroll");
const back = $('[data-action="back"]');
const end = $('[data-action="end"]');
const menu = $('[data-action="options"]');
let port, serial, view, target, inspected, page = 0, rosterTop = 0;
let pending, noticeTimer, lastTurn = -Infinity, lastLanterns, lastSheet;
const rowFor = id => view.rows.find(row => row.id === id);
const byToken = node => view.rows.find(row => row.token === Number(node.dataset.id));
const size = () => compact.matches ? Math.max(3, Math.min(8, Math.floor((innerWidth - 64) / 78))) : innerWidth < 1050 ? 6 : 8;

function notify(message) {
  $("#notice").textContent = message;
  $("#notice").hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => $("#notice").hidden = true, 4000);
}

function decorate(rows) {
  const palette = Object.keys(colors);
  const marks = ["compass", "shield", "sun", "moon", "leaf", "crown", "eye", "star", "lotus", "fire", "wind"];
  const names = new Map();
  for (const row of rows) {
    if (!tokens.has(row.id)) tokens.set(row.id, tokens.size + 1);
    row.token = tokens.get(row.id);
    let seed = 0;
    for (const c of row.id) seed = (Math.imul(seed, 31) + c.codePointAt(0)) >>> 0;
    row.mark = row.kind === "Lair" ? "tower" : marks[seed % marks.length];
    [row.angle, row.glow] = colors[palette[seed % palette.length]];
    row.short = row.name.length <= 13 ? row.name : row.name.slice(0, 11).trim() + "…";
    if (!names.has(row.short)) names.set(row.short, []);
    names.get(row.short).push(row);
  }
  for (const group of names.values()) {
    if (group.length > 1) group.forEach((row, i) => {
      row.short += " " + (i + 1);
      row.name += " · " + (i + 1);
    });
  }
}

function lantern(row, index, count) {
  const acting = row.id === view.acting, aimed = row.id === target;
  const title = escapeText(row.name) + (acting || aimed ? " · Inspect" : " · Select target · Shift+Enter to inspect");
  const depth = count === 1 ? .5 : Math.sin(Math.PI * index / (count - 1));
  return `<button class="float ${acting ? "active" : ""} ${aimed ? "aimed" : ""} ${row.skipped ? "down" : ""} ${row.concentration ? "focused" : ""}"
    data-action="select" data-id="${row.token}" data-crest="${row.mark}" aria-label="${title}"
    style="--tint:${row.angle}deg;--glow:${row.glow};--depth:${depth};--delay:-${row.token * .73}s">
    <span class="raft"><span class="case"><span class="side left"></span><span class="side right"></span>
    <span class="lid"></span><span class="lamp">${icon(row.mark)}</span></span></span>
    <span class="caption">${escapeText(row.short)}</span></button>`;
}

function hp(row) {
  if (row.hp == null) return "";
  const meter = row.max > 0 ? `<span class="meter"><i style="width:${Math.min(100, 100 * row.hp / row.max)}%"></i></span>` : "";
  return `<span class="hp">${meter}${row.hp}${row.max == null ? "" : " / " + row.max} HP${row.temp ? " +" + row.temp : ""}</span>`;
}

function vitals(row, label, hint) {
  const title = `<span class="overline">${label}</span>`;
  if (!row) return title + `<span class="name long">${hint}</span>`;
  return `<button class="inspect" data-action="inspect" data-id="${row.token}">${title}
    <span class="name ${row.name.length > 17 ? "long" : ""}">${escapeText(row.name)}</span>${hp(row)}</button>`;
}

function drawOrder() {
  const count = view.rows.length, capacity = size();
  page = count <= capacity ? 0 : (page + count) % count;
  const {near, far} = poolOrder(view.rows, page, capacity, view.acting, target);
  const lights = near.map((row, i) => lantern(row, i, near.length)).join("") + far.map(({row}) =>
    `<button class="waiting ${row.id === view.acting ? "active" : ""} ${row.id === target ? "aimed" : ""}"
      data-id="${row.token}" data-action="find" tabindex="-1" aria-label="Show ${escapeText(row.name)}" style="--glow:${row.glow}"></button>`).join("");
  if (lastLanterns !== lights) {
    const focus = document.activeElement.closest("#lanterns button")?.dataset.id;
    $("#lanterns").innerHTML = lastLanterns = lights;
    if (focus) $('#lanterns .float[data-id="' + focus + '"]')?.focus();
  }
  $("#order").classList.toggle("paged", count > capacity);
  for (const button of document.querySelectorAll("#order > button")) button.hidden = count <= capacity;
  $("#range").textContent = count > capacity ? (page + 1) + " – " + ((page + capacity - 1) % count + 1) + " / " + count : "";
  const active = vitals(rowFor(view.acting), "Acting", view.phase === "after" ? "Fight ended" : "Awaiting start");
  const aimed = vitals(rowFor(target), "Target", count ? "Select a lantern" : "No combatants");
  if ($("#actor").innerHTML !== active) $("#actor").innerHTML = active;
  if ($("#target").innerHTML !== aimed) $("#target").innerHTML = aimed;
  $("#round strong").textContent = view.phase === "fight" ? String(view.round).padStart(2, "0") : "–";
  const next = rowFor(view.next);
  const player = view.role === "player";
  const nextLabel = player ? view.canEnd ? "End turn" : "Waiting" : view.phase === "fight" ? "Next turn" : "Dashboard";
  const nextTurn = icon("arrow") + nextLabel
    + (next ? `<small class="up-next">Next · ${escapeText(next.short)}</small>` : "");
  if (end.innerHTML !== nextTurn) end.innerHTML = nextTurn;
  if (next) end.setAttribute("aria-label", nextLabel + ", next " + next.name);
  else end.removeAttribute("aria-label");
  const first = $('[data-action="inspect-actor"]');
  first.disabled = !player && !rowFor(view.acting);
  first.lastElementChild.textContent = player ? "Combat sheet" : "Inspect";
  $("#attention").textContent = player ? "Response needed ›" : "Review in Classic ›";
  $("#attention").hidden = !view.attention;
}

function roster() {
  const entries = view.rows.map(row => `<button class="entry" ${row.id === view.acting ? 'aria-current="step"' : ""} data-action="inspect" data-id="${row.token}">
    <span>${row.score ?? ""}</span>${icon(row.mark)}<span>${escapeText(row.name)}</span>
    <small>${row.id === view.acting ? "Acting" : row.id === view.next ? "Next" : row.skipped ? "Skipped" : row.revealed === false ? "Hidden" : ""}</small></button>`);
  return `<h1>Initiative</h1><div class="pages">${entries.join("") || "<p>Add combatants in Classic to light the pool.</p>"}</div>
    <button class="full" data-action="classic">${view.role === "player" ? "Combat sheet" : "Manage in Classic"} ${icon("arrow")}</button>`;
}

function inspector(row) {
  const enemy = row.kind === "Enemy";
  const meta = [row.kind, row.ac != null && "AC " + row.ac, row.skipped && "Skipped",
    enemy && (row.revealed ? "Revealed" : "Hidden from players")].filter(Boolean);
  return `<div class="pages dossier">
    <div class="emblem">${rosette(12, 26)}${icon(row.mark)}</div>
    <h1>${escapeText(row.name)}</h1>
    <p class="subtitle">${meta.join(" · ")}</p>${hp(row)}
    ${row.shared ? "<p>Sharing this turn · " + escapeText(row.shared) + "</p>" : ""}
    ${row.resources?.length ? `<dl class="resources">${row.resources.map(item =>
      `<dt>${escapeText(item.name)}</dt><dd>${item.remaining} / ${item.capacity}</dd>`).join("")}</dl>` : ""}
    ${row.conditions ? "<p>" + escapeText(row.conditions) + "</p>" : ""}
    ${row.concentration ? "<p>Concentrating · " + escapeText(row.concentration) + "</p>" : ""}
    ${row.kind === "Player" && row.hp == null && row.ac == null ? "<p>No shared vitals</p>" : ""}
    ${enemy && row.hp != null ? `<div id="adjust">
      <label for="amount">HP adjustment after defenses</label>
      <input id="amount" type="number" inputmode="numeric" required min="1" max="100000" placeholder="Amount">
      <button type="button" data-action="adjust" data-edit="damage">Damage</button><button type="button" data-action="adjust" data-edit="heal">Heal</button>
    </div>` : ""}
    <div class="choices">
      <button data-action="target">${icon("focus")}${target === row.id ? "Clear target" : "Set target"}</button>
      ${enemy ? `<button data-action="reveal" data-edit="reveal">${icon("eye")}${row.revealed ? "Hide from players" : "Reveal to players"}</button>` : ""}
    </div></div>
    ${view.role === "player" ? `<button class="full" data-action="sheet">Combat sheet ${icon("arrow")}</button>`
      : `<button class="full" data-action="card">Full card in Classic ${icon("arrow")}</button>`}`;
}

function render() {
  drawOrder();
  const row = rowFor(inspected);
  $("main").classList.toggle("reading", !scrollPanel.hidden);
  $("#round").setAttribute("aria-expanded", String(!scrollPanel.hidden && !row));
  for (const node of document.querySelectorAll("#tools,#order,footer")) node.inert = compact.matches && !scrollPanel.hidden;
  const html = scrollPanel.hidden ? "" : row ? inspector(row) : roster();
  if (html !== lastSheet) {
    const same = row && sheet.dataset.token === String(row.token);
    const amount = same && $("#amount");
    const oldTop = $(".pages")?.scrollTop;
    const focus = document.activeElement === amount;
    sheet.innerHTML = lastSheet = html;
    sheet.dataset.token = row?.token || "";
    if (amount && $("#amount")) {
      $("#amount").value = amount.value;
      if (focus) $("#amount").focus();
    }
    if ($(".pages")) $(".pages").scrollTop = same ? oldTop : row ? 0 : rosterTop;
  }
  end.disabled = Boolean(view.busy || pending || (view.role === "player" && !view.canEnd));
  for (const node of document.querySelectorAll("[data-edit], #amount")) node.disabled = Boolean(view.busy || pending);
}

function inspect(row, fromList = false) {
  if (fromList) rosterTop = $(".pages").scrollTop;
  else rosterTop = 0;
  inspected = row?.id;
  back.hidden = !fromList;
  scrollPanel.hidden = false;
  render();
  $('[data-action="close"]').focus({preventScroll:true});
}

function closeScroll() {
  scrollPanel.hidden = true;
  inspected = null;
  render();
}

function request(action, id, amount) {
  if (pending || view.busy) return;
  if (action === "next") {
    if (performance.now() - lastTurn < 550) return;
    lastTurn = performance.now();
  }
  pending = {action, id};
  port.postMessage({type:"request", serial, action, id, amount});
  render();
}

function options(open) {
  $("#options").hidden = !open;
  menu.setAttribute("aria-expanded", String(open));
}

function wallpaper(enabled) {
  document.body.classList.toggle("wallpaper", enabled);
  $("main").inert = enabled;
  port.postMessage({type:"wallpaper", enabled});
}

function listen(preferences) {
  const fields = [...document.querySelectorAll("#graphics select,#mixer input,#volume")];
  for (const field of fields) {
    const value = preferences?.[field.id];
    if (typeof value === "string" && (!field.options || [...field.options].some(option => option.value === value))) {
      field.value = value;
      if (field.id === "volume") showLevel(field.valueAsNumber);
      if (field.dataset.bus) mixChannel(field);
    }
    field.addEventListener("change", () => {
      port.postMessage({type:"preferences", values:Object.fromEntries(fields.map(f => [f.id, f.value]))});
    });
  }
  $("#volume").oninput = adjustVolume;
  for (const input of document.querySelectorAll("[data-bus]")) input.oninput = () => mixChannel(input);
  function adjust(action) {
    const input = $("#amount");
    if (input.reportValidity()) request(action, inspected, input.valueAsNumber);
  }
  document.oncontextmenu = event => {
    const button = event.target.closest(".float");
    if (!button) return;
    event.preventDefault();
    inspect(byToken(button));
  };
  document.onclick = event => {
    if ($("main").inert) return wallpaper(false);
    if (event.target.closest("#mixer,#graphics,#sound label")) return;
    const button = event.target.closest("button[data-action]");
    if (button !== menu) options(false);
    if (!button) {
      if (compact.matches && !scrollPanel.hidden && event.target === $("main")) closeScroll();
      return;
    }
    const row = byToken(button);
    const prior = target;
    switch (button.dataset.action) {
      case "options": return options($("#options").hidden);
      case "audio": return toggleAudio(button);
      case "wallpaper": return wallpaper(true);
      case "reset": return document.dispatchEvent(new Event("reset-camera"));
      case "classic": return request("classic");
      case "sheet": return request("sheet");
      case "card": return request("card", inspected);
      case "end": return view.phase === "fight" ? request("next", view.acting) : request("classic");
      case "order": return !scrollPanel.hidden && !inspected ? closeScroll() : inspect();
      case "back": {
        const token = rowFor(inspected)?.token;
        inspected = null;
        back.hidden = true;
        render();
        $('.entry[data-id="' + token + '"]')?.focus({preventScroll:true});
        return;
      }
      case "close": return closeScroll();
      case "inspect-actor": return view.role === "player" ? request("sheet") : inspect(rowFor(view.acting));
      case "inspect": return inspect(row, button.classList.contains("entry"));
      case "adjust": return adjust(button.dataset.edit);
      case "reveal": return request("reveal", inspected);
      case "target": target = target === inspected ? null : inspected; break;
      case "select":
        if (event.shiftKey || event.target.closest(".caption") || row.id === view.acting || row.id === target) return inspect(row);
        target = row.id;
        chime("target");
        break;
      case "find": page = processionStart(view.rows, row.id, size()); break;
      case "previous": page--; break;
      case "next": page++; break;
    }
    if (target !== prior) port.postMessage({type:"target", encounter:view.encounter, id:target});
    render();
  };
  document.onkeydown = event => {
    if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
    const key = event.key.toLowerCase();
    if (key === "escape") {
      if ($("main").inert) wallpaper(false);
      else if (!$("#options").hidden) options(false);
      else if (!scrollPanel.hidden) closeScroll();
      else return;
      event.preventDefault();
      return;
    }
    if (key === "enter" && event.target.id === "amount") return adjust("damage");
    if (event.target.closest("input,select,textarea")) return;
    if (key === "w") { options(false); wallpaper(!$("main").inert); }
    else if (!$("main").inert && key === "i") inspect();
    else if (!$("main").inert && key === "m") toggleAudio($('[data-action="audio"]'));
  };
}

function receive(event) {
  const data = event.data;
  if (data.type === "reply") {
    if (data.error) notify(data.error);
    else $("#notice").hidden = true;
    if (!data.error && pending?.id === inspected && ["damage","heal"].includes(pending.action) && $("#amount")) $("#amount").value = "";
    pending = null;
    render();
    return;
  }
  if (data.type !== "view") return;
  const old = view;
  view = data.view;
  serial = data.serial;
  const fresh = !old || old.encounter !== view.encounter;
  if (fresh) {
    target = data.target;
    inspected = null;
    tokens.clear();
    scrollPanel.hidden = true;
  }
  decorate(view.rows);
  if (!rowFor(target)) target = null;
  if (inspected && !rowFor(inspected)) {
    inspected = null;
    back.hidden = true;
  }
  if (fresh || old.acting !== view.acting) page = processionStart(view.rows, view.acting, size());
  render();
  if (!old) {
    startAtmosphere();
    if (!document.body.classList.contains("moonlit")) $('[data-action="reset"]').hidden = true;
  }
  if (fresh || old.acting !== view.acting || old.round !== view.round) {
    $("#result").textContent = view.acting ? "Round " + view.round + ". Acting " + rowFor(view.acting)?.name
      + (view.next ? ". Next " + rowFor(view.next)?.name : "") : "Encounter inactive";
  }
  if (fresh || old.phase !== "fight" || view.phase !== "fight" || view.revision !== old.revision + 1) return;
  if (view.round !== old.round) signalPool("round");
  if (old.acting !== view.acting && rowFor(old.acting) && rowFor(view.acting)) {
    trace(rowFor(old.acting).token, rowFor(view.acting).token, "gold");
    chime("turn");
  }
  for (const row of view.rows) {
    const before = old.rows.find(item => item.id === row.id)?.hp;
    if (row.kind === "Enemy" && before != null && row.hp != null && before !== row.hp) signalPool(hpCue(before, row.hp), row.token);
  }
}

window.addEventListener("message", event => {
  if (port || event.source !== parent || event.data?.type !== "connect" || !event.ports.length) return;
  port = event.ports[0];
  port.onmessage = receive;
  for (const node of document.querySelectorAll("[data-icon]")) node.innerHTML = icon(node.dataset.icon);
  $(".round-flower").innerHTML = rosette(12, 30);
  $("#tools").insertAdjacentHTML("beforebegin", '<button hidden id="attention" data-action="classic">Review in Classic ›</button>');
  listen(event.data.preferences);
  port.postMessage({type:"ready"});
});
window.addEventListener("resize", () => {
  if (!view) return;
  page = processionStart(view.rows, view.acting, size());
  render();
});
window.addEventListener("pagehide", () => { audio?.close(); port?.close(); }, {once:true});

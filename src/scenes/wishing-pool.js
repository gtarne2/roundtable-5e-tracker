"use strict";

// A renderer gets one read-only projection and a port for requests. The numeric
// tokens are local to the water simulation. Room row IDs stay opaque throughout.
const $ = selector => document.querySelector(selector);
const table = null; // The private dashboard never opens a public copy.
const tokens = new Map();
let query = "", opener;
const canInspect = row => sceneCanInspect(view, row);
const normalize = value => value.toLocaleLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"");
const compact = matchMedia("(max-aspect-ratio: 5/4)");
const escapeText = value => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const sheet = $("#sheet");
const scrollPanel = $("#scroll");
const back = $('[data-action="back"]');
const end = $('[data-action="end"]');
const menu = $('[data-action="options"]');
const skywell = document.body.classList.contains("skywell");
// R141: Skywell adds its own table (src/scenes/skywell.js) on top of these controls.
const sky = skywell ? skywellTable : null;
// Where a rules word explains itself (R163): the paper under a lantern, on its plaque and in a note.
document.documentElement.dataset.ruleWords = "#lanterns .ails, #plaque .ailing, #plaque .aside, #note .run > p, .dossier > p";
const living = () => Boolean(sky?.living());
let view, inspected, page = 0, rosterTop = 0;
let noticeTimer, lastLanterns, lastSheet, staleAim = false, soundOn = false;
const rowFor = id => view.rows.find(row => row.id === id);
const byToken = node => view.rows.find(row => row.token === Number(node.dataset.id));
// Skywell puts whoever is acting at the head of the line. Wishing Pool keeps the last actor in view.
const lineStart = id => skywell ? Math.max(0, view.rows.findIndex(row => row.id === id)) : processionStart(view.rows, id, size());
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
  const captions = new Map();
  for (const row of rows) {
    if (!tokens.has(row.id)) tokens.set(row.id, tokens.size + 1);
    row.token = tokens.get(row.id);
    let seed = 0;
    for (const c of row.id) seed = (Math.imul(seed, 31) + c.codePointAt(0)) >>> 0;
    row.mark = row.kind === "Lair" ? "tower" : marks[seed % marks.length];
    [row.angle, row.glow] = colors[palette[seed % palette.length]];
    // Shorten only the water caption. Keep the identifying suffix in view.
    const short = row.name.replace(/ · (\d+)$/, " $1");
    const chars = Array.from(short);
    const tail = Math.min(6,short.match(/\s\d+$/)?.[0].length || 4);
    row.short = chars.length <= 13 ? short : chars.slice(0,12-tail).join("").trimEnd()+"…"+chars.slice(-tail).join("");
    if (!captions.has(row.short)) captions.set(row.short,[]);
    captions.get(row.short).push(row);
  }
  for (const group of captions.values()) if (group.length > 1) {
    for (const row of group) if (!row.masked) row.short = Array.from(row.short).slice(0,8).join("")+"… #"+row.token;
  }
}

// A target belongs to the turn it was chosen in. A player may still pick theirs while they wait.
function clearAim() {
  staleAim = scene.target != null && !scene.setTarget(null);
}

function lantern(row, index, count) {
  const acting = row.id === view.acting, aimed = row.id === scene.target;
  const intent = sceneRowAction(view, row, scene.target);
  const hint = living() ? sky.hint(row, aimed) : intent === "inspect" ? (acting ? "Acting · Inspect" : "Target · Inspect")
    : intent === "clear" ? "Clear target" : intent === "target" ? "Set target" : "";
  const title = escapeText(row.name) + (hint ? " · " + hint : "");
  const depth = count === 1 ? .5 : Math.sin(Math.PI * index / (count - 1));
  // The rest of a group that shares the turn (R242).
  const together = Boolean(sky && row.acts);
  return `<button class="float ${acting ? "active" : ""} ${together ? "together" : ""} ${aimed ? "aimed" : ""} ${(sky ? sky.fallen(row) : row.skipped) ? "down" : ""} ${row.concentration ? "focused" : ""}"
    data-action="select" ${row.masked ? "disabled" : ""} data-id="${row.token}" data-crest="${row.mark}" ${sky ? sky.attributes(row) : ""} aria-label="${title}"
    style="--tint:${row.angle}deg;--glow:${row.glow};--depth:${depth};--delay:-${row.token * .73}s">
    <span class="raft"><span class="case"><span class="side left"></span><span class="side right"></span>
    <span class="lid"></span><span class="lamp">${icon(row.mark)}</span></span></span>
    <span class="caption">${turnMark(acting || together, aimed)}${escapeText(row.short)}</span>${sky ? sky.tag(row) : ""}</button>`;
}

function hp(row) {
  if (row.hp == null) return "";
  const meter = row.max > 0 ? `<span class="meter"><i style="width:${Math.min(100, 100 * row.hp / row.max)}%"></i></span>` : "";
  return `<span class="hp">${meter}${row.hp}${row.max == null ? "" : " / " + row.max} HP${row.temp ? " +" + row.temp : ""}</span>`;
}

function vitals(row, label, hint) {
  const title = turnHeading(label);
  if (!row) return title + `<span class="name long">${hint}</span>`;
  const name = `<span class="name ${row.name.length > 17 ? "long" : ""}">${escapeText(row.name)}</span>`;
  if (row.masked) return title + name;
  const action = canInspect(row) ? "Inspect" : row.id === scene.target ? "Clear target" : "Select target";
  return `<button class="inspect" data-action="inspect" data-id="${row.token}" aria-label="${label} · ${escapeText(row.name)} · ${action}">${title}
    ${name}${hp(row)}</button>`;
}

function drawOrder() {
  const count = view.rows.length, capacity = size();
  page = count <= capacity ? skywell ? lineStart(view.acting) : 0 : (page + count) % count;
  const {near, far} = poolOrder(view.rows, page, capacity, view.acting, scene.target);
  const lights = near.map((row, i) => lantern(row, i, near.length)).join("") + far.map(({row}) =>
    `<button class="waiting ${row.id === view.acting ? "active" : ""} ${sky && row.acts ? "together" : ""} ${row.id === scene.target ? "aimed" : ""}"
      data-id="${row.token}" data-action="find" tabindex="-1" aria-label="Show ${escapeText(row.name)}" style="--glow:${row.glow}"></button>`).join("");
  if (lastLanterns !== lights) {
    const focus = document.activeElement.closest("#lanterns button")?.dataset.id;
    $("#lanterns").innerHTML = lastLanterns = lights;
    if (focus) $('#lanterns .float[data-id="' + focus + '"]')?.focus();
  }
  $("#order").classList.toggle("paged", count > capacity);
  for (const button of document.querySelectorAll("#order > button")) button.hidden = count <= capacity;
  $("#range").textContent = count > capacity ? (page + capacity > count ? capacity + " of " + count : (page + 1) + " – " + (page + capacity) + " / " + count) : "";
  const active = vitals(rowFor(view.acting), "Acting", view.phase === "after" ? "Fight ended" : "Awaiting start");
  const aimed = vitals(rowFor(scene.target), "Target", count ? "Select a lantern" : "No combatants");
  if ($("#actor").innerHTML !== active) $("#actor").innerHTML = active;
  if ($("#target").innerHTML !== aimed) $("#target").innerHTML = aimed;
  $("#round strong").textContent = view.phase === "fight" ? String(view.round).padStart(2, "0") : "–";
  const next = rowFor(view.next);
  const player = view.role === "player";
  const nextLabel = player ? sceneCanEndTurn(view) ? "End turn" : "Waiting" : view.phase === "fight" ? "Next turn" : "Dashboard";
  const nextTurn = icon("arrow") + nextLabel
    + (next ? `<small class="up-next">Next · ${escapeText(next.short)}</small>` : "");
  if (end.innerHTML !== nextTurn) end.innerHTML = nextTurn;
  end.setAttribute("aria-label", next ? nextLabel + ", next " + next.name : nextLabel);
  if (skywell) $("#round").setAttribute("aria-label", view.phase === "fight" ? "Round " + view.round + " · Turn order" : "Turn order");
  const first = $('[data-action="inspect-actor"]');
  first.disabled = !player && !rowFor(view.acting);
  first.lastElementChild.textContent = player || rowFor(view.acting)?.actions ? "Actions" : "Inspect";
  $("#attention").textContent = player ? "Table updates ›" : "Review table ›";
  $("#attention").hidden = !view.attention;
  sky?.draw();
}

function roster() {
  const entries = view.rows.map(row => `<button class="entry" ${row.id === view.acting ? 'aria-current="step"' : ""} data-action="inspect" ${row.masked ? "disabled" : ""} data-id="${row.token}">
    <span>${row.score ?? ""}</span>${icon(row.mark)}<span>${escapeText(row.name)}</span>
    <small>${living() && row.hp != null ? `<b class="life ${row.hp === 0 ? "out" : ""}">${row.hp}${row.max == null ? "" : "/" + row.max}</b>` : ""}${turnMark(row.id === view.acting || Boolean(sky && row.acts), row.id === scene.target)}
      ${row.id === view.acting || sky && row.acts ? "Acting" : row.id === view.next ? "Next" : living() && sky.fallen(row) ? "Down" : row.skipped ? "Skipped" : row.revealed === false ? "Hidden" : row.id === scene.target ? "Target" : ""}</small></button>`);
  if (living()) return sky.scroll((view.rows.length > size() || query ? '<input id="find-order" type="search" placeholder="Find in order" aria-label="Find in order" autocomplete="off">' : "")
    + '<p id="empty-order" hidden>No matches</p>' + (entries.join("") || "<p>Add combatants in Classic to light the pool.</p>"));
  return `<div class="roster-head"><h1>Turn order</h1><button data-action="history">${view.role === "player" ? "My activity" : "History"}</button></div>
    ${view.rows.length > size() || query ? '<input id="find-order" type="search" placeholder="Find in order" aria-label="Find in order" autocomplete="off">' : ""}
    <div class="pages"><p id="empty-order" hidden>No matches</p>${entries.join("") || "<p>Add combatants in Classic to light the pool.</p>"}</div>
    <button class="full" data-action="classic">${view.role === "player" ? "Combat sheet" : "Manage in Classic"} ${icon("arrow")}</button>`;
}

function filterOrder() {
  const terms = normalize(query).trim().split(/\s+/);
  let found = false;
  for (const button of sheet.querySelectorAll(".entry")) {
    const row = byToken(button);
    const words = normalize([row.name, row.kind, row.conditions, row.score, button.textContent].join(" "));
    button.hidden = !terms.every(term => words.includes(term));
    found ||= !button.hidden;
  }
  if ($("#empty-order")) $("#empty-order").hidden = found || !view.rows.length;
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
    ${row.budget ? '<p class="budget">'+row.budget.map((ready,i)=>'<span class="'+(ready?"ready":"used")+'">'+["Action","Bonus","Reaction"][i]+(ready?" ready":" used")+'</span>').join(" · ")+'</p>' : ""}
    <div class="choices">
      ${row.actions || row.kind === "You" ? '<button data-action="actions">'+icon("book")+'Actions</button>' : ""}
      <button data-action="target">${icon("focus")}${scene.target === row.id ? "Clear target" : "Set target"}</button>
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
    const focused = document.activeElement;
    const focus = focused === amount;
    const restoring = !row && !sheet.dataset.token;
    const cursor = focused.id === "find-order" ? focused.selectionStart : null;
    sheet.innerHTML = lastSheet = html;
    sheet.dataset.token = row?.token || "";
    if (amount && $("#amount")) {
      $("#amount").value = amount.value;
      if (focus) $("#amount").focus();
    }
    if ($("#find-order")) {
      $("#find-order").value = query;
      filterOrder();
      if (cursor != null) {
        $("#find-order").focus({preventScroll:true});
        $("#find-order").setSelectionRange(cursor,cursor);
      }
    }
    if ($(".pages")) $(".pages").scrollTop = same || restoring ? oldTop || 0 : row ? 0 : rosterTop;
    if (focused.matches(".entry")) $('.entry[data-id="'+focused.dataset.id+'"]')?.focus({preventScroll:true});
    else if (same && focused.dataset.action) sheet.querySelector('[data-action="'+focused.dataset.action+'"]')?.focus({preventScroll:true});
  }
  end.disabled = Boolean(view.busy || scene.pending || (view.role === "player" && !sceneCanEndTurn(view)));
  for (const node of document.querySelectorAll("[data-edit], #amount")) node.disabled = Boolean(view.busy || scene.pending);
}

function inspect(row, fromList = false) {
  if (row?.masked) return;
  if (row && living()) {
    if (!scrollPanel.hidden) closeScroll();
    return canInspect(row) ? sky.openPlaque(row) : chooseTarget(row);
  }
  if (scrollPanel.hidden) opener = document.activeElement;
  if (fromList) rosterTop = $(".pages").scrollTop;
  else { rosterTop = 0; query = ""; }
  if (row && !canInspect(row)) {
    chooseTarget(row);
    if (fromList) closeScroll();
    return;
  }
  inspected = row?.id;
  back.hidden = !fromList;
  scrollPanel.hidden = false;
  render();
  ($("#find-order") || $('[data-action="close"]')).focus({preventScroll:true});
}

function closeScroll() {
  scrollPanel.hidden = true;
  inspected = null;
  query = "";
  render();
  const previous = opener?.isConnected && opener !== document.body ? opener : null;
  (previous || $("#round")).focus({preventScroll:true});
  opener = null;
}

function chooseTarget(row) {
  if (row && !row.masked) scene.setTarget(scene.target === row.id ? null : row.id);
}

function request(action, id, amount, detail) {
  const sent = scene.request(action, id, amount, detail);
  if (sent) render();
  return sent;
}

function options(open) {
  $("#options").hidden = !open;
  menu.setAttribute("aria-expanded", String(open));
}

function wallpaper(enabled) {
  document.body.classList.toggle("wallpaper", enabled);
  $("main").inert = enabled;
  scene.setWallpaper(enabled);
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
      save();
    });
  }
  function save() {
    scene.savePreferences({...Object.fromEntries(fields.map(f => [f.id, f.value])), sound:soundOn ? "on" : "off"});
  }
  const speaker = $('[data-action="audio"]');
  async function sound() {
    await toggleAudio(speaker);
    soundOn = speaker.getAttribute("aria-pressed") === "true";
    save();
  }
  // A browser only starts sound after a tap or a key, so last time's choice waits for the first one.
  if (preferences?.sound === "on") {
    soundOn = true;
    const wake = event => {
      if (event.type === "keydown" && ["Shift", "Control", "Alt", "Meta"].includes(event.key)) return;
      for (const type of ["pointerdown", "keydown"]) document.removeEventListener(type, wake, true);
      if (event.target.closest?.('[data-action="audio"]') || event.key?.toLowerCase() === "m") return;
      if (speaker.getAttribute("aria-pressed") !== "true") toggleAudio(speaker, false);
    };
    for (const type of ["pointerdown", "keydown"]) document.addEventListener(type, wake, true);
  }
  $("#volume").oninput = adjustVolume;
  for (const input of document.querySelectorAll("[data-bus]")) input.oninput = () => mixChannel(input);
  function adjust(action) {
    const input = $("#amount");
    if (input.reportValidity()) request(action, inspected, input.valueAsNumber);
  }
  sheet.oninput = event => {
    if (event.target.id !== "find-order") return;
    query = event.target.value;
    filterOrder();
    $(".pages").scrollTop = 0;
  };
  installPoolHints();
  document.onclick = event => {
    $("#tip").hidden = true;
    if ($("main").inert) return wallpaper(false);
    if (event.target.closest("#mixer,#graphics,#sound label")) return;
    if (sky?.click(event)) return;
    const button = event.target.closest("button[data-action]");
    if (button !== menu) options(false);
    if (!button) {
      if (compact.matches && !scrollPanel.hidden && event.target === $("main")) closeScroll();
      return;
    }
    const row = byToken(button);

    switch (button.dataset.action) {
      case "options": return options($("#options").hidden);
      case "audio": return sound();
      case "wallpaper": return wallpaper(true);
      case "reset": return document.dispatchEvent(new Event("reset-camera"));
      case "classic": return request("classic");
      case "sheet": return request("sheet");
      case "card": return request("card", inspected);
      case "end": if (living()) return sky.bell();
        return view.phase === "fight" ? request("next", view.acting) : request("classic");
      case "order":
        if (living() && scrollPanel.hidden) return sky.openScroll(view.phase !== "fight" && view.tale ? "tale" : "order");
        return !scrollPanel.hidden && !inspected ? closeScroll() : inspect();
      case "back": {
        const token = rowFor(inspected)?.token;
        inspected = null;
        back.hidden = true;
        render();
        $('.entry[data-id="' + token + '"]')?.focus({preventScroll:true});
        return;
      }
      case "close": return closeScroll();
      case "inspect-actor":
        if (living()) return sky.openSlips(view.role === "player" ? undefined : view.acting);
        if (view.role === "player") return request("actions");
        return rowFor(view.acting)?.actions ? request("actions",view.acting) : inspect(rowFor(view.acting));
      case "actions": return request("actions", view.role === "player" ? undefined : inspected);
      case "responses": return request("responses");
      case "history": return request("history");
      case "inspect": return inspect(row, button.classList.contains("entry"));
      case "adjust": return adjust(button.dataset.edit);
      case "reveal": return request("reveal", inspected);
      case "target": return chooseTarget(rowFor(inspected));
      case "select": {
        if (living() && row && canInspect(row)) {
          // One tap aims and opens the plaque. Your own lantern only opens.
          if (view.role === "dm" && row.id !== view.acting && row.id !== scene.target) chooseTarget(row);
          return sky.toggle(row);
        }
        const intent = sceneRowAction(view, row, scene.target);
        if (intent === "inspect") return inspect(row);
        if (!intent) return;
        chooseTarget(row);
        if (intent === "target" && canInspect(row)) hintAfterTarget(event, button);
        return;
      }
      case "find": page = processionStart(view.rows, row.id, size()); break;
      case "previous": page--; break;
      case "next": page++; break;
    }

    render();
  };
  document.onkeydown = event => {
    if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
    const key = event.key.toLowerCase();
    if (sky?.key(event, key)) return event.preventDefault();
    if (key === "escape") {
      if ($("main").inert) wallpaper(false);
      else if (!$("#options").hidden) options(false);
      else if ($("#find-order") && query) {
        $("#find-order").value = query = "";
        filterOrder();
      } else if (!back.hidden && !scrollPanel.hidden) back.click();
      else if (!scrollPanel.hidden) closeScroll();
      else return;
      event.preventDefault();
      return;
    }
    if (key === "enter" && event.target.id === "find-order") {
      event.preventDefault();
      return sheet.querySelector(".entry:not([hidden]):not(:disabled)")?.click();
    }
    if (key === "enter" && event.target.id === "amount") return adjust("damage");
    if (event.target.closest("input,select,textarea")) return;
    if (!document.querySelector("main").inert && scrollPanel.hidden && key === "h") request("history");
    else if (!$("main").inert && scrollPanel.hidden && key === "a") $('[data-action="inspect-actor"]').click();
    else if (!$("main").inert && scrollPanel.hidden && view.rows.length > size() && ["arrowleft","arrowright","home"].includes(key)) {
      event.preventDefault();
      page = key === "home" ? lineStart(view.acting) : page + (key === "arrowleft" ? -1 : 1);
      render();
    }
    else if (key === "w") { options(false); wallpaper(!$("main").inert); }
    else if (!$("main").inert && key === "i") inspect();
    else if (!$("main").inert && key === "m") sound();
  };
}

window.skywellRender = () => render();
const scene = connectCombatScene({
  onConnect(preferences) {
    for (const node of document.querySelectorAll("[data-icon]")) node.innerHTML = icon(node.dataset.icon);
    $(".round-flower").innerHTML = rosette(12, 30);
    $("#tools").insertAdjacentHTML("beforebegin", '<button hidden id="attention" data-action="responses">Review in Classic ›</button>');
    sky?.build();
    listen(preferences);
  },
  onView(next, {previous, fresh}) {
    view = {...next, rows:next.rows.map(row => ({...row}))};
    if (fresh) {
      inspected = null;
      tokens.clear();
      query = "";
      scrollPanel.hidden = true;
    }
    decorate(view.rows);
    sky?.marks(view.rows, fresh);
    if (inspected && !canInspect(rowFor(inspected))) {
      inspected = null;
      back.hidden = true;
    }
    const turnChanged = fresh || previous.acting !== view.acting;
    if (turnChanged) page = lineStart(view.acting);
    if (turnChanged && !fresh && (view.role === "dm" || /^You/.test(previous.rows.find(row => row.id === previous.acting)?.kind))) clearAim();
    sky?.changed({previous, fresh});
    render();
    if (!previous) {
      startAtmosphere();
      document.body.classList.remove("approach");
      if (!document.body.classList.contains("moonlit")) $('[data-action="reset"]').hidden = true;
      else if (skywell) render();
      sky?.hear();
    }
    if (turnChanged || previous.round !== view.round) {
      $("#result").textContent = view.acting ? "Round " + view.round + ". Acting " + rowFor(view.acting)?.name
        + (view.next ? ". Next " + rowFor(view.next)?.name : "") : "Encounter inactive";
    }
  },
  onPause(paused) {
    if (paused && !scrollPanel.hidden) closeScroll();
    if (paused) options(false);
    else if (staleAim) clearAim();
    document.body.toggleAttribute("data-paused", paused);
    document.dispatchEvent(new Event("scene-pause"));
    if (audio && $('[data-action="audio"]').getAttribute("aria-pressed") === "true")
      (paused ? audio.suspend() : audio.resume()).catch(() => notify("Toggle sound to resume audio."));
    if (view) render();
  },
  onReply(error, submitted) {
    if (sky?.reply(error, submitted)) return render();
    if (error) notify(error);
    else $("#notice").hidden = true;
    if (!error && submitted && submitted.id === inspected && ["damage","heal"].includes(submitted.action) && $("#amount"))
      $("#amount").value = "";
    render();
  },
  onTarget(id) {
    if (id != null) chime("target");
    render();
  },
  onCue(cue) {
    if (skywell && (cue.kind === "round" || cue.kind === "turn")) document.dispatchEvent(new Event("strike"));
    if (cue.kind === "round") signalPool("round");
    else if (cue.kind === "turn") {
      trace(rowFor(cue.from).token, rowFor(cue.id).token, "gold");
      chime("turn");
    } else {
      signalPool(cue.kind, rowFor(cue.id).token);
    }
  }
});
window.addEventListener("resize", () => {
  if (!view) return;
  page = lineStart(view.acting);
  render();
});
window.addEventListener("pagehide", () => audio?.close(), {once:true});

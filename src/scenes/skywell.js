"use strict";

// R141: Skywell's own table. Where WebGL draws the pool, the fight is played with
// things that belong there: a cedar plaque beside a lantern, paper slips on the
// maple, notes the fox keeps, and the silk scroll. It uses the same view, letters
// and requests as Potion Archway, and shares the adapter's globals (view, scene,
// icon, escapeText…). Without WebGL the adapter's plain panels stay in charge.
const skywellTable = document.body.classList.contains("skywell") ? (() => {
  const living = () => document.body.classList.contains("moonlit");
  const dm = () => view.role === "dm";
  const html = text => escapeText(text);
  const words = text => String(text || "").split(/[,;\n]/).map(word => word.trim()).filter(Boolean);
  let plaque = null, slips = null, slipPage = 0, slipTab = "abilities", openNote = null, tab = "order";
  let noteError = "", unfolded = new Set(), seen = new Set(), banner, rang = -Infinity, restTimers = [];
  let news = "", used = -Infinity, spoken = false, placing = 0;

  /* ---------- who is who ---------- */
  const mine = row => row.kind === "You" || row.kind === "Your companion";
  function side(row) {
    if (row.masked) return "";
    if (dm()) return row.kind === "Enemy" || row.kind === "Lair" ? "foe" : "friend";
    return mine(row) || row.look || row.owner ? "friend" : "foe";
  }
  const fallen = row => Boolean(row.skipped || row.down || row.hp === 0);
  function fill(row) {
    if (row.hp != null && row.max > 0) return Math.max(0, Math.min(1, row.hp / row.max));
    return row.bloodied ? .45 : 1;
  }
  // The mark comes from the name, so a character keeps it from fight to fight. A taken
  // mark moves on to the next free one. Friends and foes draw from different ends.
  const friendly = ["compass", "shield", "sun", "moon", "leaf", "lotus", "star", "wind"];
  const hostile = ["fang", "ogre", "skull", "eye", "fire", "crown", "wind", "star"];
  const given = new Map();
  function marks(rows, fresh) {
    if (fresh) given.clear();
    const here = new Set(rows.map(row => row.id));
    for (const id of given.keys()) if (!here.has(id)) given.delete(id);
    const taken = new Set(given.values());
    const base = row => (row.look || row.name).toLocaleLowerCase();
    // Whatever players can't see yet picks last, so the DM's marks match theirs.
    const unseen = row => row.masked || row.revealed === false ? 1 : 0;
    const wait = rows.filter(row => !given.has(row.id)).sort((a, b) => unseen(a) - unseen(b) ||
      (side(a) === "friend" ? 0 : 1) - (side(b) === "friend" ? 0 : 1) || base(a).localeCompare(base(b)) || (a.id < b.id ? -1 : 1));
    for (const row of wait) {
      if (row.kind === "Lair") { given.set(row.id, "tower"); continue; }
      const own = side(row) === "friend" ? friendly : hostile;
      const list = [...own, ...(own === friendly ? hostile : friendly).filter(mark => !own.includes(mark))];
      let seed = 7;
      for (const c of base(row)) seed = (Math.imul(seed, 31) + c.codePointAt(0)) >>> 0;
      const first = seed % own.length;
      const order = [...own.slice(first), ...own.slice(0, first), ...list.slice(own.length)];
      const mark = order.find(item => !taken.has(item)) || order[0];
      taken.add(mark);
      given.set(row.id, mark);
    }
    for (const row of rows) row.mark = given.get(row.id);
  }
  function attributes(row) {
    const conditions = words(row.conditions);
    return `data-side="${side(row)}" data-fill="${fill(row).toFixed(3)}" data-charms="${Math.min(4, conditions.length)}"`
      + (row.kind === "You" ? ' data-own=""' : "") + (dm() && row.revealed === false ? ' data-veiled=""' : "")
      + (row.id === view.next ? ' data-next=""' : "");
  }
  // The label under each lantern: health for those who may see it, then conditions.
  function tag(row) {
    const parts = [];
    if (row.kind === "You") parts.push('<b class="you">You</b>');
    if (row.hp != null) parts.push(`<span class="life ${row.hp === 0 ? "out" : ""}">${row.hp}${row.max == null ? "" : "/" + row.max}${row.temp ? ` <i>+${row.temp}</i>` : ""}</span>`);
    else if (fallen(row)) parts.push('<span class="life out">Down</span>');
    else if (row.bloodied) parts.push('<span class="blood">Bloodied</span>');
    if (dm() && row.revealed === false) parts.push('<span class="unseen">Hidden</span>');
    const conditions = words(row.conditions);
    const line = conditions.length ? `<span class="ails">${html(conditions.slice(0, 2).join(", "))}${conditions.length > 2 ? " +" + (conditions.length - 2) : ""}</span>` : "";
    return (parts.length ? `<span class="tag">${parts.join("")}</span>` : "") + line;
  }
  function hint(row, aimed) {
    if (row.masked) return "";
    if (dm() || mine(row)) return row.id === view.acting || row.acts ? "Acting · Open" : aimed ? "Target · Open" : dm() ? "Target and open" : "Open";
    return aimed ? "Clear target" : "Set target";
  }

  /* ---------- the things on the table ---------- */
  const make = (id, className, label) => {
    const node = document.createElement("section");
    node.id = id;
    node.className = "aloft " + className;
    node.hidden = true;
    node.setAttribute("aria-label", label);
    document.querySelector("main").append(node);
    return node;
  };
  let board, curtain, note, brush, noteSpot, slipSpot;
  function build() {
    board = make("plaque", "cedar", "Combatant");
    curtain = make("slips", "curtain", "Actions");
    note = make("note", "washi", "Note");
    brush = document.createElement("div");
    brush.id = "brush";
    brush.hidden = true;
    brush.setAttribute("aria-hidden", "true");
    document.querySelector("main").append(brush);
    const spot = (id, sky, label) => {
      const button = document.createElement("button");
      button.id = id;
      button.className = "spot";
      button.dataset.sky = sky;
      button.hidden = true;
      button.setAttribute("aria-label", label);
      document.querySelector("main").append(button);
      return button;
    };
    noteSpot = spot("note-spot", "read", "Read the note");
    slipSpot = spot("slip-spot", "slips", "Actions");
    slipSpot.setAttribute("aria-keyshortcuts", "A");
    // Paper fibres and wood grain are drawn once, so nothing is fetched.
    const texture = (w, h, draw) => {
      const canvas = document.createElement("canvas");
      canvas.width = w; canvas.height = h;
      draw(canvas.getContext("2d"), w, h);
      return "url(" + canvas.toDataURL("image/jpeg", .86) + ")";
    };
    let seed = 91;
    const random = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296;
    document.body.style.setProperty("--washi", texture(420, 420, (c, w, h) => {
      c.fillStyle = "#efe0c0"; c.fillRect(0, 0, w, h);
      for (let i = 0; i < 900; i++) {
        const x = random() * w, y = random() * h, a = random() * 6.3, r = 4 + random() * 24;
        c.strokeStyle = i % 3 ? "rgba(255,250,232,.34)" : "rgba(140,98,58,.13)";
        c.lineWidth = .4 + random();
        c.beginPath(); c.moveTo(x, y);
        c.quadraticCurveTo(x + r * Math.cos(a) + 5, y + r * Math.sin(a) - 5, x + r * 1.7 * Math.cos(a + .4), y + r * 1.7 * Math.sin(a + .4));
        c.stroke();
      }
      for (let i = 0; i < 26; i++) { c.fillStyle = "rgba(206,150,60,.5)"; c.fillRect(random() * w, random() * h, 1 + random() * 3, 1 + random() * 2); }
    }));
    document.body.style.setProperty("--cedar", texture(520, 420, (c, w, h) => {
      const base = c.createLinearGradient(0, 0, w, h);
      base.addColorStop(0, "#5a2c22"); base.addColorStop(.5, "#6e3a2a"); base.addColorStop(1, "#47211d");
      c.fillStyle = base; c.fillRect(0, 0, w, h);
      for (let i = 0; i < 150; i++) {
        const y = i * 2.9 + random() * 3, bend = 9 * Math.sin(i * .21), dark = random() > .5;
        c.strokeStyle = dark ? "rgba(26,8,10,.3)" : "rgba(226,150,92,.13)";
        c.lineWidth = .6 + 1.7 * random();
        c.beginPath(); c.moveTo(0, y);
        c.bezierCurveTo(w * .3, y + bend, w * .6, y - bend, w, y + bend * .5); c.stroke();
      }
    }));
    // The first tag or note on a new browser can stop the picture while Chrome prepares
    // their shadows and blends, so both are painted once, all but unseen, at opening.
    const rehearsal = document.createElement("div");
    rehearsal.inert = true;
    rehearsal.setAttribute("aria-hidden", "true");
    rehearsal.style.cssText = "position:fixed;inset:0;overflow:hidden;opacity:.01;pointer-events:none";
    rehearsal.innerHTML = `<section class="aloft cedar" data-side="foe" data-tie="left"><h1>Tag</h1>
        <p class="health"><strong>10</strong></p><div class="carve"><input value="1"><button class="brand harm">Damage</button><button class="brand mend">Heal</button></div></section>
      <section class="aloft washi"><h1>Note</h1><div class="run"><p>Note</p><div class="stamps"><button class="seal-stamp">Done</button></div></div></section>`;
    document.querySelector("main").append(rehearsal);
    requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => rehearsal.remove(), 600)));
    document.addEventListener("pointerdown", event => {
      if (event.target.closest?.("button,.aloft,#scroll,#tools,input,label")) return;
      if (plaque) closePlaque();
      else if (slips) closeSlips();
    });
    for (const type of ["pointerover", "pointerout", "focusin", "focusout"]) document.addEventListener(type, event => {
      if (event.target.closest?.(".strung")) document.dispatchEvent(new Event("skywell-refresh"));
    });
    document.addEventListener("input", event => {
      const field = event.target.closest?.("#note [data-key]");
      if (field) drafts.set(openNote + "/" + field.dataset.key, field.value);
    });
    document.addEventListener("change", event => {
      const field = event.target.closest?.("#note [data-key]");
      if (field) commit(field.dataset.key);
    });
  }
  // Redraw a panel only when its words change, and keep what is being typed.
  function paint(node, content) {
    if (node.dataset.drawn === "1" && node.drawn === content) return;
    const active = node.contains(document.activeElement) ? document.activeElement : null;
    const held = active && (active.id || active.dataset.key || active.dataset.k);
    const caret = active?.matches("input") && active.type === "text" ? active.selectionStart : null;
    const kept = [...node.querySelectorAll("input[id]")].map(input => [input.id, input.value]);
    const scroll = node.querySelector(".run")?.scrollTop || 0;
    node.innerHTML = node.drawn = content;
    node.dataset.drawn = "1";
    for (const [id, value] of kept) { const input = node.querySelector("#" + id); if (input) input.value = value; }
    if (node.querySelector(".run")) node.querySelector(".run").scrollTop = scroll;
    if (!held) return;
    const again = [...node.querySelectorAll("button,input")].find(item => (item.id || item.dataset.key || item.dataset.k) === held);
    again?.focus({preventScroll:true});
    if (caret != null) again?.setSelectionRange?.(caret, caret);
  }
  const focusIn = node => { if (document.hasFocus()) node.querySelector("[data-first]")?.focus({preventScroll:true}); };

  /* ---------- the cedar tag: one combatant ---------- */
  function drawPlaque() {
    const row = plaque && rowFor(plaque);
    if (!row || row.masked || !canInspect(row)) plaque = null;
    board.hidden = !plaque || !living();
    if (board.hidden) return;
    const enemy = row.kind === "Enemy", wait = view.busy || scene.pending ? "disabled" : "";
    const change = dm() ? enemy && row.hp != null || row.kind === "Player" && !(row.guest && row.hp == null) : row.kind === "You" && row.hp != null;
    const facts = [row.ac != null && "AC " + row.ac,
      enemy && (row.revealed ? "Players see it" : "Hidden from players")].filter(Boolean).join(" · ");
    const lines = [
      ...(row.concentration ? ["Concentrating on " + row.concentration] : []),
      ...(row.shared ? ["Shares this turn with " + row.shared] : []),
      ...(row.budget?.some(ready => !ready) ? [["Action", "Bonus", "Reaction"].filter((name, i) => !row.budget[i]).join(" and ") + " used"] : [])
    ];
    const acts = row.kind === "You" || row.actions && row.rules?.length;
    const cut = (sky, picture, label) => `<button data-sky="${sky}" data-k="${sky}" aria-label="${label}" title="${label}">${icon(picture)}</button>`;
    board.setAttribute("aria-label", row.name);
    board.dataset.side = side(row);
    paint(board, `<button class="shut" data-sky="close-plaque" data-k="shut" aria-label="Put the tag away">${icon("close")}</button>
      <h1>${icon(row.mark)}<span>${html(row.name)}</span></h1>
      ${row.hp == null ? ((row.kind === "Player" && !row.guest) || row.kind === "Companion" ? '<p class="facts">HP not shared</p>' : "")
        : `<p class="health ${row.hp === 0 ? "out" : ""}"><strong>${row.hp}</strong>${row.max == null ? "" : `<span>of ${row.max}</span>`}${row.temp ? `<em>+${row.temp}</em>` : ""}</p>`}
      ${facts ? `<p class="facts">${html(facts)}</p>` : ""}
      ${change ? `<div class="carve"><button data-sky="less" data-k="less" aria-label="One less">−</button>
        <input id="amount" type="text" inputmode="numeric" autocomplete="off" maxlength="6" data-first aria-label="Amount after defenses" placeholder="0">
        <button data-sky="more" data-k="more" aria-label="One more">+</button>
        <button class="brand harm" data-sky="damage" data-k="damage" data-edit="damage" ${wait}>Damage</button>
        <button class="brand mend" data-sky="heal" data-k="heal" data-edit="heal" ${wait}>Heal</button></div>` : ""}
      <div class="cuts">
        ${acts ? cut("slips-of", "book", row.kind === "You" ? "Your actions" : "Its actions") : ""}
        ${cut("aim", "focus", scene.target === row.id ? "Clear target" : "Set target")}
        ${enemy ? `<button data-sky="reveal" data-k="reveal" aria-label="${row.revealed ? "Hide from players" : "Reveal to players"}" title="${row.revealed ? "Hide from players" : "Reveal to players"}" aria-pressed="${Boolean(row.revealed)}" ${wait}>${icon("eye")}</button>` : ""}
        ${cut(dm() ? "card" : "sheet", "arrow", dm() ? "Full card" : "Full sheet")}
      </div>
      ${words(row.conditions).length ? `<p class="ailing">${words(row.conditions).map(word => "<span>" + html(word) + "</span>").join("")}</p>` : ""}
      ${lines.map(line => '<p class="aside">' + html(line) + "</p>").join("")}
      ${row.resources?.length ? `<dl>${row.resources.map(item => `<dt>${html(item.name)}</dt><dd>${item.remaining} / ${item.capacity}</dd>`).join("")}</dl>` : ""}`);
    placePlaque();
  }
  // Tie it beside its lantern, on the side that hides the fewest other lanterns.
  function placePlaque() {
    if (!plaque || board.hidden) return;
    if (compact.matches) { board.style.left = board.style.top = ""; delete board.dataset.tie; return; }
    const lamp = document.querySelector('.float[data-id="' + rowFor(plaque).token + '"]');
    const w = board.offsetWidth, h = board.offsetHeight, rect = lamp?.getBoundingClientRect();
    // A lantern drawn anew finds its place on the water with the next frame.
    if (rect && rect.right < 0) { cancelAnimationFrame(placing); placing = requestAnimationFrame(placePlaque); }
    const at = rect?.right >= 0 ? rect : {left:innerWidth / 2, right:innerWidth / 2, top:innerHeight * .4, height:0};
    const middle = at.top + at.height / 2, top = Math.max(64, Math.min(innerHeight - h - 18, middle - h * .45));
    const others = [...document.querySelectorAll(".float")].filter(node => node !== lamp).map(node => node.getBoundingClientRect());
    const hidden = left => others.reduce((sum, other) => sum
      + Math.max(0, Math.min(left + w, other.right) - Math.max(left, other.left)) * Math.max(0, Math.min(top + h, other.bottom) - Math.max(top, other.top)),
    Math.max(0, 14 - left, left + w - innerWidth + 14) * h * 9);
    const right = at.right + 28, left = at.left - w - 28, after = hidden(right) <= hidden(left);
    board.style.left = Math.max(14, Math.min(innerWidth - w - 14, after ? right : left)) + "px";
    board.style.top = top + "px";
    board.dataset.tie = after ? "left" : "right";
    board.style.setProperty("--tie", Math.max(14, Math.min(h - 14, middle - top)) + "px");
  }
  function openPlaque(row) {
    if (!row || !canInspect(row)) return;
    closeSlips();
    if (plaque !== row.id && board.querySelector("#amount")) board.querySelector("#amount").value = "";
    plaque = row.id;
    render();
    focusIn(board);
  }
  function closePlaque() { plaque = null; if (board) { board.drawn = ""; board.replaceChildren(); } render(); }
  function strike(action) {
    const input = board.querySelector("#amount"), amount = Number(input.value);
    if (!Number.isInteger(amount) || amount < 1 || amount > 100000) {
      notify("Write a whole number first.");
      return input.focus({preventScroll:true});
    }
    if (!scene.request(action, plaque, amount)) return notify("Waiting for the room to confirm the last change.");
    render();
  }

  /* ---------- paper slips: what this creature can do ---------- */
  const slipOwner = () => dm() ? rowFor(slips?.who) : view.rows.find(row => row.kind === "You");
  function slipList(owner = slipOwner()) {
    if (!dm()) return (view.abilities || []).map(item => ({id:item.id, name:item.name, hint:[item.hint, item.cost].filter(Boolean).join(" · "), ok:item.ok}));
    const cost = {action:"Action", bonus:"Bonus", reaction:"Reaction", legendary:"Legendary", manual:"Free"};
    return (owner?.rules || []).map(rule => ({id:rule.id, name:rule.name, ok:rule.ready,
      hint:[cost[rule.cost] || rule.cost, rule.uses && rule.uses[0] + " of " + rule.uses[1] + " left"].filter(Boolean).join(" · ")}));
  }
  const slipsReady = () => dm() ? Boolean(rowFor(view.acting)?.rules?.length) : Boolean(view.abilities?.length || view.checks?.abilities?.length);
  // On a wide screen the slips on the maple are the abilities themselves: paper in the
  // scene with a button over each, one tap to use. A narrow screen, and the reading of
  // checks and saves, open a flat sheet.
  const strung = () => !compact.matches && !(slips && !dm() && slipTab === "checks" && view.checks);
  function drawSlips() {
    if (slips && dm() && !rowFor(slips.who)?.rules?.length) slips = null;
    const hung = strung(), owner = dm() ? rowFor(slips?.who ?? view.acting) : slipOwner();
    const checks = !hung && !dm() && slipTab === "checks" && view.checks;
    // What can be used now hangs first.
    const list = checks ? [] : slipList(owner).map((item, i) => ({...item, i})).sort((a, b) => b.ok - a.ok || a.i - b.i);
    curtain.hidden = !living() || (hung ? !list.length : !slips);
    if (curtain.hidden) return;
    const across = compact.matches ? Math.max(2, Math.floor((innerWidth - 40) / 132)) : Math.max(4, Math.min(10, Math.floor(innerWidth * .74 / 148)));
    const per = hung ? 7 : across * (compact.matches ? Math.max(2, Math.floor((innerHeight - 230) / 150)) : 2);
    const pages = Math.max(1, Math.ceil(list.length / per));
    slipPage = Math.max(0, Math.min(pages - 1, slipPage));
    const aim = rowFor(scene.target);
    const paper = (item, i) => `<button class="slip ${item.ok ? "" : "spent"}" style="--n:${i}" data-sky="use" data-k="use-${html(item.id)}" data-ability="${html(item.id)}" title="${html(item.hint)}" ${item.ok ? "" : "disabled"}>
        <strong>${html(item.name)}</strong><small>${html(item.hint)}</small></button>`;
    const reading = (name, first, second) => `<div class="slip told"><strong>${html(name)}</strong><small>${first}</small>${second ? `<small>${second}</small>` : ""}</div>`;
    const tag = (sky, name, label) => `<button class="slip tag-slip" data-sky="${sky}" data-k="${sky}" data-pages="${pages}" aria-label="${label}"><strong>${name}</strong></button>`;
    const sheets = !dm() && view.checks?.abilities?.length;
    const shown = list.slice(slipPage * per, (slipPage + 1) * per);
    curtain.classList.toggle("strung", hung);
    curtain.style.setProperty("--across", across);
    curtain.setAttribute("aria-label", (owner?.name || "Your") + " actions");
    if (hung) return paint(curtain, shown.map(paper).join("")
      + (pages > 1 ? tag("slip-on", `More ${slipPage + 1}/${pages}`, "More slips") : "")
      + (sheets ? tag("slip-tab", "Checks", "Checks and saves") : ""));
    paint(curtain, `<div class="bough"><h1>${html(dm() ? owner.name : "Your actions")}</h1>
        <p>${aim ? "Aimed at <b>" + html(aim.name) + "</b>" : "No target yet. Tap a lantern to aim."}</p>
        ${sheets ? `<button data-sky="slip-tab" data-k="slip-tab">${checks ? "Abilities" : "Checks &amp; saves"}</button>` : ""}
        ${pages > 1 && !checks ? `<button data-sky="slip-back" data-k="slip-back" ${slipPage ? "" : "disabled"} aria-label="Earlier slips">${icon("left")}</button>
          <span>${slipPage + 1} of ${pages}</span><button data-sky="slip-on" data-k="slip-on" ${slipPage < pages - 1 ? "" : "disabled"} aria-label="More slips">${icon("right")}</button>` : ""}
        <button data-sky="close-slips" data-k="close-slips" data-first aria-label="Let the slips go">${icon("close")}</button></div>
      <div class="hung ${checks ? "told-all" : ""}">${checks
        ? view.checks.abilities.map(item => reading(item.name, "Check " + html(item.check), "Save " + html(item.save))).join("")
          + view.checks.skills.map(item => reading(item.name, html(item.bonus))).join("")
        : shown.map(paper).join("") || '<p class="bare">Nothing hangs here yet.</p>'}</div>`);
  }
  function openSlips(who) {
    if (!living()) return;
    if (dm() && !rowFor(who)?.rules?.length) {
      const row = rowFor(who);
      return row ? openPlaque(row) : notify("Actions hang here on a creature’s turn.");
    }
    plaque = null;
    if (!scrollPanel.hidden) closeScroll();
    if (slips?.who !== who) slipPage = 0;
    // Opening a creature's plaque aims at it. Its own actions want another target.
    if (dm() && scene.target === who) scene.setTarget(null);
    slips = {who};
    slipTab = "abilities";
    render();
    focusIn(curtain);
  }
  function closeSlips() { if (!slips) return; slips = null; render(); }

  /* ---------- notes: the table's real prompts and forms ---------- */
  const letters = () => view.letters || [];
  const letter = id => letters().find(item => item.id === id);
  const drafts = new Map();
  let queue = [], retry = 0, again;
  // One answer goes out at a time, always with the note's latest signature. A form can
  // rearrange after a choice, so a control is found again by its own words.
  function pump() {
    clearTimeout(again);
    while (queue.length) {
      const op = queue[0], data = letter(op.id);
      const item = data && !op.cancel && (data.items.find(i => i.k === op.k && i.t === op.t && i.x === op.x) || data.items.find(i => i.t === op.t && i.x === op.x));
      if (!data || !op.cancel && !item) { queue.shift(); continue; }
      if (scene.pending) return;
      const sent = scene.request("answer", undefined, undefined, op.cancel ? {letter:op.id, sig:data.sig, cancel:true}
        : {letter:op.id, sig:data.sig, key:item.k, value:op.value});
      if (sent) queue[0].sent = true; else again = setTimeout(pump, 160);
      return;
    }
  }
  function write(item, value, cancel = false) {
    noteError = "";
    queue.push({id:openNote, k:item?.k, t:item?.t, x:item?.x, value, cancel});
    pump();
    render();
  }
  function commit(key) {
    const item = letter(openNote)?.items.find(i => i.k === key), id = openNote + "/" + key;
    if (!item || !drafts.has(id)) return;
    const value = drafts.get(id);
    drafts.delete(id);
    if (value !== item.v) write(item, value);
  }
  const commitAll = () => { for (const field of note.querySelectorAll("input[data-key]")) commit(field.dataset.key); };
  function drawNote() {
    const data = openNote && letter(openNote);
    if (openNote && !data) {
      openNote = null;
      noteError = "";
      drafts.clear();
      unfolded.clear();
    }
    note.hidden = !data || !living();
    if (note.hidden) return;
    const form = data.kind === "form";
    let presses = "", content = "";
    const flush = () => { if (presses) content += `<div class="stamps">${presses}</div>`; presses = ""; };
    for (const item of data.items) {
      const off = item.off ? "disabled" : "", key = `data-key="${item.k}"`, name = item.x ? `<span class="ask">${html(item.x)}</span>` : "";
      if (item.t === "press") {
        if (form && /^(cancel|close|×)$/i.test(item.x)) continue;
        presses += `<button class="${item.main ? "seal-stamp" : "inked"}" data-sky="press" ${key} ${off}>${item.x === "×" ? "Let it drift away" : html(item.x)}</button>`;
        continue;
      }
      flush();
      if (item.t === "text") content += `<p>${html(item.x)}</p>`;
      else if (item.t === "pick") {
        const open = item.o.length <= 6 || unfolded.has(item.k);
        const chosen = item.o.find(option => option[0] === item.v);
        content += `<div class="choice" role="group" aria-label="${html(item.x)}">${name}<div>${open
          ? item.o.map(([value, text, dead]) => `<button class="word" data-sky="pick" ${key} data-k="${item.k}=${html(value)}" data-value="${html(value)}" aria-pressed="${value === item.v}" ${dead ? "disabled" : off}>${html(text || "None")}</button>`).join("")
          : `<button class="word" data-sky="unfold" ${key} aria-pressed="true" ${off}>${html(chosen?.[1] || "Choose")}</button><button class="word more" data-sky="unfold" ${key} data-k="more-${item.k}" ${off}>Change</button>`}</div></div>`;
      } else if (item.t === "tick") content += `<button class="tick" data-sky="tick" ${key} role="${item.r ? "radio" : "checkbox"}" aria-checked="${Boolean(item.v)}" ${off}><i></i>${html(item.x)}</button>`;
      else if (item.t === "num") {
        const value = drafts.get(openNote + "/" + item.k) ?? item.v ?? "";
        content += `<div class="count"><div class="line">${name}<span><button data-sky="step" data-by="-1" data-k="less-${item.k}" ${key} ${off} aria-label="One less">−</button><input type="text" inputmode="numeric" autocomplete="off" maxlength="6" ${key} aria-label="${html(item.x || "Number")}" value="${html(value)}" placeholder="0" ${off}><button data-sky="step" data-by="1" data-k="more-${item.k}" ${key} ${off} aria-label="One more">+</button></span></div></div>`;
      } else if (item.t === "write") content += `<div class="count wide"><label>${name}<input type="text" autocomplete="off" ${key} value="${html(drafts.get(openNote + "/" + item.k) ?? item.v ?? "")}" ${off}></label></div>`;
      else if (item.t === "fold") content += `<button class="turn-over" data-sky="press" ${key} aria-expanded="${Boolean(item.v)}">${html(item.x)}</button>`;
    }
    flush();
    note.dataset.kind = data.kind;
    note.setAttribute("aria-label", data.title || "Note");
    paint(note, `<button class="shut" data-sky="fold-note" data-k="shut" data-first aria-label="${form ? "Cancel" : "Give it back to the fox"}">${icon("close")}</button>
      <h1>${html(data.title || "A note for you")}</h1><div class="run">${content}</div>
      ${noteError ? `<p class="blot" role="alert">${html(noteError)}</p>` : ""}`);
    note.classList.toggle("sending", queue.length > 0);
  }
  // Paper unfolds from where it was picked up.
  function pickedFrom(node) {
    const rect = node && !node.hidden && node.getBoundingClientRect();
    note.style.setProperty("--from-x", (rect ? rect.left + rect.width / 2 - innerWidth / 2 : 0) + "px");
    note.style.setProperty("--from-y", (rect ? rect.top + rect.height / 2 - innerHeight / 2 : innerHeight * -.3) + "px");
  }
  function readNote(id) {
    pickedFrom(noteSpot);
    openNote = id;
    noteError = "";
    slips = plaque = null;
    if (!scrollPanel.hidden) closeScroll();
    chime("touch");
    render();
    focusIn(note);
  }
  function foldNote() {
    const data = letter(openNote);
    if (data?.kind === "form") return write(null, null, true);
    commitAll();
    openNote = null;
    render();
  }
  function post() {
    const now = letters(), ids = new Set(now.map(item => item.id));
    for (const id of seen) if (!ids.has(id)) seen.delete(id);
    for (const item of now) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      // A form opened by the reader's own slip comes straight to hand.
      if (item.kind === "form") { pickedFrom(null); openNote = item.id; slips = plaque = null; noteError = ""; requestAnimationFrame(() => focusIn(note)); }
      else if (spoken) chime("spell");
    }
    const waiting = now.filter(item => item.kind !== "form" && item.id !== openNote);
    document.body.dataset.notes = waiting.length;
    noteSpot.hidden = !living() || !waiting.length;
    const label = waiting.length > 1 ? waiting.length + " notes" : waiting[0]?.title || "A note for you";
    noteSpot.dataset.note = waiting[0]?.id || "";
    // The letter in the scene has its title written on it.
    noteSpot.dataset.words = JSON.stringify(waiting.slice(0, 3).map(item => item.title || "For you"));
    if (noteSpot.textContent !== label) noteSpot.innerHTML = "<span>" + html(label) + "</span>";
    noteSpot.setAttribute("aria-label", "Read " + label);
  }

  /* ---------- the silk scroll: order, history, tale ---------- */
  function tale() {
    const data = view.phase !== "fight" && view.tale;
    if (!data) return "";
    const tally = list => list.map(item => item.name + (item.n > 1 ? " ×" + item.n : "")).join(", ");
    const best = data.people.filter(who => who.best).sort((a, b) => b.best.amount - a.best.amount)[0];
    const people = data.people.map(who => {
      const deeds = [who.dealt && "dealt " + who.dealt, who.downs && "felled " + who.downs, who.healed && "healed " + who.healed,
        who.temp && "gave " + who.temp + " temporary HP", who.taken && "took " + who.taken].filter(Boolean);
      return deeds.length || who.spells.length ? `<li><b>${html(who.name)}</b><span>${html(deeds.join(", "))}</span>${who.spells.length ? `<em>${html(tally(who.spells))}</em>` : ""}</li>` : "";
    });
    return `<div class="tale"><p>${data.rounds} ${data.rounds === 1 ? "round" : "rounds"}.${data.defeated.length ? " Defeated: " + html(tally(data.defeated)) + "." : ""}</p>
      ${best ? `<p class="blow">Heaviest blow: ${html(best.name)}, ${best.best.amount}${best.best.what ? " with " + html(best.best.what) : ""}${best.best.to ? " on " + html(best.best.to) : ""}.</p>` : ""}
      <ul>${people.join("")}</ul></div>`;
  }
  function scroll(order) {
    const told = tale();
    if (tab === "tale" && !told) tab = "order";
    const tabs = [["order", "Turn order"], ["history", dm() ? "History" : "My activity"], ...(told ? [["tale", "The tale"]] : [])];
    const head = `<div class="silk-tabs">${tabs.map(([id, name]) => `<button data-sky="tab" data-tab="${id}" data-action="none" aria-pressed="${tab === id}">${name}</button>`).join("")}</div>`;
    const history = (view.history || []).slice().reverse();
    const page = tab === "order" ? order : tab === "tale" ? told
      : history.length ? `<ol class="deeds">${history.map(item => `<li><small>${item.round ? "R" + item.round : "·"}</small>${html(item.label)}</li>`).join("")}</ol>` : "<p>Nothing has happened yet.</p>";
    const rest = view.phase !== "fight" && view.canRest ? `<div class="rests"><button data-sky="rest" data-kind="short">Short rest</button><button data-sky="rest" data-kind="long">Long rest</button></div>` : "";
    return head + `<div class="pages">${page}</div>` + rest;
  }
  function openScroll(which) {
    tab = which;
    if (scrollPanel.hidden) { plaque = slips = null; inspect(); } else render();
  }

  /* ---------- moments ---------- */
  function announce(text, small = "") {
    clearTimeout(banner);
    brush.innerHTML = `<strong>${html(text)}</strong>${small ? `<span>${html(small)}</span>` : ""}`;
    brush.hidden = true;
    void brush.offsetWidth;
    brush.hidden = false;
    banner = setTimeout(() => brush.hidden = true, 3600);
  }
  function ending(previous) {
    const people = view.rows.filter(row => side(row) === "friend" && row.hp != null);
    const lost = people.length > 0 && people.every(row => row.hp === 0);
    const standing = view.rows.some(row => side(row) === "foe" && !row.masked && !fallen(row));
    const won = !lost && !standing && (previous.rows.some(row => side(row) === "foe") || view.tale?.defeated.length > 0);
    announce(won ? "Victory" : "The fight is over");
    chime("round");
    if (won) {
      signalPool("victory");
      document.dispatchEvent(new Event("skywell-lift"));
      document.body.dataset.fox = "up";
      setTimeout(() => { if (document.body.dataset.fox === "up") delete document.body.dataset.fox; }, 12000);
    }
    // The scroll waits until the lanterns are on their way.
    setTimeout(() => {
      if (view.phase !== "fight" && tale() && scrollPanel.hidden && !openNote && !$("main").inert) openScroll("tale");
    }, won && !reduceMotion.matches ? 5200 : 1200);
  }
  function resting(kind) {
    restTimers.forEach(clearTimeout);
    if (!scrollPanel.hidden) closeScroll();
    announce(kind === "long" ? "A long rest" : "A short rest");
    if (reduceMotion.matches) return;
    document.body.dataset.fox = "rest";
    restTimers = [setTimeout(() => document.body.dataset.dawn = kind === "long" ? "1" : ".45", 1500),
      setTimeout(() => document.body.dataset.dawn = "0", kind === "long" ? 9500 : 6000),
      setTimeout(() => delete document.body.dataset.fox, kind === "long" ? 11000 : 7500)];
  }

  /* ---------- wiring ---------- */
  function bell() {
    const acting = rowFor(view.acting);
    if (view.phase === "fight") {
      if (dm() && sceneWon(view)) return request("end");
      if (dm() && acting?.kind === "Player" && !acting.guest) return notify(acting.name + " rings the bell to end their own turn.");
      return request("next", view.acting);
    }
    if (!dm()) return;
    if (!view.rows.some(row => row.kind === "Enemy" && row.hp !== 0)) return request("classic");
    if (view.tale && performance.now() - rang > 8000) {
      rang = performance.now();
      return notify("This fight is over. Ring again to start a new one with everyone here.");
    }
    rang = -Infinity;
    request("start");
  }
  function bellLabel() {
    const next = rowFor(view.next), acting = rowFor(view.acting);
    if (view.phase !== "fight") return dm() ? view.rows.some(row => row.kind === "Enemy" && row.hp !== 0) ? "Ring to start the fight" : "Set up the next fight" : "Waiting for the DM";
    if (dm() && sceneWon(view)) return "Every enemy is down · End the fight";
    const up = next ? "Next: " + next.name : "Next turn";
    return dm() ? acting?.kind === "Player" && !acting.guest ? acting.name + " is up · " + up : up : (sceneCanEndTurn(view) ? "End turn · " : "") + up;
  }
  function render() { window.skywellRender(); }
  function draw() {
    if (!board) return;
    $("#round").dataset.tablet = view.phase === "fight" ? "" : view.tale ? "The tale" : "Gathering";
    end.setAttribute("aria-label", bellLabel());
    if (living()) $("#attention").hidden = true;
    if (view.phase === "fight") document.body.dataset.fight = "1";
    else delete document.body.dataset.fight;
    post();
    drawPlaque();
    drawSlips();
    drawNote();
    // A narrow screen keeps one spot over the small slips, which opens the sheet.
    const ready = living() && slipsReady() && compact.matches;
    document.body.dataset.slips = ready && !slips ? 1 : 0;
    slipSpot.hidden = !ready || Boolean(slips);
    const label = dm() ? "Actions of " + (rowFor(view.acting)?.name || "") : "Your actions";
    if (slipSpot.dataset.label !== label) { slipSpot.innerHTML = "<span>Actions</span>"; slipSpot.dataset.label = label; slipSpot.setAttribute("aria-label", label); }
    // The slips on the maple carry the abilities' own names, what can be used now first.
    slipSpot.dataset.words = JSON.stringify((ready ? slipList(dm() ? rowFor(view.acting) : null) : []).sort((a, b) => b.ok - a.ok).slice(0, 7).map(item => [item.name, item.ok]));
    document.dispatchEvent(new Event("skywell-refresh"));
  }
  function click(event) {
    if (!view || !living()) return false;
    const button = event.target.closest("button[data-sky]");
    if (!button) return Boolean(event.target.closest(".aloft"));
    options(false);
    const item = letter(openNote)?.items.find(i => i.k === button.dataset.key);
    switch (button.dataset.sky) {
      case "slips": openSlips(dm() ? view.acting : undefined); break;
      case "slips-of": openSlips(plaque); break;
      case "close-slips": closeSlips(); break;
      case "slip-back": slipPage--; render(); break;
      case "slip-on": slipPage = button.classList.contains("tag-slip") ? (slipPage + 1) % Number(button.dataset.pages) : slipPage + 1; render(); break;
      case "slip-tab": slips ||= {who:dm() ? view.acting : undefined}; slipTab = slipTab === "checks" ? "abilities" : "checks"; render(); break;
      case "use":
        if (!scene.request("use", dm() ? slips?.who ?? view.acting : undefined, undefined, {ability:button.dataset.ability})) notify("Waiting for the room to confirm the last change.");
        break;
      case "close-plaque": closePlaque(); break;
      case "damage": case "heal": strike(button.dataset.sky); break;
      case "less": case "more": {
        const input = board.querySelector("#amount");
        input.value = Math.max(0, (Number.parseInt(input.value, 10) || 0) + (button.dataset.sky === "more" ? 1 : -1)) || "";
        break;
      }
      case "aim": chooseTarget(rowFor(plaque)); break;
      case "reveal": case "card": request(button.dataset.sky, plaque); break;
      case "sheet": request("sheet"); break;
      case "read": readNote(noteSpot.dataset.note); break;
      case "fold-note": foldNote(); break;
      case "press": if (item) { commitAll(); write(item); } break;
      case "pick": if (item && item.v !== button.dataset.value) { commitAll(); unfolded.delete(item.k); write(item, button.dataset.value); } else if (item) { unfolded.delete(item.k); render(); } break;
      case "unfold": if (item) { unfolded.add(item.k); render(); } break;
      case "tick": if (item) { commitAll(); write(item, item.r ? true : !item.v); } break;
      case "step": {
        if (!item) break;
        const id = openNote + "/" + item.k, now = Number.parseInt(drafts.get(id) ?? item.v, 10) || 0;
        const low = item.min === "" || item.min == null ? 0 : Number(item.min), high = item.max === "" || item.max == null ? Infinity : Number(item.max);
        drafts.set(id, String(Math.max(low, Math.min(high, now + Number(button.dataset.by)))));
        commit(item.k);
        break;
      }
      case "tab": tab = button.dataset.tab; render(); break;
      case "rest": if (!request("rest", undefined, undefined, {kind:button.dataset.kind})) render(); break;
    }
    return true;
  }
  function key(event, name) {
    if (!view || !living() || $("main").inert) return false;
    if (name === "enter" && event.target.id === "amount") { strike("damage"); return true; }
    if (name === "enter" && event.target.closest?.("#note input")) { commit(event.target.dataset.key); return true; }
    if (name === "escape") {
      if (openNote) foldNote(); else if (slips) closeSlips(); else if (plaque) closePlaque(); else return false;
      return true;
    }
    if (event.target.closest("input,select,textarea")) return false;
    if (name === "a") {
      // Hung slips are already out, so the key only puts the keyboard on them.
      if (strung()) curtain.querySelector("button:not(:disabled)")?.focus({preventScroll:true});
      else slips ? closeSlips() : openSlips(dm() ? view.acting : undefined);
      return true;
    }
    if (name === "h") { openScroll("history"); return true; }
    return false;
  }
  // The sheet or dashboard says what a slip did, sometimes a view later than the reply.
  function tell() {
    if (view.news === news) return;
    news = view.news;
    if (news && performance.now() - used < 5000) { used = -Infinity; notify(news); }
  }
  function changed({previous, fresh}) {
    if (fresh) { plaque = slips = openNote = null; queue = []; drafts.clear(); seen.clear(); }
    tell();
    if (!previous || fresh) return;
    const acting = rowFor(view.acting), turned = previous.acting !== view.acting;
    if (turned) {
      slips = null;
      slipPage = 0;
      if (plaque && plaque !== view.acting) plaque = null;
      if (view.phase === "fight" && view.role === "player" && acting && mine(acting)) {
        announce(acting.kind === "You" ? "Your turn" : acting.name + "’s turn", "Your actions hang from the maple");
        chime("round");
      } else if (view.role === "player" && rowFor(view.next)?.kind === "You") announce("You’re next");
    }
    if (previous.phase === "fight" && view.phase !== "fight") ending(previous);
    else if (dm() && sceneWon(view) && !sceneWon(previous)) announce("Every enemy is down", "Ring the bell to end the fight");
    if (previous.phase !== "fight" && view.phase === "fight") {
      tab = "order";
      if (!scrollPanel.hidden) closeScroll();
      if (dm() || !acting || !mine(acting)) announce("Round " + view.round);
    }
    const rest = view.rested;
    if (rest && rest.n !== previous.rested?.n && Date.now() - rest.at < 20000) resting(rest.kind);
  }
  function reply(error, submitted) {
    if (submitted?.action === "answer") {
      const op = queue[0];
      // The form moved under the pen. Read it again and write once more.
      if (error && /changed/i.test(error) && retry++ < 4) { again = setTimeout(pump, 120); return true; }
      retry = 0;
      if (op?.sent) queue.shift();
      if (error) { queue = queue.filter(item => item.id !== op?.id); noteError = error; }
      pump();
      return true;
    }
    if (error) return false;
    if (submitted?.action === "use") {
      if (!letters().some(item => item.kind === "form")) closeSlips();
      $("#notice").hidden = true;
      used = performance.now();
      tell();
      return true;
    }
    if (["damage", "heal"].includes(submitted?.action) && submitted.id === plaque) { const input = board.querySelector("#amount"); if (input) input.value = ""; }
    if (submitted?.action === "rest" && view.role === "dm") resting(submitted.detail.kind);
    return false;
  }
  window.addEventListener("resize", () => { if (view && board) { drawSlips(); placePlaque(); } });
  return {living, side, fallen, marks, attributes, tag, hint, build, draw, click, key, changed, reply, bell, scroll, openScroll,
    openPlaque, closePlaque, openSlips, toggle:row => plaque === row.id ? closePlaque() : openPlaque(row),
    hear:() => spoken = true, resetTab:() => { if (tab !== "tale") tab = "order"; }, get plaque() { return plaque; }};
})() : null;

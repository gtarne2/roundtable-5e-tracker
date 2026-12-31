"use strict";

// Built-in renderers get a private port and a limited view, never a room lease.
// Classic keeps polling and owns all mutations while the dialog is open.
window.roundtableScenes = (() => {
  const registry = /* built-in scenes */[];
  let refreshOption;
  // A target is a suggestion only during the originating sheet click. A later
  // Classic action must never inherit an earlier pool selection.
  const aims = new WeakMap();
  function invoke(control, row) {
    if (row) aims.set(control, row);
    try { control.click(); }
    finally { aims.delete(control); }
  }
  // The end-of-fight recap (fightRecap in src/combat/party.js), cut to what a tale needs.
  function sceneTale(recap) {
    if (!recap) return null;
    const count = list => {
      const tally = new Map();
      for (const item of list) tally.set(item, (tally.get(item) || 0) + 1);
      return [...tally].map(([name, n]) => ({name, n}));
    };
    return {rounds:recap.rounds, defeated:count(recap.defeated || []), people:(recap.people || []).map(who => ({
      name:who.name, dealt:who.dealt, taken:who.taken, healed:who.healed, temp:who.temp, regained:who.regained,
      best:who.best ? {amount:who.best.amount, what:who.best.what || "", to:who.best.to || ""} : null,
      downs:who.downs.length, spells:count(who.spells || [])
    })), key:recap.text};
  }
  function connect({settings, anchor, role, project, dispatch, tools, prompts = [], plain = "", abilities, pages, pools, checks, use, news, recap, history}) {
    const folio = sceneFolio();
    const current = () => registry.find(item => item.id === choice.value);
    // Only a scene that draws letters receives prompts, forms, abilities and monster rules.
    const reads = () => Boolean(port && dialog.open && current()?.letters);
    const letters = sceneLetters({sources:() => prompts, plain, active:reads, changed:() => update()});
    // Share the same disambiguated names across lanterns, private panels and
    // attack notes. Keep assigned numbers through sorting or a creature leaving.
    const labels = new Map();
    let encounter, rows;
    const rowFor = id => rows?.find(row => row.id === id);
    const target = () => selection && rowFor(selection.id);
    function nameRows(view) {
      if (encounter !== view.encounter) labels.clear();
      encounter = view.encounter;
      rows = view.rows;
      const counts = new Map();
      for (const row of rows) if (!row.masked) counts.set(row.name,(counts.get(row.name) || 0)+1);
      for (const row of rows) {
        if (row.masked) continue;
        if (!labels.has(row.name) && counts.get(row.name) > 1) labels.set(row.name,new Map());
        const group = labels.get(row.name);
        if (!group) continue;
        if (!group.has(row.id)) group.set(row.id,group.size+1);
        row.name += " · "+group.get(row.id);
      }
    }
    const key = "roundtable-scene-" + role;
    const group = document.createElement("fieldset");
    group.id = "scene-settings";
    group.className = settings.querySelector("fieldset").className;
    group.innerHTML = '<legend>Combat scene</legend><div><select aria-label="Combat scene"></select><button type="button">Open scene</button></div>';
    (settings.querySelector("[id$=settings-screen] fieldset") || settings.querySelector("fieldset")).before(group);
    const choice = group.querySelector("select");
    choice.add(new Option("Classic", ""));
    for (const scene of registry) choice.add(new Option(scene.name, scene.id));
    try {
      // R174: Potion Archway (original) is gone. Whoever chose it gets Potion Archway, with the
      // settings they left there unless Potion Archway already has its own.
      const gone = key + "-potion-archway-original", kept = localStorage.getItem(gone);
      if (localStorage.getItem(key) === "potion-archway-original") localStorage.setItem(key, "potion-archway");
      if (kept && !localStorage.getItem(key + "-potion-archway")) localStorage.setItem(key + "-potion-archway", kept);
      localStorage.removeItem(gone);
      choice.value = localStorage.getItem(key) || "";
    } catch {}
    if (choice.selectedIndex < 0) choice.selectedIndex = 0;
    const shortcut = document.createElement("button");
    shortcut.type = "button";
    shortcut.id = "scene-open";
    anchor.before(shortcut);
    const dialog = document.createElement("dialog");
    dialog.id = "combat-scene";
    document.body.append(dialog);
    let port, selection, serial = 0, previous, order, orderSerial = 0, pending = false, available = false, timer;
    const send = message => port?.postMessage(message);
    function dispose() {
      letters.release();
      folio.close();
      clearTimeout(timer);
      port?.close();
      port = previous = rows = null;
      labels.clear();
      dialog.close();
      dialog.replaceChildren();
      dialog.removeAttribute("data-wallpaper");
    }
    // Preserve the camera, animal and sound graph across short trips to the sheet.
    // Returning to the default scene, changing rooms or leaving destroys the frame.
    function pause() {
      if (!port) return dispose();
      letters.release();
      folio.close();
      send({type:"pause", paused:true});
      dialog.close();
    }
    function update(enabled = available) {
      available = enabled;
      if (!enabled) selection = null;
      shortcut.hidden = !choice.value;
      if (shortcut.textContent !== choice.selectedOptions[0].text) shortcut.textContent = choice.selectedOptions[0].text;
      shortcut.disabled = group.querySelector("button").disabled = !enabled || !choice.value;
      if (!enabled && dialog.childElementCount) dispose();
      if (!port) return;
      const view = {...project(), role};
      if (reads()) {
        letters.watch();
        view.letters = letters.project();
        view.abilities = abilities?.(refreshOption) || [];
        // The player's ability pages and every resource (R143), read after abilities() has refreshed the rows.
        if (pages) view.pages = pages();
        if (pools) view.pools = pools();
        view.news = news?.() || "";
        if (checks) view.checks = checks();
        // The end-of-fight tale, once the fight is over and while its log stands.
        if (recap && view.phase !== "fight") view.tale = sceneTale(recap());
        // History for the grimoire (R130): the latest entries as plain round and label.
        if (history) view.history = history().slice(-60).map(({round, label}) => ({round:Number.isInteger(round) ? round : null, label:String(label || "")}));
      } else for (const row of view.rows) delete row.rules;
      nameRows(view);
      if (selection && (selection.encounter !== view.encounter || !view.rows.some(row => row.id === selection.id && !row.masked))) selection = null;
      folio.update(view.encounter);
      const signature = JSON.stringify(view);
      if (signature !== previous) {
        previous = signature;
        serial++;
        // A status line, a letter or a history entry is news, not a new order: a tap made just before it still counts.
        const {news, letters, abilities, pages, pools, checks, history, tale, attention, busy, ...board} = view, now = JSON.stringify(board);
        if (now !== order) { order = now; orderSerial = serial; }
        send({type:"view", serial, view, target:selection?.id});
      }
      return view;
    }
    async function receive(event) {
      const data = event.data;
      if (event.target !== port || !data || !dialog.open) return;
      if (data.type === "wallpaper") {
        dialog.toggleAttribute("data-wallpaper", data.enabled === true);
        return;
      }
      if (data.type === "target") {
        const view = project();
        if (view.encounter === data.encounter) {
          selection = view.rows.some(row => row.id === data.id && !row.masked) ? {encounter:view.encounter, id:data.id} : null;
        }
        return;
      }
      if (data.type === "preferences") {
        const prefs = JSON.stringify(data.values);
        if (prefs?.length < 1024) {
          try { localStorage.setItem(key + "-" + choice.value, prefs); } catch {}
        }
        return;
      }
      if (data.type !== "request") return;
      if (pending) return send({type:"reply", error:"Waiting for the room to confirm the previous change."});
      const view = update();
      const reply = port;
      let error;
      const reading = data.action === "answer" || data.action === "use";
      if (!(data.serial >= orderSerial) && !reading) error = "The order changed. Check the new turn and try again.";
      else if (!view || !sceneCanRequest(view, data.action, data.id, data.amount, data.detail)) {
        error = data.action === "answer" ? "That letter changed. Read it again." : "Change declined. Check the dashboard and try again.";
      } else {
        pending = true;
        try {
          const result = data.action === "answer" ? letters.answer(data.detail) || true
            : data.action === "use" ? await use?.(data.id, data.detail.ability, {target, rowFor, refreshOption})
            : ["actions","responses","history"].includes(data.action)
            ? tools?.(data.action, data.id, folio, {target, rowFor, refreshOption})
            : await dispatch(data.action, data.id, data.amount, data.detail);
          if (result === "classic" && reply === port) pause();
          else if (typeof result === "string" && result !== "classic") error = result;
          else if (!result) error = "Change declined. Check the dashboard and try again.";
        } catch {
          error = "No confirmation from the room. Check Classic before retrying.";
        } finally {
          pending = false;
          update();
        }
      }
      if (reply === port) send({type:"reply", error});
    }
    function open() {
      const scene = current();
      if (!scene || !available || dialog.open) return;
      settings.close();
      if (port) {
        dialog.showModal();
        update();
        send({type:"pause", paused:false});
        dialog.querySelector("iframe").focus();
        return;
      }
      const frame = document.createElement("iframe");
      frame.title = scene.name;
      frame.sandbox = "allow-scripts";
      const exit = document.createElement("button");
      exit.type = "button";
      exit.className = "scene-exit";
      exit.textContent = "‹ Classic";
      exit.onclick = pause;
      const loading = document.createElement("div");
      loading.className = "scene-loading";
      loading.textContent = "Opening " + scene.name + "…";
      dialog.setAttribute("aria-label", scene.name);
      dialog.append(loading, exit);
      dialog.showModal();
      timer = setTimeout(() => loading.textContent = "Scene unavailable. Return to Classic to continue.", 20000);
      frame.onload = () => {
        if (!frame.isConnected || port) return;
        const channel = new MessageChannel();
        channel.port1.onmessage = event => {
          if (event.data?.type !== "ready" || !frame.isConnected) return;
          port = channel.port1;
          clearTimeout(timer);
          loading.remove();
          port.onmessage = receive;
          update();
          frame.focus();
        };
        let preferences;
        try { preferences = JSON.parse(localStorage.getItem(key + "-" + scene.id)); } catch {}
        frame.contentWindow.postMessage({type:"connect", preferences}, "*", [channel.port2]);
      };
      const bytes = Uint8Array.from(atob(scene.html), c => c.charCodeAt(0));
      frame.srcdoc = new TextDecoder().decode(bytes);
      dialog.prepend(frame);
    }
    choice.onchange = () => {
      dispose();
      try { localStorage.setItem(key, choice.value); } catch {}
      update();
    };
    dialog.oncancel = event => { event.preventDefault(); pause(); };
    group.querySelector("button").onclick = shortcut.onclick = open;
    update(false);
    // `reading`: a scene that draws letters is up, so a form opened now should aim where it aims.
    return {update, reading:reads, target};
  }
  return {connect, invoke, aimFor:control => aims.get(control), registerOptions(update) { refreshOption = update; },
    // Whether a scene covers the page now, so a cast keeps its letter (R243).
    showing:() => Boolean(document.querySelector("#combat-scene[open]"))};
})();

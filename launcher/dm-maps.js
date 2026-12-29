// R263: the DM's maps. The Maps window switches what Owlbear shows, with the enemies waiting there,
// and the plan page sets those fights up ahead of time. Both read the same library, which belongs to
// this computer and not to a room.

// "6 goblins and an ogre" to monsters from the library. `find(name)` answers a monster or null.
const planWords = (() => {
  const NUMBERS = {a:1, an:1, one:1, two:2, three:3, four:4, five:5, six:6, seven:7, eight:8, nine:9, ten:10, eleven:11, twelve:12, dozen:12, couple:2, pair:2};
  const plain = text => text.toLowerCase().normalize("NFD").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
  const single = text => text.replace(/\b(\w*?)(?:wolves|thieves|elves|dwarves|men|mummies|\w+ies|\w+(?:sh|ch|x|ss)es|\w*[^s\W]s)$/, word =>
    /wolves$|elves$/.test(word) ? word.slice(0, -3) + "f" : /thieves$|dwarves$/.test(word) ? word.slice(0, -3) + "f"
      : /men$/.test(word) ? word.slice(0, -2) + "an" : /ies$/.test(word) ? word.slice(0, -3) + "y" : /(sh|ch|x|ss)es$/.test(word) ? word.slice(0, -2) : word.slice(0, -1));
  // One typing mistake in a short name, two in a long one.
  function apart(a, b) {
    let row = [...Array(b.length + 1).keys()];
    for (let i = 1; i <= a.length; i++) {
      const next = [i];
      for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] !== b[j - 1]));
      row = next;
    }
    return row[b.length];
  }
  function find(text, names) {
    // "zombie" loses its last letter to no one: the name as typed wins over the singular.
    const typed = plain(text), one = single(typed), either = new Set([typed, one, typed.replace(/s$/, "")]);
    if (!one) return null;
    for (const [name, value] of names) if (either.has(name)) return value;
    const within = [...names].filter(([name]) => one.length > 2 && (" " + name + " ").includes(" " + one + " ")).sort((a, b) => a[0].length - b[0].length)[0];
    if (within) return within[1];
    const near = [...names].map(([name, value]) => [apart(one, name), value]).sort((a, b) => a[0] - b[0])[0];
    return near && near[0] <= Math.max(1, Math.floor(one.length / 5)) ? near[1] : null;
  }
  // `names` is a Map from a plain name to a monster. Names with "and" in them are few enough to skip.
  function read(text, names) {
    const got = [], missed = [];
    for (const part of text.split(/[,;&+\n]|\band\b|\bwith\b|\bplus\b/i)) {
      let words = part.trim().replace(/^(?:some|the)\s+/i, "");
      if (!words) continue;
      let count = 1;
      const front = words.match(/^(\d+)\s*x?\s+(.+)$/i), back = words.match(/^(.+?)\s*[x×]\s*(\d+)$/i);
      if (front) [count, words] = [Number(front[1]), front[2]];
      else if (back) [count, words] = [Number(back[2]), back[1]];
      else {
        const list = words.split(/\s+/);
        while (list.length > 1 && Object.hasOwn(NUMBERS, list[0].toLowerCase())) count = Math.max(count, NUMBERS[list.shift().toLowerCase()]);
        words = list.join(" ").replace(/^of\s+/i, "");
      }
      const monster = find(words, names);
      if (monster) got.push({monster, count: Math.min(100, Math.max(1, count))});
      else missed.push(words);
    }
    return {got, missed};
  }
  return {read, plain};
})();

function setupDmMaps({request, change, room, difficultyOf, party, say}) {
  const el = id => document.getElementById(id);
  const make = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (className) node.className = className;
    return node;
  };
  const ask = (action, body = {}) => request("places/" + action, body);
  const dialog = el("dm-maps"), grid = el("dm-maps-grid"), status = el("dm-maps-status"), pause = el("dm-maps-pause");
  const plan = el("dm-plan"), form = el("dm-plan-form"), shell = document.querySelector(".dm-shell");
  let state = {places: []}, planning = false, open = null, timer = null, busy = false, supported = false;

  // What a place holds, in words.
  const crowd = place => place.foes.map(foes => foes.count + " " + nameOf(foes).toLowerCase() + (foes.count > 1 ? "s" : "")).join(", ")
    .replace(/wolfs\b/g, "wolves").replace(/([^aeiou])ys\b/g, "$1ies").replace(/(x|ch|sh|s)s\b/g, "$1es");
  const nameOf = foes => foes.alias || foes.template.monster.name;
  const paused = place => place.paused?.room === room()?.room_id ? room().combat?.save_details.find(saved => saved.name === place.paused.name) : null;
  const summary = place => {
    const waiting = paused(place);
    if (waiting) return "Paused in round " + waiting.round;
    if (place.kind === "map") return place.has_scene ? "Just a map" : "No map yet";
    return (crowd(place) || "No enemies yet") + (place.has_scene ? "" : " · No map yet");
  };
  function picture(place) {
    const box = make("span", null, "dm-maps-picture");
    if (place.map && !/^video/.test(place.map.mime)) {
      const image = make("img");
      image.alt = "";
      image.decoding = "async";
      image.loading = "lazy";
      image.referrerPolicy = "no-referrer";
      image.src = place.map.url;
      image.onerror = () => image.remove();
      box.append(image);
    }
    return box;
  }

  const current = () => state.showing || state.active;
  const foesHere = () => (room()?.combat?.rows || []).filter(row => row.enemy && !row.guest);

  // --- The Maps window ---
  let gridKey;
  function drawGrid() {
    const key = JSON.stringify([state.places, current(), state.order, room()?.combat?.save_details?.length]);
    if (key === gridKey) return;
    gridKey = key;
    grid.replaceChildren(...state.places.map(place => {
      const button = make("button", null, "dm-maps-place");
      button.type = "button";
      const here = place.id === current();
      button.setAttribute("aria-pressed", String(here));
      const words = make("span", null, "dm-maps-words");
      words.append(make("strong", place.name), make("small", summary(place)));
      button.append(picture(place), words);
      if (here) button.append(make("em", "Showing"));
      button.onclick = () => press(place);
      return button;
    }));
    if (!state.places.length) grid.append(make("p", "No maps yet. Press Plan fights to add the maps you have in Owlbear and set up who waits there.", "dm-muted"));
  }
  function press(place) {
    if (busy) return;
    status.textContent = "";
    const board = room()?.combat, here = place.id === current();
    // The map that is already up. Its enemies come back if the field was cleared.
    if (here && (place.kind === "map" || board.running || foesHere().length || !place.foes.length)) { dialog.close(); return; }
    if (board.running && foesHere().some(row => !row.stance && row.enemy.hp !== 0)) {
      const from = state.places.find(other => other.id === current());
      el("dm-maps-pause-text").textContent = "A fight is still going" + (from ? " at " + from.name : "") + ". Pausing it keeps everyone's HP, conditions and turns for when you come back"
        + (from ? "." : ", under Files as Paused fight.");
      el("dm-maps-pause-yes").textContent = "Pause it and show " + place.name;
      el("dm-maps-pause-yes").onclick = () => go(place, true);
      pause.hidden = false;
      el("dm-maps-pause-yes").focus();
      return;
    }
    go(place, false);
  }
  const need = async edit => { if (!await change(edit)) throw new Error(el("dm-initiative-status").textContent || "The fight didn't change. Try again."); };
  async function go(place, pausing) {
    if (busy) return;
    busy = true;
    pause.hidden = true;
    for (const button of grid.querySelectorAll("button")) button.disabled = true;
    try {
      await flush();
      const from = state.places.find(other => other.id === current()), planned = from?.kind === "fight";
      if (room().combat.running) {
        if (pausing) {
          const name = "Paused " + (from ? "at " + from.name : "fight");
          await need({kind: "save", name});
          if (from) await store({...from, paused: {room: room().room_id, name}});
        }
        await need({kind: "end"});
      }
      const waiting = paused(place);
      // A paused fight is back before its map is, so the tokens there find their creatures.
      if (waiting) {
        await need({kind: "load", name: waiting.name});
        await need({kind: "forget", name: waiting.name});
        await store({...place, paused: null});
      }
      // The map goes first otherwise: new enemies may only appear on their own map.
      const order = await ask("show", {id: place.id});
      if (!waiting && place.foes.length && place.kind === "fight") await need({kind: "muster", groups: muster(place)});
      else if (!waiting && planned && foesHere().length) await need({kind: "muster", groups: []});
      dialog.close();
      const what = waiting ? "The fight at " + place.name + " is back where you paused it. Press Start encounter to go on."
        : place.kind === "fight" && place.foes.length ? place.name + ": " + crowd(place) + (dmSettings.get("autoSeat") ? "." : ". Add the players, then start.") : "Showing " + place.name + ".";
      say(what + (order.id && !state.linked ? " The map appears once Owlbear is open." : ""));
      if (order.id) watch(order.id);
    } catch (error) { status.textContent = error.message; }
    finally { busy = false; gridKey = null; await load(); }
  }
  // How it went in Owlbear, for the few seconds that takes.
  async function watch(order) {
    for (let i = 0; i < 20; i++) {
      await new Promise(resolve => setTimeout(resolve, 700));
      await load();
      if (state.order?.id && state.order.id !== order) return;
      if (state.last?.id === order && state.last.text) say(state.last.text);
      if (state.last?.id === order && state.last.state !== "waiting") return;
    }
  }
  const store = async place => {
    const {has_scene, ...record} = place;
    await ask("save", record);
    Object.assign(state.places.find(other => other.id === place.id) || {}, place);
  };

  // --- Starting spots, in squares from the map picture's top left corner ---
  const SIZES = {tiny: .5, large: 2, huge: 3, gargantuan: 4};
  const cells = foes => SIZES[String(foes.template.monster.stats.size || foes.template.monster.stats.details?.sizes?.[0] || "").toLowerCase()] || 1;
  const between = (value, low, high) => Math.min(Math.max(value, low), Math.max(low, high));
  /** The nearest square on the map's own grid, which may start inside the picture. */
  function snap(map, [x, y], size) {
    const one = (value, edge, long) => {
      const start = edge / map.dpi, at = value + start;
      const line = Math.round(size) % 2 || size < 1 ? Math.floor(at) + .5 : Math.round(at);
      return between(line - start, Math.min(size, 1) / 2, long - Math.min(size, 1) / 2);
    };
    return [one(x, map.left, map.columns), one(y, map.top, map.rows)];
  }
  /** Every enemy's spot. Ones the DM hasn't dragged stand together in the middle of the map. */
  function spots(place) {
    const {map} = place;
    if (!map) return place.foes.map(() => []);
    const taken = place.foes.flatMap(foes => foes.spots.flatMap((spot, i) => spot && i < foes.count ? [[spot, cells(foes)]] : []));
    taken.push([partySpot(place), 3]);
    const free = (spot, size) => taken.every(([other, wide]) => Math.max(Math.abs(other[0] - spot[0]), Math.abs(other[1] - spot[1])) >= (wide + size) / 2 - .01);
    return place.foes.map(foes => {
      const size = cells(foes);
      return Array.from({length: foes.count}, (_, i) => {
        if (foes.spots[i]) return foes.spots[i];
        // Rings around the middle, with room to walk between them.
        for (let ring = 0; ring < 30; ring++) for (let x = -ring; x <= ring; x++) for (let y = -ring; y <= ring; y++) {
          if (Math.max(Math.abs(x), Math.abs(y)) !== ring) continue;
          const spot = snap(map, [map.columns / 2 + x * 2, map.rows / 2 + y * 2], size);
          if (free(spot, size)) { taken.push([spot, size]); return spot; }
        }
        return snap(map, [map.columns / 2, map.rows / 2], size);
      });
    });
  }
  const partySpot = place => place.party || (place.map ? [Math.min(2, place.map.columns / 2), place.map.rows / 2] : null);

  function muster(place) {
    const at = spots(place), {map} = place;
    return place.foes.map((foes, i) => {
      const {monster} = foes.template, bonus = monsterInitiativeBonus(monster);
      return {
        template: foes.template, count: foes.count,
        score: dmSettings.get("rollMonsterInit") ? monsterAssist.die(20) + bonus : monster.stats.details?.initiative?.score ?? 10 + bonus,
        ...(foes.alias ? {alias: foes.alias} : {}), ...(dmSettings.get("rollHp") ? {roll_hp: true} : {}), ...(foes.lair ? {lair: true} : {}),
        // The place's own ID is the tag its Owlbear scene carries, so nothing lands on another map.
        ...(map ? {spots: at[i].map(([x, y]) => ({x: map.left + x * map.dpi, y: map.top + y * map.dpi, scene: place.id}))} : {}),
      };
    });
  }

  // --- The plan page ---
  let unsaved = null, saving = Promise.resolve(), delay = null, packs = null;
  const edited = () => state.places.find(place => place.id === open);
  function touch(place) {
    unsaved = place;
    el("dm-plan-saved").textContent = "Saving…";
    clearTimeout(delay);
    delay = setTimeout(flush, 400);
  }
  function flush() {
    clearTimeout(delay);
    const place = unsaved;
    unsaved = null;
    if (place) saving = saving.then(async () => {
      const {has_scene, ...record} = place;
      try {
        await ask("save", {...record, name: record.name.trim() || "Unnamed"});
        el("dm-plan-saved").textContent = unsaved ? "Saving…" : "Everything is saved as you go";
      } catch (error) { el("dm-plan-saved").textContent = error.message; }
    });
    return saving;
  }
  addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", () => { if (document.hidden) flush(); });

  async function library() {
    if (packs) return packs;
    const list = await request("monsters/list");
    const sources = await Promise.all(list.map(({info}) => request("monsters/get", info.id)));
    packs = new Map();
    // A DM's own enemies first, then books they added, then the free rules.
    const rank = ({pack}) => pack.info.id === "my-enemies" ? 0 : /^srd/.test(pack.info.id) ? 2 : 1;
    for (const source of sources.sort((a, b) => rank(a) - rank(b))) for (const monster of source.pack.monsters) {
      const template = {schema_version: source.pack.schema_version, pack: source.pack.info, revision: source.revision, monster};
      const name = planWords.plain(monster.name);
      if (!packs.has(name)) packs.set(name, []);
      packs.get(name).push(template);
    }
    return packs;
  }
  // The same creature in several books: the edition this fight already uses, or the one picked last.
  let edition = null;
  try { edition = localStorage.getItem("roundtable-plan-edition"); } catch {}
  function choose(versions, place) {
    const wanted = place.foes.at(-1)?.template.pack.edition || edition;
    return versions.find(template => template.pack.edition === wanted) || versions[0];
  }
  function addFoes(place, template, count, {alias, lair} = {}) {
    const same = place.foes.find(foes => foes.template.monster.id === template.monster.id && foes.template.pack.id === template.pack.id && (foes.alias || "") === (alias || ""));
    if (same) same.count = Math.min(100, same.count + count);
    else place.foes.push({id: crypto.randomUUID(), template, count, ...(alias ? {alias} : {}), lair: lair ?? false, spots: []});
  }
  el("dm-plan-who").onsubmit = async event => {
    event.preventDefault();
    const place = edited(), words = el("dm-plan-words"), miss = el("dm-plan-miss");
    if (!place || !words.value.trim()) { words.focus(); return; }
    miss.textContent = "";
    try {
      const {got, missed} = planWords.read(words.value, await library());
      for (const {monster: versions, count} of got) {
        const template = choose(versions, place);
        addFoes(place, template, count, {lair: false});
      }
      words.value = missed.join(", ");
      if (missed.length) miss.textContent = "No " + missed.map(name => "“" + name + "”").join(" or ") + " in your library. Look in the Monster library, or make a Custom enemy.";
      if (got.length) { touch(place); drawFoes(); drawBoard(); drawList(); }
    } catch (error) { miss.textContent = error.message; }
    words.focus();
  };
  el("dm-plan-library").onclick = () => el("dm-open-library").click();
  el("dm-plan-custom").onclick = () => el("dm-custom-open").click();
  // Custom enemies and imports may be new since the last look.
  for (const id of ["dm-monster-library", "dm-custom"]) el(id).addEventListener("close", () => { packs = null; });

  let listKey;
  function drawList() {
    const key = JSON.stringify([state.places.map(place => [place.id, place.name, summary(place), place.map?.url]), open]);
    if (key === listKey) return;
    listKey = key;
    el("dm-plan-places").replaceChildren(...state.places.map(place => {
      const item = make("li"), button = make("button");
      button.type = "button";
      button.setAttribute("aria-pressed", String(place.id === open));
      const words = make("span");
      words.append(make("strong", place.name || "Unnamed"), make("small", summary(place)));
      button.append(picture(place), words);
      button.onclick = () => choosePlace(place.id);
      item.append(button);
      return item;
    }));
    if (!state.places.length) el("dm-plan-places").append(make("li", "Nothing here yet. Start with New fight and say who's in it, like “6 goblins and an ogre”. Its map can come later.", "dm-muted dm-plan-first"));
  }
  function choosePlace(id) {
    flush();
    open = id;
    drawForm();
    drawList();
  }
  function drawForm() {
    const place = edited();
    form.hidden = !place;
    document.querySelector(".dm-plan-board").hidden = !place;
    if (!place) return;
    el("dm-plan-name").value = place.name;
    el("dm-plan-notes").value = place.notes;
    for (const input of form.querySelectorAll("[name=plan-kind]")) input.checked = input.value === place.kind;
    el("dm-plan-miss").textContent = "";
    el("dm-plan-words").value = "";
    el("dm-plan-saved").textContent = "Everything is saved as you go";
    disarm();
    drawFoes();
    drawBoard();
  }
  function drawFoes() {
    const place = edited();
    el("dm-plan-fight").hidden = place.kind !== "fight";
    el("dm-plan-show").hidden = Boolean(room()?.planning) || !place.has_scene && !place.foes.length;
    el("dm-plan-foes").replaceChildren(...place.foes.map(foes => {
      const item = make("li"), {monster, pack} = foes.template, words = make("span");
      words.append(make("strong", nameOf(foes)));
      const versions = packs?.get(planWords.plain(monster.name)) || [];
      const rating = monster.stats.challenge ? "CR " + monster.stats.challenge : "No challenge rating";
      const line = make("small", rating + (versions.length > 1 ? "" : pack.edition ? " · " + pack.edition : ""));
      if (versions.length > 1) {
        const pick = make("select");
        pick.setAttribute("aria-label", "Which " + monster.name);
        const editions = versions.map(({pack}) => pack.edition), twice = editions.length !== new Set(editions).size;
        pick.append(...versions.map(({pack}, i) => new Option(twice ? [pack.edition, pack.source].filter(Boolean).join(" · ") : pack.edition, i)));
        pick.value = versions.findIndex(template => template.pack.id === pack.id);
        pick.onchange = () => {
          foes.template = versions[pick.value];
          edition = foes.template.pack.edition;
          try { localStorage.setItem("roundtable-plan-edition", edition); } catch {}
          touch(place); drawFoes(); drawBoard();
        };
        line.append(" · ", pick);
      }
      words.append(line);
      if (monster.stats.lair_actions?.length) {
        const label = make("label"), box = Object.assign(make("input"), {type: "checkbox", checked: foes.lair});
        box.onchange = () => { foes.lair = box.checked; touch(place); };
        label.append(box, " In its lair");
        words.append(label);
      }
      const step = (text, name, by) => {
        const button = make("button", text);
        button.type = "button";
        button.setAttribute("aria-label", name + " " + monster.name);
        button.onclick = () => {
          foes.count = Math.min(100, foes.count + by);
          foes.spots.length = Math.min(foes.spots.length, foes.count);
          if (!foes.count) place.foes.splice(place.foes.indexOf(foes), 1);
          touch(place); drawFoes(); drawBoard(); drawList();
          el("dm-plan-foes").querySelectorAll("[aria-label='" + CSS.escape(name + " " + monster.name) + "']")[0]?.focus();
        };
        return button;
      };
      const count = make("span", null, "dm-plan-count");
      count.append(step("−", "One fewer", -1), make("b", foes.count), step("+", "One more", 1));
      item.append(words, count);
      return item;
    }));
    const enemies = place.foes.flatMap(foes => Array.from({length: foes.count}, () => ({template: foes.template, hp: 1})));
    const result = place.kind === "fight" && difficultyOf(enemies);
    el("dm-plan-difficulty").hidden = !result;
    if (!result) return;
    const {level, size} = party(), players = (room()?.members || []).filter(member => member.member_id !== room().self_id).length;
    el("dm-plan-rating").textContent = result.rating;
    el("dm-plan-rating").dataset.rating = result.rating.toLowerCase().replace(/\s+/g, "-");
    el("dm-plan-xp").textContent = result.line + (result.skipped || "");
    el("dm-plan-xp").title = result.detail;
    el("dm-plan-size").value = size ?? (players || 4);
    el("dm-plan-level").value = level;
    // Nobody is in the room while planning, so the count has to be the DM's.
    if (size == null && !players) { party({size: 4}); drawFoes(); }
  }
  for (const [id, key, high] of [["dm-plan-size", "size", 12], ["dm-plan-level", "level", 20]]) {
    el(id).onchange = event => { party({[key]: between(Math.round(event.target.valueAsNumber) || 1, 1, high)}); drawFoes(); };
  }

  // The map with everyone on it, to drag.
  function drawBoard() {
    const place = edited(), box = el("dm-plan-map"), {map} = place, hint = el("dm-plan-hint");
    const fight = place.kind === "fight";
    el("dm-plan-board-title").textContent = fight ? "Where they start" : "The map";
    box.replaceChildren();
    box.hidden = !map;
    if (!map) {
      hint.replaceChildren(place.has_scene ? "This scene has no map picture, so there is nothing to place enemies on here." : fight ? "This fight has no map yet. It works without one: showing it only brings in the enemies. " : "No map yet. ");
      if (!place.has_scene) {
        const pick = make("button", "Pick its map in Owlbear");
        pick.type = "button";
        pick.onclick = () => pickMaps("maps", place.id);
        hint.append(pick);
      }
      return;
    }
    hint.textContent = fight ? "Drag the enemies, and the spot where the party starts. Enemies are hidden from players until you reveal them." : "The party's markers appear here, and stay where you leave them.";
    box.style.setProperty("--wide", map.columns);
    box.style.aspectRatio = map.columns + " / " + map.rows;
    if (/^video/.test(map.mime)) box.append(Object.assign(make("video"), {src: map.url, muted: true}));
    else box.append(Object.assign(make("img"), {src: map.url, alt: "", draggable: false, referrerPolicy: "no-referrer",
      onerror: event => { event.target.remove(); hint.textContent = "This map's picture didn't load. It may be gone from where it was stored, or this computer may be offline. You can still place everyone on it."; }}));
    const token = (spot, size, name, mark, className, moved) => {
      const button = make("button", null, "dm-plan-token " + className);
      button.type = "button";
      if (mark) button.append(make("b", mark));
      button.append(make("span", name));
      button.setAttribute("aria-label", name + ". Drag, or use the arrow keys.");
      button.style.setProperty("--size", size);
      const lay = ([x, y]) => { button.style.left = x / map.columns * 100 + "%"; button.style.top = y / map.rows * 100 + "%"; };
      lay(spot);
      let at = spot;
      button.onpointerdown = event => {
        if (event.button) return;
        button.setPointerCapture(event.pointerId);
        const frame = box.getBoundingClientRect();
        button.onpointermove = move => {
          at = [between((move.clientX - frame.left) / frame.width, 0, 1) * map.columns, between((move.clientY - frame.top) / frame.height, 0, 1) * map.rows];
          lay(at);
        };
        button.onpointerup = button.onpointercancel = () => {
          button.onpointermove = button.onpointerup = button.onpointercancel = null;
          if (at === spot) return;
          lay(spot = at = snap(map, at, size));
          moved(at);
          touch(place);
        };
      };
      button.onkeydown = event => {
        const by = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]}[event.key];
        if (!by) return;
        event.preventDefault();
        lay(spot = at = snap(map, [at[0] + by[0], at[1] + by[1]], size));
        moved(at);
        touch(place);
      };
      box.append(button);
    };
    if (!fight) return;
    token(partySpot(place), 3, "Party", "", "dm-plan-start", spot => { place.party = spot; });
    const all = spots(place);
    place.foes.forEach((foes, i) => all[i].forEach((spot, n) => token(spot, cells(foes), nameOf(foes) + (foes.count > 1 ? " " + (n + 1) : ""),
      nameOf(foes).split(/\s+/).map(word => word[0]).join("").slice(0, 2).toUpperCase() + (foes.count > 1 ? n + 1 : ""), "", moved => {
      // Moving one pins the others where they are drawn, so nobody shuffles.
      place.foes.forEach((other, j) => { other.spots = all[j]; });
      all[i][n] = moved;
    })));
  }

  el("dm-plan-name").oninput = event => { const place = edited(); place.name = event.target.value; touch(place); drawList(); };
  el("dm-plan-notes").oninput = event => { const place = edited(); place.notes = event.target.value; touch(place); };
  form.addEventListener("change", event => {
    if (event.target.name !== "plan-kind") return;
    const place = edited();
    place.kind = event.target.value;
    touch(place); drawFoes(); drawBoard(); drawList();
  });
  el("dm-plan-new").onclick = async () => {
    const place = {id: crypto.randomUUID(), name: "New fight", kind: "fight", notes: "", foes: [], party: null, has_scene: false};
    state.places.push(place);
    touch(place);
    choosePlace(place.id);
    el("dm-plan-name").focus();
    el("dm-plan-name").select();
  };
  el("dm-plan-copy").onclick = async () => {
    await flush();
    try { open = (await ask("copy", {id: open})).id; await load(); drawForm(); drawList(); }
    catch (error) { el("dm-plan-saved").textContent = error.message; }
  };
  const remove = el("dm-plan-delete");
  function disarm() { delete remove.dataset.confirm; remove.textContent = "Delete"; }
  remove.onblur = disarm;
  remove.onclick = async () => {
    if (!remove.dataset.confirm) { remove.dataset.confirm = "true"; remove.textContent = "Delete it for good"; return; }
    clearTimeout(delay);
    unsaved = null;
    try { await saving; await ask("delete", {id: open}); open = null; await load(); choosePlace(state.places[0]?.id || null); }
    catch (error) { el("dm-plan-saved").textContent = error.message; }
  };
  el("dm-plan-show").onclick = () => { const place = edited(); showPlan(false); dialog.showModal(); press(place); };

  // Owlbear's own picker opens in its tab. What the DM picks there arrives here.
  let picking = null, wanted = null;
  // Brings that tab to the front, which a browser allows only right after a press. Open map gave the
  // tab this name. A tab linked by hand has none, and then the browser makes an empty one.
  function frontOwlbear() {
    const tab = window.open("", "roundtable-map");
    try { if (tab?.location.href === "about:blank") { tab.close(); return false; } } catch {} // Owlbear's pages can't be read, so it is the one.
    return Boolean(tab);
  }
  async function pickMaps(what, onto = null) {
    const note = el("dm-plan-pick-status");
    wanted = null;
    try {
      if (!state.linked) await load(); // It may have linked a moment ago.
      if (!state.linked) {
        // The picker opens by itself once the DM is in a room.
        wanted = {what, onto, at: Date.now()};
        note.textContent = room()?.planning ? "Press Open map below and pick any room. Owlbear then asks which maps you want." : "Open Owlbear first: Back to the table, Maps, then Open map.";
        return;
      }
      const there = frontOwlbear();
      await askOwlbear(what, onto);
      if (!there) note.textContent = "Go to your Owlbear tab and pick them there.";
    } catch (error) { note.textContent = error.message; }
  }
  async function askOwlbear(what, onto) {
    await flush();
    picking = (await ask("pick", {what, onto})).id;
    el("dm-plan-pick-status").textContent = "Pick them in Owlbear, then come back to this tab.";
    run();
  }
  el("dm-plan-pick").onclick = () => pickMaps("maps");
  el("dm-plan-pick-scenes").onclick = () => pickMaps("scenes");
  function picked() {
    if (!picking || state.picked?.ask !== picking) return;
    picking = null;
    const {places, problem} = state.picked;
    el("dm-plan-pick-status").textContent = places.length ? places.length === 1 ? "Added it." : "Added " + places.length + " maps." : problem ? "Owlbear's picker closed: " + problem : "Nothing was picked.";
    if (places.length) choosePlace(places[0]);
  }

  function showPlan(on) {
    planning = on;
    plan.hidden = !on;
    shell.hidden = on;
    document.body.toggleAttribute("data-plan", on);
    el("dm-page-title").textContent = on ? "Plan fights" : "DM dashboard";
    el("dm-plan-back").hidden = !on || Boolean(room()?.planning);
    if (on) {
      if (!edited()) open = state.showing || state.places[0]?.id || null;
      drawList();
      drawForm();
      library().then(() => { if (planning && edited()) drawFoes(); }).catch(() => {});
    } else flush();
    run();
  }
  el("dm-plan-back").onclick = () => showPlan(false);
  el("dm-maps-edit").onclick = () => { dialog.close(); showPlan(true); };

  // --- Keeping up with the helper ---
  async function load() {
    const next = await ask("list");
    const mine = unsaved || (planning && document.activeElement?.closest?.("#dm-plan-form") ? edited() : null);
    // What the DM is typing wins over the copy on disk. The map comes from Owlbear only.
    const kept = next.places.map(place => place.id === mine?.id ? Object.assign(mine, {map: place.map, has_scene: place.has_scene, paused: place.paused}) : place);
    if (mine && !kept.includes(mine)) kept.push(mine);
    const before = edited(), shown = before && JSON.stringify([before.map, before.has_scene]);
    state = {...next, places: kept};
    supported = true;
    draw();
    picked();
    if (wanted && state.linked) {
      const {what, onto, at} = wanted;
      wanted = null;
      if (planning && Date.now() - at < 600000) askOwlbear(what, onto).catch(error => { el("dm-plan-pick-status").textContent = error.message; });
    }
    if (planning) {
      drawList();
      const now = edited();
      if (!now && before) { open = null; drawForm(); }
      else if (now && shown !== JSON.stringify([now.map, now.has_scene])) { drawFoes(); drawBoard(); }
    }
  }
  function draw() {
    const button = el("dm-maps-open");
    button.hidden = !supported || Boolean(room()?.practice || room()?.planning || room()?.ended);
    const linked = state.linked ? "true" : "false";
    if (button.dataset.linked !== linked) {
      button.dataset.linked = linked;
      button.textContent = state.linked ? "Maps" : "Maps · Owlbear not open";
    }
    drawGrid();
  }
  async function run() {
    clearTimeout(timer);
    try { await load(); } catch {} // A helper that is gone comes back, or its room is over.
    clearTimeout(timer);
    timer = setTimeout(run, picking ? 1000 : dialog.open || planning ? 2000 : 5000);
  }
  el("dm-maps-open").onclick = () => {
    pause.hidden = true;
    status.textContent = "";
    dialog.showModal();
    run();
  };
  el("dm-maps-close").onclick = () => dialog.close();
  el("dm-maps-pause-no").onclick = () => dialog.close();

  let started = false;
  return {
    /** An enemy from the monster library or the custom form, while the plan page is open. */
    takes(edit) {
      const place = planning && edited();
      if (!place || edit.kind !== "add_monsters") return false;
      place.kind = "fight";
      addFoes(place, edit.template, edit.count, {alias: edit.alias, lair: Boolean(edit.lair)});
      touch(place);
      drawForm();
      drawList();
      return true;
    },
    render() {
      if (!started) {
        started = true;
        if (room().planning) {
          // Planning has no Maps window, so the way to Owlbear sits on the page. Moved once: a
          // frame that moves loads again.
          el("dm-plan-link").append(el("dm-owlbear"));
          document.body.toggleAttribute("data-planning", true);
          run().then(() => showPlan(true));
        } else run();
      }
      draw();
    },
  };
}

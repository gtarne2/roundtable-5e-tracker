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

// Brings the Owlbear tab to the front, which a browser allows only right after a press. Open map gave the
// tab this name. A tab linked by hand has none, and then the browser makes an empty one.
function frontOwlbear() {
  const tab = window.open("", "roundtable-map");
  try { if (tab?.location.href === "about:blank") { tab.close(); return false; } } catch {} // Owlbear's pages can't be read, so it is the one.
  return Boolean(tab);
}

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
    if (waiting && !place.settled) return "Paused in round " + waiting.round;
    if (waiting) {
      const all = waiting.enemies.length, left = waiting.standing;
      return !left && !waiting.coming ? "Cleared" : left < all ? left + " of " + all + (all === 1 ? " enemy left" : " enemies left") : "As you left it";
    }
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
      const box = make("div", null, "dm-maps-box");
      box.append(button);
      if (place.kind === "fight" && place.foes.length && visited(place)) box.append(startOver(place));
      return box;
    }));
    if (!state.places.length) grid.append(make("p", "No maps yet. Press Plan fights to add the maps you have in Owlbear and set up who waits there.", "dm-muted"));
  }
  // R269: how light it is on the map that is up. A scene the DM opened by hand has no place, and
  // remembers it itself.
  const placeUp = () => state.places.find(place => place.id === (state.linked ? state.showing : current()));
  function drawLight() {
    const place = placeUp(), box = el("dm-maps-light");
    box.hidden = !place && (!state.linked || Boolean(state.showing));
    el("dm-maps-light-name").textContent = place ? place.name + ":" : "The open map:";
    const daylight = Boolean(place ? place.daylight : state.daylight);
    for (const input of box.querySelectorAll("input")) input.checked = (input.value === "daylight") === daylight;
  }
  el("dm-maps-light").onchange = async event => {
    const daylight = event.target.value === "daylight", place = placeUp();
    status.textContent = "";
    try {
      await flush();
      if (place) await store({...place, daylight});
      else await ask("light", {daylight});
    } catch (error) { status.textContent = error.message; }
    await load();
  };
  /** Whether this room's players have been here, so it isn't as planned any more. */
  const visited = place => place.out === room()?.room_id || Boolean(paused(place));
  function startOver(place) {
    const again = make("button", "Start over", "dm-maps-again");
    again.type = "button";
    again.title = "Bring everyone back as planned, and forget what happened here";
    again.onblur = () => { delete again.dataset.confirm; again.textContent = "Start over"; };
    again.onclick = async () => {
      if (!again.dataset.confirm) { again.dataset.confirm = "true"; again.textContent = "Everyone back, as planned?"; return; }
      if (busy) return;
      if (place.id === current()) return go(place, false, true);
      try { await forget(place); } catch (error) { status.textContent = error.message; }
      await load();
    };
    return again;
  }
  async function forget(place) {
    const saved = paused(place);
    await store({...place, paused: null, settled: false, out: null});
    if (saved) await need({kind: "forget", name: saved.name});
  }
  function press(place) {
    if (busy) return;
    status.textContent = "";
    const board = room()?.combat, here = place.id === current();
    // The map that is already up. Cleared enemies stay away: Start over brings them back.
    if (here && (place.kind === "map" || board.running || foesHere().length || !place.foes.length || visited(place))) { dialog.close(); return; }
    if (board.running && fighting()) {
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
  const need = async edit => {
    for (let tries = 0; !await change(edit); tries++) {
      const said = el("dm-initiative-status").textContent;
      // Someone else changed the fight a moment before. Nothing was done yet, and the page is up to date again.
      if (tries < 3 && /RevisionConflict/.test(said)) continue;
      throw new Error(said || "The fight didn't change. Try again.");
    }
  };
  const fighting = () => foesHere().some(row => !row.stance && row.enemy.hp !== 0);
  /** Keeps the enemies of the map the DM leaves: the running fight, or just how they lie there. */
  async function keep(from, pausing) {
    const {room_id, combat: board} = room();
    const fought = board.running || board.ended || foesHere().some(row => row.enemy.hp === 0);
    if (!pausing && !(from && (from.out === room_id || foesHere().length && fought))) return false;
    const taken = new Set(state.places.filter(other => other.id !== from?.id && other.paused?.room === room_id).map(other => other.paused.name));
    const base = pausing ? "Paused " + (from ? "at " + from.name : "fight") : "Left at " + from.name;
    let name = base;
    for (let n = 2; from && taken.has(name); n++) name = base + " " + n;
    await need({kind: "save", name});
    if (from) await store({...from, paused: {room: room_id, name}, settled: !pausing, out: null});
    return true;
  }
  async function go(place, pausing, again = false) {
    if (busy) return;
    busy = true;
    pause.hidden = true;
    for (const button of grid.querySelectorAll("button")) button.disabled = true;
    try {
      await flush();
      const from = state.places.find(other => other.id === current()), planned = from?.kind === "fight";
      const left = place.id !== from?.id && await keep(from, pausing);
      if (room().combat.running) await need({kind: "end"});
      if (again) await forget(place);
      const waiting = !again && paused(place), {settled} = place;
      // A paused fight is back before its map is, so the tokens there find their creatures.
      if (waiting) {
        await need({kind: "load", name: waiting.name, ...(settled ? {settled} : {})});
        await need({kind: "forget", name: waiting.name});
        await store({...place, paused: null, settled: false, out: room().room_id});
      }
      // The map goes first otherwise: new enemies may only appear on their own map.
      const order = await ask("show", {id: place.id});
      if (!waiting && place.foes.length && place.kind === "fight") {
        await need({kind: "muster", ...muster(place)});
        await store({...place, paused: null, settled: false, out: room().room_id});
      } else if (!waiting && (planned || left) && (foesHere().length || room().combat.waves?.length)) await need({kind: "muster", groups: []});
      dialog.close();
      const what = waiting && settled ? place.name + " is as you left it." : waiting ? "The fight at " + place.name + " is back where you paused it. Press Start encounter to go on."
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
    const at = spots(place), {map} = place, waves = new Map(), now = [];
    place.foes.forEach((foes, i) => {
      const {monster} = foes.template, bonus = monsterInitiativeBonus(monster), list = each(foes);
      const group = {
        template: foes.template,
        score: dmSettings.get("rollMonsterInit") ? monsterAssist.die(20) + bonus : monster.stats.details?.initiative?.score ?? 10 + bonus,
        ...(foes.alias ? {alias: foes.alias} : {}), ...(dmSettings.get("rollHp") ? {roll_hp: true} : {}), ...(foes.lair ? {lair: true} : {}),
        // The place's own ID is the tag its Owlbear scene carries, so nothing lands on another map.
      };
      // Those who come together, in one group each time.
      for (const arrives of new Set(list.map(set => set.arrives))) {
        const these = [...list.keys()].filter(n => list[n].arrives === arrives);
        const part = {...group, count: these.length, each: these.map(n => (({start, alias, hp, ac}) => ({start, alias, hp, ac}))(list[n])),
          ...(map ? {spots: these.map(n => ({x: map.left + at[i][n][0] * map.dpi, y: map.top + at[i][n][1] * map.dpi, scene: place.id}))} : {})};
        delete group.lair; // One lair, for the first to come.
        if (arrives == null) now.push(part);
        else {
          if (!waves.has(arrives)) waves.set(arrives, {id: crypto.randomUUID(), ...(arrives ? {round: arrives} : {}), groups: []});
          waves.get(arrives).groups.push(part);
        }
      }
    });
    return {groups: now, waves: [...waves.values()]};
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
    if (open !== id) chosen = one = null;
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
    for (const input of form.querySelectorAll("[name=plan-light]")) input.checked = (input.value === "daylight") === Boolean(place.daylight);
    el("dm-plan-miss").textContent = "";
    el("dm-plan-words").value = "";
    el("dm-plan-saved").textContent = "Everything is saved as you go";
    drawLeft();
    disarm();
    drawFoes();
    drawBoard();
  }
  // The enemy whose stat block is beside the map: the last one touched, or the first. `one` is the
  // single enemy its boxes change, or null for all of that kind.
  let chosen = null, one = null, blockKey;
  const chosenOf = place => place.foes.find(foes => foes.id === chosen) || place.foes[0];
  /** What the DM set for each one: {start, alias, hp, ac, arrives}. */
  function each(foes) {
    const list = foes.each ||= [];
    // One more of a kind is like the others when they are all alike.
    const alike = new Set(list.map(({alias, ...rest}) => JSON.stringify(rest))).size === 1 ? list[0] : {};
    while (list.length < foes.count) list.push({...alike, alias: undefined});
    list.length = foes.count;
    return list;
  }
  const when = arrives => arrives == null ? "" : arrives ? "round " + arrives : "when you call";
  /** What the tracker will call each one: numbers go to those who share a name, first come first. */
  function namesOf(foes) {
    const list = each(foes), late = ({arrives}) => arrives == null ? 0 : arrives || Infinity;
    const shared = list.map((set, n) => n).filter(n => !list[n].alias).sort((a, b) => (late(list[a]) > late(list[b])) - (late(list[a]) < late(list[b])) || a - b);
    return list.map((set, n) => set.alias || nameOf(foes) + (shared.length > 1 ? " " + (shared.indexOf(n) + 1) : ""));
  }
  const mark = name => name.replace(/ \d+$/, "").split(/\s+/).map(word => word[0]).join("").slice(0, 2).toUpperCase() + (/ (\d+)$/.exec(name)?.[1] || "");
  for (const [value, text] of [["", "With the fight"], ...Array.from({length: 9}, (_, i) => [i + 2, "Round " + (i + 2)]), [0, "When I bring it in"]]) el("dm-plan-arrives").append(new Option(text, value));
  function adjust(key, value) {
    const place = edited(), foes = chosenOf(place), list = each(foes);
    if (one == null && key === "alias") {
      foes.alias = value && value !== foes.template.monster.name ? value : undefined;
      for (const set of list) delete set.alias;
    } else for (const set of one == null ? list : [list[one]]) set[key] = value;
    touch(place); drawFoes(); drawList();
    if (key === "alias") nameTokens(); else if (key === "start" || key === "arrives") drawBoard();
  }
  const about = (foes, n) => {
    const set = each(foes)[n], said = [set.start === "seen" ? "shows when seen" : set.start !== "visible" && "hidden", set.arrives != null && (set.arrives ? "in " : "") + when(set.arrives)].filter(Boolean).join(", ");
    return namesOf(foes)[n] + (said ? " (" + said + ")" : "");
  };
  function nameTokens() {
    const place = edited();
    for (const token of el("dm-plan-map").querySelectorAll("[data-foes]")) {
      const foes = place.foes.find(foes => foes.id === token.dataset.foes), n = Number(token.dataset.one);
      token.querySelector("b").textContent = mark(namesOf(foes)[n]);
      token.querySelector("span").textContent = about(foes, n);
      token.setAttribute("aria-label", about(foes, n) + ". Drag, or use the arrow keys.");
    }
  }
  // As it is typed: a press elsewhere right after must neither lose it nor give it to another enemy.
  const number = input => input.value === "" ? undefined : between(Math.round(input.valueAsNumber) || 0, Number(input.min), Number(input.max));
  el("dm-plan-alias").oninput = event => adjust("alias", event.target.value.trim() || undefined);
  el("dm-plan-hp").oninput = event => adjust("hp", number(event.target));
  el("dm-plan-ac").oninput = event => adjust("ac", number(event.target));
  el("dm-plan-start").onchange = event => adjust("start", event.target.value);
  el("dm-plan-arrives").onchange = event => adjust("arrives", event.target.value === "" ? undefined : Number(event.target.value));
  function drawBlock(typing = false) {
    const place = edited(), foes = place.kind === "fight" && chosenOf(place);
    el("dm-plan-block").hidden = !foes;
    if (!foes) return;
    const list = each(foes), names = namesOf(foes), {stats, name} = foes.template.monster;
    if (one >= foes.count) one = null;
    const which = el("dm-plan-which"), at = [...which.children].indexOf(document.activeElement);
    which.hidden = foes.count < 2;
    which.replaceChildren(...foes.count < 2 ? [] : [null, ...list.keys()].map(n => {
      const button = make("button", n == null ? "All " + foes.count : mark(names[n]));
      button.type = "button";
      button.title = n == null ? "Change them all" : names[n];
      button.setAttribute("aria-label", n == null ? "All " + foes.count : names[n]);
      button.setAttribute("aria-pressed", String(n === one));
      button.onclick = () => look(foes, n);
      return button;
    }));
    which.children[at]?.focus();
    // Everyone at once shows what they share, and "Mixed" where they differ.
    const shown = one == null ? list : [list[one]], same = key => new Set(shown.map(set => set[key])).size === 1;
    const fill = (id, value, mixed, printed) => { const input = el(id); if (!typing || document.activeElement !== input) input.value = mixed ? "" : value ?? ""; input.placeholder = mixed ? "Mixed" : printed; };
    fill("dm-plan-alias", one == null ? foes.alias : list[one].alias, false, one == null ? name : names[one]);
    fill("dm-plan-hp", shown[0].hp, !same("hp"), stats.hp ?? "");
    fill("dm-plan-ac", shown[0].ac, !same("ac"), stats.defenses?.ac ?? "");
    for (const [id, key, value] of [["dm-plan-start", "start", shown[0].start || "hidden"], ["dm-plan-arrives", "arrives", shown[0].arrives ?? ""]]) {
      const input = el(id), mixed = !(key === "start" ? new Set(shown.map(set => set.start || "hidden")).size === 1 : same(key));
      input.querySelector("[data-mixed]")?.remove();
      if (mixed) {
        const option = new Option("Mixed", "mixed");
        Object.assign(option, {hidden: true, disabled: true}).dataset.mixed = "";
        input.prepend(option);
      }
      input.value = mixed ? "mixed" : value;
    }
    const key = [foes.id, foes.template.pack.id, foes.template.monster.id, foes.template.revision].join();
    if (key === blockKey) return;
    blockKey = key;
    renderMonsterStatBlock(el("dm-plan-stats"), foes.template);
    el("dm-plan-stats").scrollTop = 0;
  }
  function paint() {
    const place = edited(), foes = chosenOf(place);
    for (const button of el("dm-plan-foes").querySelectorAll("[data-foes]")) button.setAttribute("aria-pressed", String(button.dataset.foes === foes?.id));
    for (const token of el("dm-plan-map").querySelectorAll("[data-foes]")) token.classList.toggle("dm-plan-chosen", token.dataset.foes === foes?.id && (one == null || token.dataset.one === String(one)));
  }
  function look(foes, n = null) {
    chosen = foes.id;
    one = foes.count > 1 ? n : null;
    paint();
    drawBlock();
  }
  const range = (label, foes, key, printed) => {
    const all = each(foes).map(set => set[key] ?? printed).filter(Number.isFinite), low = Math.min(...all), high = Math.max(...all);
    return label + (!all.length ? "?" : low === high ? low : low + " to " + high);
  };
  // Changes to the plan only count once it starts over, so the page says so.
  function drawLeft() {
    const place = edited(), note = el("dm-plan-left");
    note.hidden = place?.kind !== "fight" || !place.paused && !place.out;
    note.querySelector("button").onclick = async () => {
      // On the map that is up, this also replaces the enemies that are there now.
      if (!room()?.planning && place.id === current()) { showPlan(false); dialog.showModal(); run(); return; }
      try { await flush(); await forget(place); } catch (error) { el("dm-plan-saved").textContent = error.message; }
      drawLeft(); drawList();
    };
  }
  function drawFoes() {
    const place = edited();
    drawBlock(true);
    el("dm-plan-fight").hidden = place.kind !== "fight";
    el("dm-plan-show").hidden = Boolean(room()?.planning) || !place.has_scene && !place.foes.length;
    el("dm-plan-show").textContent = place.map || place.has_scene ? "Show this map now" : "Bring in this fight";
    el("dm-plan-foes").replaceChildren(...place.foes.map(foes => {
      const item = make("li"), {monster, pack} = foes.template, words = make("span"), {stats} = monster;
      const name = make("button", null, "dm-plan-look");
      name.type = "button";
      name.title = "Show its stat block";
      name.dataset.foes = foes.id;
      name.setAttribute("aria-pressed", String(foes === chosenOf(place)));
      name.append(make("strong", nameOf(foes)));
      name.onclick = () => look(foes);
      words.append(name, make("small", [range("AC ", foes, "ac", stats.defenses?.ac), range("HP ", foes, "hp", stats.hp), stats.speed].filter(Boolean).join(" · "), "dm-plan-numbers"));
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
          each(foes);
          chosen = foes.id;
          one = null;
          if (!foes.count) place.foes.splice(place.foes.indexOf(foes), 1);
          touch(place); drawFoes(); drawBoard(); drawList();
          el("dm-plan-foes").querySelectorAll("[aria-label='" + CSS.escape(name + " " + monster.name) + "']")[0]?.focus();
        };
        return button;
      };
      const late = [...new Set(each(foes).map(set => set.arrives))].filter(arrives => arrives != null).sort((a, b) => (a || 99) - (b || 99));
      if (late.length) words.append(make("small", late.map(arrives => each(foes).filter(set => set.arrives === arrives).length + " " + (arrives ? "in " : "") + when(arrives)).join(", "), "dm-plan-late"));
      const count = make("span", null, "dm-plan-count");
      count.append(step("−", "One fewer", -1), make("b", foes.count), step("+", "One more", 1));
      const visible = each(foes).filter(set => set.start === "visible").length, seen = each(foes).filter(set => set.start === "seen").length, eye = make("button", null, "dm-plan-eye");
      eye.type = "button";
      eye.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#gi-' + (visible ? "eyeball" : "invisible") + '"/></svg>';
      eye.append(visible === foes.count ? "Visible" : visible ? visible + " of " + foes.count + " visible" : seen === foes.count ? "When seen" : seen ? seen + " of " + foes.count + " when seen" : "Hidden");
      eye.title = visible === foes.count ? "Players see " + (visible > 1 ? "them" : "it") + " as soon as the map is up. Press to hide." : seen === foes.count ? "Players see " + (seen > 1 ? "each one" : "it") + " once its token is in their view on the map. Press to start visible." : "Hidden from players until you reveal " + (foes.count > 1 ? "them" : "it") + ". Press to start visible.";
      eye.dataset.eye = foes.id;
      eye.onclick = () => {
        look(foes);
        adjust("start", visible < foes.count ? "visible" : "hidden");
        el("dm-plan-foes").querySelector("[data-eye='" + foes.id + "']")?.focus();
      };
      const side = make("span", null, "dm-plan-side");
      side.append(count, eye);
      item.append(words, side);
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
    const health = place.foes.reduce((sum, foes) => sum + each(foes).reduce((all, set) => all + (set.hp ?? foes.template.monster.stats.hp ?? 0), 0), 0);
    el("dm-plan-health").textContent = place.foes.reduce((sum, foes) => sum + foes.count, 0) > 1 ? health + " HP between them" : "";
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
      hint.replaceChildren(place.has_scene ? "This scene has no map picture, so there is nothing to place enemies on here." : fight ? "This fight has no map yet. It works without one: it then only brings in the enemies. " : "No map yet. ");
      if (!place.has_scene) {
        const pick = make("button", "Pick its map in Owlbear");
        pick.type = "button";
        pick.onclick = () => pickMaps("maps", place.id);
        hint.append(pick);
      }
      return;
    }
    hint.textContent = fight ? "Drag the enemies, and the spot where the party starts. Dashed ones start hidden. Press one to change only that one." : "The party's markers appear here, and stay where you leave them.";
    box.style.setProperty("--wide", map.columns);
    box.style.aspectRatio = map.columns + " / " + map.rows;
    if (/^video/.test(map.mime)) box.append(Object.assign(make("video"), {src: map.url, muted: true}));
    else box.append(Object.assign(make("img"), {src: map.url, alt: "", draggable: false, referrerPolicy: "no-referrer",
      onerror: event => { event.target.remove(); hint.textContent = "This map's picture didn't load. It may be gone from where it was stored, or this computer may be offline. You can still place everyone on it."; }}));
    const token = (spot, size, name, mark, className, moved, touched) => {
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
        touched?.();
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
      return button;
    };
    if (!fight) return;
    token(partySpot(place), 3, "Party", "", "dm-plan-start", spot => { place.party = spot; });
    const all = spots(place);
    place.foes.forEach((foes, i) => all[i].forEach((spot, n) => {
      const set = each(foes)[n];
      const kinds = [set.start !== "visible" && "dm-plan-hidden", set.arrives != null && "dm-plan-coming"].filter(Boolean).join(" ");
      Object.assign(token(spot, cells(foes), about(foes, n), mark(namesOf(foes)[n]), kinds, moved => {
        // Moving one pins the others where they are drawn, so nobody shuffles.
        place.foes.forEach((other, j) => { other.spots = all[j]; });
        all[i][n] = moved;
      }, () => look(foes, n)).dataset, {foes: foes.id, one: n});
    }));
    paint();
  }

  el("dm-plan-name").oninput = event => { const place = edited(); place.name = event.target.value; touch(place); drawList(); };
  el("dm-plan-notes").oninput = event => { const place = edited(); place.notes = event.target.value; touch(place); };
  form.addEventListener("change", event => {
    if (event.target.name === "plan-light") {
      const place = edited();
      place.daylight = event.target.value === "daylight";
      touch(place);
    }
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
  async function pickMaps(what, onto = null) {
    const note = el("dm-plan-pick-status");
    wanted = null;
    try {
      if (!state.linked) await load(); // It may have linked a moment ago.
      if (!state.linked) {
        // The picker opens by itself once the DM is in a room.
        wanted = {what, onto, at: Date.now()};
        note.textContent = room()?.planning ? "Press Open map below and pick any room. Owlbear then asks which maps you want." : "Open Owlbear first: Back to the table, then Open map at the top.";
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
    const mine = unsaved || (planning && document.activeElement?.closest?.("#dm-plan-form, #dm-plan-block") ? edited() : null);
    // What the DM is typing wins over the copy on disk. The map comes from Owlbear only.
    const kept = next.places.map(place => place.id === mine?.id ? Object.assign(mine, {map: place.map, has_scene: place.has_scene, paused: place.paused, settled: place.settled, out: place.out}) : place);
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
      drawLeft();
      const now = edited();
      if (!now && before) { open = null; drawForm(); }
      else if (now && shown !== JSON.stringify([now.map, now.has_scene])) { drawFoes(); drawBoard(); }
    }
  }
  function draw() {
    const button = el("dm-maps-open");
    button.hidden = !supported || Boolean(room()?.practice || room()?.planning || room()?.ended);
    el("dm-map-top").hidden = button.hidden;
    drawGrid();
    drawLight();
    drawTable();
  }
  // Beside the turn order: who is still to come, and the DM's notes for the map that is up.
  let tableKey, waiting = null;
  function drawTable() {
    const board = room()?.combat, waves = !board?.ended && board?.waves || [];
    const notes = state.places.find(place => place.id === current())?.notes.trim() || "";
    const key = JSON.stringify([waves, notes, board?.id]);
    if (key === tableKey) return;
    tableKey = key;
    const crew = ({groups}) => groups.map(({count, name}) => count > 1 ? count + " × " + name : name).join(", ");
    // The ones that came by themselves with a new round.
    const came = waiting?.id === board?.id && board?.running ? waiting.waves.filter(wave => wave.round === board.round && !waves.some(({id}) => id === wave.id)) : [];
    if (came.length) say("Round " + board.round + ": " + came.map(crew).join(", ") + " arrived.");
    waiting = {id: board?.id, waves};
    const list = el("dm-waves");
    list.hidden = !waves.length;
    list.replaceChildren(...[...waves].sort((a, b) => (a.round || 99) - (b.round || 99)).map(wave => {
      const item = make("li"), words = make("span"), now = make("button", "Bring in now"), off = make("button", "Call off");
      words.append(make("strong", crew(wave)), make("small", wave.round ? "Arrives in round " + wave.round : "Waits for you"));
      now.type = off.type = "button";
      now.onclick = async () => { if (await change({kind: "wave", id: wave.id, arrive: true})) say(crew(wave) + " arrived."); };
      off.onclick = () => change({kind: "wave", id: wave.id, arrive: false});
      off.className = "dm-plan-quiet";
      item.append(words, now, off);
      return item;
    }));
    el("dm-fight-notes").hidden = !notes;
    el("dm-fight-notes").querySelector("p").textContent = notes;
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

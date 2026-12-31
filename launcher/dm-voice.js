"use strict";

// R240: "Listen to the table". The helper turns the microphone into timed words on this computer,
// table-talk.js finds the damage and abilities in them, and this shows each hit as a guess above
// the turn order. Nothing is dealt until the DM presses it.
//
// `fight` is what the turn order offers: note(edit), deal(row, parts),
// heal(row, amount, temp), takeBack(dealt), names(row), inRange(row), rules(), nextTurn(),
// condition(row, name), setCondition(row, name, on), areas(), setSave(area, row, outcome).
function setupTableVoice(fight) {
  const url = document.body.dataset.partyUrl;
  const el = id => document.getElementById(id);
  const make = (tag, props = {}, ...children) => { const node = Object.assign(document.createElement(tag), props); node.append(...children); return node; };
  const button = (text, onclick, className = "") => make("button", {type: "button", textContent: text, onclick, className});
  const DM = "@DM", SPOKEN = "roundtable-spoken-names", MISSED = "roundtable-voice-missed";
  const SENTENCE = "I swing at the goblin by the door. Does a seventeen hit? Then that's twelve slashing damage, and I'll step back behind the big oak table.";
  const open = el("dm-voice-open"), dialog = el("dm-voice"), heard = el("dm-heard");
  let room, helper = {step: "off", people: []}, view = null, microphone = null, turns = [], names = "", rules = [], drawn = "", asked = new Map(), loud = 0, teaching = null, polling = null, problem = "", naming = null, hushed = [], fighting = false;
  const stored = (key, empty) => { try { return JSON.parse(localStorage.getItem(key)) || empty; } catch { return empty; } };
  const store = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } };
  let spoken = stored(SPOKEN, {}), missed = stored(MISSED, []);

  async function call(action, body, query = {}) {
    const response = await fetch(url + "/voice/" + action + "?" + new URLSearchParams(query), {method: "POST", cache: "no-store", referrerPolicy: "no-referrer",
      body: body instanceof ArrayBuffer || ArrayBuffer.isView(body) ? body : JSON.stringify(body ?? null)});
    const answer = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(answer.error || "Roundtable's helper didn't answer.");
    return answer;
  }

  // ---- Whose turn it is, in the recording's own time ----
  const board = () => room?.combat?.running ? room.combat : null;
  // R274: everyone who can be hit, with the players' companions. One that acts on its owner's turn
  // has no row, so its owner's row brings it. Two with the same name are told apart by their owner.
  const spelledOut = name => name.replace(/[^\p{L}\p{N}'’ -]+/gu, " ").replace(/\s+/g, " ").trim();
  function gather(state) {
    const rows = state?.combat?.rows || [], pets = [];
    const everyone = rows.flatMap(row => {
      const own = (row.riders || []).map(rider => ({...rider, member_id: row.damage_recipient, pet: true}));
      pets.push(...own);
      if (!row.member_id || row.damage_recipient || row.enemy || row.lair) return [row, ...own];
      const pet = {...row, pet: true};
      pets.push(pet);
      return [pet, ...own];
    });
    const keepers = new Map(rows.filter(row => row.damage_recipient).map(row => [row.damage_recipient, row.name]));
    for (const pet of pets) { pet.owner = keepers.get(pet.member_id) || ""; pet.name = spelledOut(pet.name); }
    const names = everyone.map(row => row.name.toLowerCase());
    const count = new Map();
    for (const pet of pets.filter(pet => names.filter(name => name === pet.name.toLowerCase()).length > 1)) {
      const n = (count.get(pet.name) || 0) + 1;
      count.set(pet.name, n);
      pet.name += " " + n;
      if (pet.owner) pet.shown = pet.owner + "'s " + pet.name;
    }
    return everyone;
  }
  let cast = [];
  const shown = row => row.shown || row.name;
  // Companions said as "Lark's cannon" or "the owl", by name.
  const companionsIn = (text, loose, me = "") => tableTalk.companions(text, {loose, me, pets: cast.filter(row => row.pet), owners: cast.filter(row => row.damage_recipient).map(row => row.name), taken: cast.filter(row => !row.pet && !row.lair).map(row => row.name)});
  const rowOf = id => cast.find(row => row.id === id);
  const isEnemy = row => Boolean((row?.enemy && !row.guest || row?.lair) && row.stance !== "ally");
  const owner = row => room?.members?.find(member => member.member_id === (row?.damage_recipient || row?.member_id))?.name || row?.name;
  const standing = row => !["fled", "surrendered"].includes(row.stance) && !row.lair && !(isEnemy(row) && row.enemy.hp === 0);
  // Counted in audio, not in time gone by: a busy computer can stop the microphone for a moment, and
  // a turn that began ahead of the recording would lose its first words.
  let captured = 0, pieceAt = 0;
  const clock = () => view ? view.clock + (captured - (view.captured || 0)) / 16000 + Math.min(.2, (performance.now() - pieceAt) / 1000) : 0;
  function follow() {
    const now = board(), key = now ? now.id + "/" + now.round + "/" + now.current : "", last = turns.at(-1);
    if (last?.key === key) return;
    const at = microphone ? clock() : 0;
    if (last) last.to = at;
    // Next Turn pressed and undone goes on with the same turn.
    const back = key && turns.at(-2)?.key === key ? turns.at(-2) : null;
    if (back) { turns.pop(); back.to = Infinity; return; }
    turns.push({key, row: now?.current, from: at, to: Infinity, choices: [], reacted: [], healed: [], stood: {}, settled: new Map(), waiting: new Map(), noted: new Map(), changed: new Set(), ended: 0, areas: new Map(), savesFrom: at});
    turns = turns.slice(-4);
  }
  function said(turn, since = turn.from) {
    let text = "", last = null;
    for (const [from, to, word] of view?.words || []) {
      if (from < since || from >= turn.to || hushed.some(quiet => from >= quiet.from && from < quiet.to)) continue;
      // A pause ends a phrase, unless it falls inside "sixteen ... damage".
      if (last !== null) text += from - last > 1 && !/[.,?!]$/.test(text) && !/^damage/i.test(word) ? "; " : " ";
      text += word;
      last = to;
    }
    return {text, last};
  }

  // ---- Guesses ----
  const sum = parts => parts.reduce((total, part) => total + part.amount, 0);
  const amounts = parts => parts.map(part => part.amount + (part.type ? " " + part.type : "")).join(" and ");
  const list = items => items.length < 3 ? items.join(" and ") : items.slice(0, -1).join(", ") + " and " + items.at(-1);
  // Damage the DM typed for this turn, so a guess for it goes away by itself.
  const typed = (turn, amount, ids, heal) => (room.combat.log || []).filter(entry => entry.kind === (heal ? "heal" : "damage") && (!heal || Boolean(entry.temp) === heal.temp) && entry.round === +turn.key.split("/")[1]
    && entry.by?.id === turn.row && entry.amount === amount && (!ids.length || ids.includes(entry.to?.id) || ids.includes(rowFor(entry.to)?.id))).length;
  const rowFor = named => named && (rowOf(named.id) || room.combat.rows.find(row => row.damage_recipient && row.damage_recipient === named.member_id));

  // Descriptions such as "the guy in front of me" and "the big guy", as names. The map moves on
  // during a turn, so once something was dealt they keep meaning who they meant then.
  const struckBy = (row, by) => (room.combat.log || []).filter(entry => entry.kind === "damage" && (by ? entry.by?.id === row.id : rowFor(entry.to)?.id === row.id)).map(entry => rowFor(by ? entry.to : entry.by)).filter(other => other && isEnemy(other) !== isEnemy(row)).at(-1);
  function pointing(turn, actor, text) {
    const enemyTurn = isEnemy(actor), vitals = row => room.members?.find(member => member.member_id === row.damage_recipient)?.inspection?.vitals;
    const seen = new Set(turn.choices.flatMap(choice => (choice.dealt || []).map(one => one.id)));
    // Players only mean what they can see.
    const rows = cast.filter(row => !row.lair && (standing(row) || seen.has(row.id)) && (enemyTurn || !row.enemy || row.guest || row.enemy.revealed || row === actor));
    const creature = row => {
      const stats = row.enemy?.template?.monster?.stats, hp = row.enemy || vitals(row) || {}, [top, bottom] = String(stats?.challenge ?? "").split("/");
      const role = row.guest ? row.enemy?.guest?.class : room.members?.find(member => member.member_id === row.damage_recipient)?.look?.class;
      return {name: row.name, role: role || "", conditions: fight.conditions(row), place: room.combat.places?.find(place => place.row === row.id), size: stats?.size, challenge: top === "" ? undefined : top / (bottom || 1), hp: hp.hp ?? hp.current_hp, max: hp.max_hp, pet: row.pet};
    };
    const side = own => rows.filter(row => (isEnemy(row) === enemyTurn) === own).map(creature);
    const context = {foes: side(false), friends: side(true), actor: actor.name, enemyTurn, struck: struckBy(actor, true)?.name || ""};
    const key = JSON.stringify([text, context, [...turn.settled]]);
    if (turn.pointed?.key === key) return turn.pointed;
    const hits = name => { const row = rows.find(row => row.name === name); return row && struckBy(row, true)?.name || ""; };
    const hitBy = name => { const row = rows.find(row => row.name === name); return row && struckBy(row, false)?.name || ""; };
    return turn.pointed = {key, ...tableTalk.pointed(text, {...context, hitBy, hits, settled: turn.settled})};
  }

  function guesses() {
    const out = [];
    if (!board() || !view) return out;
    for (const turn of turns.slice(-2)) {
      const actor = rowOf(turn.row);
      if (!actor) continue;
      const {text: spokenText, last} = said(turn);
      if (!spokenText) continue;
      const enemyTurn = isEnemy(actor);
      // "I attack with my cannon" isn't an attack on it, so on a player's turn their own stay out.
      const mine = row => !enemyTurn && row.pet && row.member_id === (actor.damage_recipient || actor.member_id);
      const {text: whole, found: described} = pointing(turn, actor, companionsIn(spokenText, false));
      const rows = cast.filter(standing);
      const foes = rows.filter(row => isEnemy(row) !== enemyTurn).sort((a, b) => Boolean(a.pet) - Boolean(b.pet)), friends = rows.filter(row => isEnemy(row) === enemyTurn);
      const named = side => side.map(row => ({name: row.name, id: row.id}));
      // Someone who has just gone down is still who the last hit was on.
      const down = cast.filter(row => !standing(row) && !row.lair && isEnemy(row) !== enemyTurn && turn.choices.some(choice => choice.dealt?.some(one => one.id === row.id)));
      const settled = last !== null && view.heard - last > 1.1;
      // Damage somebody halved out loud goes without its type, so the app doesn't halve it again.
      const names = side => side.map(row => row.name), found = hit => {
        const rows = hit.targets.map(target => cast.find(row => row.name === target.name)).filter(Boolean);
        return {parts: hit.scaled ? hit.parts.map(part => ({...part, type: null})) : hit.parts, scaled: hit.scaled, rows, each: hit.targets.all || rows.length === 1};
      };
      // Someone else's opportunity attack is read by itself, with the sides turned around.
      const {text, asides} = tableTalk.asides(whole, {theirs: names([...foes, ...down]), ours: names(friends), enemyTurn});
      const hits = tableTalk.read(enemyTurn ? companionsIn(text, true) : text, named([...foes, ...down]), names(friends.filter(row => !mine(row))), {settled, actor: actor.name, enemyTurn}).map(found);
      // It is mostly against whoever is moving, so that is the guess when nobody was named.
      const struck = asides.flatMap(aside => tableTalk.read(enemyTurn ? aside.text : companionsIn(aside.text, true), named(friends), names(foes), {settled: settled || aside !== asides.at(-1) || !whole.endsWith(aside.text), actor: aside.by, enemyTurn: !enemyTurn})
        .map(hit => ({...found(hit), by: aside.by || "Someone"})).map(hit => hit.rows.length ? hit : {...hit, rows: [actor], each: true}));
      // An area's damage is dealt from its own card.
      for (let i = hits.length - 1; i >= 0; i--) if (fromArea(turn, hits[i].parts)) hits.splice(i, 1);
      const common = {turn, actor, foes, described, others: friends.filter(row => row !== actor)};
      const answer = (list, choices, kind, common, all = choices) => {
        steady(turn, kind, list);
        // Pair what the DM already answered with the hits still heard. A changed amount is a correction.
        const left = [...list], answered = [];
        for (const choice of choices) {
          const same = left.findIndex(hit => sum(hit.parts) === choice.amount);
          if (same >= 0) left.splice(same, 1); else answered.push(choice);
        }
        for (const hit of left) {
          const order = list.indexOf(hit), was = answered.find(choice => choice.order === order && choice.dealt), amount = sum(hit.parts);
          if (!was && typed(turn, amount, hit.rows.map(row => row.id), kind === "heal" && hit) > all.filter(choice => choice.amount === amount).reduce((n, choice) => n + Math.max(1, choice.dealt?.length || 0), 0)) {
            choices.push({order, amount});
            continue;
          }
          out.push({...common, kind, choices, hit, order, was});
        }
      };
      const all = [...turn.choices, ...turn.reacted];
      answer(hits, turn.choices, "hit", common, all);
      answer(struck, turn.reacted, "reaction", {...common, foes: friends, others: foes}, all);
      // Healing reaches anyone. Only a player's sheet and the DM's own word keep temporary HP.
      const able = temp => cast.filter(row => !row.lair && (row.pet || row.damage_recipient || row.guest || row.enemy && !temp));
      // Only a player's own sheet counts temporary HP from a cannon, never the cannon.
      const gun = row => row.pet && /cannon/i.test(row.name);
      const mends = tableTalk.mends(companionsIn(text, true, enemyTurn ? "" : actor.owner || actor.name), {creatures: named(able(false)), side: friends.filter(row => !row.pet).map(row => row.name), actor: actor.name, settled}).map(mend => {
        const near = mend.range && fight.inRange(actor);
        const targets = mend.targets.filter(target => !(mend.temp && gun(cast.find(row => row.name === target.name) || {})));
        const rows = able(mend.temp).filter(row => targets.some(target => target.name === row.name) && (!near?.size || near.has(row.id)));
        return {parts: [{amount: mend.amount}], temp: mend.temp, rows, near: Boolean(near?.size), range: mend.range, each: mend.targets.all || rows.length === 1, named: targets.length > 0};
      }).filter(mend => mend.rows.length || !mend.named);
      answer(mends, turn.healed, "heal", common);
    }
    return out;
  }

  // ---- Saves, conditions and the end of the turn ----
  // The saves said since the area before it was applied fill in this one's card.
  function hearSaves() {
    const turn = turns.at(-1);
    if (!turn?.key || !view) return;
    const open = fight.areas();
    for (const [id, area] of turn.areas) if (!area.done && !open.some(other => other.id === id)) { area.done = true; turn.savesFrom = view.words?.at(-1)?.[1] ?? turn.savesFrom; }
    for (const area of open) if (!turn.areas.has(area.id)) {
      const all = area.amounts.reduce((a, b) => a + b, 0);
      turn.areas.set(area.id, {amounts: [all, ...area.amounts, ...area.targets.length ? [Math.floor(all / 2)] : []]});
    }
    const area = open.find(area => area.targets.length);
    if (!area) return;
    const {text, last} = said(turn, turn.savesFrom);
    const outcomes = tableTalk.saves(text, {creatures: area.targets, settled: last !== null && view.heard - last > 1.1});
    for (const target of area.targets) if (outcomes.has(target.name)) fight.setSave(area.id, target.id, outcomes.get(target.name));
  }
  const fromArea = (turn, parts) => [...turn.areas.values()].some(area => area.amounts.includes(sum(parts)));
  function changes() {
    const out = [];
    if (!board() || !view) return out;
    for (const turn of turns.slice(-2)) {
      const actor = rowOf(turn.row), {text: spokenText, last} = said(turn);
      if (!actor || !spokenText) continue;
      const {text} = pointing(turn, actor, spokenText);
      // Read against everyone, so an answer still counts after somebody goes down.
      const rows = room.combat.rows.filter(row => !row.lair && (row.enemy || row.damage_recipient));
      for (const change of tableTalk.conditions(text, {creatures: rows.map(row => ({name: row.name})), actor: actor.name, settled: last !== null && view.heard - last > 1.1})) {
        const key = JSON.stringify([change.on, change.names, change.nth]);
        if (turn.changed.has(key)) continue;
        const targets = change.targets.map(target => rows.find(row => row.name === target.name)).filter(row => row && standing(row));
        const open = (change.targets.length || !change.on ? targets : rows.filter(row => row !== actor && standing(row))).map(row => ({row, names: change.names.filter(name => { const now = fight.condition(row, name); return now.has !== change.on && now.can; })})).filter(one => one.names.length);
        // Already so: it was typed, or the sheet did it. Cleared by hand later, it isn't asked again.
        if (!open.length) { turn.changed.add(key); continue; }
        out.push({turn, key, actor, on: change.on, open, sure: targets.length === 1});
      }
    }
    return out;
  }
  function ending() {
    const turn = turns.at(-1), now = board(), press = now && view && fight.nextTurn();
    if (!press || !turn?.key || turn.key !== now.id + "/" + now.round + "/" + now.current) return null;
    const actor = rowOf(turn.row), {text, last} = said(turn);
    if (!actor || !text) return null;
    const count = tableTalk.ends(text, {creatures: room.combat.rows.filter(row => !row.lair).map(row => ({name: row.name})), actor: actor.name, settled: last !== null && view.heard - last > 1.1});
    return count > turn.ended ? {turn, actor, count, press} : null;
  }
  async function alter({turn, key, on}, {row, names}) {
    turn.changed.add(key);
    draw(true);
    for (const name of names) if (!await fight.setCondition(row.id, name, on)) { turn.changed.delete(key); break; }
    draw(true);
  }

  // The latest words are reread and can come out differently for a moment. A hit that has stood for
  // a few reads stays until something else takes its place, so its button doesn't slip away.
  function steady(turn, kind, hits) {
    const stood = turn.stood[kind] ||= [];
    hits.forEach((hit, i) => {
      const shape = JSON.stringify([hit.parts, hit.temp, hit.rows.map(row => row.id)]), was = stood[i];
      if (was?.shape === shape) { was.hit = hit; if (was.heard !== view.heard) { was.heard = view.heard; was.reads++; } }
      else stood[i] = {shape, hit, heard: view.heard, reads: 1};
    });
    for (let i = hits.length; stood[i]?.reads > 2; i++) hits.push(stood[i].hit);
  }

  async function deal(guess, rows) {
    const {choices, hit, order, was} = guess, amount = sum(hit.parts), choice = {order, amount, dealt: []};
    // Answered before it is sent, so a second press can't deal it twice.
    const drop = one => { const at = choices.indexOf(one); if (at >= 0) choices.splice(at, 1); draw(true); };
    choices.push(choice);
    draw(true);
    for (const row of was && was.dealt ? [...was.dealt].reverse() : []) if (!await fight.takeBack(row)) { drop(choice); return; }
    if (was) drop(was);
    for (const row of rows) {
      const done = await (guess.kind === "heal" ? fight.heal(row.id, amount, hit.temp) : fight.deal(row.id, hit.parts));
      if (done) choice.dealt.push(done);
    }
    if (!choice.dealt.length) drop(choice);
    // A description that fitted several creatures is now the one that was picked.
    else for (const {key, names} of guess.described) if (!guess.turn.settled.has(key) && names.length) guess.turn.settled.set(key, names.length > 1 && rows.length === 1 && names.includes(rows[0].name) ? [rows[0].name] : names);
    draw(true);
  }

  // ---- Spells and abilities ----
  const loggedAlready = (by, name, round) => (room.combat.log || []).filter(entry => entry.kind === "spell" && entry.round === round && entry.by?.id === by && entry.spell.toLowerCase() === name.toLowerCase()).length;
  function abilities() {
    const asks = [];
    if (!board() || !view) return asks;
    for (const turn of turns.slice(-2)) {
      const actor = rowOf(turn.row), {text: spokenText} = said(turn);
      if (!actor || !spokenText) continue;
      const {text} = pointing(turn, actor, spokenText);
      const rows = room.combat.rows.filter(row => !row.lair), round = +turn.key.split("/")[1];
      for (const used of tableTalk.abilities(text, {own: fight.names(actor), rules, creatures: rows.map(row => ({name: row.name})), actor: actor.name})) {
        const by = rows.find(row => row.name === used.by) || actor;
        // A reaction is read against its own sheet.
        const mine = by === actor ? [] : tableTalk.abilities(text, {own: fight.names(by), rules, creatures: rows.map(row => ({name: row.name})), actor: actor.name}).filter(other => other.by === used.by && other.sure);
        const name = mine[0]?.name || used.name, sure = used.sure || mine.length > 0;
        const to = used.targets.map(target => rows.find(row => row.name === target.name)?.id).filter(Boolean);
        const key = by.id + "/" + name, note = turn.noted.get(key);
        if (note) {
          // The target was said a moment later.
          if (note.id && !note.to.length && to.length && !note.busy) { note.busy = true; unlog(note).then(ok => { if (ok) return log(turn, key, by.id, name, to); note.busy = false; }); }
          continue;
        }
        if (!sure && isEnemy(by)) continue;
        // Wait until the words have stopped changing.
        const shape = key + "/" + to, seen = turn.waiting.get(shape);
        if (!seen) { turn.waiting.set(shape, performance.now()); continue; }
        if (performance.now() - seen < 1200) continue;
        if (loggedAlready(by.id, name, round)) { turn.noted.set(key, {to}); continue; }
        if (sure) log(turn, key, by.id, name, to);
        else asks.push({turn, key, by, name, to});
      }
    }
    return asks;
  }
  async function log(turn, key, by, name, to) {
    const note = {id: crypto.randomUUID(), by, name, to, at: performance.now(), busy: true};
    turn.noted.set(key, note);
    if (!await fight.note({kind: "note_ability", id: note.id, by, name, to})) turn.noted.delete(key);
    note.busy = false;
    draw(true);
  }
  async function unlog(note) {
    if (!await fight.note({kind: "drop_note", id: note.id})) return false;
    note.id = null;
    draw(true);
    return true;
  }

  // ---- What the DM sees ----
  // Healing or temporary HP: a guess like a hit's, where anyone in a group can be left out.
  // Which words a target comes from, when it wasn't named.
  const kept = row => row?.pet && row.owner && !row.shown ? row.owner + "'s companion · " : "";
  const meant = ({hit, described}) => { const from = described.findLast(one => one.names.length && hit.rows.length && hit.rows.every(row => one.names.includes(row.name))); return from ? "“" + from.said + "” · " : hit.each && hit.rows.length === 1 ? kept(hit.rows[0]) : ""; };
  function healing(guess, press, yes) {
    const {hit, was, actor, foes, others} = guess, amount = sum(hit.parts), what = hit.temp ? amount + " temp HP" : amount + " healing";
    const lead = was ? "Make that " : "", tools = make("div", {className: "dm-heard-tools"});
    let say = lead + what + " to who?", note = meant(guess) + actor.name + "'s turn";
    if (hit.each && hit.rows.length === 1) {
      say = lead + what + " to " + shown(hit.rows[0]) + "?";
      tools.append(yes(was ? "Change it" : hit.temp ? "Give it" : "Heal", () => deal(guess, hit.rows), say));
    } else if (hit.each && hit.rows.length) {
      say = lead + what + " each?";
      note = hit.near ? "In the cannon's range on the map" : hit.range ? "Press anyone who is out of range" : "Press anyone to leave out";
      const out = guess.turn.out ||= new Set(), key = row => guess.order + "/" + row.id;
      const go = yes(was ? "Change it" : hit.temp ? "Give it" : "Heal", () => deal(guess, hit.rows.filter(row => !out.has(key(row)))), say);
      const check = () => { go.disabled = hit.rows.every(row => out.has(key(row))); };
      for (const row of hit.rows) {
        const one = button(shown(row), () => { if (!out.delete(key(row))) out.add(key(row)); one.setAttribute("aria-pressed", String(!out.has(key(row)))); check(); }, "dm-heard-one");
        one.setAttribute("aria-pressed", String(!out.has(key(row))));
        tools.append(one);
      }
      check();
      tools.append(go);
    } else for (const row of hit.rows.length ? hit.rows : [actor, ...others, ...hit.temp ? [] : foes].filter(row => row.damage_recipient || row.guest || row.pet && !hit.temp || row.enemy && !hit.temp)) tools.append(button(shown(row), press(() => deal(guess, [row]))));
    tools.append(button("No", press(() => { guess.choices.push({order: guess.order, amount}); draw(true); }), "dm-heard-no"));
    return make("li", {className: "dm-heard-hit dm-heard-heal"}, make("span", {}, make("strong", {textContent: say}), make("small", {textContent: note})), tools);
  }
  function draw(force) {
    hearSaves();
    const hits = guesses(), asks = abilities(), states = changes(), end = ending();
    const notes = turns.slice(-2).flatMap(turn => [...turn.noted.values()]).filter(note => note.id && performance.now() - note.at < 20000).slice(-2);
    const shape = JSON.stringify([hits.map(g => [g.turn.key, g.kind, g.order, g.hit.parts, g.hit.temp, g.hit.range, g.hit.near, g.hit.rows.map(row => row.id), g.hit.each, Boolean(g.was)]), asks.map(a => [a.key, a.to]), notes.map(n => [n.id, n.to]),
      states.map(s => [s.turn.key, s.key, s.open.map(one => [one.row.id, one.names])]), end && [end.turn.key, end.count]]);
    if (!force && shape === drawn) return;
    drawn = shape;
    // A guess that changed under the pointer waits a moment before it can be pressed. One that is
    // only drawn again beside something new doesn't.
    const now = performance.now(), was = asked;
    asked = new Map();
    let since = now;
    const about = question => { since = was.get(question) ?? now; asked.set(question, since); };
    const press = act => { const from = since; return () => { if (performance.now() - from > 250) act(); }; };
    const yes = (text, act, asked) => { const node = button(text, press(act), "dm-primary dm-heard-yes"); node.dataset.asked = asked; return node; };
    const lines = hits.map(guess => {
      about(JSON.stringify([guess.turn.key, guess.kind, guess.order, guess.hit.parts, guess.hit.rows.map(row => row.id), Boolean(guess.was)]));
      if (guess.kind === "heal") return healing(guess, press, yes);
      const {hit, was, actor, foes, others} = guess, sure = hit.each && hit.rows.length > 0;
      const say = sure ? (was ? "Make that " : "") + amounts(hit.parts) + (hit.rows.length > 1 ? " each" : "") + " to " + list(hit.rows.map(shown)) + "?"
        : (was ? "Make that " : "") + amounts(hit.parts) + " to who?";
      const tools = make("div", {className: "dm-heard-tools"});
      if (sure) tools.append(yes(was ? "Change it" : "Deal it", () => deal(guess, hit.rows), say));
      else {
        for (const row of hit.rows.length ? hit.rows : foes) tools.append(button(shown(row), press(() => deal(guess, [row]))));
        const more = button("Someone else…", press(() => more.replaceWith(...[...foes, ...others].filter(row => !hit.rows.includes(row)).map(row => button(shown(row), () => deal(guess, [row]))))));
        if (hit.rows.length) tools.append(more);
      }
      tools.append(button("No", press(() => { guess.choices.push({order: guess.order, amount: sum(hit.parts)}); draw(true); }), "dm-heard-no"));
      return make("li", {className: "dm-heard-hit"}, make("span", {}, make("strong", {textContent: say}), make("small", {textContent: meant(guess) + (hit.scaled ? (hit.scaled < 1 ? "Halved" : "Doubled") + " · " : "") + (hit.by ? hit.by + "'s opportunity attack" : actor.name + "'s turn")})), tools);
    });
    const target = to => to.length ? " on " + list(to.map(id => rowOf(id)?.name || "?")) : "";
    for (const ask of asks) { about(ask.key + "/" + ask.to); lines.push(make("li", {}, make("span", {}, make("strong", {textContent: "Log “" + ask.name + "”" + target(ask.to) + " for " + ask.by.name + "?"})),
      make("div", {className: "dm-heard-tools"}, yes("Log it", () => log(ask.turn, ask.key, ask.by.id, ask.name, ask.to), ask.key), button("No", press(() => { ask.turn.noted.set(ask.key, {to: ask.to}); draw(true); }), "dm-heard-no")))); }
    for (const state of states) {
      about(state.turn.key + state.key);
      const tools = make("div", {className: "dm-heard-tools"}), one = state.open[0], what = list(one.names);
      const say = !state.sure ? (state.on ? "Who is " + what + "?" : "Who is no longer " + what + "?") : one.row.name + (state.on ? " is " : " is no longer ") + what + "?";
      if (state.sure) tools.append(yes(state.on ? "Put it on" : "Take it off", () => alter(state, one), say));
      else for (const one of state.open) tools.append(button(one.row.name, press(() => alter(state, one))));
      tools.append(button("No", press(() => { state.turn.changed.add(state.key); draw(true); }), "dm-heard-no"));
      const immune = state.on && state.sure && one.names.some(name => fight.condition(one.row, name).immune);
      lines.push(make("li", {className: "dm-heard-hit"}, make("span", {}, make("strong", {textContent: say}), make("small", {textContent: immune ? "Its stat block says it's immune" : state.actor.name + "'s turn"})), tools));
    }
    // Last, so Space deals what is still open before the turn goes on.
    if (end) {
      const key = end.turn.key + "/end/" + end.count, done = () => { end.turn.ended = end.count; draw(true); };
      about(key);
      const next = yes("Next Turn", () => { done(); end.press(); }, key);
      next.classList.add("dm-heard-last");
      lines.push(make("li", {className: "dm-heard-hit"}, make("span", {}, make("strong", {textContent: "End " + end.actor.name + "'s turn?"})), make("div", {className: "dm-heard-tools"}, next, button("No", press(done), "dm-heard-no"))));
    }
    for (const note of notes) lines.push(make("li", {className: "dm-heard-note"}, make("span", {}, (rowOf(note.by)?.name || "?") + ": " + note.name + target(note.to) + ". Logged."), button("Undo", () => unlog(note))));
    heard.replaceChildren(...lines);
    heard.hidden = !lines.length;
  }

  // ---- Listening ----
  const microphoneProblem = dashboardMicrophone.problem;
  const begin = (hear, ended) => dashboardMicrophone.begin({rate: 16000, hear, ended});

  let queue = [], sending = false;
  function hear(samples, peak) {
    if (peak > 0.02) loud = performance.now();
    // Only the one in view moves.
    if (dialog.open) el("dm-voice-level").value = Math.min(1, peak * 1.4);
    else open.style.setProperty("--level", Math.min(1, peak * 1.6).toFixed(1));
    if (teaching) { teaching(samples, peak); return; }
    queue.push(samples);
    captured += samples.length;
    pieceAt = performance.now();
    pass();
  }
  async function pass() {
    if (sending || !queue.length || !microphone) return;
    sending = true;
    const upTo = captured, pieces = queue.splice(0), audio = new Int16Array(pieces.reduce((size, piece) => size + piece.length, 0));
    pieces.reduce((at, piece) => { audio.set(piece, at); return at + piece.length; }, 0);
    const actor = rowOf(board()?.current), keep = !actor || naming ? [] : isEnemy(actor) ? [DM] : [DM, owner(actor)];
    try {
      const next = await call("audio", audio, {since: Math.max(0, turns.at(-3)?.from || 0), keep: keep.join("/")});
      if (!microphone) return;
      if (next.step === "listening") { view = {...next, raw: next.words, words: spelled(next.words), captured: upTo}; helper.step = next.step; }
      else if (next.step === "off") { names = ""; await hearNames(); }
      else if (next.step === "failed") { stop(next.error); return; }
      update();
    } catch (error) { if (microphone) stop(error.message); }
    finally { sending = false; if (queue.length) pass(); }
  }
  // Everyone's name without its number, players first.
  const base = name => name.replace(/\s+\d+$/, "");
  const called = () => [...new Set([...(room?.combat?.rows || [])].filter(row => !row.lair).sort((a, b) => isEnemy(a) - isEnemy(b)).map(row => base(row.name)))];
  function spelled(words) {
    const here = [...new Set([...called(), ...cast.filter(row => row.pet).map(row => base(row.name))])];
    // A name also counts the way it is written, so "Edwig" beside "hits" is Eggwig without teaching.
    const book = here.map(name => ({name, heard: [...spoken[name] || [], name.toLowerCase().replace(/[^a-z]/g, "")]}));
    return tableTalk.respell(words, book, here);
  }
  // The recognizer leans towards the names in this fight and what the current creature can do.
  async function hearNames() {
    const actor = rowOf(board()?.current);
    const next = JSON.stringify([...new Set([...cast.map(row => row.name), ...(actor ? fight.names(actor) : [])])].filter(name => name.length > 2).slice(0, 150));
    if (next === names) return;
    names = next;
    helper = await call("open", JSON.parse(next));
  }
  // While the session is recorded, listening comes and goes with the fight (R262). Whatever the DM
  // presses in between counts until the next fight.
  async function keepUp() {
    const now = Boolean(board()) && !room.ended && sessionRecording.on() && dmSettings.get("listen");
    if (now === fighting) return;
    fighting = now;
    if (!now) {
      // Recording that stops in the middle of a fight leaves listening alone.
      if (microphone && !board() && !teaching && !naming) stop();
      return;
    }
    if (microphone) return;
    try { helper = await call("status"); } catch { return; }
    // It never interrupts a fight to offer the download.
    if (fighting && ["off", "failed"].includes(helper.step) && !helper.bytes) start(true);
  }
  document.addEventListener("session-recording", keepUp);
  // Ticked beside the recording. It only needs a window when there is something to download.
  document.addEventListener("listen-chosen", async () => { try { helper = await call("status"); if (helper.bytes) show(); } catch {} });
  async function start(quietly) {
    if (microphone) return;
    problem = "";
    if (helper.step === "missing" || helper.step === "fetching" || helper.step === "unpacking" || helper.step === "unavailable") { show(); return; }
    // The microphone comes first: a browser only opens its window straight after a press.
    const waiting = microphone = {stop() {}};
    render();
    try {
      const started = await begin(hear, () => stop("The microphone stopped. Press Listen to start again."));
      if (microphone !== waiting) { started.stop(); return; }
      microphone = started;
      view = null; turns = []; hushed = []; names = ""; queue = []; captured = 0; loud = performance.now();
      if (!rules.length) fight.rules().then(found => { rules = found; }).catch(() => {});
      follow();
      await hearNames();
    } catch (error) { if (microphone) { stop(microphoneProblem(error)); if (quietly !== true) show(); } }
    render();
  }
  function stop(why = "") {
    microphone?.stop();
    microphone = null;
    view = null; turns = []; queue = [];
    problem = why;
    open.style.removeProperty("--level");
    call("close").then(state => { helper = state; render(); }).catch(() => {});
    draw(true);
    render();
  }
  function update() {
    if (!microphone) return;
    follow();
    hearNames().catch(() => {});
    draw();
    render();
  }

  // ---- The set-up window ----
  const megabytes = bytes => Math.round(bytes / 1e6);
  const people = () => [DM, ...new Set((room?.combat?.rows || []).filter(row => !isEnemy(row) && !row.lair && (row.damage_recipient || row.guest)).map(owner)
    .concat((room?.members || []).filter(member => member.member_id !== room.self_id).map(member => member.name)))];
  let peopleDrawn = "";
  // Several times a second, so what already says the right thing is left alone.
  const tell = (id, text) => { const node = typeof id === "string" ? el(id) : id; if (node.textContent !== text) node.textContent = text; };
  function render() {
    const on = Boolean(microphone), ready = ["off", "starting", "listening", "failed"].includes(helper.step) && !(helper.step === "failed" && helper.bytes);
    const silence = on ? performance.now() - loud : 0, quiet = silence > 8000;
    open.hidden = !dmSettings.get("listen") || !room?.combat || room.ended;
    if (open.getAttribute("aria-pressed") !== String(on)) open.setAttribute("aria-pressed", String(on));
    tell(open, !on ? "Listen" : helper.step === "listening" ? "Listening" : "Starting…");
    const title = on ? "Stop listening" : "Hear damage and abilities said at the table", trouble = String(Boolean(problem) || silence > 60000);
    if (open.title !== title) open.title = title;
    if (open.dataset.problem !== trouble) open.dataset.problem = trouble;
    el("dm-voice-missed").hidden = open.hidden || !on || helper.step !== "listening";
    if (!dialog.open) return;
    const fetching = helper.step === "fetching" || helper.step === "unpacking";
    el("dm-voice-setup").hidden = ready;
    el("dm-voice-ready").hidden = !ready;
    el("dm-voice-fetch").hidden = fetching || helper.step === "unavailable";
    tell("dm-voice-fetch", helper.step === "failed" ? "Try again" : "Download it");
    el("dm-voice-progress").hidden = !fetching;
    if (helper.step === "fetching") el("dm-voice-progress").value = helper.done / helper.bytes; else el("dm-voice-progress").removeAttribute("value");
    tell("dm-voice-setup-note", helper.step === "unavailable" ? "Listening isn't available on this kind of computer."
      : helper.step === "failed" ? "The download didn't finish. Check the internet connection, and that this computer has " + megabytes(helper.bytes * 2) + " MB free, then try again."
      : helper.step === "fetching" ? megabytes(helper.done) + " of " + megabytes(helper.bytes) + " MB" : helper.step === "unpacking" ? "Unpacking. This can take a minute."
      : "It needs a free speech recognizer that runs on this computer: a one-time download of about " + megabytes(helper.bytes || 0) + " MB.");
    tell("dm-voice-toggle", on ? "Stop listening" : "Start listening");
    el("dm-voice-toggle").hidden = !ready;
    el("dm-voice-toggle").disabled = Boolean(teaching || naming);
    renderNames();
    el("dm-voice-kept").hidden = !missed.length;
    tell("dm-voice-kept-count", missed.length + (missed.length === 1 ? " missed moment" : " missed moments") + " kept, as words only.");
    tell("dm-voice-said", !on ? "" : quiet ? "It's very quiet. Move the microphone closer, or pick another one."
      : (view?.slow ? "This computer is too busy to tell voices apart, so it hears everyone. " : "") + (view?.words?.length ? "Heard: " + view.words.slice(-14).map(word => word[2]).join(" ") : "Say something to check it."));
    tell("dm-voice-problem", problem || (helper.step === "failed" && !helper.bytes ? helper.error : ""));
    const known = helper.people || [], key = JSON.stringify([people(), known, Boolean(teaching || naming)]);
    if (key === peopleDrawn) return;
    peopleDrawn = key;
    el("dm-voice-people").replaceChildren(...people().map(who => {
      const has = known.includes(who), row = make("li", {}, make("span", {textContent: who === DM ? "You, the DM" : who}), make("small", {textContent: has ? "Voice known" : ""}));
      row.append(Object.assign(button(has ? "Teach again" : "Teach", () => teach(who)), {disabled: Boolean(teaching || naming)}));
      if (has) row.append(Object.assign(button("Forget", async () => { helper = {...await call("forget", null, {who}), step: helper.step}; render(); }), {disabled: Boolean(teaching || naming)}));
      return row;
    }));
  }
  async function poll() {
    clearTimeout(polling);
    try { const state = await call("status"); helper = state; } catch {}
    render();
    if (dialog.open) polling = setTimeout(poll, ["fetching", "unpacking"].includes(helper.step) ? 500 : 2000);
  }
  function show() { if (!dialog.open) dialog.showModal(); peopleDrawn = namesDrawn = ""; poll(); }

  // ---- Names, the way this group says them ----
  let namesDrawn = "";
  function renderNames() {
    const all = called(), key = JSON.stringify([all, spoken, Boolean(teaching || naming)]);
    if (key === namesDrawn) return;
    namesDrawn = key;
    for (const id of ["dm-voice-names-title", "dm-voice-names-hint"]) el(id).hidden = !all.length;
    const busy = Boolean(teaching || naming);
    el("dm-voice-names").replaceChildren(...all.map(name => {
      const known = Boolean(spoken[name]), item = make("li", {}, Object.assign(button(name + (known ? " ✓" : ""), () => teachName(name)), {disabled: busy,
        title: known ? "It also listens for: " + spoken[name].join(", ") + ". Press to add more." : "Teach it how your group says " + name}));
      item.firstChild.dataset.known = String(known);
      if (known) {
        const forget = Object.assign(button("×", () => { spoken = {...spoken}; delete spoken[name]; store(SPOKEN, spoken); render(); }), {disabled: busy, title: "Forget how " + name + " sounds"});
        forget.setAttribute("aria-label", forget.title);
        item.append(forget);
      }
      return item;
    }));
  }
  // One line with the name in four places. What the recognizer makes of it is what to listen for.
  async function teachName(name) {
    const box = el("dm-voice-teach"), bar = el("dm-voice-teach-bar"), note = el("dm-voice-teach-note"), lists = ["dm-voice-people", "dm-voice-names"].map(el);
    const was = Boolean(microphone);
    let cancelled = false, quiet = null;
    problem = "";
    naming = name;
    el("dm-voice-teach-line").textContent = "I attack " + name + " now. Does " + name + " get hit? " + name + " takes ten damage. " + name + " is up next.";
    note.textContent = "Getting ready…";
    bar.value = 0;
    box.hidden = false;
    for (const list of lists) list.hidden = true;
    el("dm-voice-teach-cancel").onclick = () => { cancelled = true; };
    render();
    try {
      if (!was) await start();
      while (!cancelled && microphone && !(helper.step === "listening" && view)) await new Promise(resolve => setTimeout(resolve, 100));
      // It isn't part of the fight, so nobody is asked to deal it.
      if (microphone && !cancelled) hushed.push(quiet = {from: clock(), to: Infinity});
      note.textContent = "Say this out loud, the way your group says the name. Everyone else stays quiet.";
      const until = performance.now() + 40000;
      let found = [];
      while (!cancelled && microphone && performance.now() < until) {
        const words = (view?.raw || []).filter(([from]) => from >= quiet.from), last = words.at(-1)?.[1];
        found = tableTalk.spellings(words.map(word => word[2]).join(" "));
        bar.value = Math.min(1, words.length / 17);
        // Settled: the words have stopped, and enough of the line was there.
        if (words.length > 9 && view.heard - last > 1.4) break;
        await new Promise(resolve => setTimeout(resolve, 150));
      }
      if (!cancelled && microphone) {
        if (found.length < 2) problem = "That didn't come through. Try again, a little slower.";
        else { spoken = {...spoken, [name]: [...new Set([...found, ...spoken[name] || []])].slice(0, 16)}; store(SPOKEN, spoken); }
      }
    } finally {
      if (quiet) quiet.to = clock() + .3;
      naming = null;
      box.hidden = true;
      for (const list of lists) list.hidden = false;
      const why = problem;
      if (!was && microphone) stop(why);
      render();
    }
  }

  // ---- What it got wrong ----
  // The DM's own record of a miss: the words of the last 20 seconds, what was offered for them and
  // what the turn came to. No sound. It stays here until the DM saves it as a file and sends it.
  function keepMiss() {
    const now = board(), turn = turns.at(-1), at = clock(), actor = now && rowOf(now.current);
    if (!view) return;
    const kept = {at: new Date().toISOString(), turn: actor?.name || null, creatures: (room?.combat?.rows || []).filter(row => !row.lair).map(row => ({name: row.name, enemy: isEnemy(row)})),
      asked: [...heard.querySelectorAll("li strong, li.dm-heard-note > span")].map(node => node.textContent), taught: Object.fromEntries(called().filter(name => spoken[name]).map(name => [name, spoken[name]]))};
    const button = el("dm-voice-missed"), round = now?.round, id = now?.id;
    button.textContent = "Kept";
    setTimeout(() => { button.textContent = "Missed it"; }, 1500);
    const words = () => { kept.words = (view?.raw || []).filter(([from]) => from >= at - 20 && from < at + 4); };
    words();
    missed = [...missed, kept].slice(-60);
    store(MISSED, missed);
    render();
    // The last words are still being read, and the DM has yet to put it right by hand.
    setTimeout(() => { if (view && turns.includes(turn)) words(); store(MISSED, missed); }, 5000);
    setTimeout(() => {
      if (room?.combat?.id === id) kept.dealt = (room.combat.log || []).filter(entry => entry.round === round && entry.by?.id === actor?.id && ["damage", "heal", "spell"].includes(entry.kind))
        .map(({kind, amount, temp, spell, to}) => ({kind, amount, temp, spell, to: [].concat(to || []).map(one => one.name)}));
      store(MISSED, missed);
    }, 30000);
  }
  function saveMisses() {
    const link = URL.createObjectURL(new Blob([JSON.stringify({roundtable: "missed words", moments: missed}, null, 1) + "\n"], {type: "application/json"}));
    Object.assign(document.createElement("a"), {href: link, download: "roundtable-missed-" + new Date().toISOString().slice(0, 10) + ".json"}).click();
    setTimeout(() => URL.revokeObjectURL(link), 1000);
  }

  // Eight seconds of one person reading one line.
  async function teach(who) {
    const pieces = [], box = el("dm-voice-teach"), bar = el("dm-voice-teach-bar"), note = el("dm-voice-teach-note");
    const LENGTH = 8 * 16000;
    let size = 0, borrowed = null, begun = false, finish, abandon;
    const done = new Promise((resolve, reject) => { finish = resolve; abandon = reject; });
    done.catch(() => {});
    problem = "";
    el("dm-voice-teach-line").textContent = SENTENCE;
    note.textContent = (who === DM ? "DM, read this" : who + ", read this") + " out loud, in your normal voice. Everyone else stays quiet.";
    bar.value = 0;
    box.hidden = false;
    // The line to read takes the list's place, so it is in view on a small screen.
    for (const id of ["dm-voice-people", "dm-voice-names"]) el(id).hidden = true;
    teaching = (samples, peak) => {
      // It starts by itself with the first words.
      if (!begun && peak < 0.03) return;
      begun = true;
      pieces.push(samples);
      size += samples.length;
      bar.value = size / LENGTH;
      if (size >= LENGTH) finish();
    };
    el("dm-voice-teach-cancel").onclick = () => abandon(null);
    render();
    try {
      if (!microphone) { borrowed = await begin(hear, () => abandon(new Error("The microphone stopped."))); }
      await done;
      const audio = new Int16Array(size);
      pieces.reduce((at, piece) => { audio.set(piece, at); return at + piece.length; }, 0);
      const step = helper.step;
      helper = {...await call("learn", audio, {who}), step};
    } catch (error) { if (error) problem = microphoneProblem(error); }
    teaching = null;
    borrowed?.stop();
    box.hidden = true;
    for (const id of ["dm-voice-people", "dm-voice-names"]) el(id).hidden = false;
    render();
  }

  open.onclick = () => microphone ? stop() : problem ? (show(), problem = "") : start();
  el("dm-voice-toggle").onclick = () => microphone ? stop() : start();
  el("dm-voice-fetch").onclick = async () => { problem = ""; try { helper = await call("fetch"); } catch (error) { problem = error.message; } poll(); };
  el("dm-voice-setup-open").onclick = () => { el("dm-settings").close(); show(); };
  el("dm-voice-missed").onclick = keepMiss;
  el("dm-voice-kept-save").onclick = saveMisses;
  el("dm-voice-kept-clear").onclick = () => { missed = []; store(MISSED, missed); render(); };
  el("dm-voice-close").onclick = () => dialog.close();
  dialog.addEventListener("close", () => { clearTimeout(polling); el("dm-voice-teach-cancel").onclick?.(); });
  dashboardMicrophone.changed(async () => { if (microphone) { stop(); await start(); } });
  document.addEventListener("dm-settings-change", () => { keepUp(); if (!dmSettings.get("listen") && microphone) stop(); render(); });
  if (dmSettings.get("listen")) poll();
  const setting = document.querySelector('[data-dm-setting="listen"]');
  setting?.addEventListener("change", () => { if (setting.checked) { el("dm-settings").close(); show(); } });
  return state => {
    room = state;
    cast = gather(state);
    if (room?.ended && microphone) stop();
    keepUp();
    if (microphone) update(); else render();
  };
}

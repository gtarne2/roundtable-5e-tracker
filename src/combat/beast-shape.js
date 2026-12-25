// R217, R218: turning into a beast with Wild Shape or Polymorph, and back. The shape is an effect
// on the character, so whatever ends it (the button, its time, concentration, a rest, Undo)
// brings the character back. effect.shape keeps what the way back needs:
//   2014         the beast's HP replace the character's, which wait in shape.own.
//   2024         the character keeps their HP and gets temporary HP: the druid level for Wild
//                Shape, the beast's HP for Polymorph, which ends when they are gone.
// The beasts come from content/rules/beasts.json, built by tools/build-beasts.cjs.
const beastShape = (() => {
  const byId = (id) => document.getElementById(id);
  const ABILITIES = ["str", "dex", "con", "int", "wis", "cha"];
  const NAMES = {str: "Strength", dex: "Dexterity", con: "Constitution", int: "Intelligence", wis: "Wisdom", cha: "Charisma"};
  const {clean} = playerTraits;
  let packs = null;
  const beasts = (rules) => (packs ||= JSON.parse(byId("roundtable-beasts").textContent))[rules === "2024" ? "2024" : "2014"];
  const rating = (cr) => cr.includes("/") ? 1 / Number(cr.split("/")[1]) : Number(cr);
  const modifier = (score) => Math.floor((score - 10) / 2);
  const signed = (value) => (value >= 0 ? "+" : "") + value;
  const whole = (text) => /^\s*[+−-]?\d+\s*$/.test(text ?? "") ? Number(String(text).replace("−", "-")) : null;

  const identity = document.querySelector(".identity")?.textContent || "";
  const level = Number(/lvl (\d+)/i.exec(identity)?.[1]) || 0;
  const druid = Number(/druid (\d+)/i.exec(identity)?.[1]) || (/druid/i.test(identity) ? level : 0);
  const wildShape = playerTraits.feature("Wild Shape");
  const moon = Boolean(playerTraits.feature("Circle Forms")) || /circle of the moon/i.test(identity);

  const current = (state) => effectControls.entries(state).find((effect) => effect.shape && effectControls.active(effect)) || null;
  /** The character's own HP while a 2014 beast's HP stand in for them, or null. */
  const kept = (state) => effectControls.entries(state).find((effect) => effect.shape?.on && effect.shape.own)?.shape.own || null;

  /** What this druid may turn into: {cr, fly, swim}. Polymorph goes by the target's level. */
  function limits(via, rules) {
    if (via === "spell") return {cr: level || Infinity, fly: true, swim: true};
    const cr = druid >= 8 ? 1 : druid >= 4 ? .5 : .25;
    return {cr: moon ? Math.max(1, Math.floor(druid / 3)) : cr, fly: druid >= 8, swim: rules === "2024" || druid >= 4};
  }
  const allowed = (beast, limit) => rating(beast.cr) <= limit.cr && (limit.fly || !/\bfly\b/.test(beast.speed)) && (limit.swim || !/\bswim\b/.test(beast.speed));

  function enter(state, effect) {
    const progress = state.progress, shape = effect.shape, hp = encounterTracker.hp(state);
    for (const other of effectControls.entries(state)) if (other !== effect && other.shape?.on) { other.ended = true; leave(state, other); }
    shape.on = true;
    const now = encounterTracker.hp(state) || hp || {current: shape.beast.hp, max: null, temporary: 0};
    if (shape.rules !== "2024") {
      shape.own = {current: now.current, max: now.max ?? null};
      progress.hp = {current: shape.beast.hp, max: shape.beast.hp, temporary: now.temporary || 0};
    } else progress.hp = {...now, temporary: Math.max(now.temporary || 0, shape.temporary)};
    previewEncounter.log(state, "effect", "Turned into " + effect.name);
  }
  function leave(state, effect) {
    const {shape} = effect, progress = state.progress;
    effect.ended = true;
    if (!shape.on) return;
    shape.on = false;
    const hp = encounterTracker.hp(state);
    if (shape.own) {
      progress.hp = {...shape.own, temporary: hp.temporary || 0};
      delete shape.own;
      if (progress.hp.current > 0) delete progress.deathSaves;
    } else if (shape.via === "spell" && hp?.temporary && hp.temporary <= shape.temporary) progress.hp = {...hp, temporary: 0};
    // Dropping the beast ends the spell, also for a caster who turned themselves.
    if (effect.linkedFocus != null && state.focus.active?.id === effect.linkedFocus) {
      previewEncounter.log(state, "effect", "Concentration ended · " + state.focus.active.name);
      state.focus.active = null;
      state.focus.pending = [];
    }
    previewEncounter.log(state, "effect", "Back from " + effect.name);
  }
  const drop = (state) => { const effect = current(state); if (effect) leave(state, effect); return Boolean(effect); };

  previewEncounter.reconcile((state) => {
    for (const effect of [...effectControls.entries(state)]) {
      if (!effect.shape) continue;
      const {shape} = effect, on = effectControls.active(effect);
      if (on && !shape.on) enter(state, effect);
      else if (!on && shape.on) leave(state, effect);
      if (!shape.on) continue;
      const hp = encounterTracker.hp(state), out = effectControls.incapacitated(state);
      if (hp?.current === 0 || shape.via === "spell" && shape.rules === "2024" && !hp?.temporary
        || shape.via === "wild" && out && (shape.rules === "2024" || /unconscious/i.test(out))) leave(state, effect);
    }
  });

  /** Damage that brings a 2014 beast to 0 HP: the character is back, and the rest carries over.
   *  Returns {left, name}, or null when the shape holds. */
  function burst(state, amount) {
    const effect = current(state), hp = encounterTracker.hp(state);
    if (!effect?.shape.own || !hp) return null;
    const left = amount - (hp.temporary || 0) - hp.current;
    if (left < 0) return null;
    state.progress.hp = {...hp, current: 0, temporary: 0};
    leave(state, effect);
    return {left, name: effect.name};
  }

  // Wild Shape keeps the mind and the training. Polymorph replaces everything.
  function abilityOf(shape, key) {
    const index = ABILITIES.indexOf(key), score = shape.beast.abilities?.[index];
    return Number.isInteger(score) && (shape.via === "spell" || index < 3) ? modifier(score) : null;
  }
  const tiles = new Map(ABILITIES.map((key) => {
    const tile = document.querySelector('.ability-tile[data-ability="' + NAMES[key] + '"]');
    return [key, {tile, own: tile?.querySelector("strong").textContent, check: tile?.dataset.check}];
  }));
  /** A number the shape replaces, as the sheet writes it, or null for the character's own. */
  function stat(state, key) {
    const shape = current(state)?.shape;
    if (!shape) return null;
    const {beast} = shape;
    if (key === "ac") {
      const hide = moon && shape.via === "wild" && shape.rules === "2024" ? 13 + (whole(tiles.get("wis").own) || 0) : 0;
      return beast.ac == null ? null : String(Math.max(beast.ac, hide));
    }
    if (key === "speed") return beast.speed ? beast.speed.replace(/^(\d+ ft\.)/, "$1 walk") : null;
    const bonus = abilityOf(shape, key);
    if (bonus === null) return null;
    const listed = beast.saves?.[ABILITIES.indexOf(key)] ?? bonus;
    if (shape.via === "spell") return signed(listed);
    const own = whole(layoutPreferences.sharedStat(key)), trained = own === null ? 0 : own - (whole(tiles.get(key).own) || 0);
    return signed(Math.max(bonus + trained, listed));
  }

  /** Puts the shape on. `run` in a transaction. */
  function take(state, via, beast) {
    const rules = state.focus?.rules === "2024" ? "2024" : "2014";
    const progress = state.progress ||= previewEncounter.emptyProgress();
    const focus = via === "spell" && clean(state.focus?.active?.name).endsWith("polymorph") ? state.focus.active : null;
    const seconds = via === "wild" ? Math.max(1, Math.floor(druid / 2)) * 3600 : 3600;
    (progress.effects ||= []).push({id: ++progress.sequence, name: beast.name, target: "owner", category: "condition",
      ...(focus ? {kind: "manual", remaining: null, linkedFocus: focus.id} : {kind: "seconds", remaining: seconds}),
      notes: (via === "wild" ? "Wild Shape" : "Polymorph") + ". No spells" + (via === "wild" && rules === "2024" && moon ? " except your Circle spells." : "."),
      shape: {via, rules, beast, temporary: via === "spell" ? beast.hp : moon ? 3 * druid : druid}});
    return "turning into " + beast.name;
  }

  // The list to choose from. Beasts used before come first.
  const dialog = byId("shape-dialog"), form = byId("shape-form"), list = byId("shape-list");
  const {via, search, every} = form.elements;
  const recent = () => sessionView.get("shapesUsed") || [];
  function choose(beast) {
    const source = via.value;
    sessionView.set("shapesUsed", [beast.name, ...recent().filter((name) => name !== beast.name)].slice(0, 6));
    dialog.close();
    previewEncounter.transact((state) => take(state, source, beast));
  }
  function fill() {
    const rules = previewEncounter.current().focus.rules, limit = limits(via.value, rules), used = recent();
    const words = search.value.trim().toLowerCase();
    const place = (beast) => { const at = used.indexOf(beast.name); return at < 0 ? used.length : at; };
    const found = beasts(rules).filter((beast) => beast.name.toLowerCase().includes(words) && (every.checked || allowed(beast, limit)))
      .sort((a, b) => place(a) - place(b) || rating(b.cr) - rating(a.cr) || a.name.localeCompare(b.name));
    list.replaceChildren(...found.map((beast) => {
      const button = Object.assign(document.createElement("button"), {type: "button", onclick: () => choose(beast)});
      button.append(Object.assign(document.createElement("strong"), {textContent: beast.name}),
        Object.assign(document.createElement("span"), {textContent: ["CR " + beast.cr, beast.hp + " HP", "AC " + beast.ac, beast.speed].join(" · ")}));
      return button;
    }));
    byId("shape-empty").hidden = found.length > 0;
    byId("shape-limit").textContent = Number.isFinite(limit.cr) ? "CR " + ({.25: "1/4", .5: "1/2"}[limit.cr] || limit.cr) + " or lower" + (limit.fly ? "" : limit.swim ? ", no flying" : ", no flying or swimming") : "";
  }
  function open(source) {
    via.options[0].disabled = via.options[0].hidden = !wildShape;
    via.value = source || (wildShape ? "wild" : "spell");
    search.value = "";
    every.checked = false;
    fill();
    if (!dialog.open) dialog.showModal();
    search.focus();
  }
  form.oninput = fill;
  form.onsubmit = (event) => {
    event.preventDefault();
    if (list.childElementCount === 1) list.firstElementChild.click();
  };
  byId("open-shape").onclick = () => { byId("options-more").open = false; open(); };
  byId("shape-other").onsubmit = (event) => {
    event.preventDefault();
    const {name, hp, ac} = event.currentTarget.elements;
    choose({name: name.value.trim(), hp: hp.valueAsNumber, ac: ac.value === "" ? null : ac.valueAsNumber, traits: [], actions: [], attacks: 1});
    event.currentTarget.reset();
  };
  /** Wild Shape was used from the sheet: ask for the beast once the use is saved. */
  function used(name) {
    if (clean(name) === "wild shape") setTimeout(() => open("wild"));
  }

  const panel = document.createElement("section");
  panel.id = "shape-panel";
  panel.hidden = true;
  byId("action")?.prepend(panel);
  const ownHp = Object.assign(document.createElement("small"), {id: "shape-own-hp", hidden: true});
  document.querySelector('.hp-card [data-stat="hp"]')?.closest(".hp-card").querySelector("h3")?.after(ownHp);

  /** Several attacks can share one action when the beast has Multiattack. */
  const left = (state, beast) => {
    const made = state.progress?.shapeAttacks;
    return made?.turn === (state.progress?.turnSequence || 0) && state.progress.current === "owner" ? Math.max(0, beast.attacks - made.count) : 0;
  };
  function strike(entry, card) {
    encounterTracker.update((progress, state) => {
      const effect = current(state);
      if (!effect) return false;
      const more = left(state, effect.shape.beast), turn = progress.turnSequence || 0;
      if (!more && !actionEconomy.spend(state, "owner", "action")) return false;
      progress.shapeAttacks = {turn, count: more ? progress.shapeAttacks.count + 1 : 1};
      buffReminders.keepRage(state, "attack");
      const {adjustment} = attackModifiers.forOption(card, state), type = combatTools.damageTypeIn(entry.damage);
      progress.lastAttack = {name: entry.name, roll: adjustment, source: "", turn, round: progress.active === false ? null : progress.round,
        sequence: ++progress.sequence, ...(type ? {damageType: type} : {}), ...weaponMastery.swing(state)};
      byId("encounter-status").textContent = "Recorded attack with " + entry.name + "." + turnNotes.acted(state);
      previewEncounter.log(state, "attack", ["Attack with " + entry.name, adjustment].filter(Boolean).join(" · "));
      return "attacking with " + entry.name;
    });
  }
  function attackRow(entry, state, beast) {
    const card = document.createElement("article");
    card.className = "shape-attack";
    const tools = document.createElement("div");
    tools.className = "option-execute";
    Object.assign(tools.dataset, {attackKind: "weapon", turnCost: "action", baseAttack: entry.attack, baseDamage: entry.damage || ""});
    card.append(tools);
    const {attackRoll, damageRoll, quarry} = attackModifiers.forOption(card, state);
    const button = Object.assign(document.createElement("button"), {type: "button", textContent: "Attack", onclick: () => strike(entry, card)});
    button.setAttribute("aria-label", "Attack with " + entry.name);
    const blocked = !left(state, beast) && actionEconomy.reason(state, "owner", "action");
    button.disabled = Boolean(blocked);
    button.title = blocked || "";
    tools.append(button);
    card.prepend(Object.assign(document.createElement("strong"), {textContent: entry.name, title: entry.text}),
      Object.assign(document.createElement("span"), {textContent: entry.reach || ""}),
      Object.assign(document.createElement("span"), {textContent: [attackRoll, damageRoll, quarry?.text].filter(Boolean).join(" · ")}));
    return card;
  }
  let signature = "";
  function render() {
    const state = previewEncounter.current(), effect = current(state), shape = effect?.shape, own = kept(state);
    document.body.toggleAttribute("data-shaped", Boolean(shape));
    ownHp.hidden = !shape;
    ownHp.textContent = shape ? effect.name + (own ? " · yours " + own.current + (own.max == null ? "" : " / " + own.max) : "") : "";
    for (const [key, {tile, own: value, check}] of tiles) {
      if (!tile) continue;
      const bonus = shape ? abilityOf(shape, key) : null;
      tile.querySelector("strong").textContent = bonus === null ? value : signed(bonus);
      tile.dataset.check = bonus === null ? check : shape.via === "spell" || whole(check) === null ? signed(bonus) : signed(bonus + whole(check) - (whole(value) || 0));
      tile.classList.toggle("in-shape", bonus !== null);
    }
    const progress = state.progress || {};
    const next = JSON.stringify([effect?.id, shape && [progress.economyUsed?.owner, progress.shapeAttacks, progress.turnSequence, progress.current, progress.effects, state.focus.active?.id, state.focus.rules]]);
    if (next === signature) return;
    signature = next;
    panel.hidden = !shape;
    if (!shape) return panel.replaceChildren();
    const {beast} = shape;
    const heading = document.createElement("div");
    heading.className = "shape-heading";
    const back = Object.assign(document.createElement("button"), {type: "button", textContent: shape.via === "wild" ? "Return to normal" : "End the shape",
      title: shape.via === "wild" ? "A bonus action." : "When the spell ends.", onclick: () => previewEncounter.transact((draft) => {
        if (shape.via === "wild" && !actionEconomy.reason(draft, "owner", "bonus-action")) actionEconomy.spend(draft, "owner", "bonus-action");
        return drop(draft) && "returning to normal";
      })});
    heading.append(Object.assign(document.createElement("h3"), {textContent: effect.name}),
      Object.assign(document.createElement("small"), {textContent: [beast.size, beast.senses, beast.attacks > 1 ? beast.attacks + " attacks per action" : ""].filter(Boolean).join(" · ")}), back);
    const notes = [...beast.traits, ...beast.actions.filter((entry) => !entry.attack)];
    const facts = document.createElement("dl");
    facts.append(...notes.flatMap(({name, text}) => [Object.assign(document.createElement("dt"), {textContent: name}), Object.assign(document.createElement("dd"), {textContent: text})]));
    // An attack that does more than damage says so under its own name.
    for (const entry of beast.actions) {
      const rest = !entry.attack ? "" : entry.damage ? entry.text.replace(/^.*?Hit: \d+(?: \([^)]*\))? \w+ damage[.,]?\s*(?:and\s+)?/is, "") : entry.text.replace(/^.*?Hit: /is, "");
      const extra = rest.trim() && rest !== entry.text ? rest[0].toUpperCase() + rest.slice(1) : "";
      if (extra) facts.append(Object.assign(document.createElement("dt"), {textContent: entry.name}), Object.assign(document.createElement("dd"), {textContent: extra}));
    }
    panel.replaceChildren(heading, ...beast.actions.filter((entry) => entry.attack).map((entry) => attackRow(entry, state, beast)), ...(facts.childElementCount ? [facts] : []));
  }
  document.addEventListener("preview-encounter-change", render);
  render();

  return {current, kept, stat, burst, drop, used, open, take, limits};
})();

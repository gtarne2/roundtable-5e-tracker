// R200: what this character is known to have, read from the features, spells and effects already
// on the sheet, so reminders can name them. Matching goes by the feature's name and its own
// words, never by class or edition, so homebrew with the same wording works too.
const playerTraits = (() => {
  const TYPES = ["acid", "bludgeoning", "cold", "fire", "force", "lightning", "necrotic", "piercing", "poison", "psychic", "radiant", "slashing", "thunder"];
  const WEAPON = ["bludgeoning", "piercing", "slashing"];
  // "Level 5: Uncanny Dodge" and "Rage (3/Long Rest)" are Uncanny Dodge and Rage.
  const clean = (name) => String(name || "").toLowerCase().replace(/[’‘]/g, "'").replace(/^level \d+:\s*/, "").replace(/\s*\([^)]*\)/g, "").replace(/\s+/g, " ").trim();
  // textContent runs paragraphs together, which would join two sentences into one.
  function words(node) {
    if (!node) return "";
    const blocks = [...node.querySelectorAll("p, li, td, h4, h5")].filter((block) => !block.querySelector("p, li"));
    return (blocks.length ? blocks.map((block) => block.textContent) : [node.textContent]).join("\n").replace(/[’‘]/g, "'").replace(/[ \t]+/g, " ");
  }

  const features = [], spells = new Map();
  const known = new Set();
  function add(name, key, holder, timing, row) {
    if (known.has(key)) return;
    known.add(key);
    const summary = holder?.dataset.featureSummary || "";
    features.push({name: String(name).trim(), id: clean(name), key, timing: timing || "", row,
      text: summary + "\n" + words(holder?.querySelector(".description"))});
  }
  for (const row of document.querySelectorAll("#action-groups [data-pin]")) {
    const body = row.querySelector(".option-body");
    const name = row.querySelector(".option-title")?.textContent || "";
    const tools = row.querySelector(".option-execute");
    const cast = row.querySelector("[data-cast-spell][data-cast-level]");
    if (cast) { if (!spells.has(clean(name))) spells.set(clean(name), {name: name.trim(), key: row.dataset.pin, row, tools, cast, timing: tools?.dataset.turnCost || ""}); }
    else if (body?.querySelector("[data-kind]")?.dataset.kind === "Feature") add(name, row.dataset.pin, body, tools?.dataset.turnCost, row);
  }
  for (const source of document.getElementById("ability-imported-references")?.children || []) {
    add(source.querySelector("h3")?.textContent, String(source.dataset.abilitySource || "").replace(/^option:/, ""), source);
  }
  const feature = (name) => features.find((entry) => entry.id === clean(name)) || null;
  const matching = (pattern) => features.filter((entry) => pattern.test(entry.text));
  const spell = (name) => spells.get(clean(name)) || null;
  const effectNamed = (state, name, target = "owner") => effectControls.entries(state)
    .find((effect) => effectControls.active(effect) && effect.target === target && clean(effect.name) === clean(name)) || null;

  // Resistance and immunity in a feature's words: {types, factor, sure}. A sentence with a
  // condition of its own is left out: the sheet can't tell whether it is met.
  const CONDITIONAL = /\b(while|until|when|whenever|if|unless|choose|chosen|spend|expend|as an? (?:bonus |magic )?action|reaction|for 1 (?:minute|hour)|for the next|target|creatures?|all(?:y|ies)|friendly|one of the following)\b/i;
  function defensesIn(text, always = false) {
    const found = [];
    for (const sentence of String(text).split(/(?<=[.:;!])\s+|\n/)) {
      for (const match of sentence.matchAll(/\b(?:(resistan(?:ce|t))|(half damage)|(immun(?:e|ity))) (?:to|from|against) ([^.;]*)/gi)) {
        if (!always && CONDITIONAL.test(sentence.replace(/\([^)]*\)/g, ""))) continue;
        const phrase = match[4].toLowerCase();
        const [list, except] = phrase.split(/\b(?:except(?: for)?|other than|but not)\b/);
        const listed = (part) => TYPES.filter((type) => new RegExp("\\b" + type + "\\b").test(part || ""));
        const types = /\ball (?:types of )?damage\b/.test(list) ? TYPES.filter((type) => !listed(except).includes(type)) : listed(list);
        if (types.length) found.push({types, factor: match[3] ? 0 : .5, sure: !/non-?magical|silvered|adamantine/.test(phrase)});
      }
    }
    return found;
  }

  // "Resistance to the damage type associated with your ancestry": the ancestry's own name or
  // the breath weapon's single damage type says which one.
  const COLOURS = {black: "acid", blue: "lightning", brass: "fire", bronze: "lightning", copper: "acid", gold: "fire", green: "poison", red: "fire", silver: "cold", white: "cold"};
  function ancestry() {
    const related = features.filter((entry) => /ancestry|dragon|breath weapon/.test(entry.id));
    for (const entry of related) {
      const colour = /\b(black|blue|brass|bronze|copper|gold|green|red|silver|white)\b/.exec(entry.id)?.[1];
      if (colour) return COLOURS[colour];
    }
    for (const entry of related) {
      const types = TYPES.filter((type) => new RegExp("\\b" + type + "\\b", "i").test(entry.text));
      if (types.length === 1) return types[0];
    }
    return null;
  }
  const standing = [], raging = [];
  for (const entry of features) {
    const rage = /\brag(?:e|es|ing)\b/i.test(entry.text) || entry.id === "rage";
    const plain = defensesIn(entry.text);
    // A list of lineages to pick from isn't a trait the character has.
    const options = new Set(plain.map((row) => row.types.join())).size > 1 && /\b(legacy|legacies|lineage|choose|table)\b/i.test(entry.text);
    if (!rage && !options) for (const row of plain) standing.push({...row, why: entry.name});
    if (rage) for (const row of defensesIn(entry.text, true)) raging.push({...row, why: entry.name});
    if (/damage type (?:determined by|associated with) your/i.test(entry.text) && /resistance to/i.test(entry.text) && !plain.length) {
      const type = ancestry();
      if (type) standing.push({types: [type], factor: .5, sure: true, why: entry.name});
    }
  }
  if (feature("Rage") && !raging.some((row) => WEAPON.every((type) => row.types.includes(type)))) {
    raging.push({types: WEAPON, factor: .5, sure: true, why: feature("Rage").name});
  }

  const isRaging = (state) => Boolean(effectNamed(state, "Rage")
    || (state.progress?.abilities || []).some((ability) => ability.active && ability.kind !== "use" && clean(ability.name) === "rage"));
  const SPELLS = {
    "stoneskin": (rules) => ({types: WEAPON, factor: .5, sure: rules === "2024"}),
    "blade ward": (rules) => rules === "2024" ? null : {types: WEAPON, factor: .5, sure: true},
    "warding bond": () => ({types: TYPES, factor: .5, sure: true}),
    "protection from poison": () => ({types: ["poison"], factor: .5, sure: true}),
    "petrified": () => ({types: TYPES, factor: .5, sure: true}),
    // The type was chosen at the table, so the sheet can only offer to halve it.
    "protection from energy": () => ({types: ["acid", "cold", "fire", "lightning", "thunder"], factor: .5, sure: false}),
    "fire shield": () => ({types: ["cold", "fire"], factor: .5, sure: false}),
  };

  /** Damage types this character resists now: type to {factor, why, sure}. The player's own
   *  answers on the Character page win over what the sheet worked out. */
  function defenses(state) {
    const found = new Map();
    const note = ({types, factor, sure}, why) => {
      for (const type of types) {
        const before = found.get(type);
        if (!before || sure && !before.sure || sure === before.sure && factor < before.factor) found.set(type, {factor, why, sure});
      }
    };
    for (const row of standing) note(row, row.why);
    if (isRaging(state)) for (const row of raging) note(row, row.why);
    const rules = state.focus?.rules === "2024" ? "2024" : "2014";
    for (const effect of effectControls.entries(state)) {
      if (!effectControls.active(effect) || effect.target !== "owner") continue;
      const fixed = effect.resist ? {types: effect.resist, factor: .5, sure: true} : SPELLS[clean(effect.name)]?.(rules);
      if (fixed) note(fixed, effect.name);
      else for (const row of defensesIn(effect.name + ". " + (effect.notes || ""), true)) note(row, effect.name);
    }
    const focus = state.focus?.active && SPELLS[clean(state.focus.active.name)]?.(rules);
    if (focus && !effectNamed(state, state.focus.active.name)) note({...focus, sure: false}, state.focus.active.name);
    for (const [type, on] of Object.entries(state.progress?.resistances || {})) {
      if (on) { if (!found.get(type)?.sure) found.set(type, {factor: .5, why: "Your list", sure: true}); }
      else found.delete(type);
    }
    return found;
  }

  // Using Rage puts it on the sheet as an effect, so its resistance and its clock are known.
  function featureUsed(state, name) {
    if (clean(name) !== "rage" || effectNamed(state, "Rage")) return;
    const progress = state.progress ||= previewEncounter.emptyProgress();
    const effects = progress.effects ||= [];
    const long = state.focus?.rules === "2024";
    // Nobody concentrates while raging.
    if (state.focus?.active) {
      previewEncounter.log(state, "effect", "Concentration ended · " + state.focus.active.name);
      state.focus.active = null;
      state.focus.pending = [];
    }
    effects.push({id: ++progress.sequence, name: "Rage", target: "owner", entered: progress.turnSequence || 0, category: "effect", kind: "rounds", remaining: long ? 100 : 10,
      notes: "Bonus damage on Strength attacks, advantage on Strength checks and saves, and no spells or concentration."});
  }
  function featureEnded(state, name) {
    const effect = clean(name) === "rage" && effectNamed(state, "Rage");
    if (effect) effect.ended = true;
  }

  // R205: a feature that is given to someone else, and what lands on their sheet.
  // "Lvl 7 · Bard · College of Lore" is all Bard; "Bard 5 / Rogue 2" says it for each class.
  function level(name) {
    const [, total, classes] = /Lvl (\d+) · ([^·]*)/.exec(document.querySelector(".identity p")?.textContent || "") || [];
    if (!classes) return 0;
    return Number(new RegExp("\\b" + name + "\\W*(\\d+)", "i").exec(classes)?.[1] || classes.trim().toLowerCase() === name && total) || 0;
  }
  function gift(name) {
    if (clean(name) !== "bardic inspiration") return null;
    const written = features.filter((entry) => entry.id === "bardic inspiration").map((entry) => Number(/\(d(6|8|10|12)\)/.exec(entry.name)?.[1]) || 0);
    const bard = level("bard");
    return {kind: "bardic_inspiration", value: Math.max(6, ...written, bard >= 15 ? 12 : bard >= 10 ? 10 : bard >= 5 ? 8 : 6)};
  }
  function give(state, name, target) {
    const mark = target && gift(name);
    if (!mark) return;
    const progress = state.progress ||= previewEncounter.emptyProgress();
    (progress.effects ||= []).push({id: ++progress.sequence, name: "Bardic Inspiration", target, category: "effect", kind: "seconds",
      remaining: state.focus?.rules === "2024" ? 3600 : 600, mark, notes: effectControls.describeMark(mark)});
  }

  // The Character page says what the sheet believes, so a wrong guess is seen and corrected.
  const host = document.createElement("article");
  host.className = "tracker-card tracker-resistances";
  let open = false, signature;
  function render() {
    const trackers = document.getElementById("character-trackers");
    if (!trackers) return;
    if (host.previousElementSibling !== trackers) trackers.after(host);
    const state = previewEncounter.current();
    const now = [...defenses(state)];
    const next = JSON.stringify([now, open]);
    if (next === signature) return;
    signature = next;
    const make = (tag, text, className) => Object.assign(document.createElement(tag), text == null ? {} : {textContent: text}, className ? {className} : {});
    const groups = new Map();
    for (const [type, {factor, why, sure}] of now) {
      const key = why + (sure ? "" : " (ask the DM)");
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(type + (factor === 0 ? " (immune)" : ""));
    }
    const text = make("p", groups.size ? [...groups].map(([why, types]) => (types.length === TYPES.length ? "all damage" : types.join(", ")) + " · " + why).join("\n") : "None", "tracker-resist-list");
    const change = make("button", open ? "Done" : "Change", "quiet-button");
    change.type = "button";
    change.setAttribute("aria-expanded", String(open));
    change.onclick = () => { open = !open; render(); host.querySelector("button").focus({preventScroll: true}); };
    text.append(" ", change);
    host.replaceChildren(make("h3", "Resistances"), text);
    if (!open) return;
    const list = make("div", null, "tracker-resist-types");
    for (const type of TYPES) {
      const label = make("label"), box = make("input");
      box.type = "checkbox";
      box.checked = Boolean(defenses(state).get(type));
      box.onchange = () => {
        const on = box.checked;
        previewEncounter.transact((draft) => {
          const progress = draft.progress ||= previewEncounter.emptyProgress();
          const chosen = {...progress.resistances};
          delete chosen[type];
          progress.resistances = chosen;
          if (Boolean(defenses(draft).get(type)) !== on) chosen[type] = on;
          return "changing resistances";
        });
      };
      label.append(box, " " + type);
      list.append(label);
    }
    host.append(list);
  }
  document.addEventListener("preview-encounter-change", render);
  render();

  return {TYPES, WEAPON, clean, features, feature, matching, spell, effectNamed, defensesIn, defenses, isRaging, featureUsed, featureEnded, gift, give};
})();

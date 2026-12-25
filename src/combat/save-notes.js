// R204: what on this sheet helps or hurts a saving throw, said where the save is asked for. The
// player still rolls and decides; nothing here changes a result except Evasion's amounts, which
// the player sees before answering. `ask` is what is known about the save: {ability: "dex",
// half, spell, types, concentration}. A DM's question at the table names no ability, so then
// everything that could apply is listed with what it is for.
const saveNotes = (() => {
  const ABILITIES = {str: "Strength", dex: "Dexterity", con: "Constitution", int: "Intelligence", wis: "Wisdom", cha: "Charisma"};
  const DANGERS = ["charmed", "frightened", "paralyzed", "poisoned", "stunned", "put to sleep", "disease", "traps", "poison", "spells", "magic"];

  // "You have advantage on Dexterity saving throws against effects that you can see" becomes
  // {abilities: ["dex"], sight: true}. A sentence with a condition of its own before the word
  // advantage, or about a creature other than this one, is left out.
  function advantageIn(entry) {
    const found = [];
    for (const sentence of entry.text.split(/(?<=[.:;!])\s+|\n/)) {
      const match = /^(.*?)\byou (?:also |always )?(?:have|gain|make) (.*?)\badvantage on (.*?\bsaving throws?\b.*)$/i.exec(sentence);
      if (!match || /\b(if|when|while|until|as an? |spend|expend|instead)\b/i.test(match[1] + match[2]) || /\b(until|for (?:1|the next)|next turn)\b/i.test(match[3])) continue;
      // "advantage on Strength checks and Strength saving throws": only abilities named as saves.
      const [, named, rest] = /^(.*?)\bsaving throws?\b(.*)$/i.exec(match[3]);
      const words = named.replace(/^.*\bchecks?\b/i, "");
      const abilities = Object.keys(ABILITIES).filter((key) => new RegExp("\\b" + ABILITIES[key] + "\\b", "i").test(words));
      found.push({abilities, concentration: /concentration/i.test(rest), sight: /you can see/i.test(rest),
        dangers: DANGERS.filter((danger) => new RegExp("\\b" + danger + "\\b", "i").test(rest)), limited: /\b(against|that|to)\b/i.test(rest)});
    }
    // The summary and the full text often say the same thing.
    return found.filter((row, index) => found.findIndex((other) => JSON.stringify(other) === JSON.stringify(row)) === index);
  }
  const standing = playerTraits.features.filter((entry) => entry.id !== "rage")
    .flatMap((entry) => advantageIn(entry).map((row) => ({...row, name: entry.name})));

  // Effects whose rule is worth knowing by name, on top of the numbers in the save itself.
  const EFFECTS = {"haste": ["dex"], "dodging": ["dex"], "beacon of hope": ["wis"], "foresight": [], "holy aura": [], "intellect fortress": ["int", "wis", "cha"]};
  // Features that change a save after the roll.
  const AFTER = {"indomitable": "reroll if you fail", "flash of genius": "your Intelligence modifier as a reaction", "lucky": "a luck point for another d20",
    "diamond soul": "1 ki to reroll a fail", "disciplined survivor": "1 focus point to reroll a fail"};
  const fits = (abilities, ask) => !ask.ability || !abilities.length || abilities.includes(ask.ability);
  const forWhat = (abilities, ask) => !ask.ability && abilities.length ? " on " + abilities.map((key) => ABILITIES[key]).join(", ") + " saves" : "";

  /** {advantage, disadvantage: names that surely apply, helps, hurts: what to show}. */
  function read(state, ask) {
    const advantage = [], disadvantage = [], helps = [], hurts = [];
    const sure = (list, shown, name, abilities) => {
      if (ask.ability) list.push(name);
      shown.push(name + ": " + (list === advantage ? "advantage" : "disadvantage") + forWhat(abilities, ask));
    };
    const types = (ask.types || []).filter(Boolean).join(" ").toLowerCase();
    for (const row of standing) {
      if (!fits(row.abilities, ask) || row.concentration && !ask.concentration) continue;
      const poison = row.dangers.some((danger) => /^poison/.test(danger));
      if (row.concentration || !row.limited || poison && /poison/.test(types)) sure(advantage, helps, row.name, row.abilities);
      else if (ask.concentration) continue;
      else if (row.sight) {
        if (["Blinded", "Deafened"].some((name) => playerTraits.effectNamed(state, name)) || effectControls.incapacitated(state)) continue;
        helps.push(row.name + ": advantage" + forWhat(row.abilities, ask) + " if you can see it coming");
      } else if (row.dangers.some((danger) => /^(spells|magic)$/.test(danger))) helps.push(row.name + ": advantage" + forWhat(row.abilities, ask) + " if it's magic");
      // Against being charmed, or against poison, says nothing about a fireball.
      else if (!ask.ability && row.dangers.length) helps.push(row.name + ": advantage against " + row.dangers.join(", "));
    }
    if (playerTraits.isRaging(state) && fits(["str"], ask)) sure(advantage, helps, "Rage", ["str"]);
    for (const [name, abilities] of Object.entries(EFFECTS)) {
      const effect = fits(abilities, ask) && playerTraits.effectNamed(state, name);
      if (effect) sure(advantage, helps, effect.name, abilities);
    }
    if (playerTraits.effectNamed(state, "Restrained") && fits(["dex"], ask)) sure(disadvantage, hurts, "Restrained", ["dex"]);
    const tired = characterTrackers.penalties(state);
    if (tired.disadvantage) sure(disadvantage, hurts, tired.why, []);
    const helpless = ["Paralyzed", "Petrified", "Stunned", "Unconscious"].find((name) => playerTraits.effectNamed(state, name));
    if (helpless && fits(["str", "dex"], ask)) hurts.push(helpless + ": you fail " + (ask.ability ? "this save" : "Strength and Dexterity saves"));
    const mods = effectControls.modsFor(state);
    if (mods.saveDie) helps.push((mods.sources.saveDie || []).join(", ") + ": +1d" + mods.saveDie);
    for (const member of partyActions.members()) if (member.aura) helps.push(member.name + "'s aura: +" + member.aura + " while close to them");
    const bardic = effectControls.marked(state, "bardic_inspiration");
    if (bardic) helps.push("Bardic Inspiration: +1d" + bardic.mark.value);
    for (const [id, text] of Object.entries(AFTER)) {
      const entry = playerTraits.feature(id), use = entry && playbook.featureUse(entry.key, state);
      if (entry && !use?.reason) helps.push(entry.name + ": " + text);
    }
    if (characterTrackers.inspired(state)) helps.push(characterTrackers.inspirationName(state) + ": " + (state.focus?.rules === "2024" ? "reroll a die" : "advantage"));
    return {advantage, disadvantage, helps, hurts};
  }

  /** Advantage or disadvantage that surely applies, for "Roll it for me". */
  function swing(state, ask) {
    const {advantage, disadvantage} = read(state, ask);
    const value = Math.sign(advantage.length) - Math.sign(disadvantage.length);
    return {swing: value, why: value > 0 ? advantage[0] : value < 0 ? disadvantage[0] : ""};
  }

  /** The name of the feature that turns a halved Dexterity save into no damage, or "". */
  function evasion(state, ask) {
    const entry = ask.half && ask.ability === "dex" && playerTraits.feature("Evasion");
    return entry && !effectControls.incapacitated(state) ? entry.name : "";
  }

  function show(node, state, ask) {
    const on = sheetSettings.get("remindSaves");
    const {helps, hurts} = on ? read(state, ask) : {helps: [], hurts: []};
    node.replaceChildren(...[["Helps", helps], ["Hurts", hurts]].filter(([, list]) => list.length).map(([label, list]) => {
      const line = document.createElement("span");
      line.dataset.notes = label.toLowerCase();
      line.append(Object.assign(document.createElement("b"), {textContent: label}), " " + list.join(" · "));
      return line;
    }));
    node.hidden = !node.childElementCount;
  }

  /** What this character's Aura of Protection gives allies, or 0. The sheet shares it with the party. */
  function ownAura() {
    if (!playerTraits.feature("Aura of Protection")) return 0;
    const charisma = Number(document.querySelector('.ability-tile[data-ability="Charisma"] strong')?.textContent.replace("−", "-")) || 0;
    return Math.max(1, Math.min(20, charisma));
  }

  return {read, swing, evasion, show, ownAura};
})();

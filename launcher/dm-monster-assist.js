const monsterAssist = (() => {
  const die = sides => Math.floor(Math.random() * sides) + 1;
  function dice(text) {
    const match = /^\s*(\d+)\s*d\s*(\d+)\s*(?:([+-])\s*(\d+))?\s*$/i.exec(text || "");
    if (!match) return null;
    const [,count,sides,sign,modifier] = match;
    const term = {count:Number(count), sides:Number(sides), modifier:(sign === "-" ? -1 : 1) * Number(modifier || 0)};
    return term.count >= 1 && term.count <= 100 && term.sides >= 2 && term.sides <= 1000
      && Math.abs(term.modifier) <= 10000 ? term : null;
  }

  function damageTerms(components = []) {
    if (!components.length || components.length > 16) return null;
    const terms = components.map(component => dice(component.dice));
    return terms.every(Boolean) ? terms : null;
  }

  // A crit adds a second roll of the dice or, by the table's own rule, their full value.
  function rollDamage(terms, canCrit, fullDice = false) {
    let normal = 0, critical = 0;
    for (const {count,sides,modifier} of terms) {
      let first = modifier, extra = 0;
      for (let i = 0; i < count; i++) first += die(sides);
      if (canCrit && fullDice) extra = count * sides;
      else if (canCrit) for (let i = 0; i < count; i++) extra += die(sides);
      normal += Math.max(0, first);
      critical += Math.max(0, first + extra);
    }
    return {normal,critical};
  }

  function armor(state, target) {
    const row = state?.combat.rows.find(row => row.id === target);
    if (row?.enemy) {
      if (row.enemy.template?.monster.stats.defenses.conditional_ac?.length) return null;
      return Number.isInteger(row.enemy.ac) ? row.enemy.ac : null;
    }
    const member = state?.members?.find(member => member.member_id === (row?.damage_recipient || target));
    const value = member?.inspection?.vitals?.effective_ac;
    return member?.online && Number.isInteger(value) ? value : null;
  }

  function compare(natural, total, ac) {
    if (!Number.isInteger(ac)) return null;
    if (natural === 1) return "miss";
    if (natural === 20) return "hit";
    return Number.isInteger(total) ? (total >= ac ? "hit" : "miss") : null;
  }

  function branch(save, outcome) {
    if (!save) return outcome === "hit" ? "full" : null;
    if (outcome === "save_success") return save.on_success;
    if (outcome === "save_failure") return save.on_failure;
    return null;
  }

  function amount(raw, branch) {
    if (branch === "none") return 0;
    if (!Number.isInteger(raw)) return null;
    if (branch === "half") return Math.floor(raw / 2);
    return branch === "full" ? raw : null;
  }

  // Imported damage defenses, such as "cold; bludgeoning, piercing, and slashing from
  // nonmagical attacks". A clause with a qualifier (nonmagical, silvered, adamantine) applies only
  // when the damage is not magical, which the caller says. Immunity wins; resistance and
  // vulnerability are applied in that order, so together they cancel apart from rounding.
  const DAMAGE_TYPES = ["acid","bludgeoning","cold","fire","force","lightning","necrotic","piercing","poison","psychic","radiant","slashing","thunder"];
  const QUALIFIED = /magic|silver|adamantine|that aren|not made|isn't|aren't/i;
  function defenseClauses(text, type) {
    if (!text || !type) return [];
    const word = new RegExp("\\b" + type + "\\b", "i");
    return String(text).split(/;/).map(part => part.trim()).filter(part => word.test(part))
      .map(part => ({text: part, qualified: QUALIFIED.test(part)}));
  }
  function defense(defenses, type, {magical = false, petrified = false} = {}) {
    const none = {factor: 1, note: "", qualified: false, apply: amount => amount};
    // R175: a petrified creature resists all damage, whatever its type.
    if (petrified && (!defenses || !type)) return {...none, factor: .5, note: "petrified: resists all damage", apply: amount => Math.floor(amount / 2)};
    if (!defenses || !type) return none;
    const read = key => defenseClauses(defenses[key], type);
    const lists = {immune: read("immunities"), resist: read("resistances"), vulnerable: read("vulnerabilities")};
    const qualified = Object.values(lists).some(list => list.some(c => c.qualified));
    const has = list => list.some(c => !c.qualified || !magical);
    const immune = has(lists.immune), resist = petrified || has(lists.resist), vulnerable = has(lists.vulnerable);
    if (immune) return {factor: 0, note: "immune to " + type, qualified, apply: () => 0};
    const notes = [];
    if (resist) notes.push("resists " + type);
    if (vulnerable) notes.push("vulnerable to " + type);
    const apply = amount => {
      let value = amount;
      if (resist) value = Math.floor(value / 2);
      if (vulnerable) value *= 2;
      return value;
    };
    return {factor: (resist ? .5 : 1) * (vulnerable ? 2 : 1), note: notes.join(", "), qualified, apply};
  }

  // R175: what a creature's conditions and traits do to its saving throw. `fail` names the
  // condition that fails it outright; `edge` is 1 for advantage, -1 for disadvantage.
  function saveRules({stats, conditions = [], ability = "", spell = false}) {
    const has = word => conditions.find(name => new RegExp("^" + word + "\\b", "i").test(name.trim()));
    const key = ability.slice(0, 3).toLowerCase(), body = ["str", "dex"].includes(key);
    const fail = body && ["paralyzed", "petrified", "stunned", "unconscious"].map(has).find(Boolean) || "";
    const up = [], down = [];
    if (key === "dex" && has("restrained")) down.push("Restrained");
    if (key === "dex" && has("dodging")) up.push("Dodging");
    if (spell && (stats?.traits || []).some(trait => /^magic resistance\b/i.test(trait.name))) up.push("Magic Resistance");
    const edge = Math.sign(Number(up.length > 0) - Number(down.length > 0));
    return {fail, edge, why: edge > 0 ? up.join(", ") : edge < 0 ? down.join(", ") : ""};
  }
  // R191: what the conditions on both sides do to an attack roll. `depends` holds what only the
  // DM can see, such as whether an ally stands beside the target.
  function attackEdge({conditions = [], target = [], stats, bloodied, hurt, text = "", name = "It", at = "the target"}) {
    const has = (list, word) => list.find(entry => new RegExp("^" + word + "\\b", "i").test(entry.trim()));
    const up = [], down = [], depends = [];
    const melee = /\bmelee\b/i.test(text), ranged = /\branged\b/i.test(text);
    for (const word of ["blinded", "frightened", "poisoned", "prone", "restrained"]) if (has(conditions, word)) down.push(name + " is " + word);
    if (has(conditions, "invisible")) up.push(name + " is invisible");
    for (const word of ["blinded", "paralyzed", "petrified", "restrained", "stunned", "unconscious"]) if (has(target, word)) up.push(at + " is " + word);
    if (has(target, "prone") && !has(target, "unconscious")) {
      if (melee && !ranged) up.push(at + " is prone");
      else if (ranged && !melee) down.push(at + " is prone");
      else depends.push(at + " is prone: advantage within 5 feet, disadvantage from farther away");
    }
    if (has(target, "invisible")) down.push(at + " is invisible");
    const still = ["incapacitated", "paralyzed", "petrified", "stunned", "unconscious", "grappled", "restrained"].some(word => has(target, word));
    if (has(target, "dodging") && !still) down.push(at + " is dodging");
    for (const trait of stats?.traits || []) {
      const gives = /\badvantage on (?:an? |melee )?attack rolls?\b/i.test(trait.text);
      if (!gives) continue;
      if (/^pack tactics/i.test(trait.name)) depends.push("Pack Tactics: advantage if an ally is within 5 feet of " + at);
      else if (/^while bloodied\b/i.test(trait.text)) { if (bloodied) up.push(trait.name); }
      else if (/doesn.t have all its hit points/i.test(trait.text) && hurt && (melee || !/\bmelee\b/i.test(trait.text))) up.push(trait.name);
    }
    const edge = Math.sign(Number(up.length > 0) - Number(down.length > 0));
    const line = [up.length ? "Advantage: " + up.join(", ") + "." : "", down.length ? "Disadvantage: " + down.join(", ") + "." : "",
      up.length && down.length ? "They cancel out: roll one d20." : "", ...depends.map(note => note + ".")].filter(Boolean).join(" ");
    return {edge, line};
  }
  function rollSave(rules) {
    const first = die(20);
    if (!rules.edge) return {d20: first};
    const second = die(20);
    return {d20: rules.edge > 0 ? Math.max(first, second) : Math.min(first, second), pair: [first, second], why: rules.why};
  }
  // "17", or "17 (17 and 4, Magic Resistance)".
  const saveDie = roll => roll.d20 + (roll.pair ? " (" + roll.pair.join(" and ") + ", " + roll.why + ")" : "");
  // R179: the save to keep concentrating. The 2024 rules stop it at 30; without a known edition
  // (a player's own character) a hit that large names both.
  function concentrationSave(damage, edition) {
    const full = Math.max(10, Math.floor(damage / 2)), capped = Math.min(30, full);
    const known = ["2014", "2024"].includes(edition);
    const dc = edition === "2014" ? full : capped;
    return {dc, text: known || full === capped ? String(dc) : capped + " (2024 rules) or " + full + " (2014)"};
  }

  // R105: save effects a monster can hit several creatures with, read from its stat block, so
  // "Damage several" fills itself in. Actions with imported mechanics use them; otherwise the
  // 2014 ("DC 17 Dexterity saving throw … 56 (16d6) fire damage … half as much") and 2024
  // ("Dexterity Saving Throw: DC 17 … Failure: 56 (16d6) Fire damage. Success: Half damage.")
  // wordings are read from the text. Spells named in a Spellcasting block use the table below
  // with the block's spell save DC.
  const ABILITY = "(strength|dexterity|constitution|intelligence|wisdom|charisma)";
  // Damaging save spells monsters commonly cast: base dice, extra dice per slot level above the
  // spell's own, type, save and what a success does.
  const SAVE_SPELLS = {
    "burning hands": [1, "3d6", 1, "fire", "dexterity", "half"],
    "thunderwave": [1, "2d8", 1, "thunder", "constitution", "half"],
    "shatter": [2, "3d8", 1, "thunder", "constitution", "half"],
    "fireball": [3, "8d6", 1, "fire", "dexterity", "half"],
    "lightning bolt": [3, "8d6", 1, "lightning", "dexterity", "half"],
    "blight": [4, "8d8", 1, "necrotic", "constitution", "half"],
    "cone of cold": [5, "8d8", 1, "cold", "constitution", "half"],
    "cloudkill": [5, "5d8", 1, "poison", "constitution", "half"],
    "insect plague": [5, "4d10", 1, "piercing", "constitution", "half"],
    "circle of death": [6, "8d6", 2, "necrotic", "constitution", "half"],
    "chain lightning": [6, "10d8", 0, "lightning", "dexterity", "half"],
    "sunbeam": [6, "6d8", 0, "radiant", "constitution", "half"],
    "delayed blast fireball": [7, "12d6", 1, "fire", "dexterity", "half"],
    "sacred flame": [0, "1d8", 0, "radiant", "dexterity", "none"],
    // R112: two damage types. Upcasting adds dice to the first part.
    "ice storm": [4, "2d8", 1, "bludgeoning", "dexterity", "half", "4d6", "cold"],
    "flame strike": [5, "4d6", 1, "fire", "dexterity", "half", "4d6", "radiant"],
  };
  // R108: the rules database (SRD 5.1 and 5.2.1, matching the monster's edition) knows every
  // damaging save spell; the short table above is the fallback while it loads or if it can't.
  function saveSpellTable(edition) {
    const table = new Map();
    const db = typeof rulesSearch !== "undefined" && rulesSearch.loaded() ? rulesSearch.saveSpells(edition) : null;
    if (db) {
      for (const [key, spell] of db) {
        if (!spell.save || !spell.dice || !spell.type) continue;
        table.set(key, {name: spell.name, level: spell.level, dice: spell.dice, per: spell.per_slot || 0, type: spell.type,
          ability: spell.save, success: spell.on_success === "half" ? "half" : "none", extra: spell.extra});
      }
    }
    for (const [spell, [level, dice, per, type, ability, success, extraDice, extraType]] of Object.entries(SAVE_SPELLS)) {
      if (!table.has(spell)) table.set(spell, {name: spell.replace(/\b\w/g, c => c.toUpperCase()).replace(/ Of /g, " of "),
        level, dice, per, type, ability, success, extra: extraDice ? {dice: extraDice, type: extraType} : undefined});
    }
    return table;
  }
  function parseSave(text) {
    const t = String(text || "");
    // An attack with a save rider hits one creature; its damage is the hit's, not the save's.
    if (/attack roll|weapon attack|spell attack/i.test(t)) return null;
    const ability = new RegExp("DC\\s*(\\d+)\\s+" + ABILITY + "\\s+saving throw", "i").exec(t)
      || (m => m && [m[0], m[2], m[1]])(new RegExp(ABILITY + "\\s+saving throw:\\s*DC\\s*(\\d+)", "i").exec(t));
    if (!ability) return null;
    const damage = /\((\d+d\d+(?:\s*[+\u2212-]\s*\d+)?)\)\s+([a-z]+)\s+damage/i.exec(t);
    if (!damage || !DAMAGE_TYPES.includes(damage[2].toLowerCase())) return null;
    // R112: "… fire damage and 22 (4d10) lightning damage" is a second part with its own type.
    const second = /^\s*(?:and|plus)\s+(?:\d+\s*)?\((\d+d\d+(?:\s*[+\u2212-]\s*\d+)?)\)\s+([a-z]+)\s+damage/i.exec(t.slice(damage.index + damage[0].length));
    const extra = second && DAMAGE_TYPES.includes(second[2].toLowerCase()) && second[2].toLowerCase() !== damage[2].toLowerCase()
      ? {extra: {dice: second[1].replace(/\s+/g, "").replace("\u2212", "-"), type: second[2].toLowerCase()}} : {};
    return {dice: damage[1].replace(/\s+/g, "").replace("\u2212", "-"), type: damage[2].toLowerCase(), ...extra,
      save: {ability: ability[2].toLowerCase(), dc: Number(ability[1]),
        on_success: /half as much|success:\s*half/i.test(t) ? "half" : "none"}};
  }
  // An ability's name without "(Recharge 5–6)", "(Costs 2 Actions)" or "(3/Day)".
  const useName = name => String(name || "").replace(/\s*\((recharge|costs|\d+\/day)[^)]*\)/ig, "").trim();
  function savePresets(template) {
    const stats = template?.monster?.stats;
    if (!stats) return [];
    const out = [];
    const blocks = ["traits", "actions", "bonus_actions", "reactions", "legendary_actions"].flatMap(key => stats[key] || []);
    for (const block of blocks) {
      const name = useName(block.name);
      if (/spellcasting/i.test(block.name || "")) {
        const dc = /spell save DC\s*(\d+)/i.exec(block.text || "");
        if (!dc) continue;
        for (const [spell, {name, level, dice, per, type, ability, success, extra}] of saveSpellTable(template?.pack?.edition)) {
          const found = new RegExp("\\b" + spell.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b(?:\\s*\\((?:level|\\d+(?:st|nd|rd|th)[- ]level)\\s*(\\d*)[^)]*\\))?", "i").exec(block.text);
          if (!found) continue;
          const cast = Number(found[1]) || Number((/(\d+)(?:st|nd|rd|th)[- ]level/i.exec(found[0]) || [])[1]) || level;
          const [, count, sides, flat] = /^(\d+)d(\d+)(\+\d+)?$/.exec(dice) || [];
          if (!count) continue;
          const total = Number(count) + Math.max(0, cast - level) * per;
          out.push({label: name + (cast > level ? " (level " + cast + ")" : ""), dice: total + "d" + sides + (flat || ""), type,
            ...(extra?.dice && extra?.type ? {extra} : {}), save: {ability, dc: Number(dc[1]), on_success: success}});
        }
        continue;
      }
      const second = block.damage?.length === 2 && block.damage[1].dice && String(block.damage[1].damage_type).toLowerCase() !== String(block.damage[0].damage_type).toLowerCase()
        ? {extra: {dice: block.damage[1].dice.replace(/\s+/g, ""), type: String(block.damage[1].damage_type).toLowerCase()}} : null;
      const mechanics = block.resolution?.save && (block.damage?.length === 1 || second) && block.damage[0].dice ? {
        dice: block.damage[0].dice.replace(/\s+/g, ""), type: String(block.damage[0].damage_type).toLowerCase(), ...second,
        save: {ability: String(block.resolution.save.ability).toLowerCase(), dc: block.resolution.save.dc,
          on_success: block.resolution.save.on_success === "half" ? "half" : "none"}} : parseSave(block.text);
      if (mechanics) out.push({label: name, ...mechanics});
    }
    return out;
  }

  // R134: what one stat block ability asks of the table, so the attack window shows only the
  // boxes that ability uses. Imported mechanics win; otherwise the 2014, 2024 and 5etools printed
  // wordings are read. `kind` is:
  //   attack  a roll against AC: result Hit or Miss, then damage
  //   save    targets save against a DC: Failed or Saved, then damage if it deals any
  //   damage  damage with no roll printed
  //   none    nothing to roll or send (Charge, Teleport): use it and move on
  //   open    hand-entered or unclear text, or a spell list: every box stays available
  // The damage a hit or failed save deals: the first printed amount and any "plus" amounts after
  // it. Damage that comes later ("at the start of each of its turns", "for every 10 feet") is not
  // part of this roll. "damage of the type chosen" has no type.
  const LATER = /\b(?:at the (?:start|end) of|each time|whenever|for (?:every|each)|subtracts?)\b/i;
  const AMOUNT = "(?:(?:(\\d+)\\s*)?\\(\\s*(\\d+d\\d+(?:\\s*[+\\u2212\\u2013-]\\s*\\d+)?)\\s*\\)|\\b(\\d+d\\d+(?:[+-]\\d+)?)|\\b(\\d+))\\s+(?:([a-z]+(?:\\s+or\\s+[a-z]+)?)\\s+)?damage\\b";
  // "or 8 (1d10 + 3) … if used with two hands", up to any "plus" that comes on top of either amount.
  const ALTERNATIVE = new RegExp("^(?:[,\\u2014]\\s*|\\s+)or\\s+" + AMOUNT + "((?:(?![,\\u2014\\s]plus\\b).)*)", "is");
  function printedDamage(text) {
    for (const sentence of String(text || "").split(/\.\s+(?=[A-Z])/)) {
      const first = new RegExp(AMOUNT, "i").exec(sentence);
      if (!first) continue;
      if (LATER.test(sentence)) return [];
      const parts = [];
      let rest = sentence.slice(first.index);
      for (let match = first; match && parts.length < 4; match = new RegExp("^[,\\u2014]?\\s*(?:plus|and)\\s+" + AMOUNT, "i").exec(rest)) {
        const [, average, inBrackets, bare, flat, word] = match, dice = inBrackets || bare;
        const type = String(word || "").toLowerCase();
        const part = {average: average ?? flat ? Number(average ?? flat) : null, dice: dice ? minus(dice) : null,
          damage_type: type.split(/\s+or\s+/).every(name => DAMAGE_TYPES.includes(name)) ? type : ""};
        rest = rest.slice(match[0].length);
        // "plus 2 (1d4) … if the attack roll had Advantage" is for the DM to add.
        if (parts.length && /^\s+if\b/i.test(rest)) continue;
        parts.push(part);
        const other = ALTERNATIVE.exec(rest);
        if (!other) continue;
        rest = rest.slice(other[0].length);
        if (/^\s+if the swarm (?:is bloodied|has half of its hit points or fewer)/i.test(other[6])) {
          part.bloodied = {average: Number(other[1] ?? other[4]) || null, dice: other[2] || other[3] ? minus(other[2] || other[3]) : null};
        }
      }
      return parts;
    }
    return [];
  }
  const minus = value => String(value).replace(/[\u2212\u2013]/g, "-").replace(/\s+/g, "");
  // Spells a stat block casts that ask for no attack, save or damage. "casts Cure Wounds or Lesser
  // Restoration, using …" is quiet only when every spell it names is on this list.
  const QUIET = ["Aid","Animate Dead","Bless","Counterspell","Create Undead","Cure Wounds","Darkness","Dancing Lights","Detect Evil and Good",
    "Detect Magic","Detect Thoughts","Disguise Self","Dispel Magic","Etherealness","Fly","Fog Cloud","Greater Invisibility","Healing Word",
    "Invisibility","Lesser Restoration","Light","Mage Armor","Mass Cure Wounds","Mirror Image","Misty Step","Plane Shift","Remove Curse",
    "Sanctuary","Scrying","Shield","Speak with Dead","Teleport"];
  function quietSpells(list) {
    const named = list.split(/,?\s+(?:using|requiring|in response)\b/i)[0];
    const left = QUIET.reduce((rest, spell) => rest.replace(new RegExp("\\b" + spell + "\\b", "g"), "#"), named);
    return left.includes("#") && !/\b[A-Z]/.test(left);
  }
  // "casts Fear": one named spell that deals no damage and asks a saving throw, going by the
  // loaded rules database, with the DC the stat block prints. Anything less certain stays open.
  function castSave(cast, text, rules) {
    const named = /^\s*([A-Z][A-Za-z'’]*(?: (?:of|[A-Z][A-Za-z'’]*))*)(?:\s+on [a-z]+)?\s*(?:\([^)]*\))?\s*(?:,?\s*(?:requiring|using)\b.*)?$/.exec(cast)?.[1];
    const html = named && typeof rulesSearch !== "undefined" ? rulesSearch.find("spell", named)?.html : null;
    if (!html || /\d+d\d+|spell attack/i.test(html)) return null;
    const ability = new RegExp("(?:succeed on|makes?) an? " + ABILITY + " saving throw", "i").exec(html)?.[1];
    const dc = [text, ...rules.filter(rule => /spellcasting/i.test(rule.name)).map(rule => rule.text)]
      .map(block => /spell save DC\s*(\d+)/i.exec(block)?.[1]).find(Boolean);
    return ability && dc ? {ability: ability.toLowerCase(), dc: Number(dc), on_failure: "full", on_success: "none"} : null;
  }
  function needs(power, rules = []) {
    const text = String(power?.text || ""), name = String(power?.name || ""), mechanics = power?.mechanics || {};
    const listed = mechanics.damage || [];
    const result = (kind, more = {}) => ({kind, bonus: null, save: null, damage: listed, ...more});
    if (/\b(?:spellcasting|multiattack)\b/i.test(name)) return result("open");
    if (Number.isInteger(mechanics.attack_bonus) || /\b(?:weapon|spell) attack\s*:|\battack roll\s*:|[+\u2212-]\s*\d+ to hit\b|\bhit\s*:/i.test(text)) {
      const printed = /(?:attack(?: roll)?\s*:\s*|\s|^)([+\u2212\u2013-]\s*\d+)(?= to hit|,|\s|\.|$)/i.exec(text);
      const hit = /\bhit(?: or miss)?\s*:\s*/i.exec(text);
      return result("attack", {bonus: mechanics.attack_bonus ?? (printed ? Number(minus(printed[1])) : null),
        damage: listed.length ? listed : hit ? printedDamage(text.slice(hit.index + hit[0].length)) : []});
    }
    const old = new RegExp("(?<!with a successful )DC\\s*(\\d+)\\s+" + ABILITY + "(?:\\s+or\\s+[a-z]+)?\\s+(?:saving throw|save)", "i").exec(text);
    const now = new RegExp(ABILITY + "\\s+saving throw\\s*:\\s*DC\\s*(\\d+)", "i").exec(text);
    // "The dragon makes one Rend attack": ask what Rend asks. A save printed first comes first.
    if (!mechanics.save && !listed.length && rules.length) {
      const made = /\b(?:makes?|uses)\b[^.]*/i.exec(text);
      const others = !made || Math.min(old?.index ?? Infinity, now?.index ?? Infinity) < made.index ? [] : rules.filter(rule => rule.id !== power.id
        && !/multiattack|spellcasting/i.test(rule.name)
        && new RegExp("\\b" + rule.name.replace(/\s*\(.*$/, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "s?\\b", "i").test(made[0]));
      // "one Claw or Tail attack" is the DM's pick, so every box stays.
      if (others.length && /\bor\b/i.test(made[0])) return result("open");
      const borrowed = others.length && needs(others[0]);
      if (borrowed && borrowed.kind !== "none") return {...borrowed, via: others[0].name};
    }
    if (mechanics.save || old || now) {
      const failed = /\bfailure\s*:\s*/i.exec(text);
      const start = failed ? failed.index + failed[0].length : old ? old.index : 0;
      const damage = listed.length ? listed : printedDamage(text.slice(start));
      return result("save", {damage, save: mechanics.save || {ability: (now ? now[1] : old[2]).toLowerCase(), dc: Number(now ? now[2] : old[1]),
        on_failure: "full", on_success: damage.length && /half as much|half (?:the |of the )?(?:[a-z]+ )?damage/i.test(text) ? "half" : "none"}});
    }
    if (listed.length) return result("damage");
    if (/\b(?:takes?|taking|deals?|dealing)\b[^.]*\bdamage\b/i.test(text)) {
      const damage = printedDamage(text);
      if (damage.length) return result("damage", {damage});
    }
    // What it does to others' rolls ("hit by a melee attack roll") or what ends it ("until it
    // casts a spell") is not something this ability asks for.
    const own = text.replace(/^(?:trigger\s*:|when)[^.]*\./i, "").replace(/\buntil\b[^.]*/gi, "");
    const cast = /\bcasts?\b((?:\([^)]*\)|[^.(])*)/i.exec(own)?.[1];
    const spell = cast && !quietSpells(cast) && !/\battacks?\b/i.test(own) && castSave(cast, text, rules);
    if (spell) return result("save", {damage: [], save: spell});
    if (mechanics.save_dc != null || /^manual:/.test(power?.id || "") || cast && !quietSpells(cast)
      || /\bmakes (?:one|two|three|four|five|six|a|an|\d+)\b[^.]*\battacks?\b|(?<!escape |successful )\bDC\s*\d+|\bone of the following\b|\bdetailed below\b/i.test(cast ? own.replace(cast, "") : own)) return result("open");
    return result("none");
  }

  return {needs, die, dice, damageTerms, rollDamage, armor, compare, branch, amount, defense, saveRules, attackEdge, rollSave, saveDie, concentrationSave, DAMAGE_TYPES, parseSave, savePresets, useName, saveSpellTable};
})();

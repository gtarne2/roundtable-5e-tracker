// R150: what a turn starting or ending asks of the table, read from the stat blocks, spells and
// conditions already on the board. Nothing here changes the room or touches the page:
// dm-initiative.js shows the reminders and applies what the DM presses.
const turnReminders = (() => {
  const TYPES = "acid|bludgeoning|cold|fire|force|lightning|necrotic|piercing|poison|psychic|radiant|slashing|thunder";
  const ABILITY = "strength|dexterity|constitution|intelligence|wisdom|charisma";
  const BLOCKS = ["traits", "actions", "bonus_actions", "reactions", "legendary_actions"];
  const sentences = text => String(text || "").replace(/[‘’]/g, "'").replace(/\s+/g, " ").split(/(?<=[.!])\s+/).map(s => s.trim()).filter(Boolean);
  const blockName = name => String(name || "").replace(/\s*\([^)]*\)\s*$/, "").trim();
  const escaped = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const names = (text, word) => new RegExp("\\b" + escaped(word) + "\\b", "i").test(text);
  const conditions = text => String(text || "").split(/[,;\n]/).map(c => c.trim()).filter(Boolean);

  // Regeneration: how much, which damage stops it, and whether it still works at 0 HP.
  function regeneration(template) {
    for (const trait of template?.monster?.stats?.traits || []) {
      const text = sentences(trait.text).join(" ");
      const amount = /\bregains (\d+) hit points at the start of (?:each of )?its turns?\b/i.exec(text);
      if (!amount) continue;
      const stop = /\btakes ([^.]*?)\bdamage\b[^.]*?, (?:this trait|its regeneration|it) (?:doesn't|does not)/i.exec(text)?.[1] || "";
      return {name: blockName(trait.name), text: sentences(text).filter(s => !/dies only if/i.test(s)).join(" "), amount: Number(amount[1]),
        stops: stop.toLowerCase().match(new RegExp("\\b(" + TYPES + ")\\b", "g")) || [],
        fromZero: /dies only if it starts its turn with 0 hit points/i.test(text)};
    }
    return null;
  }
  // The same rule as Enemy::may_regenerate in src/party/initiative.rs: at 0 HP, but not dead yet.
  function mayRegenerate(enemy) {
    return enemy?.hp === 0 && !conditions(enemy.conditions).some(c => c.toLowerCase() === "dead")
      && Boolean(regeneration(enemy.template)?.fromZero);
  }

  // A repeated save: "At the end of each of its turns, the target can make another Wisdom saving
  // throw", "repeats the save at the end of each of its turns", "… at the end of its next turn".
  function repeatSave(text) {
    const all = sentences(text);
    for (const sentence of all) {
      const match = /\bat the (start|end) of (?:each of )?(?:its|their) turns?\b[^.]*?\b(?:repeats?|makes?|succeed)\b[^.]*?\bsav(?:e|ing)\b/i.exec(sentence)
        || /\bsav(?:e|ing throw)\b at the (start|end) of (?:each of )?(?:its|their) (?:next )?turns?\b/i.exec(sentence)
        || /\buntil the (start|end) of its next turn, at which point it repeats the save\b/i.exec(sentence);
      if (!match) continue;
      const whole = all.join(" ");
      const ability = new RegExp("\\b(" + ABILITY + ") saving throw", "i");
      const dc = new RegExp("\\bDC (\\d+) (?:" + ABILITY + ") saving throw|\\b(?:" + ABILITY + ") saving throw: DC (\\d+)", "i").exec(whole);
      return {edge: match[1].toLowerCase(), ability: (ability.exec(sentence) || ability.exec(whole))?.[1].toLowerCase() || "",
        dc: dc ? Number(dc[1] || dc[2]) : null};
    }
    return null;
  }

  // What a creature's own turn, or someone else's turn near it, sets off in its stat block.
  function turnRules(template) {
    const monster = template?.monster, out = [];
    if (!monster) return out;
    // In an action, "its turns" are the target's.
    const own = (text, edge, trait) => trait && new RegExp("^at the " + edge + " of (?:each of )?its turns?\\b", "i").test(text)
      || [...text.matchAll(new RegExp("\\bat the " + edge + " of (?:each of )?the ([^.,]+?)'s? turns?\\b", "gi"))]
        .some(([, who]) => names(monster.name, who.split(" ").at(-1)));
    for (const list of BLOCKS) for (const block of monster.stats?.[list] || []) {
      if (/^regeneration/i.test(block.name)) continue;
      for (const text of sentences(block.text)) {
        // Where a creature stands is not on the sheet, and these come up too rarely to repeat.
        if (/\b(sunlight|running water|inside an object)\b/i.test(text)) continue;
        const damage = new RegExp("\\((\\d+d\\d+(?:\\s*[+−-]\\s*\\d+)?)\\) (" + TYPES + ") damage", "i").exec(text);
        const rule = {name: blockName(block.name), text, list, id: block.id, whole: block.text,
          ...(damage ? {damage: {dice: damage[1].replace(/\s+/g, "").replace("−", "-"), type: damage[2].toLowerCase()}} : {})};
        const edge = ["start", "end"].find(edge => own(text, edge, list === "traits"));
        if (edge) { out.push({...rule, on: "own", edge}); continue; }
        if (list !== "traits") continue;
        // "Whenever the golem starts its turn with 60 hit points or fewer, roll a d6."
        const low = /\b(?:whenever|if|when) the [^,.]*? starts its turn (?:with (\d+) hit points or fewer|bloodied)/i.exec(text);
        if (low) out.push({...rule, on: "own", edge: "start", below: low[1] ? Number(low[1]) : "half"});
        // "Any creature that starts its turn within 5 feet of the ghast must succeed on …"
        else if (/\b(?:creature|humanoid)\b[^.]*? starts its turn\b/i.test(text)) out.push({...rule, on: "others", edge: "start"});
      }
    }
    return out;
  }

  // Save-again effects a player's spells may have put on an enemy. `spellText(member, name)`
  // gives {text, concentration} from the player's sheet or the rules database.
  function partySpells(room, spellText) {
    const found = new Map();
    const add = (member, name, held) => {
      const spell = member && name && !found.has(member.member_id + name) ? spellText(member, name) : null;
      if (!spell || spell.concentration && !held) return;
      const save = repeatSave(spell.text);
      if (save) found.set(member.member_id + name, {name, by: member.name, text: spell.text, save: {...save, dc: spell.dc ?? null}});
    };
    for (const member of room.members || []) add(member, member.inspection?.vitals?.concentration, true);
    // Blindness needs no concentration; the fight log remembers who cast it.
    for (const entry of room.combat.log || []) {
      if (entry.kind !== "spell" || room.combat.round - entry.round > 10) continue;
      const row = room.combat.rows.find(r => r.id === entry.by?.id);
      add(room.members?.find(m => m.member_id === row?.damage_recipient), entry.spell, false);
    }
    return [...found.values()];
  }
  // Save-again effects the enemies on the board can put on a player.
  function monsterEffects(room, spellText) {
    const found = new Map();
    for (const {enemy} of room.combat.rows) {
      const monster = enemy?.template?.monster;
      if (!monster) continue;
      for (const list of BLOCKS) for (const block of monster.stats?.[list] || []) {
        const key = monster.name + "/" + block.name;
        if (found.has(key)) continue;
        const save = repeatSave(block.text);
        if (save) found.set(key, {name: blockName(block.name), by: monster.name, text: block.text, save});
        const dc = /spellcasting/i.test(block.name) && /spell save DC (\d+)/i.exec(block.text);
        for (const name of dc ? ["Hold Person", "Hold Monster", "Blindness/Deafness", "Slow", "Confusion", "Hideous Laughter", "Flesh to Stone", "Eyebite", "Power Word Stun", "Phantasmal Killer"] : []) {
          if (!names(block.text, name)) continue;
          const spell = spellText(null, name), again = spell && repeatSave(spell.text);
          if (again) found.set(key + "/" + name, {name, by: monster.name, text: spell.text, save: {...again, dc: Number(dc[1])}});
        }
      }
    }
    return [...found.values()];
  }
  // The conditions on a creature that an effect explains, by the condition's name or the
  // effect's own ("Slow", "Slowed").
  const explained = (list, effect) => list.filter(condition => {
    const word = condition.split(/\s*[(·]/)[0].trim();
    return word.length > 2 && (names(effect.text, word) || word.toLowerCase().startsWith(effect.name.toLowerCase()));
  });

  const conditionsOf = (row, member) => row.enemy
    ? [...new Set([...conditions(row.enemy.conditions), ...(row.enemy.timers || []).filter(t => t.remaining).map(t => t.name)])]
    : member?.inspection?.vitals?.conditions || [];

  // The whole trait when it is short, since a 2024 one gives what a failure does in its next line.
  const said = rule => rule.list === "traits" && rule.whole.length <= 320 ? rule.whole : rule.text;

  // One reminder for each thing `edge` of `row`'s turn sets off. `hits` holds the damage types a
  // creature took since its last turn, as far as the dashboard was told.
  function due({room, row, edge, hits = {}, shownName, spellText}) {
    const board = room.combat, out = [], enemy = row.enemy, name = shownName(row);
    if (row.lair) return out;
    const member = room.members?.find(m => m.member_id === row.damage_recipient);
    const push = item => out.push({id: item.key, row: row.id, ...item});
    if (enemy && edge === "start") {
      const heal = regeneration(enemy.template);
      if (heal && enemy.hp != null && (enemy.hp > 0 ? enemy.hp < (enemy.max_hp ?? Infinity) : mayRegenerate(enemy))) {
        const stopped = heal.stops.filter(type => hits[row.id]?.includes(type));
        push({key: "regen/" + row.id, kind: "regen", amount: heal.amount, stopped: stopped.join(" and "), text: heal.text,
          title: name + (enemy.hp === 0
            ? stopped.length ? " is at 0 HP and took " + stopped.join(" and ") + " damage: it dies" : " is at 0 HP: it regenerates now or dies"
            : stopped.length ? " took " + stopped.join(" and ") + " damage: no " + heal.name + " this turn" : ": " + heal.name)});
      }
    }
    if (!enemy || enemy.hp !== 0) {
      const have = conditionsOf(row, member);
      if (have.length) {
        const effects = enemy ? partySpells(room, spellText) : monsterEffects(room, spellText);
        const matches = effects.filter(effect => effect.save.edge === edge).map(effect => ({effect, clears: explained(have, effect)})).filter(m => m.clears.length);
        // Several effects can explain one condition: ask once, and name them all.
        const groups = new Map();
        for (const match of matches) {
          const key = enemy ? match.effect.by + "/" + match.effect.name : match.clears.join();
          groups.set(key, [...(groups.get(key) || []), match]);
        }
        for (const [key, group] of groups) {
          const source = ({effect}) => effect.by + "'s " + effect.name;
          const save = ({effect}) => [effect.save.ability && effect.save.ability[0].toUpperCase() + effect.save.ability.slice(1), "save", effect.save.dc && "DC " + effect.save.dc].filter(Boolean).join(" ");
          const same = group.every(match => save(match) === save(group[0]));
          push({key: "save/" + row.id + "/" + key, kind: "save", clears: group[0].clears, ability: group[0].effect.save.ability, dc: same ? group[0].effect.save.dc : null,
            player: !enemy, title: name + " saves again" + (same ? ": " + save(group[0]) : ""),
            text: group[0].clears.join(", ") + " from " + group.slice(0, 3).map(match => source(match) + (same ? "" : " (" + save(match) + ")")).join(" or ")
              + ". " + (edge === "end" ? "Its turn just ended." : "Its turn is starting.").replace("Its", enemy ? "Its" : "Their")});
        }
      }
    }
    if (enemy && enemy.hp !== 0) {
      for (const rule of turnRules(enemy.template)) {
        if (rule.on !== "own" || rule.edge !== edge) continue;
        if (rule.below && !(enemy.hp != null && (rule.below === "half" ? enemy.max_hp && enemy.hp * 2 <= enemy.max_hp : enemy.hp <= rule.below))) continue;
        // Ongoing harm from an action, such as Swallow, matters once it has been used.
        if (rule.list !== "traits") {
          const used = (row.actions?.history || []).filter(entry => String(entry.input?.rule || "").endsWith(rule.id));
          const held = board.rows.some(r => !r.enemy && conditionsOf(r, room.members?.find(m => m.member_id === r.damage_recipient)).some(c => names(rule.whole, c)));
          if (!used.length || !held && !used.some(entry => board.round - entry.round <= 1)) continue;
        }
        push({key: "rule/" + row.id + "/" + rule.name, kind: "rule", mute: enemy.template.monster.name + "/" + rule.name, by: row.id,
          title: name + ": " + rule.name, text: said(rule), name: rule.name, damage: rule.damage});
      }
    }
    // What the enemies' presence does to a player or companion starting their turn, once for
    // each kind of enemy.
    if (!enemy && edge === "start") {
      const seen = new Set();
      for (const other of board.rows) {
        if (!other.enemy || other.enemy.hp === 0) continue;
        for (const rule of turnRules(other.enemy.template)) {
          const key = other.enemy.template.monster.name + "/" + rule.name;
          if (rule.on !== "others" || seen.has(key)) continue;
          seen.add(key);
          push({key: "near/" + row.id + "/" + key, kind: "rule", mute: key, by: other.id,
            title: name + ": " + shownName(other) + "'s " + rule.name, text: said(rule), name: rule.name, damage: rule.damage});
        }
      }
    }
    return out;
  }

  return {due, regeneration, mayRegenerate, repeatSave, turnRules, conditions};
})();

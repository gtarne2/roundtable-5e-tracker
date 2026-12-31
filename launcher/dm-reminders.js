// R151: what a turn starting or ending asks of the table, read from the stat blocks, spells and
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
  // R188: what 0 HP sets off: a zombie's Undead Fortitude, a wereboar's Relentless, a magmin's
  // Death Burst.
  function downed(template) {
    const out = [];
    for (const trait of template?.monster?.stats?.traits || []) {
      const text = sentences(trait.text).join(" "), name = blockName(trait.name);
      const least = /\btakes (\d+) damage or less that would reduce it to 0 hit points\b/i.exec(text);
      if (/\breduces the [^.]*? to 0 hit points\b[^.]*?\bconstitution saving throw\b[^.]*?\b5 (?:\+|plus) the damage\b/i.test(text))
        out.push({how:"save", name, text, unless:/\bunless the damage is radiant\b/i.test(text) ? ["radiant"] : []});
      else if (least) out.push({how:"least", name, text, least:Number(least[1])});
      else if (/\bwhen (?:it|the [\w' -]+?) dies\b/i.test(text) && /\bdamage\b/i.test(text)) out.push({how:"burst", name, text});
    }
    return out;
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
      // Standing in a cloud is the area's business, not a condition's.
      if (/\bcompletely within\b/i.test(sentence)) continue;
      const match = /\bat the (start|end) of (?:each of )?(?:its|their|the [\w' ]+?'s) turns?\b[^.]*?\b(?:repeats?|makes?|succeed)\b[^.]*?\bsav(?:e|ing)\b/i.exec(sentence)
        || /\bsav(?:e|ing throw)\b at the (start|end) of (?:each of )?(?:its|their) (?:next )?turns?\b/i.exec(sentence)
        || /\buntil the (start|end) of its next turn, at which point it (?:must )?repeats? the save\b/i.exec(sentence)
        // Fear lets go only out of the caster's sight.
        || /\b(end)s its turn in a (?:location|space) where it doesn't have line of sight to you\b[^.]*?\bsaving throw\b/i.exec(sentence);
      if (!match) continue;
      const whole = all.join(" ");
      const ability = new RegExp("\\b(" + ABILITY + ") saving throw", "i");
      const dc = new RegExp("\\bDC (\\d+) (?:" + ABILITY + ") saving throw|\\b(?:" + ABILITY + ") saving throw: DC (\\d+)", "i").exec(whole);
      return {edge: match[1].toLowerCase(), ability: (ability.exec(sentence) || ability.exec(whole))?.[1].toLowerCase() || "",
        dc: dc ? Number(dc[1] || dc[2]) : null, ...(/\bline of sight\b/i.test(sentence) ? {only: "Only if it can't see the caster."} : {})};
    }
    return null;
  }

  const CONDITIONS = "blinded|charmed|deafened|frightened|grappled|incapacitated|invisible|paralyzed|petrified|poisoned|prone|restrained|stunned|unconscious";
  const capital = word => word[0].toUpperCase() + word.slice(1);

  // R189: the conditions an action's own text puts on its target: "it is grappled (escape DC
  // 14)", "has the Prone condition", "or be knocked prone". A save the hit still asks for comes
  // with them, so the DM is asked how it went. "If the target is prone" gives nothing.
  function inflicts(text) {
    const found = [];
    let save = null, escape = null;
    for (const sentence of sentences(text)) {
      // A worse result, or a later one, is the DM's to read.
      if (/^second failure|^failure by \d|\bfails\b[^.]*? by \d+ or more\b|\breduces (?:the target|it) to 0\b/i.test(sentence)) break;
      const asked = new RegExp("\\bDC (\\d+) (" + ABILITY + ") saving throw|\\b(" + ABILITY + ") saving throw: DC (\\d+)", "i").exec(sentence);
      // The next save in a longer text belongs to a later turn.
      if (asked && !found.length) save = {ability:(asked[2] || asked[3]).toLowerCase(), dc:Number(asked[1] || asked[4])};
      if (/\b(?:at the (?:start|end) of|repeats? the sav)/i.test(sentence) && found.length) continue;
      for (const match of sentence.matchAll(new RegExp("\\b(?:is|be|becomes?|falls?|are|knocked|has the|have the|and(?: the)?) (?:knocked |also |magically )?(" + CONDITIONS + ")\\b", "gi"))) {
        const before = sentence.slice(0, match.index).split(/[,;:.]|\bor\b/i).at(-1);
        if (!/\bfails\b/i.test(before) && /\b(?:if|while|against|when|already|immune|that|who|another)\b/i.test(before) || /^ (?:or|creature|target)\b/i.test(sentence.slice(match.index + match[0].length))) continue;
        const name = capital(match[1].toLowerCase());
        if (name !== "Invisible" && !found.includes(name)) found.push(name);
      }
      for (const listed of sentence.matchAll(new RegExp("\\b(?:is|has the) (?:" + CONDITIONS + "), (" + CONDITIONS + ")\\b", "gi")))
        if (!found.includes(capital(listed[1].toLowerCase()))) found.push(capital(listed[1].toLowerCase()));
      escape ??= /\bescape DC (\d+)/i.exec(sentence)?.[1] ?? null;
    }
    return found.length ? {conditions:found, save, escape:escape && Number(escape)} : null;
  }

  // What an area does to whoever is in it: "Each creature that starts its turn in the webs or
  // that enters them …". `edges` are the turn boundaries that count, `enters` whether walking in
  // does, `ability` the save, `conditions` what a failure brings, and `damages` whether that is
  // dice. Null for a spell whose text gives its area no such rule, such as Call Lightning.
  function areaRule(text) {
    const all = sentences(text);
    const found = all.filter(s => !/\bline of sight\b|\bexposed to fire\b|\bmore than \d+ feet\b|\bwhile not within\b/i.test(s) && (
      /\b(?:creature|enemy)\b[^.]*?\b(?:starts?|ends?) (?:its|it) turn (?:there|in|inside|within)\b/i.test(s)
      || /\b(?:creature|enemy)\b[^.]*?\bwithin\b[^.]*? at the start of its turn\b/i.test(s)
      || /\b(?:creature|enemy)\b[^.]*?\b(?:enters?|moves into or within|moves to a space within|moves (?:to )?within)\b[^.]*?\b(?:area|there|wall|sphere|cylinder|emanation|line|webs|cloud)\b/i.test(s)
      && /\b(?:sav(?:e|ing)|takes? \d+d\d+|takes the same damage)\b/i.test(s)));
    if (!found.length) return null;
    const trigger = found.join(" ");
    const edges = ["start", "end"].filter(edge => edge === "start" ? /\bstarts? its turn|at the start of its turn/i.test(trigger) : /\bends? (?:its|it) turn/i.test(trigger));
    // What follows the trigger, up to the rules for getting out or for later turns. A "same save"
    // points back at the one the casting asked for.
    const last = all.indexOf(found[0]);
    const again = /\b(?:also|same|that|this) sav(?:e|ing throw)|\bmakes? (?:this|that) save|\bsame damage/i.test(trigger);
    const outcome = [...(again ? all.slice(0, last) : []), ...found, ...all.slice(last + 1, last + 3)]
      .filter(s => !/\b(?:use its action|take an action|exposed to fire)\b/i.test(s)).join(" ");
    const save = new RegExp("\\b(" + ABILITY + ") saving throw", "i");
    const ability = (save.exec(trigger) || save.exec(outcome) || save.exec(all.join(" ")))?.[1].toLowerCase() || "";
    return {edges, enters: /\b(?:enters?|moves)\b/i.test(trigger), ability,
      conditions: [...new Set([...outcome.matchAll(new RegExp("\\b(?:is|be|becomes?|falls?|are|has the|have the) (" + CONDITIONS + ")\\b", "gi"))].map(m => capital(m[1].toLowerCase())))],
      // "Until the end of the current turn", as Stinking Cloud's poison.
      brief: /\buntil the end of the current turn\b/i.test(outcome),
      damages: /\b\d+d\d+\b[^.]*?\bdamage\b|\bsame damage\b|\b\d+ \w+ damage\b/i.test(outcome), text: found.join(" ")};
  }

  // Getting out of an effect with an action: "A creature restrained by the webs can use its
  // action to make a Strength check …".
  function breakFree(text) {
    const all = sentences(text);
    for (const sentence of all) {
      if (!/\b(?:use (?:its|an) action|takes? an action|as an action)\b/i.test(sentence)) continue;
      const roll = new RegExp("\\b(?:DC (\\d+) )?((?:" + ABILITY + ")(?: or (?:" + ABILITY + "))?) (?:\\((\\w+)\\) )?(check|saving throw)", "i").exec(sentence)
        || /\brepeat the (save)\b/i.exec(sentence);
      const frees = new RegExp("\\b(?:" + CONDITIONS + "|trapped|enclosed|dancing) (?:creature|target)|\\b(?:creature|target) (?:" + CONDITIONS + ") by|break free|collect itself|\\b(?:de)tach|\\bthe target\\b[^.]*\\bescape", "i");
      if (!roll || !frees.test(sentence)) continue;
      const whole = all.join(" ");
      const ability = roll[2] || new RegExp("\\b(" + ABILITY + ") saving throw", "i").exec(whole)?.[1];
      return {ability: ability?.toLowerCase() || "", skill: roll[3] || "", save: !roll[4] || /sav/i.test(roll[4]), dc: roll[1] && roll[2] ? Number(roll[1]) : null, text: sentence};
    }
    return null;
  }

  // What a held spell does at a turn boundary besides a repeated save: Ensnaring Strike's thorns,
  // Confusion's d10.
  function ongoing(text) {
    for (const sentence of sentences(text)) {
      const at = /\bat the (start|end) of each of (?:its|their|the [\w' ]+?'s) turns?\b/i.exec(sentence);
      const damage = at && new RegExp("\\b(\\d+d\\d+) (" + TYPES + ") damage", "i").exec(sentence);
      if (damage || at && /\brolls? (?:a |1)d\d+\b/i.test(sentence))
        return {edge: at[1].toLowerCase(), text: sentence, ...(damage ? {damage: {dice: damage[1], type: damage[2].toLowerCase()}} : {})};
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

  // Everything an effect's text asks of whoever has its condition, or null for nothing.
  function lasting(text, dc) {
    const save = repeatSave(text), free = breakFree(text), harm = ongoing(text);
    if (!save && !free && !harm) return null;
    return {save: save && {...save, dc: save.dc ?? dc}, free: free && {...free, dc: free.dc ?? dc}, harm};
  }

  // Lasting effects a player's spells may have put on an enemy. `spellText(member, name)`
  // gives {text, concentration} from the player's sheet or the rules database.
  function partySpells(room, spellText) {
    const found = new Map();
    const add = (member, name, held) => {
      const spell = member && name && !found.has(member.member_id + name) ? spellText(member, name) : null;
      if (!spell || spell.concentration && !held) return;
      const rules = lasting(spell.text, spell.dc ?? null);
      if (rules) found.set(member.member_id + name, {name, by: member.name, from: room.combat.rows.find(r => !r.enemy && r.damage_recipient === member.member_id)?.id, text: spell.text, ...rules});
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
  const MONSTER_SPELLS = ["Hold Person", "Hold Monster", "Blindness/Deafness", "Slow", "Confusion", "Hideous Laughter", "Flesh to Stone", "Eyebite", "Power Word Stun", "Phantasmal Killer",
    "Web", "Entangle", "Black Tentacles", "Ensnaring Strike", "Irresistible Dance", "Fear", "Weird", "Sunburst", "Contagion", "Sleep", "Ray of Enfeeblement", "Freezing Sphere"];
  // Lasting effects the enemies on the board can put on a player.
  function monsterEffects(room, spellText) {
    const found = new Map();
    for (const {id, enemy} of room.combat.rows) {
      const monster = enemy?.template?.monster;
      if (!monster) continue;
      for (const list of BLOCKS) for (const block of monster.stats?.[list] || []) {
        const key = monster.name + "/" + block.name;
        if (found.has(key)) continue;
        const rules = !/spellcasting/i.test(block.name) && lasting(block.text, null);
        if (rules) found.set(key, {name: blockName(block.name), by: monster.name, from: id, text: block.text, ...rules});
        const dc = /spellcasting/i.test(block.name) && /spell save DC (\d+)/i.exec(block.text);
        for (const name of dc ? MONSTER_SPELLS : []) {
          if (!names(block.text, name)) continue;
          const spell = spellText(null, name, /2024/.test(enemy.template.pack?.edition) ? "2024" : "2014"), rules = spell && lasting(spell.text, Number(dc[1]));
          if (rules) found.set(key + "/" + name, {name, by: monster.name, from: id, text: spell.text, ...rules});
        }
      }
    }
    return [...found.values()];
  }
  // The conditions on a creature that an effect explains, by the condition's name or the
  // effect's own ("Slow", "Slowed", "Confused").
  const explained = (list, effect) => list.filter(condition => {
    const word = condition.split(/\s*[(·]/)[0].trim();
    return word.length > 2 && (names(effect.text, word) || word.toLowerCase().startsWith(effect.name.toLowerCase().slice(0, 6)));
  });

  // Live conditions the DM sent a player (R189), as {name, grant, dc}.
  const sentTo = (room, member) => (room.offers || []).filter(offer => member && offer.sender === room.self_id && offer.recipient === member
    && offer.effect.kind === "buff" && offer.effect.amount.condition && ["pending", "claimed", "accepted"].includes(offer.status))
    .map(offer => ({name: capital(offer.effect.amount.condition), grant: offer.effect.amount.grant_id, dc: offer.effect.amount.escape_dc ?? null, waiting: offer.status !== "accepted"}));
  function escapes(room, row) {
    if (row.enemy) return conditions(row.enemy.conditions).map(name => ({name, dc: Number(/\bescape DC (\d+)/i.exec(name)?.[1]) || null})).filter(hold => hold.dc);
    const have = room.members?.find(m => m.member_id === row.damage_recipient)?.inspection?.vitals?.conditions;
    return sentTo(room, row.damage_recipient).filter(hold => hold.dc && (!have || have.includes(hold.name)));
  }
  // R186: enemies that can take a legendary action now that someone else's turn is over. `resting`
  // holds the rows whose turn ended and those whose turn starts, whole groups included (R220).
  function legendary({room, resting, able, shownName}) {
    return room.combat.rows.filter(row => row.enemy && !row.guest && !row.stance && !resting.has(row.id)
      && row.enemy.hp !== 0 && row.actions?.legendary_left > 0 && able(row)).map(row => {
      const left = row.actions.legendary_left;
      const picks = row.actions.rules.filter(rule => rule.policy.cost === "legendary" && rule.policy.legendary <= left && !rule.counter.spent && rule.counter.remaining !== 0)
        .map(rule => ({rule: rule.id, label: blockName(rule.name) + (rule.policy.legendary > 1 ? " (" + rule.policy.legendary + ")" : "")}));
      return {id: "legendary/" + row.id, kind: "legendary", row: row.id, left, picks, mute: "legendary/" + row.id,
        title: shownName(row) + " can take a legendary action", text: left + (left === 1 ? " use" : " uses") + " left until its own turn."};
    }).filter(item => item.picks.length);
  }

  const conditionsOf = (row, member) => row.enemy
    ? [...new Set([...conditions(row.enemy.conditions), ...(row.enemy.timers || []).filter(t => t.remaining).map(t => t.name)])]
    : member?.inspection?.vitals?.conditions || [];

  // The whole trait when it is short, since a 2024 one gives what a failure does in its next line.
  const said = rule => rule.list === "traits" && rule.whole.length <= 320 ? rule.whole : rule.text;

  // One reminder for each thing `edge` of `row`'s turn sets off. `hits` holds the damage types a
  // creature took since its last turn, as far as the dashboard was told.
  function due({room, row, edge, hits = {}, shownName, spellText}) {
    // R155: a guest is a player here. Only their conditions are the DM's to keep.
    const board = room.combat, out = [], enemy = row.guest ? null : row.enemy, name = shownName(row);
    if (row.lair) return out;
    const member = room.members?.find(m => m.member_id === row.damage_recipient);
    const push = item => out.push({id: item.key, row: row.id, ...item});
    // R187: a spent breath weapon comes back on a d6.
    if (enemy && edge === "start" && enemy.hp !== 0) for (const rule of row.actions?.rules || []) {
      const back = rule.policy.recharge;
      if (!back || !rule.counter.spent) continue;
      const on = back.minimum < back.die ? back.minimum + "–" + back.die : String(back.die);
      push({key: "recharge/" + row.id + "/" + rule.id, kind: "recharge", rule: rule.id, name: rule.name.replace(/\s*\(recharge[^)]*\)/i, ""), ...back,
        title: name + ": roll a d" + back.die + " for " + rule.name.replace(/\s*\(recharge[^)]*\)/i, ""), text: "It is spent. It comes back on " + on + "."});
    }
    // R189: a hold the DM put on a player, with its escape DC.
    for (const hold of edge === "start" ? escapes(room, row) : [])
      push({key: "free/" + row.id + "/" + hold.name, kind: "free", clears: [hold.name], held: !row.enemy, ability: "strength or dexterity", skill: "", save: false, dc: hold.dc, player: !row.enemy,
        title: name + " can use " + (enemy ? "its" : "their") + " action to escape: DC " + hold.dc, text: hold.name + ". Athletics or Acrobatics check."});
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
    if (row.enemy?.hp !== 0) {
      const have = conditionsOf(row, member);
      if (have.length) {
        const effects = enemy ? partySpells(room, spellText) : monsterEffects(room, spellText);
        const held = effects.map(effect => ({effect, clears: explained(have, effect)})).filter(m => m.clears.length);
        const matches = held.filter(({effect}) => effect.save?.edge === edge);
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
            player: !row.enemy, title: name + " saves again" + (same ? ": " + save(group[0]) : ""),
            damage: group.length === 1 && group[0].effect.harm?.edge === edge ? group[0].effect.harm.damage : undefined, name: group[0].effect.name, by: group[0].effect.from,
            text: group[0].clears.join(", ") + " from " + group.slice(0, 3).map(match => source(match) + (same ? "" : " (" + save(match) + ")")).join(" or ")
              + ". " + (edge === "end" ? "Its turn just ended." : "Its turn is starting.").replace("Its", enemy ? "Its" : "Their") + (group.length === 1 && group[0].effect.save.only ? " " + group[0].effect.save.only : "")});
        }
        // Thorns that hurt each turn, a d10 to roll: asked with the save when both come together.
        for (const {effect} of held) if (effect.harm?.edge === edge && effect.save?.edge !== edge)
          push({key: "harm/" + row.id + "/" + effect.by + "/" + effect.name, kind: "rule", mute: effect.by + "/" + effect.name, by: effect.from,
            title: name + ": " + effect.by + "'s " + effect.name, text: effect.harm.text, name: effect.name, damage: effect.harm.damage});
        // Breaking free costs the creature's action, so it is a choice for the turn that starts.
        // Several webs on the board still make one way out to remember.
        const ways = edge === "start" ? held.filter(({effect}) => effect.free) : [];
        if (ways.length) {
          const {effect, clears} = ways[0], {ability, skill, save, dc} = effect.free;
          const roll = free => [free.ability.split(" ").map(word => word === "or" ? word : capital(word)).join(" ") + (free.skill ? " (" + free.skill + ")" : ""), free.save ? "save" : "check", free.dc && "DC " + free.dc].filter(Boolean).join(" ");
          const same = ways.every(way => roll(way.effect.free) === roll(effect.free));
          push({key: "free/" + row.id, kind: "free", clears, ability, skill, save, dc: same ? dc : null, player: !row.enemy,
            title: name + " can use " + (enemy ? "its" : "their") + " action to break free" + (same ? ": " + roll(effect.free) : ""),
            text: clears.join(", ") + " from " + ways.slice(0, 3).map(way => way.effect.by + "'s " + way.effect.name + (same ? "" : " (" + roll(way.effect.free) + ")")).join(" or ") + "."});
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
          const held = board.rows.some(r => (!r.enemy || r.guest) && conditionsOf(r, room.members?.find(m => m.member_id === r.damage_recipient)).some(c => names(rule.whole, c)));
          if (!used.length || !held && !used.some(entry => board.round - entry.round <= 1)) continue;
        }
        push({key: "rule/" + row.id + "/" + rule.name, kind: "rule", mute: enemy.template.monster.name + "/" + rule.name, by: row.id,
          title: name + ": " + rule.name, text: said(rule), name: rule.name, damage: rule.damage});
      }
    }
    // What the enemies' presence does to a player or companion starting their turn, once for
    // each kind of enemy. One the players can't see isn't beside them yet (R243).
    if (!enemy && edge === "start") {
      const seen = new Set();
      for (const other of board.rows) {
        if (!other.enemy || other.guest || other.enemy.hp === 0 || other.stance || !other.enemy.revealed) continue;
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

  return {due, downed, inflicts, legendary, sentTo, explained, regeneration, mayRegenerate, repeatSave, areaRule, breakFree, ongoing, turnRules, conditions};
})();

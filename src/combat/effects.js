const effectControls = (() => {
  const byId = (id) => document.getElementById(id);
  const editor = byId("effect-editor");
  const form = byId("effect-form");
  const clock = byId("effect-clock");
  const feedback = byId("effect-feedback");
  const kinds = ["manual", "rounds", "seconds", "start", "end", "short", "long"];
  const timed = (kind) => ["rounds", "seconds", "start", "end"].includes(kind);
  const kindLabel = {manual: "Persistent", rounds: "Rounds", seconds: "Game time",
    start: "Turn start", end: "Turn end", short: "Short or long rest", long: "Long rest"};
  let editing = null;
  let activeBefore = new Set();
  let lastRender = "";

  // Stat changes an effect makes on its target (R79): speed in feet, AC, attack and damage
  // bonuses, saving throw bonus, and a die added once to attacks or saves (4 is +1d4).
  const MOD_KEYS = ["speed", "ac", "attack", "attackDie", "damage", "save", "saveDie"];
  const DICE = [0, 4, 6, 8, 10, 12];
  function cleanMods(source) {
    if (!source || typeof source !== "object") return null;
    const mods = {};
    for (const key of MOD_KEYS) {
      const value = Number(source[key]) || 0;
      if (!Number.isInteger(value) || !value) continue;
      if (key.endsWith("Die") ? DICE.includes(value) : Math.abs(value) <= 100) mods[key] = value;
    }
    return Object.keys(mods).length ? mods : null;
  }
  const signed = (value) => (value >= 0 ? "+" : "") + value;
  function describeMods(mods) {
    mods = cleanMods(mods);
    if (!mods) return "";
    const roll = (bonus, die) => [bonus ? signed(bonus) : "", die ? "+1d" + die : ""].filter(Boolean).join(" ");
    const parts = [];
    if (mods.speed) parts.push(signed(mods.speed) + " ft. speed");
    if (mods.ac) parts.push(signed(mods.ac) + " AC");
    const both = (mods.attack || mods.attackDie) && mods.attack === mods.save && mods.attackDie === mods.saveDie;
    if (both) parts.push(roll(mods.attack, mods.attackDie) + " to attack rolls and saving throws");
    else if (mods.attack || mods.attackDie) parts.push(roll(mods.attack, mods.attackDie) + " to attack rolls");
    if (mods.damage) parts.push(signed(mods.damage) + " weapon damage");
    if (!both && (mods.save || mods.saveDie)) parts.push(roll(mods.save, mods.saveDie) + " to saving throws");
    return parts.join(" · ");
  }
  function effectMods(effect) {
    return cleanMods(effect.mods) || (effect.shield ? {ac: 5} : null);
  }
  /** The stat changes active effects make on a participant. The same spell twice counts once. */
  function modsFor(state, target = "owner") {
    const total = {speed: 0, ac: 0, attack: 0, attackDie: 0, damage: 0, save: 0, saveDie: 0, sources: {}};
    const seen = new Set();
    for (const effect of entries(state)) {
      const mods = active(effect) && effect.target === target && effectMods(effect);
      const name = String(effect.name || "").trim().toLowerCase();
      if (!mods || seen.has(name)) continue;
      seen.add(name);
      for (const [key, value] of Object.entries(mods)) {
        total[key] = key.endsWith("Die") ? Math.max(total[key], value) : total[key] + value;
        (total.sources[key] ||= []).push(effect.name);
      }
    }
    return total;
  }
  /** The stat changes as a party buff offer carries them. */
  // R104, R189: conditions a buff spell or the DM can put on a target (BuffCondition on the
  // wire), and the name the target's effect takes, so the sheet shows the condition and shares it.
  const BUFF_CONDITIONS = Object.fromEntries(["Invisible", "Blinded", "Charmed", "Deafened", "Frightened", "Grappled", "Incapacitated",
    "Paralyzed", "Petrified", "Poisoned", "Prone", "Restrained", "Stunned", "Unconscious"].map(name => [name.toLowerCase(), name]));
  function buffCondition(value) {
    const key = String(value || "").trim().toLowerCase();
    return Object.hasOwn(BUFF_CONDITIONS, key) ? key : null;
  }
  // Greater Invisibility lasts through attacks and spells.
  const lasting = (name) => /\b(greater|improved)\b/i.test(name || "");
  function conditionNote(condition, mods, spell) {
    const text = {invisible: "Can't be seen without magic or a special sense." + (lasting(spell) ? "" : " Ends early if the target attacks or casts a spell (Invisibility).")}[condition] || "";
    return [text, describeMods(mods)].filter(Boolean).join(" · ");
  }
  // R205: a named effect the target's sheet has to remember (BuffMark on the wire): a die to add
  // once, or something that will happen later.
  const MARKS = {
    bardic_inspiration: {name: "Bardic Inspiration", valid: (value) => [6, 8, 10, 12].includes(value),
      describe: (value) => "+1d" + value + " to one attack, check or save"},
    death_ward: {name: "Death Ward", valid: (value) => value == null, describe: () => "Drop to 1 HP instead of 0, once"},
    haste: {name: "Haste", valid: (value) => value == null, describe: () => "Double speed, advantage on Dexterity saves, and one more action each turn: one attack, Dash, Disengage, Hide or use an object"},
    heroism: {name: "Heroism", valid: (value) => Number.isInteger(value) && value > 0 && value <= 1000, describe: (value) => value + " temporary HP at the start of each of your turns, and you can't be frightened"},
    aid: {name: "Aid", valid: (value) => Number.isInteger(value) && value > 0 && value <= 1000, describe: (value) => "+" + value + " HP and maximum HP"},
    invisibility: {name: "Invisibility", valid: (value) => value == null, describe: () => "Ends if you attack or cast a spell"},
  };
  function cleanMark(mark) {
    const known = mark && Object.hasOwn(MARKS, mark.kind) && MARKS[mark.kind];
    return known && known.valid(mark.value) ? {kind: mark.kind, ...(mark.value == null ? {} : {value: mark.value})} : null;
  }
  const describeMark = (mark) => cleanMark(mark) ? MARKS[mark.kind].describe(mark.value) : "";
  /** The active effect on the owner that carries this mark. */
  const marked = (state, kind) => entries(state).find((effect) => active(effect) && effect.target === "owner" && effect.mark?.kind === kind && cleanMark(effect.mark)) || null;
  function wireBuff(effect) {
    const mods = cleanMods(effect.mods);
    const condition = buffCondition(effect.condition);
    const mark = cleanMark(effect.mark);
    if (!mods && !condition && !mark) return null;
    return {speed: mods?.speed || 0, ac: mods?.ac || 0, attack: mods?.attack || 0, attack_die: mods?.attackDie || 0,
      damage: mods?.damage || 0, save: mods?.save || 0, save_die: mods?.saveDie || 0, ...(condition ? {condition} : {}), ...(mark ? {mark} : {})};
  }
  function fromWire(amount) {
    return cleanMods({speed: amount.speed, ac: amount.ac, attack: amount.attack, attackDie: amount.attack_die,
      damage: amount.damage, save: amount.save, saveDie: amount.save_die});
  }

  function entries(state) {
    return Array.isArray(state.progress?.effects) ? state.progress.effects : [];
  }

  function active(effect) {
    return !effect.ended && (!timed(effect.kind) || effect.remaining > 0);
  }

  function anchoredTo(state, target) {
    return entries(state).filter((effect) => active(effect) && effect.target !== target
      && ["start", "end"].includes(effect.kind) && (effect.anchor || effect.target) === target);
  }

  function endForRemovedTarget(state, target, assignments = new Map()) {
    for (const effect of anchoredTo(state, target)) {
      const replacement = assignments.get(effect.id);
      if (replacement) effect.anchor = replacement;
      else {
        effect.ended = true;
        effect.anchorRemoved = true;
      }
    }
    for (const effect of entries(state)) {
      if (effect.target === target && active(effect)) {
        effect.ended = true;
        effect.targetRemoved = true;
      }
    }
  }

  const removal = byId("remove-participant");
  const removalForm = byId("remove-participant-form");
  let pendingRemoval;

  function removeParticipant(key, name, remove) {
    const state = previewEncounter.current();
    const affected = anchoredTo(state, key);
    const apply = (assignments) => {
      previewEncounter.transact((draft) => {
        const order = encounterTracker.turns(draft);
        if (anchoredTo(draft, key).some((effect) => !assignments.has(effect.id))
            || [...assignments.values()].some((replacement) => replacement && !order.some((row) => row.key === replacement))) {
          byId("encounter-status").textContent = "Initiative or effects changed. Open participant removal again.";
          return false;
        }
        if (!remove(draft)) return false;
        endForRemovedTarget(draft, key, assignments);
        return "removing " + name;
      });
    };
    if (!affected.length) {
      apply(new Map());
      return;
    }
    const replacements = encounterTracker.turns(state).filter((row) => row.key !== key);
    byId("remove-participant-heading").textContent = "Remove " + name;
    byId("removed-turn-effects").replaceChildren(...affected.map((effect) => {
      const label = node("label", effect.name);
      const select = node("select");
      select.name = String(effect.id);
      select.add(new Option("End effect", ""));
      for (const row of replacements) select.add(new Option("Follow " + row.name, row.key));
      label.append(select);
      return label;
    }));
    pendingRemoval = apply;
    removal.showModal();
  }

  byId("cancel-participant-removal").onclick = () => removal.close();
  removalForm.onsubmit = (event) => {
    event.preventDefault();
    const assignments = new Map(Array.from(new FormData(removalForm), ([id, key]) => [Number(id), key]));
    removal.close();
    pendingRemoval(assignments);
  };

  function participants(state) {
    // Another player is listed once, under their member key: that is what carries a buff to
    // their sheet. initiativeEntry maps it back to their turn.
    const members = partyActions.members();
    const listed = new Set(members.map(member => member.member_id));
    return new Map([
      ["owner", encounterTracker.ownerName],
      ...(state.companions?.cards || []).map((card) => [`companion:${card.id}`, card.name]),
      ...(state.progress?.partyClock
        ? partyInitiative.rows(state).filter(row => row.key?.startsWith("party:") && !(Array.isArray(row.shared) && listed.has(row.member_id))).map(row => [row.key,row.name])
        : (state.progress?.actors || []).map(actor => [`actor:${actor.id}`, actor.name])),
      // Other players in the party room, so buffs can reach their sheets outside a fight too.
      ...members.map(member => [partyActions.memberKey(member), partyActions.memberLabel(member)]),
    ]);
  }

  function initiativeEntry(state, key) {
    if (!key.startsWith("companion:")) {
      const member = state.progress?.partyClock && partyActions.members().find(member => partyActions.memberKey(member) === key);
      return member && partyInitiative.rows(state).find(row => Array.isArray(row.shared) && row.member_id === member.member_id)?.key || key;
    }
    const card = state.companions?.cards.find((card) => `companion:${card.id}` === key && companionControls.available(card));
    return card ? actionEconomy.turnKey(state,key) : null;
  }

  // Hidden enemies reach the sheet as "DM turn" rows. Pickers leave them out.
  function hiddenKeys(state) {
    return new Set(state.progress?.partyClock
      ? partyInitiative.rows(state).filter(row => row.score === null && row.name === "DM turn").map(row => row.key) : []);
  }

  function spellParticipants(state) {
    return new Map([...participants(state)].filter(([key]) => !key.startsWith("companion:") || initiativeEntry(state, key)));
  }

  function setSpellTargets(state, focus, targets) {
    const names = spellParticipants(state);
    if (targets.length > focus.trackedSpell.limit || targets.some((target) => !names.has(target))) return false;
    const progress = state.progress ||= previewEncounter.emptyProgress();
    progress.effects ||= [];
    const current = progress.effects.filter((effect) => active(effect) && effect.linkedFocus === focus.id);
    for (const effect of current) if (!targets.includes(effect.target)) effect.ended = true;
    // R104: a spell such as Invisibility gives each target a condition, named so the sheet
    // shows its icon and shares it with the DM's map.
    const condition = buffCondition(focus.trackedSpell.condition);
    for (const target of new Set(targets)) {
      if (current.some((effect) => effect.target === target)) continue;
      progress.effects.push({id: ++progress.sequence, name: condition ? BUFF_CONDITIONS[condition] : focus.name, notes: focus.trackedSpell.notes, target,
        kind: "manual", category: condition ? "condition" : "effect", linkedFocus: focus.id, spellKind: focus.trackedSpell.kind,
        source: focus.trackedSpell.source, ...(condition ? {condition} : {}), ...(condition === "invisible" && !lasting(focus.name) ? {mark: {kind: "invisibility"}} : cleanMark(focus.trackedSpell.mark) ? {mark: cleanMark(focus.trackedSpell.mark)} : {}),
        ...(cleanMods(focus.trackedSpell.mods) ? {mods: cleanMods(focus.trackedSpell.mods)} : {})});
    }
    return true;
  }

  /** Puts a timed buff spell such as Longstrider on each chosen target (R79). */
  function applyBuff(state, {name, mods, mark, seconds, targets, source}) {
    const names = spellParticipants(state);
    mods = cleanMods(mods);
    mark = cleanMark(mark);
    if (!mods && !mark || targets.some((target) => !names.has(target))) return false;
    const progress = state.progress ||= previewEncounter.emptyProgress();
    progress.effects ||= [];
    for (const target of new Set(targets)) {
      const timedBuff = Number.isInteger(seconds) && seconds > 0;
      // Casting it again replaces it.
      const before = mark && progress.effects.find((effect) => active(effect) && effect.target === target && effect.mark?.kind === mark.kind);
      if (before) before.ended = true;
      progress.effects.push({id: ++progress.sequence, name, notes: [describeMods(mods), describeMark(mark)].filter(Boolean).join(" · "), target, category: "effect",
        kind: timedBuff ? "seconds" : "manual", remaining: timedBuff ? seconds : null, ...(mods ? {mods} : {}), ...(mark ? {mark} : {}), source});
    }
    return true;
  }

  function endConcentrationEffects(state) {
    for (const effect of entries(state)) {
      if (active(effect) && effect.linkedFocus != null && state.focus.active?.id !== effect.linkedFocus) {
        effect.ended = true;
        effect.endedByConcentration = true;
      }
    }
    if (!state.focus.active?.trackedSpell && state.progress) delete state.progress.spellTurnReminder;
  }
  previewEncounter.reconcile(endConcentrationEffects);

  // R177: the condition that leaves the owner unable to act, or "".
  const INCAPACITATING = /^(incapacitated|paralyzed|petrified|stunned|unconscious)\b/i;
  function incapacitated(state) {
    return entries(state).find((effect) => effect.target === "owner" && active(effect) && INCAPACITATING.test(effect.name))?.name || "";
  }

  function recordShield(state, name, source) {
    const progress = state.progress ||= previewEncounter.emptyProgress();
    const effects = progress.effects ||= [];
    const prior = effects.find((effect) => active(effect) && effect.shield);
    if (prior) prior.ended = true;
    effects.push({id: ++progress.sequence, name, target: "owner", category: "effect", kind: "start", anchor: "owner",
      remaining: 1, clockLimit: 6, shield: true, mods: {ac: 5}, source, notes: "+5 AC, including against the triggering attack. Check whether the hit still lands before recording damage."});
  }

  // R172: Dodge lasts until your next turn starts. As a condition it reaches the DM too.
  function recordDodge(state, notes) {
    const progress = state.progress ||= previewEncounter.emptyProgress();
    const effects = progress.effects ||= [];
    if (effects.some((effect) => active(effect) && effect.name === "Dodging" && effect.target === "owner")) return;
    effects.push({id: ++progress.sequence, name: "Dodging", target: "owner", category: "condition", kind: "start", anchor: "owner",
      remaining: 1, clockLimit: 6, notes});
  }

  function boundary(state, phase, current) {
    const reminders = [];
    // R212, R215: Rage is judged as the turn ends, and Heroism gives its HP as the turn starts.
    if (current === "owner") buffReminders[phase === "end" ? "turnEnds" : "turnStarts"](state);
    for (const effect of entries(state)) {
      if (active(effect) && effect.kind === phase && initiativeEntry(state, effect.anchor || effect.target) === current) {
        effect.remaining -= 1;
      }
      if (phase === "start" && effect.spellKind === "moonbeam" && active(effect) && initiativeEntry(state, effect.target) === current) {
        const name = participants(state).get(effect.target);
        const reminder = effect.name + " · " + name + " · " + effect.notes;
        reminders.push(reminder);
        previewEncounter.log(state, "effect", reminder, effect.source);
      }
    }
    if (reminders.length) state.progress.spellTurnReminder = reminders.join(" · ");
  }

  function advanceRounds(state, rounds, {initiative = false} = {}) {
    tickRoundEffects(state, rounds);
    for (const card of state.companions?.cards || []) companionControls.advance(card, "rounds", rounds, state);
    return advanceTime(state, rounds * 6, {initiative});
  }

  /** R209: true in a fight while this is the effect's last round. A turn-long effect such as
      Shield counts only on the turn that ends it, or it would always be true. */
  function lastRound(effect, state) {
    if (state.progress?.active === false || !state.progress?.current) return false;
    const focus = state.focus?.active;
    if (effect.linkedFocus != null) return focus?.id === effect.linkedFocus && focus.remaining > 0 && focus.remaining <= 6;
    if (effect.ended || !(effect.remaining > 0)) return false;
    return effect.kind === "rounds" ? effect.remaining === 1 : effect.kind === "seconds" ? effect.remaining <= 6
      : effect.kind === "end" && effect.remaining === 1 && initiativeEntry(state, effect.anchor || effect.target) === state.progress.current;
  }

  // R223: time outside a fight, from a rest or the DM's buttons. Turns go by too, so what lasts
  // "until your next turn" runs out. Returns the names of what ended.
  function passTime(state, seconds) {
    const running = () => [...entries(state).filter(active).map(effect => effect.name), state.focus.active?.name].filter(Boolean);
    const before = running();
    for (const effect of entries(state)) {
      if (active(effect) && (effect.kind === "start" || effect.kind === "end")) {
        effect.remaining = Math.max(0, effect.remaining - seconds / 6);
      }
    }
    advanceRounds(state, seconds / 6);
    const after = running();
    return [...new Set(before)].filter(name => !after.includes(name));
  }

  function tickRoundEffects(state, rounds) {
    for (const effect of entries(state)) {
      if (active(effect) && effect.kind === "rounds") {
        effect.remaining = Math.max(0, effect.remaining - rounds);
      }
    }
  }

  function advanceTime(state, seconds, {initiative = false} = {}) {
    const progress = state.progress ||= previewEncounter.emptyProgress();
    progress.elapsedSeconds = Math.min(Number.MAX_SAFE_INTEGER, (progress.elapsedSeconds || 0) + seconds);
    let concentrationExpired = false;
    for (const card of state.companions?.cards || []) companionControls.advance(card, "seconds", seconds, state);
    for (const effect of entries(state)) {
      if (active(effect) && effect.kind === "seconds") {
        effect.remaining = Math.max(0, effect.remaining - seconds);
      }
      if (!initiative && active(effect) && effect.clockLimit != null) {
        effect.clockLimit = Math.max(0, effect.clockLimit - seconds);
        if (!effect.clockLimit) effect.remaining = 0;
      }
    }
    const focus = state.focus;
    if (focus.active?.remaining != null) {
      focus.active.remaining = Math.max(0, focus.active.remaining - seconds);
      if (focus.active.remaining === 0) {
        previewEncounter.log(state, "expiration", `Concentration expired · ${focus.active.name}`);
        focus.active = null;
        focus.pending = [];
        concentrationExpired = true;
      }
    }
    return { concentrationExpired };
  }

  function displayTime(seconds) {
    const parts = [];
    for (const [size, label] of [[3600, "h"], [60, "min"], [1, "sec"]]) {
      const count = Math.floor(seconds / size);
      if (count) parts.push(`${count} ${label}`);
      seconds %= size;
    }
    return parts.join(" ");
  }

  function deadline(effect, state, names, order) {
    if (effect.ended) return effect.targetRemoved ? "Target removed" : effect.anchorRemoved ? "Turn participant removed"
      : effect.endedByConcentration ? "Concentration ended" : effect.endedBySource ? "Ended by its caster"
      : effect.endedByRest ? "Ended on a rest" : "Ended manually";
    if (!active(effect)) return "Expired";
    if (effect.linkedFocus != null) return "While concentrating";
    switch (effect.kind) {
      // A buff from another player ends by itself when that player's spell or concentration does.
      case "manual": {
        const from = effect.partyOffer && String(effect.notes || "").match(/(?:^| · )From ([^·]+)$/)?.[1].trim();
        return from ? `Until ${from === "the DM" ? "the DM" : from} ends it` : "Until you end it";
      }
      case "short": return "Until the next short or long rest";
      case "long": return "Until the next long rest";
      case "rounds": {
        const remaining = `${effect.remaining} round${effect.remaining === 1 ? "" : "s"} remaining`;
        return state.progress?.active === false ? remaining : `${remaining} · start of round ${(state.progress?.round || 1) + effect.remaining}`;
      }
      case "seconds": return `${displayTime(effect.remaining)} of game time remaining`;
      default: {
        const anchor = effect.anchor || effect.target;
        const name = names.get(anchor) || "Unavailable participant";
        const entry = initiativeEntry(state, anchor);
        const shared = entry === "owner" && anchor !== "owner" ? " (with owner)" : "";
        const phase = effect.kind === "start" ? "Start" : "End";
        const count = effect.remaining === 1 ? "next matching turn" : `${effect.remaining} matching turns remaining`;
        const waiting = state.progress?.active === false ? " · encounter inactive" : order.has(entry) ? "" : " · waiting for an initiative entry";
        return `${phase} of turn: ${name}${shared} · ${count}${waiting}`;
      }
    }
  }

  function node(tag, text) {
    const created = document.createElement(tag);
    if (text !== undefined) created.textContent = text;
    return created;
  }

  function action(effect, label, kind) {
    const button = node("button", label);
    button.type = "button";
    button.dataset.effectAction = kind;
    button.dataset.effectId = effect.id;
    button.setAttribute("aria-label", `${label}: ${effect.name}`);
    return button;
  }

  function view(state) {
    const names = participants(state);
    const order = new Set(encounterTracker.turns(state).map((row) => row.key));
    const remaining = (effect) => deadline(effect, state, names, order);
    function card(effect, showTarget = true) {
      const result = node("article");
      // R243: a condition with no clock is one line: its name, what ends it, and End.
      if (effect.category === "condition" && effect.kind === "manual" && active(effect) && !describeMods(effectMods(effect))) {
        result.className = "effect-line";
        result.append(withConditionRule(node("h3", effect.name), effect.name));
        const about = [showTarget && effect.target !== "owner" ? names.get(effect.target) || "Unavailable participant" : "",
          effect.linkedFocus != null ? remaining(effect) : "", String(effect.notes || "").replace(/(?:^| · )From (?:the )?DM(?= · |$)/g, "").replace(/^ · /, "")].filter(Boolean).join(" · ");
        const text = node("p", about);
        text.title = about;
        const end = action(effect, "End effect", "end");
        end.textContent = "End";
        result.append(text, ...(effect.partyOffer ? [] : [Object.assign(action(effect, "Edit effect", "edit"), {className: "quiet-button", textContent: "Edit"})]), end);
        return result;
      }
      const tags = node("div");
      tags.className = "status-chips";
      if (effect.category === "condition") tags.append(chip("Condition", "condition"));
      if (effect.kind !== "manual") tags.append(chip(kindLabel[effect.kind] || "Effect", effect.kind));
      result.append(withConditionRule(node("h3", effect.name), effect.name), ...(tags.childElementCount ? [tags] : []));
      if (showTarget) result.append(node("p", names.get(effect.target) || "Unavailable participant"));
      const time = node("strong", remaining(effect));
      time.classList.toggle("is-last-round", active(effect) && lastRound(effect, state));
      result.append(time);
      const changes = describeMods(effectMods(effect));
      if (changes && !String(effect.notes || "").startsWith(changes)) {
        const line = node("p", changes);
        line.className = "effect-mods";
        result.append(line);
      }
      if (effect.notes) {
        const notes = node("p", effect.notes);
        notes.className = "effect-notes";
        result.append(notes);
      }
      const controls = node("div");
      controls.className = "companion-card-actions";
      controls.append(action(effect, "Edit effect", "edit"));
      controls.append(active(effect) ? action(effect, "End effect", "end") : action(effect, "Remove effect", "remove"));
      result.append(controls);
      return result;
    }
    // R272: one spell held on several creatures is one card that names them all, with each one's buttons folded away.
    function group(effects) {
      const result = card(effects[0]);
      const who = effects.map((effect) => names.get(effect.target) || "Unavailable participant");
      result.querySelector(":scope > p").textContent = who.slice(0, -1).join(", ") + " and " + who.at(-1);
      const fold = node("details");
      fold.append(node("summary", "Edit or end one"), ...effects.map((effect, i) => {
        const line = node("div");
        line.className = "effect-line";
        const edit = action(effect, "Edit", "edit"), end = action(effect, "End", "end");
        for (const button of [edit, end]) button.setAttribute("aria-label", `${button.textContent} effect: ${effect.name} on ${who[i]}`);
        edit.className = "quiet-button";
        line.append(node("p", who[i]), edit, end);
        return line;
      }));
      result.querySelector(":scope > .companion-card-actions").replaceWith(fold);
      return result;
    }
    const targets = new Map();
    for (const effect of entries(state)) {
      if (!active(effect)) continue;
      if (!targets.has(effect.target)) targets.set(effect.target, []);
      targets.get(effect.target).push(effect);
    }
    return {names, order, remaining, card, group, activeFor: (target) => targets.get(target) || []};
  }

  // R97: conditions named like the 5e ones get their icon (icons/*.svg) in the chip.
  const CONDITION_ICONS = new Set(["blinded", "charmed", "deafened", "exhaustion", "frightened", "grappled", "hexed", "incapacitated",
    "invisible", "paralyzed", "petrified", "poisoned", "prone", "restrained", "stunned", "unconscious", "concentration"]);
  function chip(text, kind, iconName) {
    const result = node("span", text);
    result.className = "status-chip";
    result.dataset.statusKind = kind;
    const word = String(iconName || "").trim().toLowerCase().split(/[\s(·]/)[0];
    const key = {hex: "hexed", concentrating: "concentration"}[word] || word;
    if (CONDITION_ICONS.has(key)) {
      const mark = node("span");
      mark.className = "ri";
      mark.dataset.icon = key;
      mark.setAttribute("aria-hidden", "true");
      result.prepend(mark);
    }
    return result;
  }

  function indicators(effects, limit) {
    const state = previewEncounter.current();
    const children = effects.slice(0, limit).map((effect) => {
      const mark = chip(effect.name, effect.category === "condition" ? "condition" : effect.kind, effect.name);
      if (lastRound(effect, state)) {
        mark.classList.add("is-last-round");
        mark.append(" · last round");
      }
      return withConditionRule(mark, effect.name);
    });
    if (effects.length > limit) {
      const more = chip("+" + (effects.length - limit), "manual");
      more.title = effects.slice(limit).map((effect) => effect.name).join(", ");
      children.push(more);
    }
    return children;
  }

  function render() {
    const state = previewEncounter.current();
    byId("game-time-elapsed").textContent = `Elapsed game time · ${displayTime(state.progress?.elapsedSeconds || 0) || "0 sec"}`;
    const effects = entries(state);
    const display = view(state);
    const signature = JSON.stringify([effects, [...display.names], [...display.order], state.progress?.round, state.progress?.active, state.progress?.current, state.focus.active?.id, state.focus.active?.remaining]);
    if (signature === lastRender) return;
    lastRender = signature;
    const expired = effects.filter((effect) => activeBefore.has(effect.id) && !effect.ended && !active(effect));
    activeBefore = new Set(effects.filter(active).map((effect) => effect.id));
    if (expired.length) feedback.textContent = `Expired: ${expired.map((effect) => effect.name).join(", ")}.`;
    const live = byId("effect-list");
    const past = byId("ended-effect-list");
    live.replaceChildren();
    past.replaceChildren();
    const groups = new Map();
    for (const effect of effects) {
      const held = active(effect) && effect.linkedFocus != null && effect.category !== "condition";
      const key = held ? JSON.stringify([effect.linkedFocus, effect.name, effect.notes, effectMods(effect)]) : effect.id;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(effect);
    }
    for (const list of groups.values()) {
      (active(list[0]) ? live : past).append(list.length > 1 ? display.group(list) : display.card(list[0]));
    }
    if (!live.childElementCount && !state.focus.active) live.append(node("p", "No active effects."));
    byId("effects").classList.toggle("effects-empty", !activeBefore.size && !state.focus.active);
    byId("ended-effects").hidden = past.childElementCount === 0;
    // The bard's die has its own button by the name.
    const ownerEffects = byId("owner-effects");
    ownerEffects.replaceChildren(...indicators(display.activeFor("owner").filter((effect) => effect.mark?.kind !== "bardic_inspiration"), 4));
    ownerEffects.hidden = !ownerEffects.childElementCount;
  }

  function formFields() {
    const kind = form.elements.kind.value;
    byId("effect-amount").hidden = !timed(kind);
    form.elements.remaining.required = timed(kind);
    form.elements.remaining.disabled = !timed(kind);
    byId("effect-time-unit").hidden = kind !== "seconds";
    byId("effect-anchor").hidden = !["start", "end"].includes(kind);
  }

  function choose(select, options, value) {
    if (!options.has(value)) options.set(value, "Unavailable participant");
    select.replaceChildren(...[...options].map(([key, label]) => new Option(label, key)));
    select.value = value;
  }

  function fillEffect(effect, target, category) {
    const state = previewEncounter.current();
    const hidden = hiddenKeys(state);
    const names = new Map([...participants(state)].filter(([key]) => !hidden.has(key) || [effect?.target, effect?.anchor, target].includes(key)));
    choose(form.elements.target, names, names.has(effect?.target) ? effect.target : target);
    choose(form.elements.anchor, new Map([["", "Effect target"], ...names]), names.has(effect?.anchor) ? effect.anchor : "");
    form.elements.name.value = effect?.name || "";
    form.elements.notes.value = effect?.notes || "";
    form.elements.category.value = effect?.category || category;
    form.elements.kind.value = effect?.kind || "manual";
    form.elements.remaining.value = Math.max(1, effect?.remaining || 1);
    form.elements.unit.value = "1";
    const mods = cleanMods(effect?.mods) || {};
    for (const key of MOD_KEYS) form.elements["mod-" + key].value = mods[key] ? String(mods[key]) : key.endsWith("Die") ? "0" : "";
    byId("effect-mod-fields").open = Boolean(effect?.mods);
    formFields();
  }

  const presets = () => sessionView.get("effectPresets") || [];
  const preset = form.elements.preset;
  const presetStatus = byId("effect-preset-feedback");
  const deletePreset = byId("delete-effect-preset");
  function renderPresets(selected = "") {
    preset.replaceChildren(new Option("Choose a preset", ""), ...presets().map((entry) => new Option(entry.name, entry.name)));
    preset.value = selected;
    deletePreset.disabled = !selected;
  }
  function open(effect, target = "owner", category = "effect") {
    editing = effect?.id ?? null;
    renderPresets();
    presetStatus.textContent = "";
    fillEffect(effect, target, category);
    editor.showModal();
    if (!effect) form.elements.name.focus();
  }

  byId("add-effect").addEventListener("click", () => open());
  // The two boxes in the column are hidden while empty in a party, so More has their buttons.
  for (const more of document.querySelectorAll("[data-press]")) more.addEventListener("click", () => byId(more.dataset.press).click());
  byId("effect-cancel").addEventListener("click", () => editor.close());
  form.elements.kind.addEventListener("change", formFields);
  function readEffect() {
    const data = new FormData(form);
    const name = data.get("name").trim();
    const kind = data.get("kind");
    const remaining = timed(kind) ? Number(data.get("remaining")) * (kind === "seconds" ? Number(data.get("unit")) : 1) : null;
    if (!name || !kinds.includes(kind)) return;
    if (remaining !== null && (!Number.isInteger(remaining) || remaining < 1 || remaining > 0xffffffff)) {
      form.elements.remaining.setCustomValidity("Enter a shorter duration.");
      form.reportValidity();
      form.elements.remaining.setCustomValidity("");
      return;
    }
    const mods = cleanMods(Object.fromEntries(MOD_KEYS.map((key) => [key, Number(data.get("mod-" + key)) || 0])));
    return { name, notes: data.get("notes").trim(), target: data.get("target"), mods,
      category: data.get("category") === "condition" || buffCondition(name.toLowerCase()) ? "condition" : "effect",
      anchor: ["start", "end"].includes(kind) ? data.get("anchor") : "", kind, remaining,
      ended: false, endedByRest: false, targetRemoved: false, anchorRemoved: false };
  }
  preset.onchange = () => {
    const selected = presets().find((entry) => entry.name === preset.value);
    deletePreset.disabled = !selected;
    if (!selected) return;
    const names = participants(previewEncounter.current());
    const missing = !names.has(selected.target) || selected.anchor && !names.has(selected.anchor);
    fillEffect(selected, form.elements.target.value, form.elements.category.value);
    presetStatus.textContent = missing ? "A saved participant is unavailable. Review the target and turn." : "";
  };
  byId("save-effect-preset").onclick = () => {
    if (!form.reportValidity()) return;
    const effect = readEffect();
    if (!effect) return;
    sessionView.set("effectPresets", [...presets().filter((entry) => entry.name !== effect.name), effect]);
    renderPresets(effect.name);
    presetStatus.textContent = "Preset saved.";
  };
  deletePreset.onclick = () => {
    sessionView.set("effectPresets", presets().filter((entry) => entry.name !== preset.value));
    renderPresets();
    presetStatus.textContent = "Preset removed.";
  };
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const effect = readEffect();
    if (!effect) return;
    const {name} = effect;
    const id = editing;
    editor.close();
    encounterTracker.update((progress) => {
      const effects = progress.effects ||= [];
      if (id === null) effects.push({ ...effect, id: ++progress.sequence });
      else {
        const current = effects.find((entry) => entry.id === id);
        if (!current) return false;
        Object.assign(current, effect);
      }
      feedback.textContent = "Effect saved.";
      return (id === null ? "adding " : "editing ") + name;
    });
  });

  document.addEventListener("click", (event) => {
    const add = event.target.closest("[data-add-target-effect]");
    if (add) {
      open(null, add.dataset.addTargetEffect, add.dataset.category);
      return;
    }
    const control = event.target.closest("[data-effect-action]");
    if (!control) return;
    const id = Number(control.dataset.effectId);
    if (control.dataset.effectAction === "edit") {
      const effect = entries(previewEncounter.current()).find((entry) => entry.id === id);
      if (effect) open(effect);
      return;
    }
    encounterTracker.update((progress) => {
      const effects = progress.effects || [];
      const index = effects.findIndex((entry) => entry.id === id);
      if (index < 0) return false;
      const name = effects[index].name;
      if (control.dataset.effectAction === "end" && active(effects[index])) {
        effects[index].ended = true;
      } else if (control.dataset.effectAction === "remove" && !active(effects[index])) {
        effects.splice(index, 1);
      } else return false;
      feedback.textContent = control.dataset.effectAction === "end" ? "Effect ended." : "Effect removed.";
      return (control.dataset.effectAction === "end" ? "ending " : "removing ") + name;
    });
  });

  clock.addEventListener("submit", (event) => {
    event.preventDefault();
    const data = new FormData(clock);
    const elapsed = Number(data.get("elapsed"));
    const rounds = data.get("unit") === "rounds";
    const seconds = elapsed * (rounds ? 6 : Number(data.get("unit")));
    if (!Number.isInteger(seconds) || seconds < 1 || seconds > 0xffffffff) {
      feedback.textContent = "Enter a shorter elapsed time.";
      return;
    }
    previewEncounter.transact((state) => {
      if (state.progress?.partyClock) {feedback.textContent = "The DM controls game time."; return false;}
      if (rounds) advanceRounds(state, elapsed);
      else advanceTime(state, seconds);
      feedback.textContent = "In-game time advanced.";
      return "advancing game time";
    });
  });

  document.addEventListener("preview-encounter-change", render);
  document.addEventListener("preview-encounter-undo", () => { feedback.textContent = ""; });
  render();
  return { boundary, advanceRounds, advanceTime, passTime, tickRoundEffects, displayTime, endForRemovedTarget, removeParticipant, indicators,
    view, entries, active, spellParticipants, hiddenKeys, setSpellTargets, recordShield, recordDodge, applyBuff, cleanMods, describeMods, modsFor,
    incapacitated, endConcentrationEffects, chip, lastRound, wireBuff, fromWire, cleanMark, describeMark, marked, buffCondition, conditionNote, conditionName: (key) => BUFF_CONDITIONS[buffCondition(key)] || null };
})();

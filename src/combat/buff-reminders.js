// R212 to R215: effects that do something later. Rage that may end with the turn, Hex and
// Hunter's Mark that move when their target falls, and what Haste, Heroism and Aid do as they run
// and end. The state changes hang on the effect itself, so Undo, reloads and offers keep them.
const buffReminders = (() => {
  const byId = (id) => document.getElementById(id);
  const {clean, effectNamed} = playerTraits;
  const modern = (state) => state.focus?.rules === "2024";
  const fighting = (state) => Boolean(state.progress && state.progress.active !== false && state.progress.current);

  // R213: spells that add a die to each hit on one chosen creature.
  const QUARRY = {
    "hex": {die: "1d6", type: () => "necrotic", fits: () => true},
    "hunter's mark": {die: "1d6", type: (state) => modern(state) ? "force" : "", fits: (kind, state) => kind === "weapon" || modern(state)},
  };
  const quarry = (name) => Object.hasOwn(QUARRY, clean(name)) ? QUARRY[clean(name)] : null;
  /** The die the spell being concentrated on adds to this kind of attack: {text, title}, or null. */
  function extraDie(state, kind) {
    const spell = state.focus?.active, found = kind && spell && sheetSettings.get("remindMarks") && quarry(spell.name);
    if (!found || !found.fits(kind, state)) return null;
    const type = found.type(state);
    return {text: "+" + found.die + " " + spell.name.replace("Hunter's Mark", "Mark"), title: spell.name + ": " + found.die + (type ? " " + type : "") + " more on each hit against its target"};
  }
  /** Rage's extra damage on a weapon row, or null: melee attacks with Strength. */
  function rageDamage(state, name) {
    if (!rage(state) || !name || combatTools.reachOf({name}) === "ranged") return null;
    // Thrown, a weapon gets it only by the 2024 rules.
    const melee = combatTools.reachOf({name}) === "either" && !modern(state);
    const level = hitReminders.barbarianLevel();
    const amount = level >= 16 ? 4 : level >= 9 ? 3 : 2;
    return {text: "+" + amount + " Rage" + (melee ? " in melee" : ""), title: "Rage: " + amount + " more damage on each hit with a melee attack that uses Strength"};
  }
  const foes = (state) => state.progress?.partyClock
    ? (partyInitiative.board()?.rows || []).filter((row) => partyInitiative.isEnemy(row) && row.score !== null && !row.lair_turn && !row.guest).map(({key, name, down}) => ({key, name, down}))
    : (state.progress?.actors || []).map((actor) => ({key: "actor:" + actor.id, name: actor.name, down: actor.hp === 0}));
  /** The creature the spell was on, once it has fallen or left: {effect, spell, foes}, or null. */
  function fallen(state) {
    const spell = state.focus?.active;
    if (spell?.trackedSpell?.kind !== "quarry" || !fighting(state) || !sheetSettings.get("remindMarks")) return null;
    const linked = effectControls.entries(state).filter((effect) => effect.linkedFocus === spell.id);
    const others = foes(state), up = (effect) => effectControls.active(effect) && !others.find((foe) => foe.key === effect.target)?.down;
    return linked.length && !linked.some(up) ? {effect: linked.at(-1), spell, foes: others.filter((foe) => !foe.down)} : null;
  }

  // R212: 2014 Rage ends with a turn without an attack or damage since the last one. 2024 Rage
  // ends with the turn after it began unless it is extended. The sheet only asks a player who
  // marks what they do; for the others it can't know whether they attacked.
  const rage = (state) => effectNamed(state, "Rage");
  const rages = playerTraits.features.some((entry) => /^rage$/i.test(entry.name));
  function keepRage(state, why) {
    const effect = rage(state);
    if (why !== "attack" && modern(state)) return;
    if (effect) effect.kept = true;
    // What came before the Rage, since the last turn, counts too.
    else if (rages) state.progress.rageKept = true;
  }
  function endRage(state) {
    const effect = rage(state);
    if (effect) effect.ended = true;
    for (const ability of state.progress.abilities || []) if (clean(ability.name) === "rage" && ability.kind !== "use") ability.active = false;
    delete state.progress.rageAsk;
  }
  function turnEnds(state) {
    const effect = rage(state), progress = state.progress, used = progress.economyUsed?.owner || {}, earlier = progress.rageKept;
    delete progress.rageKept;
    if (!effect) return;
    const began = effect.entered === (progress.turnSequence || 0) - 1;
    const kept = effect.kept || earlier || modern(state) && (began || used["bonus-action"]);
    delete effect.kept;
    if (!kept && (used.action || used["bonus-action"]) && sheetSettings.get("remindRage")) progress.rageAsk = true;
  }
  function turnStarts(state) {
    delete state.progress.rageAsk;
    const brave = effectControls.marked(state, "heroism");
    if (brave && encounterTracker.grantOwnerTemporaryHp(state.progress, brave.mark.value)) {
      brave.gave = true;
      previewEncounter.log(state, "effect", brave.name + " · " + brave.mark.value + " temporary HP");
    }
  }

  // What starts and ends with an effect on this character, wherever it was changed from.
  previewEncounter.reconcile((state) => {
    const progress = state.progress;
    if (!progress) return;
    for (const effect of effectControls.entries(state)) {
      if (effect.target !== "owner" || !effect.mark) continue;
      const on = effectControls.active(effect), {kind, value} = effect.mark;
      if (kind === "aid" && on !== Boolean(effect.gave)) {
        // In a 2014 beast's shape the character's own HP wait elsewhere.
        const own = beastShape.kept(state), hp = own || encounterTracker.hp(state);
        if (!hp) continue;
        const max = hp.max == null ? null : Math.max(1, hp.max + (on ? value : -value));
        if (on && hp.current === 0) delete progress.deathSaves;
        const next = {max, current: on ? hp.current + value : max == null ? hp.current : Math.min(hp.current, max)};
        if (own) Object.assign(own, next);
        else progress.hp = {...hp, ...next};
        effect.gave = on;
      }
      if (kind === "heroism" && !on && effect.gave) {
        const hp = encounterTracker.hp(state);
        // Whatever is left of its own temporary HP goes with it; a bigger amount came from elsewhere.
        if (hp?.temporary && hp.temporary <= value) progress.hp = {...hp, temporary: 0};
        effect.gave = false;
      }
      if (kind === "haste" && !on && !effect.gave) {
        effect.gave = true;
        if (!fighting(state)) continue;
        const now = progress.current === "owner";
        progress.effects.push({id: ++progress.sequence, name: modern(state) ? "Incapacitated" : "Haste ended", target: "owner", category: "condition",
          kind: "end", anchor: "owner", remaining: now ? 2 : 1, lethargy: true,
          notes: modern(state) ? "Haste ended: your speed is 0 until the end of your next turn." : "You can't move or take actions until after your next turn."});
        previewEncounter.log(state, "effect", "Haste ended · next turn lost");
      }
    }
    // Knocked out ends Rage, once nothing can keep the character up any more.
    const hit = progress.hit, waiting = hit && !hit.done && hit.after?.current === 0 && hit.turn === (progress.turnSequence || 0) && !hit.reacted;
    if (rage(state) && (encounterTracker.hp(state)?.current === 0 && !waiting || modern(state) && effectControls.incapacitated(state))) endRage(state);
  });

  /** Lines for the player who is up next (R207). */
  function upNext(state) {
    const lines = [], lost = effectControls.entries(state).find((effect) => effect.lethargy && effectControls.active(effect));
    if (lost) lines.push(["Haste ended", "you can't move or act this turn"]);
    const down = fallen(state);
    if (down) lines.push([down.spell.name, "its target is down; move it with a bonus action"]);
    if (effectControls.marked(state, "haste")) lines.push(["Haste", "one more action"]);
    if (rage(state) && !rage(state).kept && sheetSettings.get("remindRage")) lines.push(["Rage", modern(state) ? "attack or use a bonus action to keep it" : "attack to keep it"]);
    return lines;
  }

  const panel = document.createElement("div");
  panel.id = "buff-reminders";
  panel.className = "hit-reminders";
  panel.hidden = true;
  panel.setAttribute("aria-label", "Effects waiting for you");
  panel.setAttribute("aria-live", "polite");
  // With the player's other options, because the answer is something they do.
  byId("all-options")?.prepend(panel);
  const button = (label, run, title) => Object.assign(document.createElement("button"), {type: "button", textContent: label, onclick: run, ...(title ? {title} : {})});
  function block(id, text, controls) {
    const box = Object.assign(document.createElement("div"), {className: "buff-reminder"});
    box.dataset.id = id;
    const note = Object.assign(document.createElement("p"), {className: "hit-reminder-note", textContent: text});
    const row = Object.assign(document.createElement("div"), {className: "hit-reminder-actions"});
    row.append(...controls);
    box.append(note, row);
    return box;
  }
  function move(id, target) {
    previewEncounter.transact((state) => {
      const spell = state.focus.active;
      if (spell?.id !== id || !effectControls.setSpellTargets(state, spell, [target])) return false;
      if (!actionEconomy.reason(state, "owner", "bonus-action")) actionEconomy.spend(state, "owner", "bonus-action");
      const name = effectControls.view(state).names.get(target);
      previewEncounter.log(state, "action", "Moved " + spell.name + " to " + name);
      return "moving " + spell.name;
    });
  }
  let hidden = null, signature = "";
  function render() {
    const state = previewEncounter.current();
    const ask = Boolean(state.progress?.rageAsk && rage(state));
    const down = fallen(state);
    // Off turn there is nothing to press, so the lines for whoever is up next say it instead.
    const mine = down && state.progress.current === "owner";
    const next = JSON.stringify([ask, modern(state), down, mine, hidden]);
    if (next === signature) return;
    signature = next;
    const shown = mine && hidden !== down.effect.id ? down : null;
    const nodes = [];
    if (ask) nodes.push(block("rage", modern(state) ? "You didn't attack or use a bonus action to extend your Rage. Does it end?" : "No attack and no damage taken since your last turn. Does your Rage end?", [
      button("Rage ends", () => previewEncounter.transact((draft) => { endRage(draft); previewEncounter.log(draft, "effect", "Rage ended"); return "ending Rage"; })),
      button("Keep raging", () => previewEncounter.transact((draft) => { delete draft.progress.rageAsk; return "keeping Rage"; })),
    ]));
    if (shown) {
      const close = button("×", () => { hidden = shown.effect.id; render(); });
      close.className = "quiet-button hit-reminder-close";
      close.setAttribute("aria-label", "Dismiss");
      nodes.push(block("quarry:" + shown.effect.id, shown.spell.name + ": its target is down. " + (shown.foes.length ? "Move it with a bonus action:" : "You can move it with a bonus action when there is a new target."),
        [...shown.foes.slice(0, 8).map((foe) => button(foe.name, () => move(shown.spell.id, foe.key))), close]));
    }
    panel.replaceChildren(...nodes);
    panel.hidden = !nodes.length;
  }
  document.addEventListener("preview-encounter-change", render);
  document.addEventListener("sheet-settings-change", render);
  render();

  return {quarry, rageDamage, extraDie, fallen, keepRage, turnEnds, turnStarts, upNext};
})();

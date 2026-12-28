// R207 to R211: what a player forgets around their own turn. A few lines while they are up next,
// what is still open beside End Turn, which spells the one-spell rules leave, and Invisibility
// ending when they act. Notes only: nothing here blocks a button or adds a press.
const turnNotes = (() => {
  const byId = (id) => document.getElementById(id);
  const turn = (state) => state.progress?.turnSequence || 0;
  const list = (names, most) => names.slice(0, most).join(", ") + (names.length > most ? " and " + (names.length - most) + " more" : "");
  function ownTurn(state) {
    const progress = state.progress;
    return Boolean(progress && progress.active !== false && actionEconomy.turnKey(state, progress.current || encounterTracker.turns(state)[0]?.key) === "owner");
  }

  // R210: 2014 ties a bonus action spell to action cantrips; 2024 allows one spell slot a turn.
  function cast(state, {name, timing, level, slot}) {
    if (!ownTurn(state)) return;
    const before = state.progress.castTurn?.turn === turn(state) ? state.progress.castTurn : {};
    state.progress.castTurn = {turn: turn(state), name, slot: Boolean(before.slot || slot), bonus: Boolean(before.bonus || timing === "bonus-action"),
      other: Boolean(before.other || timing !== "bonus-action" && level !== 0)};
  }
  /** What the spells already cast this turn mean for this one: {badge, rule}, or null. */
  function spellLimit(state, timing, level) {
    const done = state.progress?.castTurn;
    // Between fights there are no turns to limit.
    if (state.progress?.partyClock && !partyInitiative.board()?.running) return null;
    if (!sheetSettings.get("remindSpells") || done?.turn !== turn(state) || !ownTurn(state)) return null;
    if (state.focus?.rules === "2024") {
      return done.slot && level !== 0 ? {badge: "Slot used", rule: "You can spend only one spell slot on a spell each turn, and you have."} : null;
    }
    if (done.bonus && !(timing === "action" && level === 0)) {
      return {badge: "Cantrips only", rule: "You cast a bonus action spell, so the only other spells this turn are cantrips that take an action."};
    }
    return done.other && timing === "bonus-action" ? {badge: "Not this turn", rule: "You cast a spell that isn't a cantrip, so you can't cast a bonus action spell this turn."} : null;
  }

  /** Names of the bonus actions this character could take now, by what they have left. */
  function bonusActions(state) {
    const names = [];
    for (const row of byId("bonus-action")?.querySelectorAll(".option-row") || []) {
      const tools = row.querySelector(".option-execute"), pin = row.dataset.pin;
      const name = row.querySelector(".option-title").textContent.trim().replace(/\s*\([^)]*\)$/, "");
      const spell = tools?.querySelector("[data-cast-spell]"), stack = tools?.querySelector("[data-consumable]");
      let open = Boolean(tools?.querySelector("[data-record-attack]"));
      if (spell) {
        const level = spell.hasAttribute("data-cast-level") ? Number(spell.dataset.castLevel) : null;
        open = playbook.isPrepared(pin, state) && (level === 0 || concentrationControls.availableSlots(state, level).length > 0) && !spellLimit(state, "bonus-action", level);
      } else if (stack) open = consumableCards.remaining(state, stack.dataset.consumable) > 0;
      else if (tools?.querySelector("[data-feature-use]")) {
        const use = playbook.featureUse(pin, state);
        open = Boolean(use && !use.reason && !use.ability?.active) && !(playerTraits.clean(name) === "rage" && playerTraits.isRaging(state));
      }
      if (open && !names.includes(name)) names.push(name);
    }
    for (const row of byId("bonus-followup-list")?.children || []) {
      const name = row.querySelector("strong, h3, h4")?.textContent.trim();
      if (name && !names.includes(name)) names.push(name);
    }
    return names;
  }

  // R208: only for a player who marks what they do. Someone who says it aloud sees nothing.
  const openLine = document.createElement("small");
  openLine.id = "still-open";
  openLine.className = "still-open";
  openLine.hidden = true;
  byId("end-my-turn").after(openLine);
  function stillOpen(state) {
    const used = state.progress?.economyUsed?.owner || {};
    if (!sheetSettings.get("remindOpen") || !ownTurn(state) || !actionEconomy.tracking(state, "owner") || !used.action && !used["bonus-action"]) return [];
    const open = [];
    const attacks = combatTools.attacksLeft(state, "action");
    if (!used.action) open.push("your action");
    else if (attacks) open.push(attacks + (attacks === 1 ? " attack" : " attacks"));
    if (!used["bonus-action"] && bonusActions(state).length) open.push("bonus action");
    return open;
  }

  // R207: what to think about while the turn before yours plays out.
  function upNext(state) {
    const progress = state.progress || {}, lines = [];
    const attack = progress.lastAttack?.round != null ? progress.lastAttack : null, spell = progress.castTurn;
    const last = attack && (!spell?.name || attack.turn >= spell.turn) ? attack : spell;
    if (last?.name) lines.push(["Last turn", last.name]);
    const bonus = bonusActions(state);
    if (bonus.length) lines.push(["Bonus action", list(bonus, 3)]);
    const slots = encounterTracker.resources(state).filter((pool) => /^(Spell slot|Pact Magic slot):/.test(pool.key))
      .map((pool) => [Number(pool.key.split(":")[1]), pool.capacity - (progress.used?.[pool.key] || 0)]).filter(([, left]) => left > 0).sort(([a], [b]) => a - b);
    if (slots.length) lines.push(["Slots left", slots.map(([level, left]) => left + " × level " + level).join(", ")]);
    const ending = effectControls.entries(state).flatMap((effect) => {
      const when = effectControls.active(effect) && (["start", "end"].includes(effect.kind)
        ? (effect.anchor || effect.target) === "owner" && effect.remaining === 1 && (effect.kind === "start" ? "as your turn starts" : "after your turn")
        : effectControls.lastRound(effect, state) && "this round");
      return when ? [effect.name + " " + when] : [];
    });
    lines.unshift(...buffReminders.upNext(state));
    if (ending.length) lines.push(["Ends", list(ending, 3)]);
    if (characterTrackers.inspired(state)) lines.push(["Unused", characterTrackers.inspirationName(state)]);
    return lines;
  }

  function render() {
    const state = previewEncounter.current();
    const open = stillOpen(state);
    openLine.textContent = open.length ? "Still open: " + open.join(", ") : "";
    openLine.hidden = !open.length;
    const host = byId("up-next-notes");
    if (!host) return;
    const waiting = sheetSettings.get("remindNext") && byId("party-encounter")?.dataset.upNext === "owner";
    const lines = waiting ? upNext(state) : [];
    const signature = JSON.stringify(lines);
    if (host.dataset.lines === signature) return;
    host.dataset.lines = signature;
    host.hidden = !lines.length;
    host.replaceChildren(...lines.flatMap(([label, text]) => [Object.assign(document.createElement("dt"), {textContent: label}),
      Object.assign(document.createElement("dd"), {textContent: text})]));
  }

  /** R211: attacking or casting ends Invisibility, here and on the spell when nobody else has it. */
  function acted(state) {
    const effect = effectControls.marked(state, "invisibility");
    if (!effect) return "";
    effect.ended = true;
    const focus = state.focus;
    if (effect.linkedFocus != null && focus.active?.id === effect.linkedFocus
        && !effectControls.entries(state).some((other) => effectControls.active(other) && other.linkedFocus === effect.linkedFocus)) {
      focus.active = null;
      focus.pending = [];
    }
    previewEncounter.log(state, "effect", "Invisibility ended");
    return " Invisibility ended.";
  }

  for (const event of ["preview-encounter-change", "sheet-settings-change", "followups-changed"]) document.addEventListener(event, render);
  render();
  return {cast, spellLimit, bonusActions, stillOpen, upNext, acted};
})();

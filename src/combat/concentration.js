const concentrationControls = (() => {
  const byId = (id) => document.getElementById(id);
  const activeLabel = byId("active-concentration");
  const duration = byId("concentration-duration");
  const actions = byId("concentration-actions");
  const manage = actions.querySelector("summary");
  document.addEventListener("click", (event) => {
    if (actions.open && !actions.contains(event.target)) {
      if (actions.contains(document.activeElement)) manage.focus({preventScroll: true});
      actions.open = false;
    }
  });
  actions.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !actions.open) return;
    event.preventDefault();
    actions.open = false;
    manage.focus({preventScroll: true});
  });
  const time = byId("concentration-time");
  const damage = byId("concentration-damage");
  const rules = byId("concentration-rules");
  const save = byId("concentration-save");
  const prompt = byId("concentration-save-prompt");
  const last = byId("concentration-last");
  const status = byId("encounter-status");
  const dialog = byId("replace-concentration");
  const castDialog = byId("cast-dialog");
  const castForm = byId("cast-form");
  const damageDialog = byId("damage-dialog");
  const incoming = byId("incoming-event");
  const reactionChoices = [...document.querySelectorAll("#action-groups [data-incoming-events]")]
    .map((tools) => ({tools, cast: tools.querySelector("[data-cast-spell]")}))
    .filter((entry) => entry.cast);
  byId("incoming-event-field").hidden = !reactionChoices.length;
  const targetDialog = byId("spell-target-dialog");
  const manageTargets = byId("manage-spell-targets");
  const guidance = byId("guidance-without-concentration");
  let replacement = null;
  let directCast = null;

  function formatRemaining(seconds, label) {
    if (/\brounds?\b/i.test(label) && seconds % 6 === 0) {
      return `${seconds / 6} round${seconds === 6 ? "" : "s"} remaining`;
    }
    const units = [[3600, "h"], [60, "min"], [1, "sec"]];
    const parts = [];
    for (const [size, unit] of units) {
      const amount = Math.floor(seconds / size);
      if (amount) parts.push(`${amount} ${unit}`);
      seconds %= size;
    }
    return `${parts.join(" ")} remaining`;
  }

  function render() {
    const state = previewEncounter.current();
    const focus = state.focus;
    guidance.checked = state.progress?.guidanceWithoutConcentration === true;
    for (const mark of document.querySelectorAll("[data-guidance]")) mark.hidden = guidance.checked;
    const active = focus.active;
    const current = focus.pending[0];
    activeLabel.textContent = active?.name || "None active";
    activeLabel.closest(".focus-status").classList.toggle("has-concentration", Boolean(active));
    duration.textContent = !active ? "" : active.remaining === null
      ? active.label || "Duration unavailable"
      : formatRemaining(active.remaining, active.label);
    const effectSummary = byId("effect-concentration");
    effectSummary.hidden = !active;
    byId("effect-concentration-name").textContent = active?.name || "";
    byId("effect-concentration-duration").textContent = duration.textContent;
    duration.hidden = !active;
    // R209: amber for its last round, before it ends and not after.
    for (const node of [duration, byId("effect-concentration-duration")]) node.classList.toggle("is-last-round", effectControls.lastRound({kind: "seconds", remaining: active?.remaining ?? 0}, state));
    actions.hidden = !active;
    if (!active) actions.open = false;
    manageTargets.hidden = !active?.trackedSpell;
    time.hidden = !active || active.remaining === null;
    save.hidden = !current;
    save.dataset.promptId = current?.id ?? "";
    const additional = focus.pending.length - 1;
    prompt.textContent = current ? `Constitution save DC ${current.dc} · ${current.damage} damage`
      + (additional > 0 ? ` · ${additional} more pending` : "") : "";
    rules.value = focus.edition || "";
    last.hidden = !focus.last;
    last.textContent = focus.last
      ? `Last save: ${focus.last.result === "success" ? "succeeded" : "failed"} against DC ${focus.last.dc}.`
      : "";
    if (damageDialog.open) renderReactions(state);
  }

  function clear(focus) {
    focus.active = null;
    focus.pending = [];
  }

  function start(state, spell) {
    if (spell.scrollKey !== null && !actionEconomy.spend(state, "owner", spell.timing)) return false;
    if (spell.scrollKey !== null && consumableCards.spend(state, spell.scrollKey) === null) {
      status.textContent = "This scroll is unavailable.";
      return false;
    }
    const focus = state.focus;
    if (state.progress) delete state.progress.spellTurnReminder;
    focus.sequence += 1;
    focus.active = { id: focus.sequence, name: spell.name, label: spell.label, remaining: spell.seconds, repeatBonus: spell.repeatBonus };
    focus.pending = [];
    focus.last = null;
    status.textContent = `Concentrating on ${spell.name}.`;
    if (spell.scrollKey !== null) previewEncounter.log(state, "cast", `Cast ${spell.name} from a scroll`, spell.source);
    return spell.scrollKey === null ? "casting " + spell.name : "using a scroll of " + spell.name;
  }

  function cast(source, scrollKey = null, control = null) {
    const spell = {...readSpell(source, scrollKey), timing: control && actionEconomy.timing(control)};
    previewEncounter.transact((state) => {
      const active = state.focus.active;
      if (!active) return start(state, spell);
      if (dialog.open) return false;
      replacement = { spell, activeId: active.id };
      byId("replace-message").textContent = `End ${active.name} and concentrate on ${spell.name}?`
        + (scrollKey === null ? "" : " Replacing uses one scroll.");
      dialog.returnValue = "keep";
      dialog.showModal();
      return false;
    });
  }

  dialog.addEventListener("close", () => {
    const proposal = replacement;
    replacement = null;
    if (!proposal || dialog.returnValue !== "replace") return;
    previewEncounter.transact((state) => {
      if (state.focus.active?.id !== proposal.activeId) {
        status.textContent = "Active concentration changed. Choose the spell again.";
        return false;
      }
      return start(state, proposal.spell);
    });
  });

  function readSpell(source, scrollKey = null) {
    return {name: source.dataset.focusSpell, label: source.dataset.durationLabel,
      seconds: source.hasAttribute("data-duration-seconds") ? Number(source.dataset.durationSeconds) : null,
      scrollKey, repeatBonus: source.dataset.repeatBonus, source: source.closest("article")?.dataset.sheetEntry};
  }

  function finishCast(proposal, method, pool = "") {
    let placement = null, spellSend = null, castName = null, selfHeal = 0, temporary = "";
    const done = previewEncounter.transact((state) => {
      if (!playbook.isPrepared(proposal.key, state) && method !== "ritual") {
        status.textContent = "This spell is unprepared. Choose a prepared spell or a ritual.";
        return false;
      }
      if (proposal.focus && (state.focus.active?.id ?? null) !== proposal.activeId) {
        status.textContent = "Concentration changed. Choose Cast again.";
        return false;
      }
      if (method === "ritual" && !proposal.ritual) return false;
      if (method !== "ritual" && !actionEconomy.spend(state, "owner", proposal.timing)) return false;
      if (pool && !encounterTracker.spendResource(state, pool)) {
        status.textContent = "That casting resource is unavailable.";
        return false;
      }
      turnNotes.acted(state);
      const result = proposal.focus ? start(state, proposal.focus) : "casting " + proposal.name;
      const roll = result ? spellRoll(proposal, method, pool) : "";
      if (result && proposal.hit) {
        // R166: a smite spell joins the hit it follows, or waits for the next one.
        const dice = roll.replace(/^Damage: /, "") || (unreadUpcast(proposal, method, pool) ? "" : proposal.hit.damage) || "";
        if (proposal.hit.when === "after") combatTools.noteHitSpell(state, proposal.name, dice);
        else if (proposal.focus) state.focus.active.nextHit = {reach: proposal.hit.reach || "", roll: dice};
      }
      if (result) {
        const kind = {cantrip: "cantrip", ritual: "ritual", free: "free use", slot: "spell slot"}[method];
        const source = "option:" + proposal.key;
        const active = state.focus.active;
        const mark = proposal.buff?.mark?.kind === "aid"
          ? {kind: "aid", value: 5 * Math.max(1, (slotLevel(proposal, method, pool) || proposal.level || 2) - 1)} : proposal.buff?.mark;
        if (proposal.focus && (["bless", "moonbeam"].includes(proposal.effect) || proposal.buff || proposal.quarry)) {
          const limit = targetLimit(proposal, method, pool);
          const mods = proposal.buff?.mods || (proposal.effect === "bless" ? {attackDie: 4, saveDie: 4} : null);
          const notes = proposal.effect === "bless" ? "+1d4 to attack rolls and saving throws."
            : proposal.effect === "moonbeam" ? ["At start of turn: Constitution save", proposal.dc ? "DC " + proposal.dc : "", roll || proposal.damage].filter(Boolean).join(" · ")
            : proposal.buff?.condition ? effectControls.conditionNote(proposal.buff.condition, mods, proposal.name)
            : proposal.quarry ? "Extra 1d6 damage on each of " + encounterTracker.ownerName + "'s hits."
            : [effectControls.describeMods(mods), effectControls.describeMark(mark)].filter(Boolean).join(" · ");
          active.trackedSpell = {kind: proposal.quarry ? "quarry" : proposal.effect || "buff", limit, notes, source, ...(mods ? {mods} : {}),
            ...(proposal.buff?.condition ? {condition: proposal.buff.condition} : {}), ...(mark ? {mark} : {})};
          if (!effectControls.setSpellTargets(state, active, proposal.targets || [])) {
            status.textContent = "The target list changed. Open the spell again.";
            return false;
          }
        }
        // R79: a timed buff such as Longstrider goes on each chosen target with its stat changes.
        if (!proposal.focus && proposal.buff && proposal.targets?.length && !effectControls.applyBuff(state,
            {name: proposal.name, mods: proposal.buff.mods, mark, seconds: proposal.buff.seconds, targets: proposal.targets, source})) {
          status.textContent = "The target list changed. Open the spell again.";
          return false;
        }
        const hpBefore = encounterTracker.hp(state)?.current;
        if (proposal.healing && !partyActions.applyHp(state, proposal.recipients, proposal.amount, "healing", proposal.name)) {
          status.textContent = "Healing recipient unavailable. Open the spell again.";
          return false;
        }
        if (proposal.healing && proposal.recipients.includes("owner")) selfHeal = Math.max(0, (encounterTracker.hp(state)?.current ?? hpBefore) - hpBefore) || 0;
        hitReminders.cast(state, proposal, slotLevel(proposal, method, pool) || proposal.level);
        if (proposal.effect === "shield") effectControls.recordShield(state, proposal.name, source);
        if (proposal.summon && proposal.summonCreate) {
          const card = summonCard(proposal.summon, slotLevel(proposal, method, pool) || proposal.summon.level, proposal.summonForm);
          companionControls.conjure(state, card, proposal.focus ? state.focus.active?.id : null);
        }
        const situational = proposal.advantageSelected ? "Advantage · " + proposal.advantage : "";
        previewEncounter.log(state, "cast", ["Cast " + proposal.name, proposal.attackTarget && "Target " + proposal.attackTarget, kind, roll, situational].filter(Boolean).join(" · "), source);
        turnNotes.cast(state, {name: String(proposal.name), timing: proposal.timing, level: proposal.level, slot: method === "slot"});
        castName = String(proposal.name).slice(0, 80);
        combatTools.noteSpellAttack(state, proposal);
        temporary = /^Temporary HP: (.+)$/.exec(roll)?.[1] || "";
      }
      if (result && proposal.map) {
        placement = {...proposal.map, id: crypto.randomUUID(), spell: proposal.name};
        // What the DM needs to resolve the area: the damage roll, its type and the save.
        // Only the dice expression, such as "2d8" or "8d6+3": the preview text also names the
        // damage type, which travels separately.
        const dice = String(roll || proposal.damage || "").match(/\d+d\d+(?:\s*[+-]\s*\d+(?:d\d+)?)*/i)?.[0].replace(/\s+/g, "");
        if (dice && dice.length <= 40) placement.damage = dice;
        if (proposal.damageType) placement.damage_type = proposal.damageType;
        const extra = extraPart(roll || proposal.damage, proposal);
        if (placement.damage && placement.damage_type && extra) {
          placement.extra_damage = extra.dice;
          placement.extra_damage_type = extra.type;
        }
        if (/^#[0-9a-f]{6}$/i.test(proposal.colour || "")) placement.colour = proposal.colour;
        if (/^[a-z]{1,20}$/.test(proposal.look || "")) placement.look = proposal.look;
        const dc = Number(String(proposal.dc || "").match(/\d+/)?.[0]);
        const [ability, branch] = (proposal.spellSave || "").split(" ");
        if (ability && dc >= 1 && dc <= 40) placement.save = {ability, dc, on_success: branch === "half" ? "half" : "none"};
        if (placement.lasts === "concentration") placement.focus = state.focus.active?.id;
        if (placement.focus == null && placement.lasts === "concentration") placement.lasts = "removed";
      }
      // A save spell aimed from the sheet, without a map template (R76): the DM resolves
      // each target's save from the same queue as area spells.
      if (result && !proposal.map && proposal.saveTargets?.length) {
        const dice = String(slotDamage(proposal, method, pool) || "").match(/\d+d\d+(?:\s*[+-]\s*\d+(?:d\d+)?)*/i)?.[0].replace(/\s+/g, "");
        const rollFor = (part) => sheetSettings.get("autoRollArea") ? partyInitiative.templates.rollDice(part) : null;
        const amount = Number.isInteger(proposal.saveDamage) ? proposal.saveDamage : rollFor(dice);
        const dc = Number(String(proposal.dc || "").match(/\d+/)?.[0]);
        const [ability, branch] = (proposal.spellSave || "").split(" ");
        if (Number.isInteger(amount) && ability && dc >= 1 && dc <= 40) {
          spellSend = {id: crypto.randomUUID(), spell: proposal.name, amount: Math.min(100000, amount), targets: proposal.saveTargets,
            save: {ability, dc, on_success: branch === "half" ? "half" : "none"}};
          if (/^[a-z]{1,20}$/.test(proposal.damageType || "")) spellSend.damage_type = proposal.damageType;
          const extra = extraPart(roll || proposal.damage, proposal);
          const extraAmount = extra && (Number.isInteger(proposal.saveExtra) ? proposal.saveExtra : rollFor(extra.dice));
          if (spellSend.damage_type && Number.isInteger(extraAmount)) spellSend.extra = {amount: Math.min(100000, extraAmount), damage_type: extra.type};
        }
      }
      if (!proposal.focus) status.textContent = `Cast ${proposal.name}${method === "slot" ? ` with a level ${slotLevel(proposal, method, pool)} slot` : ""}.`;
      if (proposal.advantageSelected) status.textContent += " Advantage on this attack.";
      if (proposal.firearm && (!proposal.focus || result)) status.textContent += " " + attackModifiers.firearmHint + ".";
      return result;
    });
    Promise.resolve(done).then(async saved => {
      if (temporary) consumableCards.askRoll(saved, temporary, "Temp HP");
      const entry = saved === "durable" && (placement || spellSend) ? previewEncounter.undoEntry()?.id : null;
      const record = entry ? {} : null;
      if (record) casts.set(entry, record);
      if (saved) mapReach.clear();
      if (castName) partyInitiative.templates.logCast(castName).catch(() => {});
      if (selfHeal) partyInitiative.templates.logHp(true, selfHeal);
      if (spellSend) {
        try {
          await partyInitiative.templates.sendSpell(spellSend);
          if (record) record.sent = spellSend;
          status.textContent += " Sent " + spellSend.amount + " damage to the DM for saves.";
        } catch (error) {
          status.textContent += " The damage was not sent to the DM: " + error.message;
        }
      }
      if (!placement) return;
      try {
        const placing = partyInitiative.templates.place(placement);
        if (record) Object.assign(record, {template: placement.id, placing});
        await placing;
        status.textContent += " Template sent to Owlbear.";
      } catch (error) {
        status.textContent += " The template was not placed: " + error.message;
      }
    });
  }

  // Undoing a cast also takes its template off the map. Damage already with the DM stays there.
  const casts = new Map();
  document.addEventListener("preview-encounter-undo", async event => {
    const cast = casts.get(event.detail);
    if (!cast) return;
    casts.delete(event.detail);
    const amounts = cast.template ? partyInitiative.templates.sentFrom(cast.template)
      : cast.sent ? [cast.sent.amount + (cast.sent.extra?.amount || 0)] : [];
    if (amounts.length) status.textContent += " The DM still has your " + amounts.join(" + ") + " damage. Ask them to dismiss it.";
    if (!cast.template) return;
    try {
      await cast.placing;
      await partyInitiative.templates.clear(cast.template);
    } catch (error) { status.textContent += " The template is still on the map: " + error.message; }
  });

  function availableSlots(state, level) {
    return encounterTracker.resources(state).filter((pool) => /^(Spell slot|Pact Magic slot):/.test(pool.key)
      && Number(pool.key.split(":")[1]) >= (level ?? 1)
      && (state.progress?.used[pool.key] || 0) < pool.capacity);
  }

  function spellName(row) {
    return (row.querySelector(".option-title") || row.querySelector("h3")).textContent.trim();
  }

  function interruptionReactions(state, question) {
    const trigger = {attack:"attack", magic_missile:"missile"}[question];
    if (!trigger || actionEconomy.reason(state, "owner", "reaction", true)) return [];
    return reactionChoices.flatMap(({tools, cast}) => {
      const row = tools.closest("article");
      const key = row?.dataset.pin;
      if (tools.dataset.spellEffect !== "shield" || !tools.dataset.incomingEvents.split(" ").includes(trigger)
          || !key || !playbook.isPrepared(key, state)) return [];
      const name = spellName(row);
      return availableSlots(state, Number(cast.dataset.castLevel)).map(pool =>
        ({key, name, pool:pool.key, label:name + " · " + pool.name}));
    });
  }

  function applyInterruptionReaction(state, question, key, pool) {
    const reaction = interruptionReactions(state, question).find(option => option.key === key && option.pool === pool);
    if (!reaction || !actionEconomy.spend(state, "owner", "reaction", true) || !encounterTracker.spendResource(state, pool)) return false;
    const source = "option:" + key;
    effectControls.recordShield(state, reaction.name, source);
    previewEncounter.log(state, "cast", "Cast " + reaction.name + " · spell slot", source);
    return true;
  }

  // R112: the second part of a two-type roll, such as Ice Storm's cold. The cast preview names
  // both ("3d8 bludgeoning + 4d6 cold") when it can scale them; the spell's own text otherwise.
  const title = text => String(text).charAt(0).toUpperCase() + String(text).slice(1);
  function extraPart(roll, proposal) {
    const found = /\+\s*(\d+d\d+)\s+([a-z]+)\s*$/i.exec(String(roll || ""))
      || /^\s*(\d+d\d+)\s+([a-z]+)\s*$/i.exec(proposal.extraDamage || "");
    return found && proposal.extraDamage ? {dice: found[1].toLowerCase(), type: found[2].toLowerCase()} : null;
  }

  function spellRoll(proposal, method, pool) {
    return proposal.previews[slotLevel(proposal, method, pool) - 1] || "";
  }

  // The dice to roll: the slot's, else the spell's own, unless a higher slot changes them
  // in a way the sheet couldn't work out.
  function unreadUpcast(proposal, method, pool) {
    return proposal.upcasts && slotLevel(proposal, method, pool) > proposal.level && !spellRoll(proposal, method, pool);
  }
  function slotDamage(proposal, method, pool) {
    return unreadUpcast(proposal, method, pool) ? "" : spellRoll(proposal, method, pool) || proposal.damage;
  }
  function slotLevel(proposal, method, pool) {
    return method === "slot" ? Number(pool.split(":")[1]) : proposal.level || 0;
  }
  function targetLimit(proposal, method, pool) {
    return proposal.effect === "moonbeam" ? Number.MAX_SAFE_INTEGER
      : proposal.targetCounts[slotLevel(proposal, method, pool) - 1] || (proposal.buff || proposal.quarry ? 1 : 0);
  }
  // Summon spells (R83): the overlay's creature numbers, worked out for the slot.
  function readSummon(text) {
    if (!text) return null;
    try { return JSON.parse(text); } catch { return null; }
  }
  const summonField = byId("cast-summon-field");
  function openSummon(proposal) {
    summonField.hidden = !proposal.summon;
    if (!proposal.summon) return;
    const select = castForm.elements.summonForm;
    select.replaceChildren(...proposal.summon.forms.map((form) => new Option(form, form)));
    byId("cast-summon-form-label").hidden = !proposal.summon.forms.length;
    castForm.elements.summon.checked = true;
    renderSummon();
  }
  function currentSlot() {
    const proposal = directCast;
    if (!proposal) return null;
    const choice = castForm.elements.slot.value;
    const method = proposal.level === 0 ? "cantrip" : ["free", "ritual"].includes(choice) ? choice : "slot";
    return method === "slot" && choice ? Number(choice.split(":")[1]) : proposal.level || proposal.summon?.level || 1;
  }
  function renderSummon() {
    const summon = directCast?.summon;
    if (!summon || summonField.hidden) return;
    const card = summonCard(summon, currentSlot(), castForm.elements.summonForm.value);
    byId("cast-summon-preview").textContent = [card.name, "AC " + card.armor, "HP " + card.maxHp, card.speed].join(" · ");
  }
  castForm.elements.slot.addEventListener("change", renderSummon);
  castForm.elements.summonForm.addEventListener("change", renderSummon);
  function summonCard(summon, slot, form) {
    const level = Math.max(summon.level, Number(slot) || summon.level);
    const fits = (forms) => !forms?.length || forms.includes(form);
    const hpBase = summon.hp.form?.[form] ?? summon.hp.base;
    const hp = hpBase + summon.hp.per_level * (level - summon.level);
    const ac = summon.ac.base + level + (summon.ac.form?.[form] || 0);
    const attack = byId("spell-rolls")?.dataset.attack;
    const attacks = summon.attacks.filter((entry) => fits(entry.forms)).map((entry) =>
      [entry.name + ": " + [entry.kind, entry.reach].filter(Boolean).join(", "),
        attack ? attack + " to hit" : "your spell attack to hit",
        entry.dice ? entry.dice + " + " + (entry.bonus + level) + (entry.type ? " " + entry.type : "") : ""].filter(Boolean).join(" · "));
    if (summon.multiattack) attacks.unshift("Multiattack: " + Math.floor(level / 2) + (Math.floor(level / 2) === 1 ? " attack" : " attacks"));
    const scores = ["STR", "DEX", "CON", "INT", "WIS", "CHA"];
    const speed = [summon.speed, summon.form_speed?.[form]].filter(Boolean).join(", ");
    const features = summon.features.filter((name) => {
      const only = name.match(/\(([^()]*) only\)/i)?.[1];
      return !only || !form || only.split(/,\s*|\s+and\s+|\s+or\s+/i).some((part) => part.trim().toLowerCase() === form.toLowerCase());
    });
    return {name: summon.creature + (form ? " (" + form + ")" : ""), kind: [summon.size, summon.kind].filter(Boolean).join(" "),
      armor: String(ac), maxHp: hp, currentHp: hp, temporary: 0, speed,
      stats: summon.abilities.length === 6 ? summon.abilities.map((score, i) => scores[i] + " " + score).join(" · ") : "",
      attacks: attacks.join("\n"), abilities: features.join("\n"), command: "Acts right after you on your turn.",
      duration: "1 hour", timerUnit: "seconds", remaining: 3600, initiative: null, turn: "owner", zeroHp: "vanish"};
  }
  /** Stat changes from the sheet's `data-spell-buff`, such as `speed=10,seconds=3600`. */
  function readBuff(text) {
    if (!text) return null;
    const values = Object.fromEntries(text.split(",").map((part) => part.split("=")).filter(([, value]) => /^-?\d+$/.test(value || ""))
      .map(([key, value]) => [key, Number(value)]));
    const mods = effectControls.cleanMods(values);
    // R104: a condition the spell puts on its targets, such as Invisibility's invisible.
    const condition = effectControls.buffCondition(text.split(",").find((part) => part.startsWith("condition="))?.slice(10));
    // R215: Haste, Heroism, Aid and Death Ward. Aid's amount follows the slot, so it is set on casting.
    const kind = text.split(",").find((part) => part.startsWith("mark="))?.slice(5);
    const mark = kind === "aid" ? {kind, value: 5} : effectControls.cleanMark({kind, value: values.value});
    return mods || condition || mark ? {mods, seconds: values.seconds > 0 ? values.seconds : null, ...(condition ? {condition} : {}), ...(mark ? {mark} : {})} : null;
  }
  // You and allies come first, or enemies when the spell harms its targets.
  function targetFields(host, state, selected = [], harms = false) {
    const hidden = effectControls.hiddenKeys(state);
    const foes = new Set(state.progress?.partyClock ? partyInitiative.rows(state).filter(partyInitiative.isEnemy).map(row => row.key) : []);
    host.replaceChildren(...[...effectControls.spellParticipants(state)]
      .filter(([key]) => !hidden.has(key) || selected.includes(key))
      .sort(([a], [b]) => (foes.has(a) - foes.has(b)) * (harms ? -1 : 1)).map(([key, name]) => {
      const label = document.createElement("label");
      if (!key.startsWith("actor:")) label.dataset.side = foes.has(key) ? "other" : "ally";
      const input = document.createElement("input");
      Object.assign(input, {type: "checkbox", name: "target", value: key, checked: selected.includes(key)});
      label.append(input, " " + name);
      return label;
    }));
  }

  function renderCost() {
    const method = directCast?.level === 0 ? "cantrip" : castForm.elements.slot.value;
    const free = method === "free";
    byId("cast-free-pool").hidden = !free || castForm.elements.freePool.options.length <= 1;
    const label = castForm.elements.slot.selectedOptions[0]?.textContent;
    byId("cast-cost").textContent = method === "ritual" ? "No slot or tracked uses. Add the ritual casting time at the table."
      : method === "cantrip" ? "No slot or tracked uses."
      : free ? castForm.elements.freePool.value ? `Cost: one use of ${castForm.elements.freePool.selectedOptions[0].textContent}.` : "Cost: no slot or tracked uses."
      : method ? `Cost: one ${label}.` : "";
    const kind = method.includes(":") ? "slot" : method;
    const count = directCast.targetCounts[slotLevel(directCast, kind, method) - 1];
    const advantage = directCast.advantage && castForm.elements.situational.checked ? "Advantage on this attack" : "";
    // A fixed amount such as Heal's 70 needs no typing; it follows the slot until it is changed.
    const healing = castForm.elements.healing;
    const fixed = /^Healing: (\d+)$/.exec(spellRoll(directCast, kind, method))?.[1] || "";
    if (healing.value === healing.defaultValue) healing.value = fixed;
    healing.defaultValue = fixed;
    // 100 stands for "any number of creatures".
    const preview = [spellRoll(directCast, kind, method), count && count < 100 ? "Up to " + count + (count === 1 ? " target" : " targets") : "", advantage].filter(Boolean).join(" · ");
    const roll = byId("cast-roll-preview");
    roll.hidden = !preview;
    roll.textContent = preview || "";
    // The save boxes say which dice to roll, unless the sheet rolls them.
    const rolled = slotDamage(directCast, kind, method);
    const auto = sheetSettings.get("autoRollArea") && !unreadUpcast(directCast, kind, method);
    castForm.elements.saveDamage.placeholder = auto ? "Rolled on confirm" : String(rolled || "").match(/\d+d\d+(?:\s*[+-]\s*\d+(?:d\d+)?)*/i)?.[0] || "";
    castForm.elements.saveExtra.placeholder = auto ? "Rolled on confirm" : extraPart(rolled, directCast)?.dice || "";
    const changes = directCast.buff?.mods ? effectControls.describeMods(directCast.buff.mods) + " · " : "";
    byId("cast-target-feedback").textContent = directCast.effect === "moonbeam"
      ? "Select creatures currently in the beam. Update the list as they move."
      : count ? changes + "Choose up to " + count + " target" + (count === 1 ? "." : "s.")
      : directCast.buff ? changes + "Choose one target." : directCast.quarry ? "Choose its target, and the sheet says when it can move." : "";
  }
  castForm.elements.slot.onchange = renderCost;
  castForm.elements.freePool.onchange = renderCost;
  castForm.elements.situational.onchange = renderCost;

  let farCube = false;
  const centredAt = shape => shape === "sphere" || shape === "cylinder" || shape === "cube" && farCube;
  const SIZE_LABEL = {sphere: "Radius", cylinder: "Radius", emanation: "Radius", cone: "Length", line: "Length", cube: "Side"};
  function renderMap() {
    const form = castForm.elements;
    const shape = form.mapShape.value;
    castForm.querySelector(".cast-map-options").hidden = !form.mapPlace.checked;
    // A placed template sends its damage from the combat rail instead.
    byId("cast-save-field").hidden = !saveReady || (!byId("cast-map-field").hidden && form.mapPlace.checked);
    // One list of creatures: while the save targets show, they are the spell's targets too.
    byId("cast-target-field").hidden = !tracking() || (oneList && !byId("cast-save-field").hidden);
    byId("cast-map-size-label").textContent = SIZE_LABEL[shape];
    byId("cast-map-width").hidden = shape !== "line";
    // R240: an area cast at a distance sits on the creature it is centred on.
    const centred = centredAt(shape);
    byId("cast-map-aim").hidden = shape === "emanation";
    byId("cast-map-aim").querySelector("span").textContent = centred ? "Centre on" : "Point at";
    if (form.mapAim.options[0]) form.mapAim.options[0].textContent = centred ? "Next to me (drag to place)" : "North (drag to aim)";
    form.mapSize.required = form.mapPlace.checked;
    // A required size hidden in a closed section would block Confirm without saying why.
    if (form.mapPlace.checked && !form.mapSize.value) castForm.querySelector("#cast-map-field details").open = true;
  }
  castForm.addEventListener("invalid", (event) => {
    const fold = event.target.closest("details");
    if (fold) fold.open = true;
  }, true);
  castForm.elements.mapPlace.onchange = renderMap;
  castForm.elements.mapShape.onchange = renderMap;

  function openMap(tools, focus, duration, range) {
    const field = byId("cast-map-field");
    const [shape, size, width] = (tools.dataset.spellArea || "").split(" ");
    // Only spells with an area (or a teleport's reach) offer a template, and only with a map to put it on.
    field.hidden = !partyInitiative.templates.available() || !shape || !partyInitiative.templates.mapLinked();
    castForm.elements.mapPlace.checked = false;
    if (field.hidden) return;
    const form = castForm.elements;
    form.mapPlace.checked = true;
    form.mapShape.value = shape || "sphere";
    form.mapSize.value = size || "";
    form.mapWidth.value = width || "5";
    // Web's cube is put down somewhere. Thunderwave's starts at the caster.
    farCube = shape === "cube" && /^\d/.test(range || "");
    form.mapAim.replaceChildren(new Option("North (drag to aim)", ""),
      ...partyInitiative.templates.targets().filter((row) => !row.gone).map((row) => new Option(row.name, row.id)));
    const lasts = form.mapLasts;
    lasts.querySelector("[value=concentration]").disabled = !focus;
    // Grease and other spells that last without concentration stay on the map until removed.
    lasts.value = focus ? "concentration" : /minute|hour|day|until dispelled/i.test(duration || "") ? "removed" : "turn";
    byId("cast-map-note").textContent = "";
    renderMap();
  }

  function readMap() {
    const form = castForm.elements;
    if (byId("cast-map-field").hidden || !form.mapPlace.checked) return null;
    const shape = form.mapShape.value;
    const map = {shape, size: form.mapSize.valueAsNumber, lasts: form.mapLasts.value};
    if (shape === "line") map.width = form.mapWidth.valueAsNumber || 5;
    if (shape !== "emanation" && form.mapAim.value) map.aim = form.mapAim.value;
    if (shape === "cube" && farCube && map.aim) map.centred = true;
    return map;
  }

  const tracking = () => Boolean(directCast?.focus && ["bless", "moonbeam"].includes(directCast.effect) || directCast?.buff || directCast?.quarry);
  // Save spells with damage can go to the DM with targets picked here, map or not.
  let saveReady = false, oneList = false, saveKeys = new Map();
  function openSave(proposal) {
    const [ability, branch] = (proposal.spellSave || "").split(" ");
    const targets = partyInitiative.templates.available() ? partyInitiative.templates.targets().filter(row => !row.gone) : [];
    const unseen = partyInitiative.templates.available() && !targets.some(row => row.enemy) && partyInitiative.templates.hiddenEnemies();
    saveReady = Boolean(ability && proposal.dc && proposal.damage && (targets.length || unseen));
    byId("cast-save-field").hidden = !saveReady;
    saveKeys = new Map(targets.map(row => [row.id, row.key]));
    const known = effectControls.spellParticipants(previewEncounter.current());
    oneList = saveReady && targets.length > 0 && !unseen && targets.every(row => known.has(row.key));
    castForm.elements.saveDamage.value = "";
    castForm.elements.saveExtra.value = "";
    // R112: two damage types are typed or rolled as two totals.
    const extra = extraPart(proposal.damage, proposal);
    byId("cast-save-extra").hidden = !extra;
    byId("cast-save-first").textContent = extra && proposal.damageType ? title(proposal.damageType) + " damage" : "Damage total";
    byId("cast-save-extra-label").textContent = extra ? title(extra.type) + " damage" : "Second damage";
    if (!saveReady) { byId("cast-save-targets").replaceChildren(); return; }
    byId("cast-save-rule").textContent = ability.charAt(0).toUpperCase() + ability.slice(1) + " save DC " + String(proposal.dc).match(/\d+/)?.[0]
      + (branch === "half" ? ", half damage on a success" : ", no damage on a success") + (proposal.damageType ? " · " + proposal.damageType + (extra ? " + " + extra.type : "") : "");
    byId("cast-save-targets").replaceChildren(...[...targets].sort((a, b) => b.enemy - a.enemy).map(row => {
      const label = document.createElement("label");
      label.dataset.side = row.enemy ? "other" : "ally";
      const box = Object.assign(document.createElement("input"), {type: "checkbox", name: "saveTarget", value: row.id});
      label.append(box, " " + row.name);
      return label;
    }));
    if (unseen) byId("cast-save-targets").prepend(Object.assign(document.createElement("p"),
      {className: "hint", textContent: "Hidden enemies aren't listed. Tell the DM your damage."}));
  }

  // R243: a spell with nothing to ask but the slot is cast at once, with the lowest slot that
  // fits. Undo takes it back, and the arrow beside Cast opens the window for another slot.
  // Returns "cantrip", the slot pool to use, or null when the window has something to ask.
  function quickCast(control, state = previewEncounter.current()) {
    const row = control.closest("article"), tools = control.closest(".option-execute");
    if (!row || !tools) return null;
    const level = control.hasAttribute("data-cast-level") ? Number(control.dataset.castLevel) : null;
    if (level === null || !playbook.isPrepared(row.dataset.pin, state)) return null;
    const {dataset} = tools, {available, mapLinked, targets, hiddenEnemies} = partyInitiative.templates;
    const focus = row.querySelector("[data-focus-spell]");
    if (focus && state.focus.active && !(focus.hasAttribute("data-guidance") && state.progress?.guidanceWithoutConcentration)) return null;
    if (tools.hasAttribute("data-healing-cast") || dataset.spellBuff || dataset.spellSummon || dataset.conditionalAdvantage) return null;
    if (["bless", "moonbeam"].includes(dataset.spellEffect) || focus && buffReminders.quarry(spellName(row))) return null;
    if (available() && dataset.spellArea && mapLinked()) return null;
    if (available() && dataset.spellSave && dataset.saveDc && dataset.baseDamage && (targets().some(row => !row.gone) || hiddenEnemies())) return null;
    if (level === 0) return "cantrip";
    if (dataset.materialNotice || tools.hasAttribute("data-firearm-eligible")) return null;
    // Between fights there is time for the ritual, which costs no slot.
    if (control.hasAttribute("data-ritual-cast") && document.body.dataset.fight !== "on") return null;
    const slotOf = (pool) => Number(pool.key.split(":")[1]);
    return [...availableSlots(state, level)].sort((a, b) => slotOf(a) - slotOf(b))[0]?.key || null;
  }

  function openCast(control, fromReaction = false, ask = false) {
    if (!control || (!fromReaction && control.disabled)) return;
    const row = control.closest("article");
    const source = row.querySelector("[data-focus-spell]");
    const state = previewEncounter.current();
    const ritual = control.hasAttribute("data-ritual-cast");
    const timing = actionEconomy.timing(control);
    const ritualOnly = !playbook.isPrepared(row.dataset.pin, state) || Boolean(actionEconomy.reason(state, "owner", timing));
    if (ritualOnly && !ritual) return;
    const focus = source && !(source.hasAttribute("data-guidance") && state.progress?.guidanceWithoutConcentration)
      ? readSpell(source) : null;
    const level = control.hasAttribute("data-cast-level") ? Number(control.dataset.castLevel) : null;
    const active = focus ? state.focus.active : null;
    const tools = row.querySelector(".option-execute");
    const firearmEligible = tools.hasAttribute("data-firearm-eligible");
    const firearm = firearmEligible && attackModifiers.firearmEnabled(state);
    const {hitSpell, hitReach, hitDamage} = tools.dataset;
    const proposal = {name: focus?.name || spellName(row), hit: hitSpell && {when: hitSpell, reach: hitReach, damage: hitDamage},
      focus, activeId: active?.id ?? null, key: row.dataset.pin, level, ritual, firearm, timing,
      previews: control.dataset.castPreviews?.split("|") || [], effect: tools.dataset.spellEffect,
      targetCounts: tools.dataset.targetCounts?.split(",").map(Number) || [],
      advantage: tools.dataset.conditionalAdvantage, dc: tools.dataset.saveDc, damage: tools.dataset.baseDamage,
      damageType: tools.dataset.damageType, upcasts: tools.hasAttribute("data-upcasts-damage"), extraDamage: tools.dataset.extraDamage, spellSave: tools.dataset.spellSave, colour: tools.dataset.spellColour,
      // Magic Missile never misses, so it has no attack roll to go by.
      attack: Boolean(tools.dataset.baseAttack) || /^magic missile$/i.test(spellName(row)), origin: combatTools.originOf(control),
      manyHits: /attack(?: roll)? for each|separate attack|one creature or several/i.test(row.querySelector(".description")?.textContent || ""),
      look: tools.dataset.spellLook, buff: readBuff(tools.dataset.spellBuff), summon: readSummon(tools.dataset.spellSummon)};
    const aim = window.roundtableScenes?.aimFor(control);
    // R213: Hex and Hunter's Mark follow one creature, chosen here if the player likes.
    proposal.quarry = Boolean(focus && buffReminders.quarry(proposal.name));
    if (aim && tools.dataset.baseAttack) proposal.attackTarget = aim.name;
    proposal.healing = tools.hasAttribute("data-healing-cast");
    const mapReady = partyInitiative.templates.available() && Boolean(tools.dataset.spellArea);
    // In a 3D scene the letter stays, because there is no arrow beside the spell.
    const quick = ask || ritualOnly ? null : quickCast(control, state);
    if (quick === "cantrip" || quick && !window.roundtableScenes?.showing?.()) {
      finishCast(proposal, quick === "cantrip" ? "cantrip" : "slot", quick === "cantrip" ? "" : quick);
      return;
    }
    directCast = proposal;
    byId("cast-heading").textContent = `Cast ${proposal.name}`;
    const warning = byId("cast-warning");
    warning.hidden = !active;
    warning.textContent = active ? `Casting this spell will end concentration on ${active.name}.` : "";
    byId("cast-firearm-field").hidden = !firearmEligible;
    castForm.elements.firearm.checked = firearm;
    const material = byId("cast-material-notice");
    material.hidden = !tools.dataset.materialNotice;
    material.textContent = tools.dataset.materialNotice ? "Materials: " + tools.dataset.materialNotice : "";
    byId("cast-advantage-field").hidden = !proposal.advantage;
    byId("cast-advantage-condition").textContent = proposal.advantage || "";
    castForm.elements.situational.checked = false;
    byId("cast-healing-field").hidden = !proposal.healing;
    castForm.elements.healing.value = castForm.elements.healing.defaultValue = "";
    byId("cast-healing-targets").replaceChildren(...(proposal.healing ? [...partyActions.targets(state)] : []).map(([id, target]) => {
      const label = document.createElement("label");
      const box = document.createElement("input");
      Object.assign(box, {type: "checkbox", name: "healTarget", value: id});
      label.append(box, " " + target.name);
      return label;
    }));
    byId("cast-target-field").hidden = !tracking();
    // A buff defaults to the caster; the player ticks anyone else it lands on.
    if (tracking()) targetFields(byId("cast-targets"), state, proposal.buff ? ["owner"] : [], proposal.effect === "moonbeam" || proposal.quarry);
    else byId("cast-targets").replaceChildren();
    const field = byId("cast-slot-field");
    field.hidden = level === 0;
    const input = castForm.elements.slot;
    input.disabled = level === 0;
    const slotNotice = byId("cast-slot-notice");
    slotNotice.hidden = true;
    if (level !== 0) {
      const slots = ritualOnly ? [] : availableSlots(state, level);
      slotNotice.hidden = ritualOnly || slots.length > 0;
      input.replaceChildren(...slots.map((pool) => new Option(pool.name, pool.key)));
      if (ritual) input.add(new Option("Cast as a ritual", "ritual"));
      if (!ritualOnly) input.add(new Option("Use a free cast", "free"));
      if (!ritualOnly && (!slots.length || level === null)) {
        input.prepend(new Option("Choose how to cast…", "", true, true));
      }
    }
    castForm.elements.freePool.replaceChildren(new Option("No tracked resource", ""), ...encounterTracker.resources(state)
      .filter((pool) => !/^(Spell slot|Pact Magic slot):/.test(pool.key) && (state.progress?.used[pool.key] || 0) < pool.capacity)
      .map((pool) => new Option(pool.name, pool.key)));
    openSave(proposal);
    const fact = name => [...row.querySelectorAll(".option-facts dt")].find(term => term.textContent.trim() === name)?.nextElementSibling?.textContent.trim();
    openMap(tools, Boolean(focus), fact("Duration"), fact("Range"));
    renderMap();
    if (aim) {
      // Sheet, room and map use different keys. Only select existing choices,
      // and let the caster review or change every one before confirming.
      const member = aim.key !== "owner" && aim.member_id && partyActions.members().find(m => m.member_id === aim.member_id);
      const key = member ? partyActions.memberKey(member) : aim.key;
      const choose = (id, value) => {
        const boxes = [...byId(id).querySelectorAll("input[type=checkbox]")];
        if (boxes.some(box => box.value === value)) for (const box of boxes) box.checked = box.value === value;
      };
      if (proposal.healing) choose("cast-healing-targets", key?.replace(/^companion:/,""));
      if (tracking()) choose("cast-targets", key);
      if (saveReady) choose("cast-save-targets", aim.id);
      if (mapReady && [...castForm.elements.mapAim.options].some(option => option.value === aim.id))
        castForm.elements.mapAim.value = aim.id;
    }
    openSummon(proposal);
    renderCost();
    castDialog.showModal();
  }

  // R240: a spell heard at the table, on the creatures that were named (row IDs in the shared order).
  // It is cast with the lowest slot, or the cast dialog stays open when something is still missing.
  function castHeard(control, to) {
    openCast(control, false, true);
    if (!castDialog.open) return;
    const slot = castForm.elements.slot;
    if (directCast.level !== 0 && !slot.value) slot.value = availableSlots(previewEncounter.current(), directCast.level)[0]?.key || "";
    const own = partyInitiative.board()?.rows.find(row => row.key === "owner")?.id;
    const rows = to.map(id => id === own ? {id, key: "owner"} : partyInitiative.templates.targets().find(row => row.id === id)).filter(Boolean);
    let ready = directCast.level === 0 || Boolean(slot.value);
    if (tracking()) {
      const boxes = [...byId("cast-targets").querySelectorAll("input")], keys = rows.map(row => row.key);
      if (boxes.some(box => keys.includes(box.value))) for (const box of boxes) box.checked = keys.includes(box.value);
      else if (to.length || !boxes.some(box => box.checked)) ready = Boolean(directCast.quarry && !to.length);
    }
    // Save targets and healing stay blank: the DM hears those amounts and deals them.
    if (rows[0] && [...castForm.elements.mapAim.options].some(option => option.value === rows[0].id)) castForm.elements.mapAim.value = rows[0].id;
    renderCost();
    if (ready) castForm.requestSubmit();
  }

  document.addEventListener("click", (event) => {
    const control = event.target.closest("[data-cast-spell]");
    if (control) openCast(control);
    const more = event.target.closest("[data-cast-options]");
    if (more) openCast(more.closest(".option-execute").querySelector("[data-cast-spell]"), false, true);
  });
  castForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const proposal = directCast;
    const choice = castForm.elements.slot.value;
    if (proposal) {
      proposal.firearm = !byId("cast-firearm-field").hidden && castForm.elements.firearm.checked;
      proposal.advantageSelected = Boolean(proposal.advantage && castForm.elements.situational.checked);
      const method = proposal.level === 0 ? "cantrip" : ["free", "ritual"].includes(choice) ? choice : "slot";
      const pool = method === "slot" ? choice : method === "free" ? castForm.elements.freePool.value : "";
      proposal.recipients = new FormData(castForm).getAll("healTarget");
      proposal.amount = castForm.elements.healing.valueAsNumber;
      if (proposal.recipients.length && !Number.isSafeInteger(proposal.amount)) {
        castForm.elements.healing.setCustomValidity("Enter the rolled healing amount.");
        castForm.elements.healing.reportValidity();
        castForm.elements.healing.setCustomValidity("");
        return;
      }
      const limit = targetLimit(proposal, method, pool) || 1;
      if (proposal.recipients.length > limit) {
        const field = byId("cast-healing-targets").querySelector("input:checked");
        field.setCustomValidity("Choose up to " + limit + " healing targets.");
        field.reportValidity();
        field.setCustomValidity("");
        return;
      }
      proposal.map = readMap();
      if (proposal.map && !(proposal.map.size >= 1 && proposal.map.size <= 1000)) {
        castForm.elements.mapSize.reportValidity();
        return;
      }
      proposal.saveTargets = byId("cast-save-field").hidden ? [] : new FormData(castForm).getAll("saveTarget");
      proposal.saveDamage = castForm.elements.saveDamage.value === "" ? null : castForm.elements.saveDamage.valueAsNumber;
      proposal.saveExtra = castForm.elements.saveExtra.value === "" ? null : castForm.elements.saveExtra.valueAsNumber;
      if (proposal.saveTargets.length && (!sheetSettings.get("autoRollArea") || unreadUpcast(proposal, method, pool))) {
        const {saveDamage, saveExtra} = castForm.elements;
        const empty = [saveDamage, !byId("cast-save-extra").hidden && saveExtra].find((field) => field && field.value === "");
        if (empty) {
          empty.setCustomValidity(empty.placeholder ? "Roll " + empty.placeholder + " and type the total." : "Type the damage total.");
          empty.reportValidity();
          empty.setCustomValidity("");
          return;
        }
      }
      const merged = oneList && tracking() && !byId("cast-save-field").hidden;
      proposal.targets = merged ? proposal.saveTargets.map(id => saveKeys.get(id)) : new FormData(castForm).getAll("target");
      proposal.summonCreate = Boolean(proposal.summon) && castForm.elements.summon.checked;
      proposal.summonForm = castForm.elements.summonForm.value || "";
      if (proposal.targets.length > targetLimit(proposal, method, pool)) {
        const box = merged && byId("cast-save-targets").querySelector("input:checked");
        if (box) {
          box.setCustomValidity("Choose up to " + targetLimit(proposal, method, pool) + " targets for this slot.");
          box.reportValidity();
          box.setCustomValidity("");
        } else byId("cast-target-feedback").textContent = "Too many targets for this slot.";
        return;
      }
      castDialog.close();
      finishCast(proposal, method, pool);
    }
  });
  byId("cancel-cast").addEventListener("click", () => castDialog.close());

  function renderReactions(state = previewEncounter.current()) {
    const reminders = byId("reaction-reminders");
    reminders.replaceChildren();
    reminders.hidden = !incoming.value;
    if (reminders.hidden) return;
    const eligible = reactionChoices.filter(({tools, cast}) => {
      const card = tools.closest("article");
      const level = Number(cast.dataset.castLevel);
      return tools.dataset.incomingEvents.split(" ").includes(incoming.value)
        && playbook.isPrepared(card.dataset.pin, state) && !actionEconomy.reason(state, "owner", "reaction")
        && (level === 0 || concentrationControls.availableSlots(state, level).length > 0);
    });
    for (const {tools, cast} of eligible) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = cast.getAttribute("aria-label");
      button.title = tools.dataset.reactionTrigger;
      button.onclick = () => openCast(cast, true);
      reminders.append(button);
    }
    if (!eligible.length) reminders.textContent = "No matching prepared reaction with an available slot.";
  }
  incoming.onchange = () => renderReactions();
  let editingFocus;
  manageTargets.onclick = () => {
    const state = previewEncounter.current();
    const active = state.focus.active;
    if (!active?.trackedSpell) return;
    editingFocus = active.id;
    const chosen = effectControls.entries(state).filter((effect) => effectControls.active(effect) && effect.linkedFocus === active.id).map((effect) => effect.target);
    targetFields(byId("ongoing-spell-targets"), state, chosen, active.trackedSpell.kind === "moonbeam");
    byId("spell-target-feedback").textContent = active.trackedSpell.kind !== "moonbeam" ? "Choose up to " + active.trackedSpell.limit + " targets." : "";
    targetDialog.showModal();
  };
  byId("cancel-spell-targets").onclick = () => targetDialog.close();
  byId("spell-target-form").onsubmit = (event) => {
    event.preventDefault();
    const targets = new FormData(event.currentTarget).getAll("target");
    previewEncounter.transact((state) => {
      const active = state.focus.active;
      if (active?.id !== editingFocus || !active.trackedSpell || !effectControls.setSpellTargets(state, active, targets)) {
        byId("spell-target-feedback").textContent = "Review the target count and available participants.";
        return false;
      }
      targetDialog.close();
      return "updating " + active.name + " targets";
    });
  };
  guidance.addEventListener("change", () => {
    const checked = guidance.checked;
    encounterTracker.update((progress) => {
      progress.guidanceWithoutConcentration = checked;
      return true;
    });
  });

  // source says what is known about the damage (hitReminders.fromOffer): its types and who dealt it.
  function applyDamage(state, dealt, source = {}) {
    const arrived = hitReminders.arrive(state, dealt, source);
    const amount = arrived.taken;
    const halved = amount !== dealt;
    const focus = state.focus;
    // R217: a 2014 beast at 0 HP gives way to the character, who takes only what is left.
    const burst = beastShape.burst(state, amount);
    const through = burst ? burst.left : amount;
    const hit = burst ? {...arrived, raw: through, taken: through, why: []} : arrived;
    const before = encounterTracker.hp(state);
    if (amount > 0) buffReminders.keepRage(state, "hurt");
    const hp = encounterTracker.damageOwner(state, through);
    const downed = before?.current === 0 && through - (hp.absorbed || 0) > 0;
    if (hp.changed || focus.active || downed || halved || burst) previewEncounter.log(state, "damage", `Took ${amount} damage${halved ? ` of ${dealt} (${hit.why.join(", ")})` : ""}${hp.current == null ? "" : ` · ${hp.current} HP left`}`);
    // R89: damage at or to 0 HP feeds the death saves (a failure, or instant death).
    const dying = deathSaves.damaged(state, before, through - (hp.absorbed || 0));
    const feedback = (burst ? `Back from ${burst.name}: ${through} damage carries over to you · ${hp.current} HP left.` : hp.current == null ? "HP unavailable."
      : hp.absorbed ? `${hp.absorbed} absorbed by temporary HP · ${hp.temporary} temp and ${hp.current} HP left.`
      : hp.changed ? `${amount} damage recorded · ${hp.current} HP left.` : downed ? `${amount} damage at 0 HP.` : "HP is already 0.") + (halved ? ` ${hit.why.join(", ")}: ${amount} of ${dealt}.` : "") + dying;
    if (hp.dropped && focus.active) {
      // R202: while something on the sheet can still keep them up, concentration waits for it.
      if (hitReminders.land(state, hit, before)) return {changed: true, feedback};
      clear(focus);
      return {changed: true, feedback: feedback + " Concentration ended."};
    }
    if (downed) return {changed: true, feedback};
    if (focus.active && amount > 0) {
      const dc = Math.max(10, Math.floor(amount / 2));
      focus.sequence += 1;
      focus.pending.push({
        id: focus.sequence, damage: amount, dc: focus.rules === "2024" ? Math.min(dc, 30) : dc,
      });
      hitReminders.land(state, hit, before, focus.sequence);
      return {changed: true, feedback};
    }
    hitReminders.land(state, hit, before);
    return {changed: hp.changed || halved || Boolean(burst), feedback};
  }

  rules.options[0].textContent = "Automatic (" + previewEncounter.ownRules + ")";
  rules.addEventListener("change", () => {
    // Read now: a redraw while this waits its turn would put the old choice back.
    const edition = rules.value;
    previewEncounter.transact((state) => {
      const focus = state.focus;
      focus.edition = edition;
      focus.rules = edition || previewEncounter.ownRules;
      return "choosing the " + focus.rules + " rules";
    });
  });
  // R177: whatever leaves you Incapacitated ends your concentration. Undo brings both back.
  previewEncounter.reconcile((state) => {
    const cause = state.focus.active && effectControls.incapacitated(state);
    if (!cause) return;
    previewEncounter.log(state, "effect", cause + " ended concentration on " + state.focus.active.name);
    const text = cause + " ended your concentration on " + state.focus.active.name + ".";
    // After the change is saved, which clears the line.
    setTimeout(() => { status.textContent = text; });
    clear(state.focus);
    effectControls.endConcentrationEffects(state);
  });
  damage.addEventListener("submit", (event) => {
    event.preventDefault();
    const amount = Number(new FormData(damage).get("damage"));
    if (!Number.isInteger(amount) || amount < 1 || amount > 0xffffffff) return;
    damage.elements.namedItem("damage").value = "";
    previewEncounter.transact((state) => {
      const result = applyDamage(state, amount);
      status.textContent = result.feedback;
      return result.changed;
    }, {label: "recording damage"});
    partyInitiative.templates.logHp(false, amount);
    byId("damage-dialog").close();
  });
  byId("damage-dialog").addEventListener("close", () => {
    damage.elements.namedItem("damage").value = "";
    incoming.value = "";
    renderReactions();
  });

  // A pop-up reminder when damage asks for a concentration save. The DC is worked out; the
  // player rolls at the table (or with their own dice) and records the result.
  const reminder = byId("concentration-reminder");
  const reminded = new Set();
  function remind(state) {
    const current = state.focus.pending[0];
    if (!current || !state.focus.active) {
      if (reminder.open) reminder.close();
      return;
    }
    reminder.dataset.promptId = current.id;
    byId("concentration-reminder-dc").textContent = `Constitution save DC ${current.dc}`;
    const more = state.focus.pending.length - 1;
    byId("concentration-reminder-detail").textContent = `You took ${current.damage} damage while concentrating on ${state.focus.active.name}.`
      + (more > 0 ? ` ${more} more check${more === 1 ? "" : "s"} after this one.` : "");
    const bonus = document.querySelector('.ability-tile [data-stat="con"]')?.textContent;
    byId("concentration-reminder-bonus").textContent = bonus && bonus !== "—" ? `Your Constitution save: ${bonus}` : "";
    saveNotes.show(byId("concentration-reminder-helps"), state, {ability: "con", concentration: true});
    if (!reminded.has(current.id) && !reminder.open && sheetSettings.get("concentrationReminder")) {
      reminded.add(current.id);
      reminder.show();
    }
  }
  reminder.querySelector("[data-reminder-later]").onclick = () => reminder.close();
  reminder.addEventListener("click", (event) => {
    const button = event.target.closest("[data-save-result]");
    if (button) recordSave(Number(reminder.dataset.promptId), button.dataset.saveResult);
    if (event.target.closest("[data-save-roll]")) rollSave(Number(reminder.dataset.promptId));
  });
  function showRoll() {
    const on = sheetSettings.get("rollConcentration");
    for (const button of document.querySelectorAll("[data-save-roll]")) button.hidden = !on;
    byId("concentration-reminder-how").textContent = on ? "Roll save rolls it for you, or record a roll you made at the table." : "Roll the save yourself, then record the result.";
  }
  document.addEventListener("sheet-settings-change", showRoll);
  showRoll();
  function rollSave(id) {
    const current = previewEncounter.current().focus.pending[0];
    if (!current || current.id !== id) return;
    // R95: with the assist on, Roll save rolls d20 + the Constitution save and records it.
    const {total, text} = statEffects.rollSave(previewEncounter.current(), "con", saveNotes.swing(previewEncounter.current(), {ability: "con", concentration: true}));
    recordSave(id, total >= current.dc ? "success" : "failure");
    status.textContent = `Constitution save ${total} (${text}) against DC ${current.dc}: ` + (total >= current.dc ? "concentration kept." : "concentration lost.");
  }
  document.addEventListener("preview-encounter-change", () => remind(previewEncounter.current()));

  save.addEventListener("click", (event) => {
    const button = event.target.closest("[data-save-result]");
    if (button) recordSave(Number(save.dataset.promptId), button.dataset.saveResult);
    if (event.target.closest("[data-save-roll]")) rollSave(Number(save.dataset.promptId));
  });
  function recordSave(id, result) {
    previewEncounter.transact((state) => {
      const focus = state.focus;
      const current = focus.pending[0];
      if (!current || current.id !== id) return false;
      focus.pending.shift();
      focus.last = { dc: current.dc, result };
      if (result === "failure") clear(focus);
      status.textContent = result === "success" ? "Concentration maintained." : "Concentration ended.";
      return "recording a concentration save";
    });
    if (reminder.open) reminder.close();
    remind(previewEncounter.current());
  }

  time.addEventListener("submit", (event) => {
    event.preventDefault();
    const elapsed = new FormData(time);
    const count = Number(elapsed.get("elapsed"));
    const rounds = elapsed.get("unit") === "rounds";
    const seconds = count * (rounds ? 6 : Number(elapsed.get("unit")));
    if (!Number.isSafeInteger(seconds) || seconds <= 0 || seconds > 0xffffffff) return;
    previewEncounter.transact((state) => {
      const focus = state.focus;
      if (state.progress?.partyClock) {status.textContent = "The DM controls game time."; return false;}
      if (focus.active?.remaining == null) return false;
      const updated = rounds ? effectControls.advanceRounds(state, count) : effectControls.advanceTime(state, seconds);
      if (updated.concentrationExpired) {
        status.textContent = "Concentration expired.";
      } else {
        status.textContent = "Concentration duration updated.";
      }
      return "advancing game time";
    });
  });

  function endConcentration() {
    previewEncounter.transact((state) => {
      if (!state.focus.active) return false;
      clear(state.focus);
      status.textContent = "Concentration ended.";
      return "ending concentration";
    });
  }
  byId("end-concentration").addEventListener("click", endConcentration);
  byId("effect-end-concentration").addEventListener("click", endConcentration);

  document.addEventListener("preview-encounter-change", render);
  render();
  return { availableSlots, quickCast, openCast, castHeard, cast, applyDamage, interruptionReactions, applyInterruptionReaction };
})();

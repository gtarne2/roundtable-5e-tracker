const combatTools = (() => {
  const byId = (id) => document.getElementById(id);
  const baseline = byId("encounter-baseline").dataset;
  const attackCount = Number(baseline.attacksPerAction) || 1;
  const hitManeuvers = [...document.querySelectorAll("#action-groups [data-hit-maneuver]")]
    .map((tools) => {
      const card = tools.closest("article");
      return {key: card.dataset.pin, name: card.querySelector(".option-title").textContent, timing: tools.dataset.turnCost};
    }).filter((entry, index, entries) => entries.findIndex((other) => other.key === entry.key) === index);
  // R166: smites and once-per-turn dice from the character's features.
  const hitRiders = [...byId("encounter-baseline").querySelectorAll("[data-hit-rider]")].map((node) => ({
    key: node.dataset.hitRider, name: node.textContent, count: Number(node.dataset.count), sides: Number(node.dataset.sides),
    type: node.dataset.damageType || "", slot: node.dataset.slot, most: Number(node.dataset.most), note: node.dataset.note || "",
    melee: node.hasAttribute("data-melee"), oncePerTurn: node.hasAttribute("data-once-per-turn"),
  }));
  // Spells cast right after a hit (2024 smites).
  const hitSpells = [...document.querySelectorAll('#action-groups [data-hit-spell="after"]')].map((tools) => {
    const card = tools.closest("article");
    return {tools, cast: tools.querySelector("[data-cast-spell]"), key: card.dataset.pin, name: card.querySelector(".option-title").textContent.trim()};
  }).filter((entry, index, entries) => entry.cast && entries.findIndex((other) => other.name === entry.name) === index);
  const attackRiders = byId("attack-riders");
  const turn = (state) => state.progress?.turnSequence || 0;

  function ownerTurn(state) {
    return state.progress?.active !== false
      && (state.progress?.current || encounterTracker.turns(state)[0]?.key) === "owner";
  }

  function attacksLeft(state, timing) {
    const sequence = state.progress?.attackSequence;
    if (timing !== "action" || !ownerTurn(state) || sequence?.turn !== turn(state)
      || actionEconomy.override(state, "owner", "action")) return 0;
    return Math.max(0, attackCount - sequence.count);
  }

  function recordWeapon(state, timing) {
    const continued = attacksLeft(state, timing);
    if (!continued && !actionEconomy.spend(state, "owner", timing)) return false;
    if (timing !== "action" || !ownerTurn(state) || attackCount === 1) return true;
    const count = continued ? state.progress.attackSequence.count + 1 : 1;
    state.progress.attackSequence = {turn: turn(state), count};
    return "Attack " + count + " of " + attackCount;
  }

  // Records something added to the current strike. Choosing a rider says the attack hit, so there
  // is no separate Record hit step. "spend" pays for it and returns the text for the log, or false.
  function recordHit(spend, message = "") {
    const id = previewEncounter.current().progress?.lastAttack?.sequence;
    encounterTracker.update((progress, state) => {
      const attack = progress.lastAttack;
      if (attack?.sequence !== id || attack?.turn !== turn(state) || attack.outcome === "miss") return false;
      const added = spend(progress, state, attack);
      if (!added) return false;
      attack.outcome = "hit";
      previewEncounter.log(state, "attack", attack.name + " · " + added.label, added.source || attack.source);
      if (message) byId("encounter-status").textContent = message;
      return "recording " + added.label;
    });
  }

  function recordManeuver(rider) {
    recordHit((_progress, state, attack) => {
      const use = playbook.featureUse(rider.key, state);
      if (!use?.pool || use.reason || attack.maneuver
        || !actionEconomy.spend(state, "owner", rider.timing)
        || !encounterTracker.spendResource(state, use.pool.key, use.cost)) return false;
      attack.maneuver = rider.name;
      return {label: rider.name, source: "option:" + rider.key};
    });
  }

  function recordSneakAttack() {
    recordHit((progress, state, attack) => {
      if (progress.sneakAttackTurn === turn(state)) return false;
      progress.sneakAttackTurn = turn(state);
      attack.sneak = baseline.sneakAttack;
      return {label: "Sneak Attack · " + baseline.sneakAttack};
    });
  }

  // Dice already added to this strike, by rider name, with what the player rolls for each.
  const addedTo = (attack, name) => attack.added?.find((entry) => entry.name === name);
  const addTo = (attack, name, roll) => { attack.added = [...(attack.added || []), {name, roll}]; };
  const usedThisTurn = (rider, state) => rider.oncePerTurn && state.progress?.hitRiderTurns?.[rider.key] === turn(state);
  const rollText = (rider, count) => [`${count}d${rider.sides}`, rider.type].filter(Boolean).join(" ");
  const cardRoll = (rider, count) => [rollText(rider, count), rider.note].filter(Boolean).join(", ");
  const ordinal = (level) => level + (["st", "nd", "rd"][level - 1] || "th");

  // One choice per slot level the character still has. A higher slot is left out when a lower one
  // rolls as many dice.
  function slotChoices(rider, state) {
    const choices = [];
    const open = concentrationControls.availableSlots(state, 1)
      .map((pool) => ({pool: pool.key, level: Number(pool.key.split(":")[1]), pact: pool.key.startsWith("Pact")}))
      .filter((slot) => slot.pact || rider.slot !== "pact").sort((a, b) => a.level - b.level);
    for (const slot of open) {
      const count = Math.min(rider.most, rider.count + slot.level - 1);
      const best = choices.at(-1);
      if (best && best.level < slot.level && best.count === count) continue;
      choices.push({...slot, count});
    }
    return choices;
  }

  function recordHitRider(rider, choice) {
    const count = choice?.count || rider.count;
    recordHit((progress, state, attack) => {
      if (addedTo(attack, rider.name) || usedThisTurn(rider, state)) return false;
      if (choice && !encounterTracker.spendResource(state, choice.pool)) return false;
      if (rider.oncePerTurn) progress.hitRiderTurns = {...progress.hitRiderTurns, [rider.key]: turn(state)};
      addTo(attack, rider.name, cardRoll(rider, count));
      const slot = choice && ordinal(choice.level) + "-level slot";
      return {label: [rider.name, slot, rollText(rider, count)].filter(Boolean).join(" · ")};
    }, rider.name + ": roll " + cardRoll(rider, count) + ".");
  }

  // A 2014 smite spell cast earlier lands with this hit.
  function recordWaitingSpell(id) {
    recordHit((_progress, state, attack) => {
      const active = state.focus.active;
      if (active?.id !== id || !active.nextHit) return false;
      addTo(attack, active.name, active.nextHit.roll);
      delete active.nextHit;
      return {label: [active.name, addedTo(attack, active.name).roll].filter(Boolean).join(" · ")};
    });
  }

  // Casting an after-hit spell belongs to the strike it follows.
  function noteHitSpell(state, name, roll) {
    const attack = state.progress?.lastAttack;
    if (attack?.turn !== turn(state) || attack.outcome === "miss" || addedTo(attack, name)) return;
    attack.outcome = "hit";
    addTo(attack, name, roll);
  }

  // The sheet knows a weapon's range, not how it was used: a thrown javelin and a stabbed one look
  // the same, so only weapons that can't make a melee attack are ruled out.
  function reachOf(attack) {
    const control = [...document.querySelectorAll("#action-groups [data-record-attack]")]
      .find((node) => node.dataset.recordAttack === attack.name);
    const range = [...(control?.closest("article").querySelectorAll(".option-facts dt") || [])]
      .find((term) => term.textContent.trim() === "Range")?.nextElementSibling?.textContent || "";
    const feet = Number(/\d+/.exec(range)?.[0] || 0);
    if (feet >= 80 || /\b(?:\w*bow|sling|blowgun|dart|pistol|musket|rifle)s?\b/i.test(attack.name)) return "ranged";
    return feet > 15 || /\d\s*\/\s*\d/.test(range) ? "either" : "melee";
  }
  const reaches = (needed, reach) => !needed || reach === "either" || needed === reach;

  // R119: the strike number and hit riders sit beside the Attack button the player pressed, in the
  // list, the inspector, Favorites or Quick Actions. Where it was pressed is view state, kept by
  // attack sequence so Undo returns them to the earlier weapon. The rail keeps the summary and
  // takes the riders when that button is filtered out, hidden or gone.
  const origins = new Map();
  const panel = document.createElement("div");
  panel.className = "strike-followup";
  panel.setAttribute("role", "group");
  const sequenceText = byId("attack-sequence");
  let riders = [];
  let refocus = null;

  function originOf(control) {
    const quick = control.closest("[data-quick-entry]");
    if (quick) return {surface: "quick", key: quick.dataset.quickEntry};
    if (control.closest("#opportunity-attacks")) return {surface: "opportunity"};
    const holder = control.closest("article, .option-row");
    const ids = {pin: holder?.dataset.pin || "", entry: holder?.dataset.sheetEntry || ""};
    if (control.closest("#option-inspector")) return {surface: "inspector", ...ids};
    if (control.closest("#pinned-cards")) return {surface: "favorites", ...ids};
    return {surface: "list", row: control.closest(".option-row")};
  }
  function noteStrike(sequence, origin) {
    // Undo gives a sequence number back, so a new strike can carry an old one's.
    sentHits.delete(sequence);
    if (hitPlaced.startsWith(sequence + "/")) hitPlaced = "";
    if (!origin) return;
    origins.set(sequence, origin);
    for (const key of [...origins.keys()].slice(0, -20)) origins.delete(key);
  }
  function locate(origin) {
    if (origin.surface === "opportunity") return shownTools(byId("opportunity-list"));
    const same = (node) => (node.dataset.pin || "") === origin.pin && (node.dataset.sheetEntry || "") === origin.entry;
    const holder = origin.surface === "quick"
      ? [...document.querySelectorAll("#quick-items [data-quick-entry]")].find((node) => node.dataset.quickEntry === origin.key)
      : origin.surface === "list" ? origin.row
      : [...document.querySelectorAll(origin.surface === "inspector" ? "#option-inspector > article" : "#pinned-cards > .option-row")].find(same);
    return shownTools(holder?.querySelector(".option-execute"));
  }
  function shownTools(tools) {
    return tools?.isConnected && tools.getClientRects().length && tools.querySelector("[data-record-attack], [data-cast-spell], [data-opportunity]") ? tools : null;
  }
  const focusLabel = () => [panel, attackRiders].some((box) => box.contains(document.activeElement))
    ? document.activeElement.textContent : null;

  function place() {
    refocus ??= focusLabel();
    for (const stray of document.querySelectorAll(".strike-followup")) if (stray !== panel) stray.remove();
    const state = previewEncounter.current();
    const attack = state.progress?.lastAttack;
    const origin = attack?.turn === turn(state) ? origins.get(attack.sequence) : null;
    const tools = origin && (!sequenceText.hidden || riders.length) ? locate(origin) : null;
    if (tools) {
      panel.setAttribute("aria-label", "Next for " + attack.name);
      panel.replaceChildren(sequenceText, ...riders);
      if (panel.previousElementSibling !== tools) tools.after(panel);
      attackRiders.replaceChildren();
      attackRiders.hidden = true;
    } else {
      panel.remove();
      attackRiders.before(sequenceText);
      attackRiders.replaceChildren(...riders);
      attackRiders.hidden = !riders.length;
    }
    const label = refocus;
    refocus = null;
    placeHit();
    if (label == null) return;
    // Keep a keyboard user in place: the same control, the next open rider, then the weapon.
    const open = riders.filter((node) => !node.disabled);
    const target = open.find((node) => node.textContent === label) || open[0]
      || tools?.querySelector("[data-record-attack]:not(:disabled)");
    target?.focus({preventScroll: true});
  }

  // R171: the damage of a hit, sent to the DM from beside the button that made it. It never has to
  // be filled in: the next strike or the end of the turn takes it away.
  const DAMAGE_TYPES = ["acid", "bludgeoning", "cold", "fire", "force", "lightning", "necrotic", "piercing", "poison", "psychic", "radiant", "slashing", "thunder"];
  const damageTypeIn = (text) => DAMAGE_TYPES.find((type) => new RegExp("\\b" + type + "\\b", "i").test(text || "")) || "";
  const hitBox = document.createElement("div");
  hitBox.className = "strike-hit";
  const hitForm = document.createElement("form");
  const hitNote = document.createElement("p");
  hitNote.setAttribute("role", "status");
  const hitField = (label) => {
    const input = Object.assign(document.createElement("input"), {type: "number", min: 1, max: 100000});
    input.setAttribute("aria-label", label);
    return input;
  };
  const hitAmount = hitField("Damage");
  const hitExtra = hitField("Extra damage");
  const hitPlus = document.createElement("span");
  hitPlus.append("+ ", hitExtra);
  const hitTarget = document.createElement("select");
  hitTarget.setAttribute("aria-label", "Who you hit");
  hitTarget.required = hitAmount.required = true;
  const hitSend = Object.assign(document.createElement("button"), {textContent: "Send to DM"});
  hitForm.append(hitAmount, hitPlus, " to ", hitTarget, hitSend);
  hitBox.append(hitNote, hitForm);
  let hit = null;          // what the box is about: the strike, and the damage types still to send
  let hitPlaced = "";      // the strike the boxes were last emptied for
  let lastFoe = "";
  let focusHit = null;
  const sentHits = new Map();

  // A spell that rolls to hit, kept apart from weapon strikes so smites never follow it.
  function noteSpellAttack(state, proposal) {
    const progress = state.progress;
    if (!proposal.attack || !progress?.partyClock) return;
    const damageType = proposal.damageType || damageTypeIn(proposal.damage);
    progress.lastSpellAttack = {name: proposal.name, turn: turn(state), sequence: ++progress.sequence,
      ...(damageType ? {damageType} : {}), ...(proposal.manyHits ? {many: true} : {})};
    weaponMastery.swing(state);
    noteStrike(progress.lastSpellAttack.sequence, proposal.origin);
  }

  function latestStrike(state) {
    const made = [state.progress?.lastAttack, state.progress?.lastSpellAttack]
      .filter((strike) => strike && strike.turn === turn(state) && strike.outcome !== "miss");
    return made.sort((a, b) => b.sequence - a.sequence)[0] || null;
  }

  function renderHit() {
    const state = previewEncounter.current();
    const foes = sheetSettings.get("sendHits") ? partyInitiative.templates.foes() : [];
    const strike = latestStrike(state);
    const sent = strike && sentHits.get(strike.sequence);
    if (!strike || !foes.length && !sent) hit = null;
    else {
      // Dice added after the damage went out, such as a late smite, can still follow it.
      const added = (strike.added || []).slice(sent?.added || 0).map((entry) => damageTypeIn(entry.roll)).filter(Boolean);
      const types = sent && !strike.many ? added : [strike.damageType || "", ...added.filter((type) => type !== strike.damageType)];
      hit = {strike, sent, types, open: !sent || Boolean(strike.many || added.length)};
      if (sent) hitNote.textContent = sentText(sent);
      hitNote.hidden = !sent;
      const stage = strike.sequence + "/" + (sent?.count || 0);
      if (hitPlaced !== stage) {
        hitPlaced = stage;
        hitAmount.value = hitExtra.value = "";
      }
      const second = types[0] ? types[1] || "" : "";
      hitAmount.placeholder = second || sent && types[0] ? types[0] : "Damage";
      hitExtra.placeholder = second;
      hitPlus.hidden = !second;
      const chosen = hitTarget.value || lastFoe;
      const options = JSON.stringify(foes);
      if (hitTarget.dataset.foes !== options) {
        hitTarget.dataset.foes = options;
        hitTarget.replaceChildren(...foes.map((foe) => new Option(foe.name, foe.id)));
        if (foes.length > 1) hitTarget.prepend(new Option("Who?", ""));
        hitTarget.value = foes.some((foe) => foe.id === chosen) ? chosen : foes.length === 1 ? foes[0].id : "";
      }
      hitForm.hidden = !hit.open || !foes.length;
    }
    placeHit();
  }

  function sentText(sent) {
    const area = partyInitiative.templates.sent(sent.id);
    if (area?.results) {
      const result = area.results.find((entry) => entry.row === sent.target);
      sent.done = result?.save === "table" ? "The DM is settling " + sent.foe + " at the table." : sent.foe + " took " + (result?.amount ?? 0) + ".";
    } else if (area) sent.done = ""; // The DM's Undo put it back in their queue (R173).
    sent.seen ||= Boolean(area);
    return sent.done || (sent.seen && !area ? "The DM set this damage aside." : "Sent " + sent.amount + " to the DM for " + sent.foe + ".");
  }

  function placeHit() {
    if (!hit) return hitBox.remove();
    const focused = hitBox.contains(document.activeElement) ? document.activeElement : null;
    const origin = origins.get(hit.strike.sequence);
    const tools = origin && locate(origin);
    const after = !tools ? attackRiders : panel.previousElementSibling === tools ? panel : tools;
    if (after.nextElementSibling !== hitBox) after.after(hitBox);
    if (focused?.isConnected && document.activeElement !== focused) focused.focus({preventScroll: true});
    if (focusHit !== null && !hitForm.hidden && focusHit < hit.strike.sequence) {
      focusHit = null;
      hitAmount.focus({preventScroll: true});
    }
  }

  // A mouse click on Attack puts the cursor in the box, so the total can be typed straight away.
  // Keyboard users keep their place, and a touch screen doesn't open its keyboard.
  document.addEventListener("click", (event) => {
    if (event.detail && event.target.closest("[data-record-attack], [data-cast-spell], [data-opportunity], #cast-form button") && matchMedia("(hover: hover)").matches)
      focusHit = latestStrike(previewEncounter.current())?.sequence || 0;
  }, true);

  hitForm.onsubmit = async (event) => {
    event.preventDefault();
    const amount = hitAmount.valueAsNumber;
    const extra = hitPlus.hidden || hitExtra.value === "" ? null : hitExtra.valueAsNumber;
    const target = hitTarget.value;
    if (!hit || !target || !Number.isInteger(amount) || hitSend.disabled) return;
    const {strike, types, sent} = hit;
    const request = {id: crypto.randomUUID(), spell: Array.from(strike.name).slice(0, 80).join(""), amount, targets: [target]};
    if (types[0]) request.damage_type = types[0];
    if (extra) request.extra = {amount: extra, damage_type: types[1]};
    const foe = hitTarget.selectedOptions[0].textContent;
    hitSend.disabled = true;
    try {
      await partyInitiative.templates.sendSpell(request);
      lastFoe = target;
      sentHits.set(strike.sequence, {id: request.id, amount: amount + (extra || 0), target, foe,
        added: strike.added?.length || 0, count: (sent?.count || 0) + 1});
    } catch (error) {
      byId("encounter-status").textContent = "The damage was not sent to the DM: " + error.message;
    } finally {
      hitSend.disabled = false;
      renderHit();
    }
  };
  // Undoing the strike doesn't take back damage the DM already has.
  document.addEventListener("preview-encounter-undo", () => queueMicrotask(() => {
    const progress = previewEncounter.current().progress;
    const kept = [progress?.lastAttack?.sequence, progress?.lastSpellAttack?.sequence];
    for (const [sequence, sent] of sentHits) {
      if (sequence <= Math.max(0, ...kept.filter(Boolean))) continue;
      sentHits.delete(sequence);
      if (!sent.done && partyInitiative.templates.sent(sent.id))
        byId("encounter-status").textContent += " The DM still has your " + sent.amount + " damage. Ask them to dismiss it.";
    }
  }));

  function addHitRiders(state, attack, add) {
    const done = (entry) => add([entry.name, entry.roll && "roll " + entry.roll].filter(Boolean).join(" · "), "Added to this attack.", true);
    for (const entry of attack.added || []) done(entry);
    const reach = hitRiders.length || hitSpells.length || state.focus?.active?.nextHit ? reachOf(attack) : "";
    for (const rider of hitRiders) {
      if (addedTo(attack, rider.name) || usedThisTurn(rider, state) || !reaches(rider.melee && "melee", reach)) continue;
      const title = ["If the attack hit.", rider.melee && reach === "either" ? "Melee attacks only." : "",
        "Rolls " + cardRoll(rider, rider.count) + (rider.slot ? " or more." : "."), "A critical hit counts these dice too."].filter(Boolean).join(" ");
      if (!rider.slot) add("Add " + rider.name + " · " + rider.count + "d" + rider.sides, title, false, () => recordHitRider(rider));
      else for (const choice of slotChoices(rider, state)) {
        const slot = choice.pact ? "pact slot" : ordinal(choice.level) + "-level slot";
        add(rider.name + " · " + slot + " · " + choice.count + "d" + rider.sides, title, false, () => recordHitRider(rider, choice));
      }
    }
    const waiting = state.focus?.active;
    if (waiting?.nextHit && reaches(waiting.nextHit.reach, reach))
      add(["Add " + waiting.name, waiting.nextHit.roll].filter(Boolean).join(" · "), "If the attack hit.", false, () => recordWaitingSpell(waiting.id));
    for (const spell of hitSpells) {
      const {hitReach, hitDamage} = spell.tools.dataset;
      const paid = concentrationControls.availableSlots(state, Number(spell.cast.dataset.castLevel) || 1).length
        || encounterTracker.resources(state).some((pool) => /\bsmite\b/i.test(pool.name) && (state.progress?.used[pool.key] || 0) < pool.capacity);
      if (addedTo(attack, spell.name) || !reaches(hitReach, reach) || !paid || !playbook.isPrepared(spell.key, state)
        || actionEconomy.reason(state, "owner", spell.tools.dataset.turnCost)) continue;
      add(["Cast " + spell.name, hitDamage].filter(Boolean).join(" · "), "If the attack hit. Uses your bonus action.", false, () => concentrationControls.openCast(spell.cast));
    }
  }

  function renderAttack() {
    const state = previewEncounter.current();
    const progress = state.progress;
    const sequence = progress?.attackSequence;
    sequenceText.hidden = !sequence || sequence.turn !== turn(state) || !ownerTurn(state);
    sequenceText.textContent = sequenceText.hidden ? "" : "Attack " + sequence.count + " of " + attackCount + " · " + Math.max(0, attackCount - sequence.count) + " left";
    const attack = progress?.lastAttack;
    const reminder = byId("spell-turn-reminder");
    reminder.textContent = progress?.spellTurnReminder || "";
    reminder.hidden = !reminder.textContent;
    refocus ??= focusLabel();
    // Hit riders show right after the attack. Hit or miss only matters for them, so a character
    // without riders is never asked.
    const active = attack?.turn === turn(state) && attack.outcome !== "miss";
    const nodes = [];
    const add = (label, title, disabled, invoke) => {
      const control = document.createElement("button");
      control.type = "button";
      control.textContent = label;
      control.title = title;
      control.disabled = disabled;
      control.onclick = invoke;
      nodes.push(control);
    };
    if (active && baseline.sneakAttack) {
      const used = progress.sneakAttackTurn === turn(state);
      add(used ? "Sneak Attack used" : "Add Sneak Attack · " + baseline.sneakAttack,
        "Record only if this hit meets your Sneak Attack requirements.", used, recordSneakAttack);
    }
    for (const rider of active ? hitManeuvers : []) {
      const use = playbook.featureUse(rider.key, state);
      if (!use?.pool) continue;
      add(rider.name, use.reason || use.summary || "",
        Boolean(use.reason || attack.maneuver || actionEconomy.reason(state, "owner", rider.timing)), () => recordManeuver(rider));
    }
    if (active) weaponMastery.addTo(state, attack, add);
    if (active) addHitRiders(state, attack, add);
    riders = nodes;
    // One attack, one identity: a scene letter for these riders keeps it while they are spent.
    panel.dataset.id = attackRiders.dataset.id = nodes.length ? "strike-" + attack.sequence : "";
    place();
    renderHit();
  }

  function attuned(tools, state) {
    const key = tools.dataset.attunementKey;
    return !key || (state.progress?.attunedItems?.[key] ?? tools.hasAttribute("data-initially-attuned"));
  }

  function inventoryAttunement(item, source) {
    const key = source.dataset.attunementKey;
    if (!key) return;
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "checkbox";
    const sync = () => { input.checked = attuned(source, previewEncounter.current()); };
    input.onchange = () => {
      const checked = input.checked;
      const name = item.querySelector("summary strong").textContent;
      encounterTracker.update((progress) => {
        progress.attunedItems ||= {};
        progress.attunedItems[key] = checked;
        return (checked ? "attuning " : "ending attunement to ") + name;
      });
    };
    label.append(input, " Attuned");
    label.title = source.dataset.attunementNote;
    item.append(label);
    document.addEventListener("preview-encounter-change", sync);
    sync();
  }

  const dawn = byId("dawn-dialog");
  byId("cancel-dawn").onclick = () => dawn.close();
  byId("dawn-form").onsubmit = (event) => {
    event.preventDefault();
    const seconds = event.currentTarget.elements.hours.valueAsNumber * 3600;
    if (!Number.isSafeInteger(seconds) || seconds < 0 || seconds > 86400) return;
    dawn.close();
    encounterTracker.update((progress, state) => {
      if (seconds && !progress.partyClock) effectControls.advanceTime(state, seconds);
      const changes = [];
      for (const pool of encounterTracker.resources(state, true).filter((entry) => entry.recovery === "dawn")) {
        const spent = Math.min(progress.used[pool.key] || 0, pool.capacity);
        if (!spent) continue;
        const rolled = pool.dawnDie ? Math.floor(Math.random() * pool.dawnDie) + 1 + pool.dawnBonus : spent;
        const restored = Math.min(spent, rolled);
        if (spent > restored) progress.used[pool.key] = spent - restored;
        else delete progress.used[pool.key];
        changes.push(pool.name + " recovered " + restored);
      }
      const label = ["Dawn", ...changes].join(" · ");
      previewEncounter.log(state, "resource", label);
      byId("encounter-status").textContent = label;
      return "recording dawn";
    });
  };

  const form = byId("spell-filter-form");
  const schools = new Set([...document.querySelectorAll("#action-groups [data-school]")].map((node) => node.dataset.school));
  for (const school of [...schools].sort()) form.elements.school.add(new Option(school, school));
  const filters = form.elements;
  const savedFilters = sessionView.get("spellFilters");
  for (const field of form.querySelectorAll("select")) field.value = savedFilters?.[field.name] || "";
  filters.spellsOnly.checked = savedFilters?.spellsOnly === "on";
  const filtering = () => filters.spellsOnly.checked || [...form.querySelectorAll("select")].some((input) => input.value);
  function filterSpells(card) {
    if (!filtering()) return true;
    const tools = card.querySelector(".option-execute");
    const cast = tools.querySelector("[data-cast-spell]");
    if (!cast) return false;
    const matches = (field, flag) => !field.value || (field.value === "yes") === flag;
    const state = previewEncounter.current();
    return (!filters.school.value || filters.school.value === tools.dataset.school)
      && (!filters.preparation.value || (filters.preparation.value === "ready") === playbook.isPrepared(card.dataset.pin, state))
      && matches(filters.materials, tools.hasAttribute("data-material-notice"))
      && matches(filters.ritual, cast.hasAttribute("data-ritual-cast"))
      && matches(filters.concentration, Boolean(card.querySelector("[data-focus-spell]:not([hidden])"))
        && !(card.querySelector("[data-focus-spell][data-guidance]") && state.progress?.guidanceWithoutConcentration));
  }

  function filtersChanged() {
    sessionView.set("spellFilters", Object.fromEntries(new FormData(form)));
    const control = document.querySelector('[data-dialog="spell-filters"]');
    control.textContent = filtering() ? "Spell filters · On" : "Spell filters";
    byId("options-more").querySelector("summary").textContent = filtering() ? "More · Filtered" : "More";
    document.dispatchEvent(new Event("combat-options-change"));
  }
  form.onchange = filtersChanged;
  form.onsubmit = (event) => { event.preventDefault(); byId("spell-filters").close(); };
  byId("clear-spell-filters").onclick = () => {
    for (const field of form.querySelectorAll("select")) field.value = "";
    filters.spellsOnly.checked = false;
    filtersChanged();
  };
  document.addEventListener("preview-encounter-change", renderAttack);
  return {recordHit, recordWeapon, damageTypeIn, noteSpellAttack, renderHit, reachOf, noteHitSpell, attacksLeft, originOf, noteStrike, placeStrike: place, filtering, filterSpells, filtersChanged, inventoryAttunement, attuned, renderAttack};
})();

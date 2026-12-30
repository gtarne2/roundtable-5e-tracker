// R117: things the table forgets between fights, on the Character page. Heroic Inspiration
// (the DM can award it), Exhaustion 0 to 6 with what each level does, and Hit Dice by size.
// They live in the encounter progress, so Undo, backups and party sharing cover them.
const characterTrackers = (() => {
  const box = document.getElementById("character-trackers");
  const checkTools = document.getElementById("check-tools");
  const status = document.getElementById("encounter-status");
  const pool = String(box?.dataset.hitDice || "").split(",").flatMap((entry) => {
    const [die, count] = entry.split(":").map(Number);
    return Number.isInteger(die) && die > 0 && Number.isInteger(count) && count > 0 ? [{die, count}] : [];
  });
  const con = Number(box?.dataset.con) || 0;
  const rules = (state) => state.focus?.rules === "2024" ? "2024" : "2014";
  const inspirationName = (state) => rules(state) === "2024" ? "Heroic Inspiration" : "Inspiration";

  // What each Exhaustion level does. 2014 effects add up level by level; 2024 scales with the level.
  const EXHAUSTION_2014 = ["", "Disadvantage on ability checks", "Speed halved", "Disadvantage on attack rolls and saving throws",
    "Hit point maximum halved", "Speed reduced to 0", "Death"];
  function exhaustionEffect(level, state) {
    if (!level) return "No exhaustion.";
    if (level >= 6) return "Level 6: the character dies.";
    if (rules(state) === "2024") {
      return `−${2 * level} to every d20 test (attacks, checks and saves). Speed −${5 * level} ft. A long rest removes 1 level.`;
    }
    return EXHAUSTION_2014.slice(1, level + 1).join(". ") + ". A long rest with food and drink removes 1 level.";
  }

  const progress = (state) => state.progress ||= previewEncounter.emptyProgress();
  const exhaustion = (state) => Math.max(0, Math.min(6, Number(state.progress?.exhaustion) || 0));
  /** What exhaustion does to this character's numbers now (R206): `d20` on attacks and saves,
      `speed` on feet of movement, and disadvantage. */
  function penalties(state) {
    const level = exhaustion(state), modern = rules(state) === "2024";
    return {d20: modern ? -2 * level : 0, disadvantage: !modern && level >= 3, why: "Exhaustion " + level,
      speed: (feet) => Math.max(0, modern ? feet - 5 * level : level >= 5 ? 0 : level >= 2 ? Math.floor(feet / 2) : feet)};
  }
  const inspired = (state) => state.progress?.inspiration === true;
  const spent = (state, die) => Math.max(0, Math.min(pool.find((entry) => entry.die === die)?.count || 0,
    Number(state.progress?.hitDiceSpent?.[die]) || 0));
  const left = (state, die) => (pool.find((entry) => entry.die === die)?.count || 0) - spent(state, die);

  function setInspiration(state, on, why = "") {
    if (inspired(state) === on) return false;
    const target = progress(state);
    if (on) target.inspiration = true;
    else delete target.inspiration;
    previewEncounter.log(state, "action", (on ? "Gained " : "Used ") + inspirationName(state) + (why ? " · " + why : ""));
    return on ? "gaining " + inspirationName(state) : "using " + inspirationName(state);
  }
  function setExhaustion(state, level) {
    const next = Math.max(0, Math.min(6, level));
    const before = exhaustion(state);
    if (next === before) return false;
    const target = progress(state);
    if (next) target.exhaustion = next;
    else delete target.exhaustion;
    previewEncounter.log(state, "effect", next ? `Exhaustion ${next}` : "Exhaustion cleared");
    return "changing exhaustion";
  }
  // R234: the house rule that being healed from 0 HP costs a level. Returns what to tell the player.
  function revived(state) {
    if (!tableRules.is("revival", "exhaustion") || !setExhaustion(state, exhaustion(state) + 1)) return "";
    // The hit that dropped them keeps it, in case the DM takes that hit back.
    if (state.progress.hit) state.progress.hit.tired = true;
    return ` Back from 0 HP costs a level of exhaustion: now ${exhaustion(state)}.`;
  }
  const lessTired = (state) => setExhaustion(state, exhaustion(state) - 1);
  function setSpent(state, die, count) {
    const total = pool.find((entry) => entry.die === die)?.count || 0;
    const next = Math.max(0, Math.min(total, count));
    if (next === spent(state, die)) return false;
    const target = progress(state);
    const map = {...target.hitDiceSpent};
    if (next) map[die] = next;
    else delete map[die];
    if (Object.keys(map).length) target.hitDiceSpent = map;
    else delete target.hitDiceSpent;
    return true;
  }

  function make(tag, text, className) {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (className) node.className = className;
    return node;
  }
  function stepper(label, value, onLower, onRaise, {min = 0, max}) {
    const group = make("div", null, "tracker-stepper");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", label);
    const lower = make("button", "−");
    lower.type = "button";
    lower.setAttribute("aria-label", "Lower " + label);
    lower.disabled = value <= min;
    lower.onclick = onLower;
    const raise = make("button", "+");
    raise.type = "button";
    raise.setAttribute("aria-label", "Raise " + label);
    raise.disabled = value >= max;
    raise.onclick = onRaise;
    group.append(lower, make("strong", String(value)), raise);
    return group;
  }
  const act = (update) => previewEncounter.transact(update);

  let signature;
  function render() {
    const state = previewEncounter.current();
    const level = exhaustion(state);
    const on = inspired(state);
    const next = JSON.stringify([on, level, rules(state), pool.map(({die}) => spent(state, die))]);
    renderHeader(state, on, level);
    document.body.classList.toggle("is-concentrating", Boolean(state.focus?.active));
    if (!box || next === signature) return;
    signature = next;
    const inspiring = checkTools?.contains(document.activeElement);
    const focused = document.activeElement && box.contains(document.activeElement)
      ? document.activeElement.getAttribute("aria-label") || document.activeElement.textContent : null;

    const inspiration = make("article", null, "tracker-card tracker-inspiration");
    inspiration.dataset.on = String(on);
    inspiration.append(make("h3", inspirationName(state)));
    const toggle = make("button", null, "tracker-toggle");
    toggle.type = "button";
    toggle.setAttribute("aria-pressed", String(on));
    toggle.append(make("span", "★", "tracker-star"), make("span", on ? "You have it" : "None"));
    toggle.title = on ? "Click when you spend it" : "Click when the DM gives you one";
    toggle.onclick = () => act((draft) => setInspiration(draft, !inspired(draft)));
    inspiration.append(toggle, make("p", on
      ? (rules(state) === "2024" ? "Spend it to reroll any one die." : "Spend it for advantage on one roll.")
      : "", "tracker-note"));

    const tired = make("article", null, "tracker-card tracker-exhaustion");
    tired.dataset.level = String(level);
    tired.append(make("h3", "Exhaustion"),
      stepper("exhaustion", level, () => act((draft) => setExhaustion(draft, exhaustion(draft) - 1)),
        () => act((draft) => setExhaustion(draft, exhaustion(draft) + 1)), {max: 6}),
      make("p", level ? exhaustionEffect(level, state) : "", "tracker-note"));

    checkTools?.replaceChildren(inspiration);
    const cards = [tired];
    if (pool.length) {
      const dice = make("article", null, "tracker-card tracker-hit-dice");
      dice.append(make("h3", "Hit Dice"));
      const list = make("div", null, "tracker-dice");
      for (const {die, count} of pool) {
        const row = make("div", null, "tracker-die");
        row.append(make("span", "d" + die, "tracker-die-size"),
          stepper("d" + die + " Hit Dice left", left(state, die),
            () => act((draft) => setSpent(draft, die, spent(draft, die) + 1) && "spending a Hit Die"),
            () => act((draft) => setSpent(draft, die, spent(draft, die) - 1) && "regaining a Hit Die"), {max: count}),
          make("small", "of " + count));
        list.append(row);
      }
      dice.append(list, make("p", "Spend them in a short rest to heal d" + pool.map(({die}) => die).join(" or d")
        + (con ? ` ${con > 0 ? "+" : "−"} ${Math.abs(con)} each` : "") + ".", "tracker-note"));
      cards.push(dice);
    }
    box.replaceChildren(...cards);
    if (inspiring) toggle.focus({preventScroll: true});
    if (focused) [...box.querySelectorAll("button")].find((button) =>
      (button.getAttribute("aria-label") || button.textContent) === focused)?.focus({preventScroll: true});
  }

  // A star and the exhaustion level next to the name, so they show on every page.
  const header = document.querySelector(".identity > div");
  const chips = make("span", null, "tracker-chips");
  header?.querySelector("h1")?.after(chips);
  // R205: the bard's die waits here until it is rolled.
  chips.addEventListener("click", (event) => {
    if (event.target.closest("[data-use-bardic]")) act((draft) => {
      const effect = effectControls.marked(draft, "bardic_inspiration");
      if (!effect) return false;
      effect.ended = true;
      previewEncounter.log(draft, "action", "Used Bardic Inspiration");
      return "using Bardic Inspiration";
    });
  });
  function renderHeader(state, on, level) {
    const bardic = effectControls.marked(state, "bardic_inspiration");
    const chip = (tag, text, className, title) => {
      const node = make(tag, text, "tracker-chip " + className);
      node.title = title;
      return node;
    };
    const next = [];
    if (on) next.push(chip("span", "★ " + inspirationName(state), "is-inspired", inspirationName(state)));
    if (bardic) {
      const die = chip("button", "d" + bardic.mark.value + " Bardic Inspiration", "is-inspired", "Add it to one attack, check or save. Click when you roll it.");
      die.type = "button";
      die.dataset.useBardic = "";
      next.push(die);
    }
    if (level) next.push(chip("span", "Exhaustion " + level, "is-exhausted", exhaustionEffect(level, state)));
    // Unchanged chips stay as they are, so a refresh never takes one away under a click.
    if (next.length !== chips.childNodes.length || next.some((node, i) => !node.isEqualNode(chips.childNodes[i]))) chips.replaceChildren(...next);
    chips.hidden = !next.length;
  }

  // The short rest dialog spends Hit Dice: choose how many of each size, roll or type the total.
  const restForm = document.getElementById("rest-form");
  const restBox = document.getElementById("rest-hit-dice");
  const restSlots = document.getElementById("rest-slots");
  function openRest(kind) {
    if (!restBox) return;
    const state = previewEncounter.current();
    openSlots(kind, state);
    restBox.replaceChildren();
    restBox.hidden = !pool.length;
    if (!pool.length) return;
    if (kind === "long") {
      const regain = rules(state) === "2024" ? "all" : "half";
      const missing = pool.reduce((sum, {die}) => sum + spent(state, die), 0);
      restBox.append(make("p", missing ? `Hit Dice: you regain ${regain} of your spent Hit Dice (${missing} spent).` : "Hit Dice: all available."));
      if (exhaustion(state)) restBox.append(make("p", `Exhaustion ${exhaustion(state)} → ${exhaustion(state) - 1}.`));
      return;
    }
    restBox.append(make("p", "Spend Hit Dice" + (con ? ` · ${con > 0 ? "+" : "−"}${Math.abs(con)} Constitution on each` : ""), "tracker-rest-title"));
    const row = make("div", null, "tracker-rest-dice");
    for (const {die} of pool) {
      const label = make("label", "d" + die + " ");
      const input = make("input");
      Object.assign(input, {type: "number", min: 0, max: left(state, die), value: 0, name: "hitDie" + die});
      input.dataset.hitDie = String(die);
      label.append(input, make("small", ` of ${left(state, die)} left`));
      row.append(label);
    }
    const roll = make("button", "Roll them");
    roll.type = "button";
    const result = make("span", "", "tracker-rest-result");
    roll.onclick = () => {
      const rolls = [];
      for (const input of restBox.querySelectorAll("[data-hit-die]")) {
        const count = Math.max(0, Math.min(Number(input.max), input.valueAsNumber || 0));
        for (let index = 0; index < count; index += 1) {
          rolls.push(1 + crypto.getRandomValues(new Uint32Array(1))[0] % Number(input.dataset.hitDie));
        }
      }
      if (!rolls.length) { result.textContent = "Choose how many to spend first."; return; }
      // Each die heals at least 0, even with a negative Constitution modifier.
      const total = rolls.reduce((sum, value) => sum + Math.max(0, value + con), 0);
      restForm.elements.healing.value = String(total);
      const bonus = con ? ` ${con > 0 ? "+" : "−"} ${Math.abs(con * rolls.length)} CON` : "";
      result.textContent = `Rolled ${rolls.join(", ")}${bonus} = ${total} HP. Change it if you rolled at the table.`;
    };
    row.append(roll);
    restBox.append(row, result);
  }
  // R224: Arcane Recovery and Natural Recovery bring spent slots back on a short rest, once per
  // long rest. The feature's own uses are the count when the save has them.
  const recovery = {name: box?.dataset.slotRecovery || "", levels: Number(box?.dataset.slotLevels) || 0};
  const recoveryPool = (state) => encounterTracker.resources(state, true).find((entry) => entry.name.includes(recovery.name));
  function recoveryUsed(state) {
    const uses = recoveryPool(state);
    return uses ? (state.progress?.used[uses.key] || 0) >= uses.capacity : state.progress?.slotRecoveryUsed === true;
  }
  const spentSlots = (state) => encounterTracker.resources(state).flatMap((entry) => {
    const level = Number(/^Spell slot:([1-5])$/.exec(entry.key)?.[1]);
    const used = Math.min(state.progress?.used[entry.key] || 0, entry.capacity);
    return level && used ? [{key: entry.key, level, used}] : [];
  });
  const slotInputs = () => [...restSlots?.querySelectorAll("[data-recover-slot]") || []];
  function openSlots(kind, state) {
    restSlots.replaceChildren();
    const spent = kind === "short" && recovery.name && !recoveryUsed(state) ? spentSlots(state) : [];
    restSlots.hidden = !spent.length;
    if (!spent.length) return;
    const left = make("span", null, "tracker-rest-result");
    const row = make("div", null, "tracker-rest-dice");
    const count = () => {
      const chosen = slotInputs().map((input) => ({input, level: Number(input.dataset.level), count: input.valueAsNumber || 0}));
      const free = recovery.levels - chosen.reduce((sum, slot) => sum + slot.level * slot.count, 0);
      left.textContent = free < 0 ? `${-free} too many levels.` : `${free} of ${recovery.levels} levels left.`;
      for (const {input} of chosen) input.setCustomValidity(free < 0 ? `${recovery.name} covers ${recovery.levels} slot levels.` : "");
    };
    for (const {key, level, used} of spent) {
      if (level > recovery.levels) continue;
      const label = make("label", "Level " + level + " ");
      const input = make("input");
      Object.assign(input, {type: "number", min: 0, max: Math.min(used, Math.floor(recovery.levels / level)), value: 0, name: "recoverSlot" + level});
      Object.assign(input.dataset, {recoverSlot: key, level: String(level)});
      input.oninput = count;
      label.append(input, make("small", ` of ${used} spent`));
      row.append(label);
    }
    restSlots.hidden = !row.children.length;
    restSlots.append(make("p", recovery.name + ": slots to get back", "tracker-rest-title"), row, left);
    count();
  }
  function recoverSlots(state) {
    const back = [];
    for (const input of slotInputs()) {
      const count = input.valueAsNumber || 0;
      if (count && encounterTracker.restoreResource(state, input.dataset.recoverSlot, count)) back.push(`${count} level ${input.dataset.level} ${count === 1 ? "slot" : "slots"}`);
    }
    if (!back.length) return [];
    const uses = recoveryPool(state);
    if (uses) state.progress.used[uses.key] = (state.progress.used[uses.key] || 0) + 1;
    else state.progress.slotRecoveryUsed = true;
    previewEncounter.log(state, "resource", "Used " + recovery.name);
    return [`${recovery.name} brought back ${back.join(" and ")}.`];
  }
  // Called inside the rest's transaction, so one Undo takes the whole rest back.
  function applyRest(state, kind) {
    const notes = [];
    if (kind === "short") {
      for (const input of restBox?.querySelectorAll("[data-hit-die]") || []) {
        const die = Number(input.dataset.hitDie);
        const count = Math.max(0, Math.min(left(state, die), input.valueAsNumber || 0));
        if (count && setSpent(state, die, spent(state, die) + count)) {
          previewEncounter.log(state, "resource", `Spent ${count} d${die} Hit ${count === 1 ? "Die" : "Dice"}`);
          notes.push(`Spent ${count}d${die}.`);
        }
      }
      return [...notes, ...recoverSlots(state)];
    }
    delete state.progress?.slotRecoveryUsed;
    const total = pool.reduce((sum, {count}) => sum + count, 0);
    let regain = rules(state) === "2024" ? total : Math.max(1, Math.floor(total / 2));
    let regained = 0;
    // Largest dice first, as most players would choose.
    for (const {die} of pool) {
      const back = Math.min(regain, spent(state, die));
      if (back && setSpent(state, die, spent(state, die) - back)) { regain -= back; regained += back; }
    }
    if (regained) {
      previewEncounter.log(state, "resource", `Regained ${regained} Hit ${regained === 1 ? "Die" : "Dice"}`);
      notes.push(`Regained ${regained} Hit ${regained === 1 ? "Die" : "Dice"}.`);
    }
    if (exhaustion(state) && exhaustion(state) < 6) {
      setExhaustion(state, exhaustion(state) - 1);
      notes.push(`Exhaustion is now ${exhaustion(state)}.`);
    }
    return notes;
  }

  document.addEventListener("preview-encounter-change", render);
  render();
  return {revived, lessTired, inspired, exhaustion, penalties, setInspiration, openRest, applyRest, inspirationName};
})();

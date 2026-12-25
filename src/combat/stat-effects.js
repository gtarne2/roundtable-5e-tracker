// R79: stat changes from active effects on this sheet's owner (Longstrider, Bless, Shield of
// Faith, a custom effect), shown on the stats they change. Equipped gear is already part of
// the imported numbers; these come on top of the imported value or the player's override.
const statEffects = (() => {
  const signed = (value) => (value >= 0 ? "+" : "") + value;
  const number = (text) => /^\s*[+-]?\d+\s*$/.test(text || "") ? Number(text) : null;

  function roll(text, bonus, die) {
    const value = number(text);
    if (value === null || !bonus && !die) return text;
    return signed(value + bonus) + (die ? " +1d" + die : "");
  }

  function speed(text, bonus) {
    if (!bonus || !text) return text;
    const walk = /(\d+)(\s*ft\.?\s*walk)/i;
    if (walk.test(text)) return text.replace(walk, (_, feet, rest) => Math.max(0, Number(feet) + bonus) + rest);
    return /\d+/.test(text) ? text.replace(/\d+/, (feet) => String(Math.max(0, Number(feet) + bonus))) : text;
  }

  function label(mods, keys) {
    const names = [...new Set(keys.flatMap((key) => mods.sources[key] || []))];
    return names.join(", ");
  }

  function show(node, base, value, why, worse = false) {
    if (!node) return;
    node.textContent = value;
    const boosted = value !== base;
    node.classList.toggle("stat-boosted", boosted && !worse);
    node.classList.toggle("stat-lowered", boosted && worse);
    node.title = boosted ? `${base} before ${why}` : "";
  }

  function note(card, text) {
    if (!card) return;
    let line = card.querySelector(".stat-boost-note");
    if (!text) { line?.remove(); return; }
    if (!line) {
      line = document.createElement("small");
      line.className = "stat-boost-note";
      card.querySelector(".stat-number")?.after(line);
    }
    line.textContent = text;
  }

  function render() {
    const state = previewEncounter.current();
    const mods = effectControls.modsFor(state);
    const base = (key) => beastShape.stat(state, key) ?? (layoutPreferences.sharedStat(key) || "");

    // R206: exhaustion comes after the effects, because it halves or lowers the final speed.
    const tired = characterTrackers.penalties(state);
    // R215: Haste doubles whatever the speed is by then.
    const hasted = effectControls.marked(state, "haste");
    const slowed = (text) => (speed(text, mods.speed) || "").replace(/\d+/g, (feet) => String(hasted ? 2 * Number(feet) : feet)).replace(/\d+/g, (feet) => String(tired.speed(Number(feet))));
    const ownSpeed = slowed(base("speed"));
    const isSlow = tired.speed(60) !== 60 && Boolean(ownSpeed);
    const speedNode = document.querySelector("#key-stats [data-stat=speed]");
    const speedWhy = [label(mods, ["speed"]), isSlow ? tired.why : "", hasted ? hasted.name : ""].filter(Boolean).join(", ");
    show(speedNode, base("speed"), ownSpeed, speedWhy, isSlow);
    note(speedNode?.closest(".stat-card"), isSlow || hasted ? speedWhy : mods.speed ? `${signed(mods.speed)} ft. · ${speedWhy}` : "");
    for (const fact of document.querySelectorAll("[data-sheet-fact]")) {
      if (fact.querySelector("dt")?.textContent !== "Movement") continue;
      const value = fact.querySelector("dd");
      value.dataset.imported ??= value.textContent;
      show(value, value.dataset.imported, slowed(value.dataset.imported), speedWhy, isSlow);
    }

    const acNode = document.querySelector("#key-stats [data-stat=ac]");
    const acWhy = label(mods, ["ac"]);
    show(acNode, base("ac"), roll(base("ac"), mods.ac, 0).replace(/^\+/, ""), acWhy);
    note(acNode?.closest(".stat-card"), mods.ac ? `${signed(mods.ac)} · ${acWhy}` : "");

    const saveWhy = [label(mods, ["save", "saveDie"]), tired.d20 ? tired.why : ""].filter(Boolean).join(", ");
    const worse = mods.save + tired.d20 < 0;
    for (const key of ["str", "dex", "con", "int", "wis", "cha"]) {
      const imported = base(key);
      const value = roll(imported, mods.save + tired.d20, mods.saveDie);
      show(document.querySelector(`.ability-tile [data-stat="${key}"]`), imported, value, saveWhy, worse);
      for (const node of document.querySelectorAll(`[data-glance-save="${key}"]`)) show(node, imported, value, saveWhy, worse);
      const total = document.querySelector(`[data-roll-save="${key}"] summary > strong`);
      if (total) show(total, imported, value, saveWhy, worse);
    }
  }

  /** A whole-number stat with effect bonuses, for what the sheet shares with the party. */
  function shared(state, key) {
    const value = number(beastShape.stat(state, key) ?? layoutPreferences.sharedStat(key));
    if (value === null) return null;
    const mods = effectControls.modsFor(state);
    return value + (key === "ac" ? mods.ac : ["str", "dex", "con", "int", "wis", "cha"].includes(key) ? mods.save + characterTrackers.penalties(state).d20 : 0);
  }

  /** A saving throw rolled for the player (R183): the shared bonus, dice such as Bless's d4, and
      exhaustion by the character's edition. `bonus` is null when the sheet has no such save. */
  function saveParts(state, key) {
    return {bonus: shared(state, key), die: effectControls.modsFor(state).saveDie || 0, disadvantage: characterTrackers.penalties(state).disadvantage};
  }
  /** `swing` is 1 for advantage, -1 for disadvantage and `why` says where it comes from (R204). */
  function rollSave(state, key, {swing, why} = {}) {
    const d = (sides) => Math.floor(Math.random() * sides) + 1;
    const {bonus, die, disadvantage} = saveParts(state, key), flat = bonus || 0;
    swing ??= disadvantage ? -1 : 0;
    const first = d(20), second = swing ? d(20) : first, extra = die ? d(die) : 0;
    const d20 = swing > 0 ? Math.max(first, second) : Math.min(first, second);
    return {d20, total: d20 + flat + extra, text: "d20 " + (swing ? first + " and " + second + ", " + (why || (swing > 0 ? "advantage" : "exhaustion")) + " keeps " + d20 : d20)
      + (flat ? (flat > 0 ? " + " : " − ") + Math.abs(flat) : "") + (die ? " + " + extra + " on the d" + die : "")};
  }

  document.addEventListener("preview-encounter-change", render);
  document.addEventListener("preview-stat-overrides", render);
  render();
  return {render, shared, saveParts, rollSave, speed, roll};
})();

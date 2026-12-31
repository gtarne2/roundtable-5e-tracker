// R261: "What I can do" on the Character page: everything the character has, by where it comes from,
// with the full text one click away. A short line shows only when somebody wrote one: the player,
// the content's author or us (content/rules/lines.json). Nothing is guessed from the long text.
function setupCharacterPage() {
  const host = document.getElementById("character-options");
  if (!host) return;
  const GROUPS = [["Race", "Ancestry"], ["Class", "Class"], ["Background", "Background"], ["Feat", null, "Feats"], ["Spell", null, "Spells"], ["Item", null, "Items"], ["Other", null]];
  const field = (name) => [...document.querySelectorAll("#full-sheet dt")].find((node) => node.textContent === name)?.nextElementSibling.textContent || "";
  const make = (tag, text, className) => Object.assign(document.createElement(tag), text == null ? {} : {textContent: text}, className ? {className} : {});
  const button = (text, action, className) => Object.assign(make("button", text, className), {type: "button", onclick: action});
  const fact = (entry, name) => entry.facts?.find((node) => node.querySelector("dt").textContent === name)?.querySelector("dd").textContent || "";
  const words = (entry) => (entry.description?.textContent || entry.summary || "").replace(/[’‘]/g, "'");

  const saved = (name, empty) => sessionView.get(name) || empty;
  let lines = {...saved("characterLines", {})}, pins = [...saved("characterPins", [])];
  let moved = {...saved("characterMoved", {})}, folds = {...saved("characterFolds", {})};
  let showCombat = false, open = null, editing = null;
  function keep(name, value) { sessionView.set(name, value); sessionView.save(); }

  // Only what is surely for a fight is left out by itself; the player moves the rest.
  function fightOnly(entry) {
    if (entry.line || entry.combatOnly) return entry.combatOnly;
    if (entry.group === "Spell") {
      const cast = entry.row.querySelector(".option-execute");
      return Boolean(cast?.dataset.damageType || fact(entry, "Damage")) && !cast.hasAttribute("data-healing-cast") && !entry.row.querySelector("[data-ritual-cast]");
    }
    if (entry.group === "Item") return false;
    const text = words(entry);
    return /\battack action|\bweapon attack|\bwhen(?:ever)? you hit\b|\bdamage rolls?\b|\broll(?:s)? initiative|\binitiative rolls?\b|\battack twice\b/i.test(text)
      && !/\bchecks?\b|\bspeak|\blanguage|\bproficien|\brest\b/i.test(text);
  }
  const chance = /^ability score (?:improvement|increase)\b/i;
  const seen = new Set();
  const entries = sheetReference.entries().flatMap((entry) => {
    let group;
    if (entry.kind === "Feature" || entry.kind === "Background feature") group = entry.kind === "Feature" ? entry.origin || "Other" : "Background";
    else if (entry.kind === "Spell" && !entry.gear) group = "Spell";
    else if ((entry.kind === "Gear" || entry.kind === "Scroll" || entry.kind === "Item") && worthListing(entry)) group = "Item";
    const once = group + ":" + playerTraits.clean(entry.name);
    if (!group || chance.test(entry.name) || seen.has(once)) return [];
    seen.add(once);
    return [{...entry, group}];
  });
  for (const entry of entries) entry.away = fightOnly(entry);
  // Ropes and rations are on the Inventory page. Here: what does something when it is worn or used.
  function worthListing(entry) {
    const tools = entry.row?.querySelector(".option-execute");
    return Boolean(entry.line || entry.kind === "Scroll" || fact(entry, "Rarity") || tools?.querySelector("[data-use], [data-charge-key]") || tools?.hasAttribute("data-attunement-key"));
  }

  const lineOf = (entry) => Object.hasOwn(lines, entry.id) ? lines[entry.id] : entry.line || entry.authorLine || "";
  const spellLevel = (entry) => Number(entry.row.querySelector("[data-cast-level]")?.dataset.castLevel ?? 99);
  const order = (a, b) => (a.group === "Spell" && b.group === "Spell" ? spellLevel(a) - spellLevel(b) : 0) || a.name.localeCompare(b.name);
  const ready = (entry, state) => entry.group !== "Spell" || playbook.isPrepared(entry.pin, state) || Boolean(entry.row.querySelector("[data-ritual-cast]"));

  // What can be pressed for it now. A spell or an item presses its own control on the Combat page.
  function use(entry, state) {
    if (entry.kind === "Feature") {
      const found = playbook.featureUse(entry.pin, state);
      return found && {label: found.label, reason: found.reason, left: found.pool && !found.moxie ? found.remaining + " left" : "", empty: found.pool && !found.remaining, press: () => playbook.activateFeature(entry.pin, null)};
    }
    const control = entry.row?.querySelector(".option-execute :is([data-cast-spell], [data-use], [data-charge-cost])");
    if (!control) return null;
    return {label: control.textContent, reason: control.disabled ? control.title || entry.row.querySelector("[data-option-availability]")?.textContent || "Not available now" : "", left: "", press: () => control.click()};
  }
  function tag(entry, action) {
    if (entry.group === "Spell") {
      const level = spellLevel(entry);
      return (level === 0 ? "Cantrip" : level < 10 ? "Level " + level : "") + (entry.row.querySelector("[data-ritual-cast]") ? " or ritual" : "");
    }
    const count = entry.row?.querySelector("[data-stack-count]")?.textContent;
    if (count) return count;
    return action?.left || (entry.row?.querySelector("[data-initially-attuned]") ? "Attuned" : "");
  }

  function row(entry, state) {
    const box = make("div", null, "can"), action = use(entry, state), away = isAway(entry), pinned = pins.includes(entry.id);
    box.dataset.canEntry = entry.id;
    const head = button(null, () => { open = open === entry.id ? null : entry.id; editing = null; render(); focus(entry.id); }, "can-head");
    head.setAttribute("aria-expanded", String(open === entry.id));
    head.append(make("strong", entry.name.replace(/^Feature: /, "")), make("span", lineOf(entry)));
    const side = tag(entry, action);
    if (side) head.append(make("em", side, action?.left && !action.empty ? "is-left" : ""));
    box.append(head);
    if (open !== entry.id) return box;
    box.classList.add("is-open");
    const full = make("div", null, "can-full"), text = make("div", null, "can-text");
    if (entry.description) text.append(entry.description.cloneNode(true));
    else text.append(make("p", entry.summary || "Your character file has no text for this."));
    for (const node of text.querySelectorAll("[id]")) node.removeAttribute("id");
    const controls = make("div", null, "can-controls");
    if (action) {
      const press = button(action.label, action.press);
      press.disabled = Boolean(action.reason);
      controls.append(press);
      if (action.reason) controls.append(make("small", action.reason));
    }
    if (!away) controls.append(button(pinned ? "Unpin" : "Pin to top", () => { pins = pinned ? pins.filter((id) => id !== entry.id) : [...pins, entry.id]; keep("characterPins", pins); render(); focus(entry.id); }));
    controls.append(button(away ? "Show on this page" : "Hide from this page", () => {
      moved = {...moved, [entry.id]: !away};
      if (!away && pinned) keep("characterPins", pins = pins.filter((id) => id !== entry.id));
      if (moved[entry.id] === entry.away) delete moved[entry.id];
      keep("characterMoved", moved);
      open = null;
      render();
      host.querySelector(".can-reveal")?.focus({preventScroll: true});
    }), button(lineOf(entry) ? "Change the short line" : "Write a short line", () => { editing = entry.id; render(); host.querySelector(".can-line input").focus(); }));
    full.append(text, controls);
    if (editing === entry.id) full.append(lineForm(entry));
    box.append(full);
    return box;
  }
  function lineForm(entry) {
    const form = make("form", null, "can-line"), label = make("label", "Short line for " + entry.name), input = make("input");
    Object.assign(input, {type: "text", maxLength: 120, value: lineOf(entry), autocomplete: "off"});
    label.append(input);
    const done = (value) => {
      lines = {...lines};
      if (value === null || value === (entry.line || entry.authorLine || "")) delete lines[entry.id];
      else lines[entry.id] = value;
      keep("characterLines", lines);
      editing = null;
      render();
      focus(entry.id);
    };
    form.append(label, make("button", "Save"));
    if (Object.hasOwn(lines, entry.id)) form.append(button("Put back the original", () => done(null)));
    form.append(button("Cancel", () => { editing = null; render(); focus(entry.id); }));
    form.onsubmit = (event) => { event.preventDefault(); done(input.value.trim()); };
    return form;
  }
  const isAway = (entry) => moved[entry.id] ?? entry.away;
  const focus = (id) => [...host.querySelectorAll("[data-can-entry]")].find((node) => node.dataset.canEntry === id)?.querySelector(".can-head").focus({preventScroll: true});

  let drawn;
  function render() {
    const state = previewEncounter.current();
    const here = entries.filter((entry) => !isAway(entry)), away = entries.filter(isAway).sort(order);
    const prepared = here.filter((entry) => pins.includes(entry.id) || ready(entry, state));
    const groups = [
      {name: "Pinned", rows: pins.map((id) => here.find((entry) => entry.id === id)).filter(Boolean)},
      ...GROUPS.map(([key, about, name = key]) => ({name, about: about ? field(about) : "", rows: prepared.filter((entry) => entry.group === key && !pins.includes(entry.id)).sort(order)})),
      {name: "Not prepared", shut: true, rows: here.filter((entry) => !prepared.includes(entry)).sort(order)},
      {name: "Only in a fight", rows: showCombat ? away : []},
    ].filter((group) => group.rows.length);
    // A fight changes the sheet all the time; the list is drawn again only when it would differ.
    const next = JSON.stringify([open, editing, showCombat, lines, folds, groups.map((group) => [group.name, group.rows.map((entry) => { const action = use(entry, state); return [entry.id, action?.label, action?.reason, tag(entry, action)]; })])]);
    if (next === drawn) return;
    drawn = next;
    const head = make("div", null, "ability-score-heading");
    head.append(make("h3", "What I can do"));
    if (away.length) {
      const reveal = button((showCombat ? "Hide" : "Show") + " " + away.length + " only for a fight", () => { showCombat = !showCombat; render(); host.querySelector(".can-reveal").focus({preventScroll: true}); }, "can-reveal");
      reveal.setAttribute("aria-pressed", String(showCombat));
      head.append(reveal);
    }
    host.replaceChildren(head, ...groups.map((group) => {
      const box = make("section", null, "can-group"), shut = folds[group.name] ?? Boolean(group.shut);
      box.setAttribute("aria-label", group.name);
      const from = button(null, () => { folds = {...folds, [group.name]: !shut}; keep("characterFolds", folds); render(); [...host.querySelectorAll(".can-from")].find((node) => node.dataset.group === group.name)?.focus({preventScroll: true}); }, "can-from");
      from.dataset.group = group.name;
      from.setAttribute("aria-expanded", String(!shut));
      from.append(make("strong", group.name), make("small", shut ? group.rows.length + " hidden" : group.about || ""));
      const list = make("div");
      if (!shut) list.append(...group.rows.map((entry) => row(entry, state)));
      box.append(from, list);
      return box;
    }));
    if (!groups.length) host.append(make("p", "Your character file lists no features, spells or items.", "empty"));
  }

  // Why a check or save has advantage, from the character's own features and worn items. The label
  // says "at times" when the sentence has a condition; the popover quotes the sentence.
  const SKILL = [...document.querySelectorAll("#character-skills [data-open-roll]")].map((node) => ({node, name: node.dataset.openRoll.split("|")[1], ability: node.querySelector("small").textContent.toLowerCase()}));
  const ABILITY = [...document.querySelectorAll(".character-checks [data-check]")].map((node) => ({node, key: node.dataset.check, name: node.dataset.openRoll.split("|")[1]}));
  const SAVE = [...document.querySelectorAll(".character-numbers [data-save]")].map((node) => ({node, key: node.dataset.save, name: node.dataset.openRoll.split("|")[1]}));
  const notes = new Map();
  function note(node, entry, sentence, always) {
    if (!notes.has(node)) notes.set(node, []);
    if (!notes.get(node).some((known) => known.name === entry.name)) notes.get(node).push({name: entry.name, sentence, always});
  }
  const worn = (entry) => fact(entry, "Equipped") === "Yes" || Boolean(entry.row?.querySelector("[data-initially-attuned]"));
  const mentions = (text, name) => new RegExp("\\b" + name + "\\b", "i").test(text);
  for (const entry of entries) {
    if (entry.group === "Spell" || entry.kind === "Scroll" || entry.group === "Item" && !worn(entry)) continue;
    const blocks = [...entry.description?.querySelectorAll("p, li") || []].map((block) => block.textContent);
    let before = "";
    for (const sentence of (blocks.length ? blocks : [words(entry)]).join("\n").replace(/[’‘]/g, "'").split(/(?<=[.!?])\s+|\n/)) {
      // What an earlier sentence switches on, such as a rage, only counts for that long.
      const switched = /\b(?:bonus|magic|an) action\b|\bfor \d+ minutes?\b/i.test(before);
      before += " " + sentence;
      const match = /^(.*?)\byou (?:also |always )?(?:have|gain|make) (.*?)\badvantage on (.*)$/i.exec(sentence.trim());
      if (!match || /\b(?:disadvantage|spend|expend|as an? \w* ?action|until|for the next)\b/i.test(sentence)) continue;
      const [, first, , what] = match;
      const always = !switched && !/\b(?:if|when|while|whenever)\b/i.test(first.replace(/while (?:you )?(?:wear|wearing|hold|holding) [^,]*,/i, "")) && !/\b(?:to|against|that|when|while|if|made|related|within)\b/i.test(what);
      const checks = /^(.*?)\bchecks?\b/i.exec(what)?.[1] || "", saves = /\bsav(?:ing throws?|es?)\b/i.test(what) ? what.replace(/^.*\bchecks?\b(?=.*\bsav)/i, "") : "";
      const skills = SKILL.filter(({name}) => mentions(checks, name));
      for (const {node} of skills) note(node, entry, sentence.trim(), always);
      if (!skills.length && checks) for (const {node, key, name} of ABILITY) if (mentions(checks, name)) {
        note(node, entry, sentence.trim(), always);
        for (const skill of SKILL) if (skill.ability === key) note(skill.node, entry, sentence.trim(), always);
      }
      if (saves) for (const {node, name} of SAVE) if (mentions(saves, name)) note(node, entry, sentence.trim(), always);
    }
  }
  for (const [node, list] of notes) {
    const always = list.some((entry) => entry.always);
    node.querySelector("span").after(make("em", "Advantage" + (always ? "" : " at times") + ": " + list.map((entry) => entry.name).join(", "), "roll-why"));
    node.dataset.rollNotes = JSON.stringify(list.map((entry) => entry.name + ": " + entry.sentence));
  }

  // Guidance: one press, and every check shows the die until the minute is up or it is pressed again.
  const guided = (state) => playerTraits.effectNamed(state, "Guidance");
  const guidance = button(null, () => previewEncounter.transact((state) => {
    const effect = guided(state);
    if (effect) { effect.ended = true; return "ending Guidance"; }
    const progress = state.progress ||= previewEncounter.emptyProgress();
    (progress.effects ||= []).push({id: ++progress.sequence, name: "Guidance", target: "owner", category: "effect", kind: "seconds", remaining: 60, notes: "Add 1d4 to one ability check."});
    return "adding Guidance";
  }), "check-guidance");
  document.getElementById("check-tools")?.before(guidance);
  function renderGuidance() {
    const state = previewEncounter.current(), on = Boolean(guided(state));
    guidance.hidden = !on && !playerTraits.spell("Guidance");
    guidance.textContent = on ? "Guidance on: +1d4" : "Guidance";
    guidance.setAttribute("aria-pressed", String(on));
    guidance.title = on ? "Press when you have used it" : "Press when someone casts it on you";
    host.closest(".character-columns").classList.toggle("is-guided", on);
  }

  const update = () => { render(); renderGuidance(); };
  // After the Combat page has updated the controls this reads.
  document.addEventListener("preview-encounter-change", () => setTimeout(update));
  update();
}

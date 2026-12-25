// R230: the table's rules, and the list of reminders each side can switch off (R231). The sheet
// and the DM dashboard both load this file before their settings.
//
// A house rule is one entry in RULES. The first option is what the rulebook, or the app, does
// without it. Read a rule with tableRules.is("crits", "full") and listen for "table-rules-change".
// The DM's choices go to the room, which passes them to every sheet (`rules` in the combat view).
// A sheet in a DM's room follows them. Playing solo, it follows the choices made in this browser.
//
// A reminder is one entry in REMINDERS, under the side that sees it. Its key is a setting like any
// other: dmSettings.get(key) or sheetSettings.get(key), on unless the entry says `off: true`.
const tableRules = (() => {
  const RULES = [
    {key: "crits", name: "Critical hits", options: [
      ["rulebook", "Roll the damage dice twice"],
      ["full", "Full dice, plus a roll of the same dice"]],
      hint: "For a 2d6 + 4 attack, the rulebook rolls 4d6 + 4. Full dice is 12 + 2d6 + 4. The bonus counts once either way."},
  ];
  // What "Our table" starts with, before the DM changes a rule.
  const HOUSE = {crits: "full"};
  const REMINDERS = {
    dm: [
      {key: "remindRegen", name: "Regeneration", hint: "A creature that heals as its turn starts. One at 0 HP that may get back up is always asked about."},
      {key: "remindSaves", name: "Saves to repeat", hint: "Such as Hold Person at the end of a turn."},
      {key: "remindFree", name: "Breaking free with an action", hint: "Such as a creature caught in a Web."},
      {key: "remindEnded", name: "Conditions that ran out"},
      {key: "remindTurnRules", name: "Rules in a stat block or spell that a turn sets off", hint: "Such as a ghast's Stench as a player's turn starts."},
      {key: "remindAreas", name: "Creatures in a lasting area", hint: "Such as one that enters or starts its turn in Moonbeam, with Owlbear linked."},
      {key: "remindConcentration", name: "Concentration checks", hint: "When someone who is concentrating takes damage."},
    ],
    sheet: [
      {key: "concentrationReminder", name: "A concentration check when I take damage", hint: "Pops up with the save DC. When off, the check waits in the Concentration box."},
      {key: "remindHit", name: "What I can do when I'm hit", hint: "Reactions such as Uncanny Dodge or Absorb Elements, and damage I deal back."},
      {key: "remindDrop", name: "What keeps me up at 0 HP", hint: "Relentless Endurance, Death Ward and the like."},
      {key: "remindSaves", name: "What helps a saving throw", hint: "Danger Sense, War Caster, a paladin's aura and the like, on the save itself."},
      {key: "remindNext", name: "A few lines while I'm up next", hint: "Last turn's attack, bonus actions, slots and what is about to end."},
      {key: "remindOpen", name: "What is still open this turn", hint: "Beside End Turn, once you have marked something as used."},
      {key: "remindSpells", name: "The limit on spells in one turn", hint: "A note on your other spells after you cast."},
      {key: "remindRage", name: "When my Rage may end", hint: "Asked at the end of a turn without an attack, if you mark your actions."},
      {key: "remindMarks", name: "Hex and Hunter's Mark", hint: "The extra die on your attacks, and moving it when the target falls."},
      {key: "remindMastery", name: "Weapon mastery", hint: "2024 rules. What a hit with this weapon also does, and marking the target."},
      {key: "turnChime", name: "A soft chime when I'm up next and when my turn starts", off: true},
    ],
  };

  const KEY = "roundtable-table-rules-v1";
  const book = () => Object.fromEntries(RULES.map(rule => [rule.key, rule.options[0][0]]));
  // Only rules and options this version knows, so a newer or older DM can't break a sheet.
  const clean = given => {
    const rules = book();
    for (const {key, options} of RULES) if (options.some(([value]) => value === given?.[key])) rules[key] = given[key];
    return rules;
  };
  const same = (a, b) => JSON.stringify(clean(a)) === JSON.stringify(clean(b));
  let own = book(), house = clean(HOUSE), chosen = false, moved = false, room = null;
  function read(text) {
    const saved = JSON.parse(text);
    if (!saved) return;
    own = clean(saved.rules);
    house = clean(saved.house || HOUSE);
    chosen = true;
  }
  try {
    read(localStorage.getItem(KEY));
    if (!chosen) {
      // Before R230 the crit rule was a DM setting, on for tables older than the profiles (R138).
      const old = JSON.parse(localStorage.getItem("aurora-dm-settings-v1"));
      if (old && (!old.profiles || "critFullDice" in old)) {
        if (old.profiles ? old.critFullDice : old.critFullDice !== false) own.crits = "full";
        moved = true;
      }
    }
  } catch {}

  const current = () => room || own;
  const say = () => { render(); document.dispatchEvent(new Event("table-rules-change")); };
  function save(rules) {
    own = clean(rules);
    chosen = true;
    if (!same(own, {})) house = own;
    try { localStorage.setItem(KEY, JSON.stringify({rules: own, house})); } catch {}
    say();
  }
  window.addEventListener("storage", event => {
    if (event.key !== KEY) return;
    try { read(event.newValue); } catch { return; }
    say();
  });
  // A sheet's room. `rules` is missing from a room whose DM hasn't chosen any, or runs an older app.
  function follow(rules) {
    const next = clean(rules);
    if (room && same(room, next)) return;
    room = next;
    say();
  }

  const make = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (className) node.className = className;
    return node;
  };
  function render() {
    const rules = current(), isBook = same(rules, {});
    for (const box of document.querySelectorAll("[data-table-rules]")) {
      const focus = box.contains(document.activeElement) ? document.activeElement.dataset.ruleFocus : null;
      const list = make("div", null, "rule-list");
      for (const rule of RULES) {
        const changed = rules[rule.key] !== rule.options[0][0];
        const line = make(room ? "div" : "label", null, "rule-line");
        const name = make("span", rule.name, "rule-name");
        if (changed) name.append(make("em", "House rule", "rule-tag"));
        line.append(name);
        if (room) line.append(make("span", rule.options.find(([value]) => value === rules[rule.key])[1], "rule-value"));
        else {
          const select = make("select");
          select.dataset.tableRule = select.dataset.ruleFocus = rule.key;
          for (const [value, label] of rule.options) select.add(new Option(label, value));
          select.value = rules[rule.key];
          select.onchange = () => save({...own, [rule.key]: select.value});
          line.append(select);
        }
        list.append(line);
        if (rule.hint) list.append(make("p", rule.hint, "settings-hint"));
      }
      const parts = [];
      if (room) parts.push(make("p", isBook ? "Your DM plays by the book." : "Your DM set these. Your sheet follows them.", "settings-note"));
      else {
        const pick = make("div", null, "profile-pick");
        pick.setAttribute("role", "radiogroup");
        pick.setAttribute("aria-label", "Whose rules");
        for (const [value, name, text] of [["book", "By the book", "The rulebook's rules."], ["house", "Our table", "Your own house rules, remembered."]]) {
          const label = make("label"), input = make("input");
          Object.assign(input, {type: "radio", name: "table-rules", value, checked: (value === "book") === isBook});
          input.dataset.tablePreset = value;
          input.dataset.ruleFocus = "preset-" + value;
          input.onchange = () => save(value === "book" ? {} : house);
          label.append(input, make("strong", name), make("span", text));
          pick.append(label);
        }
        parts.push(pick);
      }
      box.replaceChildren(...parts, list);
      if (focus) box.querySelector(`[data-rule-focus="${focus}"]`)?.focus();
    }
  }

  // Adds the ticks for one side's reminders to its settings, as the switches written out in the
  // page have. Runs before the settings look for their inputs.
  function reminders(side, attribute) {
    for (const box of document.querySelectorAll("[data-reminders]")) box.replaceChildren(...REMINDERS[side].flatMap(({key, name, hint}) => {
      const label = make("label"), input = make("input");
      input.type = "checkbox";
      input.setAttribute(attribute, key);
      label.append(input, " " + name);
      return hint ? [label, make("p", hint, "settings-hint")] : [label];
    }));
    return Object.fromEntries(REMINDERS[side].map(({key, off}) => [key, !off]));
  }

  // The four pages of a Settings window. It opens on the page it was last left on.
  function pages(dialog, first) {
    const tabs = [...dialog.querySelectorAll("[role=tab]")], key = "roundtable-settings-page-" + dialog.id;
    function show(name) {
      for (const tab of tabs) {
        const on = tab.dataset.settingsPage === name;
        tab.setAttribute("aria-selected", String(on));
        tab.tabIndex = on ? 0 : -1;
        document.getElementById(tab.getAttribute("aria-controls")).hidden = !on;
      }
    }
    const open = tab => {
      show(tab.dataset.settingsPage);
      try { localStorage.setItem(key, tab.dataset.settingsPage); } catch {}
    };
    let last;
    try { last = localStorage.getItem(key); } catch {}
    show(tabs.some(tab => tab.dataset.settingsPage === last) ? last : first);
    for (const [at, tab] of tabs.entries()) {
      tab.onclick = () => open(tab);
      tab.onkeydown = event => {
        const step = {ArrowRight: 1, ArrowLeft: -1}[event.key];
        if (!step) return;
        event.preventDefault();
        const next = tabs[(at + step + tabs.length) % tabs.length];
        open(next);
        next.focus();
      };
    }
  }

  if (moved) save(own);
  else render();
  return {
    get: key => current()[key],
    is: (key, value) => current()[key] === value,
    follow, reminders, pages, same,
    own: () => ({...own}),
    set: (key, value) => save({...own, [key]: value}),
    // Whether this browser has ever chosen, so a new one can take over the rules a room already has.
    chosen: () => chosen,
    adopt: rules => save(rules),
  };
})();

// R110: round player portraits for the party list and turn order. The same helper lives in the
// character sheet's portrait.js; the DM page doesn't load that file, so it is repeated here.
window.partyAvatar = (() => {
  // Ring colours, matching the Owlbear extension's class icons.
  const CLASS_COLOURS = {
    artificer: "#d59139", barbarian: "#e7623e", bard: "#ab6dac", "blood hunter": "#b8292f",
    cleric: "#91a1b2", druid: "#7a9a3b", fighter: "#a0674e", monk: "#51a5c5",
    paladin: "#c9ad57", ranger: "#4f9a6c", rogue: "#8d8f8a", sorcerer: "#c33b3b",
    warlock: "#8b52b0", wizard: "#4a76d0",
  };
  function classColour(text) {
    const words = String(text || "").toLowerCase();
    let best = null;
    for (const [name, colour] of Object.entries(CLASS_COLOURS)) {
      const at = words.indexOf(name);
      if (at >= 0 && (!best || at < best.at)) best = {at, colour};
    }
    return best?.colour || "#4f8cff";
  }
  /** A round avatar. `look` is {class, portrait} as the room shares it. */
  function make(look, name) {
    const node = document.createElement("span");
    node.className = "party-avatar";
    node.setAttribute("aria-hidden", "true");
    node.style.setProperty("--ring", classColour(look?.class));
    if (look?.portrait) {
      const image = document.createElement("img");
      image.alt = "";
      image.src = look.portrait;
      node.append(image);
    } else {
      node.textContent = String(name || "?").trim().charAt(0).toUpperCase() || "?";
    }
    return node;
  }
  return {make, classColour};
})();

// DM settings: assists and layout choices, kept in this browser. Other scripts read them with
// dmSettings.get(name) and listen for "dm-settings-change".
// R138: a profile sets the switches about who rolls together. The table's rules (R230) and the
// reminders (R231) are listed in src/combat/table-rules.js. The current profile is whichever one the switches match, and any
// other mix is Custom, so nothing can claim a profile it no longer follows.
const dmSettings = (() => {
  const KEY = "aurora-dm-settings-v1";
  const DEFAULTS = {focusedScreen: true, autoSaves: true, assistDefault: false, quickHit: false, rollMonsterInit: false, rollMonsterConcentration: false, openMore: false, autoSeat: true, autoRoll: false, rollHp: false, tokenBloodied: false, tokenHpBars: false, showEnemyAc: false, tokenKills: true, tokenVictory: true, tokenDying: true, tokenLights: true, recapPopup: true, listen: false, record: false,
    ...tableRules.reminders("dm", "data-dm-setting")};
  const BASE = {autoSaves: true, assistDefault: false, quickHit: false, autoSeat: true, autoRoll: false, rollHp: false, rollMonsterInit: false, rollMonsterConcentration: false};
  const PROFILES = {
    default: BASE,
    manual: {...BASE, autoSaves: false},
    automatic: {...BASE, assistDefault: true, autoRoll: true, rollHp: true, rollMonsterInit: true, rollMonsterConcentration: true},
  };
  const values = {...DEFAULTS};
  try {
    const stored = JSON.parse(localStorage.getItem(KEY));
    // Before R231 one switch covered most reminders.
    if (stored?.turnReminders === false) for (const name of ["remindRegen", "remindSaves", "remindFree", "remindEnded", "remindTurnRules", "remindRecharge", "remindLegendary", "remindHits", "remindOver", "remindDowned"]) values[name] = false;
    delete stored?.turnReminders;
    if (stored) Object.assign(values, stored);
  } catch {}
  values.profiles = true;
  // tableRules has taken over the crit rule that used to be kept here.
  delete values.critFullDice;
  const dialog = document.getElementById("dm-settings");
  const inputs = [...dialog.querySelectorAll("[data-dm-setting]")];
  const more = () => document.querySelectorAll("details.dm-more");
  const profileInputs = [...dialog.querySelectorAll("[data-dm-profile]")];
  const mix = () => Object.fromEntries(Object.keys(BASE).map(name => [name, Boolean(values[name])]));
  const profile = () => Object.keys(PROFILES).find(key => Object.entries(PROFILES[key]).every(([name, on]) => Boolean(values[name]) === on)) || "custom";
  function render() {
    for (const input of inputs) input.checked = Boolean(values[input.dataset.dmSetting]);
    const current = profile();
    for (const input of profileInputs) {
      input.checked = input.value === current;
      // Custom has nothing to offer until the DM has made a mix.
      if (input.value === "custom") input.closest("label").hidden = current !== "custom" && !values.custom;
    }
  }
  function commit() {
    try { localStorage.setItem(KEY, JSON.stringify(values)); } catch {}
    render();
    document.dispatchEvent(new Event("dm-settings-change"));
  }
  function change(name, on, fromSettings) {
    const wasCustom = profile() === "custom";
    values[name] = on;
    // The last mix is kept, so Custom brings it back after trying a profile. A switch flipped
    // elsewhere mid-fight, such as Roll for me, doesn't replace a mix that isn't in use.
    if (name in BASE && profile() === "custom" && (fromSettings || wasCustom || !values.custom)) values.custom = mix();
    if (name === "openMore") for (const details of more()) details.open = on;
    commit();
  }
  if (profile() === "custom" && !values.custom) values.custom = mix();
  render();
  for (const input of inputs) input.addEventListener("change", () => change(input.dataset.dmSetting, input.checked, true));
  for (const input of profileInputs) {
    input.addEventListener("change", () => {
      const chosen = input.value === "custom" ? values.custom : PROFILES[input.value];
      if (!input.checked || !chosen) return;
      for (const name of Object.keys(BASE)) values[name] = Boolean(chosen[name]);
      commit();
    });
  }
  if (values.openMore) for (const details of more()) details.open = true;
  // R107: colour palette, shared with character sheets through one browser key. The page's
  // first script already applied it; this wires the picker and follows changes from other tabs.
  const PALETTE_KEY = "roundtable-palette-v1";
  const palettes = [...document.querySelectorAll("[data-palette-choice]")];
  const applyPalette = (name) => {
    const known = palettes.some((input) => input.value === name) ? name : "midnight";
    if (known === "midnight") delete document.documentElement.dataset.palette;
    else document.documentElement.dataset.palette = known;
    for (const input of palettes) input.checked = input.value === known;
  };
  try { applyPalette(localStorage.getItem(PALETTE_KEY)); } catch { applyPalette("midnight"); }
  for (const input of palettes) {
    input.addEventListener("change", () => {
      if (!input.checked) return;
      applyPalette(input.value);
      try { localStorage.setItem(PALETTE_KEY, input.value); } catch {}
    });
  }
  window.addEventListener("storage", (event) => { if (event.key === PALETTE_KEY) applyPalette(event.newValue); });
  tableRules.pages(dialog, "rules");
  document.getElementById("dm-settings-open").onclick = () => dialog.showModal();
  // R156: a practice fight's own choices. They last as long as the page and are never saved.
  const lent = {};
  return {
    get: name => Boolean(lent[name] ?? values[name] ?? DEFAULTS[name]),
    lend(name, on) {
      lent[name] = on;
      document.dispatchEvent(new Event("dm-settings-change"));
    },
    // A switch elsewhere on the page that is also a setting, such as Roll for me.
    set(name, on) {
      if (name in lent) this.lend(name, on);
      else if (name in DEFAULTS && Boolean(values[name]) !== on) change(name, on, false);
    }
  };
})();

// R230: the room holds the table's rules, so every sheet can follow them. The dashboard sends what
// the DM chose whenever the room has something else. A browser that has never chosen takes over
// the rules a resumed room already has.
;(() => {
  const url = document.body.dataset.partyUrl;
  if (!url) return;
  let busy = false;
  document.addEventListener("dm-room", async ({detail: state}) => {
    if (busy || state.ended || !state.combat) return;
    const held = state.combat.rules;
    if (held && !tableRules.chosen()) { tableRules.adopt(held); return; }
    if (tableRules.same(held, tableRules.own())) return;
    busy = true;
    try {
      const answer = await fetch(url + "/rules", {method: "POST", cache: "no-store", referrerPolicy: "no-referrer", body: JSON.stringify(tableRules.own())});
      if (!answer.ok) console.warn("Table rules: " + await answer.text());
    } catch {} // The next look at the room tries again.
    busy = false;
  });
})();

// R110: a click outside any pop-up does what its Close or Cancel button does (Escape already
// closes them). Only a press that starts and ends outside counts, so dragging to select text
// in a form never closes it.
;(() => {
  const outside = (dialog, event) => {
    if (event.target !== dialog) return false;
    const box = dialog.getBoundingClientRect();
    return event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom;
  };
  function dismiss(dialog) {
    const named = [...dialog.querySelectorAll("button")].filter(button => button.closest("dialog") === dialog);
    const control = named.find(button => button.matches("[data-close], [id$='-cancel'], [id$='-close']"))
      || named.find(button => button.closest("form[method=dialog]") && /^(close|cancel)$/i.test(button.textContent.trim()))
      || named.find(button => /^(close|cancel)$/i.test(button.textContent.trim()));
    if (control && !control.disabled) { control.click(); return; }
    if (dialog.dispatchEvent(new Event("cancel", {cancelable: true}))) dialog.close();
  }
  let pressed = null;
  document.addEventListener("pointerdown", event => {
    const dialog = event.target instanceof HTMLDialogElement && event.target.open ? event.target : null;
    pressed = dialog && outside(dialog, event) ? dialog : null;
  }, true);
  document.addEventListener("click", event => {
    const dialog = pressed;
    pressed = null;
    if (dialog && dialog.open && outside(dialog, event)) dismiss(dialog);
  }, true);
})();

// R110: the keyboard shortcut list, from the ? button or the ? key.
;(() => {
  const dialog = document.getElementById("dm-shortcuts");
  if (!dialog) return;
  document.getElementById("dm-shortcuts-open").onclick = () => dialog.showModal();
  document.addEventListener("keydown", event => {
    if (event.defaultPrevented || event.key !== "?" || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.target.closest?.("input, textarea, select, [contenteditable]") || document.querySelector("dialog[open]")) return;
    event.preventDefault();
    dialog.showModal();
  });
})();

const renderDmParty = (() => {
  const rows = document.getElementById("dm-party-list");
  const hint = document.getElementById("dm-join-hint");
  const empty = document.getElementById("dm-empty");
  const network = document.getElementById("dm-network");
  const ac = document.getElementById("dm-show-ac");
  const dialog = document.getElementById("dm-inspector");
  const content = document.getElementById("dm-inspector-content");
  const setting = "aurora-dm-show-ac";
  try { ac.checked = localStorage.getItem(setting) !== "false"; } catch {}

  let lastState;
  let signature;
  let inspector;
  let inspectorSignature;

  function node(tag, value, className) {
    const element = document.createElement(tag);
    if (value != null) element.textContent = value;
    if (className) element.className = className;
    return element;
  }
  // R97: our own icons (icons/*.svg) are CSS-mask spans; "icon" keeps the sprite icons' sizing and colours.
  const ownIcon = name => {
    const mark = document.createElement("span");
    mark.className = "icon ri";
    mark.dataset.icon = name;
    mark.setAttribute("aria-hidden", "true");
    return mark;
  };
  function icon(name) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "icon");
    svg.setAttribute("aria-hidden", "true");
    const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
    use.setAttribute("href", "#gi-" + name);
    svg.append(use);
    return svg;
  }
  // Fill fraction and colour band for an HP bar. Unknown values render an empty track.
  function hpMeter(current, max) {
    const meter = node("span", null, "dm-hp-meter");
    const fill = node("span", null, "dm-hp-fill");
    const ratio = max > 0 && current != null ? Math.max(0, Math.min(1, current / max)) : 0;
    fill.style.width = (ratio * 100).toFixed(1) + "%";
    meter.dataset.band = current == null || !max ? "unknown" : current === 0 ? "down" : ratio <= .25 ? "low" : ratio <= .5 ? "hurt" : "healthy";
    meter.append(fill);
    return meter;
  }
  const shown = value => value ?? "—";
  const hp = vitals => !vitals ? "—" : shown(vitals.current_hp) + " / " + shown(vitals.max_hp);
  // R221: what the DM would otherwise have to ask for, and so give away an ambush.
  function stat(mark, label, value, title, className = "") {
    const box = node("span", null, "dm-stat " + className);
    box.title = title;
    box.append(icon(mark), node("span", label, "dm-stat-label"), node("strong", String(shown(value))));
    return box;
  }
  const passiveStat = value => stat("eyeball", "Perception", value, "Passive Perception", "dm-passive");
  function saveStrip(saves) {
    const strip = node("dl", null, "dm-saves");
    strip.setAttribute("aria-label", "Saving throws");
    for (const ability of ["Strength", "Dexterity", "Constitution", "Intelligence", "Wisdom", "Charisma"]) {
      const value = saves[ability], cell = node("div");
      cell.title = ability + " save";
      cell.append(node("dt", ability.slice(0, 3)), node("dd", value == null ? "—" : (value < 0 ? "−" : "+") + Math.abs(value)));
      strip.append(cell);
    }
    return strip;
  }
  const presence = member => member.online ? "Online" : "Offline";
  function clearInspector() {
    inspector = null;
    inspectorSignature = null;
    content.replaceChildren();
    document.getElementById("dm-inspector-title").textContent = "Character inspector";
    document.getElementById("dm-inspector-presence").textContent = "";
  }
  dialog.addEventListener("close", () => { if (!dialog.open) clearInspector(); });

  function renderInspector(member) {
    if (!member?.inspection) {
      clearInspector();
      if (dialog.open) dialog.close();
      return;
    }
    const next = JSON.stringify([member.member_id, member.name, member.online, member.inspection, dmInspiring(lastState), lastState?.ended]);
    if (next === inspectorSignature) return;
    inspectorSignature = next;
    document.getElementById("dm-inspector-title").textContent = member.name;
    document.getElementById("dm-inspector-presence").textContent = presence(member);
    content.replaceChildren();

    const {vitals, details} = member.inspection;
    // A player outside the turn order has no card in the middle panel, so the award is here too.
    if (!vitals?.inspiration && !lastState?.ended) content.append(dmInspireButton(lastState, member.member_id));
    content.append(...dmCharacterSections(vitals, details));
  }

  function render(state) {
    lastState = state;
    const members = (state?.members || []).filter(member => member.member_id !== state.self_id);
    if (inspector) renderInspector(members.find(member => member.member_id === inspector));
    // R155: players who aren't using the app, in the order or waiting for the next fight.
    const guests = state?.ended ? [] : [...(state?.combat?.rows || []).filter(row => row.guest), ...(state?.combat?.guests || [])];
    const next = JSON.stringify([state?.ended, state?.open, Boolean(state), state?.network, state?.game, ac.checked, members, guests]);
    if (next === signature) return;
    signature = next;
    // R250: Start session asks nothing about the network, so what matters about it is said here.
    network.hidden = !state?.network || state.ended;
    document.body.toggleAttribute("data-room-ended", Boolean(state?.ended));
    network.textContent = state?.network === "none"
      ? "This computer isn't on a network, so players can't join. Connect to Wi-Fi and start the session again."
      : "This computer's network address changed. Players' apps find you by themselves; if one can't, send them Copy invite.";
    // R268: what this game is called on their list.
    const game = document.createElement(state?.game ? "strong" : "span");
    game.textContent = state?.game || "this game";
    document.getElementById("dm-game-name").replaceChildren(game);
    const focused = document.activeElement.dataset.inspectMember;
    rows.hidden = !members.length && !guests.length;
    empty.hidden = !rows.hidden;
    hint.hidden = Boolean(!rows.hidden || !state || state.ended);
    hint.querySelector("[data-open]").hidden = state?.open === false;
    hint.querySelector("[data-shut]").hidden = state?.open !== false;
    empty.textContent = !state ? "Waiting for the party helper." : state.ended ? "This game has ended. Open the app to start a new one." : "Waiting for players to join.";
    const rowFor = member => lastState?.combat?.rows?.find(row => row.damage_recipient === member.member_id);
    const showInTurnPanel = member => showRow(rowFor(member));
    function showRow(row) {
      const order = document.getElementById("dm-order");
      if (!row || !order || ![...order.options].some(option => option.value === row.id)) return false;
      order.value = row.id;
      order.dispatchEvent(new Event("change"));
      document.getElementById("dm-enemy-detail")?.scrollIntoView({block: "nearest", behavior: "smooth"});
      return true;
    }
    function guestCard({id, enemy}) {
      const card = node("article", null, "dm-member");
      card.dataset.guest = id;
      const head = node("header", null, "dm-member-head"), who = node("span", null, "dm-member-who"), name = node("h3", enemy.name, "dm-member-name");
      who.append(partyAvatar.make(enemy.guest, enemy.name), name);
      head.append(who);
      card.append(head);
      if (lastState.combat.rows.some(row => row.id === id)) {
        name.classList.add("dm-member-link");
        name.title = "Show " + enemy.name + " in the turn panel";
        name.onclick = () => showRow(lastState.combat.rows.find(row => row.id === id));
      }
      if (enemy.hp != null) {
        const hpRow = node("div", null, "dm-hp-row"), value = node("span", null, "dm-hp-text");
        value.append(ownIcon("hp"), node("span", hp({current_hp:enemy.hp, max_hp:enemy.max_hp}), "dm-hp-value"));
        hpRow.append(value, hpMeter(enemy.hp, enemy.max_hp));
        card.append(hpRow);
      }
      const passive = enemy.guest.passive_perception;
      if (ac.checked && (enemy.ac != null || passive != null)) {
        const stats = node("div", null, "dm-member-stats");
        if (enemy.ac != null) stats.append(stat("checked-shield", "AC", enemy.ac, "Armor Class", "dm-ac"));
        if (passive != null) stats.append(passiveStat(passive));
        card.append(stats);
      }
      return card;
    }
    // By name, so a card stays put when someone joins or leaves.
    rows.replaceChildren(...[...members].sort((a, b) => a.name.localeCompare(b.name)).map(member => {
      const card = node("article", null, "dm-member");
      card.dataset.member = member.member_id;
      card.dataset.presence = member.online ? "online" : "offline";
      const head = node("header", null, "dm-member-head");
      const name = node("h3", member.name, "dm-member-name");
      const who = node("span", null, "dm-member-who");
      who.append(partyAvatar.make(member.look, member.name), name);
      // Clicking the name shows the player in the middle panel when they're in the turn order.
      name.classList.add("dm-member-link");
      name.title = "Show " + member.name + " in the turn panel";
      name.onclick = () => {
        if (showInTurnPanel(member) || !member.inspection) return;
        inspector = member.member_id;
        renderInspector(member);
        dialog.showModal();
      };
      if (members.some(other => other.member_id !== member.member_id && other.name === member.name)) {
        name.append(node("small", member.member_id.slice(0, 8)));
      }
      const status = node("span", null, "dm-presence");
      status.append(node("span", null, "dm-dot"), node("span", presence(member)));
      head.append(who, status);
      card.append(head);
      // Someone who stopped playing, or a second copy of a player, leaves the room for good.
      if (!member.online && !lastState.ended && !lastState.practice) {
        const gone = node("button", "Remove", "dm-member-remove");
        gone.type = "button";
        gone.title = "Take " + member.name + " out of this game";
        gone.onclick = async () => {
          if (!window.confirm("Remove " + member.name + " from this game? The old invitation and phone code stop working. Everyone else stays in. To come back, they have to ask you.")) return;
          gone.disabled = true;
          const answer = await fetch(document.body.dataset.partyUrl + "/remove_member", {method:"POST", cache:"no-store", referrerPolicy:"no-referrer", body:JSON.stringify(member.member_id)}).catch(() => null);
          if (!answer?.ok) { gone.disabled = false; gone.textContent = "Couldn't remove"; }
        };
        status.append(gone);
      }
      const vitals = member.inspection?.vitals;
      const foot = node("span", null, "dm-member-foot");
      if (vitals) {
        const hpRow = node("div", null, "dm-hp-row");
        const hpValue = node("span", null, "dm-hp-text");
        hpValue.append(ownIcon("hp"), node("span", hp(vitals), "dm-hp-value"));
        if (vitals.temporary_hp) hpValue.append(node("span", "+" + vitals.temporary_hp + " temp", "dm-temp"));
        hpRow.append(hpValue, hpMeter(vitals.current_hp, vitals.max_hp));
        const stats = node("div", null, "dm-member-stats");
        if (ac.checked) {
          stats.append(stat("checked-shield", "AC", vitals.effective_ac, "Armor Class", "dm-ac"));
          if (vitals.passive_perception != null) stats.append(passiveStat(vitals.passive_perception));
        }
        const tags = node("div", null, "dm-tags");
        const dying = dmDeathSaves(vitals);
        if (dying) tags.append(node("span", dying, "dm-tag dm-dying"));
        for (const condition of vitals.conditions) tags.append(withConditionRule(node("span", condition, "dm-tag dm-condition"), condition));
        if (vitals.concentration) {
          const focus = node("span", null, "dm-tag dm-concentration");
          focus.append(icon("magic-swirl"), node("span", vitals.concentration));
          tags.append(focus);
        }
        if (vitals.inspiration) tags.append(node("span", "★ Inspiration", "dm-tag dm-inspired"));
        card.append(hpRow, stats);
        if (ac.checked && Object.keys(vitals.saves || {}).length) card.append(saveStrip(vitals.saves));
        stats.append(foot);
        if (tags.childElementCount) card.append(tags);
      }
      if (member.inspection) {
        const button = node("button");
        button.type = "button";
        button.dataset.inspectMember = member.member_id;
        button.setAttribute("aria-label", "Inspect " + name.textContent);
        button.append(icon("magnifying-glass"), node("span", "Inspect"));
        // A player in the turn order opens in the middle panel, like any other row; one who
        // isn't seated yet opens in the pop-up.
        button.onclick = () => {
          if (showInTurnPanel(member)) return;
          inspector = member.member_id;
          renderInspector(member);
          dialog.showModal();
        };
        foot.append(button);
      } else {
        const tag = node("span", "Name only", "dm-tag dm-private");
        tag.title = "Sharing only their name. Players choose what to share in Party.";
        foot.append(tag);
      }
      if (!vitals) card.append(foot);
      return card;
    }), ...guests.map(guestCard));
    if (focused) (rows.querySelector(`[data-inspect-member="${CSS.escape(focused)}"]`) || ac).focus({preventScroll:true});
  }
  ac.onchange = () => {
    try { localStorage.setItem(setting, String(ac.checked)); } catch {}
    render(lastState);
  };
  return render;
})();

// Shared character details, as sections. Used by the inspector and by the turn order card when
// the DM selects a player. Long lists (attacks, spells, features, inventory) fold away when
// `folded` is set, so the turn card stays short.
// R89: a dying player's death saves, as a short phrase for DM cards and lists.
// R117: player ids with an Inspiration award on its way, and the button that sends one.
function dmInspiring(room) {
  return (room?.offers || []).filter(offer => offer.effect.kind === "inspiration" && offer.sender === room.self_id
    && ["pending", "claimed"].includes(offer.status)).map(offer => offer.recipient);
}
function dmInspireButton(room, member) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "dm-inspire";
  const sending = dmInspiring(room).includes(member);
  button.textContent = sending ? "★ Sending…" : "★ Inspire";
  button.disabled = sending;
  button.title = "Give Heroic Inspiration";
  button.onclick = () => document.dispatchEvent(new CustomEvent("dm-award-inspiration", {detail: {member}}));
  return button;
}

function dmDeathSaves(vitals) {
  const saves = vitals?.death_saves;
  if (!saves) return null;
  if (saves.dead) return "Dead";
  if (saves.stable) return "Stable at 0 HP";
  if (tableRules.is("deathSaves", "secret")) return "Dying";
  return "Dying · " + saves.successes + " success" + (saves.successes === 1 ? "" : "es") + ", "
    + saves.failures + " failure" + (saves.failures === 1 ? "" : "s");
}

function dmCharacterSections(vitals, details, {folded = false, withVitals = true} = {}) {
  const node = (tag, value, className) => {
    const element = document.createElement(tag);
    if (value != null) element.textContent = value;
    if (className) element.className = className;
    return element;
  };
  const shown = value => value ?? "—";
  const sections = [];
  // Abilities in the order printed on every sheet, whatever order they arrive in.
  const ABILITIES = ["Strength", "Dexterity", "Constitution", "Intelligence", "Wisdom", "Charisma"];
  const place = label => (ABILITIES.indexOf(label) + 1) || ABILITIES.length + 1;
  const signed = value => Number.isInteger(value) ? (value < 0 ? "−" + -value : "+" + value) : shown(value);
  function facts(title, values, kind = "") {
    if (!values || !Object.keys(values).length) return;
    const list = node("dl", null, kind && "dm-facts-" + kind);
    const entries = Object.entries(values);
    if (kind === "scores" || kind === "saves") entries.sort(([a], [b]) => place(a) - place(b));
    for (const [label, value] of entries) {
      const item = node("div");
      item.append(node("dt", label), node("dd", kind === "saves" || kind === "skills" ? signed(value) : shown(value)));
      if (kind === "scores" && Number.isInteger(value)) item.append(node("span", signed(Math.floor((value - 10) / 2)), "dm-fact-modifier"));
      list.append(item);
    }
    const section = node("section");
    section.append(node("h3", title), list);
    sections.push(section);
  }
  if (withVitals && vitals) facts("Vitals", {
    HP: vitals ? shown(vitals.current_hp) + " / " + shown(vitals.max_hp) : "—", "Temp HP": vitals.temporary_hp, AC: vitals.effective_ac,
    Initiative: vitals.initiative, Conditions: (vitals.conditions || []).join(", ") || "None",
    Concentration: vitals.concentration ?? "None",
    ...(dmDeathSaves(vitals) ? {"Death saves": dmDeathSaves(vitals)} : {}),
  });
  if (!details) return sections;
  facts("Ability scores", details.ability_scores, "scores");
  facts("Saving throws", details.saves, "saves");
  facts("Skills", details.skills, "skills");
  facts("Resources remaining", details.resources);
  // R133: spells the player hasn't prepared stay in a closed list of their own.
  const spells = details.spells || [], ready = spells.filter(spell => spell.prepared !== false);
  for (const [title, entries, fold] of [["Attacks", details.attacks, folded], ["Spells", ready, folded],
    ["Spells not prepared", spells.filter(spell => spell.prepared === false), true],
    ["Features", details.features, folded], ["Inventory", details.inventory, folded]]) {
    if (!entries?.length) continue;
    const section = node(fold ? "details" : "section");
    if (fold) {
      section.className = "dm-fold";
      section.append(node("summary", title + " (" + entries.length + ")"));
    } else section.append(node("h3", title));
    for (const {name, rules} of entries) {
      const rule = node("article");
      rule.append(node("h4", name));
      if (rules) rule.append(node("p", rules, "dm-sheet-rule"));
      section.append(rule);
    }
    sections.push(section);
  }
  return sections;
}

// Owlbear Rodeo link (stage O1): show the pairing code and whether an extension is connected.
;(() => {
  const panel = document.getElementById("dm-owlbear");
  const url = document.body.dataset.partyUrl;
  if (!panel || !url) return;
  const code = document.getElementById("dm-owlbear-code");
  const state = document.getElementById("dm-owlbear-state");
  const port = document.getElementById("dm-owlbear-port");
  const unpair = document.getElementById("dm-owlbear-disconnect");
  const help = panel.querySelector(".dm-owlbear-hand .dm-owlbear-help");
  // Open map is at the top of the dashboard, and in the Maps window too. `opener` is the one that
  // was pressed: it holds the Owlbear tab, so the other steps aside.
  const map = document.getElementById("dm-map"), top = document.querySelector("#dm-map-top iframe");
  const maps = [map, top], shown = document.getElementById("dm-map-show");
  const notes = [document.getElementById("dm-owlbear-note"), document.getElementById("dm-map-note")];
  let opener = null;
  const helpMarkup = help.innerHTML;
  async function call(action, body) {
    const response = await fetch(url + "/" + action, {method:"POST", cache:"no-store", referrerPolicy:"no-referrer",
      ...(body ? {headers:{"content-type":"application/json"}, body:JSON.stringify(body)} : {})});
    if (!response.ok) throw new Error(await response.text());
    return response.json();
  }
  // R98: HP on tokens lives in Settings; the helper passes it to the extension. Sent again
  // whenever the helper's copy differs, such as after a helper restart.
  // R113: the projector moments ride along with the markers.
  const markers = () => ({bloodied: dmSettings.get("tokenBloodied"), hp_bars: dmSettings.get("tokenHpBars"),
    kill_moments: dmSettings.get("tokenKills"), victory: dmSettings.get("tokenVictory"), dying_pulse: dmSettings.get("tokenDying"), lights: dmSettings.get("tokenLights"),
    enemy_ac: dmSettings.get("showEnemyAc")});
  async function syncMarkers(link) {
    const want = markers();
    if (link.markers && Object.keys(want).every(key => link.markers[key] === want[key])) return;
    try { await call("owlbear_markers", want); } catch {}
  }
  document.addEventListener("dm-settings-change", () => { if (!stopped) call("owlbear_markers", markers()).catch(() => {}); });
  // R251: the map button is a page the helper serves, because only such a page may talk to both
  // Owlbear and the helper. It opens the map, links it, and says here how that goes.
  const extensionAddress = "https://gtarne2.github.io/roundtable-5e-tracker/manifest.json";
  let opening = "", known = null, projected = -Infinity;
  function paint() {
    const style = getComputedStyle(document.documentElement);
    const look = new URLSearchParams({fg: style.getPropertyValue("--text").trim(), gold: style.getPropertyValue("--gold").trim()});
    const address = known + "#" + look;
    if (known) for (const frame of maps) if (frame.getAttribute("src") !== address) frame.src = address;
  }
  new MutationObserver(paint).observe(document.documentElement, {attributes: true, attributeFilter: ["data-palette"]});
  function say(text, offerExtension) {
    for (const note of notes) {
      note.hidden = !text;
      if (note.firstElementChild.textContent !== text) note.firstElementChild.textContent = text;
      note.querySelector("button").hidden = !offerExtension;
    }
  }
  function explain(link, linked) {
    if (linked) {
      opening = "";
      return say(Date.now() - projected < 45000 ? "Projector is asking to join. Accept it in your Owlbear tab. That's only needed the first time." : "");
    }
    if (opening === "blocked") return say("The browser blocked the map. Allow pop-ups for this page, then press Open map again.");
    if (opening === "apart") return say("Owlbear was kept apart from Roundtable, so the map didn't link itself. Close that tab and press Open map again, or use Link by hand in Maps.");
    if (opening === "closed") return say("The map isn't linked any more. Press Open map and pick your room again.");
    if (opening === "missing") return say("Is the room open? The first time, also add Roundtable to it: in Owlbear's Extensions, choose Add Extension and paste its address.", true);
    if (opening === "opening") return say("In Owlbear, open your profile and pick your room. It links by itself.");
    say("");
  }
  window.addEventListener("message", event => {
    const from = maps.find(frame => frame.contentWindow === event.source);
    if (!from || event.data?.type !== "roundtable-map") return;
    opening = event.data.state;
    opener = ["blocked", "closed", "apart"].includes(opening) ? null : from;
    if (opening === "apart") panel.querySelector(".dm-owlbear-more").open = true;
    refresh();
  });
  for (const button of notes.map(note => note.querySelector("button"))) button.onclick = async () => {
    try { await navigator.clipboard.writeText(extensionAddress); button.textContent = "Copied"; }
    catch { button.textContent = extensionAddress; }
  };
  shown.onclick = () => { if (!frontOwlbear()) say("The map is in your Owlbear tab."); };
  // R252: the players' view for a projector, in a browser window that never signs in as the DM.
  const projector = document.getElementById("dm-map-window");
  projector.onclick = async () => {
    projector.disabled = true;
    try {
      const {open} = await call("owlbear_window");
      if (open === "already") state.textContent = "The projector window is already open";
      else { projected = Date.now(); refresh(); }
    } catch (error) { say(error.message); }
    setTimeout(() => { projector.disabled = false; }, 3000);
  };
  const form = document.getElementById("dm-map-link");
  const address = document.getElementById("dm-map-address");
  const wrong = form.querySelector("[role=alert]");
  async function keep() {
    try {
      const link = await call("owlbear_link", {link: address.value});
      address.value = "";
      wrong.hidden = true;
      show(link);
    } catch (error) { wrong.textContent = error.message; wrong.hidden = false; }
  }
  form.onsubmit = event => { event.preventDefault(); keep(); };
  // A pasted link needs no Save.
  address.onpaste = () => setTimeout(keep);
  function show(link) {
    panel.hidden = false;
    known = link.map;
    paint();
    code.textContent = link.code;
    const linked = link.sessions > 0 && link.last_seen != null && link.last_seen < 15;
    // Paired but silent is worth showing in the middle of a fight, so it isn't put away (R243).
    state.dataset.linked = linked ? "true" : link.sessions > 0 ? "lost" : "false";
    state.textContent = linked ? "Linked" : link.sessions > 0 ? "Not open" : "Not linked";
    top.hidden = linked || opener === map;
    map.hidden = linked || opener === top;
    shown.hidden = !map.hidden;
    projector.hidden = !link.map_room;
    // Owlbear doesn't tell extensions the room's address. The helper sees the DM copy it, once per
    // room, and the box is there for a computer that doesn't let it.
    form.hidden = !linked || Boolean(link.map_room);
    explain(link, linked);
    // A pairing is remembered on this PC (R93), so a code is only needed the first time.
    if (link.sessions > 0) help.textContent = "Owlbear stays paired on this computer. If Open map can't link it, open the Roundtable extension in Owlbear and click Open bridge window. The code is only for pairing another browser.";
    else if (help.innerHTML !== helpMarkup) help.innerHTML = helpMarkup;
    unpair.hidden = link.sessions === 0;
    port.hidden = link.port === 47831;
    port.textContent = "Port 47831 was busy, so the bridge uses port " + link.port + ". Enter it under Different port in the extension.";
  }
  let stopped = false;
  async function refresh() {
    if (stopped) return;
    try {
      const link = await call("owlbear");
      show(link);
      await syncMarkers(link);
    }
    catch (error) {
      // Player rooms and older helpers have no Owlbear link: keep the panel hidden.
      if (/DM rooms|unavailable/i.test(error.message)) stopped = true;
      else if (!(error instanceof TypeError)) return;
      panel.hidden = true; // A helper that is gone can't open a map either. It comes back with the helper.
    }
  }
  document.getElementById("dm-owlbear-new").addEventListener("click", async () => show(await call("owlbear_code")));
  unpair.addEventListener("click", async () => {
    // A fresh page lets go of the open map first, which would otherwise pair again at once.
    if (known) for (const frame of maps) frame.src = "about:blank";
    opener = null;
    const link = await call("owlbear_disconnect");
    opening = "";
    show(link);
  });
  refresh();
  setInterval(refresh, 3000);
  // Back from Owlbear's tab, where the browser slowed this page down.
  addEventListener("focus", refresh);
})();

// R153: the table screen, a page the helper serves for a TV or projector. It opens in its own
// window in this dashboard's colours; pressing the button again brings it up to date.
;(() => {
  const button = document.getElementById("dm-screen-open");
  const url = document.body.dataset.partyUrl;
  if (!button || !url) return;
  const colors = () => {
    const style = getComputedStyle(document.documentElement);
    const palette = new URLSearchParams();
    for (const name of ["base", "surface", "line", "text", "muted", "faint", "gold", "teal", "red", "violet"]) {
      const value = style.getPropertyValue("--" + name).trim();
      if (value) palette.set(name, value);
    }
    return palette.toString();
  };
  // R158: a smart TV gets the same colours with its data, again whenever the DM picks others.
  const paint = () => fetch(url + "/tv_colors", {method:"POST", cache:"no-store", referrerPolicy:"no-referrer", body: JSON.stringify(colors())}).catch(() => {});
  paint();
  new MutationObserver(paint).observe(document.documentElement, {attributes: true, attributeFilter: ["data-palette"]});
  button.addEventListener("click", async () => {
    try {
      const response = await fetch(url + "/screen", {method:"POST", cache:"no-store", referrerPolicy:"no-referrer"});
      if (!response.ok) throw new Error(await response.text());
      const screen = (await response.json()).url;
      window.open(screen + "#" + colors(), "roundtable-table-screen", "popup,width=1280,height=720")?.focus();
    } catch (error) {
      button.title = error.message;
    }
  });
})();

// Phones and tablets (R152): the switch, address, code and QR code for the phone page. The
// party panel opens it from the Room menu and passes its own request function.
;(() => {
  const el = id => document.getElementById(id);
  const dialog = el("dm-phones");
  if (!dialog) return;
  let request, on = false;
  function show(state) {
    on = Boolean(state.on);
    el("dm-phones-on").hidden = !on;
    el("dm-phones-note").hidden = on;
    const toggle = el("dm-phones-toggle");
    toggle.textContent = on ? "Turn off" : "Turn on";
    toggle.className = on ? "dm-danger-quiet" : "dm-primary";
    if (!on) return;
    el("dm-phones-address").textContent = state.address;
    el("dm-phones-named").hidden = !state.name;
    el("dm-phones-name").textContent = state.name || "";
    el("dm-phones-code").textContent = state.code;
    el("dm-phones-closed").hidden = state.invites_open;
    const svg = el("dm-phones-qr");
    svg.replaceChildren();
    svg.parentElement.hidden = !state.qr;
    if (!state.qr) return;
    svg.setAttribute("viewBox", "0 0 " + state.qr.size + " " + state.qr.size);
    const draw = (tag, attributes) => {
      const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
      for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
      svg.append(node);
    };
    draw("rect", {width: state.qr.size, height: state.qr.size, fill: "#fff"});
    draw("path", {d: state.qr.path, fill: "#000"});
  }
  async function ask(action) {
    el("dm-phones-toggle").disabled = true;
    el("dm-phones-error").textContent = "";
    try { show(await request(action)); }
    catch (error) { el("dm-phones-error").textContent = error.message; }
    finally { el("dm-phones-toggle").disabled = false; }
  }
  el("dm-phones-toggle").onclick = () => ask(on ? "phones_off" : "phones_on");
  el("dm-phones-close").onclick = () => dialog.close();
  window.openPhones = send => {
    request = send;
    dialog.showModal();
    ask("phones");
  };
})();

// The table screen on a smart TV (R158): the switch, the address to type and whether a TV has it
// open. Like the phone page, the party panel opens it from the Room menu.
;(() => {
  const el = id => document.getElementById(id);
  const dialog = el("dm-tv");
  if (!dialog) return;
  let request, on = false, timer = null, latest = 0, waiting = 0;
  function show(state) {
    on = Boolean(state.on);
    el("dm-tv-on").hidden = !on;
    el("dm-tv-note").hidden = on;
    const toggle = el("dm-tv-toggle");
    toggle.textContent = on ? "Turn off" : "Turn on";
    toggle.className = on ? "dm-danger-quiet" : "dm-primary";
    if (!on) { waiting = 0; return; }
    el("dm-tv-address").textContent = state.address;
    const status = state.watching ? "The TV is showing the table screen." : "Waiting for the TV to open it.";
    if (el("dm-tv-status").textContent !== status) el("dm-tv-status").textContent = status;
    waiting = state.watching ? 0 : waiting || Date.now();
    el("dm-tv-help").hidden = !waiting || Date.now() - waiting < 30000 || state.vpn;
    el("dm-tv-vpn").hidden = !state.vpn;
  }
  async function ask(action) {
    clearTimeout(timer);
    const mine = ++latest;
    el("dm-tv-toggle").disabled = action !== "tv";
    let state, problem = "";
    try { state = await request(action); }
    catch (error) { problem = error.message; }
    // A press overtook this check, so its answer is out of date.
    if (mine !== latest) return;
    if (state) show(state);
    // A failed press keeps its message until the next one.
    if (problem || action !== "tv") el("dm-tv-error").textContent = problem;
    el("dm-tv-toggle").disabled = false;
    if (dialog.open) timer = setTimeout(() => ask("tv"), 2000);
  }
  el("dm-tv-toggle").onclick = () => ask(on ? "tv_off" : "tv_on");
  el("dm-tv-close").onclick = () => dialog.close();
  dialog.addEventListener("close", () => clearTimeout(timer));
  window.openSmartTv = send => {
    request = send;
    waiting = 0;
    el("dm-tv-error").textContent = "";
    dialog.showModal();
    ask("tv");
  };
})();

function setupDmInitiative(request, refresh) {
  const el = id => document.getElementById(id);
  const panel = el("dm-initiative");
  const order = el("dm-order");
  const dialog = el("dm-enemy");
  const form = el("dm-enemy-form");
  const status = el("dm-initiative-status");
  const send = initiativeWriter(request);
  let room, editing, busy = false, signature, damageSignature, currentEnemy, wasRunning = null;
  const selected = () => room?.combat?.rows.find(row => row.id === order.value);
  // R111: a lair's turn on 20. Its creature's row, whether that creature is down (the turn is
  // skipped), and what the DM picked for a round.
  const lairOwner = row => row?.lair?.owner ? room?.combat?.rows.find(r => r.id === row.lair.owner) : null;
  const lairSkipped = row => lairOwner(row)?.enemy?.hp === 0 || isGone(lairOwner(row));
  const lairPick = (row, round) => [...(row?.lair?.used || [])].reverse().find(u => u.round === round)?.action;
  const lairOf = row => row?.enemy ? room?.combat?.rows.find(r => r.lair?.owner === row.id) : null;
  // R155: a guest is a player who isn't using the app. The DM runs their row, which holds the
  // same optional HP, AC and conditions as an enemy's, but it is a player everywhere else.
  const isFoe = row => Boolean(row?.enemy && !row.guest);
  // R222: an enemy that fled or surrendered is out of the fight; an ally fights for the party.
  const isGone = row => row?.stance === "fled" || row?.stance === "surrendered";
  const isHostile = row => isFoe(row) && !row.stance;
  // R265: hidden only until a player can see its token on the map. It takes no turns before that.
  const isUnseen = row => isFoe(row) && Boolean(row.enemy.when_seen);
  // Why it may not show up by itself, or nothing while the map is watching.
  const unseenProblem = row => {
    const sight = room?.owlbear_sight;
    if (!sight) return "The Owlbear map isn't open, so reveal it yourself.";
    if (sight.fog === false) return "This map has no fog or its token isn't on it, so reveal it yourself.";
    return sight.open.includes(row.id) ? "Its token is out in the open. Drag it to its place and it counts from there." : "";
  };
  const STANCES = {fled:"Fled", surrendered:"Surrendered", ally:"On the party's side"};
  // R220: monsters that act together share one turn. The room marks the row that holds it with
  // `group` and the others with `with`.
  const actsNow = row => Boolean(row && room?.combat?.running && (row.id === room.combat.current || row.with === room.combat.current));
  const isPlayer = row => Boolean(row?.damage_recipient || row?.guest);
  const guestState = row => !row?.guest || row.enemy.hp !== 0 ? "" : /(^|[,;\n])\s*dead\s*($|[,;\n])/i.test(row.enemy.conditions) ? "Dead"
    : /(^|[,;\n])\s*stable\s*($|[,;\n])/i.test(row.enemy.conditions) ? "Stable" : "Dying";
  const skipsTurn = row => isGone(row) || guestState(row) === "Dead" || isFoe(row) && row.enemy.hp === 0 && !turnReminders.mayRegenerate(row.enemy);
  // A guest without HP here keeps their own, so the DM has to say the number.
  const tellGuests = taken => {
    const owed = new Map();
    for (const {row, amount} of taken) {
      const guest = room?.combat?.rows.find(r => r.id === row && r.guest && r.enemy.hp == null);
      if (guest && amount > 0) owed.set(guest.name, (owed.get(guest.name) || 0) + amount);
    }
    if (owed.size) status.textContent = [...owed].map(([name, amount]) => "Tell " + name + ": " + amount + " damage.").join(" ");
  };
  const benched = () => room?.combat?.guests || [];
  // Enemies go by the name players know them by; the room sends it as the row's name (R168). The monster type follows in small text when
  // the alias doesn't already say it.
  const shownName = row => row.name;
  const typeName = row => {
    const enemy = row.enemy;
    if (!enemy) return "";
    const type = enemy.template?.monster?.name || String(enemy.name || "").replace(/\s+\d{1,3}$/, "");
    return type && !shownName(row).toLowerCase().startsWith(type.toLowerCase()) ? type : "";
  };
  const make = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (className) node.className = className;
    return node;
  };
  const icon = name => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "icon");
    svg.setAttribute("aria-hidden", "true");
    const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
    use.setAttribute("href", "#gi-" + name);
    svg.append(use);
    return svg;
  };
  // R97: our own icons (icons/*.svg) are CSS-mask spans; "icon" keeps the sprite icons' sizing and colours.
  const ownIcon = name => {
    const mark = document.createElement("span");
    mark.className = "icon ri";
    mark.dataset.icon = name;
    mark.setAttribute("aria-hidden", "true");
    return mark;
  };
  // R97: our own stroke icons (icons/*.svg, drawn by CSS masks) for the 5e conditions.
  const CONDITION_ICONS = new Set(["blinded","charmed","deafened","exhaustion","frightened","grappled","hexed","incapacitated","invisible","paralyzed","petrified","poisoned","prone","restrained","stunned","unconscious","concentrating"]);
  const conditionIcon = name => {
    let key = String(name || "").trim().toLowerCase().split(/[\s(·]/)[0];
    if (key === "hex") key = "hexed";
    if (key === "concentrating") key = "concentration";
    else if (key === "death-save") key = "death-save";
    else if (!CONDITION_ICONS.has(key)) return null;
    const mark = make("span", null, "ri");
    mark.dataset.icon = key;
    mark.setAttribute("aria-hidden", "true");
    return mark;
  };
  function meter(current, max) {
    const track = make("span", null, "dm-hp-meter");
    const fill = make("span", null, "dm-hp-fill");
    const ratio = max > 0 && current != null ? Math.max(0, Math.min(1, current / max)) : 0;
    fill.style.width = (ratio * 100).toFixed(1) + "%";
    track.dataset.band = current == null || !max ? "unknown" : current === 0 ? "down" : ratio <= .25 ? "low" : ratio <= .5 ? "hurt" : "healthy";
    track.append(fill);
    return track;
  }
  // Pointer shortcut for the turn order. The labelled select stays the keyboard and assistive control.
  const turns = el("dm-turns");
  turns.addEventListener("click", event => {
    // R105: a tick is not a pick.
    if (event.target.closest(".dm-turn-tick")) return;
    const item = event.target.closest("[data-row]");
    // R133: the HP figure opens a small damage box and leaves the selection alone.
    if (item && event.target.closest("button.dm-turn-hp")) {
      if (rowHp.dataset.row === item.dataset.row) closeRowHp(); else openRowHp(item.dataset.row);
      return;
    }
    if (!item || order.value === item.dataset.row) return;
    order.value = item.dataset.row;
    order.dispatchEvent(new Event("change"));
  });
  // R254: before a fight has enemies, the prepared ones wait here with one button each.
  function renderReady(board) {
    const fights = (board?.save_details || []).filter(saved => saved.kind === "prepared");
    const wanted = !board?.running && !board?.rolling && !(board?.rows || []).some(row => row.enemy && !row.guest);
    el("dm-ready").hidden = !wanted || !fights.length;
    if (el("dm-ready").hidden) return;
    el("dm-ready-list").replaceChildren(...fights.map(saved => {
      const item = make("li"), name = make("span"), load = make("button", "Load", "dm-accent");
      name.append(make("strong", saved.name), make("small", savedEnemies(saved), "dm-muted"));
      load.setAttribute("aria-label", "Load " + saved.name);
      load.disabled = busy;
      load.onclick = () => loadSaved(saved);
      item.append(name, load);
      return item;
    }));
  }
  let turnsKey;
  function renderTurns() {
    const board = room?.combat;
    const rows = board?.rows || [];
    const key = JSON.stringify([rows, board?.save_details, board?.guests, board?.running, board?.rolling, board?.current, board?.next, order.value,
      room?.members?.map(m => [m.member_id, m.name, m.online, m.inspection?.vitals?.current_hp, m.inspection?.vitals?.max_hp, m.inspection?.vitals?.initiative_bonus, m.inspection?.vitals?.death_saves, m.portrait_tag, m.look?.class]), busy, [...ticked]]);
    if (key === turnsKey) return;
    turnsKey = key;
    renderWaiting(rows);
    // R102: say whose turn Next Turn moves to, defeated enemies skipped.
    const upcoming = board?.running && rows.find(row => row.id === board.next);
    const nextButton = document.querySelector('#dm-initiative [data-edit="next"]');
    if (nextButton) nextButton.title = board?.rolling ? "Start the round (N)" : upcoming ? "Next Turn: " + (upcoming.group?.name || shownName(upcoming)) + " (N)" : "Next Turn (N)";
    el("dm-turns-empty").hidden = rows.length > 0 || waitingCount > 0;
    renderReady(board);
    // A Custom enemy has no rules edition.
    const edition = enemy => enemy?.template?.pack.edition !== "Custom" ? enemy?.template?.pack.edition : undefined;
    const mixedEditions = new Set(rows.map(row => edition(row.enemy)).filter(Boolean)).size > 1;
    turns.replaceChildren(...rows.map(row => {
      const item = make("li", null, "dm-turn");
      item.dataset.row = row.id;
      const enemy = row.enemy;
      item.dataset.kind = row.guest ? "player" : row.stance === "ally" ? "companion" : enemy ? "enemy" : row.lair ? "lair" : row.damage_recipient ? "player" : "companion";
      // The gold row is the current turn and the next one follows it, so neither is spelled out.
      if (!board.rolling && actsNow(row)) {
        item.dataset.current = "true";
        item.setAttribute("aria-current", "true");
      }
      // R102: an enemy at 0 HP keeps its row but Next Turn skips it.
      const rising = turnReminders.mayRegenerate(enemy);
      const defeated = enemy ? skipsTurn(row) : Boolean(row.lair && lairSkipped(row));
      if (defeated) item.dataset.defeated = "true";
      if (board.running && board.next !== board.current && (row.id === board.next || row.with === board.next)) item.dataset.next = "true";
      if (row.id === order.value) item.dataset.selected = "true";
      const score = make("span", row.score == null ? "—" : String(row.score), "dm-turn-score");
      const body = make("span", null, "dm-turn-body");
      const title = make("span", null, "dm-turn-name");
      // R110: players show their portrait (or initial) before the name.
      if (!enemy && row.damage_recipient) {
        const member = room.members?.find(m => m.member_id === row.damage_recipient);
        if (member) title.append(partyAvatar.make(member.look, member.name));
      }
      if (row.guest) title.append(partyAvatar.make(enemy.guest, enemy.name));
      title.append(make("span", shownName(row)));
      if (typeName(row)) title.append(make("small", typeName(row), "dm-turn-type"));
      // Only hidden enemies are marked: a revealed one is the ordinary case.
      if (enemy && !enemy.revealed) title.append(icon("invisible"));
      body.append(title);
      const sub = [];
      // A defeated enemy is struck through and dimmed, which says it.
      if (defeated && row.lair) sub.push("Its creature is down · turn skipped");
      if (row.lair) {
        const pick = board.running && lairPick(row, board.round);
        sub.push(pick ? "This round: " + pick : "Lair action on 20, after ties");
      }
      if (row.damage_recipient && room.members?.find(m => m.member_id === row.damage_recipient)?.online === false) sub.push("Offline");
      if (row.stance) sub.push(STANCES[row.stance]);
      // In a group's shared turn, who is still to act.
      if (actsNow(row) && (row.with || row.group) && !defeated && row.actions && !row.actions.action) sub.push("Acted");
      if (rising) sub.push("Regenerates on its turn");
      if (enemy && !enemy.revealed && !defeated) sub.push(isUnseen(row) ? "Shows when seen" : "Hidden");
      // The edition is only worth reading when the table mixes them.
      if (mixedEditions && !defeated && edition(enemy)) sub.push(edition(enemy));
      if (row.shared?.length) sub.push("with " + row.shared.join(", "));
      // Legendary actions come at the end of someone else's turn, when another card may be open.
      const {legendary_left, legendary_max} = enemy && row.actions || {};
      if (board.running && !actsNow(row) && !defeated && legendary_left) sub.push("Legendary " + legendary_left + " / " + legendary_max);
      if (enemy?.conditions) sub.push(...shownConditions(row));
      for (const timer of enemy?.timers || []) sub.push(timer.remaining > 1 ? timer.name + " (" + timer.remaining + ")" : timer.remaining ? timer.name : timer.name + " ended");
      body.append(make("span", sub.join(" · "), "dm-turn-sub"));
      // A guest whose HP isn't kept here has no figure at all.
      let hp = enemy && !(row.guest && enemy.hp == null) ? {current:enemy.hp, max:enemy.max_hp} : null;
      if (guestState(row)) body.append(make("span", guestState(row), "dm-turn-dying"));
      if (!enemy && row.damage_recipient) {
        const vitals = room.members?.find(m => m.member_id === row.damage_recipient)?.inspection?.vitals;
        if (vitals) hp = {current:vitals.current_hp, max:vitals.max_hp};
        const dying = dmDeathSaves(vitals);
        if (dying) body.append(make("span", dying, "dm-turn-dying"));
      }
      item.append(score, body);
      if (hp) {
        const side = make(enemy && enemy.hp == null ? "span" : "button", null, "dm-turn-hp");
        if (side.localName === "button") Object.assign(side, {type:"button", tabIndex:-1, title:"Damage or heal " + shownName(row)});
        side.append(make("span", (hp.current ?? "—") + " / " + (hp.max ?? "—")), meter(hp.current, hp.max));
        item.append(side);
      }
      if (tickable(row)) item.append(tickBox(row));
      if (ticked.has(row.id)) item.dataset.ticked = "true";
      return item;
    }));
    renderTicked();
    placeRowHp();
  }
  // R133: damage or healing from the turn list. The box floats by the row's HP figure, outside
  // the list, so a refresh of the list never takes the cursor out of it. Like the ticks it is a
  // pointer shortcut; D and the selected creature's card do the same from the keyboard.
  const rowHp = el("dm-row-hp");
  function closeRowHp() {
    rowHp.hidden = true;
    delete rowHp.dataset.row;
    rowHp.replaceChildren();
    for (const open of turns.querySelectorAll("button.dm-turn-hp[data-open]")) delete open.dataset.open;
  }
  function openRowHp(id) {
    const row = room?.combat?.rows.find(r => r.id === id);
    closeRowHp();
    if (!row) return;
    const options = {draft:hpDraft(), compact:true, done:closeRowHp};
    rowHp.dataset.row = id;
    rowHp.append(row.enemy ? quickHp(row, options) : playerHp(row, options));
    rowHp.hidden = false;
    placeRowHp();
    rowHp.querySelector("input").focus({preventScroll:true});
  }
  function placeRowHp() {
    if (rowHp.hidden) return;
    const figure = turns.querySelector(`[data-row="${CSS.escape(rowHp.dataset.row)}"] button.dm-turn-hp`);
    if (!figure) return closeRowHp();
    figure.dataset.open = "true";
    const box = figure.getBoundingClientRect(), frame = rowHp.offsetParent.getBoundingClientRect();
    rowHp.style.top = (box.bottom - frame.top) / textSize.factor + 5 + "px";
    rowHp.style.right = Math.max(0, frame.right - box.right) + "px";
  }
  rowHp.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    closeRowHp();
  });
  document.addEventListener("pointerdown", event => {
    if (!rowHp.hidden && !event.target.closest?.("#dm-row-hp, button.dm-turn-hp")) closeRowHp();
  });
  window.addEventListener("resize", placeRowHp);
  // R105: tick several creatures, then give them one damage roll ("Damage several"). The
  // ticks are a pointer shortcut; the form lists the same creatures for the keyboard.
  const ticked = new Set();
  // R165: the ticks that came from a box dragged around tokens in Owlbear.
  const boxTicked = new Set();
  let boxSeq = null;
  function followBox() {
    const boxed = room?.owlbear_boxed;
    if (!boxed || boxed.seq === boxSeq) return;
    // A box from before this page opened is old news.
    const first = boxSeq === null;
    boxSeq = boxed.seq;
    if (first) return;
    // A new box replaces the last one and leaves the DM's own ticks alone.
    for (const id of boxTicked) ticked.delete(id);
    boxTicked.clear();
    for (const id of boxed.rows) if (!ticked.has(id)) { ticked.add(id); boxTicked.add(id); }
    turnsKey = null;
  }
  const tickable = row => Boolean(row.enemy || row.damage_recipient);
  function tickBox(row) {
    const label = make("label", null, "dm-turn-tick");
    label.title = "Tick to damage several at once";
    const box = Object.assign(document.createElement("input"), {type:"checkbox", checked:ticked.has(row.id), tabIndex:-1});
    box.onchange = () => {
      if (box.checked) ticked.add(row.id); else ticked.delete(row.id);
      boxTicked.delete(row.id);
      turnsKey = null;
      renderTurns();
    };
    label.append(box);
    return label;
  }
  function renderTicked() {
    const rows = room?.combat?.rows || [];
    for (const id of [...ticked]) if (!rows.some(row => row.id === id && tickable(row))) ticked.delete(id);
    el("dm-ticked").hidden = !ticked.size;
    el("dm-ticked-count").textContent = ticked.size + " ticked";
    el("dm-ticked-apply").disabled = busy;
  }
  // R243: during a fight the three ways to add someone wait behind one button.
  const addMenu = el("dm-add"), addOpen = el("dm-add-open");
  const showAdd = open => { addMenu.toggleAttribute("data-open", open); addOpen.setAttribute("aria-expanded", String(open)); };
  addOpen.onclick = () => showAdd(!addMenu.hasAttribute("data-open"));
  document.addEventListener("click", event => { if (!addOpen.contains(event.target)) showAdd(false); });
  document.addEventListener("keydown", event => { if (event.key === "Escape" && addMenu.hasAttribute("data-open")) { showAdd(false); addOpen.focus(); } });
  el("dm-ticked-clear").onclick = () => { ticked.clear(); turnsKey = null; renderTurns(); };
  const groupDialog = el("dm-group"), groupForm = el("dm-group-form");
  groupForm.elements.type.append(new Option("Any type", ""), ...monsterAssist.DAMAGE_TYPES.map(t => new Option(t.charAt(0).toUpperCase() + t.slice(1), t)));
  // R112: a second damage type, such as Ice Storm's cold beside its bludgeoning.
  groupForm.elements.extraType.append(new Option("None", ""), ...monsterAssist.DAMAGE_TYPES.map(t => new Option(t.charAt(0).toUpperCase() + t.slice(1), t)));
  const groupStatus = groupForm.querySelector("[role=status]");
  function groupSaveFields() {
    for (const field of groupForm.querySelectorAll(".dm-group-save")) field.hidden = !groupForm.elements.ability.value;
    groupForm.elements.dc.required = Boolean(groupForm.elements.ability.value);
  }
  groupForm.elements.ability.onchange = groupSaveFields;
  // Only weapon damage types have "from nonmagical attacks" defenses.
  const groupMagicField = () => {
    const physical = [groupForm.elements.type.value, groupForm.elements.extraType.value].some(t => ["bludgeoning","piercing","slashing"].includes(t));
    groupForm.querySelector(".dm-group-magic").hidden = !physical;
    if (!physical) groupForm.elements.nonmagical.checked = false;
  };
  groupForm.elements.type.onchange = groupForm.elements.extraType.onchange = groupMagicField;
  function groupTargets() {
    const rows = room.combat.rows.filter(tickable);
    el("dm-group-list").replaceChildren(...rows.map(row => {
      const label = make("label");
      const box = Object.assign(document.createElement("input"), {type:"checkbox", name:"target", value:row.id, checked:ticked.has(row.id)});
      const hp = row.enemy ? row.enemy.hp : null;
      label.append(box, make("span", shownName(row)));
      if (isFoe(row) && hp === 0) label.append(make("small", "down"));
      else if (row.stance) label.append(make("small", STANCES[row.stance].toLowerCase()));
      else if (isPlayer(row)) label.append(make("small", "player"));
      return label;
    }));
  }
  el("dm-group-enemies").onclick = () => {
    for (const box of groupForm.querySelectorAll("[name=target]")) {
      const row = room.combat.rows.find(r => r.id === box.value);
      box.checked = isHostile(row) && row.enemy.hp !== 0;
    }
  };
  el("dm-group-players").onclick = () => {
    for (const box of groupForm.querySelectorAll("[name=target]")) {
      const row = room.combat.rows.find(r => r.id === box.value);
      box.checked = Boolean(row && !isFoe(row));
    }
  };
  el("dm-group-none").onclick = () => { for (const box of groupForm.querySelectorAll("[name=target]")) box.checked = false; };
  // The creature's own save effects (breath weapons, save spells) fill the details in, so the
  // DM only ticks who's in it. "Type it in" opens the details for anything else.
  let groupPresets = [];
  const SAVE_NAMES = {strength:"Strength", dexterity:"Dexterity", constitution:"Constitution", intelligence:"Intelligence", wisdom:"Wisdom", charisma:"Charisma"};
  // Without "Roll for me" the table rolls the dice, so each dice amount gets a box for the total.
  function groupRolled() {
    const f = groupForm.elements;
    for (const [source, box] of [[f.amount, f.rolled], [f.extraAmount, f.extraRolled]]) {
      const dice = source.value.trim();
      const ask = !dmSettings.get("assistDefault") && !/^\d+$/.test(dice) && Boolean(monsterAssist.damageTerms([{dice}]));
      if (!ask || box.placeholder !== dice) box.value = "";
      box.placeholder = dice;
      box.required = ask;
      box.closest("label").hidden = !ask;
    }
  }
  function groupSummary() {
    groupRolled();
    const f = groupForm.elements;
    const amount = f.amount.value.trim();
    const extra = f.extraAmount.value.trim() && f.extraType.value ? " + " + f.extraAmount.value.trim() + " " + f.extraType.value : "";
    el("dm-group-summary").textContent = !f.use.value || !amount ? "" : [amount + (f.type.value ? " " + f.type.value : "") + extra + " damage",
      f.ability.value ? SAVE_NAMES[f.ability.value] + " save DC " + (f.dc.value || "?") + ", " + (f.success.value === "half" ? "half on a success" : "nothing on a success") : "no save"].join(" · ");
  }
  function groupUses() {
    const f = groupForm.elements;
    const row = room.combat.rows.find(r => r.id === f.by.value);
    groupPresets = monsterAssist.savePresets(row?.enemy?.template);
    f.use.replaceChildren(...groupPresets.map((preset, i) => new Option(preset.label + " (" + preset.dice + " " + preset.type
      + (preset.extra ? " + " + preset.extra.dice + " " + preset.extra.type : "") + ")", String(i))), new Option("Type it in…", ""));
    f.use.value = groupPresets.length ? "0" : "";
    f.use.closest("label").hidden = !groupPresets.length;
    groupUse();
  }
  function groupUse() {
    const f = groupForm.elements;
    const preset = groupPresets[Number(f.use.value)];
    if (f.use.value !== "" && preset) {
      f.label.value = preset.label;
      f.amount.value = preset.dice;
      f.type.value = preset.type;
      f.extraAmount.value = preset.extra?.dice || "";
      f.extraType.value = preset.extra?.type || "";
      f.ability.value = preset.save.ability;
      f.dc.value = preset.save.dc;
      f.success.value = preset.save.on_success;
      f.nonmagical.checked = false;
    } else {
      for (const name of ["label", "amount", "dc", "extraAmount"]) f[name].value = "";
      f.type.value = f.ability.value = f.extraType.value = "";
    }
    el("dm-group-details").open = f.use.value === "";
    el("dm-group-second").open = Boolean(f.extraAmount.value);
    groupSaveFields();
    groupMagicField();
    groupSummary();
  }
  groupForm.elements.by.onchange = groupUses;
  groupForm.elements.use.onchange = groupUse;
  groupForm.addEventListener("input", event => { if (event.target.closest(".dm-group-fields")) groupSummary(); });
  // `caster`, `spell` and `cost` come from a Spellcasting action's spell buttons.
  let casting = null;
  function openGroup(caster, spell, cost, typed) {
    if (!room?.combat || groupDialog.open) return;
    casting = caster ? {caster, cost} : null;
    groupTargets();
    const board = room.combat;
    const by = groupForm.elements.by;
    by.replaceChildren(new Option("Nobody in particular", ""), ...board.rows.map(row => new Option(shownName(row) + (actsNow(row) ? " (this turn)" : ""), row.id)));
    // Usually the creature whose turn it is; before the fight, the selected enemy.
    const picked = selected();
    by.value = caster || (board.running && board.current ? board.current : picked?.enemy ? picked.id : "");
    groupStatus.textContent = "";
    groupUses();
    const chosen = groupPresets.findIndex(preset => preset.label === spell);
    if (chosen >= 0) {
      groupForm.elements.use.value = String(chosen);
      groupUse();
    } else if (typed) {
      // R151: a turn reminder's own damage, such as a balor's Fire Aura.
      const f = groupForm.elements;
      f.use.value = "";
      groupUse();
      f.label.value = spell;
      f.amount.value = typed.dice;
      f.type.value = typed.type;
      f.ability.value = typed.save?.ability || "";
      f.dc.value = typed.save?.dc ?? "";
      f.success.value = "none";
      groupSaveFields();
      groupMagicField();
      groupRolled();
    }
    if (typed?.target) for (const box of groupForm.querySelectorAll("[name=target]")) box.checked = box.value === typed.target;
    groupDialog.showModal();
    const rolled = groupForm.elements.rolled;
    groupForm.elements[rolled.required ? "rolled" : groupPresets.length ? "use" : "amount"].focus();
  }
  el("dm-group-open").onclick = () => openGroup();
  el("dm-ticked-damage").onclick = () => openGroup();
  // R243: a number for every ticked creature, with no save and no type. The window has those.
  el("dm-ticked").onsubmit = async event => {
    event.preventDefault();
    const box = el("dm-ticked-amount"), amount = box.valueAsNumber, board = room?.combat;
    if (!Number.isInteger(amount) || amount < 1) { status.textContent = "Type a whole number first."; box.focus(); return; }
    if (busy || !board || !ticked.size) return;
    const request = {id:crypto.randomUUID(), label:"Damage", amount, targets:board.rows.filter(row => ticked.has(row.id)).map(row => row.id)};
    if (board.running && board.current) request.by = board.current;
    if (!await change({kind:"queue_damage", request})) return;
    box.value = "";
    ticked.clear();
    turnsKey = null;
    renderTurns();
    await dealNow(request);
  };
  // UX rework A: with no save there is nothing to wait for, so it applies at once: resistances
  // and immunities are worked out as Apply would, players get it on their sheets, and
  // companions are left to the table. Applied damage still shows in the log.
  async function dealNow(request, rolled = "") {
    const area = !request.save && room.combat.areas?.find(a => a.id === request.id && !a.results);
    if (!area) return false;
    const results = area.targets.map(id => room.combat.rows.find(r => r.id === id)).filter(Boolean).map(row => {
      const outcome = !row.enemy && !row.damage_recipient ? "table" : "failed";
      return {row: row.id, amount: Math.max(0, Math.min(100000, areaAmount(area, row, outcome))), save: outcome};
    });
    if (!await change({kind: "apply_area", id: area.id, results})) return false;
    areaDamaged(area, results);
    status.textContent = (rolled ? rolled + ". " : "") + request.label + ": "
      + results.filter(r => r.save !== "table").map(r => shownName(room.combat.rows.find(x => x.id === r.row) || {name: "?"}) + " " + r.amount).join(", ") + ".";
    return true;
  }
  // Sending a creature's own ability uses it up, as its Use button would. A spell spends what
  // its Spellcasting block costs, and only on the caster's turn.
  async function spendGroupUse(by, preset) {
    const actor = room.combat.rows.find(r => r.id === by), state = actor?.actions;
    if (!state) return;
    const power = preset && state.rules.find(rule => monsterAssist.useName(rule.name) === preset.label);
    // Marked with Use first, then sent here: it's already counted.
    if (power && state.history.some(entry => entry.input.rule === power.id && entry.round === room.combat.round)) return;
    const cost = power ? power.policy.cost : casting?.caster === by ? casting.cost : null;
    const {action, bonus, reaction, legendary_max, legendary_left, legendary_reset} = state;
    const budget = {kind:"correct_budget", action, bonus, reaction, legendary_max, legendary_left, legendary_reset};
    let spent = false;
    if (["action", "bonus"].includes(cost) && actsNow(room.combat.rows.find(r => r.id === by)) && state[cost]) {
      budget[cost] = false;
      spent = true;
    } else if (power && cost === "legendary" && legendary_left >= power.policy.legendary) {
      budget.legendary_left -= power.policy.legendary;
      spent = true;
    }
    if (spent) await change({kind:"monster_action", id:by, action:budget});
    if (!power) return;
    const {policy, counter} = power;
    if (counter.spent || counter.remaining === 0 || !policy.recharge && policy.uses === null) return;
    await change({kind:"monster_action", id:by, action:{kind:"correct_rule", rule:power.id, policy,
      remaining:policy.uses === null ? null : counter.remaining - 1, ready:!policy.recharge}});
  }
  groupForm.onsubmit = async event => {
    event.preventDefault();
    const f = groupForm.elements;
    const targets = [...groupForm.querySelectorAll("[name=target]:checked")].map(box => box.value);
    if (!targets.length) { groupStatus.textContent = "Tick at least one creature."; return; }
    // A number, or dice rolled here.
    const rolls = [];
    const read = text => {
      if (/^\d+$/.test(text)) return Number(text);
      const terms = monsterAssist.damageTerms([{dice: text}]);
      if (!terms) return null;
      const value = monsterAssist.rollDamage(terms, false).normal;
      rolls.push(text.replace(/\s+/g, "") + " rolled " + value);
      return value;
    };
    const amount = f.rolled.required ? f.rolled.valueAsNumber : read(f.amount.value.trim());
    if (amount === null) { groupStatus.textContent = "Type a number, or dice such as 8d6."; return; }
    const extraTyped = f.extraAmount.value.trim();
    if (extraTyped && (!f.extraType.value || !f.type.value)) { groupStatus.textContent = "Pick both damage types for two-part damage, or clear the second damage."; return; }
    const extraAmount = f.extraRolled.required ? f.extraRolled.valueAsNumber : extraTyped ? read(extraTyped) : null;
    if (extraTyped && extraAmount === null) { groupStatus.textContent = "Type the second damage as a number, or dice such as 4d6."; return; }
    if (amount > 100000 || extraAmount > 100000) { groupStatus.textContent = "That's more damage than the tracker allows."; return; }
    const rolled = rolls.join(", ");
    const label = f.label.value.trim() || "Damage";
    const request = {id: crypto.randomUUID(), label, amount, targets};
    if (f.type.value) request.damage_type = f.type.value;
    if (extraTyped) request.extra = {amount: extraAmount, damage_type: f.extraType.value};
    if (f.ability.value) {
      const dc = f.dc.valueAsNumber;
      if (!Number.isInteger(dc) || dc < 1 || dc > 40) { groupStatus.textContent = "Give the save a DC from 1 to 40."; return; }
      request.save = {ability: f.ability.value, dc, on_success: f.success.value};
    }
    if (f.by.value) request.by = f.by.value;
    if (f.nonmagical.checked) request.nonmagical = true;
    const preset = f.use.value === "" ? null : groupPresets[Number(f.use.value)];
    await refresh();
    if (await change({kind: "queue_damage", request})) {
      await spendGroupUse(request.by, preset);
      casting = null;
      groupDialog.close();
      ticked.clear();
      turnsKey = null;
      renderTurns();
      if (await dealNow(request, rolled)) return;
      // The Area spells box says what is left to do.
      status.textContent = rolled ? rolled + "." : "";
      queueMicrotask(() => el("dm-areas").scrollIntoView({block: "nearest", behavior: "smooth"}));
    } else groupStatus.textContent = status.textContent;
  };
  // Connected players without a row yet. The DM can seat them with the score they rolled at the table.
  let waitingCount = 0;
  const waitingList = el("dm-waiting-list");
  function renderWaiting(rows) {
    const seated = new Set(rows.map(row => row.damage_recipient).filter(Boolean));
    const members = (room?.members || []).filter(m => m.member_id !== room.self_id && !seated.has(m.member_id));
    const guests = benched();
    waitingCount = members.length + guests.length;
    el("dm-waiting").hidden = !waitingCount;
    // Players added automatically who still roll their own initiative (playtest 5).
    const rollOwn = dmSettings.get("autoSeat") && !dmSettings.get("autoRoll");
    el("dm-waiting-title").textContent = rollOwn ? "Waiting for initiative" : "Not in the order yet";
    // Sheets ask once there is something to fight (R243).
    const asked = rows.some(row => isFoe(row) || row.lair);
    el("dm-waiting-hint").textContent = !members.length ? "Type the number they rolled." : rollOwn
      ? (asked ? "Their sheet asks them to roll." : "Their sheet asks them to roll once you add enemies.") + " You can also type their number."
      : "They can roll from their sheet, or type their number.";
    const typed = new Map([...waitingList.querySelectorAll("input[data-seat]")].map(input => [input.dataset.seat, input.value]));
    const focused = document.activeElement?.closest?.("#dm-waiting-list [data-seat]")?.dataset.seat;
    const seatForm = (id, name, seat) => {
      const form = make("form", null, "dm-seat");
      const input = make("input");
      Object.assign(input, {type:"number", required:true, step:1, min:-20, max:99, value:typed.get(id) ?? ""});
      input.dataset.seat = id;
      input.setAttribute("aria-label", "Initiative for " + name);
      input.placeholder = "Init";
      const add = make("button");
      add.type = "submit";
      add.dataset.seat = id;
      add.append(icon("dice-twenty-faces-twenty"), make("span", "Add to order"));
      add.setAttribute("aria-label", "Add " + name + " to the turn order");
      add.disabled = busy;
      form.append(input, add);
      form.onsubmit = event => {
        event.preventDefault();
        change(seat(input.valueAsNumber));
      };
      return form;
    };
    waitingList.replaceChildren(...members.map(member => {
      const item = make("li", null, "dm-waiting-row");
      item.dataset.presence = member.online ? "online" : "offline";
      const who = make("span", null, "dm-waiting-name");
      who.append(make("span", null, "dm-dot"), make("span", member.name));
      const vitals = member.inspection?.vitals;
      const sub = [member.online ? "Online" : "Offline"];
      if (vitals?.initiative_bonus != null) sub.push("Init " + (vitals.initiative_bonus >= 0 ? "+" : "") + vitals.initiative_bonus);
      who.append(make("small", sub.join(" · ")));
      item.append(who, seatForm(member.member_id, member.name, score => ({kind:"seat", member:member.member_id, score})));
      return item;
    }), ...guests.map(({id, enemy}) => {
      const item = make("li", null, "dm-waiting-row dm-waiting-guest");
      const who = make("span", null, "dm-waiting-name");
      const edit = Object.assign(make("button", "Edit", "dm-waiting-edit"), {type:"button", disabled:busy});
      edit.setAttribute("aria-label", "Edit " + enemy.name);
      edit.onclick = () => openGuest(id);
      who.append(partyAvatar.make(enemy.guest, enemy.name), make("span", enemy.name), edit);
      item.append(who, seatForm(id, enemy.name, score => ({kind:"seat_guest", id, score})));
      return item;
    }));
    if (focused) waitingList.querySelector(`input[data-seat="${CSS.escape(focused)}"]`)?.focus({preventScroll:true});
    autoSeat(members);
  }
  // Players are in almost every fight, so connected players join each encounter on their own
  // with a d20 plus their shared initiative bonus. One at a time, once per player and
  // encounter; a player the DM removes stays out of that encounter.
  const DISMISSED = "aurora-dm-dismissed-players-v1";
  const tried = new Set();
  function dismissed() {
    try { return JSON.parse(localStorage.getItem(DISMISSED) || "{}"); } catch { return {}; }
  }
  function dismiss(member) {
    const all = dismissed(), id = room.combat.id;
    all[id] = [...new Set([...(all[id] || []), member])];
    // Keep the last few encounters only.
    const keys = Object.keys(all);
    for (const old of keys.slice(0, Math.max(0, keys.length - 20))) delete all[old];
    try { localStorage.setItem(DISMISSED, JSON.stringify(all)); } catch {}
  }
  // The shared modifier (R95). Older sheets shared only their last roll, which is no bonus.
  const rollFor = member => {
    const bonus = member.inspection?.vitals?.initiative_bonus;
    return monsterAssist.die(20) + (Number.isInteger(bonus) ? bonus : 0);
  };
  // Players in this fight who haven't sent initiative yet: connected, not removed, not seated.
  function unrolled() {
    if (!room?.combat || !dmSettings.get("autoSeat")) return [];
    const seated = new Set(room.combat.rows.map(row => row.damage_recipient).filter(Boolean));
    const out = new Set(dismissed()[room.combat.id] || []);
    return (room.members || []).filter(m => m.member_id !== room.self_id && m.online && !seated.has(m.member_id) && !out.has(m.member_id));
  }
  // Guests who haven't given a number yet. One the DM took out of this encounter stays out.
  function unrolledGuests() {
    const out = new Set(dismissed()[room?.combat?.id] || []);
    return benched().filter(guest => !out.has(guest.id));
  }
  function autoSeat(members) {
    if (busy || !room?.combat || !dmSettings.get("autoSeat") || !dmSettings.get("autoRoll")) return;
    const out = new Set(dismissed()[room.combat.id] || []);
    const next = members.find(m => m.online && !out.has(m.member_id) && !tried.has(room.combat.id + "/" + m.member_id));
    if (!next) return;
    tried.add(room.combat.id + "/" + next.member_id);
    const score = rollFor(next);
    queueMicrotask(async () => {
      if (await change({kind:"seat", member:next.member_id, score}))
        status.textContent = "Added " + next.name + " to the encounter at " + score + ". They can replace it with their own roll.";
    });
  }
  // Start waits for players who roll their own initiative, unless the DM goes ahead.
  const startCheck = el("dm-start-check");
  el("dm-start-wait").onclick = () => { startCheck.hidden = true; };
  // A number typed in a waiting player's box counts even when "Add to order" wasn't pressed.
  const typedInit = id => {
    const input = waitingList.querySelector(`input[data-seat="${CSS.escape(id)}"]`);
    return input?.value && input.checkValidity() ? input.valueAsNumber : null;
  };
  const start = el("dm-start-anyway").onclick = async () => {
    startCheck.hidden = true;
    const due = unrolled();
    for (const member of (room?.members || []).filter(m => due.includes(m) || typedInit(m.member_id) !== null)) {
      const score = typedInit(member.member_id) ?? rollFor(member);
      if (!await change({kind:"seat", member:member.member_id, score})) return;
    }
    // Guests roll at the table. One without a number sits this fight out, or joins later.
    for (const {id} of benched().filter(guest => typedInit(guest.id) !== null))
      if (!await change({kind:"seat_guest", id, score:typedInit(id)})) return;
    if (await change({kind:"start"})) status.textContent = "";
  };
  // R239: at a table that rolls initiative every round, Next Turn at the end of a round asks for new
  // numbers first. Players send theirs from their sheets; the DM types the rest, or lets the app
  // roll for monsters. Pressing the button again starts the round, and a blank box keeps its number.
  const reroll = el("dm-reroll"), rerollList = el("dm-reroll-list"), rerollMonsters = el("dm-reroll-monsters");
  const rolledAgain = new Set();
  let rerollKey;
  // One box for each player, and one for each group of the same monster acting on the same count.
  function rerollGroups() {
    const due = new Set(room?.combat?.rolling || []), groups = [];
    for (const row of room?.combat?.rows || []) {
      if (!due.has(row.id)) continue;
      const kind = isFoe(row) ? kindOf(row) : null;
      const group = kind && groups.find(other => other.kind === kind && other.score === row.score);
      if (group) { group.ids.push(row.id); continue; }
      const vitals = room.members?.find(m => m.member_id === row.damage_recipient)?.inspection?.vitals;
      groups.push({kind, ids:[row.id], score:row.score, name:kind || shownName(row), member:row.damage_recipient,
        bonus:kind ? monsterInitiativeBonus(row.enemy.template?.monster) : vitals?.initiative_bonus ?? 0});
    }
    return groups;
  }
  const rollGroups = groups => Object.fromEntries(groups.flatMap(({ids, bonus}) => {
    const total = monsterAssist.die(20) + bonus;
    return ids.map(id => [id, total]);
  }));
  const typedRolls = () => Object.fromEntries([...rerollList.querySelectorAll("input")].flatMap(input =>
    input.value && input.checkValidity() ? input.dataset.rows.split(" ").map(id => [id, input.valueAsNumber]) : []));
  // Players send theirs at the same moment, which makes a press here out of date. It goes again
  // on the latest board, without anyone who has rolled since.
  async function sendRolls(scores) {
    const round = room.combat.id + "/" + room.combat.round;
    for (let tries = 0; tries < 4; tries++) {
      const board = room?.combat;
      if (!board?.rolling || board.id + "/" + board.round !== round) return false;
      const due = Object.fromEntries(Object.entries(scores).filter(([id]) => board.rolling.includes(id)));
      if (!Object.keys(due).length || await change({kind:"reroll", scores:due})) return true;
      await refresh();
    }
    return false;
  }
  rerollMonsters.onclick = () => sendRolls({...rollGroups(rerollGroups().filter(group => group.kind)), ...typedRolls()});
  reroll.onsubmit = event => { event.preventDefault(); sendRolls(typedRolls()); };
  function renderReroll() {
    const board = room?.combat, rolling = Boolean(board?.running && board.rolling);
    const next = panel.querySelector(".dm-turn-controls [data-edit=next]");
    next.querySelector("span").textContent = rolling ? "Start round " + (board.round + 1) : "Next Turn";
    reroll.hidden = !rolling;
    if (!rolling) { rerollKey = null; return; }
    const groups = rerollGroups(), round = board.id + "/" + board.round;
    // The switches under Who rolls say what the app rolls by itself, once a round.
    const own = groups.filter(group => group.kind ? dmSettings.get("rollMonsterInit") : group.member && dmSettings.get("autoRoll"));
    if (own.length && !busy && !rolledAgain.has(round)) {
      rolledAgain.add(round);
      queueMicrotask(() => sendRolls(rollGroups(own)));
    }
    el("dm-reroll-text").textContent = !groups.length ? "Everyone has rolled for round " + (board.round + 1) + "."
      : "Roll initiative for round " + (board.round + 1) + ". Players can send theirs from their sheets. A blank box keeps its last number.";
    rerollMonsters.hidden = !groups.some(group => group.kind);
    rerollMonsters.disabled = busy;
    const key = JSON.stringify([round, groups]);
    if (key === rerollKey) return;
    rerollKey = key;
    const typed = new Map([...rerollList.querySelectorAll("input")].map(input => [input.dataset.rows, input.value]));
    const focused = document.activeElement?.closest?.("#dm-reroll-list input")?.dataset.rows;
    rerollList.replaceChildren(...groups.map(({ids, name, score}) => {
      const item = make("li"), label = make("label"), input = make("input");
      Object.assign(input, {type:"number", step:1, min:-20, max:99, value:typed.get(ids.join(" ")) ?? "", placeholder:String(score)});
      input.dataset.rows = ids.join(" ");
      label.append(make("span", name + (ids.length > 1 ? " (" + ids.length + ")" : "")), input);
      item.append(label);
      if (input.dataset.rows === focused) queueMicrotask(() => input.focus({preventScroll:true}));
      return item;
    }));
  }
  // End sits right under Next Turn, and a Start after End begins a new fight, so a stray click
  // used to lose the fight. With enemies still standing, End asks once; with every enemy down
  // (or none) it ends straight away.
  const endCheck = el("dm-end-check");
  const standing = () => (room?.combat?.rows || []).filter(r => isHostile(r) && r.enemy.hp !== 0);
  el("dm-end-keep").onclick = () => { endCheck.hidden = true; };
  el("dm-end-confirm").onclick = () => { endCheck.hidden = true; change({kind:"end"}); };
  // R133: the HP line reads like the player sheet's HP section: a large figure, the amount box
  // with its buttons beside it, and the bar underneath.
  function vitalsLine(current, max, temporary) {
    const line = make("div", null, "dm-vitals"), track = meter(current, max);
    const figure = make("div", null, "dm-hp-figure");
    figure.dataset.band = track.dataset.band;
    const label = make("span", null, "dm-hp-text");
    label.append(ownIcon("hp"), make("span", "HP"));
    figure.append(label, make("strong", (current ?? "—") + " / " + (max ?? "—")));
    if (temporary) figure.append(make("span", "+" + temporary + " temp HP", "dm-temp"));
    line.append(figure);
    return line;
  }
  let cardKey, draftRow, foldTurn, initBox, redrawing;
  // Pressing a button takes the cursor out of the Init box before the click lands. Saving right
  // then would grey the button and lose the click, so the score waits: change() sends it ahead
  // of the click's own edit, and anything else is followed by it.
  let pressing = false, leaving = null;
  document.addEventListener("mousedown", () => { pressing = true; }, true);
  document.addEventListener("mouseup", () => { pressing = false; setTimeout(leaveInit); }, true);
  async function leaveInit() {
    if (!leaving) return true;
    if (busy) { setTimeout(leaveInit, 50); return false; }
    const send = leaving;
    leaving = null;
    return send();
  }
  // A player's initiative, editable once they're seated. The same box goes back in on every
  // redraw, so a refresh leaves what is being typed and the cursor alone.
  function playerInit(row) {
    if (initBox?.row !== row.id) {
      const input = Object.assign(document.createElement("input"), {type:"number", step:1, min:-20, max:99, className:"dm-init"});
      const stat = make("label", null, "dm-stat");
      stat.append(icon("dice-twenty-faces-twenty"), make("span", "Init", "dm-stat-label"), input);
      const member = row.damage_recipient, id = row.id, guest = row.guest;
      const send = async () => {
        const score = input.valueAsNumber, was = input.defaultValue;
        if (!Number.isInteger(score) || !input.checkValidity()) { input.value = was; return true; }
        if (score === Number(was)) return true;
        input.defaultValue = input.value;
        if (await change(guest ? {kind:"seat_guest", id, score} : {kind:"seat", member, score})) return true;
        input.value = input.defaultValue = was;
        return false;
      };
      input.onkeydown = event => { if (event.key === "Enter") send(); };
      // Taking the card apart to redraw it also blurs the box; that is not the DM leaving it.
      input.onblur = () => {
        if (redrawing) return;
        if (pressing) leaving = send; else send();
      };
      initBox = {row:row.id, stat, input};
    }
    const {input} = initBox;
    input.setAttribute("aria-label", "Initiative for " + shownName(row));
    if (input.value === input.defaultValue) input.value = row.score;
    input.defaultValue = row.score;
    return initBox.stat;
  }
  function renderEnemyCard(row) {
    // A typed amount and damage type belong to the creature they were typed for.
    if (row?.id !== draftRow) {
      draftRow = row?.id;
      Object.assign(enemyDraft, hpDraft());
      Object.assign(playerDraft, hpDraft());
    }
    const card = el("dm-enemy-detail");
    const enemy = row?.enemy;
    const member = row && !enemy && row.damage_recipient && room.members?.find(m => m.member_id === row.damage_recipient);
    cardKey = JSON.stringify([row, member?.inspection, member && turnReminders.sentTo(room, member.member_id), room?.combat?.running, room?.combat?.current, dmInspiring(room), ticked.has(row?.id) && [...ticked]]);
    el("dm-focus-empty").hidden = Boolean(row);
    card.hidden = !row;
    // Keep folded detail sections the DM opened across refreshes.
    const open = new Set([...card.querySelectorAll("details[open] > summary")].map(s => s.textContent.replace(/ \(\d+\)$/, "")));
    // These two belong to the turn they were opened on; picking other rows during it keeps them.
    if (room?.combat?.current !== foldTurn) {
      foldTurn = room?.combat?.current;
      open.delete("Ask players for reactions");
      open.delete("Add a condition");
    }
    // Keep the cursor in the damage box when a refresh redraws the card.
    const typing = document.activeElement?.matches(".dm-hp-amount") && card.contains(document.activeElement);
    const typingInit = initBox && document.activeElement === initBox.input && row?.id === initBox.row;
    redrawing = true;
    card.replaceChildren();
    redrawing = false;
    queueMicrotask(() => {
      if (typingInit) initBox.input.focus({preventScroll:true});
      if (typing) card.querySelector(".dm-hp-amount")?.focus({preventScroll:true});
      for (const fold of card.querySelectorAll("details > summary")) if (open.has(fold.textContent.replace(/ \(\d+\)$/, ""))) fold.parentElement.open = true;
    });
    if (!row) return;
    if (row.lair) return renderLairCard(card, row);
    const head = make("div", null, "dm-enemy-head");
    const title = make("h3", shownName(row));
    if (typeName(row)) title.append(make("small", typeName(row), "dm-turn-type"));
    head.append(title);
    const board = room.combat;
    if (isFoe(row)) {
      const badge = make("span", null, "dm-badge " + (enemy.revealed ? "dm-badge-shown" : "dm-badge-hidden"));
      badge.append(icon(enemy.revealed ? "eyeball" : "invisible"), make("span", enemy.revealed ? "Revealed to players" : isUnseen(row) ? "Shows when a player sees it" : "Hidden from players"));
      head.append(badge);
    }
    card.append(head);
    if (isUnseen(row)) card.append(make("p", unseenProblem(row) || (board.running ? "Next Turn passes it until then." : ""), "dm-enemy-notes"));
    if (!enemy) {
      const vitals = row.damage_recipient && room.members?.find(m => m.member_id === row.damage_recipient)?.inspection?.vitals;
      if (vitals) {
        const stats = vitalsLine(vitals.current_hp, vitals.max_hp, vitals.temporary_hp);
        if (vitals.effective_ac != null) {
          const armor = make("span", null, "dm-stat dm-ac");
          armor.append(icon("checked-shield"), make("span", "AC", "dm-stat-label"), make("strong", String(vitals.effective_ac)));
          stats.append(armor);
        }
        if (row.damage_recipient) stats.append(playerHp(row), playerInit(row));
        stats.append(meter(vitals.current_hp, vitals.max_hp));
        card.append(stats);
        const tags = make("div", null, "dm-tags");
        const dying = dmDeathSaves(vitals);
        const iconTag = (mark, text, className) => {
          const tag = make("span", null, className);
          tag.append(...[mark, text].filter(Boolean));
          return tag;
        };
        if (dying) tags.append(iconTag(conditionIcon("death-save"), dying, "dm-tag dm-dying"));
        const held = turnReminders.sentTo(room, row.damage_recipient);
        for (const condition of vitals.conditions || []) {
          const mine = held.find(hold => hold.name === condition);
          const tag = withConditionRule(iconTag(conditionIcon(condition), condition + (mine?.dc ? " (escape DC " + mine.dc + ")" : ""), "dm-tag dm-condition"), condition);
          if (mine) tag.append(dropSent(row, mine));
          tags.append(tag);
        }
        // On its way, or to a sheet that is closed for now.
        for (const hold of held) if (hold.waiting && !vitals.conditions?.includes(hold.name)) {
          const tag = iconTag(conditionIcon(hold.name), hold.name + " · sending", "dm-tag dm-condition");
          tag.append(dropSent(row, hold));
          tags.append(tag);
        }
        if (vitals.concentration) tags.append(withConditionRule(iconTag(conditionIcon("concentrating"), "Concentrating · " + vitals.concentration, "dm-tag dm-concentration"), "concentrating"));
        if (vitals.inspiration) tags.append(iconTag(null, "★ Inspiration", "dm-tag dm-inspired"));
        if (tags.childElementCount) card.append(tags);
      }
      if (row.damage_recipient && !vitals) {
        const line = make("div", null, "dm-vitals");
        line.append(playerHp(row), playerInit(row));
        card.append(line);
      }
      if (row.damage_recipient) card.append(playerConditions(row, vitals));
      if (row.damage_recipient && !vitals?.inspiration) card.append(dmInspireButton(room, row.damage_recipient));
      const details = member?.inspection?.details;
      if (details) {
        const sheet = make("div", null, "dm-sheet-details");
        sheet.append(...dmCharacterSections(null, details, {folded:true, withVitals:false}));
        card.append(sheet);
      }
      return;
    }
    if (row.stance) {
      const tag = make("span", null, "dm-tag dm-stance"), back = make("button", "×", "dm-timer-remove");
      tag.dataset.stance = row.stance;
      Object.assign(back, {type:"button", disabled:busy, title:"Back to fighting the party"});
      back.setAttribute("aria-label", "Not " + STANCES[row.stance].toLowerCase());
      back.onclick = () => setStance([row], null);
      tag.append(make("span", STANCES[row.stance]), back);
      const tags = make("div", null, "dm-tags");
      tags.append(tag);
      card.append(tags);
    }
    const kept = !row.guest || enemy.hp != null;
    const stats = kept ? vitalsLine(enemy.hp, enemy.max_hp) : make("div", null, "dm-vitals dm-vitals-own");
    const armor = make("span", null, "dm-stat dm-ac");
    // A 2014 lycanthrope prints one AC for each form.
    const forms = enemy.ac == null ? enemy.template?.monster.stats.defenses?.conditional_ac || [] : [];
    if (forms.length) armor.title = forms.map(form => [form.ac, form.qualifier].filter(Boolean).join(" ")).join(" · ");
    armor.append(icon("checked-shield"), make("span", "AC", "dm-stat-label"), make("strong", String(enemy.ac ?? (forms.map(form => form.ac).join(" / ") || "—"))));
    const init = make("span", null, "dm-stat");
    init.append(icon("dice-twenty-faces-twenty"), make("span", "Init", "dm-stat-label"), make("strong", String(row.score)));
    // Only what the DM chose to keep: a guest's HP and AC can both be left to them.
    if (!row.guest || enemy.ac != null) stats.append(armor);
    if (kept) stats.append(quickHp(row));
    stats.append(row.guest ? playerInit(row) : init);
    if (kept) stats.append(meter(enemy.hp, enemy.max_hp));
    card.append(stats);
    if (guestState(row)) card.append(guestSaves(row));
    if (shownConditions(row).length) {
      const tags = make("div", null, "dm-tags");
      for (const condition of shownConditions(row)) {
        const tag = withConditionRule(make("span", null, conditionClass(condition)), condition);
        const remove = make("button", "×", "dm-timer-remove");
        remove.type = "button";
        remove.disabled = busy;
        remove.setAttribute("aria-label", "Clear " + condition);
        remove.onclick = () => setConditions(row, conditionList(enemy).filter(c => c !== condition));
        tag.append(...[conditionIcon(condition), make("span", condition), remove].filter(Boolean));
        tags.append(tag);
      }
      card.append(tags);
    }
    if (enemy.timers?.length) card.append(timerTags(row));
    if (resistance(row)) card.append(resistPips(row));
    card.append(timerForm(row));
    if (isFoe(row)) card.append(stanceForm(row));
    if (board.running) card.append(table.callForm(row));
    if (enemy.notes) card.append(make("p", enemy.notes, "dm-enemy-notes"));
    // R111: a monster with lair actions that has no lair turn yet (added before R111, or
    // with "In its lair" unticked) gets it in one click.
    if (enemy.template?.monster.stats.lair_actions?.length && !lairOf(row)) {
      const add = make("button", "Add lair turn (initiative 20)", "dm-lair-add");
      add.type = "button";
      add.disabled = busy;
      add.onclick = () => change({kind:"add_lair", owner:row.id});
      card.append(add);
    }
  }
  // R185: a pip for each use of Legendary Resistance. Pressing one spends it or gives it back.
  function resistPips(row) {
    const {max, left} = resistance(row), line = make("div", null, "dm-resist-pips");
    line.append(make("span", "Legendary Resistance"));
    for (let i = 0; i < max; i++) {
      const pip = make("button");
      pip.type = "button";
      pip.disabled = busy;
      pip.setAttribute("aria-pressed", String(i < left));
      pip.setAttribute("aria-label", i < left ? "Spend a use of Legendary Resistance" : "Give back a use of Legendary Resistance");
      pip.title = pip.getAttribute("aria-label");
      pip.onclick = () => setResisted(row, i < left ? left - 1 : left + 1);
      line.append(pip);
    }
    line.append(make("small", left + " of " + max + " left today", "dm-muted"));
    return line;
  }
  // R222: an enemy leaves the fight without falling, or changes sides. With several ticked in
  // the turn list, one press does it for all of them.
  async function setStance(rows, stance) {
    if (!await change({kind:"stance", ids:rows.map(r => r.id), stance})) return;
    const who = rows.length === 1 ? shownName(rows[0]) : rows.length + " enemies";
    status.textContent = who + (stance === "fled" ? " fled." : stance === "surrendered" ? " surrendered."
      : stance === "ally" ? (rows.length === 1 ? " is" : " are") + " on the party's side now." : (rows.length === 1 ? " is" : " are") + " fighting the party again.");
  }
  function stanceForm(row) {
    const mates = ticked.has(row.id) ? room.combat.rows.filter(r => isFoe(r) && ticked.has(r.id)) : [row];
    const fold = make("details", null, "dm-timer-add");
    fold.append(make("summary", "Flees, surrenders or changes sides"));
    const picks = make("div", null, "dm-condition-picks");
    for (const [stance, label] of Object.entries({fled:"Fled", surrendered:"Surrendered", ally:"On the party's side"})) {
      const pick = Object.assign(make("button", label, "dm-condition-pick"), {type:"button", disabled:busy,
        title:stance === "ally" ? "Keeps its turns, and counts as a friend" : "No more turns, and not counted as defeated"});
      const on = mates.every(r => r.stance === stance);
      pick.setAttribute("aria-pressed", String(on));
      pick.onclick = () => setStance(mates, on ? null : stance);
      picks.append(pick);
    }
    fold.append(picks);
    if (mates.length > 1) fold.append(make("small", "For all " + mates.length + " ticked enemies.", "dm-muted"));
    return fold;
  }
  // R155: a guest at 0 HP rolls death saves at the table; the DM only says how it went.
  function guestSaves(row) {
    const tags = make("div", null, "dm-tags dm-guest-saves"), now = guestState(row);
    const tag = make("span", null, "dm-tag dm-dying");
    tag.append(...[conditionIcon("death-save"), now].filter(Boolean));
    tags.append(tag);
    for (const state of ["Dying", "Stable", "Dead"].filter(state => state !== now)) {
      const button = Object.assign(make("button", state), {type:"button", disabled:busy});
      if (state === "Dead") button.dataset.hpOp = "damage";
      button.setAttribute("aria-label", shownName(row) + " is " + state.toLowerCase());
      button.onclick = () => setConditions(row, [...conditionList(row.enemy).filter(c => !GUEST_STATES.test(c)), ...(state === "Dying" ? [] : [state])]);
      tags.append(button);
    }
    return tags;
  }
  // R111: the lair's turn. One click records what the lair does this round; the pick shows on
  // the players' turn lists and the projector's turn bar, and goes in the fight log.
  let lairNote = "";
  function renderLairCard(card, row) {
    const board = room.combat, lair = row.lair;
    const head = make("div", null, "dm-enemy-head");
    head.append(make("h3", lair.name));
    head.append(make("span", "Initiative 20 · after ties", "dm-badge"));
    card.append(head);
    if (lairSkipped(row)) card.append(make("p", (lairOwner(row).name || "Its creature") + " is down, so Next Turn skips the lair.", "dm-enemy-notes"));
    if (lair.preamble) card.append(make("p", lair.preamble, "dm-enemy-notes dm-lair-preamble"));
    const now = lairPick(row, board.round), last = lairPick(row, board.round - 1);
    const pick = action => change({kind:"lair_action", id:row.id, action});
    const list = make("div", null, "dm-lair-options");
    for (const action of lair.actions || []) {
      const option = make("button", null, "dm-lair-option");
      option.type = "button";
      option.disabled = busy;
      if (action.name === now) option.dataset.picked = "true";
      if (action.name === last) option.dataset.last = "true";
      const title = make("strong", action.name);
      if (action.name === now) title.append(make("small", "This round", "dm-lair-tag"));
      else if (action.name === last) title.append(make("small", "Used last round", "dm-lair-tag"));
      option.append(title, make("span", action.text, "dm-lair-text"));
      option.onclick = () => pick(action.name === now ? "" : action.name);
      option.title = action.name === now ? "Click again to clear this round's pick" : "Use this lair action this round";
      list.append(option);
    }
    if (list.childElementCount) card.append(list);
    else card.append(make("p", "No lair actions on this stat block. Note what the lair does below.", "dm-enemy-notes"));
    // Anything else: a short note, such as a lair action from the book or "Nothing this round".
    const other = make("form", null, "dm-lair-other");
    const text = Object.assign(document.createElement("input"), {type:"text", maxLength:120, value:lairNote,
      placeholder: list.childElementCount ? "Something else…" : "What the lair does"});
    text.setAttribute("aria-label", "Other lair action");
    text.oninput = () => { lairNote = text.value; };
    const use = make("button", "Use", "dm-primary");
    use.disabled = busy;
    other.append(text, use);
    other.onsubmit = async event => {
      event.preventDefault();
      if (!text.value.trim()) return text.focus();
      if (await pick(text.value.trim())) lairNote = "";
    };
    card.append(other);
    const custom = now && !(lair.actions || []).some(a => a.name === now);
    if (custom) {
      const line = make("p", null, "dm-lair-now");
      const clear = make("button", "Clear", "dm-timer-remove");
      clear.type = "button";
      clear.disabled = busy;
      clear.onclick = () => pick("");
      line.append(make("span", "This round: " + now), clear);
      card.append(line);
    }
    if (last && !(lair.actions || []).some(a => a.name === last)) card.append(make("p", "Last round: " + last, "dm-enemy-notes"));
  }
  // Quick damage and healing for the selected enemy, without opening Edit enemy. The typed
  // amount survives the dashboard's refresh. A damage type applies the enemy's imported
  // immunities, resistances and vulnerabilities; "Magical" decides clauses such as "from
  // nonmagical attacks".
  // R112: a second amount with its own type, such as a flame tongue's fire beside its slashing.
  function hpDraft() { return {amount:"", type:"", magical:false, two:false, extra:"", extraType:""}; }
  const enemyDraft = hpDraft(), playerDraft = hpDraft();
  // The number box shared by the enemy card, the player card and the turn list.
  function hpAmount(row, draft, compact) {
    const amount = Object.assign(document.createElement("input"), {type:"number", min:0, max:100000, inputMode:"numeric", value:draft.amount, placeholder:"HP"});
    amount.className = "dm-hp-amount";
    amount.setAttribute("aria-label", "HP change for " + shownName(row));
    if (!compact) {
      amount.setAttribute("aria-keyshortcuts", "D");
      amount.title = "Press D to jump here. Enter deals the damage.";
    } else amount.title = "Enter deals the damage. Esc closes.";
    amount.oninput = () => { draft.amount = amount.value; };
    return amount;
  }
  function hpButton(label, op, type = "button") {
    const button = Object.assign(make("button", label), {type, disabled:busy});
    button.dataset.hpOp = op;
    return button;
  }
  // Both presentations commit the final HP adjustment through the same room writer.
  function applyEnemyHp(row, delta) { return writeEnemyHp(row, row.enemy.hp + delta, -delta); }
  // `dealt` is the whole hit, or healing below zero, so a later Undo can work it out again.
  async function writeEnemyHp(row, value, dealt) {
    const enemy = row.enemy;
    const hp = Math.max(0, Math.min(enemy.max_hp ?? Number.MAX_SAFE_INTEGER, value));
    const next = {revealed:enemy.revealed, hp, max_hp:enemy.max_hp, ac:enemy.ac};
    for (const name of ["name","alias","conditions","notes"]) next[name] = enemy[name] ?? "";
    // A stable guest who is hurt again is dying again.
    if (value < 0 && guestState(row) === "Stable") next.conditions = shownConditions(row).join(", ");
    // R234: a player without the app who is healed from 0 HP, at a table where that costs a level.
    if (row.guest && enemy.hp === 0 && hp > 0 && tableRules.is("revival", "exhaustion") && !/\bexhaustion\b/i.test(next.conditions))
      next.conditions = [next.conditions, "Exhaustion"].filter(Boolean).join(", ");
    const board = room.combat;
    const source = enemy.hp != null && hp < enemy.hp && board.running && board.current && board.current !== row.id ? board.current : undefined;
    return await change({kind:"enemy", id:row.id, score:row.score, enemy:next, ...(source ? {source} : {}), ...(dealt ? {dealt} : {})}) ? hp : null;
  }
  function quickHp(row, {draft = enemyDraft, compact = false, done} = {}) {
    const defenses = row.enemy.template?.monster.stats.defenses;
    const box = make("form", null, "dm-quick-hp" + (compact ? " dm-quick-compact" : ""));
    const amount = hpAmount(row, draft, compact);
    const type = document.createElement("select");
    type.setAttribute("aria-label", "Damage type");
    type.append(new Option("Any type", ""), ...monsterAssist.DAMAGE_TYPES.map(t => new Option(t.charAt(0).toUpperCase() + t.slice(1), t)));
    type.value = draft.type;
    const magicalBox = Object.assign(document.createElement("input"), {type:"checkbox", checked:draft.magical});
    const magical = make("label", null, "dm-quick-magical");
    magical.append(magicalBox, " Magical or silvered");
    magical.title = "For clauses such as \"from nonmagical attacks\". Spells count as magical.";
    const hint = make("span", "", "dm-quick-defense");
    const typeOptions = select => select.append(...monsterAssist.DAMAGE_TYPES.map(t => new Option(t.charAt(0).toUpperCase() + t.slice(1), t)));
    const extra = Object.assign(document.createElement("input"), {type:"number", min:0, max:100000, value:draft.extra, placeholder:"Second", hidden:!draft.two});
    extra.setAttribute("aria-label", "Second damage amount for " + shownName(row));
    const extraType = Object.assign(document.createElement("select"), {hidden:!draft.two});
    extraType.setAttribute("aria-label", "Second damage type");
    typeOptions(extraType);
    extraType.value = draft.extraType || "fire";
    const more = Object.assign(make("button", draft.two ? "−" : "+", "dm-quick-more"), {type:"button",
      title: draft.two ? "Back to one damage type" : "Add a second damage type, such as fire on top of slashing"});
    more.setAttribute("aria-label", more.title);
    more.onclick = () => {
      draft.two = !draft.two;
      draft.extraType = extraType.value;
      if (!draft.two) draft.extra = extra.value = "";
      extra.hidden = extraType.hidden = !draft.two;
      more.textContent = draft.two ? "−" : "+";
      more.title = draft.two ? "Back to one damage type" : "Add a second damage type, such as fire on top of slashing";
      more.setAttribute("aria-label", more.title);
      show();
      if (draft.two) extra.focus();
    };
    const check = (kind = type.value) => monsterAssist.defense(defenses, kind, {magical: magicalBox.checked, petrified: petrified(row)});
    // Each part meets its own defense, then they add up.
    const parts = () => {
      const list = [{value: amount.valueAsNumber, result: check()}];
      if (draft.two && Number.isInteger(extra.valueAsNumber) && extra.valueAsNumber > 0) list.push({value: extra.valueAsNumber, result: check(extraType.value)});
      return list;
    };
    const show = () => {
      const list = parts();
      magical.hidden = !list.some(part => part.result.qualified) && !(draft.two && check(extraType.value).qualified);
      const notes = list.map(part => part.result.note).filter(Boolean);
      const known = list.every(part => Number.isInteger(part.value) && part.value > 0);
      const raw = list.reduce((sum, part) => sum + part.value, 0), taken = list.reduce((sum, part) => sum + part.result.apply(part.value), 0);
      hint.textContent = notes.length ? notes.join(", ") + (known ? ": " + raw + " → " + taken : "") : draft.two && known && list.length > 1 ? "Total " + raw : "";
    };
    type.onchange = () => { draft.type = type.value; show(); };
    extra.oninput = () => { draft.extra = extra.value; show(); };
    extraType.onchange = () => { draft.extraType = extraType.value; show(); };
    magicalBox.onchange = () => { draft.magical = magicalBox.checked; show(); };
    amount.addEventListener("input", show);
    show();
    const apply = async op => {
      if (busy) return;
      // The row as it is now: the turn list's box can outlive a few changes to it.
      const live = room?.combat?.rows.find(r => r.id === row.id), value = amount.valueAsNumber;
      if (!live?.enemy) return;
      if (!Number.isInteger(value) || value < (op === "set" ? 0 : 1) || value > 100000) { status.textContent = "Type a whole number first."; amount.focus(); return; }
      if (live.enemy.hp == null && op !== "set") { status.textContent = shownName(live) + " has no HP yet. Type it and press Set HP."; return; }
      const list = op === "damage" ? parts() : [{value, result: {note: "", apply: n => n}}];
      const note = list.map(part => part.result.note).filter(Boolean).join(", ");
      const raw = list.reduce((sum, part) => sum + part.value, 0);
      const taken = list.reduce((sum, part) => sum + part.result.apply(part.value), 0);
      // Empty the box before the change redraws the card, so the number can't be sent twice.
      const typed = {amount:draft.amount, extra:draft.extra};
      draft.amount = draft.extra = "";
      const hp = await (op === "set" ? writeEnemyHp(live, value) : applyEnemyHp(live, op === "damage" ? -taken : value));
      if (hp == null) {
        Object.assign(draft, typed);
        if (!compact) controls();
        return;
      }
      const why = note && taken !== raw ? " (" + raw + ", " + note + ")" : list.length > 1 ? " (" + list.map(part => part.value).join(" + ") + ")" : "";
      if (op === "damage") tookDamage(live.id, [type.value, ...(list.length > 1 ? [extraType.value] : [])].filter((kind, i) => list[i]?.result.apply(list[i].value) > 0), taken);
      status.textContent = (op === "damage" ? "Damaged " + shownName(live) + " by " + taken + why : op === "heal" ? "Healed " + shownName(live) + " by " + value : "Set " + shownName(live) + "'s HP")
        + ". HP " + hp + (live.enemy.max_hp == null ? "" : " / " + live.enemy.max_hp) + ".";
      done?.();
    };
    const heal = hpButton("Heal", "heal");
    heal.onclick = () => apply("heal");
    box.onsubmit = event => { event.preventDefault(); apply("damage"); };
    const actions = make("div", null, "dm-hp-actions");
    actions.append(hpButton("Damage", "damage", "submit"), heal);
    if (!compact) {
      const set = hpButton("Set HP", "set");
      set.onclick = () => apply("set");
      actions.append(set);
    }
    // In the turn list the type only shows for a creature whose defenses it can change.
    const typed = make("div", null, "dm-hp-types");
    typed.append(type, more, extra, extraType, magical);
    more.hidden = compact;
    typed.hidden = compact && !monsterAssist.DAMAGE_TYPES.some(kind => {
      const met = monsterAssist.defense(defenses, kind, {magical:false, petrified:petrified(row)});
      return met.note || met.qualified;
    });
    box.append(amount, actions, typed, hint);
    return box;
  }
  // R240: what the listener offers for a press. Damage goes the way the cards' own boxes send it.
  const typedDamage = (row, parts) => parts.map(part => ({...part, taken: row.enemy ? monsterAssist.defense(row.enemy.template?.monster.stats.defenses, part.type || "", {magical:true, petrified:petrified(row)}).apply(part.amount) : part.amount}));
  const auraOf = row => (room?.combat?.templates || []).find(area => area.spell === "Protector aura" && area.member_id === row.damage_recipient);
  // Another change can still be on its way when Space is pressed. The press waits for it.
  const ready = async () => { for (let i = 0; busy && i < 60; i++) await new Promise(resolve => setTimeout(resolve, 50)); };
  // R274: a companion that acts on its owner's turn has no row of its own, but damage still reaches it.
  const reached = id => room?.combat?.rows.find(row => row.id === id) || room?.combat?.rows.flatMap(row => row.riders || []).find(rider => rider.id === id);
  const voice = window.setupTableVoice?.({
    // Notes only reach the fight log, so they never hold up the DM's own presses.
    async note(edit) {
      try { await send(room, edit); } catch { return false; }
      await refresh();
      return true;
    },
    names: row => {
      const details = room?.members?.find(m => m.member_id === row.damage_recipient)?.inspection?.details;
      const names = [...(row.actions?.rules || []), ...(details ? [...details.spells, ...details.features, ...details.attacks] : [])].map(item => item.name).filter(Boolean);
      // An artificer says "my protector" or "my cannon".
      const cannon = [...names, ...(row.enemy ? [] : room?.combat?.rows || []).filter(other => other.member_id && other.member_id === row.damage_recipient).map(other => other.name)].some(name => /eldritch cannon/i.test(name))
        || Boolean(auraOf(row));
      return cannon ? [...names, "Protector cannon", "Force Ballista cannon", "Flamethrower cannon"] : names;
    },
    conditions: row => row.enemy ? allConditions(row) : room?.members?.find(m => m.member_id === row.damage_recipient)?.inspection?.vitals?.conditions || [],
    // The rows inside this player's Protector aura on the map, or null while the map hasn't said.
    inRange(row) {
      const aura = auraOf(row);
      return aura?.inside ? new Set(aura.inside) : null;
    },
    // Healing or temporary HP. Gives what `takeBack` needs, or null when nobody got it.
    async heal(id, amount, temp) {
      await ready();
      const row = reached(id);
      if (!row || busy) return null;
      if (row.damage_recipient || !row.enemy) { if (!await sendPlayerHp(row, amount, true, temp)) return null; }
      else if (row.enemy?.hp == null) {
        status.textContent = row.guest ? "Tell " + shownName(row) + ": " + amount + (temp ? " temporary HP." : " healing.") : shownName(row) + " has no HP yet. Type it and press Set HP.";
        return row.guest ? {id, amount:0} : null;
      } else {
        const hp = await applyEnemyHp(row, amount);
        if (hp == null) return null;
        status.textContent = "Healed " + shownName(row) + " by " + amount + ". HP " + hp + (row.enemy.max_hp == null ? "" : " / " + row.enemy.max_hp) + ".";
      }
      return {id, amount, healed:true, temp, undo:room.combat.hp_undo?.id};
    },
    rules: async () => (await request("rules/db")).entries.filter(entry => entry.kind === "spell" || entry.kind === "feature" && / feature/.test(entry.sub || "") && entry.name.length > 5 && !/^(spellcasting|expertise|defense)$/i.test(entry.name)).map(entry => entry.name),
    // Gives what `takeBack` needs, or null when nothing was dealt.
    async deal(id, parts) {
      await ready();
      const row = reached(id);
      if (!row || busy) return null;
      const list = typedDamage(row, parts), raw = parts.reduce((sum, part) => sum + part.amount, 0), taken = list.reduce((sum, part) => sum + part.taken, 0);
      if (!row.enemy) {
        if (!await sendPlayerHp(row, raw, false)) return null;
      } else if (row.enemy.hp == null) {
        status.textContent = row.guest ? "Tell " + shownName(row) + ": " + raw + " damage." : shownName(row) + " has no HP yet. Type it and press Set HP.";
        return row.guest ? {id, amount:0} : null;
      } else {
        const hp = await applyEnemyHp(row, -taken);
        if (hp == null) return null;
        tookDamage(id, list.filter(part => part.type && part.taken > 0).map(part => part.type), taken);
        status.textContent = "Damaged " + shownName(row) + " by " + taken + (taken !== raw ? " (" + raw + " before its defenses)" : "") + ". HP " + hp + (row.enemy.max_hp == null ? "" : " / " + row.enemy.max_hp) + ".";
      }
      return {id, amount:row.enemy ? taken : raw, undo:room.combat.hp_undo?.id};
    },
    // Next Turn, or null while it can't be pressed.
    nextTurn() {
      const next = panel.querySelector(".dm-turn-controls [data-edit=next]");
      return room?.combat?.running && !room.combat.rolling ? async () => { await ready(); next.click(); } : null;
    },
    // Whether a row has a condition, and whether it can be changed from here. A player clears their own.
    condition(row, name) {
      if (row.enemy) {
        const has = allConditions(row).some(c => c.toLowerCase().startsWith(name.toLowerCase()));
        return {has, can:true, immune:immunities(row).includes(name.toLowerCase())};
      }
      const hold = turnReminders.sentTo(room, row.damage_recipient).find(hold => hold.name === name && (hold.waiting || playerHas(row, name) !== false));
      const has = Boolean(hold || playerHas(row, name));
      return {has, can:Boolean(row.damage_recipient) && (!has || Boolean(hold))};
    },
    async setCondition(id, name, on) {
      await ready();
      const row = room?.combat?.rows.find(r => r.id === id);
      if (!row || busy) return false;
      if (!row.enemy) {
        const hold = turnReminders.sentTo(room, row.damage_recipient).find(hold => hold.name === name);
        return on ? sendCondition(row, name) : !hold || endCondition(row, hold);
      }
      const done = on ? await addCondition(row, name) : await clearConditions(id, allConditions(row).filter(c => c.toLowerCase().startsWith(name.toLowerCase())));
      if (done) status.textContent = shownName(row) + (on ? " is " : " is no longer ") + name + ".";
      return done;
    },
    // Areas waiting for their saves, with whoever is still open under the name its card shows.
    areas: () => (room?.combat?.areas || []).filter(area => !area.results).map(area => ({id:area.id, by:area.member_id, amounts:areaParts(area).map(part => part.amount),
      targets:!area.save ? [] : [...areaLabels(area)].filter(([id]) => !area.settled?.some(done => done.row === id)).map(([id, name]) => ({id, name}))})),
    // Fills in one save on the area's card, unless the DM picked it by hand, before or after it was said.
    setSave(area, id, outcome) {
      const choice = areaChoices.get(area + "/" + id);
      if (!choice || choice.byHand || choice.heard === outcome || choice.outcome === "table") return;
      Object.assign(choice, {heard:outcome, outcome, amount:null});
      areasKey = null;
      renderAreas();
    },
    // The latest change is undone. An earlier one is healed back.
    async takeBack({id, amount, undo, healed, temp}) {
      await ready();
      const row = reached(id);
      // A destroyed companion has left the fight, but its last hit can still be undone.
      if (busy || !row && !undo) return false;
      if (!amount) return true;
      if (undo && room.combat.hp_undo?.id === undo) return Boolean(await change({kind:"undo_hp", id:undo}));
      // Temporary HP doesn't add up, so a new amount replaces it by itself.
      if (temp) return true;
      if (!row) return false;
      return row.enemy ? await applyEnemyHp(row, healed ? -amount : amount) != null : sendPlayerHp(row, amount, !healed);
    }
  });
  // The button Space presses: the first clear thing heard, a player's damage waiting for Apply, then the end of the turn.
  setupSpaceKey([el("dm-heard"), el("dm-areas")], () => el("dm-heard").querySelector(".dm-heard-yes:not(.dm-heard-last)")
    || el("dm-areas").querySelector(".dm-area .dm-primary:not(:disabled)") || el("dm-heard").querySelector(".dm-heard-last"));
  async function sendPlayerHp(row, amount, healing, temp = false) {
    busy = true; controls();
    try {
      await request("row_hp", {room_id:room.room_id, row:row.id, healing, temp, amount});
      const owner = !row.damage_recipient && room.members?.find(m => m.member_id === (row.member_id || room.combat.rows.find(r => r.riders?.some(rider => rider.id === row.id))?.damage_recipient))?.name;
      status.textContent = (temp ? "Gave " + shownName(row) + " " + amount + " temporary HP." : healing ? "Healed " + shownName(row) + " by " + amount + "." : "Sent " + shownName(row) + " " + amount + " damage.") + " It's on " + (owner ? owner + "'s" : "their") + " sheet.";
      return true;
    } catch (error) {
      status.textContent = error.message;
      return false;
    } finally { await refresh(); busy = false; controls(); }
  }
  // R173: Undo for the DM's latest HP change, whoever it reached and wherever it was made: a
  // card, the turn list, Damage several, an area spell, a monster's attack or the map.
  const undoHp = el("dm-hp-undo"), undoTurn = el("dm-turn-undo");
  function hpUndoText(last) {
    const rows = last.rows.map(step => ({name:shownName(room.combat.rows.find(r => r.id === step.row) || {name:"?"}), ...step}));
    const member = part => room.members?.find(m => m.member_id === part.member_id)?.name || "a player";
    const sent = last.sent.map(part => ({name:part.companion || member(part), sheet:member(part), ...part}));
    const count = rows.length + sent.length;
    const back = [...rows.map(step => step.told != null ? "tell " + step.name + " to take back " + step.told + " damage"
      : step.name + " goes back to " + (step.then == null ? "no HP" : step.then + " HP")),
      ...sent.map(part => part.sheet + "'s sheet takes back " + part.amount + (part.temp ? " temporary HP" : part.healing ? " healing" : " damage") + (part.companion ? (part.healing ? " for " : " to ") + part.companion : ""))];
    let label;
    if (count > 1) label = "Undo " + (last.what || "damage") + " on " + count + " creatures";
    else if (sent.length) label = "Undo " + sent[0].amount + (sent[0].temp ? " temporary HP on " : sent[0].healing ? " healing on " : " damage to ") + sent[0].name;
    else {
      const {name, from, to, told} = rows[0];
      label = told != null ? "Undo " + told + " damage to " + name : from == null || to == null ? "Undo the HP set for " + name
        : "Undo " + Math.abs(from - to) + (to < from ? " damage to " : " healing on ") + name;
    }
    return {label, back:back.join(", ")};
  }
  // R193: one press back to the creature whose turn just ended, while nothing else has moved it.
  // R243: one Undo at a time, for whichever came last. The other is next once that is done.
  // Anything older waits in the History, which opens from the button beside it.
  const undoSeen = new Map();
  let undoNext = "";
  function latestUndo() {
    const board = room?.combat;
    const waiting = [board?.turn_undo && "turn/" + board.id + "/" + board.round + "/" + board.current, board?.hp_undo && "hp/" + board.hp_undo.id].filter(Boolean);
    for (const key of waiting) if (!undoSeen.has(key)) undoSeen.set(key, undoSeen.size);
    undoNext = waiting.sort((a, b) => undoSeen.get(b) - undoSeen.get(a))[0]?.split("/")[0] || "";
  }
  const turnUndoFrom = () => room?.combat?.rows.find(r => r.id === room.combat.turn_undo);
  const TURN_BACK = "Timers, recharges and spent actions go back too; HP stays.";
  function renderTurnUndo() {
    const from = turnUndoFrom();
    undoTurn.hidden = !from || undoNext !== "turn";
    undoTurn.disabled = busy;
    if (from) undoTurn.title = "Go back to " + shownName(from) + "'s turn. " + TURN_BACK;
  }
  // Both report what they did, or nothing when it didn't happen.
  async function undoTheTurn() {
    const from = turnUndoFrom();
    if (!from || busy) return "";
    return await change({kind:"undo_turn", to:room.combat.current}) ? "Back to " + shownName(from) + "'s turn." : "";
  }
  undoTurn.onclick = async event => {
    const said = event.detail > 1 ? "" : await undoTheTurn();
    if (said) status.textContent = said;
  };
  function renderHpUndo() {
    const last = room?.combat?.hp_undo;
    undoHp.hidden = !last || undoNext !== "hp";
    undoHp.disabled = busy;
    if (!last) return;
    const {label, back} = hpUndoText(last);
    undoHp.textContent = label;
    // Shorter words read better than half a sentence: "Undo 9 damage", then "Undo". The title has all.
    for (const short of [label.replace(/ (?:on|to) .*/, ""), "Undo"]) if (undoHp.scrollWidth > undoHp.clientWidth + 1) undoHp.textContent = short;
    undoHp.setAttribute("aria-label", label);
    undoHp.title = label + ". " + back.charAt(0).toUpperCase() + back.slice(1) + ".";
  }
  async function undoChange(last) {
    if (!last || busy) return "";
    const {back} = hpUndoText(last);
    const area = last.area && room.combat.areas?.find(a => a.id === last.area);
    // An area with choices to make is back in the queue: keep what the DM chose for each row.
    const settled = area ? [...area.results || [], ...area.settled || []] : [];
    if (!await change({kind:"undo_hp", id:last.id})) return "";
    const reopened = room.combat.areas?.find(a => a.id === area?.id && !a.results);
    if (reopened) {
      for (const {row, amount, save} of settled) {
        if (reopened.settled?.some(done => done.row === row)) continue;
        areaChoices.set(reopened.id + "/" + row, {outcome:save || "failed", amount});
        // A hidden creature the DM had added is ticked again.
        if (!reopened.targets.includes(row)) areaExtra.set(reopened.id, (areaExtra.get(reopened.id) || new Set()).add(row));
      }
      areasKey = null;
      renderAreas();
    }
    for (const {row, from, to} of last.rows) forgetDamage(last.id, row, to < from ? from - to : 0);
    for (const {member_id, amount, healing, companion} of last.sent) if (!healing && !companion) {
      const row = room.combat.rows.find(r => r.damage_recipient === member_id);
      if (row) forgetDamage(last.id, row.id, amount);
    }
    hitsBefore.delete(last.id);
    const count = last.rows.length + last.sent.length;
    return "Undone" + (count > 1 ? " for " + count + " creatures" : ": " + back) + "." + (reopened ? " " + reopened.spell + " is waiting to be resolved again." : last.strike ? " You can enter that attack's damage again." : "");
  }
  undoHp.onclick = async event => {
    // The second click of a double click would land on the change before this one.
    const said = event.detail > 1 ? "" : await undoChange(room?.combat?.hp_undo);
    if (said) status.textContent = said;
  };
  // R243: the fight so far, newest first, from the log the recap is made of. A hit or healing the
  // DM made has its own Undo, whatever came after it, and says what that leaves the creature with.
  const historyBox = el("dm-history"), historyOpen = el("dm-history-open"), historyList = el("dm-history-list"), historyStatus = el("dm-history-status");
  let historyKey = null;
  const many = names => names.length < 2 ? names.join("") : names.slice(0, -1).join(", ") + " and " + names.at(-1);
  function historyEntries() {
    const board = room.combat, changes = new Map((board.hp_changes || []).map(c => [c.id, c])), entries = [];
    for (const event of board.log || []) {
      const last = entries.at(-1);
      // One Fireball is one entry, with everyone it reached.
      if (event.change && last?.id === event.change) last.events.push(event);
      else entries.push({id:event.change, round:event.round, events:[event]});
    }
    // A change the log has no line for, such as HP typed in for the first time, comes after the
    // change that was made before it.
    let before = null;
    for (const id of changes.keys()) {
      if (!entries.some(entry => entry.id === id)) {
        const at = before ? entries.findLastIndex(entry => entry.id === before) : -1;
        entries.splice(at + 1, 0, {id, round:entries[Math.max(at, 0)]?.round ?? board.round, events:[]});
      }
      before = id;
    }
    return entries.map(entry => ({...entry, change:changes.get(entry.id)}));
  }
  function historyText({events, change:made}) {
    const hits = events.filter(e => e.kind === "damage" || e.kind === "heal"), downs = events.filter(e => e.kind === "down").map(e => e.who.name);
    const first = events[0];
    if (!first) return {text:hpUndoText(made).label.replace(/^Undo (the )?/, "").replace(/^./, c => c.toUpperCase())};
    if (hits.length) {
      const by = hits[0].by?.name, text = many(hits.map(e => e.to.name + (e.kind === "damage" ? " took " + e.amount : e.temp ? " gained " + e.amount + " temporary HP" : " regained " + e.amount + " HP")));
      return {text:text + (hits.length === 1 && hits[0].kind === "damage" ? " damage" : "") + (downs.length === 1 && hits.length === 1 ? " and dropped" : downs.length ? ". " + many(downs) + " dropped" : ""),
        note:[hits[0].what, by && by !== hits[0].to.name ? "from " + by : ""].filter(Boolean).join(" ")};
    }
    const to = first.to?.length ? " on " + many(first.to.map(t => t.name)) : "";
    if (first.kind === "down") return {text:many(downs) + " dropped"};
    if (first.kind === "spell") return {text:first.by.name + (first.change ? " used " : " cast ") + first.spell + to};
    if (first.kind === "reaction") return {text:first.by.name + " reacted" + (first.note ? ": " + first.note : "")};
    if (first.kind === "lair") return {text:first.by.name + ": " + first.action};
    return {text:first.who.name + ({fled:" fled", surrendered:" surrendered", ally:" changed sides"}[first.stance] || " is an enemy again")};
  }
  // What pressing Undo leaves behind, said before it is pressed.
  function historyBack(made) {
    const parts = made.rows.map(step => {
      const row = room.combat.rows.find(r => r.id === step.row), name = shownName(row || {name:"?"});
      if (step.told != null) return "tell " + name + " to take back " + step.told;
      if (step.then == null) return name + " has no HP again";
      return row?.enemy?.hp === step.then ? name + " stays at " + step.then + " HP" : row?.enemy?.hp === 0 ? name + " is back up at " + step.then + " HP" : name + " goes to " + step.then + " HP";
    });
    parts.push(...made.sent.map(part => (room.members?.find(m => m.member_id === part.member_id)?.name || "a player") + "'s sheet takes it back"));
    return "Undo: " + many(parts);
  }
  function historyLine(text, note, undo, label) {
    const line = make("li"), words = make("div", text);
    if (note) words.append(make("small", note));
    line.append(words);
    if (undo) {
      const button = Object.assign(make("button", "Undo"), {type:"button"});
      button.setAttribute("aria-label", "Undo: " + label);
      button.onclick = async event => {
        if (event.detail > 1 || busy) return;
        const said = await undo();
        // Without an answer, the status line says why.
        if (said) status.textContent = said;
        historyStatus.textContent = status.textContent;
      };
      line.append(button);
    }
    return line;
  }
  function renderHistory() {
    const board = room?.combat;
    historyOpen.hidden = !board || !(board.log?.length || board.hp_changes?.length || turnUndoFrom());
    if (!board && historyBox.open) historyBox.close();
    if (!historyBox.open) { historyKey = null; return; }
    const key = JSON.stringify([board.log, board.hp_changes, board.turn_undo, board.current, board.rows.map(r => [r.id, shownName(r), r.enemy?.hp])]);
    if (key === historyKey) return;
    historyKey = key;
    const held = historyList.contains(document.activeElement);
    const shown = [], from = turnUndoFrom(), now = board.rows.find(r => r.id === board.current);
    if (from && now) {
      const list = make("ol");
      list.append(historyLine("It is " + shownName(now) + "'s turn", "Undo: back to " + shownName(from) + "'s turn. " + TURN_BACK, undoTheTurn, "the last Next Turn"));
      shown.push(list);
    }
    let round = null, list;
    for (const entry of historyEntries().reverse()) {
      if (entry.round !== round) {
        round = entry.round;
        list = make("ol");
        shown.push(make("h3", round ? "Round " + round : "Before the fight"), list);
      }
      const {text, note} = historyText(entry), made = entry.change;
      // Damage and healing a player put in themselves is theirs to take back.
      const theirs = made ? [] : [...new Set(entry.events.filter(e => ["damage", "heal"].includes(e.kind) && !e.to.enemy).map(e => e.to.name))];
      list.append(historyLine(text, [note, theirs.length && "Undo it on " + many(theirs.map(name => name + "'s")) + " sheet", made && historyBack(made)].filter(Boolean).join(" · "), made && (() => undoChange(room.combat.hp_changes.find(c => c.id === made.id))), text));
    }
    historyList.replaceChildren(...(shown.length ? shown : [make("p", "Nothing has happened yet.", "dm-settings-note")]));
    // The pressed button is gone: keep the keyboard inside the list.
    if (held) (historyList.querySelector("button") || historyBox.querySelector("form button")).focus();
  }
  historyOpen.onclick = () => {
    historyStatus.textContent = "";
    historyBox.showModal();
    renderHistory();
  };
  // UX rework A: damage or healing for a player straight from their card. It reaches their
  // sheet like damage from the Owlbear token menu (R95), credited to whoever's turn it is.
  let playerNote = {row:null, text:""};
  function playerHp(row, {draft = playerDraft, compact = false, done} = {}) {
    const box = make("form", null, "dm-quick-hp dm-player-hp" + (compact ? " dm-quick-compact" : ""));
    const amount = hpAmount(row, draft, compact);
    const note = make("span", !compact && playerNote.row === row.id ? playerNote.text : "", "dm-quick-defense");
    const apply = async healing => {
      const value = amount.valueAsNumber;
      if (!Number.isInteger(value) || value < 1) { note.textContent = "Type a whole number first."; amount.focus(); return; }
      if (busy || !room?.combat) return;
      const typed = draft.amount;
      let sent = false;
      draft.amount = "";
      busy = true; controls();
      try {
        await request("row_hp", {room_id:room.room_id, row:row.id, healing, amount:value});
        sent = true;
        const said = (healing ? "Healed " + shownName(row) + " by " : "Sent " + shownName(row) + " ") + value + (healing ? "." : " damage.") + " It's on their sheet.";
        if (compact) status.textContent = said; else playerNote = {row:row.id, text:said};
      } catch (error) {
        draft.amount = typed;
        if (compact) note.textContent = error.message; else playerNote = {row:row.id, text:error.message};
      } finally { await refresh(); busy = false; controls(); }
      if (sent) done?.();
    };
    const heal = hpButton("Heal", "heal");
    heal.onclick = () => apply(true);
    box.onsubmit = event => { event.preventDefault(); apply(false); };
    const actions = make("div", null, "dm-hp-actions");
    actions.append(hpButton("Damage", "damage", "submit"), heal);
    box.append(amount, actions, note);
    return box;
  }
  // Timed conditions (R77): each counts the start or end of a chosen creature's turn, like the
  // player sheet's turn effects. Ended ones stay until the DM clears them.
  const conditionClass = name => "dm-tag " + (/^concentrat/i.test(name) ? "dm-concentration" : "dm-condition");
  const CONDITIONS = ["Blinded","Charmed","Deafened","Frightened","Grappled","Hexed","Incapacitated","Invisible","Paralyzed","Petrified","Poisoned","Prone","Restrained","Stunned","Unconscious","Concentrating"];
  let timerDraft = {name:"", remaining:"1", ends:"end", anchor:""};
  function timerLabel(timer, rows) {
    if (!timer.remaining) return timer.name + " · ended";
    if (timer.remaining > 1) return timer.name + " · " + timer.remaining + " turns";
    const anchor = timer.anchor && rows.find(r => r.id === timer.anchor);
    return timer.name + " · until " + (timer.ends === "start" ? "start of " : "end of ") + (anchor ? shownName(anchor) + "'s" : "its") + " turn";
  }
  function timerTags(row) {
    const rows = room.combat.rows;
    const tags = make("div", null, "dm-tags dm-timers");
    for (const timer of row.enemy.timers || []) {
      const tag = withConditionRule(make("span", null, conditionClass(timer.name) + " dm-timer" + (timer.remaining ? "" : " dm-timer-ended")), timer.name);
      const mark = conditionIcon(timer.name);
      if (mark) tag.append(mark);
      tag.append(make("span", timerLabel(timer, rows)));
      const remove = make("button", "×", "dm-timer-remove");
      remove.type = "button";
      remove.disabled = busy;
      remove.setAttribute("aria-label", "Clear " + timer.name);
      remove.onclick = () => change({kind:"remove_timer", id:row.id, timer:timer.id});
      tag.append(remove);
      tags.append(tag);
    }
    return tags;
  }
  // Untimed conditions live in the enemy's comma-separated conditions text. One click adds or
  // clears one without opening Edit enemy.
  // At 0 HP a guest's Stable or Dead shows as how they are, not as a condition.
  const GUEST_STATES = /^(stable|dead)$/i;
  const shownConditions = row => conditionList(row.enemy).filter(c => !guestState(row) || !GUEST_STATES.test(c));
  const conditionList = enemy => String(enemy.conditions || "").split(/\s*,\s*/).filter(Boolean);
  async function setConditions(row, list) {
    const enemy = row.enemy;
    const next = {revealed:enemy.revealed, hp:enemy.hp, max_hp:enemy.max_hp, ac:enemy.ac};
    for (const name of ["name","alias","notes"]) next[name] = enemy[name] ?? "";
    next.conditions = list.join(", ");
    return change({kind:"enemy", id:row.id, score:row.score, enemy:next});
  }
  // R189: a condition the DM puts on a player's sheet, or takes off again. It travels as a buff
  // offer that applies itself, so the sheet, the map and the turn list all show it.
  async function sendOffer(command, failed) {
    try {
      await request("offer", {room_id:room.room_id, command_id:crypto.randomUUID(), command});
      return true;
    } catch (error) { status.textContent = failed + ": " + error.message; return false; }
  }
  async function sendCondition(row, name, dc) {
    if (turnReminders.sentTo(room, row.damage_recipient).some(hold => hold.name === name && (hold.waiting || playerHas(row, name) !== false))) return true;
    const amount = {grant_id:crypto.randomUUID(), condition:name.toLowerCase(), ...(dc && name === "Grappled" ? {escape_dc:dc} : {})};
    if (!await sendOffer({kind:"send", action_id:crypto.randomUUID(), recipient:row.damage_recipient, source:name, effect:{kind:"buff", amount}}, "Couldn't add " + name)) return false;
    await refresh();
    status.textContent = shownName(row) + " is " + name + (amount.escape_dc ? " (escape DC " + dc + ")" : "") + ". It's on their sheet.";
    return true;
  }
  async function endCondition(row, hold) {
    if (!await sendOffer({kind:"end_grant", grant_id:hold.grant}, "Couldn't clear " + hold.name)) return false;
    await refresh();
    status.textContent = "Cleared " + hold.name + " from " + shownName(row) + ".";
    return true;
  }
  // Whether a player's shared sheet shows a condition, or undefined when it shares none.
  function playerHas(row, name) {
    return room.members?.find(m => m.member_id === row.damage_recipient)?.inspection?.vitals?.conditions?.includes(name);
  }
  function dropSent(row, hold) {
    const remove = make("button", "×", "dm-timer-remove");
    remove.type = "button";
    remove.disabled = busy;
    remove.setAttribute("aria-label", "Clear " + hold.name + " from " + shownName(row));
    remove.onclick = () => endCondition(row, hold);
    return remove;
  }
  function playerConditions(row, vitals) {
    const fold = make("details", null, "dm-timer-add");
    fold.append(make("summary", "Add a condition"));
    const quick = make("div", null, "dm-condition-picks"), held = turnReminders.sentTo(room, row.damage_recipient);
    for (const name of [...QUICK_CONDITIONS.filter(name => name !== "Concentrating"), "Deafened", "Petrified"]) {
      const hold = held.find(hold => hold.name === name && (hold.waiting || playerHas(row, name) !== false)), own = !hold && vitals?.conditions?.includes(name);
      const pick = make("button", null, "dm-condition-pick");
      pick.append(conditionIcon(name), name);
      pick.type = "button";
      pick.disabled = busy || own;
      pick.setAttribute("aria-pressed", String(Boolean(hold || own)));
      pick.title = own ? "On their sheet already. They clear it there." : (hold ? "Clear " + name : "Put " + name + " on " + shownName(row) + "'s sheet") + "\n" + conditionRule(name);
      pick.onclick = () => hold ? endCondition(row, hold) : sendCondition(row, name);
      quick.append(pick);
    }
    fold.append(quick);
    return fold;
  }
  const QUICK_CONDITIONS = ["Prone","Grappled","Restrained","Frightened","Poisoned","Blinded","Charmed","Incapacitated","Stunned","Paralyzed","Invisible","Unconscious","Concentrating"];
  // How long a one-click condition lasts (playtest 5): pick it here, then click the condition.
  let lasting = "";
  const immunities = row => String(row.enemy?.template?.monster.stats.defenses?.condition_immunities || "").toLowerCase().split(/[,;]\s*/).map(name => name.trim()).filter(Boolean);
  function timerForm(row) {
    const rows = room.combat.rows;
    const fold = make("details", null, "dm-timer-add");
    fold.append(make("summary", "Add a condition"));
    const current = room.combat.running ? rows.find(r => r.id === room.combat.current) : null;
    const onOwnTurn = actsNow(row);
    // Each choice gives the count and whose turn counts it down, worked out from whose turn it is.
    const durations = [["", "Until you clear it", null],
      ["own", "Until the end of its next turn", {remaining:onOwnTurn ? 2 : 1, ends:"end"}]];
    if (current && !onOwnTurn) durations.push(["current", "Until the end of " + shownName(current) + "'s next turn", {remaining:2, ends:"end", anchor:current.id}]);
    durations.push(["minute", "1 minute (10 rounds)", {remaining:onOwnTurn ? 11 : 10, ends:"end"}]);
    if (!durations.some(([key]) => key === lasting)) lasting = "";
    const lastsLabel = make("label", null, "dm-lasts");
    lastsLabel.append(make("span", "Lasts"));
    const lasts = document.createElement("select");
    lasts.append(...durations.map(([key, label]) => new Option(label, key)));
    lasts.value = lasting;
    lasts.onchange = () => { lasting = lasts.value; paint(); };
    lastsLabel.append(lasts);
    const quick = make("div", null, "dm-condition-picks");
    const plain = name => name.toLowerCase().split(/\s*\(| on /)[0];
    const have = new Set(conditionList(row.enemy).map(plain));
    // R191: greyed, not blocked: some effects get past an immunity.
    const immune = new Set(immunities(row));
    const picks = [];
    function paint() {
      const timed = durations.find(([key]) => key === lasting)?.[2];
      for (const {pick, name, on} of picks) {
        const clearing = on && !timed;
        pick.setAttribute("aria-pressed", String(on));
        pick.title = (immune.has(name.toLowerCase()) ? "Immune to it. Press to add it anyway.\n" : "") + (clearing ? "Clear " + name : timed ? "Add " + name + ", " + lasts.selectedOptions[0].text.toLowerCase() : "Add " + name + " until you clear it" + "\n" + conditionRule(name));
      }
    }
    for (const name of QUICK_CONDITIONS) {
      const pick = make("button", null, "dm-condition-pick" + (name === "Concentrating" ? " dm-concentration-pick" : ""));
      pick.append(conditionIcon(name), name);
      pick.type = "button";
      pick.disabled = busy;
      pick.classList.toggle("dm-immune", immune.has(name.toLowerCase()));
      const on = have.has(name.toLowerCase());
      picks.push({pick, name, on});
      pick.onclick = async () => {
        const timed = durations.find(([key]) => key === lasting)?.[2];
        if (timed) {
          const timer = {id:crypto.randomUUID(), name, ...timed};
          if (await change({kind:"add_timer", id:row.id, timer}))
            status.textContent = "Added " + name + " to " + shownName(row) + ", " + lasts.selectedOptions[0].text.toLowerCase() + ".";
          return;
        }
        const list = conditionList(row.enemy);
        const next = on ? list.filter(c => plain(c) !== name.toLowerCase()) : [...list, name];
        if (await setConditions(row, next)) status.textContent = (on ? "Cleared " : "Added ") + name + (on ? " from " : " to ") + shownName(row) + ".";
      };
      quick.append(pick);
    }
    paint();
    fold.append(lastsLabel, quick);
    // Anything else: another condition, or a count the list doesn't cover.
    const custom = make("details", null, "dm-timer-custom");
    custom.append(make("summary", "Other condition or count"));
    const form = make("form", null, "dm-timer-form");
    const name = Object.assign(document.createElement("input"), {required:true, maxLength:60, value:timerDraft.name, placeholder:"Condition"});
    name.setAttribute("aria-label", "Timed condition");
    name.setAttribute("list", "dm-condition-names");
    const list = document.createElement("datalist");
    list.id = "dm-condition-names";
    list.append(...CONDITIONS.map(c => new Option(c)));
    const count = Object.assign(document.createElement("input"), {type:"number", required:true, min:1, max:1000, value:timerDraft.remaining});
    count.setAttribute("aria-label", "Turns");
    const ends = document.createElement("select");
    ends.setAttribute("aria-label", "Counts at");
    ends.append(new Option("× end of turn", "end"), new Option("× start of turn", "start"));
    ends.value = timerDraft.ends;
    const anchor = document.createElement("select");
    anchor.setAttribute("aria-label", "Whose turn");
    anchor.append(new Option("its own", ""), ...rows.filter(r => r.id !== row.id).map(r => new Option(shownName(r) + "'s", r.id)));
    anchor.value = rows.some(r => r.id === timerDraft.anchor && r.id !== row.id) ? timerDraft.anchor : "";
    const keep = () => Object.assign(timerDraft, {name:name.value, remaining:count.value, ends:ends.value, anchor:anchor.value});
    for (const input of [name, count, ends, anchor]) input.addEventListener("input", keep);
    const add = make("button", "Add");
    add.disabled = busy;
    form.onsubmit = async event => {
      event.preventDefault();
      keep();
      const timer = {id:crypto.randomUUID(), name:name.value.trim(), remaining:count.valueAsNumber, ends:ends.value};
      if (anchor.value) timer.anchor = anchor.value;
      if (await change({kind:"add_timer", id:row.id, timer})) {
        timerDraft = {name:"", remaining:"1", ends:timerDraft.ends, anchor:""};
        status.textContent = "Added " + timer.name + " to " + shownName(row) + ".";
      }
    };
    form.append(name, list, count, ends, anchor, add);
    custom.append(form, make("small", "Counts down each time the chosen turn starts or ends, and with each round of advanced time. \"Until the end of its next turn\", added on its own turn, is 2.", "dm-muted"));
    fold.append(custom);
    return fold;
  }
  // Enemies of one kind: the same monster template, or the same name without its number.
  const kindOf = row => row?.enemy?.template?.monster?.name || String(row?.enemy?.name || "").replace(/\s+\d{1,3}$/, "");
  const groupOf = row => !isFoe(row) ? [] : (room?.combat?.rows || []).filter(r => isFoe(r)
    && kindOf(r) === kindOf(row) && Boolean(r.enemy.revealed) === Boolean(row.enemy.revealed) && isUnseen(r) === isUnseen(row));
  // Whether this enemy takes one turn with others of its kind, or would if they weren't split.
  const shares = row => isFoe(row) && Boolean(row.with || row.group || row.enemy.apart
    && room.combat.rows.some(r => r.id !== row.id && isFoe(r) && r.enemy.apart && r.score === row.score && kindOf(r) === kindOf(row)));
  let sceneActor;
  const actionRow = () => sceneActor ? room.combat.rows.find(row=>row.id === sceneActor) : selected();
  const renderActions = setupMonsterActions(el, change, id => { order.value = id; controls(); }, openGroup, tellGuests, castFocus);

  // Only a table with its map open needs to hear about the map.
  const mapPlaces = () => document.querySelector("[data-linked=true]") ? " Owlbear puts the tokens where they were saved." : "";
  // What the status line says belongs to the turn it was said in.
  const turnNow = () => room?.combat?.running ? room.combat.round + "/" + room.combat.current : "";
  let saidIn = "";
  new MutationObserver(() => { saidIn = turnNow(); }).observe(status, {childList:true});
  function controls() {
    const board = room?.combat;
    if (!board) return;
    if (!busy && saidIn && status.textContent && saidIn !== turnNow()) status.textContent = "";
    const row = selected(), enemy = row?.enemy, foe = isFoe(row);
    const index = board.rows.indexOf(row);
    const allowed = {start:!board.running && board.rows.length, next:board.running, end:board.running,
      move_up:index > 0 && row.score === board.rows[index-1].score, correct:board.running && row,
      edit:enemy, duplicate:foe, reveal:foe, reveal_group:foe, when_seen:foe, when_seen_group:foe, together:shares(row), remove:enemy || Boolean(row?.lair || row?.damage_recipient), group:foe,
      add_lair:true, new:!board.running};
    for (const b of panel.querySelectorAll("[data-edit]")) b.disabled = busy || !allowed[b.dataset.edit];
    // UX rework C: with "Screen that follows the fight" on, the panel shows one phase's tools
    // (set-up, fight, after) and hides, rather than greys, a tool that can't act right now.
    for (const b of panel.querySelectorAll("[data-edit]")) b.classList.toggle("dm-cannot", !allowed[b.dataset.edit]);
    const ended = Boolean(board.ended) && board.rows.some(r => isFoe(r) || r.lair);
    panel.dataset.phase = board.running ? "fight" : ended ? "after" : "setup";
    document.body.toggleAttribute("data-fight-view", Boolean(board.running && dmSettings.get("focusedScreen")));
    panel.toggleAttribute("data-focused", Boolean(dmSettings.get("focusedScreen")));
    const startButton = panel.querySelector(".dm-turn-controls [data-edit=start]"), bigStart = dmSettings.get("focusedScreen") && !board.running;
    startButton.classList.toggle("dm-primary", Boolean(bigStart));
    startButton.classList.toggle("dm-secondary", !bigStart);
    el("dm-after").hidden = !ended;
    if (ended) {
      const down = board.rows.filter(r => isHostile(r) && r.enemy.hp === 0).length, left = standing().length, gone = board.rows.filter(isGone).length;
      el("dm-after-line").textContent = (down ? down + (down === 1 ? " enemy down" : " enemies down") : "") + (down && left ? ", " : "") + (left ? left + " still standing" : "") + (gone ? (down || left ? ", " : "") + gone + " fled or surrendered" : "") + ". Clear the field when you're ready for the next one.";
    }
    for (const b of panel.querySelectorAll("[data-after-rest]")) b.hidden = el("dm-rest").hidden;
    // R113: once the last enemy falls, one click ends the fight, which opens the recap (R101).
    const enemies = board.rows.filter(isFoe);
    el("dm-victory-end").textContent = dmSettings.get("recapPopup") ? "End encounter and show the recap" : "End encounter";
    el("dm-victory").hidden = !(board.running && enemies.length && !board.waves?.length && enemies.every(r => r.stance || r.enemy.hp === 0 && !turnReminders.mayRegenerate(r.enemy)));
    // The turn buttons are set first, so a fault drawing the monster actions can't leave
    // Start or Next Turn stuck disabled (playtest 5).
    try { renderActions(room, actionRow(), busy); }
    catch (error) { console.error(error); status.textContent = "Couldn't show the monster actions: " + error.message; }
    el("dm-export-encounter").disabled = busy || !board.rows.length;
    el("dm-group-open").disabled = busy || !board.rows.some(tickable);
    el("dm-group-open").classList.toggle("dm-cannot", !board.rows.some(tickable) || !board.running);
    el("dm-import-open").disabled = busy || board.running;
    el("dm-advance").hidden = !board.running;
    const statBlock = el("dm-instance-stat-block");
    statBlock.hidden = !enemy?.template;
    renderMonsterStatBlock(statBlock.querySelector("div"), enemy?.template);
    el("dm-stat-traits").textContent = (enemy?.template?.monster.stats.traits || []).map(trait => trait.name.replace(/\s*\(.*\)$/, "")).join(" · ");
    // R95: one click for every enemy of the same kind still in the selected one's state.
    const group = groupOf(row);
    const groupButton = panel.querySelector("[data-edit=reveal_group]");
    groupButton.hidden = group.length < 2;
    groupButton.querySelector(".dm-label").textContent = group.length < 2 ? "Reveal all"
      : (enemy.revealed ? "Hide every " : "Reveal every ") + kindOf(row) + " (" + group.length + ")";
    // R265: only while the map can tell, or to take it back.
    const canWait = foe && !enemy.revealed && Boolean(room.owlbear_sight || isUnseen(row));
    const waits = panel.querySelector("[data-edit=when_seen]"), waitsGroup = panel.querySelector("[data-edit=when_seen_group]");
    waits.hidden = !canWait;
    waits.querySelector(".dm-label").textContent = isUnseen(row) ? "Keep hidden" : "Show when seen";
    waitsGroup.hidden = !canWait || group.length < 2;
    if (!waitsGroup.hidden) waitsGroup.querySelector(".dm-label").textContent = (isUnseen(row) ? "Keep every " + kindOf(row) + " hidden" : "Show every " + kindOf(row) + " when seen") + " (" + group.length + ")";
    const together = panel.querySelector("[data-edit=together]");
    together.hidden = !shares(row);
    together.querySelector(".dm-label").textContent = enemy?.apart ? "Act together again" : "Give each its own turn";
    const reveal = panel.querySelector("[data-edit=reveal]");
    reveal.querySelector(".dm-label").textContent = enemy?.revealed ? "Hide" : "Reveal";
    panel.querySelector("[data-edit=remove] .dm-label").textContent = row?.lair ? "Remove lair turn" : row && !foe ? "Remove from encounter" : "Remove enemy";
    panel.querySelector("[data-edit=edit] span").textContent = row?.guest ? "Edit player" : "Edit enemy";
    panel.querySelector("[data-edit=add_lair] .dm-label").textContent = foe && !lairOf(row) ? "Add lair turn for " + shownName(row) : "Add blank lair turn";
    reveal.querySelector("use").setAttribute("href", enemy?.revealed ? "#gi-invisible" : "#gi-eyeball");
    el("dm-advance").querySelector("button").disabled = busy || !board.running;
    if (board.running || !unrolled().length && !unrolledGuests().length) startCheck.hidden = true;
    if (!board.running) endCheck.hidden = true;
    // A greyed Start beside a running fight read as "can't start" (playtest 5): show it only
    // when there's something to start, and say the fight is on otherwise.
    panel.querySelector("[data-edit=start]").hidden = board.running;
    for (const button of saveForm.querySelectorAll("button"))
      button.disabled = busy || (button.value === "prepared" && !enemies.length);
    renderReroll();
    renderEnemyCard(row);
    latestUndo();
    renderHpUndo();
    renderTurnUndo();
    renderHistory();
    renderTurns();
    renderReminders();
    scene?.update(!panel.hidden);
  }

  // A player's edit in the same moment makes the room refuse the DM's. The press still means
  // what it meant if nothing it was aimed at has moved, so it goes again on the newer order.
  function stillMeant(edit, before, now) {
    if (!now || now.id !== before.id) return false;
    if (["running", "current", "round"].some(key => now[key] !== before[key]) || Boolean(now.rolling) !== Boolean(before.rolling)) return false;
    const row = combat => JSON.stringify(combat.rows.find(item => item.id === edit.id) ?? null);
    return !edit.id || row(now) === row(before);
  }
  async function sendFresh(base, edit) {
    for (let attempt = 1; ; attempt++) {
      try { return await send(base, edit); }
      catch (error) {
        if (attempt === 4 || !/^Initiative changed/.test(error.message)) throw error;
        await refresh();
        if (room?.room_id !== base.room_id || !stillMeant(edit, base.combat, room.combat)) throw error;
        base = room;
      }
    }
  }
  async function change(edit, base = room) {
    if (busy || !base?.combat) return false;
    if (leaving) {
      const latest = base === room;
      if (!await leaveInit()) return false;
      if (latest) base = room;
    }
    busy = true; controls();
    try {
      await sendFresh(base, edit);
      // Putting the turn right by hand, or loading a fight, ends nobody's turn.
      if (["correct", "load", "import", "start"].includes(edit.kind)) { turnJumped = true; table.jump(); }
      if (edit.kind === "undo_turn") { turnUndone = true; table.jump(true); }
      if (edit.action?.kind === "record") struck(edit);
      status.textContent = edit.kind === "correct" ? "Turn corrected. Each owner can adjust committed effects and turn actions on their sheet." : "";
      return true;
    } catch (error) {
      status.textContent = error.message;
      form.querySelector("[role=status]").textContent = error.message;
      if (files.open) filesStatus.textContent = error.message;
      return false;
    } finally { await refresh(); saidIn = turnNow(); busy = false; controls(); }
  }

  // Refresh first so an add from a dialog that sat open uses the latest revision.
  setupMonsterLibrary(request, async edit => {
      // R263: on the plan page the library fills the fight being planned.
      if (maps.takes(edit)) return true;
      await refresh();
      return change(edit);
    },
    // The same name in another pack, such as the other edition's Wolf, is another kind.
    (name, pack) => tableRules.is("reinforcements", "group") ? room?.combat?.rows.find(row => isFoe(row) && kindOf(row) === name
      && (!row.enemy.template || row.enemy.template.pack.id === pack))?.score : null);
  const maps = setupDmMaps({request, change, room: () => room, difficultyOf: enemies => table.difficultyOf(enemies), party: next => table.party(next), say: text => { status.textContent = text; }});
  if (typeof setupDmRules === "function") setupDmRules(request);
  const table = setupDmTable({change, shownName, status, spellText, saveBonus, saveRules, resistance, resistLabel, resist, addCondition, conditionsOf: enemy => [...conditionList(enemy), ...(enemy.timers || []).filter(t => t.remaining).map(t => t.name)]});
  // Remember whether the DM keeps the selected enemy's stat block open.
  const statBlockDetails = el("dm-instance-stat-block");
  try { statBlockDetails.open = localStorage.getItem("aurora-dm-stat-block-open") === "true"; } catch {}
  statBlockDetails.addEventListener("toggle", () => {
    try { localStorage.setItem("aurora-dm-stat-block-open", String(statBlockDetails.open)); } catch {}
  });
  // The status line holds one line so the turn list never moves; the title has the rest.
  new MutationObserver(() => { status.title = status.textContent; }).observe(status, {childList:true});
  // Selection sync with Owlbear (R95): picking a row selects its token on the map.
  order.onchange = () => selectRow(order.value);
  function selectRow(id) {
    order.value = id;
    controls();
    if (room?.owlbear_selected) request("owlbear_select", {row: order.value || null}).catch(() => {});
  }

  // R122: project only the initiative fields this private DM view needs. Re-evaluate
  // player consent on every snapshot, including changes without a combat revision.
  const responseNodes = ["dm-areas","dm-calls","dm-zones","dm-concentration"].map(el);
  // What the parchment needs to show a monster rule, with the same readiness as Preview action.
  function sceneRule(row, rule, board) {
    const state = row.actions, policy = rule.policy, counter = rule.counter || {};
    const current = actsNow(row);
    const ready = !counter.spent && counter.remaining !== 0 && (policy.cost === "manual"
      || policy.cost === "legendary" && state.legendary_left >= policy.legendary
      || policy.cost === "reaction" && state.reaction
      || current && ["action", "bonus"].includes(policy.cost) && state[policy.cost]);
    return {id:rule.id, name:rule.name, cost:policy.cost, ready:Boolean(ready),
      uses:policy.uses == null ? null : [counter.remaining, policy.uses]};
  }
  // Using a rule from the parchment opens the same Preview action form, which the scene reads as a letter.
  function sceneUse(id, ruleId, target) {
    const board = room?.combat;
    const actor = board?.rows.find(row => row.id === id && row.enemy && row.actions);
    if (room?.ended || !actor || busy) return false;
    const reset = () => {
      if (sceneActor !== id) return;
      sceneActor = null;
      renderActions.aim(null);
      if (room?.combat) renderActions(room,selected(),busy);
    };
    sceneActor = id;
    renderActions(room,actor,busy);
    renderActions.aim(() => target()?.id);
    const picker = el("dm-action-rule");
    picker.value = ruleId;
    picker.dispatchEvent(new Event("change"));
    const dialog = el("dm-action-dialog");
    if (picker.value === ruleId && !el("dm-preview-action").disabled) el("dm-preview-action").click();
    if (!dialog.open) { reset(); return "That action is not ready."; }
    dialog.addEventListener("close", reset, {once:true});
    return true;
  }
  function recentEvents() {
    return (room.combat.log || []).slice(-40).map(entry => {
      const source = entry.by?.name;
      const target = entry.to?.name;
      const amount = [entry.amount,entry.temp ? "temporary HP" : entry.kind === "heal" ? "HP restored" : "damage"].join(" ");
      const what = {
        damage:[target,amount,entry.what], heal:[target,amount,entry.what], down:[entry.who?.name,"Down"],
        spell:[entry.spell, (entry.to?.map?.(one => one.name) || []).join(", ")], reaction:["Reaction",entry.note], lair:["Lair",entry.action]
      }[entry.kind] || [];
      return {round:entry.round,label:[source,...what].filter(Boolean).join(" · ")};
    });
  }
  const scene = window.roundtableScenes?.connect({
    role:"dm", settings:el("dm-settings"), anchor:el("dm-settings-open"),
    project() {
      const board = room.combat;
      const rows = board.rows.map(row => {
        // acts: the rest of a group that shares the turn lights up with it (R242).
        const base = {id:row.id, name:shownName(row), score:row.score, shared:row.shared?.join(", "), ...(row.id !== board.current && actsNow(row) ? {acts:true} : {})};
        if (row.lair) return {...base, kind:"Lair", skipped:lairSkipped(row)};
        const enemy = row.enemy;
        if (row.guest) return {...base, kind:"Player", guest:true, look:row.name, hp:enemy.hp, max:enemy.max_hp, ac:enemy.ac,
          conditions:[...shownConditions(row), ...(enemy.timers || []).filter(timer => timer.remaining).map(timer => timer.name)].join(", "),
          ...(guestState(row) ? {deathSaves:{successes:0, failures:0, stable:guestState(row) === "Stable", dead:guestState(row) === "Dead"}} : {})};
        if (enemy) return {...base, kind:"Enemy", hp:enemy.hp, max:enemy.max_hp, ac:enemy.ac,
          actions:Boolean(row.actions), budget:row.actions && [row.actions.action,row.actions.bonus,row.actions.reaction],
          rules:row.actions?.rules.map(rule => sceneRule(row, rule, board)),
          conditions:[STANCES[row.stance], enemy.conditions, ...(enemy.timers || []).filter(timer => timer.remaining).map(timer => timer.name)].filter(Boolean).join(", "), revealed:Boolean(enemy.revealed), skipped:skipsTurn(row), out:Boolean(row.stance)};
        if (!row.damage_recipient) return {...base, kind:"Companion"};
        const vitals = room.members?.find(m => m.member_id === row.damage_recipient)?.inspection?.vitals;
        // R233: a scene shows no count of secret death saves.
        const shared = vitals?.death_saves, saves = shared && (shared.stable || shared.dead || !tableRules.is("deathSaves", "secret")) ? shared : null;
        return {...base, look:row.name, kind:"Player", hp:vitals?.current_hp, max:vitals?.max_hp, temp:vitals?.temporary_hp,
          ac:vitals?.effective_ac, conditions:vitals?.conditions?.join(", "), concentration:vitals?.concentration,
          ...(saves ? {deathSaves:{successes:saves.successes || 0, failures:saves.failures || 0, stable:Boolean(saves.stable), dead:Boolean(saves.dead)}} : {})};
      });
      // R127: companions stand beside their owners. One with its own initiative keeps its row and
      // names its owner; one that acts on its owner's turn has no row, so it is listed as a rider.
      const ownerOf = new Map(board.rows.filter(row => row.damage_recipient).map(row => [row.member_id, row.id]));
      const riders = [];
      rows.forEach((item, k) => {
        const row = board.rows[k];
        if (item.kind === "Companion" && ownerOf.has(row.member_id)) item.owner = ownerOf.get(row.member_id);
        if (item.kind === "Player") (row.shared || []).forEach((name, n) => riders.push({id:row.id + "/companion/" + n, name, kind:"Companion", owner:row.id}));
      });
      return {encounter:board.id, revision:board.revision, rows, riders, phase:panel.dataset.phase, round:board.round,
        acting:board.running ? board.current : null, next:board.running ? board.next : null, busy, canRest:!el("dm-rest").hidden,
        attention:responseNodes.some(node => !node.hidden)};
    },
    // R125: the scenes that read letters see the room's own reply cards as letters.
    prompts:[{selector:"#dm-call-list > *", kind:"attack"}, {selector:"#dm-area-list > *", kind:"save"},
      {selector:"#dm-zone-list > *", kind:"save"}, {selector:"#dm-concentration > li", kind:"conc"},
      {selector:"#dm-reminders > .dm-reminder", kind:"note"}],
    // A monster's action letter asks only for the target, the table's outcome and the damage:
    // the Roll for me switch, the rules text, roll totals, dice and private notes stay on the dashboard.
    plain:["#dm-roll-for-me", ".dm-shared-roll > button", "#dm-action-dialog .dm-rule-text:not([role=status])",
      "#dm-action-dialog fieldset > p", "#dm-action-dialog fieldset > div", "#dm-action-dialog details.dm-more",
      '#dm-action-dialog label:has(> input[aria-label="Attack roll"])', "#dm-area-list tr:has(> th)",
      // A reminder's own damage arrives filled in, so its form asks only what was rolled and who it hits.
      ".dm-reminder-mute", ".dm-reminder-list", "#dm-group label:has(> [name=by])", "#dm-group .dm-group-use", "#dm-group .dm-group-quick",
      "#dm-group .dm-custom-hint", "#dm-group-details:has([name=amount]:valid)"].join(", "),
    news:() => el("dm-initiative-status")?.textContent.trim() || "",
    history:recentEvents,
    recap:() => room?.combat && !room.combat.running && typeof fightRecap === "function" ? fightRecap(room.combat.log, room.combat.round) : null,
    use:(id, ruleId, {target}) => sceneUse(id, ruleId, target),
    tools(action, id, folio, {target, rowFor}) {
      if (room?.ended || !room?.combat || busy) return false;
      const board = room.combat;
      if (action === "history") folio.history(board.id, recentEvents, "Combat history");
      else if (action === "responses") folio.replies(board.id,responseNodes);
      else if (action === "actions") {
        const actor = board.rows.find(row => row.id === id && row.enemy && row.actions);
        if (!actor) return false;
        folio.show(rowFor(id).name,board.id,({body,borrow,close,onClose}) => {
          const context = document.createElement("p");
          context.className = "folio-state";
          body.append(context);
          sceneActor = id;
          onClose(() => {
            if (el("dm-action-dialog").open) el("dm-action-dialog").close();
            sceneActor = null;
            renderActions.aim(null);
            if (room?.combat) renderActions(room,selected(),busy);
          });
          borrow(el("dm-monster-actions"));
          renderActions(room,actor,busy);
          renderActions.aim(() => target()?.id);
          return () => {
            if (!actionRow()?.actions) return close();
            const turn = actsNow(actionRow()) ? "Acting" : "Off turn";
            context.textContent = [turn, target() && "Target · "+target().name].filter(Boolean).join("   /   ");
          };
        });
      } else return false;
      return true;
    },
    async dispatch(action, id, amount, detail) {
      const board = room?.combat;
      if (!board || room.ended || busy) return false;
      if (action === "classic") return "classic";
      // The same party rest call as Classic's Long rest / Short rest buttons (R90).
      if (action === "rest") {
        const call = el("dm-rest").querySelector("[data-party-rest=" + (detail.kind === "long" ? "long" : "short") + "]");
        if (board.running || el("dm-rest").hidden || !call || call.disabled) return "No players at the table to rest.";
        call.click();
        return true;
      }
      if (action === "next") return board.running && board.current === id && change({kind:"next"});
      if (action === "end") {
        const foes = board.rows.filter(isFoe);
        return board.running && foes.length > 0 && foes.every(item => item.stance || item.enemy.hp === 0) && change({kind:"end"});
      }
      // The scene's bell starts a fight that is set up; Classic's Start still handles missing initiative.
      if (action === "start") {
        if (board.running || !board.rows.length) return false;
        const waiting = [...unrolled().map(member => member.name), ...unrolledGuests().map(guest => guest.enemy.name)];
        if (waiting.length) return "Waiting for initiative from " + waiting.join(", ") + ". Classic can start without them.";
        return change({kind:"start"});
      }
      const row = board.rows.find(item => item.id === id);
      if (!row) return false;
      if (action === "card") {
        selectRow(id);
        requestAnimationFrame(() => el("dm-enemy-detail").scrollIntoView({block:"nearest"}));
        return "classic";
      }
      if (!row.enemy) {
        // A player's HP: the same room write as Damage and Heal on their card here.
        if (!row.damage_recipient || !["damage","heal"].includes(action) || !Number.isInteger(amount) || amount < 1 || amount > 100000) return false;
        busy = true; controls();
        try {
          await request("row_hp", {room_id:room.room_id, row:row.id, healing:action === "heal", amount});
          status.textContent = (action === "heal" ? "Healed " + shownName(row) + " by " : "Sent " + shownName(row) + " ") + amount + (action === "heal" ? "." : " damage.") + " It's on their sheet.";
          return true;
        } catch (error) {
          status.textContent = error.message;
          return false;
        } finally { await refresh(); busy = false; controls(); }
      }
      if (action === "reveal") return isFoe(row) && change({kind:"reveal", id, revealed:!row.enemy.revealed});
      if (!["damage","heal"].includes(action) || !Number.isInteger(amount) || amount < 1 || amount > 100000 || row.enemy.hp == null) return false;
      return (await applyEnemyHp(row, action === "damage" ? -amount : amount)) != null;
    }
  });
  let mapSeq = null;
  function followMap() {
    const picked = room?.owlbear_selected;
    if (!picked || picked.seq === mapSeq) return;
    const first = mapSeq === null;
    mapSeq = picked.seq;
    if (first || picked.by !== "map" || !room.combat?.rows.some(r => r.id === picked.row) || order.value === picked.row) return;
    order.value = picked.row;
    controls();
  }
  panel.addEventListener("click", async event => {
    const kind = event.target.closest("[data-edit]")?.dataset.edit;
    if (!kind || busy) return;
    // New enemies come from the library or the Custom enemy form (R99); this edits one.
    if (kind === "edit") {
      await refresh();
      if (!room?.combat || dialog.open) return;
      const row = selected();
      if (!row?.enemy) return;
      if (row.guest) return openGuest(row.id);
      editing = {room, id:row.id};
      const enemy = row.enemy;
      form.reset();
      for (const name of ["name","alias","hp","max_hp","ac","conditions","notes"])
        form.elements[name].value = enemy[name] ?? "";
      form.elements.revealed.checked = Boolean(enemy.revealed);
      form.elements.score.value = row.score;
      form.querySelector("[role=status]").textContent = "";
      dialog.showModal();
      return;
    }
    const row = selected();
    if (kind === "new") closeFiles();
    if (kind === "reveal") change({kind,id:row.id,revealed:!row.enemy.revealed});
    else if (kind === "when_seen") change({kind:"reveal",id:row.id,revealed:false,when_seen:!isUnseen(row)});
    else if (kind === "when_seen_group") {
      const when_seen = !isUnseen(row), ids = groupOf(row).map(r => r.id);
      for (const id of ids) if (!await change({kind:"reveal", id, revealed:false, when_seen})) break;
    }
    else if (kind === "reveal_group") {
      const revealed = !row.enemy.revealed, ids = groupOf(row).map(r => r.id);
      for (const id of ids) if (!await change({kind:"reveal", id, revealed})) break;
      status.textContent = (revealed ? "Revealed every " : "Hid every ") + kindOf(row) + " (" + ids.length + ").";
    }
    else if (kind === "remove" && row.damage_recipient) {
      dismiss(row.damage_recipient);
      change({kind,id:row.id});
    }
    else if (kind === "remove" && row.guest) benchGuest(row);
    else if (["remove","duplicate","move_up","group","correct"].includes(kind)) change({kind,id:row.id});
    else if (kind === "together") change({kind, id:row.id, together:Boolean(row.enemy.apart)});
    else if (kind === "add_lair") change(isFoe(row) && !lairOf(row) ? {kind, owner:row.id} : {kind});
    else if (kind === "end" && event.target.closest("#dm-victory-end") === null && standing().length) {
      const n = standing().length;
      el("dm-end-check-text").textContent = (n === 1 ? "1 enemy is" : n + " enemies are") + " still standing. End the fight anyway?";
      endCheck.hidden = false;
      el("dm-end-keep").focus();
    }
    else if (kind === "start") {
      const names = unrolled().filter(m => typedInit(m.member_id) === null).map(m => m.name);
      const guests = unrolledGuests().filter(guest => typedInit(guest.id) === null).map(guest => guest.enemy.name);
      if (!names.length && !guests.length) return start();
      const listed = list => list.length === 1 ? list[0] : list.slice(0, -1).join(", ") + " and " + list.at(-1);
      el("dm-start-check-text").textContent = [names.length ? listed(names) + (names.length === 1 ? " hasn't" : " haven't") + " sent initiative yet." : "",
        guests.length ? "No number typed for " + listed(guests) + (names.length ? ", so they stay out for now." : ".") : ""].filter(Boolean).join(" ");
      el("dm-start-anyway").textContent = names.length ? "Roll for them and start" : "Start without them";
      startCheck.hidden = false;
    }
    else if (kind === "next" && room.combat.rolling) { if (await sendRolls(typedRolls())) change({kind}); }
    else change({kind});
  });
  // R155: add or edit a player who isn't using the app.
  const guestDialog = el("dm-guest"), guestForm = el("dm-guest-form"), guestNote = guestForm.querySelector("[role=status]"), guestOut = el("dm-guest-out");
  let editingGuest = null;
  function openGuest(id) {
    if (!room?.combat || guestDialog.open) return;
    const row = id && room.combat.rows.find(r => r.id === id && r.guest);
    const enemy = row?.enemy || benched().find(guest => guest.id === id)?.enemy;
    editingGuest = enemy ? id : null;
    guestForm.reset();
    const f = guestForm.elements;
    if (enemy) {
      for (const name of ["name", "hp", "max_hp", "ac"]) f[name].value = enemy[name] ?? "";
      const known = [...f.class.options].find(option => option.value.toLowerCase() === (enemy.guest.class || "").toLowerCase());
      if (!known) f.class.append(new Option(enemy.guest.class, enemy.guest.class));
      f.class.value = known ? known.value : enemy.guest.class;
      f.passive_perception.value = enemy.guest.passive_perception ?? "";
      f.score.value = row ? row.score : "";
    }
    el("dm-guest-hp").hidden = !enemy;
    el("dm-guest-hint").hidden = Boolean(enemy);
    el("dm-guest-title").lastChild.textContent = enemy ? "Edit " + enemy.name : "Add a player";
    el("dm-guest-submit").querySelector("span").textContent = enemy ? "Save" : "Add player";
    guestOut.hidden = !enemy;
    guestOut.textContent = row ? "Take out of this fight" : "Remove " + (enemy?.name || "");
    delete guestOut.dataset.sure;
    guestHp();
    guestNote.textContent = "";
    guestDialog.showModal();
    f.name.focus();
  }
  // Without a maximum there is no HP to keep here.
  function guestHp() {
    const {hp, max_hp} = guestForm.elements;
    hp.disabled = max_hp.value === "";
  }
  guestForm.elements.max_hp.oninput = guestHp;
  async function benchGuest(row) {
    dismiss(row.id);
    const out = await change({kind:"remove", id:row.id});
    if (out) status.textContent = shownName(row) + " is out of this fight. Add them back under the turn order.";
    return out;
  }
  guestOut.onclick = async () => {
    const id = editingGuest, row = room?.combat?.rows.find(r => r.id === id && r.guest);
    if (row) { if (await benchGuest(row)) guestDialog.close(); else guestNote.textContent = status.textContent; return; }
    const name = benched().find(guest => guest.id === id)?.enemy.name;
    if (!guestOut.dataset.sure) {
      guestOut.dataset.sure = "true";
      guestOut.textContent = "Remove " + name + " for good?";
      return;
    }
    if (await change({kind:"forget_guest", id})) { guestDialog.close(); status.textContent = "Removed " + name + "."; }
    else guestNote.textContent = status.textContent;
  };
  el("dm-guest-open").onclick = () => openGuest();
  el("dm-guest-cancel").onclick = () => guestDialog.close();
  guestForm.onsubmit = async event => {
    event.preventDefault();
    const f = guestForm.elements, number = field => field.value === "" ? null : field.valueAsNumber;
    const name = f.name.value.trim(), max_hp = number(f.max_hp);
    if (!name) { f.name.focus(); return; }
    // A new player starts at full HP. Clearing Max HP while editing stops keeping it here.
    const hp = max_hp === null ? null : editingGuest ? number(f.hp) ?? max_hp : max_hp;
    if (hp > max_hp) { guestNote.textContent = "Current HP can't be more than max HP."; f.hp.focus(); return; }
    const others = [...room.combat.rows.filter(r => r.guest), ...benched()].filter(guest => guest.id !== editingGuest);
    if (!editingGuest && (room.members || []).some(member => member.member_id !== room.self_id && member.name.toLowerCase() === name.toLowerCase())) {
      guestNote.textContent = name + " has already joined with their own sheet. Give this one another name."; f.name.focus(); return;
    }
    if (others.some(guest => guest.enemy.name.toLowerCase() === name.toLowerCase())) { guestNote.textContent = "There is already a " + name + ". Give this one another name."; f.name.focus(); return; }
    await refresh();
    const edit = {kind:"guest", name, class:f.class.value || null, hp, max_hp, ac:number(f.ac), passive_perception:number(f.passive_perception), score:number(f.score)};
    if (editingGuest) edit.id = editingGuest;
    if (await change(edit)) guestDialog.close();
    else guestNote.textContent = status.textContent;
  };
  el("dm-roll").onclick = () => { form.elements.score.value = Math.floor(Math.random()*20)+1; };
  el("dm-cancel").onclick = () => dialog.close();
  form.onsubmit = async event => {
    event.preventDefault();
    const f = form.elements, enemy = {revealed:f.revealed.checked};
    for (const name of ["name","alias","conditions","notes"]) enemy[name] = f[name].value.trim();
    for (const name of ["hp","max_hp","ac"]) enemy[name] = f[name].value === "" ? null : f[name].valueAsNumber;
    if (await change({kind:"enemy",id:editing.id,score:f.score.valueAsNumber,enemy},editing.room)) dialog.close();
    else if (room?.combat?.id === editing.room.combat.id) {
      const row = snapshot => snapshot.combat.rows.find(r => r.id === editing.id);
      if (JSON.stringify(row(room)) === JSON.stringify(row(editing.room))) editing.room = room;
      else form.querySelector("[role=status]").textContent = "This enemy changed. Close and reopen its details to review the latest values.";
    }
  };
  // Files in the header: game time, rosters and encounter files. Each action closes it, so the
  // DM sees the result and the status line.
  const files = el("dm-files");
  function closeFiles() { if (files.open) files.close(); }
  el("dm-files-open").onclick = () => {
    renderSaved(room.combat);
    files.showModal();
  };
  el("dm-advance").onsubmit = event => {
    event.preventDefault();
    closeFiles();
    const f = event.target.elements;
    change({kind:"advance",amount:f.amount.valueAsNumber,rounds:f.unit.value === "rounds"});
  };
  const saveForm = el("dm-save"), filesStatus = el("dm-files-status");
  function resetSave() {
    filesStatus.textContent = "";
    delete saveForm.dataset.replace;
    for (const b of files.querySelectorAll("[data-confirm]")) {
      b.textContent = "Delete";
      delete b.dataset.confirm;
    }
  }
  saveForm.oninput = resetSave;
  files.addEventListener("close", resetSave);
  saveForm.onsubmit = async event => {
    event.preventDefault();
    const board = room.combat, input = saveForm.elements.name, name = input.value.trim();
    if (!name) { input.focus(); filesStatus.textContent = "Enter an encounter name."; return; }
    const prepared = event.submitter?.value === "prepared";
    const existing = board.save_details.find(saved => saved.name === name);
    const key = JSON.stringify([name, prepared, board.revision]);
    if (existing && saveForm.dataset.replace !== key) {
      saveForm.dataset.replace = key;
      const label = existing.kind === "roster" ? "roster" : "enemies";
      filesStatus.textContent = "Replace saved " + label + " “" + name + "”? Choose " + (prepared ? "Save enemies" : "Save roster") + " again to confirm.";
      return;
    }
    resetSave();
    const edit = {kind:"save", name, enemies_only:prepared};
    if (prepared) edit.spots = board.spots || {};
    if (await change(edit)) {
      input.value = "";
      closeFiles();
      status.textContent = "Saved " + name + "." + (prepared && !Object.keys(edit.spots).length && el("dm-owlbear-state")?.dataset.linked === "true" ? " No map positions linked." : "");
    }
  };
  el("dm-import-open").onclick = () => el("dm-import-encounter").click();
  // P10 portable encounters. The host owns the file; seats are re-paired explicitly on import.
  const importDialog = el("dm-encounter-import"), importForm = el("dm-encounter-import-form");
  let pendingEncounter;
  el("dm-export-encounter").onclick = async () => {
    closeFiles();
    try {
      const file = await request("export_encounter");
      const blob = new Blob([JSON.stringify(file, null, 1) + "\n"], {type:"application/json"});
      const url = URL.createObjectURL(blob), a = document.createElement("a");
      a.href = url;
      a.download = "encounter-" + new Date().toISOString().slice(0, 10) + ".json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      const spots = file.rows.filter(row => row.spot).length;
      status.textContent = "Exported the encounter" + (spots ? " with " + spots + (spots === 1 ? " map position" : " map positions") : "") + ". Players' names and past hits stay out of the file.";
    } catch (error) { status.textContent = error.message; }
  };
  el("dm-import-encounter").onchange = async event => {
    const file = event.target.files[0];
    event.target.value = "";
    closeFiles();
    if (!file) return;
    try {
      // The local helper accepts request bodies up to 1 MiB.
      if (file.size > 1000 * 1000) throw new Error("Encounter files are limited to 1 MB.");
      const encounter = JSON.parse(await file.text());
      if (encounter?.format !== "aurora-encounter" || !Array.isArray(encounter.rows))
        throw new Error("This file is not an exported encounter.");
      await refresh();
      if (!room?.combat || room.combat.running) throw new Error("End the current encounter before importing.");
      pendingEncounter = {encounter, room};
      const rows = encounter.rows, seats = rows.filter(r => r.actor?.kind === "player");
      const enemies = rows.filter(r => r.actor?.kind === "enemy" && !r.actor.enemy?.guest).length;
      const guests = rows.filter(r => r.actor?.enemy?.guest).length;
      const spots = rows.filter(r => r.spot).length;
      const current = rows.find(r => r.id === encounter.current);
      const currentName = current && (current.actor.enemy ? current.actor.enemy.alias || current.actor.enemy.name : current.actor.name);
      el("dm-encounter-import-summary").textContent = [
        enemies + (enemies === 1 ? " enemy" : " enemies"), seats.length + guests ? (seats.length + guests) + (seats.length + guests === 1 ? " player" : " players") : "",
        spots ? spots + " placed on the map" : "",
        encounter.round > 1 || currentName ? "Round " + encounter.round : "", currentName ? currentName + "'s turn" : ""
      ].filter(Boolean).join(" · ");
      const players = (room.members || []).filter(m => m.member_id !== room.self_id);
      const box = el("dm-encounter-seats");
      el("dm-encounter-seats-hint").hidden = !seats.length;
      box.replaceChildren(...seats.map(seat => {
        const label = document.createElement("label");
        const companions = seat.actor.companions.map(c => c.name);
        label.append(make("span", seat.actor.name + (companions.length ? " (with " + companions.join(", ") + ")" : "")));
        const select = document.createElement("select");
        select.dataset.seat = seat.id;
        select.append(new Option("Leave out", ""), ...players.map(m => new Option(
          m.name + (players.some(o => o !== m && o.name === m.name) ? " · " + m.member_id.slice(0, 8) : ""), m.member_id)));
        // Guess: prefill only an unambiguous same-name player. The DM still confirms every seat.
        const same = players.filter(m => m.name === seat.actor.name);
        if (same.length === 1) select.value = same[0].member_id;
        label.append(select);
        return label;
      }));
      importForm.querySelector("[role=status]").textContent = "";
      el("dm-encounter-import-confirm").textContent = room.combat?.rows.length ? "Replace current encounter" : "Load this fight";
      importDialog.showModal();
    } catch (error) { status.textContent = error.message; }
  };
  el("dm-encounter-import-cancel").onclick = () => importDialog.close();
  importForm.onsubmit = async event => {
    event.preventDefault();
    const seats = {}, chosen = new Set();
    for (const select of el("dm-encounter-seats").querySelectorAll("select")) {
      if (!select.value) continue;
      if (chosen.has(select.value)) {
        importForm.querySelector("[role=status]").textContent = "Pair each player with at most one seat.";
        return;
      }
      chosen.add(select.value);
      seats[select.dataset.seat] = select.value;
    }
    if (await change({kind:"import", encounter:pendingEncounter.encounter, seats}, room)) {
      importDialog.close();
      status.textContent = "Imported the encounter." + (pendingEncounter.encounter.rows.some(row => row.spot) ? mapPlaces() : "") + " Review the order, then Start encounter.";
    } else importForm.querySelector("[role=status]").textContent = status.textContent;
  };

  // Area spells (O5). The caster sent rolled damage for confirmed targets. Assist rolls each
  // target's save, halves or zeroes damage on a success, and applies resistances, immunities and
  // vulnerabilities to the spell's damage type. The DM checks the table and presses Apply.
  const areaChoices = new Map();
  // Hidden enemies the DM added to a player's area: area ID to a set of row IDs. The caster's
  // sheet never lists hidden enemies, so only the DM can say one was caught in it.
  const areaExtra = new Map();
  let areasKey;
  const AREA_ROLLS = "aurora-dm-area-rolls";
  let areaRolls = {};
  try { areaRolls = JSON.parse(localStorage.getItem(AREA_ROLLS) || "{}"); } catch {}
  const title = text => text.charAt(0).toUpperCase() + text.slice(1);
  function saveBonus(row, ability) {
    const want = [ability, ability.slice(0, 3)];
    const find = map => {
      const key = Object.keys(map || {}).find(k => want.some(w => k.toLowerCase().startsWith(w)));
      return key === undefined ? null : map[key];
    };
    if (row.enemy) {
      const stats = row.enemy.template?.monster.stats;
      if (!stats) return null;
      const save = stats.saves?.[title(ability)];
      if (Number.isInteger(save)) return save;
      const score = stats.abilities?.[title(ability)];
      return Number.isInteger(score) ? Math.floor((score - 10) / 2) : null;
    }
    const member = room.members?.find(m => m.member_id === row.damage_recipient);
    const details = member?.inspection?.details;
    const save = find(details?.saves) ?? find(member?.inspection?.vitals?.saves);
    if (Number.isInteger(save)) return save;
    const score = find(details?.ability_scores);
    return Number.isInteger(score) ? Math.floor((score - 10) / 2) : null;
  }
  // R175: every condition on an enemy, timed ones included, and what they do to a save.
  function allConditions(row) { return row?.enemy ? [...conditionList(row.enemy), ...(row.enemy.timers || []).filter(t => t.remaining).map(t => t.name)] : []; }
  function saveRules(row, ability, spell) {
    return monsterAssist.saveRules({stats: row.enemy?.template?.monster.stats, conditions: allConditions(row), ability, spell});
  }
  // R185: Legendary Resistance as {max, left}, for a creature that has it.
  function resistance(row) { return row?.enemy && row.actions?.resistance || null; }
  function resistLabel(row) { return "Succeed instead (" + resistance(row).left + " left)"; }
  function setResisted(row, left) {
    return change({kind:"monster_action", id:row.id, action:{kind:"resist", used:resistance(row).max - left}});
  }
  async function resist(row) {
    const left = resistance(row)?.left;
    if (!left || !await setResisted(row, left - 1)) return false;
    status.textContent = shownName(row) + " succeeds with Legendary Resistance. " + (left - 1) + " left.";
    return true;
  }
  function petrified(row) { return allConditions(row).some(name => /^petrified\b/i.test(name)); }
  // An ability check to break free: "strength", or "strength or dexterity" for the better one.
  // A listed skill already includes its ability.
  function checkBonus(row, ability, skill) {
    const stats = row.enemy?.template?.monster.stats;
    if (Number.isInteger(stats?.skills?.[skill])) return stats.skills[skill];
    const scores = ability.split(" or ").map(name => stats?.abilities?.[title(name)]).filter(Number.isInteger);
    return scores.length ? Math.floor((Math.max(...scores) - 10) / 2) : null;
  }
  // Spells are magical, so "from nonmagical attacks" clauses do not apply to them.
  // R105: the DM can mark their own group damage as not magical.
  // R112: two damage types are two parts. A save halves each part, then each part meets the
  // creature's own resistance, immunity or vulnerability, and the parts add up.
  function areaParts(area) {
    return [{amount: area.amount, type: area.damage_type}, ...(area.extra ? [{amount: area.extra.amount, type: area.extra.damage_type}] : [])];
  }
  function defense(row, area, type = area.damage_type) {
    return monsterAssist.defense(row.enemy?.template?.monster.stats.defenses, type, {magical: !area.nonmagical, petrified: petrified(row)});
  }
  function defenseNote(row, area) {
    return areaParts(area).map(part => {
      const met = defense(row, area, part.type);
      // R171: a player's weapon hit doesn't say whether the weapon is magical, so the DM is told.
      const plain = !area.dm && !area.save && met.qualified ? monsterAssist.defense(row.enemy?.template?.monster.stats.defenses, part.type, {magical: false, petrified: petrified(row)}).note : "";
      return plain && plain !== met.note ? plain + " unless magical" : met.note;
    }).filter(Boolean).join(", ");
  }
  function areaAmount(area, row, outcome) {
    if (outcome === "table") return 0;
    return areaParts(area).reduce((total, part) => {
      let amount = part.amount;
      if (outcome === "succeeded") amount = area.save?.on_success === "half" ? Math.floor(amount / 2) : 0;
      return total + defense(row, area, part.type).apply(amount);
    }, 0);
  }
  const rollNow = new Set();
  document.addEventListener("dm-settings-change", () => { areasKey = null; if (room?.combat) renderAreas(); });
  // Everyone in an area by row ID. Four wolves read as Wolf 1 to Wolf 4, in initiative order.
  function areaLabels(area) {
    const extra = areaExtra.get(area.id), seen = new Map();
    const named = room.combat.rows.filter(r => area.targets.includes(r.id) || extra?.has(r.id) || area.settled?.some(done => done.row === r.id));
    return new Map(named.map(row => {
      const twins = named.filter(other => other.name === row.name).length, n = (seen.get(row.name) || 0) + 1;
      seen.set(row.name, n);
      return [row.id, twins > 1 ? row.name + " " + n : row.name];
    }));
  }
  function renderAreas() {
    const board = room.combat;
    const pending = (board.areas || []).filter(area => !area.results);
    for (const id of areaExtra.keys()) if (!pending.some(area => area.id === id)) areaExtra.delete(id);
    // Who the map shows inside each pending area's template, for the hidden-enemy list.
    const insideOf = area => new Set((board.templates || []).find(t => t.id === area.template)?.inside || []);
    // Zone spells that start or enter a turn inside a lasting template are in dm-table.js.
    const key = JSON.stringify([pending, board.rows.map(r => [r.id, r.name, Boolean(r.enemy?.revealed), allConditions(r), resistance(r)?.left]), pending.map(area => [...insideOf(area)]),
      [...areaExtra].map(([id, rows]) => [id, [...rows]]), room.members?.map(m => [m.member_id, m.online, m.inspection?.details?.saves]), busy]);
    if (key === areasKey) return;
    areasKey = key;
    el("dm-areas").hidden = !pending.length;
    let rolled = false;
    el("dm-area-list").replaceChildren(...pending.map(area => {
      const box = make("article", null, "dm-area");
      const byRow = area.dm && board.rows.find(row => row.id === area.by);
      const caster = area.dm ? (byRow ? shownName(byRow) : "the DM") : board.rows.find(row => row.damage_recipient === area.member_id)?.name || "A player";
      const save = area.save ? " · " + title(area.save.ability) + " save DC " + area.save.dc + (area.save.on_success === "half" ? ", half on success" : ", none on success") : " · no save";
      const damageText = areaParts(area).map(part => part.amount + (part.type ? " " + part.type : "")).join(" + ") + (area.extra ? " (" + (area.amount + area.extra.amount) + ")" : "");
      box.append(make("p", area.spell + " from " + caster + " · " + damageText + " damage" + save, "dm-area-head"));
      const table = make("table");
      const head = make("tr");
      for (const label of ["Target", "Save", "Outcome", "Damage"]) head.append(make("th", label));
      table.append(head);
      const inputs = [];
      // R171: a player's own hit on one creature is a sentence and a number, not a table of saves.
      const hit = !area.dm && !area.save && !area.settled?.length && area.targets.length === 1 && areaExtra.get(area.id) === undefined;
      const extra = areaExtra.get(area.id) || new Set(), label = areaLabels(area);
      for (const row of board.rows.filter(r => label.has(r.id))) {
        const target = row.id;
        const id = area.id + "/" + target;
        const companion = !row.enemy && !row.damage_recipient;
        // R105: players roll their own saves on their sheets and their damage lands there.
        // Rows already settled (by the player, or an earlier Apply) just show what happened.
        const done = area.settled?.find(result => result.row === target);
        if (done) {
          const tr = make("tr", null, "dm-area-done");
          tr.append(make("td", label.get(target)), make("td", row.damage_recipient ? "Rolled on their sheet" : "—"),
            make("td", {failed: area.save ? "Failed" : "Hit", succeeded: "Saved", table: "At the table"}[done.save] || "Done"),
            make("td", done.save === "table" ? "—" : "took " + done.amount));
          table.append(tr);
          continue;
        }
        const theirs = Boolean(area.save && row.damage_recipient);
        const bonus = area.save && !theirs ? saveBonus(row, area.save.ability) : null;
        // R175: Paralyzed and the like fail Strength and Dexterity saves with nothing to roll.
        const rules = area.save && !theirs ? saveRules(row, area.save.ability, !area.dm) : null;
        if (area.save && bonus !== null && !rules.fail && !areaRolls[id] && (dmSettings.get("autoSaves") || rollNow.has(area.id))) {
          areaRolls[id] = monsterAssist.rollSave(rules);
          rolled = true;
        }
        const roll = areaRolls[id];
        const total = roll && bonus !== null ? roll.d20 + bonus : null;
        const suggested = companion ? "table" : theirs ? "wait" : !area.save || rules.fail ? "failed" : total === null ? "" : total >= area.save.dc ? "succeeded" : "failed";
        let choice = areaChoices.get(id);
        // A condition added while the area waits changes the suggestion, never the DM's own pick.
        if (!choice || !choice.byHand && choice.suggested !== suggested && choice.outcome === choice.suggested && choice.amount === null) choice = {outcome: suggested, suggested, amount: null};
        areaChoices.set(id, choice);
        const tr = make("tr");
        tr.append(make("td", label.get(target) + (row.enemy && !row.enemy.revealed ? " (hidden)" : "")));
        tr.append(make("td", !area.save ? "—" : theirs ? (room.members?.find(m => m.member_id === row.damage_recipient)?.online === false ? "Offline" : "") : rules.fail ? rules.fail + ": fails" : total === null ? (companion ? "At the table" : bonus !== null ? "Not rolled (" + (bonus >= 0 ? "+" : "−") + Math.abs(bonus) + ")" : row.guest ? "They roll" : "Unknown bonus") : "d20 " + monsterAssist.saveDie(roll) + (bonus >= 0 ? " + " : " − ") + Math.abs(bonus) + " = " + total));
        const outcome = document.createElement("select");
        outcome.setAttribute("aria-label", "Outcome for " + label.get(target));
        if (!choice.outcome) outcome.append(new Option("Choose…", ""));
        if (theirs) {
          outcome.append(new Option("Waiting for them", "wait"));
          outcome.title = "Apply settles everyone else now; pick an outcome to answer for a player.";
        }
        for (const [value, label] of [["failed", area.save ? "Failed" : "Hit"], ["succeeded", "Succeeded"], ["table", "At the table"]])
          if (value !== "succeeded" || area.save) outcome.append(new Option(label, value));
        outcome.value = choice.outcome;
        const amount = Object.assign(document.createElement("input"), {type: "number", min: 0, max: 100000});
        amount.setAttribute("aria-label", "Damage to " + label.get(target));
        const fill = () => { amount.disabled = choice.outcome === "wait"; amount.value = choice.outcome && choice.outcome !== "wait" ? String(choice.amount ?? areaAmount(area, row, choice.outcome)) : ""; };
        fill();
        outcome.onchange = () => { choice.outcome = outcome.value; choice.amount = null; choice.byHand = true; if (resistance(row)?.left) { areasKey = null; renderAreas(); return; } fill(); apply.disabled = !ready(); };
        amount.onchange = () => { choice.amount = amount.valueAsNumber; };
        const cell = make("td");
        cell.append(outcome);
        const note = defenseNote(row, area) || (companion ? "companion" : "");
        if (choice.heard && choice.heard === choice.outcome) cell.append(make("span", " heard", "dm-area-note"));
        if (note) cell.append(make("span", " " + note, "dm-area-note"));
        if (area.save && !theirs && resistance(row)?.left && choice.outcome === "failed") {
          const instead = make("button", resistLabel(row), "dm-resist");
          instead.type = "button";
          instead.disabled = busy;
          instead.title = "Legendary Resistance: " + shownName(row) + " chooses to succeed.";
          instead.onclick = async () => {
            if (!await resist(row)) return;
            Object.assign(choice, {outcome:"succeeded", amount:null});
            areasKey = null;
            renderAreas();
          };
          cell.append(instead);
        }
        tr.append(cell);
        const damage = make("td");
        damage.append(amount);
        tr.append(damage);
        table.append(tr);
        inputs.push({row: target, choice, amount, theirs, fails: Boolean(rules?.fail), name: label.get(target)});
        if (hit) {
          const line = box.querySelector(".dm-area-head");
          line.textContent = caster + "'s " + area.spell + " hits " + label.get(target) + " for " + damageText + (note ? ". " + title(note) + "." : ".");
          box.dataset.hit = "";
        }
      }
      if (!hit) box.append(table);
      // Hidden enemies the caster could not pick. Ones the map shows inside come first; none is
      // added until the DM ticks it.
      const inside = insideOf(area);
      const hidden = board.rows.filter(r => r.enemy && !r.enemy.revealed && !area.targets.includes(r.id) && !area.settled?.some(done => done.row === r.id))
        .sort((a, b) => Number(inside.has(b.id)) - Number(inside.has(a.id)));
      if (hidden.length && !hit) {
        const pick = make("details", null, "dm-area-hidden");
        if (extra.size || hidden.some(r => inside.has(r.id))) pick.open = true;
        pick.append(make("summary", "Hidden creatures in it?" + (inside.size && hidden.some(r => inside.has(r.id)) ? " (" + hidden.filter(r => inside.has(r.id)).length + " inside on the map)" : "")));
        const list = make("div", null, "dm-area-hidden-list");
        for (const row of hidden) {
          const tick = Object.assign(document.createElement("input"), {type: "checkbox", checked: extra.has(row.id), disabled: busy});
          tick.onchange = () => {
            const set = areaExtra.get(area.id) || new Set();
            if (tick.checked) set.add(row.id); else { set.delete(row.id); areaChoices.delete(area.id + "/" + row.id); }
            areaExtra.set(area.id, set);
            areasKey = null;
            renderAreas();
          };
          const option = make("label");
          option.append(tick, " " + row.name + (inside.has(row.id) ? " · inside on the map" : ""));
          list.append(option);
        }
        pick.append(list, make("p", "The caster's sheet doesn't show hidden creatures. Tick one to include it; the player won't see it in the outcome.", "dm-area-note"));
        box.append(pick);
      }
      const ready = () => inputs.every(input => input.choice.outcome) && inputs.some(input => input.choice.outcome !== "wait");
      const actions = make("div", null, "dm-area-actions");
      const apply = make("button", "Apply", "dm-primary");
      apply.type = "button";
      apply.disabled = busy || !ready();
      apply.onclick = async () => {
        const results = inputs.filter(({choice}) => choice.outcome !== "wait").map(({row, choice, amount}) => ({row, amount: Math.max(0, Math.min(100000, Math.floor(amount.valueAsNumber) || 0)), save: choice.outcome}));
        if (await change({kind: "apply_area", id: area.id, results})) {
          areaDamaged(area, results);
          tellGuests(results);
          areaExtra.delete(area.id);
          for (const {row, choice} of inputs) if (choice.outcome !== "wait") areaChoices.delete(area.id + "/" + row);
          // The rolls stay with the area in case the DM undoes it (R173), and go when it does.
          for (const key of Object.keys(areaRolls)) if (!room.combat.areas?.some(a => key.startsWith(a.id + "/"))) delete areaRolls[key];
          try { localStorage.setItem(AREA_ROLLS, JSON.stringify(areaRolls)); } catch {}
        }
      };
      const dismiss = make("button", "Dismiss");
      dismiss.type = "button";
      dismiss.disabled = busy;
      dismiss.onclick = () => change({kind: "dismiss_area", id: area.id});
      // With automatic saves off, Assist rolls only when asked.
      if (area.save && !dmSettings.get("autoSaves") && inputs.some(({row, theirs, fails}) => !theirs && !fails && !areaRolls[area.id + "/" + row])) {
        const roll = make("button", "Roll saves");
        roll.type = "button";
        roll.disabled = busy;
        roll.onclick = () => { rollNow.add(area.id); areasKey = null; renderAreas(); };
        actions.append(roll);
      }
      // One click for the whole group: everyone failed (full damage) or everyone saved
      // (half or none). Companions stay at the table.
      if (area.save) for (const [label, outcome] of [["All failed", "failed"], ["All saved", "succeeded"]]) {
        const all = make("button", label);
        all.type = "button";
        all.disabled = busy;
        all.title = (outcome === "failed" ? "Full damage to every target" : (area.save.on_success === "half" ? "Half damage to every target" : "No damage to any target")) + ". Players still answering keep their own roll.";
        all.onclick = () => {
          for (const input of inputs) if (!["table", "wait"].includes(input.choice.outcome)) Object.assign(input.choice, {outcome, amount: null});
          areasKey = null;
          renderAreas();
        };
        actions.append(all);
      }
      if (hit && inputs.length) actions.append(inputs[0].amount);
      actions.append(apply, dismiss);
      box.append(actions);
      return box;
    }));
    if (rolled) try { localStorage.setItem(AREA_ROLLS, JSON.stringify(areaRolls)); } catch {}
  }

  const incapacitated = row => allConditions(row).find(name => /^(incapacitated|paralyzed|petrified|stunned|unconscious)\b/i.test(name));
  // Rows whose spell is being ended now, and ones the DM gave it back to with Undo: those are
  // left alone until what ended it has passed.
  const dropping = new Set(), keptFocus = new Map();
  function dropFocus(row, cause) {
    if (!cause) { keptFocus.delete(row.id); return; }
    if (dropping.has(row.id) || keptFocus.get(row.id) === cause) return;
    dropping.add(row.id);
    // After this refresh, when the board can take an edit. A failed one is tried on the next.
    setTimeout(async () => {
      try {
        const before = room?.combat?.rows.find(r => r.id === row.id);
        const names = allConditions(before).filter(name => /concentrat/i.test(name));
        if (busy || !names.length || !await endConcentration(row.id)) return;
        const after = room.combat, text = shownName(before) + (cause === "at 0 HP" ? " is at 0 HP, so its concentration ended." : " is " + cause + ", so its concentration ended.");
        checks.push({id: crypto.randomUUID(), row: row.id, ended: true, cause, names, turn: after.round + ":" + after.current, focus: "", text});
        status.textContent = text;
        renderChecks();
      } finally { dropping.delete(row.id); }
    });
  }
  // Concentration reminders: when a concentrating enemy or player loses HP, note the
  // Constitution save DC (half the damage, at least 10). The DM or player still rolls.
  const lastHp = new Map();
  const checks = [];
  const concentrationList = el("dm-concentration");
  function watchConcentration() {
    const seen = new Set();
    if (wasRunning && !room.combat.running) checks.length = 0;
    // A player answers on their own sheet, so their reminder is over with the turn it came in.
    const turn = room.combat.round + ":" + room.combat.current;
    for (const old of checks.filter(check => (check.ended || !check.enemy) && check.turn !== turn)) checks.splice(checks.indexOf(old), 1);
    for (const row of room.combat.rows) {
      let hp, focus = "", waiting = null, name = shownName(row);
      if (row.enemy) {
        hp = row.enemy.hp;
        if (/concentrat/i.test(row.enemy.conditions || "") || (row.enemy.timers || []).some(t => t.remaining && /concentrat/i.test(t.name))) focus = "concentrating";
      } else if (row.damage_recipient) {
        const vitals = room.members?.find(m => m.member_id === row.damage_recipient)?.inspection?.vitals;
        hp = vitals ? (vitals.current_hp ?? 0) + (vitals.temporary_hp || 0) : undefined;
        if (vitals?.concentration) focus = "concentrating on " + vitals.concentration;
        waiting = vitals?.concentration_checks ?? null;
      }
      // R177: a creature that can't act, or is down, loses its spell without a save.
      if (row.enemy && focus) dropFocus(row, hp === 0 ? "at 0 HP" : incapacitated(row) || "");
      if (hp == null) continue;
      seen.add(row.id);
      // The spell a check was for has ended.
      for (const old of checks.filter(check => !check.ended && check.row === row.id && check.focus !== focus)) checks.splice(checks.indexOf(old), 1);
      // R243: the player has answered, kept or lost, so what is still listed is still to be rolled.
      if (waiting !== null) {
        const listed = checks.filter(check => check.row === row.id);
        for (const old of listed.slice(0, Math.max(0, listed.length - waiting))) checks.splice(checks.indexOf(old), 1);
      }
      const before = lastHp.get(row.id);
      lastHp.set(row.id, hp);
      if (isFoe(row) && before > 0 && hp === 0) fell(row);
      if (before == null || hp >= before || !focus || waiting === 0 || row.enemy && (hp === 0 || incapacitated(row))) continue;
      const damage = before - hp, {dc, text: dcText} = monsterAssist.concentrationSave(damage, row.enemy?.template?.pack.edition);
      // R138: with the setting on, a monster's save is rolled here when its bonus is known.
      const bonus = isFoe(row) && hp > 0 && dmSettings.get("rollMonsterConcentration") ? saveBonus(row, "constitution") : null;
      let roll = "";
      if (bonus !== null) {
        const die = monsterAssist.die(20), total = die + bonus;
        roll = "Rolled " + die + (bonus < 0 ? " − " : " + ") + Math.abs(bonus) + " = " + total
          + (total >= dc ? ". Concentration holds." : ". Concentration breaks.");
      }
      checks.push({id: crypto.randomUUID(), row: row.id, enemy: Boolean(row.enemy), guest: Boolean(row.guest), focus, turn, damage,
        text: name + " took " + damage + " damage while " + focus + ".", dc: dcText, roll});
    }
    for (const id of [...lastHp.keys()]) if (!seen.has(id)) lastHp.delete(id);
    while (checks.length > 6) checks.shift();
    renderChecks();
  }
  async function endConcentration(id) {
    const find = () => room?.combat?.rows.find(r => r.id === id && r.enemy);
    const focus = /concentrat/i;
    let row = find();
    if (!row) return true;
    const kept = conditionList(row.enemy).filter(c => !focus.test(c));
    if (kept.length < conditionList(row.enemy).length && !await setConditions(row, kept)) return false;
    for (const timer of find()?.enemy.timers || [])
      if (focus.test(timer.name) && !await change({kind:"remove_timer", id, timer:timer.id})) return false;
    status.textContent = shownName(row) + " lost concentration.";
    return true;
  }
  function renderChecks() {
    const asked = dmSettings.get("remindConcentration") ? checks : [];
    concentrationList.hidden = !asked.length;
    concentrationList.replaceChildren(...asked.map(check => {
      const item = make("li", null, "dm-concentration-check");
      const text = make("span");
      if (check.ended) {
        text.append(make("strong", "Concentration ended"), make("small", check.text));
        const drop = () => { checks.splice(checks.indexOf(check), 1); renderChecks(); };
        const ok = make("button", "OK"), undo = make("button", "Undo");
        ok.type = undo.type = "button";
        ok.onclick = drop;
        undo.onclick = async () => {
          const row = room.combat.rows.find(r => r.id === check.row);
          if (!row?.enemy) return drop();
          keptFocus.set(check.row, check.cause);
          if (await setConditions(row, [...conditionList(row.enemy), ...check.names])) { drop(); status.textContent = shownName(row) + " is still concentrating."; }
          else keptFocus.delete(check.row);
        };
        item.append(text, ok, undo);
        return item;
      }
      text.append(make("strong", "Concentration check · CON save DC " + check.dc), make("small", check.text + (check.roll ? " " + check.roll : check.guest ? " Ask them to roll." : check.enemy ? " Roll for it." : " Their sheet asks them to roll.")));
      const drop = () => { checks.splice(checks.indexOf(check), 1); renderChecks(); };
      const dismiss = make("button", check.enemy ? "Held" : "Done");
      dismiss.type = "button";
      dismiss.setAttribute("aria-label", (check.enemy ? "Held: " : "Dismiss: ") + check.text);
      dismiss.onclick = drop;
      item.append(text, dismiss);
      if (check.enemy) {
        const lost = make("button", "Lost it");
        lost.type = "button";
        lost.onclick = async () => { if (await endConcentration(check.row)) drop(); };
        item.append(lost);
        const row = room.combat.rows.find(r => r.id === check.row);
        if (resistance(row)?.left) {
          const instead = make("button", resistLabel(row));
          instead.type = "button";
          instead.onclick = async () => { if (await resist(row)) drop(); };
          item.append(instead);
        }
      }
      return item;
    }));
  }

  // R151: turn reminders. When the turn moves, dm-reminders.js reads what the turn that ended
  // and the one that starts ask for. A save or a regeneration stays until it is answered; a
  // plain reminder goes with the turn it belongs to. Kept in this browser so a reload loses none.
  const REMINDERS = "aurora-dm-reminders-v1";
  const reminderList = el("dm-reminders");
  const freshReminders = encounter => ({encounter, turn:null, rows:[], open:[], muted:[], hits:{}, told:[], focus:{}, before:null});
  let reminders = freshReminders(null);
  try { reminders = {...reminders, ...JSON.parse(localStorage.getItem(REMINDERS))}; } catch {}
  let turnJumped = false, turnUndone = false, remindersKey = null, showAll = false;
  function keepReminders() {
    try { localStorage.setItem(REMINDERS, JSON.stringify(reminders)); } catch {}
  }
  // Damage types an enemy took since its last turn, for "if the troll takes acid or fire damage".
  // `hitsBefore` holds what each undoable change (R173) found there.
  const hitsBefore = new Map();
  function forgetDamage(change, id, amount) {
    if (hitsBefore.get(change)?.[id]) {
      // Later hits keep the types they brought (R243).
      let types = null;
      for (const [other, rows] of hitsBefore) {
        if (other === change) types = rows[id].before;
        else if (types && rows[id]) { rows[id].before = types; types = [...new Set([...types, ...rows[id].types])]; }
      }
      reminders.hits[id] = types;
      keepReminders();
    }
    const check = checks.findLast(check => check.row === id && check.damage === amount);
    if (check) { checks.splice(checks.indexOf(check), 1); renderChecks(); }
  }
  function tookDamage(id, types, amount) {
    const change = room?.combat?.hp_undo?.id;
    if (change) {
      const found = hitsBefore.get(change) || {};
      found[id] ||= {before:reminders.hits[id] || [], types:types.filter(Boolean)};
      hitsBefore.set(change, found);
      if (hitsBefore.size > 60) hitsBefore.delete(hitsBefore.keys().next().value);
    }
    reminders.hits[id] = [...new Set([...(reminders.hits[id] || []), ...types.filter(Boolean)])];
    // R188: the hit that took it down, for a save that counts the damage.
    for (const item of reminders.open) if (item.kind === "downed" && item.row === id && item.damage == null) Object.assign(item, {damage:amount, types:types.filter(Boolean)});
    renderReminders();
    keepReminders();
  }
  function areaDamaged(area, results) {
    for (const {row, amount} of results) if (amount > 0) tookDamage(row, areaParts(area).filter(part => part.amount > 0).map(part => part.type), amount);
  }
  // A spell's text and save DC: the caster's shared sheet first, then the rules database.
  function spellText(member, name, edition) {
    const sheet = member?.inspection?.details?.spells?.find(spell => spell.name.toLowerCase() === name.toLowerCase());
    const entry = typeof rulesSearch !== "undefined" ? (rulesSearch.find("spell", name, edition || rulesSearch.preferred())
      // "Evard's Black Tentacles" is Black Tentacles in the SRD.
      || rulesSearch.find("spell", name.replace(/^\S+['’]s /, ""), edition || rulesSearch.preferred())) : null;
    if (!sheet && !entry) return null;
    const printed = entry ? entry.html.replace(/<[^>]+>/g, " ") : "";
    const dc = /\bSave DC (\d+)/.exec(sheet?.rules || "");
    const own = sheet && ["repeatSave", "areaRule", "breakFree", "ongoing"].some(read => turnReminders[read](sheet.rules));
    return {text: own ? sheet.rules : printed || sheet.rules, dc: dc ? Number(dc[1]) : null,
      concentration: entry?.spell ? Boolean(entry.spell.concentration) : /concentration/i.test(sheet?.rules || "")};
  }
  function watchTurns() {
    const board = room.combat;
    if (reminders.encounter !== board.id || !board.running) {
      if (reminders.encounter !== board.id || reminders.turn !== null) { reminders = freshReminders(board.id); keepReminders(); }
      if (!board.running) { renderReminders(); return; }
    }
    const turn = board.round + ":" + board.current;
    const add = found => {
      for (const item of found) {
        if (reminders.muted.includes(item.mute)) continue;
        reminders.open = reminders.open.filter(old => old.id !== item.id);
        reminders.open.push(item);
      }
    };
    // R193: Undo puts back what was waiting before the turn moved.
    if (turnUndone && reminders.before?.turn === turn) {
      Object.assign(reminders, reminders.before);
      reminders.before = null;
    } else if (reminders.turn !== turn) {
      reminders.before = {turn:reminders.turn, rows:reminders.rows, open:reminders.open, hits:{...reminders.hits}};
      showAll = false;
      const row = id => board.rows.find(r => r.id === id);
      const read = (at, edge) => at ? turnReminders.due({room, row:at, edge, hits:reminders.hits, shownName, spellText}) : [];
      // R243: a reminder goes with the turn it belongs to, answered or not. What stays is what the
      // board still needs an answer to: 0 HP, and a timer or a spell that ran out.
      reminders.open = reminders.open.filter(item => ["downed", "ended", "over"].includes(item.kind)
        || item.kind === "regen" && row(item.row)?.enemy?.hp === 0);
      const acting = board.rows.filter(actsNow), before = reminders.rows || [];
      if (reminders.turn !== null && !turnJumped) {
        for (const id of before) add(read(row(id), "end"));
        if (before.some(id => row(id) && !row(id).lair)) add(turnReminders.legendary({room, resting:new Set([...before, ...acting.map(at => at.id)]), able:r => !incapacitated(r), shownName}));
      }
      for (const at of acting) {
        add(read(at, "start"));
        delete reminders.hits[at.id];
        for (const found of hitsBefore.values()) delete found[at.id];
      }
      reminders.turn = turn;
      reminders.rows = acting.map(at => at.id);
    }
    turnJumped = turnUndone = false;
    watchFocus(add);
    // A timer that ran out waits on the creature until the DM clears it.
    const ended = board.rows.flatMap(row => (row.enemy?.timers || []).filter(t => !t.remaining).map(timer => ({row, timer})));
    reminders.told = reminders.told.filter(id => ended.some(({timer}) => timer.id === id));
    for (const {row, timer} of ended) {
      if (reminders.told.includes(timer.id)) continue;
      reminders.told.push(timer.id);
      // "Until it saves" and "for a minute" ran out together: only the ending is left to say.
      reminders.open = reminders.open.filter(item => !(item.kind === "save" && item.row === row.id && item.clears.includes(timer.name)));
      add([{id:"ended/" + timer.id, kind:"ended", row:row.id, timer:timer.id, title:shownName(row) + ": " + timer.name + " has run out", text:"Its time is up. Clear it, or keep it if it still applies."}]);
    }
    keepReminders();
    renderReminders();
  }
  // R190: when a held spell ends, the conditions it left on the board. `focus` holds what each
  // creature was concentrating on.
  function watchFocus(add) {
    const now = {};
    for (const row of room.combat.rows) {
      if (row.damage_recipient) {
        const member = room.members?.find(m => m.member_id === row.damage_recipient), vitals = member?.inspection?.vitals;
        // A sheet that is closed or shares nothing has not ended its spell.
        now[row.id] = vitals ? vitals.concentration || "" : reminders.focus[row.id] || "";
      } else if (row.enemy) now[row.id] = allConditions(row).map(name => /^concentrating on (.+)/i.exec(name)?.[1]).find(Boolean) || "";
    }
    for (const [id, name] of Object.entries(reminders.focus)) {
      const row = room.combat.rows.find(r => r.id === id);
      if (!name || !row || now[id] === name) continue;
      const member = room.members?.find(m => m.member_id === row.damage_recipient);
      const spell = spellText(member, name, /2024/.test(row.enemy?.template?.pack?.edition) ? "2024" : undefined);
      if (!spell) continue;
      const item = {id:"over/" + id + "/" + name, kind:"over", row:id, spell:{name, text:spell.text}, title:shownName(row) + "'s " + name + " has ended"};
      // Another spell still up can hold the same condition.
      item.rows = lingering({...item, rows:room.combat.rows.map(r => r.id)}).map(({row}) => row.id);
      if (item.rows.length) add([item]);
    }
    reminders.focus = now;
  }
  // Who still has a condition the ended spell explains: enemies and guests here, and players
  // whose condition the DM sent.
  function lingering(item) {
    return item.rows.map(id => {
      const row = room.combat.rows.find(r => r.id === id);
      if (!row || row.lair || id === item.row) return null;
      const names = row.enemy ? allConditions(row).filter(name => !/concentrat/i.test(name))
        : turnReminders.sentTo(room, row.damage_recipient).filter(hold => playerHas(row, hold.name) !== false).map(hold => hold.name);
      return {row, names:turnReminders.explained(names, item.spell)};
    }).filter(found => found?.names.length);
  }
  // R188: a creature that just dropped to 0 HP may have one more thing to do.
  function fell(row) {
    for (const rule of turnReminders.downed(row.enemy.template)) {
      reminders.open = reminders.open.filter(item => item.id !== "downed/" + row.id + "/" + rule.name);
      reminders.open.push({...rule, id:"downed/" + row.id + "/" + rule.name, kind:"downed", row:row.id, title:shownName(row) + ": " + rule.name});
    }
  }
  // R189: a recorded hit whose own text puts a condition on the target.
  function struck({id, action}) {
    const actor = room.combat.rows.find(r => r.id === id);
    if (!actor || !room.combat.running) return;
    const found = new Map();
    for (const strike of action.action.strikes) {
      const rule = actor.actions?.rules.find(r => r.id === strike.rule), gives = rule && strike.target && ["hit", "save_failure"].includes(strike.outcome) && turnReminders.inflicts(rule.text);
      if (!gives) continue;
      // A failed save is settled. One the hit asks for is still to come.
      const save = strike.outcome === "hit" ? gives.save : null, key = "inflict/" + id + "/" + rule.id + (save ? "/" + strike.target : "");
      const item = found.get(key) || {id:key, kind:"inflict", row:id, name:rule.name.replace(/\s*\([^)]*\)\s*$/, ""), rows:[], save, conditions:gives.conditions, escape:gives.escape};
      if (!item.rows.includes(strike.target)) item.rows.push(strike.target);
      found.set(key, item);
    }
    for (const item of found.values()) {
      reminders.open = reminders.open.filter(old => old.id !== item.id);
      if (stillOpen(item)) reminders.open.push(item);
    }
    keepReminders();
  }
  // Each target with the conditions it doesn't have yet and isn't immune to.
  function takers(item) {
    return item.rows.map(id => {
      const row = room.combat.rows.find(r => r.id === id);
      if (!row || row.lair || row.enemy?.hp === 0) return null;
      const have = row.enemy ? allConditions(row).map(name => name.toLowerCase()) : [];
      const immune = immunities(row);
      return {row, names:item.conditions.filter(name => !immune.includes(name.toLowerCase())
        && (row.enemy ? !have.some(c => c.startsWith(name.toLowerCase())) : !playerHas(row, name) && !turnReminders.sentTo(room, row.damage_recipient).some(hold => hold.name === name && hold.waiting)))};
    }).filter(found => found?.names.length && (found.row.enemy || found.row.damage_recipient));
  }
  const listed = names => names.length < 2 ? names.join("") : names.slice(0, -1).join(", ") + " and " + names.at(-1);
  // R192: a creature starts concentrating on a spell its stat block casts. The old one ends.
  async function castFocus(id, spell, cost) {
    const row = room.combat.rows.find(r => r.id === id);
    if (!row?.enemy) return;
    const kept = conditionList(row.enemy).filter(name => !/concentrat/i.test(name));
    if (!await setConditions(row, [...kept, "Concentrating on " + spell])) return;
    if (cost) { casting = {caster:id, cost}; await spendGroupUse(id, null); casting = null; }
    status.textContent = shownName(row) + " is concentrating on " + spell + ".";
  }
  // Whatever was settled another way needs no answer any more.
  function stillOpen(item) {
    const row = room.combat.rows.find(r => r.id === item.row);
    if (!row) return false;
    if (item.kind === "ended") return row.enemy?.timers?.some(t => t.id === item.timer);
    if (item.kind === "downed") return row.enemy?.hp === 0 && !(item.how === "least" && item.damage > item.least) && !item.unless?.some(type => item.types?.includes(type));
    if (item.kind === "recharge") return row.enemy?.hp !== 0 && row.actions?.rules.some(rule => rule.id === item.rule && rule.counter.spent);
    if (item.kind === "legendary") return row.enemy?.hp !== 0 && !incapacitated(row) && row.actions?.legendary_left === item.left;
    if (item.kind === "over") return lingering(item).length > 0;
    if (item.kind === "inflict") return takers(item).length > 0;
    if (item.kind === "regen") return row.enemy?.hp === 0 ? turnReminders.mayRegenerate(row.enemy) : row.enemy?.hp < (row.enemy?.max_hp ?? Infinity);
    if (item.kind !== "save" && item.kind !== "free") return true;
    if (row.enemy?.hp === 0) return false;
    const now = row.enemy ? [...conditionList(row.enemy), ...(row.enemy.timers || []).filter(t => t.remaining).map(t => t.name)]
      : room.members?.find(m => m.member_id === row.damage_recipient)?.inspection?.vitals?.conditions || [];
    return item.clears.some(name => now.includes(name));
  }
  // R151: what a failed save against an area brings. `brief` ends with the creature's turn.
  async function addCondition(row, name, brief) {
    if (brief) return change({kind:"add_timer", id:row.id, timer:{id:crypto.randomUUID(), name, remaining:1, ends:"end"}});
    return setConditions(row, [...conditionList(row.enemy), name]);
  }
  async function clearConditions(id, names) {
    const find = () => room?.combat?.rows.find(r => r.id === id && r.enemy);
    const row = find();
    if (!row) return true;
    const kept = conditionList(row.enemy).filter(c => !names.includes(c));
    if (kept.length < conditionList(row.enemy).length && !await setConditions(row, kept)) return false;
    for (const timer of find()?.enemy.timers || [])
      if (names.includes(timer.name) && !await change({kind:"remove_timer", id, timer:timer.id})) return false;
    return true;
  }
  // R231: the tick in Settings for each kind of reminder.
  const REMINDER_TICKS = {regen: "remindRegen", save: "remindSaves", free: "remindFree", ended: "remindEnded", rule: "remindTurnRules",
    recharge: "remindRecharge", legendary: "remindLegendary", inflict: "remindHits", over: "remindOver", downed: "remindDowned"};
  function renderReminders() {
    // A creature at 0 HP holding the turn needs its answer whatever the ticks say.
    const shown = !room.combat.running ? [] : reminders.open.filter(item => stillOpen(item)
      && (dmSettings.get(REMINDER_TICKS[item.kind]) || item.kind === "regen" && room.combat.rows.find(r => r.id === item.row)?.enemy.hp === 0));
    // What changes the board now comes first; what may wait comes last.
    const order = ["downed", "inflict", "regen", "save", "over", "recharge", "legendary", "free", "ended", "rule"];
    shown.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
    const key = JSON.stringify([shown, busy, showAll, shown.map(item => item.kind === "over" ? lingering(item) : item.kind === "inflict" ? takers(item) : resistance(room.combat.rows.find(r => r.id === item.row))?.left)]);
    if (key === remindersKey) return;
    remindersKey = key;
    reminderList.hidden = !shown.length;
    const most = showAll || shown.length <= 5 ? shown.length : 4;
    reminderList.replaceChildren(...shown.slice(0, most).map(item => {
      const line = make("li", null, "dm-concentration-check dm-reminder");
      line.dataset.id = item.id;
      const text = make("span");
      const line2 = item.kind === "inflict" || item.kind === "over" ? "" : item.text;
      const short = item.kind === "recharge";
      // One line each. The rule waits under the title until it is pointed at or focused; what an
      // answer needs to say stays on the line.
      text.append(make("strong", item.title || ""), make("small", line2, short ? "" : "dm-reminder-rule"));
      if (line2 && !short) text.tabIndex = 0;
      const say = (title, small, rule = false) => {
        text.firstChild.textContent = title;
        text.lastChild.textContent = small;
        text.lastChild.classList.toggle("dm-reminder-rule", rule);
      };
      const actions = make("div", null, "dm-reminder-actions");
      const drop = () => { reminders.open = reminders.open.filter(other => other.id !== item.id); keepReminders(); renderReminders(); };
      const button = (label, act, op) => {
        const node = Object.assign(make("button", label), {type:"button", disabled:busy});
        node.setAttribute("aria-label", label + ": " + text.firstChild.textContent);
        if (op) node.dataset.hpOp = op;
        node.onclick = act;
        actions.append(node);
        return node;
      };
      const live = () => room.combat.rows.find(r => r.id === item.row);
      const muteButton = () => {
        const mute = button("Stop reminding", () => { reminders.muted.push(item.mute); reminders.open = reminders.open.filter(other => other.mute !== item.mute); keepReminders(); renderReminders(); });
        mute.className = "dm-reminder-mute";
        mute.title = "No more reminders about this for the rest of the fight";
      };
      if (item.kind === "downed" && item.how === "burst") {
        const read = monsterAssist.parseSave(item.text);
        button("Damage…", () => { drop(); openGroup(item.row, item.name, null, read ? {dice:read.dice, type:read.type, save:read} : {dice:"", type:""}); }, "damage");
        button("Done", drop);
      } else if (item.kind === "downed") {
        const row = live(), dc = item.how === "save" && item.damage != null ? 5 + item.damage : null, bonus = dc ? saveBonus(row, "constitution") : null;
        say(shownName(row) + (item.how === "least" ? ": " + item.name + " keeps it up" : ": " + item.name + (dc ? ", Constitution save DC " + dc : ", Constitution save")), item.text, true);
        const up = async said => {
          if (await writeEnemyHp(live(), 1) == null) return;
          drop();
          status.textContent = shownName(row) + (said || "") + " stays up at 1 HP.";
        };
        if (bonus !== null) button("Roll it", () => {
          const roll = monsterAssist.rollSave(saveRules(row, "constitution", false)), total = roll.d20 + bonus;
          const said = " rolled " + monsterAssist.saveDie(roll) + (bonus < 0 ? " − " : " + ") + Math.abs(bonus) + " = " + total;
          if (total >= dc) return up(said + " and");
          drop();
          status.textContent = shownName(row) + said + " and dies.";
        });
        button("Stays at 1 HP", () => up(), "heal");
        button("Dies", drop, "damage");
      } else if (item.kind === "recharge") {
        const back = async said => {
          const row = live(), power = row?.actions?.rules.find(rule => rule.id === item.rule);
          if (!power || !await change({kind:"monster_action", id:row.id, action:{kind:"correct_rule", rule:power.id, policy:power.policy, remaining:power.policy.uses === null ? null : power.counter.remaining, ready:true}})) return;
          drop();
          status.textContent = shownName(row) + "'s " + item.name + (said || "") + " is back.";
        };
        if (dmSettings.get("assistDefault")) button("Roll d" + item.die, () => {
          const roll = monsterAssist.die(item.die);
          if (roll >= item.minimum) return back(" rolled " + roll + " and");
          drop();
          status.textContent = shownName(live()) + "'s " + item.name + " rolled " + roll + ". Not yet.";
        });
        button("It's back", () => back());
        button("Not yet", drop);
      } else if (item.kind === "legendary") {
        for (const pick of item.picks.slice(0, 4)) button(pick.label, () => {
          drop();
          if (scene?.reading()) return sceneUse(item.row, pick.rule, scene.target);
          selectRow(item.row);
          renderActions.pick(pick.rule);
        });
        // The list of actions it opens is Classic's.
        if (item.picks.length > 4) button("More…", () => { drop(); selectRow(item.row); }).className = "dm-reminder-list";
        button("Not now", drop);
        muteButton();
      } else if (item.kind === "over") {
        const found = lingering(item);
        say(item.title, "Clear " + listed(found.map(({row, names}) => names.join(" and ") + " from " + shownName(row))) + "?");
        button(found.length > 1 ? "Clear all" : "Clear", async () => {
          for (const {row, names} of found) {
            if (row.enemy) { if (!await clearConditions(row.id, names)) return; }
            else for (const hold of turnReminders.sentTo(room, row.damage_recipient)) if (names.includes(hold.name) && !await endCondition(row, hold)) return;
          }
          drop();
          status.textContent = item.title + ". Cleared " + listed(found.map(({row}) => shownName(row))) + ".";
        });
        button("Keep", drop);
      } else if (item.kind === "inflict") {
        const found = takers(item), names = [...new Set(found.flatMap(({names}) => names))], who = listed(found.map(({row}) => shownName(row)));
        const save = item.save && "DC " + item.save.dc + " " + title(item.save.ability) + " save", escape = item.escape && names.includes("Grappled") ? " (escape DC " + item.escape + ")" : "";
        say(item.name + (save ? ": " + who + " makes a " + save : " on " + who), (save ? "On a failure: " : "") + listed(names) + escape + ".");
        button((save ? "Failed: add " : "Add ") + listed(names), async () => {
          for (const {row, names} of found) {
            if (row.enemy) { if (!await setConditions(row, [...conditionList(row.enemy), ...names.map(name => name === "Grappled" ? name + escape : name)])) return; }
            else for (const name of names) if (!await sendCondition(row, name, item.escape)) return;
          }
          drop();
          status.textContent = who + (found.length > 1 ? " are " : " is ") + listed(names) + escape + ".";
        }, "damage");
        if (found.length === 1 && save && resistance(found[0].row)?.left) button(resistLabel(found[0].row), async () => { if (await resist(found[0].row)) drop(); });
        button(save ? "Saved" : "No", drop);
      } else if (item.kind === "regen") {
        const heal = async () => {
          const row = live(), hp = row?.enemy ? await applyEnemyHp(row, item.amount) : null;
          if (hp == null) return;
          drop();
          status.textContent = shownName(row) + " regained " + (hp - row.enemy.hp) + " HP. HP " + hp + (row.enemy.max_hp == null ? "" : " / " + row.enemy.max_hp) + ".";
        };
        const down = live()?.enemy.hp === 0;
        const dies = async () => {
          const row = live();
          if (!row?.enemy || !await setConditions(row, [...conditionList(row.enemy), "Dead"])) return;
          drop();
          // A dead creature has no turn to take.
          if (actsNow(live()) && !room.combat.rows.some(r => actsNow(r) && !skipsTurn(r))) await change({kind:"next"});
        };
        const no = () => down ? button("It dies", dies, "damage") : button(item.stopped ? "OK" : "Not this turn", drop);
        if (item.stopped) no();
        button("Regain " + item.amount + (item.stopped ? " anyway" : ""), heal, "heal");
        if (!item.stopped) no();
      } else if (["save", "free"].includes(item.kind) && !item.player) {
        const free = item.kind === "free";
        const saved = async said => {
          const row = live();
          if (!row || !await clearConditions(item.row, item.clears)) return;
          drop();
          status.textContent = shownName(row) + (said || (free ? " broke free" : " saved")) + ". " + item.clears.join(", ") + " cleared.";
        };
        const row = live(), bonus = item.ability && item.dc && row ? (free && !item.save ? checkBonus : saveBonus)(row, item.ability, item.skill) : null;
        if (item.damage) button("Damage…", () => openGroup(item.by, item.name, null, {...item.damage, target:item.row}), "damage");
        if (bonus !== null) button("Roll it", async () => {
          const rules = free && !item.save ? {edge: 0} : saveRules(row, item.ability, true);
          if (rules.fail) { drop(); status.textContent = shownName(row) + " is " + rules.fail + " and fails. Still " + item.clears.join(", ") + "."; return; }
          const roll = monsterAssist.rollSave(rules), total = roll.d20 + bonus;
          const said = " rolled " + monsterAssist.saveDie(roll) + (bonus < 0 ? " − " : " + ") + Math.abs(bonus) + " = " + total;
          if (total >= item.dc) return saved(said + (free ? " and broke free" : " and saved"));
          // With Legendary Resistance left the DM decides, so the reminder stays.
          if (!free && resistance(live())?.left) { status.textContent = shownName(row) + said + " and failed."; return; }
          drop();
          status.textContent = shownName(row) + said + " and failed. Still " + item.clears.join(", ") + ".";
        });
        button(free ? "Broke free" : "Saved", () => saved());
        button(free ? "Not this turn" : "Failed", drop);
        if (!free && resistance(row)?.left) button(resistLabel(row), async () => { if (await resist(live())) await saved(" succeeds with Legendary Resistance"); });
      } else if (item.held) {
        // What a grapple brings with it goes when the grapple does.
        button("Escaped", async () => {
          const row = live();
          for (const hold of turnReminders.sentTo(room, row?.damage_recipient)) if (["Grappled", "Restrained"].includes(hold.name) && !await endCondition(row, hold)) return;
          drop();
          status.textContent = shownName(row) + " escaped.";
        });
        button("Not this turn", drop);
      } else if (["save", "free"].includes(item.kind)) button("Done", drop);
      else if (item.kind === "ended") {
        button("Clear it", async () => { if (await change({kind:"remove_timer", id:item.row, timer:item.timer})) drop(); });
        button("Keep", drop);
      } else {
        if (item.damage) button("Damage…", () => openGroup(item.by, item.name, null, item.kind === "rule" && item.id.startsWith("harm/") ? {...item.damage, target:item.row} : item.damage), "damage");
        button("Done", drop);
        muteButton();
      }
      line.append(text, actions);
      return line;
    }));
    if (most < shown.length) {
      const more = make("button", "Show " + (shown.length - most) + " more reminders", "dm-reminder-more");
      more.type = "button";
      more.onclick = () => { showAll = true; renderReminders(); };
      const line = make("li");
      line.append(more);
      reminderList.append(line);
    }
  }
  document.addEventListener("dm-settings-change", () => { if (room?.combat) { renderReminders(); renderChecks(); } });

  // R90: party rests. One button sends a rest offer to every player with the same action ID;
  // each sheet takes the rest with its own choices and answers. The line below shows who's done.
  const restBox = el("dm-rest"), restStatus = el("dm-rest-status");
  let restBusy = false, timePassed = "";
  // Offers come back in no particular order, so remember which call is the latest.
  let lastRest = null;
  try { lastRest = localStorage.getItem("aurora-dm-last-rest"); } catch {}
  function renderRest() {
    const players = (room?.members || []).filter(m => m.member_id !== room.self_id);
    const guests = [...(room?.combat?.rows || []).filter(row => row.guest), ...benched()];
    restBox.hidden = !room || room.ended || !players.length && !guests.some(guest => guest.enemy.hp != null);
    for (const button of restBox.querySelectorAll("[data-party-rest]")) button.disabled = restBusy;
    // A short rest is Hit Dice on a sheet; a guest rolls theirs and the DM types the healing.
    restBox.querySelector("[data-party-rest=short]").hidden = !players.length;
    // R223: during a fight the turns keep the time.
    el("dm-time").hidden = !players.length || Boolean(room?.combat?.running);
    for (const button of el("dm-time").querySelectorAll("button")) button.disabled = restBusy;
    const rests = (room?.offers || []).filter(offer => offer.effect.kind === "rest" && offer.sender === room.self_id);
    const latest = rests.find(offer => offer.action_id === lastRest);
    if (!latest || restBusy) return;
    // Once everyone has answered, the next fight clears the line.
    const open = rests.some(offer => ["pending", "claimed"].includes(offer.status));
    if (room.combat?.running && !open) {
      restStatus.textContent = lastRest = "";
      return;
    }
    const batch = rests.filter(offer => offer.action_id === latest.action_id);
    const name = id => room.members?.find(m => m.member_id === id)?.name || "A player who left";
    const group = statuses => batch.filter(offer => statuses.includes(offer.status)).map(offer => name(offer.recipient));
    const done = group(["accepted"]), waiting = group(["pending", "claimed"]), skipped = group(["declined"]);
    restStatus.textContent = (timePassed && timePassed + " ") + (latest.effect.amount === "long" ? "Long rest" : "Short rest") + ": "
      + [done.length ? done.join(", ") + " done" : "", waiting.length ? "waiting on " + waiting.join(", ") : "",
        skipped.length ? skipped.join(", ") + " skipped" : ""].filter(Boolean).join(" · ") + ".";
  }
  panel.addEventListener("click", event => {
    const rest = event.target.closest("[data-after-rest]")?.dataset.afterRest;
    if (rest) restBox.querySelector("[data-party-rest=" + rest + "]")?.click();
  });
  document.addEventListener("dm-settings-change", () => controls());
  // R117: Heroic Inspiration for one player, from their card here or from Inspect.
  // Their sheet marks it without asking; their card shows a star once it has.
  let inspiring = false;
  document.addEventListener("dm-award-inspiration", async event => {
    const member = room?.members?.find(m => m.member_id === event.detail?.member);
    if (!member || inspiring || room.ended) return;
    inspiring = true;
    try {
      await request("offer", {room_id: room.room_id, command_id: crypto.randomUUID(), command: {kind: "send", action_id: crypto.randomUUID(),
        recipient: member.member_id, source: "Inspiration", effect: {kind: "inspiration"}}});
      status.textContent = "Gave " + member.name + " Inspiration.";
    } catch (error) { status.textContent = "Couldn't give Inspiration: " + error.message; }
    finally { inspiring = false; await refresh(); }
  });
  // One offer to every player, with one action ID. Returns the names it couldn't reach.
  async function offerParty(action_id, source, effect) {
    const failed = [];
    for (const member of (room.members || []).filter(m => m.member_id !== room.self_id && m.active !== false)) {
      try {
        await request("offer", {room_id: room.room_id, command_id: crypto.randomUUID(), command: {kind: "send", action_id,
          recipient: member.member_id, source, effect}});
      } catch (error) { failed.push(member.name); console.warn(effect.kind + " offer", error.message); }
    }
    return failed;
  }
  const unreached = failed => failed.length ? " Couldn't reach " + failed.join(", ") + "." : "";
  // R223: sheets count their timed effects down by themselves; the DM's own rows do it here.
  el("dm-time").addEventListener("click", async event => {
    const button = event.target.closest("[data-pass-time]");
    if (!button || restBusy || !room || room.combat?.running) return;
    const amount = Number(button.dataset.passTime);
    restBusy = true;
    renderRest();
    // Time takes the place of a rest that is done with. One still being taken stays on the line.
    if (!room.offers?.some(offer => offer.action_id === lastRest && ["pending", "claimed"].includes(offer.status))) lastRest = null;
    const failed = await offerParty(crypto.randomUUID(), "Time", {kind: "time", amount});
    if (room.combat?.rows.some(row => row.enemy?.timers?.some(timer => timer.remaining))) await change({kind: "advance", amount, rounds: false});
    restBusy = false;
    restStatus.textContent = timePassed = button.textContent + " passed." + unreached(failed);
    await refresh();
  });
  restBox.addEventListener("click", async event => {
    const kind = event.target.closest("[data-party-rest]")?.dataset.partyRest;
    if (!kind || restBusy || !room) return;
    const action_id = crypto.randomUUID();
    lastRest = action_id;
    timePassed = "";
    try { localStorage.setItem("aurora-dm-last-rest", action_id); } catch {}
    restBusy = true;
    renderRest();
    const failed = await offerParty(action_id, kind === "long" ? "Long rest" : "Short rest", {kind: "rest", amount: kind});
    // R155: a long rest puts guests whose HP is kept here back to full.
    const guests = kind === "long" && [...room.combat.rows.filter(row => row.guest), ...benched()].some(guest => guest.enemy.hp != null);
    if (guests && !await change({kind:"rest_guests"})) failed.push("players without the app");
    restBusy = false;
    restStatus.textContent = (kind === "long" ? "Long rest" : "Short rest") + (tableRules.is("rests", "rulebook") ? "" : " (" + tableRules.rest(kind)[1] + ")") + " called for the party."
      + unreached(failed);
    await refresh();
  });

  function savedEnemies(saved) {
    const counts = new Map();
    for (const e of saved.enemies) {
      const kind = e.template?.monster?.name || e.alias || e.name;
      counts.set(kind, (counts.get(kind) || 0) + 1);
    }
    return [...counts].map(([kind, n]) => kind + (n > 1 ? " × " + n : "")).join(", ") || "No enemies";
  }
  async function loadSaved(saved) {
    const running = room.combat.running;
    if (!await change({kind:"load", name:saved.name})) return;
    closeFiles();
    status.textContent = (running ? "Added " : "Loaded ") + saved.name + "." + (saved.spots ? mapPlaces() : "");
  }

  // Each name has one action, determined by the saved kind and the current phase.
  function renderSaved(board) {
    const details = board.save_details;
    const list = el("dm-prepared");
    list.replaceChildren(...details.map(saved => {
      const item = make("li"), prepared = saved.kind === "prepared";
      item.setAttribute("aria-label", saved.name);
      const what = savedEnemies(saved);
      const head = make("div", null, "dm-prepared-head");
      const description = prepared
        ? (board.running ? "Adds enemies to this fight" : "Replaces enemies · Keeps players")
        : "Roster · Round " + saved.round + (saved.turn ? " · " + saved.turn + " to act" : "");
      const party = saved.players ? " · " + saved.players + (saved.players === 1 ? " player" : " players") : "";
      const spots = saved.spots ? " · " + saved.spots + (saved.spots === 1 ? " map position" : " map positions") : "";
      head.append(make("strong", saved.name), make("small", description + party + spots, "dm-muted"), make("small", what, "dm-muted"));
      const rating = table.difficultyOf(saved.enemies);
      if (rating) {
        const line = make("small", rating.rating + " · " + rating.line + (rating.skipped || ""), "dm-prepared-rating");
        line.dataset.rating = rating.rating.toLowerCase().replace(/\s+/g, "-");
        line.title = rating.detail;
        head.append(line);
      }
      const load = make("button", prepared ? (board.running ? "Add to fight" : "Load enemies") : "Restore roster", "dm-accent");
      load.disabled = board.running && !prepared;
      load.title = prepared ? (board.running ? "Add fresh enemies to this fight" : "Replace enemies and keep the seated players")
        : board.running ? "End the encounter to restore this roster" : "Restore the saved turn order, round and combatants";
      load.onclick = () => loadSaved(saved);
      const actions = make("div", null, "dm-prepared-actions");
      if (prepared) {
        const add = make("button", "Add monsters");
        add.onclick = () => openPrepare(saved.name);
        actions.append(add);
      }
      const forget = make("button", "Delete");
      forget.type = "button";
      forget.onclick = async () => {
        if (!forget.dataset.confirm) {
          resetSave();
          forget.dataset.confirm = "true";
          forget.textContent = "Confirm delete";
          return;
        }
        if (await change({kind:"forget", name:saved.name})) filesStatus.textContent = "Deleted " + saved.name + ".";
      };
      actions.append(load, forget);
      item.append(head, actions);
      return item;
    }));
    if (!details.length) list.append(make("li", "No saved fights yet.", "dm-muted"));
    // Only prepared groups can have monsters added in the library.
    const target = el("monster-target");
    const chosen = target.value;
    const names = details.filter(d => d.kind === "prepared").map(d => d.name);
    target.replaceChildren(new Option("This encounter", ""), ...names.map(n => new Option(n, n)), new Option("New prepared fight…", "__new"));
    target.value = [...target.options].some(o => o.value === chosen) ? chosen : "";
    el("monster-add").dispatchEvent(new Event("prepare-target"));
  }
  function openPrepare(name) {
    closeFiles();
    const target = el("monster-target");
    target.value = name || "__new";
    el("monster-add").dispatchEvent(new Event("prepare-target"));
    el("dm-open-library").click();
    if (!name) queueMicrotask(() => el("monster-add").elements.prepName.focus());
  }
  el("dm-prepare-new").onclick = () => openPrepare(null);
  // Keyboard shortcuts (R95): N runs Next Turn, H opens the history and D puts the cursor in the selected enemy's
  // damage box. They stay out of the way while typing, in a dialog, or with a modifier held.
  document.addEventListener("keydown", event => {
    if (event.defaultPrevented || event.repeat || event.ctrlKey || event.metaKey || event.altKey || panel.hidden || document.body.hasAttribute("data-plan")) return;
    const target = event.target;
    if (target.closest?.("input, textarea, select, [contenteditable], dialog") || document.querySelector("dialog[open]")) return;
    const key = event.key.toLowerCase();
    if (key === "n") {
      const next = panel.querySelector("[data-edit=next]");
      if (next.disabled) return;
      event.preventDefault();
      next.click();
    } else if (key === "h") {
      if (historyOpen.hidden || !historyOpen.offsetParent) return;
      event.preventDefault();
      historyOpen.click();
    } else if (key === "d") {
      const box = document.querySelector("#dm-enemy-detail .dm-hp-amount");
      if (!box || box.disabled) return;
      event.preventDefault();
      box.focus();
      box.select();
    }
  });

  // R265: say who just came into view, since nobody pressed anything.
  function announceSeen(before, now) {
    if (busy || before?.combat?.id !== now?.combat?.id) return;
    const waited = new Set((before?.combat?.rows || []).filter(isUnseen).map(row => row.id));
    const seen = (now?.combat?.rows || []).filter(row => waited.has(row.id) && row.enemy.revealed).map(row => row.name);
    if (seen.length) status.textContent = "The players can see " + new Intl.ListFormat("en").format(seen) + " now.";
  }
  return async state => {
    announceSeen(room, state);
    room = state;
    voice?.(room);
    renderRest();
    panel.hidden = !room?.combat || room.ended;
    if (!panel.hidden) { watchConcentration(); watchTurns(); }
    if (panel.hidden) {
      closeRowHp();
      scene?.update(false);
      signature = null;
      damageSignature = null;
      currentEnemy = null;
      if (dialog.open) dialog.close();
      renderActions(room, null, busy);
      return;
    }
    const board = room.combat;
    const next = JSON.stringify([room.room_id,board.id,board.revision,room.owlbear_sight]);
    const damageNext = JSON.stringify([
      room.members?.map(m => [m.member_id, m.name, m.online, m.inspection?.vitals?.effective_ac]),
      room.offers?.filter(offer => offer.effect.kind === "damage")
    ]);
    renderAreas();
    table.render(room);
    maps.render(room);
    if (signature === next) {
      followMap();
      followBox();
      renderTurns();
      scene?.update(!panel.hidden);
      const row = selected();
      const member = row && !row.enemy && row.damage_recipient && room.members?.find(m => m.member_id === row.damage_recipient);
      if (cardKey !== JSON.stringify([row, member?.inspection, board.running, board.current, dmInspiring(room), ticked.has(row?.id) && [...ticked]])) renderEnemyCard(row);
      if (damageSignature !== damageNext) renderActions(room, actionRow(), busy);
      damageSignature = damageNext;
      return;
    }
    signature = next;
    damageSignature = damageNext;
    const prior = order.value;
    order.replaceChildren(...board.rows.map(row => new Option(
      (actsNow(row) ? "Current · " : "") + row.score + " · " + shownName(row) + (typeName(row) ? " (" + typeName(row) + ")" : "")
        + (skipsTurn(row) || row.lair && lairSkipped(row) ? " · Defeated" : "")
        + (row.enemy?.template?.pack.edition ? " · " + row.enemy.template.pack.edition : "")
        + (row.shared?.length ? " with " + row.shared.join(", ") : ""),row.id)));
    const activeEnemy = board.running && board.rows.find(row => row.id === board.current && (row.enemy || row.lair));
    // When the fight starts, show whoever goes first, not what was picked during set-up.
    const started = dmSettings.get("focusedScreen") && board.running && wasRunning === false && board.current;
    order.value = started ? board.current : activeEnemy && activeEnemy.id !== currentEnemy ? activeEnemy.id
      : board.rows.some(row => row.id === prior) ? prior : board.current || board.rows[0]?.id || "";
    currentEnemy = activeEnemy?.id;
    wasRunning = board.running;
    renderSaved(board);
    el("dm-round").textContent = board.running ? "Round " + board.round : board.ended ? "Fight over" : "Not started";
    followBox();
    controls();
    followMap();
  };
}

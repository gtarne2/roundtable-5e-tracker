// Select fields from the joined player's own view and sheet. The frame does not
// get room capabilities, other sheets, private enemy data or action options.
function projectPlayerScene(board, ready, busy, attention, ownStats, companions) {
  const rows = board.rows.map(row => {
    // look: whose bottle it is. It outlasts the row, whose ID is new in every fight.
    const base = {id:row.id, name:row.name, score:row.score, ...(row.key === "owner" || Array.isArray(row.shared) ? {look:row.name} : {})};
    if (row.key === "owner") return {...base, kind:"You", ...ownStats};
    if (row.key?.startsWith("companion:")) {
      const card = companions.find(card => card.id === Number(row.key.slice("companion:".length)));
      return {...base, kind:"Your companion", hp:card?.currentHp, max:card?.maxHp, temp:card?.temporary, resources:card?.resources?.map(({name,remaining,capacity}) => ({name,remaining,capacity}))};
    }
    const masked = row.score == null;
    // R135/R141: what the player's own turn list already shows about others, never their HP.
    const shown = masked ? {} : {...(row.stance || row.conditions?.length ? {conditions:[{fled:"Fled", surrendered:"Surrendered", ally:"On your side"}[row.stance], ...(row.conditions || [])].filter(Boolean).join(", ")} : {}),
      // R242: the rest of a group that shares the turn lights up with it.
      ...(board.running && row.with && row.with === board.current ? {acts:true} : {}),
      ...(row.down ? {down:true} : {}), ...(row.bloodied && !row.down ? {bloodied:true} : {}),
      // R273: the scenes show it where a creature is opened, as they do for the DM.
      ...(row.ac != null ? {ac:row.ac} : {})};
    return {...base, masked, kind:masked ? "DM turn" : "Combatant", ...shown};
  });
  // Hidden creatures that act one after another show as a single DM turn, so a player
  // cannot count them. The run takes its first row's ID; acting and next point at it.
  const shown = [], runOf = new Map();
  for (const row of rows) {
    const last = shown.at(-1);
    if (row.masked && last?.masked) { runOf.set(row.id, last.id); continue; }
    shown.push(row);
  }
  // R127: companions stand beside their owners. One with its own initiative keeps its row and
  // names its owner; one that acts on its owner's turn has no row, so it is listed as a rider.
  const source = new Map(board.rows.map(row => [row.id, row]));
  const people = row => row.key === "owner" || Array.isArray(row.shared);
  const owners = new Map(board.rows.filter(people).map(row => [row.member_id, row.id]));
  const riders = [];
  for (const row of shown) {
    const src = source.get(row.id);
    if (!src || row.masked) continue;
    if (!people(src) && src.member_id != null && owners.has(src.member_id)) row.owner = owners.get(src.member_id);
    if (src.key === "owner") for (const [local, id] of Object.entries(src.companion_rows || {})) {
      const card = companions.find(item => item.id === Number(local));
      const name = card?.name || src.companions?.find(item => String(item.local_id) === local)?.name || "Companion";
      riders.push({id, name, kind:"Your companion", hp:card?.currentHp, max:card?.maxHp, temp:card?.temporary, owner:src.id,
        resources:card?.resources?.map(({name,remaining,capacity}) => ({name,remaining,capacity}))});
    } else if (people(src)) src.shared.forEach((name, n) => riders.push({id:src.id + "/companion/" + n, name, kind:"Combatant", owner:src.id}));
  }
  const at = id => runOf.get(id) ?? id;
  const acting = board.running ? at(board.current) : null, next = board.running ? at(board.next) : null;
  return {role:"player", encounter:board.id, revision:board.revision, rows:shown, phase:board.running ? "fight" : "setup",
    round:board.round, acting,
    next:next !== acting || !shown.length ? next : shown[(shown.findIndex(row => row.id === acting) + 1) % shown.length].id, canEnd:ready, busy, attention, riders};
}

function sceneAbilityCards() {
  return [...document.querySelectorAll("#action-groups article.option-row")].map(card => {
    const control = card.querySelector(".option-execute :is([data-record-attack],[data-cast-spell],[data-feature-use])");
    return control && {card, control, id:card.dataset.pin || card.querySelector(".option-title")?.textContent.trim()};
  }).filter(Boolean);
}

// A rules text as plain paragraphs, for a scene that writes it on a page.
function sceneProse(root) {
  const lines = [];
  let line = "";
  const flush = () => { const text = line.replace(/\s+/g, " ").trim(); if (text && text !== "•") lines.push(text); line = ""; };
  const walk = node => {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) line += child.textContent;
      else if (child.nodeType !== 1) continue;
      else if (/^(BR|HR)$/.test(child.tagName)) flush();
      else if (/^(P|DIV|UL|OL|LI|TABLE|CAPTION|TR)$/.test(child.tagName)) {
        flush();
        if (child.tagName === "LI") line = "• ";
        walk(child);
        flush();
      } else {
        if (/^(TD|TH)$/.test(child.tagName) && child.previousElementSibling) line += " · ";
        walk(child);
      }
    }
  };
  if (root) walk(root);
  flush();
  return lines;
}

window.connectPlayerScene = ({board, turnReady, endTurnFor, aligned, busy}) => {
  // The scene plays its rest when this sheet finishes one (the rest form's Complete rest).
  let rested = null;
  document.addEventListener("sheet-rest-taken", event => {
    rested = {kind:event.detail?.kind === "long" ? "long" : "short", n:(rested?.n || 0) + 1, at:Date.now()};
    queueMicrotask(() => scene.update(Boolean(board()?.joined)));
  });
  // R143: what the sheet offers besides its action rows: a cannon already on the table and other
  // repeated bonus actions (as in Quick Actions), and the companions a feature can create.
  const shortCannon = name => name.replace(/^Eldritch Cannon\s*[-—:]?\s*/i, "");
  function followups(state) {
    const order = board(), own = order?.rows.find(row => row.key === "owner");
    return playbook.followups(state).map(action => {
      const why = plain(playbook.followupReason(action, state)), name = shortCannon(action.name);
      return {action, id:action.key, name, label:action.companion ? "Activate " + name : name, ok:aligned() && !why, why,
        ...(action.companion ? {companion:order?.rows.find(row => row.key === "companion:" + action.companion)?.id ?? own?.companion_rows?.[action.companion]} : {})};
    });
  }
  // On this player's own pages "this participant" is simply them.
  const plain = why => why.replace("this participant's", "your");
  const creations = card => [...card.querySelectorAll(".option-execute [data-summon-variant] option")];
  const pageOrder = ["At hand", "Attacks", "Cantrips", "Level", "Features", "Items"];
  // Bookkeeping on the sheet's card that nobody needs in the middle of a turn.
  const unread = new Set(["Source", "Spellcasting", "Spell slot", "School", "Level", "Equipped", "Aurora content"]);
  const prose = new WeakMap();
  const proseOf = card => {
    if (!prose.has(card)) prose.set(card, sceneProse(card.querySelector(".option-body .description")));
    return prose.get(card);
  };
  const prompts = [...document.querySelectorAll("#party-notice,#party-offer-rail,#party-heard,#party-saves,#party-calls,.party-questions,#concentration-save,#party-templates")];
  function project() {
    const order = board();
    const state = previewEncounter.current();
    const hp = encounterTracker.hp(state);
    const pool = encounterTracker.resources(state);
    const pins = layoutPreferences.pinnedResources();
    // Their own death saves, for the seals on their potion (the DM sees them from shared vitals).
    const dying = deathSaves.current?.(state) || null;
    const resources = (pins ? pool.filter(item => pins.includes(item.key)) : pool.slice(0,3))
      .map(({key,name,capacity}) => ({name, capacity, remaining:Math.max(0, capacity - (state.progress?.used?.[key] || 0))}));
    return {...projectPlayerScene(order, turnReady(order.current), busy(), prompts.some(node => !node.hidden),
      {hp:hp?.current, max:hp?.max, temp:hp?.temporary, resources, ...(dying ? {deathSaves:dying} : {})}, state.companions?.cards || []),
      canRest:Boolean(order.joined), ...(rested ? {rested} : {})};
  }
  const scene = window.roundtableScenes.connect({
    role:"player",
    settings:document.getElementById("sheet-settings"),
    anchor:document.querySelector('[data-dialog="sheet-settings"]'),
    project,
    // R125: letters. Each card that asks this player something is one letter.
    prompts:[
      {selector:"#party-offer-rail > article", kind:"offer"}, {selector:"#party-notice", kind:"note"},
      {selector:"#party-heard > article", kind:"offer"},
      {selector:".party-questions > div > *", kind:"attack"}, {selector:"#party-calls > *", kind:"attack"},
      {selector:"#party-saves > *", kind:"save"}, {selector:"#party-templates > *", kind:"save"},
      {selector:"#concentration-save", kind:"conc", also:["#concentration-reminder-bonus", "#concentration-reminder-helps"]},
      // R242: what the sheet reminds a player of. A hit that is only "Take all" is no news.
      {selector:"#hit-reminders:not([data-quiet])", kind:"offer", title:card => card.querySelector(".party-offer-accept") ? "Stay on your feet?" : "About that hit"},
      {selector:"#buff-reminders > .buff-reminder", kind:"offer", title:card => card.dataset.id === "rage" ? "Your Rage" : "Your spell can move"},
      {selector:"#up-next-notes", kind:"note", title:"You’re up next", lines:true},
      // At 0 HP the sheet's death-save box is a letter: the d20 they rolled, or Success / Failure.
      {selector:"[data-death-saves]", kind:"save", title:"Death saves"},
      // After an attack, hit riders (Sneak Attack, maneuvers) come as one short letter; it goes once
      // nothing in it can still be used, or when the turn moves on.
      {selector:".strike-followup", kind:"attack", title:"If it hit", open:true},
      {selector:"#attack-riders", kind:"attack", title:"If it hit", open:true}
    ],
    // A cast letter keeps the slot, targets, healing and damage; map shape settings and hints stay on the sheet.
    plain:["#cast-map-field details", "#cast-map-field .hint", "#cast-save-field > p.hint:not(#cast-save-rule)", "#cast-roll-preview",
      "#cast-summon-preview", "[data-death-saves] .death-save-head > strong", "[data-death-saves] .death-save-label"].join(", "),
    // The grimoire's History page: this sheet's own activity, as in the Classic panel.
    history:() => previewEncounter.current().progress?.activity || [],
    // The end-of-fight tale on the parchment, from the same log as the sheet's recap.
    recap() {
      const order = board();
      return order && !order.running && typeof fightRecap === "function" ? fightRecap(order.log) : null;
    },
    // The back of the parchment: saves, checks and skills with their bonuses, as the sheet shows them.
    checks() {
      const text = node => node?.textContent.trim() || "";
      const abilities = [...document.querySelectorAll(".ability-score-list > li")].map(item => ({
        name:text(item.querySelector("button > span:first-child")), check:text(item.querySelector("button > strong")),
        save:text(document.querySelector(`[data-glance-save="${item.querySelector("[data-check]")?.dataset.check}"]`))
      })).filter(item => item.name);
      const skills = [...document.querySelectorAll("#roll-skills [data-roll-name]")].map(entry => ({
        name:entry.dataset.rollName, bonus:text(entry.querySelector("summary > strong"))
      })).filter(item => item.bonus);
      const passive = text(document.querySelector('[data-roll-name="Passive Perception"] strong'));
      return {abilities, skills, passive};
    },
    news:() => document.getElementById("encounter-status")?.textContent.trim() || "",
    // The parchment lists the same rows as the Actions panel; using one presses its sheet control.
    abilities(refreshOption) {
      const state = previewEncounter.current(), stale = !aligned();
      const again = followups(state).map(({id, label, companion, ok, action}) =>
        ({id, name:label, kind:"followup", hint:action.roll || "", cost:"bonus", ok, ...(companion != null ? {companion} : {})}));
      // A feature with a choice of companions to create: its line opens the page with the choices.
      const making = [...document.querySelectorAll("#action-groups article.option-row")].filter(card => creations(card).length).map(card =>
        ({id:card.dataset.pin, name:card.querySelector(".option-title").textContent.trim(), kind:"open", hint:"create", cost:"action",
          ok:!stale && !actionEconomy.reason(state, "owner", "action")}));
      return [...again, ...making, ...sceneAbilityCards().map(({card, control, id}) => {
        refreshOption?.(card, state);
        if (control.hidden) return null;
        // The parchment lists only spells that are prepared (or need no preparing).
        if (control.matches("[data-cast-spell]") && !playbook.isPrepared(card.dataset.pin, state)) return null;
        const tools = control.closest(".option-execute");
        const level = card.querySelector(".spell-level")?.textContent.trim();
        const group = card.querySelector("[data-kind]")?.dataset.kind || "";
        return {id, name:card.querySelector(".option-title").textContent.trim(),
          kind:control.matches("[data-record-attack]") ? "attack" : control.matches("[data-cast-spell]") ? "spell" : "feature",
          hint:level || group, cost:tools.dataset.turnCost?.replace("bonus-action", "bonus") || "", ok:!stale && !control.disabled};
      }).filter(Boolean)];
    },
    // R143: the grimoire's ability pages, in the sheet's own words. Everything on the parchment has a
    // page; so do features and items the sheet only describes, without a way to use them from here.
    pages() {
      const state = previewEncounter.current(), stale = !aligned(), found = new Map();
      for (const {id, name, label, ok, why, companion, action} of followups(state)) found.set(id, {id, name, group:"At hand", hint:[action.roll, "bonus action"].filter(Boolean).join(" · "),
        facts:[], text:String(action.detail || action.notes || "").split(/\n+/).map(line => line.trim()).filter(Boolean),
        uses:[{id, label, ok, why}], ...(companion != null ? {companion} : {})});
      for (const card of document.querySelectorAll("#action-groups article.option-row")) {
        const name = card.querySelector(".option-title")?.textContent.trim(), id = card.dataset.pin || name;
        if (!name || found.has(id) || card.querySelector("[data-feature-level-blocked]")) continue;
        const tools = card.querySelector(".option-execute");
        const control = tools?.querySelector(":is([data-record-attack],[data-cast-spell],[data-feature-use])");
        if (control?.matches("[data-cast-spell]") && !playbook.isPrepared(card.dataset.pin, state)) continue;
        const kind = card.querySelector("[data-kind]")?.dataset.kind || "", level = card.querySelector(".spell-level")?.textContent.trim() || "";
        const cost = tools?.dataset.turnCost?.replace("-", " ") || "";
        const facts = [...card.querySelectorAll(".option-body dl > div")].map(pair =>
          [pair.querySelector("dt")?.textContent.trim() || "", pair.querySelector("dd")?.textContent.trim() || ""])
          .filter(([label, value]) => value && !unread.has(label) && !(label === "Casting time" && /^(1 |a )?(bonus )?(re)?action$/i.test(value)))
          .map(([label, value]) => [label.replace("Dice in description", "Dice"), value]);
        const why = plain(tools?.querySelector("[data-option-availability]:not([hidden])")?.textContent.trim() || "");
        const uses = control && !control.hidden ? [{id, label:control.textContent.trim(), ok:!stale && !control.disabled, why}] : [];
        const busy = plain(actionEconomy.reason(state, "owner", "action"));
        for (const option of creations(card)) uses.push({id:"create:" + option.value, label:"Create " + option.textContent.trim(), ok:!stale && !busy, why:busy});
        const text = proseOf(card);
        if (!uses.length && !text.length) continue;
        found.set(id, {id, name, group:level.replace(/^Cantrip$/, "Cantrips") || {Attack:"Attacks", Scroll:"Items", Item:"Items"}[kind] || "Features",
          hint:[level || kind, cost].filter(Boolean).join(" · "), facts, text, uses});
      }
      const order = page => pageOrder.findIndex(group => page.group.startsWith(group));
      return [...found.values()].sort((a, b) => order(a) - order(b) || a.group.localeCompare(b.group));
    },
    // Every spell slot and tracked resource, pinned ones first.
    pools() {
      const state = previewEncounter.current(), pins = layoutPreferences.pinnedResources() || [];
      const at = key => pins.includes(key) ? pins.indexOf(key) : pins.length;
      return encounterTracker.resources(state).filter(item => item.capacity > 0).map(({key, name, capacity}) => {
        const slot = /^(Spell slot|Pact Magic slot):(\d+)$/.exec(key);
        return {key, name, capacity, remaining:Math.max(0, capacity - (state.progress?.used?.[key] || 0)),
          ...(slot ? {slot:Number(slot[2]), ...(slot[1] === "Spell slot" ? {} : {pact:true})} : {})};
      }).sort((a, b) => at(a.key) - at(b.key)).map(({key, ...item}) => item);
    },
    use(id, ability, {target, refreshOption}) {
      const order = board();
      if (!order?.joined || !aligned()) return "Your sheet is catching up. Try again in a moment.";
      const state = previewEncounter.current(), again = followups(state).find(item => item.id === ability);
      if (again) {
        if (!again.ok) return again.why || "That is not available right now.";
        playbook.followupButton(again.action, state).click();
        return true;
      }
      if (ability.startsWith("create:")) {
        const made = [...document.querySelectorAll("#action-groups article.option-row")].flatMap(creations).find(option => "create:" + option.value === ability);
        const why = actionEconomy.reason(state, "owner", "action");
        if (!made || why) return why || "That is not available right now.";
        companionControls.createCannon(made.value);
        return true;
      }
      const found = sceneAbilityCards().find(item => item.id === ability);
      if (!found) return "That is not available right now.";
      refreshOption?.(found.card, previewEncounter.current());
      // At 0 HP, what keeps the character up is spent by the button that also keeps them up.
      const stay = [...document.querySelectorAll("#hit-reminders [data-stays]")].find(button => button.dataset.stays === ability);
      if (stay) { stay.click(); return true; }
      if (found.control.hidden || found.control.disabled) return "That is not available right now.";
      const picked = target(), row = picked && order.rows.find(item => item.id === picked.id);
      window.roundtableScenes.invoke(found.control, row && row.score != null ? {...row, name:picked.name} : null);
      return true;
    },
    tools(action, id, folio, {target, refreshOption}) {
      const order = board();
      if (!order?.joined) return false;
      if (action === "actions") {
        folio.show(encounterTracker.ownerName || "Your turn", order.id, panel =>
          sceneActions(panel, board, target, refreshOption, aligned));
      } else if (action === "responses") {
        folio.replies(order.id,prompts);
      } else if (action === "history") {
        folio.history(order.id, () => previewEncounter.current().progress?.activity || [], "Your activity");
      } else return false;
      return true;
    },
    dispatch(action, id, amount, detail) {
      if (action === "next") return endTurnFor(id);
      // A rest the DM called is taken through its card (so the DM sees it done); otherwise the
      // sheet's own rest. Either way the rest form comes up as a letter.
      if (action === "rest") {
        const kind = detail.kind === "long" ? "long" : "short";
        const called = [...document.querySelectorAll("#party-offer-rail button")].find(button => !button.disabled && button.textContent.trim() === "Take " + kind + " rest");
        const own = document.querySelector('#rest-picker [data-rest="' + kind + '"]');
        if (!called && !own) return false;
        (called || own).click();
        return true;
      }
      // Own HP from the grimoire: the sheet's HP box does the work (concentration, death saves, log).
      if (action === "damage" || action === "heal") {
        const box = document.querySelector("[data-hp-quick]"), field = box?.querySelector("[data-hp-amount]");
        const button = box?.querySelector('[data-hp-op="' + action + '"]');
        if (!field || !button || id !== board()?.rows.find(row => row.key === "owner")?.id) return false;
        field.value = String(amount);
        button.click();
        return true;
      }
      if (action === "sheet" || action === "classic") {
        requestAnimationFrame(() => document.dispatchEvent(new Event("roundtable-combat")));
        return "classic";
      }
      return false;
    }
  });
  const sync = () => scene.update(Boolean(board()?.joined));
  document.addEventListener("preview-encounter-change", sync);
  const observer = new MutationObserver(sync);
  for (const node of prompts) observer.observe(node, {attributes:true, attributeFilter:["hidden"]});
  return {sync};
};

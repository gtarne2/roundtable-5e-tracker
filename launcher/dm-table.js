// Table tools beside initiative: reaction calls to players (R82), damage from lasting spell
// areas (R84), encounter difficulty (R85) and the end-of-fight recap (R86).
function setupDmTable({change, shownName, status, spellText, saveBonus, saveRules, resistance, resistLabel, resist, addCondition, conditionsOf}) {
  const el = id => document.getElementById(id);
  const make = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (className) node.className = className;
    return node;
  };
  const button = (text, onclick, className) => {
    const node = make("button", text, className);
    node.type = "button";
    node.onclick = onclick;
    return node;
  };
  let room;
  const rowName = id => {
    const row = room?.combat?.rows.find(r => r.id === id);
    return row ? shownName(row) : "Someone";
  };
  const memberName = member => room?.combat?.rows.find(r => r.damage_recipient === member)?.name
    || room?.members?.find(m => m.member_id === member)?.name || "A player";
  const players = () => (room?.combat?.rows || []).filter(r => !r.enemy && r.damage_recipient);

  // Dice such as "3d8", "2d6+3" or "8d6 + 1d4".
  function roll(text) {
    const expression = String(text || "").replace(/\s+/g, "");
    if (!/^\d*d\d+([+-]\d*d?\d+)*$/i.test(expression)) return null;
    let total = 0;
    for (const [, sign, count, sides, flat] of expression.matchAll(/([+-]?)(?:(\d*)d(\d+)|(\d+))/gi)) {
      let value = 0;
      if (sides) for (let i = 0; i < (Number(count) || 1); i++) value += monsterAssist.die(Number(sides));
      else value = Number(flat);
      total += sign === "-" ? -value : value;
    }
    return Math.max(0, total);
  }

  // Reaction calls (R82). The DM asks chosen players whether they react to what a creature is
  // doing: leaving their reach, casting a spell or attacking. Each player answers from their
  // sheet, and the answers show here until the turn moves on.
  const TRIGGERS = {
    leaves_reach: {label: "Leaves reach", phrase: "is leaving someone's reach", hint: "Opportunity attack"},
    casts_spell: {label: "Casts a spell", phrase: "is casting a spell", hint: "Counterspell and similar"},
    attacks: {label: "Attacks", phrase: "is attacking", hint: "Shield, Protection and similar"},
    other: {label: "Other", phrase: "is doing something", hint: "Any reaction"},
  };
  const drafts = new Map();
  // What the sheets' own passes taught us (R82): a member whose reaction is spent until their
  // next turn, and the kinds of call a member's sheet has no reaction for. Those members start
  // unticked, and the DM can still tick them.
  const spent = new Map(), cannot = new Map();
  // R177: a player whose sheet says they can't act is left unticked too.
  const stuck = member => room.members?.find(m => m.member_id === member)?.inspection?.vitals?.conditions?.find(name => /^(incapacitated|paralyzed|petrified|stunned|unconscious)\b/i.test(name));
  const blocked = (member, trigger) => stuck(member) ? stuck(member) : spent.has(member) ? "reaction used" : cannot.get(member)?.has(trigger) ? "nothing to react with" : "";
  function learn() {
    const board = room.combat;
    if (!board.running) { spent.clear(); cannot.clear(); return; }
    // A reaction comes back at the start of its owner's next turn, not one already under way.
    const turn = board.round + ":" + board.current;
    const current = board.rows.find(r => r.id === board.current);
    if (current?.damage_recipient && spent.has(current.damage_recipient) && spent.get(current.damage_recipient) !== turn) spent.delete(current.damage_recipient);
    for (const call of board.calls || []) for (const [member, answer] of Object.entries(call.answers || {})) {
      if (answer.unable === "used" || answer.reacted) { if (!spent.has(member)) spent.set(member, turn); }
      else if (answer.unable === "no_reaction") {
        if (!cannot.has(member)) cannot.set(member, new Set());
        cannot.get(member).add(call.trigger);
      }
    }
  }
  function callForm(row) {
    learn();
    const stats = row.enemy?.template?.monster.stats;
    const casts = [row.actions?.rules, stats?.traits, stats?.actions].some(list => list?.some(entry => /spellcasting/i.test(entry.name)));
    const draft = drafts.get(row.id) || {trigger: casts ? "casts_spell" : "leaves_reach", detail: "", picked: new Map()};
    drafts.set(row.id, draft);
    const fold = make("details", null, "dm-call-form");
    fold.append(make("summary", "Ask players for reactions"));
    const triggers = make("div", null, "dm-call-triggers");
    triggers.setAttribute("role", "group");
    triggers.setAttribute("aria-label", "What is happening");
    const detail = Object.assign(document.createElement("input"), {maxLength: 80, value: draft.detail});
    detail.setAttribute("aria-label", "Detail for players");
    const placeholder = () => { detail.placeholder = draft.trigger === "casts_spell" ? "Spell and level, such as Fireball (3rd)" : draft.trigger === "attacks" ? "Target, such as Lark" : "Optional detail"; };
    const who = make("div", null, "dm-call-who");
    const list = players();
    const ticked = player => draft.picked.has(player.damage_recipient) ? draft.picked.get(player.damage_recipient) : !blocked(player.damage_recipient, draft.trigger);
    function renderWho() {
      who.replaceChildren(...list.map(player => {
        const member = player.damage_recipient;
        const why = blocked(member, draft.trigger);
        const label = make("label", null, why ? "dm-muted" : null);
        const box = Object.assign(document.createElement("input"), {type: "checkbox", checked: ticked(player)});
        box.onchange = () => draft.picked.set(member, box.checked);
        label.append(box, " " + player.name + (why ? " (" + why + ")" : ""));
        return label;
      }));
    }
    for (const [value, trigger] of Object.entries(TRIGGERS)) {
      const pick = button(trigger.label, () => {
        draft.trigger = value;
        draft.picked.clear();
        for (const other of triggers.children) other.setAttribute("aria-pressed", String(other === pick));
        placeholder();
        renderWho();
      });
      pick.title = trigger.hint;
      pick.setAttribute("aria-pressed", String(draft.trigger === value));
      triggers.append(pick);
    }
    placeholder();
    renderWho();
    fold.addEventListener("toggle", () => { if (fold.open) { learn(); renderWho(); } });
    detail.oninput = () => { draft.detail = detail.value; };
    const send = button("Ask", async () => {
      const recipients = list.filter(ticked).map(p => p.damage_recipient);
      if (!recipients.length) { status.textContent = "Tick at least one player to ask."; return; }
      if (await change({kind: "call_reaction", call: {id: crypto.randomUUID(), source: row.id, trigger: draft.trigger, detail: draft.detail.trim(), recipients}})) {
        draft.detail = "";
        draft.picked.clear();
        status.textContent = "Asked " + recipients.length + (recipients.length === 1 ? " player" : " players") + " about " + shownName(row) + ".";
      }
    }, "dm-primary");
    if (!list.length) fold.append(make("p", "No players are in the turn order yet.", "dm-muted"));
    else fold.append(triggers, detail, who, send);
    return fold;
  }
  let callsKey;
  function renderCalls() {
    learn();
    const calls = room.combat.calls || [];
    const key = JSON.stringify([calls, room.combat.rows.map(r => [r.id, r.name])]);
    if (key === callsKey) return;
    callsKey = key;
    el("dm-calls").hidden = !calls.length;
    el("dm-call-list").replaceChildren(...calls.map(call => {
      const box = make("article", null, "dm-area dm-call");
      const trigger = TRIGGERS[call.trigger] || TRIGGERS.other;
      box.append(make("p", rowName(call.source_id) + " " + trigger.phrase + (call.detail ? ": " + call.detail : ""), "dm-area-head"));
      const answers = make("ul", null, "dm-call-answers");
      for (const member of call.recipients) {
        const answer = call.answers?.[member];
        const item = make("li");
        const passed = answer?.unable === "used" ? "Can't: reaction already used" : answer?.unable === "no_reaction" ? "Can't: nothing to react with" : answer?.note ? "Can't: " + answer.note : "Passes";
        item.append(make("strong", memberName(member) + " "), make("span", !answer ? "Waiting…" : answer.reacted ? "Reacts" + (answer.note ? ": " + answer.note : "") : passed, answer?.reacted ? "dm-call-react" : "dm-muted"));
        answers.append(item);
      }
      box.append(answers);
      const actions = make("div", null, "dm-area-actions");
      actions.append(button("Close", () => change({kind: "dismiss_call", id: call.id})));
      box.append(actions);
      return box;
    }));
  }

  // Lasting spell areas (R84, R151). A creature is caught when it enters the area, or when it
  // starts or ends its turn there; which of those count, and whether the area does damage, asks
  // for a save or both, comes from the spell's own text. With the Owlbear map linked, the
  // dashboard notices each for enemies; any area can also be used by hand on a creature the DM
  // picks. A spell without a text here deals its damage on entering and at the start of a turn.
  const UNREAD = {edges: ["start"], enters: true, conditions: [], damages: true, ability: ""};
  let ruleCache = new Map();
  function ruleOf(t) {
    const member = room.members?.find(m => m.member_id === t.member_id);
    const text = spellText(member, t.spell)?.text || "";
    let rule = ruleCache.get(t.id);
    if (rule?.from !== text) {
      const read = text && turnReminders.areaRule(text);
      // A text that never mentions entering or a turn there (Call Lightning) prompts for nothing.
      const silent = Boolean(text) && !/\b(?:enters?|(?:starts?|ends?) (?:its|it|their) turns?)\b/i.test(text);
      rule = {from: text, ...(read || {...UNREAD, unread: true, ...(silent ? {edges: [], enters: false} : {})})};
      ruleCache.set(t.id, rule);
    }
    return rule;
  }
  // Web's 2d4 is for burning webs, not for standing in them.
  const hurts = t => Boolean(t.damage && ruleOf(t).damages);
  const lasting = () => (room.combat.templates || []).filter(t => t.lasts !== "turn" && !t.anchor && (hurts(t) || !ruleOf(t).unread));
  let turnRows = [], turn = null, seen = new Map(), hit = new Map();
  const prompts = [];
  let jumped = false, undone = false;
  function watchZones() {
    const board = room.combat;
    const templates = lasting();
    const key = board.running ? board.round + ":" + board.current : null;
    if (key !== turn) {
      // Next Turn moved on from the creature whose turn it was; Start and a reload did not.
      const before = turn && key && !jumped ? board.rows.filter(r => turnRows.includes(r.id)) : [];
      const asked = hit;
      turn = key;
      // R220: monsters that act together start and end their turns together.
      const now = key ? board.rows.filter(r => r.id === board.current || r.with === board.current) : [];
      turnRows = now.map(r => r.id);
      seen = new Map();
      hit = new Map();
      prompts.length = 0;
      // R193: a turn the DM took back was asked about when it first came.
      if (key) for (const t of templates) {
        const inside = new Set(t.inside || []), {edges} = ruleOf(t);
        seen.set(t.id, inside);
        // Once a turn: a creature that walked in on its turn was asked then.
        for (const row of before)
          if (row.enemy && edges.includes("end") && inside.has(row.id) && !asked.get(t.id)?.has(row.id)) prompt(t, row, "ended its turn in", false);
        for (const row of now)
          if (!undone && row.enemy && edges.includes("start") && inside.has(row.id)) prompt(t, row, "starts its turn in");
      }
    }
    jumped = undone = false;
    if (!key) return;
    for (const t of templates) {
      if (!Array.isArray(t.inside)) continue;
      const before = seen.get(t.id);
      if (!before) { seen.set(t.id, new Set(t.inside)); continue; }
      for (const id of t.inside) {
        if (before.has(id)) continue;
        before.add(id);
        const row = board.rows.find(r => r.id === id);
        if (row?.enemy && ruleOf(t).enters) prompt(t, row, "enters");
      }
    }
    for (let i = prompts.length - 1; i >= 0; i--) if (!templates.some(t => t.id === prompts[i].template.id)) prompts.splice(i, 1);
  }
  // The conditions a failed save in this area would still add.
  const brings = (t, row) => ruleOf(t).conditions.filter(name => !conditionsOf(row.enemy).some(c => c.toLowerCase().startsWith(name.toLowerCase())));
  const saveOf = t => { const ability = t.save?.ability || ruleOf(t).ability; return ability ? ability.charAt(0).toUpperCase() + ability.slice(1) + " save" + (t.save ? " DC " + t.save.dc : "") : ""; };
  // `counts` is false for a turn that just ended: the next turn's own count starts fresh.
  function prompt(template, row, verb, counts = true) {
    if (row.enemy.hp === 0 || !dmSettings.get("remindAreas")) return;
    if (!hurts(template)) {
      // Nothing to save against twice: a creature already caught is asked about breaking free.
      if (ruleOf(template).conditions.length && !brings(template, row).length) return;
    }
    if (!counts) { prompts.push({id: crypto.randomUUID(), template, row: row.id, verb}); return; }
    const done = hit.get(template.id) || new Set();
    hit.set(template.id, done);
    if (done.has(row.id)) return;
    done.add(row.id);
    prompts.push({id: crypto.randomUUID(), template, row: row.id, verb});
  }
  const caster = t => room.combat.rows.find(r => r.damage_recipient === t.member_id)?.name || "its caster";
  const describe = t => !hurts(t) ? [saveOf(t), ruleOf(t).conditions.join(", ")].filter(Boolean).join(" · ") : t.damage + (t.damage_type ? " " + t.damage_type : "") + (t.extra_damage ? " + " + t.extra_damage + " " + t.extra_damage_type : "")
    + (t.save ? " · " + t.save.ability.charAt(0).toUpperCase() + t.save.ability.slice(1) + " save DC " + t.save.dc + (t.save.on_success === "half" ? ", half on success" : "") : "");
  // R180: damage rolled at the table is typed beside the button; an empty box rolls it here.
  const typed = new Map();
  function amounts(id, template, label, onclick, className) {
    const held = typed.get(id) || ["", ""];
    typed.set(id, held);
    const go = button("", onclick, className);
    const fields = [template.damage, template.extra_damage].map((dice, at) => {
      if (!dice) return null;
      const field = Object.assign(document.createElement("input"), {type: "number", min: 0, max: 100000, placeholder: dice, value: held[at], className: "dm-zone-amount"});
      const type = at ? template.extra_damage_type : template.damage_type;
      field.setAttribute("aria-label", dice + (type ? " " + type : "") + " damage you rolled for " + template.spell);
      field.title = "Type the damage you rolled, or leave it empty to roll " + dice + " here";
      field.oninput = () => { held[at] = field.value; name(); };
      field.onkeydown = event => { if (event.key === "Enter") { event.preventDefault(); go.click(); } };
      return field;
    }).filter(Boolean);
    const name = () => { go.textContent = held.some(Boolean) && !dmSettings.get("assistDefault") ? "Queue" : label; };
    name();
    return [...(dmSettings.get("assistDefault") ? [] : fields), go];
  }
  async function queue(template, targets, id) {
    const held = dmSettings.get("assistDefault") ? [] : typed.get(id) || [];
    const read = (dice, text) => /^\d+$/.test(text || "") ? Math.min(100000, Number(text)) : roll(dice);
    const amount = read(template.damage, held[0]);
    if (amount === null) { status.textContent = "Couldn't read the damage dice " + template.damage + "."; return false; }
    // R112: a second damage type is rolled as its own part.
    const extra = template.extra_damage ? read(template.extra_damage, held[1]) : null;
    const edit = {kind: "queue_zone", id: crypto.randomUUID(), template: template.id, targets, amount};
    if (extra !== null) edit.extra_amount = extra;
    const ok = await change(edit);
    if (ok) typed.delete(id);
    if (ok) status.textContent = "Queued " + amount + " " + (template.damage_type || "") + (extra !== null ? " + " + extra + " " + template.extra_damage_type : "")
      + " damage from " + template.spell + (held[0] || held[1] ? "" : " (rolled " + describe(template).split(" · ")[0] + ")") + ". Resolve it under Area spells.";
    return ok;
  }
  const picks = new Map();
  let zonesKey;
  function renderZones() {
    const templates = lasting();
    const board = room.combat;
    const key = JSON.stringify([templates, dmSettings.get("assistDefault"), prompts.map(p => [p.id, p.queued, ruleOf(p.template).from.length]), templates.map(t => ruleOf(t).from.length), board.rows.map(r => [r.id, shownName(r), prompts.length && r.actions?.resistance?.left, prompts.length && r.enemy ? conditionsOf(r.enemy) : 0])]);
    if (key === zonesKey) return;
    zonesKey = key;
    el("dm-zones").hidden = !templates.length;
    const items = [];
    for (const p of prompts) {
      const box = make("article", null, "dm-area dm-zone-prompt");
      box.append(make("p", rowName(p.row) + " " + p.verb + " " + p.template.spell + " (" + caster(p.template) + ") · " + describe(p.template), "dm-area-head"));
      const actions = make("div", null, "dm-area-actions");
      const drop = () => { const at = prompts.indexOf(p); if (at >= 0) prompts.splice(at, 1); zonesKey = null; renderZones(); };
      const row = board.rows.find(r => r.id === p.row), adds = row?.enemy ? brings(p.template, row) : [], rule = ruleOf(p.template);
      const live = () => room.combat.rows.find(r => r.id === p.row);
      const fail = async said => {
        for (const name of adds) if (!live()?.enemy || !await addCondition(live(), name, rule.brief)) return;
        drop();
        status.textContent = rowName(p.row) + (said || " failed") + "." + (adds.length ? " Added " + adds.join(", ") + "." : "");
      };
      if (!rule.unread) box.append(make("p", rule.text, "dm-waiting-hint"));
      if (hurts(p.template)) {
        if (!p.queued) actions.append(...amounts(p.id, p.template, "Roll and queue " + p.template.damage, async () => { if (await queue(p.template, [p.row], p.id)) { p.queued = true; if (adds.length) { zonesKey = null; renderZones(); } else drop(); } }, "dm-primary"));
        // The save itself is made with the damage, under Area spells.
        if (adds.length) actions.append(button("Add " + adds.join(", "), () => fail(" failed its save")));
        actions.append(button(p.queued ? "Done" : "Skip", drop));
      } else {
        const bonus = p.template.save && row ? saveBonus(row, p.template.save.ability) : null;
        if (bonus !== null) actions.append(button("Roll it", () => {
          const rules = saveRules(live() || row, p.template.save.ability, true);
          const left = resistance(live() || row)?.left;
          if (rules.fail && !left) return fail(" is " + rules.fail + " and fails the save");
          if (rules.fail) { status.textContent = rowName(p.row) + " is " + rules.fail + " and fails the save."; return; }
          const roll = monsterAssist.rollSave(rules), total = roll.d20 + bonus, dc = p.template.save.dc;
          const said = " rolled " + monsterAssist.saveDie(roll) + (bonus < 0 ? " − " : " + ") + Math.abs(bonus) + " = " + total;
          // R185: with Legendary Resistance left the DM decides, so the prompt stays.
          if (total < dc && left) { status.textContent = rowName(p.row) + said + " and failed."; return; }
          if (total < dc) return fail(said + " and failed");
          drop();
          status.textContent = rowName(p.row) + said + " and saved.";
        }, "dm-primary"));
        actions.append(button("Saved", drop), button(adds.length ? "Failed: " + adds.join(", ") : "Failed", () => fail()));
        if (resistance(row)?.left) actions.append(button(resistLabel(row), async () => { if (await resist(live() || row)) drop(); }));
      }
      box.append(actions);
      items.push(box);
    }
    for (const t of templates) {
      const box = make("article", null, "dm-area dm-zone");
      const inside = Array.isArray(t.inside) ? t.inside.map(rowName) : null;
      box.append(make("p", t.spell + " (" + caster(t) + ") · " + describe(t), "dm-area-head"));
      if (inside) box.append(make("p", inside.length ? "Inside on the map: " + inside.join(", ") : "Nobody inside on the map.", "dm-waiting-hint"));
      const actions = make("div", null, "dm-area-actions");
      const select = document.createElement("select");
      select.setAttribute("aria-label", (hurts(t) ? "Creature to damage with " : "Creature to save against ") + t.spell);
      for (const row of board.rows) select.add(new Option(shownName(row), row.id));
      if (picks.has(t.id) && board.rows.some(r => r.id === picks.get(t.id))) select.value = picks.get(t.id);
      else if (board.rows.some(r => r.id === board.current)) select.value = board.current;
      select.onchange = () => picks.set(t.id, select.value);
      actions.append(select, ...hurts(t) ? amounts(t.id, t, "Roll and queue", async () => { if (await queue(t, [select.value], t.id)) { zonesKey = null; renderZones(); } }) : [button("Ask for the save", () => {
        const row = board.rows.find(r => r.id === select.value);
        if (!row?.enemy) { status.textContent = rowName(select.value) + " rolls their own save: " + saveOf(t) + "."; return; }
        prompts.push({id: crypto.randomUUID(), template: t, row: row.id, verb: "is caught in"});
        zonesKey = null;
        renderZones();
      })]);
      box.append(actions);
      items.push(box);
    }
    el("dm-zone-list").replaceChildren(...items);
  }

  // Encounter difficulty (R85) from each enemy's XP, or its challenge rating, against the
  // party's thresholds: the 2014 DMG's adjusted XP or the 2024 DMG's XP budget.
  const CR_XP = {"0": 10, "1/8": 25, "1/4": 50, "1/2": 100, "1": 200, "2": 450, "3": 700, "4": 1100, "5": 1800, "6": 2300, "7": 2900, "8": 3900, "9": 5000, "10": 5900,
    "11": 7200, "12": 8400, "13": 10000, "14": 11500, "15": 13000, "16": 15000, "17": 18000, "18": 20000, "19": 22000, "20": 25000, "21": 33000, "22": 41000,
    "23": 50000, "24": 62000, "25": 75000, "26": 90000, "27": 105000, "28": 120000, "29": 135000, "30": 155000};
  // Easy, Medium, Hard, Deadly per character, levels 1 to 20.
  const DMG_2014 = [[25,50,75,100],[50,100,150,200],[75,150,225,400],[125,250,375,500],[250,500,750,1100],[300,600,900,1400],[350,750,1100,1700],
    [450,900,1400,2100],[550,1100,1600,2400],[600,1200,1900,2800],[800,1600,2400,3600],[1000,2000,3000,4500],[1100,2200,3400,5100],[1250,2500,3800,5700],
    [1400,2800,4300,6400],[1600,3200,4800,7200],[2000,3900,5900,8800],[2100,4200,6300,9500],[2400,4900,7300,10900],[2800,5700,8500,12700]];
  // Low, Moderate, High per character.
  const DMG_2024 = [[50,75,100],[100,150,200],[150,225,400],[250,375,500],[500,750,1100],[600,1000,1400],[750,1300,1700],[1000,1700,2100],
    [1300,2000,2600],[1600,2300,3100],[1900,2900,4100],[2200,3700,4700],[2600,4200,5400],[2900,4900,6200],[3300,5400,7800],[3800,6100,9800],
    [4500,7200,11700],[5000,8700,14200],[5500,10700,17200],[6400,13200,22000]];
  const MULTIPLIERS = [0.5, 1, 1.5, 2, 2.5, 3, 4, 5];
  const STORE = "aurora-dm-difficulty-v1";
  let prefs = {level: 1, size: null, rules: "auto"};
  try { Object.assign(prefs, JSON.parse(localStorage.getItem(STORE)) || {}); } catch {}
  const save = () => { try { localStorage.setItem(STORE, JSON.stringify(prefs)); } catch {} };
  const levelInput = el("dm-party-level"), sizeInput = el("dm-party-size"), rulesInput = el("dm-difficulty-rules");
  levelInput.value = prefs.level;
  sizeInput.value = prefs.size ?? "";
  rulesInput.value = prefs.rules;
  levelInput.onchange = () => { prefs.level = Math.max(1, Math.min(20, Math.round(levelInput.valueAsNumber) || 1)); save(); renderDifficulty(true); };
  sizeInput.onchange = () => { prefs.size = sizeInput.value === "" ? null : Math.max(1, Math.min(12, Math.round(sizeInput.valueAsNumber) || 1)); save(); renderDifficulty(true); };
  rulesInput.onchange = () => { prefs.rules = rulesInput.value; save(); renderDifficulty(true); };
  const thousands = n => n.toLocaleString("en-US");
  function xpOf(enemy) {
    const stats = enemy.template?.monster?.stats;
    if (!stats) return null;
    if (Number.isInteger(stats.details?.xp) && stats.details.xp >= 0) return stats.details.xp;
    const cr = String(stats.challenge ?? "").trim().match(/^(\d+\/\d+|\d+)(?=\s|\(|$)/)?.[1];
    return cr && CR_XP[cr] != null ? CR_XP[cr] : null;
  }
  function difficulty(enemies) {
    if (!enemies.length) return null;
    // R155: guests count once they are in the order, or while nobody is yet. One who waits out a
    // fight that others have joined isn't part of it.
    const seated = room.combat.rows.filter(row => row.guest).length, app = players().length;
    const guests = seated || (app ? 0 : (room.combat.guests || []).length);
    const size = prefs.size || (app || (room.members || []).filter(m => m.member_id !== room.self_id).length) + guests || 1;
    const level = prefs.level;
    const known = enemies.map(xpOf).filter(xp => xp !== null);
    const unknown = enemies.length - known.length;
    const standing = enemies.filter(enemy => enemy.hp !== 0 && !enemy.stance).length;
    if (!known.length) return {rating:"Unrated", line:"No XP or challenge rating",
      detail:"Add a challenge rating or XP to estimate difficulty.", standing, count:enemies.length};
    const total = known.reduce((a, b) => a + b, 0);
    const editions = enemies.map(enemy => enemy.template?.pack?.edition).filter(Boolean);
    const rules = prefs.rules !== "auto" ? prefs.rules : editions.length && editions.every(e => /2024/.test(e)) ? "2024" : "2014";
    const skipped = unknown ? " · " + unknown + " unrated" : "";
    if (rules === "2024") {
      const [low, moderate, high] = DMG_2024[level - 1].map(v => v * size);
      const rating = total >= high ? (total > high ? "Above High" : "High") : total >= moderate ? "Moderate" : total >= low ? "Low" : "Below Low";
      return {rating, skipped, line: thousands(total) + " XP", detail: "2024 DMG budget for " + size + " level-" + level + " characters: Low " + thousands(low) + ", Moderate " + thousands(moderate) + ", High " + thousands(high) + ".", standing, count: enemies.length};
    }
    const counted = known.length;
    let step = counted <= 1 ? 1 : counted === 2 ? 2 : counted <= 6 ? 3 : counted <= 10 ? 4 : counted <= 14 ? 5 : 6;
    if (size < 3) step += 1;
    else if (size >= 6) step -= 1;
    const multiplier = MULTIPLIERS[Math.max(0, Math.min(MULTIPLIERS.length - 1, step))];
    const adjusted = Math.round(total * multiplier);
    const [easy, medium, hard, deadly] = DMG_2014[level - 1].map(v => v * size);
    const rating = adjusted >= deadly ? "Deadly" : adjusted >= hard ? "Hard" : adjusted >= medium ? "Medium" : adjusted >= easy ? "Easy" : "Trivial";
    return {rating, skipped, line: thousands(adjusted) + " adjusted XP (" + thousands(total) + " × " + multiplier + ")",
      detail: "2014 DMG thresholds for " + size + " level-" + level + " characters: Easy " + thousands(easy) + ", Medium " + thousands(medium) + ", Hard " + thousands(hard) + ", Deadly " + thousands(deadly) + ".",
      standing, count: enemies.length};
  }
  let difficultyKey, practising = false;
  function renderDifficulty(force = false) {
    // The practice party brings its own level (R156). It isn't saved over the DM's.
    if (room?.practice && !practising) {
      practising = true;
      prefs = {...prefs, level: room.practice.level, size: null};
      levelInput.value = prefs.level;
      sizeInput.value = "";
    }
    const board = room?.combat;
    const result = board && difficulty(board.rows.filter(row => row.enemy && !row.guest).map(row => row.enemy));
    const key = JSON.stringify([result, prefs]);
    if (!force && key === difficultyKey) return;
    difficultyKey = key;
    el("dm-difficulty").hidden = !result;
    if (!result) return;
    const line = el("dm-difficulty-line");
    // A one-line fold under the turn list (playtest 5): the DM checks it now and then.
    line.replaceChildren(make("strong", result.rating), result.skipped || "", result.standing < result.count ? " · " + result.standing + " of " + result.count + " standing" : "");
    el("dm-difficulty-xp").textContent = result.line + ".";
    line.dataset.rating = result.rating.toLowerCase().replace(/\s+/g, "-");
    el("dm-difficulty-detail").textContent = result.detail + (result.skipped ? " Unrated enemies are excluded." : "");
  }

  // Fight recap (R86), once the encounter has ended.
  let recapKey, recapText = "";
  el("dm-recap-copy").onclick = async () => {
    try { await navigator.clipboard.writeText(recapText); status.textContent = "Copied the recap."; }
    catch { status.textContent = "Copying isn't available here. Select the recap text instead."; }
  };
  el("dm-recap-clear").onclick = () => change({kind: "clear_log"});
  // The pop-up (R101) opens by itself once, when a fight this page watched ends.
  let recap = null, sawRunning = false;
  const popup = celebrate => recapPopup.show(recap, {celebrate, actions: [{label: "Copy recap", run: async button => {
    try { await navigator.clipboard.writeText(recapText); button.textContent = "Copied"; }
    catch { button.textContent = "Copying isn't available"; }
  }}]});
  el("dm-recap-show").onclick = () => popup(false);
  function renderRecap() {
    const board = room.combat;
    recap = !board.running ? fightRecap(board.log, board.round) : null;
    if (board.running) sawRunning = true;
    else {
      // Only the end of a fight with something in its log opens it; a later log change never does.
      if (sawRunning && recap && dmSettings.get("recapPopup")) popup(true);
      sawRunning = false;
    }
    if (!recap) recapPopup.close();
    const key = JSON.stringify([board.running, board.log?.length, recap?.text]);
    if (key === recapKey) return;
    recapKey = key;
    el("dm-recap").hidden = !recap;
    recapText = recap?.text || "";
    el("dm-recap-body").replaceChildren(...(recap?.lines || []).map((text, i) => make("p", text, i ? "dm-recap-line" : "dm-recap-head")));
  }

  return {
    callForm,
    difficultyOf: difficulty,
    // The DM changed whose turn it is, or loaded or started a fight: no turn ended.
    jump(back = false) { jumped = true; undone = back; },
    render(state) {
      room = state;
      if (!room?.combat || room.ended) return;
      watchZones();
      renderCalls();
      renderZones();
      renderDifficulty();
      renderRecap();
    },
  };
}

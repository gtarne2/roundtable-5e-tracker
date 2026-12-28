function setupMonsterActions(el, change, selectRow, areaDamage, tellGuests, castFocus) {
  const panel = el("dm-monster-actions");
  const picker = el("dm-action-rule");
  // R134: one switch, kept as a DM setting and shown at the top of the attack window.
  const rolling = () => dmSettings.get("assistDefault");
  const fullDiceCrits = () => tableRules.is("crits", "full");
  const rollSwitch = el("dm-roll-for-me"), rollInput = rollSwitch.querySelector("input");
  const dialog = el("dm-action-dialog");
  const form = el("dm-action-form");
  const fields = el("dm-action-fields");
  const submit = el("dm-action-submit");
  const status = form.querySelector("[role=status]");
  const recharge = el("dm-recharge-form");
  const labels = {action:"Action", bonus:"Bonus action", reaction:"Reaction", legendary:"Legendary", manual:"No action slot"};
  const resetLabels = {manual:"Manual / rest", start:"Start of own turn", end:"End of own turn", round:"Round advance"};
  const outcomes = {table:"Not decided yet", hit:"Hit", miss:"Miss", save_success:"Saved", save_failure:"Failed save"};
  // The results each kind of ability can have (monsterAssist.needs).
  const results = {attack:["table","hit","crit","miss"], save:["table","save_failure","save_success"], damage:["table"], none:["table"],
    open:["table","hit","crit","miss","save_failure","save_success"]};
  // A crit is recorded as a hit with a natural 20, so the room needs no result of its own for it.
  const resultLabels = {...outcomes, crit:"Crit"};
  const questions = {attack:"Attack hit or reaction", save:"Saving throw", magic_missile:"Magic Missile reaction"};
  const history = el("dm-action-history");
  let room, row, currentId, busy, draft;
  const rule = () => row?.actions?.rules.find(r => r.id === picker.value);
  const targetName = (state, id) => state.combat.rows.find(candidate => candidate.id === id)?.name
    || state.members?.find(member => member.member_id === id)?.name;
  const make = (tag, text) => {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    return node;
  };
  const number = (value, min = 0, max = 4294967295) => {
    const input = make("input");
    input.type = "number";
    input.min = min;
    input.max = max;
    input.value = value ?? "";
    return input;
  };
  const select = (choices, value) => {
    const input = make("select");
    input.replaceChildren(...Object.entries(choices).map(([key, label]) => new Option(label, key)));
    if (value !== undefined) input.value = value;
    return input;
  };
  const text = (max, multiline = false, required = false) => {
    const input = make(multiline ? "textarea" : "input");
    input.maxLength = max;
    input.required = required;
    return input;
  };
  function field(container, name, input) {
    const label = make("label");
    const title = make("span", name);
    title.className = "dm-field-name";
    input.setAttribute("aria-label", name);
    label.append(title, input);
    container.append(label);
    return input;
  }
  const toggle = checked => Object.assign(make("input"), {type:"checkbox", checked});
  const read = input => input.value === "" ? null : input.valueAsNumber;
  const controlButton = (label, onclick) => Object.assign(make("button", label), {type:"button", onclick});

  // A quiet detail beside a field's name, such as "AC 16" or "2d6+4 slashing".
  function hint(input, detail) {
    const title = input.closest("label").querySelector(".dm-field-name");
    if (detail) title.dataset.hint = detail; else delete title.dataset.hint;
    if (detail) input.setAttribute("aria-description", detail); else input.removeAttribute("aria-description");
  }
  // What an ability asks for. One listed as a strike of a Multiattack is an attack even when its
  // text is too short to say so.
  function asksOf(power, rules) {
    if (!power) return {kind:"open", bonus:null, save:null, damage:[]};
    const asks = monsterAssist.needs(power, rules);
    const {hp, max_hp} = row?.enemy || {};
    // A swarm at half its Hit Points or less prints a smaller amount.
    if (Number.isInteger(hp) && Number.isInteger(max_hp) && hp * 2 <= max_hp) {
      asks.damage = asks.damage.map(({bloodied, ...part}) => ({...part, ...bloodied}));
    }
    // A full sentence with no roll, DC or damage (a Roper's Reel) asks nothing, strike or not.
    return asks.kind === "none" && power.text.trim().split(/\s+/).length < 8
      && rules.some(other => other.id !== power.id && other.strikes.includes(power.id)) ? {...asks, kind:"open"} : asks;
  }
  const dealsDamage = (asks, text) => asks.kind === "open" || asks.damage.length > 0 || asks.kind === "attack" && !/\bhit\s*:/i.test(text || "");
  const single = power => power.strikes.length === 1 && power.strikes[0] === power.id;
  const quiet = power => single(power) && asksOf(power, row.actions.rules).kind === "none";
  const plainName = name => name.replace(/\s*\((?:recharge|costs|\d+\/)[^)]*\)/i, "");
  const signed = value => (value < 0 ? "− " : "+ ") + Math.abs(value);
  const spaced = dice => dice.replace(/([+-])/, " $1 ").replace("-", "−");
  const diceText = damage => damage.map(part => spaced(part.dice || String(part.average ?? ""))).filter(Boolean).join(" + ");
  // The rules for a critical hit: roll every damage die twice, add the modifiers once. The DM can
  // choose full dice plus a roll instead, which turns 2d6 + 4 into 2d6 + 16.
  const critDice = damage => damage.map(part => {
    const term = fullDiceCrits() && part.dice ? monsterAssist.dice(part.dice) : null;
    if (!term) return {...part, dice:part.dice?.replace(/^\s*\d+/, count => 2 * count)};
    const flat = term.count * term.sides + term.modifier;
    return {...part, dice:term.count + "d" + term.sides + (flat ? (flat < 0 ? "-" : "+") + Math.abs(flat) : "")};
  });
  const critAdvice = damage => {
    if (!fullDiceCrits()) return "Roll the damage dice twice, add the bonus once.";
    const terms = monsterAssist.damageTerms(damage);
    if (!terms) return "Count the damage dice as full, roll them once more, and add the bonus once.";
    return "Roll " + diceText(critDice(damage)) + ". The " + terms.reduce((sum, term) => sum + term.count * term.sides, 0)
      + " for full dice is already added.";
  };
  const damageText = damage => damage.map(part => [spaced(part.dice || String(part.average ?? "")), part.damage_type].filter(Boolean).join(" ")).join(" + ");

  function renderRule() {
    const power = rule(), state = row?.actions;
    const policy = power?.policy, counter = power?.counter;
    el("dm-action-detail").hidden = !power;
    el("dm-action-name").textContent = power?.name || "";
    el("dm-action-cost").textContent = power ? costLabel(policy) : "";
    if (power) el("dm-action-cost").dataset.cost = policy.cost;
    el("dm-action-text").textContent = power?.text || "";
    // A multiattack lists its strikes with each strike's own rules, in the order the pack gives.
    const parts = el("dm-action-parts");
    const counts = power ? strikeParts(power, row.actions.rules) : new Map();
    const composite = counts.size > 0;
    parts.hidden = !composite;
    parts.replaceChildren(...(composite ? [...counts].map(([id, count]) => {
      const part = row.actions.rules.find(r => r.id === id);
      const item = make("li");
      const head = make("div");
      head.className = "dm-strike-head";
      // A listed strike's alternative has no count of its own.
      const instead = !count && [...(power.choices || []), ...strikeSeeds(power, row.actions.rules).map(seed => seed.options)].flat().includes(id);
      const times = make("span", count ? "×" + count : instead ? "or" : "•");
      times.className = "dm-strike-count";
      times.setAttribute("aria-label", count ? count + (count === 1 ? " strike" : " strikes") : instead ? "Or instead" : "Part of this action");
      head.append(times, make("strong", part?.name || id));
      item.append(head);
      if (part?.text) {
        const body = make("p", part.text);
        body.className = "dm-strike-text";
        item.append(body);
      }
      return item;
    }) : []));
    renderCatalog();
    el("dm-rule-counter").textContent = power ? [
      policy.uses === null ? "" : counter.remaining + " / " + policy.uses + " uses",
      policy.recharge && !counter.spent ? "Recharge ready" : "",
      counter?.queued == null ? "" : "Queued roll " + counter.queued,
      !policy.recharge || counter.last_roll == null ? "" : "Last recharge roll " + counter.last_roll,
      policy.cost === "legendary" && !state.legendary_max ? "Set a legendary budget in Correct action economy" : ""
    ].filter(Boolean).join(" · ") : "";
    const current = acts(row);
    let available = false;
    if (power && !counter.spent && counter.remaining !== 0 && !down(power)) {
      available = policy.cost === "manual"
        || policy.cost === "legendary" && state.legendary_left >= policy.legendary
        || policy.cost === "reaction" && state.reaction
        || current && ["action", "bonus"].includes(policy.cost) && state[policy.cost];
    }
    el("dm-preview-action").disabled = busy || !available;
    const noRoll = power && quiet(power);
    el("dm-preview-action").querySelector("span").textContent = power ? "Use " + plainName(power.name) : "Use action";
    el("dm-use-hint").textContent = power && !available ? whyNot(power) : noRoll
      ? "Nothing to roll. One click marks it used" + (policy.cost === "manual" ? "." : " and spends the " + labels[policy.cost].toLowerCase() + (policy.cost === "legendary" ? " use." : ".")) : "";
    el("dm-open-full").disabled = busy || !available;
    renderQuick(power, available);
    el("dm-correct-rule").disabled = busy || !power;
    renderSpellPicks(power);
    el("dm-spent").hidden = !(policy?.recharge && counter.spent);
    if (!el("dm-spent").hidden) {
      const {die, minimum} = policy.recharge;
      el("dm-spent-line").textContent = plainName(power.name) + " is spent. Recharges on " + (minimum < die ? minimum + "–" + die : die) + ".";
      el("dm-recharged").disabled = busy;
    }
    recharge.hidden = !(policy?.recharge && counter.spent);
    if (!recharge.hidden) {
      recharge.elements.roll.max = policy.recharge.die;
      recharge.elements.roll.disabled = busy;
      recharge.querySelector("button").disabled = busy;
      el("dm-clear-roll").disabled = busy || counter.queued == null;
    }
  }

  // R220: monsters of one kind can share a turn.
  const acts = row => Boolean(row && room?.combat.running && (row.id === room.combat.current || row.with === room.combat.current));
  const spentOut = power => power.counter.spent || power.counter.remaining === 0;
  // At 0 HP only reactions and hand-tracked abilities, such as a death burst, are left.
  const down = power => row.enemy?.hp === 0 && ["action", "bonus", "legendary"].includes(power.policy.cost);
  // Why Use is greyed. A spent recharge ability has its own line.
  function whyNot(power) {
    const {policy, counter} = power, state = row.actions;
    if (down(power)) return "It's down.";
    if (counter.spent) return "";
    if (counter.remaining === 0) return "No uses left.";
    if (policy.cost === "legendary") return !state.legendary_max ? "" : "Not enough legendary uses left.";
    if (policy.cost === "reaction") return "Reaction already used.";
    if (!room.combat.running) return "Start the encounter first.";
    if (!acts(row)) return "Not " + row.name + "'s turn.";
    return labels[policy.cost] + " already used this turn.";
  }
  // The damaging save spells this Spellcasting block lists, each opening Damage several filled in.
  let spellKey;
  function renderSpellPicks(power) {
    const box = el("dm-spell-picks");
    const casts = block => /spellcasting/i.test(block.name);
    // 2014 casters print Spellcasting as a trait, so their spells show beside every action.
    const source = !power ? null : casts(power) ? power
      : row.actions.rules.some(casts) ? null : row.enemy?.template?.monster.stats.traits?.find(casts);
    const cost = power && source === power ? power.policy.cost : "action";
    const spells = source ? monsterAssist.savePresets(row.enemy?.template)
      .filter(preset => source.text.toLowerCase().includes(preset.label.replace(/ \(level \d+\)$/, "").toLowerCase())) : [];
    // R192: spells the block lists that need concentration, so a hit asks for the save.
    const edition = /2024/.test(row?.enemy?.template?.pack?.edition) ? "2024" : "2014";
    const held = !source || typeof rulesSearch === "undefined" ? [] : [...new Set(source.text.split(/[:,;.]|\(|\)|\band\b/).map(name => name.replace(/[*_]/g, "").trim()).filter(name => name.length > 2 && name.length < 40)
      .map(name => rulesSearch.find("spell", name, edition)).filter(entry => entry?.spell?.concentration).map(entry => entry.name))];
    box.hidden = !spells.length && !held.length;
    const off = busy || row?.enemy?.hp === 0 && cost !== "reaction";
    const key = JSON.stringify([row?.id, spells.map(spell => spell.label), held, off]);
    if (key === spellKey) return;
    spellKey = key;
    const actor = row?.id;
    box.replaceChildren(...(spells.length ? [make("span", "Damage several:")] : []), ...spells.map(spell =>
      Object.assign(controlButton(spell.label, () => areaDamage(actor, spell.label, cost)), {disabled:off})));
    if (held.length) {
      const list = make("details");
      list.className = "dm-focus-picks";
      list.append(make("summary", "Cast and concentrate"), ...held.map(name => Object.assign(controlButton(name, () => castFocus(actor, name, cost)),
        {disabled:off, title:"Marks it concentrating on " + name + " and spends its " + (labels[cost] || "action").toLowerCase() + " if it is its turn"})));
      box.append(list);
    }
  }
  el("dm-recharged").onclick = () => {
    const power = rule();
    if (power) change({kind:"monster_action", id:row.id, action:{kind:"correct_rule", rule:power.id, policy:power.policy,
      remaining:power.policy.uses === null ? null : power.counter.remaining, ready:true}});
  };
  // UX rework A: a quick strike for a table that rolls at the table and says the damage. Pick
  // who it hits, check the damage (the printed average to start), then Hit or Miss: the action
  // is recorded and the damage goes to the player's sheet. The full form stays on the Use button.
  const quick = el("dm-quick-strike"), quickStatus = el("dm-quick-status");
  const quickTarget = new Map(), quickAmounts = new Map();
  let quickKey = null;
  const printedAverage = strike => {
    const printed = /Hit:\s*(\d+)/.exec(strike.text || "");
    const {damage} = asksOf(strike, row.actions.rules);
    return !printed ? null : damage.length && damage.every(part => Number.isInteger(part.average))
      ? damage.reduce((sum, part) => sum + part.average, 0) : Number(printed[1]);
  };
  document.addEventListener("dm-settings-change", () => { quickKey = null; if (row) renderRule(); });
  function renderQuick(power, available) {
    const players = (room?.combat.rows || []).filter(r => r.damage_recipient || r.guest);
    const strikes = power ? power.strikes.map(id => row.actions.rules.find(r => r.id === id)) : [];
    const show = Boolean(dmSettings.get("quickHit") && power && strikes.length && strikes.every(s => s && printedAverage(s) !== null) && players.length);
    quick.hidden = !show;
    // R243: a single blow is quicker typed into the turn list, so only what needs the form,
    // several strikes or a save, gets the gold button.
    el("dm-preview-action").classList.toggle("dm-primary", Boolean(!show && power && (strikes.length > 1 || monsterAssist.parseSave(power.text))));
    if (!show) { quickKey = null; return; }
    const key = JSON.stringify([row.id, power.id, strikes.map(printedAverage), available, busy, players.map(p => [p.id, p.name]), quickTarget.get(row.id)]);
    if (key === quickKey) return;
    quickKey = key;
    if (!players.some(p => p.id === quickTarget.get(row.id))) {
      const recent = [...(row.actions.history || [])].sort((a, b) => b.round - a.round)
        .flatMap(entry => [...entry.input.strikes].reverse().map(strike => strike.target))
        .find(target => players.some(p => p.id === target));
      if (recent || players.length === 1) quickTarget.set(row.id, recent || players[0].id);
      else quickTarget.delete(row.id);
    }
    const single = strikes.length === 1;
    const picked = () => players.find(p => p.id === quickTarget.get(row.id));
    // Read as a sentence: "Wolf 1's Bite hits [Lark]" / "for [7] piercing damage" / [Hit Lark for 7].
    const head = make("div");
    head.className = "dm-quick-head";
    head.append(Object.assign(make("strong", "Quick hit"), {className:"dm-quick-title"}),
      Object.assign(make("span", "Rolled at the table? Tell it who got hit."), {className:"dm-quick-sub"}));
    const chips = make("div");
    chips.className = "dm-quick-targets";
    chips.setAttribute("role", "group");
    chips.setAttribute("aria-label", "Who it hits");
    chips.append(Object.assign(make("span", row.name + "'s " + (single ? strikes[0].name : power.name) + " targets"), {className:"dm-quick-lead"}));
    for (const player of players) {
      const chip = Object.assign(make("button", player.name), {type:"button", className:"dm-quick-target", disabled:busy});
      chip.setAttribute("aria-pressed", String(quickTarget.get(row.id) === player.id));
      chip.onclick = () => { quickTarget.set(row.id, player.id); quickKey = null; renderQuick(power, available); };
      chips.append(chip);
    }
    const damageType = strike => asksOf(strike, row.actions.rules).damage.map(part => part.damage_type).filter(Boolean).join(" and ");
    const lines = strikes.map((strike, index) => {
      const amountKey = row.id + "/" + power.id + "/" + index;
      const line = make("label");
      line.className = "dm-quick-line";
      const hit = Object.assign(make("input"), {type:"checkbox", checked:true, disabled:busy});
      hit.setAttribute("aria-label", strike.name + " hits");
      const amount = Object.assign(make("input"), {type:"number", min:0, max:100000, disabled:busy,
        value:String(quickAmounts.get(amountKey) ?? printedAverage(strike))});
      amount.setAttribute("aria-label", "Damage from " + strike.name);
      amount.oninput = () => { quickAmounts.set(amountKey, amount.value); label(); };
      hit.onchange = label;
      const kind = damageType(strike);
      if (single) line.append(make("span", "for"), amount, make("span", (kind ? kind + " " : "") + "damage"));
      else line.append(hit, Object.assign(make("span", strike.name), {className:"dm-quick-name"}), amount, make("span", (kind ? kind + " " : "") + "damage"));
      return {strike, hit, amount, amountKey};
    });
    const actor = row;
    const record = async hits => {
      const target = quickTarget.get(actor.id);
      const player = players.find(p => p.id === target);
      if (!player) { quickStatus.textContent = "Pick who it targets first."; return; }
      const id = crypto.randomUUID();
      const parts = lines.map((line, index) => ({...line, strikeId:crypto.randomUUID(), hits:hits[index],
        damage:Math.max(0, Math.min(100000, Math.floor(Number(line.amount.value)) || 0))}));
      const action = {kind:"record", action:{id, rule:power.id, note:"", strikes:parts.map(part => ({
        id:part.strikeId, rule:part.strike.id, target, target_note:"", total:null,
        outcome:part.hits ? "hit" : "miss", attack_roll:null, assist_damage:false}))}};
      const who = actor.name;
      if (!await change({kind:"monster_action", id:actor.id, action})) { quickStatus.textContent = el("dm-initiative-status").textContent; return; }
      let total = 0;
      for (const part of parts) {
        if (!part.hits || part.damage < 1) continue;
        if (!await change({kind:"finalize_damage", action_id:id, strike_id:part.strikeId, decision:{kind:"final", amount:part.damage}})) break;
        total += part.damage;
        quickAmounts.delete(part.amountKey);
      }
      quickStatus.textContent = !parts.some(part => part.hits) ? who + " missed " + player.name + "."
        : who + " hit " + player.name + (total ? " for " + total + (player.guest ? "." : ". It's on their sheet.") : ".");
    };
    const buttons = make("div");
    buttons.className = "dm-controls";
    const hitButton = Object.assign(make("button"), {type:"button", className:"dm-primary", disabled:busy || !available});
    hitButton.onclick = () => record(lines.map(line => single || line.hit.checked));
    const missButton = Object.assign(make("button", single ? "Miss" : "All missed"), {type:"button", disabled:busy || !available});
    missButton.onclick = () => record(lines.map(() => false));
    buttons.append(hitButton, missButton);
    const hint = make("p");
    hint.className = "dm-quick-hint";
    function label() {
      const player = picked();
      const total = lines.reduce((sum, line) => sum + ((single || line.hit.checked) ? Math.max(0, Math.floor(Number(line.amount.value)) || 0) : 0), 0);
      const count = lines.filter(line => single || line.hit.checked).length;
      hitButton.textContent = !player ? (single ? "Hit" : "Record hits")
        : single ? "Hit " + player.name + " for " + total
        : count ? "Hit " + player.name + " " + count + (count === 1 ? " time" : " times") + " for " + total : "Record hits";
      hint.textContent = !player ? "Pick who it targets, then Hit or Miss."
        : (single ? "" : "Untick any that missed. ") + (!player.guest ? "The damage goes straight onto " + player.name + "'s sheet. " : player.enemy.hp == null ? "Tell " + player.name + " the damage. " : "The damage comes off " + player.name + "'s HP here. ") + "For saves, crits or rolling here, use the button below.";
    }
    label();
    const focused = quick.contains(document.activeElement) ? document.activeElement.getAttribute("aria-label") : null;
    quick.replaceChildren(head, chips, ...lines.map(line => line.amount.closest("label") || line.amount.parentElement), buttons, hint);
    if (focused) [...quick.querySelectorAll("[aria-label]")].find(node => node.getAttribute("aria-label") === focused)?.focus({preventScroll:true});
  }

  // The strikes a composite action makes, as rule id → count. Packs list them when they can;
  // otherwise read the rules text for the monster's other action names ("two with its claws").
  const numbers = {one:1, two:2, three:3, four:4, five:5, six:6, seven:7, eight:8, once:1, twice:2};
  const mention = name => {
    const base = name.toLowerCase().replace(/\s*\(.*\)$/, "").replace(/s$/, "");
    return base.length < 3 ? null : new RegExp("\\b" + base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?:e?s)?\\b", "g");
  };
  // The strikes to start a multiattack with when the pack lists none, read from its first
  // sentence: [{id, options}]. Only what the sentence makes certain; a choice between attacks
  // or forms seeds nothing, and "X or Y" is one strike with a picker.
  function strikeSeeds(power, rules) {
    if (!/multiattack/i.test(power.name) || (power.strikes || []).some(id => id !== power.id)) return [];
    let text = power.text.toLowerCase().split(/\.(?:\s|$)/)[0];
    if (/^in [a-z]+ form\b|\bmakes either\b/.test(text)) return [];
    text = text.split(/,? or (?:it |the [a-z]+ )?(?:makes|uses)\b|,? and (?:it )?can use\b/)[0];
    const others = rules.filter(rule => rule.id !== power.id && !/multiattack/i.test(rule.name));
    const only = /\b(two|three|four) attacks, only one of which can be (?:with its |an? )?([a-z ]+?)(?: attack)?$/.exec(text);
    if (only) {
      const attacks = others.filter(rule => /attack(?: roll)?:/i.test(rule.text));
      const first = attacks.find(rule => !mention(rule.name)?.test(only[2]));
      return first ? Array.from({length:numbers[only[1]]}, () => ({id:first.id, options:attacks.map(rule => rule.id)})) : [];
    }
    const found = others.flatMap(rule => [...text.matchAll(mention(rule.name) || /$^/g)]
      .map(match => ({id:rule.id, at:match.index, end:match.index + match[0].length}))).sort((a, b) => a.at - b.at);
    const slots = [];
    let end = 0;
    for (const hit of found) {
      const between = text.slice(end, hit.at);
      end = hit.end;
      if (slots.length && /^(?: attacks?)? or (?:its )?$/.test(between)) { slots.at(-1).options.push(hit.id); continue; }
      let said = between.match(/\b(?:one|two|three|four|five|six|seven|eight|\d+)\b/g)?.pop();
      // The Hydra: "as many Bite attacks as it has heads", and a trait says how many it has.
      if (/\bas many\b/.test(between) && /^(?: attacks)? as it has heads\b/.test(text.slice(hit.end))) {
        said = (row?.enemy?.template?.monster.stats.traits || []).map(trait => /\bhas (\w+) heads\b/i.exec(trait.text)?.[1]).find(Boolean)?.toLowerCase();
      }
      slots.push({count:numbers[said] || Number(said) || 1, options:[hit.id]});
    }
    return slots.flatMap(slot => Array.from({length:slot.count}, () => ({id:slot.options[0], options:slot.options})));
  }
  function strikeParts(power, rules) {
    const counts = new Map();
    const listed = power.strikes || [];
    if (listed.length > 1 || listed.length === 1 && listed[0] !== power.id) {
      for (const id of listed) counts.set(id, (counts.get(id) || 0) + 1);
      // R121: attacks the DM may use instead are listed after, without a count.
      for (const id of (power.choices || []).flat()) if (!counts.has(id)) counts.set(id, 0);
      return counts;
    }
    if (!/multiattack/i.test(power.name + " " + power.text)) return counts;
    const seeds = strikeSeeds(power, rules);
    const text = power.text.toLowerCase();
    for (const other of rules) {
      if (other.id === power.id || /multiattack/i.test(other.name)) continue;
      if (!mention(other.name)?.test(text)) continue;
      counts.set(other.id, seeds.filter(seed => seed.options.length === 1 && seed.id === other.id).length);
    }
    return counts;
  }
  const costLabel = policy => policy.cost === "legendary" ? "Legendary · " + policy.legendary + (policy.legendary === 1 ? " use" : " uses") : labels[policy.cost];
  // Every action of the selected monster, grouped by cost. Selecting a card drives the labelled select.
  const catalog = el("dm-action-list");
  function renderCatalog() {
    const rules = row?.actions?.rules || [];
    const groups = new Map();
    for (const power of rules) {
      const key = power.policy.cost;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(power);
    }
    const focused = document.activeElement?.closest?.("#dm-action-list [data-rule]")?.dataset.rule;
    catalog.replaceChildren(...[...groups].map(([cost, list]) => {
      const group = make("div");
      group.className = "dm-action-group";
      group.append(make("h5", labels[cost] || cost));
      for (const power of list) {
        const card = make("button");
        card.type = "button";
        card.className = "dm-action-card";
        card.dataset.rule = power.id;
        card.dataset.cost = cost;
        card.setAttribute("aria-pressed", String(power.id === picker.value));
        card.disabled = busy;
        card.append(make("strong", power.name));
        const notes = [];
        const parts = strikeParts(power, rules);
        const total = strikeSeeds(power, rules).length || [...parts.values()].reduce((sum, n) => sum + n, 0);
        if (total) notes.push(total + (total === 1 ? " strike" : " strikes"));
        if (power.policy.uses != null) notes.push(power.counter.remaining + "/" + power.policy.uses + " uses");
        if (power.policy.recharge) notes.push(power.counter.spent ? "Recharging" : "Recharge ready");
        if (notes.length) card.append(make("small", notes.join(" · ")));
        if (power.counter.spent || power.counter.remaining === 0) card.dataset.spent = "true";
        group.append(card);
      }
      return group;
    }));
    if (focused) catalog.querySelector(`[data-rule="${CSS.escape(focused)}"]`)?.focus({preventScroll:true});
  }
  catalog.addEventListener("click", event => {
    const card = event.target.closest("[data-rule]");
    if (!card || card.disabled || picker.value === card.dataset.rule) return;
    picker.value = card.dataset.rule;
    picker.dispatchEvent(new Event("change"));
  });

  function render(state, selected, waiting) {
    busy = waiting;
    submit.disabled = busy;
    const board = state?.combat;
    if (!board || state.ended) {
      if (dialog.open) dialog.close();
      room = row = currentId = null;
      return;
    }
    const current = board.running ? board.rows.find(candidate => candidate.id === board.current) : null;
    const newEncounter = room?.room_id !== state.room_id || room?.combat.id !== board.id;
    currentId = current?.id;
    room = state;
    // A selected player shows only their own details (playtest 5). The selection moves to an
    // enemy when its turn starts, and "Show current enemy" jumps back from another enemy.
    const nextRow = selected ? (selected.enemy ? selected : null) : current?.enemy ? current : null;
    const rowChanged = nextRow?.id !== row?.id || newEncounter;
    row = nextRow;
    const actions = row?.actions;
    panel.hidden = !actions;
    if (newEncounter && dialog.open) dialog.close();
    if (!actions) return;
    el("dm-current-actions").hidden = !current?.enemy || acts(row);
    el("dm-actions-actor").textContent = row.name + (acts(row) ? " · Current turn" : "");
    // Each pill is a quick table override: click to mark it spent or ready again.
    const pills = ["action", "bonus", "reaction"].map(key => {
      const pill = Object.assign(make("button", labels[key] + " " + (actions[key] ? "ready" : "spent")),
        {type:"button", disabled:busy, title:(actions[key] ? "Mark " : "Mark ready: ") + labels[key].toLowerCase() + (actions[key] ? " as spent" : "")});
      pill.className = "dm-pill";
      pill.dataset.state = actions[key] ? "ready" : "spent";
      pill.setAttribute("aria-pressed", String(!actions[key]));
      pill.onclick = () => change({kind:"monster_action", id:row.id, action:{kind:"correct_budget",
        action:key === "action" ? !actions.action : actions.action,
        bonus:key === "bonus" ? !actions.bonus : actions.bonus,
        reaction:key === "reaction" ? !actions.reaction : actions.reaction,
        legendary_max:actions.legendary_max, legendary_left:actions.legendary_left, legendary_reset:actions.legendary_reset}});
      return pill;
    });
    if (actions.legendary_max) {
      const pill = make("span", "Legendary " + actions.legendary_left + " / " + actions.legendary_max);
      pill.className = "dm-pill dm-pill-legendary";
      pill.dataset.state = actions.legendary_left ? "ready" : "spent";
      pills.push(pill);
    }
    el("dm-action-budget").replaceChildren(...pills);
    el("dm-add-rule").disabled = el("dm-correct-budget").disabled = busy;
    const prior = rowChanged ? "" : picker.value;
    const choices = actions.rules.map(r => new Option(r.name, r.id));
    picker.replaceChildren(...choices);
    if (actions.rules.some(r => r.id === prior)) picker.value = prior;
    picker.disabled = busy || !choices.length;
    // A creature with no actions (a quick Custom enemy) shows its action pills and a pointer to
    // "Add hand-entered action" instead of an empty picker, a greyed Preview and an empty list.
    const none = !choices.length;
    for (const part of [panel.querySelector(".dm-action-pick"), el("dm-preview-action").parentElement, panel.querySelector(".dm-action-catalog")]) part.hidden = none;
    el("dm-no-actions").hidden = !none;
    if (rowChanged) { recharge.reset(); quickStatus.textContent = ""; }
    renderRule();
    history.hidden = !actions.history.length;
    if (rowChanged) history.open = false;
    history.querySelector("ol").replaceChildren(...actions.history.map(entry => {
      const cost = entry.source.cost;
      const item = make("li");
      item.dataset.actionId = entry.input.id;
      item.append(make("strong", entry.name + " · Round " + entry.round + " · " + labels[cost]
        + (cost === "legendary" ? " × " + entry.source.legendary : "")));
      entry.input.strikes.forEach((strike, index) => {
        const power = actions.rules.find(rule => rule.id === strike.rule);
        const number = index + 1;
        const named = targetName(state, strike.target) || (strike.target ? "Removed target" : "No specific target");
        const target = strike.target_note ? named + " (" + strike.target_note + ")" : named;
        const recipient = entry.recipients == null
          ? board.rows.find(r => r.id === strike.target)?.damage_recipient : entry.recipients[strike.id];
        const member = state.members?.find(m => m.member_id === recipient);
        const actionId = entry.input.id;
        const window = board.windows?.[strike.id];
        const phase = window?.resolution.kind;
        const ruling = phase === "final" ? window.resolution.outcome : strike.outcome;
        const result = board.damage?.[strike.id]?.result;
        const crit = ruling === "hit" && strike.attack_roll?.natural === 20;
        // An ability with nothing to roll was simply used.
        if (!strike.target && !strike.target_note && ruling === "table" && !window && !result && asksOf(power, actions.rules).kind === "none") return;
        // A total typed over the rolled one is the one that counted.
        const toHit = strike.total ?? strike.attack_roll?.digital_total;
        const line = make("p", [
          "Strike " + number, power && power.name !== entry.name ? plainName(power.name) : "", target,
          [strike.attack_roll == null || crit && !strike.attack_roll.digital ? "" : "rolled " + strike.attack_roll.natural,
            toHit == null ? "" : toHit + " to hit"].filter(Boolean).join(", "), ruling === "table" && result ? "" : crit ? "Critical hit" : outcomes[ruling]
        ].filter(Boolean).join(" · "));
        function control(label, handler) {
          const button = Object.assign(make("button", label), {type:"button", disabled:busy});
          button.onclick = handler;
          line.append(" ", button);
        }
        const windowEdit = edit => ({kind:"strike_window", action_id:actionId, strike_id:strike.id, edit});
        if (window) {
          const description = {
            pending:"Waiting for reply", answered:"Reply received", stale:"Out of date · settle it aloud",
            canceled:"Question canceled", final:"Settled"
          }[phase];
          line.append(" · " + description);
          if (window.reply) {
            if (phase !== "final" || window.reply.answer !== ruling) line.append(" · " + (outcomes[window.reply.answer] || "No answer"));
            if (window.reply.reacted) line.append(" · Reaction used");
          }
          if (window.resolution.override_note) line.append(" · " + window.resolution.override_note);
        }
        if (phase && phase !== "final") {
          // A rider save asked after the damage went out: keep saying what was sent.
          const sent = result?.kind === "sent" && state.offers?.find(o => o.offer_id === result.offer_id);
          if (sent) line.append(" · " + sent.effect.amount + " damage · " + sent.status);
          if (phase === "answered" && window.reply.answer !== "pass") {
            control("Use reply on strike " + number, () => change(windowEdit({kind:"resume", window:window.reference})));
          }
          if (["pending","answered"].includes(phase)) {
            control("Cancel question on strike " + number, () => change(windowEdit({kind:"cancel", window:window.reference})));
          }
          const answer = "Enter their answer for strike " + number;
          control(answer, () => open(answer + " · " + target, "Save", box => {
            const outcome = field(box, {save:"Save", attack:"Attack"}[window.question] || "Result", select(outcomes, ruling));
            const note = field(box, "Note (optional)", text(1000,true));
            return () => windowEdit({kind:"override", window:window.reference, outcome:outcome.value, note:note.value.trim() || "Told at the table"});
          }, true));
        } else if (ruling === "miss" || result?.kind === "no_damage") {
          line.append(" · No damage");
        } else if (result?.kind === "handled") {
          // R155: damage to a player without the app has no sheet to be sent to.
          const {taken} = board.damage[strike.id];
          line.append(taken == null ? " · Handled at table" : " · " + taken + " damage");
        } else if (result?.kind === "sent") {
          const offer = state.offers?.find(o => o.offer_id === result.offer_id);
          if (offer) line.append(" · " + offer.effect.amount + " damage · " + offer.status);
        } else if (dealsDamage(asksOf(power, actions.rules), power?.text)) {
          control("Resolve damage for strike " + number, () => resolveDamage(entry, strike, power, ruling, member || board.rows.find(r => r.id === strike.target && r.guest), target));
        }
        if (!phase && !result && !board.damage_rolls?.[strike.id]
            && (rolling() || strike.attack_roll || strike.assist_damage)) {
          control("Review strike " + number, () => reviewStrike(entry, strike, power, target));
        }
        // A hit's damage can be sent while its text still asks for a save, such as a Ghoul's claws.
        const rider = result?.kind === "sent" && /saving throw/i.test(power?.text || "") && asksOf(power, actions.rules).kind === "attack";
        if ((!result || rider) && ruling !== "miss" && member && (!phase || ["stale","canceled"].includes(phase))
            && (strike.target === member.member_id || board.rows.some(r => r.id === strike.target))) {
          control((phase ? "Ask again for strike " : "Ask player for strike ") + number,
            () => open("Ask player · " + member.name, "Send question", box => {
              const id = crypto.randomUUID();
              const question = field(box, "Question", select(rider ? {save:questions.save} : questions,
                rider || ruling.startsWith("save_") || asksOf(power, actions.rules).save ? "save" : "attack"));
              const announcement = field(box, "Optional announcement to everyone", text(120));
              return () => windowEdit({kind:"open", id, question:question.value, announcement:announcement.value.trim()});
            }, true));
        }
        item.append(line);
      });
      if (entry.input.note) item.append(make("p", entry.input.note));
      return item;
    }));
    draft?.read.refresh?.();
  }
  el("dm-current-actions").onclick = () => selectRow(currentId);
  picker.onchange = () => { recharge.reset(); renderRule(); };
  rollInput.onchange = () => {
    dmSettings.set("assistDefault", rollInput.checked);
    draft?.read.refresh?.();
  };
  document.addEventListener("dm-settings-change", () => { if (room && row) render(room, row, busy); });

  function open(title, button, build, initiativeEdit = false) {
    if (!row || busy || dialog.open) return;
    const base = room, id = row.id;
    el("dm-action-dialog-title").textContent = title;
    fields.replaceChildren();
    submit.textContent = button;
    submit.className = "dm-primary";
    status.textContent = "";
    rollSwitch.hidden = true;
    rollInput.checked = rolling();
    draft = {base, id, read:build(fields, row), initiativeEdit};
    rollSwitch.hidden = !draft.read.dice;
    dialog.showModal();
  }
  el("dm-action-cancel").onclick = () => dialog.close();
  dialog.addEventListener("close", () => { if (!dialog.open) draft = null; });
  // What was refused is being changed, so the refusal goes.
  form.addEventListener("input", () => { status.textContent = ""; });
  form.onsubmit = async event => {
    event.preventDefault();
    const pending = draft;
    if (!pending || busy) return;
    let action;
    try {
      action = pending.read();
    } catch (error) {
      status.textContent = error.message;
      return;
    }
    const edit = pending.initiativeEdit ? action : {kind:"monster_action", id:pending.id, action};
    if (await change(edit, pending.base)) {
      if (!pending.initiativeEdit && action.kind === "record") history.open = true;
      if (draft === pending) dialog.close();
      // Damage typed in the record dialog goes out now, one strike at a time. A failure leaves
      // that strike's Resolve damage button in Recorded actions.
      const taken = [];
      for (const followUp of action.kind === "record" ? pending.read.followUps || [] : []) {
        if (!await change(followUp)) break;
        taken.push({row:action.action.strikes.find(strike => strike.id === followUp.strike_id)?.target, amount:followUp.decision.amount});
      }
      if (taken.length) tellGuests(taken);
    } else if (draft === pending) {
      if (edit.action?.kind === "record" && room?.combat.id === pending.base.combat.id
          && room.combat.current === pending.base.combat.current && room.combat.round === pending.base.combat.round) {
        pending.base = room;
      }
      status.textContent = el("dm-initiative-status").textContent + " Retry the same entry, or reopen it to review the latest state.";
    }
  };

  function resolveDamage(entry, strike, power, ruling, member, target) {
    const actionId = entry.input.id, strikeId = strike.id;
    open("Resolve damage · " + (member?.name || target), "Confirm damage result", box => {
      const decision = field(box, "Damage result", select({final:"Enter final amount", handled:"Handled at table"}));
      const amount = field(box, member ? "Final damage amount" : "Zero damage (no player sheet target)",
        number(member ? null : 0, 0, member ? 4294967295 : 0));
      amount.required = true;
      const asks = asksOf(power, row.actions.rules);
      const {save, damage:components} = asks, mechanics = power?.mechanics;
      // An undecided attack takes full damage: typing an amount here means it hit.
      const branch = save ? monsterAssist.branch(save, ruling) : mechanics?.save_dc != null ? null : ruling === "miss" ? "none" : "full";
      const terms = monsterAssist.damageTerms(components);
      const naturalCritical = ruling === "hit" && !save && strike.attack_roll?.natural === 20;
      const averages = components.length && components.every(component => Number.isInteger(component.average))
        ? components.reduce((total, component) => total + component.average, 0) : null;
      const matching = save ? entry.input.strikes.filter(other => other.rule === strike.rule).map(other => other.id) : [strikeId];
      const saved = () => matching.map(id => room?.combat.damage_rolls?.[id]).find(Boolean);
      if (components.length) hint(amount, damageText(components));
      if (power) {
        const rules = make("p", power.text);
        rules.className = "dm-rule-text";
        box.prepend(rules);
      }
      appendMechanics(box, asks, mechanics);
      const guide = make("div");
      guide.className = "dm-dice-row";
      box.append(guide);
      const critical = field(guide, fullDiceCrits() ? "Critical hit: full dice plus a roll" : "Critical hit: double the dice", toggle(naturalCritical));
      critical.closest("label").hidden = Boolean(save) || ruling === "miss" || !terms;
      const feedback = make("p");
      let rolled, storing = false, selectedAmount;
      const criticalAverage = () => !critical.checked ? averages : terms && averages != null
        ? terms.reduce((sum, term) => sum + Math.max(0, Math.floor(term.count * (fullDiceCrits() ? term.sides + (term.sides + 1) / 2 : term.sides + 1) + term.modifier)), 0) : null;
      const rolledAmount = () => {
        const roll = saved();
        return roll ? monsterAssist.amount(critical.checked ? roll.critical : roll.normal, branch) : null;
      };
      const averageAmount = () => monsterAssist.amount(criticalAverage(), branch);
      const pickAmount = (value, from) => {
        if (value == null || value > Number(amount.max)) return;
        selectedAmount = from;
        amount.value = value;
      };
      // The room keeps the roll, so a retry or another target of the same save uses the same dice.
      const rollButton = controlButton("Roll damage", async () => {
        if (saved()) { pickAmount(rolledAmount(), rolledAmount); return; }
        if (!terms || busy || storing) return;
        rolled ||= monsterAssist.rollDamage(terms, !save, fullDiceCrits());
        const pending = draft;
        storing = true;
        update();
        const stored = await change({kind:"store_damage_roll", action_id:actionId, strike_id:strikeId, roll:rolled}, pending.base);
        storing = false;
        if (draft !== pending) return;
        if (room?.combat.id === pending.base.combat.id) pending.base = room;
        if (stored || saved()) {
          status.textContent = "";
          pickAmount(rolledAmount(), rolledAmount);
        } else {
          status.textContent = el("dm-initiative-status").textContent + " Retry to keep the same damage dice.";
        }
        update();
      });
      const useAverage = controlButton("Use average", () => pickAmount(averageAmount(), averageAmount));
      guide.append(rollButton, useAverage, feedback);
      amount.oninput = () => { selectedAmount = undefined; };
      function update() {
        amount.disabled = decision.value === "handled";
        amount.closest("label").hidden = amount.disabled;
        guide.hidden = amount.disabled || !rolling() || !member;
        rollButton.hidden = !terms;
        rollButton.textContent = saved() ? "Use the roll" + (rolledAmount() == null ? "" : " (" + rolledAmount() + ")")
          : rolled ? "Retry storing damage roll" : "Roll " + (terms ? diceText(critical.checked ? critDice(components) : components) : "damage");
        rollButton.disabled = busy || storing || !branch || branch === "none";
        useAverage.hidden = averages == null;
        useAverage.textContent = "Use average" + (averageAmount() == null ? "" : " (" + averageAmount() + ")");
        useAverage.disabled = busy || averageAmount() == null;
        feedback.textContent = !branch ? "Decide the save first, or type the final amount."
          : branch === "half" ? "Saved: half damage." : branch === "none" ? "No damage on this result." : "";
      }
      critical.onchange = () => {
        if (selectedAmount) pickAmount(selectedAmount(), selectedAmount);
        update();
      };
      decision.onchange = update;
      update();
      const readDecision = () => ({kind:"finalize_damage", action_id:actionId, strike_id:strikeId,
        decision:amount.disabled ? {kind:"handled"} : {kind:"final", amount:read(amount)}});
      readDecision.refresh = update;
      readDecision.dice = Boolean(member && (terms || averages != null));
      return readDecision;
    }, true);
  }

  const titled = word => word.charAt(0).toUpperCase() + word.slice(1);
  function saveLine(save) {
    return "DC " + save.dc + " " + titled(save.ability) + " save";
  }
  function appendMechanics(host, asks, mechanics) {
    if (asks.save) host.append(make("p", saveLine(asks.save)
      + (asks.damage.length ? " · " + (asks.save.on_success === "half" ? "Half damage if they save" : asks.save.on_success === "full" ? "Full damage either way" : "No damage if they save") : "")));
    else if (mechanics?.save_dc != null) host.append(make("p", "Save DC " + mechanics.save_dc + "."));
    if (mechanics?.manual_note) host.append(make("p", mechanics.manual_note));
  }

  // The result as two buttons. The labelled select underneath stays the keyboard, assistive and
  // scene-letter control, the way the turn list drives #dm-order. An unclear ability shows the select.
  function resultField(box, kind, value = "table") {
    const keys = [...new Set([...results[kind], value])];
    const input = field(box, "Result", select(Object.fromEntries(keys.map(key => [key, resultLabels[key]])), value));
    const label = input.closest("label");
    label.classList.add("dm-result");
    label.hidden = keys.length < 2;
    const picks = make("div");
    picks.className = "dm-result-pick";
    picks.setAttribute("aria-hidden", "true");
    picks.hidden = kind === "open" || keys.length < 3;
    label.classList.toggle("dm-result-buttons", !picks.hidden);
    for (const key of keys.filter(key => key !== "table")) {
      const button = controlButton(resultLabels[key], () => {
        input.value = input.value === key ? "table" : key;
        input.dispatchEvent(new Event("change", {bubbles:true}));
      });
      button.tabIndex = -1;
      button.dataset.result = key;
      picks.append(button);
    }
    box.append(picks);
    const show = () => { for (const button of picks.children) button.dataset.on = String(button.dataset.result === input.value); };
    show();
    input.addEventListener("change", show);
    return {input, hint(key) { for (const button of picks.children) button.dataset.maybe = String(button.dataset.result === key); },
      set(next) { if (input.value !== next) { input.value = next; show(); } }};
  }

  // The boxes one strike needs, and the dice when Roll for me is on. `sends` adds the damage box,
  // `shared` is the one damage roll every target of a save uses.
  // R191: advantage and disadvantage as the board shows them, for an attack on `targetId`.
  function edgeOn(actor, targetId, text) {
    const target = room?.combat.rows.find(r => r.id === targetId || r.damage_recipient === targetId && targetId);
    if (!target) return {edge:0, line:""};
    const on = who => who.enemy ? [...turnReminders.conditions(who.enemy.conditions), ...(who.enemy.timers || []).filter(t => t.remaining).map(t => t.name)]
      : room.members?.find(m => m.member_id === who.damage_recipient)?.inspection?.vitals?.conditions || [];
    const vitals = target.enemy || room.members?.find(m => m.member_id === target.damage_recipient)?.inspection?.vitals || {};
    const now = target.enemy ? vitals.hp : vitals.current_hp, {hp, max_hp} = actor.enemy;
    return monsterAssist.attackEdge({conditions:on(actor), target:on(target), stats:actor.enemy.template?.monster.stats, text, name:actor.name, at:target.name,
      bloodied:Number.isInteger(hp) && Number.isInteger(max_hp) && hp * 2 <= max_hp, hurt:Number.isInteger(now) && Number.isInteger(vitals.max_hp) && now < vitals.max_hp});
  }
  function strikeFields(group, asks, {target, prior = {}, kept = {}, extra, sends, shared, edge = () => ({edge:0, line:""}), changed = () => {}}) {
    const {kind, bonus, save} = asks;
    const terms = monsterAssist.damageTerms(asks.damage);
    const attacks = kind === "attack" || kind === "open";
    group.dataset.asks = kind;
    const total = field(group, "Attack roll", number(kept.total ?? prior.total, -2147483648, 2147483647));
    total.closest("label").classList.add("dm-attack-roll");
    total.closest("label").hidden = !attacks;
    total.placeholder = "Optional";
    if (attacks) hint(total, Number.isInteger(bonus) ? "d20 " + signed(bonus) : "total");
    const before = attacks && prior.outcome === "hit" && prior.attack_roll?.natural === 20 ? "crit" : prior.outcome;
    const outcome = resultField(group, kind, kept.outcome && results[kind].includes(kept.outcome) ? kept.outcome : before);
    let byHand = outcome.input.value !== "table";
    // A natural 20 that was marked rather than rolled here follows the Crit choice.
    let roll = kept.roll ?? (before === "crit" && !prior.attack_roll.digital ? null : prior.attack_roll) ?? null;
    let pair = "";
    const crit = () => outcome.input.value === "crit";
    const adjustment = field(extra, "Bonus or penalty to the d20", number(0, -1000, 1000));
    const rollButton = controlButton("Roll d20" + (Number.isInteger(bonus) ? " " + signed(bonus) : ""), () => {
      if (roll?.digital || !adjustment.reportValidity()) return;
      const lean = edge().edge, dice = [monsterAssist.die(20), ...(lean ? [monsterAssist.die(20)] : [])];
      const die = lean < 0 ? Math.min(...dice) : Math.max(...dice);
      pair = lean ? dice.join(" and ") + (lean < 0 ? ", disadvantage" : ", advantage") : "";
      const sum = Number.isInteger(bonus) ? die + bonus + (read(adjustment) || 0) : null;
      const digitalTotal = sum != null && sum >= -2147483648 && sum <= 2147483647 ? sum : null;
      roll = {natural:die, digital:true, digital_total:digitalTotal};
      if (digitalTotal != null) total.value = digitalTotal;
      update();
    });
    rollButton.className = "dm-roll-attack";
    group.append(rollButton);

    const deals = sends && dealsDamage(asks, asks.text);
    let damage, damageRoll, diceRolled, typed = kept.damage != null && kept.damage !== "", followed = kept.followed;
    if (sends) {
      damage = field(group, "Damage", number(kept.damage, 1));
      damage.closest("label").classList.add("dm-strike-damage");
      damage.addEventListener("input", () => {
        diceRolled = null;
        typed = damage.value !== "";
        // An amount for an undecided attack means it hit.
        if (typed && kind === "attack" && outcome.input.value === "table") { outcome.set("hit"); byHand = true; }
        update();
      });
      damageRoll = controlButton("Roll " + diceText(asks.damage), () => {
        const rolled = monsterAssist.rollDamage(terms, attacks, fullDiceCrits());
        damage.value = rolled.normal;
        damage.dispatchEvent(new Event("input"));
        // Changing between Hit and Crit afterwards keeps the same dice.
        diceRolled = rolled;
        update();
      });
      damageRoll.className = "dm-roll-damage";
      group.append(damageRoll);
    }
    const advice = make("p");
    advice.className = "dm-strike-advice";
    group.append(advice);

    function update() {
      const armor = target() ? monsterAssist.armor(room, target()) : null;
      const dice = rolling();
      rollButton.hidden = !dice || !attacks;
      rollButton.disabled = Boolean(roll?.digital);
      adjustment.closest("label").hidden = rollButton.hidden || !Number.isInteger(bonus);
      adjustment.disabled = Boolean(roll?.digital);
      if (dice && attacks && !byHand) outcome.set(roll?.natural === 20 ? "crit" : roll?.natural === 1 ? "miss"
        : monsterAssist.compare(roll?.natural, read(total), armor) || "table");
      const result = outcome.input.value;
      if (damage) {
        const goes = sends(), none = result === "miss" || result === "save_success" && save?.on_success === "none";
        damage.closest("label").hidden = !deals;
        damage.disabled = !deals || goes !== "player" || none;
        damage.placeholder = none ? "None" : goes === "nobody" ? "Pick a target" : goes === "other" ? "Use its HP box" : "";
        if (shared && !typed) damage.value = monsterAssist.amount(shared(), monsterAssist.branch(save, result)) || "";
        const parts = crit() ? critDice(asks.damage) : asks.damage;
        hint(damage, shared ? "" : damageText(parts));
        damageRoll.textContent = "Roll " + diceText(parts);
        if (diceRolled) damage.value = crit() ? diceRolled.critical : diceRolled.normal;
        damageRoll.hidden = !dice || !terms || Boolean(shared) || damage.disabled;
      }
      const natural = roll?.natural, against = armor == null ? "" : " against AC " + armor;
      // A typed total that a natural 20 would give is only pointed out: a bonus the table added
      // could make the same number, so the DM decides.
      const maybe = attacks && !roll?.digital && Number.isInteger(bonus) && read(total) === 20 + bonus && ["table","hit"].includes(result);
      outcome.hint(maybe ? "crit" : "");
      advice.textContent = !attacks ? "" : [
        edge().line,
        !roll?.digital ? "" : "Rolled " + natural + (pair ? " (" + pair + ")" : "") + (roll.digital_total == null ? ". Add the attack bonus." : " for " + roll.digital_total + against + "."),
        maybe ? read(total) + " could be a natural 20 (20 " + signed(bonus) + "). If it was, press Crit." : "",
        result === "crit" ? (natural === 20 ? "Natural 20: a crit. " : "") + (diceRolled ? "" : critAdvice(asks.damage)) : natural === 1 ? "Natural 1: a miss." : "",
        dice && armor == null && result === "table" && (roll || total.value !== "") ? "Their AC isn't shared, so pick Hit or Miss." : ""
      ].filter(Boolean).join(" ");
      advice.hidden = !advice.textContent;
      // A hit from the d20 rolled here rolls its damage too, once. Clearing that amount leaves it empty.
      if (roll?.digital && ["hit","crit"].includes(result) && damage && !damageRoll.hidden && !followed) {
        followed = true;
        if (!typed) { damageRoll.click(); return; }
      }
      changed();
    }
    outcome.input.addEventListener("change", () => { byHand = outcome.input.value !== "table"; update(); });
    total.addEventListener("input", update);
    return {update, total, outcome:outcome.input,
      dice:attacks || Boolean(terms && sends),
      kept:() => ({total:total.value, outcome:outcome.input.value, damage:typed ? damage?.value : "", roll, followed}),
      damage:() => !damage || damage.disabled || damage.value === "" ? null : read(damage),
      read:() => {
        update();
        return {total:attacks ? read(total) : null, outcome:crit() ? "hit" : outcome.input.value,
          attack_roll:!attacks ? null : crit() && roll?.natural !== 20 ? {natural:20, digital:false, digital_total:null} : roll,
          assist_damage:rolling() && asks.damage.length > 0};
      }};
  }

  function moreOptions() {
    // Rarely used fields wait under More options.
    const extra = make("details");
    extra.className = "dm-more";
    extra.open = dmSettings.get("openMore");
    extra.append(make("summary", "More options"));
    return extra;
  }

  function reviewStrike(entry, strike, power, target) {
    open("Review strike · " + target, "Save", box => {
      if (power) box.append(Object.assign(make("p", power.text), {className:"dm-rule-text"}));
      const group = make("fieldset"), extra = moreOptions();
      box.append(group);
      const assist = strikeFields(group, asksOf(power, row.actions.rules), {target:() => strike.target, prior:strike, extra});
      group.append(extra);
      assist.update();
      const readReview = () => ({kind:"review_strike", action_id:entry.input.id, strike_id:strike.id, review:assist.read()});
      readReview.refresh = assist.update;
      readReview.dice = assist.dice;
      return readReview;
    }, true);
  }

  el("dm-add-rule").onclick = () => open("Add hand-entered action", "Add action", box => {
    const id = crypto.randomUUID();
    const name = field(box, "Action name", text(120, false, true));
    const rules = field(box, "Rules text", text(4000, true, true));
    return () => ({kind:"add_rule", rule:{id, name:name.value.trim(), text:rules.value.trim()}});
  });
  el("dm-correct-budget").onclick = () => open("Correct action economy", "Save correction", (box, actor) => {
    const state = actor.actions;
    const action = field(box, "Action ready", toggle(state.action));
    const bonus = field(box, "Bonus action ready", toggle(state.bonus));
    const reaction = field(box, "Reaction ready", toggle(state.reaction));
    const max = field(box, "Maximum legendary uses", number(state.legendary_max));
    const left = field(box, "Remaining legendary uses", number(state.legendary_left));
    const reset = field(box, "Legendary recovery", select(resetLabels, state.legendary_reset));
    max.required = left.required = true;
    return () => {
      if (read(left) > read(max)) throw Error("Remaining uses must fit the maximum.");
      return {kind:"correct_budget", action:action.checked, bonus:bonus.checked, reaction:reaction.checked,
        legendary_max:read(max), legendary_left:read(left), legendary_reset:reset.value};
    };
  });
  el("dm-correct-rule").onclick = () => {
    const power = rule();
    if (!power) return;
    open("Correct " + power.name, "Save correction", box => {
      const {policy, counter} = power;
      const cost = field(box, "Source cost", select(labels, policy.cost));
      const legendary = field(box, "Legendary uses spent", number(policy.legendary || 1, 1));
      const max = field(box, "Maximum limited uses (blank for unlimited)", number(policy.uses));
      const left = field(box, "Remaining limited uses", number(counter.remaining));
      const reset = field(box, "Limited-use recovery", select(resetLabels, policy.reset));
      const die = field(box, "Recharge die sides (blank for no recharge)", number(policy.recharge?.die, 1, 1000));
      const minimum = field(box, "Recharge succeeds at", number(policy.recharge?.minimum, 1, 1000));
      const ready = field(box, "Recharge ready", toggle(!counter.spent));
      function update() {
        const legendaryOn = cost.value === "legendary";
        legendary.closest("label").hidden = !legendaryOn;
        legendary.disabled = !legendaryOn;
        left.disabled = reset.disabled = max.value === "";
        minimum.disabled = ready.disabled = die.value === "";
        left.required = !left.disabled;
        minimum.required = !minimum.disabled;
      }
      legendary.required = true;
      for (const input of [cost, max, die]) input.addEventListener("input", update);
      update();
      return () => {
        if (max.value !== "" && read(left) > read(max)) throw Error("Remaining uses must fit the maximum.");
        if (die.value !== "" && read(minimum) > read(die)) throw Error("The minimum must fit the recharge die.");
        return {kind:"correct_rule", rule:power.id,
          policy:{cost:cost.value, legendary:legendary.disabled ? 0 : read(legendary),
            uses:read(max), reset:reset.value,
            recharge:die.value === "" ? null : {die:read(die), minimum:read(minimum)}},
          remaining:left.disabled ? null : read(left), ready:ready.disabled || ready.checked};
      };
    });
  };
  recharge.onsubmit = async event => {
    event.preventDefault();
    if (await change({kind:"monster_action", id:row.id,
      action:{kind:"queue_roll", rule:rule().id, roll:read(recharge.elements.roll)}})) recharge.reset();
  };
  el("dm-clear-roll").onclick = () => change({kind:"monster_action", id:row.id,
    action:{kind:"queue_roll", rule:rule().id, roll:null}});

  // Read the live target only while this actor's controls are in the pool.
  // Keep the Classic quick-strike draft independent.
  let poolAim;
  render.aim = get => { poolAim = get; };
  // Charge, Teleport and other abilities with nothing to roll are used in one click. A combat
  // scene still asks first, because a tap there is easy to make by accident.
  async function useNow(power) {
    const actor = row;
    if (busy) return;
    const strike = {id:crypto.randomUUID(), rule:power.id, target:null, target_note:"", total:null, outcome:"table", attack_roll:null, assist_damage:false};
    const done = await change({kind:"monster_action", id:actor.id,
      action:{kind:"record", action:{id:crypto.randomUUID(), rule:power.id, note:"", strikes:[strike]}}});
    quickStatus.textContent = done ? actor.name + " used " + plainName(power.name) + "." : el("dm-initiative-status").textContent;
  }
  el("dm-preview-action").onclick = () => {
    const power = rule();
    if (!power) return;
    if (quiet(power) && !poolAim) useNow(power);
    else openAction(power);
  };
  // For a text the reader misjudged, or a target to note on a no-roll ability.
  el("dm-open-full").onclick = () => { const power = rule(); if (power) openAction(power, true); };

  function openAction(power, everything = false) {
    quickStatus.textContent = "";
    open(plainName(power.name), "Record action", (box, actor) => {
      const id = crypto.randomUUID();
      const strikeBox = make("div");
      const entries = [];
      const known = actor.actions.rules;
      const freeform = single(power);
      const ready = id => !spentOut(known.find(r => r.id === id));
      // "and uses its Blinding Spittle if it can": a spent one is left out.
      const seeds = everything ? [] : strikeSeeds(power, known).map(seed => ({...seed, id:seed.options.find(ready)})).filter(seed => seed.id);
      const reading = other => everything ? {...asksOf(other, known), kind:"open"} : asksOf(other, known);
      const main = reading(power);
      // Players and companions first, then other enemies, the attacker last.
      const rank = target => target.id === actor.id ? 2 : target.enemy && !target.guest ? 1 : 0;
      const rows = [
        ...room.combat.rows.filter(row => !row.lair),
        ...(room.members || []).filter(member => member.member_id !== room.self_id
          && !room.combat.rows.some(row => row.damage_recipient === member.member_id))
          .map(member => ({id:member.member_id, name:member.name}))
      ].sort((a, b) => rank(a) - rank(b));
      const choices = Object.fromEntries([["","Pick a target"], ...rows.map(target => [
        target.id, rows.some(other => other.id !== target.id && other.name === target.name)
          ? target.name + " · " + target.id.slice(0, 8) : target.name
      ])]);
      const recent = [...(actor.actions.history || [])].sort((a, b) => b.round - a.round)
        .flatMap(entry => [...entry.input.strikes].reverse().map(strike => strike.target))
        .find(target => target && rows.some(row => row.id === target));
      const players = rows.filter(row => row.guest || !row.enemy && (row.damage_recipient || !room.combat.rows.includes(row)));
      const aim = poolAim?.();
      const poolTarget = rows.find(candidate => candidate.id === aim)?.id;
      const defaultTarget = poolTarget || recent || (players.length === 1 ? players[0].id : "");
      // Everyone in the area shares one damage roll: type or roll it once, and each target's
      // Failed or Saved decides what they take.
      const pooled = freeform && main.kind === "save" && main.damage.length > 0;
      const attackLike = main.kind === "attack" || main.kind === "open";
      const add = controlButton(attackLike ? "Add another attack or target" : "Add another target", () => {
        const used = entries.map(entry => entry.target());
        const last = seeds.at(-1);
        addStrike(last?.id ?? power.id, last?.options, attackLike ? undefined : players.find(player => !used.includes(player.id))?.id ?? "");
        relabel();
        refresh();
      });
      const remove = controlButton("Remove last", () => { entries.pop().group.remove(); relabel(); refresh(); });
      let sharedDamage;
      // R121: a strike with alternatives has an Attack picker; changing it rebuilds the row for the
      // chosen attack and keeps the target, roll and outcome.
      function addStrike(ruleId, options = [ruleId], startTarget = defaultTarget) {
        const strikeId = crypto.randomUUID();
        const group = make("fieldset");
        const entry = {group};
        function fill(chosen, kept = {}) {
          group.replaceChildren();
          const rule = known.find(r => r.id === chosen), asks = {...reading(rule), text:rule.text};
          const legend = make("legend");
          entry.relabel = () => {
            const alone = freeform && entries.length === 1;
            legend.textContent = (attackLike || !freeform ? "Strike " : "Target ") + (entries.indexOf(entry) + 1) + (freeform && !attackLike ? "" : " · " + plainName(rule.name));
            group.classList.toggle("dm-alone", alone);
            // Three Rends print Rend's text once.
            if (entry.text) entry.text.hidden = entries.find(other => other.rule === entry.rule) !== entry;
          };
          group.append(legend);
          if (options.length > 1) {
            const picker = field(group, "Attack", select(Object.fromEntries(options.map(id =>
              [id, known.find(r => r.id === id)?.name || id])), chosen));
            for (const option of picker.options) option.disabled = !ready(option.value);
            picker.closest("label").classList.add("dm-strike-pick");
            picker.onchange = () => {
              fill(picker.value, {target:target.value, ...strike.kept()});
              relabel();
              refresh();
              group.querySelector("select")?.focus();
              checkLimits();
            };
          }
          entry.text = chosen === power.id ? null : Object.assign(make("p", rule.text), {className:"dm-strike-rule"});
          if (entry.text) group.append(entry.text);
          // Start from the last creature this monster struck, or the only player, so damage can
          // reach a player without picking the target every time.
          const target = field(group, "Target", select(choices, kept.target ?? startTarget));
          target.closest("label").classList.add("dm-strike-target");
          target.closest("label").hidden = asks.kind === "none";
          const extra = moreOptions();
          const targetNote = field(extra, "Private target detail", text(120));
          const strike = strikeFields(group, asks, {target:() => target.value, kept, extra, changed:relabelSubmit, edge:() => edgeOn(actor, target.value, rule.text),
            shared:pooled ? () => sharedDamage?.value ? read(sharedDamage) : null : null,
            sends:() => players.some(p => p.id === target.value) ? "player" : target.value ? "other" : "nobody"});
          group.append(extra);
          entry.rule = chosen;
          entry.dice = strike.dice;
          entry.target = () => target.value;
          entry.update = () => {
            const armor = asks.kind !== "save" && target.value ? monsterAssist.armor(room, target.value) : null;
            hint(target, armor == null ? "" : "AC " + armor);
            strike.update();
          };
          // The first strike's pick carries to later strikes the DM hasn't aimed yet.
          entry.follows = () => entry.auto || !target.value;
          entry.aim = value => { target.value = value; entry.auto = true; entry.update(); };
          target.onchange = () => {
            entry.auto = false;
            entry.update();
            if ((!freeform || attackLike) && entry === entries[0]) {
              for (const later of entries.slice(entries.indexOf(entry) + 1)) if (later.follows()) later.aim(target.value);
            }
          };
          entry.damage = () => {
            const amount = strike.damage();
            return amount == null ? null : {strike:strikeId, amount};
          };
          entry.read = () => ({
            id:strikeId, rule:chosen, target:asks.kind === "none" ? null : target.value || null,
            target_note:targetNote.value.trim(), ...strike.read()
          });
        }
        entries.push(entry);
        fill(ruleId);
        strikeBox.append(group);
      }
      const relabel = () => {
        add.disabled = entries.length >= 32;
        remove.hidden = entries.length <= 1;
        for (const entry of entries) entry.relabel();
      };
      // The button says what it is about to send to players' sheets.
      function relabelSubmit() {
        const hits = entries.filter(entry => entry.damage?.()?.amount > 0);
        const amount = hits.reduce((sum, entry) => sum + entry.damage().amount, 0);
        const sheets = hits.some(entry => !rows.find(target => target.id === entry.target())?.guest);
        submit.textContent = amount > 0 ? "Record " + (sheets ? "and send " : "") + amount + " damage" : "Record action";
      }
      // "It can replace one attack with …": say so before the room refuses the record.
      const limitNote = make("p");
      limitNote.className = "dm-rule-text";
      limitNote.setAttribute("role", "status");
      function overLimit() {
        // Strikes of a listed multiattack each spend a use. Added by hand, they are targets of one use.
        for (const id of new Set(entries.map(entry => entry.rule))) {
          const {name, policy, counter} = known.find(r => r.id === id);
          const left = counter.spent ? 0 : Math.min(counter.remaining ?? Infinity, policy.recharge ? 1 : Infinity);
          const used = freeform ? 1 : entries.filter(entry => entry.rule === id).length;
          if (used > left) return plainName(name) + (left ? " has only " + left + (left === 1 ? " use left." : " uses left.") : " is spent.");
        }
        const swaps = power.swaps;
        if (!swaps) return "";
        const used = entries.filter((entry, i) => entry.rule !== power.strikes[i] && swaps.rules.includes(entry.rule)).length;
        const names = swaps.rules.map(id => known.find(r => r.id === id)?.name || id);
        return used > swaps.max ? names.join(" or ") + " can replace only " + swaps.max
          + (swaps.max === 1 ? " strike." : " strikes.") : "";
      }
      function checkLimits() {
        limitNote.textContent = overLimit();
        limitNote.hidden = !limitNote.textContent;
      }
      const rules = make("p", power.text);
      rules.className = "dm-rule-text";
      // The 3D scenes leave the rules text out and say just this.
      if (main.save && /\bDC\s*\d/.test(power.text)) rules.dataset.brief = saveLine(main.save) + (main.save.on_success === "half" ? ", half if they save" : "");
      box.append(rules);
      // "Uses Spellcasting to cast Fear" prints no DC of its own.
      if (main.save && !/\bDC\s*\d/.test(power.text)) box.append(make("p", saveLine(main.save)));
      if (pooled) {
        const line = make("div");
        line.className = "dm-shared-roll";
        sharedDamage = field(line, "Damage rolled", number(null, 0));
        hint(sharedDamage, damageText(main.damage) + " · " + (main.save.on_success === "half" ? "half if they save" : "none if they save"));
        sharedDamage.addEventListener("input", refresh);
        const terms = monsterAssist.damageTerms(main.damage);
        const button = controlButton("Roll " + diceText(main.damage), () => {
          sharedDamage.value = monsterAssist.rollDamage(terms, false).normal;
          refresh();
        });
        line.append(button);
        line.refresh = () => { button.hidden = !rolling() || !terms; };
        box.append(line);
        sharedDamage.line = line;
      }
      box.append(strikeBox, limitNote);
      function refresh() {
        sharedDamage?.line.refresh();
        for (const entry of entries) entry.update();
      }
      if (main.kind === "none" && freeform) {
        box.append(make("p", "Nothing to roll."));
        strikeBox.hidden = true;
      }
      if (seeds.length) for (const seed of seeds) addStrike(seed.id, seed.options);
      else power.strikes.forEach((ruleId, i) => addStrike(ruleId, freeform ? [ruleId] : power.choices?.[i] || [ruleId]));
      relabel();
      refresh();
      checkLimits();
      if (freeform && main.kind !== "none") {
        const controls = make("div");
        controls.className = "dm-controls";
        controls.append(add, remove);
        box.append(controls);
      }
      const noteBox = make("details");
      noteBox.className = "dm-more";
      noteBox.open = dmSettings.get("openMore");
      noteBox.append(make("summary", "Private note"));
      box.append(noteBox);
      const note = field(noteBox, "Private note", text(1000, true));
      const readAction = () => {
        if (overLimit()) throw Error(overLimit());
        const strikes = entries.map(strike => strike.read());
        const sends = entries.map(strike => strike.damage()).filter(send => send && send.amount !== 0);
        // One roll for everyone in the area: a target nobody decided for would silently take nothing.
        if (pooled && sends.length) {
          const open = strikes.findIndex(strike => strike.target && !["save_failure", "save_success"].includes(strike.outcome));
          if (open >= 0) throw Error("Choose Failed or Saved for " + (rows.find(target => target.id === strikes[open].target)?.name || "every target") + ".");
        }
        if (sends.some(send => !Number.isInteger(send.amount) || send.amount < 1)) throw Error("Damage must be a whole number of 1 or more.");
        readAction.followUps = sends.map(send => ({kind:"finalize_damage", action_id:id, strike_id:send.strike, decision:{kind:"final", amount:send.amount}}));
        return {kind:"record", action:{id, rule:power.id, strikes, note:note.value.trim()}};
      };
      readAction.refresh = refresh;
      readAction.dice = pooled ? Boolean(monsterAssist.damageTerms(main.damage)) : entries.some(entry => entry.dice);
      return readAction;
    });
  }
  // R186: a turn reminder picks one of the selected creature's abilities and opens it.
  render.pick = id => {
    if (![...picker.options].some(option => option.value === id)) return;
    picker.value = id;
    picker.dispatchEvent(new Event("change"));
    if (!el("dm-preview-action").disabled) el("dm-preview-action").click();
  };
  return render;
}

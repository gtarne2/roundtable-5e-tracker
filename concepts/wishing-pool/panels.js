"use strict";

function panel(title, body, actions, submit) {
  dialog.innerHTML = `<form>
    <header><span aria-hidden="true">${icon("lotus")}</span><h2 id="heading">${escapeText(title)}</h2>
    <button type="button" class="dismiss" aria-label="Close">${icon("close")}</button></header>
    <div class="fields">${body}</div>
    <div class="actions">${actions}</div>
  </form>`;
  const form = dialog.querySelector("form");
  dialog.querySelector(".dismiss").onclick = () => dialog.close();
  form.onsubmit = event => {
    event.preventDefault();
    const action = event.submitter?.value;
    if (action === "close" || !submit) return dialog.close();
    submit(action, new FormData(form));
  };
  if (!dialog.open) dialog.showModal();
  else form.querySelector("[autofocus]")?.focus();
  dialog.scrollTop = 0;
  return form;
}

function field(label, name, value, min, max) {
  return `<label>${label}<input required name="${name}" type="number" min="${min}" max="${max}" value="${value}"></label>`;
}

function changeHp(row, delta, effect, critical = false) {
  const before = row.hp;
  const absorbed = adjustHealth(row, delta);
  const change = row.hp - before;
  dialog.close();
  const inRoster = pane === "roster" && !scrollPanel.hidden;
  const top = inRoster && sheet.querySelector(".pages").scrollTop;
  render();
  if (inRoster) {
    sheet.querySelector(".pages").scrollTop = top;
    sheet.querySelector(`.member[data-id="${row.id}"] .roster-name`)?.focus({preventScroll:true});
  }
  let summary = `${row.name} · ${before} → ${row.hp} HP`;
  if (absorbed) summary += " · " + absorbed + " absorbed";
  if (delta < 0 && row.concentrating) {
    // SRD 5.1. Keep resolution in the DM's hands, including exceptions at zero.
    summary += row.hp === 0 ? " · Review concentration"
      : ` · Concentration save DC ${Math.max(10, Math.floor(-delta / 2))}`;
  }
  const entry = undoStack.at(-1);
  if (entry) entry.change += " · " + summary;
  notify(summary);
  const delay = effect ? trace(fight.acting, row.id, effect) : 0;
  if (change || absorbed) {
    if (critical) signalPool("critical", row.id, delay);
    if (!before || !row.hp || !critical) signalPool(change ? hpCue(before, row.hp) : "damage", row.id, delay);
  }
  burst(row.id, absorbed && !change ? absorbed + " absorbed" : signed(change), delay);
  chime(delta < 0 ? "hit" : "spell", delay);
}

function adjustHp(row) {
  panel(row.name, `<p>HP ${row.hp} / ${row.max} · ${row.temp||0} temporary · AC ${armor(row)}</p>
    <label>Amount<input type="number" name="hp" min="0" max="99999" required autofocus></label>`,
    '<button class="danger" value="damage">Damage</button><button value="heal">Heal</button><button value="temp">Set temp HP</button>',
    (action, data) => {
      if (action === "temp") {
        const value = Number(data.get("hp"));
        remember(row.name + " · Temporary HP " + (row.temp||0) + " → " + value);
        row.temp = value;
        dialog.close();
        render();
        return;
      }
      if (!Number(data.get("hp"))) return dialog.close();
      remember("HP change");
      changeHp(row, Number(data.get("hp")) * (action === "heal" ? 1 : -1));
    });
}

function changeSlots(row, index) {
  const slot = row.slots[index];
  const form = panel("Level " + (index + 1) + " spell slots",
    `<p>${escapeText(row.name)} · ${slot.left} of ${slot.capacity} remaining</p>`,
    '<button value="spend">Spend one</button><button value="restore">Restore one</button>',
    action => {
      remember(row.name + " · Level " + (index+1) + " slot " + (action==="restore"?"restored":"spent"));
      slot.left += action === "restore" ? 1 : -1;
      dialog.close();
      drawSheet();
      $('[data-action="undo"]').hidden = false;
      chime("spell");
    });
  form.querySelector('[value="spend"]').disabled = !slot.left;
  form.querySelector('[value="restore"]').disabled = slot.left === slot.capacity;
}

function check(name, bonus) {
  const die = roll(20);
  panel(name, `<div class="roll-result">${icon("die")}<strong>${die + bonus}</strong></div>
    <p>${escapeText(person(inspected).name)} · d20 (${die}) ${signed(bonus)}</p>`,
    '<button value="again">Roll again</button><button value="close">Done</button>', () => check(name, bonus));
  chime("spell");
}

function recover(row) {
  const choices = row.slots.map((slot, i) =>
    field("Level " + (i + 1), "slot" + i, 0, 0, slot.capacity - slot.left)).join("");
  const form = panel("Arcane Recovery",
    `<p>Choose slots worth up to three levels in total.</p><div class="columns">${choices}</div>`,
    '<button>Recover</button>', (_, data) => {
      remember("Arcane Recovery");
      row.slots.forEach((slot, i) => slot.left += Number(data.get("slot" + i)));
      row.recovered = true;
      dialog.close();
      render();
      chime("spell");
    });
  form.oninput = () => {
    const total = row.slots.reduce((sum, slot, i) => sum + (i + 1) * Number(form.elements["slot" + i].value), 0);
    form.querySelector(".actions button").disabled = total < 1 || total > 3;
  };
  form.oninput();
}

function useAbility(ability) {
  const caster = actor();
  if (ability.recovery) return recover(caster);
  const recipient = target() || (ability.heal ? caster : null);
  let body = `<p>${escapeText(ability.text)}</p>`;
  const cost = ability.level ? "Spend level " + ability.level + " slot" : "Done";
  let buttons = `<button value="record">${cost}</button>`;
  const die = ability.attack ? roll(20) : null;
  let amount = 0;
  if (ability.dice) {
    const [count, sides, bonus = 0] = ability.dice;
    const dice = Array.from({length: die === 20 ? 2 * count : count}, () => roll(sides));
    amount = dice.reduce((total, value) => total + value, bonus);
    if (recipient) body += `<p>Target · ${escapeText(recipient.name)} · AC ${armor(recipient)}</p>`;
    const ac = recipient && armor(recipient);
    const attack = die ? die + ability.attack : null;
    const missed = die && (die === 1 || (die < 20 && typeof ac === "number" && attack < ac));
    if (die) {
      let result = typeof ac === "number" ? "Hit" : "Attack";
      if (missed) result = "Miss";
      if (die === 20) result = "Critical hit";
      body += `<p class="attack">${result} · ${attack} &nbsp; · &nbsp; d20 (${die}) ${signed(ability.attack)}</p>`;
    }
    if (!missed) {
      body += `<div class="roll-result">${icon("die")}<strong>${amount}</strong> ${ability.heal ? "healing" : "damage"}</div>
        <p>${dice.length}d${sides} (${dice.join(" + ")}) ${bonus ? signed(bonus) : ""}</p>`;
      if (recipient) {
        if (ability.half) buttons += `<button value="half">Half · ${Math.floor(amount / 2)}</button>`;
        buttons += `<button value="apply">${ability.heal ? "Heal" : "Apply"} ${amount}</button>`;
      }
    }
  }
  if (ability.level && ability.dice) body += `<p>Confirming spends one level ${ability.level} slot.</p>`;
  chime("spell");
  panel(ability.name, body, buttons, action => {
    const apply = action === "apply" || action === "half";
    if (ability.level || apply) remember(ability.name);
    if (ability.level) caster.slots[ability.level - 1].left--;
    if (apply) {
      const value = action === "half" ? Math.floor(amount / 2) : amount;
      return changeHp(recipient, ability.heal ? value : -value, ability.heal ? "life" : "fire", die === 20);
    }
    dialog.close();
    render();
    burst(caster.id);
    if (ability.level) notify(ability.name + " · Spent one level " + ability.level + " slot");
  });
}

function options(values, current) {
  return values.map(value => `<option ${value === current ? "selected" : ""} value="${escapeText(value)}">${escapeText(value)}</option>`).join("");
}

function stylesFor(row) {
  return `<div class="columns">
    <label>Lantern<select name="color">${options(Object.keys(colors), row.color)}</select></label>
    <label>Crest<select name="mark">${options(crests, row.mark)}</select></label>
  </div>`;
}

function playerFields(row) {
  const abilityFields = row.abilities.map(a => a.name + " | " + a.text).join("\n");
  const custom = row.custom ? `<label>Abilities · one name | detail per line
    <textarea name="abilities" rows="3" maxlength="6000" placeholder="Light | A touch makes an object glow.">${escapeText(abilityFields)}</textarea></label>
    <label>Slot capacities · levels 1–9
    <input type="text" name="slots" pattern="[0-9](,[0-9]){0,8}" placeholder="4,3,3" value="${row.slots.map(s => s.capacity).join(",")}"></label>` : "";
  return `<div class="columns">
    <label>Class &amp; level<input name="role" value="${escapeText(row.role)}" required maxlength="36"></label>
    ${field("Armor Class", "ac", row.ac, 0, 99)}
    </div>
    <label class="tick"><input name="concentrating" type="checkbox" ${row.concentrating ? "checked" : ""}>Concentrating</label>
    <details ${row.custom ? "open" : ""}><summary>Scores &amp; save bonuses</summary>
    <div class="six">${attributes.map((key, i) => field(key.slice(0, 3), "score" + i, row.scores[i], 1, 30)).join("")}
    ${attributes.map((key, i) => field("Save", "save" + i, row.saves[i], -20, 40)).join("")}</div></details>${custom}`;
}

function savePlayer(row, data) {
  row.role = data.get("role").trim() || "Player";
  row.ac = Number(data.get("ac"));
  row.concentrating = data.has("concentrating");
  row.scores = attributes.map((key, i) => Number(data.get("score" + i)));
  row.saves = attributes.map((key, i) => Number(data.get("save" + i)));
  if (!row.custom) return;
  row.abilities = data.get("abilities").split("\n").filter(line => line.trim()).map(line => {
    const [name, ...detail] = line.split("|");
    return {name: name.trim() || "Ability", text: detail.join("|").trim(), meta: "", mark: row.mark};
  });
  const capacities = data.get("slots");
  row.slots = capacities ? capacities.split(",").map((number, i) => {
    const capacity = Number(number);
    const old = row.slots[i];
    const spent = old ? old.capacity - old.left : 0;
    return {capacity, left: Math.max(0, capacity - spent)};
  }) : [];
}

function finishEdit(row) {
  rosterQuery = "";
  fight.rows.sort(byInitiative);
  chooseActor(fight, fight.acting);
  offset = pageFor(row.id, capacity());
  dialog.close();
  if (pane === "roster") render();
  else inspect(row.id, true, rosterReturn);
}

function removeEntry(row) {
  remember("removing " + row.name);
  const index = fight.rows.indexOf(row);
  fight.rows.splice(index, 1);
  const next = row.id === fight.acting ? fight.rows[index % fight.rows.length].id : fight.acting;
  chooseActor(fight, next);
  finishEdit(actor());
  notify(row.name + " removed");
}

function editEntry(row) {
  const adding = !row;
  if (adding) {
    row = player("", 10, "Adventurer", "lotus", "Jade", 30, 14, Array(6).fill(10), Array(6).fill(0), []);
    row.custom = true;
  }
  const fields = `<label>Name<input autofocus required name="name" maxlength="45" pattern=".*\\S.*" value="${escapeText(row.name)}"></label>
    <div class="columns">
      ${field("Initiative", "score", row.score, -99, 999)}
      ${adding ? "" : field("HP", "hp", row.hp, 0, 99999)}
      ${field("Max HP", "max", row.max, 1, 99999)}
    </div>${stylesFor(row)}${row.template ? "" : playerFields(row)}`;
  const remove = !adding && fight.rows.length > 1
    ? '<button class="remove" value="remove" formnovalidate>Remove</button>' : "";
  panel(adding ? "Add a player" : "Edit combatant", fields,
    `<button value="save">${adding ? "Add player" : "Save"}</button>${remove}`, (action, data) => {
      if (action === "remove") return removeEntry(row);
      remember(adding ? "adding a player" : "combatant edit");
      const {hp, concentrating} = row;
      row.score = Number(data.get("score"));
      row.max = Number(data.get("max"));
      row.hp = adding ? row.max : Math.min(row.max, Number(data.get("hp")));
      if (row.hp) row.passes = row.failures = 0;
      if (row.name !== data.get("name").trim()) delete row.short;
      row.name = data.get("name").trim();
      row.color = data.get("color");
      row.mark = data.get("mark");
      if (!row.template) savePlayer(row, data);
      if (adding) {
        row.id = fight.nextId++;
        fight.rows.push(row);
      }
      finishEdit(row);
      if (!adding && hp !== row.hp) signalPool(hpCue(hp, row.hp), row.id);
      if (!adding && concentrating && !row.concentrating) signalPool("release", row.id);
    });
}

function addEntry() {
  const names = [...library.keys()].sort();
  const form = panel("Add to turn order", `
    <button class="small custom" type="button">+ Custom player</button>
    <label>Search ${names.length} creatures · SRD 5.1<input type="search" name="query" placeholder="Creature name" autofocus></label>
    <select name="monster" aria-label="Creature" size="5" required></select>
    <p class="preview"></p>
    <div class="columns">${field("Initiative", "score", 10, -99, 999)}${field("Count", "count", 1, 1, 50)}</div>`,
    '<button>Add creature</button>', (_, data) => {
      const template = data.get("monster");
      const count = Number(data.get("count"));
      remember("adding " + template);
      const used = new Set(fight.rows.map(row => row.name));
      let first;
      let suffix = 1;
      for (let i = 0; i < count; i++) {
        let name = template;
        if (count > 1 || used.has(name)) {
          do { name = template + " " + suffix++; } while (used.has(name));
        }
        used.add(name);
        const row = monster(template, Number(data.get("score")), name);
        row.id = fight.nextId++;
        row.color = Object.keys(colors)[row.id % 8];
        fight.rows.push(row);
        first ??= row;
      }
      finishEdit(first);
      $(".pages .member[data-id='" + first.id + "']")?.scrollIntoView({block: "nearest"});
    });
  form.querySelector(".custom").onclick = () => editEntry();
  const choice = form.elements.monster;
  const preview = form.querySelector(".preview");
  choice.onchange = () => {
    const stats = library.get(choice.value);
    preview.textContent = stats ? [stats.creature_type, "CR " + stats.challenge, stats.hp + " HP", "AC " + armor({template: choice.value})].join(" · ") : "No creatures found";
    form.querySelector(".actions button").disabled = !stats;
  };
  form.elements.query.oninput = () => {
    const query = form.elements.query.value.trim().toLowerCase();
    const matches = names.filter(name => name.toLowerCase().includes(query));
    choice.innerHTML = options(matches, matches[0]);
    choice.onchange();
  };
  form.elements.query.oninput();
}

function showCredits() {
  panel("Credits", '<pre>' + escapeText(credits.join("\n\n")) + '</pre>', '<button>Done</button>');
}

// This tab is local to the DM. Conditions are annotations, never rulings.
function statusSheet(row) {
  const effects = row.conditions || [];
  const dots = (key, text) => {
    const count = row[key] || 0;
    return `<div class="tally">${text}<span>${[1,2,3].map(n =>
      `<button data-action="tally" data-key="${key}" data-index="${n}" aria-label="${text} ${n}" aria-pressed="${n<=count}">${n<=count?"●":"○"}</button>`).join("")}</span></div>`;
  };
  const outcome = row.failures===3 ? "Three failures" : row.passes===3 ? "Three successes" : "Death saves";
  return `<div class="status-sheet" data-id="${row.id}">
    <button class="status-health" data-action="hp">${row.hp} / ${row.max} HP · ${row.temp || 0} temporary ${icon("edit")}</button>
    ${row.hp===0 ? `<section><h3>${outcome}</h3>${dots("passes","Successes")}${dots("failures","Failures")}</section>` : ""}
    <div class="tally"><label for="exhaustion">Exhaustion</label><select id="exhaustion">${[0,1,2,3,4,5,6].map(n=>`<option ${n===(row.exhaustion||0)?"selected":""}>${n}</option>`).join("")}</select></div>
    ${row.id !== fight.acting ? '<button class="status-health" data-action="act">Make current turn ' + icon("arrow") + '</button>' : ""}
    <h3>Conditions</h3><div class="conditions">${conditions5e.map((name,i)=>
      `<button data-action="condition" data-index="${i}" aria-pressed="${effects.includes(name)}">${effects.includes(name)?"✓ ":""}${name}</button>`).join("")}</div>
    </div>`;
}

function setStatus(row, key, value, label, selector) {
  const top = sheet.querySelector(".pages").scrollTop;
  remember(row.name + " · " + label);
  row[key] = value;
  render();
  sheet.querySelector(".pages").scrollTop = top;
  sheet.querySelector(selector)?.focus({preventScroll:true});
}

function combatHistory() {
  const items = undoStack.slice().reverse().map(({snapshot,change}) =>
    `<li><small>Round ${snapshot.round} · ${escapeText(snapshot.rows.find(r=>r.id===snapshot.acting)?.name || "")}</small>${escapeText(change)}</li>`);
  panel("Combat history", items.length ? '<ol class="history">'+items.join("")+'</ol>' : "<p>No changes recorded yet.</p>",
    (items.length ? '<button value="undo">Undo latest</button>' : "")+'<button value="close">Done</button>',
    () => { dialog.close(); undo(); });
}

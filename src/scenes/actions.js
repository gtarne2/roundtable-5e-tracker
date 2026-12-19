// Keep the sheet's rule engine, option controls and local modifiers authoritative.
// The mounted scroll is private to the player. A click forwards once to the exact
// source row, even if the sheet currently has another filter or inspector open.
function sceneActions({body, status, borrow, onClose}, board, target, updateOption, aligned) {
  const byId = id => document.getElementById(id);
  const make = (tag, text) => Object.assign(document.createElement(tag), {textContent:text});
  body.innerHTML = '<div class="folio-state"></div><div class="folio-tabs"><button aria-pressed="true">Abilities</button><button aria-pressed="false">Checks &amp; saves</button></div>'
    + '<input type="search" autofocus aria-label="Find an ability or roll" placeholder="Find an ability…"><div class="folio-extras"></div><div class="folio-items"></div>';
  const [abilities, checks] = body.querySelectorAll(".folio-tabs button");
  const search = body.querySelector("input");
  const stateLine = body.querySelector(".folio-state");
  const extras = body.querySelector(".folio-extras");
  const items = body.querySelector(".folio-items");
  let rolling = false;
  const options = [];
  const cast = byId("cast-dialog");
  let openedCast;
  const castContext = () => {
    const order = board();
    return JSON.stringify([order?.id,order?.current,order?.round,order?.rows.map(row=>[row.id,row.name,row.score == null])]);
  };
  onClose(() => {
    for (const id of ["cast-dialog","damage-dialog","heal-owner","spell-target-dialog"]) {
      const dialog = byId(id);
      if (dialog?.open) dialog.close();
    }
  });
  function currentTarget() {
    const selected = target();
    if (!selected) return null;
    const row = board()?.rows.find(r => r.id === selected.id);
    return row && row.score != null ? {...row,name:selected.name} : null;
  }
  function row(name, hint, group, isRoll) {
    const detail = document.createElement("details");
    const summary = document.createElement("summary");
    summary.append(make("span",name), make("small",hint));
    detail.append(summary);
    items.append(detail);
    const item = {detail, summary, group, isRoll, words:(name+" "+group+" "+hint).toLowerCase()};
    options.push(item);
    return item;
  }
  const health = make("div","");
  health.className = "folio-health";
  const hp = make("span","");
  health.append(hp);
  for (const [id,label] of [["damage-dialog","Damage"],["heal-owner","Heal"]]) {
    const button = make("button",label);
    button.onclick = () => byId(id).showModal();
    health.append(button);
  }
  const slots = make("div","");
  slots.className = "folio-slots";
  extras.append(health,slots);
  function renderSlots(state) {
    slots.replaceChildren();
    for (const pool of encounterTracker.resources(state)) {
      const level = /^(Spell slot|Pact Magic slot):(\d+)$/.exec(pool.key);
      if (!level || !pool.capacity) continue;
      const left = Math.max(0, pool.capacity - (state.progress?.used?.[pool.key] || 0));
      const count = make("span",(level[1] === "Spell slot" ? "Lv " : "Pact ")+level[2]+"  ");
      count.setAttribute("aria-label",pool.name+" · "+left+" of "+pool.capacity+" left");
      count.title = count.getAttribute("aria-label");
      const pips = make("b",pool.capacity > 6 ? left+" / "+pool.capacity : "●".repeat(left)+"○".repeat(pool.capacity-left));
      pips.setAttribute("aria-hidden","true");
      count.append(pips);
      slots.append(count);
    }
    if (slots.childElementCount) slots.prepend(make("strong","Slots"));
  }
  const riderLine = document.createElement("div");
  riderLine.className = "folio-riders";
  extras.append(riderLine);
  for (const id of ["spell-turn-reminder","bonus-followup-list"]) borrow(byId(id), extras);
  const cards = document.querySelectorAll("#action-groups article.option-row");
  for (const card of cards) {
    const control = card.querySelector(".option-execute :is([data-record-attack],[data-cast-spell],[data-feature-use])");
    if (!control) continue;
    const tools = control.closest(".option-execute");
    const timing = tools.dataset.turnCost?.replace("bonus-action","bonus action");
    const name = card.querySelector(".option-title").textContent;
    const level = card.querySelector(".spell-level")?.textContent;
    const group = card.querySelector("[data-kind]")?.dataset.kind || "";
    const item = row(name, [level || group,timing].filter(Boolean).join(" · "),group,false);
    const run = make("button",control.textContent);
    const hint = make("p","");
    const facts = make("div","");
    facts.className = "folio-facts";
    const description = card.querySelector(".description")?.textContent.trim();
    run.className = "folio-run";
    item.detail.append(facts,run,hint);
    if (description) item.detail.append(make("p",description));
    run.onclick = () => {
      if (!card.isConnected || !board()?.joined) return;
      refresh();
      if (run.disabled || control.hidden || control.disabled) return;
      window.roundtableScenes.invoke(control, currentTarget());
      if (cast?.open) openedCast = castContext();
    };
    item.update = state => {
      updateOption(card,state);
      const stale = !aligned();
      item.unavailable = control.hidden;
      run.disabled = stale || control.disabled;
      run.textContent = control.textContent;
      run.setAttribute("aria-label",control.getAttribute("aria-label") || control.textContent+" "+name);
      hint.textContent = stale ? "Waiting for your sheet to catch up." : tools.querySelector("[data-option-availability]")?.textContent || "";
      hint.hidden = !hint.textContent;
      const factsText = [...card.querySelectorAll(".option-body dl > div")].map(pair =>
        [pair.querySelector("dt")?.textContent,pair.querySelector("dd")?.textContent].filter(Boolean).join(" ")).filter(Boolean);
      const roll = card.querySelector(".option-roll");
      const summary = [...(roll?.childNodes || [])].map(node=>node.dataset?.icon || node.textContent).join("");
      facts.textContent = factsText.join(" · ") || [card.querySelector(".option-range")?.textContent,summary].filter(Boolean).join(" · ");
      item.summary.classList.toggle("unavailable",run.disabled);
    };
  }
  const groups = {skills:"Skill",checks:"Check",saves:"Save"};
  const die = sides => Math.floor(Math.random()*sides)+1;
  for (const entry of document.querySelectorAll("#roll-dialog details[data-roll-name]")) {
    const group = groups[entry.closest("[data-roll-section]")?.dataset.rollSection];
    if (!group) continue;
    const name = entry.dataset.rollName;
    const bonus = () => entry.querySelector("summary > strong").textContent.trim().replaceAll("−","-");
    const item = row(name,group,group,true);
    const buttons = make("div","");
    buttons.className = "folio-rolls";
    const breakdown = make("p","");
    const result = make("output","");
    const parse = () => /^([+-]?\d+)(?:\s*\+\s*1d(\d+))?$/i.exec(bonus());
    for (const [mode,label] of [[0,"Roll d20"],[1,"Advantage"],[-1,"Disadvantage"]]) {
      const button = make("button",label);
      button.onclick = () => {
        const match = parse();
        if (!match) return;
        const a = die(20), b = mode ? die(20) : a;
        const kept = mode > 0 ? Math.max(a,b) : Math.min(a,b);
        const extra = match[2] ? die(Number(match[2])) : 0;
        result.textContent = [mode ? "["+a+", "+b+"] → "+kept : String(kept),
          Number(match[1]) < 0 ? "− "+Math.abs(Number(match[1])) : "+ "+Number(match[1]),
          match[2] ? "+ "+extra+" (d"+match[2]+")" : "", "= "+(kept+Number(match[1])+extra)].filter(Boolean).join(" ");
      };
      buttons.append(button);
    }
    item.detail.append(breakdown,buttons,result);
    item.update = () => {
      const value = bonus();
      item.summary.lastChild.textContent = group+" · "+value;
      breakdown.textContent = [...entry.querySelectorAll("dl > div:not([hidden])")].map(pair =>
        [pair.querySelector("dt")?.textContent,pair.querySelector("dd")?.textContent].join(" ")).join(" · ");
      for (const button of buttons.children) button.disabled = !parse();
    };
  }
  const empty = make("p","No matching entries.");
  items.append(empty);
  function filter() {
    const terms = search.value.toLowerCase().trim().split(/\s+/);
    let found = false;
    for (const item of options) {
      item.detail.hidden = item.unavailable || item.isRoll !== rolling || !terms.every(term=>item.words.includes(term));
      found ||= !item.detail.hidden;
    }
    empty.hidden = found;
  }
  function choose(next) {
    rolling = next;
    abilities.setAttribute("aria-pressed",String(!next));
    checks.setAttribute("aria-pressed",String(next));
    extras.hidden = next;
    search.value = "";
    search.placeholder = next ? "Find a skill, check or save…" : "Find an ability…";
    filter();
    search.focus();
  }
  abilities.onclick = () => choose(false);
  checks.onclick = () => choose(true);
  search.oninput = filter;
  let previous;
  function refresh() {
    const state = previewEncounter.current();
    const order = board();
    if (!order) return;
    if (cast?.open && openedCast && (openedCast !== castContext() || !aligned())) {
      cast.close();
      status.textContent = "The turn or roster changed. Review your targets and reopen the spell.";
      openedCast = null;
    }
    const selected = currentTarget();
    const vitals = encounterTracker.hp(state);
    hp.textContent = vitals ? [vitals.current, vitals.max].filter(v=>v != null).join(" / ")+" HP"+(vitals.temporary ? " +"+vitals.temporary : "") : "Your HP";
    const economy = [...document.querySelectorAll("#economy-chips:not([hidden]) [data-economy-chip]")];
    const signature = [state, order.revision, aligned(), selected?.id, selected?.name, ...economy.map(b=>b.dataset.state)];
    if (previous?.length === signature.length && signature.every((value,i)=>previous[i] === value)) return;
    previous = signature;
    stateLine.replaceChildren();
    if (selected) stateLine.append(make("strong","Target · "+selected.name));
    for (const chip of economy) {
      const text = make("span",chip.textContent.replace("Bonus Action","Bonus")+" "+chip.dataset.state);
      text.dataset.state = chip.dataset.state;
      stateLine.append(text);
    }
    stateLine.hidden = !stateLine.childElementCount;
    renderSlots(state);
    for (const item of options) item.update(state);
    const strike = byId("attack-sequence");
    const riders = [...document.querySelectorAll(".strike-followup button,#attack-riders button")];
    riderLine.replaceChildren(...(strike && !strike.hidden ? [make("strong",strike.textContent)] : []));
    for (const source of riders) {
      const button = make("button",source.textContent);
      button.disabled = source.disabled;
      button.onclick = () => { if (source.isConnected) source.click(); };
      riderLine.append(button);
    }
    filter();
  }
  return refresh;
}

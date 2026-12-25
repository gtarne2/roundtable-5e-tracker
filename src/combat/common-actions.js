// R172: what any character can do, which no character file lists: Dash, Disengage, Dodge, Help,
// Hide, Ready and Search under Action, and an opportunity attack under Reaction.
function setupCommonActions() {
  const byId = (id) => document.getElementById(id);
  const SEARCH = "Look for something: a Wisdom (Perception) or Intelligence (Investigation) check.";
  const ACTIONS = ["Dash", "Disengage", "Dodge", "Help", "Hide", "Ready", "Search"];
  const rule = (name) => ruleWords.find(name + " action")[0]?.rule || SEARCH;

  function section(host, id, title, controls) {
    if (!host) return null;
    const box = document.createElement("div");
    box.className = "common-actions";
    box.id = id;
    const heading = document.createElement("h3");
    heading.textContent = title;
    const list = document.createElement("div");
    list.className = "common-list";
    list.append(...controls);
    box.append(heading, list);
    host.append(box);
    return box;
  }
  function button(text, run) {
    const control = document.createElement("button");
    control.type = "button";
    control.textContent = text;
    if (run) control.onclick = run;
    return control;
  }

  function act(name) {
    encounterTracker.update((_progress, state) => {
      if (!actionEconomy.spend(state, "owner", "action")) return false;
      if (name === "Dodge") effectControls.recordDodge(state, rule(name));
      previewEncounter.log(state, "action", name);
      byId("encounter-status").textContent = name + ": " + rule(name);
      return "taking the " + name + " action";
    });
  }

  // Any weapon that can be swung, once each.
  const weapons = [...new Set([...document.querySelectorAll("#action-groups [data-record-attack]")]
    .filter((control) => combatTools.reachOf({name: control.dataset.recordAttack}) !== "ranged")
    .map((control) => control.dataset.recordAttack))];
  const opportunityRule = ruleWords.find("opportunity attack")[0].rule;
  const everyone = section(byId("action"), "common-actions", "Anyone can", ACTIONS.map((name) => {
    const control = button(name, () => act(name));
    control.dataset.commonAction = name;
    return control;
  }));
  const reaction = section(byId("reaction"), "opportunity-attacks", "Opportunity attack", (weapons.length ? weapons : [""]).map((name) => {
    const control = button(name || "Use reaction");
    control.dataset.opportunity = name;
    return control;
  }));
  if (reaction) {
    reaction.querySelector(".common-list").id = "opportunity-list";
    reaction.querySelector("h3").title = opportunityRule;
  }

  // An opportunity attack is an ordinary strike that costs the reaction.
  function strike(control) {
    if (control.disabled) return;
    const name = control.dataset.opportunity;
    const card = name && [...document.querySelectorAll("#action-groups [data-record-attack]")]
      .find((entry) => entry.dataset.recordAttack === name).closest("article");
    if (card) return void encounterTracker.recordAttack(name, card, combatTools.originOf(control), undefined, true);
    encounterTracker.update((_progress, state) => {
      if (!actionEconomy.spend(state, "owner", "reaction")) return false;
      previewEncounter.log(state, "attack", "Opportunity attack");
      return "making an opportunity attack";
    });
  }

  // Returns how many of them the current view shows.
  function render(state, {shown, term, filteringSpells, spent}) {
    let total = 0;
    for (const [box, kind, words] of [[everyone, "action", ""], [reaction, "reaction", "opportunity attack"]]) {
      if (!box) continue;
      const blocked = actionEconomy.reason(state, "owner", kind);
      let count = 0;
      for (const control of box.querySelectorAll(".common-list > button")) {
        control.hidden = Boolean(term) && !(words + " " + control.textContent).toLowerCase().includes(term);
        control.disabled = Boolean(blocked);
        control.title = blocked || (kind === "action" ? rule(control.dataset.commonAction) : opportunityRule);
        if (!control.hidden) count += 1;
      }
      // The strike's own next step sits here, so a used opportunity attack stays in view.
      const struck = kind === "reaction" && state.progress?.lastAttack?.opportunity
        && state.progress.lastAttack.turn === (state.progress.turnSequence || 0);
      box.hidden = !count || filteringSpells || shown === "traits" || shown === "pinned" || spent && shown === kind && !struck;
      if (!box.hidden && [kind, "all"].includes(shown)) total += count;
    }
    return total;
  }
  return {render, strike};
}

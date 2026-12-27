// R240: what the DM's dashboard heard this player use. Each spell or ability gets a card that says it
// was logged, and one press (or Space) uses it on this sheet: the action, the slot, concentration
// and the map template go the same way as pressing Cast there.
(() => {
  const host = document.getElementById("party-heard");
  if (!host) return;
  const answered = new Set();
  const plain = text => String(text).trim().toLowerCase();
  let drawn = "";

  // The sheet's own control for a name, with what it spends. A sheet that shares only its vitals
  // hasn't told the DM its names, so what was heard may be a little off.
  const titles = new Map();
  function title(name) {
    if (titles.has(name)) return titles.get(name);
    const said = plain(name).match(/[a-z']+|\d+/g) || [];
    let best = name, top = 0.75;
    for (const node of document.querySelectorAll("article[data-pin] .option-title")) {
      const score = plain(node.textContent) === plain(name) ? 2 : tableTalk.fit(said, node.textContent);
      if (score > top) { top = score; best = node.textContent.trim(); }
    }
    titles.set(name, best);
    return best;
  }
  partyInitiative.templates.heardAs = title;
  function find(name) {
    const cannon = plain(name);
    if (/cannon|protector|ballista|flamethrower/.test(cannon)) {
      const state = previewEncounter.current();
      const cannons = playbook.followups(state).filter(action => action.companion);
      const action = cannons.find(one => one.variant && cannon.includes(one.variant)) || (cannons.length === 1 || cannon === "eldritch cannon" ? cannons[0] : null);
      // The temporary HP is said out loud and comes from the DM, so this only spends the turn.
      if (action) return {cost: "bonus-action", blocked: playbook.followupReason(action, state), run: () => playbook.recordFollowup(action)};
    }
    const wanted = plain(title(name));
    for (const card of document.querySelectorAll("article[data-pin]")) {
      const tools = card.querySelector(".option-execute"), heading = card.querySelector(".option-title") || card.querySelector("h3");
      if (!tools || !heading || plain(heading.textContent) !== wanted) continue;
      const cast = tools.querySelector("[data-cast-spell]");
      const spent = actionEconomy.reason(previewEncounter.current(), "owner", tools.dataset.turnCost);
      const name = heading.textContent.trim();
      if (cast) return {name,
        cost: tools.dataset.turnCost, blocked: spent || cast.disabled && "It isn't prepared.", spell: cast,
        ends: card.querySelector("[data-focus-spell]") && previewEncounter.current().focus.active?.name,
        run: to => concentrationControls.castHeard(cast, to)};
      const feature = tools.querySelector("[data-feature-use]");
      if (feature && !feature.hidden) return {name, cost: tools.dataset.turnCost, blocked: feature.disabled && (feature.title || "It can't be used now."), run: () => feature.click()};
    }
    return null;
  }
  const COST = {action: "Action", "bonus-action": "Bonus action", reaction: "Reaction"};

  function render() {
    const board = partyInitiative.board();
    const heard = (board?.joined && board.running && board.heard || []).filter(entry => !answered.has(entry.id));
    const cards = heard.map(entry => {
      const use = find(entry.name);
      const label = use?.name || entry.name, names = entry.to.map(id => board.rows.find(row => row.id === id)).filter(Boolean).map(row => row.key === "owner" ? "you" : row.name);
      const level = use?.spell && Number(use.spell.dataset.castLevel);
      const slot = level > 0 ? concentrationControls.availableSlots(previewEncounter.current(), level)[0]?.name || "No slots left" : "";
      const notes = !use ? "Logged for the DM." : use.blocked ? "Logged for the DM. " + use.blocked
        : [COST[use.cost], slot, use.ends && "ends " + use.ends].filter(Boolean).join(" · ");
      return {entry, use, notes, title: label + (names.length ? " on " + names.join(" and ") : "")};
    });
    const key = JSON.stringify(cards.map(({entry, use, notes, title}) => [entry.id, title, notes, Boolean(use)]));
    if (key === drawn) return;
    drawn = key;
    host.hidden = !cards.length;
    host.replaceChildren(...cards.map(({entry, use, notes, title}) => {
      const card = document.createElement("article"), heading = document.createElement("strong"), line = document.createElement("p");
      card.className = "party-card party-offer-card";
      card.dataset.kind = "heard";
      heading.textContent = "Heard: " + title;
      line.textContent = notes;
      card.append(heading, line);
      const button = (text, act, className = "") => {
        const node = Object.assign(document.createElement("button"), {type: "button", textContent: text, className});
        node.dataset.asked = entry.id + text;
        node.onclick = act;
        card.append(node);
      };
      const done = () => { answered.add(entry.id); render(); };
      if (use && !use.blocked) button(use.spell ? "Cast it" : "Use it", () => {
        done();
        use.run(entry.to);
        // A spell tells the fight log itself. This keeps the DM's note for everything else.
        if (!use.spell) partyInitiative.templates.logCast(use.name || entry.name).catch(() => {});
      }, "party-offer-accept");
      button(use && !use.blocked ? "Already did" : "OK", done);
      return card;
    }));
  }
  document.addEventListener("preview-encounter-change", render);
  render();
  const rail = document.getElementById("party-offer-rail");
  setupSpaceKey([rail, host], () => rail.querySelector(".party-offer-accept:not(:disabled)") || host.querySelector(".party-offer-accept"));
})();

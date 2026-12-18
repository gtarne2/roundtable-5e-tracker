// Select fields from the joined player's own view and sheet. The frame does not
// get room capabilities, other sheets, private enemy data or action options.
function projectPlayerScene(board, ready, busy, attention, ownStats, companions) {
  const rows = board.rows.map(row => {
    const base = {id:row.id, name:row.name, score:row.score};
    if (row.key === "owner") return {...base, kind:"You", ...ownStats};
    if (row.key?.startsWith("companion:")) {
      const card = companions.find(card => card.id === Number(row.key.slice("companion:".length)));
      return {...base, kind:"Your companion", hp:card?.currentHp, max:card?.maxHp, temp:card?.temporary, resources:card?.resources?.map(({name,remaining,capacity}) => ({name,remaining,capacity}))};
    }
    const masked = row.score == null;
    return {...base, masked, kind:masked ? "DM turn" : "Combatant"};
  });
  return {role:"player", encounter:board.id, revision:board.revision, rows, phase:board.running ? "fight" : "setup",
    round:board.round, acting:board.running ? board.current : null, next:board.running ? board.next : null,
    canEnd:ready, busy, attention};
}

function sceneAbilityCards() {
  return [...document.querySelectorAll("#action-groups article.option-row")].map(card => {
    const control = card.querySelector(".option-execute :is([data-record-attack],[data-cast-spell],[data-feature-use])");
    return control && {card, control, id:card.dataset.pin || card.querySelector(".option-title")?.textContent.trim()};
  }).filter(Boolean);
}

window.connectPlayerScene = ({board, turnReady, endTurnFor, aligned, busy}) => {
  const prompts = [...document.querySelectorAll("#party-offer-rail,#party-saves,#party-calls,.party-questions,#concentration-save,#party-templates")];
  function project() {
    const order = board();
    const state = previewEncounter.current();
    const hp = encounterTracker.hp(state);
    const pool = encounterTracker.resources(state);
    const pins = layoutPreferences.pinnedResources();
    const resources = (pins ? pool.filter(item => pins.includes(item.key)) : pool.slice(0,3))
      .map(({key,name,capacity}) => ({name, capacity, remaining:Math.max(0, capacity - (state.progress?.used?.[key] || 0))}));
    return projectPlayerScene(order, turnReady(order.current), busy(), prompts.some(node => !node.hidden),
      {hp:hp?.current, max:hp?.max, temp:hp?.temporary, resources}, state.companions?.cards || []);
  }
  const scene = window.roundtableScenes.connect({
    role:"player",
    settings:document.getElementById("sheet-settings"),
    anchor:document.querySelector('[data-dialog="sheet-settings"]'),
    project,
    // R125: letters. Each card that asks this player something is one letter.
    prompts:[
      {selector:"#party-offer-rail > article", kind:"offer"}, {selector:"#party-offer-rail > p", kind:"note"},
      {selector:".party-questions > div > *", kind:"attack"}, {selector:"#party-calls > *", kind:"attack"},
      {selector:"#party-saves > *", kind:"save"}, {selector:"#party-templates > *", kind:"save"},
      {selector:"#concentration-save", kind:"conc"}
    ],
    news:() => document.getElementById("encounter-status")?.textContent.trim() || "",
    // The parchment lists the same rows as the Actions panel; using one presses its sheet control.
    abilities(refreshOption) {
      const state = previewEncounter.current(), stale = !aligned();
      return sceneAbilityCards().map(({card, control, id}) => {
        refreshOption?.(card, state);
        if (control.hidden) return null;
        const tools = control.closest(".option-execute");
        const level = card.querySelector(".spell-level")?.textContent.trim();
        const group = card.querySelector("[data-kind]")?.dataset.kind || "";
        return {id, name:card.querySelector(".option-title").textContent.trim(),
          kind:control.matches("[data-record-attack]") ? "attack" : control.matches("[data-cast-spell]") ? "spell" : "feature",
          hint:level || group, cost:tools.dataset.turnCost?.replace("bonus-action", "bonus") || "", ok:!stale && !control.disabled};
      }).filter(Boolean);
    },
    use(id, ability, {target, refreshOption}) {
      const order = board(), found = sceneAbilityCards().find(item => item.id === ability);
      if (!order?.joined || !found || !aligned()) return "Your sheet is catching up. Try again in a moment.";
      refreshOption?.(found.card, previewEncounter.current());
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
    dispatch(action, id) {
      if (action === "next") return endTurnFor(id);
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

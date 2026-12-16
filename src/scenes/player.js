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
    return {...base, kind:row.name === "DM turn" && row.score == null ? "DM turn" : "Combatant"};
  });
  return {role:"player", encounter:board.id, revision:board.revision, rows, phase:board.running ? "fight" : "setup",
    round:board.round, acting:board.running ? board.current : null, next:board.running ? board.next : null,
    canEnd:ready, busy, attention};
}

window.connectPlayerScene = ({board, turnReady, endTurnFor, busy}) => {
  const prompts = ["party-offer-rail","party-saves","party-calls"].map(id => document.getElementById(id)).filter(Boolean);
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

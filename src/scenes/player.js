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
  // Hidden creatures that act one after another show as a single DM turn, so a player
  // cannot count them. The run takes its first row's ID; acting and next point at it.
  const shown = [], runOf = new Map();
  for (const row of rows) {
    const last = shown.at(-1);
    if (row.masked && last?.masked) { runOf.set(row.id, last.id); continue; }
    shown.push(row);
  }
  const at = id => runOf.get(id) ?? id;
  const acting = board.running ? at(board.current) : null, next = board.running ? at(board.next) : null;
  return {role:"player", encounter:board.id, revision:board.revision, rows:shown, phase:board.running ? "fight" : "setup",
    round:board.round, acting,
    next:next !== acting || !shown.length ? next : shown[(shown.findIndex(row => row.id === acting) + 1) % shown.length].id, canEnd:ready, busy, attention};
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
    // Their own death saves, for the seals on their potion (the DM sees them from shared vitals).
    const dying = deathSaves.current?.(state) || null;
    const resources = (pins ? pool.filter(item => pins.includes(item.key)) : pool.slice(0,3))
      .map(({key,name,capacity}) => ({name, capacity, remaining:Math.max(0, capacity - (state.progress?.used?.[key] || 0))}));
    return projectPlayerScene(order, turnReady(order.current), busy(), prompts.some(node => !node.hidden),
      {hp:hp?.current, max:hp?.max, temp:hp?.temporary, resources, ...(dying ? {deathSaves:dying} : {})}, state.companions?.cards || []);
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
      {selector:"#concentration-save", kind:"conc"},
      // At 0 HP the sheet's death-save box is a letter: the d20 they rolled, or Success / Failure.
      {selector:"[data-death-saves]", kind:"save", title:"Death saves"}
    ],
    // A cast letter keeps the slot, targets, healing and damage; map shape settings and hints stay on the sheet.
    plain:["#cast-map-field details", "#cast-map-field .hint", "#cast-save-field > p.hint:not(#cast-save-rule)", "#cast-roll-preview",
      "#cast-summon-preview", "[data-death-saves] .death-save-head > strong", "[data-death-saves] .death-save-label"].join(", "),
    // The back of the parchment: saves, checks and skills with their bonuses, as the sheet shows them.
    checks() {
      const text = node => node?.textContent.trim() || "";
      const abilities = [...document.querySelectorAll(".ability-score-list > li")].map(item => ({
        name:text(item.querySelector("button:not(.ability-save) > span:first-child")),
        check:text(item.querySelector("button:not(.ability-save) small")), save:text(item.querySelector("[data-glance-save]"))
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
      return sceneAbilityCards().map(({card, control, id}) => {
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

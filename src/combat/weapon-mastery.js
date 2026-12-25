// R216: weapon mastery, 2024 rules. The attack's row says what a hit also does. After a recorded
// attack, Sap and Slow mark a creature on the DM's screen, and Vex keeps the advantage in view.
// Which weapon has which property comes from src/combat/mastery.rs.
const weaponMastery = (() => {
  const PROPERTIES = {
    cleave: {name: "Cleave", text: () => "Once a turn, on a hit: attack a second creature within 5 ft of the first and in your reach. Its damage leaves out your ability modifier."},
    graze: {name: "Graze", more: (amount) => amount, text: (amount) => "On a miss, still deal " + (amount ?? "your ability modifier") + " damage of the weapon's type."},
    nick: {name: "Nick", text: () => "The extra attack with a second light weapon is part of your Attack action, not a bonus action. Once a turn."},
    push: {name: "Push", more: () => "10 ft", text: () => "On a hit, push a Large or smaller creature up to 10 ft straight away from you."},
    sap: {name: "Sap", mark: "sap", text: () => "On a hit, the target has disadvantage on its next attack roll before your next turn starts."},
    slow: {name: "Slow", mark: "slow", more: () => "10 ft", text: () => "On a hit that deals damage, the target's speed is 10 ft lower until your next turn starts."},
    topple: {name: "Topple", more: (amount) => amount && "DC " + amount, text: (amount) => "On a hit, the target makes a Constitution save" + (amount ? " against DC " + amount : "") + " or falls prone."},
    vex: {name: "Vex", mark: "vex", text: () => "On a hit that deals damage, you have advantage on your next attack roll against the same target before your next turn ends."},
  };
  const FEW = 3;
  const on = () => sheetSettings.get("remindMastery");
  const find = (property) => Object.hasOwn(PROPERTIES, property || "") ? PROPERTIES[property] : null;
  const amountOf = (data) => data.masteryAmount === undefined ? null : Number(data.masteryAmount);
  const label = (rule, amount) => [rule.name, rule.more?.(amount)].filter((part) => part || part === 0).join(" ");
  const vexed = (state) => effectControls.entries(state).find((effect) => effect.vex && effectControls.active(effect));

  /** What an attack's row shows, as [text, title, class]. */
  function chips(state, data, attack) {
    if (!attack || !on()) return [];
    const rule = find(data.mastery), amount = amountOf(data), vex = vexed(state);
    const target = vex && effectControls.view(state).names.get(vex.target);
    return [rule && [label(rule, amount), rule.name + " mastery: " + rule.text(amount), "is-mastery"],
      target && ["advantage on " + target, "Vex: your next attack roll against " + target, "is-spendable"]].filter(Boolean);
  }

  /** An attack uses up the last Vex, and remembers its own weapon's property. */
  function swing(state, tools) {
    const vex = vexed(state);
    if (vex) vex.ended = true;
    const rule = find(tools?.dataset.mastery);
    return rule ? {mastery: {property: tools.dataset.mastery, amount: amountOf(tools.dataset)}} : {};
  }

  const foes = (state) => state.progress?.partyClock
    ? partyInitiative.templates.targets().filter((row) => row.enemy && partyInitiative.templates.foes().some((foe) => foe.id === row.id))
        .map((row) => ({...row, name: partyInitiative.templates.foes().find((foe) => foe.id === row.id).name}))
    : (state.progress?.actors || []).filter((actor) => actor.hp !== 0).map((actor) => ({key: "actor:" + actor.id, name: actor.name}));

  async function mark(property, foe) {
    const rule = PROPERTIES[property], shared = property !== "vex" && foe.id;
    if (shared) {
      try { await partyInitiative.templates.markEnemy(foe.id, property); }
      catch (error) {
        document.getElementById("encounter-status").textContent = rule.name + " didn't reach the DM: " + error.message;
        return;
      }
    }
    combatTools.recordHit((progress, state, attack) => {
      if (attack.added?.some((entry) => entry.mastery)) return false;
      if (!shared) {
        const effects = progress.effects ||= [];
        for (const effect of effects) if (effect.masteryMark === property && effect.target === foe.key) effect.ended = true;
        const mine = progress.current === "owner";
        effects.push({id: ++progress.sequence, name: property === "vex" ? "Vex" : property === "sap" ? "Sapped" : "Slowed 10 ft", target: foe.key, category: "effect",
          kind: property === "vex" ? "end" : "start", anchor: "owner", remaining: property === "vex" && mine ? 2 : 1, notes: rule.text(null), masteryMark: property,
          ...(property === "vex" ? {vex: true} : {})});
      }
      (attack.added ||= []).push({name: rule.name + " · " + foe.name, mastery: true});
      return {label: rule.name + " on " + foe.name};
    }, rule.name + " on " + foe.name + ".");
  }

  let spread = null;  // the attack whose longer list of creatures is open
  /** Beside a recorded attack: who a mark goes on, or what the property asks for. */
  function addTo(state, attack, add) {
    const rule = on() && find(attack.mastery?.property);
    if (!rule || attack.added?.some((entry) => entry.mastery)) return;
    const {property, amount} = attack.mastery;
    if (property === "topple") add("If it hit: Constitution save" + (amount ? " DC " + amount : "") + " or prone", rule.text(amount), true);
    if (!rule.mark) return;
    const list = foes(state);
    if (list.length <= FEW || spread === attack.sequence)
      for (const foe of list) add(rule.name + " " + foe.name, "If the attack hit. " + rule.text(amount), false, () => mark(property, foe));
    else add(rule.name + " · who?", "If the attack hit. " + rule.text(amount), false, () => { spread = attack.sequence; combatTools.renderAttack(); });
  }

  return {chips, swing, addTo};
})();

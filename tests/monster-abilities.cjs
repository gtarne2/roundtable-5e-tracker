// R134: what each stat block ability asks of the table, over every action in the bundled packs.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const monsterAssist = new Function(fs.readFileSync(path.join(root, "launcher", "dm-monster-assist.js"), "utf8") + ";return monsterAssist;")();
const LISTS = ["actions", "bonus_actions", "reactions", "legendary_actions"];
const rulesOf = monster => LISTS.flatMap(list => (monster.stats[list] || []).map(action => ({
  id:"pack:" + action.id, name:action.name, text:action.text, strikes:action.multiattack || [],
  mechanics:{attack_bonus:action.attack_bonus, damage:action.damage, save_dc:action.save_dc, save:action.resolution?.save}
})));
const packs = Object.fromEntries(["5.1", "5.2.1"].map(version =>
  [version, JSON.parse(fs.readFileSync(path.join(root, "content", "monster-packs", "srd-" + version + "-monsters.json"), "utf8")).monsters]));
function ask(version, monster, action) {
  const rules = rulesOf(packs[version].find(candidate => candidate.name === monster));
  return monsterAssist.needs(rules.find(rule => rule.name === action), rules);
}
const read = asks => [asks.kind, asks.bonus ?? asks.save?.dc ?? null, asks.damage.map(part => part.dice ?? part.average), asks.save?.on_success ?? null];

for (const [version, monster, action, expected] of [
  ["5.2.1", "Troll", "Rend", ["attack", 7, ["2d6+4"], null]],
  ["5.2.1", "Troll", "Charge", ["none", null, [], null]],
  ["5.1", "Troll", "Bite", ["attack", 7, ["1d6+4"], null]],
  ["5.2.1", "Adult Black Dragon", "Rend", ["attack", 11, ["2d6+6", "1d8"], null]],
  ["5.2.1", "Adult Black Dragon", "Acid Breath (Recharge 5–6)", ["save", 18, ["12d8"], "half"]],
  ["5.2.1", "Adult Black Dragon", "Pounce", ["attack", 11, ["2d6+6", "1d8"], null]],
  ["5.2.1", "Adult Black Dragon", "Spellcasting", ["open", null, [], null]],
  ["5.1", "Dragon Turtle", "Steam Breath (Recharge 5–6)", ["save", 18, ["15d6"], "half"]],
  // Damage that comes on later turns is not part of this roll.
  ["5.2.1", "Purple Worm", "Swallow", ["save", 19, [], "none"]],
  // Another creature's roll in a trigger is not this creature's.
  ["5.2.1", "Knight", "Parry", ["none", null, [], null]],
  ["5.2.1", "Lich", "Deathly Teleport", ["damage", null, ["2d10"], null]],
  // The DM's pick between two actions keeps every box.
  ["5.2.1", "Tarrasque", "Onslaught", ["open", null, [], null]],
  ["5.2.1", "Badger", "Bite", ["attack", 2, [1], null]],
  // A "plus" after "or … with two hands" still belongs to the hit.
  ["5.1", "Erinyes", "Longsword", ["attack", 8, ["1d8+4", "3d8"], null]],
  ["5.1", "Azer", "Warhammer", ["attack", 5, ["1d8+3", "1d6"], null]],
  ["5.1", "Salamander", "Spear", ["attack", 7, ["2d6+4", "1d6"], null]],
  ["5.2.1", "Mimic", "Bite", ["attack", 5, ["1d8+3", "1d8"], null]],
  ["5.2.1", "Swarm of Venomous Snakes", "Bites", ["attack", 6, ["1d8+4", "3d6"], null]],
  ["5.1", "Djinni", "Scimitar", ["attack", 9, ["2d6+5", "1d6"], null]],
  // An amount that needs Advantage is not part of every hit.
  ["5.2.1", "Goblin Warrior", "Scimitar", ["attack", 4, ["1d6+2"], null]],
  ["5.2.1", "Goblin Warrior", "Shortbow", ["attack", 4, ["1d6+2"], null]],
  ["5.2.1", "Goblin Boss", "Scimitar", ["attack", 4, ["1d6+2"], null]],
  ["5.2.1", "Goblin Boss", "Shortbow", ["attack", 4, ["1d6+2"], null]],
  // An alternative with nothing after it adds nothing.
  ["5.1", "Druid", "Quarterstaff", ["attack", 2, ["1d6"], null]]
]) assert.deepEqual(read(ask(version, monster, action)), expected, monster + " · " + action);

assert.equal(ask("5.1", "Djinni", "Scimitar").damage[1].damage_type, "lightning or thunder");
// Every swarm that prints a smaller amount at half Hit Points has it read; a bloodied target is not a bloodied swarm.
for (const [version, monsters] of Object.entries(packs)) for (const monster of monsters) for (const rule of rulesOf(monster)) {
  assert.equal(monsterAssist.needs(rule).damage.some(part => part.bloodied), /if the swarm (?:is Bloodied|has half)/.test(rule.text), version + " " + monster.name + " · " + rule.name);
}

// Text from the Custom enemy form, and hand-entered text that says too little.
assert.deepEqual(read(monsterAssist.needs({id:"pack:a", name:"Club", text:"+4 to hit. Hit: 2d6+3 bludgeoning damage."})), ["attack", 4, ["2d6+3"], null]);
assert.equal(monsterAssist.needs({id:"manual:a", name:"Copper thread", text:"Hurls a copper thread across the room."}).kind, "open");
// Imported mechanics win over the text.
assert.deepEqual(read(monsterAssist.needs({id:"pack:a", name:"Needle", text:"A needle.", mechanics:{attack_bonus:4, damage:[{dice:"1d6 + 2", average:5}]}})),
  ["attack", 4, ["1d6 + 2"], null]);

// Over both packs: a printed attack or save is always read as one, and a "nothing to roll" ability
// never prints an attack, a save DC to beat or damage dice.
const counts = {};
for (const [version, monsters] of Object.entries(packs)) for (const monster of monsters) {
  const rules = rulesOf(monster);
  for (const rule of rules.filter(rule => !rule.strikes.length)) {
    const asks = monsterAssist.needs(rule, rules), where = version + " " + monster.name + " · " + rule.name;
    counts[asks.kind] = (counts[asks.kind] || 0) + 1;
    if (/^(?:Melee|Ranged|Melee or Ranged) (?:Weapon Attack|Spell Attack|Attack Roll):/.test(rule.text)) {
      assert.equal(asks.kind, "attack", where);
      assert.ok(Number.isInteger(asks.bonus), where);
      if (/Hit: \d+ (?:\(\d+d|[A-Za-z]+ damage)/.test(rule.text)) assert.ok(asks.damage.length, where);
    }
    if (/^(?:Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) Saving Throw: DC/.test(rule.text)) assert.equal(asks.kind, "save", where);
    if (asks.kind === "none") assert.doesNotMatch(rule.text.split(/\.\s+/).filter(sentence => !/\bat the (?:start|end) of/i.test(sentence)).join(". "), /\(\d+d\d+[^)]*\) [A-Za-z]+ damage|to hit|Attack Roll:|(?:must|Saving Throw:)[^.]*DC \d+/, where);
  }
}
console.log("Monster abilities read over " + Object.values(counts).reduce((sum, count) => sum + count, 0) + " actions · " + JSON.stringify(counts));

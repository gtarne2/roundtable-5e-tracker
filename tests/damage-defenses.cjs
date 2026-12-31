// R75: imported monster damage defenses applied by damage type. Standalone: node tests/damage-defenses.cjs
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "launcher", "dm-monster-assist.js"), "utf8");
const {defense} = vm.runInNewContext(source + "\nmonsterAssist;");

const werewolf = {resistances: null, immunities: "bludgeoning, piercing, and slashing from nonmagical attacks not made with silvered weapons"};
assert.equal(defense(werewolf, "slashing").apply(13), 0, "nonmagical slashing is immune");
assert.equal(defense(werewolf, "slashing", {magical: true}).apply(13), 13, "a magical or silvered weapon gets through");
assert.equal(defense(werewolf, "slashing").qualified, true);
assert.equal(defense(werewolf, "fire").apply(13), 13);

const wight = {resistances: "necrotic; bludgeoning, piercing, and slashing from nonmagical attacks that aren’t silvered", immunities: "poison"};
assert.equal(defense(wight, "necrotic", {magical: true}).apply(15), 7, "a plain clause beside a qualified one still applies");
assert.equal(defense(wight, "piercing").apply(15), 7);
assert.equal(defense(wight, "poison").apply(15), 0);
assert.equal(defense(wight, "poison").note, "immune to poison");
assert.equal(defense(wight, "radiant").note, "");

const mummy = {vulnerabilities: "fire", resistances: "fire"};
assert.equal(defense(mummy, "fire").apply(15), 14, "resistance then vulnerability");
assert.equal(defense({vulnerabilities: "Fire"}, "fire").apply(9), 18, "case does not matter (2024 packs)");
assert.equal(defense(null, "fire").apply(9), 9);
assert.equal(defense(wight, "").apply(9), 9, "no damage type, no change");
console.log("damage-defenses: ok");

// R175: conditions and Magic Resistance on a creature's saving throw. R179: the highest
// concentration DC in the 2024 rules.
{
  const {saveRules, rollSave, concentrationSave} = vm.runInNewContext(source + "\nmonsterAssist;");
  const mage = {traits: [{name: "Magic Resistance"}]};
  assert.equal(saveRules({conditions: ["Prone", "Paralyzed"], ability: "dexterity"}).fail, "Paralyzed");
  assert.equal(saveRules({conditions: ["Stunned"], ability: "strength"}).fail, "Stunned");
  assert.equal(saveRules({conditions: ["Unconscious"], ability: "wisdom"}).fail, "", "only Strength and Dexterity fail outright");
  assert.equal(saveRules({conditions: ["Restrained"], ability: "dexterity"}).edge, -1);
  assert.equal(saveRules({conditions: ["Restrained"], ability: "strength"}).edge, 0);
  assert.equal(saveRules({stats: mage, ability: "wisdom", spell: true}).edge, 1);
  assert.equal(saveRules({stats: mage, ability: "wisdom"}).edge, 0, "a breath weapon isn't a spell");
  assert.equal(saveRules({stats: mage, conditions: ["Restrained"], ability: "dexterity", spell: true}).edge, 0, "they cancel");
  const low = rollSave({edge: -1, why: "Restrained"}), high = rollSave({edge: 1, why: "Magic Resistance"});
  assert.equal(low.d20, Math.min(...low.pair));
  assert.equal(high.d20, Math.max(...high.pair));
  assert.equal(defense(null, "fire", {petrified: true}).apply(9), 4);
  assert.equal(defense({resistances: "fire"}, "fire", {petrified: true}).apply(9), 4, "resistance counts once");
  assert.equal(defense({immunities: "poison"}, "poison", {petrified: true}).apply(9), 0);
  assert.equal(concentrationSave(5, "2024").dc, 10);
  assert.equal(concentrationSave(80, "2024").text, "30");
  assert.equal(concentrationSave(80, "2014").text, "40");
  assert.equal(concentrationSave(80).text, "30 (2024 rules) or 40 (2014)");
}
console.log("saving throws: ok");

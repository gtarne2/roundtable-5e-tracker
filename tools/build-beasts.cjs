#!/usr/bin/env node
// R217: the beasts a player can turn into, taken from the bundled SRD monster packs. The sheet
// carries this short list for Wild Shape and Polymorph, not the two whole packs.
//
//   node tools/build-beasts.cjs          rewrite content/rules/beasts.json
//   node tools/build-beasts.cjs --check  fail if a pack changed without a rebuild
"use strict";
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const out = path.join(root, "content", "rules", "beasts.json");
const PACKS = {"2014": "srd-5.1-monsters.json", "2024": "srd-5.2.1-monsters.json"};
const COUNTS = {two: 2, three: 3, four: 4, five: 5};
const ABILITIES = ["Strength", "Dexterity", "Constitution", "Intelligence", "Wisdom", "Charisma"];

// "The bear makes two attacks" or "makes one Bite attack and one Claw attack".
function attacksPerAction(actions) {
  const text = actions.find(action => action.name.startsWith("Multiattack"))?.text;
  if (!text) return 1;
  const listed = [...text.matchAll(/\b(one|two|three|four|five)\b(?= [\w ]*?attacks?\b)/gi)].map(match => match[1].toLowerCase());
  const first = COUNTS[listed[0]];
  return first || Math.max(1, listed.filter(word => word === "one").length);
}

function action({name, text}) {
  const attack = /(?:Attack:|Attack Roll:) ([+-]\d+)/.exec(text);
  const hit = /Hit: \d+ \(([^)]+)\) (\w+) damage/i.exec(text) || /Hit: (\d+) (\w+) damage/i.exec(text);
  const reach = /(?:reach|range) \d+(?:\/\d+)? ?ft\.?/i.exec(text);
  return {name, text, ...(attack ? {attack: attack[1]} : {}), ...(attack && hit ? {damage: hit[1].replace(/ /g, "") + " " + hit[2].toLowerCase()} : {}), ...(attack && reach ? {reach: reach[0].replace(/^reach /, "")} : {})};
}

function beasts(file) {
  const pack = JSON.parse(fs.readFileSync(path.join(root, "content", "monster-packs", file), "utf8"));
  return pack.monsters.filter(({name, stats}) => /^beast\b/i.test(stats.creature_type) && !/^swarm/i.test(name)).map(({name, stats}) => ({
    name, size: stats.size, cr: stats.challenge, hp: stats.hp, ac: stats.defenses.ac, speed: stats.speed, senses: stats.senses,
    abilities: ABILITIES.map(ability => stats.abilities[ability]),
    saves: ABILITIES.map(ability => stats.saves?.[ability] ?? null),
    traits: stats.traits.map(({name, text}) => ({name, text})),
    attacks: attacksPerAction(stats.actions),
    actions: [...stats.actions, ...stats.bonus_actions, ...stats.reactions].filter(entry => !entry.name.startsWith("Multiattack")).map(action),
  })).sort((a, b) => a.name.localeCompare(b.name, "en"));
}

const built = JSON.stringify(Object.fromEntries(Object.entries(PACKS).map(([edition, file]) => [edition, beasts(file)]))) + "\n";
if (process.argv.includes("--check")) {
  if (!fs.existsSync(out) || fs.readFileSync(out, "utf8").replace(/\r\n/g, "\n") !== built) {
    console.error("content/rules/beasts.json is out of date. Run node tools/build-beasts.cjs.");
    process.exit(1);
  }
} else {
  fs.writeFileSync(out, built);
  console.log("wrote content/rules/beasts.json");
}

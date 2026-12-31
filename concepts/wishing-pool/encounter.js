"use strict";

const attributes = ["Strength", "Dexterity", "Constitution", "Intelligence", "Wisdom", "Charisma"];
const levels = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX"];
const crests = ["compass", "tower", "ogre", "shield", "crown", "leaf", "eye", "sun", "moon", "fire", "wind", "fang", "skull", "lotus"];
const creatureMarks = {
  Aberration: "eye", Celestial: "sun", Construct: "tower", Monstrosity: "fang",
  Elemental: "fire", Humanoid: "shield", Fiend: "ogre", Beast: "fang", Dragon: "fire",
  Fey: "moon", Giant: "ogre", Plant: "leaf", Undead: "skull", Ooze: "lotus",
};
const library = new Map();
const modifier = score => Math.floor((score - 10) / 2);
const signed = value => value >= 0 ? "+" + value : String(value);
const roll = sides => 1 + Math.floor(Math.random() * sides);

function monster(template, score, name = template) {
  const stats = library.get(template);
  return {
    template, name, score, hp: stats.hp, max: stats.hp,
    mark: creatureMarks[stats.creature_type], color: "Vermilion",
    role: stats.creature_type + " · CR " + stats.challenge,
  };
}

function player(name, score, role, mark, color, hp, ac, scores, saves, abilities, slots = []) {
  return {
    name, score, role, mark, color, hp, max: hp, ac, scores, saves, abilities,
    slots: slots.map(capacity => ({capacity, left: capacity})),
  };
}

function sample(large = false) {
  const ysolde = player("Ysolde Vane", 19, "Wizard 6", "compass", "Azure", 38, 15,
    [8, 14, 14, 18, 12, 10], [-1, 2, 2, 7, 4, 0], [
      {name: "Fire Bolt", mark: "fire", meta: "Cantrip · Action", text: "Ranged spell attack, 120 ft. 2d10 fire.", attack: 7, dice: [2, 10]},
      {name: "Shield", mark: "shield", meta: "Reaction · 1st level", text: "Gain +5 AC until your next turn starts, including against the triggering attack. Blocks Magic Missile.", level: 1},
      {name: "Misty Step", mark: "wind", meta: "Bonus action · 2nd level", text: "Teleport up to 30 ft. to an unoccupied space you can see.", level: 2},
      {name: "Fireball", mark: "sun", meta: "Action · 3rd level", text: "150 ft. range, 20 ft. radius. DC 15 Dexterity save for half of 8d6 fire damage.", level: 3, dice: [8, 6], half: true},
      {name: "Arcane Recovery", mark: "moon", meta: "Once per day", text: "After a short rest, restore up to three levels of expended spell slots.", recovery: true},
    ], [4, 3, 3]);
  ysolde.hp = 31;
  ysolde.concentrating = true;
  ysolde.slots.forEach((slot, i) => slot.left = [3, 2, 1][i]);

  const rows = [
    {...monster("Animated Armor", 20, "Tower"), color: "Violet"},
    ysolde,
    {...monster("Ogre", 17, "Ogre Brute"), short: "Ogre"},
    player("Brannoc", 15, "Paladin 6", "shield", "Amber", 52, 18,
      [18, 10, 16, 8, 12, 16], [7, 3, 6, 2, 7, 9], [
        {name: "Longsword", mark: "star", meta: "Action", text: "Two attacks. Reach 5 ft., 1d8 + 4 slashing on each hit.", attack: 7, dice: [1, 8, 4]},
        {name: "Divine Smite", mark: "sun", meta: "On hit · 1st level", text: "Add 2d8 radiant damage on a melee weapon hit. Add a further 1d8 against fiends and undead.", level: 1, dice: [2, 8]},
        {name: "Aid", mark: "shield", meta: "Action · 2nd level", text: "Up to three creatures within 30 ft. gain 5 current and maximum HP for 8 hours.", level: 2},
      ], [4, 2]),
    {...monster("Bandit Captain", 14, "Bandit Boss"), short: "Boss", mark: "crown", color: "Rose"},
    player("Pip", 12, "Rogue 6", "leaf", "Jade", 39, 16,
      [10, 18, 14, 12, 12, 10], [0, 7, 2, 4, 1, 0], [
        {name: "Shortbow", mark: "leaf", meta: "Action", text: "Range 80/320 ft. 1d6 + 4 piercing on a hit.", attack: 7, dice: [1, 6, 4]},
        {name: "Sneak Attack", mark: "eye", meta: "Once per turn", text: "Add 3d6 damage on a qualifying finesse or ranged weapon hit.", dice: [3, 6]},
        {name: "Cunning Action", mark: "wind", meta: "Bonus action", text: "Dash, Disengage or Hide."},
        {name: "Uncanny Dodge", mark: "moon", meta: "Reaction", text: "Halve the damage from an attack by a creature you can see."},
      ]),
    {...monster("Goblin", 10, "Skulker"), mark: "eye", color: "Peach"},
    player("Maren", 8, "Cleric 6", "sun", "Sunlight", 44, 17,
      [12, 14, 14, 10, 18, 10], [1, 2, 2, 0, 7, 3], [
        {name: "Sacred Flame", mark: "fire", meta: "Cantrip · Action", text: "60 ft. DC 15 Dexterity save or take 2d8 radiant damage.", dice: [2, 8]},
        {name: "Healing Word", mark: "lotus", meta: "Bonus action · 1st level", text: "Restore 1d4 + 4 HP to a creature you can see within 60 ft.", level: 1, dice: [1, 4, 4], heal: true},
        {name: "Spiritual Weapon", mark: "sun", meta: "Bonus action · 2nd level", text: "Create a spectral weapon within 60 ft. and make a melee spell attack.", level: 2, attack: 7, dice: [1, 8, 4]},
        {name: "Dispel Magic", mark: "moon", meta: "Action · 3rd level", text: "End spells of level 3 or lower on a target within 120 ft. Check Wisdom against DC 10 + spell level for each higher spell.", level: 3},
      ], [4, 3, 3]),
  ];
  if (large) {
    const extras = ["Goblin", "Wolf", "Skeleton", "Scout", "Ogre", "Imp", "Wight", "Druid"];
    for (let i = 0; i < 16; i++) {
      const template = extras[i % extras.length];
      const copy = monster(template, 16 - i, template + " " + (i < 8 ? 1 : 2));
      copy.color = Object.keys(colors)[i % 8];
      rows.push(copy);
    }
  }
  rows.forEach((row, index) => row.id = index + 1);
  rows.sort(byInitiative);
  return {rows, round: 3, acting: 2, target: 3, nextId: rows.length + 1};
}

function byInitiative(a, b) {
  return b.score - a.score || a.id - b.id;
}

function actionsFor(row) {
  if (!row.template) return row.abilities;
  const stats = library.get(row.template);
  const entries = [];
  for (const [key, meta, mark] of [
    ["actions", "Action", "star"], ["bonus_actions", "Bonus action", "wind"],
    ["reactions", "Reaction", "shield"], ["legendary_actions", "Legendary", "crown"],
    ["traits", "Trait", "leaf"],
  ]) {
    for (const action of stats[key]) {
      entries.push({name: action.name, text: action.text, meta, mark});
    }
  }
  return entries;
}

function checksFor(row) {
  const stats = library.get(row.template);
  return attributes.map((name, i) => {
    const score = stats ? stats.abilities[name] : row.scores[i];
    const check = modifier(score);
    return {name, score, check, save: stats ? stats.saves[name] ?? check : row.saves[i]};
  });
}

function armor(row) {
  const defenses = library.get(row.template)?.defenses;
  if (!defenses) return row.ac;
  return defenses.ac ?? defenses.conditional_ac.map(option => option.ac).join("/");
}

function chooseActor(fight, id) {
  const previous = fight.acting;
  fight.acting = id;
  if (fight.target === id || !fight.rows.some(row => row.id === fight.target)) {
    const other = fight.rows.find(row => row.id !== id && row.id === previous)
      || fight.rows.find(row => row.id !== id);
    fight.target = other?.id ?? null;
  }
}

function advance(fight) {
  const index = fight.rows.findIndex(row => row.id === fight.acting);
  const next = (index + 1) % fight.rows.length;
  if (!next) fight.round++;
  chooseActor(fight, fight.rows[next].id);
}

// Only the controller owns these fields. Temporary HP never stacks or heals.
const conditions5e = ["Blinded","Charmed","Deafened","Frightened","Grappled",
  "Incapacitated","Invisible","Paralyzed","Petrified","Poisoned","Prone",
  "Restrained","Stunned","Unconscious"];
function adjustHealth(row, delta) {
  const absorbed = Math.min(row.temp || 0, Math.max(0, -delta));
  row.temp = (row.temp || 0) - absorbed;
  row.hp = Math.max(0, Math.min(row.max, row.hp + delta + absorbed));
  if (row.hp) row.passes = row.failures = 0;
  return absorbed;
}

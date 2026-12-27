// What the table says and the hits it should give: node tests/table-talk.cjs
const assert = require('assert'), talk = require('../launcher/table-talk.js');
const foes = ['Goblin 1', 'Goblin 2', 'Goblin 3', 'Bugbear'], party = ['Eggwig', 'Kharax', 'Brynngar'];
const kobolds = ['Kobold 1', 'Kobold 2'];
const rows = names => names.map(name => ({ name }));
const hits = (actor, text) => {
  const enemyTurn = !party.includes(actor);
  return talk.read(text, rows(enemyTurn ? party : foes), enemyTurn ? foes : party, { settled: true, actor, enemyTurn })
    .map(h => h.parts.map(p => [p.amount, p.type].filter(Boolean).join(' ')).join(' + ') + ' > ' + h.targets.map(t => t.name).join(h.targets.all ? ' & ' : ' / ')).join(', ');
};
for (const [actor, text, want] of [
  ['Eggwig', "I'm attacking the guy in front of me, Goblin 2. Does a 17 hit? Hit. Okay, 8 damage.", '8 > Goblin 2'],
  ['Eggwig', 'I hit goblin 2. 18? Hits. 8 slashing and 4 fire.', '8 slashing + 4 fire > Goblin 2'],
  ['Eggwig', 'I shoot the bugbear. 13? Hits. 9 piercing. Oh wait, plus 2, so 11.', '11 piercing > Bugbear'],
  ['Eggwig', 'I attack Goblin 1. 11. That misses. That would have been 8 damage.', ''],
  ['Eggwig', 'Eggwig is gonna hit Brengar. Um, eight damage.', '8 > Brynngar'],
  ['Eggwig', 'I hit Goblin 1 and Goblin 3 for 6 damage.', '6 > Goblin 1 & Goblin 3'],
  ['Eggwig', 'I shoot the bugbear. 21 to hit. Hints. 6 piercing plus 14 sneak attack.', '6 piercing + 14 > Bugbear'],
  ['Eggwig', 'I shoot the bugbear. 21? Hits. 6 piercing plus 14 sneak attack, so 20 total.', '20 piercing > Bugbear'],
  ['Eggwig', 'I take a shot at Goblin 3. 19 to hit. Hits. Can force damage.', '10 force > Goblin 3'],
  ['Eggwig', 'I stab the goblin. 15? Hits. 7 damage.', '7 > Goblin 1 / Goblin 2 / Goblin 3'],
  ['Goblin 2', 'Goblin 2 is going to hit Carax and Eggwig for 10 damage. It hits, ten damage.', '10 > Eggwig & Kharax'],
  ['Goblin 2', 'Goblin 2 swings at Eggwig. Does a 15 hit? Yes. You take 5 slashing damage. I have 13 hit points left.', '5 slashing > Eggwig'],
  ['Goblin 2', 'Goblin 2 is gonna hit Eggwig, does a fifteen damage? Yes. 12 damage.', '12 > Eggwig'],
  ['Goblin 2', 'Goblin 2 targets Kharax. Does a ten hit? No.', ''],
  ['Eggwig', 'I hit the bugbear for 8 plus 7 damage.', '15 > Bugbear'],
  ['Eggwig', 'I shoot the bugbear. 12 plus 5 to hit. Hits. 8, plus 7 slashing damage.', '15 slashing > Bugbear'],
  ['Eggwig', 'I shoot the bugbear. 12 + 5? Hits. 8 plus 7 plus 3.', '18 > Bugbear'],
  ['Eggwig', 'I hit the bugbear with 2d6 plus 3. So 11 damage.', '11 > Bugbear'],
  ['Eggwig', 'I shoot the bugbear. 21? Hits. 6 plus 14 sneak attack.', '20 > Bugbear'],
  ['Eggwig', 'I attack Goblin 1. Hits. 8 damage. Then I heal Kharax for 9. Wait, 11.', '8 > Goblin 1'],
  ['Eggwig', 'Every ally in range gets 8 temp HP.', ''],
]) assert.strictEqual(hits(actor, text), want, text);

// Healing and temporary HP, for the one named, the speaker, or everyone.
const mended = (actor, text) => {
  const enemyTurn = !party.includes(actor);
  return talk.mends(text, { creatures: rows([...party, ...foes]), side: enemyTurn ? foes : party, actor, settled: true })
    .map(m => m.amount + (m.temp ? ' temp' : '') + ' > ' + (m.targets.map(t => t.name).join(m.targets.all ? ' & ' : ' / ') || '?') + (m.range ? ' in range' : '')).join(', ');
};
for (const [actor, text, want] of [
  ['Kharax', 'I heal Eggwig for 9.', '9 > Eggwig'],
  ['Kharax', 'I cast cure wounds on Brengar. That is 4 plus 3 healing.', '7 > Brynngar'],
  ['Kharax', 'Healing word on Eggwig. 7. Oh wait, 8.', '8 > Eggwig'],
  ['Kharax', 'Healing word on Eggwig at level 2. You regain 9 hit points. Nice, 9 healing.', '9 > Eggwig'],
  ['Eggwig', 'I drink a potion. I heal 7.', '7 > Eggwig'],
  ['Eggwig', 'I drink a healing potion and get 7 hit points back.', '7 > Eggwig'],
  ['Kharax', "That's 9 healing.", '9 > ?'],
  ['Kharax', "That's 9 healing. To Eggwig.", '9 > Eggwig'],
  ['Kharax', 'I heal Eggwig for 9 and that is it. Then I heal Brynngar for 5.', '9 > Eggwig, 5 > Brynngar'],
  ['Eggwig', "I'm gonna activate my protector. Everyone in range gets 8 temp HP.", '8 temp > Eggwig & Kharax & Brynngar in range'],
  ['Eggwig', 'I activate my cannon. So every ally within 10 feet gets, uh, 8 temporary hit points.', '8 temp > Eggwig & Kharax & Brynngar in range'],
  ['Eggwig', 'Kharax gets 10 temp. HP.', '10 temp > Kharax'],
  ['Eggwig', 'Kharax and Brynngar get 5 plus 4 temp HP.', '9 temp > Kharax & Brynngar'],
  ['Goblin 2', 'Goblin 2 heals the bugbear for 6.', '6 > Bugbear'],
  ['Eggwig', "I'm gonna activate my protector. Every ally in range gets 8 tempy.", '8 temp > Eggwig & Kharax & Brynngar in range'],
  ['Eggwig', "I'm gonna activate my protector. Every ally in range gets a temp.", '8 temp > Eggwig & Kharax & Brynngar in range'],
  ['Eggwig', "I'm gonna activate my protector. Every ally in range gets 8 depths of V.", '8 temp > Eggwig & Kharax & Brynngar in range'],
  ['Eggwig', 'Everyone in range gets 8 temp 30.', '8 temp > Eggwig & Kharax & Brynngar in range'],
  ['Eggwig', 'Carax gets nine tamps of you.', '9 temp > Kharax'],
  ['Eggwig', 'She has a temper. I tempt the guard and get a 12.', ''],
  ['Eggwig', 'I have 13 hit points left. Does anyone need healing? I still have 4 temp HP.', ''],
  ['Eggwig', "I'm at 20 HP. I attack Goblin 1. Hits. 8 damage.", ''],
  ['Eggwig', 'I could heal you for 9. If I use a potion I get 7.', ''],
]) assert.strictEqual(mended(actor, text), want, text);

for (const [heard, names, want] of [['hitting cobbled too with my axe', kobolds, 'Kobold 2'], ['step over to cobble one', kobolds, 'Kobold 1'], ['hopkoplin one shoots', ['Hobgoblin 1', 'Goblin 1'], 'Hobgoblin 1'], ['a couple of them', ['Goblin 1', 'Kobold 1'], '']])
  assert.strictEqual(talk.mentioned(talk.words(heard), rows(names)).map(k => k.name).join(), want, heard);

// Spells and abilities, by half-remembered names too.
const sheets = { Eggwig: ['Spellbound Daggers', 'Web', 'Mage Armor', 'Fire Bolt', 'Misty Step', 'Second Wind'], Kharax: ['Rage', 'Reckless Attack', 'Divine Smite'], 'Goblin 2': ['Nimble Escape', 'Scimitar'] };
const srd = ['Hold Person', 'Healing Word', 'Fireball', 'Shield', 'Web', 'Shatter', 'Light', 'Bless', 'Bane', 'Dash', 'Guidance', 'Dodge'];
const used = (actor, text) => talk.abilities(text, { own: sheets[actor] || [], rules: srd, creatures: rows([...foes, ...party]), actor })
  .map(a => `${a.by}: ${a.name}${a.sure ? '' : '?'}${a.targets.length ? ' > ' + a.targets.map(t => t.name).join(' & ') : ''}`).join(', ');
for (const [actor, text, want] of [
  ['Eggwig', "Eggwig is going to use spellbind daggers, or whatever it's called.", 'Eggwig: Spellbound Daggers'],
  ['Eggwig', 'Eggwig casts web centered on goblin 2.', 'Eggwig: Web > Goblin 2'],
  ['Eggwig', "I'll use my bonus action to cast, uh, misty step.", 'Eggwig: Misty Step'],
  ['Eggwig', "Okay, I'm gonna cast healing words on Carax.", 'Eggwig: Healing Word > Kharax'],
  ['Eggwig', 'I cast fire ball at Goblin 1 and Goblin 3.', 'Eggwig: Fireball > Goblin 1 & Goblin 3'],
  ['Goblin 2', 'Kharax casts shield.', 'Kharax: Shield'],
  ['Goblin 2', 'The goblin uses nimble escape and hides.', 'Goblin 2: Nimble Escape'],
  ['Kharax', "I'm using divine smites on the bugbear.", 'Kharax: Divine Smite > Bugbear'],
  ['Kharax', "I'm going to use Thunder Leap on Goblin 1.", 'Kharax: Thunder Leap? > Goblin 1'],
  ['Eggwig', 'Can I cast web here? Should I use misty step?', ''],
  ['Eggwig', "I don't want to use web. I could use mage armor.", ''],
  ['Eggwig', 'I use my action to attack Goblin 2. Then I use the door.', ''],
  ['Eggwig', 'Can you use your phone for that. We used it last week.', ''],
]) assert.strictEqual(used(actor, text), want, text);
console.log('ok');

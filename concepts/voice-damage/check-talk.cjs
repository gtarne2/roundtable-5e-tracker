// What the table says and the hits it should give: node check-talk.cjs
const assert = require('assert'), talk = require('./table-talk.js');
const foes = ['Goblin 1', 'Goblin 2', 'Goblin 3', 'Bugbear'], party = ['Eggwig', 'Kharax', 'Brynngar'];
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
  ['Eggwig', 'I stab the goblin. 15? Hits. 7 damage.', '7 > Goblin 1 / Goblin 2 / Goblin 3'],
  ['Goblin 2', 'Goblin 2 is going to hit Carax and Eggwig for 10 damage. It hits, ten damage.', '10 > Eggwig & Kharax'],
  ['Goblin 2', 'Goblin 2 swings at Eggwig. Does a 15 hit? Yes. You take 5 slashing damage. I have 13 hit points left.', '5 slashing > Eggwig'],
  ['Goblin 2', 'Goblin 2 targets Kharax. Does a ten hit? No.', ''],
]) assert.strictEqual(hits(actor, text), want, text);
console.log('ok');

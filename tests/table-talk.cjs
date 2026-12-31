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
  // Several hits in one breath.
  ['Eggwig', 'I hit Goblin 1 for 8 and Goblin 2 for 6.', '8 > Goblin 1, 6 > Goblin 2'],
  ['Eggwig', 'I swing at both. Hits. 8 on Goblin 1, 6 fire on Goblin 2.', '8 > Goblin 1, 6 fire > Goblin 2'],
  ['Eggwig', 'I attack the bugbear twice. 17 and 19. Both hit. 8 and 9 damage.', '8 > Bugbear, 9 > Bugbear'],
  ['Eggwig', 'I attacked the bugbear twice, seventeen and nineteen. Both hit eight and nine damage.', '8 > Bugbear, 9 > Bugbear'],
  ['Eggwig', 'I attack Goblin 2. 18? He takes fourteen.', '14 > Goblin 2'],
  ['Eggwig', 'I attack Goblin 3 and Goblin 1. 17 and 19. Both hit. 8 and 9 damage.', '8 > Goblin 3, 9 > Goblin 1'],
  ['Eggwig', 'I attack the bugbear twice. 17 and 14. First one hits, second one misses. 9 force damage.', '9 force > Bugbear'],
  ['Eggwig', 'Goblin 1 and Goblin 2 take 8 damage each.', '8 > Goblin 1 & Goblin 2'],
  ['Goblin 2', 'Goblin 1 hits Kharax for 5 and Goblin 2 hits Eggwig for 6.', '5 > Kharax, 6 > Eggwig'],
  ['Eggwig', 'I attack the bugbear. 18? Hits. 8 damage. The bugbear takes 8.', '8 > Bugbear'],
  ['Eggwig', 'I got a 17 on Goblin 1 and a 12 on Goblin 2.', ''],
  ['Eggwig', 'That was 8 points of damage to Goblin 2 and 5 to Goblin 3.', '8 > Goblin 2, 5 > Goblin 3'],
  ['Eggwig', 'I burn the bugbear for another 5.', '5 > Bugbear'],
  ['Goblin 2', 'The goblins both shoot Kharax. 15 and 18. One hits. 5 piercing.', '5 piercing > Kharax'],
  ['Eggwig', 'I attack Goblin 2. 18? Hits. 8 damage. Move to Goblin 3. 14? Hits. 7 damage.', '8 > Goblin 2, 7 > Goblin 3'],
  ['Eggwig', 'I attack Goblin 1. 18? Hits. 4, 3, and 2, so 9 damage.', '9 > Goblin 1'],
  ['Eggwig', 'I attack the bugbear. 25. Hits. 2d8 plus 3, 13 slashing, plus 2d6 fire, 8 fire.', '13 slashing + 8 fire > Bugbear'],
  // One number after a hit, however it is put.
  ...['He takes 14.', '14 to him.', 'I do 14.', 'I deal 14 to it.', "That's gonna be 14.", 'Fourteen altogether.'].map(end => ['Eggwig', 'I attack Goblin 1. 18? Hits. ' + end, '14 > Goblin 1']),
  ['Eggwig', 'I attack Goblin 1. 18? Hits. 8 damage. And an extra 3 from the poison.', '8 + 3 poison > Goblin 1'],
  // Halved, doubled, or nothing at all.
  ['Eggwig', "I hit the bugbear for 13. He's resistant, so half.", '6 > Bugbear'],
  ['Eggwig', "I attack the bugbear. 18? Hits. 13 fire damage. He's resistant, so half. So that's 6.", '6 fire > Bugbear'],
  ['Eggwig', "I attack the bugbear. 18? Hits. 8 slashing and 5 fire. He's resistant to fire.", '8 slashing + 2 fire > Bugbear'],
  ['Eggwig', 'I attack Goblin 1. Crit! 8 damage, double that.', '16 > Goblin 1'],
  ['Goblin 2', "Goblin 2 hits Kharax. You take 9. I'm raging, so I take half.", '4 > Kharax'],
  ['Eggwig', "I attack the bugbear. 18? Hits. 8 slashing and 5 fire. He's immune to fire.", '8 slashing > Bugbear'],
  ['Eggwig', "I attack the bugbear. 18? Hits. 8 fire. He's immune.", ''],
  ['Goblin 2', 'Goblin 2 attacks Eggwig. 18? Hits. 8 damage. I cast shield, so that misses.', ''],
  ['Eggwig', "I attack the bugbear. 18? Hits. 8 damage. He's not resistant. He has half cover.", '8 > Bugbear'],
  // The way people really talk: numbers and targets taken back, in one breath or several.
  ['Eggwig', 'I attack Goblin 2. Does a 17 hit? Yep, that hits. 8 damage. Wait, no, 9.', '9 > Goblin 2'],
  ['Eggwig', "I hit the bugbear. 19 to hit. Yeah. Okay so that's, uh, 7, no, 11 slashing damage.", '11 slashing > Bugbear'],
  ['Goblin 2', 'Goblin 2 swings at Eggwig. Does a 15 hit? Yeah. You take six no sorry seven damage.', '7 > Eggwig'],
  ['Eggwig', "I attack Goblin 3. 18. Hits. 12 damage. No, wait, that's the wrong die. 6.", '6 > Goblin 3'],
  ['Kharax', 'I attack Goblin 3. Actually, no. Goblin 1. Okay, roll it. 16. Hits. 12 damage.', '12 > Goblin 1'],
  ['Kharax', "I attack Goblin 1 or no Goblin 3. That's a 17. That'll hit. 10 slashing.", '10 slashing > Goblin 3'],
  ['Eggwig', 'I shoot Goblin 1. Um, actually, no, the bugbear. 18 hits, 12 damage.', '12 > Bugbear'],
  ['Eggwig', 'I attack Goblin 2. 16. Hits. 8 damage. Wait, no, Goblin 3.', '8 > Goblin 3'],
  // The DM changes their mind about the hit.
  ['Eggwig', 'I attack Goblin 2. Does a 13 hit? No. Oh wait, yes, it does. His armor class is 13. Sweet. 8 damage.', '8 > Goblin 2'],
  ['Kharax', "I attack Goblin 3. Does a 15 hit? Yes. Oh, hold on, he's got a shield. No, it doesn't. I had 11 damage too.", ''],
  ['Kharax', "I attack Goblin 2. 16. That hits how much? 9. 9 damage, okay.", '9 > Goblin 2'],
  // Stutters, chatter, and words that ran together.
  ['Eggwig', 'I, uh, I atta- I attack Goblin 2. Does a, does a 17 hit? Yeah. Okay, ei- eight sla- slashing damage.', '8 slashing > Goblin 2'],
  ['Kharax', 'I swing at Goblin 1. Does a 19 hit? Hits. Oh, nice one! 15 damage.', '15 > Goblin 1'],
  ['Eggwig', 'Does a 16-hit Goblin 2? Yes. Cool 9.', '9 > Goblin 2'],
  ['Eggwig', "I've attacked the bugbear. Natural 20 damage eighteen eighteen damage.", '18 > Bugbear'],
  ['Kharax', 'I attack Goblin 218 hits 13 damage.', '13 > Goblin 2'],
  ['Bugbear', "The bugbear smashes Brynngar. That's a 22 bludgeoning damage.", ''],
  ['Eggwig', 'I attack Goblin 1. 17 hits well damage.', '12 > Goblin 1'],
  ['Eggwig', 'I attack Goblin 1. 17. Hits. He damaged. No, 7.', '7 > Goblin 1'],
  ['Eggwig', "I attack Goblin 1. 17. Hits. What's the damage? Let's see on six.", '6 > Goblin 1'],
  ['Eggwig', 'I attack Goblin 1. Hits. And damage? 8.', '8 > Goblin 1'],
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
  ['Kharax', "I'm gonna heal Eggwig. Eight, wait, no, nine.", '9 > Eggwig'],
  ['Kharax', "I'm gonna heal Eggwig eight weight no nine okay", '9 > Eggwig'],
  ['Kharax', 'I cast healing word on Eggwig. Actually, no, on Brynngar. 7 hit points.', '7 > Brynngar'],
  ['Kharax', 'I use healing word on ego. Um, 5 plus, no wait, 6 total.', '6 > ?'],
  ['Eggwig', 'Everybody gets uh a temporary hit point.', '8 temp > Eggwig & Kharax & Brynngar'],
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

// The end of a turn, unless there is more to come.
for (const [actor, text, want] of [
  ['Eggwig', "8 damage. Okay, I'm done.", 1],
  ['Eggwig', "And that's my turn.", 1],
  ['Eggwig', "That's it for me.", 1],
  ['Eggwig', "I'll end my turn there.", 1],
  ['Eggwig', 'I move back behind the pillar and end my turn.', 1],
  ['Eggwig', 'Anything else? Nope.', 1],
  ['Eggwig', 'Is that your turn? Yeah.', 1],
  ['Eggwig', "You good? Are you done? Yep, that's it.", 1],
  ['Eggwig', "Alright, Kharax, you're up.", 1],
  ['Eggwig', "Okay, it's Goblin 2's turn.", 1],
  ['Eggwig', 'Next up.', 1],
  ['Goblin 2', "That's his turn.", 1],
  ['Goblin 2', 'The goblin is done.', 1],
  ['Goblin 2', "Carax, it's your turn.", 1],
  ['Eggwig', "I'm done. Wait, I still have my bonus action.", 0],
  ['Eggwig', "I'm done. Wait, one more thing. I drink a potion. Now I'm done.", 2],
  ['Eggwig', "I'm not done yet. Are you done?", 0],
  ['Eggwig', "I'm done with him. That's it, right in the face.", 0],
  ['Eggwig', "At the end of my turn I save again. On my next turn I'll run.", 0],
  ['Eggwig', "Eggwig, you're up.", 0],
  ['Eggwig', "Is it my turn? Yes. After that it's Kharax's turn.", 0],
  ['Eggwig', 'Are you done with that pizza? Yeah, take it.', 0],
  ['Eggwig', "Until the end of my turn. He's done for.", 0],
]) assert.strictEqual(talk.ends(text, { creatures: rows([...foes, ...party]), actor, settled: true }), want, text);

// Conditions that come and go.
const changed = (actor, text) => talk.conditions(text, { creatures: rows([...foes, ...party]), actor, settled: true })
  .map(c => (c.on ? '+' : '-') + c.names.join('/') + ' ' + (c.targets.map(t => t.name).join(' / ') || '?')).join(', ');
for (const [actor, text, want] of [
  ['Eggwig', 'Goblin 2 is prone.', '+Prone Goblin 2'],
  ['Eggwig', 'I attack Goblin 2. Hits. 8 damage. And he falls prone.', '+Prone Goblin 2'],
  ['Eggwig', 'Eggwig knocks the bugbear prone.', '+Prone Bugbear'],
  ['Eggwig', 'I shove Goblin 3. He gets knocked prone.', '+Prone Goblin 3'],
  ['Eggwig', 'I trip the bugbear. He fails, so I knock him prone.', '+Prone Bugbear'],
  ['Eggwig', 'So Goblin 1 and Goblin 3 are restrained.', '+Restrained Goblin 1, +Restrained Goblin 3'],
  ['Eggwig', 'The goblin is stunned.', '+Stunned Goblin 1 / Goblin 2 / Goblin 3'],
  ['Goblin 2', 'Goblin 2 bites Carax. Hits. 5 piercing. You are poisoned.', '+Poisoned Kharax'],
  ['Bugbear', 'Kharax is grappled.', '+Grappled Kharax'],
  ['Bugbear', 'The bugbear grabs Kharax. You fail, so you are grappled and restrained.', '+Grappled/Restrained Kharax'],
  ['Eggwig', 'I attack Goblin 2. hits 8 damage and he falls prone.', '+Prone Goblin 2'],
  ['Eggwig', 'I knocked the Bud Bear prone.', '+Prone Bugbear'],
  ['Eggwig', 'The Bud Bear is restrained.', '+Restrained Bugbear'],
  ['Bugbear', "Horax is grappled. I bite Kharax. You're poison.", '+Grappled ?, +Poisoned Kharax'],
  ['Kharax', 'I stand up and attack the bugbear.', '-Prone Kharax'],
  ['Kharax', "I'm no longer poisoned.", '-Poisoned Kharax'],
  ['Kharax', 'I break free of the web.', '-Grappled/Restrained Kharax'],
  ['Goblin 2', 'He stands up and runs.', '-Prone Goblin 2'],
  ['Goblin 2', 'Goblin 2 is prone. He gets back up.', '-Prone Goblin 2'],
  ['Goblin 2', "The bugbear isn't frightened anymore.", '-Frightened Bugbear'],
  ['Eggwig', 'Is he prone? Can I knock him prone? If he fails he is prone.', ''],
  ['Eggwig', 'Make a con save or be poisoned. Goblin 2 is immune to poisoned.', ''],
  ['Eggwig', "He never gets knocked prone. He doesn't fall prone.", ''],
  ['Eggwig', "I attack Goblin 2. Wait, he's not prone.", '-Prone Goblin 2'],
  ['Eggwig', 'I attack Goblin 2. Hits. You knock him over.', '+Prone Goblin 2'],
  ['Goblin 2', 'The goblin attacks Eggwig and knocks you prone.', '+Prone Eggwig'],
  ['Kharax', "I'm gonna use half my movement to stand up. Then I attack Goblin 1.", '-Prone Kharax'],
  ['Eggwig', '6 poison damage to Goblin 2. I stand by the door.', ''],
]) assert.strictEqual(changed(actor, text), want, text);

// Who failed and who saved against an area.
const caught = ['Goblin 1', 'Goblin 2', 'Goblin 3', 'Bugbear'];
const saved = (text, names = caught) => { const got = talk.saves(text, { creatures: rows(names), settled: true }); return names.map(name => ({ failed: 'F', succeeded: 'S' })[got.get(name)] || '-').join(''); };
for (const [text, want] of [
  ['Goblin 1 fails, Goblin 2 saves.', 'FS--'],
  ['Goblins 1 and 3 fail, Goblin 2 saves and the bugbear saves.', 'FSFS'],
  ['Goblin 1 fails. 2 saves. 3 fails.', 'FSF-'],
  ['Goblin 1 fails, 2 saves, 3 fails.', 'FSF-'],
  ['Goblins 1 and 3 fail the Bud Bear saves.', 'F-FS'],
  ['Goblin 1 fails, Goblin 2 says.', 'FS--'],
  ['1, 2 and 3 fail.', 'FFF-'],
  ['Goblin 1, Goblin 2 and Goblin 3 all fail. The bugbear makes it.', 'FFFS'],
  ['Goblin 2 makes the save. Everyone else fails.', 'FSFF'],
  ['Everyone fails except Goblin 3.', 'FFSF'],
  ['Everyone but the bugbear fails.', 'FFFS'],
  ['They all save.', 'SSSS'],
  ['Nobody saves.', 'FFFF'],
  ['Goblin 1 got a 3, fails. Goblin 2 rolled a 17, that saves.', 'FS--'],
  ["The bugbear? 12. That's a fail.", '---F'],
  ["Goblin 2 doesn't save. Goblin 3 takes half.", '-FS-'],
  ['That is a fail for Goblin 1 and a success for Goblin 2.', 'FS--'],
  ['Goblin 1 fails. Wait, no, Goblin 1 saves.', 'S---'],
  ['The goblins fail, the bugbear saves.', 'FFFS'],
  ['Everybody make a dex save, DC 15. Half on a save. Does Goblin 1 save?', '----'],
  ['Goblin 1 needs to make a saving throw. If Goblin 2 fails he takes 20.', '----'],
]) assert.strictEqual(saved(text), want, text);
assert.strictEqual(saved('Kharax saves, Eggwig fails.', ['Kharax', 'Eggwig']), 'SF');

// A name taught with one line, and what it is then heard in.
const line = (...n) => talk.spellings(`I attack ${n[0]} now. Does ${n[1]} get hit? ${n[2]} takes 10 damage. ${n[3]} is up next.`);
assert.deepStrictEqual(line('Corax', 'Karax', 'Heraxe', 'Corax'), ['corax', 'karax', 'heraxe', 'corax']);
assert.deepStrictEqual(line('Ill. Rin', 'Il Rin', 'Ill. Rin', 'Ill, Rin'), ['illrin', 'ilrin', 'illrin', 'illrin']);
assert.deepStrictEqual(talk.spellings('Pass me the chips. Does he get hit?'), []);
const book = [{ name: 'Ilmryn', heard: ['illrin', 'ilrin'] }, { name: 'Tzeentra', heard: ['xintra', 'xingtra'] }];
const respelled = text => talk.respell(text.split(' ').map((w, i) => [i, i + 0.5, w]), book, ['Goblin 1', 'Centaur']).map(w => w[2]).join(' ');
for (const [text, want] of [
  ['I attack Ill. Rin. Does a 15 hit?', 'I attack Ilmryn. Does a 15 hit?'],
  ["Okay, it's Xing Tra's turn.", "Okay, it's Tzeentra's turn."],
  ['Goblin 1 hits Zing Tra for 8 damage.', 'Goblin 1 hits Tzeentra for 8 damage.'],
  ['Still Rin is grappled.', 'Ilmryn is grappled.'],
  ['The entry is in the center. Then track it.', 'The entry is in the center. Then track it.'],
  ['Centaur takes 5 damage.', 'Centaur takes 5 damage.'],
  ['I will. Run and hit him for 8.', 'I will. Run and hit him for 8.'],
]) assert.strictEqual(respelled(text), want, text);

// R244: creatures that are described instead of named. Selene stands east of Eggwig, each with a
// goblin beside them; the ogre is 4 squares from the third goblin.
{
  const at = (x, y, size = 1) => ({ x: x + size / 2, y: y + size / 2, size });
  const goblin = (n, x, hp = 7) => ({ name: 'Goblin ' + n, size: 'Small', challenge: 0.25, hp, max: 7, place: at(x, 5) });
  const ogre = { name: 'Ogre', size: 'Large', challenge: 2, hp: 59, max: 59, place: at(15, 9, 2) };
  const scene = {
    foes: [goblin(1, 6), goblin(2, 11, 3), goblin(3, 20), ogre], actor: 'Eggwig', struck: 'Goblin 3',
    friends: [{ name: 'Eggwig', hp: 20, max: 20, place: at(5, 5) }, { name: 'Selene', hp: 5, max: 20, place: at(10, 5) }, { name: 'Kharax', hp: 20, max: 20, place: at(4, 5) }],
    hitBy: name => name === 'Selene' ? 'Goblin 2' : 'Goblin 1',
  };
  const hit = (text, context = {}) => {
    const all = { ...scene, ...context }, { text: named } = talk.pointed(text, all);
    return talk.read(named + ' Does a 17 hit? Hits. 8 damage.', all.foes, all.friends.map(f => f.name), { settled: true, actor: all.actor, enemyTurn: all.enemyTurn }).map(h => h.targets.map(t => t.name).join(' / ') || '?').join(', ');
  };
  for (const [text, want, context] of [
    ["I'm attacking the guy right in front of me.", 'Goblin 1'],
    ["Okay, I'm going to attack the target next to Celine.", 'Goblin 2'],
    ["Okay, I'm going to hit the big guy.", 'Ogre'],
    ["I'm gonna shoot the guy standing next two Selene with my bow.", 'Goblin 2'],
    ['I attack whoever is next to Selene.', 'Goblin 2'],
    ["I attack the goblin that's fighting Selene.", 'Goblin 2'],
    ['I attack the goblin. The one in front of me.', 'Goblin 1'],
    ['I attack the closest enemy.', 'Goblin 1'],
    ['I shoot the one furthest away.', 'Goblin 3'],
    ['I shoot the little guy.', 'Goblin 1 / Goblin 2 / Goblin 3'],
    ['I attack the hurt one.', 'Goblin 2'],
    ['I attack the same guy as before.', 'Goblin 3'],
    ['I attack him again.', 'Goblin 3'],
    ['I shoot the one that hit Selene.', 'Goblin 2'],
    // A name said as well wins, and "by the door" is not a creature.
    ['I shoot the guy in front of me, Goblin 2.', 'Goblin 2'],
    ['I attack the guy by the door.', '?'],
    // More than one fits: only those are asked about.
    ['I attack the guy in front of me.', 'Goblin 1 / Goblin 2', { foes: [goblin(1, 6), { ...goblin(2, 11), place: at(4, 4) }, goblin(3, 20), ogre] }],
    // Nobody fits, or no map: never the creature that was only named to point.
    ['I attack the guy next to Selene.', '?', { foes: scene.foes.map(({ place, ...foe }) => foe) }],
    ['I attack the guy in front of me.', '?', { foes: [goblin(1, 14), goblin(3, 20)] }],
    ['The big guy again.', 'Ogre', { foes: scene.foes.map(({ place, ...foe }) => foe) }],
    ['I attack the big guy.', '?', { foes: [goblin(1, 6), goblin(2, 11)] }],
    // Only one enemy is left.
    ['I attack the guy in front of me.', 'Ogre', { foes: [ogre] }],
    ['The ogre swings at the guy next to him.', 'Selene', { foes: scene.friends, friends: [{ ...ogre, place: at(11, 5, 2) }], actor: 'Ogre', enemyTurn: true, struck: '' }],
  ]) assert.strictEqual(hit(text, context), want, text);
  // Who is between two others, and who a teammate hit last. Never the teammate.
  for (const [text, want, context] of [
    ['I attack the guy between me and Selene.', 'Goblin 1'],
    ['I attack the guy between Goblin 2 and Goblin 3.', 'Ogre', { foes: [...scene.foes.slice(0, 3), { ...ogre, place: at(14, 5, 2) }] }],
    ['I attack the guy between Kharax and me.', '?'],
    ['I attack the one Kharax hit.', 'Goblin 3', { hits: name => name === 'Kharax' ? 'Goblin 3' : '' }],
    ['I shoot the goblin that Selene just shot.', 'Goblin 1 / Goblin 2 / Goblin 3'],
  ]) assert.strictEqual(hit(text, context), want, text);
  const seen = { foes: [{ ...goblin(1, 6), conditions: ['Prone'] }, goblin(2, 11, 3), goblin(3, 20, 5), ogre], friends: scene.friends.map((one, i) => ({ ...one, role: ['Artificer', 'Cleric 3', 'Barbarian'][i] })) };
  for (const [text, want, context] of [
    ['I attack the goblin on the left.', 'Goblin 1'],
    ['I attack the rightmost goblin.', 'Goblin 3'],
    ['I attack the goblin to the right of Selene.', 'Goblin 2'],
    ['I shoot the one behind Goblin 2.', 'Goblin 3'],
    ['I attack all three goblins.', 'Goblin 1 / Goblin 2 / Goblin 3'],
    ['I attack the prone one.', 'Goblin 1', seen],
    ["I attack the goblin that's prone.", 'Goblin 1', seen],
    ['I attack whoever is hurt the most.', 'Goblin 2', seen],
    ['I attack the healthiest goblin.', 'Goblin 1', seen],
    ['Same target.', 'Goblin 3'],
    ['I attack the guy next to the cleric.', 'Goblin 2', seen],
    ['The ogre attacks the cleric.', 'Selene', { foes: seen.friends, friends: [ogre], actor: 'Ogre', enemyTurn: true, struck: '' }],
  ]) assert.strictEqual(hit(text, context), want, text);
  assert.strictEqual(talk.read(talk.pointed('All three goblins take 10 damage.', scene).text, scene.foes, ['Eggwig'], { settled: true, actor: 'Eggwig' })[0].targets.all, true);
  // Healing means an ally, and an answer already given stays when the tokens move.
  assert.strictEqual(talk.pointed('I heal the guy next to me for 8.', scene).text, 'I heal Kharax for 8.');
  assert.strictEqual(talk.pointed('I attack the guy in front of me.', { ...scene, settled: new Map([['the guy in front of me/1', ['Goblin 3']]]) }).text, 'I attack Goblin 3.');
}

// An opportunity attack on someone else's turn is that creature's, and the turn goes on after it.
{
  const cut = (text, enemyTurn = true) => { const got = talk.asides(text, { theirs: enemyTurn ? party : foes, ours: enemyTurn ? foes : party, enemyTurn }); return [got.text.trim(), ...got.asides.map(one => one.by + ': ' + one.text.trim())]; };
  assert.deepStrictEqual(cut('The bugbear moves away. Kharax gets an opportunity attack. 18? Hits. 9 damage to the bugbear. The bugbear attacks Eggwig. 17? Yes. 6 damage.'),
    ['The bugbear moves away. The bugbear attacks Eggwig. 17? Yes. 6 damage.', 'Kharax: Kharax gets an opportunity attack. 18? Hits. 9 damage to the bugbear.']);
  assert.deepStrictEqual(cut('He runs. I get an opportunity attack. 12? Misses. Then he swings at Kharax. 9 damage.'), ['He runs. Then he swings at Kharax. 9 damage.', ': I get an opportunity attack. 12? Misses.']);
  assert.deepStrictEqual(cut('I move back. Goblin 2 gets an opportunity attack on Eggwig. 15? Hits. 5 damage. Wait, 6. I shoot the bugbear.', false),
    ['I move back. I shoot the bugbear.', 'Goblin 2: Goblin 2 gets an opportunity attack on Eggwig. 15? Hits. 5 damage. Wait, 6.']);
  for (const text of ['Does that provoke an opportunity attack? No. The bugbear attacks Eggwig. 6 damage.', 'He moves without an opportunity attack. He attacks Eggwig. 6 damage.', 'The bugbear attacks Eggwig. 6 damage.'])
    assert.deepStrictEqual(cut(text), [text]);
  // On a player's turn a teammate's attack is read as before.
  assert.strictEqual(cut('Kharax gets an opportunity attack on Goblin 2. 9 damage.', false).length, 1);
}

// R274: companions, by name, by what they are and by whose they are. Never their owner.
{
  const pets = [['Eldritch Cannon Protector', 'Lark'], ['Giant Owl', 'Lark'], ['Shadow the wolf', 'Rowan']].map(([name, owner]) => ({ name, owner })), owners = ['Lark', 'Brannoc', 'Rowan'], enemies = ['Goblin 1', 'Ogre'];
  const known = { pets, owners, taken: [...owners, ...enemies] }, short = hits => hits.map(hit => hit.parts[0].amount + ' ' + hit.targets.map(one => one.name).join(hit.targets.all ? ' and ' : ' or '));
  const hurt = text => short(talk.read(talk.companions(talk.companions(text, { ...known, loose: false }), known), rows([...owners, ...pets.map(pet => pet.name)]), enemies, { settled: true, actor: 'Ogre', enemyTurn: true }));
  for (const [text, ...want] of [
    ['I swing at the cannon. 19? Hits. 9 slashing damage.', '9 Eldritch Cannon Protector'],
    ['I attack Larks turret. Hits. 8 damage.', '8 Eldritch Cannon Protector'],
    ['I bite the owl. Does 18 hit? Yes. 5 piercing damage.', '5 Giant Owl'],
    ["I attack Lark's familiar. Hits. 4 damage.", '4 Giant Owl'],
    ['I attack the familiar. Hits. 4 damage.', '4 Giant Owl or Shadow the wolf'],
    ["I attack Brannoc's familiar. Hits. 4 damage.", '4 Giant Owl or Shadow the wolf'],
    ['I attack Lark. Hits. 3 damage. I hit Shadow for 2 damage.', '3 Lark', '2 Shadow the wolf'],
    ["I hit the owl for 6 and Lark's cannon for 5.", '6 Giant Owl', '5 Eldritch Cannon Protector'],
    ['The owl flies away. I attack Rowan. Hits. 5 damage.', '5 Rowan'],
    ['I attack Lark. Hits. 9 force damage.', '9 Lark'],
  ]) assert.deepStrictEqual(hurt(text), want, text);
  // A companion nobody knows of is asked about.
  assert.strictEqual(talk.companions("I attack Brannoc's familiar.", { owners }), 'I attack somebody.');
  assert.strictEqual(talk.companions('I heal my owl for 7.', { ...known, me: 'Lark' }), 'I heal Giant Owl for 7.');
  // On a player's turn "the wolf" is an enemy.
  assert.strictEqual(talk.companions('I attack the wolf.', { ...known, loose: false }), 'I attack the wolf.');
  // A guy beside Lark is a person before it is Lark's owl.
  const place = (x, y) => ({ x, y, size: 1 }), foes = [{ name: 'Lark', place: place(1, 1) }, { name: 'Rowan', place: place(2, 1) }, { name: 'Brannoc', place: place(9, 9) }, { name: 'Giant Owl', pet: true, place: place(1, 2) }];
  assert.strictEqual(talk.pointed('I attack the guy next to Lark.', { foes, friends: rows(['Ogre']), actor: 'Ogre', enemyTurn: true }).text, 'I attack Rowan.');
  assert.strictEqual(talk.pointed('I attack the thing next to Lark.', { foes, friends: rows(['Ogre']), actor: 'Ogre', enemyTurn: true }).text, 'I attack Rowan or Giant Owl.');
}

// A long turn is read again several times a second, so a repeat must cost next to nothing.
const turn = 'Okay, I swing at the bugbear. Does a 17 hit? It hits. 8 slashing damage. Then I cast healing word on Kharax for 7. Did anyone want more chips? '.repeat(8);
const many = Array.from({ length: 500 }, (_, i) => `Spell of Number ${i}`), reread = () => talk.abilities(turn, { own: sheets.Eggwig, rules: many, creatures: rows([...foes, ...party]), actor: 'Eggwig' });
reread();
const from = performance.now();
for (let i = 0; i < 5; i++) reread();
assert.ok(performance.now() - from < 200, 'five rereads of a long turn are quick');
console.log('ok');

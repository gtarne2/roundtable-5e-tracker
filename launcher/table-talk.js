// Turns what was said during one turn into the hits that creature dealt.
// The whole turn is read again whenever more words arrive, so a later "wait, 9" simply changes the answer.
const tableTalk = (() => {
  const ONES = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
  const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
  const TYPES = 'acid bludgeoning cold fire force lightning necrotic piercing poison psychic radiant slashing thunder'.split(' ');
  const SOUNDS = { well: 12, while: 12, hen: 10, hand: 10, ate: 8, eat: 8, levin: 11, leaven: 11, tin: 10, sex: 6, won: 1, too: 2, for: 4, and: 10, livin: 11, tevin: 7, kevin: 7, heaven: 7, fix: 6, sick: 6, sects: 6, aid: 8, nein: 9, fine: 9, find: 9, mine: 9, can: 10, tan: 10, in: 10, pen: 10, none: 9, ticks: 6 };
  // What a short number sounds like when "damage" is all that was clear.
  const SHORT = { he: 8, hey: 8, a: 8, i: 9 };
  // "8, no, 9": what comes after one of these takes the place of what came before.
  const REPAIR = /^(wait|weight|no|sorry|actually|oops|correction)$/;
  const HUM = /^(uh|uhh|um|umm|er|erm|ah|hmm|mm|m)$/;
  const MARK = /^(so|totals?|wait|weight|actually|sorry|oops|no|make|meant|correction)$/;
  const FILLER = new Set("a an and is it that that's thats it's its for i got get have uh um okay ok so total totals at s wait no actually sorry oops oh make meant alright right well just of damage points then with my roll rolled natural dirty cool sweet nice awesome great perfect yes some about let me see i'd say i'm let's".split(' '));

  function words(clause) {
    const raw = clause.toLowerCase().replace(/[’]/g, "'").replace(/\b[a-z]+-(?=\s)/g, ' ').replace(/-/g, ' ').replace(/\+/g, ' plus ').match(/[a-z']+|\d+/g) || [];
    const out = [];
    for (const w of raw) {
      if (HUM.test(w)) continue;
      const n = /^\d+$/.test(w) ? +w : ONES.includes(w) ? ONES.indexOf(w) : TENS[w];
      const last = out.at(-1);
      // "Nice one!" isn't a number.
      if (n === undefined || w === 'one' && /^(nice|good|great|big|bad|this|that|which|the|first|second|last|next|another|no|any|every)$/.test(last)) {
        if (w === 'hundred' && typeof last === 'number' && last < 10) out[out.length - 1] = last * 100;
        else if (w === 'hundred' && last === 'a') out[out.length - 1] = 100;
        // "No wait" comes out as "no way".
        else out.push(w === 'way' && last === 'no' ? 'wait' : w);
      } else if (typeof last === 'number' && !/^\d+$/.test(w) && n < 10 && n && last % 10 === 0 && last >= 20 && last < 100) out[out.length - 1] = last + n;
      else out.push(n);
    }
    // "8 plus 7" is 15, for damage and for rolls. "2d6 plus 3" still needs its dice.
    for (let i = 1; i < out.length; i++) {
      if (!/^(plus|minus)$/.test(out[i]) || typeof out[i - 1] !== 'number' || out[i - 2] === 'd') continue;
      const at = /^(a|an|my|another)$/.test(out[i + 1]) ? i + 2 : i + 1;
      if (typeof out[at] !== 'number' || out[at + 1] === 'd') continue;
      out.splice(i - 1, at - i + 2, Math.max(0, out[i - 1] + (out[i] === 'plus' ? out[at] : -out[at])));
      i--;
    }
    // "8, wait, no, 9" in one breath is 9.
    for (let i = 0; i < out.length; i++) {
      if (typeof out[i] !== 'number') continue;
      let to = i + 1, repaired = false;
      while (typeof out[to] === 'string' && (REPAIR.test(out[to]) || /^(oh|i|mean|make|it|that|that's|it's|not|note|plus)$/.test(out[to]))) repaired = REPAIR.test(out[to++]) || repaired;
      if (repaired && /^(none|nein)$/.test(out[to])) out[to] = 9;
      if (repaired && typeof out[to] === 'number') out.splice(i--, to - i - 1);
    }
    // "Half of 13" is 6, and "8 times two" is 16.
    for (let i = 0; i < out.length; i++) {
      if (out[i] === 'times' && out[i + 1] === 2) out.splice(i, 2, 'doubled');
      if (out[i] === 'half' && out[i + 1] === 'of' && typeof out[i + 2] === 'number') out.splice(i, 3, Math.floor(out[i + 2] / 2));
      if (out[i] === 'doubled' && typeof out[i - 1] === 'number') out.splice(--i, 2, out[i] * 2);
    }
    // "Hits" by itself is easily heard as "hints".
    return out.map(w => w === 'hints' ? 'hits' : w);
  }
  // A short pause inside "8, plus 7" doesn't end the sum, and "temp." is not the end of a sentence.
  const NUMBER = new RegExp('(\\d|\\b(?:' + [...ONES, ...Object.keys(TENS)].join('|') + '))\\s*[,;]\\s*(plus|minus)\\b', 'gi');
  const joined = text => text.replace(NUMBER, '$1 $2').replace(/\btemp\. (?=h|hit|health)/gi, 'temp ')
    .replace(/\bwell, (?=damage\b)/gi, 'well ').replace(/\bsee on (?=\w+\W*$|\w+[.,?!;])/gi, 'see ');

  function distance(a, b) {
    let row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const next = [i];
      for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] !== b[j - 1]));
      row = next;
    }
    return row[b.length];
  }
  const near = (a, b) => a === b || (b.length > 3 && a[0] === b[0] && distance(a, b) <= (b.length > 7 ? 2 : 1));

  // How a name sounds, so "Brengar" and "Bringer" find Brynngar and "Carax" finds Kharax.
  const sound = w => w.replace(/'/g, '').replace(/ph/g, 'f').replace(/([kgct])h/g, '$1').replace(/c(?=[eiy])/g, 's').replace(/ck|c|q/g, 'k').replace(/x/g, 'ks')
    .replace(/[aeiouy]+/g, 'a').replace(/(.)\1+/g, '$1');
  // Only the consonants, so "cobble" finds Kobold and "Hopkoplin" finds Hobgoblin.
  const bones = w => sound(w).replace(/a/g, '');
  const blunt = w => w.replace(/[bpgkdtvfzs]/g, c => ({ b: 'p', g: 'k', d: 't', v: 'f', z: 's' })[c] || c);
  function boned(a, b) {
    if (a.length < 5 || b.length < 5) return false;
    const x = bones(a), y = bones(b);
    return (y.length > 3 && x === y) || (x.length > 2 && y.length === x.length + 1 && y.startsWith(x)) || (y.length > 4 && blunt(x) === blunt(y));
  }
  // A turn is read again several times a second, so what was compared once is remembered.
  function remember(work, most = 20000) {
    const known = new Map();
    return (a, b) => {
      const key = a + '|' + b;
      let answer = known.get(key);
      if (answer === undefined) {
        if (known.size >= most) known.clear();
        known.set(key, answer = work(a, b));
      }
      return answer;
    };
  }
  const alike = remember((a, b) => {
    if (near(a, b) || boned(a, b)) return true;
    const x = sound(a), y = sound(b);
    return b.length > 4 && x[0] === y[0] && (x === y || (y.length > 5 && Math.abs(x.length - y.length) < 2 && distance(x, y) < 2));
  });

  // Every enemy a clause could mean: "goblin 2" is one, "the goblin" is all of them.
  function mentioned(ws, enemies) {
    const numbers = new Set(enemies.map(e => +(e.name.match(/ (\d+)$/) || [])[1]));
    let best = [], score = 0;
    for (const enemy of enemies) {
      const parts = enemy.name.toLowerCase().match(/[a-z']+|\d+/g) || [];
      const number = /^\d+$/.test(parts.at(-1)) ? +parts.pop() : null;
      const base = parts.join('');
      let s = 0;
      for (let i = 0; i < ws.length; i++) {
        for (let n = 1; n <= parts.length + 1 && i + n <= ws.length; n++) {
          const said = ws.slice(i, i + n);
          if (said.some(w => typeof w === 'number') || !alike(said.join(''), base)) continue;
          let after = ws[i + n];
          if (after === 'wand' || after === 'won') after = 1;
          if (after === 'too' || (after === 'to' && i + n + 1 === ws.length)) after = 2;
          // "Goblin 2, 18" can come out as "goblin 218".
          if (typeof after === 'number' && after > 9 && number !== null && !numbers.has(after) && numbers.has(+String(after)[0])) after = +String(after)[0];
          s = Math.max(s, number === null ? typeof after === 'number' && numbers.has(after) ? 4 : 5 : after === number ? 5 : typeof after === 'number' && enemies.some(e => e.name.endsWith(' ' + after)) ? 0 : 2);
        }
        if (typeof ws[i] === 'string' && parts.length > 1 && parts.some(p => p.length > 3 && !TYPES.includes(p) && near(ws[i], p))) s = Math.max(s, 1);
      }
      if (s > score) { score = s; best = [enemy]; } else if (s && s === score) best.push(enemy);
    }
    // "attack on or 2": the name was lost, but only one enemy is number 2.
    if (!score && ws.at(-1) === 'too') ws = [...ws.slice(0, -1), 2];
    const n = ws.findIndex((w, i) => typeof w === 'number' && i > 1 && /^(on|at|the|shoot|attack|hit|to|\w+ing)$/.test(ws[i - 2]));
    if (!score && n > 0 && ws[n + 1] !== 'hit') {
      const same = enemies.filter(e => e.name.endsWith(' ' + ws[n]));
      if (same.length === 1) return same;
    }
    // "Kharax and Eggwig" is both of them. "The goblin" is one we can't tell yet.
    best.all = best.length > 1 && score > 3 && !ws.includes('or');
    return best;
  }

  // "I hit Goblin 1 for 8 and Goblin 2 for 6", "8 on Goblin 1, 6 on Goblin 2" and "the ogre takes 12"
  // name the target and the damage together. Each becomes a sentence of its own that `read` knows.
  const NOTDAMAGE = /\b(to hit|ac|armor|dc|hp|hit points?|feet|foot|heal\w*|temp\w*|sav\w+|rounds?|minutes?|turns?|initiative|level|check|cover)\b/;
  function apart(text, foes) {
    let hit = false;
    return (text.match(/[^.,?!;]+[.,?!;]*/g) || []).map(clause => {
      const ws = words(clause).filter((w, i, all) => !(/^(another|about|like|only|just)$/.test(w) && /^(for|takes?)$/.test(all[i - 1]) && typeof all[i + 1] === 'number')), line = ws.join(' '), before = hit;
      if (/\?/.test(clause)) { hit = false; return clause; }
      hit = /\b(hits?|yes|yeah|yep|damage)\b/.test(line) || before && ws.some(w => typeof w === 'number') && !/\b(attack|shoot|swing)\b/.test(line);
      if (NOTDAMAGE.test(line) || MARK.test(ws[0]) || /^(does|do|did|if|would|can|could)\b/.test(line)) return clause;
      // One creature with one amount: "[I hit] X for 8", "X takes 8" or "8 [fire damage] on X".
      const pair = part => {
        const at = part.findLastIndex((w, i) => typeof w === 'number' && (/^(for|takes?|taking|took)$/.test(part[i - 1]) || part.slice(i + 1).findIndex(x => /^(on|to|against|into)$/.test(x)) >= 0 && !/^\D*\b(attack|shoot|swing)/.test(part.slice(0, i).join(' '))));
        if (at < 0) return null;
        const led = /^(for|takes?|taking|took)$/.test(part[at - 1]), on = led ? -1 : part.findIndex((w, i) => i > at && /^(on|to|against|into)$/.test(w));
        const who = mentioned(led ? part.slice(0, at - 1) : part.slice(on + 1), foes), rest = part.slice(at + 1, led ? undefined : on).filter(w => !/^(points?|of|each|apiece|more|another|damages?|total|all|in|then|instead|the|well|as|too|also|with|my|a|an|and)$/.test(w));
        const type = rest.find(w => TYPES.includes(w));
        if (!who.length || who.length > 1 && !who.all && !led || rest.some(w => typeof w === 'number') || led && /^(attack|cast)/.test(part[1]) && !type && !/damage/.test(part.join(' '))) return null;
        return { who, amount: part[at], type, sure: led || before || Boolean(type) || part.some(w => /^damages?$/.test(w)), to: part[on] === 'to' };
      };
      const parts = [[]];
      for (const w of ws) if (w === 'and') parts.push([]); else parts.at(-1).push(w);
      const each = parts.length > 1 ? parts.map(pair) : [];
      const pairs = each.length && each.every(Boolean) ? each : [pair(ws)];
      // "17 on Goblin 1" can be a roll. "8 to Goblin 1 and 5 to Goblin 2" can't.
      if (!pairs[0] || !pairs.some(one => one.sure) && !(pairs.length > 1 && pairs.every(one => one.to)) || pairs.length === 1 && /\bdamages?\b/.test(line) && !/\beach\b/.test(line)) return clause;
      hit = true;
      return ' Hits. ' + pairs.map(({ who, amount, type }) => `${amount} ${type ? type + ' ' : ''}damage on ${who.map(one => one.name).join(who.all ? ' and ' : ' or ')}.`).join(' ');
    }).join('');
  }

  // What else can stand beside the one number after a hit: "he takes 14", "I deal 14 to it".
  const LOOSE = new Set('he she they it him her them takes take do does did deal deals dealt gonna going be to altogether all in another on this points hit hits'.split(' '));
  const HALVED = /\bhalved?\b|\bhalves\b|\bhalf( damage| of (that|it|the damage)| that)?$|\b(is|are|he's|she's|it's|they're|i'm) resistant\b|\b(has|have|got) resistance\b|\bresists\b/;
  const DOUBLED = /\bdoubled\b|\bdouble (that|it|damage|the damage)\b|\btwice that\b|\b(is|he's|she's|it's|they're) vulnerable\b/;
  const PARTLY = /\b(on a|if|save|saves|saved|cover|hp|health|speed|movement|hour|orc|elf|not|isn't|doesn't|legendary|the dice|advantage)\b/;

  // foes: who this creature normally hits, as [{ name }]. friends: the names on its own side.
  // enemyTurn: the DM speaks for the attacker, so "you take 5" is a hit and not talk about something else.
  function read(text, foes, friends = [], { settled = false, actor = '', enemyTurn = false } = {}) {
    const clauses = apart(joined(text), foes).match(/[^.,?!;]+[.,?!;]*/g) || [];
    const heroes = friends.map(p => p.toLowerCase());
    const others = enemyTurn ? [] : friends.filter(p => p !== actor).map(name => ({ name, hero: true }));
    const named = [...foes.map(f => f.name), ...friends].flatMap(n => n.toLowerCase().match(/[a-z']+/g) || []);
    const numbered = [...foes.map(f => f.name), ...friends].filter(n => /\d$/.test(n)).flatMap(n => n.toLowerCase().match(/[a-z']+/g) || []);
    const hits = [];
    let target = [], firm = false, state = 'idle', correcting = false, last = null, area = false, rolls = false, thrown = false, twice = false, duo = null, shielded = false;
    clauses.forEach((clause, index) => {
      const ws = words(clause), line = ws.join(' ');
      if (!ws.length) return;
      const open = index === clauses.length - 1 && !/[.,?!;]\s*$/.test(clause) && !settled;
      const question = /\?/.test(clause) || /^(does|do|did|is|are|can|how|what|who|will|would)\b/.test(line);

      const strong = /\b(attack\w*|hit|hitting|shoot\w*|swing\w*|stab\w*|go|goes|going|cast\w*|charge\w*|finish\w*|target\w*|shot|at|on|use|over to|up to|after)\b/.test(line);
      let found = mentioned(ws, foes);
      // A player is only a target when someone says they attack them.
      const blow = ws.findIndex(w => /^(attack\w*|hit|hits|hitting|shoot\w*|stab\w*|strik\w*|punch\w*|target\w*|smack\w*)$/.test(w));
      if (!found.length && blow >= 0) found = mentioned(ws.slice(blow + 1), others);
      // "Goblin 1 or, no, goblin 3" is goblin 3.
      const mended = found.length > 1 ? ws.findLastIndex(w => REPAIR.test(w)) : -1;
      if (mended > 0) { const after = mentioned(ws.slice(mended + 1), foes); if (after.length) found = after; }
      // "Both hit" is about two attacks, and "10 each" may be for creatures that were named.
      if (/\b(both|all the|everyone|every)\b/.test(line) && !/\bboth( of (them|those))? (hits?|attacks?|shots|shoot|swings?|arrows|land|connect|miss|go|going)\b/.test(line) || /\beach\b/.test(line) && !(found.length ? found.all : target.all)) area = true;
      // Two attacks at once: "both hit, 8 and 9".
      if (/\b(both|twice|multi ?attack|two (attacks|hits|shots|swings|arrows))\b/.test(line)) twice = true;
      else if (strong && found.length) twice = false;
      const takes = enemyTurn && /\b(take|takes|damage)\b/.test(line);
      // "Goblin 3. Actually, no, goblin 1."
      const instead = found.length && !question && state !== 'done' && (correcting || REPAIR.test(ws[0]) || ws[0] === 'or') && ws.length < 9;
      // "8 damage. Wait, no, goblin 3" moves the hit.
      if (found.length === 1 && last && state === 'done' && !question && (correcting || REPAIR.test(ws[0])) && blow < 0 && ws.every(w => typeof w === 'number' || FILLER.has(w) || REPAIR.test(w) || /^(on|to|the|against)$/.test(w) || named.some(n => near(w, n) || alike(w, n))) && !/\bdamage\b/.test(line)) {
        last.targets = target = found; correcting = false; return;
      }
      // "I attack the goblin. The one in front of me." is one of the goblins.
      const narrows = found.length === 1 && target.length > 1 && !target.all && target.includes(found[0]) && !question;
      // "I move to Goblin 3" after a hit is about the next one.
      const onward = found.length === 1 && state === 'done' && !question && /\b(move|moving|switch\w*|turn|turning|next|now|onto)\b/.test(line);
      if (found.length && (strong || !firm || takes || instead || narrows || onward)) {
        target = found; firm = strong;
        // The same two in the order they were said.
        const split = found.all && found.length === 2 ? ws.findIndex((w, i) => w === 'and' && [ws.slice(0, i), ws.slice(i + 1)].every(part => mentioned(part, found).length === 1)) : -1;
        duo = split > 0 ? [ws.slice(0, split), ws.slice(split + 1)].map(part => mentioned(part, found)) : null;
        if ((strong || takes) && found.length === 1 && !/\bboth\b/.test(line)) area = false;
      }

      // A new target that nobody could make out isn't the last one.
      if (strong && !found.length && ws.includes('somebody')) { target = []; firm = false; }

      // Harm to a player, healing, and talk about other times are not hits on an enemy.
      const other = (enemyTurn ? /\b(we|i|i'm|i'll) (take|took|taking|only take)\b/ : /\b(you|he|she|they|we|i|i'm) (take|takes|took|taking)\b|\b(to|on) (you|me)\b/).test(line) || /\bheal\w*|\bback\b.*\bhp\b|hit points?|\bhp\b|\b(would|would've|could|last time|if)\b|\b(feet|foot|dc|ac|left|armou?r class)\b/.test(line)
        || !enemyTurn && heroes.some(h => new RegExp(`\\b${h}\\b.*\\b(take|takes|gets)\\b`).test(line));

      const damage = [];
      // "Does a 15 damage" is a roll to hit, misheard.
      if (!other && !/^does an? \d+ damages?$/.test(line)) ws.forEach((w, i) => {
        let guess = false;
        // "That hits well damage" is 12.
        const said = SOUNDS[w] || (state === 'hit' && ws.length === 2 && i === 0 ? SHORT[w] : 0);
        const muddled = said && (i > 0 ? /^(hits?|barely)$/.test(ws[i - 1]) : SHORT[w]) && (/^damaged?s?$/.test(ws[i + 1]) || TYPES.includes(ws[i + 1])) && !question;
        if (typeof w !== 'number' && (muddled || state === 'hit' && SOUNDS[w] && (i === 0 || ws.slice(0, i).every(x => FILLER.has(x))))) { guess = true; w = said; }
        // "Natural 20" is always the roll.
        if (typeof w !== 'number' || !w || /^(natural|nat|dirty|d)$/.test(ws[i - 1]) || ws[i + 1] === 'd') return;
        // "That's a 22 bludgeoning damage" is a roll that ran into the damage, whose number was lost.
        if (state !== 'hit' && state !== 'done' && /^an?$/.test(ws[i - 1]) && /^(is|that's|it's|as|got)$/.test(ws[i - 2])) return;
        let j = i + 1;
        while (/^(points?|of|more|extra)$/.test(ws[j])) j++;
        const type = TYPES.find(t => ws[j] === t || (typeof ws[j] === 'string' && (t.length > 5 ? near(ws[j], t) : ws[j] === t + 'd')));
        const muffled = typeof ws[j] === 'string' && /^damages?$/.test(ws[j + 1]) && !FILLER.has(ws[j]);
        // "6 piercing plus 14 sneak attack" is one hit.
        // "6 plus 14 sneak attack" has been added up already.
        const bonus = damage.length > 0 ? /^(plus|and)$/.test(ws[i - 1]) && /^(sneak|smite|divine|hex|hexblade|rage|bonus|extra|from|for)$/.test(ws[i + 1])
          : /^(sneak|smite)$/.test(ws[i + 1]) && /\bplus\b|\+/i.test(clause);
        if (type || bonus || (enemyTurn && /^takes?$/.test(ws[i - 1]) && j === ws.length) || ((!guess || muddled || !question && ws.length === 2 && ws[0] !== 'for') && (muffled || /^damages?$/.test(ws[j]) || muddled))) damage.push({ amount: w, type: type || null, at: i, guess, bonus });
      });
      const numbers = ws.filter((w, i) => typeof w === 'number' && !(typeof ws[i - 1] === 'string' && numbered.some(n => near(ws[i - 1], n))));
      const single = new Set(numbers).size === 1;
      // On a player's turn "he takes 14" is about the creature that was just hit.
      const loose = (state === 'hit' || state === 'rolled' && target.length === 1 && /\b(he|she|it|they) takes?\b/.test(line)) && single && !question && ws.every(w => typeof w === 'number' || FILLER.has(w) || LOOSE.has(w)) && !/\b(i|i'll) (take|took)\b/.test(line);
      const bare = loose || !other && single && ws.every(w => typeof w === 'number' || FILLER.has(w));
      const marked = correcting || ws.some(w => MARK.test(w)), turned = marked;
      // A correction after healing is about the healing.
      if (HEALING.test(line) && numbers.length) { last = null; if (state === 'done') state = 'idle'; }
      const fix = marked && last && state === 'done', waiting = correcting;
      // "No, that's the wrong die. 6." and "7, no," wait for the right number too.
      const refused = correcting;
      correcting = !numbers.length && (marked && ws.every(w => MARK.test(w) || FILLER.has(w)) || /\b(wrong|twice|misread|miscounted|messed up)\b/.test(line)) || REPAIR.test(ws.at(-1));

      if (/^half\b.*\b(on|if|save)\b/.test(line) && last && state === 'done') { hits.pop(); last = null; return; }
      if (state === 'done' && last && !rolls && !question && !open) {
        // "Resistant to fire" is only about the fire.
        const kind = TYPES.find(t => ws.includes(t) && last.parts.some(p => p.type === t));
        // "He's immune", or "he casts Shield, so that misses".
const guards = /\b(shields?|parry|parries|deflects?|mirror image|illusion)\b/.test(line);
        shielded = guards || shielded && blow < 0;
        if (guards && blow < 0 && !numbers.length && !/\bmiss(es)?\b/.test(line)) return;
        if (/\bimmune\b|\bno damage\b|\btakes nothing\b/.test(line) && !/\b(not|isn't|unless|if)\b/.test(line) || shielded && /\bmiss(es)?\b/.test(line)) {
          const others = kind && last.parts.filter(p => p.type !== kind);
          if (others?.length) { last.parts = others; return; }
          hits.splice(hits.indexOf(last), 1); last = null; state = 'miss'; return;
        }
        // "He's resistant, so half" and "crit, double that". The number after it is only the result.
        const by = PARTLY.test(line) || numbers.length ? 0 : HALVED.test(line) ? 0.5 : DOUBLED.test(line) ? 2 : 0;
        if (by) {
          if (!last.scaled) { last.scaled = by; last.said = last.parts; last.parts = last.parts.map(p => kind && p.type !== kind ? p : { amount: Math.floor(p.amount * by), type: p.type }); }
          return;
        }
        // "And an extra 3 from the poison."
        const more = damage.length ? -1 : ws.findIndex((w, i) => typeof w === 'number' && /^(extra|another|additional)$/.test(ws[i - 1]));
        if (more > 0 && numbers.length === 1 && !found.length && !/\b(attack|shot|swing|to hit|feet|foot|turn|round)\b/.test(line)) {
          const type = TYPES.find(t => ws.includes(t)) || null, same = last.parts.find(p => p.type === type);
          if (same) same.amount += ws[more]; else last.parts.push({ amount: ws[more], type });
          return;
        }
      }
      if (last?.scaled && state === 'done' && !rolls && !question && single && (damage.length === 1 || bare) && !(found.length && blow >= 0)) {
        const total = parts => parts.reduce((n, p) => n + p.amount, 0);
        if (![total(last.parts), total(last.said)].includes(numbers[0])) last.parts = [{ amount: numbers[0], type: last.parts[0].type }];
        return;
      }
      // "Both hit, 8 and 9 damage": one each when two creatures were attacked.
      const two = twice && state !== 'miss' && (state === 'hit' || damage.length) && !question && !open && !other && ws.findIndex((w, i) => w === 'and' && typeof ws[i - 1] === 'number' && typeof ws[i + 1] === 'number');
      if (two > 0 && numbers.length === 2 && damage.every(d => !d.bonus) && ws.every(w => typeof w === 'number' || FILLER.has(w) || TYPES.includes(w) || LOOSE.has(w) || /^(damages?|both)$/.test(w))) {
        const type = TYPES.find(t => ws.includes(t)) || null;
        numbers.forEach((amount, i) => hits.push(last = { parts: [{ amount, type }], targets: duo ? duo[i] : target, sure: true }));
        state = 'done'; rolls = false; twice = false;
        return;
      }
      if (damage.length) {
        if (state === 'miss' || area) return;
        for (const d of damage) {
          const part = { amount: d.amount, type: d.type };
          const joined = d.at > 0 && /^(plus|and|another)$/.test(ws[d.at - 1]);
          // The same number again is an echo, unless it comes with a new attack or a new target.
          const again = found.length && (blow >= 0 || found.some(f => !last?.targets.includes(f)));
          // A number that was only a guess gives way to one that was heard.
          if (last?.guess && !rolls && !d.guess && !again) { last.parts = [part]; last.guess = false; state = 'done'; continue; }
          if (last && !rolls && !fix && !again && last.parts.some(p => p.amount === d.amount && (!d.type || !p.type || p.type === d.type))) continue;
          if (state === 'done' && last && fix) last.parts = [{ amount: d.amount, type: d.type || last.parts[0].type }];
          // "4, 3 and 2, so 9 damage" is 9, and "13 slashing, 8 fire" is one hit.
          else if (last?.dice?.length > 1 && last.dice.reduce((a, b) => a + b) === d.amount) { last.parts = [part]; last.dice = null; }
          else if (state === 'done' && last && !rolls && !again && d.type && last.parts.every(p => p.type && p.type !== d.type)) last.parts.push(part);
          else if (state === 'done' && last && joined && (d.bonus || d.type) && last.parts.every(p => !d.type || p.type !== d.type)) last.parts.push(part);
          else { last = { parts: [part], targets: target, sure: state === 'hit' && target.length === 1 && !d.guess, guess: d.guess }; hits.push(last); }
          state = 'done'; rolls = false;
        }
        return;
      }
      if (waiting && fix && ws.length === 1 && SOUNDS[ws[0]]) { last.parts = [{ amount: SOUNDS[ws[0]], type: last.parts[0].type }]; return; }
      if (bare && fix && !open) { last.parts = [{ amount: numbers[0], type: last.parts[0].type }]; return; }
      if (bare && (state === 'hit' || loose) && !question && !open && !area) {
        last = { parts: [{ amount: numbers[0], type: null }], targets: target, sure: false, dice: [numbers[0]] }; hits.push(last); state = 'done'; rolls = false; return;
      }

      if (last?.dice) { if (bare && !question && (state === 'done' || state === 'rolled')) last.dice.push(numbers[0]); else last.dice = null; }
      const rolled = /^does (a |an )?\w+ (hit|damages?)$/.test(line) || numbers.length && (/\bto (hit|head)\b/.test(line) || /\ba? ?\d+ hit$/.test(line) || (question && /\bhit\b/.test(line)) || /\bnatural|dirty\b/.test(line) || (bare && (question || state !== 'hit')));
      const yes = /^(oh |uh )?(yes|yep|yeah|yup|sure|definitely|that'll|just|that does|it does|go ahead)\b|\bdo it\b|\bbarely\b/.test(line);
      if (state === 'miss' && turned && yes) state = 'hit';
      // "First one hits, second one misses."
      else if (state === 'hit' && /^(and |but )?(the )?(second|other|next|last|one)( one| attack| shot)? (misses|doesn't)\b/.test(line)) {}
      else if (state === 'rolled' && /\bhow much\b|\bwhat's the damage\b/.test(line)) state = 'hit';
      else if ((state === 'rolled' && thrown && !refused && /^no\b/.test(line)) || /\b(miss|misses|missed|nope)\b|\bno it (doesn't|does not|didn't)\b|(not|doesn't|don't|won't) (quite )?hit|natural 1$/.test(line)) state = 'miss';
      else if (state === 'hit' && refused && /^(it|he|she|that) (doesn't|does not|didn't)$/.test(line)) state = 'miss';
      else if (rolled && !other) state = 'rolled';
      else if (/\bhits?\b/.test(line) && !/\bhit points?|to hit\b/.test(line) && !question && !strongAttack(line) && !(found.length && /\band hit\b|\bhitting\b/.test(line))) state = 'hit';
      else if (/\broll (your |the |for )?damage\b|\bfails?\b/.test(line)) state = 'hit';
      else if (state === 'rolled' && yes) state = 'hit';
      else if (!found.length ? /\b(second|another|again|next) (attack|swing|shot)\b|\bagain$|\bi(?:'ll|'m gonna)? (then )?(shoot|attack|swing|stab|cast)\b/.test(line) : /\b(attack|swing|shoot|shot|cast|stab|on|at)\b/.test(line)) state = 'rolled';
      if (rolled && !other) thrown = true;
      else if (state !== 'rolled') thrown = false;
      if (state === 'rolled') rolls = true;
    });
    return hits;
  }

  // ---- Healing and temporary HP ----
  // "Temp HP" comes out of the recognizer as "tempo p" or "tempy", which only counts beside a number.
  const HEALING = /\bheal(s|ed|ing)?\b|\bcures?\b|\b(re)?gain(s|ed)?\b|\bgets? back\b|\brestores?\b|\b(temps?|temporar(y|ily))\b/;
  const MENDS = /\bheal(s|ed|ing)?\b|\bmend(s|ed|ing)?\b|\brepair(s|ed|ing)?\b|\bcure wounds?\b|\bhealing words?\b|\blay(ing)? (on|our|my) hands\b|\bgoodberr(y|ies)\b|\bpotions?\b|\bsecond wind\b/;
  const SHIELDS = /\b(temps?|temporar(y|ily))\b|\bfalse life\b|\bprotector\b|\bcannon\b/;
  // What was healed or given in `text`. creatures: everyone it can reach, as [{ name }]. side: the
  // names on the actor's own side, for "everyone". Gives [{ amount, temp, targets, range }]: no
  // targets when nobody was named, and `range` for "everyone in range", which the map can narrow.
  function mends(text, { creatures = [], side = [], actor = '', settled = false } = {}) {
    const out = [];
    const clauses = joined(text).match(/[^.,?!;]+[.,?!;]*/g) || [];
    const own = creatures.filter(c => c.name === actor), party = creatures.filter(c => side.includes(c.name));
    let topic = null, target = [], range = false, last = null, fresh = false, correcting = false, idle = 0;
    clauses.forEach((clause, index) => {
      const ws = words(clause), line = ws.join(' ');
      if (!ws.length) return;
      const open = index === clauses.length - 1 && !/[.,?!;]\s*$/.test(clause) && !settled;
      const hurts = /\b(damages?|attack\w*|to hit|hits?|miss(es)?)\b/.test(line.replace(/hit points?/g, '').replace(/\bhit (?=p\b)/g, ''));
      const temp = /\b(temps?|temporar(y|ily))\b|(\d|\ba) t[ae]mp\w*/.test(line), verb = MENDS.test(line);
      const regains = /\b(re)?gains?\b|\bgets?\b.*\bback\b|\brestores?\b/.test(line) && /\bhit points?\b|\bhp\b|\bhealth\b|\bback\b/.test(line);
      // Someone's total, a question or a maybe gives nobody anything.
      const talk = /\?/.test(clause) || /\b(left|still|already|would|could|should|can't|cannot|don't|didn't|won't|if|last time|max|maximum|need|needs)\b/.test(line) || (!verb && !temp && /\b(i'm|i am|he's|she's|i have|down|at)\b/.test(line));

      const all = /\b(every(one|body)?|everybody|all of (you|us|them)|you all|all (the )?(allies|friends|players)|each (ally|of|friend|creature)|the (whole )?party|y'all)\b/.test(line);
      const within = /\b(in|within|inside)\b.*\b(range|feet|foot|it|aura|area|reach)\b|\bnear (it|the|my)\b/.test(line);
      // "Eggwig heals Kharax": whoever comes after the healing gets it.
      const at = ws.findIndex(w => typeof w === 'string' && MENDS.test(w) || w === 'cure' || w === 'gives' || w === 'give');
      const after = at < 0 ? [] : mentioned(ws.slice(at + 1), creatures), named = after.length ? after : mentioned(ws, creatures);
      const self = /\b(myself|on me|to me|my own)\b|\bi (get|gain|regain|drink|take|use|pop|got) /.test(line) && !/ on (?!me\b|myself\b)/.test(line) || /\bi(?:'ll|'m gonna)? heal (for |back )?\d/.test(line) && !target.length;
      const who = all ? party : named.length ? named : self && !/\b(can|let me)\b/.test(line) ? own : [];
      const about = verb || temp || regains || SHIELDS.test(line);

      if (hurts && !about) { topic = null; target = []; last = null; return; }
      if (about) {
        if (!topic || !fresh || who.length || temp) topic = temp || !verb && !regains && SHIELDS.test(line) ? 'temp' : 'heal';
        idle = 0;
      } else if (++idle > 3) topic = null;
      if (who.length && (about || topic || all)) { target = who.all || all ? Object.assign([...who], { all: true }) : [...who]; range = all && within; }
      if (all && !topic && within) topic = 'any';

      // The 2 in "goblin 2" is part of a name. The 9 in "heal Eggwig 9" isn't.
      const owners = creatures.filter(c => /\d$/.test(c.name)).flatMap(c => c.name.toLowerCase().match(/[a-z']+/g) || []);
      // "Gets eight temp" sounds like "gets a temp".
      const eight = temp && !ws.some(w => typeof w === 'number') ? ws.findIndex((w, i) => w === 'a' && /^(gets?|gives?)$/.test(ws[i - 1])) : -1;
      if (eight >= 0) ws[eight] = 8;
      // "Eight healing" comes out as "he healing".
      if (ws.length < 5 && ws.at(-1) === 'healing' && /^(he|hey|ate|aid|a)$/.test(ws.at(-2))) ws[ws.length - 2] = 8;
      let amounts = ws.filter((w, i) => typeof w === 'number' && w > 0 && !(typeof ws[i - 1] === 'string' && owners.some(n => near(ws[i - 1], n)))
        && !/^(feet|foot|ft|d|st|nd|rd|th|level|charges?|slots?|minutes?|hours?|rounds?|allies|people|creatures)$/.test(ws[i + 1]) && !/^(level|d|dc|ac|roll(ed)?)$/.test(ws[i - 1]));
      // "8 temp HP" can come out as "8 temp 30".
      const just = ws.findIndex((w, i) => typeof w === 'number' && /^(t[ae]mp|temporar)/.test(ws[i + 1]));
      if (just >= 0 && amounts.length > 1) amounts = [ws[just]];
      const bare = ws.every(w => typeof w === 'number' || FILLER.has(w) || /^(hit|points?|hp|health|back|each|heal(ing)?|temp|temporary|you|get|gets|they|he|she|of|to|everyone)$/.test(w));
      const marked = correcting || ws.some(w => MARK.test(w));
      correcting = marked && !amounts.length && ws.every(w => MARK.test(w) || FILLER.has(w));
      if (correcting) { idle--; return; }
      // Another healing without a name isn't for the last one's target.
      if (verb && !who.length && last && fresh && !marked && amounts[0] !== last.amount) target = [];
      if (amounts.length === 1 && !talk && !hurts && (about || topic === 'temp' && all && /\bgets?\b/.test(line) || (bare && topic && topic !== 'any' || bare && last && marked && fresh) ) && !(open && bare && !about)) {
        const amount = amounts[0], isTemp = temp || !verb && !regains && topic === 'temp';
        if (last && fresh && (marked || last.amount === amount) && (!who.length || !last.targets.length || same(who, last.targets))) {
          last.amount = amount;
          if (target.length && !last.targets.length) Object.assign(last, { targets: target, range });
          if (temp) last.temp = true;
        } else {
          last = { amount, temp: isTemp, targets: target, range };
          out.push(last);
        }
        fresh = true;
        return;
      }
      // "9 healing. That's for Eggwig."
      if (last && fresh && !last.targets.length && who.length && ws.length < 6 && !amounts.length) { Object.assign(last, { targets: target, range }); return; }
      if (verb || SHIELDS.test(line)) fresh = false;
    });
    return out;
  }
  const same = (a, b) => a.length === b.length && a.every(x => b.includes(x));

  const strongAttack = line => /\b(i|i'll|i'm|gonna|to|then|wants to|tries to) (\w+ )?hit\b|\bhit (it|him|her|them)\b/.test(line);

  // ---- Spells and abilities ----
  const USE = /^(casts?|casting|uses?|using|activates?|activating|throws? up|drops?|pops?|popping)$/;
  // Ordinary things people "use", and words that never begin an ability's name.
  const PLAIN = new Set('my the a an his her their its your our that this it one some another'.split(' '));
  const NOT_ABILITY = /^(actions?|bonus|reactions?|movement|turns?|dice|die|app|that|this|it|them|him|her|you|me|up|all|both|something|anything|everything|what|whatever|which|spells?|abilit(y|ies)|slots?|one|two|three|same|other|rest|remaining|door|phone|bathroom|map|mic|microphone|laptop|computer|bow|sword|axe|weapon|inspiration|advantage|disadvantage|\d+)$/;
  // Where the name ends and the target or the chatter begins.
  const AFTER = /^(on|at|to|centered|centred|centering|against|with|targeting|toward|towards|around|over|near|behind|between|for|from|and|then|or|so|as|because|if|when|but|please|which|who|now|again|instead|here|there|right|let's|i|i'm|i'll|he|she|they|he's|she's)$/;
  const HESITATION = /^(uh|um|er|erm|like|actually|hmm)$/;

  const share = (a, b) => 1 - distance(a, b) / Math.max(a.length, b.length, 1);
  // How well what was said fits a name, from 0 to 1. Half of a name counts when it is spot on.
  function fit(said, name) {
    const parts = name.toLowerCase().replace(/[’]/g, "'").match(/[a-z']+|\d+/g) || [];
    if (!parts.length) return 0;
    const a = said.join(''), b = parts.join('');
    const whole = Math.max(share(a, b), 0.97 * share(sound(a), sound(b)) * Math.min(1, b.length / 6));
    const long = parts.filter(p => p.length > 4);
    const heard = long.filter(p => said.some(w => alike(String(w), p)));
    return Math.max(whole, long.length > 1 && heard.length ? 0.55 + 0.35 * heard.join('').length / long.join('').length : 0);
  }

  // The best name for some words, by the list of names it came from.
  const picked = new Map();
  // What was cast or used in `text`. own: names on the creature's own sheet. rules: other names from
  // the rules. creatures: everyone in the fight, as [{ name }].
  // Gives [{ name, sure, by, targets }]. `sure` is false when the name was heard but isn't known.
  function abilities(text, { own = [], rules = [], creatures = [], actor = '' } = {}) {
    const found = [];
    for (const sentence of text.match(/[^.?!;]+[.?!;]*/g) || []) {
      const ws = words(sentence).map(String).filter(w => !HESITATION.test(w));
      const line = ws.join(' ');
      // "Can I cast Web?" and "I used it already" are talk about an ability, not using it.
      if (/\?/.test(sentence) || /^(can|could|should|would|does|do|did|is|are|what|how|if|when|maybe|remember)\b|\b(don't|didn't|won't|can't|cannot|not|could|should|would|might|if|used to|instead of|want to know|thinking (of|about))\b/.test(line)) continue;
      ws.forEach((verb, i) => {
        if (!USE.test(verb)) return;
        let at = i + 1;
        while (PLAIN.has(ws[at])) at++;
        const rest = [];
        for (let j = at; j < ws.length && rest.length < 6 && !USE.test(ws[j]); j++) rest.push(ws[j]);
        if (!rest.length) return;
        const best = (names, floor) => {
          const list = names.join('|'), key = floor + rest.join(' ');
          if (!picked.has(list)) { if (picked.size > 40) picked.clear(); picked.set(list, new Map()); }
          const before = picked.get(list);
          if (before.has(key)) return before.get(key);
          let top = null;
          for (const name of names) {
            const size = name.split(/[\s/-]+/).length;
            for (let n = Math.max(1, size - 1); n <= Math.min(rest.length, size + 1); n++) {
              const score = fit(rest.slice(0, n), name);
              if (score >= floor && (!top || score > top.score || (score === top.score && name.length > top.name.length))) top = { name, score, n };
            }
          }
          if (before.size > 2000) before.clear();
          before.set(key, top);
          return top;
        };
        const mine = best(own, 0.68), any = best(rules, 0.84);
        const pick = mine && (!any || mine.score + 0.12 >= any.score) ? mine : any;
        // The recognizer writes "on goblin 2", so the target is whatever creature comes after the name.
        const end = rest.findIndex((w, n) => n > 0 && AFTER.test(w));
        const raw = rest.slice(0, end < 0 ? rest.length : end);
        if (!pick && (end === 0 || AFTER.test(rest[0]) || NOT_ABILITY.test(rest[0]) || raw.length > 4 || raw.some(w => creatures.some(c => alike(w, c.name.toLowerCase().replace(/[^a-z']/g, '')))))) return;
        const tail = ws.slice(at + (pick ? pick.n : raw.length)).map(w => /^\d+$/.test(w) ? +w : w);
        const before = ws.slice(Math.max(0, i - 6), i).map(w => /^\d+$/.test(w) ? +w : w);
        const speaker = mentioned(before, creatures);
        const targets = tail.some(w => typeof w === 'string' && /^(on|at|to|centered|centred|against|targeting|around|over|near|for|with|toward|towards)$/.test(w)) ? mentioned(tail, creatures) : [];
        const name = pick ? pick.name : raw.map(w => w[0].toUpperCase() + w.slice(1)).join(' ');
        const entry = { name, sure: !!pick, by: speaker.length === 1 ? speaker[0].name : actor, targets: targets.length === 1 || targets.all ? [...targets] : [] };
        const same = found.find(f => f.name === name && f.by === entry.by);
        if (!same) found.push(entry);
        else if (!same.targets.length) same.targets = entry.targets;
      });
    }
    return found;
  }
  // ---- Ending a turn ----
  const DONE = [
    /^(i'm|i am|and|i think i'm|he's|she's|they're|it's|(the )?\w+( \d+)? is) (all )?done( (with|for) (my|his|her|their|this|the) turn| for now| now| then| here| i think)?$/,
    /\b(that's|that is|that'll be|that will be|that was|that ends|ends|ending|end|finish|pass) (all for |it for )?(the end of )?(my|his|her|their|its) turn( there| here| then| now)?$/,
    /\b(that's|that is|that'll be|that'll do) (it|all) (for|from) (me|him|her|them|my turn|this turn)\b/,
    /\bthat's (all|everything) (i|he|she|they)( can| have|'ve)? (got|do|have)\b/,
    /^(i'll |i'm gonna |we )?(end|ending|pass|finish) (the |my |his |her |their )?turn( there| here)?$/, /^(i |i'll )?pass$/,
    /^end of (my |his |her |their |the )?turn$/, /^(who's |whose |on to the )?next( up| turn| one| person| player| in line)?$/,
  ];
  const LEAD = /^((okay|ok|alright|all right|and|so|then|now|yeah|yep|cool|well|um|uh|but|nope|no|great|nice) )+/;
  const ASKS_DONE = /\b(done|your turn|(that|this) (it|all)|finished)$/, ASKS_MORE = /\b(anything|something) else\b/;
  // How often `text` says that this turn is over, or 0 when the creature went on after it.
  function ends(text, { creatures = [], actor = '', settled = false } = {}) {
    let count = 0, over = false, asked = '';
    const clauses = text.match(/[^.,?!;]+[.,?!;]*/g) || [];
    clauses.forEach((clause, index) => {
      const whole = words(clause).join(' '), line = whole.replace(LEAD, '');
      if (!whole || index === clauses.length - 1 && !/[.,?!;]\s*$/.test(clause) && !settled) return;
      const was = asked;
      asked = '';
      if (/\?/.test(clause) && !/^(who|whose|next)/.test(line)) {
        asked = ASKS_MORE.test(line) ? 'more' : ASKS_DONE.test(line) ? 'done' : '';
        return;
      }
      const short = whole.split(' ').length < 5;
      const answered = was && short && (/\b(that's (it|all)|i'm (good|done|finished)|all done)\b/.test(whole) || (was === 'more' ? /^(no|nope|nah)\b/ : /^(yes|yeah|yep|yup)\b/).test(whole));
      // "Kharax, you're up" and "It's Goblin 2's turn" end the turn of whoever is still going.
      const call = /\b(you're up|you are up|your turn|is up)\b|'s turn$/.test(line) && !/\b(after|before|then|until|till|when|on|at|if|not)\b/.test(line);
      const near = call ? mentioned(words((clauses[index - 1] || '').split(' ').length < 5 ? (clauses[index - 1] || '') + clause + (clauses[index + 1] || '') : clause).map(w => typeof w === 'string' ? w.replace(/'s$/, '') : w), creatures) : [];
      const called = near.length > 0 && !near.some(c => c.name === actor);
      if (answered || called || !/\bnot\b|n't\b/.test(line) && DONE.some(end => end.test(line))) { if (!over) count++; over = true; return; }
      // Whoever still does something isn't done.
      if (over && /\b(wait|hold on|actually|one more|bonus action|not done|i (also|still|forgot)|before (i|that))\b/.test(whole)) { over = false; }
    });
    return over ? count : 0;
  }

  // ---- Conditions ----
  const STATES = [['Prone', /^prone$/], ['Grappled', /^grappled$/], ['Restrained', /^restrained$/], ['Stunned', /^stunned$/], ['Poisoned', /^poisoned$/], ['Frightened', /^frightened$/],
    ['Charmed', /^charmed$/], ['Blinded', /^blind(ed)?$/], ['Deafened', /^deaf(ened)?$/], ['Paralyzed', /^paraly[sz]ed$/], ['Petrified', /^petrified$/], ['Invisible', /^invisible$/],
    ['Incapacitated', /^incapacitated$/], ['Unconscious', /^(unconscious|asleep)$/]];
  // What puts a condition on whoever is named after it.
  const PUTS = /^(knock(s|ed|ing)?|push(es|ed)?|shov(e|es|ed)|trip(s|ped)?|make|makes|made|have|has|got|get|gets|keep|keeps|leaves?|puts?|render(s|ed)?|bash(es|ed)?|throw(s)?|threw|sweeps?|swept)$/;
  // "Goblin 2 is prone", "you're grappled", "he stands up". creatures: everyone it can be, as
  // [{ name }]. Gives [{ on, names, targets, nth }], the last word for each creature: `names` are the
  // conditions, of which an ending takes off the ones that are there.
  function conditions(text, { creatures = [], actor = '', settled = false } = {}) {
    const out = [], seen = new Map();
    let topic = [];
    const clauses = text.match(/[^.,?!;]+[.,?!;]*/g) || [];
    // Who the talk is about: whoever the actor does something to, or else the actor.
    const about = (ws, heard) => {
      const rest = mentioned(ws, creatures.filter(c => c.name !== actor));
      return !rest.length || rest.length > 1 && !rest.all && heard.some(c => c.name === actor) ? heard.filter(c => heard.length === 1 || c.name === actor) : rest;
    };
    clauses.forEach((clause, index) => {
      // "You're poisoned" can come out as "you're poison".
      const ws = words(clause.replace(/\b(are|is|you're|he's|she's|i'm) poison\b(?=\W*$)/i, '$1 poisoned')), line = ws.join(' ');
      if (!ws.length) return;
      const open = index === clauses.length - 1 && !/[.,?!;]\s*$/.test(clause) && !settled;
      const heard = mentioned(ws, creatures);
      const state = STATES.map(([name, word]) => ({ name, at: ws.findIndex((w, i) => typeof w === 'string' && word.test(w) && (w !== 'blind' || i === ws.length - 1)) })).filter(s => s.at >= 0);
      const talk = open || /\?/.test(clause) || /^(does|do|did|is|are|can|could|how|what|who|will|would|should)\b/.test(line)
        || /\b(if|when|while|until|unless|or|would|could|should|can|might|may|try|tries|trying|want|wants|immune|immunity|against|condition|conditions|save|saves|saving|dc|target|creatures?|anyone|last time|used to)\b/.test(line);
      const ended = /\b(no longer|not|isn't|aren't|ain't|stops being|stopped being|anymore|wears off|wore off|ends|ended|goes away|is over|is gone)\b/.test(line);
      let names = [], on = true, rise = null;
      if (state.length) { names = state.map(s => s.name); on = !ended; }
      else if (/\b(knock(s|ed)?|push(es|ed)?|shov(es|ed)) .*\b(over|to the ground|to the floor|on (his|her|their|its) (back|ass|butt))$|\bfalls? (over|to the ground|flat)\b/.test(line)) names = ['Prone'];
      else if (rise = /\b(stand|stands|standing|stood|get|gets|getting|got|jumps?) (right |straight )?(back )?up\b|\bback on (his|her|their|my|its) feet\b/.exec(line)) { names = ['Prone']; on = false; }
      else if (rise = /\b(breaks?|broke|breaking|gets?|got|wriggles?|slips?) (free|loose|out of (the|his|her|their|my|your|it))\b|\bbreaks? out\b|\bescapes? (the|his|her|their|my|your) (grapple|grip|web|net|vines?)\b|\blets? (go of|\w+ go)\b/.exec(line)) { names = ['Grappled', 'Restrained']; on = false; }
      else if (rise = /\b(wakes?|woke) (back )?up\b/.exec(line)) { names = ['Unconscious']; on = false; }
      if (!names.length || talk || /\b(don't|doesn't|didn't|never)\b/.test(line)) { if (heard.length) topic = about(ws, heard); return; }

      const at = state.length ? state[0].at : rise ? line.slice(0, rise.index).split(' ').length - 1 : ws.length;
      const verb = ws.findIndex((w, i) => i < at && typeof w === 'string' && PUTS.test(w));
      const me = /\b(i'm|i am|i get|i got|i fall|i stand|i jump|i break|i wake|i go|i'll (stand|get|break)|i'm gonna (stand|get|break)|i use .* (stand|get) up|me)\b/.test(line);
      let who = verb >= 0 && on ? mentioned(ws.slice(verb + 1), creatures) : [];
      const before = mentioned(ws.slice(0, at), creatures);
      const object = verb >= 0 && on && /^(him|her|it|them|that|you|this)$/.test(ws[verb + 1]);
      if (!who.length && !object) who = before.length || rise ? before : mentioned(ws.slice(at + 1), creatures);
      if (!who.length && !object && me) who = creatures.filter(c => c.name === actor);
      if (object) who = mentioned(ws.slice(0, verb), creatures.filter(c => c.name !== actor));
      if (!who.length) who = topic;
      if (!who.length && !on && /\b(he|she|it|they)\b/.test(line)) who = creatures.filter(c => c.name === actor);
      if (heard.length) topic = about(ws, heard);
      for (const targets of who.all ? who.map(one => [one]) : [[...who]]) {
        const key = on + names.join('/'), nth = (seen.get(key) || 0) + 1;
        seen.set(key, nth);
        // The last word about a creature counts: down and up again is up.
        for (let i = out.length - 1; i >= 0; i--) if (out[i].names.some(n => names.includes(n)) && out[i].targets.length === targets.length && out[i].targets.every((t, n) => t.name === targets[n].name)) out.splice(i, 1);
        out.push({ on, names, targets, nth });
      }
    });
    return out;
  }

  // ---- Saves against an area ----
  const NOUN = /^(a|the|an|dex|dexterity|con|constitution|wis|wisdom|str|strength|int|intelligence|cha|charisma|your|their|his|her|its|my|dc|death|to|that|roll|rolls|need|needs|spell|another|first|must|please)$/;
  // "Goblin 1 fails, 2 and 3 save, everyone else fails." creatures: who the area caught, as
  // [{ name }]. Gives a Map of name to "failed" or "succeeded".
  function saves(text, { creatures = [], settled = false } = {}) {
    const out = new Map();
    const parts = new Map(creatures.map(c => { const all = c.name.toLowerCase().match(/[a-z']+|\d+/g) || []; return [c, { number: /^\d+$/.test(all.at(-1)) ? +all.pop() : null, base: all.join('') }]; }));
    // "Goblin 1", "goblins 1 and 3", "the bugbear", and in a list also a bare "3".
    const naming = ws => {
      const got = new Set();
      let bases = null;
      for (let i = 0; i < ws.length; i++) {
        if (typeof ws[i] === 'number') {
          const listed = i === 0 || /^(and|number)$/.test(ws[i - 1]) || typeof ws[i - 1] === 'number';
          const which = creatures.filter(c => parts.get(c).number === ws[i] && (!bases || bases.has(parts.get(c).base)));
          if (listed && new Set(which.map(c => parts.get(c).base)).size === 1) got.add(which[0]);
          continue;
        }
        for (let n = 3; n > 0; n--) {
          const said = ws.slice(i, i + n);
          if (said.length < n || said.some(w => typeof w === 'number')) continue;
          const word = said.join(''), match = creatures.filter(c => alike(word, parts.get(c).base) || alike(word.replace(/s$/, ''), parts.get(c).base) || n === 1 && word.length > 3 && c.name.toLowerCase().split(/[\s-]+/).some(p => p.length > 3 && near(word.replace(/s$/, ''), p)));
          if (!match.length) continue;
          bases = new Set(match.map(c => parts.get(c).base));
          const next = ws[i + n] === 'too' || ws[i + n] === 'to' ? 2 : ws[i + n];
          const one = typeof next === 'number' ? match.filter(c => parts.get(c).number === next) : [];
          if (one.length === 1) { got.add(one[0]); ws[i + n] = '-'; }
          else if (match.length === 1 || /s$/.test(word) && !/s$/.test(parts.get(match[0]).base) && typeof next !== 'number') match.forEach(c => got.add(c));
          i += n - 1;
          break;
        }
      }
      return [...got];
    };
    let carry = [], last = [];
    const clauses = text.match(/[^.,?!;]+[.,?!;]*/g) || [];
    clauses.forEach((clause, index) => {
      const ws = words(clause);
      if (!ws.length || index === clauses.length - 1 && !/[.,?!;]\s*$/.test(clause) && !settled) return;
      const line = ws.join(' '), talk = /\?/.test(clause) || /\b(if|would|could|should|might|need|needs|have to|has to|make|roll|death|on a)\b.*\b(sav\w+|fail\w*)\b/.test(line) && !/\bmakes? (it|the|his|her|their|its)\b/.test(line);
      // Each outcome with the words in front of it.
      let from = 0, any = false;
      const marks = [];
      for (let i = 0; i < ws.length; i++) {
        const w = String(ws[i]), prev = String(ws[i - 1] ?? ''), next = String(ws[i + 1] ?? '');
        let result = null;
        const not = /^(doesn't|didn't|don't|not)$/.test(prev);
        if (/^(fail|fails|failed|failure)$/.test(w)) result = 'failed';
        else if (/^(saves|saved|save|safe|succeeds?|succeeded|success|passes|passed)$/.test(w) && !(/^sav|^safe/.test(w) && w !== 'saved' && (w === 'saves' ? /^(the|their|your|my|roll|death|dex|dexterity|con|wis|wisdom|str|strength)$/ : NOUN).test(prev)) && !(/^sa/.test(w) && /^(throws?|dc|for|or|against|half)$/.test(next))) result = 'succeeded';
        // "Goblin 2 saves" can come out as "Goblin 2 says".
        else if (w === 'says' && !next && typeof ws[i - 1] === 'number') result = 'succeeded';
        else if (/^(makes?|made)$/.test(w) && /^(it|the|his|her|their|its)$/.test(next) && (next === 'it' && i + 2 >= ws.length || /^sav/.test(String(ws[i + 2] ?? '')))) result = 'succeeded';
        else if (/^takes?$/.test(w) && /^(half|full|all)$/.test(next)) result = next === 'half' ? 'succeeded' : 'failed';
        if (!result) continue;
        if (w === 'pass' || not) result = result === 'failed' ? 'succeeded' : 'failed';
        marks.push({ i, result });
      }
      for (const [n, { i, result }] of marks.entries()) {
        const before = ws.slice(from, i), said = before.join(' ');
        from = i + 1;
        if (talk) continue;
        any = true;
        const nobody = /\b(nobody|no one|none|neither)\b/.test(said), flip = nobody ? (result === 'failed' ? 'succeeded' : 'failed') : result;
        const after = ws.slice(i + 1, marks[n + 1]?.i ?? ws.length), but = after.findIndex(w => /^(except|but)$/.test(w));
        let who = naming(before);
        const set = (list, value) => { for (const c of list) out.set(c.name, value); if (list.length) last = list; };
        const except = before.findIndex(w => /^(except|but)$/.test(w));
        if (nobody || /\b(every(one|body|thing)?|all|both|they|rest|others?)\b/.test(said) && !(who.length && except < 0 && !/\b(rest|others?|every\w*)\b/.test(said))) {
          const rest = /\b(else|rest|others?)\b/.test(said), spared = except >= 0 ? naming(before.slice(except)) : [];
          const all = rest ? creatures.filter(c => !out.has(c.name)) : /\bthey\b/.test(said) && !/\b(all|both)\b/.test(said) && (carry.length || last.length) ? (carry.length ? carry : last) : creatures.filter(c => !spared.includes(c));
          set(all, flip);
          set(spared, flip === 'failed' ? 'succeeded' : 'failed');
          if (but >= 0) set(naming(after.slice(but)), flip === 'failed' ? 'succeeded' : 'failed');
        } else {
          if (carry.length && (who.length ? /^(and|\d+|-)/.test(said) || clauses[index - 1] && !/[.?!;]\s*$/.test(clauses[index - 1]) : true)) who = [...new Set([...carry, ...who])];
          if (!who.length && (n === marks.length - 1 || after[0] === 'for')) { who = naming(after); if (who.length) from = marks[n + 1]?.i ?? ws.length; }
          if (!who.length && /\b(he|she|it|that|that's|also|too)\b/.test(said + ' ' + after.join(' '))) who = last;
          set(who, flip);
        }
        carry = [];
      }
      if (!any) { const named = naming(ws); if (named.length) carry = /\?/.test(clause) || !carry.length || /[.?!;]\s*$/.test(clauses[index - 1] || '') ? named : [...carry, ...named]; }
    });
    return out;
  }
  // ---- Creatures that are described, not named ----
  const HEADS = 'bad guy|big bad|guy|one|dude|man|fella|fellow|creature|enemy|target|monster|thing|person|boy|ally|friend';
  const BIG = 'biggest|bigger|big|largest|larger|large|huge|giant|massive', TOUGH = 'strongest|stronger|strong|toughest|tougher|tough|beefiest|beefy|scariest|scary|main';
  const SMALL = 'smallest|smaller|small|littlest|little|tiniest|tiny|weakest|weaker|weak', HURT = 'hurt|wounded|injured|bloodied|bloody|damaged|dying';
  const PERSON = /\b(bad guy|guy|dude|man|fella|fellow|person|boy)\b/i;
  const ME = /^(me|myself|you|yourself)\b/i, THEM = /^(him|her|it|them|himself|herself|itself)\b/i;
  // Squares between two tokens: 0 is side by side. A tiny creature still has a square.
  const gap = (a, b) => Math.max(Math.abs(a.place.x - b.place.x), Math.abs(a.place.y - b.place.y)) - (Math.max(1, a.place.size) + Math.max(1, b.place.size)) / 2;
  const lowest = (list, value, within) => { const least = Math.min(...list.map(value)); return list.filter(one => value(one) - least < within); };
  function beside(anchor, list, nearest) {
    const placed = anchor?.place ? list.filter(one => one.place) : [];
    if (!placed.length) return [];
    const touching = placed.filter(one => gap(anchor, one) < 0.5);
    if (touching.length && !nearest) return touching;
    // Nobody is right beside: only someone who is clearly the closest, within 15 feet, is meant.
    const close = lowest(placed, one => gap(anchor, one), nearest ? 0.5 : 1);
    return nearest || close.length === 1 && gap(anchor, close[0]) < 3.5 ? close : [];
  }
  const SIZES = ['tiny', 'small', 'medium', 'large', 'huge', 'gargantuan'];
  const bulk = one => Math.max(...(String(one.size || '').toLowerCase().match(/[a-z]+/g) || []).map(size => SIZES.indexOf(size)), one.place?.size > 1.5 ? Math.round(one.place.size) + 1 : -1);
  // The one that stands out: `more` says how clearly one beats another.
  const standout = (list, more) => list.filter(one => list.every(other => other === one || more(one, other)));
  function mighty(list, adjective) {
    const small = new RegExp('^(' + SMALL + ')$').test(adjective), turn = more => small ? (a, b) => more(b, a) : more;
    const size = standout(list, turn((a, b) => bulk(b) >= 0 && bulk(a) > bulk(b)));
    const power = standout(list, turn((a, b) => a.max && b.max ? a.max >= b.max * 1.5 && !(a.challenge < b.challenge) : a.challenge > b.challenge * 1.5));
    // "Big" is what the table sees, "tough" is the stat block. When they point at two creatures, both are asked about.
    const looks = new RegExp('^(' + BIG + '|small\\w*|little|littlest|tin\\w+)$').test(adjective);
    const best = looks ? [...new Set([...size, ...power])] : power.length ? power : size;
    if (best.length || list.some(one => bulk(one) < 0)) return best;
    // Three goblins and two ogres: "the little guy" is one of the goblins.
    return lowest(list, small ? bulk : one => -bulk(one), 1);
  }
  // Puts names where a creature was only described: "the guy in front of me", "the target next to
  // Selene", "the big guy", "the hurt one", "the one I just hit". foes and friends: who can be meant,
  // as [{ name, place: { x, y, size } in squares, size, challenge,
  // hp, max, role: their class, conditions: [names] }]. actor is one of the
  // friends. struck: who the actor hit last. hitBy(name): who hit them last. hits(name): who they hit last. settled: descriptions
  // already answered, by key. Gives { text, found: [{ key, said, names }] }: one name, a few with "or"
  // between them, or "somebody" when nobody fits, which the DM is asked about.
  function pointed(text, { foes = [], friends = [], actor = '', enemyTurn = false, struck = '', hitBy = () => '', hits = () => '', settled = new Map() } = {}) {
    const everyone = [...friends, ...foes], self = friends.find(one => one.name === actor), found = [], seen = new Map();
    const kinds = [...new Set(everyone.flatMap(one => { const plain = one.name.toLowerCase().replace(/\s+\d+$/, ''); return [plain, ...plain.split(/[^a-z']+/).filter(word => word.length > 3)]; }))]
      .sort((a, b) => b.length - a.length).map(word => word.replace(/[^a-z' ]/g, '.'));
    const head = '(' + [HEADS, ...kinds].join('|') + ')', adjectives = '((?:(?:really|very|' + [BIG, TOUGH, SMALL, HURT].join('|') + ')\\s+)*)';
    const link = "(?:(?:that's|that is|who's|who is|that|which is|is|right|just|directly|standing|sitting|over|up|all)\\s+)*";
    const anchor = "([a-z'’]+(?:\\s+[a-z0-9'’]+){0,3})";
    const near = '(in front of|next (?:to|two|too|2)|besides?|adjacent to|behind|by|near|close to|closest to|nearest to|nearest|on top of|on|attacking|fighting)';
    const the = '\\b(?:the|that|this)\\s+';
    // Whoever `words` starts with, and how much of it that took.
    const whose = said => {
      if (ME.test(said)) return { one: self, length: said.match(ME)[0].length };
      if (THEM.test(said)) return enemyTurn ? { one: self, length: said.match(THEM)[0].length } : null;
      const parts = said.split(/(\s+)/), skip = /^(the|our)$/i.test(parts[0]) ? 2 : 0;
      let best = null;
      for (let n = skip + 1; n <= parts.length; n += 2) {
        const who = mentioned(words(parts.slice(skip, n).join('')).map(word => typeof word === 'string' ? word.replace(/'s$/, '') : word), everyone);
        if (who.length === 1 && (!best || who[0] !== best.one)) best = { one: who[0], length: parts.slice(0, n).join('').length };
        // "Goblin 2" takes its number along.
        else if (best && who.length === 1 && /^\d+$/.test(parts[n - 1])) best.length = parts.slice(0, n).join('').length;
      }
      return best;
    };
    const scope = (before, kind) => {
      const line = before.split(/[.?!;]/).at(-1);
      let list = MENDS.test(line.toLowerCase()) || /\b(give|gives|bless)\b/i.test(line) ? friends.filter(one => one !== self) : foes;
      if (kind && !new RegExp('^(' + HEADS + ')$', 'i').test(kind)) return list.filter(one => one.name.toLowerCase().includes(kind.toLowerCase()));
      // "I attack the goblin. The one in front of me."
      const last = before.match(/([^.?!;]*)[.?!;,]\s*$/)?.[1], group = last ? mentioned(words(last), list) : [];
      return group.length > 1 ? list.filter(one => group.includes(one)) : list;
    };
    const describe = (list, said) => {
      for (const word of (said || '').toLowerCase().match(/[a-z]+/g) || []) {
        if (list.length < 2 || /^(really|very)$/.test(word)) continue;
        if (new RegExp('^(' + HURT + ')$').test(word)) {
          const half = list.filter(one => one.max && one.hp <= one.max / 2);
          list = half.length ? half : list.filter(one => one.max && one.hp < one.max);
        } else list = mighty(list, word);
      }
      return list;
    };
    // `pick` gives who a match means, or null to leave the words alone.
    const swap = (pattern, pick) => {
      text = text.replace(new RegExp(pattern, 'gi'), (...match) => {
        const whole = match[0], at = match.findIndex((part, i) => i && typeof part === 'number'), before = match[at + 1].slice(0, match[at]);
        const got = pick(match, before, match[at + 1].slice(match[at] + whole.length));
        if (!got) return whole;
        // "The guy next to Lark" is a person before it is Lark's owl.
        const people = PERSON.test(got.kind === undefined ? whole : match.find(part => PERSON.test(part)) || '') ? got.list.filter(one => !one.pet) : [];
        if (people.length) got.list = people;
        const said = whole.slice(0, got.length ?? whole.length), id = said.toLowerCase(), nth = (seen.get(id) || 0) + 1, key = id + '/' + nth;
        seen.set(id, nth);
        const names = settled.get(key) || (got.of.length === 1 ? got.of : got.list.length < got.of.length ? got.list : []).map(one => one.name);
        found.push({ key, said, names });
        return (names.join(got.all ? ' and ' : ' or ') || (got.kind ? 'the ' + got.kind : 'somebody')) + whole.slice(said.length);
      });
    };
    const generic = kind => new RegExp('^(' + HEADS + ')$', 'i').test(kind || 'one') ? '' : kind;
    // "The guy in front of me, Goblin 2": the name says it better.
    const named = (after, list) => { const next = after.match(/^\s*,\s*([^.,?!;]*)/)?.[1]; return next && next.split(/\s+/).length < 4 && mentioned(words(next), list).length === 1; };

    // "The cleric" is whoever plays one, unless a creature is called that.
    for (const one of everyone) {
      const role = one.role?.toLowerCase().match(/[a-z]+/)?.[0];
      if (!role || everyone.some(other => other !== one && other.role?.toLowerCase().startsWith(role) || other.name.toLowerCase().includes(role))) continue;
      text = text.replace(new RegExp('\\b(?:the|our|your)\\s+' + role + "(?=[.,?!;]|'s|\\s|$)", 'gi'), said => { found.push({ key: said.toLowerCase(), said, names: [one.name] }); return one.name; });
    }
    swap('(?:' + the + adjectives + head + '\\s+' + link + '|\\b(?:whoever|whatever)(?:\\s+is|[\'’]s)?\\s+' + link + ')' + near + '\\s+' + anchor, ([whole, adjective, kind, how, tail], before, after) => {
      const who = whose(tail);
      if (!who) return null;
      const length = whole.length - tail.length + who.length, of = scope(before, kind).filter(one => one !== who.one);
      // Behind someone else is further along the same line.
      if (/^behind$/i.test(how) && self?.place && who.one?.place && who.one !== self) {
        const to = who.one.place, dx = to.x - self.place.x, dy = to.y - self.place.y, long = Math.hypot(dx, dy) || 1;
        const past = one => one.place ? ((one.place.x - to.x) * dx + (one.place.y - to.y) * dy) / long : 0, aside = one => Math.abs((one.place.x - to.x) * dy - (one.place.y - to.y) * dx) / long;
        const back = of.filter(one => past(one) > 0.5 && aside(one) <= past(one) / 2);
        return { list: describe(back.length ? lowest(back, past, 1) : [], adjective), of, length, kind: generic(kind) };
      }
      if (named(whole.slice(length) + after, of)) return { list: [], of: [], length };
      return { list: describe(beside(who.one, of, /^(closest|nearest)/i.test(how)), adjective), of, length, kind: generic(kind) };
    });
    swap(the + '(closest|nearest|furthest|farthest)(?:\\s+' + head + ')?(?:\\s+(?:to|from)\\s+' + anchor + ')?(?=\\W|$)', ([whole, how, kind, tail], before) => {
      const who = tail ? whose(tail) : { one: self, length: 0 };
      if (!who) return null;
      const of = scope(before, kind).filter(one => one !== who.one), placed = who.one?.place ? of.filter(one => one.place) : [];
      return { list: /^[cn]/i.test(how) ? beside(who.one, of, true) : placed.length ? lowest(placed, one => -gap(who.one, one), 0.5) : [], of, length: whole.length - (tail?.length || 0) + who.length, kind: generic(kind) };
    });
    swap(the + head + "\\s+(?:(?:that's|that is|who's|who is|over|way)\\s+)*(closest|nearest|furthest away|farthest away|furthest|farthest|in the back)(?=\\W|$)", ([, kind, how], before) => {
      const of = scope(before, kind).filter(one => one !== self), placed = self?.place ? of.filter(one => one.place) : [];
      return { list: /^[cn]/i.test(how) ? beside(self, of, true) : placed.length ? lowest(placed, one => -gap(self, one), 0.5) : [], of, kind: generic(kind) };
    });
    // "Both goblins next to me", "all three goblins".
    swap('\\b(both|all|all of)(?:\\s+(?:of\\s+)?(?:the|those|these))?(?:\\s+(two|three|four|five|six|[2-6]))?\\s+' + adjectives + head + 's(?=\\W|$)(?:\\s+' + link + near + '\\s+' + anchor + ')?', ([whole, how, count, adjective, kind, , tail], before) => {
      const who = tail && whose(tail), want = how.toLowerCase() === 'both' ? 2 : count && words(count)[0], kindred = scope(before, kind);
      const list = describe(who ? beside(who.one, kindred.filter(one => one !== who.one), false) : kindred, adjective), length = tail ? whole.length - tail.length + (who ? who.length : 0) : whole.length;
      if (list.length < 2 || want && list.length !== want || tail && !who) return null;
      return { list, of: [...list, null], length, all: true };
    });
    // "The guy between me and Selene": on the way from one to the other.
    swap(the + adjectives + head + '\\s+' + link + "between\\s+([a-z'’]+(?:\\s+[a-z0-9'’]+){0,2}?)\\s+and\\s+" + anchor, ([whole, adjective, kind, first, tail], before) => {
      const a = whose(first)?.one, b = whose(tail);
      if (!a || !b?.one || a === b.one) return null;
      const of = scope(before, kind).filter(one => one !== a && one !== b.one), far = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
      const along = one => far(a.place, one.place) + far(one.place, b.one.place) - far(a.place, b.one.place);
      const placed = a.place && b.one.place ? of.filter(one => one.place && along(one) < 1) : [];
      return { list: describe(placed, adjective), of, length: whole.length - tail.length + b.length, kind: generic(kind) };
    });
    // "The one Kharax hit."
    swap(the + head + "\\s+(?:that\\s+)?([a-z'’]+(?:\\s+[a-z'’]+)?)\\s+(?:just\\s+|already\\s+)?(?:hit|attacked|shot|stabbed|hurt)(?=\\W|$)", ([, kind, name], before) => {
      const who = /^(i|you|that|who|just|already)\b/i.test(name) ? null : whose(name)?.one;
      if (!who || who === self) return null;
      const of = scope(before, kind), last = hits(who.name);
      return { list: of.filter(one => one.name === last), of, kind: generic(kind) };
    });
    swap(the + head + "\\s+(?:(?:that|who)\\s+)?(?:just\\s+|already\\s+)?(?:hit|attacked|shot|stabbed|bit|hurt|got)\\s+" + anchor, ([whole, kind, tail], before) => {
      const who = whose(tail);
      if (!who) return null;
      const of = scope(before, kind), name = hitBy(who.one?.name);
      return { list: of.filter(one => one.name === name), of, length: whole.length - tail.length + who.length, kind: generic(kind) };
    });
    // On the map as the table sees it: "the goblin on the left", "the leftmost one".
    const SIDES = { left: one => one.place.x, right: one => -one.place.x, top: one => one.place.y, bottom: one => -one.place.y };
    const edge = (kind, side, before) => {
      const of = scope(before, kind).filter(one => one !== self), placed = of.filter(one => one.place);
      return { list: placed.length === of.length && of.length ? lowest(placed, SIDES[side.toLowerCase()], 0.5) : [], of, kind: generic(kind) };
    };
    swap(the + head + "\\s+(?:(?:that's|who's|that is|who is|all|way|over|far)\\s+)*(?:(?:on|to|at|in)\\s+the\\s+)(?:far\\s+)?(left|right|top|bottom)(?=\\W|$)(?!\\s+(?:of|side of)\\b)", ([, kind, side], before) => edge(kind, side, before));
    swap(the + '(?:far\\s+)?(left|right|top|bottom)(?:most|\\s?-?most)?\\s+' + head + '(?=\\W|$)', ([, side, kind], before) => edge(kind, side, before));
    // "The goblin to the left of Selene."
    swap(the + head + '\\s+' + link + '(?:to|on)\\s+the\\s+(left|right)(?:\\s+side)?\\s+of\\s+' + anchor, ([whole, kind, side, tail], before) => {
      const who = whose(tail);
      if (!who?.one) return null;
      const of = scope(before, kind).filter(one => one !== who.one), way = side.toLowerCase() === 'left' ? -1 : 1;
      return { list: beside(who.one, of.filter(one => one.place && who.one.place && (one.place.x - who.one.place.x) * way > 0.5), false), of, length: whole.length - tail.length + who.length, kind: generic(kind) };
    });
    // Health and conditions: "whoever is hurt the most", "the healthy one", "the prone goblin".
    const share = one => one.max ? one.hp / one.max : 1;
    swap("(?:" + the + head + "\\s+|\\bwhoever\\s*)(?:(?:that's|that is|who's|who is|is|'s)\\s+)?(?:hurt the most|(?:the )?most (?:hurt|wounded|injured|damaged)|(?:the )?lowest(?: on (?:health|hp|hit points))?|(?:with )?the (?:lowest|least) (?:health|hp|hit points))(?=\\W|$)", ([, kind], before) => {
      const of = scope(before, kind); return { list: lowest(of.filter(one => one.max), share, 0.01), of, kind: generic(kind) };
    });
    swap(the + '(?:most (?:hurt|wounded|injured)|lowest(?: health| hp)?)\\s+' + head + '(?=\\W|$)', ([, kind], before) => {
      const of = scope(before, kind); return { list: lowest(of.filter(one => one.max), share, 0.01), of, kind: generic(kind) };
    });
    swap(the + '(?:healthiest|healthy|fresh|unhurt|uninjured|undamaged|full health)\\s+' + head + '(?=\\W|$)', ([, kind], before) => {
      const of = scope(before, kind), whole = of.filter(one => one.max && one.hp >= one.max); return { list: whole.length ? whole : lowest(of.filter(one => one.max), one => -share(one), 0.01), of, kind: generic(kind) };
    });
    const STATES = [...new Set(everyone.flatMap(one => one.conditions || []).map(name => name.toLowerCase().match(/[a-z]+/)?.[0]).filter(Boolean))];
    if (STATES.length) {
      const having = (state, kind, before) => { const of = scope(before, kind); return { list: of.filter(one => (one.conditions || []).some(name => name.toLowerCase().startsWith(state.toLowerCase()))), of, kind: generic(kind) }; };
      swap(the + '(' + STATES.join('|') + ')\\s+' + head + '(?=\\W|$)', ([, state, kind], before) => having(state, kind, before));
      swap(the + head + "\\s+(?:that's|that is|who's|who is)\\s+(?:still\\s+)?(" + STATES.join('|') + ')(?=\\W|$)', ([, kind, state], before) => having(state, kind, before));
    }
    const again = (kind, before) => { const of = scope(before, kind); return { list: of.filter(one => one.name === struck), of, kind: generic(kind) }; };
    swap('\\b(?:(?:the|that|this)\\s+)?same\\s+' + head + '(?=\\W|$)', ([, kind], before) => again(kind, before));
    swap(the + head + '\\s+(?:that\\s+)?(?:i|you)\\s+(?:just\\s+|already\\s+)?(?:hit|attacked|shot|stabbed|hurt|got)(?:\\s+(?:before|earlier|already|last (?:time|turn|round)))?(?=\\W|$)', ([, kind], before) => again(kind, before));
    swap('\\b(?:him|her|it)(?=\\s+again\\b)', (match, before) => struck && !mentioned(words(before), foes).length ? again('', before) : null);
    swap(the + 'other\\s+' + head + '(?=\\W|$)', ([, kind], before) => {
      const of = scope(before, kind), said = mentioned(words(before), foes), last = said.length === 1 ? said[0].name : struck;
      return last && of.some(one => one.name === last) ? { list: of.filter(one => one.name !== last), of, kind: generic(kind) } : null;
    });
    swap(the + head + "\\s+(?:that's|that is|who's|who is)\\s+(?:already\\s+|almost\\s+|nearly\\s+|pretty\\s+|really\\s+)*(" + HURT + '|dead)(?=\\W|$)', ([, kind], before) => {
      const of = scope(before, kind); return { list: describe(of, 'hurt'), of, kind: generic(kind) };
    });
    swap(the + '(?:(?:really|very)\\s+)?((?:(?:' + [BIG, TOUGH, SMALL, HURT].join('|') + ')\\s+)+)' + head + '(?=\\W|$)', ([, adjective, kind], before, after) => {
      const of = scope(before, kind);
      return named(after, of) ? null : { list: describe(of, adjective), of, kind: generic(kind) };
    });
    swap(the + '(?:big bad|boss|leader|chief)(?=\\W|$)', (match, before) => { const of = scope(before, ''); return { list: describe(of, 'tough'), of }; });
    return { text, found };
  }

  // ---- Companions ----
  // "Lark's cannon", "the turret", "her familiar" and "the owl", as the companion's own name.
  // pets: [{ name, owner }]. owners: every player's name, so a companion nobody knows of is asked
  // about instead of landing on its owner. me: who "my" is. taken: the names of the other creatures,
  // and loose: whether "the owl" counts too, which is only right when no enemy could be meant.
  const CANNON = /\b(cannon|turret|ballista|flamethrower|protector)\b/i, GUN = ['cannon', 'canon', 'turret'];
  const KIN = ['familiar', 'companion', 'pet', 'summon', 'critter'], NOT_NAME = /^(the|of|and|or|old|big|sir|mrs?|von|der|one|two|a|an)$/;
  const LOOKS = '(?:(?:poor|little|small|tiny|big|giant|stupid|pet|animal|summoned|new|magic|magical|spectral)\\s+)*';
  // Followed by one of these, it is the one doing something.
  const ACTS = /^\s+(attacks?|bites?|claws?|hits|swings?|shoots?|fires|moves?|goes|charges?|lunges?|casts?|uses?|flies|gives|grants|lets)\b/i;
  function companions(text, { pets = [], owners = [], me = '', taken = [], loose = true } = {}) {
    const wordsOf = name => name.toLowerCase().match(/[a-z']+/g) || [];
    const known = pets.map(pet => ({ ...pet, own: wordsOf(pet.name).filter(word => word.length > 2 && !NOT_NAME.test(word) && !TYPES.includes(word)), gun: CANNON.test(pet.name) }));
    const fits = (list, said) => {
      let best = [], score = 0;
      for (const pet of list) {
        const s = said.reduce((n, word) => n + (pet.own.includes(word) ? 2 : (pet.gun ? GUN : KIN).includes(word) ? 1 : 0), 0);
        if (s > score) { score = s; best = [pet]; } else if (s && s === score) best.push(pet);
      }
      return best;
    };
    const nouns = [...new Set([...known.flatMap(pet => pet.own), ...GUN, ...KIN])].sort((a, b) => b.length - a.length).join('|');
    const noun = '(' + LOOKS + '(?:' + nouns + ')(?:\\s+(?:' + nouns + '))*)(?![a-z])', said = part => part.toLowerCase().match(/[a-z']+/g);
    const full = known.map(pet => pet.name).sort((a, b) => b.length - a.length).map(name => name.replace(/[^\p{L}\p{N} ]/gu, '.')).join('|');
    const some = list => list.map(pet => pet.name).join(' or ');
    // "Lark's" or "Larks", with the rest of a longer name before it.
    const owned = new RegExp("\\b((?:[a-z]+\\s+){0,2}?)([a-z]+['’]?s|my)\\s+(" + (full ? '(?:' + full + ')|' : '') + noun + ')', 'gi');
    text = text.replace(owned, (whole, before, whose, thing) => {
      const mine = /^my$/i.test(whose), stem = whose.toLowerCase().replace(/['’]?s$/, '');
      const owner = mine ? me : /^(it|he|she|that|who|what|there|let|hit|attack|take|this|his)$/.test(stem) ? '' : owners.find(name => wordsOf(name).some(word => word.length > 2 && alike(stem, word)));
      if (!owner) return whole;
      const theirs = known.filter(pet => pet.owner === owner), exact = known.find(pet => pet.name.toLowerCase() === thing.toLowerCase());
      const found = exact ? [exact] : fits(theirs, said(thing));
      const lead = before.replace(/(?:[a-z]+\s+)+$/i, all => { const parts = all.trim().split(/\s+/); while (!mine && parts.length && wordsOf(owner).some(word => word.length > 2 && alike(parts.at(-1).toLowerCase(), word))) parts.pop(); return parts.length ? parts.join(' ') + ' ' : ''; });
      if (found.length) return lead + some(found);
      const other = fits(known, said(thing));
      return mine ? whole : lead + (other.length ? some(other) : 'somebody');
    });
    if (!loose || !known.length) return text;
    // A short name such as "owl" also counts without "the". Longer ones are found by `mentioned`.
    const busy = new Set(taken.flatMap(wordsOf)), short = [...new Set(known.flatMap(pet => pet.own))].filter(word => word.length < 4 && !busy.has(word));
    const plainly = new RegExp('\\b(?:(?:the|that|this|your|his|her|their)\\s+' + noun + (short.length ? '|(' + short.join('|') + ')(?![a-z])' : '') + ')', 'gi');
    // Names already in full stay as they are.
    return text.split(new RegExp('(' + full + ')', 'gi')).map((piece, i, all) => i % 2 ? piece : piece.replace(plainly, (whole, thing, brief, at) => {
      const got = said(thing || brief), rest = piece.slice((typeof brief === 'number' ? brief : at) + whole.length) + (all[i + 1] || '');
      if (ACTS.test(rest) || got.some(word => busy.has(word))) return whole;
      const found = fits(known, got);
      return found.length ? some(found) : whole;
    })).join('');
  }

  // ---- Attacks on someone else's turn ----
  // "Kharax gets an opportunity attack" on the ogre's turn: what follows is Kharax's until that hit
  // is over. theirs: the names on the side whose turn it is not; ours: the side whose turn it is.
  // Gives { text, asides: [{ by, text }] }, where text is what is left for the turn itself and by is
  // empty when nobody said who attacks.
  const REACTS = /\b(opportunity attack|attack of opportunity|(opportunity|reaction) (to )?(attack|hit|swing|strike))\b/;
  function asides(text, { theirs = [], ours = [], enemyTurn = false } = {}) {
    const rows = names => names.map(name => ({ name })), kept = [], out = [];
    let now = null;
    for (const clause of text.match(/[^.?!;,]+[.?!;,]*/g) || []) {
      const ws = words(clause), line = ws.join(' ');
      if (REACTS.test(line)) {
        const by = mentioned(ws.slice(0, ws.findIndex(w => /^(opportunity|attack|reaction)$/.test(w))), rows([...theirs, ...ours]));
        const talk = /\b(provoke\w*|without|no|not|avoid|don't|doesn't|disengage\w*)\b/.test(line) || /^(does|do|did|is|are|can|would|will)\b/.test(line);
        // A player on a monster's turn just says "I get an opportunity attack".
        const reacts = by.length ? by.every(one => theirs.includes(one.name)) : enemyTurn && /\b(i|i'll|my|you|he|she|they)\b/.test(line);
        if (!talk && reacts) { now = { by: by.length === 1 ? by[0].name : '', text: clause, over: false }; out.push(now); continue; }
      }
      if (now) {
        // The creature whose turn it is goes on, or the hit is over and this doesn't correct it.
        const blow = ws.findIndex(w => /^(attack\w*|hits|swing\w*|shoot\w*|stab\w*|target\w*|bite\w*|claw\w*|cast\w*|goes)$/.test(w));
        const goesOn = blow > 0 && mentioned(ws.slice(0, blow), rows([...ours, ...theirs])).some(one => ours.includes(one.name)) || blow >= 0 && mentioned(ws.slice(blow + 1), rows([...ours, ...theirs])).some(one => theirs.includes(one.name));
        const more = MARK.test(ws[0]) || REPAIR.test(ws[0]) || ws.every(w => typeof w === 'number' || FILLER.has(w)) || /^(plus|and) \d/.test(line) || /^(to|on|against)\b/.test(line);
        if (goesOn || now.over && !more) now = null;
        else { now.text += clause; now.over ||= /\bdamages?\b/.test(line) || ws.some((w, i) => TYPES.includes(w) && typeof ws[i - 1] === 'number') || /\bmiss(es|ed)?\b/.test(line); continue; }
      }
      kept.push(clause);
    }
    return { text: kept.join(''), asides: out.map(({ by, text }) => ({ by, text })) };
  }

  // ---- Names said the way this group says them ----
  const plain = text => String(text).toLowerCase().replace(/[’]/g, "'").replace(/'s\b/g, '').replace(/[^a-z]/g, '');
  // Words the game needs, which no name may take over.
  const TAKEN = new Set([...ONES, ...Object.keys(TENS), ...TYPES, ...Object.keys(SOUNDS), ...FILLER, ...("attack attacks hit hits miss misses damage does do heal heals healing takes take cast casts web on now get gets got for you your they he she him her "
    + "them we us me who what the this next turn goblin save saves saved fail fails prone up down go going gonna with from in out not dead").split(' ')]);
  // Said in the places a name comes up: after a verb, in a question and at the start.
  const TEACH = [/\battacks? (.+?) (?:no[wt]|does)\b/i, /\b(?:does|is|this) (.+?) (?:gets?|got) (?:hit|it)\b/i, /\b(?:hit|it) (\S+(?: \S+){0,2}?) takes?\b/i, /\bdamages? (\S+(?: \S+){0,2}?) (?:is|has) up\b/i];
  // "I attack Kharax now. Does Kharax get hit? Kharax takes ten damage. Kharax is up next." Gives
  // how each came out.
  function spellings(text) {
    const flat = text.replace(/[.,?!;]/g, ' ').replace(/\s+/g, ' ');
    return TEACH.map(line => plain(flat.match(line)?.[1] || '')).filter(heard => heard.length > 2 && heard.length < 25 && !TAKEN.has(heard));
  }
  const BEFORE = /^(hits?|hitting|attacks?|attacking|shoots?|stabs?|smash(es)?|swings?|bites?|slash(es)?|heals?|healing|on|at|to|okay)$/;
  const AFTERWARDS = /^(takes?|gets?|is|stands?|fails?|saves?|falls?|breaks?|you're|casts?|uses?|attacks?|heals?)\b/;
  // Puts taught names back into the timed words. book: [{ name, heard: [spelling] }]. A name can
  // come out as several words, and with a full stop inside it. others: the names of everyone else,
  // which stay as they are.
  function respell(timed, book, others = []) {
    if (!book.length) return timed;
    const known = book.map(({ name, heard }) => ({ name, forms: [...new Set(heard)].map(form => ({ form, sound: sound(form) })) }));
    const keep = new Set(others.map(plain)), out = [];
    for (let i = 0; i < timed.length;) {
      let best = null;
      for (let n = Math.min(3, timed.length - i); n > 0; n--) {
        const some = timed.slice(i, i + n), parts = some.map(word => plain(word[2]));
        if (parts.some(part => !part || keep.has(part)) || parts.every(part => TAKEN.has(part)) || n > 1 && (TAKEN.has(parts[0]) && parts[0] !== 'then' || TAKEN.has(parts[n - 1]))) continue;
        const said = parts.join(''), like = sound(said);
        // Where a name belongs, a rougher match will do.
        const floor = !/^(the|a|an|my|your|this|that|his|her|their)$/.test(plain(timed[i - 1]?.[2] || '')) && (BEFORE.test(plain(timed[i - 1]?.[2] || '')) || AFTERWARDS.test((timed[i + n]?.[2] || '').toLowerCase())) ? 0.66 : 0.84;
        for (const { name, forms } of known) for (const { form, sound: other } of forms) {
          const score = said === form ? 1 : said.length > 4 && form.length > 4 ? Math.max(share(said, form), share(like, other) * 0.95) : 0;
          if (score >= floor && (!best || score > best.score)) best = { score, n, name };
        }
      }
      if (!best) { out.push(timed[i++]); continue; }
      const end = timed[i + best.n - 1], tail = end[2].match(/(?:['’]s)?[.,?!;]*$/)[0];
      out.push([timed[i][0], end[1], best.name + tail]);
      i += best.n;
    }
    return out;
  }
  return { read, mends, words, mentioned, abilities, fit, ends, conditions, saves, spellings, respell, pointed, asides, companions };
})();
if (typeof module !== 'undefined') module.exports = tableTalk;

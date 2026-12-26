// Turns what was said during one turn into the hits that creature dealt.
// The whole turn is read again whenever more words arrive, so a later "wait, 9" simply changes the answer.
const tableTalk = (() => {
  const ONES = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
  const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
  const TYPES = 'acid bludgeoning cold fire force lightning necrotic piercing poison psychic radiant slashing thunder'.split(' ');
  const SOUNDS = { well: 12, while: 12, hen: 10, hand: 10, ate: 8, eat: 8, levin: 11, leaven: 11, tin: 10, sex: 6, won: 1, too: 2, for: 4, and: 10, livin: 11, tevin: 7, kevin: 7, heaven: 7, fix: 6, sick: 6, sects: 6, aid: 8, nein: 9, fine: 9, find: 9, mine: 9, can: 10, tan: 10 };
  const MARK = /^(so|totals?|wait|weight|actually|sorry|oops|no|make|meant|correction)$/;
  const FILLER = new Set("a an and is it that that's thats it's its for i got get have uh um okay ok so total totals at s wait no actually sorry oops oh make meant alright right well just of damage points then with my roll rolled natural dirty".split(' '));

  function words(clause) {
    const raw = clause.toLowerCase().replace(/[’]/g, "'").replace(/-/g, ' ').match(/[a-z']+|\d+/g) || [];
    const out = [];
    for (const w of raw) {
      const n = /^\d+$/.test(w) ? +w : ONES.includes(w) ? ONES.indexOf(w) : TENS[w];
      const last = out.at(-1);
      if (n === undefined) {
        if (w === 'hundred' && typeof last === 'number' && last < 10) out[out.length - 1] = last * 100;
        else if (w === 'hundred' && last === 'a') out[out.length - 1] = 100;
        else out.push(w);
      } else if (typeof last === 'number' && !/^\d+$/.test(w) && n < 10 && n && last % 10 === 0 && last >= 20 && last < 100) out[out.length - 1] = last + n;
      else out.push(n);
    }
    // "Hits" by itself is easily heard as "hints".
    return out.map(w => w === 'hints' ? 'hits' : w);
  }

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
  const sound = w => w.replace(/'/g, '').replace(/ph/g, 'f').replace(/([kgct])h/g, '$1').replace(/ck|c|q/g, 'k').replace(/x/g, 'ks')
    .replace(/[aeiouy]+/g, 'a').replace(/(.)\1+/g, '$1');
  // Only the consonants, so "cobble" finds Kobold and "Hopkoplin" finds Hobgoblin.
  const bones = w => sound(w).replace(/a/g, '');
  const blunt = w => w.replace(/[bpgkdtvfzs]/g, c => ({ b: 'p', g: 'k', d: 't', v: 'f', z: 's' })[c] || c);
  function boned(a, b) {
    if (a.length < 5 || b.length < 5) return false;
    const x = bones(a), y = bones(b);
    return (y.length > 3 && x === y) || (x.length > 2 && y.length === x.length + 1 && y.startsWith(x)) || (y.length > 4 && blunt(x) === blunt(y));
  }
  function alike(a, b) {
    if (near(a, b) || boned(a, b)) return true;
    const x = sound(a), y = sound(b);
    return b.length > 4 && x[0] === y[0] && (x === y || (y.length > 5 && Math.abs(x.length - y.length) < 2 && distance(x, y) < 2));
  }

  // Every enemy a clause could mean: "goblin 2" is one, "the goblin" is all of them.
  function mentioned(ws, enemies) {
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
          if (after === 'too' || (after === 'to' && i + n + 1 === ws.length)) after = 2;
          s = Math.max(s, number === null ? 4 : after === number ? 5 : typeof after === 'number' && enemies.some(e => e.name.endsWith(' ' + after)) ? 0 : 2);
        }
        if (typeof ws[i] === 'string' && parts.length > 1 && parts.some(p => p.length > 3 && near(ws[i], p))) s = Math.max(s, 1);
      }
      if (s > score) { score = s; best = [enemy]; } else if (s && s === score) best.push(enemy);
    }
    // "attack on or 2": the name was lost, but only one enemy is number 2.
    const n = ws.findIndex((w, i) => typeof w === 'number' && i > 1 && /^(on|at|the|shoot|attack|hit|to|\w+ing)$/.test(ws[i - 2]));
    if (!score && n > 0 && ws[n + 1] !== 'hit') {
      const same = enemies.filter(e => e.name.endsWith(' ' + ws[n]));
      if (same.length === 1) return same;
    }
    // "Kharax and Eggwig" is both of them. "The goblin" is one we can't tell yet.
    best.all = best.length > 1 && score > 3 && !ws.includes('or');
    return best;
  }

  // foes: who this creature normally hits, as [{ name }]. friends: the names on its own side.
  // enemyTurn: the DM speaks for the attacker, so "you take 5" is a hit and not talk about something else.
  function read(text, foes, friends = [], { settled = false, actor = '', enemyTurn = false } = {}) {
    const clauses = text.match(/[^.,?!;]+[.,?!;]*/g) || [];
    const heroes = friends.map(p => p.toLowerCase());
    const others = enemyTurn ? [] : friends.filter(p => p !== actor).map(name => ({ name, hero: true }));
    const hits = [];
    let target = [], firm = false, state = 'idle', correcting = false, last = null, area = false, rolls = false;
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
      if (/\b(both|all the|each|everyone|every)\b/.test(line)) area = true;
      const takes = enemyTurn && /\b(take|takes|damage)\b/.test(line);
      if (found.length && (strong || !firm || takes)) {
        target = found; firm = strong;
        if ((strong || takes) && found.length === 1 && !/\bboth\b/.test(line)) area = false;
      }

      // Harm to a player, healing, and talk about other times are not hits on an enemy.
      const other = (enemyTurn ? /\b(we|i|i'm|i'll) (take|took|taking|only take)\b/ : /\b(you|he|she|they|we|i|i'm) (take|takes|took|taking)\b|\b(to|on) (you|me)\b/).test(line) || /\bheal\w*|\bback\b.*\bhp\b|hit points?|\bhp\b|\b(would|would've|could|last time|if)\b|\b(feet|foot|dc|ac|left)\b/.test(line)
        || !enemyTurn && heroes.some(h => new RegExp(`\\b${h}\\b.*\\b(take|takes|gets)\\b`).test(line));

      const damage = [];
      // "Does a 15 damage" is a roll to hit, misheard.
      if (!other && !/^does an? \d+ damages?$/.test(line)) ws.forEach((w, i) => {
        let guess = false;
        if (typeof w !== 'number' && state === 'hit' && SOUNDS[w] && (i === 0 || ws.slice(0, i).every(x => FILLER.has(x)))) { guess = true; w = SOUNDS[w]; }
        if (typeof w !== 'number' || !w) return;
        let j = i + 1;
        while (/^(points?|of|more|extra)$/.test(ws[j])) j++;
        const type = TYPES.find(t => ws[j] === t || (typeof ws[j] === 'string' && (t.length > 5 ? near(ws[j], t) : ws[j] === t + 'd')));
        const muffled = typeof ws[j] === 'string' && /^damages?$/.test(ws[j + 1]) && !FILLER.has(ws[j]);
        // "6 piercing plus 14 sneak attack" is one hit.
        const bonus = damage.length > 0 && /^(plus|and)$/.test(ws[i - 1]) && /^(sneak|smite|divine|hex|hexblade|rage|bonus|extra|from|for)$/.test(ws[i + 1]);
        if (type || bonus || (enemyTurn && /^takes?$/.test(ws[i - 1]) && j === ws.length) || (!guess && (muffled || /^damages?$/.test(ws[j])))) damage.push({ amount: w, type: type || null, at: i, guess, bonus });
      });
      const named = [...foes.map(f => f.name), ...friends].flatMap(n => n.toLowerCase().match(/[a-z']+/g));
      const numbers = ws.filter((w, i) => typeof w === 'number' && !(typeof ws[i - 1] === 'string' && named.some(n => near(ws[i - 1], n))));
      const bare = !other && numbers.length === 1 && ws.every(w => typeof w === 'number' || FILLER.has(w));
      const marked = correcting || ws.some(w => MARK.test(w));
      const fix = marked && last && state === 'done';
      correcting = ws.every(w => MARK.test(w) || FILLER.has(w)) && !numbers.length && marked;

      if (/^half\b/.test(line) && last && state === 'done') { hits.pop(); last = null; return; }
      if (damage.length) {
        if (state === 'miss' || area) return;
        for (const d of damage) {
          const part = { amount: d.amount, type: d.type };
          const joined = d.at > 0 && /^(plus|and|another)$/.test(ws[d.at - 1]);
          // The same number again is an echo, unless it comes with a new attack or a new target.
          const again = found.length && (blow >= 0 || found.some(f => !last?.targets.includes(f)));
          if (last && !rolls && !fix && !again && last.parts.some(p => p.amount === d.amount && (!d.type || !p.type || p.type === d.type))) continue;
          if (state === 'done' && last && fix) last.parts = [{ amount: d.amount, type: d.type || last.parts[0].type }];
          else if (state === 'done' && last && joined && (d.bonus || d.type) && last.parts.every(p => !d.type || p.type !== d.type)) last.parts.push(part);
          else { last = { parts: [part], targets: target, sure: state === 'hit' && target.length === 1 && !d.guess }; hits.push(last); }
          state = 'done'; rolls = false;
        }
        return;
      }
      if (bare && fix && !open) { last.parts = [{ amount: numbers[0], type: last.parts[0].type }]; return; }
      if (bare && state === 'hit' && !question && !open && !area) {
        last = { parts: [{ amount: numbers[0], type: null }], targets: target, sure: false }; hits.push(last); state = 'done'; rolls = false; return;
      }

      const rolled = /^does (a |an )?\w+ (hit|damages?)$/.test(line) || numbers.length && (/\bto (hit|head)\b/.test(line) || /\ba? ?\d+ hit$/.test(line) || (question && /\bhit\b/.test(line)) || /\bnatural|dirty\b/.test(line) || (bare && (question || state !== 'hit')));
      if ((state === 'rolled' && /^no\b/.test(line)) || /\b(miss|misses|missed|nope)\b|(not|doesn't|don't|won't) (quite )?hit|natural 1$/.test(line)) state = 'miss';
      else if (rolled && !other) state = 'rolled';
      else if (/\bhits?\b/.test(line) && !/\bhit points?|to hit\b/.test(line) && !question && !strongAttack(line) && !(found.length && /\band hit\b|\bhitting\b/.test(line))) state = 'hit';
      else if (/\broll (your |the |for )?damage\b|\bfails?\b/.test(line)) state = 'hit';
      else if (state === 'rolled' && /^(oh |uh )?(yes|yep|yeah|yup|sure|definitely|that'll|just|that does|it does|go ahead)\b|\bdo it\b|\bbarely\b/.test(line)) state = 'hit';
      else if (!found.length ? /\b(second|another|again|next) (attack|swing|shot)\b|\bagain$|\bi(?:'ll|'m gonna)? (then )?(shoot|attack|swing|stab|cast)\b/.test(line) : /\b(attack|swing|shoot|shot|cast|stab|on|at)\b/.test(line)) state = 'rolled';
      if (state === 'rolled') rolls = true;
    });
    return hits;
  }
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
          let top = null;
          for (const name of names) {
            const size = name.split(/[\s/-]+/).length;
            for (let n = Math.max(1, size - 1); n <= Math.min(rest.length, size + 1); n++) {
              const score = fit(rest.slice(0, n), name);
              if (score >= floor && (!top || score > top.score || (score === top.score && name.length > top.name.length))) top = { name, score, n };
            }
          }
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
  return { read, words, mentioned, abilities };
})();
if (typeof module !== 'undefined') module.exports = tableTalk;

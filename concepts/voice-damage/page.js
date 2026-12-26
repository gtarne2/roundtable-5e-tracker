const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const post = (path, body) => fetch(path, { method: 'POST', body: body instanceof ArrayBuffer ? body : JSON.stringify(body ?? {}) }).then(r => r.json());

const HP = 40;
let fight = JSON.parse(localStorage.getItem('voice-fight') || 'null') || { party: ['Eggwig', 'Kharax'], enemies: ['Goblin 1', 'Goblin 2', 'Goblin 3', 'Bugbear'] };
let rows = [], now = 0, turns = [], log = [], view = null, listening = false, drawn = '', touched = 0;

// Everything heard since the page opened, turn by turn. Reset the fight doesn't clear it.
const heardTurns = [];

// ---- The fight ----
function start() {
  const { party, enemies } = fight;
  rows = [];
  for (let i = 0; i < Math.max(party.length, enemies.length); i++) {
    if (party[i]) rows.push({ name: party[i], hero: true, hp: HP });
    if (enemies[i]) rows.push({ name: enemies[i], hp: HP });
  }
  now = 0; log = []; turns = [];
  if (heardTurns.length) heardTurns.push(null);
  begin();
  $('party').value = party.join(', ');
  $('enemies').value = enemies.join(', ');
  post('/fight', { names: [...party, ...enemies] });
  draw();
}
// Words belong to a turn by when they were said, so pressing Next turn early loses nothing.
function begin() { turns.push({ who: rows[now], from: view ? view.clock : 0, to: Infinity, choices: [], seen: new Map(), shown: [], text: '' }); heardTurns.push(turns.at(-1)); }
function next() {
  turns.at(-1).to = view ? view.clock : 0;
  do now = (now + 1) % rows.length; while (rows[now].hp <= 0 && rows.some(r => r.hp > 0));
  begin(); draw();
}

// ---- From words to guesses ----
function said(turn) {
  let text = '', last = null;
  for (const [from, to, word] of view?.words || []) {
    if (from < turn.from || from >= turn.to) continue;
    // A pause ends a phrase, unless it falls inside "sixteen ... damage".
    if (last !== null) text += from - last > 1 && !/[.,?!]$/.test(text) && !/^damage/i.test(word) ? '; ' : ' ';
    text += word; last = to;
  }
  return { text, last };
}
const names = list => list.map(t => t.name).join(' and ');
const sum = hit => hit.parts.reduce((n, p) => n + p.amount, 0);
const words = hit => hit.parts.map(p => p.amount + (p.type ? ' ' + p.type : '')).join(' and ');

function guesses() {
  const out = [];
  turns.slice(-3).forEach(turn => {
    const { text, last } = said(turn);
    const settled = view && last !== null && view.heard - last > 1.1;
    const enemyTurn = !turn.who.hero;
    const hits = tableTalk.read(text, rows.filter(r => !r.hero === !enemyTurn), enemyTurn ? fight.enemies : fight.party, { settled, actor: turn.who.name, enemyTurn })
      .map(h => ({ ...h, all: h.targets.all, targets: h.targets.map(t => rows.find(r => r.name === t.name) || t) }));
    // Pair what the DM already answered with the hits still heard; a changed amount is a correction.
    const open = [...hits], answered = [];
    for (const choice of turn.choices) {
      const same = open.findIndex(h => sum(h) === choice.amount);
      if (same >= 0) open.splice(same, 1); else answered.push(choice);
    }
    for (const hit of open) {
      const order = hits.indexOf(hit);
      const was = answered.find(c => c.order === order && c.dealt);
      const key = order + ':' + words(hit);
      if (!turn.seen.has(key)) turn.shown.push(`${words(hit)} to ${hit.targets.map(t => t.name).join(hit.all ? ' and ' : ' or ') || '(which one?)'}`);
      if (!turn.seen.has(key)) turn.seen.set(key, last === null ? 0 : Math.max(0, view.arrived - view.clockAt - last));
      out.push({ turn, hit, order, was, key, delay: turn.seen.get(key) });
    }
  });
  return out;
}
function deal(guess, targets) {
  const amount = sum(guess.hit);
  if (guess.was) {
    guess.was.entry.targets.forEach(t => { t.hp += guess.was.amount; });
    log = log.filter(e => e !== guess.was.entry);
    guess.turn.choices = guess.turn.choices.filter(c => c !== guess.was);
  }
  targets.forEach(t => { t.hp -= amount; });
  const entry = { by: guess.turn.who.name, text: `${words(guess.hit)} to ${names(targets)}`, targets, amount, delay: guess.delay };
  log.unshift(entry);
  guess.turn.choices.push({ order: guess.order, amount, dealt: true, entry });
  draw();
}
function dismiss(guess) { guess.turn.choices.push({ order: guess.order, amount: sum(guess.hit), dealt: false }); draw(); }

// ---- Drawing ----
function draw() {
  $('turns').replaceChildren(...rows.map((r, i) => el('li', { className: (i === now ? 'now ' : '') + (r.hp <= 0 ? 'down' : '') },
    el('b', { textContent: r.name }), el('span', { className: 'hp', textContent: r.hero && r.hp === HP ? 'player' : `${Math.max(0, r.hp)} / ${HP} HP` }))));
  $('log').replaceChildren(...log.map(e => el('li', {}, el('span', { textContent: `${e.by}: ${e.text}` }),
    el('span', { className: 'empty', textContent: `${e.delay.toFixed(1)} s` }),
    el('button', { textContent: 'Undo', onclick: () => { e.targets.forEach(t => { t.hp += e.amount; }); log = log.filter(x => x !== e); draw(); } }))));
  if (!log.length) $('log').append(el('li', { className: 'empty', textContent: 'Nothing yet.' }));
  hear(true);
}
function hear(force) {
  const turn = turns.at(-1), { text } = said(turn);
  $('heard').replaceChildren(text || el('span', { className: 'empty', textContent: listening ? 'Listening…' : 'Press Start listening, then talk the way you do at the table.' }));
  for (const t of turns.slice(-3)) t.text = said(t).text;
  if ($('all').open) $('everything').textContent = transcript();
  const list = guesses();
  const shape = JSON.stringify(list.map(g => [g.key, g.turn.who.name, g.hit.targets.map(t => t.name), !!g.was]));
  if (!force && shape === drawn) return;
  drawn = shape; touched = performance.now();
  // A guess that changed under the pointer waits a moment before it can be pressed.
  const press = act => () => { if (performance.now() - touched > 250) act(); };
  $('guesses').replaceChildren(...list.map(g => {
    const side = g.turn.who.hero, alive = rows.filter(r => !r.hero === side && r.hp > 0), one = g.hit.targets.length === 1 || g.hit.all ? g.hit.targets : null;
    const choices = one ? [] : (g.hit.targets.length ? g.hit.targets.filter(t => t.hp > 0) : alive);
    const say = one ? `${g.was ? 'Make that ' : ''}${words(g.hit)}${one.length > 1 ? ' each' : ''} to ${names(one)}?` : `${words(g.hit)} to who?`;
    const row = el('div', { className: 'row' });
    if (one) row.append(el('button', { className: 'main', textContent: g.was ? 'Change it' : 'Deal it', onclick: press(() => deal(g, one)) }));
    for (const c of choices) row.append(el('button', { textContent: c.name, onclick: press(() => deal(g, [c])) }));
    if (!one) {
      const more = el('button', { textContent: 'Someone else…' });
      more.onclick = press(() => more.replaceWith(...rows.filter(r => !r.hero !== side && r !== g.turn.who).map(r => el('button', { textContent: r.name, onclick: () => deal(g, [r]) }))));
      row.append(more);
    }
    row.append(el('button', { textContent: 'No', className: 'no', onclick: press(() => dismiss(g)) }));
    return el('div', { className: 'guess' }, el('p', { textContent: say }), row,
      el('p', { className: 'delay', textContent: `${g.turn.who.name}'s turn. Shown ${g.delay.toFixed(1)} seconds after it was said.` }));
  }));
  if (!list.length) $('guesses').append(el('p', { className: 'empty', textContent: turn.who.hero ? `It's ${turn.who.name}'s turn. Say who you attack, then the roll and the damage.` : `It's ${turn.who.name}'s turn. Say who it attacks, then the damage, like "8 to Eggwig" or "you take 8".` }));
}

// Turns with nothing said are left out.
function transcript() {
  return heardTurns.map(t => !t ? '--- fight reset ---' : !t.text ? '' :
    `${t.who.name}'s turn: ${t.text}\n    guessed: ${t.shown.join(' | ') || 'nothing'}`).filter(Boolean).join('\n') || 'Nothing yet.';
}

// ---- Microphone ----
// The names of microphones are only known once the browser may use one.
async function microphones() {
  const found = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput' && d.deviceId && d.label);
  const chosen = $('mic').value || localStorage.getItem('voice-mic') || '';
  $('mic').replaceChildren(el('option', { value: '', textContent: "This computer's usual microphone" }), ...found.filter(d => !['default', 'communications'].includes(d.deviceId)).map(d => el('option', { value: d.deviceId, textContent: d.label })));
  if (found.some(d => d.deviceId === chosen)) $('mic').value = chosen;
}
let loud = 0;
let queue = [], sending = false, base = 0, stop = null;
function send() {
  if (sending || !queue.length) return;
  sending = true;
  const chunk = queue.splice(0), size = chunk.reduce((n, c) => n + c.length, 0), all = new Int16Array(size);
  let at = 0;
  for (const c of chunk) { all.set(c, at); at += c.length; }
  const since = Math.max(0, (turns.at(-3)?.from ?? 0));
  post('/audio?since=' + since, all.buffer).then(v => {
    if (v.error) return;
    // clockAt turns a moment in the recording into this page's own clock, for the delay.
    view = { ...v, arrived: performance.now() / 1000, clockAt: base };
    if (v.status === 'loading') notice('Learning the names. This takes a few seconds.');
    else if (v.status !== 'ready') notice(v.status);
    else if (performance.now() - loud > 8000) notice("It's very quiet. Move the microphone closer, or pick another one above.");
    else notice('Listening. Nothing you say leaves this computer.');
    hear(false);
  }).catch(() => notice('The black window was closed. Start the test again.')).finally(() => { sending = false; if (queue.length) send(); });
}
async function listen() {
  if (stop) { stop(); return; }
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { ...($('mic').value && { deviceId: { exact: $('mic').value } }), channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: true } }); }
  catch (e) { notice(e.name === 'NotFoundError' ? 'No microphone was found. Plug one in and press Start listening.' : 'The browser may not use the microphone. Allow it next to the address bar, then press Start listening.'); return; }
  microphones();
  const audio = new AudioContext({ sampleRate: 16000 });
  await audio.audioWorklet.addModule('microphone.js');
  const node = new AudioWorkletNode(audio, 'microphone');
  let total = view ? view.clock * 16000 : 0;
  node.port.onmessage = ({ data }) => {
    let peak = 0;
    for (const part of data) {
      const out = new Int16Array(part.length);
      for (let i = 0; i < part.length; i++) { const x = Math.max(-1, Math.min(1, part[i])); out[i] = x * 32767; peak = Math.max(peak, Math.abs(x)); }
      queue.push(out); total += out.length;
    }
    if (peak > 0.02) loud = performance.now();
    base = performance.now() / 1000 - total / 16000;
    $('level').firstElementChild.style.width = Math.min(100, peak * 140) + '%';
    send();
  };
  audio.createMediaStreamSource(stream).connect(node);
  loud = performance.now();
  stream.getAudioTracks()[0].onended = () => { if (stop) stop(); notice('The microphone was unplugged. Pick another one and press Start listening.'); };
  listening = true; $('listen').textContent = 'Stop listening'; $('save').disabled = false; hear(true);
  stop = () => { stream.getTracks().forEach(t => t.stop()); audio.close(); stop = null; listening = false; $('listen').textContent = 'Start listening'; $('level').firstElementChild.style.width = 0; notice('Stopped.'); hear(true); };
}

const notice = text => { if ($('notice').textContent !== text) $('notice').textContent = text; };
async function prepare() {
  const { setup } = await post('/state').catch(() => ({ setup: { step: 'gone' } }));
  if (setup.step === 'ready') { $('listen').disabled = false; notice('Ready. Press Start listening and allow the microphone.'); return; }
  const mb = n => Math.round(n / 1e6);
  if (setup.step === 'downloading') $('notice').replaceChildren(`Downloading the free speech recognizer, this first time only: ${mb(setup.done)} of ${mb(setup.total)} MB`, el('progress', { max: setup.total, value: setup.done }));
  else if (setup.step === 'unpacking') notice('Unpacking the speech recognizer. This can take a minute or two.');
  else if (setup.step === 'failed') { notice('The speech recognizer could not be fetched: ' + setup.error); return; }
  else if (setup.step === 'gone') notice('The black window was closed. Start the test again.');
  setTimeout(prepare, 500);
}

const list = text => [...new Set(text.split(',').map(s => s.trim()).filter(Boolean))];
$('next').onclick = next;
$('mic').onchange = async () => { localStorage.setItem('voice-mic', $('mic').value); if (stop) { stop(); await listen(); } };
// Enter answers the first guess, Escape says no, N is Next turn. Buttons and boxes keep their own keys.
addEventListener('keydown', e => {
  if (e.repeat || e.ctrlKey || e.altKey || e.metaKey || /^(INPUT|SELECT|SUMMARY)$/.test(e.target.tagName)) return;
  const card = document.querySelector('.guess');
  if (e.key === 'Enter' && e.target.tagName !== 'BUTTON') card?.querySelector('button.main')?.click();
  else if (e.key === 'Escape') card?.querySelector('button.no')?.click();
  else if (e.key.toLowerCase() === 'n') next();
});
addEventListener('beforeunload', e => { if (listening) e.preventDefault(); });
navigator.mediaDevices?.addEventListener('devicechange', () => { if ($('mic').options.length > 1) microphones(); });
$('reset').onclick = start;
$('listen').onclick = listen;
$('use').onclick = () => { const party = list($('party').value), enemies = list($('enemies').value); if (!party.length || !enemies.length) return; fight = { party, enemies }; localStorage.setItem('voice-fight', JSON.stringify(fight)); start(); };
$('save').onclick = async () => { const r = await post('/save', { fight, transcript: transcript(), turns: heardTurns.filter(Boolean).map(t => ({ who: t.who.name, from: t.from, to: t.to === Infinity ? null : t.to })), dealt: log.map(e => ({ by: e.by, text: e.text, delay: e.delay })) }).catch(() => ({})); notice(r.saved ? 'Saved as ' + r.saved : 'Not saved.'); };
post('/restart').catch(() => {});
$('all').ontoggle = () => { $('everything').textContent = transcript(); };
$('copy').onclick = async () => { await navigator.clipboard.writeText(transcript()); notice('Copied. Paste it into the chat with Claude.'); };
start();
prepare();
microphones().catch(() => {});

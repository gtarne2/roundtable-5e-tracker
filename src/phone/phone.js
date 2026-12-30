// The phone companion (R152): the turn order, a paper player's own HP, and the few things the
// DM asks of a player. It is an ordinary room member that speaks the same requests as the
// character sheet, so the room decides what it may see and do. Served over plain HTTP, where
// browsers offer no crypto.randomUUID, crypto.subtle, wake lock or clipboard.
"use strict";
(() => {
const $ = id => document.getElementById(id);
const STORE = "roundtable-phone-v1";
const CONDITIONS = ["Blinded", "Charmed", "Deafened", "Exhaustion", "Frightened", "Grappled", "Incapacitated", "Invisible", "Paralyzed", "Petrified", "Poisoned", "Prone", "Restrained", "Stunned", "Unconscious"];
const DAMAGE = ["acid", "bludgeoning", "cold", "fire", "force", "lightning", "necrotic", "piercing", "poison", "psychic", "radiant", "slashing", "thunder"];
const ABILITIES = ["strength", "dexterity", "constitution", "intelligence", "wisdom", "charisma"];
const CLASSES = ["Artificer", "Barbarian", "Bard", "Blood Hunter", "Cleric", "Druid", "Fighter", "Monk", "Paladin", "Ranger", "Rogue", "Sorcerer", "Warlock", "Wizard"];
const CALLS = {leaves_reach: "is leaving your reach", casts_spell: "is casting a spell", attacks: "is attacking", other: "is doing something"};
const title = text => text.charAt(0).toUpperCase() + text.slice(1);
const signed = n => (n >= 0 ? "+" : "−") + Math.abs(n);
const make = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
};
function uuid() {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = b[6] & 15 | 64;
  b[8] = b[8] & 63 | 128;
  const hex = [...b].map(n => n.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

// The character lives on this phone. `received` holds what each of the DM's offers changed, so
// a retried delivery never lands twice and a take-back reverses exactly what it did.
const EMPTY = {credential: null, joined: false, name: "", hp: 0, max: 0, temp: 0, ac: null, init: null, passive: null, class: "",
  concentration: "", inspiration: false, conditions: [], saves: null, received: {}, takenBack: [], change: 0, last: {},
  copy: null, code: "", spent: ""};
let me = load();
function load() {
  try { return {...EMPTY, ...JSON.parse(localStorage.getItem(STORE) || "{}")}; } catch { return {...EMPTY}; }
}
function save() {
  keepLink();
  me.savedAt = Math.max(Date.now(), (me.savedAt || 0) + 1);
  try { localStorage.setItem(STORE, JSON.stringify(me)); } catch { return false; }
  void keepCopy();
  return true;
}
// R241: browsers put localStorage on disk up to a minute late, so a phone that dies could forget
// its last hits. IndexedDB is on disk at once, and the newer of the two opens next time.
const copies = work => new Promise((resolve, reject) => {
  const opening = indexedDB.open("roundtable-phone-copy", 1);
  opening.onupgradeneeded = () => opening.result.createObjectStore("copies");
  opening.onerror = () => reject(opening.error);
  opening.onsuccess = () => {
    const db = opening.result, tx = db.transaction("copies", "readwrite", {durability: "strict"});
    const request = work(tx.objectStore("copies"));
    tx.oncomplete = () => { db.close(); resolve(request.result); };
    tx.onabort = () => { db.close(); reject(tx.error); };
  };
});
async function keepCopy() {
  const now = structuredClone(me);
  try { await copies(store => store.put(now, STORE)); } catch {}
}
async function newerCopy() {
  try {
    const copy = await Promise.race([copies(store => store.get(STORE)), new Promise(done => setTimeout(done, 3000))]);
    if (copy?.savedAt > (me.savedAt || 0)) me = {...EMPTY, ...copy};
  } catch {}
}

// The page's address is #CODE, and #CODE~character once joined. An iPhone gives a page saved to
// the home screen empty storage of its own and opens the address it was saved from, so the
// character travels there (R159). Only a home-screen page reads it: a link sent to a friend
// brings them the code and nothing else.
const homeScreen = navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;
const CARRIED = ["credential", "joined", "code", "name", "hp", "max", "temp", "ac", "init", "passive", "class", "concentration", "inspiration", "conditions", "saves"];
let link = readLink();
function readLink() {
  const [, code = "", packed] = location.hash.match(/^#([0-9A-Za-z]{6})(?:~([\w-]+))?$/) || [];
  let character = null;
  try {
    const bytes = Uint8Array.from(atob(packed.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
    const read = JSON.parse(new TextDecoder().decode(bytes));
    if (read.credential && Array.isArray(read.conditions)) character = Object.fromEntries(CARRIED.map(name => [name, read[name] ?? EMPTY[name]]));
  } catch {}
  return {code: code.toUpperCase(), character};
}
function keepLink() {
  if (homeScreen) return;
  let hash = link.code;
  if (me.joined && me.code) {
    const bytes = new TextEncoder().encode(JSON.stringify(Object.fromEntries(CARRIED.map(name => [name, me[name]]))));
    hash = me.code + "~" + btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  // Safari refuses more than 100 changes in half a minute. The next save catches up.
  try { if (location.hash.slice(1) !== hash) history.replaceState(null, "", location.pathname + (hash && "#" + hash)); } catch {}
}
// Another tab may have changed the character, so every change starts from what is stored.
function update(change) {
  const stored = load();
  if (stored.credential) me = stored;
  const result = change(me);
  const kept = save();
  render();
  publish();
  return kept && result;
}
window.addEventListener("storage", event => { if (event.key === STORE) { me = load(); render(); } });

// The room.
let view = null, cursor = 0, online = false, ended = false, polling = null;
const definite = /^(Party request rejected|Initiative changed|Membership unavailable|Room closed|Window no longer open|Too many|That code|Invitation closed|Phones are turned off)/;
// R270: everything the page sends and gets is sealed with a key it makes when it opens and the
// listener's own, so nobody listening on the same Wi-Fi reads it (`Seal` in phone.rs).
const pageKey = nacl.box.keyPair();
let line = null;
async function sealedLine(signal) {
  const {key} = await (await fetch("/here", {cache: "no-store", signal})).json();
  return line = nacl.box.before(Uint8Array.from(atob(key), c => c.charCodeAt(0)), pageKey.secretKey);
}
function sealed(text, shared) {
  const nonce = nacl.randomBytes(24);
  return new Blob([pageKey.publicKey, nonce, nacl.box.after(new TextEncoder().encode(text), nonce, shared)]);
}
function opened(bytes, shared) {
  const text = nacl.box.open.after(bytes.subarray(24), bytes.subarray(0, 24), shared);
  if (!text) throw new Error("The DM's computer sent something this page can't read.");
  return JSON.parse(new TextDecoder().decode(text));
}
const wait = ms => new Promise(done => setTimeout(done, ms));
async function call(request, command_id = uuid(), signal) {
  signal ||= AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined;
  const text = JSON.stringify({credential: me.credential, command_id, request});
  for (let fresh = false; ; fresh = true) {
    const shared = !fresh && line || await sealedLine(signal);
    const response = await fetch("/api", {method: "POST", cache: "no-store", headers: {"content-type": "application/octet-stream"},
      signal, body: sealed(text, shared)});
    if (response.ok) return opened(new Uint8Array(await response.arrayBuffer()), shared);
    const refusal = await response.text();
    // The DM's computer restarted and has a new key.
    if (refusal === "Sealed for another key" && !fresh) continue;
    throw new Error(refusal || "The DM's computer refused that.");
  }
}
// A lost reply is retried under the same ID, which the room answers without doing it twice.
async function deliver(request) {
  const id = uuid();
  for (let attempt = 0; ; attempt++) {
    try { return await call(request, id); }
    catch (error) {
      if (error.message === "Resume required") await takeSeat();
      else if (definite.test(error.message)) throw error;
      if (attempt === 3) throw new Error("Can't reach the DM's computer. Try again.");
      await wait(400 * (attempt + 1));
    }
  }
}
// One player can have two copies of this page with separate storage: the browser tab and the
// home-screen icon. The room answers to the copy that resumed last, which gets the HP the other
// one left off with. Tabs of one browser share their storage and count as one copy.
let seated = false, elsewhere = false;
const myCopy = () => load().copy || me.copy;
async function takeSeat() {
  const answer = await call({kind: "resume", copy: myCopy()});
  seated = true;
  const left = answer.left_off;
  if (left) update(who => {
    Object.assign(who, {hp: left.current_hp ?? who.hp, max: left.max_hp ?? who.max, temp: left.temporary_hp ?? 0, ac: left.effective_ac ?? null,
      init: left.initiative_bonus ?? null, passive: left.passive_perception ?? null, conditions: left.conditions || [], concentration: left.concentration || "",
      inspiration: Boolean(left.inspiration), saves: left.death_saves || null});
    who.change += 1;
    return true;
  });
}
function useHere() {
  if (!elsewhere) return;
  elsewhere = seated = false;
  render();
  poll();
}
$("elsewhere-here").onclick = useHere;
async function refresh() {
  // From the first event the room answers at once. The loop below keeps its own place.
  view = await call({kind: "poll", cursor: 0});
  render();
}
// Everyone's edits share one revision, so an edit that raced another is sent again on the new one.
async function edit(change) {
  for (let attempt = 0; ; attempt++) {
    const combat = view?.combat;
    if (!combat) throw new Error("No fight is open.");
    try {
      return await deliver({kind: "initiative", command: {encounter_id: combat.id, expected_revision: combat.revision, edit: change}});
    } catch (error) {
      if (!/^Initiative changed/.test(error.message) || attempt === 4) throw error;
      await refresh();
    }
  }
}
async function poll() {
  for (;;) {
    if (!me.joined) return;
    polling = new AbortController();
    const patience = setTimeout(() => polling.abort(), 8000);
    try {
      if (!seated) await takeSeat();
      const next = await call({kind: "poll", cursor}, uuid(), polling.signal);
      if (next.holder && next.holder !== myCopy()) { elsewhere = true; render(); return; }
      view = next;
      cursor = next.cursor;
      online = true;
      render();
      publish();
      settle();
    } catch (error) {
      online = false;
      if (error.message === "Membership unavailable") { lost(); return; }
      if (error.message === "Room closed") { ended = true; render(); return; }
      if (error.message === "Resume required" && seated) { seated = false; continue; }
      render();
      if (!document.hidden) await wait(1200);
      else await wait(5000);
    } finally { clearTimeout(patience); }
  }
}
// A phone that slept may be holding a dead connection.
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  if (elsewhere) useHere();
  else if (!online) polling?.abort();
});

// What the DM sees: the same Vitals a character sheet shares.
let sent = null, publishing = false, revision = 0;
async function publish() {
  const session = view?.publication_session;
  if (!session || !me.joined || publishing || elsewhere) return;
  const row = mine();
  // R233: with secret death saves the count stays on this phone until it is settled.
  const secret = view.combat?.rules?.deathSaves === "secret" ? {successes: 0, failures: 0} : {};
  const vitals = {current_hp: me.hp, max_hp: me.max || null, temporary_hp: me.temp, effective_ac: me.ac,
    initiative: row?.score ?? null, initiative_bonus: me.init, conditions: me.conditions, concentration: me.concentration || null,
    ...(me.inspiration ? {inspiration: true} : {}), ...(me.passive != null ? {passive_perception: me.passive} : {}),
    ...(me.hp === 0 ? {death_saves: {successes: 0, failures: 0, stable: false, dead: false, ...me.saves, ...secret}} : {})};
  const signature = JSON.stringify([session, vitals, me.class]);
  if (signature === sent) return;
  publishing = true;
  try {
    // The clock keeps this ahead of what the page sent before a reload.
    revision = Math.max(revision + 1, Date.now());
    await call({kind: "publish", session, revision, vitals, copy: myCopy()});
    await call({kind: "token", class: me.class}).catch(() => {});
    sent = signature;
  } catch {} // The next poll tries again.
  finally { publishing = false; }
}

// HP, by the rules the sheet uses: temporary HP goes first, and damage at 0 HP fails a death save.
function hurt(who, amount) {
  const absorbed = Math.min(who.temp, amount), through = amount - absorbed, before = who.hp;
  who.temp -= absorbed;
  who.hp = Math.max(0, before - through);
  if (!through || who.hp > 0) return "";
  if (before === 0) {
    const saves = who.saves ||= {successes: 0, failures: 0};
    if (saves.dead) return "";
    saves.stable = false;
    saves.failures = who.max && through >= who.max ? 3 : Math.min(3, saves.failures + 1);
    saves.dead = saves.failures === 3;
    return saves.dead ? " You die." : " That fails a death save.";
  }
  who.saves = {successes: 0, failures: 0};
  who.concentration = "";
  if (who.max && through - before >= who.max) { Object.assign(who.saves, {failures: 3, dead: true}); return " That kills you outright."; }
  return " You're down.";
}
function mend(who, amount, {resting = false} = {}) {
  const down = who.hp === 0;
  who.hp = who.max ? Math.min(who.max, who.hp + amount) : who.hp + amount;
  if (who.hp > 0) who.saves = null;
  // R234: the house rule that being healed from 0 HP costs a level.
  if (!down || !who.hp || resting || view?.combat?.rules?.revival !== "exhaustion") return "";
  if (!who.conditions.includes("Exhaustion")) who.conditions = [...who.conditions, "Exhaustion"];
  return " Back from 0 HP costs a level of exhaustion. Note it on your sheet.";
}
const marks = who => ({hp: who.hp, temp: who.temp, saves: structuredClone(who.saves), concentration: who.concentration, conditions: who.conditions});
// One change to HP with a line that can undo it until the next change.
function change(text, apply) {
  let before, extra = "", check = null;
  const kept = update(who => {
    // A save this change asks for goes away with its Undo.
    before = marks(who);
    const spell = who.concentration;
    extra = apply(who) || "";
    who.change += 1;
    if (spell && who.concentration) check = spell;
    return true;
  });
  if (!kept) return notice("This phone couldn't save that change.", {tone: "error"});
  const number = me.change;
  // R181: a hit on someone already down is a critical one from within 5 feet.
  const close = before.hp === 0 && me.hp === 0 && me.saves && !me.saves.dead && me.saves.failures > (before.saves?.failures || 0) && {
    label: "Within 5 ft: 2 failures", run: () => {
      if (me.change !== number) return notice("Something changed since. Mark the failure by hand.", {tone: "error"});
      update(who => { who.saves.failures = Math.min(3, who.saves.failures + 1); who.saves.dead = who.saves.failures === 3; return true; });
    }};
  notice(text + "." + extra, {also: close || null, undo: () => {
    if (me.change !== number) return notice("Something changed since. Fix your HP by hand.", {tone: "error"});
    const asked = concentrationChecks.findIndex(item => item.change === number);
    if (asked >= 0) concentrationChecks.splice(asked, 1);
    update(who => {
      Object.assign(who, before);
      who.change += 1;
      // Undone here, so there is nothing left to take back if the DM undoes it too (R173).
      const offer = Object.keys(who.received).find(id => who.received[id].change === number);
      if (offer) who.takenBack = [...who.takenBack, offer].slice(-100);
      return true;
    });
  }});
  return {check, number};
}
const concentrationChecks = [];
// The phone doesn't know which rules the character uses; they only differ above DC 30 (R179).
const concentrationDc = amount => {
  const dc = Math.max(10, Math.floor(amount / 2));
  return dc > 30 ? "30 (2024 rules) or " + dc + " (2014)" : dc;
};
function takeDamage(amount, from, hit) {
  const result = change(hit ? hit + " for " + amount : from ? from + ": " + amount + " damage" : "Took " + amount + " damage", who => hurt(who, amount));
  if (result?.check) { concentrationChecks.push({id: uuid(), change: result.number, spell: result.check, dc: concentrationDc(amount)}); render(); }
}
// The fight log hears about HP a player changes for themselves. It is only a record.
const logHp = (healing, amount) => {
  if (view?.combat?.running && view.combat.joined) edit({kind: "log_hp", healing, amount}).catch(() => {});
};

// Offers. Damage and healing apply by themselves with Undo; the rest wait for a tap.
let settling = false;
const AUTO = ["damage", "healing", "temporary_hp", "inspiration", "time"];
// R189: a condition from the DM needs no answer either.
const sentCondition = offer => offer.effect.kind === "buff" && offer.sender === view.dm_id && offer.effect.amount.condition ? title(offer.effect.amount.condition) : "";
const automatic = offer => AUTO.includes(offer.effect.kind) || Boolean(sentCondition(offer));
// The escape DC that came with a condition, while the DM still holds it there.
const escapeDc = name => (view?.offers || []).find(o => o.recipient === view.self_id && o.status === "accepted" && sentCondition(o) === name)?.effect.amount.escape_dc;
const member = id => view?.members?.find(m => m.member_id === id);
const from = offer => {
  // R169: the attacker, when the room knows it.
  const who = offer.from || (offer.sender === view.dm_id ? "the DM" : member(offer.sender)?.name);
  return /^DM( damage)?$/.test(offer.source) ? who[0].toUpperCase() + who.slice(1) : offer.source + (who && who !== offer.source ? " from " + who : "");
};
const incoming = () => (view?.offers || []).filter(o => o.recipient === view.self_id && ["pending", "claimed"].includes(o.status));
async function accept(offer, apply) {
  const offer_id = offer.offer_id;
  if (!Object.hasOwn(me.received, offer_id) && offer.status === "pending") {
    await deliver({kind: "offer", command: {kind: "claim", offer_id}});
    // Another tab on this phone may have taken it meanwhile.
    me = load();
  }
  if (!Object.hasOwn(me.received, offer_id)) {
    const before = marks(me);
    apply?.();
    const kept = update(who => {
      who.received[offer_id] = {hp: who.hp - before.hp, temp: who.temp - before.temp, was: before, change: who.change};
      const ids = Object.keys(who.received);
      for (const old of ids.slice(0, Math.max(0, ids.length - 200))) delete who.received[old];
      return true;
    });
    if (!kept) return;
  }
  await deliver({kind: "offer", command: {kind: "accept", offer_id}});
  // The fight's history counts what it did to these HP, not what was sent.
  const moved = me.received[offer_id];
  if (apply && moved && ["damage", "healing", "temporary_hp"].includes(offer.effect.kind)) {
    deliver({kind: "offer", command: {kind: "took", offer_id, amount: Math.abs((moved.hp || 0) + (moved.temp || 0))}}).catch(() => {});
  }
}
function applyOffer(offer) {
  const {kind, amount} = offer.effect;
  if (kind === "damage") takeDamage(amount, from(offer), offer.hit);
  else if (kind === "healing") change(from(offer) + ": healed " + amount, who => mend(who, amount));
  else if (kind === "temporary_hp") change(from(offer) + ": " + amount + " temporary HP", who => { who.temp = Math.max(who.temp, amount); });
  else if (sentCondition(offer)) {
    const name = sentCondition(offer), dc = amount.escape_dc;
    update(who => {
      who.conditions = [...new Set([...who.conditions, name])];
      if (/^(Incapacitated|Paralyzed|Petrified|Stunned|Unconscious)$/.test(name)) who.concentration = "";
      return true;
    });
    notice("You are " + name + "." + (dc ? " Escape DC " + dc + ": use your action for an Athletics or Acrobatics check." : ""));
  } else if (kind === "inspiration") { update(who => who.inspiration = true); notice("The DM gives you Heroic Inspiration."); }
  else if (kind === "time") notice((amount % 3600 ? amount / 60 + " minutes" : amount === 3600 ? "1 hour" : amount / 3600 + " hours")
    + (amount > 60 && amount !== 3600 ? " pass." : " passes.") + (me.concentration ? " Are you still concentrating on " + me.concentration + "?" : ""));
}
async function settle() {
  if (settling) return;
  settling = true;
  settleReturns();
  try {
    for (const offer of incoming()) if (automatic(offer)) await accept(offer, () => applyOffer(offer));
  } catch {} // The offer stays open, and the next poll tries again.
  finally { settling = false; }
}

// R173: the DM undid damage or healing this phone took by itself, so it goes back by itself.
// Older changes, and healing that would leave you at 0 HP, ask first.
const returned = who => (view?.offers || []).filter(o => o.recipient === view.self_id && o.reversal_requested && who.received[o.offer_id] && !who.takenBack.includes(o.offer_id));
function giveBack(who, offer) {
  const delta = who.received[offer.offer_id];
  if (delta.was && delta.change === who.change) Object.assign(who, {hp: delta.was.hp, temp: delta.was.temp, saves: structuredClone(delta.was.saves)});
  else {
    who.hp = Math.max(0, Math.min(who.max || Infinity, who.hp - delta.hp));
    who.temp = Math.max(0, who.temp - delta.temp);
    if (who.hp > 0) who.saves = null;
  }
  // Falling to 0 HP ended the spell.
  if (delta.was?.concentration && delta.was.hp > 0 && delta.was.hp + delta.hp === 0 && who.hp > 0) who.concentration ||= delta.was.concentration;
  const asked = concentrationChecks.findIndex(item => item.change === delta.change);
  if (asked >= 0) concentrationChecks.splice(asked, 1);
  who.change += 1;
  who.takenBack = [...who.takenBack, offer.offer_id].slice(-100);
}
function settleReturns() {
  for (const offer of view?.offers || []) {
    const name = offer.recipient === view.self_id && offer.status === "ended" && sentCondition(offer);
    if (!name || !me.received[offer.offer_id] || me.takenBack.includes(offer.offer_id)) continue;
    const had = me.conditions.includes(name);
    update(who => {
      who.conditions = who.conditions.filter(other => other !== name);
      who.takenBack = [...who.takenBack, offer.offer_id].slice(-100);
      return true;
    });
    if (had) notice("You are no longer " + name + ".");
  }
  for (const offer of returned(me)) {
    if (offer.sender !== view.dm_id || !["damage", "healing"].includes(offer.effect.kind)) continue;
    let text = "";
    update(who => {
      const delta = who.received[offer.offer_id];
      if (who.takenBack.includes(offer.offer_id) || delta?.change == null || who.hp > 0 && who.hp - delta.hp <= 0) return false;
      giveBack(who, offer);
      text = "The DM took back " + offer.effect.amount + " " + offer.effect.kind + ".";
      return true;
    });
    if (text) {
      // An Undo from before would put the old number back.
      for (const old of notices) old.undo = old.also = null;
      notice(text);
    }
  }
}

// Short lines above your HP. They leave by themselves.
let notices = [];
function notice(text, {undo = null, also = null, tone = ""} = {}) {
  // Only the latest change can be undone.
  if (undo) for (const old of notices) old.undo = null;
  const item = {text, undo, also, tone};
  notices = [...notices, item].slice(-2);
  setTimeout(() => { notices = notices.filter(other => other !== item); renderNotices(); }, undo ? 20000 : 7000);
  renderNotices();
}
function renderNotices() {
  $("notices").replaceChildren(...notices.map(item => {
    const line = make("div", null, "notice");
    line.dataset.tone = item.tone;
    line.append(make("span", item.text));
    if (item.also) {
      const button = make("button", item.also.label);
      button.type = "button";
      button.onclick = () => { const {run} = item.also; item.also = null; run(); renderNotices(); };
      line.append(button);
    }
    if (item.undo) {
      const button = make("button", "Undo");
      button.type = "button";
      button.onclick = () => { notices = notices.filter(other => other !== item); renderNotices(); item.undo(); };
      line.append(button);
    }
    return line;
  }));
}
const failed = error => notice(/rejected|refused/.test(error.message) ? "The DM's computer didn't accept that. Check the turn order and try again." : error.message, {tone: "error"});

// Reading the room's rows.
const rows = () => view?.combat?.rows || [];
const mine = () => rows().find(row => row.key === "owner");
const side = row => row.lair_turn ? "lair" : row.member_id || row.guest || row.stance === "ally" ? "party" : row.score == null ? "hidden" : "enemy";
const enemies = () => rows().filter(row => side(row) === "enemy");
const myTurn = () => view?.combat?.running && !view.combat.rolling && rows().find(row => row.id === view.combat.current && (row.key === "owner" || row.key.startsWith("companion:")));

const ICON_HINT = homeScreen ? "" : /iPhone|iPad|iPod/.test(navigator.userAgent) || /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1
  ? "For a Roundtable 5e icon on your Home Screen, tap Share (on some iPhones it is under ⋯), then Add to Home Screen."
  : /Android/.test(navigator.userAgent) ? "For a Roundtable 5e icon on your Home screen, open the browser's ⋮ menu, then tap Add to Home screen." : "";
$("icon-hint").textContent = ICON_HINT;

let wasMyTurn = false, shownCurrent = null, orderKey = "", promptKey = "";
function render() {
  $("join").hidden = me.joined || ended;
  $("ended").hidden = !ended;
  $("elsewhere").hidden = !me.joined || ended || !elsewhere;
  $("game").hidden = !me.joined || ended || elsewhere;
  if (!me.joined || ended || elsewhere) return;
  const combat = view?.combat;
  const running = Boolean(combat?.running);
  // The room shares its log with players only once a fight has ended.
  const over = !running && Boolean(combat?.log?.length);
  const turn = myTurn();
  const current = rows().find(row => row.id === combat?.current);
  $("turn").toggleAttribute("data-mine", Boolean(turn));
  $("turn-round").textContent = running ? "Round " + combat.round : "";
  $("turn-name").textContent = !view ? "Connecting…" : !running ? (over ? "The fight is over" : rows().length ? "Getting ready" : "No fight yet")
    : combat.rolling ? "Rolling initiative" : turn ? (turn.key === "owner" ? "Your turn" : turn.name + "'s turn") : side(current || {}) === "hidden" ? "The DM's turn" : (current?.group ? current.group.name : (current?.name || "Someone") + "'s turn");
  const next = rows().find(row => row.id === combat?.next);
  $("turn-next").textContent = !running ? (rows().length && !over ? "The DM hasn't started the fight." : "")
    : !turn && next?.key === "owner" ? "You're next." : next ? "Next: " + (next.key === "owner" ? "you" : side(next) === "hidden" ? "the DM" : next.group?.name || next.name) : "";
  $("connection").hidden = online || !view;
  $("connection").textContent = "Can't reach the DM's computer. Trying again…";
  // Phones that can vibrate say it's your turn. Browsers refuse before the first tap.
  if (turn && !wasMyTurn) navigator.vibrate?.([120, 80, 120]);
  wasMyTurn = Boolean(turn);
  $("end-turn").hidden = !turn;
  $("end-turn").textContent = turn && turn.key !== "owner" ? "End " + turn.name + "'s turn" : "End my turn";

  $("me-name").textContent = me.name;
  $("me-hp").toggleAttribute("data-down", me.hp === 0);
  $("me-hp").querySelector("b").textContent = me.hp;
  $("me-max").textContent = me.max ? " / " + me.max : "";
  $("me-temp").textContent = me.temp ? "+" + me.temp + " temp" : "";
  const status = [me.ac != null && "AC " + me.ac, me.inspiration && "Inspired", me.concentration && "Concentrating on " + me.concentration, ...me.conditions.map(name => name + (escapeDc(name) ? " (escape DC " + escapeDc(name) + ")" : ""))].filter(Boolean).join(" · ");
  // Left alone while it says the same, so an open rules card stays open.
  if ($("me-status").textContent !== status) $("me-status").textContent = status;
  $("death").hidden = me.hp > 0;
  const saves = {successes: 0, failures: 0, ...me.saves};
  $("death-title").textContent = saves.dead ? "You're dead" : saves.stable ? "Stable at 0 HP" : "Death saves";
  $("death-pass").querySelector("b").textContent = saves.successes + "/3";
  $("death-fail").querySelector("b").textContent = saves.failures + "/3";
  for (const id of ["death-pass", "death-fail", "death-stable"]) $(id).disabled = Boolean(saves.dead || saves.stable);

  $("icon-hint").hidden = running || !ICON_HINT;
  renderOrder(combat, running);
  renderPrompts(combat);
}

function renderOrder(combat, running) {
  const seat = mine();
  // R239: some tables roll again before every round.
  const again = Boolean(seat && combat.rolling?.includes(seat.id));
  $("roll").hidden = !combat || Boolean(seat) && !again;
  $("roll").querySelector("label").textContent = again ? "Your initiative for round " + (combat.round + 1) : "Your initiative";
  $("roll").querySelector("button").textContent = again ? "Send" : "Join the fight";
  $("order-hint").textContent = !view ? "" : !rows().length ? "The turn order shows up here when the DM sets up a fight."
    : seat && enemies().length ? "Tap an enemy to send damage, or a friend to heal them." : "";
  // Damage of mine the DM hasn't applied yet.
  const waiting = new Map();
  for (const area of combat?.areas || []) if (!area.results)
    for (const id of area.targets) if (!area.settled?.some(done => done.row === id)) waiting.set(id, (waiting.get(id) || 0) + area.amount);
  const key = JSON.stringify([rows(), combat?.current, running, [...waiting], me.hp, me.saves, me.conditions]);
  if (key === orderKey) return;
  orderKey = key;
  // A run of hidden enemies is one row, as on the sheet, so it doesn't say how many there are.
  const hidden = row => row.score == null && row.key !== "owner" && !row.member_id && !row.guest && !Array.isArray(row.shared);
  const acting = row => running && row.id === combat.current, shown = [];
  for (const row of rows()) {
    if (!shown.length || !hidden(row) || !hidden(shown.at(-1))) shown.push(row);
    else if (acting(row)) shown[shown.length - 1] = row;
  }
  $("order").replaceChildren(...shown.map(row => {
    const kind = side(row), item = make("li");
    item.dataset.side = kind;
    if (running && !combat.rolling && (row.id === combat.current || row.with === combat.current)) { item.dataset.current = ""; item.setAttribute("aria-current", "true"); }
    if (row.key === "owner") item.dataset.me = "";
    const own = row.key === "owner";
    if (own ? me.hp === 0 : row.down || row.stance === "fled" || row.stance === "surrendered") item.dataset.down = "";
    if (own ? me.saves?.dead : row.dead) item.dataset.dead = "";
    const action = row.key === "owner" ? null : kind === "enemy" && seat ? ["Damage", () => openHit(row.id)]
      : kind === "party" && row.member_id && Array.isArray(row.shared) ? ["Heal", () => openAlly(row)] : null;
    const body = make(action ? "button" : "div", null, action ? "" : "row");
    if (action) { body.type = "button"; body.onclick = action[1]; }
    body.append(make("span", row.score ?? "", "score"), make("span", row.key === "owner" ? me.name + " (you)" : row.name, "name"), make("span", action?.[0] || "", "do"));
    const status = own ? {down: me.hp === 0, dead: me.saves?.dead, stable: me.saves?.stable, conditions: me.conditions} : row;
    const state = [{fled: "Fled", surrendered: "Surrendered", ally: "On your side"}[row.stance], status.dead ? "Dead" : status.stable ? "Stable" : status.down ? "Down" : row.bloodied && "Bloodied", row.ac != null && "AC " + row.ac, ...(status.conditions || []),
      row.lair_action, waiting.has(row.id) && waiting.get(row.id) + " damage waiting for the DM"].filter(Boolean).join(" · ");
    if (state) body.append(make("span", state, "state"));
    item.append(body);
    return item;
  }));
  if (running && combat.current !== shownCurrent) {
    shownCurrent = combat.current;
    $("order").querySelector("[data-current]")?.scrollIntoView({block: "nearest"});
  }
}

// Things the DM is waiting on, above the order.
const answering = new Set();
function prompt(id, heading, note, answers, extra = []) {
  const card = make("article", null, "prompt");
  card.append(make("strong", heading));
  if (note) card.append(make("p", note));
  card.append(...extra);
  const bar = make("div", null, "answers");
  for (const [label, work, main] of answers) {
    const button = make("button", label, main ? "main" : "");
    button.type = "button";
    button.disabled = answering.has(id);
    button.onclick = async () => {
      answering.add(id);
      promptKey = "";
      for (const other of bar.children) other.disabled = true;
      try { await work(); if (view && online) await refresh(); }
      catch (error) { failed(error); }
      finally { answering.delete(id); promptKey = ""; render(); }
    };
    bar.append(button);
  }
  card.append(bar);
  return card;
}
function describeBuff(buff) {
  const die = n => n ? "+1d" + n : "", parts = [];
  if (buff.ac) parts.push(signed(buff.ac) + " AC");
  if (buff.speed) parts.push(signed(buff.speed) + " ft speed");
  const add = (name, flat, dice) => { const text = [flat && signed(flat), die(dice)].filter(Boolean).join(" "); if (text) parts.push(text + " " + name); };
  add("to attack rolls", buff.attack, buff.attack_die);
  add("to damage", buff.damage, 0);
  add("to saves", buff.save, buff.save_die);
  if (buff.condition) parts.push(title(buff.condition));
  if (buff.seconds) parts.push(buff.seconds >= 3600 ? "for " + Math.round(buff.seconds / 3600) + " h" : buff.seconds >= 60 ? "for " + Math.round(buff.seconds / 60) + " min" : "for " + Math.ceil(buff.seconds / 6) + " rounds");
  return parts.join(", ");
}
function renderPrompts(combat) {
  const offers = incoming().filter(offer => !automatic(offer));
  const reversals = returned(me);
  const calls = (combat?.calls || []).filter(call => !call.answer);
  const saves = (combat?.save_calls || []).filter(call => !call.answer);
  const questions = view?.questions || [];
  const key = JSON.stringify([offers, reversals, calls, saves, questions, concentrationChecks, [...answering]]);
  if (key === promptKey) return;
  promptKey = key;
  const cards = [];
  for (const call of saves) {
    const half = n => call.save.on_success === "half" ? Math.floor(n / 2) : 0;
    const full = call.amount + (call.extra?.amount || 0), part = half(call.amount) + half(call.extra?.amount || 0);
    const type = [call.damage_type, call.extra?.damage_type].filter(Boolean).join(" and ");
    const label = make("label", null, "inline"), other = make("input");
    Object.assign(other, {type: "number", inputMode: "numeric", min: 0, max: 99999});
    label.append("I take a different amount", other);
    const answer = outcome => () => edit({kind: "answer_save", id: call.id, outcome, amount: other.value.trim() ? Math.max(0, Math.floor(other.valueAsNumber) || 0) : outcome === "failed" ? full : part});
    cards.push(prompt(call.id, (call.source ? call.source + ": " : "") + call.spell, title(call.save.ability) + " save, DC " + call.save.dc + ". Fail: " + full + (type ? " " + type : "") + " damage. Pass: " + (part || "no") + " damage.",
      [["I passed", answer("succeeded")], ["I failed", answer("failed")]], [label]));
  }
  for (const {window, question} of questions) {
    const label = make("label", null, "inline"), used = make("input");
    used.type = "checkbox";
    label.append(used, "I used my reaction");
    const reply = answer => () => deliver({kind: "window", command: {kind: "reply", window, reply: {answer, reacted: question !== "save" && used.checked}}});
    if (question === "save") cards.push(prompt(window.id, "The DM asks for your save", "", [["I passed", reply("save_success")], ["I failed", reply("save_failure")]]));
    else cards.push(prompt(window.id, question === "attack" ? "Does the attack hit you?" : "Does Magic Missile hurt you?", me.ac != null && question === "attack" ? "Your AC is " + me.ac + "." : "",
      question === "attack" ? [["It hits", reply("hit")], ["It misses", reply("miss")]] : [["Yes", reply("hit")], ["No", reply("miss")]], [label]));
  }
  for (const call of calls)
    cards.push(prompt(call.id, call.source + " " + (CALLS[call.trigger] || CALLS.other) + (call.detail ? ": " + call.detail : ""), "Do you use your reaction?",
      [["React", () => edit({kind: "answer_call", id: call.id, answer: {reacted: true, note: ""}})], ["Pass", () => edit({kind: "answer_call", id: call.id, answer: {reacted: false, note: ""}})]]));
  for (const check of concentrationChecks) {
    const done = lost => async () => {
      concentrationChecks.splice(concentrationChecks.indexOf(check), 1);
      if (lost) update(who => { if (who.concentration === check.spell) who.concentration = ""; return true; });
    };
    cards.push(prompt(check.id, "Can you keep " + check.spell + " going?", "Constitution save, DC " + check.dc + ".", [["Kept it", done(false)], ["Lost it", done(true)]]));
  }
  for (const offer of offers) {
    const {kind, amount} = offer.effect, id = offer.offer_id;
    const decline = ["No thanks", () => deliver({kind: "offer", command: {kind: "decline", offer_id: id}})];
    if (kind === "rest" && amount === "long") {
      cards.push(prompt(id, "The DM calls a long rest", "Your HP goes back to full. Bring back your spells and other uses on paper.",
        [["Take the rest", () => accept(offer, () => update(who => { who.hp = who.max || who.hp; who.temp = 0; who.saves = null; who.concentration = ""; who.change += 1; return true; })), true], ["Skip it", decline[1]]]));
    } else if (kind === "rest") {
      const label = make("label", null, "inline"), back = make("input");
      Object.assign(back, {type: "number", inputMode: "numeric", min: 0, max: 9999});
      label.append("HP back from Hit Dice", back);
      cards.push(prompt(id, "The DM calls a short rest", "Spend Hit Dice on paper and enter the total.",
        [["Take the rest", () => { const n = Math.max(0, Math.floor(back.valueAsNumber) || 0); return accept(offer, () => n && change("Regained " + n + " HP", who => mend(who, n, {resting: true}))); }, true], ["Skip it", decline[1]]], [label]));
    } else {
      const text = kind === "buff" ? describeBuff(amount) : kind === "grant" ? signed(amount.attack) + " to hit and " + signed(amount.damage) + " damage on one " + amount.category + " attack" : "";
      cards.push(prompt(id, from(offer), text ? title(text) + ". Note it on your sheet." : "", [["Got it", () => accept(offer), true], decline]));
    }
  }
  for (const offer of reversals) {
    const done = undo => async () => update(who => {
      if (undo) giveBack(who, offer);
      else who.takenBack = [...who.takenBack, offer.offer_id].slice(-100);
      return true;
    });
    const what = {damage: "damage", healing: "healing", temporary_hp: "temporary HP"}[offer.effect.kind];
    if (what) cards.push(prompt(offer.offer_id, (offer.sender === view.dm_id ? "The DM" : member(offer.sender)?.name || "They") + " wants to take back " + offer.effect.amount + " " + what, "",
      [["Take it back", done(true), true], ["I already fixed it", done(false)]]));
  }
  $("prompts").replaceChildren(...cards);
}

// Pop-ups. Each closes on Cancel, Back or a tap outside.
for (const dialog of document.querySelectorAll("dialog")) {
  dialog.addEventListener("click", event => {
    const box = dialog.getBoundingClientRect();
    if (event.target.closest("[data-close]") || event.target === dialog && (event.clientY < box.top || event.clientY > box.bottom || event.clientX < box.left || event.clientX > box.right)) dialog.close();
  });
}
function chip(type, name, value, text, checked) {
  const label = make("label", null, "chip"), input = make("input");
  Object.assign(input, {type, name, value, checked});
  label.append(input, text);
  return label;
}
const whole = (field, least = 1) => Number.isInteger(field.valueAsNumber) && field.valueAsNumber >= least ? field.valueAsNumber : null;
const fill = (select, options, blank) => {
  if (blank != null) select.add(new Option(blank, ""));
  for (const value of options) select.add(new Option(title(value), value));
};
const hpForm = $("hp-sheet").querySelector("form");
let healing = false;
function openHp(heal) {
  healing = heal;
  $("hp-title").textContent = heal ? "You're healed" : "You take damage";
  const submit = hpForm.querySelector("button:not([type=button])");
  submit.textContent = heal ? "Heal" : "Take damage";
  hpForm.reset();
  $("hp-sheet").showModal();
  hpForm.elements.amount.focus();
}
hpForm.onsubmit = event => {
  event.preventDefault();
  const amount = whole(hpForm.elements.amount);
  if (!amount) return;
  $("hp-sheet").close();
  if (healing) change("Healed " + amount, who => mend(who, amount));
  else takeDamage(amount);
  logHp(healing, amount);
};
$("hurt").onclick = () => openHp(false);
$("heal").onclick = () => openHp(true);

const hitForm = $("hit-sheet").querySelector("form");
fill(hitForm.elements.type, DAMAGE, "Any");
fill(hitForm.elements.ability, ABILITIES);
hitForm.elements.ability.value = "dexterity";
function openHit(id) {
  // The last weapon or spell is usually the next one too.
  const {source = "", type = "", dc = "", ability = "dexterity", pass = "half", save: saved = false} = me.last;
  hitForm.reset();
  Object.assign(hitForm.elements.type, {value: type});
  Object.assign(hitForm.elements.source, {value: source});
  Object.assign(hitForm.elements.dc, {value: dc});
  Object.assign(hitForm.elements.ability, {value: ability});
  Object.assign(hitForm.elements.pass, {value: pass});
  $("hit-save").open = saved;
  const chips = make("div", null, "chips");
  for (const row of enemies()) if (!row.down || row.id === id) chips.append(chip("checkbox", "target", row.id, row.name, row.id === id));
  $("hit-targets").querySelector(".chips")?.remove();
  $("hit-targets").append(chips);
  $("hit-sheet").showModal();
  hitForm.elements.amount.focus();
}
hitForm.onsubmit = async event => {
  event.preventDefault();
  const fields = hitForm.elements;
  const targets = [...hitForm.querySelectorAll("[name=target]:checked")].map(input => input.value);
  const amount = whole(fields.amount, 0), dc = whole(fields.dc), saving = $("hit-save").open;
  if (!targets.length) return hitForm.querySelector("[name=target]")?.focus();
  if (amount == null) return;
  if (saving && !dc) return fields.dc.focus();
  const source = fields.source.value.trim(), type = fields.type.value;
  const names = targets.map(id => rows().find(row => row.id === id)?.name).filter(Boolean).join(", ");
  update(who => { who.last = {source, type, save: saving, dc: dc || "", ability: fields.ability.value, pass: fields.pass.value}; return true; });
  $("hit-sheet").close();
  try {
    await edit({kind: "send_spell", request: {id: uuid(), spell: source || "Attack", amount, targets, ...(type ? {damage_type: type} : {}),
      ...(saving ? {save: {ability: fields.ability.value, dc, on_success: fields.pass.value}} : {})}});
    notice("Sent " + amount + (type ? " " + type : "") + " damage to the DM for " + names + ".");
    await refresh();
  } catch (error) { failed(error); }
};

const allyForm = $("ally-sheet").querySelector("form");
let ally = null;
function openAlly(row) {
  ally = row;
  $("ally-title").textContent = "Heal " + row.name;
  allyForm.reset();
  $("ally-sheet").showModal();
  allyForm.elements.amount.focus();
}
allyForm.onsubmit = async event => {
  event.preventDefault();
  const amount = whole(allyForm.elements.amount);
  if (!amount) return;
  const kind = event.submitter?.value === "temporary_hp" ? "temporary_hp" : "healing", to = ally;
  $("ally-sheet").close();
  try {
    await deliver({kind: "offer", command: {kind: "send", action_id: uuid(), recipient: to.member_id, source: kind === "healing" ? "Healing" : "Temporary HP", effect: {kind, amount}}});
    notice("Sent " + amount + (kind === "healing" ? " healing" : " temporary HP") + " to " + to.name + ".");
  } catch (error) { failed(error); }
};

const meForm = $("me-sheet").querySelector("form");
fill(meForm.elements.class, CLASSES, "Not set");
$("me-open").onclick = () => {
  const fields = meForm.elements;
  $("me-title").textContent = me.name;
  for (const name of ["hp", "max", "temp", "ac", "init", "passive", "class", "concentration"]) fields[name].dataset.shown = fields[name].value = me[name] ?? "";
  fields.inspiration.checked = me.inspiration;
  const chips = make("div", null, "chips");
  for (const name of CONDITIONS) chips.append(chip("checkbox", "condition", name, name, me.conditions.includes(name)));
  $("me-conditions").querySelector(".chips")?.remove();
  $("me-conditions").append(chips);
  $("me-sheet").showModal();
};
meForm.onsubmit = event => {
  event.preventDefault();
  const fields = meForm.elements;
  const number = (name, blank) => Number.isInteger(fields[name].valueAsNumber) ? fields[name].valueAsNumber : blank;
  update(who => {
    // Only what was edited: HP can change under an open form.
    const edited = name => fields[name].value !== fields[name].dataset.shown;
    if (edited("max")) who.max = Math.max(1, number("max", who.max));
    if (edited("hp")) who.hp = Math.max(0, Math.min(who.max || Infinity, number("hp", who.hp)));
    if (edited("temp")) who.temp = Math.max(0, number("temp", 0));
    who.ac = number("ac", null);
    who.init = number("init", null);
    who.passive = number("passive", null);
    who.class = fields.class.value;
    who.concentration = fields.concentration.value.trim();
    who.inspiration = fields.inspiration.checked;
    who.conditions = [...meForm.querySelectorAll("[name=condition]:checked")].map(input => input.value);
    who.hp = who.max ? Math.min(who.hp, who.max) : who.hp;
    if (who.hp > 0) who.saves = null;
    who.change += 1;
    return true;
  });
  $("me-sheet").close();
};
const mark = apply => () => update(who => {
  const saves = who.saves ||= {successes: 0, failures: 0};
  apply(saves);
  saves.stable = saves.stable || saves.successes >= 3;
  saves.dead = saves.failures >= 3;
  who.change += 1;
  return true;
});
$("death-pass").onclick = mark(saves => { saves.successes = Math.min(3, saves.successes + 1); });
$("death-fail").onclick = mark(saves => { saves.failures = Math.min(3, saves.failures + 1); });
$("death-stable").onclick = mark(saves => { saves.stable = true; });

async function busy(button, work) {
  button.disabled = true;
  try { await work(); } catch (error) { failed(error); }
  finally { button.disabled = false; }
}
$("end-turn").onclick = () => busy($("end-turn"), async () => {
  const row = myTurn();
  if (row) { await edit({kind: "end_turn", id: row.id}); await refresh(); }
});
$("roll").onsubmit = event => {
  event.preventDefault();
  const field = $("roll").elements.score;
  if (!Number.isInteger(field.valueAsNumber)) return;
  busy($("roll").querySelector("button"), async () => {
    await edit({kind: "submit", score: field.valueAsNumber, companions: []});
    field.value = "";
    field.blur();
    await refresh();
  });
};
// Two taps, because leaving gives up the seat in the fight.
let leaving = 0;
$("leave").onclick = async () => {
  if (Date.now() - leaving > 4000) {
    leaving = Date.now();
    $("leave").textContent = "Tap again to leave";
    setTimeout(() => { $("leave").textContent = "Leave the game"; }, 4000);
    return;
  }
  leaving = 0;
  $("me-sheet").close();
  try { await deliver({kind: "leave"}); } catch (error) { if (!/^(Membership|Room closed)/.test(error.message)) return failed(error); }
  polling?.abort();
  update(who => Object.assign(who, {joined: false, credential: null}));
  me.credential = null;
  save();
  view = null;
  showJoin();
};
// The room is gone or gave up this seat, so its code is no use for the next one.
function lost() {
  Object.assign(me, {joined: false, spent: me.code});
  save();
  view = null;
  showJoin();
}
$("ended-again").onclick = () => { ended = false; me.credential = null; lost(); };

// Joining. The QR code carries the code after the #, so nobody types it.
const joinForm = $("join");
function showJoin() {
  // A home-screen icon keeps the code it was saved with, which a new game doesn't take.
  const fields = joinForm.elements, code = link.code === me.spent ? "" : link.code;
  fields.code.value = code;
  $("join-code-field").hidden = Boolean(code);
  fields.name.value = me.name;
  fields.max.value = me.max || "";
  fields.ac.value = me.ac ?? "";
  fields.passive.value = me.passive ?? "";
  render();
}
window.addEventListener("hashchange", () => { link = readLink(); if (!me.joined) showJoin(); });
joinForm.onsubmit = async event => {
  event.preventDefault();
  const fields = joinForm.elements, button = joinForm.querySelector("button");
  const name = fields.name.value.trim(), max = whole(fields.max);
  if (!name || !max) return;
  button.disabled = true;
  $("join-error").textContent = "";
  try {
    me.credential ||= uuid();
    // Kept before asking, so a lost reply finds the same seat again.
    save();
    const code = fields.code.value.trim().toUpperCase();
    await deliver({kind: "join", code, name, copy: myCopy()});
    // A returning character keeps the HP it left with.
    const returning = me.name === name && me.max;
    Object.assign(me, {joined: true, code, spent: "", name, max, ac: whole(fields.ac, 0), passive: whole(fields.passive, 0), hp: returning ? Math.min(me.hp, max) : max},
      returning ? {} : {temp: 0, conditions: [], concentration: "", inspiration: false, saves: null, last: {}});
    if (!save()) notice("This phone isn't saving. Turn off private browsing to keep your HP.", {tone: "error"});
    ended = elsewhere = false; seated = true; cursor = 0; sent = null;
    render();
    poll();
  } catch (error) {
    $("join-error").textContent = error.message === "Failed to fetch" ? "Can't reach the DM's computer. Use the same Wi-Fi." : error.message;
    if (/^That code/.test(error.message)) { $("join-code-field").hidden = false; fields.code.focus(); }
  } finally { button.disabled = false; }
};

// The DM's computer can get a new address between games, and a browser then sees a new site: no
// character, and a home-screen icon that leads nowhere. Its name stays the same, so a phone that
// can reach it by name moves there before joining. Older Android phones can't, and stay.
async function moveToName() {
  $("finding").hidden = false;
  const soon = new AbortController();
  const patience = setTimeout(() => soon.abort(), 2000);
  try {
    const ask = async origin => (await fetch(origin + "/here", {cache: "no-store", signal: soon.signal})).json();
    const {id, name} = await ask("");
    if (!name || name === location.host || (await ask("http://" + name)).id !== id) return false;
    location.replace("http://" + name + "/" + location.hash);
    return true;
  } catch { return false; }
  finally { clearTimeout(patience); $("finding").hidden = true; }
}
(async () => {
  await newerCopy();
  if (homeScreen && link.character && !me.credential && !me.name) Object.assign(me, link.character);
  me.copy ||= uuid();
  save();
  if (me.joined && me.credential) { render(); poll(); }
  else if (homeScreen || me.name || !(await moveToName())) showJoin();
})();
})();

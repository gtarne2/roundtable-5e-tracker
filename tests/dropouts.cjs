// R241: a fight through bad luck. Wi-Fi that hangs, answers that get lost, a laptop that dies
// before its browser saved to disk, and a DM's computer that stops mid-fight. HP, turns and
// effects must come out right. Build first with `cargo build --bins`; AURORA_PARTY picks
// another built helper.
const assert = require("node:assert/strict");
const fs = require("node:fs"), net = require("node:net"), os = require("node:os"), path = require("node:path");
const {spawn} = require("node:child_process");
const {createInterface} = require("node:readline");
const {randomUUID} = require("node:crypto");
const {pathToFileURL} = require("node:url");
const {setTimeout: delay} = require("node:timers/promises");
const {chromium} = require("playwright");

const root = path.resolve(__dirname, "..");
const bin = process.env.AURORA_PARTY || path.join(process.env.CARGO_TARGET_DIR || path.join(root, "target"), "debug", "aurora-party" + (process.platform === "win32" ? ".exe" : ""));
const data = fs.mkdtempSync(path.join(os.tmpdir(), "dropouts-"));
const fixture = name => path.join(__dirname, "fixtures", name);
const helpers = new Set(), errors = [];
let browser;

async function start(name, args, job) {
  const home = path.join(data, name);
  fs.mkdirSync(home, {recursive: true});
  const child = spawn(bin, args, {env: {...process.env, HOME: home, LOCALAPPDATA: home, XDG_DATA_HOME: home, AURORA_NO_BROWSER: "1"}, stdio: ["pipe", "pipe", "pipe"]});
  helpers.add(child);
  let log = "";
  child.stderr.on("data", text => log += text);
  const exited = new Promise(done => child.once("exit", () => { helpers.delete(child); done(); }));
  child.stdin.write(JSON.stringify(job) + "\n");
  const ready = JSON.parse(await Promise.race([
    new Promise(done => createInterface({input: child.stdout}).once("line", done)),
    exited.then(() => { throw new Error(log.trim() || name + " stopped"); }),
  ]));
  const url = ready.url || /data-party-url="([^"]+)"/.exec(fs.readFileSync(ready.sheet, "utf8"))[1];
  const api = async (action, body) => {
    const response = await fetch(url + "/" + action, {method: "POST", headers: {origin: "null"}, body: body === undefined ? undefined : JSON.stringify(body)});
    const text = await response.text();
    if (!response.ok) throw new Error(action + ": " + text);
    return JSON.parse(text);
  };
  return {...ready, api, state: () => api("state"), crash: async () => { child.kill("SIGKILL"); await exited; }};
}
const host = mode => start("dm", ["serve"], {profile: "dm", mode, name: "DM", bind: "127.0.0.1"});
const laptop = plan => start("ana", ["player", "--service"], {save: fixture("companions.dnd5e"), sources: [fixture("companions.xml")], profile: "sheet:ana", plan});

// Stands between Ana's laptop and the DM's computer. "hang" is Wi-Fi that went away.
function wifi(port) {
  const sockets = new Set();
  let up = true;
  const server = net.createServer(near => {
    sockets.add(near);
    near.on("error", () => {});
    if (!up) return;
    const far = net.connect(port, "127.0.0.1");
    sockets.add(far);
    far.on("error", () => near.destroy());
    far.on("close", () => { if (up) near.destroy(); });
    near.on("close", () => far.destroy());
    near.on("data", bytes => up && far.write(bytes));
    far.on("data", bytes => up && near.write(bytes));
  });
  return new Promise(done => server.listen(0, "127.0.0.1", () => done({
    port: server.address().port,
    hang: () => { up = false; },
    back: () => { up = true; for (const socket of sockets) socket.destroy(); sockets.clear(); },
    close: () => { for (const socket of sockets) socket.destroy(); server.close(); },
  })));
}
async function until(what, test, seconds = 20) {
  let last;
  for (const limit = Date.now() + seconds * 1000; Date.now() < limit; await delay(100)) {
    try { const value = await test(); if (value) return value; } catch (error) { last = error; }
  }
  throw new Error("Timed out: " + what + (last ? " · " + last.message : ""));
}

async function main() {
  let dm = await host("dm");
  const invite = JSON.parse(Buffer.from((await dm.api("invite")).invite.replace("aurora-party.", ""), "base64url"));
  const wire = await wifi(Number(invite.endpoint.split(":")[1]));
  const through = "aurora-party." + Buffer.from(JSON.stringify({...invite, endpoint: "127.0.0.1:" + wire.port})).toString("base64url");
  let ana = await laptop({Join: {name: "Ana", invite: through}});
  browser = await chromium.launch(process.platform === "darwin" ? {channel: "chrome"} : {});
  const context = await browser.newContext({viewport: {width: 1920, height: 1080}});
  const page = await context.newPage();
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(pathToFileURL(ana.sheet).href);

  const board = async () => (await dm.state()).combat;
  const edit = async (from, change) => {
    for (let attempt = 0; ; attempt++) {
      const now = await from.state();
      try {
        return await from.api("initiative", {room_id: now.room_id, command_id: randomUUID(), command: {encounter_id: now.combat.id, expected_revision: now.combat.revision, edit: change}});
      } catch (error) { if (attempt === 20) throw error; await delay(250); }
    }
  };
  const sheet = () => page.evaluate(() => {
    const state = previewEncounter.current(), live = (state.progress.effects || []).filter(effect => !effect.ended);
    return {hp: encounterTracker.hp(state).current, round: state.progress.round, current: state.progress.current,
      bless: live.find(effect => effect.name === "Bless")?.remaining, poisoned: live.filter(effect => effect.name === "Poisoned").length};
  });
  const hp = value => until("HP " + value, async () => (await sheet()).hp === value);
  await page.evaluate(() => previewEncounter.transact(state => {
    state.companions = {cards: [], seen: state.companions?.seen || [], sequence: 1, owner: null};
    state.progress = {...previewEncounter.emptyProgress(), hp: {current: 100, max: 100, temporary: 0}, sequence: 5,
      effects: [{id: 2, name: "Bless", kind: "rounds", category: "effect", target: "owner", remaining: 50}]};
    return true;
  }));
  await until("Ana sees the room", async () => (await ana.state()).combat);
  await edit(ana, {kind: "submit", score: 20, companions: []});
  await edit(dm, {kind: "enemy", id: null, score: 10, enemy: {name: "Ogre", alias: "Ogre", revealed: true, hp: 60, max_hp: 60, ac: 11, conditions: "", notes: ""}});
  await edit(dm, {kind: "start"});
  const {room_id} = await dm.state(), me = (await ana.state()).self_id;
  const row = async name => (await board()).rows.find(entry => entry.name === name).id;
  const [her, ogre] = [await row("Ana"), await row("Ogre")];
  const hit = amount => dm.api("row_hp", {room_id, row: her, healing: false, amount});
  const poison = () => dm.api("offer", {room_id, command_id: randomUUID(), command: {kind: "send", action_id: randomUUID(), recipient: me, source: "DM",
    effect: {kind: "buff", amount: {grant_id: randomUUID(), condition: "poisoned"}}}});
  const endTurn = page.locator("#end-my-turn"), note = page.locator("#party-encounter-note");
  await endTurn.waitFor();

  // The Wi-Fi drops on her own turn. The fight goes on, and so does her sheet.
  wire.hang();
  await until("the sheet says so", async () => /Can't reach the DM's computer/.test(await note.textContent()));
  await hit(7);
  for (let turn = 0; turn < 3; turn++) await edit(dm, {kind: "next"});
  await page.evaluate(() => previewEncounter.transact(state => { state.progress.hp.current -= 3; return "a hit typed here"; }));
  wire.back();
  await hp(90);
  await until("round 2, once", async () => { const now = await sheet(); return now.round === 2 && now.bless === 49; });
  assert.equal((await board()).current, ogre);

  // The answer to a claim gets lost, with and without the claim itself.
  let lose = null;
  const lost = {status: 409, headers: {"access-control-allow-origin": "null"}, body: "Host unreachable"};
  await page.route("**/offer", async route => {
    if (!lose || route.request().postDataJSON().command.kind !== "claim") return route.continue();
    if (lose === "answer") await route.fetch();
    return route.fulfill(lost);
  });
  let total = 90, conditions = 0;
  for (const part of ["claim", "answer"]) {
    lose = part;
    await hit(5);
    await delay(1500);
    assert.equal((await sheet()).hp, total);
    lose = null;
    await hp(total -= 5);
    lose = part;
    await poison();
    await delay(1500);
    lose = null;
    await until("the condition lands", async () => (await sheet()).poisoned === conditions + 1);
    conditions += 1;
  }

  // End Turn reaches the DM but its answer doesn't. It ends one turn, and works a round later.
  await edit(dm, {kind: "next"});
  let drop = true;
  await page.route("**/initiative", async route => {
    if (!drop) return route.continue();
    drop = false;
    await route.fetch();
    return route.fulfill(lost);
  });
  for (const round of [3, 4]) {
    await endTurn.click();
    await until("round " + round + " passes to the Ogre", async () => { const now = await board(); return now.round === round && now.current === ogre; });
    await endTurn.waitFor({state: "hidden"});
    await edit(dm, {kind: "next"});
    await endTurn.waitFor();
  }

  // A companion summoned as the Wi-Fi drops still joins the fight.
  drop = true;
  await page.unroute("**/initiative");
  await page.route("**/initiative", route => drop ? route.fulfill(lost) : route.continue());
  await page.evaluate(() => previewEncounter.transact(state => {
    state.companions.cards.push({id: 1, name: "Opal moth", turn: "owner", timerUnit: "rounds", remaining: 8, resources: []});
    return true;
  }));
  await delay(1500);
  drop = false;
  await until("the companion is in the order", async () => (await board()).rows.find(entry => entry.id === her).shared?.includes("Opal moth"));

  // The laptop dies with the last hits only in the browser's memory: storage falls back to an
  // older save, and the sheet still opens with the newest one.
  const key = "aurora-combat-encounter-v1:" + await page.evaluate(() => document.body.dataset.profile);
  const old = await page.evaluate(name => localStorage.getItem(name), key);
  await hit(6);
  await hp(total -= 6);
  await delay(500);
  await ana.crash();
  await page.evaluate(([name, text]) => localStorage.setItem(name, text), [key, old]);
  // The DM's computer goes down too, and she is back before the DM.
  const before = await board();
  await hit(4);
  await dm.crash();
  ana = await laptop("Resume");
  await page.goto(pathToFileURL(ana.sheet).href);
  await hp(total);
  assert.match((await ana.state()).state, /^Reconnecting/);
  dm = await host("resume");
  assert.deepEqual([(await board()).round, (await board()).current], [before.round, before.current]);
  await hp(total -= 4);
  await until("the DM sees her HP", async () => (await dm.state()).members.find(member => member.name === "Ana").inspection?.vitals.current_hp === total);
  assert.equal((await sheet()).poisoned, conditions);
  await endTurn.waitFor();

  // Storage without a time is a restored backup, and stays.
  await page.evaluate(name => {
    const saved = JSON.parse(localStorage.getItem(name));
    delete saved.savedAt;
    saved.progress.hp.current = 42;
    localStorage.setItem(name, JSON.stringify(saved));
  }, key);
  await page.reload();
  await delay(1000);
  assert.equal((await sheet()).hp, 42);

  assert.deepEqual(errors, []);
  wire.close();
  console.log("Dropouts passed: lost Wi-Fi, lost answers, a dead laptop and a DM restart kept HP, turns and effects.");
}
main().catch(error => { console.error(error, errors); process.exitCode = 1; }).finally(async () => {
  await browser?.close();
  for (const child of helpers) child.kill("SIGKILL");
  await delay(200);
  fs.rmSync(data, {recursive: true, force: true, maxRetries: 5, retryDelay: 200});
  process.exit();
});

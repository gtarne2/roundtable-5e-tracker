// The table screen in a smart TV's own browser (R158) against a real DM room, no launcher.
// Build first with `cargo build --bins`. TV_SHOTS=<folder> saves screenshots, AURORA_PARTY picks
// another built helper, and TV_CHROME=<an old Chromium> also opens the page in that browser, over
// the raw DevTools protocol because Playwright can't drive one that old.
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const {spawn} = require("node:child_process");
const {createInterface} = require("node:readline");
const {once} = require("node:events");
const {randomUUID} = require("node:crypto");
const {setTimeout: delay} = require("node:timers/promises");
const http = require("node:http");
const {chromium} = require("playwright");

const root = path.resolve(__dirname, "..");
const bin = process.env.AURORA_PARTY || path.join(process.env.CARGO_TARGET_DIR || path.join(root, "target"), "debug", "aurora-party" + (process.platform === "win32" ? ".exe" : ""));
const data = fs.mkdtempSync(path.join(os.tmpdir(), "smart-tv-"));
const shots = process.env.TV_SHOTS;
if (shots) fs.mkdirSync(shots, {recursive: true});

const children = [];
async function serve(mode, launch = {}) {
  const child = spawn(bin, ["serve"], {env: {...process.env, LOCALAPPDATA: data, XDG_DATA_HOME: data, HOME: data}, stdio: ["pipe", "pipe", "inherit"]});
  children.push(child);
  child.stdin.write(JSON.stringify({profile: "dm", mode, name: "Warden", bind: "127.0.0.1", ...launch}) + "\n");
  const [line] = await once(createInterface({input: child.stdout}), "line");
  const url = JSON.parse(line).url;
  const api = async (action, body) => {
    const response = await fetch(url + "/" + action, {method: "POST", headers: {origin: "null"}, body: body === undefined ? undefined : JSON.stringify(body)});
    const text = await response.text();
    if (!response.ok) throw new Error(action + ": " + text);
    return JSON.parse(text);
  };
  const state = () => api("state");
  const edit = async change => {
    for (let attempt = 0; ; attempt++) {
      const now = await state();
      try {
        return await api("initiative", {room_id: now.room_id, command_id: randomUUID(), command: {encounter_id: now.combat.id, expected_revision: now.combat.revision, edit: change}});
      } catch (error) { if (attempt === 4) throw error; }
    }
  };
  const stop = async () => { child.stdin.end(); await once(child, "exit"); };
  return {api, state, edit, stop};
}
async function until(what, test) {
  for (let i = 0; i < 160; i++) {
    const value = await test();
    if (value) return value;
    await delay(100);
  }
  throw new Error("Timed out: " + what);
}
const get = (address, route, host = address, method = "GET") => new Promise((done, fail) => {
  const [name, port = 80] = address.split(":");
  http.request({host: name, port, path: route, method, headers: {host}, agent: false}, response => {
    let text = "";
    response.on("data", part => text += part).on("end", () => done({status: response.statusCode, text, headers: response.headers}));
  }).on("error", fail).end();
});

/** Opens `address` in an old browser and returns `evaluate` and `shot`. */
async function oldBrowser(chrome, address) {
  const child = spawn(chrome, ["--headless", "--no-sandbox", "--disable-gpu", "--remote-debugging-port=9333", "--window-size=1920,1080", "--user-data-dir=" + path.join(data, "old"), "about:blank"], {stdio: "ignore"});
  children.push(child);
  const target = await until("the old browser starts", () => fetch("http://127.0.0.1:9333/json").then(r => r.json()).then(list => list.find(t => t.type === "page")).catch(() => null));
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await once(socket, "open");
  const waiting = new Map(), problems = [];
  let last = 0;
  socket.onmessage = ({data: text}) => {
    const message = JSON.parse(text);
    if (message.method === "Runtime.exceptionThrown") problems.push(message.params.exceptionDetails.text + " " + (message.params.exceptionDetails.exception?.description || ""));
    waiting.get(message.id)?.(message.result);
  };
  const send = (method, params = {}) => new Promise(done => { waiting.set(++last, done); socket.send(JSON.stringify({id: last, method, params})); });
  await send("Runtime.enable");
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", {width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false, fitWindow: false});
  await send("Page.navigate", {url: "http://" + address});
  return {
    problems,
    evaluate: async expression => (await send("Runtime.evaluate", {expression, returnByValue: true})).result.value,
    shot: async name => shots && fs.writeFileSync(path.join(shots, name + ".png"), Buffer.from((await send("Page.captureScreenshot")).data, "base64")),
    close: () => child.kill(),
  };
}

async function main() {
  let dm = await serve("dm");
  assert.deepEqual(await dm.api("tv"), {on: false}, "off until the DM turns it on");
  const {on, address, watching} = await dm.api("tv_on");
  assert.equal(on, true);
  assert.equal(watching, false);
  console.log("address:", address);

  // Reads only, and only under the address the DM was shown.
  const front = await get(address, "/");
  assert.equal(front.status, 200);
  assert.match(front.headers["content-security-policy"], /default-src 'none'/);
  assert.equal((await get(address, "/state", "evil.example")).status, 403, "another site's name is refused");
  assert.equal((await get(address, "/state", address, "POST")).status, 405);
  assert.equal((await get(address, "/api")).status, 404);

  const browser = await chromium.launch();
  const tv = await (await browser.newContext({viewport: {width: 1920, height: 1080}, deviceScaleFactor: shots ? 2 : 1})).newPage();
  const errors = [];
  tv.on("pageerror", error => errors.push(error.message));
  tv.on("console", message => { if (message.type() === "error" && !/ERR_CONNECTION|ERR_EMPTY|status of 404/.test(message.text())) errors.push(message.text()); });
  const shot = async name => { if (shots) { await delay(700); await tv.screenshot({path: path.join(shots, name + ".png")}); } };
  await tv.goto("http://" + address);
  await tv.getByText("Waiting for the fight to start").waitFor();
  await until("the DM sees the TV", async () => (await dm.api("tv")).watching);

  const {invite} = await dm.api("invite");
  for (const [name, score] of [["Mira", 19], ["Bram", 12]]) {
    const laptop = await serve("join", {profile: name.toLowerCase(), name, invite});
    await until(name + " connects", async () => (await laptop.state()).publication_session);
    await laptop.api("publish", {sharing: "vitals", vitals: {current_hp: name === "Bram" ? 0 : 20, max_hp: 20, temporary_hp: 0, effective_ac: 15, initiative: score, initiative_bonus: 2, conditions: name === "Mira" ? ["Poisoned"] : [], concentration: name === "Mira" ? "Bless" : null}});
    await laptop.edit({kind: "submit", score, companions: []});
  }
  await tv.getByText("Mira").waitFor();
  await shot("1-waiting");
  const enemy = (id, name, score, hp, extra = {}) => dm.edit({kind: "enemy", id, score, enemy: {name: "Private " + name, alias: name, revealed: true, hp, max_hp: 40, ac: 13, conditions: "", notes: "Weak to fire", ...extra}});
  await enemy(null, "Goblin boss", 17, 21, {conditions: "Frightened, Prone"});
  await enemy(null, "Cloaked figure", 15, 40, {revealed: false});
  await enemy(null, "Wolf", 9, 11);
  await dm.edit({kind: "start"});
  await until("the fight shows", async () => await tv.locator("#now-name").innerText() === "Mira");
  assert.match(await tv.locator("#next").innerText(), /Goblin boss[\s\S]*DM turn[\s\S]*Bram[\s\S]*Dying[\s\S]*Wolf/);
  const text = (await get(address, "/state")).text;
  for (const secret of ["Private", "Cloaked", "Weak to", "member_id", "max_hp", '"ac"']) assert.ok(!text.includes(secret), "a TV never receives " + secret);

  // R273: AC once the DM shows it, and never a hidden enemy's.
  await dm.api("owlbear_markers", {enemy_ac: true});
  await until("the wolf's AC", async () => /Wolf\s*AC 13/.test(await tv.locator("#next").innerText()));
  assert.doesNotMatch(await tv.locator("#next").innerText(), /DM turn\s*AC/);
  assert.equal((await get(address, "/state")).text.split('"ac"').length - 1, 2, "the two revealed enemies only");

  // The remote: OK fills the screen, and the silent video that holds off the screen saver plays.
  await tv.getByText("Press OK on the remote to fill the screen.").waitFor();
  await shot("2-fight");
  await tv.keyboard.press("Enter");
  await until("OK fills the screen", () => tv.evaluate(() => Boolean(document.fullscreenElement)));
  await tv.locator("#notice").waitFor({state: "hidden"});
  await until("the video plays", () => tv.evaluate(() => { const v = document.getElementById("awake"); return !v.paused && v.currentTime > 0 || v.error?.code === 4; }));

  // The dashboard's palette follows the DM's choice.
  await dm.api("tv_colors", "base=%23f4f1ed&text=%23221f1c&gold=red;x");
  await until("the DM's colours", () => tv.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--base").trim() === "#f4f1ed"));
  assert.equal(await tv.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--gold").trim()), "#efc576", "only plain colours are taken");
  await dm.api("tv_colors", "base=%23110f0d&text=%23f6f3ef");

  let old;
  if (process.env.TV_CHROME) {
    old = await oldBrowser(process.env.TV_CHROME, address);
    await until("the old browser draws the fight", async () => (await old.evaluate("document.getElementById('now-name').textContent")) === "Mira");
    await delay(700);
    await old.shot("old-fight");
  }
  const wolf = (await dm.state()).combat.rows.find(r => r.name === "Private Wolf" || r.enemy?.alias === "Wolf");
  await enemy(wolf.id, "Wolf", 9, 0);
  await tv.locator("#moment").getByText("Wolf").waitFor();
  if (old) {
    await until("the old browser shows the kill", () => old.evaluate("!document.getElementById('moment').hidden && document.getElementById('moment-name').textContent === 'Wolf'"));
    await delay(400);
    await old.shot("old-kill");
    assert.deepEqual(old.problems, []);
    old.close();
  }
  await dm.edit({kind: "next"});
  await until("the next turn", async () => await tv.locator("#now-name").innerText() === "Goblin boss");
  await until("the acting enemy's AC", async () => await tv.locator("#now-ac").innerText() === "AC 13");

  // The DM's computer restarts: the same address, and the TV carries on by itself.
  await dm.stop();
  await tv.getByText("Can't reach the DM's computer. Still trying.").waitFor();
  const clear = () => tv.evaluate(() => document.getElementById("fight").lastElementChild.getBoundingClientRect().bottom <= document.getElementById("notice").getBoundingClientRect().top);
  assert.ok(await clear(), "the notice covers nothing");
  await shot("3-lost");
  dm = await serve("resume");
  assert.equal((await dm.api("tv")).address, address, "a resumed room keeps the TV's address");
  await tv.getByText("Can't reach the DM's computer").waitFor({state: "hidden"});

  await dm.api("tv_off");
  for (const route of ["/", "/state"]) assert.equal((await get(address, route)).status, 404, "nothing is served while it is off");
  assert.deepEqual(await dm.api("tv"), {on: false});
  await tv.getByText("The DM turned this screen off").waitFor();
  assert.equal(await tv.locator("#fight").isVisible(), false, "no old fight stays up");
  assert.equal((await dm.api("tv_on")).address, address, "turning it back on keeps the address");
  await until("the fight comes back", () => tv.locator("#fight").isVisible());
  await dm.api("end");
  await tv.getByText("The room has ended").waitFor();
  assert.deepEqual(errors, []);
  await browser.close();
  console.log("Smart TV page passed" + (old ? ", old browser included." : "."));
}
main().then(() => 0, error => { console.error(error); return 1; }).then(async code => {
  for (const child of children) child.kill();
  await delay(300);
  fs.rmSync(data, {recursive: true, force: true});
  process.exit(code);
});

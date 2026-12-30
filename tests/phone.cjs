// The phone companion (R152) against a real room: one DM helper, two phones, no launcher.
// Build first with `cargo build --bins`. PHONE_SHOTS=<folder> also saves screenshots,
// and AURORA_PARTY picks another built helper.
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const {spawn} = require("node:child_process");
const {createInterface} = require("node:readline");
const {once} = require("node:events");
const {randomUUID} = require("node:crypto");
const {setTimeout: delay} = require("node:timers/promises");
const http = require("node:http");
const {chromium, devices} = require("playwright");
const nacl = require("../src/phone/nacl.js");

const root = path.resolve(__dirname, "..");
const bin = process.env.AURORA_PARTY || path.join(process.env.CARGO_TARGET_DIR || path.join(root, "target"), "debug", "aurora-party" + (process.platform === "win32" ? ".exe" : ""));
const data = fs.mkdtempSync(path.join(os.tmpdir(), "phone-"));
const shots = process.env.PHONE_SHOTS;
if (shots) fs.mkdirSync(shots, {recursive: true});

const helpers = [];
async function serve(mode, launch = {}) {
  const child = spawn(bin, ["serve"], {env: {...process.env, LOCALAPPDATA: data, XDG_DATA_HOME: data, HOME: data}, stdio: ["pipe", "pipe", "inherit"]});
  helpers.push(child);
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
// A raw request, for headers a browser would not let a page set.
const raw = (address, options, body) => new Promise((done, fail) => {
  const [host, port] = address.split(":");
  const request = http.request({host, port, ...options}, response => {
    const parts = [];
    response.on("data", part => parts.push(part)).on("end", () => {
      const bytes = Buffer.concat(parts);
      done({status: response.statusCode, text: bytes.toString(), bytes, headers: response.headers});
    });
  });
  request.on("error", fail).end(body);
});

async function main() {
  let dm = await serve("dm");
  assert.deepEqual(await dm.api("phones"), {on: false}, "phones start off");
  const door = await dm.api("phones_on");
  assert.match(door.code, /^[2-9A-Z]{6}$/);
  assert.equal(door.link, "http://" + door.address + "/#" + door.code);
  const headers = {host: door.address, origin: "http://" + door.address, "content-type": "application/octet-stream"};

  // The front door.
  assert.equal((await raw(door.address, {path: "/", headers: {host: "evil.example"}})).status, 403, "another site's name is refused");
  assert.equal((await raw(door.address, {path: "/api", method: "POST", headers: {...headers, origin: "http://evil.example"}}, "{}")).status, 403, "another site's page is refused");
  const page = await raw(door.address, {path: "/", headers: {host: door.address}});
  assert.equal(page.status, 200);
  assert.match(page.headers["content-security-policy"], /default-src 'none'/);
  // R270: requests and answers are sealed, and the server's key comes from /here.
  const mine = nacl.box.keyPair();
  const theirs = async () => new Uint8Array(Buffer.from(JSON.parse((await raw(door.address, {path: "/here", headers: {host: door.address}, agent: false})).text).key, "base64"));
  const post = body => raw(door.address, {path: "/api", method: "POST", headers, agent: false}, body);
  const seal = async (credential, request) => {
    const key = await theirs(), nonce = nacl.randomBytes(24);
    const text = JSON.stringify({credential, command_id: randomUUID(), request});
    return {key, body: Buffer.concat([mine.publicKey, nonce, nacl.box(Buffer.from(text), nonce, key, mine.secretKey)])};
  };
  const ask = async (credential, request) => {
    const {key, body} = await seal(credential, request);
    const answer = await post(body);
    if (answer.status !== 200) return answer;
    const bytes = new Uint8Array(answer.bytes);
    return {...answer, text: Buffer.from(nacl.box.open(bytes.subarray(24), bytes.subarray(0, 24), key, mine.secretKey)).toString()};
  };
  assert.equal((await post(JSON.stringify({credential: randomUUID(), command_id: randomUUID(), request: {kind: "poll", cursor: 0}}))).text, "Sealed for another key", "an open request is refused");
  const stranger = randomUUID();
  assert.equal((await ask(stranger, {kind: "poll", cursor: 0})).text, "Membership unavailable");
  assert.equal((await ask(stranger, {kind: "clock", after: 0})).status, 422, "requests outside the phone's list are refused");

  // Saved to a home screen, the page is an app with the Roundtable 5e name and logo.
  for (const tag of ['<meta name="apple-mobile-web-app-title" content="Roundtable 5e">', '<link rel="apple-touch-icon" sizes="180x180" href="/icon-180.png">']) assert.ok(page.text.includes(tag), tag);
  for (const size of [180, 192]) {
    const icon = Buffer.from(await (await fetch("http://" + door.address + "/icon-" + size + ".png")).arrayBuffer());
    assert.deepEqual([icon.toString("latin1", 1, 4), icon.readUInt32BE(16), icon.readUInt32BE(20)], ["PNG", size, size]);
  }
  assert.match(door.name, /^[a-z0-9-]+\.local:\d+$/);
  const [named] = door.name.split(":");

  // These phones can't look the computer up by name, so they stay at its address.
  const browser = await chromium.launch({args: ["--host-resolver-rules=MAP " + named + " ~NOTFOUND"]});
  const errors = [];
  const overheard = [];
  const phone = async (device, name, max, ac, options = {}) => {
    const context = await browser.newContext({...device, ...options});
    const tab = await context.newPage();
    tab.on("request", request => overheard.push(request.url() + (request.postDataBuffer()?.toString("latin1") || "")));
    tab.on("response", async response => { if (response.url().endsWith("/api")) overheard.push((await response.body().catch(() => "")).toString("latin1")); });
    tab.on("pageerror", error => errors.push(name + ": " + error.message));
    tab.on("console", message => { if (message.type() === "error" && !/status of 4/.test(message.text())) errors.push(name + ": " + message.text()); });
    await tab.goto(door.link);
    const join = tab.locator("#join");
    await join.getByLabel("Character name").fill(name);
    await join.getByLabel("Max HP").fill(String(max));
    await join.getByLabel("AC (optional)").fill(String(ac));
    await join.getByLabel("Passive Perception (optional)").fill("13");
    return tab;
  };
  const shot = (tab, name) => shots && tab.screenshot({path: path.join(shots, name + ".png")});

  const mira = await phone(devices["iPhone 14"], "Mira", 31, 16);
  assert.equal(await mira.getByLabel("Code on the DM's screen").isVisible(), false, "the QR link brings the code");
  await shot(mira, "1-join");
  await mira.getByRole("button", {name: "Join", exact: true}).click();
  await mira.getByText("No fight yet").waitFor();
  const bram = await phone(devices["iPad (gen 7) landscape"], "Bram", 44, 18);
  await bram.getByRole("button", {name: "Join", exact: true}).click();
  await bram.getByText("No fight yet").waitFor();

  const vitals = async name => (await dm.state()).members.find(m => m.name === name)?.inspection?.vitals;
  await until("the DM sees Mira's HP", async () => (await vitals("Mira"))?.current_hp === 31);
  assert.equal((await vitals("Mira")).effective_ac, 16);
  assert.equal((await vitals("Mira")).passive_perception, 13);

  // A fight with one hidden creature.
  const enemy = (name, score, hp, max, extra = {}) => dm.edit({kind: "enemy", id: null, score, enemy: {name, alias: name, revealed: true, hp, max_hp: max, ac: 13, conditions: "", notes: "", ...extra}});
  await enemy("Goblin boss", 17, 21, 21, {conditions: "Frightened"});
  await enemy("Secret assassin", 15, 40, 40, {alias: "Cloaked figure", revealed: false, notes: "Poisoned blade"});
  await enemy("Wolf", 9, 11, 11);
  await mira.getByLabel("Your initiative").fill("19");
  await shot(mira, "2-initiative");
  await mira.getByRole("button", {name: "Join the fight"}).click();
  await mira.getByText("Mira (you)").waitFor();
  await bram.getByLabel("Your initiative").fill("12");
  await bram.getByRole("button", {name: "Join the fight"}).click();
  await bram.getByText("Bram (you)").waitFor();
  await dm.edit({kind: "start"});
  await mira.getByRole("heading", {name: "Your turn"}).waitFor();
  // R273: enemies' AC only while the DM shows it.
  assert.doesNotMatch(await mira.locator("#order").innerText(), /AC \d/);
  await dm.api("owlbear_markers", {enemy_ac: true});
  await until("the phone shows AC", async () => (await mira.locator("#order").innerText()).match(/AC 13/g)?.length === 2);
  await shot(mira, "3-ac");
  await dm.api("owlbear_markers", {enemy_ac: false});
  await until("the phone hides AC again", async () => !/AC \d/.test(await mira.locator("#order").innerText()));
  await shot(mira, "3-your-turn");
  await shot(bram, "4-tablet");

  // What a phone holds about enemies: revealed names only, never HP, AC or notes.
  const held = JSON.parse((await ask(JSON.parse(await mira.evaluate(() => localStorage.getItem("roundtable-phone-v1"))).credential, {kind: "poll", cursor: 0})).text);
  const text = JSON.stringify(held);
  for (const secret of ["assassin", "Cloaked", "blade", "max_hp", "inspection"]) assert.ok(!text.includes(secret), "phones never receive " + secret);
  assert.ok(await mira.getByText("DM turn").isVisible());

  // R270: someone listening on the Wi-Fi gets no seat key, code, name or HP from any of it.
  const seatKey = JSON.parse(await mira.evaluate(() => localStorage.getItem("roundtable-phone-v1"))).credential;
  assert.ok(overheard.filter(said => said.length > 60).length > 10, "the phones' traffic was heard");
  for (const secret of [seatKey, door.code, "Mira", "Goblin", "current_hp", "credential"]) assert.ok(!overheard.some(said => said.includes(secret)), "nobody overhears " + secret);

  // Damage to an enemy goes to the DM's queue and shows as waiting until it is applied.
  await mira.getByRole("button", {name: /Goblin boss/}).click();
  await mira.locator("#hit-sheet").getByLabel("Damage you rolled").fill("9");
  await mira.locator("#hit-sheet").getByLabel("Type").selectOption("slashing");
  await mira.locator("#hit-sheet").getByLabel("With (optional)").fill("Longsword");
  await shot(mira, "5-damage");
  await mira.getByRole("button", {name: "Send to the DM"}).click();
  await mira.getByText("9 damage waiting for the DM").waitFor();
  const area = (await dm.state()).combat.areas.find(a => !a.results);
  assert.equal(area.spell, "Longsword");
  assert.equal(area.damage_type, "slashing");
  await dm.edit({kind: "apply_area", id: area.id, results: [{row: area.targets[0], amount: 9, save: "failed"}]});
  assert.equal((await dm.state()).combat.rows.find(r => r.name === "Goblin boss").enemy.hp, 12);
  await mira.getByText("9 damage waiting for the DM").waitFor({state: "detached"});

  await mira.getByRole("button", {name: "End my turn"}).click();
  await mira.getByRole("heading", {name: "Goblin boss's turn"}).waitFor();

  // The DM's damage lands once, offers Undo, and asks about concentration.
  await mira.getByRole("button", {name: "My character"}).click();
  await mira.locator("#me-sheet").getByLabel("Concentrating on").fill("Bless");
  await mira.locator("#me-sheet").getByLabel("Temp HP").fill("5");
  await mira.locator("#me-sheet").getByText("Poisoned").click();
  await shot(mira, "6-character");
  await mira.getByRole("button", {name: "Done"}).click();
  await until("conditions reach the DM", async () => (await vitals("Mira")).conditions.includes("Poisoned"));
  // R163: a tap on a rules word explains it and presses nothing under it, and a tap on the card puts it away.
  const card = mira.locator(".rule-card");
  await mira.locator("#order .rule-word", {hasText: "Frightened"}).tap();
  await card.filter({hasText: "source of its fear"}).waitFor();
  await shot(mira, "6b-rules-word");
  assert.equal(await mira.locator("dialog[open]").count(), 0);
  await card.tap();
  await card.waitFor({state: "hidden"});
  assert.equal(await mira.locator("dialog[open]").count(), 0);
  await mira.locator("#me-status .rule-word", {hasText: "Poisoned"}).tap();
  await card.filter({hasText: "Disadvantage on attack rolls"}).waitFor();
  assert.equal(await mira.locator("dialog[open]").count(), 0);
  await mira.locator("#turn-name").tap();
  await card.waitFor({state: "hidden"});
  const row = async name => (await dm.state()).combat.rows.find(r => r.name === name).id;
  const room_id = (await dm.state()).room_id;
  // R189: a condition the DM puts on her needs no tap, and leaves again when the DM clears it.
  const grant_id = randomUUID(), toMira = (await dm.state()).members.find(m => m.name === "Mira").member_id;
  const offer = command => dm.api("offer", {room_id, command_id: randomUUID(), command});
  await offer({kind: "send", action_id: randomUUID(), recipient: toMira, source: "Grappled", effect: {kind: "buff", amount: {grant_id, condition: "grappled", escape_dc: 14}}});
  await mira.getByText("You are Grappled. Escape DC 14").waitFor();
  await mira.locator("#me-status").filter({hasText: "Grappled (escape DC 14)"}).waitFor();
  await until("the DM sees Grappled", async () => (await vitals("Mira")).conditions.includes("Grappled"));
  await offer({kind: "end_grant", grant_id});
  await mira.getByText("You are no longer Grappled.").waitFor();
  await until("Grappled is gone, Poisoned stays", async () => (await vitals("Mira")).conditions.join() === "Poisoned");
  await dm.api("row_hp", {room_id, row: await row("Mira"), healing: false, amount: 24});
  await mira.getByText("Goblin boss: 24 damage.").waitFor();
  await mira.getByText("Constitution save, DC 12.").waitFor();
  await shot(mira, "7-hit");
  await until("HP after damage", async () => (await vitals("Mira")).current_hp === 12);
  assert.equal((await vitals("Mira")).temporary_hp, 0);
  await mira.getByRole("button", {name: "Undo"}).click();
  await until("Undo", async () => { const v = await vitals("Mira"); return v.current_hp === 31 && v.temporary_hp === 5; });
  assert.equal(await mira.getByText("Can you keep Bless going?").isVisible(), false, "Undo takes the save back too");
  // R173: the DM undoing it as well changes nothing, since Mira already did. Undoing a hit she
  // left alone puts it back by itself, temporary HP and the save included.
  const undoHp = async () => dm.edit({kind: "undo_hp", id: (await dm.state()).combat.hp_undo.id});
  await undoHp();
  await dm.api("row_hp", {room_id, row: await row("Mira"), healing: false, amount: 24});
  await mira.getByText("Constitution save, DC 12.").waitFor();
  await until("HP after the second hit", async () => (await vitals("Mira")).current_hp === 12);
  await undoHp();
  await mira.getByText("The DM took back 24 damage.").waitFor();
  await until("the DM's undo", async () => { const v = await vitals("Mira"); return v.current_hp === 31 && v.temporary_hp === 5; });
  assert.equal(await mira.getByText("Can you keep Bless going?").isVisible(), false);
  assert.equal(await mira.getByText(/wants to take back/).count(), 0, "nothing to press");

  // A save the DM calls for: the phone answers and its own share of the damage arrives.
  const breath = randomUUID();
  await dm.edit({kind: "queue_damage", request: {id: breath, label: "Fire breath", amount: 21, targets: [await row("Mira"), await row("Bram")], damage_type: "fire", save: {ability: "dexterity", dc: 14, on_success: "half"}, by: await row("Goblin boss")}});
  await mira.getByText("Dexterity save, DC 14. Fail: 21 fire damage. Pass: 10 damage.").waitFor();
  await shot(mira, "8-save");
  await mira.getByRole("button", {name: "I passed"}).click();
  await until("half damage", async () => (await vitals("Mira")).current_hp === 26);
  await bram.getByRole("button", {name: "I failed"}).click();
  await until("full damage", async () => (await vitals("Bram")).current_hp === 23);

  // Healing a friend, a reaction call, and dropping to 0.
  await bram.getByRole("button", {name: /Mira/}).click();
  await bram.locator("#ally-sheet").getByLabel("Amount").fill("4");
  await bram.locator("#ally-sheet").getByRole("button", {name: "Heal", exact: true}).click();
  await until("healing", async () => (await vitals("Mira")).current_hp === 30);
  const recipients = (await dm.state()).members.filter(m => m.name === "Bram").map(m => m.member_id);
  await dm.edit({kind: "call_reaction", call: {id: randomUUID(), source: await row("Wolf"), trigger: "leaves_reach", detail: "", recipients}});
  await bram.getByText("Wolf is leaving your reach").waitFor();
  await bram.getByRole("button", {name: "React"}).click();
  await until("the reaction answer", async () => Object.values((await dm.state()).combat.calls[0].answers || {}).some(a => a.answer?.reacted ?? a.reacted));
  await bram.getByRole("button", {name: "I'm hit"}).click();
  await bram.locator("#hp-sheet").getByLabel("Amount").fill("30");
  await bram.getByRole("button", {name: "Take damage"}).click();
  await bram.getByRole("button", {name: "Failed 0/3"}).click();
  await bram.getByRole("button", {name: "Failed 1/3"}).waitFor();
  await shot(bram, "9-tablet-down");
  await until("death saves reach the DM", async () => (await vitals("Bram")).death_saves?.failures === 1);

  // The DM's house rules (R233, R234, R239): a secret count, exhaustion, and rolling every round.
  await dm.api("rules", {deathSaves: "secret", revival: "exhaustion", initiative: "round"});
  await until("the count is secret", async () => (await vitals("Bram")).death_saves.failures === 0);
  await bram.getByRole("button", {name: "Failed 1/3"}).waitFor();
  await bram.getByRole("button", {name: "I'm healed"}).click();
  await bram.locator("#hp-sheet").getByLabel("Amount").fill("6");
  await bram.locator("#hp-sheet").getByRole("button", {name: /^heal/i}).click();
  await bram.getByText("Back from 0 HP costs a level of exhaustion.").waitFor();
  await until("Bram is tired", async () => (await vitals("Bram")).conditions.includes("Exhaustion"));
  while (!(await dm.state()).combat.rolling) await dm.edit({kind: "next"});
  const round = (await dm.state()).combat.round;
  await bram.getByText("Rolling initiative").waitFor();
  await bram.getByLabel("Your initiative for round " + (round + 1)).fill("31");
  await shot(bram, "9b-roll-again");
  await bram.getByRole("button", {name: "Send", exact: true}).click();
  await until("Bram's roll", async () => (await dm.state()).combat.rows[0].score === 31);
  await bram.locator("#roll").waitFor({state: "hidden"});
  await dm.edit({kind: "next"});
  await bram.getByText("Your turn", {exact: true}).waitFor();
  await dm.api("rules", {});
  await bram.getByRole("button", {name: "I'm hit"}).click();
  await bram.locator("#hp-sheet").getByLabel("Amount").fill("6");
  await bram.getByRole("button", {name: "Take damage"}).click();
  await until("Bram is down again", async () => (await vitals("Bram")).current_hp === 0);

  // The page reloads, and later the DM's computer restarts: nobody types anything again.
  await mira.reload();
  await mira.getByText("30", {exact: true}).waitFor();
  await mira.getByText("Mira (you)").waitFor();
  await dm.stop();
  await mira.getByText("Can't reach the DM's computer").waitFor();
  await shot(mira, "10-offline");
  dm = await serve("resume");
  assert.equal((await dm.api("phones")).link, door.link, "a resumed room keeps its phone page");
  await mira.getByText("Can't reach the DM's computer").waitFor({state: "hidden"});
  await until("Mira is back", async () => (await vitals("Mira"))?.current_hp === 30);

  // Added to the home screen, the page opens with empty storage of its own from the saved address.
  const app = async (from, link) => {
    const context = await from.newContext(devices["iPhone 14"]);
    await context.addInitScript(() => Object.defineProperty(navigator, "standalone", {value: true}));
    const tab = await context.newPage();
    tab.on("pageerror", error => errors.push("icon: " + error.message));
    await tab.goto(link);
    return tab;
  };
  const hp = tab => tab.locator("#me-hp b");
  // R241: a phone that dies before its browser wrote the last change to disk still opens with it.
  await delay(300);
  await mira.evaluate(() => {
    const old = JSON.parse(localStorage.getItem("roundtable-phone-v1"));
    localStorage.setItem("roundtable-phone-v1", JSON.stringify({...old, hp: 3, savedAt: old.savedAt - 60000}));
  });
  await mira.reload();
  await until("the newer copy opens", async () => await hp(mira).textContent() === "30");
  const saved = mira.url();
  assert.ok(saved.startsWith(door.link + "~"), "the address carries the character");
  await mira.getByText("add to Home Screen").waitFor({state: "hidden"});
  const icon = await app(browser, saved);
  await icon.getByText("Mira (you)").waitFor();
  assert.equal(await hp(icon).textContent(), "30");
  await mira.getByRole("heading", {name: "Open somewhere else"}).waitFor();
  await icon.getByRole("button", {name: "I'm hit"}).click();
  await icon.locator("#hp-sheet").getByLabel("Amount").fill("5");
  await icon.getByRole("button", {name: "Take damage"}).click();
  await until("the icon shares HP", async () => (await vitals("Mira")).current_hp === 25);
  assert.equal((await dm.state()).members.filter(m => m.name === "Mira").length, 1, "the icon is the same player");
  await mira.getByRole("button", {name: "Use it here"}).click();
  await until("the browser tab catches up", async () => await hp(mira).textContent() === "25");
  await icon.getByRole("heading", {name: "Open somewhere else"}).waitFor();
  await mira.getByRole("button", {name: "I'm healed"}).click();
  await mira.locator("#hp-sheet").getByLabel("Amount").fill("5");
  await mira.locator("#hp-sheet button.main").click();
  await until("healed", async () => (await vitals("Mira")).current_hp === 30);

  // A friend who is sent that address gets the code, not the character.
  const friend = await (await browser.newContext(devices["iPhone 14"])).newPage();
  await friend.goto(saved);
  await friend.locator("#join").getByLabel("Character name").waitFor();
  assert.equal(await friend.locator("#join").getByLabel("Character name").inputValue(), "");
  assert.equal(friend.url(), door.link);
  await friend.close();

  // A mixed table: two character sheets on laptops join the same fight by the usual invitation.
  const {invite} = await dm.api("invite");
  const laptops = [];
  for (const [name, score] of [["Tess", 14], ["Orin", 6]]) {
    const laptop = await serve("join", {profile: name.toLowerCase(), name, invite});
    await until(name + "'s laptop connects", async () => (await laptop.state()).publication_session);
    await laptop.api("publish", {sharing: "vitals", vitals: {current_hp: 20, max_hp: 20, temporary_hp: 0, effective_ac: 15, initiative: score, initiative_bonus: 2, conditions: [], concentration: null}});
    await laptop.edit({kind: "submit", score, companions: []});
    await mira.getByText(name, {exact: true}).first().waitFor();
    laptops.push(laptop);
  }
  const [tess] = laptops;
  const seat = async name => (await tess.state()).members.find(m => m.name === name).member_id;
  const heal = async (to, amount) => tess.api("offer", {room_id, command_id: randomUUID(), command: {kind: "send", action_id: randomUUID(), recipient: await seat(to), source: "Cure Wounds", effect: {kind: "healing", amount}}});
  await heal("Bram", 7);
  await until("a laptop heals a phone", async () => (await vitals("Bram")).current_hp === 7);
  await mira.getByRole("button", {name: /Tess/}).click();
  await mira.locator("#ally-sheet").getByLabel("Amount").fill("3");
  await mira.locator("#ally-sheet").getByRole("button", {name: "Heal", exact: true}).click();
  await until("a phone heals a laptop", async () => (await tess.state()).offers.some(o => o.effect.kind === "healing" && o.effect.amount === 3 && o.status === "pending"));

  // Owlbear gets the same token data for a phone as for a laptop, and its damage reaches the phone.
  const link = await dm.api("owlbear"), bridge = "http://127.0.0.1:" + link.port;
  const map = async (action, body) => {
    const response = await fetch(bridge + "/obr/api/" + action, {method: "POST", headers: {origin: bridge}, body: JSON.stringify(body)});
    assert.ok(response.ok, action);
    return response.json();
  };
  const {token} = await map("pair", {code: link.code});
  await mira.getByRole("button", {name: "My character"}).click();
  await mira.locator("#me-sheet").getByLabel("Class").selectOption({label: "Wizard"});
  await mira.getByRole("button", {name: "Done"}).click();
  const onMap = async name => (await map("table", {token})).encounter.rows.find(r => r.kind === "player" && r.name === name);
  await until("the phone's class picks its token", async () => /wizard/i.test((await onMap("Mira")).look?.class));
  assert.equal((await onMap("Mira")).hp_fraction, 0.95);
  assert.ok(await onMap("Tess") && await onMap("Orin") && await onMap("Bram"));
  await map("hp", {token, row: (await onMap("Mira")).id, amount: 6, healing: false});
  await until("damage from the map reaches the phone", async () => (await vitals("Mira")).current_hp === 24);
  for (const laptop of laptops) await laptop.stop();

  // A recorded request does nothing the second time.
  const replayed = (await seal(randomUUID(), {kind: "join", code: door.code, name: "Echo", copy: randomUUID()})).body;
  assert.equal((await post(replayed)).status, 200);
  assert.equal((await post(replayed)).text, "Already received");

  // R271: removing a player ends the invitation and the code they still hold. Nobody else notices.
  const echo = (await dm.state()).members.find(m => m.name === "Echo").member_id;
  const oldInvite = (await dm.api("invite")).invite, oldCode = door.code;
  await dm.api("remove_member", echo);
  Object.assign(door, await dm.api("phones"));
  assert.notEqual(door.code, oldCode);
  assert.notEqual((await dm.api("invite")).invite, oldInvite, "invitations stay open, with a new one");
  assert.equal((await ask(randomUUID(), {kind: "join", code: oldCode, name: "Echo", copy: randomUUID()})).status, 403);
  await mira.reload();
  await mira.getByText("Mira (you)").waitFor();

  // Guessing, closing invitations and turning phones off.
  const guess = code => ask(randomUUID(), {kind: "join", code, name: "Guesser", copy: randomUUID()});
  assert.equal((await guess("AAAAAA")).status, 403);
  await dm.api("seal");
  const sealed = (await dm.api("phones")).code;
  assert.notEqual(sealed, door.code, "closing invitations retires the old code");
  assert.equal((await guess(sealed)).text, "Invitation closed or replaced");
  for (let i = 0; i < 9; i++) await guess("AAAAAA");
  assert.equal((await guess(sealed)).status, 429, "guessing is slowed down");
  await dm.api("phones_off");
  await assert.rejects(raw(door.address, {path: "/", headers: {host: door.address}, agent: false}), "the port is closed");
  await until("Mira goes offline", async () => (await dm.state()).members.find(m => m.name === "Mira").online === false || null);

  // A phone that can look the computer up by name moves there before joining, so its icon and
  // character still work after the computer's address changes.
  const byName = await chromium.launch({args: ["--host-resolver-rules=MAP " + named + " 127.0.0.1"]});
  await dm.stop();
  dm = await serve("dm");
  const next = await dm.api("phones_on");
  const lena = await (await byName.newContext(devices["iPhone 14"])).newPage();
  lena.on("pageerror", error => errors.push("Lena: " + error.message));
  await lena.goto(next.link);
  await lena.waitForURL("http://" + next.name + "/#" + next.code);
  await lena.locator("#join").getByLabel("Character name").fill("Lena");
  await lena.locator("#join").getByLabel("Max HP").fill("22");
  await lena.getByRole("button", {name: "Join", exact: true}).click();
  await lena.getByText("tap Share").waitFor();
  await shot(lena, "11-icon-hint");
  const lenasIcon = await app(byName, lena.url());
  await lenasIcon.getByText("No fight yet").waitFor();
  await lenasIcon.getByRole("button", {name: "I'm hit"}).click();
  await lenasIcon.locator("#hp-sheet").getByLabel("Amount").fill("4");
  await lenasIcon.getByRole("button", {name: "Take damage"}).click();
  await until("Lena's HP", async () => (await vitals("Lena"))?.current_hp === 18);
  await lena.close();

  // Another night with a new game: the icon knows the character and asks only for the new code.
  await dm.stop();
  dm = await serve("dm");
  const later = await dm.api("phones_on");
  assert.equal(later.name, next.name);
  assert.notEqual(later.code, next.code);
  const form = lenasIcon.locator("#join");
  await form.getByLabel("Code on the DM's screen").waitFor();
  assert.equal(await form.getByLabel("Code on the DM's screen").inputValue(), "");
  assert.equal(await form.getByLabel("Character name").inputValue(), "Lena");
  await shot(lenasIcon, "12-new-game");
  await form.getByLabel("Code on the DM's screen").fill(later.code);
  await lenasIcon.getByRole("button", {name: "Join", exact: true}).click();
  await until("Lena keeps her HP", async () => (await vitals("Lena"))?.current_hp === 18);
  await lenasIcon.reload();
  await lenasIcon.getByText("No fight yet").waitFor();
  await byName.close();

  assert.deepEqual(errors.filter(e => !/ERR_CONNECTION|Failed to load resource/.test(e)), []);
  await browser.close();
  await dm.stop();
  console.log("Phone companion checks passed.");
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
  for (const child of helpers) if (child.exitCode === null) child.kill();
  fs.rmSync(data, {recursive: true, force: true});
  setTimeout(() => process.exit(), 200);
});

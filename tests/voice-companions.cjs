// R274: spoken damage and healing on companions, which live on their owner's sheet. The words are
// scripted, as in tests/voice.cjs.
//
//   cargo build --bins && node tests/voice-companions.cjs
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const {spawn} = require("node:child_process");
const {createInterface} = require("node:readline");
const {once} = require("node:events");
const {pathToFileURL} = require("node:url");
const {setTimeout: delay} = require("node:timers/promises");
const {chromium} = require("playwright");

const root = path.resolve(__dirname, "..");
const bin = process.env.AURORA_PARTY || path.join(process.env.CARGO_TARGET_DIR || path.join(root, "target"), "debug", "aurora-party");
const data = fs.mkdtempSync(path.join(os.tmpdir(), "voice-"));
const shots = process.env.VOICE_SHOTS;
if (shots) fs.mkdirSync(shots, {recursive: true});
let service, browser;

async function until(what, test, seconds = 10) {
  for (let i = 0; i < seconds * 10; i++) {
    if (await test()) return;
    await delay(100);
  }
  throw new Error("Timed out: " + what);
}

async function main() {
  service = spawn(bin, ["player", "--practice-service"], {env: {...process.env, HOME: data, XDG_DATA_HOME: data, LOCALAPPDATA: data, AURORA_NO_BROWSER: "1"}, stdio: ["pipe", "pipe", "inherit"]});
  service.stdin.write("null\n");
  const [ready] = await once(createInterface({input: service.stdout}), "line");
  browser = await chromium.launch({...(process.platform === "darwin" ? {channel: "chrome"} : {}), args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"]});
  const context = await browser.newContext({viewport: {width: 1920, height: 1080}, deviceScaleFactor: shots ? 2 : 1});
  context.setDefaultTimeout(10_000);
  const errors = [];

  // The helper's listener, with words said from here. `heard` counts the audio it was sent.
  let step = "missing", heard = 0, words = [], people = [], keep, phrases;
  await context.route("**/voice/**", async route => {
    const request = route.request(), url = new URL(request.url()), action = url.pathname.split("/").at(-1);
    if (request.method() === "OPTIONS") return route.continue();
    const audio = request.postDataBuffer();
    if (action === "fetch") step = "off";
    if (action === "open") { step = "listening"; phrases = JSON.parse(audio); }
    if (action === "close") { step = "off"; words = []; heard = 0; }
    if (action === "learn") { assert.equal(audio.length, 8 * 32000); people = [url.searchParams.get("who")]; }
    if (action === "forget") people = [];
    let body = {step, people, ...(step === "missing" ? {bytes: 6e8} : {})};
    if (action === "audio") {
      heard += audio.length / 32000;
      keep = url.searchParams.get("keep");
      body = {step, clock: heard, heard, read_time: .3, kept: [], slow: false, words: words.filter(word => word[0] >= +url.searchParams.get("since"))};
    }
    return route.fulfill({json: body, headers: {"access-control-allow-origin": "null"}});
  });
  const say = text => { let at = Math.max(heard, words.at(-1)?.[1] || 0) + .05; for (const word of text.split(" ")) { words.push([at, at + .05, word]); at += .06; } };

  const dm = await context.newPage();
  dm.on("pageerror", error => errors.push(error.message));
  await dm.goto(pathToFileURL(JSON.parse(ready).sheet).href);
  // The page's real microphone, whose audio can be lost for a moment the way a busy computer loses it.
  await dm.evaluate(() => {
    const real = window.tableMicrophone;
    window.tableMicrophone = options => real({...options, hear: (...piece) => { if (!window.microphoneLost) options.hear(...piece); }});
  });
  // Each step's time and how long the page takes for ten frames, which tells a slow computer from a stuck page.
  const began = Date.now(), pace = () => dm.evaluate(() => new Promise(done => { const from = performance.now(); let left = 10; const next = () => left-- ? requestAnimationFrame(next) : done(Math.round(performance.now() - from)); next(); }));
  const shot = async name => {
    if (!shots) return;
    await dm.screenshot({path: path.join(shots, name + ".png")});
    console.log(((Date.now() - began) / 1000).toFixed(1) + " s: " + name + ", ten frames in " + await pace() + " ms");
  };
  const state = () => dm.evaluate(async () => (await fetch(document.body.dataset.partyUrl + "/state", {method: "POST"})).json());
  const log = async kind => (await state()).combat.log.filter(entry => entry.kind === kind);
  const card = text => dm.locator("#dm-heard li").filter({hasText: text});
  const press = (text, name) => card(text).getByRole("button", {name, exact: true}).click();
  const listen = dm.locator("#dm-voice-open");
  await dm.locator("#dm-practice p").getByText("You play the monsters").waitFor();

  // Off by default. Ticking it opens the set-up window, which offers the download.
  assert.equal(await listen.isVisible(), false);
  await dm.locator("#dm-settings-open").click();
  await dm.locator("[data-settings-page=screen]").click();
  await dm.locator("[data-dm-setting=listen]").check();
  await dm.locator("#dm-voice-setup-note").getByText("about 600 MB").waitFor();
  await shot("1-download");
  await dm.locator("#dm-voice-fetch").click();
  await dm.locator("#dm-voice-toggle").click();
  await listen.getByText("Listening", {exact: true}).waitFor({state: "attached"});
  await dm.locator("#dm-voice-close").click();
  await until("audio arrives", () => heard > 1);

  // Lark's sheet gets a cannon that acts on Lark's turn, and an owl with its own initiative.
  const [sheet] = await Promise.all([context.waitForEvent("page"), dm.locator("#dm-practice-sheet").click()]);
  sheet.on("pageerror", error => errors.push("sheet: " + error.message));
  await sheet.waitForURL(/practice-sheet\.html$/);
  await sheet.evaluate(() => previewEncounter.transact(state => {
    const base = {kind: "", armor: "13", temporary: 0, speed: "", stats: "", attacks: "", abilities: "", command: "", duration: "", timerUnit: "seconds", remaining: 3600};
    companionControls.conjure(state, {...base, name: "Eldritch Cannon: Protector", maxHp: 25, currentHp: 25, initiative: null, turn: "owner", zeroHp: "vanish"}, null);
    companionControls.conjure(state, {...base, name: "Giant Owl", maxHp: 19, currentHp: 19, initiative: 9, turn: "separate"}, null);
    return "companions";
  }));
  const rows = async () => (await state()).combat.rows;
  await until("both companions are in the fight", async () => (await rows()).some(row => row.name === "Giant Owl") && (await rows()).some(row => row.riders?.length === 1));
  await dm.bringToFront();
  const hp = () => sheet.evaluate(() => { const now = previewEncounter.current(), card = name => { const found = now.companions.cards.find(card => card.name.includes(name)); return [found.currentHp, found.temporary || 0]; }; return {lark: encounterTracker.hp(now).current, cannon: card("Cannon"), owl: card("Owl")}; });
  const whole = await hp(), lark = whole.lark;
  const settle = (what, wanted) => until(what, async () => JSON.stringify(await hp()) === JSON.stringify({...whole, ...wanted}));
  const answer = async (text, name) => { await card(text).waitFor(); await delay(300); await press(text, name); };

  // By name, by what it is and by whose it is. The owner's own HP never moves.
  say("I swing at the cannon. 19? Hits. 9 slashing damage.");
  await card("9 slashing to Eldritch Cannon Protector?").getByText("Lark's companion").waitFor();
  if (shots) await shot("companion-guess");
  await answer("9 slashing to Eldritch", "Deal it");
  await settle("the cannon is hit", {cannon: [16, 0]});
  await sheet.locator("#party-notice").getByText("Eldritch Cannon: Protector: 9 damage").waitFor({state: "attached"});
  const hit = (await log("damage")).at(-1);
  assert.deepEqual([hit.to.name, hit.to.member_id ?? null, hit.amount, Boolean(hit.by?.enemy)], ["Eldritch Cannon: Protector", null, 9, true]);
  // A correction replaces it.
  say("Wait, 12.");
  await answer("Make that 12", "Change it");
  await settle("the hit is corrected", {cannon: [13, 0]});
  // The dashboard's Undo names the companion and gives it back.
  await dm.locator('#dm-hp-undo[title^="Undo 12 damage to Eldritch Cannon: Protector. Lark\'s sheet"]').waitFor();
  await dm.locator("#dm-hp-undo").click();
  await settle("the hit is undone", {});

  say("I attack Lark's owl. 18? Hits. 5 piercing damage.");
  await answer("5 piercing to Giant Owl?", "Deal it");
  await settle("the owl is hit", {owl: [14, 0]});
  say("I attack the familiar. Hits. 2 damage.");
  await answer("2 to Giant Owl?", "Deal it");
  await settle("the familiar is the owl", {owl: [12, 0]});
  // Right after a hit on its owner, a companion by name isn't taken for the owner.
  say("I attack Lark. Hits. 3 damage.");
  await answer("3 to Lark?", "Deal it");
  await settle("Lark is hit", {lark: lark - 3, owl: [12, 0]});
  say("I hit the owl for 4 damage.");
  await answer("4 to Giant Owl?", "Deal it");
  await settle("only the owl is hit", {lark: lark - 3, owl: [8, 0]});

  // By place: the owl stands beside the ogre-side attacker, everyone else is far off.
  const attacker = (await state()).combat.current;
  await context.route("**/state", async route => {
    const response = await route.fetch(), body = await response.json();
    if (body.role === "dm" && body.combat) {
      const riders = body.combat.rows.flatMap(row => row.riders || []);
      body.combat.places = [...body.combat.rows, ...riders].map((one, i) => ({row: one.id, size: 1, ...(one.id === attacker ? {x: 5.5, y: 5.5} : riders.includes(one) ? {x: 6.5, y: 5.5} : {x: 30.5 + 3 * i, y: 20.5})}));
    }
    return route.fulfill({response, json: body});
  });
  say("I swing at the thing right in front of me. 16? Hits. 6 damage.");
  await answer("6 to Eldritch Cannon Protector?", "Deal it");
  await settle("the described cannon is hit", {lark: lark - 3, owl: [8, 0], cannon: [19, 0]});

  // Healing on Lark's turn, where "my cannon" is Lark's. Attacking with it isn't an attack on it.
  for (let i = 0; i < 12 && (await rows()).find(row => row.name === "Lark").id !== (await state()).combat.current; i++) { await dm.locator("[data-edit=next]").click(); await delay(400); }
  await delay(1200);
  say("I cast mending on my cannon. 4 healing.");
  await answer("4 healing to Eldritch Cannon Protector?", "Heal");
  await settle("the cannon is mended", {lark: lark - 3, owl: [8, 0], cannon: [23, 0]});
  say("Now I shoot the ogre with my cannon. 18? Hits. 7 force damage.");
  await answer("7 force to Ogre?", "No");

  // Destroyed, it leaves the fight, and Undo brings it back.
  const {room_id} = await state(), cannon = (await rows()).flatMap(row => row.riders || [])[0].id;
  await dm.evaluate(async body => fetch(document.body.dataset.partyUrl + "/row_hp", {method: "POST", body: JSON.stringify(body)}), {room_id, row: cannon, healing: false, amount: 40});
  await until("the cannon is gone", async () => !(await rows()).some(row => row.riders?.length));
  assert.equal((await log("damage")).at(-1).amount, 23, "the history has what it really took");
  await dm.locator('#dm-hp-undo[title^="Undo 40 damage to Eldritch Cannon: Protector. Lark\'s sheet"]').waitFor();
  await dm.locator("#dm-hp-undo").click();
  await settle("the cannon is back", {lark: lark - 3, owl: [8, 0], cannon: [23, 0]});
  await until("and in the fight", async () => (await rows()).some(row => row.riders?.length));

  // A player who answers offers by hand gets a card about the companion.
  await sheet.evaluate(() => { const box = document.querySelector("[data-sheet-setting=autoAcceptOffers]"); box.checked = false; box.dispatchEvent(new Event("change", {bubbles: true})); });
  await dm.evaluate(async body => fetch(document.body.dataset.partyUrl + "/row_hp", {method: "POST", body: JSON.stringify(body)}), {room_id, row: cannon, healing: false, temp: true, amount: 5});
  const offer = sheet.locator(".party-offer-card").filter({hasText: "Eldritch Cannon: Protector: 5 temporary HP"});
  await offer.getByText("Temp HP 0 → 5").waitFor();
  await offer.getByRole("button", {name: "Accept"}).click();
  await settle("the temporary HP is taken", {lark: lark - 3, owl: [8, 0], cannon: [23, 5]});

  assert.deepEqual(errors, []);
  await context.unrouteAll({behavior: "ignoreErrors"});
  console.log("voice-companions: ok");
}

main().catch(async error => {
  console.error(error);
  if (shots) await browser?.contexts()[0]?.pages()[0]?.screenshot({path: path.join(shots, "failed.png")}).catch(() => console.error("The page no longer answers."));
  process.exitCode = 1;
}).finally(async () => {
  await browser?.close();
  service?.kill();
  fs.rmSync(data, {recursive: true, force: true, maxRetries: 5});
});

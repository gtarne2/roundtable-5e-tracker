// R240: Listen to the table, on the practice fight's dashboard. The words are scripted here, so no
// recognizer is needed; tests/voice-engine.cjs covers that part.
//
//   cargo build --bins && node tests/voice.cjs
//
// VOICE_SHOTS=<folder> also saves screenshots, and AURORA_PARTY picks another built helper.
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

async function until(what, test) {
  for (let i = 0; i < 100; i++) {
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
  const shot = name => shots && dm.screenshot({path: path.join(shots, name + ".png")});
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
  // Teaching a voice records eight seconds from the first words.
  await dm.locator("#dm-voice-people li").first().getByRole("button", {name: "Teach"}).click();
  await dm.locator("#dm-voice-teach-line").waitFor();
  await shot("2-teach");
  await until("the voice is known", () => people[0] === "@DM");
  await dm.locator("#dm-voice-people li").first().getByText("Voice known").waitFor();
  await dm.locator("#dm-voice-toggle").click();
  await listen.getByText("Listening", {exact: true}).waitFor({state: "attached"});
  await dm.locator("#dm-voice-close").click();
  await until("audio arrives", () => heard > 1);
  assert.equal(keep, "@DM", "only the DM speaks for a monster");
  assert.ok(phrases.includes("Brannoc") && phrases.includes("Scimitar"));

  // A monster's hit: the guess waits for a press, and Y presses it.
  say("I swing at Brannoc. Does a 19 hit? Yes. You take 11 slashing damage.");
  await card("11 slashing to Brannoc?").waitFor();
  assert.equal((await log("damage")).length, 0, "nothing is dealt by itself");
  await shot("3-guess");
  await delay(300);
  await dm.keyboard.press("y");
  await until("the hit lands", async () => (await log("damage")).length === 1);
  await until("the guess goes", async () => !await card("Brannoc?").count());
  // A correction replaces it instead of adding to it.
  say("Wait, 12.");
  await card("Make that 12").waitFor();
  await delay(300);
  await press("Make that 12", "Change it");
  await until("the hit is corrected", async () => { const hits = await log("damage"); return hits.length === 1 && hits[0].amount === 12; });

  // Lark's turn, with an unclear target and both voices kept.
  await dm.locator("[data-edit=next]").click();
  await until("both voices are kept", () => keep === "@DM/Lark");
  say("I attack the goblin warrior. 15? Hits. 7 damage.");
  await card("7 to who?").waitFor();
  await delay(300);
  await shot("4-who");
  await press("7 to who?", "Goblin Warrior 2");
  await until("the picked goblin is hit", async () => (await state()).combat.rows.find(row => row.name === "Goblin Warrior 2").enemy.hp === 3);

  // Abilities log themselves with their target. Undo takes one out, and it stays out.
  say("Then Lark casts fire bolts, or whatever it's called, at the Ogre.");
  await card("Lark: Fire Bolt on Ogre. Logged.").waitFor();
  await shot("5-logged");
  assert.deepEqual((await log("spell")).map(entry => [entry.spell, entry.to[0].name]), [["Fire Bolt", "Ogre"]]);
  await press("Lark: Fire Bolt", "Undo");
  await until("the note is gone", async () => !(await log("spell")).length);
  await delay(1500);
  assert.equal((await log("spell")).length, 0);
  // An unknown name is asked about.
  say("I'm going to use Thunder Leap on the Ogre.");
  await card("Log “Thunder Leap” on Ogre for Lark?").waitFor();
  await delay(300);
  await press("Thunder Leap", "Log it");
  await until("the new name is logged", async () => (await log("spell"))[0]?.spell === "Thunder Leap");

  // Damage the DM typed first makes its guess go away.
  await dm.locator("[data-edit=next]").click();
  await until("Brannoc's turn", () => keep === "@DM/Brannoc");
  say("I hit the Ogre. 9 damage.");
  await card("9 to Ogre?").waitFor();
  const ogre = (await state()).combat.rows.find(row => row.name === "Ogre");
  await dm.locator(`#dm-turns [data-row="${ogre.id}"] button.dm-turn-hp`).click();
  await dm.locator("#dm-row-hp input").first().fill("9");
  await dm.keyboard.press("Enter");
  await until("the typed hit answers the guess", async () => !await card("9 to Ogre?").count());
  assert.equal((await state()).combat.rows.find(row => row.name === "Ogre").enemy.hp, ogre.enemy.hp - 9);
  await listen.click();
  await listen.getByText("Listen", {exact: true}).waitFor();
  assert.equal(step, "off", "pressing it again stops the recognizer");

  // Safari: the microphone lives in a small window from the helper, and closing it stops listening.
  await dm.evaluate(() => Object.defineProperty(navigator, "userAgent", {value: "Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15"}));
  heard = 0;
  const [small] = await Promise.all([context.waitForEvent("page"), listen.click()]);
  small.on("pageerror", error => errors.push("microphone: " + error.message));
  await small.getByText("Roundtable is listening").waitFor();
  await until("audio arrives from the window", () => heard > 1);
  if (shots) await small.screenshot({path: path.join(shots, "6-window.png")});
  await small.close();
  await listen.getByText("Listen", {exact: true}).waitFor();
  assert.deepEqual(errors, []);
  console.log("voice: ok");
}

main().catch(async error => {
  console.error(error);
  if (shots) await browser?.contexts()[0]?.pages()[0]?.screenshot({path: path.join(shots, "failed.png")});
  process.exitCode = 1;
}).finally(async () => {
  await browser?.close();
  service?.kill();
  fs.rmSync(data, {recursive: true, force: true, maxRetries: 5});
});

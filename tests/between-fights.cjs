// Between fights: the DM's time buttons (R223) and what a rest brings back (R224), with the
// practice fight's dashboard and Lark's own sheet.
//
//   cargo build --bins && node tests/between-fights.cjs
//
// BETWEEN_SHOTS=<folder> also saves screenshots, and AURORA_PARTY picks another built helper.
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
const data = fs.mkdtempSync(path.join(os.tmpdir(), "between-fights-"));
const shots = process.env.BETWEEN_SHOTS;
if (shots) fs.mkdirSync(shots, {recursive: true});
let service, browser;

async function until(what, test) {
  for (let i = 0; i < 100; i++) {
    const value = await test();
    if (value) return value;
    await delay(100);
  }
  await browser?.contexts()[0]?.pages()[0]?.screenshot({path: path.join(os.tmpdir(), "between-fights-failed.png")});
  throw new Error("Timed out: " + what);
}

async function main() {
  service = spawn(bin, ["player", "--practice-service"], {env: {...process.env, HOME: data, XDG_DATA_HOME: data, AURORA_NO_BROWSER: "1"}, stdio: ["pipe", "pipe", "inherit"]});
  service.stdin.write("null\n");
  const [ready] = await once(createInterface({input: service.stdout}), "line");
  browser = await chromium.launch(process.platform === "darwin" ? {channel: "chrome"} : {});
  const context = await browser.newContext({viewport: {width: 1920, height: 1080}, deviceScaleFactor: shots ? 2 : 1});
  context.setDefaultTimeout(10_000);
  const errors = [];
  const watch = (page, name) => page.on("pageerror", error => errors.push(name + ": " + error.message));
  const dm = await context.newPage();
  watch(dm, "dashboard");
  await dm.goto(pathToFileURL(JSON.parse(ready).sheet).href);
  const shot = (page, name) => shots && page.screenshot({path: path.join(shots, name + ".png")});
  const state = () => dm.evaluate(async () => (await fetch(document.body.dataset.partyUrl + "/state", {method: "POST"})).json());
  await dm.locator("#dm-practice p").getByText("You play the monsters").waitFor();
  const [sheet] = await Promise.all([context.waitForEvent("page"), dm.locator("#dm-practice-sheet").click()]);
  watch(sheet, "sheet");
  await sheet.waitForURL(/practice-sheet\.html$/);
  await dm.bringToFront();

  const time = dm.locator("#dm-time"), pass = name => time.getByRole("button", {name, exact: true}).click();
  await until("Lark's sheet is in the fight", () => sheet.evaluate(() => Boolean(previewEncounter.current().progress?.partyClock)));
  assert.equal(await time.isVisible(), false, "turns keep the time during a fight");

  // Spent in the fight: slots, a wand's charges, and three effects of different lengths.
  await sheet.evaluate(() => previewEncounter.transact(state => {
    const progress = state.progress;
    progress.resources.push({key: "Custom:wand", name: "Wand", capacity: 3, recovery: "dawn"});
    Object.assign(progress.used, {"Spell slot:1": 2, "Spell slot:2": 1, "Spell slot:3": 1, "Custom:wand": 2});
    for (const [name, kind, remaining] of [["Shield", "start", 1], ["Hex", "seconds", 3600], ["Mage Armor", "seconds", 28800]])
      progress.effects.push({id: ++progress.sequence, name, target: "owner", category: "effect", kind, remaining, notes: ""});
    return "test setup";
  }));
  const active = () => sheet.evaluate(() => effectControls.entries(previewEncounter.current()).filter(effectControls.active).map(e => e.name).sort().join());
  const used = () => sheet.evaluate(() => previewEncounter.current().progress.used);

  await dm.getByRole("button", {name: "End encounter", exact: true}).click();
  await dm.locator("#dm-end-confirm").click();
  for (const dialog of await dm.locator("dialog[open]").all()) await dialog.getByRole("button", {name: "Close"}).first().click();
  // Nobody was hurt, and it is still a fight that ended.
  await until("the DM's after-fight tools", () => dm.evaluate(() => document.getElementById("dm-initiative").dataset.phase === "after"));
  await sheet.getByText("The fight is over", {exact: true}).waitFor({state: "attached"});
  await until("the fight is over on the sheet", () => sheet.evaluate(() => !previewEncounter.current().progress.partyClock));
  assert.equal(await active(), "Hex,Mage Armor,Shield");

  await pass("10 min");
  await until("Shield runs out", async () => await active() === "Hex,Mage Armor");
  await dm.locator("#dm-rest-status").getByText("10 min passed.").waitFor();
  await pass("1 hour");
  await until("Hex runs out", async () => await active() === "Mage Armor");
  await sheet.locator("#encounter-status").getByText("1 h passed. Ended: Hex.").waitFor({state: "attached"});
  await sheet.bringToFront();
  await shot(sheet, "1-sheet-time");
  await dm.bringToFront();
  await shot(dm, "2-dm-time");
  await pass("8 hours");
  await until("Mage Armor runs out", async () => await active() === "");

  // Arcane Recovery for a level 5 Wizard: up to 3 levels of slots, once per long rest.
  await sheet.bringToFront();
  const dialog = sheet.locator("#rest-dialog"), slots = dialog.locator("#rest-slots");
  const rest = kind => sheet.evaluate(kind => document.querySelector("#rest-picker [data-rest=" + kind + "]").click(), kind);
  await rest("short");
  await slots.getByText("3 of 3 levels left.").waitFor();
  await slots.getByLabel("Level 3").fill("1");
  await slots.getByLabel("Level 1").fill("1");
  await slots.getByText("1 too many levels.").waitFor();
  await dialog.getByRole("button", {name: "Complete rest"}).click();
  assert.equal(await dialog.isVisible(), true, "too many levels don't go through");
  await slots.getByLabel("Level 3").fill("0");
  await slots.getByLabel("Level 2").fill("1");
  await slots.getByText("0 of 3 levels left.").waitFor();
  await shot(sheet, "3-short-rest");
  await dialog.getByRole("button", {name: "Complete rest"}).click();
  await until("slots come back", async () => { const now = await used(); return now["Spell slot:1"] === 1 && !now["Spell slot:2"] && now["Spell slot:3"] === 1; });
  assert.equal((await used())["Custom:wand"], 2, "a short rest isn't dawn");
  await rest("short");
  assert.equal(await slots.isVisible(), false, "once per long rest");
  await dialog.getByRole("button", {name: "Cancel"}).click();

  // The long rest brings everything back, the wand included.
  await rest("long");
  await dialog.locator("#rest-summary").getByText("Wand").waitFor();
  await shot(sheet, "4-long-rest");
  await dialog.getByRole("button", {name: "Complete rest"}).click();
  await until("all is back", async () => Object.keys(await used()).length === 0);

  // Calling a long rest takes the short one off the sheet, and a rest from the header answers it.
  await dm.bringToFront();
  const called = kind => dm.locator(`[data-party-rest=${kind}]`).click(), said = dm.locator("#dm-rest-status");
  await called("short");
  await sheet.getByText("The DM calls a short rest").waitFor();
  await called("long");
  await sheet.getByText("The DM calls a long rest").waitFor();
  assert.equal(await sheet.getByText("The DM calls a short rest").count(), 0);
  await pass("1 hour");
  await said.getByText(/^1 hour passed\. Long rest: .*waiting on Lark\.$/).waitFor();
  await rest("long");
  await dialog.getByRole("button", {name: "Complete rest"}).click();
  await said.getByText(/Long rest: .*Lark.* done\.$/).waitFor();
  await until("the call left the sheet", async () => await sheet.getByText("The DM calls a long rest").count() === 0);
  await shot(dm, "5-rests");
  assert.deepEqual(errors, []);
}

main().then(() => console.log("Between fights passed"), error => { console.error(error); process.exitCode = 1; })
  .finally(async () => { await browser?.close(); service?.kill(); fs.rmSync(data, {recursive: true, force: true}); });

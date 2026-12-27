// R173: the DM's Undo for HP changes, on the practice fight's dashboard and Lark's own sheet.
//
//   cargo build --bins && node tests/hp-undo.cjs
//
// UNDO_SHOTS=<folder> also saves screenshots, and AURORA_PARTY picks another built helper.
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
const data = fs.mkdtempSync(path.join(os.tmpdir(), "hp-undo-"));
const shots = process.env.UNDO_SHOTS;
if (shots) fs.mkdirSync(shots, {recursive: true});
let service, browser;

async function until(what, test) {
  for (let i = 0; i < 100; i++) {
    const value = await test();
    if (value) return value;
    await delay(100);
  }
  await browser?.contexts()[0]?.pages()[0]?.screenshot({path: path.join(os.tmpdir(), "hp-undo-failed.png")});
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
  const hero = async name => (await state()).members.find(m => m.name === name).inspection?.vitals;
  const enemy = async name => (await state()).combat.rows.find(r => r.name === name).enemy;
  const log = async kind => (await state()).combat.log.filter(entry => entry.kind === kind);
  const undo = dm.locator("#dm-hp-undo"), said = dm.locator("#dm-initiative-status");
  const offered = label => undo.getByText(label, {exact: true}).waitFor();
  // The turn list's own HP box, so the selected creature stays as it is.
  const hit = async (name, amount, op = "Damage") => {
    const id = (await state()).combat.rows.find(r => r.name === name).id;
    await dm.locator(`#dm-turns [data-row="${id}"] button.dm-turn-hp`).click();
    await dm.locator("#dm-row-hp input").first().fill(String(amount));
    await dm.locator("#dm-row-hp").getByRole("button", {name: op, exact: true}).click();
    await dm.locator("#dm-row-hp").waitFor({state: "hidden"});
  };
  await dm.locator("#dm-practice p").getByText("You play the monsters").waitFor();
  assert.equal(await undo.isVisible(), false, "nothing to undo yet");

  // A typo that drops the Ogre, noticed a turn later. The kill leaves the log with it.
  await hit("Ogre", 9);
  await offered("Undo 9 damage to Ogre");
  await hit("Ogre", 90);
  await offered("Undo 59 damage to Ogre");
  assert.equal((await log("down")).length, 1);
  await dm.locator("[data-edit=next]").click();
  await until("the turn moves", async () => { const {combat} = await state(); return combat.rows.find(r => r.id === combat.current).name === "Lark"; });
  await shot(dm, "1-dm-undo");
  // R243: one Undo at a time. Next Turn came last, so the HP waits under the turn's options.
  assert.equal(await undo.isVisible(), false);
  await dm.locator("summary", {hasText: "More enemy and turn options"}).click();
  const later = dm.locator("#dm-undo-other");
  await later.getByText("Undo 59 damage to Ogre", {exact: true}).waitFor();
  await later.dblclick();
  await until("the Ogre is back up", async () => (await enemy("Ogre")).hp === 59);
  assert.equal(await said.textContent(), "Undone: Ogre goes back to 59 HP.");
  await later.getByText("Undo 9 damage to Ogre", {exact: true}).waitFor();
  await shot(dm, "2-dm-undone");
  const {combat} = await state();
  assert.equal(combat.rows.find(r => r.id === combat.current).name, "Lark", "the turn stays where it is");
  assert.deepEqual([(await log("down")).length, (await log("damage")).length], [0, 1]);
  await later.click();
  await until("full HP", async () => (await enemy("Ogre")).hp === 68);
  await later.waitFor({state: "hidden"});

  // Healing goes back the same way.
  await hit("Ogre", 10);
  await hit("Ogre", 4, "Heal");
  await offered("Undo 4 healing on Ogre");
  await undo.click();
  await until("the healing is gone", async () => (await enemy("Ogre")).hp === 58);

  // Lark's sheet takes damage by itself, and gives it back by itself.
  const [sheet] = await Promise.all([context.waitForEvent("page"), dm.locator("#dm-practice-sheet").click()]);
  watch(sheet, "sheet");
  await sheet.waitForURL(/practice-sheet\.html$/);
  await sheet.getByText("Your turn").first().waitFor();
  await until("Lark's HP", async () => (await hero("Lark"))?.current_hp);
  const full = (await hero("Lark")).current_hp, rail = sheet.locator("#party-offer-rail"), notice = sheet.locator("#party-notice");
  await dm.bringToFront();
  await hit("Lark", 12);
  await until("Lark is hurt", async () => (await hero("Lark")).current_hp === full - 12);
  await offered("Undo 12 damage to Lark");
  await undo.click();
  await until("Lark gets it back", async () => (await hero("Lark")).current_hp === full);
  await notice.getByText(`The DM took back 12 damage · HP ${full - 12} → ${full}`).waitFor();
  assert.equal(await rail.locator("[data-kind=reversal]").count(), 0, "nothing for Lark to press");

  // Lark took more since, at the table. Only the DM's part goes back.
  await hit("Lark", 10);
  await until("Lark is hurt again", async () => (await hero("Lark")).current_hp === full - 10);
  await sheet.bringToFront();
  await shot(sheet, "3-sheet");
  const box = sheet.locator("[data-hp-quick]").filter({visible: true}).first();
  await box.locator("[data-hp-amount]").fill("3");
  await box.locator("[data-hp-op=damage]").click();
  await until("three more", async () => (await hero("Lark")).current_hp === full - 13);
  await dm.bringToFront();
  await undo.click();
  await until("ten back", async () => (await hero("Lark")).current_hp === full - 3);
  await delay(1500);
  assert.equal((await hero("Lark")).current_hp, full - 3, "once");

  // Fireball: the area comes back with the choices the DM made, and applies again.
  await sheet.bringToFront();
  await sheet.getByRole("button", {name: "Cast Fireball", exact: true}).first().click();
  const cast = sheet.locator("#cast-dialog");
  for (const pick of await cast.locator("#cast-save-targets label").filter({hasText: /Goblin/}).locator("input").all()) await pick.check();
  await cast.locator("[name=saveDamage]").fill("28");
  await cast.getByRole("button", {name: "Confirm cast", exact: true}).click();
  await dm.bringToFront();
  const area = dm.locator("#dm-areas");
  await area.getByText("Fireball").first().waitFor();
  await area.locator("select").first().selectOption("succeeded");
  const chosen = () => area.locator("tr:has(select)").evaluateAll(rows => rows.map(row => [...row.cells].map(cell => cell.querySelector("select, input")?.value ?? cell.textContent)));
  const before = await chosen();
  const goblins = async () => (await state()).combat.rows.filter(r => /Goblin/.test(r.name)).map(r => r.enemy.hp);
  const standing = await goblins();
  await area.getByRole("button", {name: "Apply", exact: true}).click();
  await until("Fireball lands", async () => (await goblins()).some((hp, i) => hp < standing[i]));
  await offered("Undo Fireball on 3 creatures");
  await undo.click();
  await area.getByText("Fireball").first().waitFor();
  assert.deepEqual(await goblins(), standing);
  assert.deepEqual(await chosen(), before, "the same rolls, outcomes and amounts");
  assert.match(await said.textContent(), /^Undone for 3 creatures\. Fireball is waiting to be resolved again\.$/);
  await shot(dm, "4-area-back");
  await area.getByRole("button", {name: "Apply", exact: true}).click();
  await until("Fireball lands again", async () => (await goblins()).some((hp, i) => hp < standing[i]));
  await area.waitFor({state: "hidden"});

  assert.deepEqual(errors, []);
  console.log("hp-undo: all checks passed");
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  await browser?.close();
  service?.stdin.end();
  service?.kill();
  await delay(200);
  fs.rmSync(data, {recursive: true, force: true});
});

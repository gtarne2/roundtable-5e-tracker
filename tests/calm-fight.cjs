// R243: what a fight no longer shows, on the practice fight's dashboard and Lark's own sheet.
//
//   cargo build --bins && node tests/calm-fight.cjs
//
// CALM_SHOTS=<folder> also saves screenshots, and AURORA_PARTY picks another built helper.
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
const data = fs.mkdtempSync(path.join(os.tmpdir(), "calm-fight-"));
const shots = process.env.CALM_SHOTS;
if (shots) fs.mkdirSync(shots, {recursive: true});
let service, browser;

async function until(what, test) {
  for (let i = 0; i < 100; i++) {
    const value = await test();
    if (value) return value;
    await delay(100);
  }
  await browser?.contexts()[0]?.pages()[0]?.screenshot({path: path.join(os.tmpdir(), "calm-fight-failed.png")});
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
  const row = name => dm.locator("#dm-turns .dm-turn").filter({hasText: name}).first();
  const at = (page, selector) => page.locator(selector).first().evaluate(node => { const box = node.getBoundingClientRect(); return [Math.round(box.x), Math.round(box.y)]; });
  await dm.locator("#dm-practice p").getByText("You play the monsters").waitFor();
  const [sheet] = await Promise.all([context.waitForEvent("page"), dm.locator("#dm-practice-sheet").click()]);
  watch(sheet, "sheet");
  await sheet.waitForURL(/practice-sheet\.html$/);
  await until("Lark's sheet is in the fight", () => sheet.evaluate(() => Boolean(previewEncounter.current().progress?.partyClock)));
  await dm.bringToFront();

  // One Add button in a fight, with the three ways to add someone behind it.
  const library = dm.locator("#dm-open-library");
  assert.equal(await library.isVisible(), false);
  await dm.locator("#dm-add-open").click();
  await library.waitFor();
  await shot(dm, "1-add");
  await dm.keyboard.press("Escape");
  await library.waitFor({state: "hidden"});
  // Practice has no Room menu, so what would wait there stays.
  await dm.locator("#dm-files-open").waitFor();

  // Three ticked: a number and Enter, with no window. The turn list stays where it is.
  const list = await at(dm, "#dm-turns");
  for (const name of ["Goblin Warrior 1", "Goblin Warrior 2", "Ogre"]) await row(name).locator("input[type=checkbox]").check();
  await dm.locator("#dm-ticked-amount").fill("3");
  await dm.locator("#dm-ticked-amount").press("Enter");
  await until("the Ogre is hit", async () => (await enemy("Ogre")).hp === 65);
  assert.equal(await dm.locator("dialog[open]").count(), 0);
  assert.equal(await dm.locator("#dm-ticked").isVisible(), false, "the ticks are gone");
  await dm.locator("#dm-hp-undo").getByText("Undo Damage on 3 creatures", {exact: true}).waitFor();
  await dm.locator("#dm-hp-undo").click();
  await until("all three are back", async () => (await enemy("Ogre")).hp === 68);
  // A save or a type still gets the window, with the same creatures ticked.
  await row("Ogre").locator("input[type=checkbox]").check();
  await dm.locator("#dm-ticked-damage").click();
  await dm.locator("dialog[open] form").first().waitFor();
  await dm.keyboard.press("Escape");
  await dm.locator("#dm-ticked-clear").click();

  // Damage reaches the sheet with one line of news, one Undo that names it, and nothing moving.
  await sheet.bringToFront();
  const places = async () => [await at(sheet, "#combat-turn-order"), await at(sheet, "#key-stats .hp-card"), await at(sheet, "#undo-turn").then(([, y]) => y)];
  const before = await places(), full = (await hero("Lark")).current_hp;
  await sheet.evaluate(() => {
    window.flashes = 0;
    const badge = document.querySelector(".party-chip-count");
    new MutationObserver(() => { if (!badge.hidden) window.flashes += 1; }).observe(badge, {attributes: true});
  });
  await dm.bringToFront();
  await row("Lark").locator("button.dm-turn-hp").click();
  await dm.locator("#dm-row-hp input").first().fill("4");
  await dm.keyboard.press("Enter");
  await until("Lark is hurt", async () => (await hero("Lark")).current_hp === full - 4);
  await sheet.bringToFront();
  await sheet.locator("#party-notice").getByText(`HP ${full} → ${full - 4}`).waitFor();
  assert.equal(await sheet.locator("#undo-turn").innerText().then(text => text.replace(/\s+/g, " ")), "Undo 4 damage");
  assert.deepEqual(await places(), before);
  assert.equal(await sheet.evaluate(() => window.flashes), 0, "nothing to answer, so no badge");
  await shot(sheet, "2-hit");
  // In a 3D scene the news is a letter, which needs something to press. Here it is only text.
  const away = sheet.locator("#party-notice button");
  assert.deepEqual([await away.count(), await away.isVisible()], [1, false]);

  // A spell goes with its lowest slot in one press. The arrow asks which one.
  const used = () => sheet.evaluate(() => previewEncounter.current().progress.used["Spell slot:1"] || 0);
  await until("Lark's turn", async () => {
    const {combat} = await state();
    if (combat.rows.find(r => r.id === combat.current).name === "Lark") return true;
    await dm.locator("[data-edit=next]").click();
  });
  const missile = sheet.locator('#action-groups article:has(.option-title:text-is("Magic Missile"))').first(), slots = await used();
  await missile.locator("[data-cast-options]").click();
  await sheet.locator("#cast-dialog").waitFor();
  await sheet.locator("#cancel-cast").click();
  await missile.locator("[data-cast-spell]").click();
  await until("the slot is spent", async () => await used() === slots + 1);
  assert.equal(await sheet.locator("#cast-dialog").isVisible(), false);
  await sheet.locator("#undo-turn").click();
  await until("the slot is back", async () => await used() === slots);

  // The DM's concentration reminder goes when the player answers, kept as well as lost, and a
  // second save keeps the second reminder. The turn hasn't moved.
  await sheet.evaluate(() => previewEncounter.transact(state => {
    state.focus.active = {id: ++state.focus.sequence, name: "Fly", remaining: 600, label: "10 minutes"};
    return "Fly";
  }));
  await until("the DM sees Fly", async () => (await hero("Lark")).concentration === "Fly");
  const checks = dm.locator("#dm-concentration > li"), waiting = count => until(count + " to roll", async () => await checks.count() === count);
  const hurt = async amount => {
    await dm.bringToFront();
    await row("Lark").locator("button.dm-turn-hp").click();
    await dm.locator("#dm-row-hp input").first().fill(String(amount));
    await dm.keyboard.press("Enter");
  };
  const answer = async name => { await sheet.bringToFront(); await sheet.locator("#concentration-reminder").getByRole("button", {name, exact: true}).click(); };
  const {current} = (await state()).combat;
  await hurt(2);
  await waiting(1);
  await sheet.locator("#concentration-reminder").waitFor();
  await hurt(3);
  await waiting(2);
  await shot(dm, "2-checks");
  await answer("Kept concentration");
  await waiting(1);
  await checks.getByText("Lark took 3 damage").waitFor();
  await answer("Kept concentration");
  await waiting(0);
  assert.equal((await hero("Lark")).concentration, "Fly", "kept");
  await hurt(1);
  await waiting(1);
  await answer("Lost concentration");
  await waiting(0);
  assert.equal((await state()).combat.current, current, "no turn went by");

  // A condition is one line with End, and an empty column still opens its windows.
  await sheet.locator("#rest-picker").evaluate(dialog => dialog.showModal());
  assert.equal(await sheet.locator("#rest-picker").isVisible(), true);
  await sheet.keyboard.press("Escape");
  await dm.bringToFront();
  await row("Lark").click();
  await dm.locator("#dm-enemy-detail summary", {hasText: "Add a condition"}).click();
  await dm.locator("#dm-enemy-detail").getByRole("button", {name: "Prone", exact: true}).click();
  await sheet.bringToFront();
  const prone = sheet.locator("#effect-list .effect-line").filter({hasText: "Prone"});
  await prone.waitFor();
  assert.ok((await prone.boundingBox()).height < 70, "one line");
  await shot(sheet, "3-prone");
  await prone.getByRole("button", {name: /^End/}).click();
  await prone.waitFor({state: "detached"});

  // Afterwards there is one Show recap button on each screen.
  await dm.bringToFront();
  await dm.getByRole("button", {name: "End encounter", exact: true}).click();
  await dm.locator("#dm-end-confirm").click();
  for (const page of [dm, sheet]) {
    await page.bringToFront();
    const recap = page.locator("#recap-popup");
    await recap.waitFor();
    await recap.getByRole("button", {name: "Close"}).first().click();
  }
  assert.deepEqual(await dm.locator("#dm-recap button").allInnerTexts(), ["Show recap"]);
  assert.deepEqual(await sheet.locator("#party-recap button").allInnerTexts(), ["Show recap"]);
  await shot(sheet, "4-after");
  await dm.bringToFront();
  await shot(dm, "5-after");
  assert.equal(await dm.locator("#dm-add-open").isVisible(), false);
  assert.deepEqual(errors, []);
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  await browser?.close();
  service?.stdin.end();
  service?.kill();
  await delay(200);
  fs.rmSync(data, {recursive: true, force: true});
});

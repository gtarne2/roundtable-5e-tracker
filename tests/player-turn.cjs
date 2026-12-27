// R171 and R172: a player's turn on the sheet, in the practice fight. The damage box after an
// attack, the DM's one-line answer to it, what the combat page folds away once the action is
// spent, and the actions anyone can take. Build first with `cargo build --bins`.
// TURN_SHOTS=<folder> saves screenshots, and AURORA_PARTY picks another built helper.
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
const data = fs.mkdtempSync(path.join(os.tmpdir(), "player-turn-"));
const shots = process.env.TURN_SHOTS;
if (shots) fs.mkdirSync(shots, {recursive: true});
let service, browser;

async function until(what, test) {
  for (let i = 0; i < 100; i++) {
    const value = await test();
    if (value) return value;
    await delay(100);
  }
  throw new Error("Timed out: " + what);
}

async function main() {
  service = spawn(bin, ["player", "--practice-service"], {env: {...process.env, HOME: data, XDG_DATA_HOME: data, AURORA_NO_BROWSER: "1"}, stdio: ["pipe", "pipe", "inherit"]});
  service.stdin.write("null\n");
  const [ready] = await once(createInterface({input: service.stdout}), "line");
  browser = await chromium.launch(process.platform === "darwin" ? {channel: "chrome"} : {});
  const context = await browser.newContext({viewport: {width: 1920, height: 1080}});
  context.setDefaultTimeout(10_000);
  const errors = [];
  const watch = (page, name) => page.on("pageerror", error => errors.push(name + ": " + error.message));
  const dm = await context.newPage();
  watch(dm, "dashboard");
  await dm.goto(pathToFileURL(JSON.parse(ready).sheet).href);
  const shot = (page, name) => shots && page.screenshot({path: path.join(shots, name + ".png")});
  const state = () => dm.evaluate(async () => (await fetch(document.body.dataset.partyUrl + "/state", {method: "POST"})).json());
  const enemy = async name => (await state()).combat.rows.find(r => r.name === name).enemy;
  const next = async name => {
    await dm.locator("[data-edit=next]").click();
    await dm.locator("#dm-practice p strong").getByText(name, {exact: true}).waitFor();
  };
  await dm.locator("#dm-practice p").getByText("You play the monsters").waitFor();
  await next("Lark");
  const [sheet] = await Promise.all([context.waitForEvent("page"), dm.locator("#dm-practice-sheet").click()]);
  watch(sheet, "sheet");
  await sheet.waitForURL(/practice-sheet\.html$/);
  await sheet.bringToFront();
  await sheet.getByText("Your turn").first().waitFor();
  const actions = sheet.locator("#action .option-row:visible");
  const box = sheet.locator(".strike-hit");
  const amount = box.getByLabel("Damage", {exact: true}), who = box.getByLabel("Who you hit");
  const said = text => box.getByText(text, {exact: true}).waitFor();
  const cast = name => sheet.locator("#action .option-row").filter({has: sheet.locator(".option-title", {hasText: new RegExp("^" + name + "$")})}).locator("[data-cast-spell]").click();
  const undo = async rows => {
    await sheet.locator("#undo-turn").click();
    await until("Undo unfolds the list", async () => await actions.count() === rows);
  };

  // Everything is open at first, and nothing asks for damage.
  await sheet.locator('[data-nav="action"]').click();
  const all = await actions.count();
  assert.ok(all > 3);
  assert.equal(await box.count(), 0);
  assert.deepEqual(await sheet.locator("[data-common-action]").allTextContents(), ["Dash", "Disengage", "Dodge", "Help", "Hide", "Ready", "Search"]);

  // Dodge spends the action, folds the list, and the DM sees it as a condition.
  await sheet.locator('[data-common-action="Dodge"]').click();
  await sheet.getByRole("button", {name: "Show all " + all, exact: true}).click();
  assert.equal(await actions.count(), all);
  await sheet.getByRole("button", {name: "Hide used options", exact: true}).click();
  assert.equal(await actions.count(), 0);
  assert.equal(await box.count(), 0, "Dodge has no damage");
  await until("The DM sees Dodging", async () => (await state()).members.find(m => m.name === "Lark").inspection.vitals.conditions?.includes("Dodging"));
  await shot(sheet, "1-dodge");
  await undo(all);

  // The damage box is off until the player asks for it.
  await cast("Fire Bolt");
  await until("The action is spent", async () => await actions.count() === 1);
  assert.equal(await box.count(), 0, "off by default");
  await undo(all);
  await sheet.evaluate(() => document.querySelector('[data-sheet-setting="sendHits"]').click());

  // A spell attack leaves its own row, with the cursor in the damage box.
  await cast("Fire Bolt");
  await amount.waitFor();
  await until("The cursor is in the box", () => amount.evaluate(node => node === document.activeElement));
  assert.equal(await actions.count(), 1);
  assert.equal(await who.inputValue(), "", "with several enemies nobody is guessed");
  await amount.fill("9");
  await delay(1500);
  assert.equal(await amount.inputValue(), "9", "typing survives the room's updates");
  await amount.press("Enter");
  assert.equal(((await state()).combat.areas || []).length, 0, "nothing goes out without a target");
  await who.selectOption({label: "Ogre"});
  await shot(sheet, "2-damage-box");
  await amount.press("Enter");
  await said("Sent 9 to the DM for Ogre.");
  assert.equal(await amount.isVisible(), false);

  // The DM reads one sentence and presses Apply.
  const hit = dm.locator("#dm-areas .dm-area");
  await hit.getByText("Lark's Fire Bolt hits Ogre for 9 fire.", {exact: true}).waitFor();
  assert.equal(await hit.locator("table").count(), 0);
  await dm.bringToFront();
  await shot(dm, "3-dm");
  // R240: Space presses the waiting Apply.
  await hit.locator("[data-space]").waitFor();
  await delay(600);
  await dm.keyboard.press(" ");
  await until("The Ogre is hurt", async () => (await enemy("Ogre")).hp === 59);
  await sheet.bringToFront();
  await said("Ogre took 9.");
  assert.ok((await state()).combat.log.some(entry => JSON.stringify(entry).includes("Fire Bolt")), "the fight log has it");

  // R173: the DM's Undo takes it back too, and the hit returns to be applied or dismissed.
  await dm.bringToFront();
  await dm.locator("#dm-hp-undo").getByText("Undo 9 damage to Ogre", {exact: true}).click();
  await until("The Ogre has its HP back", async () => (await enemy("Ogre")).hp === 68);
  assert.ok(!(await state()).combat.log.some(entry => entry.kind === "damage"), "the fight log forgets it");
  await said("Sent 9 to the DM for Ogre.");
  await hit.getByRole("button", {name: "Apply", exact: true}).click();
  await until("The Ogre is hurt again", async () => (await enemy("Ogre")).hp === 59);
  await said("Ogre took 9.");
  await sheet.bringToFront();

  // Undoing the spell takes the box away; the next one starts empty and remembers the target.
  await undo(all);
  assert.equal(await box.count(), 0);
  await cast("Fire Bolt");
  await amount.waitFor();
  assert.equal(await amount.inputValue(), "");
  assert.equal(await who.locator("option:checked").textContent(), "Ogre");

  // With the setting off there is no box at all.
  await sheet.evaluate(() => document.querySelector('[data-sheet-setting="sendHits"]').click());
  await box.waitFor({state: "detached"});
  await sheet.evaluate(() => document.querySelector('[data-sheet-setting="sendHits"]').click());
  await amount.waitFor();

  // An unused box leaves with the turn. An opportunity attack then works off-turn.
  await sheet.locator("#end-my-turn").click();
  await box.waitFor({state: "detached"});
  await sheet.locator('[data-nav="reaction"]').click();
  const swing = sheet.locator("[data-opportunity]").first(), weapon = await swing.textContent();
  await swing.click();
  await amount.waitFor();
  assert.equal(await swing.isDisabled(), true, "the reaction is spent");
  await amount.fill("4");
  await amount.press("Enter");
  await hit.getByText(new RegExp("^Lark's " + weapon + " hits Ogre for 4 ")).waitFor();
  await hit.getByRole("button", {name: "Dismiss", exact: true}).click();
  await said("The DM set this damage aside.");
  await shot(sheet, "4-opportunity");
  assert.deepEqual(errors, []);
  console.log("The player's turn passed.");
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  await browser?.close();
  service?.stdin.end();
  service?.kill();
  fs.rmSync(data, {recursive: true, force: true});
});

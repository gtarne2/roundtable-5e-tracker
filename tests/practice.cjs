// The practice fight (R156) as someone trying the app plays it, from the dashboard and Lark's sheet.
// Build first with `cargo build --bins`. PRACTICE_SHOTS=<folder> also saves screenshots,
// and AURORA_PARTY picks another built helper.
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
const data = fs.mkdtempSync(path.join(os.tmpdir(), "practice-"));
const shots = process.env.PRACTICE_SHOTS;
if (shots) fs.mkdirSync(shots, {recursive: true});
let service, browser;

async function until(what, test) {
  for (let i = 0; i < 100; i++) {
    const value = await test();
    if (value) return value;
    await delay(100);
  }
  await browser?.contexts()[0]?.pages()[0]?.screenshot({path: path.join(os.tmpdir(), "practice-failed.png")});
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
  const watch = (page, name) => {
    page.on("pageerror", error => errors.push(name + ": " + error.message));
    page.on("console", message => { if (message.type() === "error") errors.push(name + ": " + message.text()); });
  };
  const dm = await context.newPage();
  watch(dm, "dashboard");
  await dm.goto(pathToFileURL(JSON.parse(ready).sheet).href);
  const shot = (page, name) => shots && page.screenshot({path: path.join(shots, name + ".png")});
  const state = () => dm.evaluate(async () => (await fetch(document.body.dataset.partyUrl + "/state", {method: "POST"})).json());
  const hero = async name => (await state()).members.find(m => m.name === name).inspection.vitals;
  const enemy = async name => (await state()).combat.rows.find(r => r.name === name).enemy;
  const strip = dm.locator("#dm-practice p");
  const button = (page, name) => page.getByRole("button", {name, exact: true});
  const next = async name => {
    await dm.locator("[data-edit=next]").click();
    await strip.locator("strong").getByText(name, {exact: true}).waitFor();
  };

  // One click later: a party, enemies and a running fight, with nothing about invitations.
  await strip.getByText("You play the monsters").waitFor();
  const opened = await state();
  assert.deepEqual(opened.combat.rows.map(r => r.name), ["Goblin Boss", "Lark", "Brannoc", "Goblin Warrior 1", "Goblin Warrior 2", "Rowan", "Ogre", "Tamsin"]);
  assert.equal(await button(dm, "Copy invite").count(), 0);
  assert.equal(await dm.locator("#dm-owlbear").isVisible(), false);
  assert.match(await dm.locator("#dm-difficulty-detail").textContent(), /4 level-5 characters/);
  await shot(dm, "1-start");

  // The boss attacks Brannoc, with the app rolling. The played hero takes the damage.
  await button(dm, "Use Multiattack").click();
  const modal = dm.locator("dialog[open]");
  assert.equal(await modal.getByLabel("Roll for me").isChecked(), true);
  for (const target of await modal.getByLabel("Target", {exact: true}).all()) await target.selectOption({label: "Brannoc"});
  await shot(dm, "2-attack");
  for (const result of await modal.getByLabel("Result", {exact: true}).all()) await result.selectOption("hit");
  for (const roll of await modal.getByRole("button", {name: "Roll 1d6 + 2", exact: true}).all()) await roll.click();
  await shot(dm, "3-attack-hit");
  await modal.getByRole("button", {name: /^Record and send \d+ damage$/}).click();
  await modal.waitFor({state: "hidden"});
  await until("Brannoc takes the damage", async () => (await hero("Brannoc")).current_hp < 49);
  await shot(dm, "4-hurt");

  // Lark's own sheet opens in the turn, casts Fireball, and the DM applies it.
  await next("Lark");
  const [sheet] = await Promise.all([context.waitForEvent("page"), dm.locator("#dm-practice-sheet").click()]);
  watch(sheet, "sheet");
  await sheet.waitForURL(/practice-sheet\.html$/);
  await sheet.bringToFront();
  await sheet.getByText("Your turn").first().waitFor();
  await shot(sheet, "5-sheet");
  await button(sheet, "Cast Fireball").first().click();
  const cast = sheet.locator("#cast-dialog");
  await shot(sheet, "6-fireball");
  for (const box of await cast.locator("#cast-save-targets label").filter({hasText: /Goblin/}).locator("input").all()) await box.check();
  await cast.locator("[name=saveDamage]").fill("28");
  await shot(sheet, "7-fireball-targets");
  await button(cast, "Confirm cast").click();
  await dm.bringToFront();
  const area = dm.locator("#dm-areas");
  await area.getByText("Fireball").first().waitFor();
  await shot(dm, "8-area");
  await area.getByRole("button", {name: "Apply", exact: true}).click();
  await until("Fireball downs a goblin", async () => (await enemy("Goblin Warrior 1")).hp === 0);
  await shot(dm, "9-applied");

  await strip.getByText("Done. Press Next Turn.").waitFor();

  // Brannoc's player says what they did. The panel already shows the Ogre, so the DM types it in.
  await next("Brannoc");
  assert.match(await strip.textContent(), /“I hit the Ogre twice\. 17 damage\.”/);
  await dm.locator("#dm-enemy-detail").getByRole("heading", {name: "Ogre", exact: true}).waitFor();
  await dm.locator("#dm-enemy-detail .dm-quick-hp input").first().fill("17");
  await button(dm, "Damage").click();
  await until("The Ogre is hurt", async () => (await enemy("Ogre")).hp === 51);
  await strip.getByText("Done. Press Next Turn.").waitFor();
  assert.match(await strip.textContent(), /17 damage/, "the player's words stay for the whole turn");
  await dm.reload();
  await strip.getByText("Done. Press Next Turn.").waitFor();
  await shot(dm, "10-spoken");

  assert.ok((await state()).members.every(m => m.online), "everyone is still at the table");

  // Start over brings the same fight back at full HP, in the sheet too.
  await dm.locator("#dm-practice-restart").click();
  await until("The fight starts again", async () => {
    const now = await state();
    return now.combat.running && now.combat.round === 1 && now.combat.rows.find(r => r.name === "Ogre")?.enemy.hp === 68;
  });
  assert.deepEqual((await state()).offers, [], "damage from the last run is gone");
  await until("Brannoc is healthy again", async () => (await hero("Brannoc")).current_hp === 49);
  await strip.getByText("You play the monsters").waitFor();
  await sheet.bringToFront();
  await sheet.locator("body").getByText("Round 1", {exact: true}).first().waitFor();
  await sheet.waitForFunction(run => localStorage.getItem("roundtable-practice-sheet") === run, (await state()).practice.run);
  await shot(sheet, "11-sheet-again");
  assert.match(await sheet.locator("body").innerText(), /Level 3 Spell slot\s+2 \/ 2/);

  // A whole fight by the line alone, without attacking back: it ends, and says who won.
  await dm.bringToFront();
  const seen = [];
  for (let turn = 0; turn < 40; turn++) {
    const text = await strip.innerText();
    seen.push(text);
    if (text.startsWith("The party won")) break;
    const [, amount, name, verb] = text.match(/Type (\d+) for (.+?) and press (Damage|Heal)\./) || [];
    if (amount) {
      await dm.locator("#dm-enemy-detail").getByRole("heading", {name, exact: true}).waitFor();
      const before = await strip.innerText();
      await dm.locator("#dm-enemy-detail .dm-quick-hp input").first().fill(amount);
      await dm.locator("#dm-enemy-detail").getByRole("button", {name: verb, exact: true}).first().click();
      await until("the line moves on after " + before, async () => (await strip.innerText()) !== before);
      if ((await strip.innerText()).startsWith("The party won")) continue;
    }
    const before = (await state()).combat.current;
    await dm.locator("[data-edit=next]").click();
    const now = await until("the next turn", async () => { const {combat} = await state(); return combat.current !== before && combat; });
    await strip.locator("strong").getByText(now.rows.find(r => r.id === now.current).name, {exact: true}).waitFor();
  }
  if (shots) console.log(seen.join("\n"));
  assert.match(seen.at(-1), /^The party won/);
  assert.ok((await state()).combat.round <= 4, "the fight stays short");
  await shot(dm, "12-won");

  await button(dm, "End encounter and show the recap").click();
  await strip.getByText("Press Start over to play it again").waitFor();
  assert.match(await strip.innerText(), /^The party won/);
  await shot(dm, "13-ended");

  // Nothing of it stays behind: no saved rooms or settings outside the practice folder.
  assert.equal(await dm.evaluate(() => JSON.parse(localStorage.getItem("aurora-dm-settings-v1") || "{}").assistDefault || false), false);
  assert.deepEqual(errors, []);
  console.log("Practice fight: ok");
}

async function close() {
  await browser?.close();
  if (service && service.exitCode === null) { service.kill(); await once(service, "exit"); }
  fs.rmSync(data, {recursive: true, force: true});
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(close);

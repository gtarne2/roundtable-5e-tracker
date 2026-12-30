// The party at a glance (R221), monsters that act together (R220) and enemies that flee, surrender or change sides (R222),
// on the practice fight's dashboard, Lark's own sheet and the table screen's data.
//
//   cargo build --bins && node tests/group-turns.cjs
//
// GROUP_SHOTS=<folder> also saves screenshots, and AURORA_PARTY picks another built helper.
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
const data = fs.mkdtempSync(path.join(os.tmpdir(), "group-turns-"));
const shots = process.env.GROUP_SHOTS;
if (shots) fs.mkdirSync(shots, {recursive: true});
let service, browser;

async function until(what, test) {
  for (let i = 0; i < 100; i++) {
    const value = await test();
    if (value) return value;
    await delay(100);
  }
  await browser?.contexts()[0]?.pages()[0]?.screenshot({path: path.join(os.tmpdir(), "group-turns-failed.png")});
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
  const rows = async () => (await state()).combat.rows;
  const holder = async () => { const {combat} = await state(); return combat.rows.find(r => r.id === combat.current).name; };
  const line = async name => dm.locator(`#dm-turns [data-row="${(await rows()).find(r => r.name === name).id}"]`);
  const next = async () => {
    const before = await holder();
    await dm.locator("[data-edit=next]").click();
    await until("the turn moves on from " + before, async () => await holder() !== before);
  };
  await dm.locator("#dm-practice p").getByText("You play the monsters").waitFor();
  const [sheet] = await Promise.all([context.waitForEvent("page"), dm.locator("#dm-practice-sheet").click()]);
  watch(sheet, "sheet");
  await sheet.waitForURL(/practice-sheet\.html$/);
  await dm.bringToFront();

  // Passive Perception and saves stand on each card, Lark's from their own sheet.
  const card = name => dm.locator(".dm-member").filter({has: dm.getByRole("heading", {name, exact: true})});
  const sheetSays = async at => (await sheet.locator(at).first().textContent()).replace("-", "−");
  await until("Lark's own numbers", async () => {
    const vitals = (await state()).members.find(m => m.name === "Lark").inspection?.vitals;
    return Object.keys(vitals?.saves || {}).length === 6 && vitals.passive_perception;
  });
  await until("Lark's Wisdom save", async () => (await card("Lark").locator(".dm-saves [title='Wisdom save'] dd").textContent()) === await sheetSays('[data-glance-save="wis"]'));
  assert.equal(await card("Lark").locator(".dm-passive strong").textContent(), await sheetSays('[data-open-roll="skills|Passive Perception"] strong'));
  assert.equal(await card("Rowan").locator(".dm-passive strong").textContent(), "14");
  assert.equal(await card("Rowan").locator(".dm-saves").innerText().then(t => t.replace(/\s+/g, " ")), "Str +0 Dex +7 Con +2 Int +4 Wis +1 Cha +2");

  // Two goblins share a turn: one press brings it, and one press passes it.
  while (await holder() !== "Brannoc") await next();
  const nextButton = dm.locator("#dm-initiative [data-edit=next]");
  await until("Next Turn names the pair", async () => (await nextButton.getAttribute("title")) === "Next Turn: Goblin Warrior × 2 (N)");
  await next();
  const first = await line("Goblin Warrior 1"), second = await line("Goblin Warrior 2");
  for (const goblin of [first, second]) assert.equal(await goblin.getAttribute("aria-current"), "true");
  await until("Lark reads who acts", async () => (await sheet.locator("#current-turn").textContent()) === "Turn: Goblin Warrior × 2");
  assert.equal(await sheet.locator("#combat-turn-order li[aria-current=true]").count(), 2);
  await shot(sheet, "1-sheet");

  // R273: enemies' AC reaches the sheet only while the DM's setting is on. It starts off.
  const armor = sheet.locator("#combat-turn-order .row-ac"), showAc = dm.locator("[data-dm-setting=showEnemyAc]");
  assert.equal(await showAc.isChecked(), false);
  assert.equal(await armor.count(), 0);
  await showAc.evaluate(box => box.click());
  await until("Lark sees AC", async () => await armor.count() === 4);
  assert.match(await armor.first().textContent(), /^AC \d+$/);
  await sheet.bringToFront();
  await shot(sheet, "1-sheet-ac");
  await dm.bringToFront();
  await showAc.evaluate(box => box.click());
  await until("AC is gone again", async () => await armor.count() === 0);

  // Either can act, and the list says who has.
  await first.click();
  await dm.getByRole("button", {name: "Action ready", exact: true}).click();
  await first.getByText("Acted").waitFor();
  await dm.locator("#dm-practice p").getByText("Click Goblin Warrior 2 in the turn order").waitFor();
  await second.click();
  await dm.locator("#dm-actions-actor").getByText("Goblin Warrior 2 · Current turn").waitFor();
  assert.equal(await dm.locator("#dm-preview-action").isEnabled(), true);
  await shot(dm, "2-dm-group");
  await next();
  assert.equal(await holder(), "Rowan");

  // Split up and joined again.
  await second.click();
  await dm.locator("#dm-more-enemy > summary").click();
  await dm.getByRole("button", {name: "Give each its own turn"}).click();
  await until("two turns", async () => !(await rows()).some(r => r.group));
  await dm.getByRole("button", {name: "Act together again"}).click();
  await until("one turn", async () => (await rows()).some(r => r.group));

  // Both flee in one press. The Ogre changes sides, and keeps its turn.
  for (const goblin of [first, second]) await goblin.locator(".dm-turn-tick input").check();
  const fold = dm.locator("#dm-enemy-detail details").filter({hasText: "Flees, surrenders or changes sides"});
  await fold.locator("summary").click();
  await fold.getByText("For all 2 ticked enemies.").waitFor();
  await shot(dm, "3-dm-flee");
  await fold.getByRole("button", {name: "Fled", exact: true}).click();
  await until("both fled", async () => (await rows()).filter(r => r.stance === "fled").length === 2);
  await (await line("Ogre")).click();
  await fold.getByRole("button", {name: "On the party's side", exact: true}).click();
  await until("the Ogre turns", async () => (await rows()).find(r => r.name === "Ogre").stance === "ally");
  const rail = name => sheet.locator("#combat-turn-order li").filter({hasText: name});
  await rail("Goblin Warrior 1").getByText("Fled").waitFor({state: "attached"});
  await rail("Ogre").getByText("On your side").waitFor({state: "attached"});
  assert.equal(await rail("Ogre").getAttribute("data-side"), "ally");
  await next();
  assert.equal(await holder(), "Ogre");
  await shot(dm, "4-dm-sides");
  await sheet.bringToFront();
  await shot(sheet, "5-sheet-sides");
  await dm.bringToFront();
  while (await holder() !== "Brannoc") await next();
  await next();
  assert.equal(await holder(), "Rowan", "nobody waits for goblins that ran");

  // The Goblin Boss was the last one against the party.
  assert.equal(await dm.locator("#dm-victory").isVisible(), false);
  const boss = await line("Goblin Boss");
  await boss.locator("button.dm-turn-hp").click();
  await dm.locator("#dm-row-hp input").first().fill("500");
  await dm.locator("#dm-row-hp").getByRole("button", {name: "Damage", exact: true}).click();
  await dm.locator("#dm-victory-end").click();
  const recap = dm.locator("dialog[open]").filter({hasText: "Fight complete"});
  await recap.getByText("1 enemy defeated · 2 fled").waitFor();
  await recap.getByText("Goblin Warrior 1, Goblin Warrior 2").waitFor();
  await recap.getByText("Changed sides: Ogre").waitFor();
  await shot(dm, "6-recap");
  assert.deepEqual(errors, []);
}

main().then(() => console.log("Group turns passed"), error => { console.error(error); process.exitCode = 1; })
  .finally(async () => { await browser?.close(); service?.kill(); fs.rmSync(data, {recursive: true, force: true}); });

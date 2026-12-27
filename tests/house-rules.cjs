// The house rules (R232 to R239) in a practice fight, from the dashboard and Lark's sheet.
// Build first with `cargo build --bins`. HOUSE_SHOTS=<folder> also saves screenshots,
// and AURORA_PARTY picks another built helper.
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const {execFileSync, spawn} = require("node:child_process");
const {createInterface} = require("node:readline");
const {once} = require("node:events");
const {pathToFileURL} = require("node:url");
const {setTimeout: delay} = require("node:timers/promises");
const {chromium} = require("playwright");

const root = path.resolve(__dirname, "..");
const bin = process.env.AURORA_PARTY || path.join(process.env.CARGO_TARGET_DIR || path.join(root, "target"), "debug", "aurora-party");
const data = fs.mkdtempSync(path.join(os.tmpdir(), "house-rules-"));
const shots = process.env.HOUSE_SHOTS;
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
  browser = await chromium.launch(process.platform === "darwin" ? {channel: "chrome"} : {});
  const errors = [];
  const open = async () => {
    const context = await browser.newContext({viewport: {width: 1920, height: 1080}});
    context.setDefaultTimeout(10_000);
    context.on("page", page => {
      page.on("pageerror", error => errors.push(error.message));
      page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
    });
    return context;
  };
  const shot = (page, name) => shots && page.screenshot({path: path.join(shots, name + ".png")});
  const rule = (page, key, value) => page.evaluate(([key, value]) => tableRules.set(key, value), [key, value]);

  // R232, on a sheet of its own: potions change tabs and cost, a Favorite with them, and go back.
  {
    // The fixture's draught, as a potion whose text doesn't say what drinking it takes.
    const fixture = name => fs.readFileSync(path.join(root, "tests/fixtures", name), "utf8");
    const save = path.join(data, "potion.dnd5e"), content = path.join(data, "potion.xml");
    fs.writeFileSync(save, fixture("combat-sheet.dnd5e").replaceAll("Healing Draught", "Potion of Healing"));
    fs.writeFileSync(content, fixture("combat-sheet.xml").replace(/(<set name="type">Potion<\/set><\/setters>\s*)<sheet action="Bonus Action" \/>/, "$1"));
    const file = execFileSync(path.join(path.dirname(bin), "combat-sheet" + path.extname(bin)), ["--preview-dir", data, save, content], {encoding: "utf8"}).trim();
    const context = await open(), page = await context.newPage();
    await page.goto(pathToFileURL(file).href);
    const potion = () => page.evaluate(() => {
      const card = [...document.querySelectorAll("#action-groups .option-row")].find(card => card.querySelector("[data-consumable]") && /potion/i.test(card.querySelector(".option-title").textContent));
      return {tab: card.closest("[data-group]").id, cost: card.querySelector(".option-execute").dataset.turnCost || "", kind: card.querySelector(".kind").textContent, at: [...card.parentElement.children].indexOf(card)};
    });
    const before = await potion();
    assert.notEqual(before.tab, "bonus-action");
    await rule(page, "potions", "bonus");
    const moved = await potion();
    assert.deepEqual([moved.tab, moved.cost], ["bonus-action", "bonus-action"]);
    assert.match(moved.kind, /Bonus Action$/);
    await page.locator('[data-nav="bonus-action"]').click();
    await shot(page, "01-potions");
    await rule(page, "potions", "rulebook");
    assert.deepEqual(await potion(), before);

    // R236: a rest takes as long as the table says.
    await rule(page, "rests", "gritty");
    await page.evaluate(() => document.querySelector('#rest-picker [data-rest="long"]').click());
    assert.match(await page.locator("#rest-summary").innerText(), /^Takes 7 days at your table\./);
    await page.locator("#cancel-rest").click();
    assert.match(await page.evaluate(() => ruleWords.find("a short rest")[0].rule), /^At least 8 hours\./);

    // R238: bigger text fits the same window, and a pop-up still lands beside its word.
    const fits = () => page.evaluate(() => {
      const root = document.documentElement;
      return {across: root.scrollWidth <= root.clientWidth + 1, down: root.scrollHeight <= root.clientHeight + 1};
    });
    assert.deepEqual(await fits(), {across: true, down: true});
    const letters = () => page.locator(".option-row:visible .option-title").first().evaluate(title => title.getBoundingClientRect().height);
    const normal = await letters();
    for (const size of ["large", "larger"]) {
      await page.evaluate(size => document.querySelector(`[data-text-size][value="${size}"]`).click(), size);
      assert.deepEqual(await fits(), {across: true, down: true}, size);
      assert.ok(await letters() > normal * 1.1, size + " text is bigger");
      assert.ok(await page.evaluate(() => document.fonts.ready.then(() => document.fonts.check('700 20px "Roundtable Serif"'))), "the headings keep their font");
      await shot(page, "02-text-" + size);
    }
    await page.locator('[data-page="character"], [href="#character-dialog"]').first().click();
    const control = page.locator("#character-dialog [data-open-roll]").first();
    await control.click();
    const [asked, answer] = await Promise.all([control.boundingBox(), page.locator(".roll-popover").boundingBox()]);
    assert.ok(Math.abs(asked.x - answer.x) < 40 || answer.x + answer.width > 1880, "the roll card sits by its button");
    assert.ok(answer.y >= 0 && answer.y + answer.height <= 1080);
    await shot(page, "03-roll-card");
    await page.reload();
    assert.equal(await page.evaluate(() => textSize.factor), 1.3);
    await context.close();
  }

  service = spawn(bin, ["player", "--practice-service"], {env: {...process.env, HOME: data, XDG_DATA_HOME: data, AURORA_NO_BROWSER: "1"}, stdio: ["pipe", "pipe", "inherit"]});
  service.stdin.write("null\n");
  const [ready] = await once(createInterface({input: service.stdout}), "line");
  const context = await open(), dm = await context.newPage();
  await dm.goto(pathToFileURL(JSON.parse(ready).sheet).href);
  await dm.locator("#dm-practice p").getByText("You play the monsters").waitFor();
  const [lark] = await Promise.all([context.waitForEvent("page"), dm.locator("#dm-practice-sheet").click()]);
  await lark.waitForURL(/practice-sheet\.html$/);
  const state = () => dm.evaluate(async () => (await fetch(document.body.dataset.partyUrl + "/state", {method: "POST"})).json());
  const follow = async (key, value) => {
    await rule(dm, key, value);
    await lark.waitForFunction(([key, value]) => tableRules.is(key, value), [key, value]);
  };
  const vitals = async () => (await state()).members.find(m => m.name === "Lark").inspection.vitals;
  const hp = async (op, amount) => {
    await lark.locator("[data-hp-quick] [data-hp-amount]").first().fill(String(amount));
    await lark.locator(`[data-hp-quick] [data-hp-op=${op}]`).first().click();
  };

  // R233: the count stays on the sheet, the outcome doesn't.
  await follow("deathSaves", "secret");
  await hp("damage", 32);
  await lark.locator("[data-death-save=failure]:visible").first().click();
  await until("Lark down", async () => (await vitals()).current_hp === 0);
  await delay(1500);
  assert.equal((await vitals()).death_saves.failures, 0);
  assert.equal(await lark.evaluate(() => deathSaves.current(previewEncounter.current()).failures), 1);
  assert.equal(await dm.locator(".dm-turn-dying").first().innerText(), "Dying");
  await shot(dm, "04-secret-saves");
  await follow("deathSaves", "open");
  await until("the count is shared again", async () => (await vitals()).death_saves.failures === 1);
  await dm.locator(".dm-turn-dying").first().getByText("Dying · 0 successes, 1 failure").waitFor();

  // R234: healing from 0 HP costs a level; healing above it doesn't, and Undo takes both back.
  const tired = () => lark.evaluate(() => characterTrackers.exhaustion(previewEncounter.current()));
  await follow("revival", "exhaustion");
  await hp("heal", 5);
  await until("Lark is tired", async () => await tired() === 1);
  assert.match(await lark.locator("#encounter-status").innerText(), /Healed 5 HP\. Back from 0 HP costs a level of exhaustion: now 1\./);
  await hp("heal", 5);
  await until("Lark at 10", async () => (await vitals()).current_hp === 10);
  assert.equal(await tired(), 1);

  // R235: more goblins act with the goblins, unless the table says otherwise.
  const pick = async () => {
    await dm.locator("#dm-add-open").click();
    await dm.locator("#dm-open-library").click();
    await dm.locator("#monster-search").fill("Goblin Warrior");
    await dm.locator("#monster-joins").getByText("Joins the Goblin Warrior group at 12.").waitFor();
  };
  await pick();
  await shot(dm, "05-joins");
  await dm.keyboard.press("Escape");

  // R239: the round waits for new numbers, from the sheet, from the app and typed by the DM.
  await follow("initiative", "round");
  const next = dm.locator(".dm-turn-controls [data-edit=next]");
  for (let turns = 0; !(await state()).combat.rolling; turns++) {
    assert.ok(turns < 12, "the round ends");
    const {current} = (await state()).combat;
    await next.click();
    await until("a turn passes", async () => { const {combat} = await state(); return combat.rolling || combat.current !== current; });
  }
  await dm.locator("#dm-reroll").getByText("Roll initiative for round 2.").waitFor();
  assert.equal(await lark.locator("#end-my-turn").isVisible(), false);
  await lark.locator("#party-encounter-note").getByText("Roll initiative for round 2.").waitFor();
  await shot(dm, "06-rolling");
  await lark.locator("#party-join-form [name=score]").fill("27");
  await shot(lark, "07-rolling-sheet");
  await lark.locator("#party-join-form").getByRole("button", {name: "Send"}).click();
  await lark.locator("#party-encounter-note").getByText("Round 2 starts once everyone has rolled.").waitFor();
  // Lark's roll can land just before this press. The helper then refuses the first try and the
  // dashboard sends it again, so a conflict in the browser's log is expected in this step only.
  const before = errors.length;
  await dm.locator("#dm-reroll-monsters").click();
  await until("the monsters rolled", async () => { const {combat} = await state(); return combat.rows.filter(r => r.enemy).every(r => !combat.rolling.includes(r.id)); });
  errors.push(...errors.splice(before).filter(error => !/409 \(Conflict\)/.test(error)));
  const goblins = (await state()).combat.rows.filter(r => /^Goblin Warrior/.test(r.name)).map(r => r.score);
  assert.equal(new Set(goblins).size, 1, "a group shares its roll");
  await dm.locator("#dm-reroll-list li", {hasText: "Brannoc"}).locator("input").fill("26");
  await next.click();
  const round = await until("round 2", async () => { const {combat} = await state(); return combat.round === 2 && combat; });
  assert.deepEqual(round.rows.slice(0, 2).map(r => [r.name, r.score]), [["Lark", 27], ["Brannoc", 26]]);
  assert.equal(round.current, round.rows[0].id);
  assert.equal(await dm.locator("#dm-reroll").isVisible(), false);
  await lark.locator("#end-my-turn").waitFor();

  // R237: with the pop-up off, the recap waits behind its button on both sides.
  await dm.evaluate(() => document.querySelector("[data-dm-setting=recapPopup]").click());
  await lark.evaluate(() => document.querySelector("[data-sheet-setting=recapPopup]").click());
  await dm.locator(".dm-turn-controls [data-edit=end]").click();
  await dm.locator("#dm-end-confirm").click();
  await dm.locator("#dm-recap-show").waitFor();
  await lark.locator("#party-recap-show").waitFor();
  for (const page of [dm, lark]) assert.equal(await page.locator("#recap-popup[open]").count(), 0);
  await dm.locator("#dm-recap-show").click();
  await dm.locator("#recap-popup[open]").waitFor();
  await dm.keyboard.press("Escape");
  await dm.evaluate(() => document.querySelector('[data-text-size][value="larger"]').click());
  await shot(dm, "08-dashboard-larger");
  assert.ok(await dm.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), "the dashboard fits across");
  await dm.locator("#dm-settings-open").click();
  await dm.locator("#dm-settings-tab-rules").click();
  await shot(dm, "09-rules-larger");

  assert.deepEqual(errors, []);
  console.log("House rules: ok");
}

async function close() {
  await browser?.close();
  if (service && service.exitCode === null) { service.kill(); await once(service, "exit"); }
  fs.rmSync(data, {recursive: true, force: true});
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(close);

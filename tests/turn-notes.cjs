// R207 to R211: what a player forgets around their own turn. Offline sheet from the synthetic
// "reminders" fixture in a solo fight. The lines while waiting need a room, so their contents are
// read here and the room shows them. Build first with `cargo build --bins`.
const assert = require("node:assert/strict");
const {execFileSync} = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const {pathToFileURL} = require("node:url");
const {chromium} = require("playwright");

const root = path.resolve(__dirname, "..");

async function main() {
  const importer = process.env.AURORA_TEST_IMPORTER || path.join(root, "target", "debug", process.platform === "win32" ? "combat-sheet.exe" : "combat-sheet");
  const scratch = path.join(root, "target", "tmp");
  fs.mkdirSync(scratch, {recursive: true});
  const directory = fs.mkdtempSync(path.join(scratch, "turn-notes-"));
  const browser = await chromium.launch({executablePath: process.env.AURORA_TEST_CHROME});
  try {
    const fixture = name => path.join(__dirname, "fixtures", name);
    const sheet = execFileSync(importer, ["--preview-dir", directory, fixture("reminders.dnd5e"), fixture("reminders.xml")], {encoding: "utf8"}).trim();
    const page = await browser.newPage({viewport: {width: 1920, height: 1080}});
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(pathToFileURL(sheet).href);
    await page.evaluate(() => document.querySelector('[data-sheet-setting="trackActionsSolo"]').click());
    await page.locator('[data-filter="all"]').click();
    const fresh = (options = {}) => page.evaluate(({effects = [], rules = "2014", focus = null, inspiration = false}) => previewEncounter.transact(draft => {
      draft.progress = {...previewEncounter.emptyProgress(), hp: {current: 50, max: 60, temporary: 0}, active: true, round: 1, current: "owner", turnSequence: 1};
      draft.progress.effects = effects.map(effect => ({id: ++draft.progress.sequence, target: "owner", category: "effect", kind: "manual", notes: "", ...effect}));
      if (inspiration) draft.progress.inspiration = true;
      draft.focus = {active: null, pending: [], last: null, sequence: draft.focus.sequence + 1, rules};
      if (focus) {
        draft.focus.active = {id: draft.focus.sequence, label: "", remaining: null, ...focus};
        for (const effect of draft.progress.effects) if (effect.linked) effect.linkedFocus = draft.focus.active.id;
      }
      return "starting a case";
    }), options);
    const row = name => page.locator("#all-options .option-row").filter({has: page.locator(".option-title", {hasText: new RegExp("^\\s*" + name + "\\s*$")})}).first();
    const badge = async name => { const node = row(name).locator("[data-option-badge]"); return await node.isVisible() ? node.textContent() : ""; };
    const cast = async name => {
      await row(name).locator("[data-cast-spell]").click();
      const dialog = page.locator("dialog[open]");
      if (await dialog.count()) await dialog.getByRole("button", {name: /^(Confirm cast|Cast)/}).first().click();
      await page.waitForFunction(name => previewEncounter.current().progress.castTurn?.name === name, name);
    };
    const open = page.locator("#still-open");
    const attack = async () => {
      await row("Test Axe").locator("[data-record-attack]").click();
      await page.waitForFunction(() => previewEncounter.current().progress.lastAttack);
    };

    // R208: nothing until something is marked, then only what is left.
    await fresh();
    assert.ok(await open.isHidden());
    await attack();
    await open.waitFor();
    assert.equal(await open.textContent(), "Still open: bonus action");
    await page.locator('[data-economy-chip="bonus-action"]').click();
    await open.waitFor({state: "hidden"});
    await page.locator('[data-economy-chip="action"]').click();
    await open.waitFor();
    assert.equal(await open.textContent(), "Still open: your action");
    // Bonus actions are the ones with uses or slots left.
    const names = () => page.evaluate(() => turnNotes.bonusActions(previewEncounter.current()));
    await fresh();
    assert.deepEqual((await names()).sort(), ["Bardic Inspiration", "Hex", "Quick Word", "Rage"]);
    await page.evaluate(() => previewEncounter.transact(draft => {
      for (const pool of encounterTracker.resources(draft)) draft.progress.used[pool.key] = pool.capacity;
      return "spending everything";
    }));
    assert.deepEqual(await names(), []);

    // R210: a note on the other spells, by edition, and every button still works.
    await fresh();
    await cast("Quick Word");
    assert.equal(await badge("Held Thought"), "Cantrips only");
    assert.equal(await badge("Spark Flick"), "");
    assert.ok(await row("Held Thought").locator("[data-cast-spell]").isEnabled());
    await fresh();
    await cast("Held Thought");
    assert.equal(await badge("Quick Word"), "Not this turn");
    await fresh();
    await cast("Spark Flick");
    assert.equal(await badge("Quick Word"), "");
    await fresh({rules: "2024"});
    await cast("Quick Word");
    assert.equal(await badge("Held Thought"), "Slot used");
    assert.equal(await badge("Spark Flick"), "");
    await page.locator("#next-turn").click();
    await page.waitForFunction(() => previewEncounter.current().progress.round === 2);
    assert.equal(await badge("Held Thought"), "");

    // R209: amber in the last round, on the badge and the card, and not before.
    const amber = () => page.locator("#owner-effects .is-last-round").allTextContents();
    await fresh({effects: [{name: "Bright Ward", kind: "rounds", remaining: 2}, {name: "Shield", kind: "start", anchor: "owner", remaining: 1}]});
    assert.deepEqual(await amber(), []);
    await page.locator("#next-turn").click();
    await page.waitForFunction(() => previewEncounter.current().progress.round === 2);
    assert.deepEqual(await amber(), ["Bright Ward · last round"]);
    await page.locator("#next-turn").click();
    await page.waitForFunction(() => previewEncounter.current().progress.round === 3);
    assert.deepEqual(await amber(), []);

    // R211: attacking or casting ends Invisibility and the caster's concentration, not Greater Invisibility.
    const invisible = {name: "Invisible", category: "condition", condition: "invisible", linked: true};
    const now = () => page.evaluate(() => ({focus: previewEncounter.current().focus.active?.name || null,
      seen: !effectControls.entries(previewEncounter.current()).some(effect => effect.name === "Invisible" && effectControls.active(effect))}));
    await fresh({effects: [{...invisible, mark: {kind: "invisibility"}}], focus: {name: "Invisibility"}});
    await attack();
    assert.deepEqual(await now(), {focus: null, seen: true});
    assert.match(await page.locator("#encounter-status").textContent(), /Invisibility ended/);
    await page.locator("#undo-turn").click();
    await page.waitForFunction(() => !previewEncounter.current().progress.lastAttack);
    assert.deepEqual(await now(), {focus: "Invisibility", seen: false});
    await cast("Spark Flick");
    assert.deepEqual(await now(), {focus: null, seen: true});
    await fresh({effects: [invisible], focus: {name: "Greater Invisibility"}});
    await attack();
    assert.deepEqual(await now(), {focus: "Greater Invisibility", seen: false});

    // R207: the lines for the player who is up next.
    await fresh({effects: [{name: "Shield", kind: "start", anchor: "owner", remaining: 1}, {name: "Bright Ward", kind: "rounds", remaining: 1}], inspiration: true});
    await attack();
    assert.deepEqual(await page.evaluate(() => turnNotes.upNext(previewEncounter.current())), [["Last turn", "Test Axe"],
      ["Bonus action", "Quick Word, Hex, Rage and 1 more"], ["Slots left", "4 × level 1, 1 × level 2"],
      ["Ends", "Shield as your turn starts, Bright Ward this round"], ["Unused", "Inspiration"]]);

    assert.deepEqual(errors, []);
    console.log("turn notes ok");
  } finally {
    await browser.close();
    fs.rmSync(directory, {recursive: true, force: true});
  }
}

main().catch(error => { console.error(error); process.exit(1); });

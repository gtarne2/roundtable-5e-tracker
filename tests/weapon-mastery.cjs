// R216: weapon mastery on the player's sheet. Offline sheet from the synthetic "mastery" fixture
// in a solo fight. Build first with `cargo build --bins`.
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
  const directory = fs.mkdtempSync(path.join(scratch, "weapon-mastery-"));
  const browser = await chromium.launch({executablePath: process.env.AURORA_TEST_CHROME});
  try {
    const fixture = name => path.join(__dirname, "fixtures", name);
    const page = await browser.newPage({viewport: {width: 1920, height: 1080}});
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const open = async name => {
      const sheet = execFileSync(importer, ["--preview-dir", path.join(directory, name), fixture(name + ".dnd5e"), fixture("reminders.xml")], {encoding: "utf8"}).trim();
      await page.goto(pathToFileURL(sheet).href);
      await page.locator('[data-filter="all"]').click();
    };
    const row = name => page.locator("#all-options .option-row").filter({has: page.locator(".option-title", {hasText: new RegExp("^\\s*" + name.replace("+", "\\+") + "\\s*$")})}).first();
    const roll = name => row(name).locator(".option-roll").textContent();

    // Without the feature a sheet says nothing about it.
    await open("reminders");
    assert.equal(await page.locator("[data-mastery]").count(), 0);

    await open("mastery");
    // The magic +1 is not part of the save DC: 8 + Strength 4 + proficiency 4.
    assert.match(await roll("+1 Maul"), /Topple DC 16/);
    assert.match(await roll("Greatsword"), /Graze 4/);
    assert.match(await roll("Longsword"), / Sap/);
    assert.match(await roll("Longbow"), /Slow 10 ft/);
    assert.match(await roll("Rapier"), / Vex/);
    assert.doesNotMatch(await roll("Test Axe"), /mastery|Cleave/);

    await page.evaluate(() => previewEncounter.transact(draft => {
      draft.progress = {...previewEncounter.emptyProgress(), hp: {current: 50, max: 60, temporary: 0}, active: true, round: 1, current: "owner", turnSequence: 1,
        actors: [{id: 1, name: "Bog Ogre", score: -5, hp: 20}, {id: 2, name: "Mire Rat", score: -6, hp: 5}]};
      draft.progress.sequence = 5;
      draft.focus.rules = "2024";
      return "starting a fight";
    }));
    const act = async run => { const before = await page.evaluate(() => JSON.stringify(previewEncounter.current())); await run(); await page.waitForFunction(before => JSON.stringify(previewEncounter.current()) !== before, before); };
    const attack = name => act(() => row(name).locator("[data-record-attack]").click());
    const next = () => act(() => page.locator("#next-turn").click());
    const marks = () => page.evaluate(() => effectControls.entries(previewEncounter.current()).filter(effect => effect.masteryMark && effectControls.active(effect)).map(effect => effect.name + " " + effect.target));
    const offer = text => page.getByRole("button", {name: text, exact: true});

    await attack("Longsword");
    assert.ok(await offer("Sap Mire Rat").isVisible());
    await act(() => offer("Sap Bog Ogre").click());
    assert.deepEqual(await marks(), ["Sapped actor:1"]);
    assert.equal(await offer("Sap Mire Rat").count(), 0, "one creature per hit");
    await next(); await next();
    assert.deepEqual(await marks(), ["Sapped actor:1"]);
    await next();
    assert.deepEqual(await marks(), [], "until the player's next turn starts");

    // Vex lasts through the player's next turn, and the next attack uses it.
    await attack("Rapier");
    await act(() => offer("Vex Mire Rat").click());
    assert.match(await roll("Longbow"), /advantage on Mire Rat/);
    await next(); await next(); await next();
    assert.match(await roll("Longbow"), /advantage on Mire Rat/);
    await attack("+1 Maul");
    assert.deepEqual(await marks(), []);
    assert.equal(await page.getByRole("button", {name: "If it hit: Constitution save DC 16 or prone"}).isDisabled(), true);

    // The tick takes all of it away.
    await page.evaluate(() => document.querySelector('[data-sheet-setting="remindMastery"]').click());
    assert.doesNotMatch(await roll("Longsword"), /Sap/);
    assert.deepEqual(errors, []);
    console.log("weapon mastery ok");
  } finally {
    await browser.close();
    fs.rmSync(directory, {recursive: true, force: true});
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });

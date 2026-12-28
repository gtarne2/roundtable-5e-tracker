// R200 to R203: what the sheet offers right after a hit. The character's own resistances, the
// reactions that answer damage, staying up at 0 HP, and damage dealt back. Offline sheet from the
// synthetic "reminders" fixture. Build first with `cargo build --bins`.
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
  const directory = fs.mkdtempSync(path.join(scratch, "hit-reminders-"));
  const browser = await chromium.launch({executablePath: process.env.AURORA_TEST_CHROME});
  try {
    const fixture = name => path.join(__dirname, "fixtures", name);
    const sheet = execFileSync(importer, ["--preview-dir", directory, fixture("reminders.dnd5e"), fixture("reminders.xml")], {encoding: "utf8"}).trim();
    const page = await browser.newPage({viewport: {width: 1920, height: 1080}});
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(pathToFileURL(sheet).href);
    const panel = page.locator("#hit-reminders");
    const state = () => page.evaluate(() => {
      const now = previewEncounter.current(), hit = now.progress.hit;
      return {hp: now.progress.hp.current, temporary: now.progress.hp.temporary, focus: now.focus.active?.name || null,
        dc: now.focus.pending.map(check => check.dc), used: now.progress.used, taken: hit?.taken, held: hit?.held === true,
        effects: now.progress.effects.filter(effectControls.active).map(effect => effect.name)};
    });
    // A clean start for each case: 50 of 60 HP, and the given effects and concentration.
    const fresh = (options = {}) => page.evaluate(({hp = 50, temporary = 0, effects = [], focus = null, rules = "2014"}) => previewEncounter.transact(draft => {
      draft.progress = {...previewEncounter.emptyProgress(), hp: {current: hp, max: 60, temporary}, active: false};
      draft.progress.effects = effects.map(name => ({id: ++draft.progress.sequence, name, target: "owner", category: "effect", kind: "manual", notes: ""}));
      draft.focus = {active: null, pending: [], last: null, sequence: draft.focus.sequence + 1, rules};
      if (focus) draft.focus.active = {id: draft.focus.sequence, name: focus, label: "", remaining: null};
      return "starting a case";
    }), options);
    const hit = (amount, source = {}) => page.evaluate(([amount, source]) => previewEncounter.transact(draft =>
      concentrationControls.applyDamage(draft, amount, source).changed), [amount, source]);
    const typed = (damage_type, amount) => ({types: [{damage_type, amount}], attack: true, melee: true});
    const offers = () => panel.locator("button:not(.hit-reminder-close), label").allTextContents().then(all => all.map(text => text.trim()));
    const press = async name => {
      const before = await page.evaluate(() => JSON.stringify(previewEncounter.current()));
      await panel.getByRole("button", {name}).click();
      await page.waitForFunction(before => JSON.stringify(previewEncounter.current()) !== before, before);
    };

    // R200: a known type that is resisted halves by itself, and one press takes it all after all.
    await fresh();
    await hit(9, typed("fire", 9));
    assert.equal((await state()).hp, 46);
    assert.equal(await panel.locator(".hit-reminder-note").textContent(), "Ember Blood: took 4 of 9 fire.");
    await press("Take all 9");
    assert.equal((await state()).hp, 41);
    // Undo is one step back at a time: the full amount, then the hit.
    await page.locator("#undo-turn").click();
    await page.waitForFunction(() => previewEncounter.current().progress.hp.current === 46);
    await page.locator("#undo-turn").click();
    await page.waitForFunction(() => previewEncounter.current().progress.hp.current === 50);
    assert.ok(await panel.isHidden());

    // "While in dim light" isn't something the sheet can know, and Rage counts only while raging.
    await fresh();
    await hit(10, typed("radiant", 10));
    assert.equal((await state()).hp, 40);
    await hit(10, typed("slashing", 10));
    assert.equal((await state()).hp, 30);
    await fresh();
    await page.locator('[data-filter="all"]').click();
    await page.locator('[data-pin="Feature:ID_TEST_FEATURE_RAGE"] [data-feature-use]').first().click();
    await page.waitForFunction(() => playerTraits.isRaging(previewEncounter.current()));
    await hit(10, typed("slashing", 10));
    assert.equal((await state()).hp, 45);
    // Two types: only the resisted part is halved, when each part is known.
    await hit(12, {types: [{damage_type: "slashing", amount: 8}, {damage_type: "cold", amount: 4}], attack: true});
    assert.equal((await state()).hp, 37);
    // When it isn't, the player says how much of it was slashing.
    await hit(12, {types: [{damage_type: "slashing"}, {damage_type: "cold"}], attack: true});
    assert.equal((await state()).hp, 25);
    const part = panel.locator("form").filter({hasText: "How much of it was slashing?"});
    await part.locator("input").fill("9");
    await part.getByRole("button", {name: "Halve that part"}).click();
    await page.waitForFunction(() => previewEncounter.current().progress.hp.current === 30);

    // No type given, as when the DM types a number: nothing is assumed, and Half is one press.
    await fresh({focus: "Held Thought"});
    // R243: only for a type the attacker can deal, and for weapon damage when nobody knows.
    await hit(30);
    assert.ok(!(await offers()).some(text => /^Half if/.test(text)), (await offers()).join(" | "));
    await fresh({focus: "Held Thought"});
    await hit(30, {could: ["fire", "poison", "piercing"]});
    let now = await state();
    assert.deepEqual([now.hp, now.dc], [20, [15]]);
    assert.ok((await offers()).includes("Half if fire or poison"), (await offers()).join(" | "));
    await press("Half if fire or poison");
    now = await state();
    assert.deepEqual([now.hp, now.dc], [35, [10]]);

    // The Character page shows the list, and the player's own answer wins.
    await page.evaluate(() => previewEncounter.transact(draft => { draft.progress.resistances = {fire: false, cold: true}; return true; }));
    assert.match(await page.locator(".tracker-resist-list").textContent(), /poison · Sturdy Folk\s*cold · Your list/);
    await hit(10, typed("fire", 10));
    assert.equal((await state()).hp, 25);
    await hit(10, typed("cold", 10));
    assert.equal((await state()).hp, 20);

    // R201: reactions, while the reaction is free.
    await fresh();
    await hit(21, typed("cold", 21));
    assert.deepEqual(await offers(), ["Uncanny Dodge · take 10", "Stone's Endurance lowers it by", "Use", "Absorb Elements · 1st-level slot · take 10", "Hellish Rebuke"]);
    await press("Uncanny Dodge");
    now = await state();
    assert.equal(now.hp, 40);
    await panel.waitFor({state: "hidden"});
    await fresh();
    await hit(21, typed("cold", 21));
    await panel.locator("form input").fill("9");
    await panel.getByRole("button", {name: "Use"}).click();
    await page.waitForFunction(() => previewEncounter.current().progress.hp.current === 38);
    assert.deepEqual((await state()).used, {"Feature:ID_TEST_FEATURE_STONE": 1});
    await fresh();
    await hit(21, typed("cold", 21));
    await press(/^Absorb Elements/);
    now = await state();
    assert.deepEqual([now.hp, now.used, now.effects], [40, {"Spell slot:1": 1}, ["Absorb Elements"]]);
    await hit(10, typed("cold", 10));
    assert.equal((await state()).hp, 35);
    // A spell that asked for a save isn't an attack, and slashing isn't an element.
    await fresh();
    await hit(20, {types: [{damage_type: "slashing", amount: 20}], attack: false});
    assert.deepEqual(await offers(), ["Stone's Endurance lowers it by", "Use", "Hellish Rebuke"]);

    // R202: dropping to 0. Concentration waits for the answer, then checks against the damage.
    await fresh({hp: 10, focus: "Held Thought"});
    await hit(12, typed("force", 12));
    now = await state();
    assert.deepEqual([now.hp, now.held, now.focus], [0, true, "Held Thought"]);
    assert.equal(await panel.locator(".hit-reminder-note").textContent(), "You're at 0 HP. You can still stay up:");
    assert.ok(await panel.evaluate(node => !node.hasAttribute("data-quiet") && document.querySelector("[data-pin=\"" + node.querySelector("[data-stays]").dataset.stays + "\"]")));
    await press("Relentless Endurance · stay at 1 HP");
    now = await state();
    assert.deepEqual([now.hp, now.held, now.focus, now.dc, now.used], [1, false, "Held Thought", [10], {"Feature:ID_TEST_FEATURE_ENDURANCE": 1}]);
    // Used up now, so the next drop only offers what is left.
    await hit(3, typed("force", 3));
    assert.ok(!(await offers()).some(text => /Relentless/.test(text)));
    await press("Go down");
    now = await state();
    assert.deepEqual([now.hp, now.focus], [0, null]);
    // Death Ward ends as it is used. Relentless Rage needs the rage, and its DC climbs.
    await fresh({hp: 10, effects: ["Death Ward"]});
    await hit(12, typed("force", 12));
    assert.ok(!(await offers()).some(text => /Relentless Rage/.test(text)));
    await press("Death Ward · stay at 1 HP");
    now = await state();
    assert.deepEqual([now.hp, now.effects], [1, []]);
    await fresh({hp: 10, effects: ["Rage"]});
    await hit(12, typed("force", 12));
    await press("Relentless Rage · passed DC 10 Con save · 1 HP");
    await hit(12, typed("force", 12));
    assert.ok((await offers()).includes("Relentless Rage · passed DC 15 Con save · 1 HP"));
    // A death save says the character stayed down, and concentration ends.
    await fresh({hp: 10, focus: "Held Thought"});
    await hit(12, typed("force", 12));
    await page.evaluate(() => previewEncounter.transact(draft => deathSaves.record(draft, "success")));
    assert.equal((await state()).focus, null);

    // R203: Armor of Agathys is remembered from the cast, and strikes back while its HP lasts.
    await fresh();
    await page.locator('[data-pin="Spell:ID_TEST_SPELL_AGATHYS"] [data-cast-options]').first().click();
    await page.locator("#cast-form select[name=slot]").selectOption("Spell slot:2");
    await page.locator("#cast-form button:not([type=button])").first().click();
    await page.waitForFunction(() => previewEncounter.current().progress.hp.temporary === 10);
    assert.deepEqual((await state()).effects, ["Armor of Agathys"]);
    await hit(12, typed("force", 12));
    now = await state();
    assert.deepEqual([now.hp, now.temporary, now.effects], [48, 0, []]);
    assert.match(await panel.textContent(), /Armor of Agathys: tell the DM they take 10 cold\./);
    await hit(2, typed("force", 2));
    assert.doesNotMatch(await panel.textContent(), /Agathys/);

    // Each kind can be turned off; the sheet's own arithmetic stays.
    await page.evaluate(() => { for (const key of ["remindHit", "remindDrop"]) document.querySelector(`[data-sheet-setting="${key}"]`).click(); });
    await fresh({hp: 10});
    await hit(12, typed("force", 12));
    assert.ok(await panel.isHidden());
    await fresh();
    await hit(10, typed("fire", 10));
    assert.deepEqual([(await state()).hp, await offers()], [45, ["Take all 10"]]);
    // The 3D scenes send no letter for a resistance alone.
    assert.ok(await panel.evaluate(node => node.hasAttribute("data-quiet") && node.dataset.id.startsWith("hit:")));
    assert.deepEqual(errors, []);
    console.log("Hit reminders passed.");
  } finally {
    await browser.close();
    fs.rmSync(directory, {recursive: true, force: true});
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });

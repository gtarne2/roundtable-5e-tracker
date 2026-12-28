// R212 to R215: Rage that may end, Hex moving on, and Haste, Heroism and Aid as they run and end.
// Offline sheet from the synthetic "reminders" fixture in a solo fight against two creatures.
// Build first with `cargo build --bins`.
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
  const directory = fs.mkdtempSync(path.join(scratch, "buff-reminders-"));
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
      draft.progress = {...previewEncounter.emptyProgress(), hp: {current: 50, max: 60, temporary: 0}, active: true, round: 1, current: "owner", turnSequence: 1,
        actors: [{id: 1, name: "Bog Ogre", score: -5, hp: 20}, {id: 2, name: "Mire Rat", score: -6, hp: 5}]};
      draft.progress.sequence = 5;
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
    const cast = async (name, targets = []) => {
      await row(name).locator("[data-cast-spell]").click();
      const dialog = page.locator("dialog[open]");
      for (const target of targets) await dialog.locator("#cast-targets label", {hasText: target}).locator("input").check();
      if (await dialog.count()) await dialog.getByRole("button", {name: /^(Confirm cast|Cast)/}).first().click();
      await page.waitForFunction(name => previewEncounter.current().progress.castTurn?.name === name, name);
    };
    const attack = async () => {
      await row("Test Axe").locator("[data-record-attack]").click();
      await page.waitForFunction(() => previewEncounter.current().progress.lastAttack);
    };

    // Rage's extra damage shows on melee weapons while it lasts.
    const raging = () => row("Test Axe").locator(".option-roll-extra", {hasText: "+3 Rage"}).count();
    await fresh();
    assert.equal(await raging(), 0);
    await fresh({effects: [{name: "Rage"}]});
    assert.equal(await raging(), 1);

    const panel = page.locator("#all-options > #buff-reminders");
    const look = () => page.evaluate(() => { const now = previewEncounter.current(); return {hp: encounterTracker.hp(now), focus: now.focus.active?.name || null,
      on: effectControls.entries(now).filter(effect => effectControls.active(effect) && effect.target === "owner").map(effect => effect.name)}; });
    const act = async run => { const before = await page.evaluate(() => JSON.stringify(previewEncounter.current())); await run(); await page.waitForFunction(before => JSON.stringify(previewEncounter.current()) !== before, before); };
    // One round: everyone else's turn, and back to the player.
    const next = () => act(() => page.locator("#next-turn").click());
    const round = async () => { for (let i = 0; i < 3; i++) await next(); };
    const end = name => page.evaluate(name => previewEncounter.transact(draft => { effectControls.entries(draft).find(effect => effect.name === name && effectControls.active(effect)).ended = true; return "ending"; }), name);
    const hurt = amount => page.evaluate(amount => previewEncounter.transact(draft => concentrationControls.applyDamage(draft, amount).changed), amount);
    const rage = () => act(() => row("Rage").locator("[data-feature-use]").click());

    // R212, 2014: a turn with an attack is fine; one with neither an attack nor damage is asked about.
    await fresh({focus: {name: "Held Thought"}});
    await rage();
    assert.deepEqual([(await look()).focus, (await look()).on], [null, ["Rage"]]);
    await attack();
    await next();
    assert.ok(await panel.isHidden());
    await next(); await next();
    await act(() => page.locator('[data-economy-chip="action"]').click());
    await next();
    await panel.waitFor();
    assert.match(await panel.textContent(), /No attack and no damage taken/);
    assert.equal(await panel.locator(".buff-reminder").getAttribute("data-id"), "rage");
    await panel.getByRole("button", {name: "Rage ends"}).click();
    await panel.waitFor({state: "hidden"});
    assert.deepEqual((await look()).on, []);
    // Damage since the last turn keeps it, and a player who marks nothing is never asked.
    await fresh({effects: [{name: "Rage", kind: "rounds", remaining: 9}]});
    await hurt(3);
    await act(() => page.locator('[data-economy-chip="action"]').click());
    await next();
    assert.ok(await panel.isHidden());
    await next(); await next();
    await next();
    assert.ok(await panel.isHidden());
    // 2024: damage doesn't extend it, a bonus action does.
    await fresh({rules: "2024", effects: [{name: "Rage", kind: "rounds", remaining: 90}]});
    await hurt(3);
    await act(() => page.locator('[data-economy-chip="action"]').click());
    await next();
    await panel.waitFor();
    await panel.getByRole("button", {name: "Keep raging"}).click();
    await panel.waitFor({state: "hidden"});
    await next(); await next();
    await act(() => page.locator('[data-economy-chip="action"]').click());
    await act(() => page.locator('[data-economy-chip="bonus-action"]').click());
    await next();
    assert.ok(await panel.isHidden());
    // Knocked out: Rage waits for Relentless Rage to be answered, then ends with the turn.
    await fresh({effects: [{name: "Rage", kind: "rounds", remaining: 9}]});
    await hurt(50);
    assert.deepEqual((await look()).on, ["Rage"]);
    await next();
    assert.deepEqual((await look()).on, []);

    // R213: Hex shows its die on attacks, and moves in one press once its target is down.
    await fresh();
    await cast("Hex", ["Bog Ogre"]);
    const axe = row("Test Axe").locator(".option-roll");
    assert.match(await axe.textContent(), /\+1d6 Hex/);
    assert.doesNotMatch(await row("Spark Flick").textContent(), /1d6 Hex/, "only where there is an attack roll");
    assert.ok(await panel.isHidden());
    await page.evaluate(() => previewEncounter.transact(draft => { draft.progress.actors[0].hp = 0; return "felling the ogre"; }));
    await panel.waitFor();
    assert.match(await panel.textContent(), /Hex: its target is down/);
    // On someone else's turn there is nothing to press; the up next lines say it.
    await next();
    assert.ok(await panel.isHidden());
    assert.ok(await page.evaluate(() => turnNotes.upNext(previewEncounter.current()).some(([label, text]) => label === "Hex" && /target is down/.test(text))));
    await next(); await next();
    await panel.waitFor();
    await panel.getByRole("button", {name: "Mire Rat"}).click();
    await panel.waitFor({state: "hidden"});
    assert.deepEqual(await page.evaluate(() => effectControls.entries(previewEncounter.current()).filter(effect => effectControls.active(effect)).map(effect => [effect.name, effect.target])), [["Hex", "actor:2"]]);
    await fresh({rules: "2014", focus: {name: "Hunter's Mark"}});
    assert.match(await axe.textContent(), /\+1d6 Mark/);

    // R214: Aid moves the maximum with it, by slot, and back.
    await fresh();
    await cast("Aid");
    assert.deepEqual((await look()).hp, {current: 55, max: 65, temporary: 0});
    // Only HP above the old maximum goes when it ends.
    await end("Aid");
    assert.deepEqual((await look()).hp, {current: 55, max: 60, temporary: 0});
    // R215: Heroism gives the caster's modifier as each turn starts, and takes back what is left.
    await fresh();
    await cast("Heroism");
    assert.equal((await look()).hp.temporary, 0);
    await round();
    assert.equal((await look()).hp.temporary, 3);
    await hurt(2);
    await round();
    assert.equal((await look()).hp.temporary, 3);
    await end("Heroism");
    assert.equal((await look()).hp.temporary, 0);
    // Haste doubles speed, and its end takes the next turn.
    const speed = () => page.locator("#key-stats [data-stat=speed]").textContent();
    await fresh();
    await cast("Haste");
    assert.equal(await speed(), "70 ft. walk · 40 ft. swim");
    await next();
    await page.evaluate(() => previewEncounter.transact(draft => { draft.focus.active = null; return "losing concentration"; }));
    assert.equal(await speed(), "35 ft. walk · 20 ft. swim");
    assert.deepEqual((await look()).on, ["Haste ended"]);
    assert.deepEqual((await page.evaluate(() => turnNotes.upNext(previewEncounter.current())))[0], ["Haste ended", "you can't move or act this turn"]);
    await next(); await next();
    assert.deepEqual((await look()).on, ["Haste ended"]);
    await next();
    assert.deepEqual((await look()).on, []);

    assert.deepEqual(errors, []);
    console.log("buff reminders ok");
  } finally {
    await browser.close();
    fs.rmSync(directory, {recursive: true, force: true});
  }
}

main().catch(error => { console.error(error); process.exit(1); });

// R217 and R218: Wild Shape and Polymorph, by both editions, and every way back. Offline sheet
// from the synthetic "druid" fixture, level 4. Build first with `cargo build --bins`.
const assert = require("node:assert/strict");
const {execFileSync} = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const {pathToFileURL} = require("node:url");
const {chromium} = require("playwright");

const root = path.resolve(__dirname, "..");

async function main() {
  execFileSync(process.execPath, [path.join(root, "tools", "build-beasts.cjs"), "--check"], {stdio: "inherit"});
  const importer = process.env.AURORA_TEST_IMPORTER || path.join(root, "target", "debug", process.platform === "win32" ? "combat-sheet.exe" : "combat-sheet");
  const scratch = path.join(root, "target", "tmp");
  fs.mkdirSync(scratch, {recursive: true});
  const directory = fs.mkdtempSync(path.join(scratch, "beast-shape-"));
  const browser = await chromium.launch({executablePath: process.env.AURORA_TEST_CHROME});
  try {
    const fixture = name => path.join(__dirname, "fixtures", name);
    const sheet = execFileSync(importer, ["--preview-dir", directory, fixture("druid.dnd5e"), fixture("reminders.xml")], {encoding: "utf8"}).trim();
    const page = await browser.newPage({viewport: {width: 1920, height: 1080}});
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(pathToFileURL(sheet).href);
    await page.evaluate(() => document.querySelector("[data-sheet-setting=\"trackActionsSolo\"]").click());
    const fresh = (rules, extra = {}) => page.evaluate(({rules, extra}) => previewEncounter.transact(draft => {
      draft.progress = {...previewEncounter.emptyProgress(), hp: {current: 20, max: 30, temporary: 0}, active: true, round: 1, current: "owner", turnSequence: 1,
        actors: [{id: 1, name: "Bog Ogre", score: -5, hp: 20}], sequence: 5, effects: []};
      draft.focus = {active: extra.focus ? {id: draft.focus.sequence + 1, name: extra.focus, label: "", remaining: 3600} : null, pending: [], last: null, sequence: draft.focus.sequence + 1, rules};
      return "starting a case";
    }), {rules, extra});
    const act = async run => { const before = await page.evaluate(() => JSON.stringify(previewEncounter.current())); await run(); await page.waitForFunction(before => JSON.stringify(previewEncounter.current()) !== before, before); };
    const look = () => page.evaluate(() => { const now = previewEncounter.current(), hp = encounterTracker.hp(now); return {hp: [hp.current, hp.max, hp.temporary || 0], shape: beastShape.current(now)?.name || null, focus: now.focus.active?.name || null}; });
    const hurt = amount => act(() => page.evaluate(amount => previewEncounter.transact(draft => concentrationControls.applyDamage(draft, amount).changed), amount));
    const list = page.locator("#shape-list button");
    const open = async via => {
      await page.locator("#options-more > summary").click();
      await page.locator("#open-shape").click();
      await page.locator("#shape-form [name=via]").selectOption(via);
    };
    const turn = async (via, name) => { await open(via); await page.locator("#shape-form [name=search]").fill(name); await act(() => list.first().click()); };
    const stat = key => page.locator(`#key-stats [data-stat=${key}]`).textContent();

    // Wild Shape from the sheet: the use is spent, then the list opens with what a level 4 druid may be.
    await fresh("2014");
    await act(() => page.locator("#action-groups .option-row", {hasText: "Wild Shape"}).first().locator("[data-feature-use]").click());
    await page.locator("#shape-dialog[open]").waitFor();
    assert.match(await page.locator("#shape-limit").textContent(), /CR 1\/2 or lower, no flying$/);
    const names = await list.locator("strong").allTextContents();
    assert.ok(names.includes("Black Bear") && names.includes("Crocodile"));
    assert.ok(!names.includes("Brown Bear") && !names.includes("Eagle"));
    await page.locator("#shape-form [name=search]").fill("black bear");
    await act(() => page.locator("#shape-form [name=search]").press("Enter"));

    // 2014: the bear's own HP and numbers. Wisdom stays the druid's.
    assert.deepEqual(await look(), {hp: [19, 19, 0], shape: "Black Bear", focus: null});
    assert.equal(await stat("ac"), "11");
    assert.match(await stat("speed"), /^40 ft\. walk, climb 30 ft\./);
    assert.equal(await page.locator('.ability-tile[data-ability="Strength"] strong').textContent(), "+2");
    assert.equal(await page.locator('.ability-tile[data-ability="Wisdom"] strong').textContent(), "+1");
    assert.match(await page.locator("#shape-own-hp").textContent(), /yours 20 \/ 30/);
    // Two attacks share one action, and the action went into Wild Shape this turn.
    const bite = page.locator(".shape-attack", {hasText: "Bite"});
    assert.match(await bite.textContent(), /\+3 · 1d6\+2 piercing/);
    assert.equal(await bite.getByRole("button").isDisabled(), true);
    await act(() => page.locator("#next-turn").click());
    await act(() => page.locator("#next-turn").click());
    await act(() => bite.getByRole("button").click());
    await act(() => page.locator(".shape-attack", {hasText: "Claws"}).getByRole("button").click());
    assert.equal(await bite.getByRole("button").isDisabled(), true);

    // Damage past the bear's HP carries over. Undo brings the bear back.
    await hurt(25);
    assert.deepEqual(await look(), {hp: [14, 30, 0], shape: null, focus: null});
    assert.equal(await page.locator("#shape-panel").isHidden(), true);
    assert.equal(await page.locator('.ability-tile[data-ability="Strength"] strong').textContent(), "+0");
    await act(() => page.locator("#undo-turn").click());
    assert.deepEqual((await look()).hp, [19, 19, 0]);
    await act(() => page.getByRole("button", {name: "Return to normal"}).click());
    assert.deepEqual(await look(), {hp: [20, 30, 0], shape: null, focus: null});
    // Exactly the beast's HP leaves nothing over.
    await turn("wild", "black bear");
    await hurt(19);
    assert.deepEqual((await look()).hp, [20, 30, 0]);

    // Aid that runs out during the shape comes off the druid, not the bear.
    await fresh("2014");
    await act(() => page.evaluate(() => previewEncounter.transact(draft => effectControls.applyBuff(draft, {name: "Aid", mark: {kind: "aid", value: 5}, seconds: 600, targets: ["owner"]}) && "aid")));
    assert.deepEqual((await look()).hp, [25, 35, 0]);
    await turn("wild", "wolf");
    await act(() => page.evaluate(() => previewEncounter.transact(draft => { effectControls.entries(draft).find(effect => effect.name === "Aid").ended = true; return "ending"; })));
    assert.deepEqual((await look()).hp, [11, 11, 0]);
    // Two hours are up at level 4.
    await act(() => page.evaluate(() => previewEncounter.transact(draft => { effectControls.advanceTime(draft, 7200); return "two hours"; })));
    assert.deepEqual(await look(), {hp: [25, 30, 0], shape: null, focus: null});

    // 2024 Wild Shape: the druid's own HP, with temporary HP on top.
    await fresh("2024");
    await turn("wild", "black bear");
    assert.deepEqual(await look(), {hp: [20, 30, 4], shape: "Black Bear", focus: null});
    await hurt(10);
    assert.deepEqual(await look(), {hp: [14, 30, 0], shape: "Black Bear", focus: null});
    await hurt(14);
    assert.deepEqual(await look(), {hp: [0, 30, 0], shape: null, focus: null});

    // 2024 Polymorph on yourself: temporary HP, and the spell is over with them.
    await fresh("2024", {focus: "Polymorph"});
    await open("spell");
    await page.locator("#shape-form [name=search]").fill("giant ape");
    assert.equal(await list.count(), 0, "above this character's level");
    await page.locator("#shape-form [name=every]").check();
    await act(() => list.first().click());
    const ape = await look();
    assert.deepEqual([ape.shape, ape.focus, ape.hp[0]], ["Giant Ape", "Polymorph", 20]);
    assert.equal(await page.locator('.ability-tile[data-ability="Wisdom"] strong').textContent(), "+1");
    assert.equal(await page.locator('.ability-tile[data-ability="Intelligence"] strong').textContent(), "-3");
    await hurt(ape.hp[2] + 3);
    assert.deepEqual(await look(), {hp: [17, 30, 0], shape: null, focus: null});

    // 2014 Polymorph ends with the concentration.
    await fresh("2014", {focus: "Polymorph"});
    await turn("spell", "ape");
    assert.deepEqual((await look()).focus, "Polymorph");
    await act(() => page.getByRole("button", {name: "End concentration"}).first().click());
    assert.deepEqual(await look(), {hp: [20, 30, 0], shape: null, focus: null});

    // A beast from another book, by its numbers.
    await open("spell");
    await page.locator("#shape-dialog summary").click();
    await page.locator("#shape-other [name=name]").fill("Marsh Strider");
    await page.locator("#shape-other [name=hp]").fill("33");
    await act(() => page.locator("#shape-other button").click());
    assert.deepEqual(await look(), {hp: [33, 33, 0], shape: "Marsh Strider", focus: null});
    await page.reload();
    assert.equal((await look()).shape, "Marsh Strider");
    assert.deepEqual(errors, []);
    console.log("beast shape ok");
  } finally {
    await browser.close();
    fs.rmSync(directory, {recursive: true, force: true});
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });

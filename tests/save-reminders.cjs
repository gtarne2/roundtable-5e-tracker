// R204 to R206: what helps a saving throw, Bardic Inspiration on the receiver's sheet, and
// exhaustion in the numbers. Offline sheet from the synthetic "reminders" fixture, with a party
// put in place of the room. Build first with `cargo build --bins`.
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
  const directory = fs.mkdtempSync(path.join(scratch, "save-reminders-"));
  const browser = await chromium.launch({executablePath: process.env.AURORA_TEST_CHROME});
  try {
    const fixture = name => path.join(__dirname, "fixtures", name);
    const sheet = execFileSync(importer, ["--preview-dir", directory, fixture("reminders.dnd5e"), fixture("reminders.xml")], {encoding: "utf8"}).trim();
    const page = await browser.newPage({viewport: {width: 1920, height: 1080}});
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(pathToFileURL(sheet).href);
    const fresh = (options = {}) => page.evaluate(({effects = [], rules = "2014", exhaustion = 0, inspiration = false, focus = null}) => previewEncounter.transact(draft => {
      draft.progress = {...previewEncounter.emptyProgress(), hp: {current: 50, max: 60, temporary: 0}, active: false};
      draft.progress.effects = effects.map(effect => ({id: ++draft.progress.sequence, target: "owner", category: "effect", kind: "manual", notes: "", ...effect}));
      if (exhaustion) draft.progress.exhaustion = exhaustion;
      if (inspiration) draft.progress.inspiration = true;
      draft.focus = {active: null, pending: [], last: null, sequence: draft.focus.sequence + 1, rules};
      if (focus) draft.focus.active = {id: draft.focus.sequence, name: focus, label: "", remaining: null};
      return "starting a case";
    }), options);
    const read = ask => page.evaluate(ask => saveNotes.read(previewEncounter.current(), ask), ask);
    const swing = ask => page.evaluate(ask => saveNotes.swing(previewEncounter.current(), ask).swing, ask);
    const own = ["Indomitable: reroll if you fail"];

    // R204: each save names only what fits it.
    await fresh();
    assert.deepEqual((await read({ability: "dex"})).helps, ["Danger Sense: advantage if you can see it coming", ...own]);
    assert.equal(await swing({ability: "dex"}), 0, "seeing it coming is the player's to say");
    assert.deepEqual((await read({ability: "con"})).helps, own);
    assert.deepEqual((await read({ability: "con", types: ["poison"]})).helps, ["Sturdy Folk: advantage", ...own]);
    assert.deepEqual((await read({ability: "con", concentration: true})).helps, ["War Caster: advantage", ...own]);
    assert.equal(await swing({ability: "con", concentration: true}), 1);
    assert.ok((await read({})).helps.includes("Danger Sense: advantage on Dexterity saves if you can see it coming"));
    await fresh({effects: [{name: "Rage"}, {name: "Restrained", category: "condition"}, {name: "Bless", mods: {attackDie: 4, saveDie: 4}}], inspiration: true});
    assert.deepEqual((await read({ability: "str"})).helps, ["Rage: advantage", "Bless: +1d4", ...own, "Inspiration: advantage"]);
    assert.deepEqual((await read({ability: "dex"})).hurts, ["Restrained: disadvantage"]);
    await fresh({effects: [{name: "Haste"}, {name: "Restrained", category: "condition"}]});
    assert.equal(await swing({ability: "dex"}), 0, "advantage and disadvantage cancel");
    await fresh({effects: [{name: "Blinded", category: "condition"}, {name: "Stunned", category: "condition"}]});
    const stunned = await read({ability: "dex"});
    assert.deepEqual([stunned.helps, stunned.hurts], [own, ["Stunned: you fail this save"]]);
    assert.equal(await page.evaluate(() => saveNotes.evasion(previewEncounter.current(), {ability: "dex", half: true})), "");
    await fresh();
    assert.equal(await page.evaluate(() => saveNotes.evasion(previewEncounter.current(), {ability: "dex", half: true})), "Evasion");
    assert.equal(await page.evaluate(() => saveNotes.evasion(previewEncounter.current(), {ability: "con", half: true})), "");

    // The concentration check says it, unless the reminder is off.
    await fresh({focus: "Held Thought"});
    await page.evaluate(() => previewEncounter.transact(draft => concentrationControls.applyDamage(draft, 6).changed));
    const line = page.locator("#concentration-reminder-helps");
    assert.match(await line.textContent(), /^Helps War Caster: advantage/);
    await page.evaluate(() => document.querySelector('[data-sheet-setting="remindSaves"]').click());
    await page.evaluate(() => document.dispatchEvent(new Event("preview-encounter-change")));
    assert.ok(await line.isHidden());
    await page.evaluate(() => document.querySelector('[data-sheet-setting="remindSaves"]').click());
    await page.locator("[data-reminder-later]").click();

    // A paladin's aura: this sheet shares its own, and reads another player's.
    assert.equal(await page.evaluate(() => saveNotes.ownAura()), 3);
    const room = "11111111-1111-4111-8111-111111111111", me = "22222222-2222-4222-8222-222222222222", friend = "33333333-3333-4333-8333-333333333333";
    await page.evaluate(([room_id, self_id, friend]) => partyActions.setRoom({room_id, self_id, dm_id: null, ended: false,
      members: [{member_id: self_id, name: "Me", online: true}, {member_id: friend, name: "Kest", online: true, aura: 4}]}), [room, me, friend]);
    assert.ok((await read({ability: "wis"})).helps.includes("Kest's aura: +4 while close to them"));

    // R205: Bardic Inspiration asks who gets it, and the offer carries the die.
    await fresh();
    await page.locator('[data-filter="all"]').click();
    await page.locator('[data-pin="Feature:ID_TEST_FEATURE_BARDIC"] [data-feature-use]').first().click();
    await page.locator("#feature-ally-list").getByRole("button", {name: "Kest"}).click();
    await page.waitForFunction(() => Object.values(previewEncounter.delivery().outbox || {}).some(entry => entry.command.kind === "send"));
    const sent = await page.evaluate(() => Object.values(previewEncounter.delivery().outbox).map(entry => entry.command).find(command => command.kind === "send"));
    assert.equal(sent.recipient, friend);
    assert.equal(sent.source, "Bardic Inspiration");
    assert.deepEqual(sent.effect.amount.mark, {kind: "bardic_inspiration", value: 8});
    assert.equal(sent.effect.amount.seconds, 600);
    assert.ok(Object.values((await page.evaluate(() => previewEncounter.current().progress.used))).includes(1));
    // On the receiver it waits by the name, on saves and on attacks, until it is rolled.
    await fresh({effects: [{name: "Bardic Inspiration", mark: {kind: "bardic_inspiration", value: 8}}]});
    assert.ok((await read({ability: "wis"})).helps.includes("Bardic Inspiration: +1d8"));
    const axe = page.locator("#all-options .option-row").filter({has: page.locator(".option-title", {hasText: "Test Axe"})}).first();
    assert.match(await axe.locator(".option-roll").textContent(), /\+d8/);
    await page.getByRole("button", {name: "d8 Bardic Inspiration"}).click();
    await page.waitForFunction(() => !effectControls.marked(previewEncounter.current(), "bardic_inspiration"));
    assert.doesNotMatch(await axe.locator(".option-roll").textContent(), /\+d8/);

    // R206: exhaustion in the numbers, by edition.
    const numbers = () => page.evaluate(() => ({speed: document.querySelector("#key-stats [data-stat=speed]").textContent,
      con: document.querySelector('.ability-tile [data-stat="con"]').textContent, shared: statEffects.shared(previewEncounter.current(), "con"),
      parts: statEffects.saveParts(previewEncounter.current(), "con")}));
    await fresh({rules: "2024"});
    const rested = await numbers();
    assert.equal(rested.speed, "35 ft. walk · 20 ft. swim");
    const roll = await axe.locator(".option-roll").textContent();
    await fresh({rules: "2024", exhaustion: 2});
    const modern = await numbers();
    assert.equal(modern.speed, "25 ft. walk · 10 ft. swim");
    assert.equal(Number(modern.con), Number(rested.con) - 4);
    assert.deepEqual([modern.shared, modern.parts.bonus, modern.parts.disadvantage], [rested.shared - 4, rested.shared - 4, false]);
    assert.match(roll, /\+7/);
    assert.match(await axe.locator(".option-roll").textContent(), /\+3/);
    await fresh({exhaustion: 3});
    const classic = await numbers();
    assert.equal(classic.speed, "17 ft. walk · 10 ft. swim");
    assert.equal(classic.con, rested.con);
    assert.equal(classic.parts.disadvantage, true);
    assert.match(await axe.locator(".option-roll").textContent(), /\+7.*disadvantage/);
    assert.equal(await swing({ability: "wis"}), -1);
    await fresh({exhaustion: 5});
    assert.equal(parseInt((await numbers()).speed), 0);

    assert.deepEqual(errors, []);
    console.log("save reminders ok");
  } finally {
    await browser.close();
    fs.rmSync(directory, {recursive: true, force: true});
  }
}

main().catch(error => { console.error(error); process.exit(1); });

// R157: fills in the character form in a browser and opens the sheet it makes.
// Run: AURORA_PARTY=target/debug/aurora-party node tests/character-form.cjs [screenshot folder]
// AURORA_TEST_CHROME names a browser when Playwright's own is not installed.
const assert = require("node:assert/strict"), fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const {spawn, execFileSync} = require("node:child_process"), readline = require("node:readline"), {pathToFileURL} = require("node:url");
const {chromium} = require("playwright");
const exe = process.platform === "win32" ? ".exe" : "";
const party = path.resolve(process.env.AURORA_PARTY || path.join(__dirname, "../target/debug/aurora-party" + exe));
const tracker = path.join(path.dirname(party), "combat-sheet" + exe);
const shots = process.argv[2];

function start(job) {
  const child = spawn(party, ["character"], {stdio: ["pipe", "pipe", "inherit"]});
  child.stdin.write(JSON.stringify(job) + "\n");
  const lines = readline.createInterface({input: child.stdout})[Symbol.asyncIterator]();
  return {child, next: async () => JSON.parse((await lines.next()).value)};
}

(async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "roundtable-form-"));
  const browser = await chromium.launch({executablePath: process.env.AURORA_TEST_CHROME || undefined});
  const context = await browser.newContext({viewport: {width: 1920, height: 1080}});
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const shot = async (name) => { if (shots) { fs.mkdirSync(shots, {recursive: true}); await page.screenshot({path: path.join(shots, name + ".png"), fullPage: true}); } };
  const placeholder = (label, wanted, scope = page) => scope.getByLabel(label, {exact: true}).first().and(scope.locator(`[placeholder="${wanted}"]`)).waitFor({timeout: 5000});
  try {
    let form = start({folder});
    const {url} = await form.next();
    await page.goto(url);
    await shot("1-empty");

    // Nothing typed: the first gap is named and focused.
    await page.locator("#save").click();
    await page.getByText("Your character needs a name.").waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.id), "name");

    await page.keyboard.type("Wren Ashdown");
    await page.keyboard.press("Tab");
    await page.keyboard.type("wiz");
    await page.keyboard.press("Tab");
    assert.equal(await page.getByLabel("Class", {exact: true}).inputValue(), "Wizard");
    await page.keyboard.type("Ev");
    await page.keyboard.press("Tab");
    assert.equal(await page.getByLabel("Subclass").inputValue(), "Evoker");
    // Typing replaces the 1 that is there.
    await page.keyboard.type("5");
    assert.equal(await page.getByLabel("Level").first().inputValue(), "5");
    await page.getByLabel("Armor Class").fill("15");
    await page.getByLabel("Max Hit Points").fill("32");
    await page.getByLabel("Species").fill("High Elf");
    for (const [index, score] of [8, 14, 14, 18, 12, 10].entries()) await page.locator("#score-" + index).fill(String(score));
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute("aria-label")), "Strength save proficiency");
    await placeholder("Intelligence save", "+7");
    await placeholder("Save DC", "15");
    await placeholder("Initiative", "+2");
    await page.getByLabel("Wisdom save", {exact: true}).fill("+6");
    const stealth = page.getByRole("button", {name: /^Stealth/});
    await stealth.click();
    await page.getByRole("button", {name: /^Stealth.*proficient.*\+5/}).waitFor();
    await stealth.click();
    await page.getByRole("button", {name: /^Stealth.*expertise.*\+8/}).waitFor();

    // A weapon fills itself in; a cantrip among the attacks goes to the spells.
    await page.getByLabel("Weapon").first().fill("dag");
    await page.keyboard.press("Enter");
    await placeholder("Damage", "1d4+2 piercing");
    await page.getByLabel("Weapon").nth(1).fill("Fire Bolt");
    await page.keyboard.press("Tab");
    await page.getByText("Fire Bolt is a spell, so it went under Spells.").waitFor();

    // Damage without a weapon is asked about, not lost. Several weapons make several rows.
    await page.getByLabel("Damage").nth(1).fill("1d6+2");
    await page.locator("#save").click();
    await page.getByText("This attack needs a name.").waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute("aria-label")), "Weapon");
    await page.getByRole("button", {name: "Remove this attack"}).nth(1).click();
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute("aria-label")), "Remove this attack");
    await page.getByLabel("Weapon").nth(1).fill("shortbow, Longsword, +1");
    await page.keyboard.press("Enter");
    assert.equal(await page.getByLabel("Weapon").nth(1).inputValue(), "shortbow, Longsword, +1");
    await page.getByLabel("Weapon").nth(1).fill("shortbow, quarterstaff");
    await page.keyboard.press("Enter");
    assert.deepEqual(await page.getByLabel("Weapon").evaluateAll((all) => all.map((box) => box.value)), ["Dagger", "Shortbow", "Quarterstaff", ""]);
    await page.getByLabel("Weapon").nth(2).fill("Quaterstaf");
    await page.keyboard.press("Tab");
    await shot("2-typo");
    await page.getByRole("button", {name: "Quarterstaff?"}).click();
    for (let left = 2; left; left--) await page.getByRole("button", {name: "Remove this attack"}).nth(1).click();

    const spell = page.getByLabel("Add a spell");
    await spell.click();
    await shot("2-spells");
    await spell.fill("shield (1st), misty step, Firebal, Booming Blade - cantrip");
    await page.keyboard.press("Enter");
    await page.getByRole("button", {name: "Fireball?"}).click();
    await page.getByLabel("Level of Booming Blade").selectOption("0");
    await page.getByLabel("Casting time of Booming Blade").selectOption("Action");
    await page.getByLabel("Add an item").fill("2 potion of healing");
    await page.keyboard.press("Enter");
    await page.getByLabel("Add an item").fill("1,250 gp");
    await page.keyboard.press("Enter");
    assert.equal(await page.getByLabel("How many: gp").inputValue(), "1250");
    await page.getByLabel("Add a feature or feat").fill("War Caster");
    await page.keyboard.press("Enter");
    await page.getByLabel("What it does: War Caster").fill("Advantage on Constitution saves to keep concentration.");
    await page.getByLabel("Add a feature or feat").fill("Lucky");
    await page.keyboard.press("Enter");
    await page.getByLabel("Uses of Lucky").fill("3");
    await page.getByText(/Added for you from the free rules: .*Arcane Recovery.*Darkvision/).waitFor();

    // Typed text is still there after a reload.
    await page.reload();
    await page.getByRole("button", {name: "Remove Booming Blade"}).waitFor();
    assert.equal(await page.getByLabel("Wisdom save", {exact: true}).inputValue(), "+6");
    await placeholder("Save DC", "15");
    await shot("3-filled");
    await page.locator("#save").click();
    await page.getByText("Wren Ashdown is saved").waitFor();
    await shot("4-saved");
    const {saved, then} = await form.next();
    assert.equal(path.basename(saved), "Wren Ashdown.json");
    assert.equal(then, "open");
    const kept = JSON.parse(fs.readFileSync(saved, "utf8"));
    assert.deepEqual(kept.spells.map(({name, level}) => [name, level]), [["Fire Bolt", null], ["Shield", null], ["Misty Step", null], ["Booming Blade", 0], ["Fireball", null]]);
    assert.deepEqual(kept.items, [{name: "Potion of Healing", quantity: 2}, {name: "gp", quantity: 1250}]);
    assert.equal(kept.attacks.length, 1);

    const preview = execFileSync(tracker, ["--preview-dir", path.join(folder, "Previews"), saved], {encoding: "utf8"}).trim();
    await page.goto(pathToFileURL(preview).href);
    for (const name of ["Fireball", "Dagger", "Booming Blade"]) assert.ok(await page.locator(".option-title", {hasText: name}).count(), name);
    assert.match(await page.locator("#encounter-resources").textContent(), /Lucky\s*3/);
    await shot("5-sheet");

    // Opening it again changes the same file.
    form = start({file: saved, from_sheet: true});
    await page.goto((await form.next()).url);
    await page.getByRole("heading", {name: "Edit Wren Ashdown"}).waitFor();
    await page.getByLabel("Level").first().fill("6");
    await page.getByLabel("Max Hit Points").fill("38");
    await page.getByRole("button", {name: "Save changes"}).click();
    await page.getByText("Go back to your sheet").waitFor();
    const second = await form.next();
    assert.deepEqual(second, {saved, then: "stay"});
    assert.equal(JSON.parse(fs.readFileSync(saved, "utf8")).maxHp, 38);

    // "Edit character" on an open sheet: the change is on the sheet when the player comes back.
    // The Windows launcher has its own copy of this service, so this part runs elsewhere only.
    if (process.platform !== "win32") {
      const service = spawn(party, ["player", "--service"], {stdio: ["pipe", "pipe", "pipe"],
        env: {...process.env, HOME: folder, XDG_DATA_HOME: folder, AURORA_NO_BROWSER: "1"}});
      try {
        service.stdin.write(JSON.stringify({save: saved, sources: [], profile: "sheet:test", plan: "Solo"}) + "\n");
        const opened = new Promise((resolve) => readline.createInterface({input: service.stderr}).on("line", (line) => line.startsWith("page: ") && resolve(line.slice(6))));
        const ready = JSON.parse((await readline.createInterface({input: service.stdout})[Symbol.asyncIterator]().next()).value);
        await page.goto(pathToFileURL(ready.sheet).href);
        await page.locator(".settings-trigger").click();
        await page.locator("[data-session-files]").click();
        await page.getByRole("button", {name: "Edit character"}).click();
        const other = await context.newPage();
        await other.goto(await opened);
        // HP already spent stays spent, a pasted "now/max" counts as the max, and a new skill counts.
        await page.evaluate(() => encounterTracker.update(progress => { const hp = encounterTracker.hp({progress}); progress.hp = {...hp, current: hp.current - 7}; return "7 damage"; }));
        assert.equal(await page.evaluate(() => encounterTracker.hp(previewEncounter.current()).current), 31);
        await other.getByRole("button", {name: /^Arcana/}).click();
        await other.getByLabel("Max Hit Points").fill("38/44");
        await other.getByLabel("Weapon").nth(1).fill("Quarterstaff");
        await other.keyboard.press("Enter");
        await other.getByRole("button", {name: "Save changes"}).click();
        await other.getByText("Go back to your sheet").waitFor();
        await other.close();
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await page.locator(".option-title", {hasText: "Quarterstaff"}).first().waitFor({state: "attached"});
        await page.waitForFunction(() => { const hp = encounterTracker.hp(previewEncounter.current()); return hp.max === 44 && hp.current === 37; });
        await shot("6-sheet-after-edit");
      } finally { service.kill(); }
    }
    assert.deepEqual(errors, []);
    console.log("character form: ok");
  } finally {
    await browser.close();
    fs.rmSync(folder, {recursive: true, force: true});
  }
})().catch((error) => { console.error(error); process.exit(1); });

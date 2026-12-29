// R261: the Character page outside fights. Checks in one column, coins, everything the character has
// by where it comes from, and the player's own short lines, pins and hidden entries.
// Two characters typed in for this test, so only the bundled free rules are needed.
// Build first with `cargo build --bins`. PAGE_SHOTS=<folder> saves screenshots.
const assert = require("node:assert/strict");
const {execFileSync} = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const {pathToFileURL} = require("node:url");
const {chromium} = require("playwright");

const root = path.resolve(__dirname, "..");
const DRUID = {format: "roundtable-character", version: 1, name: "Fern", rules: "2024", classes: [{name: "Druid", subclass: "Circle of the Land", level: 9}], race: "Gnome", scores: [8, 14, 14, 12, 18, 10], armorClass: 15, maxHp: 40, spells: ["Guidance", "Speak with Animals", "Goodberry", "Moonbeam"].map((name) => ({name})), items: [{name: "Staff of the Woodlands", quantity: 1}, {name: "Rope", quantity: 1}], features: [{name: "Homemade Knack", text: "You can whistle very loudly."}]};
const BARBARIAN = {format: "roundtable-character", version: 1, name: "Bram", rules: "2014", classes: [{name: "Barbarian", level: 7}], race: "Half-Orc", scores: [18, 14, 16, 8, 12, 10], armorClass: 15, maxHp: 70, spells: [], items: [], features: []};

async function main() {
  const importer = process.env.AURORA_TEST_IMPORTER || path.join(root, "target", "debug", process.platform === "win32" ? "combat-sheet.exe" : "combat-sheet");
  const scratch = path.join(root, "target", "tmp");
  fs.mkdirSync(scratch, {recursive: true});
  const directory = fs.mkdtempSync(path.join(scratch, "character-page-"));
  const browser = await chromium.launch({executablePath: process.env.AURORA_TEST_CHROME});
  try {
    const errors = [];
    const page = await browser.newPage({viewport: {width: 1920, height: 1080}});
    page.setDefaultTimeout(5000);
    page.on("pageerror", (error) => errors.push(error.message));
    const open = async (character) => {
      const form = path.join(directory, character.name + ".json");
      fs.writeFileSync(form, JSON.stringify(character));
      const out = path.join(directory, character.name);
      fs.mkdirSync(out);
      await page.goto(pathToFileURL(execFileSync(importer, ["--preview-dir", out, form], {encoding: "utf8"}).trim()).href);
      await page.click("#character-nav");
    };
    const shot = async (name) => process.env.PAGE_SHOTS && page.screenshot({path: path.join(process.env.PAGE_SHOTS, name + ".png")});
    const names = (group) => page.locator(`.can-group[aria-label="${group}"] .can-head strong`).allInnerTexts();
    const can = (name) => page.locator(".can").filter({has: page.locator(".can-head strong", {hasText: new RegExp("^" + name + "$")})});

    await open(DRUID);
    // One column: every check starts at the same place, abilities first.
    const checks = await page.locator(".character-checks [data-open-roll]").evaluateAll((rows) => rows.map((row) => [row.dataset.openRoll.split("|")[1], row.getBoundingClientRect().x]));
    assert.equal(checks.length, 24);
    assert.equal(checks[0][0], "Strength");
    assert.equal(new Set(checks.map(([, x]) => x)).size, 1);

    // Coins: gain, spend with change, and refuse what isn't there. The Inventory page agrees.
    const coin = async (text, press) => { await page.fill("#purse input", text); await page.locator("#purse").getByText(press, {exact: true}).click(); };
    await coin("3 gold", "Gain");
    await coin("5 sp", "Spend");
    assert.match((await page.innerText("#purse")).replace(/\s+/g, " "), /2 gold 5 silver 0 copper/);
    await coin("99", "Spend");
    assert.match(await page.innerText("#purse"), /You only have 2 gold, 5 silver/);
    assert.deepEqual([await page.inputValue("#gold-amount"), await page.inputValue("#silver-amount")], ["2", "5"]);

    // By source, with nothing guessed: a name alone when nobody wrote a line.
    assert.ok((await names("Race")).includes("Gnomish Cunning"));
    assert.ok((await names("Class")).includes("Wild Shape"));
    assert.ok((await names("Items")).includes("Staff of the Woodlands"));
    assert.ok(!(await names("Items")).includes("Rope"));
    assert.ok((await names("Spells")).includes("Speak with Animals"));
    assert.ok(!(await names("Spells")).includes("Moonbeam"), "a damage spell is for a fight");
    assert.deepEqual(await names("Other"), ["Homemade Knack"]);
    assert.equal(await can("Homemade Knack").locator(".can-head span").innerText(), "");
    await page.click(".can-reveal");
    assert.ok((await names("Only in a fight")).includes("Moonbeam"));
    await page.click(".can-reveal");

    // The player's own line, pin and hidden entry are still there after opening the sheet again.
    await can("Homemade Knack").locator(".can-head").click();
    assert.match(await can("Homemade Knack").innerText(), /whistle very loudly/);
    await can("Homemade Knack").getByText("Write a short line").click();
    await page.keyboard.type("Heard a mile away");
    await page.keyboard.press("Enter");
    await can("Homemade Knack").getByText("Pin to top").click();
    await can("Druidic").locator(".can-head").click();
    await can("Druidic").getByText("Hide from this page").click();
    await page.waitForTimeout(400);
    await page.reload();
    await page.click("#character-nav");
    assert.deepEqual(await names("Pinned"), ["Homemade Knack"]);
    assert.equal(await can("Homemade Knack").locator(".can-head span").innerText(), "Heard a mile away");
    assert.equal(await can("Druidic").count(), 0);

    // Casting from here spends the slot on the same sheet, without leaving the page.
    await can("Goodberry").locator(".can-head").click();
    await can("Goodberry").getByText("Cast", {exact: true}).click();
    await page.waitForTimeout(400);
    assert.match((await page.locator(".resource-strip, #resources").first().innerText()).replace(/\s+/g, " "), /Level 1 Spell slot 3 ?\/ ?4/);
    assert.ok(await page.locator("#character-options").isVisible());

    // Advantage a feature gives, and Guidance on one press.
    assert.match(await page.locator('[data-open-roll="saves|Wisdom"]').first().innerText(), /Gnomish Cunning/);
    await page.click(".check-guidance");
    await page.waitForFunction((text) => document.querySelector(".check-guidance").textContent === text, "Guidance on: +1d4");
    await page.click(".check-guidance");
    await page.waitForFunction((text) => document.querySelector(".check-guidance").textContent === text, "Guidance");
    await shot("druid");

    await open(BARBARIAN);
    // Rage gives advantage only while raging, and Extra Attack is for a fight.
    assert.match(await page.locator('.character-checks [data-open-roll="checks|Strength"]').innerText(), /Advantage at times: Rage/);
    assert.ok(!(await names("Class")).includes("Extra Attack"));
    assert.equal(await can("Unarmored Defense").locator(".can-head span").innerText(), "AC is 10 + Dexterity + Constitution without armor");
    for (const width of [1280, 760, 420]) {
      await page.setViewportSize({width, height: 900});
      assert.ok(await page.evaluate(() => document.getElementById("character-dialog").scrollWidth <= document.getElementById("character-dialog").clientWidth + 1), "fits " + width);
    }
    await shot("barbarian-narrow");
    assert.deepEqual(errors, []);
    console.log("PASS character page");
  } finally {
    await browser.close();
    fs.rmSync(directory, {recursive: true, force: true});
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });

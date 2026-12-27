// R166: what the sheet offers after a weapon attack: slot smites, once-per-turn dice, 2024 spells
// cast on the hit and 2014 spells waiting for one.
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
  const directory = fs.mkdtempSync(path.join(scratch, "hit-riders-"));
  const browser = await chromium.launch({executablePath: process.env.AURORA_TEST_CHROME});
  try {
    const fixture = name => path.join(__dirname, "fixtures", name);
    const sheet = execFileSync(importer, ["--preview-dir", directory, fixture("hit-riders.dnd5e"), fixture("hit-riders.xml")], {encoding: "utf8"}).trim();
    const page = await browser.newPage({viewport: {width: 1920, height: 1080}});
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(pathToFileURL(sheet).href);
    await page.locator('[data-filter="all"]').click();
    const offers = () => page.locator(".strike-followup button").evaluateAll(nodes => nodes.map(node => (node.disabled ? "- " : "") + node.textContent));
    const attack = name => page.locator(`#action-groups [data-record-attack="${name}"]`).first().click();
    const press = name => page.locator(".strike-followup").getByRole("button", {name}).click();
    const used = () => page.evaluate(() => previewEncounter.current().progress?.used || {});
    // The sheet saves in the background, so a press shows a moment later.
    async function settles(read, check) {
      for (let tries = 0; ; tries += 1) {
        try { return check(await read()); } catch (error) { if (tries === 40) throw error; }
        await page.waitForTimeout(50);
      }
    }
    const offered = expected => settles(offers, now => assert.deepEqual(now, expected));
    const includes = text => settles(offers, now => assert.ok(now.includes(text), now.join(" | ")));
    const undo = () => page.locator("#undo-turn").click();

    const dropped = async (name, text) => {
      await settles(() => page.evaluate(() => previewEncounter.current().progress.lastAttack), last => assert.ok(last.name === name && !last.added));
      const now = await offers();
      assert.ok(!now.some(entry => entry.includes(text)), now.join(" | "));
    };

    // A melee hit: one choice per slot that rolls more dice (5th gives no more than 4th).
    const all = [
      "Divine Smite · 1st-level slot · 2d8", "Divine Smite · 2nd-level slot · 3d8",
      "Divine Smite · pact slot · 4d8", "Divine Smite · 4th-level slot · 5d8",
      "Eldritch Smite · pact slot · 4d8", "Add Blessed Strike · 2d8", "Cast Radiant Smite · 2d6 fire",
    ];
    await attack("Test Sword");
    await offered(all);

    // One press spends the slot, records the hit and says what to roll.
    await press("2nd-level slot");
    await offered(["- Divine Smite · roll 3d8 radiant, +1d8 against undead or fiends", ...all.slice(4)]);
    assert.deepEqual(await used(), {"Spell slot:2": 1});
    assert.match(await page.locator("#encounter-status").textContent(), /Divine Smite: roll 3d8 radiant/);
    await undo();
    await offered(all);
    assert.deepEqual(await used(), {});

    // Once-per-turn dice are gone from the next attack; a smite is offered again.
    await press("Add Blessed Strike");
    await includes("- Blessed Strike · roll 2d8 radiant");
    await attack("Test Sword");
    await dropped("Test Sword", "Blessed Strike");
    await includes("Divine Smite · 1st-level slot · 2d8");

    // A bow can't smite, but an unused pact smite isn't tied to melee.
    await attack("Test Longbow");
    await offered(["Eldritch Smite · pact slot · 4d8"]);

    // The 2024 kind opens the usual cast window, then counts as part of this strike.
    await attack("Test Sword");
    await press("Cast Radiant Smite");
    await page.locator("#cast-form select[name=slot]").selectOption("Spell slot:2");
    await page.locator("#cast-form button:not([type=button])").last().click();
    await includes("- Radiant Smite · roll 3d6 fire");

    // The 2014 kind is cast first and waits. It lands once, at the slot it was cast with.
    await page.locator('#action-groups article:has(.option-title:text-is("Waiting Smite")) [data-cast-options]').first().click();
    await page.locator("#cast-form select[name=slot]").selectOption("Spell slot:4");
    await page.locator("#cast-form button:not([type=button])").last().click();
    await settles(() => page.evaluate(() => previewEncounter.current().focus.active?.nextHit), hit => assert.equal(hit?.roll, "4d6 thunder"));
    await attack("Test Longbow");
    await dropped("Test Longbow", "Waiting Smite");
    await attack("Test Sword");
    await press("Add Waiting Smite · 4d6 thunder");
    await includes("- Waiting Smite · roll 4d6 thunder");
    await attack("Test Sword");
    await dropped("Test Sword", "Waiting Smite");

    // With every slot gone there is nothing to offer.
    await page.evaluate(() => encounterTracker.update((progress, state) => {
      for (const pool of encounterTracker.resources(state)) progress.used[pool.key] = pool.capacity;
      return true;
    }));
    await offered([]);
    assert.deepEqual(errors, []);
    console.log("Smites and other on-hit offers passed.");
  } finally {
    await browser.close();
    fs.rmSync(directory, {recursive: true, force: true});
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });

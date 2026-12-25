// R161: rules words in ability text, on an imported sheet and over every bundled stat block.
const assert = require("node:assert/strict");
const {execFileSync} = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const {pathToFileURL} = require("node:url");
const {chromium} = require("playwright");

const root = path.resolve(__dirname, "..");
const party = fs.readFileSync(path.join(root, "src", "combat", "party.js"), "utf8");
const ruleWords = new Function(party.slice(party.indexOf("function conditionRules()")) + ";return ruleWords;")();
const words = text => ruleWords.find(text).map(found => found.word + ">" + found.name);

for (const [text, expected] of [
  ["The target is paralyzed and has disadvantage.", ["paralyzed>Paralyzed", "disadvantage>Disadvantage"]],
  ["You can take the Dash, Disengage, or Hide action.", ["Dash>Dash", "Disengage>Disengage", "Hide>Hide"]],
  ["The hide of a beast can help you dodge.", []],
  ["Resistance to fire damage. Magic Resistance.", ["Resistance>Resistance"]],
  ["Half cover, three-quarters cover or total cover", ["Half cover>Half cover", "three-quarters cover>Three-quarters cover", "total cover>Total cover"]],
  ["Duration: Concentration, up to 1 minute", ["Concentration>Concentration"]],
  ["Unparalyzed, proneness", []],
]) assert.deepEqual(words(text), expected, text);

// Every standard condition is found in the printed stat blocks, and each word has a definition.
const seen = new Set();
for (const version of ["5.1", "5.2.1"]) {
  const pack = fs.readFileSync(path.join(root, "content", "monster-packs", "srd-" + version + "-monsters.json"), "utf8");
  for (const found of ruleWords.find(pack)) { assert.ok(found.rule.length > 15, found.name); seen.add(found.name); }
}
for (const name of ["Blinded", "Charmed", "Frightened", "Grappled", "Paralyzed", "Petrified", "Poisoned", "Prone", "Restrained", "Stunned"]) assert.ok(seen.has(name), name);

async function main() {
  const importer = process.env.AURORA_TEST_IMPORTER || path.join(root, "target", "debug", process.platform === "win32" ? "combat-sheet.exe" : "combat-sheet");
  const scratch = path.join(root, "target", "tmp");
  fs.mkdirSync(scratch, {recursive: true});
  const directory = fs.mkdtempSync(path.join(scratch, "rule-words-"));
  const browser = await chromium.launch({executablePath: process.env.AURORA_TEST_CHROME});
  try {
    const fixture = name => path.join(__dirname, "fixtures", name);
    const sheet = execFileSync(importer, ["--preview-dir", directory, fixture("overlay-spells.dnd5e"), fixture("overlay-spells.xml")], {encoding: "utf8"}).trim();
    const page = await browser.newPage({viewport: {width: 1920, height: 1080}});
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(pathToFileURL(sheet).href);
    const card = page.locator(".rule-card");
    // Text that arrives later is marked too, and stays readable as plain text.
    const text = "On a failed save the target is Paralyzed. It has disadvantage on checks.";
    await page.evaluate(text => {
      const dialog = document.createElement("dialog");
      dialog.id = "probe";
      const body = Object.assign(document.createElement("p"), {className: "companion-text", textContent: text});
      dialog.append(body, Object.assign(document.createElement("button"), {textContent: "Prone"}));
      document.body.append(dialog);
      dialog.showModal();
    }, text);
    const probe = page.locator("#probe .companion-text");
    assert.equal(await probe.textContent(), text);
    assert.deepEqual(await probe.locator(".rule-word").allTextContents(), ["Paralyzed", "disadvantage"]);
    assert.equal(await page.locator("#probe button .rule-word").count(), 0);
    // Over an open dialog, on hover.
    await probe.locator(".rule-word").first().hover();
    await card.filter({hasText: "Fails Strength and Dexterity saves"}).waitFor({state: "visible"});
    if (process.env.AURORA_SHOTS) await page.screenshot({path: path.join(process.env.AURORA_SHOTS, "probe.png")});
    await probe.locator(".rule-word").nth(1).hover();
    await card.filter({hasText: "use the lower"}).waitFor({state: "visible"});
    await page.mouse.move(5, 5);
    await card.waitFor({state: "hidden"});
    // A tap opens it, and a redraw that removes the word closes it.
    await probe.locator(".rule-word").first().dispatchEvent("click");
    await card.waitFor({state: "visible"});
    await probe.evaluate(node => node.replaceChildren("Knocked prone."));
    await card.waitFor({state: "hidden"});
    assert.deepEqual(await probe.locator(".rule-word").allTextContents(), ["prone"]);
    assert.deepEqual(errors, []);
    console.log("PASS: rules words are found, explained on hover and tap, and follow redraws");
  } finally {
    await browser.close();
    fs.rmSync(directory, {recursive: true, force: true});
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });

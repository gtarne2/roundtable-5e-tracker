// R175 to R184: rules the app follows by itself, in the practice fight with Lark's real sheet.
// Conditions on a creature's saves, concentration that ends when a creature can't act, typed
// damage for a lasting area, the sheet's rules edition, Bless on rolled saves, and a second
// failure for a hit from close by while down. Build first with `cargo build --bins`.
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const {spawn} = require("node:child_process");
const {createInterface} = require("node:readline");
const {once} = require("node:events");
const {pathToFileURL} = require("node:url");
const {setTimeout: delay} = require("node:timers/promises");
const {chromium} = require("playwright");

const root = path.resolve(__dirname, "..");
const bin = process.env.AURORA_PARTY || path.join(process.env.CARGO_TARGET_DIR || path.join(root, "target"), "debug", "aurora-party");
const data = fs.mkdtempSync(path.join(os.tmpdir(), "rules-fixes-"));
const shots = process.env.RULES_SHOTS;
if (shots) fs.mkdirSync(shots, {recursive: true});
let service, browser;

async function until(what, test) {
  for (let i = 0; i < 100; i++) {
    const value = await test();
    if (value) return value;
    await delay(100);
  }
  throw new Error("Timed out: " + what);
}

async function main() {
  service = spawn(bin, ["player", "--practice-service"], {env: {...process.env, HOME: data, XDG_DATA_HOME: data, AURORA_NO_BROWSER: "1"}, stdio: ["pipe", "pipe", "inherit"]});
  service.stdin.write("null\n");
  const [ready] = await once(createInterface({input: service.stdout}), "line");
  browser = await chromium.launch(process.platform === "darwin" ? {channel: "chrome"} : {});
  const context = await browser.newContext({viewport: {width: 1920, height: 1080}});
  context.setDefaultTimeout(10_000);
  const errors = [];
  const watch = (page, name) => page.on("pageerror", error => console.error(name, error.message) || errors.push(name + ": " + error.message));
  const dm = await context.newPage();
  watch(dm, "dashboard");
  await dm.goto(pathToFileURL(JSON.parse(ready).sheet).href);
  const shot = (page, name) => shots && page.screenshot({path: path.join(shots, name + ".png")});
  const state = () => dm.evaluate(async () => (await fetch(document.body.dataset.partyUrl + "/state", {method: "POST"})).json());
  const row = async name => (await state()).combat.rows.find(r => r.name === name);
  // Edits go through the helper the page itself uses.
  const edit = change => dm.evaluate(async change => {
    const url = document.body.dataset.partyUrl;
    const room = await (await fetch(url + "/state", {method: "POST"})).json();
    const reply = await fetch(url + "/initiative", {method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify({room_id: room.room_id, command_id: crypto.randomUUID(), command: {encounter_id: room.combat.id, expected_revision: room.combat.revision, edit: change}})});
    if (!reply.ok) throw new Error(await reply.text());
  }, change);
  const conditions = async (name, list, more = {}) => {
    const {id, score, enemy} = await row(name);
    await edit({kind: "enemy", id, score, enemy: {revealed: enemy.revealed, hp: enemy.hp, max_hp: enemy.max_hp, ac: enemy.ac,
      name: enemy.name ?? "", alias: enemy.alias ?? "", notes: enemy.notes ?? "", conditions: list, ...more}});
  };
  await dm.locator("#dm-practice p").getByText("You play the monsters").waitFor();
  const [sheet] = await Promise.all([context.waitForEvent("page"), dm.locator("#dm-practice-sheet").click()]);
  watch(sheet, "sheet");
  await sheet.waitForURL(/practice-sheet\.html$/);
  await until("Lark is in the room", async () => (await state()).members.some(m => m.name === "Lark" && m.inspection?.vitals));

  // R178: the class's book is the 2024 SRD.
  assert.equal(await sheet.evaluate(() => previewEncounter.current().focus.rules), "2024");
  await sheet.evaluate(() => { const select = document.getElementById("concentration-rules"); select.value = "2014"; select.dispatchEvent(new Event("change", {bubbles: true})); });
  await until("The player's pick wins", () => sheet.evaluate(() => previewEncounter.current().focus.rules === "2014"));
  await sheet.reload();
  assert.equal(await sheet.evaluate(() => previewEncounter.current().focus.rules), "2014", "and is kept");
  await sheet.evaluate(() => { const select = document.getElementById("concentration-rules"); select.value = ""; select.dispatchEvent(new Event("change", {bubbles: true})); });
  await until("Automatic is back", () => sheet.evaluate(() => previewEncounter.current().focus.rules === "2024"));

  // R177: a creature that can't act loses its spell; Undo gives it back.
  await conditions("Ogre", "Concentrating, Stunned");
  const ended = dm.locator(".dm-concentration-check").filter({hasText: "Concentration ended"});
  await ended.getByText("Ogre is Stunned, so its concentration ended.").waitFor();
  assert.equal((await row("Ogre")).enemy.conditions, "Stunned");
  await shot(dm, "1-concentration");
  await ended.getByRole("button", {name: "Undo", exact: true}).click();
  await until("Undo", async () => /Concentrating/.test((await row("Ogre")).enemy.conditions));
  await delay(1500);
  assert.match((await row("Ogre")).enemy.conditions, /Concentrating/, "it isn't taken again");
  await conditions("Ogre", "Restrained");

  // R175: Restrained rolls a Dexterity save twice; Paralyzed fails it.
  await conditions("Goblin Boss", "Paralyzed");
  await edit({kind: "queue_damage", request: {id: crypto.randomUUID(), label: "Fireball", targets: [(await row("Ogre")).id, (await row("Goblin Boss")).id],
    amount: 20, damage_type: "fire", save: {ability: "dexterity", dc: 15, on_success: "half"}}}).catch(error => { throw new Error("queue: " + error.message); });
  const area = dm.locator("#dm-areas .dm-area").first();
  await area.getByText(/^d20 \d+ \(\d+ and \d+, Restrained\)/).waitFor();
  await area.getByText("Paralyzed: fails", {exact: true}).waitFor();
  assert.equal(await area.getByLabel("Outcome for Goblin Boss").inputValue(), "failed");
  await shot(dm, "2-saves");
  await area.getByRole("button", {name: "Dismiss", exact: true}).click();

  // R183: a rolled save adds Bless's d4 and the bonus.
  const made = await sheet.evaluate(async () => {
    await previewEncounter.transact(state => {
      const progress = state.progress ||= previewEncounter.emptyProgress();
      progress.effects.push({id: ++progress.sequence, name: "Bless", notes: "", target: "owner", category: "effect", kind: "manual", mods: {saveDie: 4}});
      return "Bless";
    });
    return Array.from({length: 40}, () => statEffects.rollSave(previewEncounter.current(), "con"));
  });
  const con = await sheet.evaluate(() => statEffects.shared(previewEncounter.current(), "con"));
  assert.ok(made.every(({d20, total}) => total - d20 - con >= 1 && total - d20 - con <= 4), JSON.stringify(made[0]) + " con " + con);
  assert.match(made[0].text, /on the d4$/);

  // R177 on the sheet: Paralyzed ends the player's own spell and answers reaction calls.
  await sheet.evaluate(() => previewEncounter.transact(state => {
    state.focus.active = {id: ++state.focus.sequence, name: "Web", remaining: 600, label: "1 hour"};
    return "Web";
  }));
  assert.equal(await sheet.evaluate(() => previewEncounter.current().focus.active?.name), "Web");
  await sheet.evaluate(() => previewEncounter.transact(state => {
    state.progress.effects.push({id: ++state.progress.sequence, name: "Paralyzed", notes: "", target: "owner", category: "condition", kind: "manual"});
    return "Paralyzed";
  }));
  assert.equal(await sheet.evaluate(() => previewEncounter.current().focus.active), null);
  await until("The sheet says why", async () => await sheet.locator("#encounter-status").textContent() === "Paralyzed ended your concentration on Web.");
  await edit({kind: "call_reaction", call: {id: crypto.randomUUID(), source: (await row("Ogre")).id, trigger: "leaves_reach", detail: "", recipients: [(await state()).members.find(m => m.name === "Lark").member_id]}});
  await dm.locator("#dm-call-list").getByText("Can't: Paralyzed", {exact: true}).waitFor();

  // R181: down, then hit from close by.
  const damage = amount => sheet.evaluate(amount => previewEncounter.transact(state => concentrationControls.applyDamage(state, amount) && "damage"), amount);
  const hp = await sheet.evaluate(() => encounterTracker.hp(previewEncounter.current()).current);
  await damage(hp);
  const close = sheet.locator('[data-death-save="close"]:visible').first();
  assert.equal(await close.count(), 0, "dropping to 0 isn't a failure yet");
  await damage(1);
  await close.waitFor();
  await shot(sheet, "3-down");
  await close.click();
  await until("Two failures", () => sheet.evaluate(() => deathSaves.current(previewEncounter.current()).failures === 2));
  await close.waitFor({state: "hidden"});
  assert.deepEqual(errors, []);
  console.log("The rules fixes passed.");
}

main().catch(async error => { console.error(error); for (const context of browser?.contexts() || []) for (const page of context.pages()) console.error(page.url(), "·", (await page.locator("body").innerText()).slice(0, 600)); process.exitCode = 1; }).finally(async () => {
  await browser?.close();
  service?.stdin.end();
  service?.kill();
  fs.rmSync(data, {recursive: true, force: true});
});

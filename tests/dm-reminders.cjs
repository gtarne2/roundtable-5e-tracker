// R185 to R193: what the dashboard remembers for the DM, in the practice fight with Lark's real
// sheet. Legendary Resistance and actions, recharge rolls, creatures at 0 HP, conditions sent to
// a player, spells that end, advantage, immunities, monster concentration and Undo Next Turn.
// Build first with `cargo build --bins`.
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
const data = fs.mkdtempSync(path.join(os.tmpdir(), "dm-reminders-"));
const shots = process.env.REMINDER_SHOTS;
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

  const board = async () => (await state()).combat;
  const packs = Object.fromEntries(["5.1", "5.2.1"].map(edition => [edition, JSON.parse(fs.readFileSync(path.join(root, "content/monster-packs/srd-" + edition + "-monsters.json"), "utf8"))]));
  const add = async (name, score, edition = "5.1") => {
    const pack = packs[edition], monster = pack.monsters.find(m => m.name === name);
    await edit({kind: "add_monsters", template: {schema_version: pack.schema_version, pack: pack.info, revision: crypto.randomUUID(), monster}, count: 1, score});
    return row(name);
  };
  const reminder = text => dm.locator("#dm-reminders > li").filter({hasText: text});
  const press = (text, name) => reminder(text).getByRole("button", {name: new RegExp("^" + name)}).click();
  const status = text => until("status: " + text, async () => (await dm.locator("#dm-initiative-status").textContent()).includes(text));
  const select = async name => { const {id} = await row(name); await dm.locator("#dm-order").evaluate((order, id) => { order.value = id; order.dispatchEvent(new Event("change")); }, id); };
  // Next Turn is refused while the page still shows an older board, so let it catch up.
  const settled = () => delay(1300);
  const turn = async name => { await edit({kind: "correct", id: (await row(name)).id}); await settled(); };
  const next = () => dm.locator(".dm-turn-controls [data-edit=next]").click();
  const hp = async (name, value) => { const {enemy} = await row(name); await conditions(name, enemy.conditions ?? "", {hp: value}); await settled(); };

  await add("Lich", 40);
  await add("Zombie", 39);
  await add("Adult Red Dragon", 38);
  await add("Magmin", 37);
  if (!(await board()).running) await edit({kind: "start"});

  // R185: a failed save offers Legendary Resistance, and the card shows what is left.
  await conditions("Lich", "Paralyzed");
  await edit({kind: "queue_damage", request: {id: crypto.randomUUID(), label: "Fireball", targets: [(await row("Lich")).id], amount: 20, damage_type: "fire", save: {ability: "dexterity", dc: 15, on_success: "half"}}});
  const area = dm.locator("#dm-areas .dm-area").first();
  await settled();
  await area.getByRole("button", {name: "Succeed instead (3 left)"}).click();
  await until("it succeeds", async () => await area.getByLabel("Outcome for Lich").inputValue() === "succeeded");
  assert.equal((await row("Lich")).actions.resistance.left, 2);
  await area.getByRole("button", {name: "Dismiss", exact: true}).click();
  await select("Lich");
  const pips = dm.locator(".dm-resist-pips");
  await pips.getByText("2 of 3 left today").waitFor();
  await shot(dm, "1-resistance");
  await pips.getByRole("button", {name: "Give back"}).click();
  await pips.getByText("3 of 3 left today").waitFor();
  await conditions("Lich", "");

  // R186: legendary actions after someone else's turn, not after its own.
  await turn("Zombie");
  await next();
  const legendary = reminder("Lich can take a legendary action");
  await legendary.waitFor();
  await shot(dm, "2-legendary");
  await until("it is the dragon's own turn", async () => !await reminder("Adult Red Dragon can take").count());
  await legendary.getByRole("button", {name: /^Cantrip/}).click();
  assert.equal(await dm.locator("#dm-action-rule option:checked").textContent(), "Cantrip");
  await legendary.waitFor({state: "hidden"});
  if (await dm.locator("#dm-action-dialog").isVisible()) await dm.locator("#dm-action-cancel").click();

  // R187: a spent breath weapon asks for its d6 at the start of the dragon's turn.
  const dragon = await row("Adult Red Dragon"), breath = dragon.actions.rules.find(rule => /Fire Breath/.test(rule.name));
  await edit({kind: "monster_action", id: dragon.id, action: {kind: "correct_rule", rule: breath.id, policy: breath.policy, remaining: null, ready: false}});
  await turn("Zombie");
  await next();
  await reminder("roll a d6 for Fire Breath").getByText("It comes back on 5–6.").waitFor();
  await press("Fire Breath", "It's back");
  await until("the breath is ready", async () => !(await row("Adult Red Dragon")).actions.rules.find(rule => rule.id === breath.id).counter.spent);

  // R193: Undo Next Turn brings back the turn, the spent breath and nothing more to answer.
  await dm.locator("#dm-turn-undo").click();
  await status("Back to Zombie's turn");
  const back = await board();
  assert.equal(back.rows.find(r => r.id === back.current).name, "Zombie");
  assert.ok(back.rows.find(r => r.id === dragon.id).actions.rules.find(rule => rule.id === breath.id).counter.spent);
  await reminder("Fire Breath").waitFor({state: "hidden"});
  await dm.locator("#dm-turn-undo").waitFor({state: "hidden"});

  // R188: Undead Fortitude counts the damage; Death Burst opens Damage several.
  await hp("Zombie", 6);
  await select("Zombie");
  await dm.locator("#dm-enemy-detail .dm-hp-amount").fill("9");
  await dm.locator("#dm-enemy-detail").getByRole("button", {name: "Damage", exact: true}).click();
  await reminder("Zombie: Undead Fortitude, Constitution save DC 14").waitFor();
  await shot(dm, "3-zombie");
  await press("Undead Fortitude", "Stays at 1 HP");
  await until("the zombie is up", async () => (await row("Zombie")).enemy.hp === 1);
  await hp("Magmin", 0);
  await press("Magmin: Death Burst", "Damage");
  const group = dm.locator("#dm-group-dialog, dialog[open]").first();
  await group.waitFor();
  const filled = await dm.evaluate(() => { const f = document.querySelector("dialog[open] form").elements; return [f.label.value, f.amount.value || f.rolled.value, f.dc.value]; });
  assert.match(filled[0], /Death Burst/);
  assert.equal(filled[2], "11", JSON.stringify(filled));
  await dm.keyboard.press("Escape");

  // R189: a condition on the player's sheet, there and back, with its escape DC.
  const lark = await row("Lark");
  const held = () => sheet.evaluate(() => previewEncounter.current().progress.effects.filter(effect => effectControls.active(effect) && effect.category === "condition").map(effect => effect.name + " · " + effect.notes));
  await select("Lark");
  await dm.locator("#dm-enemy-detail summary", {hasText: "Add a condition"}).click();
  await dm.locator("#dm-enemy-detail").getByRole("button", {name: "Prone", exact: true}).click();
  await until("Lark is prone", async () => (await held()).some(text => text.startsWith("Prone · From the DM")));
  await dm.locator("#dm-enemy-detail").getByRole("button", {name: "Clear Prone from Lark"}).click();
  await until("Lark stands", async () => !(await held()).length);
  // The hit's own text asks for it.
  const crocodile = await add("Crocodile", 36), bite = crocodile.actions.rules.find(rule => rule.name === "Bite");
  await turn("Crocodile");
  await select("Crocodile");
  await dm.locator('[data-rule="' + bite.id + '"]').click();
  await dm.locator("#dm-preview-action").click();
  const dialog = dm.locator("#dm-action-dialog");
  await dialog.getByLabel("Target", {exact: true}).selectOption(lark.id);
  await dialog.locator(".dm-strike-damage input").fill("3");
  await dm.locator("#dm-action-submit").click();
  await reminder("Bite on Lark").getByText("Grappled and Restrained (escape DC 12).").waitFor();
  await shot(dm, "4-grapple");
  await press("Bite on Lark", "Add Grappled and Restrained");
  await until("Lark is grappled", async () => (await held()).some(text => /^Grappled · From the DM · Escape DC 12/.test(text)) && (await held()).some(text => text.startsWith("Restrained")));
  await shot(sheet, "5-sheet");
  await select("Lark");
  await dm.locator("#dm-enemy-detail").getByText("Grappled (escape DC 12)").waitFor();

  // R191: the attack window says what the conditions do to the roll.
  await select("Crocodile");
  await dm.locator('[data-rule="' + bite.id + '"]').click();
  await conditions("Crocodile", "Poisoned");
  await turn("Zombie");
  await turn("Crocodile");
  await edit({kind: "monster_action", id: crocodile.id, action: {kind: "correct_budget", action: true, bonus: true, reaction: true, legendary_max: 0, legendary_left: 0, legendary_reset: "start"}});
  await until("ready again", () => dm.locator("#dm-preview-action").isEnabled());
  await dm.locator("#dm-preview-action").click();
  await dialog.getByText("Advantage: Lark is restrained. Disadvantage: Crocodile is poisoned. They cancel out: roll one d20.").waitFor();
  await shot(dm, "6-advantage");
  await dm.locator("#dm-action-cancel").click();

  // R189: on the player's turn, the way out.
  const order = (await board()).rows, before = order[order.findIndex(r => r.id === lark.id) - 1] || order.at(-1);
  await edit({kind: "correct", id: before.id});
  await settled();
  await next();
  await reminder("Lark can use their action to escape: DC 12").waitFor();
  await press("Lark can use their action", "Escaped");
  await until("Lark is free", async () => !(await held()).length);

  // R193 on the sheet: an effect that ran out with the turn comes back with it.
  const left = () => sheet.evaluate(() => previewEncounter.current().progress.effects.find(effect => effect.name === "Test shield")?.remaining);
  await sheet.evaluate(() => previewEncounter.transact(state => {
    state.progress.effects.push({id: ++state.progress.sequence, name: "Test shield", notes: "", target: "owner", category: "effect", kind: "end", anchor: "owner", remaining: 1});
    return "a shield";
  }));
  await next();
  await until("it ran out", async () => await left() === 0);
  await dm.locator("#dm-turn-undo").click();
  await until("it is back", async () => await left() === 1);
  await until("Lark's turn again", () => sheet.evaluate(() => previewEncounter.current().progress.current === "owner"));

  // R190: a spell ends, and what it left on the board is offered for clearing.
  await sheet.evaluate(() => previewEncounter.transact(state => {
    state.focus.active = {id: ++state.focus.sequence, name: "Web", remaining: 3600, label: "1 hour"};
    return "Web";
  }));
  await until("the DM sees Web", async () => (await state()).members.find(m => m.name === "Lark").inspection.vitals.concentration === "Web");
  await conditions("Zombie", "Restrained");
  await delay(1500);
  await sheet.evaluate(() => previewEncounter.transact(state => { state.focus.active = null; return "ending Web"; }));
  await reminder("Lark's Web has ended").getByText("Clear Restrained from Zombie?").waitFor();
  await press("Lark's Web has ended", "Clear");
  await until("the zombie is free", async () => !(await row("Zombie")).enemy.conditions);

  // R191: immunities are greyed and still work. R192: casting from the stat block concentrates.
  await select("Lich");
  await dm.locator("#dm-enemy-detail summary", {hasText: "Add a condition"}).click();
  await dm.locator("#dm-enemy-detail .dm-condition-pick.dm-immune", {hasText: "Poisoned"}).waitFor();
  assert.equal(await dm.locator("#dm-enemy-detail .dm-condition-pick.dm-immune", {hasText: "Prone"}).count(), 0);
  await dm.locator(".dm-focus-picks summary").click();
  await shot(dm, "7-lich");
  await dm.locator(".dm-focus-picks").getByRole("button", {name: "Dominate Monster"}).click();
  await until("the lich concentrates", async () => (await row("Lich")).enemy.conditions === "Concentrating on Dominate Monster");
  // R190 the other way: the monster's spell ends, and the player it held is let go.
  await dm.evaluate(async ({member, room_id}) => {
    const reply = await fetch(document.body.dataset.partyUrl + "/offer", {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify({room_id, command_id: crypto.randomUUID(),
      command: {kind: "send", action_id: crypto.randomUUID(), recipient: member, source: "Charmed", effect: {kind: "buff", amount: {grant_id: crypto.randomUUID(), condition: "charmed"}}}})});
    if (!reply.ok) throw new Error(await reply.text());
  }, {member: lark.damage_recipient, room_id: (await state()).room_id});
  await until("Lark is charmed", async () => (await held()).some(text => text.startsWith("Charmed")));
  await settled();
  await conditions("Lich", "");
  await reminder("Lich's Dominate Monster has ended").getByText("Clear Charmed from Lark?").waitFor();
  await press("Lich's Dominate Monster has ended", "Clear");
  await until("Lark is free again", async () => !(await held()).length);
  assert.deepEqual(errors, []);
  console.log("The DM reminders passed.");
}

main().catch(async error => { console.error(error); for (const context of browser?.contexts() || []) for (const page of context.pages()) console.error(page.url(), "·", (await page.locator("body").innerText()).slice(0, 600)); process.exitCode = 1; }).finally(async () => {
  await browser?.close();
  service?.stdin.end();
  service?.kill();
  fs.rmSync(data, {recursive: true, force: true});
});

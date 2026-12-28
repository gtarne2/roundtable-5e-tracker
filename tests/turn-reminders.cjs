// R151: turn reminders read from stat blocks, spells and conditions.
// Alone (`node tests/turn-reminders.cjs`) it checks the reading; party-launcher runs the DM screen.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), "utf8");
const packs = Object.fromEntries(["5.1", "5.2.1"].map(version => [version, JSON.parse(read("content", "monster-packs", "srd-" + version + "-monsters.json"))]));
const template = (version, name) => ({pack: packs[version].info, monster: packs[version].monsters.find(monster => monster.name === name)});

function reading() {
  const reminders = new Function(read("launcher", "dm-reminders.js") + ";return turnReminders;")();
  const rules = JSON.parse(read("content", "rules", "srd-rules.json")).entries;
  const spellText = (member, name) => {
    const entry = rules.find(entry => entry.kind === "spell" && entry.name === name);
    return entry && {text: entry.html.replace(/<[^>]+>/g, " "), dc: member ? 15 : null, concentration: entry.spell.concentration};
  };
  const enemy = (id, version, name, extra = {}) => ({id, name, enemy: {alias: name, hp: 20, max_hp: 50, conditions: "", template: template(version, name), ...extra}, actions: {history: []}});
  const player = {id: "wren", name: "Wren", damage_recipient: "m1"};
  const ask = (row, edge, {others = [], vitals = {}, hits, log = []} = {}) => reminders.due({row, edge, hits, spellText, shownName: row => row.name,
    room: {members: [{member_id: "m1", name: "Wren", inspection: {vitals}}], combat: {round: 2, log, rows: [row, player, ...others].filter((r, i, all) => all.indexOf(r) === i)}}});
  const titles = found => found.map(item => item.title);

  // Regeneration, in every state a troll can be in.
  for (const [version, amount] of [["5.1", 10], ["5.2.1", 15]]) {
    const troll = extra => enemy("troll", version, "Troll", extra);
    const [plain] = ask(troll(), "start");
    assert.deepEqual([plain.kind, plain.amount, plain.stopped, plain.title], ["regen", amount, "", "Troll: Regeneration"]);
    assert.match(ask(troll(), "start", {hits: {troll: ["fire"]}})[0].title, /took fire damage: no Regeneration/);
    assert.equal(ask(troll(), "start", {hits: {troll: ["slashing"]}})[0].stopped, "");
    assert.match(ask(troll({hp: 0}), "start")[0].title, /at 0 HP: it regenerates now or dies/);
    assert.match(ask(troll({hp: 0}), "start", {hits: {troll: ["acid"]}})[0].title, /took acid damage: it dies/);
    assert.deepEqual(ask(troll({hp: 0, conditions: "Prone, Dead"}), "start"), [], "a dead troll stays dead");
    assert.deepEqual(ask(troll({hp: 50}), "start"), [], "nothing to regain");
    assert.deepEqual(ask(troll(), "end"), []);
  }
  assert.deepEqual(ask(enemy("v", "5.1", "Vampire", {hp: 0}), "start"), [], "a vampire needs at least 1 HP");
  assert.match(ask(enemy("v", "5.1", "Vampire"), "start", {hits: {v: ["radiant"]}})[0].title, /took radiant damage/);

  // A player's spell on an enemy: Hold Person's save comes back at the end of its turn.
  const held = extra => enemy("bandit", "5.2.1", "Bandit", extra);
  const holding = {vitals: {concentration: "Hold Person"}};
  const [again] = ask(held({conditions: "Prone, Paralyzed"}), "end", holding);
  assert.deepEqual([again.title, again.clears, again.dc, again.ability], ["Bandit saves again: Wisdom save DC 15", ["Paralyzed"], 15, "wisdom"]);
  assert.match(again.text, /^Paralyzed from Wren's Hold Person\./);
  assert.deepEqual(ask(held({timers: [{name: "Paralyzed", remaining: 9}]}), "end", holding)[0].clears, ["Paralyzed"], "a timed condition counts too");
  assert.deepEqual(ask(held({conditions: "Paralyzed"}), "start", holding), []);
  assert.deepEqual(ask(held({conditions: "Grappled"}), "end", holding), [], "the spell doesn't grapple");
  const cast = spell => [{kind: "spell", round: 1, by: {id: "wren"}, spell}];
  assert.deepEqual(ask(held({conditions: "Paralyzed"}), "end", {log: cast("Hold Person")}), [], "concentration has ended");
  assert.equal(ask(held({conditions: "Blinded"}), "end", {log: cast("Blindness/Deafness")})[0].ability, "constitution");
  assert.deepEqual(ask(held({conditions: "Slowed"}), "end", {vitals: {concentration: "Slow"}})[0].clears, ["Slowed"], "named after the spell");

  // A monster's effect on a player, asked once however many ghouls there are.
  const ghouls = [enemy("g1", "5.1", "Ghoul"), enemy("g2", "5.1", "Ghoul")];
  const paralyzed = ask(player, "end", {others: ghouls, vitals: {conditions: ["Paralyzed"]}});
  assert.deepEqual(titles(paralyzed), ["Wren saves again: Constitution save DC 10"]);
  assert.equal(paralyzed[0].player, true);
  assert.deepEqual(ask(player, "end", {others: ghouls}), []);

  // Rules about a turn: the creature's own, and those that hit whoever starts near it.
  const [aura] = ask(enemy("b", "5.2.1", "Balor"), "end");
  assert.deepEqual([aura.title, aura.damage], ["Balor: Fire Aura", {dice: "3d8", type: "fire"}]);
  assert.deepEqual(titles(ask(enemy("b", "5.1", "Balor"), "start")), ["Balor: Fire Aura"]);
  const ghasts = [enemy("a", "5.1", "Ghast", {revealed: true}), enemy("c", "5.1", "Ghast", {revealed: true})];
  assert.deepEqual(ask(player, "start", {others: [enemy("a", "5.1", "Ghast")]}), [], "nobody has seen it yet");
  assert.deepEqual(titles(ask(player, "start", {others: ghasts})), ["Wren: Ghast's Stench"]);
  assert.deepEqual(ask(player, "start", {others: [enemy("a", "5.1", "Ghast", {revealed: true, hp: 0})]}), []);
  assert.deepEqual(ask(ghouls[0], "start", {others: ghasts}), [], "monsters near monsters are the DM's business");
  const golem = hp => ask(enemy("g", "5.1", "Clay Golem", {hp, max_hp: 133}), "start");
  assert.deepEqual([golem(61).length, golem(60).length], [0, 1], "Berserk waits for 60 HP");
  // Swallow matters after it has been used.
  const toad = enemy("t", "5.1", "Giant Toad");
  assert.deepEqual(ask(toad, "start"), []);
  toad.actions.history = [{round: 1, input: {rule: "pack:actions.swallow"}}];
  assert.deepEqual(titles(ask(toad, "start")), ["Giant Toad: Swallow"]);
  // Breaking free of a web is the creature's action, so it comes up as its turn starts.
  const webbed = held({conditions: "Restrained"}), webs = {vitals: {concentration: "Web"}};
  const [free] = ask(webbed, "start", webs);
  assert.deepEqual([free.kind, free.title, free.clears], ["free", "Bandit can use its action to break free: Strength check DC 15", ["Restrained"]]);
  assert.deepEqual(ask(webbed, "end", webs), []);
  assert.deepEqual(ask(held(), "start", webs), [], "only a creature that is caught");
  assert.match(ask(webbed, "start", {vitals: {concentration: "Black Tentacles"}})[0].title, /Strength or Dexterity check DC 15$/);
  assert.match(ask(held({conditions: "Charmed"}), "start", {vitals: {concentration: "Irresistible Dance"}})[0].title, /Wisdom save DC 15$/);
  const spider = [enemy("s", "5.1", "Giant Spider"), enemy("s2", "5.1", "Giant Spider")];
  assert.deepEqual(titles(ask(player, "start", {others: spider, vitals: {conditions: ["Restrained"]}})), ["Wren can use their action to break free: Strength check DC 12"]);
  // Spells whose text words the repeat another way, or hurts each turn.
  const killer = ask(held({conditions: "Frightened"}), "end", {vitals: {concentration: "Phantasmal Killer"}});
  assert.deepEqual([killer.length, killer[0].kind, killer[0].damage], [1, "save", {dice: "4d10", type: "psychic"}]);
  assert.match(ask(held({conditions: "Frightened"}), "end", {vitals: {concentration: "Fear"}})[0].text, /can't see the caster/);
  const [thorns] = ask(webbed, "start", {vitals: {concentration: "Ensnaring Strike"}});
  assert.deepEqual([thorns.title, thorns.damage.dice], ["Bandit: Wren's Ensnaring Strike", "1d6"]);
  assert.match(ask(held({conditions: "Confused"}), "start", {vitals: {concentration: "Confusion"}})[0].text, /roll a d10/);

  // What standing in an area does, by edition: [edges, entering counts, conditions, damage].
  const area = (version, name) => {
    const entry = rules.find(entry => entry.kind === "spell" && entry.src === "srd-" + version && entry.name === name);
    const rule = reminders.areaRule(entry.html.replace(/<[^>]+>/g, " "));
    return rule && [rule.edges.join(), rule.enters, rule.ability, rule.conditions.join(), rule.damages];
  };
  for (const [version, name, expected] of [
    ["5.1", "Web", ["start", true, "dexterity", "Restrained", false]], ["5.2.1", "Web", ["start", true, "dexterity", "Restrained", false]],
    ["5.1", "Grease", ["end", true, "dexterity", "Prone", false]], ["5.2.1", "Sleet Storm", ["start", true, "dexterity", "Prone", false]],
    ["5.1", "Stinking Cloud", ["start", false, "constitution", "", false]], ["5.2.1", "Stinking Cloud", ["start", false, "constitution", "Poisoned", false]],
    ["5.1", "Gust of Wind", ["start", false, "strength", "", false]], ["5.2.1", "Gust of Wind", ["end", false, "strength", "", false]],
    ["5.1", "Moonbeam", ["start", true, "constitution", "", true]], ["5.2.1", "Moonbeam", ["end", true, "constitution", "", true]],
    ["5.1", "Wall of Fire", ["end", true, "dexterity", "", true]], ["5.1", "Flaming Sphere", ["end", false, "dexterity", "", true]],
    ["5.1", "Black Tentacles", ["start", true, "dexterity", "Restrained", true]], ["5.1", "Spike Growth", ["", true, "", "", true]],
    ["5.1", "Call Lightning", null], ["5.1", "Entangle", null], ["5.1", "Fear", null], ["5.1", "Fog Cloud", null],
  ]) assert.deepEqual(area(version, name), expected, version + " " + name);

  // An ordinary creature has nothing to say.
  for (const edge of ["start", "end"]) assert.deepEqual(ask(enemy("w", "5.1", "Wolf"), edge), []);
}

// The DM screen: one press applies each answer, and the setting turns them off.
module.exports = async function turnReminderScreen({launch, pageFor, open, api}) {
  const dm = await launch("dm", "dm");
  const page = await pageFor("dm", dm, {localOnly: true});
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const board = async () => (await (await api(dm, "state")).json()).combat;
  const row = async name => (await board()).rows.find(row => row.name === name);
  const list = page.locator("#dm-reminders");
  const press = name => list.getByRole("button", {name}).click();
  const until = async (check, what) => {
    for (let i = 0; i < 60; i += 1) { if (await check()) return; await page.waitForTimeout(100); }
    assert.fail("Timed out: " + what);
  };
  const settled = check => until(async () => check(await board()), String(check));
  // Drive the room through the page's own writer so the screen and the room stay in step.
  const add = async (version, name, score) => {
    await page.getByRole("button", {name: "Monster library", exact: true}).click();
    await page.waitForFunction(() => document.querySelector("#monster-pack").options.length > 0 && !document.querySelector("#monster-import").disabled);
    await page.locator("#monster-pack").selectOption("srd-" + version + "-monsters");
    await page.locator("#monster-search").fill(name);
    const option = page.locator("#monster-matches option").filter({hasText: new RegExp("^" + name + " ·")}).first();
    await page.locator("#monster-matches").selectOption(await option.getAttribute("value"));
    await page.locator("#monster-add [name=score]").fill(String(score));
    await page.getByRole("button", {name: "Add to encounter", exact: true}).click();
    await page.locator("#dm-monster-library").waitFor({state: "hidden"});
    await until(async () => (await row(name)), name + " added");
  };
  const next = async name => {
    await page.locator("[data-edit=next]").click();
    const {id} = await row(name);
    await until(async () => (await board()).current === id, name + "'s turn");
    await page.locator('.dm-turn[data-current=true][data-row="' + id + '"]').waitFor();
  };
  const hurt = async (name, amount, type) => {
    const {id, enemy: {hp}} = await row(name);
    await page.locator("#dm-order").selectOption(id);
    await page.locator("#dm-enemy-detail").getByLabel("Damage type", {exact: true}).selectOption(type);
    await page.locator("#dm-enemy-detail .dm-hp-amount").fill(String(amount));
    await page.locator("#dm-enemy-detail").getByRole("button", {name: "Damage", exact: true}).click();
    await until(async () => (await row(name)).enemy.hp === Math.max(0, hp - amount), name + " hurt");
  };
  await add("5.1", "Wolf", 15);
  await add("5.1", "Troll", 10);
  await page.locator("[data-edit=start]").click();
  await settled(board => board.running);
  assert.ok(await list.isHidden(), "a wolf's turn asks nothing");

  await hurt("Troll", 30, "slashing");
  await next("Troll");
  await press(/^Regain 10/);
  await until(async () => (await row("Troll")).enemy.hp === 64, "regenerated");
  await list.waitFor({state: "hidden"});

  // Fire stops it, and the DM may still overrule that.
  await next("Wolf");
  await hurt("Troll", 4, "fire");
  await next("Troll");
  await list.getByText("Troll took fire damage: no Regeneration this turn").waitFor();
  await press(/^OK/);
  await list.waitFor({state: "hidden"});
  assert.equal((await row("Troll")).enemy.hp, 60);

  // A condition that runs out, across a reload.
  await next("Wolf");
  await page.locator("#dm-order").selectOption((await row("Wolf")).id);
  await page.locator("#dm-enemy-detail").getByText("Add a condition", {exact: true}).click();
  await page.locator("#dm-enemy-detail .dm-lasts select").selectOption("own");
  await page.locator("#dm-enemy-detail").getByRole("button", {name: "Poisoned", exact: true}).click();
  await until(async () => (await row("Wolf")).enemy.timers?.length === 1, "timer added");
  await next("Troll");
  await press(/^Not this turn/);
  await next("Wolf");
  await next("Troll");
  await list.getByText("Wolf: Poisoned has run out").waitFor();
  await open(page, dm);
  await press(/^Clear it: Wolf/);
  await until(async () => !(await row("Wolf")).enemy.timers?.length, "timer cleared");

  // At 0 HP the troll keeps its turn. With every tick off (R231), only that question remains.
  await next("Wolf");
  await page.evaluate(() => ["remindRegen", "remindSaves", "remindFree", "remindEnded", "remindTurnRules", "remindRecharge", "remindLegendary", "remindHits", "remindOver", "remindDowned"].forEach(tick => dmSettings.set(tick, false)));
  await hurt("Troll", 100, "slashing");
  await page.locator(".dm-turn").filter({hasText: "Regenerates on its turn"}).waitFor();
  await next("Troll");
  await list.getByText("Troll is at 0 HP: it regenerates now or dies").waitFor();
  await press(/^It dies/);
  const wolf = (await row("Wolf")).id;
  await settled(board => board.current === wolf && board.next === wolf);
  assert.match((await row("Troll")).enemy.conditions, /Dead/);

  // Web on the map: the save as a creature starts its turn there, then the way out. The spell
  // areas and the caster are put into the room's answers, as a player and Owlbear would.
  await page.evaluate(() => ["remindRegen", "remindSaves", "remindFree", "remindEnded", "remindTurnRules", "remindRecharge", "remindLegendary", "remindHits", "remindOver", "remindDowned"].forEach(tick => dmSettings.set(tick, true)));
  const caster = "00000000-0000-4000-8000-000000000001";
  const area = (id, spell, inside, extra) => ({id, spell, shape: "cube", size: 20, lasts: "concentration", member_id: caster, inside, ...extra});
  let templates = [area("web", "Web", [wolf], {damage: "2d4", damage_type: "fire", save: {ability: "dexterity", dc: 30, on_success: "none"}})];
  await page.route(/\/state\b/, async route => {
    const response = await route.fetch();
    const state = await response.json();
    if (state.combat) {
      state.combat.templates = templates;
      state.members = [...(state.members || []), {member_id: caster, name: "Wren", online: true, inspection: {vitals: {concentration: "Web", conditions: []}}}];
    }
    await route.fulfill({response, json: state});
  });
  await add("5.1", "Bandit", 5);
  const zones = page.locator("#dm-zones");
  await zones.getByText(/Web \(/).first().waitFor();
  await next("Bandit");
  assert.equal(await zones.locator(".dm-zone-prompt").count(), 0, "nobody else is in the web");
  await next("Wolf");
  const caught = zones.locator(".dm-zone-prompt");
  await caught.getByText(/Wolf starts its turn in Web .*Dexterity save DC 30 · Restrained/).waitFor();
  assert.equal(await caught.getByRole("button", {name: /Roll and queue/}).count(), 0, "the 2d4 is for burning webs");
  await caught.getByRole("button", {name: "Roll it", exact: true}).click();
  await until(async () => /Restrained/.test((await row("Wolf")).enemy.conditions), "restrained");
  await caught.waitFor({state: "hidden"});
  // Next time around it is caught already, so only the way out comes up.
  await next("Bandit");
  await next("Wolf");
  await list.getByText("Wolf can use its action to break free: Strength check").waitFor();
  assert.equal(await caught.count(), 0);
  await press(/^Broke free/);
  await until(async () => !/Restrained/.test((await row("Wolf")).enemy.conditions), "broke free");
  // Grease and Wall of Fire count when the turn ends, not when it starts.
  templates = [area("grease", "Grease", [wolf], {lasts: "removed"}), area("fire", "Wall of Fire", [wolf], {damage: "5d8", damage_type: "fire"}), area("storm", "Call Lightning", [wolf], {damage: "3d10", damage_type: "lightning"})];
  await zones.getByText(/Call Lightning/).waitFor();
  await next("Bandit");
  await caught.getByText(/Wolf ended its turn in Grease/).waitFor();
  await caught.getByText(/Wolf ended its turn in Wall of Fire/).waitFor();
  assert.equal(await caught.count(), 2);
  if (process.env.REMINDER_SHOT) await page.screenshot({fullPage: true, path: process.env.REMINDER_SHOT});
  // R180: damage rolled at the table goes out as typed; Roll for me hides the box.
  const fire = caught.filter({hasText: "Wall of Fire"});
  let queued;
  await page.route(/\/initiative\b/, async route => {
    const {edit} = route.request().postDataJSON().command;
    if (edit.kind !== "queue_zone") return route.fallback();
    queued = edit;
    await route.fulfill({status: 400, body: "The test keeps this one."});
  });
  await fire.getByRole("button", {name: "Roll and queue 5d8", exact: true}).waitFor();
  await fire.getByLabel("5d8 fire damage you rolled for Wall of Fire").fill("23");
  await page.waitForTimeout(1200);
  await fire.getByRole("button", {name: "Queue", exact: true}).click();
  await until(() => queued, "queued");
  assert.equal(queued.amount, 23);
  await page.evaluate(() => dmSettings.set("assistDefault", true));
  await fire.locator("input").waitFor({state: "detached"});
  await fire.getByRole("button", {name: "Roll and queue 5d8", exact: true}).click();
  await until(() => queued.amount !== 23 || queued.amount >= 5, "rolled");
  await page.evaluate(() => dmSettings.set("assistDefault", false));
  await fire.locator("input").waitFor();
  await caught.getByRole("button", {name: "Failed: Prone"}).click();
  await until(async () => /Prone/.test((await row("Wolf")).enemy.conditions), "prone");
  await next("Wolf");
  assert.equal(await caught.count(), 0, "starting there asks nothing");
  assert.deepEqual(errors, []);
};

if (require.main === module) {
  reading();
  console.log("turn-reminders: ok");
}

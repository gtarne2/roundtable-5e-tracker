// R240: Listen to the table, on the practice fight's dashboard. The words are scripted here, so no
// recognizer is needed; tests/voice-engine.cjs covers that part.
//
//   cargo build --bins && node tests/voice.cjs
//
// VOICE_SHOTS=<folder> also saves screenshots, and AURORA_PARTY picks another built helper.
"use strict";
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
const data = fs.mkdtempSync(path.join(os.tmpdir(), "voice-"));
const shots = process.env.VOICE_SHOTS;
if (shots) fs.mkdirSync(shots, {recursive: true});
let service, browser;

async function until(what, test, seconds = 10) {
  for (let i = 0; i < seconds * 10; i++) {
    if (await test()) return;
    await delay(100);
  }
  throw new Error("Timed out: " + what);
}

async function main() {
  service = spawn(bin, ["player", "--practice-service"], {env: {...process.env, HOME: data, XDG_DATA_HOME: data, LOCALAPPDATA: data, AURORA_NO_BROWSER: "1"}, stdio: ["pipe", "pipe", "inherit"]});
  service.stdin.write("null\n");
  const [ready] = await once(createInterface({input: service.stdout}), "line");
  browser = await chromium.launch({...(process.platform === "darwin" ? {channel: "chrome"} : {}), args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"]});
  const context = await browser.newContext({viewport: {width: 1920, height: 1080}, deviceScaleFactor: shots ? 2 : 1});
  context.setDefaultTimeout(10_000);
  const errors = [];

  // The helper's listener, with words said from here. `heard` counts the audio it was sent.
  let step = "missing", heard = 0, words = [], people = [], keep, phrases;
  await context.route("**/voice/**", async route => {
    const request = route.request(), url = new URL(request.url()), action = url.pathname.split("/").at(-1);
    if (request.method() === "OPTIONS") return route.continue();
    const audio = request.postDataBuffer();
    if (action === "fetch") step = "off";
    if (action === "open") { step = "listening"; phrases = JSON.parse(audio); }
    if (action === "close") { step = "off"; words = []; heard = 0; }
    if (action === "learn") { assert.equal(audio.length, 8 * 32000); people = [url.searchParams.get("who")]; }
    if (action === "forget") people = [];
    let body = {step, people, ...(step === "missing" ? {bytes: 6e8} : {})};
    if (action === "audio") {
      heard += audio.length / 32000;
      keep = url.searchParams.get("keep");
      body = {step, clock: heard, heard, read_time: .3, kept: [], slow: false, words: words.filter(word => word[0] >= +url.searchParams.get("since"))};
    }
    return route.fulfill({json: body, headers: {"access-control-allow-origin": "null"}});
  });
  const say = text => { let at = Math.max(heard, words.at(-1)?.[1] || 0) + .05; for (const word of text.split(" ")) { words.push([at, at + .05, word]); at += .06; } };

  const dm = await context.newPage();
  dm.on("pageerror", error => errors.push(error.message));
  await dm.goto(pathToFileURL(JSON.parse(ready).sheet).href);
  // The page's real microphone, whose audio can be lost for a moment the way a busy computer loses it.
  await dm.evaluate(() => {
    const real = window.tableMicrophone;
    window.tableMicrophone = options => real({...options, hear: (...piece) => { if (!window.microphoneLost) options.hear(...piece); }});
  });
  // Each step's time and how long the page takes for ten frames, which tells a slow computer from a stuck page.
  const began = Date.now(), pace = () => dm.evaluate(() => new Promise(done => { const from = performance.now(); let left = 10; const next = () => left-- ? requestAnimationFrame(next) : done(Math.round(performance.now() - from)); next(); }));
  const shot = async name => {
    if (!shots) return;
    await dm.screenshot({path: path.join(shots, name + ".png")});
    console.log(((Date.now() - began) / 1000).toFixed(1) + " s: " + name + ", ten frames in " + await pace() + " ms");
  };
  const state = () => dm.evaluate(async () => (await fetch(document.body.dataset.partyUrl + "/state", {method: "POST"})).json());
  const log = async kind => (await state()).combat.log.filter(entry => entry.kind === kind);
  const card = text => dm.locator("#dm-heard li").filter({hasText: text});
  const press = (text, name) => card(text).getByRole("button", {name, exact: true}).click();
  const listen = dm.locator("#dm-voice-open");
  await dm.locator("#dm-practice p").getByText("You play the monsters").waitFor();

  // Off by default. Ticking it opens the set-up window, which offers the download.
  assert.equal(await listen.isVisible(), false);
  await dm.locator("#dm-settings-open").click();
  await dm.locator("[data-settings-page=screen]").click();
  await dm.locator("[data-dm-setting=listen]").check();
  await dm.locator("#dm-voice-setup-note").getByText("about 600 MB").waitFor();
  await shot("1-download");
  await dm.locator("#dm-voice-fetch").click();
  // Teaching a voice records eight seconds from the first words.
  await dm.locator("#dm-voice-people li").first().getByRole("button", {name: "Teach"}).click();
  await dm.locator("#dm-voice-teach-line").waitFor();
  await shot("2-teach");
  // That is eight seconds of audio, which a busy computer needs longer to hand over.
  await until("the voice is known", () => people[0] === "@DM", 30);
  await dm.locator("#dm-voice-people li").first().getByText("Voice known").waitFor();
  await dm.locator("#dm-voice-toggle").click();
  await listen.getByText("Listening", {exact: true}).waitFor({state: "attached"});
  await dm.locator("#dm-voice-close").click();
  await until("audio arrives", () => heard > 1);
  assert.equal(keep, "@DM", "only the DM speaks for a monster");
  assert.ok(phrases.includes("Brannoc") && phrases.includes("Scimitar"));

  // A monster's hit: the guess waits for a press, and Space presses it.
  say("I swing at Brannoc. Does a 19 hit? Yes. You take 11 slashing damage.");
  await card("11 slashing to Brannoc?").waitFor();
  assert.equal((await log("damage")).length, 0, "nothing is dealt by itself");
  await shot("3-guess");
  await delay(600);
  await dm.keyboard.press(" ");
  await until("the hit lands", async () => (await log("damage")).length === 1);
  await until("the guess goes", async () => !await card("Brannoc?").count());
  // A correction replaces it instead of adding to it.
  say("Wait, 12.");
  await card("Make that 12").waitFor();
  await delay(300);
  await press("Make that 12", "Change it");
  await until("the hit is corrected", async () => { const hits = await log("damage"); return hits.length === 1 && hits[0].amount === 12; });

  // An opportunity attack on the monster's turn is on the monster.
  const mover = await dm.evaluate(async () => { const {combat} = await (await fetch(document.body.dataset.partyUrl + "/state", {method: "POST"})).json(); return combat.rows.find(row => row.id === combat.current).name; });
  say("Then I move away. Rowan gets an opportunity attack. 18? Hits. 3 damage.");
  await card("3 to " + mover + "?").getByText("Rowan's opportunity attack").waitFor();
  await delay(300);
  await press("3 to " + mover + "?", "No");
  await delay(1000);
  // Lark's turn, with an unclear target and both voices kept.
  await dm.locator("[data-edit=next]").click();
  await until("both voices are kept", () => keep === "@DM/Lark");
  say("I attack the goblin warrior. 15? Hits. 7 damage.");
  await card("7 to who?").waitFor();
  await delay(300);
  await shot("4-who");
  await press("7 to who?", "Goblin Warrior 2");
  await until("the picked goblin is hit", async () => (await state()).combat.rows.find(row => row.name === "Goblin Warrior 2").enemy.hp === 3);

  // Abilities log themselves with their target. Undo takes one out, and it stays out.
  say("Then Lark casts fire bolts, or whatever it's called, at the Ogre.");
  await card("Lark: Fire Bolt on Ogre. Logged.").waitFor();
  await shot("5-logged");
  assert.deepEqual((await log("spell")).map(entry => [entry.spell, entry.to[0].name]), [["Fire Bolt", "Ogre"]]);
  await press("Lark: Fire Bolt", "Undo");
  await until("the note is gone", async () => !(await log("spell")).length);
  await delay(1500);
  assert.equal((await log("spell")).length, 0);
  // An unknown name is asked about.
  say("I'm going to use Thunder Leap on the Ogre.");
  await card("Log “Thunder Leap” on Ogre for Lark?").waitFor();
  await delay(300);
  await press("Thunder Leap", "Log it");
  await until("the new name is logged", async () => (await log("spell"))[0]?.spell === "Thunder Leap");

  // Lark's own sheet shows what was heard, and Space uses it there: the action, the slot and the
  // concentration go, and the DM's note becomes the cast. The map is linked for this sheet.
  await context.route("**/state", async route => {
    const response = await route.fetch(), body = await response.json();
    if (body.role === "guest" && body.combat) body.combat.map_linked = true;
    // For the dashboard Lark has a Protector, whose cannon on the map has Rowan in its range.
    const row = name => body.combat.rows.find(row => row.name === name), lark = body.members?.find(member => member.name === "Lark");
    if (body.role === "dm" && lark) {
      (body.combat.templates ||= []).push({id: "aura", spell: "Protector aura", shape: "emanation", size: 10, member_id: lark.member_id, inside: [row("Lark").id, row("Rowan").id]});
    }
    // R244: on the map the Ogre stands beside Lark and the goblins are far off.
    if (body.role === "dm" && body.combat) body.combat.places = body.combat.rows.map((one, i) => ({row: one.id, ...(one.name === "Lark" ? {x: 5.5, y: 5.5, size: 1} : one.name === "Ogre" ? {x: 7, y: 6, size: 2} : {x: 30.5 + i, y: 20.5, size: 1})}));
    return route.fulfill({response, json: body});
  });
  // A creature that is only described: the card shows who is meant, and from which words.
  say("I swing at the guy right in front of me. 16? Hits. 4 damage.");
  await card("4 to Ogre?").getByText("“the guy right in front of me” · Lark's turn").waitFor();
  await shot("4-described");
  // Halved out loud: the card says so, and the app doesn't halve it again.
  say("He's resistant, so half.");
  await card("2 to Ogre?").getByText("Halved").waitFor();
  await delay(300);
  await press("2 to Ogre?", "No");
  await until("the described hit is dismissed", async () => !await card("2 to Ogre?").count());
  const [sheet] = await Promise.all([context.waitForEvent("page"), dm.locator("#dm-practice-sheet").click()]);
  sheet.on("pageerror", error => errors.push("sheet: " + error.message));
  await sheet.waitForURL(/practice-sheet\.html$/);
  await sheet.bringToFront();
  const own = text => sheet.locator("#party-heard article").filter({hasText: text});
  await own("Heard: Thunder Leap on Ogre").getByText("Logged for the DM.").waitFor();
  await own("Thunder Leap").getByRole("button", {name: "OK", exact: true}).click();
  const sheetState = () => sheet.evaluate(() => { const state = previewEncounter.current(); return {focus: state.focus.active?.name, used: state.progress.used, spent: Boolean(actionEconomy.reason(state, "owner", "action"))}; });
  // Two spells from the rules this practice sheet lacks: a buff on someone else, and Web's cube.
  await sheet.evaluate(() => {
    const tools = name => [...document.querySelectorAll("article[data-pin]")].find(card => card.querySelector(".option-title")?.textContent.trim() === name).querySelector(".option-execute");
    tools("Fly").dataset.spellBuff = "speed=10";
    tools("Fireball").dataset.spellArea = "cube 20";
  });
  assert.equal(await sheet.evaluate(() => tableTalk.fit(["arcane", "recover"], "Arcane Recovery") > 0.75), true);
  say("I cast fly on Brannoc.");
  await own("Heard: Fly on Brannoc").getByText("Action · ").waitFor();
  if (shots) await sheet.screenshot({path: path.join(shots, "5-sheet.png")});
  await delay(600);
  await sheet.keyboard.press(" ");
  await until("Fly is cast", async () => (await sheetState()).focus === "Fly");
  const flown = await sheetState();
  assert.ok(flown.spent && Object.entries(flown.used).some(([key, used]) => /^Spell slot:3/.test(key) && used === 1), "the action and a level 3 slot are spent");
  await until("Brannoc has the effect", () => sheet.evaluate(() => effectControls.entries(previewEncounter.current()).some(effect => effectControls.active(effect) && effect.linkedFocus && effect.target !== "owner")));
  await until("the note became the cast", async () => { const spells = (await log("spell")).filter(entry => entry.spell === "Fly"); return spells.length === 1 && !spells[0].change && spells[0].to[0].name === "Brannoc"; });
  assert.equal(await own("Fly").count(), 0);
  // With the action gone it says so. With it back, an area goes on the creature that was named.
  say("And I cast fireball centered on the Ogre.");
  await own("Fireball on Ogre").getByText("Action already used.").waitFor();
  await sheet.evaluate(() => previewEncounter.transact(state => { delete state.progress.economyUsed.owner.action; return "an Action Surge"; }));
  await own("Fireball on Ogre").locator("[data-space]").waitFor();
  await delay(600);
  await sheet.keyboard.press(" ");
  const placed = await (async () => { let found; await until("the area is on the map", async () => found = (await state()).combat.templates?.find(area => area.spell === "Fireball")); return found; })();
  const where = (await state()).combat.rows.find(row => row.name === "Ogre");
  assert.deepEqual([placed.spell, placed.aim, placed.centred], ["Fireball", where.id, true]);
  assert.equal(await sheet.locator("dialog[open]:modal").count(), 0);
  // The cannon's bonus action. Its temporary HP is said out loud.
  await sheet.evaluate(() => previewEncounter.transact(state => {
    companionControls.conjure(state, {name: "Eldritch Cannon: Protector", kind: "", armor: "18", maxHp: 25, currentHp: 25, temporary: 0, speed: "", stats: "", attacks: "", abilities: "", command: "", duration: "", timerUnit: "seconds", remaining: 3600, initiative: null, turn: "owner", zeroHp: "vanish"}, null);
    return "a cannon";
  }));
  say("I'm gonna activate my protector. Every ally in range gets 8 temp HP.");
  await card("8 temp HP each?").getByText("In the cannon's range on the map").waitFor();
  assert.deepEqual(await card("8 temp HP each?").locator(".dm-heard-one").allTextContents(), ["Lark", "Rowan"]);
  await delay(300);
  await press("8 temp HP each?", "No");
  await own("Protector cannon").getByText("Bonus action").waitFor();
  await own("Protector cannon").getByRole("button", {name: "Use it", exact: true}).click();
  await until("the bonus action is spent", () => sheet.evaluate(() => Boolean(actionEconomy.reason(previewEncounter.current(), "owner", "bonus-action"))));
  await sheet.close();
  await context.unroute("**/state");
  await dm.bringToFront();

  // Damage the DM typed first makes its guess go away.
  // The microphone stops for a moment while the turn changes, and the first words still count.
  await dm.evaluate(() => { window.microphoneLost = true; });
  await delay(1500);
  await dm.locator("[data-edit=next]").click();
  await dm.locator("#dm-turns .current, #dm-turns [aria-current]").filter({hasText: "Brannoc"}).first().waitFor();
  await dm.evaluate(() => { window.microphoneLost = false; });
  await until("Brannoc's turn", () => keep === "@DM/Brannoc").catch(error => { throw new Error(error.message + " (" + JSON.stringify({step, heard, keep}) + ")"); });
  say("I hit the Ogre. 9 damage.");
  await card("9 to Ogre?").waitFor();
  const ogre = (await state()).combat.rows.find(row => row.name === "Ogre");
  await dm.locator(`#dm-turns [data-row="${ogre.id}"] button.dm-turn-hp`).click();
  await dm.locator("#dm-row-hp input").first().fill("9");
  await dm.keyboard.press("Enter");
  await until("the typed hit answers the guess", async () => !await card("9 to Ogre?").count());
  assert.equal((await state()).combat.rows.find(row => row.name === "Ogre").enemy.hp, ogre.enemy.hp - 9);
  // Addition, then healing for the one who is hurt. Space answers one question at a time.
  say("I attack the Ogre again. Hits. 3 plus 4 damage.");
  await card("7 to Ogre?").locator("[data-space]").waitFor();
  await delay(600);
  await dm.keyboard.press(" ");
  await until("the sum lands", async () => (await state()).combat.rows.find(row => row.name === "Ogre").enemy.hp === ogre.enemy.hp - 16);
  const hurt = (await state()).members.find(member => member.name === "Brannoc").inspection.vitals;
  say("Then I heal Brannoc for 5.");
  await card("5 healing to Brannoc?").waitFor();
  await shot("6-heal");
  await delay(600);
  await dm.keyboard.press(" ");
  await until("the healing lands", async () => (await state()).members.find(member => member.name === "Brannoc").inspection.vitals.current_hp === hurt.current_hp + 5);
  // Everyone in range, except the one the DM leaves out.
  say("Every ally in range gets 8 temp HP.");
  await card("8 temp HP each?").waitFor();
  const names = await card("8 temp HP each?").locator(".dm-heard-one").allTextContents();
  assert.ok(names.includes("Lark") && names.includes("Brannoc"));
  await press("8 temp HP each?", "Lark");
  await shot("7-temp");
  await delay(600);
  await dm.keyboard.press(" ");
  const temp = async name => (await state()).members.find(member => member.name === name).inspection.vitals.temporary_hp || 0;
  await until("the others get it", async () => await temp("Brannoc") === 8);
  assert.equal(await temp("Lark"), 0);
  assert.ok((await log("heal")).some(entry => entry.temp && entry.amount === 8));
  await dm.getByRole("button", {name: /temporary HP on/}).waitFor();
  // Conditions go on an enemy's card and a player's sheet, and come off again.
  const row = async name => (await state()).combat.rows.find(row => row.name === name);
  const answer = async (text, shotName) => { await card(text).locator("[data-space]").waitFor(); if (shotName) await shot(shotName); await delay(600); await dm.keyboard.press(" "); await card(text).waitFor({state: "detached"}); };
  say("I knock the Ogre prone.");
  await answer("Ogre is Prone?", "8-prone");
  await until("the ogre is prone", async () => (await row("Ogre")).enemy.conditions === "Prone");
  say("The ogre stands back up.");
  await answer("Ogre is no longer Prone?");
  await until("the ogre is up", async () => !(await row("Ogre")).enemy.conditions);
  say("And Lark is grappled.");
  await answer("Lark is Grappled?");
  await until("it is on its way to Lark's sheet", () => dm.evaluate(async () => {
    const room = await (await fetch(document.body.dataset.partyUrl + "/state", {method: "POST"})).json();
    return turnReminders.sentTo(room, room.members.find(member => member.name === "Lark").member_id).some(hold => hold.name === "Grappled");
  }));
  say("The goblin warrior is stunned.");
  await card("Who is Stunned?").waitFor();
  await delay(300);
  await press("Who is Stunned?", "Goblin Warrior 1");
  await until("the picked goblin is stunned", async () => (await row("Goblin Warrior 1")).enemy.conditions === "Stunned");
  await dm.waitForTimeout(500);
  assert.deepEqual(await dm.locator("#dm-heard .dm-heard-hit").allTextContents(), []);

  // The saves against an area fill in its card. What the DM picks by hand stays.
  await dm.locator("#dm-group-open").click();
  const group = dm.locator("#dm-group-form");
  await group.locator("#dm-group-enemies").click();
  await dm.evaluate(() => { document.getElementById("dm-group-details").open = true; });
  await group.locator("[name=label]").fill("Fireball");
  await group.locator("[name=amount]").fill("10");
  await group.locator("[name=ability]").selectOption("dexterity");
  await group.locator("[name=dc]").fill("15");
  await group.getByRole("button", {name: "Send"}).click();
  const outcome = name => dm.getByLabel("Outcome for " + name, {exact: true});
  await outcome("Ogre").waitFor();
  await outcome("Goblin Warrior 1").selectOption("succeeded");
  say("That's 10 fire damage. Goblin 1 fails, goblin 2 saves. The Ogre saves.");
  await until("the saves are filled in", async () => await outcome("Goblin Warrior 2").inputValue() === "succeeded" && await outcome("Ogre").inputValue() === "succeeded");
  await outcome("Goblin Warrior 2").selectOption("failed");
  say("Everyone else fails.");
  await until("the boss is filled in", async () => await outcome("Goblin Boss").inputValue() === "failed");
  assert.equal(await outcome("Goblin Warrior 2").inputValue(), "failed", "the DM's own pick stays");
  assert.equal(await outcome("Goblin Warrior 1").inputValue(), "succeeded", "so does one made before the words were heard");
  assert.equal(await card("10 fire").count(), 0, "the area's damage isn't offered twice");
  await shot("9-saves");

  // The end of the turn waits until the damage is dealt.
  const before = (await row("Ogre")).enemy.hp;
  say("Okay, I'm done.");
  await card("End Brannoc's turn?").waitFor();
  assert.equal(await card("End Brannoc's turn?").locator("[data-space]").count(), 0);
  await delay(600);
  await dm.keyboard.press(" ");
  await until("the area is dealt", async () => (await row("Ogre")).enemy.hp === before - 5);
  const turn = (await state()).combat.current;
  await answer("End Brannoc's turn?", "10-end");
  await until("the next turn begins", async () => (await state()).combat.current !== turn);
  // A name it keeps missing is taught with one line, which isn't taken for a hit.
  const setup = async () => { await dm.locator("#dm-settings-open").click(); await dm.locator("[data-settings-page=screen]").click(); await dm.locator("#dm-voice-setup-open").click(); };
  await setup();
  await dm.locator("#dm-voice-names").getByRole("button", {name: "Brannoc", exact: true}).click();
  await dm.locator("#dm-voice-teach-note").getByText("Say this out loud").waitFor();
  assert.match(await dm.locator("#dm-voice-teach-line").textContent(), /^I attack Brannoc now\./);
  await shot("11-name");
  await delay(400);
  say("I attack Brain Awk now. Does Brain Awk get hit? Bran Hawk takes 10 damage. Brain Awk is up next.");
  await dm.locator("#dm-voice-names").getByRole("button", {name: "Brannoc ✓", exact: true}).waitFor();
  await shot("12-names");
  await dm.locator("#dm-voice-close").click();
  await delay(700);
  assert.deepEqual(await dm.locator("#dm-heard .dm-heard-hit").allTextContents(), []);
  say("Now Brain. Awk is blinded.");
  await answer("Brannoc is Blinded?");
  // Something it got wrong is kept as words, and leaves only as a file the DM saves.
  await dm.locator("#dm-voice-missed").click();
  await dm.locator("#dm-voice-missed").getByText("Kept").waitFor();
  await setup();
  await dm.locator("#dm-voice-kept").getByText("1 missed moment kept").waitFor();
  await shot("13-kept");
  // On GitHub's Mac an automated Chrome locks up on any download, even a plain link's. There the
  // file is read as the page hands it over, and everything but Chrome's own saving is still checked.
  let saved;
  if (process.platform === "darwin") {
    await dm.evaluate(() => { HTMLAnchorElement.prototype.click = function () { window.handedOver = fetch(this.href).then(async file => [this.download, await file.text()]); }; });
    await dm.locator("#dm-voice-kept-save").click();
    const [name, text] = await dm.evaluate(() => window.handedOver);
    assert.match(name, /^roundtable-missed-.*\.json$/);
    saved = text;
  } else {
    const [file] = await Promise.all([dm.waitForEvent("download"), dm.locator("#dm-voice-kept-save").click()]);
    saved = fs.readFileSync(await file.path(), "utf8");
  }
  const [moment] = JSON.parse(saved).moments;
  assert.ok(moment.words.some(word => word[2] === "Brain.") && moment.taught.Brannoc.includes("brainawk") && moment.creatures.some(one => one.name === "Ogre" && one.enemy));
  await dm.locator("#dm-voice-kept-clear").click();
  await dm.locator("#dm-voice-kept").waitFor({state: "hidden"});
  await dm.getByRole("button", {name: "Forget how Brannoc sounds"}).click();
  await dm.locator("#dm-voice-names").getByRole("button", {name: "Brannoc", exact: true}).waitFor();
  await dm.locator("#dm-voice-close").click();
  await listen.click();
  await listen.getByText("Listen", {exact: true}).waitFor();
  assert.equal(step, "off", "pressing it again stops the recognizer");

  // Safari: the microphone lives in a small window from the helper, and closing it stops listening.
  await dm.evaluate(() => Object.defineProperty(navigator, "userAgent", {value: "Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15"}));
  heard = 0;
  const [small] = await Promise.all([context.waitForEvent("page"), listen.click()]);
  small.on("pageerror", error => errors.push("microphone: " + error.message));
  await small.getByText("Roundtable is using the microphone").waitFor();
  await until("audio arrives from the window", () => heard > 1);
  if (shots) await small.screenshot({path: path.join(shots, "8-window.png")});
  await small.close();
  await listen.getByText("Listen", {exact: true}).waitFor();
  assert.deepEqual(errors, []);
  await context.unrouteAll({behavior: "ignoreErrors"});
  console.log("voice: ok");
}

main().catch(async error => {
  console.error(error);
  if (shots) await browser?.contexts()[0]?.pages()[0]?.screenshot({path: path.join(shots, "failed.png")}).catch(() => console.error("The page no longer answers."));
  process.exitCode = 1;
}).finally(async () => {
  await browser?.close();
  service?.kill();
  fs.rmSync(data, {recursive: true, force: true, maxRetries: 5});
});

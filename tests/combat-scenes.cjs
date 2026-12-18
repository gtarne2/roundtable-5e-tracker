"use strict";

// Exercise the launcher dashboard and its ordinary poller without a Windows helper.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {chromium} = require("playwright");
const buildScenes = require("../tools/build-combat-scenes.cjs");
const read = file => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
const js = ["launcher/dm-dashboard", "launcher/dm-initiative", "launcher/dm-monsters",
  "launcher/dm-monster-assist", "launcher/dm-monster-actions", "launcher/dm-table",
  "src/combat/rules-search", "launcher/dm-rules", "src/combat/party"].map(file => read(file + ".js")).join("\n");
// A second frame with no Wishing Pool markup, art or combat code. It runs
// through the production registry, message port and DM/player adapters.
const probe = {id:"scene-test", name:"Test scene", html:`<!doctype html>
<output></output>
<script>${buildScenes.sceneClientScripts().join("\n")}
const cues = [];
let preferences, reply, raw;
window.addEventListener("message", event => {
  if (event.source !== parent || event.data?.type !== "connect") return;
  const port = event.ports[0];
  port.addEventListener("message", ({data}) => {
    if (data.type === "view") raw = (action, id, amount) =>
      port.postMessage({type:"request", serial:data.serial, action, id, amount});
  });
});
const scene = connectCombatScene({
  onConnect(value) { preferences = value; },
  onView(view) { document.querySelector("output").textContent = view.role + " · " + view.revision; },
  onPause(paused) { document.body.toggleAttribute("data-paused", paused); },
  onReply(error) { reply = error ?? "OK"; document.body.dataset.reply = reply; },
  onCue(cue) { cues.push(cue); }
});
</script>`};
const bundle = buildScenes([probe]);
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>
${read("launcher/dm-dashboard.css")}${read("src/combat/rules-search.css")}</style>${bundle}</head>
<body data-party-lobby="true" data-party-url="https://roundtable.test/api">${read("launcher/dm-dashboard.html")}
<script>${js}</script></body></html>`;
const sceneHtml = Buffer.from(bundle.match(/"html":"([^"]+)"/)[1], "base64").toString();
assert.doesNotMatch(sceneHtml, /function sample\(\)|Ysolde Vane|undoStack|srd-5.1-monsters|data-action="table"/);
assert.match(sceneHtml, /SIL OPEN FONT LICENSE/i);
assert.match(sceneHtml, /Permission is hereby granted/);

const board = {id:"fight-A", revision:0, rows:[], save_details:[], running:false, log:[], round:0};
const state = {role:"dm", room_id:"private-lease", self_id:"dm", dm_id:"dm", state:"Connected",
  open:false, members:[], offers:[], combat:board};
const enemy = (id, hp) => ({id, name:"Ogre", score:14, enemy:{name:"Ogre", hp, max_hp:35, ac:13,
  conditions:"", notes:"secret-notes", revealed:false}});
const player = {id:"owner:one", name:"Aster", score:19, damage_recipient:"guest"};
const member = {name:"Aster", member_id:"guest", online:true, inspection:{
  vitals:{current_hp:23, max_hp:32, effective_ac:17, conditions:["Blessed"]}}};
const writes = [];
let reject = false;

async function run() {
  const archway = process.argv.includes("--archway");
  const webgl = archway || process.argv.includes("--webgl");
  const scratch = path.resolve(__dirname, "../target/tmp/scenes-work");
  if (webgl) fs.mkdirSync(scratch, {recursive:true});
  const browser = await chromium.launch({
    executablePath:process.env.AURORA_TEST_CHROME || undefined,
    args:webgl ? ["--enable-unsafe-swiftshader"] : ["--disable-webgl"]
  });
  // Software WebGL draws the archway slowly; a smaller window keeps the rehearsal practical.
  const page = await browser.newPage({viewport:archway ? {width:1120, height:630} : {width:1440, height:810}, reducedMotion:"reduce"});
  page.setDefaultTimeout(webgl ? 90000 : 7000);
  const errors = [];
  page.on("pageerror", error => { errors.push(error.message); console.error(error.stack?.slice(0,650)); });
  page.on("console", msg => { if (msg.type() === "error" && !msg.text().includes("409 (Conflict)")) errors.push(msg.text().slice(0,300)); });
  await page.addInitScript(() => {
    window.addEventListener("message", event => {
      if (event.source !== parent || event.data?.type !== "connect") return;
      const port = event.ports[0];
      port.addEventListener("message", ({data}) => {
        if (data.type !== "view") return;
        window.sendStaleTurn = () => port.postMessage({
          type:"request", action:"next", serial:data.serial-1, id:data.view.acting
        });
      });
    });
  });
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== "https://roundtable.test") {
      errors.push("External request " + url.origin);
      return route.abort();
    }
    if (url.pathname === "/") return route.fulfill({contentType:"text/html", body:html});
    if (url.pathname === "/api/state") return route.fulfill({json:state});
    if (url.pathname === "/api/initiative") {
      const {command} = route.request().postDataJSON();
      const edit = command.edit;
      writes.push(command);
      if (reject || command.expected_revision !== board.revision)
        return route.fulfill({status:409, body:"Revision changed"});
      const row = board.rows.find(row => row.id === edit.id);
      if (edit.kind === "enemy") row.enemy = edit.enemy;
      else if (edit.kind === "reveal") row.enemy.revealed = edit.revealed;
      else if (edit.kind === "next") {
        board.current = board.next;
        board.next = player.id;
        board.round++;
      } else errors.push(edit.kind);
      board.revision++;
    }
    await route.fulfill({json:[]});
  });
  const scene = page.frameLocator("#combat-scene iframe");
  const action = name => scene.locator('[data-action="' + name + '"]');
  const wait = (selector, text) => scene.locator(selector).filter({hasText:text}).first().waitFor();
  function fill() {
    state.members = [member];
    Object.assign(board, {rows:[player, enemy("001", 0), enemy("1", 35),
      {id:"lair", name:"Hollow", score:10, lair:{owner:"001", actions:[]}}],
      revision:1, running:true, current:player.id, next:"1", round:3});
  }
  try {
    if (webgl) fill();
    await page.goto("https://roundtable.test/");
    assert.equal(await page.locator("#combat-scene iframe").count(), 0);
    if (archway) return await archwayDm({page, scene, board, state, writes, errors, scratch, player});
    await page.locator("#dm-settings-open").click();
    await page.locator("#scene-settings select").selectOption("wishing-pool");
    await page.locator("#scene-settings button").click();
    if (!webgl) {
      await wait("#actor", "Awaiting start");
      fill();
    }
    await wait("#actor", "Aster");
    await wait(".up-next", "Ogre 2");
    assert.equal(await scene.locator(".float").count(), 4);
    assert.equal(await page.locator(".party-feedback").innerText(), "");
    await wait("#round", "03");
    assert.equal(await page.locator("#dm-round").textContent(), "Round 3");
    if (webgl) {
      await scene.locator("#shrine").waitFor();
      await scene.locator(".float").nth(2).click();
      await wait("#target", "Ogre · 2");
      await page.screenshot({path:path.join(scratch, "scene.png")});
      await scene.locator("#target button").click();
      await wait("#sheet", "Hidden from players");
      await page.screenshot({path:path.join(scratch, "inspector.png")});
      await action("options").click();
      await scene.locator("#graphics summary").click();
      await scene.locator("#weather").selectOption("rain");
      await page.waitForFunction(() => JSON.parse(localStorage.getItem("roundtable-scene-dm-wishing-pool"))?.weather === "rain");
      assert.deepEqual(errors, []);
      console.log("WebGL stage and live dashboard rendered.");
      return;
    }
    assert.equal(await scene.locator("#shrine").count(), 0);
    const projected = await scene.locator("body").evaluate(() => JSON.stringify(view));
    assert.doesNotMatch(projected, /private-lease|secret-notes|member_id|damage_recipient|template/);
    await scene.locator("#actor button").click();
    await wait("#sheet", "Blessed");
    delete member.inspection;
    await wait("#sheet", "No shared vitals");
    assert.doesNotMatch(await scene.locator("main").innerText(), /Blessed|23 \/ 32|AC 17/);
    await action("close").click();
    // A name and its lantern share a hit region. The hint follows the
    // current action, including the second tap after selecting a target.
    const ogreLantern = scene.locator(".float").nth(2);
    await scene.locator(".float.active").hover();
    await wait("#tip","Acting · Inspect");
    await ogreLantern.hover();
    await wait("#tip","Set target");
    await ogreLantern.locator(".caption").click();
    await wait("#target", "Ogre · 2");
    await ogreLantern.hover();
    await wait("#tip","Target · Inspect");
    await ogreLantern.click();
    await wait("#sheet","Hidden from players");
    await action("close").click();
    await action("order").click();
    await wait("#sheet h1","Turn order");
    await scene.locator(".entry").nth(1).click();
    await wait("#sheet", "Skipped");
    await wait("#target", "Ogre · 2");
    await action("back").click();
    await scene.locator(".entry").nth(2).click();
    await scene.locator("#amount").fill("7");
    await scene.locator('[data-edit="damage"]').click();
    await wait("#sheet", "28 / 35");
    assert.equal(writes[0].edit.id, "1");
    assert.equal(writes[0].edit.source, player.id);
    assert.equal(writes[0].edit.enemy.notes, "secret-notes");
    await action("reveal").click();
    await wait("#sheet","Revealed");
    reject = true;
    await scene.locator("#amount").fill("4");
    await scene.locator('[data-edit="heal"]').click();
    await wait("#notice","declined");
    await wait("#sheet", "28 / 35");
    assert.equal(await scene.locator("#amount").inputValue(), "4");
    reject = false;
    await scene.locator('[data-edit="heal"]').click();
    await wait("#sheet","32 / 35");
    await action("close").click();
    const committed = writes.length;
    await scene.locator("body").evaluate(() => window.sendStaleTurn());
    await wait("#notice", "order changed");
    assert.equal(writes.length, committed);
    await action("end").evaluate(button => { button.click(); button.click(); });
    await wait("#actor","Ogre · 2");
    await wait("#round","04");
    assert.equal(writes.filter(c => c.edit.kind === "next").length, 1);
    assert.equal(await page.locator("#dm-round").textContent(), "Round 4");
    const ogre = board.rows[2];
    ogre.actions = {action:true,bonus:true,reaction:true,history:[],rules:[
      {id:"test",name:"Thunder",text:"Test action",strikes:["test"],policy:{cost:"action",uses:null},counter:{remaining:null}}
    ]};
    board.log = [{round:4,kind:"heal",amount:4,to:{name:"Ogre"},what:"A private entry"}];
    board.revision++;
    await wait('[data-action="inspect-actor"]',"Actions");
    await scene.locator(".float").first().click();
    await wait("#target","Aster");
    await action("inspect-actor").click();
    const dmFolio = page.locator("#scene-folio");
    await dmFolio.locator("#dm-preview-action").waitFor();
    assert.equal(await dmFolio.locator("h2").textContent(),"Ogre · 2");
    assert.match(await dmFolio.locator(".folio-state").innerText(),/Target · Aster/);
    await dmFolio.locator("#dm-preview-action").click();
    const aim = page.locator('#dm-action-dialog select[aria-label="Target"]').first();
    assert.equal(await aim.inputValue(),player.id);
    await page.locator("#dm-action-cancel").click();
    assert.equal(writes.length,committed + 1);
    await page.setViewportSize({width:390,height:844});
    assert.ok(await dmFolio.locator(".folio-body").evaluate(node=>node.scrollWidth<=node.clientWidth+1),"DM actions fit a phone");
    await page.setViewportSize({width:1440,height:810});
    await page.locator("#scene-folio > header button").click();
    assert.equal(await page.locator("#dm-initiative #dm-monster-actions").count(),1);
    await scene.locator("#actor button").click();
    await action("target").click();
    await action("card").click();
    await page.locator("#combat-scene").waitFor({state:"hidden"});
    assert.equal(await page.locator("#dm-order").inputValue(), "1");
    assert.equal(await page.locator("iframe").count(), 1);
    await scene.locator("body[data-paused]").waitFor({state:"attached"});
    const before = writes.length;
    board.rows.push(...Array.from({length:24}, (_, i) => enemy("extra" + i, 20)));
    board.revision++;
    await page.locator("#scene-open").click();
    await scene.locator("body:not([data-paused])").waitFor();
    await wait("#range", "/ 28");
    await wait("#target", "Ogre · 2");
    await action("order").click();
    assert.equal(await scene.locator(".entry").count(), 28);
    const find = scene.locator("#find-order");
    await find.fill("ogre 21");
    assert.equal(await scene.locator(".entry:visible").count(), 1);
    await find.press("Enter");
    await wait("#sheet","Ogre · 21");
    await action("back").click();
    assert.equal(await find.inputValue(),"ogre 21");
    await find.fill("zzmissing");
    await wait("#empty-order","No matches");
    await find.press("Escape");
    assert.equal(await find.inputValue(),"");
    await action("history").click();
    await page.locator("#scene-folio[open]").filter({hasText:"A private entry"}).waitFor();
    assert.doesNotMatch(await scene.locator("body").evaluate(()=>JSON.stringify(view)),/private entry/);
    await page.locator("#scene-folio > header button").click();
    await action("close").click();
    await action("options").click();
    await scene.locator("#mixer summary").click();
    await scene.locator("#mix-ambience").fill("39");
    await action("wallpaper").click();
    await page.locator("#combat-scene[data-wallpaper]").waitFor();
    await page.keyboard.press("w");
    await page.locator("#combat-scene:not([data-wallpaper])").waitFor();
    await page.locator(".scene-exit").click();
    await page.locator("#scene-open").click();
    await wait("#actor","Ogre · 2");
    assert.equal(await scene.locator("#mix-ambience").inputValue(), "39");
    await page.locator(".scene-exit").click();
    await switchScene(page, "#dm-settings-open", probe.id);
    await scene.locator("output").filter({hasText:"dm"}).waitFor();
    const testOutput = scene.locator("output");
    assert.deepEqual(await testOutput.evaluate(() => [scene.target, cues.length, preferences]), ["1", 0, null]);
    await testOutput.evaluate(() => {
      scene.savePreferences({volume:"54"});
      if (!scene.request("actions", scene.view.acting)) throw new Error("The second scene could not open monster actions.");
    });
    await dmFolio.locator("#dm-preview-action").waitFor();
    await page.locator("#scene-folio > header button").click();
    const expectedRevision = board.revision + 1;
    assert.equal(await testOutput.evaluate(() => scene.request("damage", "1", 5)), true);
    await expectProbeRevision(scene, "dm", expectedRevision);
    await scene.locator('body[data-reply="OK"]').waitFor();
    assert.equal(board.rows[2].enemy.hp, 27);
    assert.deepEqual(await testOutput.evaluate(() => cues), [{kind:"damage",id:"1"}]);
    await page.locator(".scene-exit").click();
    await scene.locator("body[data-paused]").waitFor({state:"attached"});
    board.rows[2].enemy.hp = 23;
    board.revision++;
    await expectProbeRevision(scene, "dm", board.revision, "attached");
    await page.locator("#scene-open").click();
    await scene.locator("body:not([data-paused])").waitFor();
    assert.equal(await testOutput.evaluate(() => cues.length),1);
    await page.locator(".scene-exit").click();
    await switchScene(page, "#dm-settings-open", "wishing-pool");
    await wait("#target","Ogre · 2");
    assert.equal(await scene.locator("#mix-ambience").inputValue(), "39");
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("roundtable-scene-dm-scene-test")).volume), "54");
    state.ended = true;
    await page.locator("#combat-scene").waitFor({state:"hidden"});
    assert.equal(await page.locator("iframe").count(),0);
    assert.equal(writes.length, before + 1);
    assert.deepEqual(errors, []);
    console.log("DM scene passed. Live updates, consent, HP, reveal, rejection, next, 28 rows, second renderer and shutdown.");
  } catch (error) {
    console.error(await page.locator(".party-feedback,.party-status,#dm-initiative-status").allTextContents());
    throw error;
  } finally {
    await browser.close();
  }
}
// Potion Archway needs WebGL. Every request in these runs is routed, so a
// CDN font or library fetch fails the run: the scene must load offline.
const step = label => { if (process.env.ARCHWAY_TRACE) console.log(new Date().toISOString().slice(11, 19), label); };
async function until(frame, test, label) {
  step(label);
  const limit = Date.now() + 120000;
  while (!(await frame.locator("body").evaluate(test))) {
    if (Date.now() > limit) throw new Error("Timed out: " + label);
    await new Promise(resolve => setTimeout(resolve, 300));
  }
}
const archwayApi = (frame, call) => frame.locator("body").evaluate(new Function("return window.__archway." + call));
async function archwayReady(frame) {
  await frame.locator("#rtHud").waitFor({state:"attached"});
  await until(frame, () => Boolean(window.__archway && !document.getElementById("load")), "archway ready");
}
async function archwayDm({page, scene, board, state, writes, errors, scratch, player}) {
  const text = (selector, value) => scene.locator(selector).filter({hasText:value}).first().waitFor();
  Object.assign(board, {rows:[player, {id:"001", name:"Ogre", score:14, enemy:{name:"Ogre", hp:0, max_hp:35, ac:13, conditions:"", notes:"secret-notes", revealed:false}},
    {id:"1", name:"Ogre", score:14, enemy:{name:"Ogre", hp:35, max_hp:35, ac:13, conditions:"Prone", notes:"secret-notes", revealed:false},
      actions:{action:true, bonus:true, reaction:true, history:[], rules:[{id:"test", name:"Thunder", text:"Test action", strikes:["test"],
        policy:{cost:"action", uses:null}, counter:{remaining:null}}]}},
    {id:"lair", name:"Hollow", score:10, lair:{owner:"001", actions:[]}}], revision:1, running:true, current:player.id, next:"1", round:3});
  state.members = [{name:"Aster", member_id:"guest", online:true, inspection:{vitals:{current_hp:23, max_hp:32, effective_ac:17, conditions:["Blessed"]}}}];
  await page.evaluate(() => localStorage.setItem("roundtable-scene-dm-potion-archway", JSON.stringify({quality:"smooth"})));
  await switchScene(page, "#dm-settings-open", "potion-archway");
  await archwayReady(scene);
  // A live roster keyed by row ID, with the host's duplicate numbering.
  assert.deepEqual(await archwayApi(scene, "shelf()"), [player.id, "001", "1", "lair"]);
  await text("#rtActing", "Aster");
  assert.equal(await page.locator("#dm-round").textContent(), "Round 3");
  // The DM sees shared vitals as potion fill.
  assert.equal((await archwayApi(scene, 'fill("' + player.id + '")')).known, true);
  step("target");
  // Target with a bottle tap; Acting and Target stay separate.
  await archwayApi(scene, 'tap("1")');
  await text("#rtTarget", "Ogre · 2");
  assert.equal(await archwayApi(scene, "target()"), "1");
  assert.equal(await archwayApi(scene, "acting()"), player.id);
  await page.screenshot({path:path.join(scratch, "archway-dm.png")});
  step("actions");
  // The parchment opens the shared monster Actions panel for the targeted monster.
  await archwayApi(scene, "paper()");
  const folio = page.locator("#scene-folio");
  await folio.locator("#dm-preview-action").waitFor();
  assert.equal(await folio.locator("h2").textContent(), "Ogre · 2");
  await page.locator("#scene-folio > header button").click();
  step("journal");
  // The journal opens Turn order; inspecting a monster offers the DM's HP and reveal controls.
  await archwayApi(scene, "journal()");
  await text("#rtPanel h2", "Turn order");
  await scene.locator('.rt-entry[data-id="1"]').click();
  await text("#rtPanel", "Hidden from players");
  await scene.locator("#rtAmount").fill("7");
  await scene.locator('[data-edit="damage"]').click();
  await text("#rtPanel", "28 / 35");
  assert.equal(writes.at(-1).edit.enemy.hp, 28);
  await scene.locator('[data-rt="reveal"]').click();
  await text("#rtPanel", "Revealed");
  await scene.locator('[data-rt="back"]').click();
  await scene.locator('[data-rt="history"]').click();
  await page.locator("#scene-folio[open]").waitFor();
  await page.locator("#scene-folio > header button").click();
  await scene.locator('[data-rt="close"]').click();
  step("bell");
  // The bell asks the room for the next turn, once.
  await scene.locator("body").evaluate(() => { window.__archway.bell(); window.__archway.bell(); });
  await text("#rtActing", "Ogre · 2");
  await text("#round", "4");
  assert.equal(writes.filter(c => c.edit.kind === "next").length, 1);
  assert.equal(await archwayApi(scene, "acting()"), "1");
  step("switch");
  // Switching renderers keeps the encounter and the viewer's target.
  await page.locator(".scene-exit").click();
  await switchScene(page, "#dm-settings-open", "wishing-pool");
  await scene.locator("#actor").filter({hasText:"Ogre · 2"}).waitFor();
  await scene.locator("#round").filter({hasText:"04"}).waitFor();
  await page.locator(".scene-exit").click();
  assert.equal(await page.locator("#dm-round").textContent(), "Round 4");
  await switchScene(page, "#dm-settings-open", "potion-archway");
  await archwayReady(scene);
  await text("#rtActing", "Ogre · 2");
  assert.deepEqual(await archwayApi(scene, "shelf()"), [player.id, "001", "1", "lair"]);
  step("28");
  // A 28-entry roster with duplicate names still fills the sill and the turn order.
  board.rows.push(...Array.from({length:24}, (_, i) => ({id:"extra" + i, name:"Ogre", score:2,
    enemy:{name:"Ogre", hp:20, max_hp:35, ac:13, conditions:"", notes:"", revealed:false}})));
  board.revision++;
  await until(scene, () => window.__archway.shelf().length === 28, "28 bottles");
  await archwayApi(scene, "journal()");
  assert.equal(await scene.locator(".rt-entry").count(), 28);
  assert.equal(new Set(await scene.locator(".rt-entry .rt-name").allTextContents()).size, 28);
  await page.screenshot({path:path.join(scratch, "archway-28.png")});
  await page.locator(".scene-exit").click();
  state.ended = true;
  await page.locator("#combat-scene").waitFor({state:"hidden"});
  assert.deepEqual(errors, []);
  console.log("Potion Archway DM scene passed offline. Roster, target, Actions, HP, reveal, history, bell, 28 rows and scene switching.");
}
async function archwayPlayer(page, errors) {
  const frame = page.frameLocator("#combat-scene iframe");
  const text = (selector, value) => frame.locator(selector).filter({hasText:value}).first().waitFor();
  await page.evaluate(() => localStorage.setItem("roundtable-scene-player-potion-archway", JSON.stringify({quality:"smooth"})));
  await switchScene(page, "#settings", "potion-archway");
  await archwayReady(frame);
  assert.deepEqual(await archwayApi(frame, "shelf()"), ["owner", "foe", "moth", "guest"]);
  // Fill only where the player may see HP: their own potion and companion.
  assert.equal((await archwayApi(frame, 'fill("owner")')).known, true);
  assert.equal((await archwayApi(frame, 'fill("moth")')).known, true);
  assert.equal((await archwayApi(frame, 'fill("guest")')).known, false);
  assert.equal((await archwayApi(frame, 'fill("foe")')).known, false);
  // A masked DM turn cannot be targeted.
  await archwayApi(frame, 'tap("foe")');
  assert.equal(await archwayApi(frame, "target()"), null);
  await archwayApi(frame, 'tap("guest")');
  await text("#rtTarget", "Brannoc");
  await page.screenshot({path:path.resolve(__dirname, "../target/tmp/scenes-work/archway-player.png")});
  await archwayApi(frame, "paper()");
  const folio = page.locator("#scene-folio");
  await folio.locator("input[type=search]").waitFor();
  await folio.locator("header button").click();
  const projection = await frame.locator("body").evaluate(() => JSON.stringify(window.__archway.shelf()));
  assert.doesNotMatch(projection, /Private Ogre|private-member/);
  await archwayApi(frame, "bell()");
  await page.waitForFunction(() => writes === 1);
  await text("#rtActing", "DM turn");
  assert.equal(await frame.locator("#rtNext").isDisabled(), true);
  await page.evaluate(() => {order.joined = false; adapter.sync();});
  await page.locator("#combat-scene").waitFor({state:"hidden"});
  assert.deepEqual(errors, []);
  console.log("Potion Archway player scene passed offline. Own fill only, masked turn, target, Actions and End turn.");
}
async function switchScene(page, settings, id) {
  await page.locator(settings).click();
  await page.locator("#scene-settings select").selectOption(id);
  await page.locator("#scene-settings button").click();
}

async function expectProbeRevision(frame, role, revision, state = "visible") {
  await frame.getByText(role + " · " + revision, {exact:true}).waitFor({state});
}

async function runPlayer() {
  const browser = await chromium.launch({
    executablePath:process.env.AURORA_TEST_CHROME || undefined, args:/--webgl|--archway/.test(process.argv.join(" ")) ? ["--enable-unsafe-swiftshader"] : ["--disable-webgl"]
  });
  try {
    const page = await browser.newPage({viewport:{width:1280,height:720}, reducedMotion:"reduce"});
    page.setDefaultTimeout(/--webgl|--archway/.test(process.argv.join(" ")) ? 90000 : 12000);
    fs.mkdirSync(path.resolve(__dirname, "../target/tmp/scenes-work"), {recursive:true});
    const errors = [];
    page.on("pageerror", error => { errors.push(error.message); console.error(error.stack?.slice(0,700)); });
    const spells = [
      ["Mending Light","data-healing-cast"],
      ["Starfall",'data-spell-save="dexterity half" data-save-dc="14" data-base-damage="2d6" data-spell-area="cone 15"'],
      ["Shield",'data-incoming-events="attack" data-spell-effect="shield"'],["Water Walk",""],["Misty Step",""]
    ];
    const fixture = `<!doctype html><head><meta charset="utf-8"><style>${read("src/combat/sheet.css")}</style>${bundle}</head><body data-profile="scene-test">
      <button id="settings" data-dialog="sheet-settings" onclick="document.querySelector('dialog').showModal()">Settings</button>
      ${read("src/combat/settings.html")}
      ${read("src/combat/turns.html")}
      <div id="inbox"></div><div id="encounter-status"></div><input type="checkbox" id="guidance-without-concentration">
      <p id="effect-concentration"><span id="effect-concentration-name"></span><span id="effect-concentration-duration"></span></p>
      <button id="effect-end-concentration"></button>
      <div id="combat"><h2 id="options-heading"></h2><div id="economy-chips"></div></div>
      <div id="action-groups">${spells.map(([name,attrs]) => `<article class="option-row" data-pin="${name}">
        <span class="option-title">${name}</span><span class="spell-level">Level 1</span>
        <div class="option-execute" data-turn-cost="${name === "Shield" ? "reaction" : "action"}" ${attrs}><button data-cast-spell data-cast-level="1" aria-label="Cast ${name}">Cast</button></div>
        <div class="option-body"><p data-kind="Spell">Spell</p><div class="description">A private spell description.</div></div>
        </article>`).join("")}</div>
      <dialog id="roll-dialog"><section data-roll-section="saves">
        <details data-roll-name="Wisdom"><summary><span>Wisdom</span><strong>+4 +1d4</strong></summary></details>
      </section></dialog>
      ${read("src/combat/concentration.html")}
      ${read("src/combat/combat-tools.html")}
      <script>
      ${read("src/combat/encounter.js")}
      ${read("src/combat/party-actions.js")}
      ${read("src/combat/action-economy.js")}
      const order = {id:"fight",revision:2,joined:true,running:true,round:2,current:"owner",next:"foe",
        rows:[{id:"owner",key:"owner",name:"Aster",score:17},
          {id:"foe",key:"party:foe",name:"DM turn",score:null,enemy:{hp:59,name:"Private Ogre"}},
          {id:"moth",key:"companion:7",name:"Opal moth",score:6},
          {id:"guest",key:"party:guest",name:"Brannoc",score:2,member_id:"private-member",hp:51}]};
      const snapshot = previewEncounter.current();
      snapshot.progress = {...previewEncounter.emptyProgress(),used:{"Spell slot:1":1},current:"owner",partyClock:{separate:[7]}};
      snapshot.companions = {sequence:7,seen:[],cards:[{id:7,currentHp:3,maxHp:3,notes:"private-notes"}]};
      localStorage.setItem("aurora-combat-encounter-v1:scene-test", JSON.stringify(snapshot));
      const encounterTracker = {ownerName:"Aster",hp:state=>({current:state.progress.hp?.current ?? 21,max:26}),
        damageOwner:(state,amount)=>state.progress.hp={current:21-amount,changed:true},resources:()=>[{key:"Spell slot:1",name:"Level 1 slots",capacity:4}],
        spendResource:(state,key)=>++state.progress.used[key]<=4};
      const deathSaves = {damaged:()=>""};
      const layoutPreferences = {pinnedResources:()=>["Spell slot:1"]};
      const sheetSettings = {get:key=>key==="trackActions"};
      const partyInitiative = {templates:{available:()=>true,targets:()=>order.rows.filter(row=>row.score!=null),logCast:async()=>{},logHp:()=>{}}};
      const playbook = {isPrepared:()=>true}, companionControls={available:()=>true};
      const effectControls = {entries:()=>[],recordShield:state=>state.progress.shield=true};
      ${read("src/combat/concentration.js")}
      ${read("src/combat/party-windows.js")}
      const replies = [];
      const questions = {room_id:"test",self_id:"me",questions:[]};
      const windows = setupPartyWindows(document.querySelector("#inbox"),async (kind,data)=>{
        if (kind === "clock") return [];
        replies.push(data.command);
      },()=>windows.sync(questions),previewEncounter.restoreEpoch());
      partyActions.setRoom({room_id:"test",self_id:"me",members:[{member_id:"private-member",name:"Brannoc"}]});
      actionEconomy.render();
      roundtableScenes.registerOptions((card,state) => {
        card.querySelector("button").disabled=Boolean(actionEconomy.reason(state,"owner",card.querySelector(".option-execute").dataset.turnCost));
      });
      const turnReady = id => id === order.current && ["owner","moth"].includes(id);
      let writes = 0, opened = 0;
      document.addEventListener("roundtable-combat", () => opened++);
      const adapter = window.connectPlayerScene({board:()=>order, turnReady, aligned:()=>!order.stale, busy:()=>false,
        async endTurnFor(id) {
          if(!turnReady(id))return false;
          writes++;
          order.current=order.next;
          order.revision++;
          adapter.sync();
          return true;
        }});
      adapter.sync();
      </script></body>`;
    await page.route("https://roundtable.test/", route => route.fulfill({contentType:"text/html",body:fixture}));
    await page.goto("https://roundtable.test/");
    if (process.argv.includes("--archway")) return await archwayPlayer(page, errors);
    const pool = page.frameLocator("#combat-scene iframe");
    const action = name => pool.locator('[data-action="' + name + '"]');
    await page.locator("#settings").click();
    await page.locator("#scene-settings select").selectOption("wishing-pool");
    await page.locator("#scene-settings button").click();
    await pool.locator(".float").nth(3).click();
    await pool.locator("#target").filter({hasText:"Brannoc"}).waitFor();
    await action("inspect-actor").click();
    const folio = page.locator("#scene-folio");
    const close = folio.locator("header button");
    const spell = name => folio.locator(".folio-items details").filter({hasText:name});
    await folio.locator('input[type=search]').waitFor();
    assert.equal(await folio.locator(".folio-items details[open]").count(),0);
    if (process.argv.includes("--webgl")) {
      const scratch = path.resolve(__dirname,"../target/tmp/scenes-work");
      fs.mkdirSync(scratch,{recursive:true});
      await pool.locator("#shrine").waitFor();
      await page.screenshot({path:path.join(scratch,"actions.png")});
    }
    await page.setViewportSize({width:390,height:844});
    await folio.locator("input[type=search]").fill("starfall");
    assert.equal(await folio.locator("summary:visible").count(),1);
    assert.ok(await folio.locator(".folio-body").evaluate(node=>node.scrollWidth<=node.clientWidth+1),"Player actions fit a phone");
    await folio.locator("input[type=search]").clear();
    await page.setViewportSize({width:1280,height:720});
    await folio.locator('.folio-slots [aria-label*="3 of 4"]').waitFor();
    await folio.getByText("Damage",{exact:true}).click();
    await page.locator("#concentration-damage input").fill("5");
    await page.getByRole("button",{name:"Apply damage"}).click();
    await folio.locator(".folio-health").filter({hasText:"16 / 26 HP"}).waitFor();
    await spell("Starfall").locator("summary").click();
    await spell("Starfall").getByRole("button",{name:"Cast Starfall"}).click();
    assert.equal(await page.locator("#cast-save-targets input:checked").inputValue(),"guest");
    assert.equal(await page.locator('select[name=mapAim]').inputValue(),"guest");
    await page.locator("#cancel-cast").click();
    await spell("Starfall").getByRole("button",{name:"Cast Starfall"}).click();
    await page.evaluate(()=>{order.stale=true;adapter.sync()});
    await page.locator("#cast-dialog").waitFor({state:"hidden"});
    assert.ok(await spell("Starfall").locator("button").isDisabled());
    await page.evaluate(()=>{order.stale=false;adapter.sync()});
    await spell("Starfall").locator("summary").click();
    await folio.getByText("Checks & saves").click();
    await folio.locator("summary:visible").click();
    await folio.getByText("Advantage",{exact:true}).click();
    await folio.locator("output").filter({hasText:"(d4)"}).waitFor();
    await folio.getByText("Abilities",{exact:true}).click();
    await spell("Mending Light").locator("summary").click();
    await spell("Mending Light").getByRole("button",{name:"Cast Mending Light"}).click();
    assert.equal(await page.locator("#cast-healing-targets input:checked").inputValue(),"party:test:private-member");
    await page.locator("input[name=healing]").fill("8");
    await page.getByRole("button",{name:"Confirm cast"}).click();
    await folio.locator(".folio-state").filter({hasText:"Action spent"}).waitFor();
    await folio.locator('.folio-slots [aria-label*="2 of 4"]').waitFor();
    assert.ok(await spell("Mending Light").locator("button").isDisabled());
    const offers = await page.evaluate(()=>Object.values(previewEncounter.delivery().outbox));
    assert.equal(offers.length,1);
    assert.ok(JSON.stringify(offers).includes("private-member"));
    await close.click();
    await action("order").click();
    await action("history").click();
    await folio.filter({hasText:"Cast Mending Light"}).waitFor();
    await close.click();
    await action("close").click();
    await pool.locator("#actor button").click();
    await pool.locator("#sheet").filter({hasText:"16 / 26 HP"}).waitFor();
    await pool.locator(".resources").filter({hasText:"2 / 4"}).waitFor();
    const projection = await pool.locator("body").evaluate(() => JSON.stringify(view));
    assert.doesNotMatch(projection, /Mending Light|private spell|Private Ogre|private-member|private-notes|"hp":51|"hp":59/);
    await pool.locator("body").evaluate(()=>window.resumeMarker = "same frame");
    await action("sheet").click();
    await page.waitForFunction(() => opened === 1);
    await page.locator("#scene-open").click();
    assert.equal(await pool.locator("body").evaluate(()=>window.resumeMarker),"same frame");
    await pool.locator("#scroll").waitFor({state:"hidden"});
    await action("end").evaluate(button => {button.click();button.click();});
    await pool.locator("#actor").filter({hasText:"DM turn"}).waitFor();
    assert.equal(await action("end").isDisabled(), true);
    assert.equal(await page.evaluate(() => writes), 1);
    await page.locator("#party-saves").evaluate(node => {node.innerHTML='<input value="17"><button onclick="this.parentNode.hidden=true">Save succeeded</button>';node.hidden=false;});
    await pool.locator("#attention").waitFor();
    await pool.locator("#attention").click();
    assert.equal(await page.locator("#scene-folio #party-saves input").inputValue(),"17");
    await page.locator("#scene-folio #party-saves button").click();
    await page.locator("#scene-folio > header button").click();
    assert.equal(await page.locator("#encounter > #party-saves").count(),1);
    assert.equal(await page.evaluate(()=>opened),1);
    assert.equal(await pool.locator(".float").nth(1).isDisabled(),true);
    await page.evaluate(()=>{
      questions.questions.push({window:{id:"test-hit",version:1},question:"attack"});
      windows.render(questions);
    });
    await pool.locator("#attention").click();
    await folio.getByLabel("Table answer").selectOption("miss");
    await folio.getByLabel("Use reaction").selectOption({index:1});
    await close.click();
    await pool.locator("#attention").click();
    assert.equal(await folio.getByLabel("Table answer").inputValue(),"miss");
    await folio.getByRole("button",{name:"Send reply"}).click();
    await page.waitForFunction(()=>replies.length===2);
    assert.deepEqual(await page.evaluate(()=>replies.map(r=>r.kind)),["check","reply"]);
    assert.deepEqual(await page.evaluate(()=>replies[1].reply),{answer:"miss",reacted:true});
    assert.deepEqual(await page.evaluate(()=>{
      const p = previewEncounter.current().progress;
      return [p.shield,p.economyUsed.owner.reaction,p.used["Spell slot:1"]];
    }),[true,true,3]);
    await close.click();
    assert.equal(await page.locator("#inbox > .party-questions").count(),1);
    await page.evaluate(() => {order.current="moth";adapter.sync();});
    await pool.locator("#actor").filter({hasText:"Opal moth"}).waitFor();
    assert.equal(await action("end").isEnabled(), true);
    await page.evaluate(() => {
      order.rows.push({id:"e2",name:"Elder Treant Guard 2",score:1},{id:"e1",name:"Elder Treant Guard 1",score:1});
      order.revision++;
      adapter.sync();
    });
    const guard = pool.locator('.float[aria-label^="Elder Treant Guard 2"]');
    assert.match(await guard.locator(".caption").innerText(),/… 2$/);
    await guard.click();
    await pool.locator("#target").filter({hasText:"Elder Treant Guard 2"}).waitFor();
    await page.evaluate(()=>{
      order.rows.reverse();
      Object.assign(order.rows.find(r=>r.id==="e2"),{name:"DM turn",score:null});
      order.revision++;
      adapter.sync();
    });
    await pool.locator("#target").filter({hasText:"Select a lantern"}).waitFor();
    assert.equal(await pool.locator(".float:disabled").count(),2);
    if (!process.argv.includes("--webgl")) {
      await page.locator(".scene-exit").click();
      await switchScene(page, "#settings", probe.id);
      await pool.locator("output").filter({hasText:"player"}).waitFor();
      const testOutput = pool.locator("output");
      assert.equal(await testOutput.evaluate(() => scene.target), null);
      assert.doesNotMatch(await testOutput.evaluate(() => JSON.stringify(scene.view)), /Private Ogre|private-member|"hp":51|"hp":59/);
      assert.equal(await testOutput.evaluate(() => scene.setTarget("foe")),false);
      await testOutput.evaluate(() => raw("damage","guest",7));
      await pool.locator('body[data-reply^="Change declined"]').waitFor();
      assert.match(await testOutput.evaluate(() => reply), /declined/);
      await testOutput.evaluate(() => {
        if (!scene.request("actions")) throw new Error("The second scene could not open player actions.");
      });
      await folio.locator(".folio-items").waitFor();
      await close.click();
    }
    await page.evaluate(() => {order.joined=false;adapter.sync();});
    await page.locator("#combat-scene").waitFor({state:"hidden"});
    assert.deepEqual(errors, []);
    const second = process.argv.includes("--webgl") ? "" : ", second renderer";
    console.log("Joined-player scene passed. Own HP and slots, privacy, prompts, End Turn, companion eligibility" + second + ".");
  } finally {
    await browser.close();
  }
}
(process.argv.includes("--player") ? runPlayer() : run()).catch(error => { console.error(error.message.slice(0,900), error.stack.split("\n").at(-1)); process.exitCode = 1; });

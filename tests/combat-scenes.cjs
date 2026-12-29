"use strict";

// Exercise the launcher dashboard and its ordinary poller without a Windows helper.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {chromium} = require("playwright");
const buildScenes = require("../tools/build-combat-scenes.cjs");
const sceneId = process.argv.includes("--skywell") ? "skywell" : "wishing-pool";
const skywellWebgl = sceneId === "skywell" && process.argv.includes("--webgl");
const read = file => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
const js = ["src/combat/table-rules", "src/combat/space-key", "launcher/dm-dashboard", "launcher/dm-initiative", "launcher/dm-reminders", "launcher/dm-monsters",
  "launcher/dm-monster-assist", "launcher/dm-monster-actions", "launcher/dm-table",
  "src/combat/rules-search", "launcher/dm-rules", "src/combat/party", "src/combat/rule-words"].map(file => read(file + ".js")).join("\n");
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
${read("launcher/dm-dashboard.css")}${read("src/combat/rules-search.css")}${read("src/combat/fonts.css")}${read("src/combat/theme.css")}</style>${bundle}</head>
<body data-party-lobby="true" data-party-url="https://roundtable.test/api">${read("launcher/dm-dashboard.html")}
<script>${js}</script></body></html>`;
const sceneHtml = Buffer.from(bundle.match(new RegExp('"id":"' + sceneId + '","name":"[^"]+","html":"([^"]+)"'))[1], "base64").toString();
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
const writes = [], hpWrites = [], offerWrites = [];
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
  if ((archway || skywellWebgl) && !drawn) await page.addInitScript(skipDrawing);
  const errors = [];
  page.on("pageerror", error => { errors.push(error.message); console.error(error.stack?.slice(0,650)); });
  page.on("console", msg => { if (msg.type() === "error" && !msg.text().includes("409 (Conflict)")) errors.push(msg.text().slice(0,300)); });
  await page.addInitScript(() => {
    window.addEventListener("message", event => {
      if (event.source !== parent || event.data?.type !== "connect") return;
      const port = event.ports[0];
      port.addEventListener("message", ({data}) => {
        if (data.type !== "view") return;
        // From the first view: creatures have been hurt and healed since.
        window.sendStaleTurn = () => port.postMessage({
          type:"request", action:"next", serial:1, id:data.view.acting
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
    if (url.pathname === "/api/row_hp") hpWrites.push(route.request().postDataJSON());
    if (url.pathname === "/api/offer") offerWrites.push(route.request().postDataJSON());
    if (url.pathname === "/api/initiative") {
      const {command} = route.request().postDataJSON();
      const edit = command.edit;
      writes.push(command);
      if (reject || command.expected_revision !== board.revision)
        return route.fulfill({status:409, body:"Revision changed"});
      const row = board.rows.find(row => row.id === edit.id);
      if (edit.kind === "enemy") row.enemy = edit.enemy;
      else if (edit.kind === "reveal") row.enemy.revealed = edit.revealed;
      else if (edit.kind === "monster_action") row.actions.action = false;
      else if (edit.kind === "next") {
        board.current = board.next;
        board.next = player.id;
        board.round++;
      } else if (edit.kind === "start") Object.assign(board, {running:true, round:1, log:[]});
      else if (edit.kind === "end") board.running = false;
      else errors.push(edit.kind);
      board.revision++;
    }
    await route.fulfill({json:[]});
  });
  const scene = page.frameLocator("#combat-scene iframe");
  const action = name => scene.locator('[data-action="' + name + '"]');
  const wait = (selector, text) => scene.locator(selector).filter({hasText:text}).first()
    .waitFor({state:skywellWebgl ? "attached" : "visible"});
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
    if (archway) return await archwayDm({page, scene, board, state, writes, hpWrites, errors, scratch, player});
    await page.locator("#dm-settings-open").click();
    await page.locator("#dm-settings-tab-screen").click();
    await page.locator("#scene-settings select").selectOption(sceneId);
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
    if (skywellWebgl) return await skywellDm({page, scene, board, state, writes, offerWrites, errors, scratch, player});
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
      await page.waitForFunction(id => JSON.parse(localStorage.getItem("roundtable-scene-dm-" + id))?.weather === "rain", sceneId);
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
      {id:"test",name:"Thunder",text:"Melee Attack Roll: +5, reach 5 ft. Hit: 9 (2d6 + 2) Thunder damage.",strikes:["test"],policy:{cost:"action",uses:null},counter:{remaining:null}}
    ]};
    board.log = [{round:4,kind:"heal",amount:4,to:{name:"Ogre"},what:"A private entry"}];
    board.revision++;
    await wait('[data-action="inspect-actor"]',"Actions");
    // Skywell keeps whoever is acting at the front of the line.
    await scene.locator('.float[aria-label^="Aster"]').click();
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
    assert.equal(await page.locator("#combat-scene iframe").count(), 1);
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
    // Skywell writes the DM's own history on its scroll (R141).
    if (sceneId !== "skywell") assert.doesNotMatch(await scene.locator("body").evaluate(()=>JSON.stringify(view)),/private entry/);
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
    await switchScene(page, "#dm-settings-open", sceneId === "skywell" ? "wishing-pool" : "skywell");
    await wait("#target","Ogre · 2");
    assert.equal(await scene.locator("body.skywell").count(), sceneId === "skywell" ? 0 : 1);
    await page.locator(".scene-exit").click();
    await switchScene(page, "#dm-settings-open", sceneId);
    await wait("#target","Ogre · 2");
    assert.equal(await scene.locator("#mix-ambience").inputValue(), "39");
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("roundtable-scene-dm-scene-test")).volume), "54");
    state.ended = true;
    await page.locator("#combat-scene").waitFor({state:"hidden"});
    assert.equal(await page.locator("#combat-scene iframe").count(),0);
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
const archwayId = "potion-archway";
// Potion Archway needs WebGL. Every request in these runs is routed, so a
// CDN font or library fetch fails the run: the scene must load offline.
// These suites check what the scene does, not how it looks, so the graphics card's drawing calls do nothing and
// the room runs at full speed instead of one frame a second. Everything else is real: the scene's own code, its
// shaders being built, its messages. --drawn draws as well, for the pictures in target/tmp/scenes-work.
// How the scene looks is tools/look-archway.cjs's job.
const drawn = process.argv.includes("--drawn");
function skipDrawing() {
  for (const name of ["drawArrays", "drawElements", "drawArraysInstanced", "drawElementsInstanced", "drawRangeElements",
    "clear", "blitFramebuffer", "generateMipmap"]) WebGL2RenderingContext.prototype[name] = () => {};
}
const step = label => { if (process.env.ARCHWAY_TRACE) console.log(new Date().toISOString().slice(11, 19), label); };
async function until(frame, test, label) {
  step(label);
  // Drawn by software WebGL it runs near 1 fps, so a letter can take minutes to fly in and settle.
  const limit = Date.now() + (drawn ? 240000 : 45000);
  while (!(await frame.locator("body").evaluate(test))) {
    if (Date.now() > limit) throw new Error("Timed out: " + label + " · " + await frame.locator("body").evaluate(() =>
      JSON.stringify({notice:document.getElementById("rtNotice")?.textContent, letters:window.__archway?.letters?.()})).catch(() => ""));
    await new Promise(resolve => setTimeout(resolve, drawn ? 300 : 50));
  }
}
const archwayApi = (frame, call) => frame.locator("body").evaluate(new Function("return window.__archway." + call));
// The room has no HTML cards on desktop: read Acting, Target and tags from the
// scene's own state, and drive the grimoire by the labels inked on its pages.
const hudIs = (frame, key, value, label) => until(frame, new Function("return String(window.__archway.hud()." + key + ").includes(" + JSON.stringify(value) + ")"), label);
const bookHas = (frame, value, label) => until(frame, new Function("return window.__archway.book().text.join('|').includes(" + JSON.stringify(value) + ")"), label);
async function press(frame, label) {
  step("press " + label);
  assert.equal(await archwayApi(frame, "press(" + JSON.stringify(label) + ")"), true, "grimoire button " + label);
}
async function archwayReady(frame) {
  await frame.locator("#rtPanel").waitFor({state:"attached"});
  await until(frame, () => Boolean(window.__archway && !document.getElementById("load")), "archway ready");
}
// What Potion Archway pours for a character called Aster, in any fight and on any screen.
const asterBottle = ["tiny", "#fff4b0"];
async function archwayDm({page, scene, board, state, writes, hpWrites, errors, scratch, player}) {
  Object.assign(board, {rows:[player, {id:"001", name:"Ogre", score:14, enemy:{name:"Ogre", hp:0, max_hp:35, ac:13, conditions:"", notes:"secret-notes", revealed:false}},
    {id:"1", name:"Ogre", score:14, enemy:{name:"Ogre", hp:35, max_hp:35, ac:13, conditions:"Prone", notes:"secret-notes", revealed:false},
      actions:{action:true, bonus:true, reaction:true, history:[], rules:[{id:"test", name:"Thunder", text:"Melee Attack Roll: +5, reach 5 ft. Hit: 9 (2d6 + 2) Thunder damage.", strikes:["test"],
        policy:{cost:"action", uses:null}, counter:{remaining:null}}]}},
    {id:"lair", name:"Hollow", score:10, lair:{owner:"001", actions:[]}}], revision:1, running:true, current:player.id, next:"1", round:3});
  state.members = [{name:"Aster", member_id:"guest", online:true, inspection:{vitals:{current_hp:23, max_hp:32, effective_ac:17, conditions:["Blessed"]}}}];
  // R174: a computer that last used the removed original opens Potion Archway, with the settings left there.
  await page.evaluate(() => {
    localStorage.setItem("roundtable-scene-dm", "potion-archway-original");
    localStorage.setItem("roundtable-scene-dm-potion-archway-original", JSON.stringify({quality:"smooth"}));
  });
  await page.reload();
  assert.equal(await page.locator("#scene-settings select").inputValue(), archwayId);
  assert.equal(await page.locator("#scene-open").textContent(), "Potion Archway");
  assert.deepEqual(await page.evaluate(() => ["", "-potion-archway", "-potion-archway-original"].map(end => localStorage.getItem("roundtable-scene-dm" + end))),
    [archwayId, '{"quality":"smooth"}', null]);
  await switchScene(page, "#dm-settings-open", archwayId);
  await archwayReady(scene);
  // No menus over the room: no visible HTML panel, only the 3D scene's own UI.
  assert.equal(await scene.locator("#rtPanel").isVisible(), false);
  assert.equal(await scene.locator("#rtJournal").isVisible(), false);
  // A live roster keyed by row ID, with the host's duplicate numbering.
  assert.deepEqual(await archwayApi(scene, "shelf()"), [player.id, "001", "1", "lair"]);
  await hudIs(scene, "acting", "Aster", "acting Aster");
  assert.equal(await page.locator("#dm-round").textContent(), "Round 3");
  // The bottle tags say who is next.
  assert.match((await archwayApi(scene, "hud()")).tags[2][1], /Next/);
  // A character has the same bottle on the DM's screen and the players', though its row ID differs here.
  assert.deepEqual((await archwayApi(scene, "looks()")).find(([id]) => id === player.id).slice(1, 3), asterBottle);
  // The DM sees shared vitals as potion fill.
  assert.equal((await archwayApi(scene, 'fill("' + player.id + '")')).known, true);
  step("target");
  // Target with a bottle tap; Acting and Target stay separate.
  await archwayApi(scene, 'tap("1")');
  await hudIs(scene, "target", "Ogre · 2", "target Ogre 2");
  assert.equal(await archwayApi(scene, "target()"), "1");
  assert.equal(await archwayApi(scene, "acting()"), player.id);
  if (drawn) await page.screenshot({path:path.join(scratch, "archway-dm.png")});
  step("actions");
  // The parchment lists the targeted monster's rules (not ready off its turn), with no panel.
  await archwayApi(scene, "paper()");
  await until(scene, () => window.__archway.parchment().list.some(([name, ok]) => name === "Thunder" && !ok), "Thunder listed");
  assert.equal(await page.locator("#scene-folio").evaluate(node => node.open), false);
  await archwayApi(scene, "paper()");
  step("grimoire");
  // The grimoire holds Turn order and a page per combatant, with the DM's HP and reveal tools.
  await archwayApi(scene, "journal()");
  await bookHas(scene, "Turn order", "book open");
  assert.equal((await archwayApi(scene, "book()")).page, "1");
  await bookHas(scene, "hidden from players", "hidden ogre");
  // A monster's page says whose HP it changes, so its own page never reads like an attack.
  await bookHas(scene, "of Ogre · 2 · after resistances", "own HP heading");
  // R163: a condition's name lays a slip with its meaning on the page, and a tap takes it away.
  await press(scene, "rule Prone");
  await bookHas(scene, "Can only crawl", "rules slip");
  await press(scene, "rules slip");
  await until(scene, () => !window.__archway.book().buttons.includes("rules slip"), "slip gone");
  await press(scene, "Damage");
  await bookHas(scene, "28 of 35", "ogre hit");
  assert.equal(writes.at(-1).edit.enemy.hp, 28);
  await press(scene, "Reveal to players");
  await until(scene, () => window.__archway.book().buttons.includes("Hide from players"), "revealed");
  // Tapping another line of Turn order turns to that combatant's page.
  await press(scene, (await archwayApi(scene, "book()")).buttons.find(label => label.startsWith("page ") && !label.includes("Ogre · 2")));
  assert.notEqual((await archwayApi(scene, "book()")).page, "1");
  // A player's page: the DM types damage straight onto their sheet, as from Classic.
  await press(scene, "page Aster");
  await bookHas(scene, "goes to their sheet", "player HP tools");
  assert.equal((await archwayApi(scene, "book()")).buttons.includes("Reveal to players"), false);
  await press(scene, "Damage");
  for (const limit = Date.now() + 60000; !hpWrites.length;) {
    if (Date.now() > limit) throw new Error("Timed out: player damage");
    await new Promise(resolve => setTimeout(resolve, 300));
  }
  assert.deepEqual([hpWrites[0].row, hpWrites[0].healing, hpWrites[0].amount], [player.id, false, 7]);
  if (drawn) await page.screenshot({path:path.join(scratch, "archway-book.png")});
  // R130: History is inked on the spread after the last page, newest first; Back returns to the page it left.
  Object.assign(board, {revision:board.revision + 1, log:[
    {kind:"damage", round:2, by:{name:"Ogre"}, to:{name:"Aster", member_id:"guest"}, amount:7, what:"Greataxe"}]});
  await new Promise(resolve => setTimeout(resolve, 3000));
  await press(scene, "History");
  await bookHas(scene, "Ogre · Aster · 7 damage · Greataxe", "history spread");
  assert.equal(await page.locator("#scene-folio").evaluate(node => node.open), false);
  assert.ok((await archwayApi(scene, "book()")).text.includes("R2"), "history round");
  if (drawn) await page.screenshot({path:path.join(scratch, "archway-history.png")});
  await press(scene, "Back to Aster");
  await bookHas(scene, "goes to their sheet", "back from history");
  await archwayApi(scene, "closeBook()");
  step("bell");
  // On a player's turn the DM's bell stays still: that turn is the player's to end.
  await scene.locator("body").evaluate(() => window.__archway.bell());
  await new Promise(resolve => setTimeout(resolve, 2000));
  assert.equal(writes.filter(c => c.edit.kind === "next").length, 0);
  // The player ends their turn; the monster acts.
  Object.assign(board, {current:"1", next:player.id, round:4, revision:board.revision + 1});
  await hudIs(scene, "acting", "Ogre · 2", "acting Ogre 2");
  await hudIs(scene, "round", "4", "round 4");
  assert.equal(await archwayApi(scene, "acting()"), "1");
  await archwayLettersDm({page, scene, writes, scratch, player});
  // On the monster's turn the bell asks the room for the next turn, once.
  await scene.locator("body").evaluate(() => { window.__archway.bell(); window.__archway.bell(); });
  await hudIs(scene, "acting", "Aster", "acting Aster");
  await hudIs(scene, "round", "5", "round 5");
  assert.equal(writes.filter(c => c.edit.kind === "next").length, 1);
  step("switch");
  // Switching renderers keeps the encounter and the viewer's target.
  await page.locator(".scene-exit").click();
  await switchScene(page, "#dm-settings-open", "wishing-pool");
  await scene.locator("#actor").filter({hasText:"Aster"}).waitFor();
  await scene.locator("#round").filter({hasText:"05"}).waitFor();
  await page.locator(".scene-exit").click();
  assert.equal(await page.locator("#dm-round").textContent(), "Round 5");
  await switchScene(page, "#dm-settings-open", archwayId);
  await archwayReady(scene);
  await hudIs(scene, "acting", "Aster", "acting after switch");
  assert.deepEqual(await archwayApi(scene, "shelf()"), [player.id, "001", "1", "lair"]);
  // R127: the fight ends. The parchment tells the tale from the room's own log (Classic's recap
  // pop-up stays closed under the scene), and a held candle calls the party's long rest.
  // R242: with every enemy down, the DM's bell ends the fight, on a player's turn too.
  step("tale");
  board.rows[2].enemy.hp = 0;
  Object.assign(board, {revision:board.revision + 1, log:[
    {kind:"damage", round:5, by:{name:"Aster", member_id:"guest"}, to:{name:"Ogre", id:"1", enemy:true}, amount:12, what:"Longsword"},
    {kind:"heal", round:5, temp:true, by:{name:"Aster", member_id:"guest"}, to:{name:"Aster", member_id:"guest"}, amount:5},
    {kind:"down", round:5, who:{name:"Ogre"}, by:{name:"Aster", member_id:"guest"}}]});
  await new Promise(resolve => setTimeout(resolve, 3000));
  await archwayApi(scene, "bell()");
  await until(scene, () => window.__archway.tale().on && !window.__archway.tale().rolling, "tale on the parchment");
  assert.equal(writes.at(-1).edit.kind, "end");
  board.rows[2].enemy.hp = 28;
  board.revision++;
  await new Promise(resolve => setTimeout(resolve, 3000));
  const tale = await archwayApi(scene, "tale(true)");
  assert.equal(tale.lines[0], "Defeated: Ogre");
  assert.match(tale.lines[1], /^Heaviest blows: Aster, 12 damage all told · best 12 \(Longsword\)/);
  assert.equal(await page.locator("#recap-popup[open]").count(), 0);
  if (drawn) await page.screenshot({path:path.join(scratch, "archway-tale.png")});
  // The bell starts the next fight without leaving the scene. A stray ring only asks, so it never replaces the tale.
  const over = {running:false, round:board.round, log:board.log};
  await archwayApi(scene, "bell()");
  await until(scene, () => /Ring again/.test(document.getElementById("rtNotice").textContent), "bell asks first");
  assert.equal(writes.some(command => command.edit.kind === "start"), false);
  await archwayApi(scene, "bell()");
  await until(scene, () => window.__archway.hud().round === "1" && !window.__archway.tale().on, "bell starts the fight");
  assert.equal(await page.locator("#combat-scene").evaluate(node => node.open), true);
  Object.assign(board, over, {revision:board.revision + 1});
  await until(scene, () => window.__archway.tale().on && !window.__archway.tale().rolling, "tale again");
  assert.equal(await archwayApi(scene, 'hold("candle")'), -1);
  await until(scene, () => window.__archway.rest().phase >= 0, "long rest under way");
  assert.equal((await archwayApi(scene, "rest()")).kind, "long");
  assert.deepEqual(offerWrites.map(write => [write.command.recipient, write.command.effect]), [["guest", {kind:"rest", amount:"long"}]]);
  await page.locator(".scene-exit").click();
  state.ended = true;
  await page.locator("#combat-scene").waitFor({state:"hidden"});
  assert.deepEqual(errors, []);
  console.log("Potion Archway DM scene passed offline. No menus, roster, target, Actions, grimoire HP, reveal, history, bell, scene switching, the tale and a party rest.");
}
// R125: the parchment uses a monster rule; its Preview form comes to hand as a letter.
async function archwayLettersDm({page, scene, writes, scratch, player}) {
  step("parchment");
  await archwayApi(scene, "paper()");
  await until(scene, () => window.__archway.parchment().holding && window.__archway.parchment().list.some(([name, ok]) => name === "Thunder" && ok), "Thunder ready");
  if (drawn) await page.screenshot({path:path.join(scratch, "archway-parchment.png")});
  assert.equal(await archwayApi(scene, 'use("Thunder")'), true);
  await until(scene, () => window.__archway.letters().some(letter => letter.kind === "form" && letter.state === "held"), "form in hand");
  assert.ok(await page.locator("#dm-action-dialog").evaluate(node => node.open && node.classList.contains("scene-ghost")));
  const form = (await archwayApi(scene, "letters()")).find(letter => letter.kind === "form");
  assert.match(form.title, /Thunder/);
  const labels = form.items.map(item => item[1]);
  assert.ok(labels.includes("Target") && labels.includes("Result") && labels.includes("Record action"), labels.join("|"));
  // The letter asks only what the turn needs: no mode, roll totals, rules text or private notes.
  assert.ok(!labels.some(label => /Roll for me|Attack roll|Roll d20|More options|Private note|reach 5 ft/.test(label || "")), labels.join("|"));
  if (drawn) await page.screenshot({path:path.join(scratch, "archway-form.png")});
  await archwayApi(scene, `ink(${JSON.stringify(form.id)}, "Target", ${JSON.stringify(player.id)})`);
  await until(scene, () => window.__archway.letters()[0]?.items.some(item => item[1] === "Target" && item[2] === "owner:one"), "target written");
  await archwayApi(scene, `ink(${JSON.stringify(form.id)}, "Result", "hit")`);
  await until(scene, () => window.__archway.letters()[0]?.items.some(item => item[1] === "Result" && item[2] === "hit"), "outcome written");
  const before = writes.length;
  await archwayApi(scene, `ink(${JSON.stringify(form.id)}, "Record action")`);
  await until(scene, () => !window.__archway.letters().some(letter => letter.kind === "form"), "form sent");
  const record = writes.slice(before).find(command => command.edit.kind === "monster_action");
  assert.equal(record?.edit.action.kind, "record");
  assert.equal(record.edit.action.action.strikes[0].target, player.id);
  assert.equal(record.edit.action.action.strikes[0].outcome, "hit");
  assert.equal(await page.locator("#dm-action-dialog").evaluate(node => node.open), false);
  step("prompt letter");
  // A reply card the dashboard shows the DM arrives as a letter on the wind.
  await page.evaluate(() => {
    const list = document.getElementById("dm-call-list");
    list.innerHTML = '<div class="dm-area"><strong>Aster casts Shield</strong><p>The Ogre\'s attack misses.</p><button type="button" onclick="this.parentNode.remove();document.getElementById(\'dm-calls\').hidden=true">Noted</button></div>';
    document.getElementById("dm-calls").hidden = false;
  });
  await until(scene, () => window.__archway.letters().some(letter => letter.title === "Aster casts Shield" && letter.state === "rest"), "letter landed");
  const note = (await archwayApi(scene, "letters()")).find(letter => letter.title === "Aster casts Shield");
  assert.equal(await archwayApi(scene, `open(${JSON.stringify(note.id)})`), true);
  if (drawn) await page.screenshot({path:path.join(scratch, "archway-letter.png")});
  await archwayApi(scene, `ink(${JSON.stringify(note.id)}, "Noted")`);
  await until(scene, () => !window.__archway.letters().some(letter => letter.title === "Aster casts Shield"), "letter answered");
  assert.equal(await page.locator("#dm-calls").evaluate(node => node.hidden), true);
}
async function archwayPlayer(page, errors) {
  const frame = page.frameLocator("#combat-scene iframe");
  await page.evaluate(id => localStorage.setItem("roundtable-scene-player-" + id, JSON.stringify({quality:"smooth"})), archwayId);
  await switchScene(page, "#settings", archwayId);
  await archwayReady(frame);
  assert.equal(await frame.locator("#rtPanel").isVisible(), false);
  // Two hidden creatures in a row are one blank DM turn: a player cannot count them.
  // R127: companions are vials beside their owners: one that shares the owner's turn follows the
  // owner on the sill; one with its own turn keeps its place in the order but stands by its owner.
  assert.deepEqual(await archwayApi(frame, "shelf()"), ["owner", "pet", "foe", "moth", "guest", "guest/companion/0"]);
  // The hidden turn's tag says so rather than standing blank.
  assert.equal((await archwayApi(frame, "hud()")).tags[2][0], "DM turn");
  const vials = await archwayApi(frame, "vials()");
  assert.deepEqual(vials.map(([id, owner, , tag]) => [id, owner, tag]), [["pet", "owner", false], ["moth", "owner", false], ["guest/companion/0", "guest", false]]);
  assert.ok(vials.every(([, , dx]) => dx > 0), "vials stand to the right of their owners");
  assert.ok(await archwayApi(frame, "room()") > 0, "no bottle stands inside another");
  assert.deepEqual((await archwayApi(frame, "looks()"))[0].slice(1, 3), asterBottle);
  // Temporary HP floats on the potion, for the player and their companion.
  await until(frame, () => window.__archway.temp("owner").tA > .5, "temp HP layer");
  assert.equal((await archwayApi(frame, 'temp("pet")')).tmp, 2);
  // No rest in the middle of a fight.
  assert.equal(await archwayApi(frame, 'hold("tea")'), -1);
  assert.equal((await archwayApi(frame, "rest()")).phase, -1);
  // Fill only where the player may see HP: their own potion and companion.
  assert.equal((await archwayApi(frame, 'fill("owner")')).known, true);
  assert.equal((await archwayApi(frame, 'fill("moth")')).known, true);
  assert.equal((await archwayApi(frame, 'fill("guest")')).known, false);
  assert.equal((await archwayApi(frame, 'fill("foe")')).known, false);
  // A masked DM turn cannot be targeted.
  await archwayApi(frame, 'tap("foe")');
  assert.equal(await archwayApi(frame, "target()"), null);
  await archwayApi(frame, 'tap("guest")');
  await hudIs(frame, "target", "Brannoc", "target Brannoc");
  if (drawn) await page.screenshot({path:path.resolve(__dirname, "../target/tmp/scenes-work/archway-player.png")});
  // The grimoire shows another player's page without their HP, and no DM tools.
  await archwayApi(frame, "journal()");
  await bookHas(frame, "Turn order", "player book");
  const book = await archwayApi(frame, "book()");
  assert.equal(book.buttons.includes("Strike"), false);
  assert.doesNotMatch(book.text.join("|"), / of \d+/);
  // A player changes their own HP from their own page; it goes through the sheet's HP box.
  await press(frame, "page Aster");
  await bookHas(frame, "goes to your sheet", "own HP tools");
  assert.equal((await archwayApi(frame, "book()")).buttons.includes("Reveal to players"), false);
  await press(frame, "Damage");
  await page.waitForFunction(() => window.hpOps?.length === 1);
  await press(frame, "Heal");
  await page.waitForFunction(() => window.hpOps?.length === 2);
  assert.deepEqual(await page.evaluate(() => window.hpOps), [["damage", "7"], ["heal", "7"]]);
  if (drawn) await page.screenshot({path:path.resolve(__dirname, "../target/tmp/scenes-work/archway-own-hp.png")});
  await press(frame, "page Brannoc");
  // The page takes a moment to turn; read it only once it is theirs.
  await bookHas(frame, "Their health is theirs to share.", "another player's page");
  assert.equal((await archwayApi(frame, "book()")).buttons.includes("Damage"), false);
  await archwayApi(frame, "closeBook()");
  // R125: the parchment lists the sheet's own abilities; a spell's cast form comes to hand as a letter.
  await archwayApi(frame, "paper()");
  await until(frame, () => window.__archway.parchment().holding && window.__archway.parchment().list.some(([name]) => name === "Starfall"), "player parchment");
  // R143: a small open book beside a line opens the grimoire at what that ability does; every resource is listed there.
  assert.equal(await archwayApi(frame, 'read("Starfall")'), true);
  await bookHas(frame, "A private spell description.", "ability text");
  const reader = await archwayApi(frame, "reader()");
  assert.equal(reader.name, "Starfall");
  assert.equal(reader.pages.includes("Water Walk"), false);
  assert.deepEqual(reader.pools, [["1st", 3, 4], ["Rage", 2, 2]]);
  assert.equal((await archwayApi(frame, "parchment()")).holding, false);
  // A long text reads on through the corner, then turns to the next ability.
  await press(frame, "read Eldritch Cannon");
  await bookHas(frame, "• One at a time.", "list kept");
  assert.ok((await archwayApi(frame, "book()")).text.includes("Range 60 feet"));
  assert.doesNotMatch((await archwayApi(frame, "book()")).text.join("|"), /Test book/);
  assert.ok((await archwayApi(frame, "reader()")).parts > 1);
  await archwayApi(frame, "turn(1)");
  const on = await archwayApi(frame, "reader()");
  assert.deepEqual([on.name, on.part], ["Eldritch Cannon", 1]);
  await press(frame, "Create Protector");
  await page.waitForFunction(() => created.join() === "P");
  // The cannon on the table: its own page says what it does and fires it, once a turn.
  await until(frame, () => !window.__archway.pending(), "creation confirmed");
  await archwayApi(frame, 'tap("pet")');
  await bookHas(frame, "gain temporary hit points", "cannon page");
  await press(frame, "Activate Protector");
  await page.waitForFunction(() => fired.join() === "cannon:8");
  await until(frame, () => window.__archway.parchment().list.some(([name, ok]) => name === "Activate Protector" && !ok), "cannon used");
  if (await archwayApi(frame, "book().open")) await archwayApi(frame, "closeBook()");
  await archwayApi(frame, "paper()");
  await until(frame, () => window.__archway.parchment().holding, "parchment again");
  // Unprepared spells stay off the parchment.
  assert.equal((await archwayApi(frame, "parchment()")).list.some(([name]) => name === "Water Walk"), false);
  // The back holds saves, checks and skills; a tap inks what to roll.
  assert.equal(await archwayApi(frame, "flip()"), true);
  await until(frame, () => window.__archway.parchment().checks.includes("Dexterity saving throw"), "checks on the back");
  assert.ok((await archwayApi(frame, "parchment()")).checks.includes("Stealth check"));
  assert.equal(await archwayApi(frame, 'check("Dexterity saving throw")'), true);
  assert.equal((await archwayApi(frame, "parchment()")).say, "Dexterity saving throw");
  if (drawn) await page.screenshot({path:path.resolve(__dirname, "../target/tmp/scenes-work/archway-checks.png")});
  assert.equal(await archwayApi(frame, "flip()"), false);
  assert.equal(await page.locator("#scene-folio").evaluate(node => node.open), false);
  await archwayApi(frame, 'use("Mending Light")');
  await until(frame, () => window.__archway.letters().some(letter => letter.kind === "form" && letter.state === "held"), "cast form in hand");
  assert.ok(await page.locator("#cast-dialog").evaluate(node => node.open && node.classList.contains("scene-ghost")));
  const cast = (await archwayApi(frame, "letters()")).find(letter => letter.kind === "form");
  if (drawn) await page.screenshot({path:path.resolve(__dirname, "../target/tmp/scenes-work/archway-cast.png")});
  await archwayApi(frame, `ink(${JSON.stringify(cast.id)}, "HP per selected target", 8)`);
  await page.waitForFunction(() => document.querySelector("input[name=healing]").value === "8");
  await until(frame, () => window.__archway.letters()[0]?.items.some(item => item[1] === "HP per selected target" && item[2] === "8"), "healing written");
  await archwayApi(frame, `ink(${JSON.stringify((await archwayApi(frame, "letters()")).find(letter => letter.kind === "form").id)}, "Confirm cast")`);
  await page.locator("#cast-dialog").waitFor({state:"hidden"});
  await until(frame, () => !window.__archway.letters().some(letter => letter.kind === "form"), "cast sent");
  const offers = await page.evaluate(() => Object.values(previewEncounter.delivery().outbox));
  assert.equal(offers.length, 1);
  step("save letter");
  await page.locator("#party-saves").evaluate(node => {
    node.innerHTML = '<form class="party-card"><strong>Dexterity save, DC 13</strong><button type="button" onclick="this.closest(\'#party-saves\').hidden=true">Save succeeded</button><button type="button">Save failed</button></form>';
    node.hidden = false;
  });
  await until(frame, () => window.__archway.letters().some(letter => letter.title === "Dexterity save, DC 13" && letter.state === "rest"), "save letter landed");
  const save = (await archwayApi(frame, "letters()")).find(letter => letter.title === "Dexterity save, DC 13");
  await archwayApi(frame, `open(${JSON.stringify(save.id)})`);
  await archwayApi(frame, `ink(${JSON.stringify(save.id)}, "Save succeeded")`);
  await until(frame, () => !window.__archway.letters().some(letter => letter.title === "Dexterity save, DC 13"), "save answered");
  step("death saves");
  // At 0 HP the sheet's death-save box comes as a letter.
  await page.locator("[data-death-saves]").evaluate(node => { node.hidden = false; });
  await until(frame, () => window.__archway.letters().some(letter => letter.title === "Death saves" && letter.state === "rest"), "death save letter");
  const dying = (await archwayApi(frame, "letters()")).find(letter => letter.title === "Death saves");
  assert.ok(dying.items.some(item => item[1] === "1 of 3 successes"), JSON.stringify(dying.items));
  await archwayApi(frame, `open(${JSON.stringify(dying.id)})`);
  await archwayApi(frame, `ink(${JSON.stringify(dying.id)}, "Success")`);
  await until(frame, () => !window.__archway.letters().some(letter => letter.title === "Death saves"), "death save answered");
  step("rider letter");
  // R130: after an attack, hit riders (Sneak Attack, maneuvers) come as one short letter. It goes once
  // nothing in it can still be used.
  await page.locator("#attack-riders").evaluate(node => {
    node.dataset.id = "strike-4";
    node.innerHTML = '<button type="button" onclick="this.disabled=true;this.textContent=\'Sneak Attack used\'">Add Sneak Attack · 3d6</button><button type="button" disabled>Trip Attack</button>';
    node.hidden = false;
  });
  await until(frame, () => window.__archway.letters().some(letter => letter.title === "If it hit" && letter.state === "rest"), "rider letter");
  const rider = (await archwayApi(frame, "letters()")).find(letter => letter.title === "If it hit");
  await archwayApi(frame, `open(${JSON.stringify(rider.id)})`);
  await archwayApi(frame, `ink(${JSON.stringify(rider.id)}, "Add Sneak Attack · 3d6")`);
  await until(frame, () => !window.__archway.letters().some(letter => letter.title === "If it hit"), "rider used");
  assert.equal(await page.locator("#attack-riders button").first().textContent(), "Sneak Attack used");
  const projection = await frame.locator("body").evaluate(() => JSON.stringify(window.__archway.shelf()));
  assert.doesNotMatch(projection, /Private Ogre|private-member/);
  // The bell stays still while the last change is being confirmed.
  await until(frame, () => !window.__archway.pending(), "rider confirmed");
  // A status line that changes just before the ring is no reason to refuse it.
  await page.evaluate(() => { document.getElementById("encounter-status").textContent = "Saved."; });
  await archwayApi(frame, "bell()");
  await page.waitForFunction(() => writes === 1);
  await hudIs(frame, "acting", "DM turn", "DM turn");
  await page.evaluate(() => {order.joined = false; adapter.sync();});
  await page.locator("#combat-scene").waitFor({state:"hidden"});
  assert.deepEqual(errors, []);
  console.log("Potion Archway player scene passed offline. Own fill only, companion vials, temp HP, masked turn, target, grimoire privacy, Actions and End turn.");
}
// R141: Skywell's own table. Things in the scene do the work of Classic's panels, so
// #scene-folio must stay shut and each request must reach the real room or sheet.
const lantern = (scene, name) => scene.locator('.float[aria-label^="' + name + '"]');
const tap = locator => locator.evaluate(node => node.click());
async function skywellDm({page, scene, board, state, writes, offerWrites, errors, scratch, player}) {
  const picture = async name => drawn && page.screenshot({path:path.join(scratch, name + ".png")});
  const bell = scene.locator('[data-action="end"]'), plaque = scene.locator("#plaque"), note = scene.locator("#note");
  const next = () => writes.filter(command => command.edit.kind === "next").length;
  await scene.locator("#shrine").waitFor();
  // The line starts with whoever is acting and runs back in turn order.
  assert.deepEqual(await scene.locator(".float").evaluateAll(list => list.map(node => node.getAttribute("aria-label").split(" · Acting")[0].split(" · Target")[0])),
    ["Aster", "Ogre · 1", "Ogre · 2", "Hollow"]);
  assert.deepEqual(await scene.locator(".float").evaluateAll(list => list.map(node => node.dataset.side)), ["friend", "foe", "foe", "foe"]);
  const marks = await scene.locator(".float").evaluateAll(list => list.map(node => node.dataset.crest));
  assert.equal(new Set(marks).size, 4, "no two lanterns share a mark: " + marks);
  // Damage and Reveal are on the plaque beside the lantern.
  await tap(lantern(scene, "Ogre · 2"));
  await plaque.filter({hasText:"Hidden from players"}).waitFor();
  assert.equal(await scene.locator(".float.aimed").count(), 1);
  // R163: a condition under a lantern explains itself and leaves the lantern alone, and so does one on the plaque.
  board.rows[2].enemy.conditions = "Prone";
  board.revision++;
  const card = scene.locator(".rule-card");
  for (const word of [lantern(scene, "Ogre · 2").locator(".rule-word"), plaque.locator(".rule-word")]) {
    await tap(word);
    await card.filter({hasText:"Can only crawl"}).waitFor();
    assert.equal(await plaque.isVisible(), true);
    await tap(card);
    await card.waitFor({state:"hidden"});
  }
  await scene.locator("#amount").fill("7");
  await plaque.locator('[data-edit="damage"]').click();
  await plaque.filter({hasText:/28\s*of 35/}).waitFor();
  assert.deepEqual([writes[0].edit.id, writes[0].edit.source, writes[0].edit.enemy.hp, writes[0].edit.enemy.notes], ["1", player.id, 28, "secret-notes"]);
  assert.equal(await lantern(scene, "Ogre · 2").getAttribute("data-fill"), "0.800");
  await plaque.locator('[data-sky="reveal"]').click();
  await plaque.filter({hasText:"Players see it"}).waitFor();
  await picture("skywell-plaque");
  // A player's turn is the player's to end.
  await tap(bell);
  await scene.locator("#notice").filter({hasText:"Aster rings the bell"}).waitFor();
  assert.equal(next(), 0);
  // The turn moves on: the target goes with it, and the monster's rules hang on the maple.
  board.rows[2].actions = {action:true, bonus:true, reaction:true, history:[], rules:[{id:"test", name:"Thunder",
    text:"Melee Attack Roll: +5, reach 5 ft. Hit: 9 (2d6 + 2) Thunder damage.", strikes:["test"], policy:{cost:"action", uses:null}, counter:{remaining:null}},
    {id:"breath", name:"Cold Breath", text:"Constitution Saving Throw: DC 19, each creature in a 60-foot Cone. Failure: 54 (12d8) Cold damage. Success: Half damage.",
      strikes:["breath"], policy:{cost:"action", uses:null}, counter:{remaining:null}}]};
  // R242: the first Ogre shares this turn.
  board.rows[1].with = "1";
  Object.assign(board, {current:"1", next:player.id, round:4, revision:board.revision + 1});
  await scene.locator('.float.active[aria-label^="Ogre · 2"]').waitFor({state:"attached"});
  assert.equal(await scene.locator(".float.aimed").count(), 0, "the last turn's target is cleared");
  assert.deepEqual(await scene.locator(".float.together").evaluateAll(list => list.map(node => node.querySelector(".actor-mark") && node.getAttribute("aria-label").slice(0, 8))), ["Ogre · 1"]);
  // The breath's note says its save, without the rules text.
  await scene.locator(".slip").filter({hasText:"Cold Breath"}).click();
  await note.getByText("DC 19 Constitution save, half if they save", {exact:true}).waitFor();
  assert.equal(await note.getByText("60-foot").count(), 0);
  await note.getByRole("button", {name:"Cancel"}).click();
  await note.waitFor({state:"hidden"});
  await scene.locator(".slip").filter({hasText:"Thunder"}).click();
  await note.filter({hasText:"Thunder"}).waitFor();
  assert.equal(await page.locator("#scene-folio").evaluate(node => node.open), false);
  await note.getByRole("button", {name:"Aster", exact:true}).click();
  await note.locator('[aria-pressed="true"]').filter({hasText:"Aster"}).waitFor();
  await note.getByRole("button", {name:"Hit", exact:true}).click();
  await note.locator('[aria-pressed="true"]').filter({hasText:/^Hit$/}).waitFor();
  await picture("skywell-form");
  await note.getByRole("button", {name:"Record action"}).click();
  await note.waitFor({state:"hidden"});
  const record = writes.find(command => command.edit.kind === "monster_action").edit.action;
  assert.deepEqual([record.kind, record.action.strikes[0].target, record.action.strikes[0].outcome], ["record", player.id, "hit"]);
  // A reply card waits at the fox's paws until it is read.
  await page.evaluate(() => {
    document.getElementById("dm-call-list").innerHTML = '<div class="dm-area"><strong>Aster casts Shield</strong><p>The attack misses.</p><button type="button" onclick="this.parentNode.remove();document.getElementById(\'dm-calls\').hidden=true">Noted</button></div>';
    document.getElementById("dm-calls").hidden = false;
  });
  await scene.locator("#note-spot").filter({hasText:"Aster casts Shield"}).waitFor();
  await tap(scene.locator("#note-spot"));
  await note.getByRole("button", {name:"Noted"}).click();
  await scene.locator("#note-spot").waitFor({state:"hidden"});
  assert.equal(await page.locator("#dm-calls").evaluate(node => node.hidden), true);
  // R242: a turn reminder is a note as well, without Classic's Stop reminding.
  await page.evaluate(() => {
    const list = document.getElementById("dm-reminders");
    list.innerHTML = '<li class="dm-concentration-check dm-reminder" data-id="regen/1"><span><strong>Troll: Regeneration</strong><small>It regains 15 HP.</small></span><div class="dm-reminder-actions"><button type="button" onclick="this.closest(\'li\').remove()">Regain 15</button><button type="button" class="dm-reminder-mute">Stop reminding</button></div></li>';
    list.hidden = false;
  });
  await scene.locator("#note-spot").filter({hasText:"Troll: Regeneration"}).waitFor();
  await tap(scene.locator("#note-spot"));
  await note.getByText("It regains 15 HP.", {exact:true}).waitFor();
  assert.equal(await note.getByText("Stop reminding").count(), 0);
  await note.getByRole("button", {name:"Regain 15"}).click();
  await scene.locator("#note-spot").waitFor({state:"hidden"});
  // Turn order and history share the scroll.
  await tap(scene.locator("#round"));
  assert.equal(await scene.locator(".entry").count(), 4);
  await scene.locator('[data-tab="history"]').click();
  assert.equal(await page.locator("#scene-folio").evaluate(node => node.open), false);
  await scene.locator('[data-action="close"]').click();
  await bell.evaluate(node => { node.click(); node.click(); });
  await scene.locator('.float.active[aria-label^="Aster"]').waitFor({state:"attached"});
  assert.equal(next(), 1);
  // With every enemy down, the bell ends the fight even on a player's turn. The tale follows on the scroll.
  board.rows[2].enemy.hp = 0;
  Object.assign(board, {revision:board.revision + 1, log:[
    {kind:"damage", round:5, by:{name:"Aster", member_id:"guest"}, to:{name:"Ogre", id:"1", enemy:true}, amount:12, what:"Longsword"},
    {kind:"down", round:5, who:{name:"Ogre"}, by:{name:"Aster", member_id:"guest"}}]});
  await scene.locator('[data-action="end"][aria-label*="End the fight"]').waitFor({state:"attached"});
  await tap(bell);
  await scene.locator(".tale").filter({hasText:"Heaviest blow: Aster, 12 with Longsword"}).waitFor();
  await picture("skywell-tale");
  await scene.locator('[data-kind="long"]').click();
  for (const limit = Date.now() + 20000; !offerWrites.length;) {
    if (Date.now() > limit) throw new Error("Timed out: long rest");
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.deepEqual(offerWrites[0].command.effect, {kind:"rest", amount:"long"});
  state.ended = true;
  await page.locator("#combat-scene").waitFor({state:"hidden"});
  assert.deepEqual(errors, []);
  console.log("Skywell DM table passed. Marks, plaque damage and reveal, bell, cleared target, slips, notes, scroll, tale and rest.");
}
// R242: what Classic reminds a player of arrives as notes, each with only its own words.
async function skywellReminders(page, scene, note) {
  const read = async title => {
    const spot = scene.locator("#note-spot").filter({hasText:title});
    await spot.waitFor();
    await tap(spot);
    await note.filter({hasText:title}).waitFor();
  };
  const gone = () => scene.locator("#note-spot").waitFor({state:"hidden"});
  // A line with nothing to press can be set aside, and comes back another turn.
  const upNext = lines => page.evaluate(lines => {
    const host = document.getElementById("up-next-notes");
    host.replaceChildren(...lines.flatMap(([label, text]) => [Object.assign(document.createElement("dt"), {textContent:label}), Object.assign(document.createElement("dd"), {textContent:text})]));
    host.hidden = !lines.length;
    document.getElementById("party-encounter").hidden = false;
    adapter.sync();
  }, lines);
  await upNext([["Rage", "attack to keep it"]]);
  await read("You’re up next");
  await note.getByText("Rage: attack to keep it", {exact:true}).waitFor();
  await note.getByRole("button", {name:"Let it drift away"}).click();
  await gone();
  await upNext([]);
  await upNext([["Bonus action", "Misty Step"]]);
  await scene.locator("#note-spot").filter({hasText:"You’re up next"}).waitFor();
  await upNext([]);
  await gone();
  // At 0 HP with a way to stay up. A resistance that was already counted sends no note.
  await page.evaluate(() => {
    const panel = Object.assign(document.createElement("div"), {id:"hit-reminders", className:"hit-reminders"});
    panel.dataset.id = "hit:1";
    panel.dataset.quiet = "";
    panel.innerHTML = '<div class="hit-reminder-actions"><button type="button">Take all 20</button></div>';
    document.getElementById("party-offer-rail").after(panel);
    adapter.sync();
  });
  await scene.locator("body").evaluate(() => new Promise(resolve => setTimeout(resolve, 500)));
  assert.equal(await scene.locator("body").evaluate(() => view.letters.some(letter => letter.id.startsWith("p:hit"))), false);
  await page.locator("#hit-reminders").evaluate(panel => {
    panel.dataset.id = "hit:2";
    panel.removeAttribute("data-quiet");
    panel.innerHTML = '<p class="hit-reminder-note">You can still stay up:</p><div class="hit-reminder-actions"><button type="button" class="party-offer-accept" onclick="window.stayed=true;this.closest(\'#hit-reminders\').hidden=true">Death Ward · stay at 1 HP</button></div>';
    adapter.sync();
  });
  await read("Stay on your feet?");
  await note.getByRole("button", {name:"Death Ward · stay at 1 HP"}).click();
  await page.waitForFunction(() => window.stayed === true);
  await gone();
  // What helps a concentration check is on its note.
  await page.evaluate(() => {
    document.getElementById("concentration-save-prompt").textContent = "Constitution save DC 10 · 9 damage";
    document.getElementById("concentration-reminder-bonus").textContent = "Your Constitution save: +1";
    const helps = document.getElementById("concentration-reminder-helps");
    helps.innerHTML = '<span data-notes="helps"><b>Helps</b> Bless: +1d4</span>';
    helps.hidden = document.getElementById("concentration-save").hidden = false;
    adapter.sync();
  });
  await read("Constitution save DC 10");
  await note.getByText("Your Constitution save: +1", {exact:true}).waitFor();
  await note.getByText("Helps · Bless: +1d4", {exact:true}).waitFor();
  await page.evaluate(() => { document.getElementById("concentration-save").hidden = true; adapter.sync(); });
  await gone();
}
async function skywellPlayer(page, errors) {
  const scene = page.frameLocator("#combat-scene iframe"), note = scene.locator("#note"), plaque = scene.locator("#plaque");
  const picture = async name => drawn && page.screenshot({path:path.resolve(__dirname, "../target/tmp/scenes-work", name + ".png")});
  await switchScene(page, "#settings", "skywell");
  await scene.locator("#shrine").waitFor();
  await lantern(scene, "Aster").locator(".you").waitFor({state:"attached"});
  // Only the player's own things show numbers.
  assert.equal(await lantern(scene, "Brannoc").locator(".life").count(), 0);
  await tap(lantern(scene, "Brannoc"));
  await scene.locator(".float.aimed").waitFor({state:"attached"});
  // Own HP goes through the sheet's HP box.
  await tap(lantern(scene, "Aster"));
  for (const kind of ["damage", "heal"]) {
    await scene.locator("#amount").fill("7");
    await plaque.locator('[data-edit="' + kind + '"]').click();
    await page.waitForFunction(count => window.hpOps?.length === count, kind === "damage" ? 1 : 2);
  }
  assert.deepEqual(await page.evaluate(() => window.hpOps), [["damage", "7"], ["heal", "7"]]);
  await plaque.locator('[data-sky="slips-of"]').click();
  await scene.locator(".slip").filter({hasText:"Starfall"}).waitFor();
  assert.equal(await scene.locator(".slip").filter({hasText:"Water Walk"}).count(), 0, "unprepared spells stay away");
  await picture("skywell-slips");
  await page.setViewportSize({width:390, height:844});
  assert.ok(await scene.locator("#slips").evaluate(node => node.scrollWidth <= node.clientWidth + 1), "slips fit a phone");
  await page.setViewportSize({width:1280, height:720});
  await scene.locator('[data-sky="slip-tab"]').click();
  await scene.locator(".told").filter({hasText:"Stealth"}).waitFor();
  await scene.locator('[data-sky="slip-tab"]').click();
  // A cast form comes to hand as a note and sends the real cast.
  await scene.locator(".slip").filter({hasText:"Mending Light"}).click();
  await note.locator('input[type="text"]').first().waitFor();
  assert.ok(await page.locator("#cast-dialog").evaluate(node => node.open && node.classList.contains("scene-ghost")));
  await note.getByLabel("HP per selected target").fill("8");
  await picture("skywell-cast");
  await note.getByRole("button", {name:"Confirm cast"}).click();
  await page.locator("#cast-dialog").waitFor({state:"hidden"});
  await note.waitFor({state:"hidden"});
  assert.equal(await page.evaluate(() => Object.values(previewEncounter.delivery().outbox).length), 1);
  assert.match(await page.evaluate(() => JSON.stringify(previewEncounter.delivery().outbox)), /private-member/);
  // A save waits at the fox's paws. Putting the note back leaves it unanswered.
  await page.locator("#party-saves").evaluate(node => {
    node.innerHTML = '<form class="party-card"><strong>Dexterity save, DC 13</strong><button type="button" onclick="this.closest(\'#party-saves\').hidden=true">Save succeeded</button><button type="button">Save failed</button></form>';
    node.hidden = false;
  });
  const spot = scene.locator("#note-spot").filter({hasText:"Dexterity save"});
  await spot.waitFor();
  await tap(spot);
  await note.waitFor();
  await picture("skywell-save");
  await page.keyboard.press("Escape");
  await note.waitFor({state:"hidden"});
  assert.equal(await page.locator("#party-saves").evaluate(node => node.hidden), false);
  await spot.waitFor();
  await tap(spot);
  await note.getByRole("button", {name:"Save succeeded"}).click();
  await spot.waitFor({state:"hidden"});
  assert.equal(await page.locator("#party-saves").evaluate(node => node.hidden), true);
  assert.equal(await page.locator("#scene-folio").evaluate(node => node.open), false);
  await skywellReminders(page, scene, note);
  const seen = await scene.locator("body").evaluate(() => view);
  assert.doesNotMatch(JSON.stringify(seen), /Private Ogre|private-member|private-notes|"hp":51|"hp":59/);
  // Their own ability text travels only on the pages a scene can read (R143).
  assert.doesNotMatch(JSON.stringify({...seen, pages:undefined}), /private spell/);
  const bell = scene.locator('[data-action="end"]');
  await bell.evaluate(node => { node.click(); node.click(); });
  await scene.locator('.float.active[aria-label^="DM turn"]').waitFor({state:"attached"});
  assert.equal(await page.evaluate(() => writes), 1);
  assert.equal(await scene.locator(".float.aimed").count(), 0, "the target goes with the turn");
  assert.equal(await bell.isDisabled(), true);
  await page.evaluate(() => { order.joined = false; adapter.sync(); });
  await page.locator("#combat-scene").waitFor({state:"hidden"});
  assert.deepEqual(errors, []);
  console.log("Skywell player table passed. Own HP, slips, checks, cast form, save note, privacy and the bell.");
}
async function switchScene(page, settings, id) {
  await page.locator(settings).click();
  // The scenes are on the Settings window's last page (R230).
  const screen = page.locator("[id$=settings-tab-screen]");
  if (await screen.count()) await screen.click();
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
    page.setDefaultTimeout(/--webgl|--archway/.test(process.argv.join(" ")) ? skywellWebgl ? 30000 : 90000 : 12000);
    if ((process.argv.includes("--archway") || skywellWebgl) && !drawn) await page.addInitScript(skipDrawing);
    fs.mkdirSync(path.resolve(__dirname, "../target/tmp/scenes-work"), {recursive:true});
    const errors = [];
    page.on("pageerror", error => { errors.push(error.message); console.error(error.stack?.slice(0,700)); });
    const spells = [
      ["Mending Light","data-healing-cast"],
      ["Starfall",'data-spell-save="dexterity half" data-save-dc="14" data-base-damage="2d6" data-spell-area="cone 15"'],
      ["Shield",'data-incoming-events="attack" data-spell-effect="shield"'],["Water Walk",""],["Misty Step",""]
    ];
    const fixture = `<!doctype html><head><meta charset="utf-8"><style>${read("src/combat/sheet.css")}${read("src/combat/fonts.css")}${read("src/combat/theme.css")}</style>${bundle}</head><body data-profile="scene-test">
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
        </article>`).join("")}
        <article class="option-row" data-pin="cannon"><span class="option-title">Eldritch Cannon</span>
          <div class="option-execute" data-turn-cost="action"><select data-summon-variant><option value="P">Protector</option></select><button data-summon-create>Create cannon</button><button data-feature-use hidden>Activate</button></div>
          <div class="option-body"><p data-kind="Feature">Feature</p><dl><div><dt>Range</dt><dd>60 feet</dd></div><div><dt>Source</dt><dd>Test book</dd></div></dl>
            <div class="description"><p>You can summon a cannon.</p><ul><li>One at a time.</li></ul>${"<p>It obeys you and takes its turn with yours, as long as you stay near.</p>".repeat(16)}</div></div></article></div>
      <ul class="ability-score-list">${["Strength","Dexterity"].map((name, i) => `<li><button type="button" data-check="${name.slice(0,3).toLowerCase()}"><span>${name}</span><small>12</small><strong>+${i}</strong></button></li>`).join("")}</ul>
      <ul>${["Strength","Dexterity"].map((name, i) => `<li><button type="button"><span>${name}</span><strong data-glance-save="${name.slice(0,3).toLowerCase()}">+${i + 2}</strong></button></li>`).join("")}</ul>
      <div data-hp-quick><input type="number" data-hp-amount>${["damage","heal"].map(op => `<button type="button" data-hp-op="${op}" onclick="(window.hpOps||=[]).push(['${op}',this.parentNode.querySelector('input').value])">${op}</button>`).join("")}</div>
      <section id="roll-skills"><details data-roll-name="Stealth"><summary><span>Stealth</span><strong>+5</strong></summary></details></section>
      <div class="death-saves" data-death-saves hidden><div class="death-save-head"><strong>Death saves</strong><button type="button" data-death-save="stable">Stabilized</button></div>
        <div class="death-save-marks"><span class="death-save-tally"><span class="death-save-label">Successes</span><span data-death-marks="success" role="img" aria-label="1 of 3 successes"></span></span></div>
        <div class="death-save-actions"><button type="button" data-death-save="success" onclick="this.closest('[data-death-saves]').hidden=true">Success</button><button type="button" data-death-save="failure">Failure</button></div></div>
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
        rows:[{id:"owner",key:"owner",name:"Aster",score:17,member_id:"me",shared:["Pip"],companions:[{name:"Pip",local_id:8,initiative:null}],companion_rows:{"8":"pet"}},
          {id:"foe",key:"party:foe",name:"DM turn",score:null,enemy:{hp:59,name:"Private Ogre"}},
          {id:"foe2",key:"party:foe2",name:"DM turn",score:null},
          {id:"moth",key:"companion:7",name:"Opal moth",score:6,member_id:"me"},
          {id:"guest",key:"party:guest",name:"Brannoc",score:2,member_id:"private-member",shared:["Nib"],hp:51}]};
      const snapshot = previewEncounter.current();
      snapshot.progress = {...previewEncounter.emptyProgress(),used:{"Spell slot:1":1},current:"owner",partyClock:{separate:[7]}};
      snapshot.companions = {sequence:8,seen:[],cards:[{id:7,currentHp:3,maxHp:3,notes:"private-notes"},{id:8,name:"Pip",currentHp:4,maxHp:6,temporary:2}]};
      localStorage.setItem("aurora-combat-encounter-v1:scene-test", JSON.stringify(snapshot));
      const encounterTracker = {ownerName:"Aster",hp:state=>({current:state.progress.hp?.current ?? 21,max:26,temporary:3}),
        damageOwner:(state,amount)=>state.progress.hp={current:21-amount,changed:true},resources:()=>[{key:"Rage",name:"Rage",capacity:2},{key:"Spell slot:1",name:"Level 1 slots",capacity:4}],
        spendResource:(state,key)=>++state.progress.used[key]<=4};
      const deathSaves = {damaged:()=>""};
      const combatTools = {originOf:()=>null,noteSpellAttack:()=>{},noteHitSpell:()=>{}};
      const layoutPreferences = {pinnedResources:()=>["Spell slot:1"]};
      const sheetSettings = {get:key=>key==="trackActions"};
      const partyInitiative = {reconnecting:()=>false,templates:{available:()=>true,targets:()=>order.rows.filter(row=>row.score!=null),hiddenEnemies:()=>false,mapLinked:()=>true,logCast:async()=>{},logHp:()=>{}}};
      const fired = [], created = [];
      const playbook = {isPrepared:key=>key!=="Water Walk", followupReason:()=>fired.length?"Used this turn":"",
        followups:()=>[{key:"cannon:8",name:"Eldritch Cannon: Protector",companion:8,variant:"protector",roll:"1d8",detail:"Allies within 10 feet gain temporary hit points."}],
        followupButton:action=>Object.assign(document.createElement("button"),{onclick:()=>{fired.push(action.key);document.dispatchEvent(new Event("preview-encounter-change"));}})};
      const companionControls={available:()=>true,createCannon:id=>created.push(id)};
      const effectControls = {entries:()=>[],lastRound:()=>false,spellParticipants:()=>new Map(),recordShield:state=>state.progress.shield=true};
      const turnNotes = {acted:()=>{},cast:()=>{}};
      const hitReminders = {cast:()=>{},arrive:(state,taken)=>({taken}),land:()=>false};
      const saveNotes = {show:()=>{},swing:()=>({swing:0,why:""})};
      const beastShape = {burst:()=>null};
      const buffReminders = {quarry:()=>null,keepRage:()=>{}};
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
    if (skywellWebgl) return await skywellPlayer(page, errors);
    const pool = page.frameLocator("#combat-scene iframe");
    const action = name => pool.locator('[data-action="' + name + '"]');
    const waitVitals = (selector, text) => pool.locator(selector).filter({hasText:text})
      .waitFor();
    await page.locator("#settings").click();
    await page.locator("#scene-settings select").selectOption(sceneId);
    await page.locator("#scene-settings button").click();
    await pool.locator(".float").nth(3).click();
    await waitVitals("#target", "Brannoc");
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
    // Skywell hangs the player's own abilities on the maple (R141).
    if (sceneId !== "skywell") assert.doesNotMatch(projection, /Mending Light/);
    assert.doesNotMatch(projection, /Private Ogre|private-member|private-notes|"hp":51|"hp":59/);
    assert.doesNotMatch(JSON.stringify({...JSON.parse(projection), pages:undefined}), /private spell/);
    await pool.locator("body").evaluate(()=>window.resumeMarker = "same frame");
    await action("sheet").click();
    await page.waitForFunction(() => opened === 1);
    await page.locator("#scene-open").click();
    assert.equal(await pool.locator("body").evaluate(()=>window.resumeMarker),"same frame");
    await pool.locator("#scroll").waitFor({state:"hidden"});
    await action("end").evaluate(button => {button.click();button.click();});
    await waitVitals("#actor", "DM turn");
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
    assert.equal(await pool.locator('.float[aria-label^="DM turn"]').first().isDisabled(),true);
    await page.evaluate(()=>{
      questions.questions.push({window:{id:"test-hit",version:1},question:"attack"});
      windows.render(questions);
    });
    await pool.locator("#attention").click();
    await folio.getByLabel("Answer",{exact:true}).selectOption("miss");
    await folio.getByLabel("Use reaction").selectOption({index:1});
    await close.click();
    await pool.locator("#attention").click();
    assert.equal(await folio.getByLabel("Answer",{exact:true}).inputValue(),"miss");
    await folio.getByRole("button",{name:"Send reply"}).click();
    await page.waitForFunction(()=>replies.length===2);
    assert.deepEqual(await page.evaluate(()=>replies.map(r=>r.kind)),["check","reply"]);
    assert.deepEqual(await page.evaluate(()=>replies[1].reply),{answer:"miss",reacted:true});
    assert.deepEqual(await page.evaluate(()=>{
      const p = previewEncounter.current().progress;
      return [p.shield,p.economyUsed.owner.reaction,p.used["Spell slot:1"]];
    }),[true,true,3]);
    await close.click();
    // Back in its own place, just above the reaction calls on the Encounter rail.
    assert.equal(await page.locator(".party-questions + #party-calls").count(),1);
    await page.evaluate(() => {order.current="moth";adapter.sync();});
    await waitVitals("#actor", "Opal moth");
    assert.equal(await action("end").isEnabled(), true);
    await page.evaluate(() => {
      order.rows.push({id:"e2",name:"Elder Treant Guard 2",score:1},{id:"e1",name:"Elder Treant Guard 1",score:1});
      order.revision++;
      adapter.sync();
    });
    const guard = pool.locator('.float[aria-label^="Elder Treant Guard 2"]');
    assert.match(await guard.locator(".caption").innerText(),/… 2$/);
    await guard.click();
    await waitVitals("#target", "Elder Treant Guard 2");
    await page.evaluate(()=>{
      order.rows.reverse();
      Object.assign(order.rows.find(r=>r.id==="e2"),{name:"DM turn",score:null});
      order.revision++;
      adapter.sync();
    });
    await waitVitals("#target", "Select a lantern");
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

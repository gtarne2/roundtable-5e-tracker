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
const bundle = buildScenes();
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
  const webgl = process.argv.includes("--webgl");
  const scratch = path.resolve(__dirname, "../target/tmp/scenes-work");
  if (webgl) fs.mkdirSync(scratch, {recursive:true});
  const browser = await chromium.launch({
    executablePath:process.env.AURORA_TEST_CHROME || undefined,
    args:webgl ? ["--enable-unsafe-swiftshader"] : ["--disable-webgl"]
  });
  const page = await browser.newPage({viewport:{width:1440, height:810}, reducedMotion:"reduce"});
  page.setDefaultTimeout(webgl ? 90000 : 7000);
  const errors = [];
  page.on("pageerror", error => { errors.push(error.message); console.error(error.stack?.slice(0,650)); });
  page.on("console", msg => { if (msg.type() === "error" && !msg.text().includes("409 (Conflict)")) errors.push(msg.text().slice(0,300)); });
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
    await scene.locator(".float").nth(2).click();
    await wait("#target", "Ogre · 2");
    await action("order").click();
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
    await scene.locator("body").evaluate(() => port.postMessage({type:"request", action:"next", serial:serial-1, id:view.acting}));
    await wait("#notice", "order changed");
    assert.equal(writes.length, committed);
    await action("end").evaluate(button => { button.click(); button.click(); });
    await wait("#actor","Ogre · 2");
    await wait("#round","04");
    assert.equal(writes.filter(c => c.edit.kind === "next").length, 1);
    assert.equal(await page.locator("#dm-round").textContent(), "Round 4");
    await action("inspect-actor").click();
    await action("card").click();
    await page.locator("#combat-scene").waitFor({state:"hidden"});
    assert.equal(await page.locator("#dm-order").inputValue(), "1");
    assert.equal(await page.locator("iframe").count(), 0);
    const before = writes.length;
    board.rows.push(...Array.from({length:24}, (_, i) => enemy("extra" + i, 20)));
    board.revision++;
    await page.locator("#scene-open").click();
    await wait("#range", "/ 28");
    await wait("#target", "Ogre · 2");
    await action("order").click();
    assert.equal(await scene.locator(".entry").count(), 28);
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
    state.ended = true;
    await page.locator("#combat-scene").waitFor({state:"hidden"});
    assert.equal(writes.length, before);
    assert.deepEqual(errors, []);
    console.log("DM scene passed. Empty room, live updates, consent, HP, reveal, rejection, next, 28 rows, return and shutdown.");
  } catch (error) {
    console.error(await page.locator(".party-feedback,.party-status,#dm-initiative-status").allTextContents());
    throw error;
  } finally {
    await browser.close();
  }
}
async function runPlayer() {
  const browser = await chromium.launch({
    executablePath:process.env.AURORA_TEST_CHROME || undefined, args:["--disable-webgl"]
  });
  try {
    const page = await browser.newPage({viewport:{width:1280,height:720}, reducedMotion:"reduce"});
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on("pageerror", error => { errors.push(error.message); console.error(error.stack?.slice(0,700)); });
    const fixture = `<!doctype html><head>${bundle}</head><body>
      <button id="settings" data-dialog="sheet-settings" onclick="document.querySelector('dialog').showModal()">Settings</button>
      ${read("src/combat/settings.html")}
      <p id="party-saves" hidden></p>
      <script>
      const order = {id:"fight",revision:2,joined:true,running:true,round:2,current:"owner",next:"foe",
        rows:[{id:"owner",key:"owner",name:"Aster",score:17},
          {id:"foe",key:"party:foe",name:"DM turn",score:null,enemy:{hp:59,name:"Private Ogre"}},
          {id:"moth",key:"companion:7",name:"Opal moth",score:6},
          {id:"guest",key:"party:guest",name:"Brannoc",score:2,member_id:"private-member",hp:51}]};
      const snapshot = {progress:{used:{spell:1}},companions:{cards:[{id:7,currentHp:3,maxHp:3,notes:"private-notes"}]}};
      const previewEncounter = {current:()=>snapshot};
      const encounterTracker = {hp:()=>({current:21,max:26}),resources:()=>[{key:"spell",name:"Level 1 slots",capacity:4}]};
      const layoutPreferences = {pinnedResources:()=>["spell"]};
      const turnReady = id => id === order.current && ["owner","moth"].includes(id);
      let writes = 0, opened = 0;
      document.addEventListener("roundtable-combat", () => opened++);
      const adapter = window.connectPlayerScene({board:()=>order, turnReady, busy:()=>false,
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
    const pool = page.frameLocator("#combat-scene iframe");
    const action = name => pool.locator('[data-action="' + name + '"]');
    await page.locator("#settings").click();
    await page.locator("#scene-settings select").selectOption("wishing-pool");
    await page.locator("#scene-settings button").click();
    await pool.locator("#actor button").click();
    await pool.locator("#sheet").filter({hasText:"21 / 26 HP"}).waitFor();
    await pool.locator(".resources").filter({hasText:"3 / 4"}).waitFor();
    const projection = await pool.locator("body").evaluate(() => JSON.stringify(view));
    assert.doesNotMatch(projection, /Private Ogre|private-member|private-notes|"hp":51|"hp":59/);
    await action("sheet").click();
    await page.waitForFunction(() => opened === 1);
    await page.locator("#scene-open").click();
    await action("end").evaluate(button => {button.click();button.click();});
    await pool.locator("#actor").filter({hasText:"DM turn"}).waitFor();
    assert.equal(await action("end").isDisabled(), true);
    assert.equal(await page.evaluate(() => writes), 1);
    await page.locator("#party-saves").evaluate(node => {node.hidden=false;});
    await pool.locator("#attention").filter({hasText:"Response needed"}).waitFor();
    await pool.locator("#attention").click();
    await page.waitForFunction(() => opened === 2);
    await page.evaluate(() => {order.current="moth";adapter.sync();});
    await page.locator("#scene-open").click();
    await pool.locator("#actor").filter({hasText:"Opal moth"}).waitFor();
    assert.equal(await action("end").isEnabled(), true);
    await page.evaluate(() => {order.joined=false;adapter.sync();});
    await page.locator("#combat-scene").waitFor({state:"hidden"});
    assert.deepEqual(errors, []);
    console.log("Joined-player scene passed. Own HP and slots, privacy, Combat handoff, prompts, End Turn and companion eligibility.");
  } finally {
    await browser.close();
  }
}
(process.argv.includes("--player") ? runPlayer() : run()).catch(error => { console.error(error.message.slice(0,900), error.stack.split("\n").at(-1)); process.exitCode = 1; });

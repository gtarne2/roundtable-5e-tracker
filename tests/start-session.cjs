// R250 to R254: a game night's setup. Start session brings the DM's room back, players find it at a
// new address, Open map links Owlbear without a code, the projector window opens on its own profile,
// and prepared fights wait with a Load button. R268: players pick the game from a list or type a code.
//
//   cargo build --bins && node tests/start-session.cjs
//
// The helpers, the dashboard and the extension's connection code are real. Owlbear is a stand-in.
// SESSION_SHOTS=<folder> saves screenshots, and AURORA_PARTY picks another built helper.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const {execFileSync, spawn, spawnSync} = require("node:child_process");
const {createInterface} = require("node:readline");
const {once} = require("node:events");
const {pathToFileURL} = require("node:url");
const {setTimeout: delay} = require("node:timers/promises");
const {chromium} = require("playwright");

const root = path.resolve(__dirname, "..");
const bin = process.env.AURORA_PARTY || path.join(process.env.CARGO_TARGET_DIR || path.join(root, "target"), "debug", "aurora-party");
const shots = process.env.SESSION_SHOTS;
if (shots) fs.mkdirSync(shots, {recursive: true});
const OWLBEAR = "https://www.owlbear.rodeo", EXT = "https://gtarne2.github.io/roundtable-5e-tracker";
const lan = Object.values(os.networkInterfaces()).flat().find(a => a.family === "IPv4" && !a.internal)?.address;

async function until(what, test, tries = 150) {
  for (let i = 0; i < tries; i++) {
    const value = await test();
    if (value) return value;
    await delay(100);
  }
  throw new Error("Timed out: " + what);
}

const running = new Set();
/** A helper as the launcher starts it: one line in, one line out, gone when the pipe closes. */
async function helper(data, options, env = {}) {
  const child = spawn(bin, ["serve"], {env: {...process.env, HOME: data, XDG_DATA_HOME: data, LOCALAPPDATA: data, ...env}, stdio: ["pipe", "pipe", "inherit"]});
  running.add(child);
  child.stdin.write(JSON.stringify(options) + "\n");
  const [line] = await Promise.race([once(createInterface({input: child.stdout}), "line"),
    once(child, "exit").then(() => { throw new Error("The helper stopped before it was ready"); })]);
  const {url} = JSON.parse(line);
  const call = async (action, body) => {
    const response = await fetch(url + "/" + action, {method: "POST", headers: {Origin: "null"}, body: body && JSON.stringify(body)});
    if (!response.ok) throw new Error(action + ": " + await response.text());
    return response.json();
  };
  const stop = async () => { const gone = once(child, "exit"); child.stdin.end(); child.kill(); await gone; running.delete(child); };
  return {url, call, stop};
}
const session = (data, binds, env) => helper(data, {mode: "session", profile: "dm", name: "DM", binds}, env);

/** The dashboard page, put together from the same files the launchers use. */
function dashboard(url, folder) {
  const rust = fs.readFileSync(path.join(root, "src/bin/party_runtime/host.rs"), "utf8");
  const page = rust.slice(rust.indexOf("fn dashboard("), rust.indexOf("struct Address"));
  const list = part => [...part.matchAll(/(launcher|sheet)!\("([^"]+)"\)/g)]
    .map(([, kind, name]) => fs.readFileSync(path.join(root, kind === "launcher" ? "launcher" : "src/combat", name), "utf8"));
  const [styles, rest] = page.split("let scripts");
  const [scripts] = rest.split("format!(");
  const html = fs.readFileSync(path.join(root, "launcher/dm-dashboard.html"), "utf8");
  const file = path.join(folder, "dashboard.html");
  fs.writeFileSync(file, `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>DM dashboard</title><style>${list(styles).join("")}</style></head>`
    + `<body data-party-lobby="true" data-party-url="${url}" data-refresh-url="">${html}<script>${list(scripts).join("\n")}</script></body></html>`);
  return pathToFileURL(file).href;
}

async function rooms(data, folder) {
  let dm = await session(data, ["127.0.0.1"]);
  const first = await dm.call("state");
  assert.equal(first.network, "none", "a computer with no network says so");
  const {invite} = await dm.call("invite");
  const join = {mode: "join", profile: "sheet:lark", name: "Lark", invite};
  const player = await helper(path.join(folder, "player"), join);
  await until("Lark joins", async () => (await dm.call("state")).members.some(m => m.name === "Lark" && m.online));

  await dm.stop();
  dm = await session(data, lan ? [lan] : ["127.0.0.1"]);
  const again = await dm.call("state");
  assert.equal(again.room_id, first.room_id, "the same room comes back");
  assert.equal((await dm.call("long_invite")).invite === invite, !lan, "only the address in the invitation changes");
  if (lan) {
    assert.equal(again.network, "moved");
    // R253: the open sheet, and a newcomer holding last week's invitation, both find the new address.
    await until("Lark finds the DM", async () => (await dm.call("state")).members.some(m => m.name === "Lark" && m.online), 300);
    const late = await helper(path.join(folder, "late"), {...join, profile: "sheet:late", name: "Late"});
    await until("the old invitation works", async () => (await dm.call("state")).members.some(m => m.name === "Late" && m.online));
    await late.stop();
  }
  await player.stop();
  await dm.stop();

  // On the network it knows, a session says nothing, whichever address comes first.
  dm = await session(data, ["127.0.0.1", ...(lan ? [lan] : [])]);
  if (lan) assert.equal((await dm.call("state")).network, null);
  // An ended room doesn't come back.
  await dm.call("end");
  await dm.stop();
  dm = await session(data, ["127.0.0.1"]);
  assert.notEqual((await dm.call("state")).room_id, first.room_id, "a new room after the old one ended");
  await dm.stop();
}

/** The open games as the launcher's Join a party window gets them. */
const games = () => JSON.parse(execFileSync(bin, ["rooms", ...(process.platform === "win32" ? [lan] : [])], {encoding: "utf8"}));

// R268: nobody pastes a long invitation. A player picks the game and the DM lets them in, or types a short code.
async function door(data, folder, browser) {
  if (!lan) return console.log("No network here, so the list of games was not tried.");
  const dm = await session(data, [lan]);
  const {room_id} = await dm.call("state");
  const [game] = games();
  assert(game?.game, "the game is on the list");
  assert.equal(game.game, (await dm.call("state")).game, "under the name the DM sees");
  const {secret, room} = JSON.parse(Buffer.from(game.invite.replace("aurora-party.", ""), "base64url"));
  assert.equal(room, room_id);
  assert(/^[0-]+$/.test(secret), "the list gives no secret away");

  const page = await browser.newPage(shots ? {viewport: null} : {viewport: {width: 1440, height: 900}});
  await page.goto(dashboard(dm.url, folder));
  const bar = page.locator("#dm-knocks"), joined = async name => (await dm.call("state")).members.some(m => m.name === name && m.online);
  const join = (name, invite) => helper(path.join(folder, "door-" + name), {mode: "join", profile: "sheet:" + name, name, invite});
  const lark = await join("Lark", game.invite), rook = await join("Rook", game.invite);
  const waits = (await lark.call("state")).state;
  assert.match(waits, /^Waiting for your DM to let you in\. Your number is \d{4}\.$/);
  await bar.getByText("Lark wants to join. Does their sheet say " + waits.match(/\d{4}/)[0]).waitFor();
  await bar.getByText("Rook wants to join").waitFor();
  assert(!await joined("Lark"), "nobody gets in by themselves");
  if (shots) { await delay(500); await page.screenshot({path: path.join(shots, "5-door.png")}); }
  await bar.getByRole("button", {name: "Let Lark in"}).click();
  await until("Lark is in", () => joined("Lark"));
  await until("Lark's sheet knows", async () => (await lark.call("state")).state === "Joined");
  await bar.getByRole("button", {name: "Keep Rook out"}).click();
  await until("Rook hears no", async () => /didn't let you in/.test((await rook.call("state")).state));
  await until("nobody waits any more", async () => !await bar.locator("p").count());
  assert(!await joined("Rook"));
  await rook.stop();
  // Someone who gives up stops asking. Someone who was in needs no second yes.
  const wren = await join("Wren", game.invite);
  await bar.getByText("Wren wants to join").waitFor();
  await wren.call("leave");
  await bar.getByText("Wren wants to join").waitFor({state: "detached"});
  await wren.stop();
  await lark.stop();
  const back = await join("Lark", game.invite);
  assert.equal((await back.call("state")).role, "guest");
  await until("Lark comes back", async () => (await back.call("state")).state === "Joined");
  await back.stop();
  const resumed = await helper(path.join(folder, "door-Lark"), {mode: "resume", profile: "sheet:Lark", name: ""});
  await until("Rejoin last party works", async () => (await resumed.call("state")).state === "Joined");
  await resumed.stop();

  // The short code needs no yes.
  const {invite} = await dm.call("invite");
  assert.match(invite, /^[0-9A-Z]{4}(-[0-9A-Z]{4}){3}$/);
  const finch = await join("Finch", "join with " + invite.toLowerCase() + " tonight");
  await until("the code lets Finch in", () => joined("Finch"));
  await finch.stop();
  const long = (await dm.call("long_invite")).invite;
  const swift = await join("Swift", long);
  await until("so does the long invitation", () => joined("Swift"));
  await swift.stop();

  // R271: a removed player can't come back with the code they had.
  const {member_id} = (await dm.call("state")).members.find(m => m.name === "Swift");
  await dm.call("remove_member", member_id);
  assert.notEqual((await dm.call("invite")).invite, invite, "removing a player replaces the code");
  await dm.call("rotate");
  const fresh = (await dm.call("invite")).invite;
  assert.notEqual(fresh, invite);
  // Helpers say why on stderr, so ask one directly.
  const refusal = code => spawnSync(bin, ["serve"], {encoding: "utf8", timeout: 20_000, env: {...process.env, HOME: folder, XDG_DATA_HOME: folder, LOCALAPPDATA: folder},
    input: JSON.stringify({mode: "join", profile: "sheet:late", name: "Late", invite: code}) + "\n"}).stderr;
  assert.match(refusal(invite), /That code doesn't work/, "a replaced code is over");
  for (let guess = 0; guess < 4; guess++) refusal(invite);
  assert.match(refusal(fresh), /Too many wrong codes/, "nobody gets to keep guessing");
  await dm.call("seal");
  assert.deepEqual(games(), [], "a closed game is off the list");
  await page.close();
  await dm.stop();
  for (const dead of [invite, fresh]) assert.match(refusal(dead), /Nobody answered that code/);
}

async function map(data, folder, browser) {
  // The projector's browser: a stand-in that writes down how it was started and stays open.
  const log = path.join(folder, "browser.txt"), stand = path.join(folder, "browser.sh");
  fs.writeFileSync(stand, `#!/bin/sh\nprintf '%s\\n' "$@" >> "${log}"\nexec sleep 30\n`, {mode: 0o755});
  // Copying a link: for real on a Mac, and through a file elsewhere.
  const clipboard = path.join(folder, "clipboard.txt");
  const copy = text => process.platform === "darwin" ? execFileSync("pbcopy", {input: text}) : fs.writeFileSync(clipboard, text);
  const env = {AURORA_MAP_BROWSER: stand, AURORA_CLIPBOARD: clipboard};
  copy(OWLBEAR + "/room/copied-earlier/Old");
  let dm = await session(data, ["127.0.0.1"], env);
  const context = await browser.newContext(shots ? {viewport: null} : {viewport: {width: 1440, height: 900}});
  context.setDefaultTimeout(10_000);
  const errors = [];
  // Like the real one, every address but the front page can show a security check first, which cuts
  // the tab off from the page that opened it.
  await context.route(OWLBEAR + "/**", route => route.fulfill({contentType: "text/html",
    headers: new URL(route.request().url()).pathname === "/" ? {} : {"cross-origin-opener-policy": "same-origin"}, body:
    `<title>Owlbear</title><iframe src="${EXT}/background-test.html"></iframe>`}));
  await context.route(EXT + "/**", route => route.request().url().endsWith("bridge-client.js")
    ? route.fulfill({contentType: "text/javascript", body: fs.readFileSync(path.join(root, "owlbear/bridge-client.js"), "utf8")})
    : route.fulfill({contentType: "text/html", body: `<script type="module">
        import {BridgeClient} from "./bridge-client.js";
        window.ticks = 0;
        const client = window.client = new BridgeClient({onTick: () => window.ticks++});
        setInterval(() => { if (!client.connected) client.seek(); else if (client.paired) client.table(window.tag || "1077345926").catch(() => {}); }, 300);
      </script>`}));

  let page = await context.newPage();
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(dashboard(dm.url, folder));
  const button = () => page.frameLocator("#dm-map").getByRole("button");
  const linked = () => until("the map links itself", () => page.locator("#dm-owlbear-state").textContent().then(t => t === "Linked"));
  // R263: the map's own controls are in the Maps window.
  const maps = async open => { await page.locator(open ? "#dm-maps-open" : "#dm-maps-close").click(); await page.locator("#dm-maps").waitFor({state: open ? "visible" : "hidden"}); };
  await maps(true);
  await button().waitFor();
  assert.equal(await button().textContent(), "Open map");
  assert(await page.locator("#dm-map-window").isHidden(), "no projector window before a room is known");
  if (shots) await page.screenshot({path: path.join(shots, "1-first-time.png")});

  // Chromium drops a click on a frame it hasn't painted yet, which no hand is quick enough to do.
  const open = async () => { await delay(500); const [tab] = await Promise.all([context.waitForEvent("page"), button().click()]); return tab; };
  let tab = await open();
  assert.equal(tab.url(), OWLBEAR + "/", "the front page, where no check cuts the link");
  await linked();
  await page.locator("#dm-map-show").waitFor();
  // Owlbear's name for the room towards extensions opens nothing, so the DM pastes the link once.
  assert.equal((await dm.call("owlbear")).map_room, null);
  assert(await page.locator("#dm-map-window").isHidden());
  const address = page.locator("#dm-map-address");
  await address.fill(OWLBEAR + "/profile");
  if (shots) await page.screenshot({path: path.join(shots, "1b-link.png")});
  await page.locator("#dm-map-link button").click();
  await page.getByText("That isn't an Owlbear room's link").waitFor();
  await address.fill(OWLBEAR + "/room/room-1_A/Our%20Table");
  await page.locator("#dm-map-link button").click();
  await address.waitFor({state: "hidden"});
  const extension = () => tab.frames().find(f => f.url().includes("background-test"));
  await until("the dashboard keeps time", () => extension().evaluate(() => window.ticks > 1));

  // Reloading the map, and pressing the button again, need nothing more.
  await tab.reload();
  await until("the map comes back", async () => extension()?.evaluate(() => window.client?.connected).catch(() => false));
  const tabs = context.pages().length;
  await page.locator("#dm-map-show").click();
  assert.equal(context.pages().length, tabs, "one map tab");

  // A forgotten pairing is made again without a code.
  await extension().evaluate(() => { window.client.token = "x".repeat(64); });
  await until("a refused token is replaced", () => extension().evaluate(() => /^[0-9a-f]{64}$/.test(window.client.token || "")));

  // The page that hands out codes is for the dashboard only.
  const link = await dm.call("owlbear");
  const host = new URL(link.map).origin;
  assert.equal((await fetch(host + "/obr/map/nope")).status, 403);
  assert.equal((await fetch(link.map + "/code", {method: "POST", headers: {Origin: "null"}})).status, 403);
  assert.equal((await fetch(link.map + "/code", {method: "POST", headers: {Origin: host}})).status, 200);
  await assert.rejects(dm.call("owlbear_nope"));

  // R252
  const projector = page.locator("#dm-map-window");
  await projector.click();
  const args = await until("the projector's browser", () => fs.existsSync(log) && fs.readFileSync(log, "utf8").trim().split("\n"));
  assert(args.includes(`${OWLBEAR}/room/room-1_A/Map?name=Projector&join=true&presentation=true`), args.join(" "));
  assert(args.some(a => a.startsWith("--user-data-dir=") && a.endsWith("Players map browser")));
  assert.deepEqual(await dm.call("owlbear_window"), {open: "already"});

  await page.locator("#dm-owlbear").getByText("Projector is asking to join").waitFor();

  await maps(false);

  // R254: a prepared fight waits on the start screen until there is something to fight.
  const ready = () => page.locator("#dm-ready");
  assert(await ready().isHidden());
  const pack = JSON.parse(fs.readFileSync(path.join(root, "content/monster-packs/srd-5.1-monsters.json"), "utf8"));
  const monster = pack.monsters.find(m => m.name === "Goblin");
  const {room_id, combat} = await dm.call("state");
  await dm.call("initiative", {room_id, command_id: crypto.randomUUID(), command: {encounter_id: combat.id, expected_revision: combat.revision, edit:
    {kind: "prepare", name: "Bridge ambush", template: {schema_version: pack.schema_version, pack: pack.info, revision: crypto.randomUUID(), monster}, count: 4, score: 12}}});
  await ready().getByText("Bridge ambush").waitFor();
  if (shots) await page.screenshot({path: path.join(shots, "2-ready.png")});

  // Next week: the room, the map and the fight are all there.
  await page.close();
  await tab.close();
  await dm.stop();
  dm = await session(data, ["127.0.0.1"], env);
  assert.equal((await dm.call("state")).room_id, room_id);
  assert.equal((await dm.call("state")).combat.map_room, "room-1_A", "players get their Map button at once");
  page = await context.newPage();
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(dashboard(dm.url, folder));
  await maps(true);
  await button().waitFor();
  tab = await open();
  assert.equal(tab.url(), OWLBEAR + "/");
  await linked();
  assert(await page.locator("#dm-owlbear-note").isHidden(), "nothing left to explain");
  assert(await page.locator("#dm-map-link").isHidden(), "nor to paste");
  await maps(false);
  await ready().getByRole("button", {name: "Load Bridge ambush"}).click();
  await page.locator("#dm-turns .dm-turn").nth(3).waitFor();
  await ready().waitFor({state: "hidden"});
  if (shots) await page.screenshot({path: path.join(shots, "3-loaded.png")});

  // In another Owlbear room, the old link would send players to the wrong map. Copying the new
  // room's link is enough, and what was copied before doesn't count.
  const room = tag => tab.frames().find(f => f.url().includes("background-test")).evaluate(tag => { window.tag = tag; }, tag);
  const known = async () => (await dm.call("owlbear")).map_room;
  await room("2");
  await maps(true);
  await page.locator("#dm-map-link").waitFor();
  await delay(2500);
  assert.equal(await known(), null);
  copy("Meet at " + OWLBEAR + "/room/not-a-link");
  await delay(1500);
  assert.equal(await known(), null);
  copy(OWLBEAR + "/room/room-2/Cellar");
  await until("the copied link is picked up", async () => await known() === "room-2");
  await page.locator("#dm-map-link").waitFor({state: "hidden"});
  // Each room's link is needed only once.
  await delay(1000);
  await room("1077345926");
  await until("the first room's link comes back", async () => await known() === "room-1_A");
  await room("2");
  await until("and the second's", async () => await known() === "room-2");

  // Unpairing lets go of the open map, which doesn't pair itself again.
  await page.locator(".dm-owlbear-more summary").click();
  if (shots) await page.screenshot({path: path.join(shots, "4-by-hand.png")});
  await page.locator("#dm-owlbear-disconnect").click();
  await delay(2500);
  const after = await dm.call("owlbear");
  assert.equal(after.sessions, 0, "stays unpaired");
  assert.equal(after.map_room, null, "and forgets the room");
  await tab.close();

  // A browser or a site that keeps the map apart leaves the way by hand open.
  await context.unroute(OWLBEAR + "/**");
  await context.route(OWLBEAR + "/**", route => route.fulfill({contentType: "text/html", headers: {"cross-origin-opener-policy": "same-origin-allow-popups"}, body: "Owlbear"}));
  await page.reload();
  await maps(true);
  await button().waitFor();
  await open();
  await page.locator("#dm-owlbear").getByText("Owlbear was kept apart from Roundtable").waitFor();
  await page.locator("#dm-owlbear-code").waitFor();
  // An ended room has no use for a map.
  await dm.call("end");
  await page.locator("#dm-owlbear").waitFor({state: "hidden"});
  assert.deepEqual(errors, []);
  await dm.stop();
}

(async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "start-session-"));
  let browser;
  try {
    // Emulated pixel density doesn't reach the frame from the helper, so screenshots set the real one.
    // --door: only rooms and joining, for Windows, where the projector's stand-in can't run.
    browser = await chromium.launch({...(process.platform === "darwin" ? {channel: "chrome"} : {}), args: shots ? ["--force-device-scale-factor=2", "--window-size=1440,900"] : []});
    await rooms(path.join(folder, "rooms"), folder);
    await door(path.join(folder, "door"), folder, browser);
    if (!process.argv.includes("--door")) await map(path.join(folder, "map"), folder, browser);
    console.log("start-session: ok");
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    await browser?.close();
    for (const child of running) child.kill();
    fs.rmSync(folder, {recursive: true, force: true, maxRetries: 5, retryDelay: 100});
  }
})();

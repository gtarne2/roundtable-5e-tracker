"use strict";

// Hosting as the DM from the Mac app: the room, its dashboard page and a joining player.
//   node tests/mac-dm-host.cjs "<app>/Contents/MacOS/aurora-party" [screenshot folder]
// Needs Playwright. Uses Chrome on a Mac and Playwright's Chromium elsewhere. On Linux it answers the
// launcher's own questions; a Mac asks with dialogs, so there it starts the background service directly.
const assert = require("node:assert/strict");
const {spawn} = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const readline = require("node:readline");
const {pathToFileURL} = require("node:url");
const {chromium} = require("playwright");

const mac = process.platform === "darwin";
const binary = path.resolve(process.argv[2]), shots = process.argv[3];
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "mac-dm-host-"));
const services = new Set();
const network = Object.values(os.networkInterfaces()).flat().find(a => a.family === "IPv4" && !a.internal);
const bind = network ? network.address : "127.0.0.1";

const homeOf = name => path.join(scratch, name);
const appData = name => path.join(homeOf(name), mac ? "Library/Application Support" : "", "Aurora Combat Tracker");
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function until(check, what) {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await new Promise(done => setTimeout(done, 100));
  }
  throw new Error("Timed out: " + what);
}

function start(name, args, input) {
  const home = homeOf(name);
  fs.mkdirSync(home, {recursive:true});
  const child = spawn(binary, ["player", ...args],
    {env:{...process.env, HOME:home, XDG_DATA_HOME:home, AURORA_NO_BROWSER:"1"}, stdio:["pipe", "pipe", "pipe"]});
  child.stdin.write(input + "\n");
  return new Promise((resolve, reject) => {
    let errors = "";
    child.stderr.on("data", text => errors += text);
    child.on("error", reject);
    child.on("exit", code => reject(new Error(name + " exited " + code + ": " + errors)));
    readline.createInterface({input:child.stdout}).once("line", line => {
      const pid = Number(fs.readFileSync(path.join(appData(name), args[0] === "--service" ? "player-service.pid" : "dm-service.pid"), "utf8").split("\n")[0]);
      services.add(pid);
      resolve({page:JSON.parse(line).sheet, pid});
    });
    setTimeout(() => reject(new Error(name + " was not ready in 30 s: " + errors)), 30000).unref();
  });
}

const several = Object.values(os.networkInterfaces()).flat().filter(a => a.family === "IPv4" && !a.internal && !a.address.startsWith("169.254.")).length !== 1;
function host() {
  if (mac || several) return start("dm", ["--host-service"], JSON.stringify({bind}));
  // Start session as DM, which asks nothing more: the last room comes back by itself (R250).
  return start("dm", [], "1\n");
}

(async () => {
  let browser;
  try {
    const dm = await host();
    assert(fs.readFileSync(path.join(appData("dm"), "dm-service.pid"), "utf8").includes(dm.page), "the app can open the dashboard again");
    const scenes = path.join(path.dirname(binary), "../Resources/combat-scenes.html");
    if (fs.existsSync(scenes)) assert(fs.readFileSync(dm.page, "utf8").includes(fs.readFileSync(scenes, "utf8") + "</head>"), "the packaged app's dashboard has the combat scenes");
    browser = await chromium.launch(mac ? {channel:"chrome"} : {});
    const context = await browser.newContext({viewport:{width:1440, height:900}});
    await context.addInitScript(() => Object.defineProperty(navigator, "clipboard", {value:{writeText:async text => { window.copied = text; }}}));
    const problems = [];
    const open = async (file, page) => {
      page ||= await context.newPage();
      page.on("pageerror", error => problems.push(error.message));
      await page.goto(pathToFileURL(file).href);
      return page;
    };

    const board = await open(dm.page);
    await board.getByRole("button", {name:"Copy invite"}).click();
    await board.waitForFunction(() => window.copied);
    const invite = await board.evaluate(() => window.copied);
    if (network) assert.match(invite, /^[0-9A-Z]{4}(-[0-9A-Z]{4}){3}$/, "a short code");
    const {invite: long} = await board.evaluate(() => fetch(document.body.dataset.partyUrl + "/long_invite", {method:"POST"}).then(r => r.json()));
    const endpoint = JSON.parse(Buffer.from(long.replace("aurora-party.", ""), "base64url")).endpoint;
    assert.equal(endpoint.split(":")[0], bind, "the invitation carries this computer's network address");
    assert(await board.evaluate(() => fetch(document.body.dataset.refreshUrl + "/heartbeat", {method:"POST"}).then(r => r.ok)), "the dashboard checks in");

    const save = path.join(__dirname, "fixtures/combat-sheet.dnd5e"), sources = [path.join(__dirname, "fixtures/combat-sheet.xml")];
    const player = await start("player", ["--service"], JSON.stringify({save, sources, profile:"sheet:test", plan:{Join:{name:"Lark", invite}}}));
    const sheet = await open(player.page);
    const party = board.locator("#dm-party-list");
    await party.getByText("Lark").first().waitFor();
    if (shots) { fs.mkdirSync(shots, {recursive:true}); await board.screenshot({path:path.join(shots, "dm-dashboard.png")}); }

    // R167: once the DM has linked Owlbear and pasted the room's link, Map on the sheet opens that room, and only one tab of it.
    const map = sheet.locator("#open-map");
    assert(await map.isHidden(), "no Map button before an Owlbear room is linked");
    await context.route("https://www.owlbear.rodeo/**", route => route.fulfill({contentType:"text/html", body:"<title>Owlbear</title>"}));
    const link = await board.evaluate(() => fetch(document.body.dataset.partyUrl + "/owlbear", {method:"POST"}).then(r => r.json()));
    const bridge = (action, body) => fetch(`http://127.0.0.1:${link.port}/obr/api/${action}`,
      {method:"POST", headers:{Origin:`http://127.0.0.1:${link.port}`, "content-type":"application/json"}, body:JSON.stringify(body)}).then(r => r.json());
    const {token} = await bridge("pair", {code:link.code});
    await bridge("table", {token, map_room:"1077345926"});
    await board.locator("#dm-maps-open").click();
    await board.locator("#dm-map-address").fill("https://www.owlbear.rodeo/room/vmy8_kvFGl-XV/Our%20Table");
    await board.locator("#dm-map-link button").click();
    await board.locator("#dm-maps-close").click();
    await map.waitFor();
    if (shots) await sheet.screenshot({path:path.join(shots, "sheet-map-button.png")});
    const [tab] = await Promise.all([context.waitForEvent("page"), map.click()]);
    await tab.waitForURL("https://www.owlbear.rodeo/room/vmy8_kvFGl-XV/Map");
    assert.equal(await tab.evaluate(() => window.opener), null, "Owlbear gets no handle on the sheet");
    const tabs = context.pages().length;
    await sheet.bringToFront();
    await map.click();
    assert.equal(context.pages().length, tabs, "a second click returns to the same tab");
    await tab.close();
    await Promise.all([context.waitForEvent("page"), map.click()]).then(([again]) => again.close());

    await board.locator("#dm-open-library").click();
    await board.waitForFunction(() => document.querySelectorAll("#monster-matches option, #monster-matches [role=option], #monster-matches button").length > 100);
    if (shots) await board.screenshot({path:path.join(shots, "dm-monsters.png")});

    // Resuming keeps the room, and the player who stayed comes back without a new invitation.
    process.kill(dm.pid);
    await until(() => !alive(dm.pid), "the room stops");
    const again = await host();
    assert.notEqual(again.pid, dm.pid);
    await open(again.page, board);
    await party.getByText("Lark").first().waitFor();
    await board.waitForFunction(async () => {
      const state = await fetch(document.body.dataset.partyUrl + "/state", {method:"POST"}).then(r => r.json());
      return state.members.some(member => member.member_id !== state.self_id && member.online);
    }, null, {polling:500});
    assert.deepEqual(problems, []);
    console.log("Mac DM host: ok");
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    await browser?.close();
    for (const pid of services) if (alive(pid)) process.kill(pid);
    fs.rmSync(scratch, {recursive:true, force:true, maxRetries:5, retryDelay:200});
  }
})();

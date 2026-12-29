// R165: a box dragged around several tokens in Owlbear, from the map to the DM dashboard.
//
//   cargo build --bins && node tests/owlbear-box.cjs
//
// The practice fight's helper and dashboard are real, and so are the extension's background
// page and menu box. Only Owlbear is a stand-in: an in-memory scene both extension pages share.
// BOX_SHOTS=<folder> also saves screenshots, and AURORA_PARTY picks another built helper.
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
const OWLBEAR = "https://www.owlbear.rodeo";
const EXT = "https://gtarne2.github.io/roundtable-5e-tracker";
const shots = process.env.BOX_SHOTS;
if (shots) fs.mkdirSync(shots, {recursive: true});

const SDK = `
const home = parent.frames[0];
const store = home.__obr ??= {scene: new Map(), selection: [], listeners: [], menus: [], room: {}, meta: {}, next: 1};
if (home === window) window.owlbear = store;
const copy = (v) => JSON.parse(JSON.stringify(v));
function builder(type, extra) {
  const item = {id: "item-" + store.next++, type, metadata: {}, visible: true, position: {x: 0, y: 0}, ...extra};
  const api = new Proxy({}, {get: (_, key) => key === "build" ? () => item : (value) => {
    if (key === "plainText") item.text = {plainText: value, richText: []}; else item[key] = value;
    return api;
  }});
  return api;
}
export const buildImage = (image, grid) => builder("IMAGE", {image, grid});
export const buildLabel = () => builder("LABEL", {});
export const buildCurve = () => builder("CURVE", {});
export const buildShape = () => builder("SHAPE", {});
export const buildEffect = () => builder("EFFECT", {});
export const buildLight = () => builder("LIGHT", {});
const pick = (filter) => [...store.scene.values()].filter((i) => Array.isArray(filter) ? filter.includes(i.id) : filter ? filter(i) : true);
store.select = (ids) => { store.selection = ids; for (const fn of store.listeners) fn({role: "GM", selection: ids}); };
const none = async () => {};
const items = {
  getItems: async (f) => copy(pick(f)),
  addItems: async (list) => { for (const i of list) store.scene.set(i.id, copy(i)); },
  deleteItems: async (ids) => { for (const id of ids) store.scene.delete(id); },
  updateItems: async (ids, fn) => { const drafts = pick(Array.isArray(ids) && ids[0]?.id ? ids.map((i) => i.id) : ids).map(copy); fn(drafts); for (const d of drafts) store.scene.set(d.id, d); },
  onChange: () => () => {},
};
export default {
  onReady: (fn) => { setTimeout(fn, 0); },
  action: {setBadgeText: none, setBadgeBackgroundColor: none},
  broadcast: {sendMessage: none, onMessage: () => () => {}},
  contextMenu: {create: async (menu) => { store.menus.push(menu); }},
  party: {getPlayers: async () => []},
  player: {getId: async () => "dm", getRole: async () => "GM", getSelection: async () => store.selection,
    onChange: (fn) => { store.listeners.push(fn); return () => {}; }, select: async (ids) => store.select(ids)},
  popover: {open: none, close: none},
  room: {getMetadata: async () => store.room, setMetadata: async (m) => { Object.assign(store.room, m); }, onMetadataChange: () => () => {}},
  scene: {
    isReady: async () => true, onReadyChange: () => () => {}, onMetadataChange: () => () => {},
    getMetadata: async () => copy(store.meta), setMetadata: async (m) => { Object.assign(store.meta, copy(m)); },
    grid: {getDpi: async () => 150, getType: async () => "SQUARE", getScale: async () => ({parsed: {multiplier: 5, unit: "ft"}}), snapPosition: async (p) => p},
    fog: {getFilled: async () => false, onChange: () => () => {}},
    items, local: {getItems: async () => [], addItems: none, deleteItems: none, updateItems: none, onChange: () => () => {}},
  },
  theme: {getTheme: async () => ({mode: "DARK"})},
  viewport: {getWidth: async () => 1600, getHeight: async () => 900, getScale: async () => 1, inverseTransformPoint: async (p) => p, onChange: () => () => {}},
};`;

async function until(what, test) {
  for (let i = 0; i < 100; i++) {
    const value = await test();
    if (value) return value;
    await delay(100);
  }
  throw new Error("Timed out: " + what);
}

async function rules() {
  const box = await import(pathToFileURL(path.join(root, "owlbear", "box.js")).href);
  const link = "link";
  const token = (row, room = "r") => ({metadata: {link: {room, row}}});
  const rows = [
    {id: "p", kind: "player"}, {id: "g", kind: "enemy"}, {id: "d", kind: "enemy", down: true},
    {id: "c", kind: "companion"}, {id: "h", kind: "player", no_hp: true}, {id: "l", kind: "lair"},
  ];
  const table = {room_id: "r", encounter: {rows}};
  const all = box.boxedRows([...rows.map((r) => token(r.id)), token("g", "other"), {metadata: {}}], table, link);
  assert.deepEqual(all.map((r) => r.id), ["p", "g", "d", "h"], "companions, drawings and other rooms are left out");
  assert.deepEqual(box.boxTicks(all), ["g"], "standing enemies only");
  assert.deepEqual(box.boxTicks([rows[0], rows[2]]), ["p"], "a box with no standing enemy is aimed at the players");
  assert.deepEqual(box.boxTicks([rows[1]]), [], "one token is a selection, not a box");
  assert.deepEqual(["full", "half", "none"].map((s) => box.shareAmount(s, 13)), [13, 6, 0]);
  assert.deepEqual(["full", "half", "none"].map(box.nextShare), ["half", "none", "full"]);
}

async function main() {
  await rules();
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "owlbear-box-"));
  const service = spawn(bin, ["player", "--practice-service"], {env: {...process.env, HOME: data, XDG_DATA_HOME: data, AURORA_NO_BROWSER: "1"}, stdio: ["pipe", "pipe", "inherit"]});
  let browser;
  try {
    service.stdin.write("null\n");
    const [ready] = await once(createInterface({input: service.stdout}), "line");
    browser = await chromium.launch();
    const context = await browser.newContext({viewport: {width: 1920, height: 1080}, deviceScaleFactor: shots ? 2 : 1});
    context.setDefaultTimeout(10_000);
    const errors = [];
    const watch = (page, name) => page.on("pageerror", (error) => errors.push(name + ": " + error.message));

    const dm = await context.newPage();
    watch(dm, "dashboard");
    await dm.goto(pathToFileURL(JSON.parse(ready).sheet).href);
    const post = (action) => dm.evaluate(async (a) => (await fetch(document.body.dataset.partyUrl + "/" + a, {method: "POST"})).json(), action);
    const rowsNow = async () => (await post("state")).combat.rows;
    const row = async (name) => (await rowsNow()).find((r) => r.name === name);
    await until("the practice fight", async () => (await post("state")).combat?.running);

    await context.route(OWLBEAR + "/**", (route) => route.fulfill({contentType: "text/html", body:
      `<!doctype html><body style="background:#444"><iframe src="${EXT}/background.html"></iframe><iframe src="${EXT}/group.html?embed=1" style="width:300px;height:150px;border:0;background:#222639"></iframe>`}));
    const TYPES = {".js": "text/javascript", ".html": "text/html", ".css": "text/css", ".png": "image/png", ".svg": "image/svg+xml"};
    await context.route(EXT + "/**", (route) => {
      const name = path.basename(new URL(route.request().url()).pathname);
      if (name.startsWith("obr-sdk")) return route.fulfill({contentType: "text/javascript", body: SDK});
      const file = path.join(root, "owlbear", name);
      return fs.existsSync(file) ? route.fulfill({contentType: TYPES[path.extname(name)] || "text/plain", body: fs.readFileSync(file)}) : route.fulfill({status: 404});
    });
    const map = await context.newPage();
    watch(map, "map");
    await map.goto(OWLBEAR + "/room");
    const frame = (name) => map.frames().find((f) => f.url().includes(name));
    const background = await until("the extension", () => frame("/background.html"));
    const menu = await until("the menu box", () => frame("/group.html"));

    const link = await post("owlbear");
    await background.evaluate((port) => { window.open(`http://127.0.0.1:${port}/obr/bridge`, "bridge", "popup"); }, link.port);
    const tell = (message) => background.evaluate((m) => { const c = new BroadcastChannel("aurora-obr"); c.postMessage(m); c.close(); }, message);
    await until("the bridge", () => context.pages().some((p) => p.url().includes("/obr/bridge")));
    await delay(500);
    await tell({type: "pair", id: "1", code: link.code});
    const tokens = () => background.evaluate(() => Object.fromEntries([...window.owlbear.scene.values()].filter((i) => i.metadata["com.aurora-tracker/link"]).map((i) => [i.metadata["com.aurora-tracker/link"].row, i.id])));
    const enemies = ["Goblin Boss", "Goblin Warrior 1", "Goblin Warrior 2", "Ogre"];
    await until("enemy tokens", async () => Object.keys(await tokens()).length >= enemies.length);
    const brannoc = await row("Brannoc");
    await tell({type: "add", id: "2", rows: [brannoc.id]});
    await until("Brannoc's token", async () => (await tokens())[brannoc.id]);
    const onMap = await tokens();
    const ids = Object.fromEntries((await rowsNow()).map((r) => [r.name, r.id]));
    const box = (names) => background.evaluate((list) => window.owlbear.select(list), names.map((n) => onMap[ids[n]]));
    const chip = (name) => menu.locator("#creatures button").filter({hasText: name});
    const ticks = () => dm.locator(".dm-turn-tick input:checked").evaluateAll((list) => list.map((i) => i.closest("[data-row]").dataset.row).sort());

    const entry = await background.evaluate(() => window.owlbear.menus.find((m) => m.id === "com.aurora-tracker/group"));
    assert.equal(entry.icons[0].filter.min, 2);
    assert.deepEqual(entry.icons[0].filter.roles, ["GM"]);

    // The DM's own tick stays through all of this.
    await dm.locator(`.dm-turn[data-row="${ids.Lark}"] .dm-turn-tick input`).check();

    // Two goblins, the ogre and Brannoc are boxed. The enemies are in, Brannoc starts left out.
    await box(["Goblin Warrior 1", "Goblin Warrior 2", "Ogre", "Brannoc"]);
    await menu.getByText("3 enemies", {exact: true}).waitFor();
    assert.equal(await chip("Brannoc").getAttribute("data-share"), "none");
    await until("the dashboard ticks them", async () => (await ticks()).length === 4);
    assert.deepEqual(await ticks(), [ids["Goblin Warrior 1"], ids["Goblin Warrior 2"], ids.Ogre, ids.Lark].sort());
    if (shots) {
      await map.locator("iframe").nth(1).screenshot({path: path.join(shots, "1-menu.png")});
      await dm.screenshot({path: path.join(shots, "2-dashboard-ticks.png")});
    }

    // The second goblin saved, and Brannoc is in it after all.
    await chip("Goblin Warrior 2").click();
    assert.equal(await chip("Goblin Warrior 2").getAttribute("data-share"), "half");
    await chip("Brannoc").click();
    await menu.getByText("4 creatures", {exact: true}).waitFor();
    await menu.locator("#amount").fill("7");
    if (shots) await map.locator("iframe").nth(1).screenshot({path: path.join(shots, "3-menu-half.png")});
    const before = Object.fromEntries((await rowsNow()).map((r) => [r.name, r.enemy?.hp]));
    const hurt = (await post("state")).members.find((m) => m.name === "Brannoc").inspection.vitals.current_hp;
    await menu.locator("#amount").press("Enter");
    await menu.getByText("Done ✓").waitFor();
    const after = Object.fromEntries((await rowsNow()).map((r) => [r.name, r.enemy?.hp]));
    assert.deepEqual([after["Goblin Warrior 1"], after["Goblin Warrior 2"], after.Ogre, after["Goblin Boss"]],
      [Math.max(0, before["Goblin Warrior 1"] - 7), before["Goblin Warrior 2"] - 3, before.Ogre - 7, before["Goblin Boss"]]);
    await until("Brannoc's sheet takes it", async () => (await post("state")).members.find((m) => m.name === "Brannoc").inspection.vitals.current_hp === hurt - 7);
    // Everyone goes back to the usual start for the next amount.
    await until("shares reset", async () => await chip("Goblin Warrior 2").getAttribute("data-share") === "full" && await chip("Brannoc").getAttribute("data-share") === "none");

    // A goblin that drops leaves the box by itself.
    await menu.locator("#amount").fill("30");
    await menu.locator("#amount").press("Enter");
    await until("both goblins are down", async () => (await row("Goblin Warrior 1")).enemy.hp === 0 && (await row("Goblin Warrior 2")).enemy.hp === 0);
    await menu.getByText("1 enemy", {exact: true}).waitFor();

    // Clearing the box clears its ticks, and only those.
    await box([]);
    await until("the box's ticks go", async () => (await ticks()).length === 1);
    assert.deepEqual(await ticks(), [ids.Lark]);

    // An older tracker has no such action; the DM is told what to do.
    await box(["Goblin Boss", "Ogre"]);
    await menu.getByText("2 enemies", {exact: true}).waitFor();
    const bridge = context.pages().find((p) => p.url().includes("/obr/bridge"));
    await bridge.evaluate(() => { ACTIONS.splice(ACTIONS.indexOf("hits"), 1); });
    await menu.locator("#amount").fill("5");
    await menu.locator("#send").click();
    await menu.getByText("Update Roundtable on this computer to damage several at once.").waitFor();
    assert.deepEqual(errors, []);
    console.log("owlbear-box: all checks passed");
  } finally {
    await browser?.close();
    service.stdin.end();
    service.kill();
    await delay(200);
    fs.rmSync(data, {recursive: true, force: true});
  }
}

main().catch((error) => { console.error(error); process.exit(1); });

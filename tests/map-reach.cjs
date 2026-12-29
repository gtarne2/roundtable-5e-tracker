// R264: an attack's or spell's range on the Owlbear map, from the player's sheet.
//
//   cargo build --bins && node tests/map-reach.cjs
//
// The practice fight's helper, Lark's sheet and the extension's background page are real. Only
// Owlbear is a stand-in: an in-memory scene.
// REACH_SHOTS=<folder> also saves screenshots, and AURORA_PARTY picks another built helper.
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
const shots = process.env.REACH_SHOTS;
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
    grid: {getDpi: async () => 150, getType: async () => "SQUARE", getMeasurement: async () => home.__measure || "CHEBYSHEV", getScale: async () => ({parsed: {multiplier: 5, unit: "ft"}}), snapPosition: async (p) => p},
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


/** The ranges characters come with, from every importer. */
function texts() {
  const source = fs.readFileSync(path.join(root, "src", "combat", "map-reach.js"), "utf8");
  const read = new Function(source.slice(source.indexOf("function read("), source.indexOf("const shown =")) + "return read;")();
  for (const [text, feet, long] of [["80/320", 80, 320], ["80/320 ft.", 80, 320], ["20 ft./60 ft.", 20, 60], ["5 ft.", 5], ["120 feet", 120], ["60", 60], ["Touch", 5], ["1,000 feet", 1000], ["5 ft. reach", 5]]) {
    assert.deepEqual(read(text), long ? {feet, long} : {feet}, text);
  }
  for (const text of ["", null, "Self", "Self (15-foot cone)", "Sight", "Unlimited", "1 mile", "18 m", "Special", "5000 feet"]) assert.equal(read(text), null, String(text));
}

/** Whether a point is inside the outline. */
function covers(points, x, y) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i], b = points[j];
    if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** The outline holds exactly the squares Owlbear's ruler would count within the range. */
async function shapes() {
  // The page's own SDK bundle needs a browser, so the one function under test is read out of the file.
  const source = fs.readFileSync(path.join(root, "owlbear", "reach.js"), "utf8");
  const text = source.slice(source.indexOf("export function reachPoints"), source.indexOf("function buildReach")).replace("export ", "");
  const reachPoints = new Function("CIRCLE_POINTS", text + "return reachPoints;")(64);
  const ruler = {
    CHEBYSHEV: (x, y) => Math.max(x, y),
    ALTERNATING: (x, y) => Math.max(x, y) + Math.floor(Math.min(x, y) / 2),
    MANHATTAN: (x, y) => x + y,
  };
  for (const [measure, distance] of Object.entries(ruler)) for (const cells of [1, 2, 3]) for (const reach of [1, 2, 3, 6, 12, 24]) {
    const points = reachPoints(reach * 150, cells, 150, measure);
    for (let x = 0; x <= reach + 2; x++) for (let y = 0; y <= reach + 2; y++) {
      // From the creature's corner square, out to the lower right.
      const at = (n) => ((cells - 1) / 2 + n) * 150;
      assert.equal(covers(points, at(x), at(y)), distance(x, y) <= reach, `${measure}, ${cells} wide, reach ${reach}, square ${x},${y}`);
    }
  }
  const circle = reachPoints(900, 1, 150, "EUCLIDEAN");
  assert.ok(circle.every((p) => Math.abs(Math.hypot(p.x, p.y) - 975) < 0.01));
}

async function main() {
  texts();
  await shapes();
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "map-reach-"));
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
    const next = async (name) => {
      await dm.locator("[data-edit=next]").click();
      await dm.locator("#dm-practice p strong").getByText(name, {exact: true}).waitFor();
    };
    await dm.locator("#dm-practice p").getByText("You play the monsters").waitFor();
    await next("Lark");
    const [sheet] = await Promise.all([context.waitForEvent("page"), dm.locator("#dm-practice-sheet").click()]);
    watch(sheet, "sheet");
    await sheet.waitForURL(/practice-sheet\.html$/);
    await sheet.bringToFront();
    await sheet.getByText("Your turn").first().waitFor();
    await sheet.locator('[data-nav="action"]').click();
    const option = (name) => sheet.locator("#action .option-row").filter({has: sheet.locator(".option-title", {hasText: new RegExp("^" + name + "$")})});
    const range = (name) => option(name).locator(".option-range");
    assert.equal(await sheet.locator(".map-reach").count(), 0, "without a map the range is only text");

    await context.route(OWLBEAR + "/**", (route) => route.fulfill({contentType: "text/html", body: `<!doctype html><iframe src="${EXT}/background.html"></iframe>`}));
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
    const background = await until("the extension", () => map.frames().find((f) => f.url().includes("/background.html")));
    const link = await post("owlbear");
    await background.evaluate((port) => { window.open(`http://127.0.0.1:${port}/obr/bridge`, "bridge", "popup"); }, link.port);
    const tell = (message) => background.evaluate((m) => { const c = new BroadcastChannel("aurora-obr"); c.postMessage(m); c.close(); }, message);
    await until("the bridge", () => context.pages().some((p) => p.url().includes("/obr/bridge")));
    await delay(500);
    await tell({type: "pair", id: "1", code: link.code});
    const lark = (await post("state")).combat.rows.find((r) => r.name === "Lark").id;
    await tell({type: "add", id: "2", rows: [lark]});
    const token = await until("Lark's token", () => background.evaluate((row) => [...window.owlbear.scene.values()].find((i) => i.metadata["com.aurora-tracker/link"]?.row === row), lark));
    const drawn = () => background.evaluate(() => [...window.owlbear.scene.values()].filter((i) => i.metadata["com.aurora-tracker/reach"]));
    const outlines = (count) => until(count + " outlines on the map", async () => { const list = await drawn(); return list.length === count && list; }).catch(async (error) => { throw new Error(error.message + ", not " + (await drawn()).length); });
    const pressed = (name, on) => until(name + (on ? " shown" : " hidden"), async () => (await range(name).getAttribute("class")).includes("map-reach-on") === on);

    // With the map linked, a press on Fire Bolt's range draws it around Lark.
    await sheet.bringToFront();
    await until("ranges can be pressed", () => sheet.locator("#action .map-reach").count());
    if (shots) await sheet.screenshot({path: path.join(shots, "1-ready.png")});
    const open = await sheet.locator(".selected-option .option-title").allTextContents();
    await range("Fire Bolt").click();
    await pressed("Fire Bolt", true);
    assert.deepEqual(await sheet.locator(".selected-option .option-title").allTextContents(), open, "the press doesn't open the row");
    const [bolt] = await outlines(1);
    assert.equal(bolt.name, "Fire Bolt · 120 ft");
    assert.equal(bolt.attachedTo, token.id);
    assert.equal(bolt.disableHit && bolt.locked, true, "it never gets in the way of a click");
    assert.equal(Math.max(...bolt.points.map((p) => p.x)), 24.5 * 150, "24 squares past Lark's own");
    if (shots) await sheet.screenshot({path: path.join(shots, "2-shown.png")});
    await delay(2500);
    assert.equal((await outlines(1))[0].id, bolt.id, "it isn't drawn again on every refresh");

    // A different way of measuring in Owlbear draws it again to match.
    await background.evaluate(() => { window.__measure = "EUCLIDEAN"; });
    await until("a circle", async () => (await drawn())[0]?.points.length === 64);

    // Pressing it again takes it away.
    await range("Fire Bolt").click();
    await pressed("Fire Bolt", false);
    await outlines(0);

    // Another range replaces the first one, and using the attack clears the map.
    await range("Fire Bolt").click();
    await outlines(1);
    const weapon = await sheet.locator("#action .option-row:has([data-record-attack]):has(.map-reach) .option-title").first().textContent();
    await range(weapon).click();
    await pressed(weapon, true);
    assert.equal(await sheet.locator("#action .map-reach-on").count(), 1);
    await until("the weapon's range", async () => { const list = await drawn(); return list.length && list.every((i) => i.name.startsWith(weapon + " · ")); });
    await option(weapon).locator("[data-record-attack]").click();
    await outlines(0);
    await sheet.locator("#undo-turn").click();

    // Casting clears it too.
    await range("Fire Bolt").click();
    await outlines(1);
    await option("Fire Bolt").locator("[data-cast-spell]").click();
    await outlines(0);
    await sheet.locator("#undo-turn").click();

    // The details have the same as a button, for the keyboard. The end of the turn clears it.
    await option("Fire Bolt").locator("[data-inspect]").click();
    const button = sheet.locator(".map-reach-button:visible").first();
    await button.focus();
    await button.press("Enter");
    await sheet.getByRole("button", {name: "Hide on map", exact: true}).first().waitFor();
    await outlines(1);
    if (shots) await sheet.screenshot({path: path.join(shots, "3-details.png")});
    await sheet.locator("#end-my-turn").click();
    await outlines(0);
    await pressed("Fire Bolt", false);
    assert.deepEqual(errors, []);
    console.log("Range on the map passed.");
  } finally {
    await browser?.close();
    service.kill();
    fs.rmSync(data, {recursive: true, force: true});
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });

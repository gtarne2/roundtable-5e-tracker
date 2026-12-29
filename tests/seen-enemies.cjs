// R265: enemies that show once a player can see them on the Owlbear map.
//
//   cargo build --bins && node tests/seen-enemies.cjs
//
// First what counts as seen (owlbear/sight.js), then the practice fight's real helper and
// dashboard with the extension's real background page. Only Owlbear is a stand-in.
// SEEN_SHOTS=<folder> also saves screenshots, and AURORA_PARTY picks another built helper.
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
const shots = process.env.SEEN_SHOTS;
if (shots) fs.mkdirSync(shots, {recursive: true});

const SDK = `
const home = parent.frames[0];
const store = home.__obr ??= {scene: new Map(), selection: [], listeners: [], menus: [], room: {}, meta: {}, next: 1, filled: false, own: [], changed: []};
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
export const buildImage = (image, grid) => builder("IMAGE", {image, grid, scale: {x: 1, y: 1}});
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
  onChange: (fn) => { store.changed.push(fn); return () => {}; },
};
store.poke = () => { for (const fn of store.changed) fn(copy(pick())); };
export default {
  onReady: (fn) => { setTimeout(fn, 0); },
  action: {setBadgeText: none, setBadgeBackgroundColor: none},
  notification: {show: async (text) => { (store.notes ??= []).push(text); }},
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
    fog: {getFilled: async () => store.filled, onChange: () => () => {}},
    items, local: {getItems: async () => copy(store.own), onChange: () => () => {},
      addItems: async (list) => { store.own.push(...copy(list)); },
      deleteItems: async (ids) => { store.own = store.own.filter((i) => !ids.includes(i.id)); },
      updateItems: async (ids, fn) => { fn(store.own.filter((i) => ids.includes(i.id))); }},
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

const square = (x0, y0, x1, y1) => [{x: x0, y: y0}, {x: x1, y: y0}, {x: x1, y: y1}, {x: x0, y: y1}];
const item = (more) => ({visible: true, position: {x: 0, y: 0}, scale: {x: 1, y: 1}, rotation: 0, ...more});
const drawn = (points, more = {}) => item({id: "fog", type: "CURVE", layer: "FOG", points, style: {closed: true, fillOpacity: 1, tension: 0}, ...more});
const wall = (points, more = {}) => item({type: "WALL", layer: "FOG", zIndex: 0, points, doubleSided: true, blocking: true, ...more});
const light = (x, y, more = {}) => item({type: "LIGHT", layer: "FOG", zIndex: 0, position: {x, y}, attenuationRadius: 1800, falloff: 0, innerAngle: 360, outerAngle: 360, lightType: "PRIMARY", ...more});

async function rules() {
  const {look, contoursOf} = await import(pathToFileURL(path.join(root, "owlbear", "sight.js")).href);
  /** Is a one-square creature centred on x, y seen? */
  const sees = (x, y, {items = [], local = [], filled = true} = {}) => look({items, local, filled, dpi: 150, tokens: [{row: "g", centre: {x, y}, size: 150}]}).seen.has("g");
  const room = square(0, 0, 900, 900);

  assert.equal(look({items: [], local: [], filled: false, dpi: 150, tokens: []}).fog, false, "a map without fog says so");
  assert.equal(sees(450, 450), false, "filled fog hides");
  // Plain fog, as a DM without walls uses it.
  assert.equal(sees(450, 450, {items: [drawn(room, {visible: false})]}), true, "a cut room shows what is in it");
  assert.equal(sees(1200, 450, {items: [drawn(room, {visible: false})]}), false, "and not the room beside it");
  assert.equal(sees(450, 450, {items: [drawn(room)], filled: false}), false);
  assert.equal(sees(1200, 450, {items: [drawn(room)], filled: false}), true);
  assert.equal(sees(980, 450, {items: [drawn(room, {visible: false})]}), false, "a sliver at the edge isn't enough");
  assert.equal(sees(450, 450, {items: [drawn(room, {style: {closed: false}}), drawn(room, {style: {closed: true, fillOpacity: 0}})], filled: false}), true, "lines cover nothing");
  assert.equal(sees(450, 450, {items: [drawn(room, {visible: false}), drawn(room)]}), true, "Cut wins over other fog");
  // Moved, turned and scaled, and Owlbear's other ways to draw.
  assert.equal(sees(1000, 1000, {items: [drawn(square(-1, -1, 1, 1), {visible: false, position: {x: 1000, y: 1000}, scale: {x: 200, y: 200}, rotation: 45})]}), true);
  assert.equal(sees(800, 800, {items: [drawn(square(-1, -1, 1, 1), {visible: false, position: {x: 1000, y: 1000}, scale: {x: 200, y: 200}, rotation: 45})]}), false);
  const box = item({type: "SHAPE", shapeType: "RECTANGLE", layer: "FOG", width: 600, height: 300, visible: false});
  assert.deepEqual([sees(300, 150, {items: [box]}), sees(300, 500, {items: [box]})], [true, false]);
  const disc = item({type: "SHAPE", shapeType: "CIRCLE", layer: "FOG", width: 600, height: 600, visible: false});
  assert.deepEqual([sees(0, 0, {items: [disc]}), sees(290, 290, {items: [disc]})], [true, false]);
  const ring = item({type: "PATH", layer: "FOG", fillRule: "evenodd", visible: false, commands: [[0, 0, 0], [1, 900, 0], [1, 900, 900], [1, 0, 900], [5], [0, 300, 300], [1, 600, 300], [1, 600, 600], [1, 300, 600], [5]]});
  assert.deepEqual([sees(150, 150, {items: [ring]}), sees(450, 450, {items: [ring]})], [true, false], "a hole in a path stays covered");
  const round = contoursOf([[0, 0, 0], [2, 100, 0, 100, 100], [3, 100, 200, 0, 200, 0.7], [4, -50, 150, -50, 50, 0, 0], [5]]);
  assert.ok(round[0].length > 30 && round[0].every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)));

  // Walls and lights.
  const torch = light(300, 450), between = [{x: 900, y: 0}, {x: 900, y: 900}];
  assert.equal(sees(1200, 450, {local: [torch]}), true, "a light shows what it reaches");
  assert.equal(sees(2400, 450, {local: [torch]}), false, "and nothing further away");
  assert.equal(sees(1200, 450, {local: [torch, wall(between)]}), false, "a wall is in the way");
  assert.equal(sees(1200, 450, {local: [torch, wall([{x: 900, y: 0}, {x: 900, y: 375}]), wall([{x: 900, y: 525}, {x: 900, y: 900}])]}), true, "an open door isn't");
  assert.equal(sees(1200, 450, {local: [torch, wall([{x: 0, y: 0}, {x: 0, y: 900}], {position: {x: 900, y: 0}})]}), false, "a wall that was moved");
  assert.equal(sees(1200, 450, {local: [light(300, 450, {zIndex: 2}), wall(between, {zIndex: 1})]}), true, "a light on a balcony looks over a low wall");
  for (const [more, why] of [[{lightType: "SECONDARY"}, "a camp fire needs somebody to see it"], [{lightType: "AUXILIARY"}, "and so does this"], [{visible: false}, "a light that is off"], [{zIndex: -1}, "a light under the drawn fog"], [{outerAngle: 90}, "a cone, whose direction isn't known"]])
    assert.equal(sees(1200, 450, {local: [light(300, 450, more)]}), false, why);
  const ogre = item({id: "ogre", type: "IMAGE", layer: "CHARACTER", visible: false});
  assert.equal(sees(1200, 450, {items: [ogre], local: [light(300, 450, {attachedTo: "ogre"})]}), false, "a hidden ogre's own torch");
}

async function main() {
  await rules();
  if (process.argv.includes("--rules")) return;
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "seen-enemies-"));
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
    const post = (action, body) => dm.evaluate(async ([a, b]) => (await fetch(document.body.dataset.partyUrl + "/" + a, {method: "POST", ...(b ? {body: JSON.stringify(b)} : {})})).json(), [action, body]);
    const rowsNow = async () => (await post("state")).combat.rows;
    const row = async (name) => (await rowsNow()).find((r) => r.name === name);
    await until("the practice fight", async () => (await post("state")).combat?.running);

    await context.route(OWLBEAR + "/**", (route) => route.fulfill({contentType: "text/html", body:
      `<!doctype html><body style="background:#444"><iframe src="${EXT}/background.html"></iframe>`}));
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

    const link = await post("owlbear");
    await background.evaluate((port) => { window.open(`http://127.0.0.1:${port}/obr/bridge`, "bridge", "popup"); }, link.port);
    const tell = (message) => background.evaluate((m) => { const c = new BroadcastChannel("aurora-obr"); c.postMessage(m); c.close(); }, message);
    await until("the bridge", () => context.pages().some((p) => p.url().includes("/obr/bridge")));
    await delay(500);
    await tell({type: "pair", id: "1", code: link.code});
    const LINK = "com.aurora-tracker/link";
    const scene = (work, arg) => background.evaluate(([source, value]) => (0, eval)("(" + source + ")")(window.owlbear, value), [work.toString(), arg]);
    const token = (id) => scene((o, row) => [...o.scene.values()].find((i) => i.metadata["com.aurora-tracker/link"]?.row === row), id);
    const move = (id, x, y) => scene((o, [row, position]) => { [...o.scene.values()].find((i) => i.metadata["com.aurora-tracker/link"]?.row === row).position = position; o.poke(); }, [id, {x, y}]);
    const bar = () => scene((o) => JSON.stringify(o.room["com.aurora-tracker/turn-bar"] || null));
    const press = async (id, name) => {
      await dm.locator(`.dm-turn[data-row="${id}"]`).click();
      await dm.getByRole("button", {name, exact: true}).click();
    };
    await until("enemy tokens", async () => (await row("Ogre")) && await token((await row("Ogre")).id));
    const ogre = (await row("Ogre")).id, boss = (await row("Goblin Boss")).id;
    const state = async (id) => { const e = (await rowsNow()).find((r) => r.id === id).enemy; return e.revealed ? "shown" : e.when_seen ? "waits" : "hidden"; };

    // The map is covered but for the first room.
    await scene((o) => { o.filled = true; o.scene.set("cut", {id: "cut", type: "SHAPE", shapeType: "RECTANGLE", layer: "FOG", visible: false, metadata: {}, position: {x: 0, y: 0}, scale: {x: 1, y: 1}, rotation: 0, width: 3000, height: 1200}); });
    for (const id of [ogre, boss]) {
      await press(id, "Hide");
      await until("it is hidden", async () => await state(id) === "hidden" && !(await token(id)).visible);
    }
    assert.match(await bar(), /DM turn/, "an ordinary hidden enemy still reads as a DM turn");
    // Its token lies where the app put it, in the open, so choosing this doesn't show it yet.
    await press(ogre, "Show when seen");
    await dm.getByText("Its token is out in the open.").waitFor();
    await delay(1500);
    assert.equal(await state(ogre), "waits");
    assert.equal((await token(ogre)).visible, false);
    if (shots) await dm.screenshot({path: path.join(shots, "1-in-the-open.png")});

    // Dragged into the dark it waits, with the note gone.
    await move(ogre, 2000, 2000);
    await until("the note goes", async () => !await dm.getByText("Its token is out in the open.").count());
    await delay(800);
    assert.equal(await state(ogre), "waits");
    if (shots) await dm.screenshot({path: path.join(shots, "2-waiting.png")});
    // The boss, hidden for good, stands in plain sight all the while.
    await move(boss, 600, 600);

    // While it waits, the fight goes a whole round without a word of it: the boss is the one DM turn.
    let told = "";
    for (let i = 0; i < 8; i++) {
      await dm.locator('#dm-initiative [data-edit="next"]').click();
      await delay(300);
      const acting = (await rowsNow()).find((r) => r.id === ogre);
      assert.ok(acting && (await post("state")).combat.current !== ogre, "Next Turn passes it");
      told += await bar();
    }
    assert.ok(!told.includes("Ogre"));

    // A torch comes near, behind a closed door, and then the door opens.
    const lit = {type: "LIGHT", layer: "FOG", visible: true, zIndex: 0, position: {x: 2000, y: 1400}, scale: {x: 1, y: 1}, rotation: 0, attenuationRadius: 900, falloff: 0, outerAngle: 360, lightType: "PRIMARY"};
    const door = {type: "WALL", layer: "FOG", visible: true, zIndex: 0, position: {x: 0, y: 1700}, scale: {x: 1, y: 1}, rotation: 0, points: [{x: 0, y: 0}, {x: 4000, y: 0}]};
    await scene((o, own) => { o.own = own; o.poke(); }, [lit, door]);
    await delay(900);
    assert.equal(await state(ogre), "waits", "a closed door");
    // Open for a blink only, as when the DM redraws something.
    await scene((o, [l, d]) => { o.own = [l]; o.poke(); setTimeout(() => { o.own = [l, d]; o.poke(); }, 120); }, [lit, door]);
    await delay(900);
    assert.equal(await state(ogre), "waits", "a flicker shows nobody");
    const opened = Date.now();
    await scene((o, own) => { o.own = own; o.poke(); }, [lit]);
    const said = dm.getByText("The players can see Ogre now.").waitFor();
    await until("the ogre is seen", async () => await state(ogre) === "shown" && (await token(ogre)).visible);
    await said;
    console.log("seen after", Date.now() - opened, "ms");
    // The bar lists three turns ahead; go round until the ogre's comes up.
    await until("the turn bar names it", async () => {
      if ((await bar()).includes("Ogre")) return true;
      await dm.locator('#dm-initiative [data-edit="next"]').click();
      await delay(600);
    });
    if (shots) await dm.screenshot({path: path.join(shots, "3-seen.png")});
    assert.equal(await state(boss), "hidden", "a truly hidden enemy stays hidden in plain sight");

    // It stays known behind the door, and Hide hides it for good.
    await scene((o) => { o.own = []; o.poke(); });
    await delay(700);
    assert.equal(await state(ogre), "shown");
    await press(ogre, "Hide");
    await scene((o, own) => { o.own = own; o.poke(); }, [lit]);
    await delay(900);
    assert.equal(await state(ogre), "hidden");

    // Without fog the map can't tell, and the dashboard says so.
    await scene((o) => { o.filled = false; o.scene.delete("cut"); o.own = []; o.poke(); });
    await press(ogre, "Show when seen");
    await dm.getByText("This map has no fog or its token isn't on it, so reveal it yourself.").waitFor();
    assert.equal(await state(ogre), "waits");
    await press(ogre, "Keep hidden");
    await until("kept hidden", async () => await state(ogre) === "hidden");

    // R267: revealed and hidden on the map, from our menu and with Owlbear's own Show and Hide.
    const choose = (id, row) => scene((o, [id, row]) => o.menus.find((m) => m.id === "com.aurora-tracker/" + id)
      .onClick({items: [...o.scene.values()].filter((i) => i.metadata["com.aurora-tracker/link"]?.row === row).map((i) => JSON.parse(JSON.stringify(i)))}), [id, row]);
    const byHand = (row, visible) => scene((o, [row, visible]) => { for (const i of o.scene.values()) if (i.metadata["com.aurora-tracker/link"]?.row === row) i.visible = visible; o.poke(); }, [row, visible]);
    await choose("reveal", ogre);
    assert.equal(await state(ogre), "shown", "Reveal to players");
    await until("its token shows", async () => (await token(ogre)).visible);
    await choose("hide", ogre);
    assert.equal(await state(ogre), "hidden", "Hide from players");
    await until("its token hides", async () => !(await token(ogre)).visible);
    await byHand(ogre, true);
    await until("Owlbear's Show reveals", async () => await state(ogre) === "shown");
    await until("the token agrees", async () => (await token(ogre)).metadata[LINK].revealed);
    await byHand(ogre, false);
    await until("Owlbear's Hide hides", async () => await state(ogre) === "hidden");
    assert.equal(await state(boss), "hidden", "nobody else changed");

    // R266: players' tokens carry a light, but only where there are walls.
    const LIGHT = "com.aurora-tracker/light";
    const party = async () => (await scene((o) => [...o.scene.values()])).filter((i) => i.metadata[LINK]?.kind === "player");
    const lamps = async () => (await scene((o) => o.own)).filter((i) => i.type === "LIGHT" && i.metadata?.[LIGHT]);
    const players = (await rowsNow()).filter((r) => r.member_id && !r.enemy).map((r) => r.id);
    await scene((o, rows) => { new BroadcastChannel("aurora-obr").postMessage({type: "add", id: 1, rows}); }, players);
    await until("the players are on the map", async () => (await party()).length > 1 && (await party()).every((i) => LIGHT in i.metadata));
    const heroes = await party();
    assert.ok(heroes.length > 1 && heroes.every((i) => i.metadata[LIGHT] === 40), "a torch");
    assert.equal((await lamps()).length, 0, "no walls, no lights");
    await scene((o, door) => { o.own = [door]; o.poke(); }, door);
    await until("everyone has a light", async () => (await lamps()).length === heroes.length);
    assert.ok((await lamps()).every((l) => l.attenuationRadius === 40 * 30 + 75));
    // R268: in daylight they see far beyond, up to the walls, and past the DM's own lamp.
    const reach = async () => (await lamps()).map((l) => l.attenuationRadius);
    await post("places/light", {daylight: true});
    await until("daylight", async () => { await scene((o) => o.poke()); return (await reach()).length === heroes.length && (await reach()).every((r) => r === 1000 * 30 + 75); });
    assert.equal(await scene((o) => o.meta["com.aurora-tracker/daylight"]), true, "the scene remembers it");
    await scene((o, [id, lit]) => { o.own.push({...lit, id: "lamp", attachedTo: id, metadata: {}}); o.poke(); }, [heroes[0].id, lit]);
    await delay(400);
    assert.equal((await lamps()).length, heroes.length);
    await scene((o) => { o.own = o.own.filter((i) => i.id !== "lamp"); o.poke(); });
    await post("places/light", {daylight: false});
    await until("dark again", async () => { await scene((o) => o.poke()); return (await reach()).every((r) => r === 40 * 30 + 75); });
    // A moved token takes its light along, and the DM's own light wins.
    await scene((o, [id]) => { const i = o.scene.get(id); i.position = {x: 3000, y: 300}; o.poke(); }, [heroes[0].id]);
    await until("the light follows", async () => (await lamps()).some((l) => l.attachedTo === heroes[0].id && l.position.x > 2900));
    await scene((o, [id, lit]) => { o.own.push({...lit, id: "dms", attachedTo: id, metadata: {}}); o.poke(); }, [heroes[0].id, lit]);
    await until("the DM's own light is the only one", async () => !(await lamps()).some((l) => l.attachedTo === heroes[0].id));
    await dm.evaluate(() => { const box = document.querySelector('[data-dm-setting="tokenLights"]'); box.click(); });
    await until("the setting turns them off", async () => { await scene((o) => o.poke()); return !(await lamps()).length && (await party()).every((i) => !(LIGHT in i.metadata)); });
    assert.deepEqual(errors, []);
    console.log("seen-enemies: all checks passed");
  } finally {
    await browser?.close();
    service.stdin.end();
    service.kill();
    await delay(200);
    fs.rmSync(data, {recursive: true, force: true});
  }
}

main().catch((error) => { console.error(error); process.exit(1); });

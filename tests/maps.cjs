// R263 from start to end: plan a fight, then switch maps with it during a session.
//
//   cargo build --bins && node tests/maps.cjs
//
// The helpers, the dashboard and the whole extension are real. Owlbear is a stand-in: an in-memory
// scene. MAPS_SHOTS=<folder> saves screenshots, MAPS_ART=<folder> has pictures for them (city.jpg,
// sewer.jpg), and AURORA_PARTY picks another built helper.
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
const {MAPS_SHOTS: shots, MAPS_ART: art} = process.env;
if (shots) fs.mkdirSync(shots, {recursive: true});
const OWLBEAR = "https://www.owlbear.rodeo", EXT = "https://gtarne2.github.io/roundtable-5e-tracker";

const picture = name => ({name: name[0].toUpperCase() + name.slice(1), image: {url: `https://maps.test/${name}.jpg`, mime: "image/jpeg", width: 1600, height: 1000}, grid: {dpi: 50, offset: {x: 0, y: 0}}, scale: {x: 1, y: 1}, rotation: 0});

const SDK = `
const store = window.owlbear ??= {scene: new Map(), selection: [], room: {}, meta: {}, metaListeners: [], itemListeners: [], views: [], picks: window.firstPick ? [${JSON.stringify(picture("sewer"))}] : [], next: 1,
  grid: {Type: "SQUARE", Measurement: "CHEBYSHEV", Color: "DARK", Opacity: 0.5, LineType: "SOLID", LineWidth: 2, Scale: "5ft"}, fog: {Filled: false, Color: "#222222"}};
const copy = (v) => JSON.parse(JSON.stringify(v));
function builder(type, extra) {
  const item = {id: "item-" + store.next++ + "-" + Math.random().toString(36).slice(2), type, metadata: {}, visible: true, position: {x: 0, y: 0}, scale: {x: 1, y: 1}, rotation: 0, ...extra};
  const api = new Proxy({}, {get: (_, key) => key === "build" ? () => item : (value) => {
    if (key === "plainText") item.text = {plainText: value, richText: []}; else item[key] = value;
    return api;
  }});
  return api;
}
export const buildImage = (image, grid) => builder("IMAGE", {image, grid});
export const buildLabel = () => builder("LABEL", {}), buildCurve = () => builder("CURVE", {}), buildShape = () => builder("SHAPE", {}), buildEffect = () => builder("EFFECT", {}), buildLight = () => builder("LIGHT", {});
const pick = (filter) => [...store.scene.values()].filter((i) => Array.isArray(filter) ? filter.includes(i.id) : filter ? filter(i) : true);
const none = async () => {}, off = () => () => {};
const props = (name) => Object.fromEntries(Object.keys(store[name]).flatMap((k) => [["get" + k, async () => k === "Scale" ? {raw: store[name][k], parsed: {multiplier: 5, unit: "ft"}} : store[name][k]], ["set" + k, async (v) => { store[name][k] = v; }]]));
const changed = () => { for (const fn of store.itemListeners) fn(copy(pick())); };
export default {
  onReady: (fn) => { setTimeout(fn, 0); },
  action: {setBadgeText: none, setBadgeBackgroundColor: none},
  assets: {
    // As the real one answers.
    downloadImages: async (many, search) => { if (search === "") throw new Error('"defaultSearch" is not allowed to be empty'); return copy(store.picks); },
    downloadScenes: async () => []},
  broadcast: {sendMessage: none, onMessage: off},
  contextMenu: {create: none},
  party: {getPlayers: async () => []},
  player: {getId: async () => "dm", getRole: async () => "GM", getSelection: async () => [], onChange: off, select: none},
  popover: {open: none, close: none},
  room: {id: "1077345926", getMetadata: async () => store.room, setMetadata: async (m) => { Object.assign(store.room, m); }, onMetadataChange: off},
  scene: {
    isReady: async () => !store.shut, onReadyChange: off, getMetadata: async () => copy(store.meta),
    setMetadata: async (m) => { for (const [k, v] of Object.entries(m)) if (v === undefined) delete store.meta[k]; else store.meta[k] = copy(v); for (const fn of store.metaListeners) fn(copy(store.meta)); },
    onMetadataChange: (fn) => { store.metaListeners.push(fn); return () => {}; },
    grid: {...props("grid"), getDpi: async () => 150, snapPosition: async (p) => p}, fog: {...props("fog"), onChange: off},
    items: {
      getItems: async (f) => copy(pick(f)),
      addItems: async (list) => { for (const i of list) { if (store.scene.has(i.id)) throw new Error("same id twice"); store.scene.set(i.id, copy(i)); } changed(); },
      deleteItems: async (ids) => { for (const id of ids) store.scene.delete(id); changed(); },
      updateItems: async (ids, fn) => { const drafts = pick(Array.isArray(ids) && ids[0]?.id ? ids.map((i) => i.id) : ids).map(copy); fn(drafts); for (const d of drafts) store.scene.set(d.id, d); changed(); },
      getItemBounds: async () => ({min: {x: 0, y: 0}, max: {x: 1, y: 1}, width: 1, height: 1, center: {x: 0, y: 0}}),
      onChange: (fn) => { store.itemListeners.push(fn); return () => {}; },
    },
    local: {getItems: async () => [], addItems: none, deleteItems: none, updateItems: none, onChange: off},
  },
  theme: {getTheme: async () => ({mode: "DARK"})},
  viewport: {getWidth: async () => 1600, getHeight: async () => 900, getScale: async () => 1, inverseTransformPoint: async (p) => p, onChange: off, animateToBounds: async (b) => { store.views.push(b); }},
};`;

async function until(what, test, tries = 120) {
  for (let i = 0; i < tries; i++) {
    const value = await test();
    if (value) return value;
    await delay(100);
  }
  throw new Error("Timed out: " + what);
}

/** A helper as the launcher starts it: one line in, one line out, gone when the pipe closes. */
const running = new Set();
async function helper(data, options) {
  const child = spawn(bin, ["serve"], {env: {...process.env, HOME: data, XDG_DATA_HOME: data, LOCALAPPDATA: data}, stdio: ["pipe", "pipe", "inherit"]});
  running.add(child);
  child.stdin.write(JSON.stringify(options) + "\n");
  const [line] = await once(createInterface({input: child.stdout}), "line");
  const {url, role} = JSON.parse(line);
  const call = async (action, body) => {
    const response = await fetch(url + "/" + action, {method: "POST", headers: {Origin: "null"}, body: body && JSON.stringify(body)});
    if (!response.ok) throw new Error(action + ": " + await response.text());
    return response.json();
  };
  const stop = async () => { const gone = once(child, "exit"); child.stdin.end(); child.kill(); await gone; running.delete(child); };
  return {url, role, call, stop};
}

/** The dashboard page, put together from the same files the launchers use. */
function dashboard(url, folder) {
  const rust = fs.readFileSync(path.join(root, "src/bin/party_runtime/host.rs"), "utf8");
  const page = rust.slice(rust.indexOf("fn dashboard("), rust.indexOf("struct Address"));
  const list = part => [...part.matchAll(/(launcher|sheet)!\("([^"]+)"\)/g)]
    .map(([, kind, name]) => fs.readFileSync(path.join(root, kind === "launcher" ? "launcher" : "src/combat", name), "utf8"));
  const [styles, rest] = page.split("let scripts");
  const html = fs.readFileSync(path.join(root, "launcher/dm-dashboard.html"), "utf8");
  const file = path.join(folder, "dashboard.html");
  fs.writeFileSync(file, `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>DM dashboard</title><style>${list(styles).join("")}</style></head>`
    + `<body data-party-lobby="true" data-party-url="${url}" data-refresh-url="">${html}<script>${list(rest.split("format!(")[0]).join("\n")}</script></body></html>`);
  return pathToFileURL(file).href;
}

const TYPES = {".js": "text/javascript", ".html": "text/html", ".css": "text/css", ".png": "image/png", ".svg": "image/svg+xml", ".jpg": "image/jpeg"};
async function room(browser, errors) {
  const context = await browser.newContext({viewport: shots ? null : {width: 1920, height: 1080}});
  context.setDefaultTimeout(10_000);
  await context.route(OWLBEAR + "/**", route => route.fulfill({contentType: "text/html", body: `<title>Owlbear</title><iframe src="${EXT}/background.html"></iframe>`}));
  await context.route(EXT + "/**", route => {
    const name = path.basename(new URL(route.request().url()).pathname);
    if (name.startsWith("obr-sdk")) return route.fulfill({contentType: "text/javascript", body: SDK});
    const file = path.join(root, "owlbear", name);
    return fs.existsSync(file) ? route.fulfill({contentType: TYPES[path.extname(name)] || "text/plain", body: fs.readFileSync(file)}) : route.fulfill({status: 404});
  });
  await context.route("https://maps.test/**", route => {
    const file = art && path.join(art, path.basename(new URL(route.request().url()).pathname));
    return file ? route.fulfill({contentType: "image/jpeg", body: fs.readFileSync(file)})
      : route.fulfill({contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1000"><rect width="1600" height="1000" fill="#465"/></svg>'});
  });
  const page = await context.newPage();
  page.on("pageerror", error => errors.push(error.message));
  page.setDefaultTimeout(10_000);
  return {context, page};
}
const shot = async (page, name) => shots && await delay(400) !== null && page.screenshot({path: path.join(shots, name + ".png")});
/** Opens Owlbear with the dashboard's own button, and hands back the extension's page there. */
async function openMap(context, page, frame = "#dm-map") {
  const button = page.frameLocator(frame).getByRole("button");
  await button.waitFor();
  await delay(500); // Chromium drops a click on a frame it hasn't painted yet.
  const [tab] = await Promise.all([context.waitForEvent("page"), button.click()]);
  const extension = await until("the extension", () => tab.frames().find(f => f.url().endsWith("background.html")));
  await extension.waitForFunction(() => window.owlbear);
  await page.locator('#dm-owlbear-state[data-linked="true"]').waitFor({state: "attached", timeout: 15_000});
  return {tab, scene: extension};
}

async function planning(browser, data, folder, errors) {
  const dm = await helper(data, {mode: "plan", profile: "dm", name: "DM"});
  assert.equal(dm.role, "plan");
  const {context, page} = await room(browser, errors);
  await page.goto(dashboard(dm.url, folder));
  await page.getByRole("heading", {name: "Plan fights", level: 1}).waitFor();
  assert(await page.locator("#dm-initiative").isHidden(), "no turn order while planning");
  assert.equal(await page.getByRole("button", {name: "Copy invite"}).count(), 0);
  await page.getByText("Nothing here yet").waitFor();
  await shot(page, "1-empty");

  // A fight without any map, in one line of words.
  await page.getByRole("button", {name: "New fight"}).click();
  await page.locator("#dm-plan-name").fill("Rat cellar");
  const sky = page.getByRole("radiogroup", {name: "How light is it?"}), saved = async () => (await dm.call("places/list", {})).places.find(p => p.name === "Rat cellar")?.daylight;
  await sky.getByLabel("Daylight").check();
  await until("daylight is saved", async () => await saved() === true);
  await sky.getByLabel("Dark").check();
  await until("and dark again", async () => await saved() === undefined);
  await page.locator("#dm-plan-words").fill("5 giant rats and a wererat, two gelatinous cueb and a snorfblat");
  await page.getByRole("button", {name: "Add", exact: true}).click();
  await page.getByText("No “snorfblat” in your library").waitFor();
  const foes = page.locator("#dm-plan-foes li");
  assert.deepEqual(await foes.locator("strong").allTextContents(), ["Giant Rat", "Wererat", "Gelatinous Cube"]);
  assert.deepEqual(await foes.locator("b").allTextContents(), ["5", "1", "2"]);
  await page.getByRole("button", {name: "One fewer Gelatinous Cube"}).click();
  await page.getByRole("button", {name: "One fewer Gelatinous Cube"}).click();
  assert.equal(await foes.count(), 2);
  assert.match(await page.locator("#dm-plan-rating").textContent(), /Deadly|High/);
  await page.locator("#dm-plan-level").fill("7");
  await page.locator("#dm-plan-level").press("Tab");
  assert.match(await page.locator("#dm-plan-rating").textContent(), /Easy|Low|Trivial/);

  // Its map, and two more, from Owlbear.
  // Pressed before Owlbear is open, the picker comes up by itself once it is.
  await page.getByRole("button", {name: "Pick its map in Owlbear"}).click();
  await page.getByText("Press Open map below").waitFor();
  assert.equal(context.pages().length, 1, "no empty tab");
  await context.addInitScript(() => { window.firstPick = "sewer"; });
  const {tab, scene} = await openMap(context, page);
  await page.locator("#dm-plan-map img").waitFor();
  assert.equal(await page.locator("#dm-plan-name").inputValue(), "Rat cellar", "the fight kept its name");
  await scene.evaluate(list => { owlbear.picks = list; }, [picture("city")]);
  // One press goes to the Owlbear tab.
  await page.bringToFront();
  await page.evaluate(() => { const open = window.open; window.open = (...args) => { const made = open(...args); window.went = args[1]; return made; }; });
  await page.getByRole("button", {name: "Add maps from Owlbear"}).click();
  await page.locator("#dm-plan-places li").nth(1).waitFor();
  assert.equal(await page.evaluate(() => window.went), "roundtable-map");
  assert.equal(context.pages().length, 2, "the tab that is open, not another");
  assert.equal(await page.locator("#dm-plan-name").inputValue(), "City", "the new map is open");
  await page.locator("#dm-plan-places button").first().click();

  // A picture that is gone says so.
  await context.route("https://maps.test/city.jpg", route => route.fulfill({status: 404}));
  await page.reload();
  await page.locator("#dm-plan-places button", {hasText: "City"}).click();
  await page.getByText("This map's picture didn't load").waitFor();
  await context.unroute("https://maps.test/city.jpg");
  await page.reload();
  await page.locator("#dm-plan-places button").first().click();
  await page.locator("#dm-plan-map img").waitFor();

  // Where they start: one dragged, the rest stay put.
  const tokens = page.locator(".dm-plan-token:not(.dm-plan-start)"), spots = () => tokens.evaluateAll(list => list.map(t => [t.style.left, t.style.top].join()));
  assert.equal(await tokens.count(), 6);
  const before = await spots();
  assert.equal(new Set(before).size, 6, "nobody shares a square");
  const box = await page.locator("#dm-plan-map").boundingBox(), one = await tokens.first().boundingBox();
  await page.mouse.move(one.x + one.width / 2, one.y + one.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * .25, box.y + box.height * .25, {steps: 4});
  await page.mouse.up();
  const after = await spots();
  assert.notEqual(after[0], before[0]);
  assert.deepEqual(after.slice(1), before.slice(1));
  // What each enemy can do, beside the map. A press on a token picks that one.
  const block = page.locator("#dm-plan-stats"), which = page.locator("#dm-plan-which button");
  assert.match(await block.textContent(), /Giant Rat.*Armor Class.*Pack Tactics.*Bite/s);
  assert.equal(await foes.first().locator(".dm-plan-numbers").textContent(), "AC 12 · HP 7 · 30 ft.");
  assert.equal(await which.nth(1).getAttribute("aria-pressed"), "true", "the one just dragged");
  await page.locator("#dm-plan-alias").fill("Old Whiskers");
  await page.locator("#dm-plan-hp").fill("20");
  await page.locator("#dm-plan-ac").fill("14");
  await page.locator("#dm-plan-start").selectOption("seen");
  await foes.first().getByText("1 of 5 when seen").waitFor();
  await page.locator("#dm-plan-start").selectOption("visible");
  assert.equal(await which.nth(1).textContent(), "OW");
  assert.equal(await which.nth(2).getAttribute("aria-label"), "Giant Rat 1", "the numbers close up");
  assert.equal(await foes.first().locator(".dm-plan-numbers").textContent(), "AC 12 to 14 · HP 7 to 20 · 30 ft.");
  await foes.first().getByText("1 of 5 visible").waitFor();
  assert.equal(await page.locator(".dm-plan-token.dm-plan-hidden").count(), 5);
  await which.first().click();
  assert.equal(await page.locator("#dm-plan-start").inputValue(), "mixed");
  await page.getByRole("button", {name: "Wererat", exact: true}).click();
  assert.match(await block.textContent(), /Shapechanger/);
  await page.locator("#dm-plan-arrives").selectOption("2");
  await foes.nth(1).getByText("1 in round 2").waitFor();
  await page.locator("#dm-plan-notes").fill("The rats come up out of the water in round 2.");
  await until("everything is saved", async () => (await page.locator("#dm-plan-saved").textContent()) === "Everything is saved as you go" && (await dm.call("places/list", {})).places[0].notes);
  await page.evaluate(() => scrollTo(0, 0));
  await shot(page, "2-plan");
  if (shots) {
    for (const [width, height] of [[1366, 768], [1536, 864]]) {
      await page.setViewportSize({width, height});
      await shot(page, "2-plan-" + width);
    }
    await page.setViewportSize({width: 1920, height: 1000});
  }
  // A caster's spells open in the rules search.
  await page.locator("#dm-plan-words").fill("a mage");
  await page.getByRole("button", {name: "Add", exact: true}).click();
  await page.getByRole("button", {name: "Mage", exact: true}).click();
  await block.getByRole("button", {name: "fireball"}).click();
  await page.locator("#dm-rules-detail h3", {hasText: "Fireball"}).waitFor();
  await page.locator("#dm-rules-close").click();
  await page.getByRole("button", {name: "One fewer Mage"}).click();

  // The library fills the open fight, and a copy is a fight of its own.
  await page.getByRole("button", {name: "Monster library"}).click();
  await page.locator("#monster-search").fill("ogre");
  await page.getByRole("button", {name: "Add to this fight"}).click();
  await foes.nth(2).waitFor();
  await page.getByRole("button", {name: "Make a copy"}).click();
  await page.locator("#dm-plan-places li").nth(2).waitFor();
  assert.equal(await page.locator("#dm-plan-name").inputValue(), "Rat cellar (copy)");
  await page.getByRole("button", {name: "Delete", exact: true}).click();
  await page.getByRole("button", {name: "Delete it for good"}).click();
  await until("the copy is gone", async () => await page.locator("#dm-plan-places li").count() === 2);
  await page.locator("#dm-plan-places button").first().click();
  await page.getByRole("button", {name: "One fewer Ogre"}).click();
  await until("no ogre", async () => (await dm.call("places/list", {})).places[0].foes.length === 2);
  await context.close();
  await dm.stop();
}

async function playing(browser, data, folder, errors) {
  const dm = await helper(data, {mode: "session", profile: "dm", name: "DM", binds: ["127.0.0.1"]});
  const {invite} = await dm.call("invite");
  const players = [];
  for (const name of ["Lark", "Rowan"]) players.push(await helper(path.join(folder, name), {mode: "join", profile: "sheet:" + name, name, invite}));
  const {context, page} = await room(browser, errors);
  await page.goto(dashboard(dm.url, folder));
  await page.locator("#dm-initiative").getByText("Rowan").first().waitFor();
  const maps = page.locator("#dm-maps-open"), dialog = page.locator("#dm-maps");
  const board = async () => (await dm.call("state")).combat;
  const enemies = async () => (await board()).rows.filter(row => row.enemy);
  // Open map is at the top until Owlbear is open.
  await shot(page, "3-owlbear-first");
  const {scene} = await openMap(context, page, "#dm-map-top iframe");
  await page.locator("#dm-map-top iframe").waitFor({state: "hidden"});
  await maps.click();
  await page.getByRole("button", {name: "Show map"}).waitFor();
  await scene.evaluate(() => { owlbear.scene.set("hand", {id: "hand", type: "IMAGE", layer: "MAP", name: "Tavern", visible: true, metadata: {}, position: {x: 0, y: 0}, scale: {x: 1, y: 1}, rotation: 0,
    image: {url: "https://maps.test/city.jpg", mime: "image/jpeg", width: 1600, height: 1000}, grid: {dpi: 100, offset: {x: 0, y: 0}}}); });
  const items = () => scene.evaluate(() => [...owlbear.scene.values()].map(i => ({id: i.id, name: i.name, layer: i.layer, visible: i.visible, position: i.position, scale: i.scale, light: i.metadata["com.aurora-tracker/light"], link: i.metadata["com.aurora-tracker/link"]})));
  const tokens = async kind => (await items()).filter(i => i.link?.kind === kind);
  const shown = name => until(name + " is up", async () => (await items()).some(i => i.layer === "MAP" && i.name === name));

  // Two clicks: Maps, then the city.
  await dialog.getByRole("button", {name: /City/}).click();
  await dialog.waitFor({state: "hidden"});
  await shown("City");
  await until("the party's markers", async () => (await tokens("player")).length === 2);
  assert.equal((await enemies()).length, 0);
  // The scene the DM had open by hand became a map of its own.
  await until("the tavern is kept", async () => (await dm.call("places/list", {})).places.some(p => p.name === "Tavern" && p.has_scene));

  // The fight: its map, its enemies on their spots, the party at its start.
  await maps.click();
  // R269: daylight for the map that is up, and only for that one.
  const light = dialog.getByRole("radiogroup", {name: "City:"});
  assert(await light.getByLabel("Dark").isChecked());
  await light.getByLabel("Daylight").check();
  await until("daylight", async () => (await tokens("player")).every(token => token.light === 1000));
  await dialog.locator('[aria-pressed="true"]', {hasText: "City"}).waitFor();
  await shot(page, "4-maps");
  await dialog.getByRole("button", {name: /Rat cellar/}).click();
  await shown("Sewer");
  assert.equal((await enemies()).length, 5);
  const foes = await until("the enemies' tokens", async () => { const list = await tokens("enemy"); return list.length === 5 && list; });
  assert.equal(foes.filter(token => token.visible).length, 1, "the rest are hidden until the DM reveals them");
  const boss = (await enemies()).find(row => row.enemy.alias === "Old Whiskers").enemy;
  assert.deepEqual([boss.revealed, boss.hp, boss.max_hp, boss.ac], [true, 20, 20, 14]);
  await page.locator("#dm-waves").getByText("Arrives in round 2").waitFor();
  await page.locator("#dm-fight-notes").getByText("out of the water").waitFor();
  const plan = (await dm.call("places/list", {})).places.find(p => p.name === "Rat cellar"), [x, y] = plan.foes[0].spots[0];
  assert(foes.some(token => token.position.x === x * 150 && token.position.y === y * 150), "on the spot the DM dragged it to");
  await until("their own light again", async () => (await tokens("player")).every(token => token.light === 40));
  assert((await tokens("player")).every(token => token.scale.x === 1 && token.position.x < 5 * 150), "the party at its start, full size");
  await page.getByText(/Rat cellar: 5 giant rats, 1 wererat/).waitFor();
  await shot(page, "5-fight-ready");

  // Leaving in the middle of it asks, and keeps everything.
  await page.locator("[data-edit=start]").click();
  await page.getByRole("button", {name: "Roll for them and start"}).click();
  await until("the fight runs", async () => (await board()).running);
  await page.locator("[data-edit=next]").click();
  await until("a turn went by", async () => (await board()).current);
  const hurt = (await enemies())[0];
  await dm.call("row_hp", {room_id: (await dm.call("state")).room_id, row: hurt.id, healing: false, amount: 3});
  const left = await board();
  await scene.evaluate(row => { const token = [...owlbear.scene.values()].find(i => i.metadata["com.aurora-tracker/link"]?.row === row); token.position = {x: 1575, y: 975}; }, hurt.id);
  await maps.click();
  await dialog.getByRole("button", {name: /City/}).click();
  await page.getByText("A fight is still going at Rat cellar").waitFor();
  await shot(page, "6-pause");
  await page.getByRole("button", {name: "Pause it and show City"}).click();
  await shown("City");
  await until("no enemies in town", async () => (await enemies()).length === 0 && (await tokens("enemy")).length === 0);
  if (await page.locator("dialog[open]").count()) await page.keyboard.press("Escape"); // The recap.
  await maps.click();
  await dialog.getByText("Paused in round " + left.round).waitFor();
  await dialog.getByRole("button", {name: /Rat cellar/}).click();
  await shown("Sewer");
  await until("the same enemies", async () => (await tokens("enemy")).length === 5);
  const back = await board();
  assert.deepEqual([back.running, back.round, back.current], [false, left.round, left.current], "waiting where it was");
  assert.equal(back.rows.find(row => row.id === hurt.id).enemy.hp, left.rows.find(row => row.id === hurt.id).enemy.hp);
  assert.deepEqual((await tokens("enemy")).find(token => token.link.row === hurt.id).position, {x: 1575, y: 975}, "tokens stand where they stood");
  await until("no save left behind", async () => !(await board()).save_details.some(saved => saved.name.startsWith("Paused")));

  // Reinforcements come with their round, also after a pause.
  await page.locator("[data-edit=start]").click();
  await until("the fight goes on", async () => (await board()).running);
  while ((await board()).round < 2) {
    const {revision} = await board();
    await page.locator("[data-edit=next]").click();
    await until("the next turn", async () => (await board()).revision > revision);
  }
  await page.getByText("Round 2: Wererat arrived.").waitFor();
  assert.equal((await enemies()).length, 6);
  await until("its token", async () => (await tokens("enemy")).length === 6);
  assert(await page.locator("#dm-waves").isHidden());
  // They win, and leave.
  const {room_id} = await dm.call("state");
  for (const row of (await enemies()).slice(1)) await dm.call("row_hp", {room_id, row: row.id, healing: false, amount: 99});
  const survivor = (await enemies()).find(row => row.enemy.hp);
  await dm.call("row_hp", {room_id, row: survivor.id, healing: false, amount: 1});
  await page.locator("#dm-turns").getByText(/16\s*\/\s*20/).first().waitFor();
  await page.locator("[data-edit=end]").first().click();
  if (await page.locator("#dm-end-confirm").isVisible()) await page.locator("#dm-end-confirm").click();
  await until("the fight is over", async () => !(await board()).running);
  await delay(300);
  if (await page.locator("dialog[open]").count()) await page.keyboard.press("Escape");

  // Every map comes back the way they left it.
  const visit = async (name, map) => {
    await maps.click();
    await dialog.getByRole("button", {name}).first().click();
    await dialog.waitFor({state: "hidden"});
    await shown(map);
  };
  const lie = async () => (await enemies()).map(row => [row.id, row.enemy.hp]).sort();
  const trip = async words => {
    const before = await lie();
    await visit(/City/, "City");
    await until("nobody follows them to town", async () => (await enemies()).length === 0 && (await tokens("enemy")).length === 0);
    await maps.click();
    await dialog.getByRole("button", {name: /Rat cellar/}).getByText(words).waitFor();
    if (words === "Cleared") await shot(page, "8-cleared");
    await dialog.getByRole("button", {name: /Rat cellar/}).click();
    await dialog.waitFor({state: "hidden"});
    await shown("Sewer");
    assert.deepEqual(await lie(), before);
    await until("their tokens", async () => (await tokens("enemy")).length === before.length);
    const now = await board();
    assert.deepEqual([now.running, now.round], [false, 1]);
    return now;
  };
  assert(!(await trip("1 of 6 enemies left")).ended);
  assert.deepEqual((await tokens("enemy")).find(token => token.link.row === hurt.id).position, {x: 1575, y: 975}, "and the tokens where they stood");
  await dm.call("row_hp", {room_id, row: survivor.id, healing: false, amount: 99});
  assert((await trip("Cleared")).ended, "nobody is asked to fight the dead");
  await until("Clear the field", () => page.getByRole("button", {name: "Clear the field"}).isVisible());
  await page.getByRole("button", {name: "Clear the field"}).click();
  await until("the bodies are gone", async () => (await enemies()).length === 0);
  await trip("Cleared");
  // Until the DM wants the plan again.
  await maps.click();
  await dialog.getByRole("button", {name: "Start over"}).click();
  await dialog.getByRole("button", {name: "Everyone back, as planned?"}).click();
  await dialog.waitFor({state: "hidden"});
  assert.equal((await enemies()).filter(row => row.enemy.hp === row.enemy.max_hp).length, 5);
  await until("and their tokens", async () => (await tokens("enemy")).length === 5);
  await visit(/City/, "City");
  await maps.click();
  await dialog.getByRole("button", {name: "Start over"}).click();
  await dialog.getByRole("button", {name: "Everyone back, as planned?"}).click();
  await dialog.getByRole("button", {name: "Start over"}).waitFor({state: "hidden"});
  await until("nothing is kept", async () => !(await board()).save_details.length);
  await page.locator("#dm-maps-close").click();

  // The plan page is also a click away at the table.
  await maps.click();
  await page.locator("#dm-maps-edit").click();
  await page.getByRole("button", {name: "Back to the table"}).waitFor();
  assert(await page.locator("#dm-initiative").isHidden());
  await shot(page, "7-plan-at-the-table");
  await page.getByRole("button", {name: "Back to the table"}).click();
  await page.locator("#dm-initiative").waitFor();
  await context.close();
  for (const player of players) await player.stop();
  await dm.stop();
}

(async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "roundtable-maps-")), data = path.join(folder, "dm");
  fs.mkdirSync(data);
  const browser = await chromium.launch({args: shots ? ["--force-device-scale-factor=2", "--window-size=1920,1080"] : []}), errors = [];
  try {
    await planning(browser, data, folder, errors);
    await playing(browser, data, folder, errors);
    assert.deepEqual(errors, []);
    console.log("ok");
  } catch (error) {
    for (const context of browser.contexts()) await context.pages()[0]?.screenshot({path: path.join(os.tmpdir(), "maps-failed.png")}).catch(() => {});
    console.error(errors);
    throw error;
  } finally {
    for (const child of running) child.kill();
    await browser.close();
    fs.rmSync(folder, {recursive: true, force: true});
  }
})().catch(error => { console.error(error); process.exit(1); });

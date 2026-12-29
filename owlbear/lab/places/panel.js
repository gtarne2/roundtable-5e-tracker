import OBR, { buildImage, buildLine } from "../../obr-sdk-3.1.0.js";
import { capture, freshIds, mapIds, patient, readGrid, show, slowed } from "./places.js?v=6";

const LAB = new URL(".", import.meta.url).href, ICONS = new URL("../../", import.meta.url).href;
const DPI = 150, el = (id) => document.getElementById(id);
const report = [];
const say = (line) => { report.push(line); el("report").textContent = report.join("\n"); };
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

const places = new Map();
let open = null, original = null, busy = false;

const GRID = (opacity) => ({ type: "SQUARE", measurement: "CHEBYSHEV", scale: "5ft", style: { lineColor: "DARK", lineOpacity: opacity, lineType: "SOLID", lineWidth: 2 } });
const FOG = { filled: false, style: { color: "#222222" } };
const map = (name, file, width, height) => buildImage({ url: LAB + file, mime: "image/jpeg", width, height }, { dpi: width / 32, offset: { x: 0, y: 0 } })
  .name(name).layer("MAP").position({ x: 0, y: 0 }).locked(true).build();
const token = (name, icon, x, y, size) => buildImage({ url: `${ICONS}token-${icon}.png`, mime: "image/png", width: 256, height: 256 }, { dpi: 256, offset: { x: 128, y: 128 } })
  .name(name).layer("CHARACTER").position({ x: x * DPI, y: y * DPI }).scale({ x: size, y: size }).build();
const PARTY = ["class-wizard", "class-rogue", "class-cleric", "class-fighter"];

function build() {
  const marks = PARTY.map((icon, i) => token(`Marker ${i + 1}`, icon, 15 + i * 0.7, 13, 0.6));
  places.set("City", { grid: GRID(0), fog: FOG, items: [map("City", "city-1600.jpg", 1600, 1000), ...marks] });
  const fight = PARTY.map((icon, i) => token(`Hero ${i + 1}`, icon, 28.5, 8.5 + i, 1));
  const foes = Array.from({ length: 7 }, (_, i) => ({ ...token(`Goblin ${i + 1}`, "monster", 10.5 + (i % 3) * 2, 7.5 + i, 1), visible: i > 2 }));
  places.set("Throne room", { grid: GRID(0.3), fog: FOG, items: [map("Throne room", "throne-1600.jpg", 1600, 1000), ...fight, ...foes] });
  const walls = Array.from({ length: 500 }, (_, i) => buildLine().startPosition({ x: 0, y: 0 }).endPosition({ x: 120, y: 0 })
    .position({ x: (i % 32) * DPI, y: Math.floor(i / 32) * DPI }).strokeColor("#ff4d4d").strokeWidth(6).layer("DRAWING").name("Wall").build());
  places.set("500 drawings", { grid: GRID(0.3), fog: FOG, items: [map("Sewers", "sewer-1600.jpg", 1600, 1000), ...walls] });
  places.set("Very big map", { grid: GRID(0), fog: FOG, items: [map("Very big map", "city-8000.jpg", 8000, 5000)] });
}

function draw() {
  el("places").replaceChildren(...[...places].map(([name, place]) => {
    const button = document.createElement("button");
    button.textContent = `${name} (${place.items.length} items)`;
    button.setAttribute("aria-pressed", String(name === open));
    button.onclick = () => act(async () => { const t = await go(name); say(`${name}: ${t.done} ms (players see it at ${t.shown} ms, blank from ${t.blank} ms)`); });
    return button;
  }));
}

/** Keep how the open place looks now, then show another. */
async function go(name, chunk) {
  if (!original) original = await capture();
  if (open) places.set(open, await capture());
  const times = await show(places.get(name), chunk);
  open = name;
  draw();
  return times;
}
async function back() {
  if (!original) return;
  await show(original);
  open = original = null;
  draw();
}
async function act(work) {
  if (busy) return;
  busy = true;
  for (const button of document.querySelectorAll("button")) button.disabled = true;
  try {
    if (await OBR.player.getRole() !== "GM") throw new Error("only the GM can run this.");
    if (!await OBR.scene.isReady()) throw new Error("open a scene first.");
    if (el("later").checked) await wait(8000);
    await work();
  } catch (error) { say("Stopped: " + (error?.message || error?.error?.message || JSON.stringify(error))); }
  busy = false;
  for (const button of document.querySelectorAll("button")) button.disabled = false;
}
async function check(what, test) {
  try { const note = await test(); say(`ok    ${what}${note ? ": " + note : ""}`); return true; }
  catch (error) { say(`FAIL  ${what}: ${error?.message || error?.error?.message || JSON.stringify(error)}`); return false; }
}
/** Counts only, so a report never shows names or notes from someone's scene. */
function describe(title, place) {
  const kinds = {};
  for (const item of place.items) { const kind = `${item.layer}/${item.type}`; kinds[kind] = (kinds[kind] || 0) + 1; }
  const keys = new Set(place.items.flatMap((item) => Object.keys(item.metadata || {})));
  say(`${title}: ${JSON.stringify(kinds)}\n  item notes: ${[...keys].join(", ") || "none"}\n  scene notes: ${Object.keys(place.metadata || {}).join(", ") || "none"}\n  fog fill ${place.fog.filled}`);
}
const must = (value, message) => { if (!value) throw new Error(message); };
const near = (a, b) => Math.abs(a - b) < 1;

async function trial() {
  report.length = 0;
  slowed.times = 0;
  build();
  open = null;
  original = await capture();
  say(`Started with ${original.items.length} items on the scene.`);
  await check("open the city", async () => { const t = await go("City"); return `${t.done} ms`; });
  await check("only the city is on the scene, grid hidden", async () => {
    const now = await OBR.scene.items.getItems();
    must(now.length === 5, `${now.length} items`);
    must((await readGrid()).style.lineOpacity === 0, "grid still shows");
  });
  await wait(1200);
  await check("the view fits the map", async () => {
    const [w, h, a, b] = [await OBR.viewport.getWidth(), await OBR.viewport.getHeight(), await OBR.viewport.transformPoint({ x: 0, y: 0 }), await OBR.viewport.transformPoint({ x: 32 * DPI, y: 20 * DPI })];
    must(a.x > -5 && a.y > -5 && b.x < w + 5 && b.y < h + 5, `map is at ${Math.round(a.x)},${Math.round(a.y)} to ${Math.round(b.x)},${Math.round(b.y)} on a ${Math.round(w)}x${Math.round(h)} view`);
    return `${Math.round(100 * Math.max((b.x - a.x) / w, (b.y - a.y) / h))}% of the screen`;
  });
  const marker = places.get("City").items[1].id;
  await check("move a marker", async () => { await patient(() => OBR.scene.items.updateItems([marker], (items) => { for (const item of items) item.position = { x: 1000, y: 900 }; })); });
  await check("switch to the fight", async () => { const t = await go("Throne room"); return `${t.done} ms`; });
  await check("hidden enemies stay hidden", async () => {
    const now = await OBR.scene.items.getItems();
    must(now.length === 12, `${now.length} items`);
    must(now.filter((item) => !item.visible).length === 3, "wrong number hidden");
  });
  await wait(1200);
  await check("back to the city, marker where it was left", async () => {
    const t = await go("City");
    const [item] = await OBR.scene.items.getItems([marker]);
    must(item && near(item.position.x, 1000) && near(item.position.y, 900), "marker moved");
    return `${t.done} ms`;
  });
  await wait(1200);
  await check("501 items", async () => { const t = await go("500 drawings"); return `${t.done} ms`; });
  await wait(1200);
  await check("back again", async () => { const t = await go("City"); return `${t.done} ms`; });
  await wait(1200);
  await check("ten quick switches", async () => {
    const all = [];
    for (let i = 0; i < 10; i++) all.push((await go(i % 2 ? "City" : "Throne room")).done);
    return `${Math.min(...all)} to ${Math.max(...all)} ms`;
  });
  await check("nothing left over", async () => { const now = await OBR.scene.items.getItems(); must(now.length === 5, `${now.length} items`); });
  say(`Owlbear asked us to slow down ${slowed.times} times`);
  await check("put the scene back", async () => {
    const before = original.items.length;
    await back();
    const now = await OBR.scene.items.getItems();
    must(now.length === before, `${now.length} items, was ${before}`);
  });
  say("Finished. Now click the places by hand and watch how fast each picture appears.");
}

OBR.onReady(() => {
  build();
  draw();
  el("run").onclick = () => act(trial);
  el("restore").onclick = () => act(back);
  el("keep").onclick = () => act(async () => {
    const now = await capture();
    describe("Kept this scene", now);
    const name = `Kept scene ${places.size + 1}`;
    if (!original) original = now;
    places.set(name, now);
    open = name;
    draw();
  });
  el("compare").onclick = () => act(async () => {
    if (!open) throw new Error("keep or open a place first.");
    const name = open, was = await capture();
    await go(name === "City" ? "Throne room" : "City");
    await wait(4000);
    const t = await go(name);
    const now = await capture();
    describe("Came back", now);
    const plain = (item) => { const { lastModified, lastModifiedUserId, zIndex, ...kept } = item; return JSON.stringify(kept, (_, v) => v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v); };
    const before = new Map(was.items.map((item) => [item.id, plain(item)]));
    const wrong = now.items.filter((item) => before.get(item.id) !== plain(item));
    const order = (place) => [...place.items].sort((a, b) => a.zIndex - b.zIndex).map((item) => item.layer + item.id).join();
    say(`${wrong.length || now.items.length !== was.items.length ? "FAIL" : "ok   "} every item is the same: ${now.items.length} of ${was.items.length}, ${wrong.length} changed`);
    for (const item of wrong.slice(0, 2)) say(`  was ${before.get(item.id)?.slice(0, 600)}\n  now ${plain(item).slice(0, 600)}`);
    say(`${order(was) === order(now) ? "ok   " : "note "} stacking order ${order(was) === order(now) ? "is the same" : "changed"}`);
    for (const part of ["fog", "grid", "metadata"]) say(`${JSON.stringify(was[part]) === JSON.stringify(now[part]) ? "ok   " : "FAIL "} ${part} is the same`);
    say(`Back in ${t.done} ms, players see it at ${t.shown} ms`);
  });
  el("scenes").onclick = () => act(async () => {
    for (const scene of await OBR.assets.downloadScenes(true)) {
      const kinds = {};
      for (const item of scene.items) kinds[item.layer] = (kinds[item.layer] || 0) + 1;
      say(`Scene with ${scene.items.length} items ${JSON.stringify(kinds)}, map pictures ${mapIds(scene.items).length}`);
      places.set(scene.name, { items: freshIds(scene.items), grid: { ...scene.grid }, fog: scene.fog });
    }
    draw();
  });
  el("maps").onclick = () => act(async () => {
    for (const picture of await OBR.assets.downloadImages(true, "", "MAP")) {
      say(`Map ${picture.image.width}x${picture.image.height}`);
      places.set(picture.name, { grid: GRID(0.3), fog: FOG, items: [buildImage(picture.image, picture.grid).name(picture.name).layer("MAP").locked(true).scale(picture.scale).rotation(picture.rotation).build()] });
    }
    draw();
  });
});

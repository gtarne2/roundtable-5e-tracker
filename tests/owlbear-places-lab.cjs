// The Places trial extension (owlbear/lab/places) against a stand-in for Owlbear's scene.
//   node tests/owlbear-places-lab.cjs
// The item builders are the real SDK's; the scene, grid, fog and view are in-memory. This
// checks the trial's own logic. Only a run in a real room says what Owlbear allows.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");
const {chromium} = require("playwright");
const root = path.resolve(__dirname, "..", "owlbear");
const EXT = "https://gtarne2.github.io/roundtable-5e-tracker";

const SDK = `
import * as real from "./real-sdk.js";
real.default.player.messageBus.userId = "dm";
export const buildImage = real.buildImage, buildLine = real.buildLine;
const home = parent.frames[0];
const s = home.__obr ??= {items: new Map(), meta: {}, listeners: [], views: [], fail: null, adds: [],
  grid: {Type: "SQUARE", Measurement: "CHEBYSHEV", Color: "DARK", Opacity: 0.5, LineType: "SOLID", LineWidth: 2, Scale: "5ft"}, fog: {Filled: false, Color: "#222222"}};
if (home === window) window.obr = s;
const copy = (v) => JSON.parse(JSON.stringify(v));
const pick = (f) => [...s.items.values()].filter((i) => Array.isArray(f) ? f.includes(i.id) : f ? f(i) : true);
const props = (store) => Object.fromEntries(Object.keys(store).flatMap((k) => [["get" + k, async () => k === "Scale" ? {raw: store[k]} : store[k]], ["set" + k, async (v) => { store[k] = v; }]]));
const view = {scale: 1, x: 0, y: 0};
export default {
  onReady: (fn) => setTimeout(fn, 0),
  player: {getRole: async () => "GM"},
  assets: {
    downloadScenes: async () => copy(home.scenes || []), downloadImages: async () => [],
  },
  scene: {
    isReady: async () => true, onReadyChange: () => () => {}, getMetadata: async () => copy(s.meta),
    setMetadata: async (m) => { Object.assign(s.meta, copy(m)); for (const fn of s.listeners) fn(copy(s.meta)); },
    onMetadataChange: (fn) => { s.listeners.push(fn); return () => {}; },
    grid: props(s.grid), fog: props(s.fog),
    items: {
      getItems: async (f) => copy(pick(f)),
      addItems: async (list) => { s.adds.push(list.length); if (s.fail && s.adds.length === s.fail) throw new Error("refused"); for (const i of list) { if (s.items.has(i.id)) throw new Error("same id twice"); s.items.set(i.id, copy(i)); } },
      deleteItems: async (ids) => { for (const id of ids) s.items.delete(id); },
      updateItems: async (f, fn) => { const d = pick(f).map(copy); fn(d); for (const i of d) s.items.set(i.id, i); },
      getItemBounds: async () => ({min: {x: 0, y: 0}, max: {x: 4800, y: 3000}, width: 4800, height: 3000, center: {x: 2400, y: 1500}}),
    },
  },
  viewport: {
    getWidth: async () => 1600, getHeight: async () => 900,
    animateToBounds: async (b) => { s.views.push(b); const k = Math.min(1600 / b.width, 900 / b.height); home.__view = {scale: k, x: 800 - b.center.x * k, y: 450 - b.center.y * k}; },
    transformPoint: async (p) => { const v = home.__view || view; return {x: p.x * v.scale + v.x, y: p.y * v.scale + v.y}; },
  },
};`;

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const TYPES = {".js": "text/javascript", ".html": "text/html", ".css": "text/css"};
    await page.route("https://www.owlbear.rodeo/**", (r) => r.fulfill({contentType: "text/html", body: `<iframe src="${EXT}/lab/places/background.html"></iframe><iframe src="${EXT}/lab/places/panel.html"></iframe>`}));
    await page.route(EXT + "/**", (r) => {
      const name = new URL(r.request().url()).pathname.replace("/roundtable-5e-tracker/", "");
      if (name.startsWith("obr-sdk")) return r.fulfill({contentType: "text/javascript", body: SDK});
      const file = path.join(root, name === "real-sdk.js" ? "obr-sdk-3.1.0.js" : name);
      return fs.existsSync(file) ? r.fulfill({contentType: TYPES[path.extname(file)] || "image/jpeg", body: fs.readFileSync(file)}) : r.fulfill({status: 404});
    });
    await page.goto("https://www.owlbear.rodeo/room");
    const panel = page.frames().find((f) => f.url().includes("panel"));
    const room = page.frames().find((f) => f.url().includes("background"));
    page.setDefaultTimeout(10000);
    await room.waitForFunction(() => window.obr);
    await room.evaluate(() => { for (const id of ["mine", "ring"]) obr.items.set(id, {id, layer: "PROP", name: id, visible: true, position: {x: 5, y: 5}, ...(id === "ring" ? {attachedTo: "mine"} : {})}); });
    await panel.click("#run");
    await panel.waitForFunction(() => /Finished|Stopped/.test(document.getElementById("report").textContent), null, {timeout: 20000}).catch(async (error) => { console.log(await panel.textContent("#report"), errors); throw error; });
    const text = await panel.textContent("#report");
    console.log(text);
    assert.doesNotMatch(text, /FAIL|Stopped/);
    assert.deepEqual(await room.evaluate(() => [...obr.items.keys()]), ["mine", "ring"], "the DM's own scene is back");
    assert.equal(await room.evaluate(() => obr.grid.Opacity), 0.5, "and its grid");

    // A refusal half-way through leaves the open map as it was.
    await room.evaluate(() => { obr.adds.length = 0; obr.fail = 3; });
    await panel.click("text=500 drawings");
    await panel.waitForFunction(() => /Stopped: refused/.test(document.getElementById("report").textContent));
    assert.deepEqual(await room.evaluate(() => [...obr.items.keys()]), ["mine", "ring"], "a refused switch changes nothing");

    // A scene picked from the DM's own Owlbear files keeps its attachments together.
    await room.evaluate(() => { obr.fail = null; window.scenes = [{name: "Mine", fog: {filled: true, style: {color: "#111111"}}, grid: {type: "SQUARE", measurement: "CHEBYSHEV", scale: "10ft", style: {lineColor: "LIGHT", lineOpacity: 1, lineType: "DASHED", lineWidth: 3}},
      items: [{id: "b", attachedTo: "a", layer: "ATTACHMENT"}, {id: "a", layer: "MAP"}]}]; });
    await panel.click("#scenes");
    await panel.click("text=Mine (2 items)");
    await room.waitForFunction(() => obr.items.size === 2 && !obr.items.has("mine"));
    const [first, second] = await room.evaluate(() => [...obr.items.values()]);
    assert.equal(first.layer, "MAP"); assert.equal(second.attachedTo, first.id); assert.notEqual(first.id, "a");
    assert.deepEqual(await room.evaluate(() => [obr.grid.Scale, obr.grid.LineType, obr.fog.Filled]), ["10ft", "DASHED", true]);
    assert.deepEqual(errors, []);
    console.log("ok");
  } finally { await browser.close(); }
})().catch((error) => { console.error(error); process.exit(1); });

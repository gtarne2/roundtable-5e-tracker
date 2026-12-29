// R263 switching maps (owlbear/places.js) against a stand-in for Owlbear's scene.
//
//   node tests/owlbear-places.cjs
//
// Like owlbear-tokens.cjs, the extension modules run in Node with the SDK replaced by a small
// in-memory scene. Only a run in a real room says what Owlbear itself allows.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const {pathToFileURL} = require("node:url");
const extension = path.join(path.resolve(__dirname, ".."), "owlbear");

const SDK = `
let next = 1;
const copy = (v) => v === undefined ? undefined : JSON.parse(JSON.stringify(v));
function builder(type, extra) {
  const item = {id: "item-" + next++, type, metadata: {}, visible: true, position: {x: 0, y: 0}, scale: {x: 1, y: 1}, rotation: 0, ...extra};
  const api = new Proxy({}, {get: (_, key) => key === "build" ? () => item : (value) => { if (key !== "plainText" && key !== "textItemType") item[key] = value; return api; }});
  return api;
}
export const buildImage = (image, grid) => builder("IMAGE", {image, grid});
export const buildLabel = () => builder("LABEL", {}), buildCurve = () => builder("CURVE", {}), buildShape = () => builder("SHAPE", {}), buildLight = () => builder("LIGHT", {});
export const s = {items: new Map(), meta: {}, listeners: [], views: [], fail: null, adds: 0, leaks: [], picks: [], scenes: [],
  grid: {Type: "SQUARE", Measurement: "CHEBYSHEV", Color: "DARK", Opacity: 0.5, LineType: "SOLID", LineWidth: 2, Scale: "5ft"}, fog: {Filled: false, Color: "#222222"}};
const pick = (f) => [...s.items.values()].filter((i) => Array.isArray(f) ? f.includes(i.id) : f ? f(i) : true);
// After every single change: a map picture without its own fog. Hidden ones count too, because
// a screen signed in as the GM still draws hidden items faintly.
const watch = () => { for (const i of s.items.values()) if (i.layer === "MAP" && i.needs && !(s.items.has(i.needs) && s.fog.Filled)) s.leaks.push(i.id); };
const props = (store) => Object.fromEntries(Object.keys(store).flatMap((k) => [["get" + k, async () => k === "Scale" ? {raw: store[k]} : store[k]], ["set" + k, async (v) => { if (v === undefined) throw new Error(k + " is required"); store[k] = v; watch(); }]]));
export default {
  assets: {downloadScenes: async () => copy(s.scenes), downloadImages: async () => copy(s.picks)},
  scene: {
    isReady: async () => true, onReadyChange: () => () => {}, getMetadata: async () => copy(s.meta),
    setMetadata: async (m) => { for (const [k, v] of Object.entries(m)) if (v === undefined) delete s.meta[k]; else s.meta[k] = copy(v); for (const fn of s.listeners) fn(copy(s.meta)); },
    onMetadataChange: (fn) => { s.listeners.push(fn); return () => {}; },
    grid: {...props(s.grid), getDpi: async () => 150}, fog: props(s.fog),
    items: {
      getItems: async (f) => copy(pick(f)),
      addItems: async (list) => {
        s.adds += 1;
        if (s.adds % 4 === 3) throw Object.assign(new Error("Too many requests"), {name: "RateLimitHit"});
        if (s.fail === "add") { s.fail = null; throw new Error("refused"); }
        for (const i of list) { if (s.items.has(i.id)) throw new Error("same id twice"); s.items.set(i.id, copy(i)); }
        watch();
      },
      deleteItems: async (ids) => { if (s.fail === "delete") { s.fail = null; throw new Error("refused"); } for (const id of ids) s.items.delete(id); watch(); },
      getItemBounds: async () => ({min: {x: 0, y: 0}, max: {x: 1, y: 1}, width: 1, height: 1, center: {x: 0, y: 0}}),
    },
  },
  viewport: {animateToBounds: async (b) => { s.views.push(b); }},
};`;
globalThis.localStorage = {getItem: () => null, setItem() {}, removeItem() {}};
const ROOM = "11111111-1111-4111-8111-111111111111";

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "roundtable-places-"));
  try {
    for (const name of ["tokens.js", "templates.js", "template-art.js", "inside.js", "places.js", "reach.js", "lights.js"]) fs.copyFileSync(path.join(extension, name), path.join(dir, name));
    fs.writeFileSync(path.join(dir, "obr-sdk-3.1.0.js"), SDK);
    fs.writeFileSync(path.join(dir, "package.json"), '{"type":"module"}');
    const {s} = await import(pathToFileURL(path.join(dir, "obr-sdk-3.1.0.js")).href);
    const {LINK, MARKER} = await import(pathToFileURL(path.join(dir, "tokens.js")).href);
    const p = await import(pathToFileURL(path.join(dir, "places.js")).href);

    // The helper's side: places by ID.
    const shelf = new Map();
    let made = 0;
    const request = async (action, {place, sent}) => {
      if (action === "place_scene") return structuredClone(shelf.get(place));
      assert.equal(action, "place_keep");
      const id = place || "made-" + ++made;
      shelf.set(id, {kind: "map", party: null, ...shelf.get(id), id, scene: structuredClone(sent[0].scene), map: sent[0].map, name: shelf.get(id)?.name || sent[0].name});
      return {place: id};
    };
    const table = (rows) => ({room_id: ROOM, encounter: {id: "e", rows}});
    const lark = {id: "p1", kind: "player", member_id: "m1", name: "Lark"}, wren = {id: "p2", kind: "player", member_id: "m2", name: "Wren"};
    const goblin = {id: "g1", kind: "enemy", name: "Goblin", revealed: true}, party = [lark, wren];
    const at = (row) => [...s.items.values()].find((i) => i.metadata[LINK]?.row === row);
    const lay = (list) => { s.items.clear(); for (const i of list) s.items.set(i.id, i); };
    const map = (id, name, columns, rows, needs) => ({id, type: "IMAGE", layer: "MAP", name, needs, visible: true, metadata: {}, position: {x: 0, y: 0}, scale: {x: 1, y: 1}, rotation: 0,
      image: {url: `https://example.test/${id}.jpg`, mime: "image/jpeg", width: columns * 50, height: rows * 50}, grid: {dpi: 50, offset: {x: 0, y: 0}}});

    // The scene the DM had open by hand: fog, walls, a door, a light and another extension's note.
    s.fog.Filled = true;
    s.meta["some.fog/settings"] = {on: true};
    lay([map("town", "Old town", 60, 40, "fog"), {id: "fog", type: "PATH", layer: "FOG", visible: true, metadata: {"some.fog/door": [{open: true}]}},
      {id: "wall", type: "WALL", layer: "FOG", visible: true, metadata: {}}, {id: "spy", type: "IMAGE", layer: "CHARACTER", visible: false, metadata: {}, position: {x: 9, y: 9}}]);
    const world = () => JSON.stringify([[...s.items.values()].filter((i) => !i.metadata[LINK]).sort((x, y) => (x.id < y.id ? -1 : 1)), s.fog, s.grid, Object.keys(s.meta).filter((k) => !k.startsWith("com.aurora")).sort()]);
    const town = world();
    p.followPlaces();

    // A fight whose map came from the DM's files.
    s.picks = [{name: "Sewers", image: {url: "https://example.test/sewer.jpg", mime: "image/jpeg", width: 1500, height: 1000}, grid: {dpi: 50, offset: {x: 0, y: 0}}, scale: {x: 1, y: 1}, rotation: 0}];
    const [sewers] = await p.pickPlaces("maps");
    assert.deepEqual([sewers.map.columns, sewers.map.rows], [30, 20]);
    shelf.set("sewers", {id: "sewers", name: "Sewers", kind: "fight", party: [5, 5], map: sewers.map, scene: sewers.scene});
    assert.equal((await p.openPlace())[0], null, "a scene opened by hand is no place yet");
    // R269: it was in daylight, which becomes the new map's own, and nobody takes it into the sewers.
    await p.keepDaylight({daylight: true});
    assert.deepEqual(await p.openPlace(), [null, true]);
    s.items.set("lark", {id: "lark", type: "IMAGE", layer: "CHARACTER", visible: true, position: {x: 75, y: 75}, metadata: {[LINK]: {room: ROOM, row: "p1", kind: "player", created: true}, "com.aurora-tracker/light": 1000}, image: {url: "https://example.test/lark.png", mime: "image/png", width: 256, height: 256}, grid: {dpi: 256, offset: {x: 128, y: 128}}, scale: {x: 1, y: 1}, rotation: 0});
    const dusk = {...table(party), daylight: true};
    await p.switchPlace("sewers", dusk, request);
    assert.equal(dusk.daylight, false);
    assert.equal(at("p1").metadata["com.aurora-tracker/light"], undefined);
    assert.deepEqual(await p.openPlace(), ["sewers", false]);
    assert.equal((await p.openPlace())[0], "sewers");
    assert.equal(shelf.get("made-1").name, "Old town", "the map that was open is kept as a map of its own");
    assert.equal(s.fog.Filled, false, "a plain map has no fog");
    assert.equal(s.meta["some.fog/settings"], undefined, "nor the other map's notes");
    assert.equal(s.items.size, 3, "the map and two players' tokens");
    for (const row of party) {
      const token = at(row.id);
      assert.equal(token.scale.x, 1, "full size in a fight");
      assert.ok(Math.abs(token.position.x - 750) <= 150 && token.position.y % 150 === 75, "at the party's start, in a square");
    }
    assert.equal(s.views.at(-1).width, 4500, "every screen looks at the whole map");

    // The fight: an enemy's token, a ring, a carried lamp.
    const token = at("p1");
    const own = (id, extra) => ({id, type: "SHAPE", layer: "ATTACHMENT", visible: true, metadata: {}, position: {...token.position}, attachedTo: token.id, ...extra});
    s.items.set("goblin", {id: "goblin", type: "IMAGE", layer: "CHARACTER", visible: true, position: {x: 75, y: 75}, metadata: {[LINK]: {room: ROOM, row: "g1", kind: "enemy", created: true}}, scale: {x: 1, y: 1}});
    s.items.set("ring", own("ring", {metadata: {[MARKER]: "ring-turn"}}));
    s.items.set("lamp", own("lamp", {type: "LIGHT", position: {x: token.position.x + 30, y: token.position.y}}));
    await p.switchPlace("made-1", table([...party, goblin]), request);
    assert.equal(world().replace(/\{"id":"lamp".*?\},(?=\{)/, "").includes('"goblin"'), false, "the enemy stayed behind");
    assert.equal(s.items.has("ring"), false, "rings are drawn again, not carried");
    const small = at("p1");
    assert.equal(small.id, token.id, "the same token came along");
    assert.ok(Math.abs(small.scale.x * 256 / 256 - 60 * 0.035) < 1e-9, "as a marker, 3.5% of the map across");
    assert.ok(Math.abs(s.items.get("lamp").position.x - small.position.x - 30) < 1e-6, "with its lamp beside it");
    s.items.delete("lamp");
    assert.equal(world(), town, "fog, walls, door, grid and notes are exactly as they were");

    // Back to a paused fight: everyone where they were. The marker stays on the city map.
    s.items.get(small.id).position = {x: 1000, y: 900};
    await p.switchPlace("sewers", table([...party, goblin]), request);
    assert.deepEqual(at("g1").position, {x: 75, y: 75}, "a paused fight's enemy is where it stood");
    assert.deepEqual([at("p1").position, at("p1").scale.x], [token.position, 1]);
    await p.switchPlace("made-1", table(party), request);
    assert.deepEqual(at("p1").position, {x: 1000, y: 900}, "the marker is where the DM left it");
    // A new fight there: last time's enemies don't come back.
    await p.switchPlace("sewers", table([lark]), request);
    assert.equal(at("g1"), undefined);
    assert.equal(at("p2"), undefined, "nor a player who isn't there");

    // Refused half-way: the open map is put back, and says it is still that map.
    for (const step of ["delete", "add"]) {
      const start = [world(), at("p1").position, (await p.openPlace())[0]];
      s.adds = 0;
      s.fail = step;
      await assert.rejects(p.switchPlace("made-1", table([lark]), request), /refused/);
      assert.deepEqual([world(), at("p1").position, (await p.openPlace())[0]], start, "a refusal to " + step);
    }
    // A tab closed half-way leaves nothing worth keeping.
    const whole = JSON.stringify(shelf.get("sewers").scene);
    s.meta[p.PLACE] = {id: "sewers", moving: true};
    lay([]);
    await p.switchPlace("made-1", table([lark]), request);
    assert.equal(JSON.stringify(shelf.get("sewers").scene), whole, "half a map never replaces the whole one");
    assert.deepEqual(s.leaks, [], "nobody saw a fogged map uncovered");

    // Whole scenes keep attachments together under fresh IDs, and may leave out grid settings.
    s.scenes = [{name: "Mine", fog: {filled: true, style: {color: "#111111"}}, grid: {type: "SQUARE", measurement: "CHEBYSHEV", scale: "10ft", style: {lineColor: "LIGHT", lineOpacity: 1, lineType: "DASHED"}},
      items: [{id: "b", attachedTo: "a", layer: "ATTACHMENT", metadata: {}}, {...map("a", "Crypt", 20, 20)}]}];
    const [mine] = await p.pickPlaces("scenes");
    assert.equal(mine.scene.items[0].attachedTo, mine.scene.items[1].id);
    assert.notEqual(mine.scene.items[1].id, "a");
    shelf.set("mine", {id: "mine", name: "Mine", kind: "map", party: null, map: mine.map, scene: mine.scene});
    await p.switchPlace("mine", table([]), request);
    assert.deepEqual([s.grid.Scale, s.grid.LineType, s.fog.Filled], ["10ft", "DASHED", true]);
    console.log("ok");
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
})().catch((error) => { console.error(error); process.exit(1); });

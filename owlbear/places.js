// R263: switching maps. A "place" is everything on the open scene: its items (fog shapes, walls,
// doors and lights are items too), its fog fill, its grid look and what other extensions noted on
// the scene. Owlbear has no call that opens another scene, so switching puts the next place's items
// into the scene that is already open and takes the last one's out. Only one map is loaded at a
// time, and nobody can scroll over to a map they should not see yet.
import OBR, { buildImage } from "./obr-sdk-3.1.0.js";
import { LIGHT } from "./lights.js";
import { LINK, MARKER, SCENE, buildToken, linkOf, loadArt, rowOf, tableRows } from "./tokens.js";
import { TEMPLATE, tokenCells } from "./templates.js";
import { REACH } from "./reach.js";

/** On the scene: which place is open, and where every screen should look. */
export const PLACE = "com.aurora-tracker/place";
const DAYLIGHT = "com.aurora-tracker/daylight";
/** On a party marker: the size its token has in a fight. */
export const FULL = "com.aurora-tracker/full";
/** Owlbear counts messages, not items: 501 items in one message is fine, six quick ones are not. */
const CHUNK = 1000;
/** Owlbear answers "Too many requests" when a room is busy. Wait and ask again. */
async function patient(ask) {
  for (let wait = 200; ; wait *= 1.6) {
    try { return await ask(); } catch (error) {
      if (wait > 8000 || !/too many requests|ratelimit/i.test(`${error?.name} ${error?.message} ${error?.error?.name} ${error?.error?.message}`)) throw error;
      await new Promise((done) => setTimeout(done, wait));
    }
  }
}

const chunks = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

/** Parents before attachments, so Owlbear never sees an attachment without its token. */
function parentsFirst(items) {
  const ids = new Set(items.map((item) => item.id)), done = new Set(), out = [];
  let left = items;
  while (left.length) {
    const ready = left.filter((item) => !item.attachedTo || !ids.has(item.attachedTo) || done.has(item.attachedTo));
    if (!ready.length) return out.concat(left);
    ready.forEach((item) => done.add(item.id));
    out.push(...ready);
    left = left.filter((item) => !done.has(item.id));
  }
  return out;
}

/** Fresh IDs, keeping attachments together: a scene picked twice must not share IDs. */
function freshIds(items, make = () => crypto.randomUUID()) {
  const ids = new Map(items.map((item) => [item.id, make()]));
  return items.map((item) => ({ ...item, id: ids.get(item.id), ...(item.attachedTo ? { attachedTo: ids.get(item.attachedTo) || item.attachedTo } : {}) }));
}

async function readGrid() {
  const { grid } = OBR.scene;
  const [type, measurement, scale, colour, opacity, lineType, lineWidth] = await Promise.all([
    grid.getType(), grid.getMeasurement(), grid.getScale(), grid.getColor(), grid.getOpacity(), grid.getLineType(), grid.getLineWidth()]);
  return { type, measurement, scale: scale.raw, style: { lineColor: colour, lineOpacity: opacity, lineType, lineWidth } };
}
async function writeGrid(want) {
  if (!want) return;
  const { grid } = OBR.scene, now = await readGrid();
  // A scene picked from the DM's files leaves out what was never changed, such as the line width.
  const style = want.style || {}, set = [];
  const change = (to, from, write) => { if (to !== undefined && to !== from) set.push(() => write(to)); };
  change(want.type, now.type, (v) => grid.setType(v));
  change(want.measurement, now.measurement, (v) => grid.setMeasurement(v));
  change(want.scale, now.scale, (v) => grid.setScale(v));
  change(style.lineColor, now.style.lineColor, (v) => grid.setColor(v));
  change(style.lineOpacity, now.style.lineOpacity, (v) => grid.setOpacity(v));
  change(style.lineType, now.style.lineType, (v) => grid.setLineType(v));
  change(style.lineWidth, now.style.lineWidth, (v) => grid.setLineWidth(v));
  for (const ask of set) await patient(ask);
}
async function writeFog(want) {
  if (!want) return;
  const { fog } = OBR.scene;
  if (want.filled !== undefined && await fog.getFilled() !== want.filled) await patient(() => fog.setFilled(want.filled));
  if (want.style?.color !== undefined && await fog.getColor() !== want.style.color) await patient(() => fog.setColor(want.style.color));
}

/** What is on the scene right now. */
async function capture() {
  const [items, grid, filled, color, metadata] = await Promise.all([OBR.scene.items.getItems(), readGrid(), OBR.scene.fog.getFilled(), OBR.scene.fog.getColor(), OBR.scene.getMetadata()]);
  const ids = mapIds(items);
  return { items, grid, fog: { filled, style: { color } }, metadata: others(metadata), bounds: ids.length ? await OBR.scene.items.getItemBounds(ids) : null, marks: marksOf(metadata) };
}

/** Scene notes from other extensions. Smoke & Spectre keeps its settings for a map there. */
const others = (metadata) => Object.fromEntries(Object.entries(metadata || {}).filter(([key]) => !key.startsWith("com.aurora-tracker/")));
const marksOf = (metadata) => ({ [PLACE]: metadata?.[PLACE], [SCENE]: metadata?.[SCENE], [DAYLIGHT]: metadata?.[DAYLIGHT] });
async function writeMetadata(want = {}) {
  const now = others(await OBR.scene.getMetadata());
  const update = { ...Object.fromEntries(Object.keys(now).map((key) => [key, undefined])), ...want };
  if (Object.keys(update).length) await patient(() => OBR.scene.setMetadata(update));
}

/** Fog shapes, walls and lights decide what players may see, so they are handled apart. */
const isCover = (item) => item.layer === "FOG" || item.type === "WALL" || item.type === "LIGHT";

/** The area to show: the map pictures, or everything when a place has none. */
function mapIds(items) {
  const maps = items.filter((item) => item.layer === "MAP");
  return (maps.length ? maps : items).map((item) => item.id);
}

/**
 * Replace what the scene holds with `next`. Nobody may glimpse a map without its fog. Hiding is not
 * enough for that: a screen signed in as the GM (a projector, say) still draws hidden items
 * faintly, and a real room showed the whole old map for a moment. So:
 *   1. the old pictures and tokens go, then their fog, which leaves an empty screen,
 *   2. fog fill, grid and scene notes change over, and every screen moves its view,
 *   3. the new fog shapes and walls go in, with or before the new pictures and tokens.
 * If any step fails, `before` (what the scene held) is put back the same way.
 */
async function show(next, before) {
  const { items } = OBR.scene;
  const remove = async (ids) => { for (const part of chunks(ids, CHUNK)) await patient(() => items.deleteItems(part)); };
  const add = async (list) => { for (const part of chunks(list, CHUNK)) await patient(() => items.addItems(part)); };
  const clear = async () => {
    const now = await items.getItems();
    await remove([...now.filter((item) => !isCover(item)), ...now.filter(isCover)].map((item) => item.id));
  };
  const fill = async (place) => {
    await writeFog(place.fog);
    await writeGrid(place.grid);
    await writeMetadata(place.metadata);
    // Moving the view while the screen is empty avoids a jump.
    await patient(() => OBR.scene.setMetadata(place.marks));
    const free = place.items.filter((item) => isCover(item) && !item.attachedTo);
    await add(parentsFirst([...free, ...place.items.filter((item) => !free.includes(item))]));
  };
  try {
    // A tab closed in the middle leaves half a map. This says not to save it over the whole one.
    await patient(() => OBR.scene.setMetadata({ [PLACE]: { ...before.marks[PLACE], moving: true } }));
    await clear();
    await fill(next);
  } catch (error) {
    await clear();
    await fill(before);
    throw error;
  }
}

/** The biggest straight map picture among the items, for the dashboard: where it lies and its size in squares. */
function pictureOf(items, dpi) {
  const maps = items.filter((item) => item.type === "IMAGE" && item.layer === "MAP" && !((item.rotation || 0) % 360) && /^https:/.test(item.image?.url || "")).map((item) => {
    const x = (item.scale?.x ?? 1) / item.grid.dpi, y = (item.scale?.y ?? 1) / item.grid.dpi;
    return { name: item.name || "", url: item.image.url, mime: item.image.mime || "", dpi, columns: item.image.width * x, rows: item.image.height * y,
      left: item.position.x - item.grid.offset.x * x * dpi, top: item.position.y - item.grid.offset.y * y * dpi };
  }).filter((map) => map.columns > 0 && map.rows > 0);
  return maps.sort((a, b) => b.columns * b.rows - a.columns * a.rows)[0] || null;
}
const around = (map) => {
  const width = map.columns * map.dpi, height = map.rows * map.dpi, { left: x, top: y } = map;
  return { min: { x, y }, max: { x: x + width, y: y + height }, width, height, center: { x: x + width / 2, y: y + height / 2 } };
};

const isParty = (item, room) => ["player", "companion"].includes(linkOf(item, room)?.kind);
/** Everything that hangs on these items, and what hangs on that. */
function hanging(items, ids) {
  const found = new Set(ids);
  for (let size = -1; size !== found.size;) {
    size = found.size;
    for (const item of items) if (found.has(item.attachedTo)) found.add(item.id);
  }
  return found;
}

/**
 * The items a place shows now: what it held, without leftovers of an old fight, and with the
 * party. Each player's token comes along from the open map. It goes back to where it last stood
 * here, or else to the party's starting point. On a map that isn't a fight it is a marker.
 */
function arrange(place, now, table, dpi) {
  const room = table.room_id;
  const { map } = place;
  const rows = tableRows(table), bench = new Set(table.encounter.bench || []);
  /** Who a token is for: the same for a player in every fight. */
  const who = (item) => { const link = linkOf(item, room); return rowOf(link, rows)?.id || (bench.has(link?.row) ? link.row : null); };
  const ours = (item) => item.metadata?.[MARKER] || item.metadata?.[TEMPLATE] || item.metadata?.[REACH];
  const stale = (item) => {
    const link = item.metadata?.[LINK];
    return link?.created && (link.room !== room || !who(item));
  };
  const saved = place.scene?.items || [];
  const here = new Map(saved.filter((item) => isParty(item, room) && who(item)).map((item) => [who(item), item]));
  const out = hanging(saved, saved.filter((item) => ours(item) || stale(item)).map((item) => item.id));

  const party = now.filter((item) => isParty(item, room) && who(item));
  const seen = new Set(party.map(who));
  const art = loadArt();
  for (const row of rows.values()) {
    if (row.kind === "player" && !seen.has(row.id) && !here.has(row.id)) party.push(buildToken(row, room, { x: 0, y: 0 }, art));
  }
  const coming = [];
  const long = map ? Math.max(map.columns, map.rows) * dpi : 30 * dpi;
  // The same share of the screen on every such map, whatever its squares say.
  const small = long * 0.035;
  const cell = place.kind === "map" ? small * 1.15 : dpi;
  const free = party.filter((item) => !here.has(who(item)));
  const across = Math.ceil(Math.sqrt(free.length));
  // Without a starting point of its own: a fight begins at the left edge, as the plan page draws it.
  const edge = map && (place.kind === "map" ? map.columns / 2 : Math.min(2, map.columns / 2));
  const start = map ? { x: map.left + (place.party?.[0] ?? edge) * dpi, y: map.top + (place.party?.[1] ?? map.rows / 2) * dpi } : { x: 0, y: 0 };
  const spot = (index) => {
    const at = { x: start.x + (index % across - (across - 1) / 2) * cell, y: start.y + (Math.floor(index / across) - (Math.ceil(free.length / across) - 1) / 2) * cell };
    return place.kind === "map" ? at : { x: (Math.floor(at.x / dpi) + 0.5) * dpi, y: (Math.floor(at.y / dpi) + 0.5) * dpi };
  };
  for (const token of party) {
    const before = here.get(who(token));
    const full = token.metadata[FULL] || token.scale;
    const { [FULL]: _, ...metadata } = token.metadata;
    const next = { ...token, position: before?.position || spot(free.indexOf(token)), scale: full, metadata };
    if (place.kind === "map") {
      const size = small / (tokenCells(next) * dpi);
      Object.assign(next, { scale: { x: full.x * size, y: full.y * size }, metadata: { ...metadata, [FULL]: full } });
      // A marker the DM sized by hand on this map keeps that size.
      if (before?.metadata[FULL] && before.image?.url === token.image?.url) next.scale = before.scale;
    }
    coming.push(next);
    if (before) out.add(before.id);
    // A lantern's light or a mount goes along. Our own rings and names are drawn again.
    const move = { x: next.position.x - token.position.x, y: next.position.y - token.position.y };
    for (const id of hanging(now, [token.id])) {
      const item = now.find((other) => other.id === id);
      if (!item || id === token.id || ours(item)) continue;
      coming.push({ ...item, position: { x: item.position.x + move.x, y: item.position.y + move.y } });
    }
  }
  const ids = new Set(coming.map((item) => item.id));
  return [...saved.filter((item) => !out.has(item.id) && !ids.has(item.id)), ...coming];
}

const PLAIN = { grid: { type: "SQUARE", measurement: "CHEBYSHEV", scale: "5ft" }, fog: { filled: false }, metadata: {} };

/**
 * The place on the open scene, or null; undefined when no scene is open. Then whether a scene that
 * isn't a place is in daylight (R269).
 */
export async function openPlace() {
  if (!(await OBR.scene.isReady())) return [undefined, false];
  const metadata = await OBR.scene.getMetadata(), mark = metadata?.[PLACE];
  return [mark && !mark.moving && mark.id || null, metadata?.[DAYLIGHT] === true];
}
/** R269: a scene the DM opened by hand remembers itself whether it is in daylight. */
export async function keepDaylight({ daylight }) {
  if (daylight === undefined || !(await OBR.scene.isReady())) return;
  const metadata = await OBR.scene.getMetadata();
  if (metadata?.[PLACE] || (metadata?.[DAYLIGHT] === true) === daylight) return;
  await OBR.scene.setMetadata({ [DAYLIGHT]: daylight || undefined });
}

/**
 * Show the place the DM picked. What is on the scene now is saved first: to its own place, or to
 * a new one when the DM opened this scene by hand.
 */
export async function switchPlace(id, table, request) {
  const dpi = await OBR.scene.grid.getDpi();
  const before = await capture();
  const mark = before.marks[PLACE];
  const mine = before.items.every((item) => item.metadata?.[LINK] || item.metadata?.[MARKER] || item.metadata?.[TEMPLATE] || item.metadata?.[REACH]);
  if (!mark?.moving && !mine) {
    const map = pictureOf(before.items, dpi);
    const { marks, ...scene } = before;
    await request("place_keep", { place: mark?.id || null, sent: [{ name: map?.name || "", scene, map, ...(marks[DAYLIGHT] ? { daylight: true } : {}) }] });
  }
  const place = await request("place_scene", { place: id });
  const { items: _, bounds, ...look } = place.scene || PLAIN;
  await show({
    // R266: nobody brings the light of the last map along, or it would show this one too far.
    ...look, items: arrange(place, before.items, table, dpi).map((item) => {
      const { [LIGHT]: _, ...metadata } = item.metadata || {};
      return { ...item, metadata };
    }),
    marks: { [PLACE]: { id, at: Date.now(), bounds: place.map ? around(place.map) : bounds || null }, [SCENE]: { tag: id }, [DAYLIGHT]: undefined },
  }, before);
  table.daylight = Boolean(place.daylight);
}

/** Every screen, players' and the projector too, moves its own view to fit a new map. */
export function followPlaces() {
  let shown = null;
  const follow = async (metadata) => {
    const place = metadata?.[PLACE];
    if (!place?.bounds || place.moving || place.at === shown) return;
    shown = place.at;
    await OBR.viewport.animateToBounds(place.bounds);
  };
  const start = async () => { if (await OBR.scene.isReady()) await follow(await OBR.scene.getMetadata()); };
  OBR.scene.onReadyChange((ready) => { if (ready) start().catch(() => {}); });
  OBR.scene.onMetadataChange((metadata) => { follow(metadata).catch(() => {}); });
  start().catch(() => {});
}

/** Owlbear's own file picker, in this tab: map pictures, or whole scenes with fog and walls. */
export async function pickPlaces(what) {
  const dpi = 150;
  if (what === "scenes") {
    return (await OBR.assets.downloadScenes(true)).map((scene) => {
      const items = freshIds(scene.items);
      return { name: scene.name, map: pictureOf(items, dpi), scene: { items, grid: scene.grid, fog: scene.fog, metadata: {} } };
    });
  }
  // Owlbear refuses an empty search word, so none is given.
  return (await OBR.assets.downloadImages(true, undefined, "MAP")).map((picture) => {
    const item = buildImage(picture.image, picture.grid).name(picture.name).layer("MAP").locked(true).scale(picture.scale).rotation(picture.rotation).build();
    return { name: picture.name, map: pictureOf([item], dpi), scene: { items: [item], ...PLAIN } };
  });
}

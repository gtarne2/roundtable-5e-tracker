// A "place" is everything on the open scene: its items (fog shapes, walls, doors and lights
// are items too), its fog fill, its grid look and what other extensions noted on the scene. Owlbear
// has no call that opens another scene, so switching puts the next place's items into the
// scene that is already open and takes the last one's out. Only one map is loaded at a time,
// and nobody can scroll over to a map they should not see yet.
import OBR from "../../obr-sdk-3.1.0.js";

export const PLACE = "com.aurora-tracker/lab-place";
/** Owlbear counts messages, not items: 501 items in one message is fine, six quick ones are not. */
export const CHUNK = 1000;
/** Owlbear answers "Too many requests" when a room is busy. Wait and ask again. */
export const slowed = { times: 0 };
export async function patient(ask) {
  for (let wait = 200; ; wait *= 1.6) {
    try { return await ask(); } catch (error) {
      if (wait > 8000 || !/too many requests|ratelimit/i.test(`${error?.name} ${error?.message} ${error?.error?.name} ${error?.error?.message}`)) throw error;
      slowed.times += 1;
      await new Promise((done) => setTimeout(done, wait));
    }
  }
}

const chunks = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

/** Parents before attachments, so Owlbear never sees an attachment without its token. */
export function parentsFirst(items) {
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
export function freshIds(items, make = () => crypto.randomUUID()) {
  const ids = new Map(items.map((item) => [item.id, make()]));
  return items.map((item) => ({ ...item, id: ids.get(item.id), ...(item.attachedTo ? { attachedTo: ids.get(item.attachedTo) || item.attachedTo } : {}) }));
}

export async function readGrid() {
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
export async function capture() {
  const [items, grid, filled, color, metadata] = await Promise.all([OBR.scene.items.getItems(), readGrid(), OBR.scene.fog.getFilled(), OBR.scene.fog.getColor(), OBR.scene.getMetadata()]);
  const ids = mapIds(items);
  return { items, grid, fog: { filled, style: { color } }, metadata: others(metadata), bounds: ids.length ? await OBR.scene.items.getItemBounds(ids) : null };
}

/** Scene notes from other extensions. Smoke & Spectre keeps its settings for a map there. */
const others = (metadata) => Object.fromEntries(Object.entries(metadata || {}).filter(([key]) => !key.startsWith("com.aurora-tracker/")));
async function writeMetadata(want = {}) {
  const now = others(await OBR.scene.getMetadata());
  const update = { ...Object.fromEntries(Object.keys(now).map((key) => [key, undefined])), ...want };
  if (Object.keys(update).length) await patient(() => OBR.scene.setMetadata(update));
}

/** Fog shapes, walls and lights decide what players may see, so they are handled apart. */
export const isCover = (item) => item.layer === "FOG" || item.type === "WALL" || item.type === "LIGHT";

/** The area to show: the map pictures, or everything when a place has none. */
export function mapIds(items) {
  const maps = items.filter((item) => item.layer === "MAP");
  return (maps.length ? maps : items).map((item) => item.id);
}

/**
 * Replace the open place with `next`. Nobody may glimpse a map without its fog. Hiding is not
 * enough for that: a screen signed in as the GM (a projector, say) still draws hidden items
 * faintly, and a real room showed the whole old map for a moment. So:
 *   1. the old pictures and tokens go, then their fog, which leaves an empty screen,
 *   2. fog fill, grid and scene notes change over,
 *   3. the new fog shapes and walls go in, with or before the new pictures and tokens.
 * If any step fails, `before` (what the scene held) is put back the same way.
 * Returns how long each part took.
 */
export async function show(next, chunk = CHUNK) {
  const { items } = OBR.scene, began = performance.now(), times = {};
  const lap = (name) => { times[name] = Math.round(performance.now() - began); };
  const remove = async (ids) => { for (const part of chunks(ids, chunk)) await patient(() => items.deleteItems(part)); };
  const add = async (list) => { for (const part of chunks(list, chunk)) await patient(() => items.addItems(part)); };
  const clear = async () => {
    const now = await items.getItems();
    await remove([...now.filter((item) => !isCover(item)), ...now.filter(isCover)].map((item) => item.id));
  };
  const fill = async (place) => {
    await writeFog(place.fog);
    await writeGrid(place.grid);
    await writeMetadata(place.metadata);
    // Moving the view while the screen is empty avoids a jump. A new place has no bounds yet.
    if (place.bounds) await follow(place.bounds);
    const free = place.items.filter((item) => isCover(item) && !item.attachedTo);
    await add(parentsFirst([...free, ...place.items.filter((item) => !free.includes(item))]));
  };
  const follow = (bounds) => patient(() => OBR.scene.setMetadata({ [PLACE]: { at: Date.now(), bounds } }));
  const before = await capture();
  try {
    await clear();
    lap("blank");
    await fill(next);
    lap("shown");
    if (!next.bounds && next.items.length) await follow(next.bounds = await items.getItemBounds(mapIds(next.items)));
  } catch (error) {
    await clear();
    await fill(before);
    throw error;
  }
  lap("done");
  return times;
}

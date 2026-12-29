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
  const set = [];
  if (want.type !== now.type) set.push(() => grid.setType(want.type));
  if (want.measurement !== now.measurement) set.push(() => grid.setMeasurement(want.measurement));
  if (want.scale !== now.scale) set.push(() => grid.setScale(want.scale));
  if (want.style.lineColor !== now.style.lineColor) set.push(() => grid.setColor(want.style.lineColor));
  if (want.style.lineOpacity !== now.style.lineOpacity) set.push(() => grid.setOpacity(want.style.lineOpacity));
  if (want.style.lineType !== now.style.lineType) set.push(() => grid.setLineType(want.style.lineType));
  if (want.style.lineWidth !== now.style.lineWidth) set.push(() => grid.setLineWidth(want.style.lineWidth));
  for (const change of set) await patient(change);
}
async function writeFog(want) {
  if (!want) return;
  const { fog } = OBR.scene;
  if (await fog.getFilled() !== want.filled) await patient(() => fog.setFilled(want.filled));
  if (await fog.getColor() !== want.style.color) await patient(() => fog.setColor(want.style.color));
}

/** What is on the scene right now. */
export async function capture() {
  const [items, grid, filled, color, metadata] = await Promise.all([OBR.scene.items.getItems(), readGrid(), OBR.scene.fog.getFilled(), OBR.scene.fog.getColor(), OBR.scene.getMetadata()]);
  return { items, grid, fog: { filled, style: { color } }, metadata: others(metadata) };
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
 * Replace the open place with `next`. Players must never glimpse a map without its fog, so:
 *   1. the new pictures and tokens go in hidden,
 *   2. everything old except its fog is hidden, which leaves players an empty screen,
 *   3. fog shapes, walls, lights, fog fill, grid and scene notes change over,
 *   4. the new pictures and tokens are shown, and the old ones removed.
 * Nothing is hidden or removed until step 1 has worked. If a later step fails, `before`
 * (what the scene held) is put back. Returns how long each part took.
 */
export async function show(next, chunk = CHUNK) {
  const { items } = OBR.scene, began = performance.now(), times = {};
  const lap = (name) => { times[name] = Math.round(performance.now() - began); };
  const remove = async (ids) => { for (const part of chunks(ids, chunk)) await patient(() => items.deleteItems(part)); };
  const add = async (list) => { for (const part of chunks(list, chunk)) await patient(() => items.addItems(part)); };
  const setVisible = async (ids, visible) => {
    for (const part of chunks(ids, chunk)) await patient(() => items.updateItems(part, (drafts) => { for (const item of drafts) item.visible = visible; }));
  };
  const idsOf = (list) => list.map((item) => item.id);
  const before = await capture();
  const sorted = parentsFirst(next.items);
  const cover = sorted.filter(isCover), rest = sorted.filter((item) => !isCover(item));
  const oldCover = before.items.filter(isCover), oldRest = before.items.filter((item) => !isCover(item));
  const clearNew = async () => {
    const mine = new Set(idsOf(sorted)), had = new Set(idsOf(before.items));
    await remove((await items.getItems()).map((item) => item.id).filter((id) => mine.has(id) && !had.has(id)));
  };
  try { await add(rest.map((item) => ({ ...item, visible: false }))); } catch (error) { await clearNew().catch(() => {}); throw error; }
  lap("loaded");
  try {
    await setVisible(idsOf(oldRest.filter((item) => item.visible)), false);
    lap("blank");
    await remove(idsOf(oldCover));
    await add(cover);
    await writeFog(next.fog);
    await writeGrid(next.grid);
    await writeMetadata(next.metadata);
    const ids = mapIds(next.items);
    const bounds = ids.length ? await items.getItemBounds(ids) : null;
    await patient(() => OBR.scene.setMetadata({ [PLACE]: { at: Date.now(), bounds } }));
    await setVisible(idsOf(rest.filter((item) => item.visible)), true);
    lap("shown");
  } catch (error) {
    await setVisible(idsOf(rest), false).catch(() => {});
    await remove(idsOf(cover)).catch(() => {});
    const now = new Set(idsOf(await items.getItems()));
    await add(oldCover.filter((item) => !now.has(item.id)));
    await writeFog(before.fog);
    await writeGrid(before.grid);
    await writeMetadata(before.metadata);
    await setVisible(idsOf(oldRest.filter((item) => item.visible)), true);
    await clearNew().catch(() => {});
    throw error;
  }
  await remove(idsOf(oldRest));
  lap("done");
  return times;
}

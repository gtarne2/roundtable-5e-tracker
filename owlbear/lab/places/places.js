// A "place" is everything on the open scene: its items, its fog and its grid look. Owlbear
// has no call that opens another scene, so switching puts the next place's items into the
// scene that is already open and takes the last one's out. Only one map is loaded at a time,
// and nobody can scroll over to a map they should not see yet.
import OBR from "../../obr-sdk-3.1.0.js";

export const PLACE = "com.aurora-tracker/lab-place";
/** Large places go in several messages; the trial measures what one message can hold. */
export const CHUNK = 100;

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
  for (const change of set) await change();
}
async function writeFog(want) {
  if (!want) return;
  const { fog } = OBR.scene;
  if (await fog.getFilled() !== want.filled) await fog.setFilled(want.filled);
  if (await fog.getColor() !== want.style.color) await fog.setColor(want.style.color);
}

/** What is on the scene right now. */
export async function capture() {
  const [items, grid, filled, color] = await Promise.all([OBR.scene.items.getItems(), readGrid(), OBR.scene.fog.getFilled(), OBR.scene.fog.getColor()]);
  return { items, grid, fog: { filled, style: { color } } };
}

/** The area to show: the map pictures, or everything when a place has none. */
export function mapIds(items) {
  const maps = items.filter((item) => item.layer === "MAP");
  return (maps.length ? maps : items).map((item) => item.id);
}

/**
 * Replace the open place with `next`. The new items go in before the old ones come out, so a
 * failure part-way leaves the old map on screen. Returns how long each part took.
 */
export async function show(next, chunk = CHUNK) {
  const began = performance.now(), times = {};
  const lap = (name) => { times[name] = Math.round(performance.now() - began); };
  const old = (await OBR.scene.items.getItems()).map((item) => item.id);
  const added = [];
  try {
    for (const part of chunks(parentsFirst(next.items), chunk)) {
      await OBR.scene.items.addItems(part);
      added.push(...part.map((item) => item.id));
    }
  } catch (error) {
    for (const part of chunks(added, chunk)) await OBR.scene.items.deleteItems(part).catch(() => {});
    throw error;
  }
  lap("added");
  await writeGrid(next.grid);
  await writeFog(next.fog);
  const ids = mapIds(next.items);
  const bounds = ids.length ? await OBR.scene.items.getItemBounds(ids) : null;
  await OBR.scene.setMetadata({ [PLACE]: { at: Date.now(), bounds } });
  lap("view");
  for (const part of chunks(old.filter((id) => !added.includes(id)), chunk)) await OBR.scene.items.deleteItems(part);
  lap("done");
  return times;
}

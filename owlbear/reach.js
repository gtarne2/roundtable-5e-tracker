// R264: how far a player's attack or spell reaches, drawn around their token while they show it.
// The shape follows the way this room measures, so it always agrees with Owlbear's own ruler:
// with the usual "a diagonal is 5 feet" that is a square, not a circle.
import OBR, { buildCurve } from "./obr-sdk-3.1.0.js";
import { linkOf, tokenCircle } from "./tokens.js";
import { colourFor, pixelsPerFoot, tokenCells } from "./templates.js";

/** On the drawing: what it shows, so it is only drawn again when that changes. */
export const REACH = "com.aurora-tracker/reach";
const CIRCLE_POINTS = 64;

/**
 * The outline, around the token's centre, of what lies within `reach` of a creature `cells` wide.
 * A square counts when its middle is inside, which matches Owlbear's ruler square for square.
 */
export function reachPoints(reach, cells, dpi, measurement) {
  const half = (cells * dpi) / 2, far = half + reach;
  // The corner of the outline between east and north; the other three mirror it.
  let corner;
  if (measurement === "CHEBYSHEV") corner = [[far, far]];
  // Every second diagonal costs double.
  else if (measurement === "ALTERNATING") corner = [[far, half], [half + (reach * 2) / 3, half + (reach * 2) / 3], [half, far]];
  else if (measurement === "MANHATTAN") {
    const flat = Math.max(0, half - dpi / 2);
    corner = [[far, flat], [flat, far]];
  }
  else return Array.from({ length: CIRCLE_POINTS }, (_, i) => {
    const angle = (i / CIRCLE_POINTS) * Math.PI * 2;
    return { x: Math.cos(angle) * far, y: Math.sin(angle) * far };
  });
  const back = [...corner].reverse();
  return [
    ...corner.map(([x, y]) => ({ x, y })), ...back.map(([x, y]) => ({ x: -x, y })),
    ...corner.map(([x, y]) => ({ x: -x, y: -y })), ...back.map(([x, y]) => ({ x, y: -y })),
  ];
}

function buildReach(token, entry, feet, long, grid, key) {
  return buildCurve()
    .points(reachPoints(feet * grid.perFoot, tokenCells(token), grid.dpi, grid.measurement))
    .closed(true)
    .tension(0)
    .position(tokenCircle(token, grid.dpi).centre)
    .fillColor(colourFor(entry.member_id))
    .fillOpacity(long ? 0 : 0.08)
    .strokeColor(colourFor(entry.member_id))
    .strokeOpacity(long ? 0.6 : 0.9)
    .strokeWidth(Math.max(4, grid.dpi * 0.04))
    .strokeDash(long ? [grid.dpi * 0.2, grid.dpi * 0.15] : [])
    .name(`${entry.reach.name} · ${feet} ft`)
    .layer("DRAWING")
    .attachedTo(token.id)
    // The token's own size and turning don't change how far it reaches.
    .disableAttachmentBehavior(["SCALE", "ROTATION"])
    .locked(true)
    .disableHit(true)
    .visible(token.visible)
    .metadata({ [REACH]: key })
    .build();
}

/** DM side: draws what players show now and removes the rest. */
export async function syncReaches(table) {
  if (!(await OBR.scene.isReady())) return;
  const room = table.room_id;
  const drawn = await OBR.scene.items.getItems((item) => item.metadata?.[REACH] !== undefined);
  const wanted = table.encounter.reaches || [];
  if (!drawn.length && !wanted.length) return;
  const keep = new Set(), add = [];
  if (wanted.length) {
    const tokens = new Map((await OBR.scene.items.getItems((item) => Boolean(linkOf(item, room)))).map((item) => [linkOf(item, room).row, item]));
    const [dpi, scale, type, measured] = await Promise.all([OBR.scene.grid.getDpi(), OBR.scene.grid.getScale(), OBR.scene.grid.getType(), OBR.scene.grid.getMeasurement()]);
    // Hexes have no corners to count around, so they get a circle.
    const grid = { dpi, perFoot: pixelsPerFoot(dpi, scale), measurement: type === "SQUARE" ? measured : "EUCLIDEAN" };
    for (const entry of wanted) {
      const token = tokens.get(entry.row);
      if (!token) continue;
      for (const long of entry.reach.long ? [false, true] : [false]) {
        const feet = long ? entry.reach.long : entry.reach.feet;
        const key = JSON.stringify([token.id, entry.reach.name, feet, long, tokenCells(token), token.visible, grid]);
        const same = drawn.find((item) => item.metadata[REACH] === key && item.attachedTo === token.id);
        if (same) keep.add(same.id);
        else add.push(buildReach(token, entry, feet, long, grid, key));
      }
    }
  }
  const gone = drawn.filter((item) => !keep.has(item.id)).map((item) => item.id);
  if (gone.length) await OBR.scene.items.deleteItems(gone);
  if (add.length) await OBR.scene.items.addItems(add);
}

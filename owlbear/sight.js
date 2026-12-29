// R265: which enemy tokens the players can see. Owlbear tells extensions what lies on the scene but
// not who sees what, so this works it out from the same things Owlbear draws: its fog, and the
// walls and lights that a fog extension such as Dynamic Fog puts on every screen.
//
// Pure geometry without Owlbear calls, so it can be checked on its own. Whatever isn't certain
// counts as not seen: the DM can always reveal an enemy by hand, but nobody can unsee one.

const CURVE_STEPS = 12;

const turn = (x, y, degrees) => {
  const angle = (degrees * Math.PI) / 180, cos = Math.cos(angle), sin = Math.sin(angle);
  return { x: x * cos - y * sin, y: x * sin + y * cos };
};

/** A point of the scene as the item itself measures it. */
function within(item, point) {
  const { x, y } = turn(point.x - item.position.x, point.y - item.position.y, -(item.rotation || 0));
  return { x: x / (item.scale?.x || 1), y: y / (item.scale?.y || 1) };
}
/** An item's own point on the scene. */
function onScene(item, point) {
  const { x, y } = turn(point.x * (item.scale?.x ?? 1), point.y * (item.scale?.y ?? 1), item.rotation || 0);
  return { x: item.position.x + x, y: item.position.y + y };
}

/** How often closed outlines go round a point: signed for "nonzero", and how many edges it crosses. */
function windings(contours, { x, y }) {
  let winding = 0, crossings = 0;
  for (const points of contours) {
    for (let i = 0; i < points.length; i += 1) {
      const a = points[i], b = points[(i + 1) % points.length];
      if (a.y > y === b.y > y) continue;
      if (x >= a.x + ((b.x - a.x) * (y - a.y)) / (b.y - a.y)) continue;
      crossings += 1;
      winding += b.y > a.y ? 1 : -1;
    }
  }
  return { winding, crossings };
}

/** A drawn path as outlines of straight pieces. The commands are Owlbear's (and Skia's). */
export function contoursOf(commands) {
  const contours = [];
  let points = [];
  const bend = (at) => { for (let i = 1; i <= CURVE_STEPS; i += 1) points.push(at(i / CURVE_STEPS)); };
  for (const [command, ...n] of commands || []) {
    const from = points[points.length - 1] || { x: 0, y: 0 };
    if (command === 0) contours.push(points = [{ x: n[0], y: n[1] }]);
    if (command === 1) points.push({ x: n[0], y: n[1] });
    if (command === 2 || command === 3) {
      const weight = command === 3 ? n[4] : 1;
      bend((t) => {
        const a = (1 - t) ** 2, b = 2 * t * (1 - t) * weight, c = t * t, all = a + b + c;
        return { x: (a * from.x + b * n[0] + c * n[2]) / all, y: (a * from.y + b * n[1] + c * n[3]) / all };
      });
    }
    if (command === 4) bend((t) => {
      const a = (1 - t) ** 3, b = 3 * t * (1 - t) ** 2, c = 3 * t * t * (1 - t), d = t ** 3;
      return { x: a * from.x + b * n[0] + c * n[2] + d * n[4], y: a * from.y + b * n[1] + c * n[3] + d * n[5] };
    });
  }
  return contours.filter((contour) => contour.length > 2);
}

/**
 * The area of a fog item: a test for "is this point in it?", or null when it has none (a line).
 * `sure` asks whether the point is certainly inside, for a shape that isn't measured exactly.
 */
function areaOf(item, dpi) {
  const { width = 0, height = 0 } = item;
  if (item.type === "SHAPE") {
    if (item.shapeType === "RECTANGLE") return (p) => p.x >= 0 && p.y >= 0 && p.x <= width && p.y <= height;
    const round = (part) => (p) => ((p.x / (width / 2)) ** 2 + (p.y / (height / 2)) ** 2) <= part ** 2;
    if (item.shapeType === "CIRCLE") return round(1);
    // A hexagon lies between two circles. Where a triangle hangs isn't known, so it may cover all
    // around it and surely uncovers nothing.
    const outer = round(item.shapeType === "HEXAGON" ? 1 : 2), inner = round(0.86);
    return (p, sure) => (sure ? item.shapeType === "HEXAGON" && inner(p) : outer(p));
  }
  if (item.type === "CURVE") {
    if (item.style?.closed === false || (item.points || []).length < 3) return null;
    return (p) => windings([item.points], p).winding !== 0;
  }
  if (item.type === "PATH") {
    const contours = contoursOf(item.commands);
    if (!contours.length) return null;
    return (p) => { const { winding, crossings } = windings(contours, p); return item.fillRule === "evenodd" ? crossings % 2 === 1 : winding !== 0; };
  }
  if (item.type === "IMAGE" && item.image && item.grid) {
    const unit = dpi / item.grid.dpi, { x: left, y: top } = item.grid.offset;
    return (p) => p.x >= -left * unit && p.y >= -top * unit && p.x <= (item.image.width - left) * unit && p.y <= (item.image.height - top) * unit;
  }
  return null;
}

/** Owlbear's own fog: what is filled or drawn covers, and a shape set to Cut (hidden) uncovers. */
export function fogOf(items, filled, dpi) {
  const covers = [], cuts = [];
  for (const item of items) {
    if (item.layer !== "FOG") continue;
    const area = areaOf(item, dpi);
    if (!area) continue;
    if (!item.visible) cuts.push((p) => area(within(item, p), true));
    // Fog that is only an outline, such as a wall drawn as a shape, covers nothing.
    else if (item.style?.fillOpacity !== 0) covers.push((p) => area(within(item, p), false));
  }
  return {
    any: Boolean(filled) || covers.length > 0,
    covered: (p) => !cuts.some((cut) => cut(p)) && (Boolean(filled) || covers.some((cover) => cover(p))),
  };
}

function crosses(a, b, c, d) {
  const side = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const c1 = side(a, b, c), c2 = side(a, b, d), d1 = side(c, d, a), d2 = side(c, d, b);
  return ((c1 >= 0 && c2 <= 0) || (c1 <= 0 && c2 >= 0)) && ((d1 >= 0 && d2 <= 0) || (d1 <= 0 && d2 >= 0));
}

/**
 * The lights players see by, and the walls that stop them. Owlbear's rules: a light uncovers fog
 * where it reaches; one with a negative zIndex lies under the drawn fog and uncovers none of it; a
 * wall stops only lights at its height or lower. A secondary light shows only what a primary one
 * sees too, so it adds nothing certain. The direction of a cone isn't documented either.
 */
export function sightOf(local, hiddenIds = new Set()) {
  const walls = [];
  for (const wall of local) {
    if (wall.type !== "WALL") continue;
    const points = (wall.points || []).map((p) => onScene(wall, p));
    for (let i = 1; i < points.length; i += 1) walls.push([points[i - 1], points[i], wall.zIndex ?? 0]);
  }
  const lights = local.filter((item) => item.type === "LIGHT" && item.visible !== false && item.lightType === "PRIMARY"
    && !((item.zIndex ?? 0) < 0) && !((item.outerAngle ?? 360) < 360) && !hiddenIds.has(item.attachedTo));
  return (p) => lights.some((light) => {
    const from = light.position, reach = light.attenuationRadius * (light.falloff > 0 ? 0.9 : 1);
    if (!(Math.hypot(p.x - from.x, p.y - from.y) <= reach)) return false;
    return !walls.some(([a, b, height]) => height >= (light.zIndex ?? 0) && crosses(from, p, a, b));
  });
}

// The middle of a token and eight points well inside its rim. Three of nine in view is enough: a big
// creature is seen by its shoulder, and a sliver of light on the edge shows nobody anything.
const AROUND = [[0, 0], ...Array.from({ length: 8 }, (_, i) => [Math.cos((i * Math.PI) / 4) * 0.3, Math.sin((i * Math.PI) / 4) * 0.3])];
const ENOUGH = 3;

/**
 * What the open scene shows. `items` is the shared scene, `local` this screen's own items (walls
 * and lights live there), `tokens` are {row, centre, size}.
 */
export function look({ items, local, filled, dpi, tokens }) {
  const fog = fogOf(items, filled, dpi);
  // A torch on a token the players can't see lights nothing for them.
  const lit = sightOf(local, new Set(items.filter((item) => item.visible === false).map((item) => item.id)));
  const open = (p) => !fog.covered(p) || lit(p);
  const seen = tokens.filter(({ centre, size }) => AROUND.filter(([x, y]) => open({ x: centre.x + x * size, y: centre.y + y * size })).length >= ENOUGH);
  return { fog: fog.any, seen: new Set(seen.map((token) => token.row)) };
}

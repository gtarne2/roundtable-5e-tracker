// R266: the light each player's token carries on a map with walls. The DM's extension writes how far
// it reaches on the token, and every screen lights it for itself, the way Dynamic Fog does.
import OBR, { buildLight } from "./obr-sdk-3.1.0.js";
import { linkOf, rowOf, tableRows, tokenCircle } from "./tokens.js";
import { pixelsPerFoot } from "./templates.js";

/** On a player's token: how many feet its light reaches. On a light: that it is ours. */
export const LIGHT = "com.aurora-tracker/light";
/** What a torch lights, bright and dim together. */
const TORCH_FEET = 40;

/** R269: in daylight only walls end what they see. No map is this wide. */
const DAYLIGHT_FEET = 1000;

const feetFor = (row) => Math.max(TORCH_FEET, Number(row.look?.darkvision) || 0);

/** DM side: players' tokens say how far their light reaches, while the dashboard's setting is on. */
export async function syncLights(table) {
  // A helper from before this setting says nothing, and nothing changes.
  if (table.markers?.lights === undefined || !(await OBR.scene.isReady())) return;
  const rows = tableRows(table), change = new Map();
  for (const item of await OBR.scene.items.getItems((item) => item.type === "IMAGE" && Boolean(linkOf(item, table.room_id)))) {
    const row = rowOf(linkOf(item, table.room_id), rows);
    if (row?.kind !== "player") continue;
    // A player who dropped out sends no look; their token keeps the light it had.
    const feet = !table.markers.lights ? undefined : table.daylight ? DAYLIGHT_FEET
      : row.look || item.metadata[LIGHT] === DAYLIGHT_FEET ? feetFor(row) : item.metadata[LIGHT] || TORCH_FEET;
    if (item.metadata[LIGHT] !== feet) change.set(item.id, feet);
  }
  if (change.size) await OBR.scene.items.updateItems([...change.keys()], (drafts) => {
    for (const draft of drafts) if (change.get(draft.id)) draft.metadata[LIGHT] = change.get(draft.id); else delete draft.metadata[LIGHT];
  });
}

const fogKey = (item, also = "") => Object.keys(item.metadata || {}).some((key) => key.includes("dynamic-fog") && key.includes(also));

/**
 * The lights this screen should have, by token. None on a map without walls: there a light would
 * cut a hole in the fog the DM drew. A token with a light of the DM's own keeps just that one,
 * except in daylight, which shows more than any lamp.
 */
export function wantedLights(items, local, dpi, perFoot) {
  const wanted = new Map();
  if (!local.some((item) => item.type === "WALL") && !items.some((item) => item.layer === "FOG" && fogKey(item))) return wanted;
  const others = local.filter((item) => item.type === "LIGHT" && !item.metadata?.[LIGHT]);
  for (const token of items) {
    const feet = token.metadata?.[LIGHT];
    if (token.type !== "IMAGE" || !(feet > 0) || token.visible === false || feet < DAYLIGHT_FEET && fogKey(token, "light")) continue;
    const { centre } = tokenCircle(token, dpi);
    if (feet < DAYLIGHT_FEET && others.some((light) => light.attachedTo === token.id || Math.hypot(light.position.x - centre.x, light.position.y - centre.y) < dpi / 4)) continue;
    // Half a square more, so the last square it reaches is lit whole.
    wanted.set(token.id, { position: centre, reach: feet * perFoot + dpi / 2 });
  }
  return wanted;
}

let busy = false, again = false;
async function keepLights() {
  if (busy) { again = true; return; }
  busy = true;
  try {
    if (!(await OBR.scene.isReady())) return;
    const [items, local, dpi, scale] = await Promise.all([OBR.scene.items.getItems(), OBR.scene.local.getItems(), OBR.scene.grid.getDpi(), OBR.scene.grid.getScale()]);
    const wanted = wantedLights(items, local, dpi, pixelsPerFoot(dpi, scale)), gone = [], moved = new Map();
    for (const light of local.filter((item) => item.type === "LIGHT" && item.metadata?.[LIGHT])) {
      const want = wanted.get(light.attachedTo);
      if (!want) { gone.push(light.id); continue; }
      wanted.delete(light.attachedTo);
      if (light.attenuationRadius !== want.reach || Math.hypot(light.position.x - want.position.x, light.position.y - want.position.y) > 1) moved.set(light.id, want);
    }
    if (gone.length) await OBR.scene.local.deleteItems(gone);
    if (moved.size) await OBR.scene.local.updateItems([...moved.keys()], (drafts) => {
      for (const draft of drafts) { const want = moved.get(draft.id); draft.position = want.position; draft.attenuationRadius = want.reach; }
    });
    if (wanted.size) await OBR.scene.local.addItems([...wanted].map(([token, want]) => buildLight()
      .position(want.position)
      .attenuationRadius(want.reach)
      .sourceRadius(dpi / 6)
      .falloff(0.2)
      .attachedTo(token)
      .disableAttachmentBehavior(["SCALE", "ROTATION"])
      .locked(true)
      .disableHit(true)
      .name("Light")
      .metadata({ [LIGHT]: true })
      .build()));
  } catch {
    // The scene may be closing; the next change tries again.
  } finally {
    busy = false;
    if (again) { again = false; lightsSoon(); }
  }
}

let timer = null;
function lightsSoon() {
  if (!timer) timer = setTimeout(() => { timer = null; keepLights(); }, 100);
}

/** Start lighting players' tokens on this screen. */
export function startLights() {
  OBR.scene.items.onChange(lightsSoon);
  OBR.scene.local.onChange(lightsSoon);
  OBR.scene.onReadyChange(lightsSoon);
  lightsSoon();
}

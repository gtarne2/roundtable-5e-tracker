// Keeps one set of flames on every fire marker and moves the shader's clock along.
import OBR, { buildEffect } from "../obr-sdk-3.1.0.js";
import { FIRE, FRAME_MS, flames, uniforms } from "./fire.js";

const started = performance.now();
const clock = () => (performance.now() - started) / 1000;

async function step() {
  if (!(await OBR.scene.isReady())) return false;
  const markers = await OBR.scene.items.getItems((item) => item.metadata?.[FIRE] === true);
  const drawn = await OBR.scene.local.getItems((item) => Boolean(item.metadata?.[FIRE]?.marker));
  const byMarker = new Map(markers.map((m) => [m.id, m]));
  const keep = new Set();
  const stale = [];
  for (const effect of drawn) {
    const { marker, width } = effect.metadata[FIRE];
    const item = byMarker.get(marker);
    // Redrawn after a resize; a move needs nothing, the effect is attached.
    if (item && !keep.has(marker) && Math.abs(item.width * item.scale.x - width) < 1) keep.add(marker);
    else stale.push(effect.id);
  }
  if (stale.length) await OBR.scene.local.deleteItems(stale);
  const missing = markers.filter((m) => !keep.has(m.id));
  if (missing.length) await OBR.scene.local.addItems(missing.map((m) => flames(buildEffect, m, clock())));
  const live = drawn.filter((effect) => !stale.includes(effect.id));
  if (live.length) {
    const t = clock();
    await OBR.scene.local.updateItems(live.map((effect) => effect.id), (drafts) => {
      for (const draft of drafts) draft.uniforms = uniforms(byMarker.get(draft.metadata[FIRE].marker), t);
    });
  }
  return markers.length > 0;
}

OBR.onReady(async () => {
  // One loop: fast while something burns, idle otherwise.
  for (;;) {
    let burning = false;
    try { burning = await step(); } catch (error) { console.warn("Effects test:", error); }
    await new Promise((resolve) => setTimeout(resolve, burning ? FRAME_MS : 500));
  }
});

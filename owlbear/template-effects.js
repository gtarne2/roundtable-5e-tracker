// Spell template art, drawn by each screen for itself: an animated Effect, or the still texture
// when this screen has animations off or Owlbear refuses the effect. Owlbear only allows effects
// as local items. The shared outline stays what players drag and what "who is inside" reads.
import { ANIMATED, MASK_ID, shaderFor } from "./effect-shaders.js";
import { artItems, maskFor } from "./template-art.js";

export const LOCAL = "com.aurora-tracker/template-local";
export const STRENGTH_KEY = "aurora-obr-spell-animation";
export const STRENGTHS = { off: 0, faint: 0.3, subtle: 0.5, bold: 1 };
export const DEFAULT_STRENGTH = "subtle";
export const FRAME_MS = 40;

export function loadStrength() {
  try {
    const value = localStorage.getItem(STRENGTH_KEY);
    return Object.hasOwn(STRENGTHS, value) ? value : DEFAULT_STRENGTH;
  } catch { return DEFAULT_STRENGTH; }
}
export function saveStrength(value) {
  try { localStorage.setItem(STRENGTH_KEY, value); } catch {}
}

/** The outline's box in the scene: the top left corner turns with the outline, as points do. */
export function frameOf(curve) {
  const scale = curve.scale || { x: 1, y: 1 };
  const xs = curve.points.map((p) => p.x * scale.x);
  const ys = curve.points.map((p) => p.y * scale.y);
  const minX = Math.min(...xs), minY = Math.min(...ys);
  const turn = ((curve.rotation || 0) * Math.PI) / 180;
  return {
    width: Math.max(...xs) - minX,
    height: Math.max(...ys) - minY,
    rotation: curve.rotation || 0,
    position: {
      x: curve.position.x + minX * Math.cos(turn) - minY * Math.sin(turn),
      y: curve.position.y + minX * Math.sin(turn) + minY * Math.cos(turn),
    },
  };
}

function uniforms(frame, mask, dpi, t, strength) {
  return [
    { name: "t", value: t },
    { name: "strength", value: strength },
    { name: "shape", value: MASK_ID[mask] },
    { name: "cell", value: dpi },
  ];
}

export function effectItem(buildEffect, curve, meta, key, t, strength) {
  const frame = frameOf(curve);
  return buildEffect()
    .effectType("STANDALONE")
    .width(frame.width)
    .height(frame.height)
    .position(frame.position)
    .rotation(frame.rotation)
    .sksl(shaderFor(meta.look))
    .uniforms(uniforms(frame, maskFor(meta.shape), meta.dpi, t, strength))
    .attachedTo(curve.id)
    .layer("DRAWING")
    .zIndex(curve.zIndex - 1)
    .disableHit(true)
    .locked(true)
    .metadata({ [LOCAL]: { outline: curve.id, key } })
    .build();
}

function stillItem(curve, meta, key) {
  const spec = {
    look: meta.look, shape: meta.shape, dpi: meta.dpi, room: meta.room, id: meta.id, name: curve.name,
    position: curve.position, rotation: curve.rotation,
    points: curve.points.map((p) => ({ x: p.x * (curve.scale?.x || 1), y: p.y * (curve.scale?.y || 1) })),
  };
  return artItems(spec, curve).map((item) => ({ ...item, metadata: { [LOCAL]: { outline: curve.id, key } } }));
}

/**
 * Brings this screen's art in step with the outlines on the map. `wanted` is this screen's
 * strength. Returns whether anything is animating, so the caller knows to keep the clock going.
 * `memory.refused` remembers that Owlbear turned an effect down, so stills are used instead.
 */
export async function drawStep(OBR, buildEffect, template, t, wanted, memory) {
  if (!(await OBR.scene.isReady())) return false;
  const curves = await OBR.scene.items.getItems((item) =>
    item.visible !== false && ANIMATED.includes(item.metadata?.[template]?.look));
  const drawn = await OBR.scene.local.getItems((item) => Boolean(item.metadata?.[LOCAL]));
  const strength = STRENGTHS[wanted] ?? STRENGTHS[DEFAULT_STRENGTH];
  const animate = strength > 0 && !memory.refused;
  const plans = new Map(curves.map((curve) => {
    const meta = curve.metadata[template];
    const frame = frameOf(curve);
    const key = [animate ? "move" : "still", meta.look, meta.shape, Math.round(frame.width), Math.round(frame.height)].join(":");
    return [curve.id, { curve, meta, frame, key }];
  }));
  const kept = new Map();
  const stale = [];
  for (const item of drawn) {
    const { outline, key } = item.metadata[LOCAL];
    if (plans.get(outline)?.key === key && !kept.has(outline)) kept.set(outline, item);
    else stale.push(item.id);
  }
  if (stale.length) await OBR.scene.local.deleteItems(stale);
  const missing = [...plans.values()].filter((plan) => !kept.has(plan.curve.id));
  if (missing.length && animate) {
    try {
      await OBR.scene.local.addItems(missing.map((p) => effectItem(buildEffect, p.curve, p.meta, p.key, t, strength)));
    } catch (error) {
      console.warn("Spell animation refused, drawing still art:", error);
      memory.refused = true;
    }
  } else if (missing.length) {
    await OBR.scene.local.addItems(missing.flatMap((p) => stillItem(p.curve, p.meta, p.key)));
  }
  if (animate && kept.size) {
    const byId = new Map([...kept].map(([outline, item]) => [item.id, plans.get(outline)]));
    await OBR.scene.local.updateItems([...byId.keys()], (drafts) => {
      for (const draft of drafts) {
        const { frame, meta } = byId.get(draft.id);
        // Set every frame: it costs nothing more, and covers a turned or dragged outline.
        draft.position = frame.position;
        draft.rotation = frame.rotation;
        draft.uniforms = uniforms(frame, maskFor(meta.shape), meta.dpi, t, strength);
      }
    });
  }
  return animate && plans.size > 0;
}

/** Runs for as long as the extension does, on every screen. */
export async function keepTemplateArt(OBR, buildEffect, template) {
  const memory = { refused: false };
  const started = performance.now();
  for (;;) {
    let animating = false;
    try {
      animating = await drawStep(OBR, buildEffect, template, (performance.now() - started) / 1000, loadStrength(), memory);
    } catch (error) {
      console.warn("Spell art:", error);
    }
    await new Promise((resolve) => setTimeout(resolve, animating ? FRAME_MS : 400));
  }
}

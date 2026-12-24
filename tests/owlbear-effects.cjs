// R160 animated spell areas: which outlines move, what each screen draws, and the fallback to
// still art, against a stand-in Owlbear SDK. No browser.
//
//   node tests/owlbear-effects.cjs
//
// The shaders themselves only compile inside Skia; this checks that each program is whole.
"use strict";
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

function assert(condition, message) {
  if (!condition) throw new Error("Assertion failed: " + message);
}

// A builder that records what it is given.
const STUB = `
let next = 0;
const builder = (type) => () => {
  const item = { id: type + ++next, type };
  const chain = new Proxy({}, { get: (_, key) => key === "build" ? () => item : (value) => { item[key] = value; return chain; } });
  return chain;
};
export const buildCurve = builder("CURVE"), buildImage = (image, grid) => { const b = builder("IMAGE")(); return b.image(image).grid(grid); };
export const buildEffect = builder("EFFECT");
export default {};
`;

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "obr-effects-"));
  try {
    const extension = path.resolve(__dirname, "..", "owlbear");
    for (const name of ["effect-shaders.js", "template-effects.js", "template-art.js", "templates.js"]) fs.copyFileSync(path.join(extension, name), path.join(dir, name));
    fs.writeFileSync(path.join(dir, "obr-sdk-3.1.0.js"), STUB);
    fs.writeFileSync(path.join(dir, "package.json"), '{"type":"module"}');
    const load = (name) => import(pathToFileURL(path.join(dir, name)).href);
    const shaders = await load("effect-shaders.js");
    const fx = await load("template-effects.js");
    const art = await load("template-art.js");
    const tp = await load("templates.js");
    const sdk = await load("obr-sdk-3.1.0.js");

    // Every textured look has a moving version; a plain fade has none.
    const textured = Object.keys(art.LOOKS).filter((look) => art.LOOKS[look].texture);
    assert(textured.every((look) => shaders.shaderFor(look)?.includes("float4 paint(")), "a program for each textured look");
    assert(shaders.ANIMATED.length === textured.length && shaders.shaderFor("slashing") === null, "no others");

    const spec = { room: "r", id: "t1", name: "Fireball", colour: "#42a5f5", shape: "sphere", look: "fire", dpi: 150, position: { x: 500, y: 400 }, rotation: 0, points: [{ x: -100, y: -100 }, { x: 100, y: -100 }, { x: 100, y: 100 }, { x: -100, y: 100 }] };
    const items = tp.buildTemplateItems(spec);
    assert(items.length === 1, "a textured template shares only its outline");
    assert(tp.buildTemplateItems({ ...spec, look: undefined }).length > 1, "a fade is still shared");

    const turned = fx.frameOf({ position: { x: 10, y: 20 }, rotation: 90, points: [{ x: 0, y: -50 }, { x: 200, y: -50 }, { x: 200, y: 50 }] });
    assert(turned.width === 200 && turned.height === 100, "box size");
    assert(Math.round(turned.position.x) === 60 && Math.round(turned.position.y) === 20, "the box corner turns with the outline");

    const shared = [{ ...items[0], visible: true }];
    let local = [];
    let refuse = false;
    const OBR = { scene: {
      isReady: async () => true,
      items: { getItems: async (f) => shared.filter(f) },
      local: {
        getItems: async (f) => local.filter(f),
        addItems: async (add) => { if (refuse && add.some((i) => i.type === "EFFECT")) throw new Error("no"); local.push(...add); },
        deleteItems: async (ids) => { local = local.filter((i) => !ids.includes(i.id)); },
        updateItems: async (ids, change) => change(local.filter((i) => ids.includes(i.id))),
      },
    } };
    const uniform = (item, name) => item.uniforms.find((u) => u.name === name).value;
    const step = (t, strength, memory = { refused: false }) => fx.drawStep(OBR, sdk.buildEffect, tp.TEMPLATE, t, strength, memory);

    assert(await step(1, "subtle") === true, "animating");
    assert(local.length === 1 && local[0].type === "EFFECT" && local[0].attachedTo === shared[0].id, "one effect on the outline");
    assert(uniform(local[0], "strength") === 0.5 && uniform(local[0], "cell") === 150, "subtle");
    const first = local[0].id;
    shared[0].position = { x: 800, y: 400 };
    await step(2, "bold");
    assert(local[0].id === first && uniform(local[0], "t") === 2 && uniform(local[0], "strength") === 1, "same effect, new clock and strength");
    assert(local[0].position.x === 700, "follows a drag");

    assert(await step(3, "off") === false, "off does not animate");
    assert(local.length === 1 && local[0].type === "IMAGE" && local[0].image.url.endsWith("fire-disc.png"), "off draws the still texture");

    shared[0].visible = false;
    await step(4, "off");
    assert(local.length === 0, "a hidden outline has no art");
    shared[0].visible = true;

    refuse = true;
    const memory = { refused: false };
    const warn = console.warn;
    console.warn = () => {};
    await step(5, "subtle", memory);
    console.warn = warn;
    await step(6, "subtle", memory);
    assert(memory.refused && local.length === 1 && local[0].type === "IMAGE", "a refused effect falls back to still art");

    shared.length = 0;
    await step(7, "subtle", memory);
    assert(local.length === 0, "art goes with its outline");
    console.log("Animated spell areas passed.");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((error) => { console.error(error.message); process.exit(1); });

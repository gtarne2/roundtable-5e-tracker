// The trial effect: a burning circle drawn by an Owlbear Effect (an SkSL shader).
// A faint shared circle marks the area and is what gets dragged; each screen draws its own
// flames over it, because Owlbear only allows effects as local items.
export const FIRE = "com.roundtable-lab/fire";
export const FRAME_MS = 40;
export const STRENGTH = "com.roundtable-lab/strength";
/** How much of the full effect shows: opacity, contrast, rim and speed all follow it. */
export const STRENGTHS = { faint: 0.3, subtle: 0.5, bold: 1 };
export const strengthOf = (item) => STRENGTHS[item.metadata?.[STRENGTH]] ?? STRENGTHS.subtle;
export const uniforms = (item, t) => [{ name: "t", value: t }, { name: "strength", value: strengthOf(item) }];

export const SKSL = `
uniform float2 size;
uniform float t;
uniform float strength;

float hash(float2 p) {
  return fract(sin(dot(p, float2(127.1, 311.7))) * 43758.5453);
}
float noise(float2 p) {
  float2 i = floor(p);
  float2 f = fract(p);
  float2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + float2(1.0, 0.0)), u.x),
             mix(hash(i + float2(0.0, 1.0)), hash(i + float2(1.0, 1.0)), u.x), u.y);
}
float fbm(float2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * noise(p);
    p = p * 2.03 + float2(11.3, 7.7);
    a *= 0.5;
  }
  return v;
}

half4 main(float2 coord) {
  float2 p = coord / size * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) return half4(0.0);
  float2 q = p * 3.0;
  float time = t * (0.2 + 0.8 * strength);
  float2 warp = float2(fbm(q + float2(0.0, time * 0.9)), fbm(q + float2(5.2, -time * 0.7)));
  float n = fbm(q * 1.3 + warp * 2.2 + float2(time * 0.15, time * 1.1));
  float heat = clamp((n - 0.25) * 2.0 + (1.0 - r) * 0.25, 0.0, 1.0);
  heat = mix(0.45, heat, 0.4 + 0.6 * strength);
  float3 colour = mix(float3(0.45, 0.04, 0.0), float3(1.0, 0.38, 0.0), smoothstep(0.1, 0.55, heat));
  colour = mix(colour, float3(1.0, 0.86, 0.35), smoothstep(0.55, 0.95, heat));
  float edge = 1.0 - smoothstep(0.82, 1.0, r + (fbm(q * 2.0 + time) - 0.5) * 0.18);
  float alpha = (0.3 + 0.55 * heat) * edge * strength;
  float rim = smoothstep(0.955, 0.975, r) * (1.0 - smoothstep(0.985, 1.0, r));
  colour = mix(colour, float3(1.0, 0.55, 0.1), rim);
  alpha = max(alpha, rim * (0.3 + 0.55 * strength));
  return half4(half3(colour * alpha), half(alpha));
}
`;

/** Diameter in scene pixels of a fire with this radius, on a 5-foot grid. */
export const diameter = (radiusFt, dpi) => (radiusFt / 5) * 2 * dpi;

export function marker(buildShape, centre, size, strength) {
  return buildShape()
    .shapeType("CIRCLE")
    .width(size)
    .height(size)
    .position(centre)
    .fillColor("#ff6a00")
    .fillOpacity(0.04)
    .strokeOpacity(0)
    .strokeWidth(0)
    .layer("DRAWING")
    .name("Test fire")
    .metadata({ [FIRE]: true, [STRENGTH]: strength })
    .build();
}

/** The flames for one marker. A circle's position is its centre; a standalone effect's is its
 * top left corner. */
export function flames(buildEffect, item, t) {
  const width = item.width * item.scale.x;
  const height = item.height * item.scale.y;
  return buildEffect()
    .effectType("STANDALONE")
    .width(width)
    .height(height)
    .position({ x: item.position.x - width / 2, y: item.position.y - height / 2 })
    .sksl(SKSL)
    .uniforms(uniforms(item, t))
    .attachedTo(item.id)
    .layer("DRAWING")
    .disableHit(true)
    .locked(true)
    .metadata({ [FIRE]: { marker: item.id, width } })
    .build();
}

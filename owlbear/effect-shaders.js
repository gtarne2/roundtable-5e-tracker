// The animated spell looks, as SkSL shaders for Owlbear Effects. One program per look: a shared
// frame (noise, the area's soft edge, the strength setting) around the look's own `paint`, which
// returns a colour and how solid it is. No Owlbear calls, so it loads anywhere.

/** Outline kinds the shader can cut itself to, matching the masks in template-art.js. */
export const MASK_ID = { disc: 0, cone: 1, rect: 2 };

const HEAD = `
uniform float2 size;
uniform float t;
uniform float strength;
uniform float shape;
uniform float cell;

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
float3 ramp(float h, float3 low, float3 mid, float3 high) {
  return mix(mix(low, mid, smoothstep(0.1, 0.55, h)), high, smoothstep(0.55, 0.95, h));
}
`;

// `p` is in grid squares times 0.75, so a pattern keeps its size on any shape. `c` is in grid
// squares from the area's middle, for looks that turn or spread.
const FOOT = `
half4 main(float2 coord) {
  float depth;
  if (shape < 0.5) {
    depth = (1.0 - length(coord / size * 2.0 - 1.0)) * min(size.x, size.y) * 0.5;
  } else if (shape < 1.5) {
    float half_width = coord.x / size.x * size.y * 0.5;
    depth = min(size.x - coord.x, (half_width - abs(coord.y - size.y * 0.5)) * 0.9);
  } else {
    depth = min(min(coord.x, size.x - coord.x), min(coord.y, size.y - coord.y));
  }
  if (depth <= 0.0) return half4(0.0);
  float time = t * (0.2 + 0.8 * strength);
  float2 p = coord / cell * 0.75;
  float2 c = (coord - size * 0.5) / cell;
  float4 look = paint(p, c, time);
  float edge = smoothstep(0.0, cell * 0.35, depth + (noise(p * 3.0 + time) - 0.5) * cell * 0.2);
  float alpha = clamp(look.a, 0.0, 1.0) * strength * edge;
  return half4(half3(look.rgb * alpha), half(alpha));
}
`;

const PAINT = {
  fire: `
  float2 warp = float2(fbm(p + float2(0.0, time * 0.9)), fbm(p + float2(5.2, -time * 0.7)));
  float n = fbm(p * 1.3 + warp * 2.2 + float2(time * 0.15, time * 1.1));
  float h = mix(0.45, clamp((n - 0.25) * 2.0, 0.0, 1.0), 0.4 + 0.6 * strength);
  return float4(ramp(h, float3(0.45, 0.04, 0.0), float3(1.0, 0.38, 0.0), float3(1.0, 0.86, 0.35)), 0.35 + 0.55 * h);`,
  cold: `
  float n = fbm(p * 1.5 + float2(fbm(p + time * 0.15), -time * 0.12));
  float glint = pow(noise(p * 9.0 + float2(time * 0.3, time * 0.2)), 12.0) * (0.5 + 0.5 * sin(time * 3.0 + p.x * 7.0));
  float h = clamp((n - 0.2) * 1.8 + glint * 2.0, 0.0, 1.0);
  return float4(ramp(h, float3(0.12, 0.35, 0.62), float3(0.5, 0.8, 0.95), float3(0.95, 0.99, 1.0)), 0.35 + 0.5 * h);`,
  lightning: `
  float jump = floor(time * 6.0);
  float2 q = p + float2(fbm(p * 2.0 + jump * 1.7), fbm(p * 2.0 + 9.1 + jump * 2.3)) * 1.6;
  float bolt = pow(1.0 - abs(noise(q * 1.4) * 2.0 - 1.0), 14.0);
  return float4(mix(float3(0.16, 0.2, 0.55), float3(0.85, 0.92, 1.0), bolt), 0.3 + 0.7 * bolt);`,
  thunder: `
  float wave = pow(0.5 + 0.5 * sin((length(c) + fbm(p * 2.0) * 0.6) * 4.0 - time * 4.0), 4.0);
  return float4(mix(float3(0.3, 0.27, 0.55), float3(0.82, 0.84, 1.0), wave), 0.2 + 0.6 * wave);`,
  acid: `
  float n = fbm(p * 1.4 + float2(fbm(p - time * 0.2), fbm(p + time * 0.25)));
  float pop = smoothstep(0.72, 0.9, noise(p * 4.0 + float2(0.0, time * 0.8)));
  float h = clamp((n - 0.2) * 1.7 + pop * 0.5, 0.0, 1.0);
  return float4(ramp(h, float3(0.12, 0.3, 0.02), float3(0.42, 0.72, 0.05), float3(0.85, 1.0, 0.35)), 0.35 + 0.45 * h);`,
  poison: `
  float2 drift = float2(time * 0.18, -time * 0.1);
  float n = fbm(p * 1.1 + drift + fbm(p * 0.8 - drift) * 1.8);
  float h = clamp((n - 0.25) * 2.0, 0.0, 1.0);
  return float4(ramp(h, float3(0.12, 0.2, 0.05), float3(0.36, 0.52, 0.14), float3(0.66, 0.8, 0.32)), 0.3 + 0.5 * h);`,
  necrotic: `
  float n = fbm(p * 1.2 + float2(fbm(p + time * 0.15), fbm(p * 1.3 - time * 0.12)) * 2.0);
  float vein = pow(1.0 - abs(n * 2.0 - 1.0), 6.0);
  return float4(mix(float3(0.08, 0.03, 0.11), float3(0.36, 0.72, 0.42), vein * 0.8), 0.55 + 0.3 * vein);`,
  radiant: `
  float a = atan(c.y, c.x);
  float ray = noise(float2(a * 5.0 + time * 0.5, time * 0.2)) * noise(float2(a * 11.0 - time * 0.7, 3.0));
  float mote = pow(noise(p * 6.0 + float2(0.0, time * 0.7)), 9.0);
  float h = clamp(ray * 1.8 + mote * 2.5 + 0.2, 0.0, 1.0);
  return float4(ramp(h, float3(0.85, 0.62, 0.15), float3(1.0, 0.85, 0.42), float3(1.0, 0.98, 0.84)), 0.2 + 0.55 * h);`,
  force: `
  float ring = pow(0.5 + 0.5 * sin(length(c) * 5.0 - time * 2.2), 6.0);
  float n = fbm(p * 2.0 + float2(time * 0.2, -time * 0.15));
  float h = clamp(ring * 0.7 + (n - 0.3), 0.0, 1.0);
  return float4(ramp(h, float3(0.3, 0.14, 0.6), float3(0.62, 0.4, 0.95), float3(0.9, 0.82, 1.0)), 0.3 + 0.5 * h);`,
  psychic: `
  float a = atan(c.y, c.x);
  float r = length(c);
  float swirl = 0.5 + 0.5 * sin(a * 3.0 + r * 2.6 - time * 1.4 + fbm(p + time * 0.2) * 3.0);
  return float4(mix(float3(0.45, 0.12, 0.55), float3(1.0, 0.55, 0.82), swirl * swirl), 0.25 + 0.45 * swirl);`,
  mist: `
  float n = fbm(p * 0.9 + float2(time * 0.2, time * 0.05) + fbm(p * 1.4 - time * 0.12) * 1.5);
  float h = clamp((n - 0.2) * 1.9, 0.0, 1.0);
  return float4(mix(float3(0.62, 0.66, 0.7), float3(0.94, 0.95, 0.97), h), 0.4 + 0.5 * h);`,
  darkness: `
  float n = fbm(p * 1.1 + float2(fbm(p + time * 0.1), fbm(p - time * 0.13)) * 2.0);
  float h = clamp((n - 0.3) * 2.2, 0.0, 1.0);
  return float4(mix(float3(0.01, 0.01, 0.03), float3(0.17, 0.11, 0.26), h), 1.25 - 0.25 * h);`,
  nature: `
  float2 q = p * 2.2 + float2(sin(time * 0.8 + p.y * 2.0), cos(time * 0.6 + p.x * 2.0)) * 0.12;
  float leaf = smoothstep(0.45, 0.7, fbm(q));
  return float4(ramp(leaf, float3(0.07, 0.2, 0.05), float3(0.22, 0.45, 0.12), float3(0.55, 0.75, 0.25)), 0.25 + 0.55 * leaf);`,
  web: `
  float2 q = p * 1.6 + float2(noise(p * 1.3), noise(p * 1.3 + 4.0)) * 0.7;
  q += float2(sin(time * 0.7 + p.y), cos(time * 0.55 + p.x)) * 0.04;
  float2 grid = abs(fract(float2(q.x + q.y, q.x - q.y)) - 0.5);
  float2 cross_grid = abs(fract(q * 0.7) - 0.5);
  float strand = max(smoothstep(0.44, 0.5, max(grid.x, grid.y)), smoothstep(0.45, 0.5, max(cross_grid.x, cross_grid.y)));
  return float4(float3(0.93, 0.93, 0.9), 0.12 + 0.75 * strand);`,
};

export const ANIMATED = Object.keys(PAINT);

/** The full program for a look, or null for a look that stays still. */
export function shaderFor(look) {
  if (!Object.hasOwn(PAINT, look)) return null;
  return `${HEAD}\nfloat4 paint(float2 p, float2 c, float time) {${PAINT[look]}\n}\n${FOOT}`;
}

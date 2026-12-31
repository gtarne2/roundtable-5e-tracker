"use strict";

// Each water disturbance has a travelling crest and two smaller troughs.
// In the oblique view a circle on the pond projects to a shallow ellipse.
function wakeHeight(x, y, scale, tick, ripples) {
  let level = 0;
  for (const r of ripples) {
    const age = (tick - r.start) / 2.1;
    if (age < 0 || age > 1) continue;
    const distance = Math.hypot(x - r.x, (y - r.y) / .17) / scale;
    const d = distance - 216 * Math.sqrt(age);
    level += Math.exp(-Math.abs(d) * .025) * Math.sin(.128 * d) * (1 - age) * r.strength;
  }
  return level;
}

// The surface is sampled in illustration coordinates, independently of window
// cropping. The undisturbed far bank is the seam with the painted landscape.
function flowingWater(view, image) {
  const canvas = view.document.createElement("canvas");
  canvas.id = "currents";
  view.document.getElementById("water").before(canvas);
  canvas.hidden = true;
  const gl = canvas.getContext("webgl2", {alpha: false, depth: false, antialias: false});
  if (!gl) return null;
  const vertex = `#version 300 es
    out vec2 uv;
    void main() {
      vec2 p = vec2(gl_VertexID == 1 ? 2. : 0., gl_VertexID == 2 ? 2. : 0.);
      uv = vec2(p.x, 1. - p.y);
      gl_Position = vec4(p * 2. - 1., 0., 1.);
    }`;
  const fragment = `#version 300 es
    precision highp float;
    uniform sampler2D scene;
    uniform vec4 crop;
    uniform float t;
    uniform float scale;
    uniform vec4 impacts[6];
    uniform int count;
    in vec2 uv;
    out vec4 color;
    void main() {
      vec2 p = crop.xy + uv * crop.zw;
      float z = max(0., p.y - 588.);
      float edge = smoothstep(1., 20., z);
      float depth = min(z / 230., 1.);
      float v = z * (.75 - .00092 * z);
      float a = sin(.023 * p.x + v * .72 - t * 2.45);
      float b = sin(.017 * p.x - v * .54 - t * 1.62 + a * .43);
      float c = sin(.043 * p.x + v * 2.01 + t * 2.5 + a * .86);
      float d = sin(.011 * p.x - v * 1.45 + t * 1.92 + .9 * b);
      vec2 movement = vec2(1.82 * a + 1.3 * b + .68 * c, .45 * b + .35 * d + .18 * c);
      float gleam = max(0., a * .41 + b * .28 + c * .26 + d * .2 - .73);
      float light = gleam * gleam * 1.2;
      for (int i = 0; i < 6; i++) {
        if (i >= count) break;
        vec4 hit = impacts[i];
        vec2 delta = (p - hit.xy) * vec2(1., 1. / .17) / scale;
        float r = length(delta);
        float behind = r - 216. * sqrt(hit.z);
        float force = exp(-abs(behind) * .032) * (1. - hit.z) * hit.w;
        float phase = sin(.128 * behind);
        movement += force * delta / max(1., r) * phase * vec2(18., 9.);
        light += force * (.48 * max(0., phase) - .22 * max(0., -phase));
      }
      vec2 q = p + edge * (1. + depth * 1.4) * movement;
      // Sample open water beneath the three painted koi. Their moving
      // counterparts swim in the layer below the lantern reflections.
      float left = 1. - smoothstep(146., 178., q.x);
      float right = smoothstep(1512., 1552., q.x);
      float school = left * smoothstep(677., 691., q.y) * (1. - smoothstep(774., 799., q.y));
      float single = right * smoothstep(780., 804., q.y) * (1. - smoothstep(860., 878., q.y));
      vec2 bounds = vec2(1672., 941.);
      vec3 rgb = texture(scene, q / bounds).rgb;
      if (school > 0.) rgb = mix(rgb, texture(scene, vec2(q.x + 184., q.y + 71.) / bounds).rgb, school);
      if (single > 0.) rgb = mix(rgb, texture(scene, vec2(q.x - 221., q.y + 26.) / bounds).rgb, single);
      color = vec4(rgb + vec3(1., .92, .69) * (edge * light), 1.);
    }`;
  let uniforms;
  function init() {
    if (view.closed) return;
    const program = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, src);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    uniforms = {};
    for (const key of ["t", "crop", "scale", "count", "impacts"]) uniforms[key] = gl.getUniformLocation(program, key);
  }
  image.decode().then(init).catch(error => console.warn("Water surface unavailable", error));
  canvas.addEventListener("webglcontextlost", event => {
    event.preventDefault();
    uniforms = null;
    canvas.hidden = true;
  });
  canvas.addEventListener("webglcontextrestored", init);
  const waves = new Float32Array(24);
  return {
    resize(width, height) {
      canvas.width = width;
      canvas.height = height;
    },
    paint(t, x, y, zoom, w, h, scale, ripples) {
      canvas.hidden = reduceMotion.matches || !uniforms;
      if (canvas.hidden) return;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform1f(uniforms.t, t);
      gl.uniform1f(uniforms.scale, scale / zoom);
      gl.uniform4f(uniforms.crop, -x / zoom, -y / zoom, w / zoom, h / zoom);
      const n = Math.min(6, ripples.length);
      for (let i = 0; i < n; i++) {
        const r = ripples[ripples.length - i - 1];
        waves.set([(r.x - x) / zoom, (r.y - y) / zoom, clamp01((t - r.start) / 2.1), r.strength], i * 4);
      }
      gl.uniform1i(uniforms.count, n);
      gl.uniform4fv(uniforms.impacts, waves);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      return true;
    },
  };
}

// Use the same tinted paper and bronze bands as the visible lanterns. Each
// tint only needs to be prepared once, even in a long encounter.
function lanternLight(view, refresh) {
  const doc = view.document;
  const layer = doc.createElement("canvas");
  layer.id = "reflections";
  layer.setAttribute("aria-hidden", "true");
  doc.querySelector("main").prepend(layer);
  const ctx = layer.getContext("2d");
  const lantern = new view.Image();
  const textures = new Map();
  lantern.src = view.getComputedStyle(doc.documentElement).getPropertyValue("--lamp").trim().slice(5, -2);
  lantern.decode().then(refresh).catch(() => {});
  function texture(tint) {
    if (!lantern.naturalWidth) return;
    if (textures.has(tint)) return textures.get(tint);
    const canvas = doc.createElement("canvas");
    canvas.width = 108;
    canvas.height = 144;
    const paint = canvas.getContext("2d");
    paint.filter = "hue-rotate(" + tint + ") saturate(1.35) brightness(1.1) blur(1.6px)";
    paint.translate(0, 144);
    paint.scale(1, -1);
    paint.drawImage(lantern, 0, 0, 108, 144);
    textures.set(tint, canvas);
    return canvas;
  }
  function halo(x, y, radius, ratio, color, amount) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(1, ratio);
    const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, radius);
    glow.addColorStop(0, color);
    glow.addColorStop(.48, color + "88");
    glow.addColorStop(1, color + "00");
    ctx.fillStyle = glow;
    ctx.globalAlpha = amount;
    ctx.fillRect(-radius, -radius, radius * 2, radius * 2);
    ctx.restore();
  }
  function reflect(x, y, width, height, angle, lit, tint, color, phase) {
    const paper = texture(tint);
    const length = height * 1.04;
    const beam = ctx.createLinearGradient(x - width * .66, y, x + width * .66, y);
    beam.addColorStop(0, color + "00");
    beam.addColorStop(.34, color);
    beam.addColorStop(.71, color);
    beam.addColorStop(1, color + "00");
    halo(x, y, width * 1.27, .31, color, lit * .44);
    halo(x, y, width * .72, .17, "#0a130e", .93);
    for (let i = 0; i < 56; i++) {
      const z = i / 56;
      const crest = Math.sin(.69 * i + phase) + .67 * Math.sin(i * 2.19 - phase * 1.62);
      const slope = Math.sin(i * 1.19 + .36 * phase + .43 * crest);
      const span = width * (1 + .13 * slope + .17 * z * crest);
      const cy = y + length * z;
      const cx = x + angle * length * z + width * (.033 + .125 * z) * crest;
      const dy = Math.max(1, length / 56);
      const fade = (1 - z) ** 1.48 * (.8 + .2 * slope) * lit;
      if (paper) {
        const source = Math.max(0, z + (.02 + .05 * z) * slope);
        ctx.globalAlpha = .86 * fade;
        ctx.drawImage(paper, 0, source * 144, 108, 3, cx - span / 2, cy, span, dy + .25);
      }
      ctx.fillStyle = beam;
      ctx.globalAlpha = (.28 + .16 * crest) * fade;
      ctx.fillRect(x - width * .66, cy, width * 1.32, dy);
      if (crest > .35) {
        ctx.fillStyle = "#fff5d6";
        ctx.globalAlpha = fade * .37 * crest;
        ctx.beginPath();
        ctx.ellipse(cx - .31 * span * slope, cy, .16 * span, dy * .41, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // Small, broken wavelets spread out from where the hull meets the water.
    ctx.lineCap = "round";
    for (let i = 0; i < 3; i++) {
      const age = (phase * .16 + i / 3) % 1;
      const radius = (.44 + .55 * age) * width;
      for (let j = 0; j < 8; j++) {
        const start = j * Math.PI / 4 + .22 * Math.cos(j + phase);
        ctx.globalAlpha = lit * (1 - age) ** 1.3 * (.67 + .28 * Math.cos(j + 2 * phase));
        ctx.strokeStyle = j % 3 === 1 ? "#fff7cf" : color;
        ctx.lineWidth = Math.max(.85, height * .017 * (1 - age));
        ctx.beginPath();
        ctx.ellipse(x, y - .017 * height, radius, radius * .165, 0, start, start + .48 + .17 * Math.cos(phase + j));
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
  }

  function paint(tick, scale, ripples) {
    ctx.save();
    ctx.resetTransform();
    ctx.clearRect(0, 0, layer.width, layer.height);
    ctx.restore();
    if (!scale) return;
    // Read the stable hit areas together before moving any of the models.
    const boats = Array.from(doc.querySelectorAll(".float"), node => {
      const raft = node.querySelector(".raft");
      const rect = node.getBoundingClientRect();
      return {node, raft, x: rect.left + rect.width / 2, y: rect.bottom, w: raft.offsetWidth, h: raft.offsetHeight};
    });
    const calm = reduceMotion.matches;
    for (const {node, raft, x, y, w, h} of boats) {
      const seed = Number(node.dataset.id) * 2.39996;
      const t = calm ? 0 : tick;
      const local = t * 1.71 + seed;
      const swell = x / scale * .013 + y / scale * .009 - t * 2.04;
      const cross = .023 * x / scale + 1.55 * t;
      const lift = (Math.sin(swell) * 5.1 + Math.sin(cross) * 2.8 + Math.sin(local) * 2.5) * scale;
      const impact = calm ? 0 : wakeHeight(x, y, scale, t, ripples);
      const span = w * .25;
      const slope = calm ? 0 : wakeHeight(x + span, y, scale, t, ripples) -
        wakeHeight(x - span, y, scale, t, ripples);
      const fore = calm ? 0 : wakeHeight(x, y + span*.17, scale, t, ripples) -
        wakeHeight(x, y - span*.17, scale, t, ripples);
      const dx = calm ? 0 : scale * (3.3 * Math.sin(local * .67) - 2.2 * Math.cos(swell) + 2.6 * slope);
      const dy = calm ? 0 : Math.min(h * .085, lift + scale * 8 * impact);
      const roll = calm ? 0 : .032 * Math.cos(swell) + .024 * Math.cos(cross) + .044 * slope;
      const pitch = -8 + 2.4 * Math.cos(swell) + 1.6 * Math.sin(local) - 2 * fore;
      const yaw = 12 * Math.sin(seed + .75) + 5 * Math.sin(t * .69 + seed);
      const color = node.style.getPropertyValue("--glow");
      const tint = node.style.getPropertyValue("--tint");
      const lit = node.classList.contains("down") ? .18 : .95 + .05 * Math.sin(local * 3.4);
      raft.style.transform = "translate(" + dx + "px," + dy + "px) rotate(" + roll + "rad)";
      raft.querySelector(".case").style.transform = "perspective(" + (h * 9) + "px) rotateX(" + pitch + "deg) rotateY(" + yaw + "deg)";
      reflect(x + dx, y + dy, w, h, roll, lit, tint, color, t * 2.25 + seed);
    }
  }
  return {
    resize(width, height, ratio, shore) {
      layer.width = width;
      layer.height = height;
      ctx.setTransform(ratio, 0, 0, ratio, 0, -shore * ratio);
    },
    paint,
  };
}

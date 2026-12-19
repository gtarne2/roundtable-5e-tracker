"use strict";

// Camera-space coordinates in the original illustration. Positive Z faces the
// viewer. The collar, ears and tails have their own pivots and depths.
const guardianBounds = {left: 720, width: 952, height: 576};
const clamp01 = value => Math.max(0, Math.min(1, value));
function easeBetween(a, b, value) {
  const u = clamp01((value - a) / (b - a));
  return u * u * (3 - 2 * u);
}

function sleepingPose(t, lastTouch) {
  // A shorter inhale, a long release and a slight pause. The head settles
  // after the rib cage, and the bell after the head.
  const breath = time => {
    const phase = time * 1.47 + .22 * Math.sin(time * .66) + .2 * Math.sin(time * .31);
    return (.5 - .5 * Math.cos(phase - .27 * Math.cos(phase))) ** 1.35;
  };
  const since = t - lastTouch;
  const stir = time => {
    const age = time - lastTouch;
    const nuzzle = .62 * easeBetween(0, 1.25, time % 18 - 5.2) * easeBetween(9.8, 6.8, time % 18);
    return nuzzle + easeBetween(0, .56, age) * easeBetween(3.4, 1.05, age);
  };
  function twitch(age) {
    if (age < 0 || age > 1.25) return 0;
    return Math.sin(14 * age) * Math.exp(-4.4 * age) * 1.55;
  }
  const cycle = t % 19.8;
  const left = twitch(cycle - 2.07) + .55 * twitch(cycle - 2.54) + twitch(cycle - 12.2) + twitch(since);
  const right = twitch(cycle - 1.76) + .87 * twitch(cycle - 7.28) + twitch(cycle - 16.5) + twitch(since - .14);
  const roll = stir(t);
  const chest = breath(t);
  const curl = Math.sin(.86 * t) + .37 * Math.sin(1.63 * t + .2);
  const tip = Math.sin(.86 * t - .53) + .27 * Math.sin(1.63 * t - .6);
  return {
    chest, roll, left, right, curl, tip,
    head: breath(t - .19), ruff: breath(t - .33),
    bell: .033 * Math.sin(t * 2.93) + .1 * (stir(t - .28) - roll) + .085 * twitch(since - .42),
    fan: Math.sin(.78 * t - 2.1) + .33 * Math.sin(t * 1.67),
    sigh: stir(t - .54),
    whiskers: twitch(cycle - 4.07) + twitch(cycle - 9.4) + twitch(since - .84),
  };
}

// Each mask binds part of the illustrated coat to a joint. Feathering gives
// shared vertices a smooth transition between the bones under the fur.
function guardianMesh() {
  const {left, width, height} = guardianBounds;
  const step = 4;
  const cols = width / step + 1;
  const rows = height / step + 1;
  const mask = document.createElement("canvas");
  mask.width = width;
  mask.height = height;
  const ctx = mask.getContext("2d", {willReadFrequently: true});
  ctx.translate(-left, 0);
  function weights(path, feather, margin = 0) {
    ctx.clearRect(left, 0, width, height);
    ctx.filter = "blur(" + feather + "px)";
    ctx.lineJoin = "round";
    ctx.lineWidth = Math.max(1, margin * 2);
    const contour = new Path2D(path);
    ctx.fill(contour);
    if (margin) ctx.stroke(contour);
    const pixels = ctx.getImageData(0, 0, width, height).data;
    const values = new Float32Array(cols * rows);
    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < cols; c++) {
        values[r * cols + c] = pixels[(r * width * step + Math.min(c * step, width - 1)) * 4 + 3] / 255;
      }
    }
    return values;
  }
  const chest = weights("M862 417 Q894 268 1024 241 Q1185 206 1310 238 Q1396 254 1442 312 Q1387 360 1329 428 L1181 468 L1036 461Z", 19, 16);
  const head = weights("M847 412 L881 341 Q978 294 1087 321 Q1131 365 1127 436 L1079 473 L1057 490 L1043 535 L1010 535 L972 509 Q940 486 858 479Z", 9, 5);
  const near = weights("M981 344 Q1005 282 1066 228 Q1088 281 1084 360 L1071 381 L1000 377Z", 19, 18);
  const far = weights("M846 422 Q809 381 783 310 L904 341 L940 388 L914 428Z", 18, 16);
  const cord = weights("M1076 303 Q1141 305 1163 389 L1189 387 L1205 476 L1287 544 L1155 548 L1125 491 L1113 394Z", 6, 4);
  const upperTail = weights("M1362 122 Q1382 6 1574 19 Q1658 18 1693 90 L1690 146 L1573 216 L1497 172 L1500 108Z", 18, 11);
  const middleTail = weights("M1214 224 Q1306 78 1497 145 L1591 222 L1461 310 Q1366 250 1214 224Z", 13, 4);
  const lowerTail = weights("M1208 473 Q1310 436 1360 391 L1490 326 L1668 353 L1550 435 Q1315 537 1254 512Z", 13);
  const points = [];
  const triangles = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      const x = left + c * step;
      const y = r * step;
      const ellipsoid = (cx, cy, rx, ry) => Math.sqrt(Math.max(0, 1 - ((x - cx) / rx) ** 2 - ((y - cy) / ry) ** 2));
      const skull = ellipsoid(988, 407, 154, 122);
      const nose = ellipsoid(1024, 500, 43, 54);
      const ribs = ellipsoid(1187, 361, 295, 177);
      const ear = Math.max(far[i], near[i]);
      const undercoat = chest[i] * (1 - head[i]) * (1 - ear) * (1 - cord[i]);
      const z = Math.max(undercoat * (42 + 112 * ribs), head[i] * (122 + 104 * skull + 110 * nose),
        ear * (155 + 34 * ellipsoid(1049, 324, 44, 103)), cord[i] * (160 + 27 * ellipsoid(1171, 452, 38, 35)),
        75 * upperTail[i], 99 * middleTail[i], 184 * lowerTail[i]);
      // Lock the belly and forepaws to the bank. Only the tips of the tassels rest on it.
      const pin = easeBetween(560, 509, y) * easeBetween(0, 28, y) * easeBetween(left, left + 50, x);
      points.push({
        x, y, z, pin, ribs, nose, edge: easeBetween(1672, 1620, x),
        chest: undercoat * (1 - middleTail[i]) * (1 - lowerTail[i]),
        face: Math.max(head[i], ear), near: near[i], far: far[i], cord: cord[i],
        upper: upperTail[i] * (1 - middleTail[i]), middle: middleTail[i], lower: lowerTail[i],
      });
      if (c && r) triangles.push(i - cols - 1, i - cols, i, i - cols - 1, i, i - 1);
    }
  }
  return {points, indices: new Uint16Array(triangles)};
}

// Rotate an articulated joint in depth, then around its hinge in the picture plane.
function joint(yaw, angle) {
  return {cy: Math.cos(yaw), sy: Math.sin(yaw), ca: Math.cos(angle), sa: Math.sin(angle)};
}

function articulate(points, vertices, pose) {
  const {head, chest, roll, left, right, ruff, bell, curl, fan, tip, sigh, whiskers} = pose;
  const neck = joint(-.022 * head - .105 * roll, -.014 * head - .046 * roll);
  const farEar = joint(.26 * left, -.19 * left - .042 * roll);
  const nearEar = joint(-.28 * right, .205 * right + .075 * roll);
  const plume = joint(.105 * curl, .077 * curl + .05 * sigh);
  const tuft = joint(.09 * tip, .132 * tip + .095 * sigh);
  const pendant = joint(.08 * ruff, bell);
  let dx, dy, dz;
  function turn(bone, weight, x, y, z) {
    const side = x * bone.cy + z * bone.sy;
    dx += weight * (side * bone.ca - y * bone.sa - x);
    dy += weight * (side * bone.sa + y * bone.ca - y);
    dz += weight * (z * bone.cy - x * bone.sy - z);
  }

  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const {x, y, z} = p;
    const rise = chest * p.chest;
    dx = rise * (x - 1175) * .041;
    dy = -rise * (9 + 10 * p.ribs) * easeBetween(470, 285, y);
    dz = rise * (14 + 17 * p.ribs);
    let light = rise * .037;
    if (p.face) {
      turn(neck, p.face, x - 1044, y - 433, (z - 162) * p.face);
      dx -= p.face * (head * 2 + roll * 4);
      dy -= p.face * (head * 4.5 + roll * 10);
      dy += p.nose * whiskers * 3.4;
      light += p.face * (head * .018 + roll * .039);
    }
    if (p.near) turn(nearEar, p.near, x - 1042, y - 350, 8 * p.near);
    if (p.far) turn(farEar, p.far, x - 869, y - 393, 5 * p.far);
    light += .14 * (p.far * left - p.near * right);
    if (p.cord) {
      turn(pendant, p.cord * easeBetween(378, 441, y), x - 1156, y - 413, z - 160);
      dx -= p.cord * (2 * head + 4 * roll);
      dy -= p.cord * (8 * ruff + 9 * roll);
      light += p.cord * bell * 1.4;
    }
    if (p.upper) {
      turn(plume, p.upper, x - 1597, y - 175, z - 60);
      turn(tuft, p.upper * easeBetween(1540, 1376, x), x - 1510, y - 73, z - 80);
      light -= p.upper * tip * .036;
    }
    dy += p.middle * (10 * fan - 5 * chest) * easeBetween(1540, 1260, x);
    dx += p.middle * (6 * fan - 5 * sigh);
    dy -= p.lower * (4 * curl + 4 * ruff);
    dx += p.lower * (7 * tip - 6 * sigh);
    const offset = i * 6;
    const perspective = 1550 / (1550 - dz);
    vertices[offset] = x + p.pin * p.edge * (dx * perspective + (x - 1120) * (perspective - 1));
    vertices[offset + 1] = y + p.pin * (dy * perspective + (y - 394) * (perspective - 1));
    vertices[offset + 2] = z + dz * p.pin;
    vertices[offset + 3] = x;
    vertices[offset + 4] = y;
    vertices[offset + 5] = 1 + light * p.pin;
  }
}

function guardianRenderer(canvas, image) {
  const gl = canvas.getContext("webgl2", {alpha: false, antialias: false, depth: true});
  const {points, indices} = guardianMesh();
  const vertices = new Float32Array(points.length * 6);
  if (!gl) return softwareGuardian(canvas, image, indices, points, vertices);
  const program = gl.createProgram();
  function shader(type, code) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, "#version 300 es\n" + code);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  shader(gl.VERTEX_SHADER, `
    layout(location=0) in vec3 position;
    layout(location=1) in vec3 material;
    out vec3 paint;
    out vec2 rest;
    void main() {
      vec2 screen = (position.xy - vec2(720., 0.)) / vec2(952., 576.);
      gl_Position = vec4(screen.x * 2. - 1., 1. - screen.y * 2., -position.z / 420., 1.);
      paint = vec3(material.xy / vec2(1672., 941.), material.z);
      rest = position.xy / vec2(1672., 941.);
    }
  `);
  shader(gl.FRAGMENT_SHADER, `
    precision highp float;
    uniform sampler2D coat;
    in vec3 paint;
    in vec2 rest;
    out vec4 outColor;
    void main() {
      vec3 fur = texture(coat, paint.xy).rgb * paint.z;
      if (rest.y < .43) {
        // Keep the forest still behind the white and amber edges of the coat.
        vec3 forest = texture(coat, rest).rgb;
        float r = max(textureLod(coat, paint.xy, 4.).r, textureLod(coat, rest, 4.).r);
        float matte = smoothstep(.20, .43, r);
        fur = mix(forest, fur, max(matte, smoothstep(.345, .43, rest.y)));
      }
      outColor = vec4(fur, 1.);
    }
  `);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  gl.enable(gl.DEPTH_TEST);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  for (let k = 0; k < 2; k++) {
    gl.enableVertexAttribArray(k);
    gl.vertexAttribPointer(k, 3, gl.FLOAT, false, 24, k * 12);
  }
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
  gl.generateMipmap(gl.TEXTURE_2D);
  return pose => {
    articulate(points, vertices, pose);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.DYNAMIC_DRAW);
    gl.drawElements(gl.TRIANGLES, indices.length, gl.UNSIGNED_SHORT, 0);
  };
}

// Browsers with hardware acceleration disabled can draw the same pose in
// software. Interpolate the texture between adjacent rows of the rib/face mesh.
function softwareGuardian(canvas, image, indices, points, vertices) {
  const {width, height, left} = guardianBounds;
  const ctx = canvas.getContext("2d", {alpha: false});
  ctx.drawImage(image, -left, 0);
  const source = ctx.getImageData(0, 0, width, height).data;
  const output = ctx.createImageData(width, height);
  const pixels = output.data;
  const zBuffer = new Float32Array(width * height);
  return pose => {
    articulate(points, vertices, pose);
    zBuffer.fill(-Infinity);
    pixels.set(source);
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i] * 6;
      const b = indices[i + 1] * 6;
      const c = indices[i + 2] * 6;
      const x = vertices[a] - left;
      const y = vertices[a + 1];
      const bx = vertices[b] - left - x;
      const by = vertices[b + 1] - y;
      const cx = vertices[c] - left - x;
      const cy = vertices[c + 1] - y;
      const det = bx * cy - by * cx;
      if (det <= 0) continue;
      const top = Math.max(0, Math.floor(y + Math.min(0, by, cy)));
      const bottom = Math.min(height, Math.ceil(y + Math.max(0, by, cy)));
      const start = Math.max(0, Math.floor(x + Math.min(0, bx, cx)));
      const stop = Math.min(width, Math.ceil(x + Math.max(0, bx, cx)));
      for (let py = top; py < bottom; py++) {
        for (let px = start; px < stop; px++) {
          const dx = px + .5 - x;
          const dy = py + .5 - y;
          const u = (dx * cy - dy * cx) / det;
          const v = (dy * bx - dx * by) / det;
          const w = 1 - u - v;
          if (u < 0 || v < 0 || w < -1e-5) continue;
          const index = py * width + px;
          const z = vertices[a + 2] * w + vertices[b + 2] * u + vertices[c + 2] * v;
          if (z < zBuffer[index]) continue;
          zBuffer[index] = z;
          const sx = Math.min(width - 1, Math.floor(vertices[a + 3] * w + vertices[b + 3] * u + vertices[c + 3] * v - left));
          const sy = Math.min(height - 1, Math.floor(vertices[a + 4] * w + vertices[b + 4] * u + vertices[c + 4] * v));
          const light = vertices[a + 5] * w + vertices[b + 5] * u + vertices[c + 5] * v;
          for (let channel = 0; channel < 3; channel++) {
            pixels[index * 4 + channel] = source[(sy * width + sx) * 4 + channel] * light;
          }
        }
      }
    }
    ctx.putImageData(output, 0, 0);
  };
}

function guardian(view, image) {
  const canvas = view.document.createElement("canvas");
  const {left, width, height} = guardianBounds;
  canvas.width = width;
  canvas.height = height;
  canvas.id = "guardian";
  image.after(canvas);
  canvas.hidden = true;
  let draw;
  let lastTouch = -30;

  function initialize() {
    if (view.closed) return;
    draw = guardianRenderer(canvas, image);
  }
  image.decode().then(initialize).catch(error => console.warn("Guardian texture unavailable", error));
  canvas.addEventListener("webglcontextlost", event => {
    event.preventDefault();
    draw = null;
    canvas.hidden = true;
  });
  canvas.addEventListener("webglcontextrestored", initialize);
  return {
    place(x, y, scale) {
      Object.assign(canvas.style, {
        left: x + left * scale + "px", top: y + "px",
        width: width * scale + "px", height: height * scale + "px",
      });
    },
    stir(t) {
      if (t - lastTouch < 1.5) return;
      lastTouch = t;
      if (view === window) chime("touch", 320);
    },
    paint(t) {
      canvas.hidden = reduceMotion.matches || !draw;
      if (canvas.hidden) return;
      const pose = sleepingPose(t, lastTouch);
      draw(pose);
      return {pose, since: t - lastTouch};
    },
  };
}

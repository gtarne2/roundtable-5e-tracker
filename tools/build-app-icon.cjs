#!/usr/bin/env node
// Builds launcher/icon/roundtable.ico, the Windows app icon (R136): a round table seen from
// above with a d20 on it, and the same picture for a phone's home screen (R159). Needs Playwright, so the result is committed and builds only read it.
//
//   node tools/build-app-icon.cjs [preview-folder]
//
// Two drawings share one design. Below 40 px the seats and the die's outer facets would blur
// into noise, so the small drawing drops them and gives the die the room.
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");

const output = path.join(__dirname, "..", "launcher", "icon", "roundtable.ico");
// 100% to 250% display scaling for the tray (16 up) and the taskbar (24 and 32 up), then Explorer.
const sizes = [16, 20, 24, 28, 32, 40, 48, 64, 96, 128, 256];
// iPhones and iPads scale 180 px down; Android asks for 192 px.
const phoneSizes = [180, 192];
const INK = "#1d160b", TABLE = "#3a2616", GOLD = "#e3b457", GROUND = "#2b2118";

function die(radius) {
  const at = (angle, r) => [128 + r * Math.sin(angle * Math.PI / 180), 128 - r * Math.cos(angle * Math.PI / 180)];
  const hex = [0, 60, 120, 180, 240, 300].map(a => at(a, radius));
  const face = [0, 120, 240].map(a => at(a, radius * .6));
  const shape = (points, fill) => `<polygon points="${points.map(p => p.map(n => n.toFixed(1)).join()).join(" ")}" fill="${fill}"/>`;
  return { hex, face, shape };
}

function small() {
  const { hex, face, shape } = die(92);
  return `<circle cx="128" cy="128" r="126" fill="${GOLD}"/><circle cx="128" cy="128" r="108" fill="${INK}"/>`
    + shape(hex, "#b9832f") + shape(hex.slice(2, 5).concat([face[2], face[1]]), "#8a5c20") + shape(face, "#ffe6a3");
}

function large() {
  const { hex, face, shape } = die(70);
  const [top, right, left] = face;
  // Six curved chair backs, clear of the table so the outline does not read as a gear.
  const arc = (a, stroke, width) => {
    const [fromX, fromY] = [128 + 116 * Math.sin((a - 19) * Math.PI / 180), 128 - 116 * Math.cos((a - 19) * Math.PI / 180)];
    const [x, y] = [128 + 116 * Math.sin((a + 19) * Math.PI / 180), 128 - 116 * Math.cos((a + 19) * Math.PI / 180)];
    return `<path d="M${fromX.toFixed(1)} ${fromY.toFixed(1)}A116 116 0 0 1 ${x.toFixed(1)} ${y.toFixed(1)}" fill="none" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round"/>`;
  };
  const seats = [0, 60, 120, 180, 240, 300].map(a => arc(a, INK, 22) + arc(a, "#c08a35", 14)).join("");
  const facets = [
    [[hex[0], hex[1], top], "#d9a547"], [[hex[0], top, hex[5]], "#eec067"],
    [[hex[1], right, top], "#c08a35"], [[hex[5], top, left], "#d9a547"],
    [[hex[1], hex[2], right], "#a06f29"], [[hex[5], left, hex[4]], "#b9832f"],
    [[hex[2], hex[3], right], "#7d531d"], [[hex[4], left, hex[3]], "#946425"],
    [[right, hex[3], left], "#a87331"], [face, "#ffe093"],
  ].map(([points, fill]) => shape(points, fill).replace("/>", ` stroke="${INK}" stroke-width="3" stroke-linejoin="round"/>`)).join("");
  return `${seats}<circle cx="128" cy="128" r="100" fill="${INK}"/><circle cx="128" cy="128" r="96" fill="${GOLD}"/>`
    + `<circle cx="128" cy="128" r="85" fill="${INK}"/><circle cx="128" cy="128" r="81" fill="${TABLE}"/>${facets}`;
}

// A 32-bit bitmap entry: header, bottom-up BGRA rows, then the 1-bit mask older readers need.
function bitmap(size, rgba) {
  const maskRow = Math.ceil(size / 32) * 4;
  const data = Buffer.alloc(40 + size * size * 4 + maskRow * size);
  data.writeUInt32LE(40, 0);
  data.writeInt32LE(size, 4);
  data.writeInt32LE(size * 2, 8);
  data.writeUInt16LE(1, 12);
  data.writeUInt16LE(32, 14);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const from = ((size - 1 - y) * size + x) * 4, to = 40 + (y * size + x) * 4;
    data[to] = rgba[from + 2]; data[to + 1] = rgba[from + 1]; data[to + 2] = rgba[from]; data[to + 3] = rgba[from + 3];
    if (!rgba[from + 3]) data[40 + size * size * 4 + y * maskRow + (x >> 3)] |= 0x80 >> (x & 7);
  }
  return data;
}

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const images = [];
  const draw = (size, viewBox, art) => page.evaluate(async ({ svg, size }) => {
    const image = new Image();
    image.src = "data:image/svg+xml," + encodeURIComponent(svg);
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0);
    return { png: canvas.toDataURL().split(",")[1], rgba: Array.from(context.getImageData(0, 0, size, size).data) };
  }, { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="${viewBox}">${art}</svg>`, size });
  for (const size of sizes) {
    const drawn = await draw(size, "0 0 256 256", size < 40 ? small() : large());
    const png = Buffer.from(drawn.png, "base64");
    // Windows expects PNG only in the 256 px entry; .NET Framework cannot read it in smaller ones.
    images.push(size === 256 ? png : bitmap(size, drawn.rgba));
    if (process.argv[2]) fs.writeFileSync(path.join(process.argv[2], `icon-${size}.png`), png);
  }
  // Phones cut the corners themselves and show transparency as black, so this one is a full
  // square with room around the table for the cut.
  for (const size of phoneSizes) {
    const drawn = await draw(size, "-22 -22 300 300", `<rect x="-22" y="-22" width="300" height="300" fill="${GROUND}"/>${large()}`);
    fs.writeFileSync(path.join(__dirname, "..", "src", "phone", `icon-${size}.png`), Buffer.from(drawn.png, "base64"));
  }
  await browser.close();
  const head = Buffer.alloc(6 + 16 * sizes.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(sizes.length, 4);
  let offset = head.length;
  images.forEach((image, i) => {
    const at = 6 + 16 * i;
    head[at] = head[at + 1] = sizes[i] % 256;
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(image.length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += image.length;
  });
  fs.writeFileSync(output, Buffer.concat([head, ...images]));
  console.log(`${path.relative(process.cwd(), output)}: ${sizes.join(", ")} px, ${offset} bytes`);
})().catch(error => { console.error(error); process.exit(1); });

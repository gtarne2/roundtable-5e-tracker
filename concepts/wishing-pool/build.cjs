"use strict";

// Produce a single file that Chrome can open directly on a disconnected PC.
const fs = require("node:fs");
const path = require("node:path");
const read = name => fs.readFileSync(path.join(__dirname, name), "utf8");
const data = (file, type) => "data:" + type + ";base64," + fs.readFileSync(path.join(__dirname, file)).toString("base64");
const pack = JSON.parse(read("../../content/monster-packs/srd-5.1-monsters.json"));
const credits = ["../../content/monster-packs/SRD-5.1-NOTICES.txt", "art/OFL.txt", "vendor/three-LICENSE.txt", "../../LICENSE"].map(read);
const payload = JSON.stringify({monsters: pack.monsters, credits}).replaceAll("<", "\\u003c");
const css = read("pool.css").replace(/url\("(art\/.+?)"\)/g, (_, file) => {
  const type = file.endsWith(".woff2") ? "font/woff2" : "image/webp";
  return 'url("' + data(file, type) + '")';
});
const html = read("index.html")
  .replace('<link rel="stylesheet" href="pool.css">', () => "<style>" + css + "</style>")
  .replace('src="art/pool.webp"', () => 'src="' + data("art/pool.webp", "image/webp") + '"')
  .replace("<!-- embedded data -->", () => '<script type="application/json" id="data">' + payload + "</script>")
  .replace(/<script src="([\w./]+\.js)"><\/script>/g, (_, file) => "<script>\n" + read(file) + "\n</script>");
const output = path.join(__dirname, "../../target/wishing-pool");
fs.mkdirSync(output, {recursive: true});
fs.writeFileSync(path.join(output, "index.html"), html);
console.log("Built " + path.join(output, "index.html"));

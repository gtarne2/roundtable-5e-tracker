"use strict";

// Built once by launcher/build.cmd. Nothing is fetched or installed at the table.
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

function wishingPool() {
  const base = "concepts/wishing-pool/";
  const source = file => read(base + file);
  const data = file => {
    const type = file.endsWith(".woff2") ? "font/woff2" : "image/webp";
    return "data:" + type + ";base64," + fs.readFileSync(path.join(root, base, file)).toString("base64");
  };
  const css = source("pool.css").replace(/url\("(art\/.+?)"\)/g, (_, file) => 'url("' + data(file) + '")');
  const notices = ["art/OFL.txt", "vendor/three-LICENSE.txt", "../../LICENSE"].map(source);
  // Share the stage, artwork and instruments with the study. Only the host owns combat.
  const layout = source("index.html").split("<!-- embedded data -->")[0]
    .replace(/^\s*<button data-action="(?:table|victory|credits|undo|fullscreen)".*$/gm, "")
    .replace('<link rel="stylesheet" href="pool.css">', () => "<style>" + css + read("src/scenes/wishing-pool.css") + "</style>")
    .replace('src="art/pool.webp"', () => 'src="' + data("art/pool.webp") + '"')
    .replace('<section id="scroll"', '<section hidden id="scroll"')
    .replace('data-action="abilities"', 'data-action="inspect-actor"').replace(">Abilities<", ">Inspect<");
  const scripts = [
    "ornaments", "procession", "vendor/three.min", "weather", "stage", "groom", "sculpt", "body", "ruff",
    "behavior", "kitsune", "garden", "valley", "offerings", "shoal", "channel", "river", "shrine",
    "guardian", "pond", "wildlife", "atmosphere"
  ].map(name => source(name + ".js"));
  scripts.push(read("src/scenes/wishing-pool.js"));
  return layout + '<script type="application/json" id="notices">' + JSON.stringify(notices).replaceAll("<", "\\u003c")
    + "</script>\n" + scripts.map(js => "<script>\n" + js + "\n</script>").join("\n") + "</body></html>";
}

function buildScenes() {
  const scenes = [{id:"wishing-pool", name:"Wishing Pool", html:Buffer.from(wishingPool()).toString("base64")}];
  return "<style>" + read("src/scenes/host.css") + "</style><script>\n"
    + read("src/scenes/folio.js") + "\n" + read("src/scenes/host.js").replace("/* built-in scenes */[]", () => JSON.stringify(scenes)) + "\n" + read("src/scenes/actions.js") + "\n" + read("src/scenes/player.js") + "\n</script>";
}

module.exports = buildScenes;
if (require.main === module) {
  const dir = path.join(root, "target/tmp");
  fs.mkdirSync(dir, {recursive:true});
  fs.writeFileSync(path.join(dir, "combat-scenes.html"), buildScenes());
}

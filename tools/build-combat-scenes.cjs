"use strict";

// Built once by launcher/build.cmd. Nothing is fetched or installed at the table.
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

function poolScene(id) {
  const base = "concepts/" + id + "/";
  const skywell = id === "skywell";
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
    .replace('<link rel="stylesheet" href="pool.css">', () => "<style>" + css + read("src/scenes/wishing-pool.css") + (skywell ? read("src/scenes/skywell.css") : "") + "</style>")
    .replace('src="art/pool.webp"', () => 'src="' + data("art/pool.webp") + '"')
    .replace('<body class="approach">', '<body class="approach skywell">')
    .replace('<section id="scroll"', '<section hidden id="scroll"')
    .replace('data-action="abilities"', 'data-action="inspect-actor"').replace(">Abilities<", ">Inspect<");
  const scripts = [
    "ornaments", "procession", "vendor/three.min", "weather", "stage", "groom", "sculpt", "body", "ruff",
    "behavior", "kitsune", "garden", ...(skywell ? ["alpine", "cliff"] : []),
    "valley", "offerings", ...(skywell ? ["courier"] : []), "shoal", "channel", "river", "shrine",
    "guardian", "pond", "wildlife", "atmosphere"
  ].map(name => source(name + ".js"));
  scripts.push(...sceneClientScripts(), ...(skywell ? [read("src/scenes/skywell.js")] : []), read("src/scenes/wishing-pool.js"));
  return layout + '<script type="application/json" id="notices">' + JSON.stringify(notices).replaceAll("<", "\\u003c")
    + "</script>\n" + scripts.map(js => "<script>\n" + js + "\n</script>").join("\n") + "</body></html>";
}

function potionArchway() {
  return require("../concepts/potion-archway/integrate.cjs")(sceneClientScripts(), read("src/scenes/potion-archway.js"));
}

// The version from before R131, for comparing the two. Delete with concepts/potion-archway/original.
function potionArchwayOriginal() {
  return require("../concepts/potion-archway/original/integrate.cjs")(sceneClientScripts(), read("concepts/potion-archway/original/scene.js"));
}

const sceneContract = () => read("src/scenes/contract.js");
const sceneClientScripts = () => [sceneContract(), read("src/scenes/controller.js"), read("src/combat/rule-words.js")];

function buildScenes(additionalScenes = []) {
  const scenes = [
    {id:"wishing-pool", name:"Wishing Pool", html:poolScene("wishing-pool")},
    {id:"potion-archway", name:"Potion Archway", html:potionArchway(), letters:true},
    {id:"potion-archway-original", name:"Potion Archway (original)", html:potionArchwayOriginal(), letters:true},
    {id:"skywell", name:"Skywell", html:poolScene("skywell"), letters:true},
    ...additionalScenes
  ].map(({id,name,html,letters}) => ({id,name,html:Buffer.from(html).toString("base64"), ...(letters ? {letters:true} : {})}));
  return "<style>" + read("src/scenes/host.css") + "</style><script>\n"
    + sceneContract() + "\n" + read("src/scenes/folio.js") + "\n" + read("src/scenes/letters.js") + "\n" + read("src/scenes/host.js").replace("/* built-in scenes */[]", () => JSON.stringify(scenes)) + "\n" + read("src/scenes/actions.js") + "\n" + read("src/scenes/player.js") + "\n</script>";
}

module.exports = buildScenes;
module.exports.sceneClientScripts = sceneClientScripts;
module.exports.potionArchway = potionArchway;
if (require.main === module) {
  const dir = path.join(root, "target/tmp");
  fs.mkdirSync(dir, {recursive:true});
  fs.writeFileSync(path.join(dir, "combat-scenes.html"), buildScenes());
  fs.writeFileSync(path.join(dir, "potion-archway.html"), potionArchway());
  fs.writeFileSync(path.join(dir, "potion-archway-original.html"), potionArchwayOriginal());
}

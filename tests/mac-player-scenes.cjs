"use strict";

// The Mac player launcher adds the combat scenes to a party sheet, and only to a party sheet.
//   node tests/mac-player-scenes.cjs "<app>/Contents/MacOS/aurora-party"
// Hosts a room on loopback, joins it as the app's background service does, and reads the sheet.
const assert = require("node:assert/strict");
const {spawn} = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const readline = require("node:readline");
const buildScenes = require("../tools/build-combat-scenes.cjs");

const binary = path.resolve(process.argv[2]);
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "mac-player-scenes-"));
const save = path.join(__dirname, "fixtures/combat-sheet.dnd5e");
const sources = [path.join(__dirname, "fixtures/combat-sheet.xml")];
const children = [];

// Each process gets its own app folder, so nothing reads or writes the user's own party data.
function start(name, args, job) {
  const home = path.join(scratch, name);
  fs.mkdirSync(home);
  const child = spawn(binary, args, {env:{...process.env, HOME:home, XDG_DATA_HOME:home, LOCALAPPDATA:home}, stdio:["pipe", "pipe", "pipe"]});
  children.push(child);
  child.stdin.write(JSON.stringify(job) + "\n");
  return new Promise((resolve, reject) => {
    let errors = "";
    child.stderr.on("data", text => errors += text);
    child.on("error", reject);
    child.on("exit", code => reject(new Error(name + " exited " + code + ": " + errors)));
    readline.createInterface({input:child.stdout}).once("line", line => resolve(JSON.parse(line)));
    setTimeout(() => reject(new Error(name + " was not ready in 30 s: " + errors)), 30000).unref();
  });
}

(async () => {
  try {
    const dm = await start("dm", ["serve"], {mode:"dm", profile:"dm", name:"DM", bind:"127.0.0.1"});
    const reply = await fetch(dm.url + "/invite", {method:"POST", headers:{origin:"null", "content-type":"application/json"}, body:"{}"});
    assert(reply.ok, "invite: " + reply.status);
    const {invite} = await reply.json();
    const job = plan => ({save, sources, profile:"sheet:test", plan});
    const [party, solo] = await Promise.all([
      start("party", ["player", "--service"], job({Join:{name:"Player", invite}})),
      start("solo", ["player", "--service"], job("Solo")),
    ]);
    const sheet = fs.readFileSync(party.sheet, "utf8"), alone = fs.readFileSync(solo.sheet, "utf8");
    assert(/<body data-party-url="http/.test(sheet), "the sheet joined the party");
    assert(sheet.includes(buildScenes() + "</head>"), "a party sheet has this build's scenes in its head");
    assert(!alone.includes('"id":"skywell"'), "a solo sheet has no scenes");
    console.log("Mac player scenes: ok");
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    await Promise.all(children.map(child => child.exitCode !== null ? null : new Promise(done => { child.once("exit", done); child.kill(); })));
    fs.rmSync(scratch, {recursive:true, force:true, maxRetries:5, retryDelay:200});
  }
})();

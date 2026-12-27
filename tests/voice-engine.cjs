// R240: the real recognizer on this computer. Fetches it the way the DM's first press does (about
// 600 MB, kept in VOICE_HOME for the next run), then plays a sentence to it at speaking speed.
//
//   node tests/voice-engine.cjs [sentence.wav]
//
// The recording is 16 kHz mono 16-bit and says "I attack Goblin 2. Does a seventeen hit? Yes, that
// hits. Eight slashing damage." On a Mac it can be left out: the Mac says it.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const {spawn, execFileSync} = require("node:child_process");
const {createInterface} = require("node:readline");
const {once} = require("node:events");
const {setTimeout: delay} = require("node:timers/promises");
const talk = require("../launcher/table-talk.js");

const root = path.resolve(__dirname, "..");
const bin = process.env.AURORA_PARTY || path.join(process.env.CARGO_TARGET_DIR || path.join(root, "target"), "debug", "aurora-party");
const home = process.env.VOICE_HOME || path.join(os.tmpdir(), "roundtable-voice-home");
fs.mkdirSync(home, {recursive: true});
let service;

function recording() {
  let file = process.argv[2];
  if (!file) {
    assert.equal(process.platform, "darwin", "Pass a recording: only a Mac can say the sentence itself");
    file = path.join(home, "sentence.wav");
    execFileSync("say", ["-o", file, "--data-format=LEI16@16000", "I attack Goblin 2. Does a seventeen hit? Yes, that hits. Eight slashing damage."]);
  }
  const wav = fs.readFileSync(file);
  return wav.subarray(wav.indexOf("data") + 8);
}

async function main() {
  const speech = recording();
  service = spawn(bin, ["serve"], {env: {...process.env, HOME: home, XDG_DATA_HOME: home, LOCALAPPDATA: home}, stdio: ["pipe", "pipe", "inherit"]});
  service.stdin.write(JSON.stringify({mode: "dm", profile: "voice-" + process.pid, name: "DM", bind: "127.0.0.1"}) + "\n");
  const [ready] = await once(createInterface({input: service.stdout}), "line");
  const url = JSON.parse(ready).url;
  const call = async (action, body = "null") => {
    const response = await fetch(url + "/voice/" + action, {method: "POST", headers: {origin: "null"}, body});
    const answer = await response.json();
    assert.ok(response.ok, action + ": " + answer.error);
    return answer;
  };
  const settle = async (...steps) => {
    for (;;) {
      const state = await call("status");
      if (!steps.includes(state.step)) return state;
      await delay(250);
    }
  };
  assert.equal((await fetch(url + "/voice/status", {method: "POST"})).status, 403, "only the dashboard may ask");

  let began = Date.now();
  await call("fetch");
  let state = await settle("fetching", "unpacking");
  assert.equal(state.step, "off", state.error);
  console.log("fetched in " + ((Date.now() - began) / 1000).toFixed(0) + " s");
  // The same sentence stands in for a voice sample, so the filter runs too.
  const sample = Buffer.concat([speech, speech]).subarray(0, 8 * 32000);
  for (const who of ["@DM", "Lark"]) await call("learn?who=" + encodeURIComponent(who), sample);
  for (const keep of ["", "@DM/Lark"]) {
    began = Date.now();
    await call("open", JSON.stringify(["Goblin 1", "Goblin 2", "Lark"]));
    state = await settle("starting");
    assert.equal(state.step, "listening", state.error);
    const loaded = (Date.now() - began) / 1000, audio = Buffer.concat([Buffer.alloc(32000), speech, Buffer.alloc(40 * 32000)]);
    // The silence is long enough for a computer that needs many seconds for each read. It stops at the hit.
    const spoken = 1 + speech.length / 32000, start = Date.now();
    let view, first;
    const hits = () => talk.read(view.words.map(word => word[2]).join(" "), [{name: "Goblin 1"}, {name: "Goblin 2"}], ["Lark"], {settled: true, actor: "Lark"});
    for (let at = 0; at < audio.length; at += 6400) {
      await delay(Math.max(0, start + at / 32 - Date.now()));
      view = await call("audio?keep=" + encodeURIComponent(keep), audio.subarray(at, at + 6400));
      if (first === undefined && hits().length) first = (Date.now() - start) / 1000 - spoken;
      // Every word has been read, and the voices kept are up to date.
      if (first !== undefined && view.heard > spoken + 1.5) break;
    }
    console.log((keep ? "filtered" : "everyone") + ": started in " + loaded.toFixed(1) + " s, hit shown " + first?.toFixed(1) + " s after the last word, a read takes " + view.read_time.toFixed(2) + " s" + (view.slow ? ", TOO SLOW FOR THE FILTER" : ""));
    console.log("  " + view.words.map(word => word[2]).join(" "));
    assert.deepEqual(hits().map(hit => [hit.parts, hit.targets.map(target => target.name)]), [[[{amount: 8, type: "slashing"}], ["Goblin 2"]]]);
    assert.deepEqual(view.kept, view.slow ? [] : keep.split("/").filter(Boolean));
    await call("close");
  }
  for (const who of ["@DM", "Lark"]) await call("forget?who=" + encodeURIComponent(who));
  console.log("voice engine: ok on " + os.arch() + ", " + os.cpus()[0].model + ", " + os.cpus().length + " cores");
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => service?.kill());

// R261: Record the session, on the practice fight's dashboard with the real helper and a pretend
// microphone that plays a rising tone. The recognizer is scripted, as in tests/voice.cjs.
//
//   cargo build --bins && node tests/recording.cjs
//
// RECORD_SHOTS=<folder> also saves screenshots, and AURORA_PARTY picks another built helper.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const {spawn} = require("node:child_process");
const {createInterface} = require("node:readline");
const {once} = require("node:events");
const {pathToFileURL} = require("node:url");
const {setTimeout: delay} = require("node:timers/promises");
const {chromium} = require("playwright");

const root = path.resolve(__dirname, "..");
const bin = process.env.AURORA_PARTY || path.join(process.env.CARGO_TARGET_DIR || path.join(root, "target"), "debug", "aurora-party");
const data = fs.mkdtempSync(path.join(os.tmpdir(), "recording-"));
const shots = process.env.RECORD_SHOTS;
if (shots) fs.mkdirSync(shots, {recursive: true});
let service, browser;

async function until(what, test, seconds = 10) {
  for (let i = 0; i < seconds * 10; i++) {
    if (await test()) return;
    await delay(100);
  }
  throw new Error("Timed out: " + what);
}

async function main() {
  service = spawn(bin, ["player", "--practice-service"], {env: {...process.env, HOME: data, USERPROFILE: data, XDG_DATA_HOME: data, LOCALAPPDATA: data, AURORA_NO_BROWSER: "1"}, stdio: ["pipe", "pipe", "inherit"]});
  service.stdin.write("null\n");
  const [ready] = await once(createInterface({input: service.stdout}), "line");
  browser = await chromium.launch({...(process.platform === "darwin" ? {channel: "chrome"} : {}), args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"]});
  const context = await browser.newContext({viewport: {width: 1920, height: 1080}, deviceScaleFactor: shots ? 2 : 1});
  context.setDefaultTimeout(10_000);
  const errors = [];
  let listening = "missing", heard = 0;
  await context.route("**/voice/**", async route => {
    const request = route.request(), action = new URL(request.url()).pathname.split("/").at(-1);
    if (request.method() === "OPTIONS") return route.continue();
    if (action === "fetch" || action === "close") listening = "off";
    if (action === "open") listening = "listening";
    if (action === "audio") heard += request.postDataBuffer().length / 32000;
    return route.fulfill({json: {step: listening, people: [], ...(listening === "missing" ? {bytes: 6e8} : {}), clock: heard, heard, read_time: .3, kept: [], slow: false, words: []}, headers: {"access-control-allow-origin": "null"}});
  });
  const dm = await context.newPage();
  dm.on("pageerror", error => errors.push(error.message));
  dm.on("dialog", dialog => dialog.accept());
  await dm.goto(pathToFileURL(JSON.parse(ready).sheet).href);
  const shot = name => shots && dm.screenshot({path: path.join(shots, name + ".png")});
  const record = dm.locator("#dm-record-open"), listen = dm.locator("#dm-voice-open"), labelled = (node, text) => node.getByText(text, {exact: true}).waitFor();
  const folder = path.join(data, "Music", "Roundtable recordings");
  const files = () => fs.existsSync(folder) ? fs.readdirSync(folder).sort() : [];
  // 96 kbit/s, so 12000 bytes are a second.
  const seconds = file => fs.statSync(path.join(folder, file)).size / 12000;
  await dm.locator("#dm-practice p").getByText("You play the monsters").waitFor();

  // Off by default. Ticking it opens the window, which says to ask first.
  assert.equal(await record.isVisible(), false);
  await dm.locator("#dm-settings-open").click();
  await dm.locator("[data-settings-page=screen]").click();
  await dm.locator("[data-dm-setting=record]").check();
  await dm.locator("#dm-record").getByText("Ask everyone if it's okay first").waitFor();
  await shot("1-first");
  // Recording needs no recognizer. Ticking the listener offers its download.
  await dm.locator("#dm-record-listen").check();
  await dm.locator("#dm-voice-fetch").click();
  await dm.locator("#dm-voice-close").click();
  await until("the recognizer is there", () => listening === "off");
  await dm.locator("#dm-record-start").click();
  await labelled(record, "Recording");
  const [file] = files();
  assert.match(file, /^Session \d{4}-\d\d-\d\d\.mp3$/);
  // The practice fight is running, so listening starts by itself.
  await until("listening starts with the fight", () => heard > 1);
  await until("sound is saved", () => seconds(file) > 3);
  await shot("2-recording");
  await dm.locator("#dm-record-close").click();
  await labelled(listen, "Listening");
  await shot("3-both");

  // The DM may turn it off. It stays off for this fight, and the recording goes on.
  await listen.click();
  await labelled(listen, "Listen");
  await delay(1500);
  assert.equal(listening, "off");
  let was = seconds(file);
  await until("it still records", () => seconds(file) > was + 1);

  // The helper can't be reached for a few seconds: nothing is lost.
  let gone = true;
  await context.route("**/recording/audio**", route => gone ? route.abort() : route.continue());
  was = seconds(file);
  let from = Date.now();
  await labelled(record, "Not recording");
  await shot("4-trouble");
  await delay(3000);
  assert.ok(seconds(file) < was + 1.5);
  gone = false;
  await labelled(record, "Recording");
  await until("it catches up", () => seconds(file) - was > (Date.now() - from) / 1000 - 2);

  // A reload in the middle goes on in the same file, and listens again.
  heard = 0;
  was = seconds(file);
  await dm.reload();
  await labelled(record, "Recording");
  await until("the same file goes on", () => seconds(file) > was + 2);
  assert.deepEqual(files(), [file]);
  await until("it listens again", () => heard > 1);

  // The microphone is unplugged, and comes back.
  await dm.evaluate(async () => {
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    const [opened] = tableStreams.values(), track = (await opened.stream).getAudioTracks()[0];
    window.unplugged = true;
    navigator.mediaDevices.getUserMedia = options => window.unplugged ? Promise.reject(new DOMException("none", "NotFoundError")) : real(options);
    track.stop();
    track.dispatchEvent(new Event("ended"));
  });
  await labelled(record, "Not recording");
  await dm.evaluate(() => { window.unplugged = false; });
  await labelled(record, "Recording");
  was = seconds(file);
  await until("it records again", () => seconds(file) > was + 1);
  await labelled(listen, "Listening");

  // The fight ends, and so does listening. The recording doesn't.
  await dm.getByRole("button", {name: "End encounter", exact: true}).click();
  await dm.locator("#dm-end-confirm").click();
  await until("listening ends with the fight", () => listening === "off");
  was = seconds(file);
  await until("the recording goes on", () => seconds(file) > was + 1);
  await dm.keyboard.press("Escape");

  // Stop saves it and says where. It can still be added to.
  await record.click();
  await dm.locator("#dm-record-stop").click();
  await dm.locator("#dm-record-again").waitFor();
  await dm.locator("#dm-record-what").getByText("Latest recording").waitFor();
  assert.equal(await dm.locator("#dm-record-name").textContent(), file);
  assert.equal(await dm.locator("#dm-record-problem").textContent(), "");
  await shot("5-saved");
  await dm.locator("#dm-record-show").click();
  // The whole evening is one sound, from the first second to the last.
  was = seconds(file);
  const heardBack = await dm.evaluate(async bytes => (await new AudioContext().decodeAudioData(Uint8Array.from(atob(bytes), c => c.charCodeAt(0)).buffer)).duration, fs.readFileSync(path.join(folder, file)).toString("base64"));
  assert.ok(Math.abs(heardBack - was) < .5, heardBack + " of " + was + " seconds play");
  // A stopped recording doesn't start again by itself.
  await dm.reload();
  await delay(2000);
  assert.equal(await record.getAttribute("aria-pressed"), "false");
  await record.click();
  await dm.locator("#dm-record-again").click();
  await labelled(record, "Recording");
  await until("it is added to", () => seconds(file) > was + 1);
  await dm.locator("#dm-record-stop").click();
  await dm.locator("#dm-record-start").getByText("Start a new one").click();
  await labelled(record, "Recording");
  assert.deepEqual(files(), [file.replace(".mp3", " (2).mp3"), file].sort());
  await dm.locator("#dm-record-stop").click();
  await dm.locator("#dm-record-again").waitFor();
  // Safari: both kinds of sound come from one small window, and it closes after the last.
  const safari = await browser.newContext({userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15"});
  const page = await safari.newPage();
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(dm.url());
  await page.evaluate(() => {
    window.got = {}; window.held = {};
    window.begin = rate => dashboardMicrophone.begin({rate, hear: samples => { got[rate] = (got[rate] || 0) + samples.length; }, ended: () => { got.ended = (got.ended || 0) + 1; }}).then(started => { held[rate] = started; });
  });
  const opened = page.waitForEvent("popup"), got = rate => page.evaluate(rate => got[rate] || 0, rate);
  await page.evaluate(() => Promise.all([begin(48000), begin(16000)]));
  const small = await opened;
  await until("both arrive", async () => await got(48000) > 48000 && await got(16000) > 16000);
  await page.evaluate(() => held[16000].stop());
  const [full, less] = [await got(48000), await got(16000)];
  await until("the recording's sound goes on", async () => await got(48000) > full + 48000);
  assert.ok(await got(16000) < less + 8000, "listening has stopped");
  await page.evaluate(() => held[48000].stop());
  await until("the window closes", () => small.isClosed());
  assert.equal(await got("ended"), 0);
  assert.deepEqual(errors, []);
  console.log("recording: ok, " + was.toFixed(1) + " s in one file");
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => { await browser?.close(); service?.kill(); fs.rmSync(data, {recursive: true, force: true}); });

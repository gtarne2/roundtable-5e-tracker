// R272: everybody rolls at once when a fight starts, and nobody's initiative may get lost.
//
//   cargo build --bins && node tests/racing-initiative.cjs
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
const PLAYERS = [["Lark", "combat-options"], ["Wren", "druid"], ["Bram", "hit-riders"], ["Mira", "progression"]];

(async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "racing-")), kids = [], errors = [];
  const browser = await chromium.launch();
  const page = async (home, args, input) => {
    const folder = path.join(data, home);
    fs.mkdirSync(folder);
    const child = spawn(bin, args, {env: {...process.env, HOME: folder, XDG_DATA_HOME: folder, AURORA_NO_BROWSER: "1"}, stdio: ["pipe", "pipe", "inherit"]});
    kids.push(child);
    child.stdin.write(JSON.stringify(input) + "\n");
    const [line] = await once(createInterface({input: child.stdout}), "line", {signal: AbortSignal.timeout(30000)});
    const shown = await (await browser.newContext({viewport: {width: 1920, height: 1080}})).newPage();
    shown.setDefaultTimeout(10000);
    shown.on("pageerror", error => errors.push(home + ": " + error.message));
    await shown.goto(pathToFileURL(JSON.parse(line).sheet).href);
    return shown;
  };
  try {
    const dm = await page("dm", ["player", "--host-service"], {resume: false, name: "DM", bind: "127.0.0.1"});
    const api = verb => dm.evaluate(async verb => (await fetch(document.body.dataset.partyUrl + "/" + verb, {method: "POST"})).json(), verb);
    const until = async (label, test) => {
      for (const end = Date.now() + 15000; Date.now() < end; await delay(100)) if (await test()) return;
      assert.fail(label);
    };
    const {invite} = await api("invite");
    const sheets = await Promise.all(PLAYERS.map(([name, file]) => page(name, ["player", "--service"], {
      save: path.join(root, "tests/fixtures", file + ".dnd5e"), sources: [path.join(root, "tests/fixtures", file + ".xml")].filter(fs.existsSync),
      profile: "racing:" + name, plan: {Join: {name, invite}},
    })));
    const form = sheet => sheet.locator("#party-join-form");
    for (const sheet of sheets) await sheet.waitForFunction(() => document.getElementById("party-join-form")?.elements.score);
    await Promise.all(sheets.map((sheet, i) => form(sheet).evaluate((form, score) => { form.elements.score.value = score; form.requestSubmit(); }, 10 + i)));
    const order = async () => (await api("state")).combat.rows.map(row => row.name + " " + row.score);
    await until("everyone is in the order", async () => (await order()).length === PLAYERS.length);
    assert.deepEqual(await order(), ["Mira 13", "Bram 12", "Wren 11", "Lark 10"]);

    // The fight starts while a player reads another page: their sheet brings them to Combat.
    await sheets[0].locator('.command-nav [data-session-nav="character"]').click();
    assert.equal(await sheets[0].evaluate(() => document.body.dataset.sessionPage), "character");
    // The dashboard asks about anyone it still waits for, so let it catch up first.
    await until("the dashboard shows everyone", async () => (await Promise.all(PLAYERS.map(([name]) => dm.locator("#dm-turn-order, main").getByText(name, {exact: true}).count()))).every(Boolean) && !await dm.getByText("Waiting for initiative").isVisible());
    await dm.getByRole("button", {name: "Start encounter", exact: true}).click();
    await until("the sheet turns to Combat", () => sheets[0].evaluate(() => document.body.dataset.sessionPage === "combat"));
    assert.deepEqual(errors, []);
    console.log("racing-initiative: all checks passed");
  } finally {
    await browser.close();
    for (const child of kids) { child.stdin.end(); child.kill(); }
    await delay(300);
    fs.rmSync(data, {recursive: true, force: true});
  }
})().catch(error => { console.error(error); process.exit(1); });

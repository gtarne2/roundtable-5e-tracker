"use strict";
// Temporary: which way of saving a file hangs Chrome on GitHub's Mac?
const fs = require("fs"), os = require("os"), path = require("path"), {pathToFileURL} = require("url"), {execFileSync} = require("child_process");
const {chromium} = require("playwright");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "probe-")), file = path.join(dir, "page.html");
fs.writeFileSync(file, `<button id=a>blob</button><a id=b download="x.json" href="data:application/json,1">data</a><dialog id=d><button id=c>in dialog</button></dialog><script>
const save = () => { const u = URL.createObjectURL(new Blob(["{}"], {type: "application/json"})); Object.assign(document.createElement("a"), {href: u, download: "x.json"}).click(); };
a.onclick = c.onclick = save;</script>`);
(async () => {
  for (const [name, launch, context] of [["plain", {}, {}], ["fake microphone", {args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"]}, {}], ["scale 2", {}, {viewport: {width: 1920, height: 1080}, deviceScaleFactor: 2}], ["no bubble", {args: ["--disable-features=DownloadBubble,DownloadBubbleV2"]}, {}], ["headed", {headless: false}, {}]]) {
    let browser;
    for (const id of ["a", "b", "c"]) try {
      browser = await chromium.launch({channel: "chrome", ...launch});
      const page = await (await browser.newContext(context)).newPage();
      await page.goto(pathToFileURL(file).href);
      if (id === "c") await page.evaluate(() => d.showModal());
      const from = Date.now(), download = page.waitForEvent("download", {timeout: 8000}).catch(() => null);
      const click = await page.click("#" + id, {timeout: 8000}).then(() => "clicked", () => "click hung");
      const got = await download, saved = got && await Promise.race([got.path(), new Promise(r => setTimeout(r, 5000, "no path"))]);
      const alive = await Promise.race([page.evaluate(() => "alive"), new Promise(r => setTimeout(r, 3000, "stuck"))]);
      console.log(name, id, click, got ? "download" : "no download", String(saved).slice(-20), alive, Date.now() - from + " ms", browser.version());
      if (alive === "stuck" && id === "a") console.log(execFileSync("sh", ["-c", "p=$(pgrep -f 'Google Chrome' | head -1); sample $p 1 2>/dev/null | sed -n '/Call graph/,+45p'"]).toString().slice(0, 5000));
    } catch (error) { console.log(name, id, "error", error.message.slice(0, 200)); } finally { await Promise.race([browser?.close(), new Promise(r => setTimeout(r, 3000))]); }
  }
  process.exit(0);
})();

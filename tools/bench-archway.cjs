"use strict";
// Times the Potion Archway on this computer's real graphics card: how long it takes to open, and how long a frame takes.
//   node tools/build-combat-scenes.cjs && node tools/bench-archway.cjs [--out=target/tmp/archway-bench] [--shots] [--closeups] [page.html ...]
// It opens a separate headless Chrome (or Edge) with a throwaway profile, twice: once with nothing cached, once warm.
// Other programs share the graphics card and skew frame times. To compare two builds fairly, close games and use --pair old.html new.html:
// both open side by side and take turns, a few frames each, so whatever else is running slows both alike.
// Nothing leaves this computer. Results print here and go to results.txt in the output folder; --shots also saves pictures.
// --closeups skips the timing and saves the views where fine detail goes wrong: stone, sill, the empty window and the owl. It also counts the
// points that flash for a moment on stone that should sit still.
// --look is the quick check after a change to how the scene looks: about half a minute, on any computer, with or without a graphics card.
// It builds the scene, saves a picture of each view, and fails if a shader or the page reports an error or the grimoire comes up blurred.
//   node tools/bench-archway.cjs --look [--size=2560x1440]
const fs = require("node:fs"), path = require("node:path"), os = require("node:os"), http = require("node:http");
const {spawn} = require("node:child_process");
const args = process.argv.slice(2), opt = name => args.find(a => a.startsWith("--" + name + "="))?.split("=")[1];
const root = path.join(__dirname, ".."), dir = path.resolve(opt("out") || path.join(root, "target/tmp/archway-bench"));
const pages = args.filter(a => !a.startsWith("--")), shots = args.includes("--shots"), closeups = args.includes("--closeups"), pair = args.includes("--pair"), look = args.includes("--look"), limit = +(opt("limit") || (args.includes("--pair") ? 400000 : 120000));
fs.mkdirSync(dir, {recursive:true});
if (!pages.length) {
  pages.push(path.join(root, "target/tmp/potion-archway.html"));
  if (look) { fs.mkdirSync(path.dirname(pages[0]), {recursive:true}); fs.writeFileSync(pages[0], require("./build-combat-scenes.cjs").potionArchway()); }
}
const chrome = [process.env.CHROME, "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  path.join(process.env.LOCALAPPDATA || "", "Google\\Chrome\\Application\\chrome.exe"),
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome", "/opt/pw-browsers/chromium"].find(p => p && fs.existsSync(p));
if (!chrome) throw new Error("No Chrome found; set CHROME to its path");

const size = (opt("size") || "1280x720").split("x").map(Number);
// In a container there is no graphics card and no Chrome sandbox; software WebGL has to be asked for.
const container = process.platform === "linux" && process.getuid() === 0 ? ["--no-sandbox", "--enable-unsafe-swiftshader"] : [];
// A synthetic fight, the same dice every time, and a pretend window size.
const rows = [["a", "Aster Vale", "Player", 31, 38, "Blessed"], ["b", "Ogre", "Enemy", 35, 59, ""], ["c", "Brannoc", "Player", 22, 52, "Poisoned"],
  ["d", "Goblin Boss", "Enemy", 21, 21, "Frightened"], ["e", "Pip Tallow", "Player", 9, 33, ""], ["f", "Hollow", "Lair"],
  ["g", "Goblin", "Enemy", 4, 7, "Prone"], ["h", "Maren", "Player", 40, 45, ""]]
  .map(([id, name, kind, hp, max, conditions]) => ({id, name, kind, hp, max, conditions}));
const before = () => `<script>window.__t0=performance.now();
let __s=12345;Math.random=()=>{__s=(__s+0x6D2B79F5)|0;let t=Math.imul(__s^__s>>>15,1|__s);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296};
const G=WebGL2RenderingContext.prototype,L=[],ss=G.shaderSource,at=G.attachShader,ln=G.linkProgram,src=new WeakMap,ps=new WeakMap;
G.shaderSource=function(s,t){src.set(s,t);return ss.call(this,s,t)};G.attachShader=function(p,s){ps.set(p,(ps.get(p)||[]).concat(src.get(s)));return at.call(this,p,s)};
G.linkProgram=function(p){const r=ln.call(this,p),t=ps.get(p)||[],f=t.sort((a,b)=>b.length-a.length)[0]||"",w=/#define SHADER_TYPE (\\w+)/.exec(f)?.[1]+" "+(/#define SHADER_NAME (.*)/.exec(f)?.[1]||"")+" "+f.length+" "+f.replace(/^[^]*?void main/,"").replace(/\\s+/g," ").slice(3,60);L.push({p,w,t0:performance.now()});return r};
window.__links=L;const X=0x91B1,iv=setInterval(()=>{const g=window.__gl;if(g)for(const l of L)if(!l.t1&&g.getProgramParameter(l.p,X))l.t1=performance.now()},15);
const gc=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(k,...a){const c=gc.call(this,k,...a);if(c&&/webgl/.test(k)){window.__gl=c;c.getExtension("KHR_parallel_shader_compile")}return c};
for(const [k,v] of [["innerWidth",()=>window.__W||1920],["innerHeight",()=>window.__H||1080],["devicePixelRatio",()=>1]])Object.defineProperty(window,k,{get:v});
</script>`;
function runInPage(label, rows, shots, pair, closeups, look) {
  const say = (k, v) => fetch("/r", {method:"POST", body:label + " " + k + " " + JSON.stringify(v)}).catch(() => {});
  const wait = ms => new Promise(r => setTimeout(r, ms)), c = new MessageChannel(), $ev = s => window.__ev(s);
  c.port1.onmessage = e => { if (e.data.type === "ready") c.port1.postMessage({type:"view", serial:1, view:{role:"dm", phase:"fight", encounter:"E",
    revision:1, round:3, acting:"b", next:"c", rows, abilities:[], letters:[], history:[]}}); };
  window.addEventListener("error", e => say("err", e.message));
  const report = console.error; console.error = (...a) => { say("err", a.join(" ").slice(0, 1500)); report(...a); };
  (async () => {
    window.dispatchEvent(new MessageEvent("message", {source:window.parent, data:{type:"connect", preferences:{quality:"cinematic"}}, ports:[c.port2]}));
    say("script ms", Math.round(performance.now() - window.__t0));
    // The loading curtain is lifted 250 ms after the first frame and leaves the page 1200 ms later.
    while (document.getElementById("load")) await wait(50);
    say("open ms", Math.round(performance.now() - window.__t0 - 1450));
    // Frame by frame, from the moment the curtain lifts: a browser may still be tuning shaders in the background.
    say("stages", performance.getEntriesByType("mark").filter(m => m.name.startsWith("archway")).map(m => [m.name.slice(8), Math.round(m.startTime - window.__t0)]));
    if (!pair) say("slowest shaders", window.__links.map(l => [Math.round((l.t1 || l.t0) - l.t0), Math.round(l.t0 - window.__t0), l.w]).sort((a, b) => b[0] - a[0]).slice(0, 26));
    $ev("PAUSED=true"); await wait(500);
    const gl = $ev("R").getContext(), px = new Uint8Array(4), ext = gl.getExtension("WEBGL_debug_renderer_info");
    const sync = () => { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); };
    say("gpu", ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : "?"); say("shaders", $ev("R.info.programs.length"));
    const step = n => $ev(`(()=>{const q=window.requestAnimationFrame;window.requestAnimationFrame=()=>0;PAUSED=false;for(let i=0;i<${n};i++){moveT=1e12;lastNow=performance.now()-16;frame()}PAUSED=true;looping=false;window.requestAnimationFrame=q})()`);
    $ev("typeof moveT=='undefined'&&(window.moveT=0)");
    if (pair) {
      window.__go = (view, n) => { $ev(view); step(3); sync(); const t = performance.now(); step(n); sync(); return (performance.now() - t) / n; };
      window.__size = async (w, h) => { window.__W = w; window.__H = h; window.dispatchEvent(new Event("resize")); await wait(900); step(2); sync(); };
      window.__ready = true; return;
    }
    if (look) {
      // The room's clock runs on without drawing; only the frame that is saved is drawn.
      const quick = n => { $ev("window.__draw=present;present=()=>{}"); step(n - 1); $ev("present=window.__draw"); step(1); };
      const save = n => fetch("/shot?" + label + "-" + n, {method:"POST", body:$ev("R.domElement.toDataURL('image/jpeg',.94)")});
      [window.__W, window.__H] = look; window.dispatchEvent(new Event("resize")); await wait(300);
      const zoom = (k, x, y) => $ev(`cam.setViewOffset(innerWidth*${k},innerHeight*${k},innerWidth*${k}*${x},innerHeight*${k}*${y},innerWidth,innerHeight)`);
      for (const [n, pitch] of [["table", -.1], ["down", -.6], ["up", .13], ["sky", .3]]) { $ev(`T=30;pitch=pitchT=${pitch}`); quick(90); await save(n); }
      // Looking at the sky, a page lifted to the face must be sharp by the time it arrives, not a second later.
      let frames = 0; $ev("openBook()");
      const blur = () => $ev("bookK<.3?99:cocAt(-bookG.position.clone().applyMatrix4(cam.matrixWorldInverse).z)");
      $ev("window.__draw=present;present=()=>{}"); while (frames < 90 && blur() > .6) { step(1); frames++; } $ev("present=window.__draw");
      say("grimoire sharp after frames", frames); if (frames > 20) say("err", "the grimoire came up blurred");
      quick(40); await save("grimoire"); $ev("bookDown()"); quick(90);
      c.port1.postMessage({type:"view", serial:2, view:{role:"dm", phase:"setup", encounter:"E", revision:2, round:0, acting:"", next:"",
        rows:rows.filter(row => row.id === "b"), abilities:[], letters:[], history:[]}});
      await wait(400); $ev("pitch=pitchT=.16"); quick(90); await save("one-bottle");
      zoom(3, .02, .3); quick(2); await save("stone"); zoom(3, .3, .68); quick(2); await save("sill");
      say("done", 1); return;
    }
    if (closeups) {
      const size = (w, h) => { window.__W = w; window.__H = h; window.dispatchEvent(new Event("resize")); };
      const save = (n, q = .94) => fetch("/shot?" + label + "-" + n, {method:"POST", body:$ev("R.domElement.toDataURL('image/jpeg'," + q + ")")});
      const flashes = async (name, x, y, w, h) => { const a = document.createElement("canvas"), g = a.getContext("2d", {willReadFrequently:true}), n = w * h, N = 40, seen = [];
        a.width = w; a.height = h; const look = () => { g.drawImage($ev("R.domElement"), x, y, w, h, 0, 0, w, h); return g.getImageData(0, 0, w, h); };
        for (let f = 0; f < N; f++) { step(5); const d = look().data, l = new Uint8Array(n); for (let i = 0; i < n; i++) l[i] = (d[i * 4] * 77 + d[i * 4 + 1] * 151 + d[i * 4 + 2] * 28) >> 8; seen.push(l); }
        // a flash is brighter than the same point both just before and just after; light that rises or falls slowly is not one
        const by = new Array(N).fill(0), mark = new Uint8Array(n); let slow = 0;
        for (let i = 0; i < n; i++) { let top = 0, sum = 0; for (let f = 0; f < N; f++) { const v = seen[f][i]; sum += v; if (v > top) top = v; if (f && f < N - 1 && v - Math.max(seen[f - 1][i], seen[f + 1][i]) > 24) { by[f]++; mark[i] = 1; } } if (top - sum / N > 40) slow++; }
        const im = look(); let k = 0; for (let i = 0; i < n; i++) if (mark[i]) { k++; im.data[i * 4] = 255; im.data[i * 4 + 1] = im.data[i * 4 + 2] = 0; }
        g.putImageData(im, 0, 0); await fetch("/shot?" + label + "-flashes-" + name, {method:"POST", body:a.toDataURL("image/jpeg", .94)});
        return {flashes:k, "slow changes":slow, "by moment":by.join(" "), mean:[0, 13, 26, 39].map(f => Math.round(seen[f].reduce((p, q) => p + q) / n))}; };
      size(2560, 1440); await wait(900); $ev("T=30;pitch=pitchT=-.1"); step(90); await save("table");
      $ev("pitch=pitchT=.13"); step(90); await save("up");
      c.port1.postMessage({type:"view", serial:2, view:{role:"dm", phase:"setup", encounter:"E", revision:2, round:0, acting:"", next:"", rows:[], abilities:[], letters:[], history:[]}});
      await wait(600); $ev("pitch=pitchT=.13;frostU.frA.value=1"); step(120); $ev("frostU.frA.value=1"); step(1); await save("empty");
      say("left stone", await flashes("stone", 110, 300, 210, 500)); say("sill", await flashes("sill", 560, 1190, 1400, 95));
      for (const [n, z, x, y] of [["stone", 3, .02, .2], ["sill", 3, .3, .68]]) { $ev(`cam.setViewOffset(2560*${z},1440*${z},2560*${z}*${x},1440*${z}*${y},2560,1440)`); step(3); await save(n); }
      $ev("cam.clearViewOffset();pitch=pitchT=.24;owlFly();owlF.t=4.7"); step(60); await save("owl-far");
      for (let i = 0; i < 6; i++) { $ev("cam.clearViewOffset()"); step([1, 7, 7, 7, 130, 60][i]);
        $ev("{const v=owlG.position.clone().project(cam);cam.setViewOffset(2560*6,1440*6,(v.x*.5+.5)*2560*6-1280,(.5-v.y*.5)*1440*6-720,2560,1440)}"); step(1); await save("owl" + i, .9); }
      say("done", 1); return;
    }
    { const first = []; for (let i = 0; i < 90; i++) { const t = performance.now(); step(1); sync(); first.push(performance.now() - t); if (i % 10 === 9) await wait(1); }
      say("first frames ms", Array.from({length:9}, (_, i) => +(first.slice(i * 10, i * 10 + 10).reduce((a, b) => a + b) / 10).toFixed(1))); }
    const run = async (n = 40) => { step(5); sync(); const t = performance.now(); for (let i = 0; i < n; i++) step(1); sync();
      const ms = +((performance.now() - t) / n).toFixed(2); await wait(40); return ms; };
    const size = (w, h) => { window.__W = w; window.__H = h; window.dispatchEvent(new Event("resize")); };
    const views = {table:"T=30;pitch=pitchT=-.1;focusD=2.2", sky:"pitch=pitchT=.3;focusD=40", down:"pitch=pitchT=-.6;focusD=1"};
    for (const [w, h] of [[1920, 1080], [2560, 1440]]) { size(w, h); await wait(900); step(2);
      for (const k in views) { $ev(views[k]); const ms = await run(); say(w + " " + k + " ms", ms);
        if (shots) { step(40); step(1); await fetch("/shot?" + label + "-" + w + "-" + k, {method:"POST", body:$ev("R.domElement.toDataURL('image/jpeg',.94)")}); } } }
    size(1920, 1080); $ev(views.table);
    const parts = {everything:["", ""], "without blur":["dof.enabled=false", "dof.enabled=true"], "without bloom":["bloom.enabled=false", "bloom.enabled=true"],
      "without the window":["win.visible=false", "win.visible=true"], "without glass":["F.forEach(o=>o.glassM.visible=false)", "F.forEach(o=>o.glassM.visible=true)"],
      "without candle shadows":["candleL.castShadow=candleR.castShadow=false", "candleL.castShadow=candleR.castShadow=true"]};
    for (const k in parts) try { $ev(parts[k][0]); say("1920 " + k + " ms", await run()); $ev(parts[k][1]); } catch (e) { say(k, "n/a"); }
    try { const n = $ev("TIERS.length"); for (let i = 0; i < n; i++) { $ev("setTier(" + i + ")"); say("1920 step " + i + " ms", await run()); }
      $ev("setTier(0)"); sync(); const t = performance.now(); $ev("bakeVista()"); sync(); say("valley picture ms", Math.round(performance.now() - t)); } catch (e) { say("steps", "n/a"); }
    say("done", 1);
  })();
}
// Two builds in one page, taking turns: old, new, new, old, and so on.
function comparePair(names, views, rounds, frames) {
  const say = (k, v) => fetch("/r", {method:"POST", body:"pair " + k + " " + JSON.stringify(v)}), wait = ms => new Promise(r => setTimeout(r, ms));
  const at = (list, q) => { const a = [...list].sort((x, y) => x - y); return +a[Math.floor((a.length - 1) * q)].toFixed(2); };
  (async () => {
    const w = [...document.querySelectorAll("iframe")].map(f => f.contentWindow);
    while (!w.every(x => x.__ready)) await wait(100);
    for (const [W, H] of [[1920, 1080], [2560, 1440]]) { for (const x of w) await x.__size(W, H);
      for (const k in views) { const ms = [[], []], ratio = [];
        for (let i = 0; i < rounds; i++) { const now = []; for (const j of i % 2 ? [1, 0] : [0, 1]) { now[j] = w[j].__go(views[k], frames); ms[j].push(now[j]); } ratio.push(now[1] / now[0]); await wait(1); }
        await say(W + " " + k, {[names[0] + " ms"]:at(ms[0], .5), [names[1] + " ms"]:at(ms[1], .5), "quietest":[at(ms[0], .1), at(ms[1], .1)], "second / first":[at(ratio, .25), at(ratio, .5), at(ratio, .75)]}); } }
    await say("done", 1);
  })();
}
const pairPage = names => '<!doctype html><body style="margin:0;background:#000">' + names.map((n, i) => '<iframe src="/' + i + '" style="position:absolute;inset:0;width:1920px;height:1080px;border:0"></iframe>').join("") +
  "<script>(" + comparePair + ")(" + JSON.stringify(names) + ',{table:"T=30;pitch=pitchT=-.1;focusD=2.2",sky:"pitch=pitchT=.3;focusD=40",down:"pitch=pitchT=-.6;focusD=1"},' +
  +(opt("rounds") || 24) + "," + +(opt("frames") || 12) + ")</script>";
function pageFor(file, label) {
  let html = fs.readFileSync(file, "utf8").replace(/<title>[^<]*<\/title>/, m => m + before());
  html = html.replace("const q=new URLSearchParams(location.search).get('night')", "const q='snow'")
    .replace("window.__archway = {", "window.__ev=s=>eval(s);window.__archway = {");
  return html.replace(/<\/body>/, () => "<script>(" + runInPage + ")(" + JSON.stringify(label) + "," + JSON.stringify(rows) + "," + shots + "," + pair + "," + closeups + "," + JSON.stringify(look && size) + ")</script></body>");
}

const out = []; let finish, failed = false;
const say = line => { console.log(line); out.push(line); };
const served = pages.map((file, i) => [path.basename(file, ".html") + (i ? "-" + i : ""), file]);
const server = http.createServer((req, res) => {
  const [url, query] = req.url.split("?");
  if (req.method === "POST") {
    let body = ""; req.on("data", c => body += c); req.on("end", () => { res.end();
      if (url === "/shot") return fs.writeFileSync(path.join(dir, query.replace(/[^\w-]/g, "") + ".jpg"), Buffer.from(body.split(",")[1], "base64"));
      say(body); if (body.includes(" err ")) failed = true; if (/ done 1$/.test(body)) finish?.(); });
    return;
  }
  if (url === "/pair") { res.setHeader("content-type", "text/html; charset=utf-8"); return res.end(pairPage(served.map(s => s[0]))); }
  const hit = served[+url.slice(1)]; if (!hit) { res.statusCode = 404; return res.end(); }
  res.setHeader("content-type", "text/html; charset=utf-8"); res.end(pageFor(hit[1], hit[0]));
});
server.listen(0, "127.0.0.1", async () => {
  for (const i of pair ? ["pair"] : served.keys()) {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), "archway-bench-"));
    for (const pass of pair ? ["side by side"] : closeups ? ["closeups"] : look ? ["look"] : ["cold", "warm"]) {
      say("=== " + (pair ? served.map(s => s[0]).join(" and ") : served[i][0]) + " " + pass);
      const child = spawn(chrome, ["--headless=new", "--user-data-dir=" + profile, "--no-first-run", "--no-default-browser-check", "--force_high_performance_gpu",
        "--window-size=1920,1080", ...container, ...(process.env.CHROME_ARGS || "").split(" ").filter(Boolean), "http://127.0.0.1:" + server.address().port + "/" + i], {stdio:"ignore"});
      await new Promise(resolve => {
        const late = setTimeout(() => { say("err: stopped after " + limit / 1000 + " s without finishing"); failed = true; resolve(); }, limit);
        finish = () => { clearTimeout(late); resolve(); };
      });
      child.kill(); await new Promise(resolve => setTimeout(resolve, 1500));
    }
    try { fs.rmSync(profile, {recursive:true, force:true, maxRetries:5, retryDelay:500}); } catch { /* Chrome may still be letting go of it */ }
  }
  fs.writeFileSync(path.join(dir, "results.txt"), out.join("\n") + "\n");
  if (look) say(failed ? "FAILED" : "Looks fine to the machine. Pictures are in " + dir);
  server.close(); process.exit(failed ? 1 : 0);
});

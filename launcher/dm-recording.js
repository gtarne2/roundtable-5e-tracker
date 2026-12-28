"use strict";

// R261: records the whole session, in and out of fights, as one MP3 on this computer. The helper
// (recording.rs) writes each second as it comes, so what was said stays when anything goes wrong.
// While it records, listening starts and ends with each fight; dm-voice.js asks `on()`.
const sessionRecording = (() => {
  const url = document.body.dataset.partyUrl;
  const el = id => document.getElementById(id);
  const RATE = 48000, USED = "roundtable-recorded", HOUR = 3600;
  // Sound waiting for the helper is kept this long, in samples. Then the oldest goes.
  const KEEP = 5 * 60 * RATE;
  const open = el("dm-record-open"), dialog = el("dm-record");
  let live = null, last = null, problem = "", loud = 0, showing = null;

  async function call(action, query = {}, body) {
    const response = await fetch(url + "/recording/" + action + "?" + new URLSearchParams(query), {method: "POST", cache: "no-store", referrerPolicy: "no-referrer", body});
    const answer = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(answer.error || "Roundtable's helper didn't answer."), {told: Boolean(answer.error)});
    return answer;
  }
  const today = () => { const now = new Date(); return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(part => String(part).padStart(2, "0")).join("-"); };
  const wait = seconds => new Promise(resolve => setTimeout(resolve, seconds * 1000));
  const changed = () => { render(); document.dispatchEvent(new Event("session-recording")); };

  // ---- Recording ----
  async function start(again) {
    if (live) return;
    problem = "";
    const mine = live = {microphone: null, take: null, queue: [], queued: 0, sent: 0, sending: null, retry: 0, arrived: performance.now()};
    render();
    try {
      // The microphone comes first: a browser only opens its window straight after a press.
      await listen(mine);
      if (live !== mine) return;
      const view = await call("start", {day: today(), again});
      if (live !== mine) { call("stop", {take: view.take}).catch(() => {}); return; }
      mine.take = view.take;
      last = view.last;
      loud = performance.now();
      try { localStorage.setItem(USED, "yes"); } catch {}
      changed();
    } catch (error) {
      if (live !== mine) return;
      end(dashboardMicrophone.problem(error));
      if (!dialog.open) show();
    }
  }
  async function listen(mine) {
    const started = await dashboardMicrophone.begin({rate: RATE, hear: (samples, peak) => hear(mine, samples, peak), ended: () => {
      if (live !== mine || !mine.microphone) return;
      mine.microphone = null;
      reopen(mine);
    }});
    if (live !== mine) { started.stop(); return; }
    mine.microphone = started;
    mine.arrived = performance.now();
  }
  // A microphone that was unplugged comes back by itself once it is plugged in again.
  async function reopen(mine) {
    while (live === mine && !mine.microphone) {
      problem = "The microphone stopped, so nothing is being recorded. Plug it back in or pick another one.";
      changed();
      await wait(3);
      if (live !== mine || mine.microphone) return;
      try { await listen(mine); problem = ""; loud = performance.now(); } catch { continue; }
      changed();
    }
  }
  function end(why = "") {
    live?.microphone?.stop();
    live = null;
    problem = why;
    open.style.removeProperty("--level");
    changed();
  }
  async function stop() {
    const mine = live;
    if (!mine?.take || mine.ending) return;
    mine.ending = true;
    mine.microphone?.stop();
    mine.microphone = null;
    render();
    // What was said until now still goes in, unless the helper is gone.
    for (let tries = 0; mine.queue.length && tries < 5 && live === mine; tries++) await pass(mine, true);
    if (live !== mine) return;
    let why = mine.queue.length ? problem || "The last moments couldn't be saved." : "";
    try { last = (await call("stop", {take: mine.take})).last; } catch (error) { why = error.message; }
    end(why);
  }
  function hear(mine, samples, peak) {
    if (live !== mine) return;
    mine.arrived = performance.now();
    if (peak > 0.02) loud = mine.arrived;
    if (dialog.open) el("dm-record-level").value = Math.min(1, peak * 1.4);
    else open.style.setProperty("--level", Math.min(1, peak * 1.6).toFixed(1));
    mine.queue.push(samples);
    mine.queued += samples.length;
    while (mine.queued > KEEP) mine.queued -= mine.queue.shift().length;
    // Once a second is plenty. It hangs on the sound and not on a timer, which browsers slow down
    // while the DM looks at another tab.
    if (mine.queued >= RATE) pass(mine);
  }
  function pass(mine, final) {
    if (mine.sending) return mine.sending;
    if (!mine.take || !mine.queue.length || !final && performance.now() < mine.retry) return;
    return mine.sending = send(mine).finally(() => { mine.sending = null; });
  }
  async function send(mine) {
    const pieces = [];
    let size = 0;
    for (const piece of mine.queue) { if (size + piece.length > 10 * RATE) break; pieces.push(piece); size += piece.length; }
    const audio = new Int16Array(size);
    pieces.reduce((at, piece) => { audio.set(piece, at); return at + piece.length; }, 0);
    try {
      const view = await call("audio", {take: mine.take, at: mine.sent}, audio);
      if (live !== mine) return;
      if (view.lost) {
        // The helper started again, or let go of this take. The same file goes on.
        const next = await call("start", {day: today(), again: true});
        mine.take = next.take;
        mine.sent = 0;
        return;
      }
      // Pieces may have been dropped from the front meanwhile, if this took minutes.
      const known = new Set(pieces);
      mine.queue = mine.queue.filter(piece => !known.has(piece));
      mine.queued = mine.queue.reduce((sum, piece) => sum + piece.length, 0);
      mine.sent += size;
      last = view.last;
      if (mine.microphone) problem = "";
    } catch (error) {
      if (live !== mine) return;
      mine.retry = performance.now() + 2000;
      problem = error.told ? error.message : "Roundtable's helper isn't answering, so nothing is being saved. Keep this page open; it keeps trying.";
    }
    render();
  }

  // ---- After a reload or a crash ----
  // Straight after, it goes on by itself. Later the DM decides, because the evening may be over.
  async function resume() {
    try {
      let view = await call("status");
      last = view.last;
      render();
      if (!last || last.stopped || last.ago > 15 * 60) return;
      for (let tries = 0; view.live && tries < 8; tries++) { await wait(1); view = await call("status"); }
      if (!view.live && !live) await start(true);
    } catch {}
  }

  // ---- What the DM sees ----
  const tell = (id, text) => { if (el(id).textContent !== text) el(id).textContent = text; };
  const length = seconds => seconds < 60 ? "less than a minute" : [[Math.floor(seconds / HOUR), "h"], [Math.floor(seconds % HOUR / 60), "min"]].filter(([n]) => n).map(([n, unit]) => n + " " + unit).join(" ");
  const recent = () => last && last.ago < 12 * HOUR;
  function render() {
    const on = Boolean(live?.take), silent = on && live.microphone && performance.now() - loud > 60000;
    // Even a silent room sends sound, so none at all means the browser or the microphone is stuck.
    const stuck = on && live.microphone && performance.now() - live.arrived > 5000;
    const trouble = problem || (stuck ? "No sound is coming from the microphone, so nothing is being recorded. Pick another one, or close this page and open it again." : silent ? "It has been silent for a while. Check that the microphone is on and close enough." : "");
    open.hidden = !dmSettings.get("record") && !live;
    if (open.getAttribute("aria-pressed") !== String(on)) open.setAttribute("aria-pressed", String(on));
    tell("dm-record-label", !live ? "Record" : live.ending ? "Saving…" : !on ? "Starting…" : problem || stuck ? "Not recording" : "Recording");
    const title = trouble || (on ? "Recording for " + length(last.seconds) + ". Press to stop or check it" : "Record the whole session as one MP3 on this computer");
    if (open.title !== title) open.title = title;
    if (open.dataset.problem !== String(Boolean(trouble))) open.dataset.problem = String(Boolean(trouble));
    if (!dialog.open) return;
    const again = !live && recent();
    el("dm-record-file").hidden = !last;
    if (last) {
      tell("dm-record-what", on ? "Recording" : "Latest recording");
      tell("dm-record-name", last.name);
      tell("dm-record-size", length(last.seconds) + " · " + (last.bytes / 1e6).toFixed(last.bytes < 1e7 ? 1 : 0) + " MB" + (last.parts ? " in this last part. Saga20 takes 7 hours in one file, so the rest is beside it" : ""));
      tell("dm-record-folder", last.folder);
    }
    tell("dm-record-problem", trouble);
    el("dm-record-listen").checked = dmSettings.get("listen");
    el("dm-record-start").hidden = Boolean(live);
    tell("dm-record-start", again ? "Start a new one" : "Start recording");
    el("dm-record-start").classList.toggle("dm-primary", !again);
    el("dm-record-again").hidden = !again;
    el("dm-record-stop").hidden = !live;
    el("dm-record-stop").disabled = !on || Boolean(live.ending);
    el("dm-record-level").hidden = !live;
  }
  async function show() {
    if (!dialog.open) dialog.showModal();
    render();
    clearInterval(showing);
    // The time moves on while nothing else happens.
    showing = setInterval(render, 1000);
    if (!live) try { last = (await call("status")).last; render(); } catch {}
  }

  open.onclick = async () => {
    let used = "";
    try { used = localStorage.getItem(USED); } catch {}
    // One press is enough, once the DM has seen the window and no earlier recording could go on.
    if (live || problem || !used || recent()) show(); else start(false);
  };
  el("dm-record-start").onclick = () => start(false);
  el("dm-record-again").onclick = () => start(true);
  el("dm-record-stop").onclick = stop;
  el("dm-record-show").onclick = async () => { try { await call("show"); } catch (error) { problem = error.message; render(); } };
  el("dm-record-close").onclick = () => dialog.close();
  dialog.addEventListener("close", () => clearInterval(showing));
  el("dm-record-listen").onchange = event => {
    dmSettings.set("listen", event.target.checked);
    if (event.target.checked) document.dispatchEvent(new Event("listen-chosen"));
  };
  el("dm-record-setup-open").onclick = () => { el("dm-settings").close(); show(); };
  const setting = document.querySelector('[data-dm-setting="record"]');
  setting.addEventListener("change", () => { if (setting.checked) { el("dm-settings").close(); show(); } });
  document.addEventListener("dm-settings-change", render);
  dashboardMicrophone.setup();
  dashboardMicrophone.changed(async () => {
    const mine = live;
    if (!mine?.microphone) return;
    mine.microphone.stop();
    mine.microphone = null;
    try { await listen(mine); problem = ""; } catch (error) { problem = dashboardMicrophone.problem(error); reopen(mine); }
    render();
  });
  // Closing the page ends the recording, so the browser asks first.
  addEventListener("beforeunload", event => { if (live?.take) event.preventDefault(); });
  if (url) resume();
  // Silence and a stuck helper show without a press.
  setInterval(() => { if (live && !dialog.open) render(); }, 5000);
  // Not while the microphone is away: once it is back, listening starts again with it.
  return {on: () => Boolean(live?.take && live.microphone && !live.ending)};
})();

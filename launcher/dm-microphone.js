// R240: turns a microphone into pieces of audio, five a second. Used by the DM dashboard, and by
// the small window that stands in for it where a page opened from a file may not use the
// microphone (Safari). Listening takes them at 16 kHz and the session recording (R261) at 48 kHz.
// Both read one opened microphone, so starting or ending one doesn't touch the other.
const tableStreams = new Map();
async function tableStream(device) {
  if (!tableStreams.has(device)) {
    const opened = {users: 0, stream: navigator.mediaDevices.getUserMedia({audio: {...(device && {deviceId: {exact: device}}),
      channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: true}})};
    tableStreams.set(device, opened);
  }
  const opened = tableStreams.get(device);
  const forget = () => { if (tableStreams.get(device) === opened) tableStreams.delete(device); };
  opened.users++;
  try {
    const stream = await opened.stream;
    let held = true;
    // One that was unplugged can't be used again.
    stream.getAudioTracks()[0].addEventListener("ended", forget);
    return {stream, release() {
      if (!held) return;
      held = false;
      if (!--opened.users) { stream.getTracks().forEach(track => track.stop()); forget(); }
    }};
  } catch (error) { forget(); throw error; }
}
async function tableMicrophone({device, rate = 16000, hear, ended}) {
  const {stream, release} = await tableStream(device);
  const track = stream.getAudioTracks()[0];
  let audio, source;
  const lost = () => { stop(); ended?.(); };
  const stop = () => { track.removeEventListener("ended", lost); release(); audio?.close().catch(() => {}); };
  try {
    try {
      audio = new AudioContext({sampleRate: rate});
      source = audio.createMediaStreamSource(stream);
    } catch {
      // Some browsers only open a microphone at its own rate.
      audio?.close().catch(() => {});
      audio = new AudioContext();
      source = audio.createMediaStreamSource(stream);
    }
    // Where the browser didn't change the rate, averages down to it or fills in between.
    const code = `registerProcessor("table-microphone", class extends AudioWorkletProcessor {
      constructor() { super(); this.out = new Int16Array(${rate / 5}); this.size = 0; this.sum = 0; this.count = 0; this.phase = 0; this.peak = 0; this.last = 0; }
      put(sample) {
        const value = Math.max(-1, Math.min(1, sample));
        this.peak = Math.max(this.peak, Math.abs(value));
        this.out[this.size++] = value * 32767;
        if (this.size === this.out.length) { this.port.postMessage({samples: this.out, peak: this.peak}); this.size = this.peak = 0; }
      }
      process([input]) {
        const step = ${rate} / sampleRate;
        for (const sample of input[0] || []) {
          this.phase += step;
          if (step > 1.0001) {
            for (; this.phase >= 1; this.phase -= 1) this.put(sample + (this.last - sample) * (this.phase - 1) / step);
            this.last = sample;
            continue;
          }
          this.sum += sample; this.count++;
          if (this.phase < 0.9999) continue;
          this.put(this.sum / this.count);
          this.phase -= 1; this.sum = this.count = 0;
        }
        return true;
      }
    });`;
    // A page opened from a file may load a data address here, but not a blob.
    await audio.audioWorklet.addModule("data:text/javascript," + encodeURIComponent(code));
    const node = new AudioWorkletNode(audio, "table-microphone");
    node.port.onmessage = ({data}) => hear(data.samples, data.peak);
    source.connect(node);
    // Safari only runs a node that leads somewhere. This one is silent.
    node.connect(audio.destination);
    track.addEventListener("ended", lost);
    if (audio.state === "suspended") audio.resume().catch(() => {});
    const all = await navigator.mediaDevices.enumerateDevices();
    const devices = all.filter(d => d.kind === "audioinput" && d.label && d.deviceId && !["default", "communications"].includes(d.deviceId))
      .map(d => ({id: d.deviceId, name: d.label}));
    return {stop, devices};
  } catch (error) {
    stop();
    throw error;
  }
}

// The dashboard's side: which microphone, and where it is opened. Listening and recording share it.
const dashboardMicrophone = (() => {
  const CHOSEN = "roundtable-microphone", changed = new Set();
  let devices = [], page = null, users = new Map(), windows = 0;
  const chosen = () => { try { return localStorage.getItem(CHOSEN) || ""; } catch { return ""; } };
  const picks = () => document.querySelectorAll("[data-microphone-pick]");
  function show() {
    for (const pick of picks()) {
      pick.replaceChildren(new Option("This computer's usual microphone", ""), ...devices.map(device => new Option(device.name, device.id)));
      pick.value = devices.some(device => device.id === chosen()) ? chosen() : "";
    }
  }
  // Safari keeps the microphone from a page opened from a file, so a small window from the helper has it.
  const needsWindow = () => !navigator.mediaDevices?.getUserMedia || location.protocol === "file:" && /^((?!chrome|chromium|android|crios|firefox|fxios|edg).)*safari/i.test(navigator.userAgent);
  function inWindow({device, rate, hear, ended}) {
    if (!page || page.closed) {
      users = new Map();
      // A window that is still closing keeps its name, so the next one gets another.
      page = window.open(document.body.dataset.partyUrl.replace("//127.0.0.1", "//localhost") + "/microphone#" + encodeURIComponent(device), "roundtable-microphone-" + ++windows, "popup,width=380,height=230");
      if (!page) return Promise.reject(new Error("The browser blocked the microphone window. Allow pop-ups for this page and try again."));
      const opened = page, mine = users;
      const end = () => { clearInterval(watch); removeEventListener("message", listen); if (page === opened) page = null; for (const user of [...mine.values()]) user.lost(); };
      const watch = setInterval(() => { if (opened.closed) end(); }, 1000);
      const listen = ({source, data}) => {
        if (source !== opened || !data?.tableMicrophone) return;
        const user = mine.get(data.rate);
        // It can't be asked for anything before it has loaded.
        if (data.ready) for (const rate of mine.keys()) opened.postMessage({start: rate}, "*");
        else if (data.ended) end();
        else if (data.error) { mine.delete(data.rate); user?.failed(Object.assign(new Error(data.error), {name: data.error})); }
        else if (data.devices) user?.started(data.devices);
        else user?.hear(data.samples, data.peak);
      };
      addEventListener("message", listen);
    } else page.postMessage({start: rate}, "*");
    const opened = page, mine = users;
    return new Promise((resolve, reject) => {
      const stop = () => {
        if (!mine.delete(rate)) return;
        try { opened.postMessage({stop: rate}, "*"); } catch {}
        // With nobody left the window closes itself, so it can't be shared any more.
        if (!mine.size && page === opened) page = null;
      };
      mine.set(rate, {hear, started: found => resolve({stop, devices: found}), failed: reject,
        lost() { mine.delete(rate); ended(); reject(new Error("The microphone window was closed.")); }});
    });
  }
  async function begin({rate, hear, ended}) {
    const started = await (needsWindow() ? inWindow : tableMicrophone)({device: chosen(), rate, hear, ended});
    devices = started.devices;
    show();
    return started;
  }
  return {
    begin,
    problem: error => error.name === "NotFoundError" || error.name === "OverconstrainedError" ? "No microphone was found. Plug one in or pick another one, then try again."
      : error.name === "NotAllowedError" ? "The browser may not use the microphone. Allow it for this page, then try again. On a Mac, also check System Settings → Privacy & Security → Microphone." : error.message,
    // Calls back after the DM picks another microphone.
    changed: act => changed.add(act),
    setup() {
      show();
      for (const pick of picks()) pick.addEventListener("change", () => {
        try { localStorage.setItem(CHOSEN, pick.value); } catch {}
        show();
        // An open window keeps its microphone until its last user lets go. The new one needs its own.
        page = null;
        for (const act of changed) act();
      });
    }
  };
})();

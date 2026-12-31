"use strict";

// One scene clock drives the guardian, surface and floating lights.
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
let createRipple = () => {};
const trails = new WeakMap();

// The projector gets the visual cue, never the roll or the HP change.
function trace(from, to, type) {
  if (reduceMotion.matches || from === to) return 0;
  const color = {gold: "#ffd776", fire: "#ff5c21", life: "#46ffd2"}[type];
  const duration = type === "gold" ? 530 : 710;
  let delay = 0;
  for (const view of [window, table]) {
    if (!view || view.closed) continue;
    const point = id => {
      const lamp = view.document.querySelector('.float[data-id="' + id + '"] .raft');
      if (!lamp) {
        // The moonlit renderer follows the actual boat in the far channel.
        if (view.document.body.classList.contains("moonlit") &&
            view.document.querySelector('.waiting[data-id="' + id + '"]')) return {x:0, y:0};
        return;
      }
      const rect = lamp.getBoundingClientRect();
      return {x: rect.left + rect.width / 2, y: rect.top + rect.height * .2};
    };
    const a = point(from);
    const b = point(to);
    if (!a || !b) continue;
    trails.set(view, {a, b, from, to, color, start: view.performance.now(), duration, turn: type === "gold"});
    if (view === window) delay = duration;
  }
  return delay;
}

function startAtmosphere(view = window) {
  try {
    if (view.THREE || window.THREE) {
      if (startShrine(view)) return;
    }
  } catch (error) {
    console.error("Moonlight renderer", error);
    view.document.getElementById("shrine")?.remove();
    view.document.body.classList.remove("moonlit");
  }
  startPoolIllustration(view);
}

function startPoolIllustration(view) {
  const doc = view.document;
  const surface = doc.getElementById("water");
  const grove = doc.getElementById("grove");
  const water = surface.getContext("2d");
  const air = grove.getContext("2d");
  const fox = guardian(view, doc.getElementById("landscape"));
  const current = flowingWater(view, doc.getElementById("landscape"));
  const lights = lanternLight(view, refresh);
  const ripples = [];
  const motes = Array.from({length: 98}, () => ({
    x: Math.random(), y: Math.random(), depth: Math.random(), seed: Math.random() * 300,
  }));
  const leaf = new Path2D("M0 7 Q-5 6 -11 9 Q-10 5 -6 3 Q-10 4 -16 -2 L-10 -1 L-12 -4 L-4 -1 Q-9 -7 -10 -14 L-6 -10 L-6 -12 L-2 -5 Q-3 -10 0 -19 L2 -11 L4 -12 L3 -5 Q6 -10 13 -12 L9 -6 L11 -6 L6 -1 Q11 -3 16 -2 L9 3 L6 3 L10 9 L1 7 Q3 12 1 18 L0 18Z");
  const landed = new Set();
  const maple = air.createLinearGradient(-10, -8, 9, 8);
  maple.addColorStop(0, "#f99725");
  maple.addColorStop(.43, "#e2390a");
  maple.addColorStop(.49, "#bc2204");
  maple.addColorStop(.8, "#8b1309");
  maple.addColorStop(1, "#f44708");
  const speck = doc.createElement("canvas");
  speck.width = speck.height = 48;
  const brush = speck.getContext("2d");
  const glow = brush.createRadialGradient(24, 24, 0, 24, 24, 24);
  glow.addColorStop(0, "#ffffe6");
  glow.addColorStop(.08, "#fff7ae");
  glow.addColorStop(.18, "#ffcf5e9f");
  glow.addColorStop(.45, "#ffbf382e");
  glow.addColorStop(1, "#ffb83b00");
  brush.fillStyle = glow;
  brush.fillRect(0, 0, 48, 48);
  const mist = doc.createElement("canvas");
  mist.width = mist.height = 128;
  const vapor = mist.getContext("2d");
  const haze = vapor.createRadialGradient(64, 64, 0, 64, 64, 64);
  haze.addColorStop(0, "#f4ffff77");
  haze.addColorStop(1, "#d5ffff00");
  vapor.fillStyle = haze;
  vapor.fillRect(0, 0, 128, 128);
  let w, h, scale, shore;
  let artWidth, artHeight, artX, artY;
  let tick = 0;
  let last = 0;
  let frame;
  let nextDrop = 0;

  function size() {
    w = view.innerWidth;
    h = view.innerHeight;
    shore = h * .625;
    scale = Math.min(w / 1920, h / 1080);
    artWidth = Math.max(w, h * 1672 / 941);
    artHeight = artWidth * 941 / 1672;
    artX = (w - artWidth) * (w / h <= 1.25 ? .61 : .55);
    artY = (h - artHeight) * .625;
    fox.place(artX, artY, artWidth / 1672);
    const ratio = Math.min(1.3, view.devicePixelRatio, 2050 / w);
    surface.width = grove.width = Math.ceil(w * ratio);
    surface.height = Math.ceil((h - shore) * ratio);
    current?.resize(surface.width, surface.height);
    lights.resize(surface.width, surface.height, ratio, shore);
    grove.height = Math.ceil(h * ratio);
    water.setTransform(ratio, 0, 0, ratio, 0, -shore * ratio);
    air.setTransform(ratio, 0, 0, ratio, 0, 0);
    if (reduceMotion.matches) paint(0);
  }

  function shimmer() {
    for (let i = 0; i < 220; i++) {
      const z = (i * .618034) % 1;
      const x = ((i * .37477) % 1) * w;
      const y = shore + z * z * h * .29;
      const phase = tick * (1.5 + z) + i;
      const power = Math.max(0, Math.sin(phase + 7 * Math.cos(i))) ** 5;
      const length = (6 + 19 * z) * scale;
      water.globalAlpha = power * (.67 - .48 * z);
      water.fillStyle = i % 3 ? "#ffefb5" : "#c4fff5";
      water.beginPath();
      water.ellipse(x + length * Math.cos(phase), y + z * Math.sin(phase), length * power, .75 * scale, 0, 0, 2 * Math.PI);
      water.fill();
    }
    if (tick > nextDrop) {
      ripples.push({x: w * Math.random(), y: shore + h * (.015 + .23 * Math.random()), start: tick, strength: .35});
      nextDrop = tick + .6 + Math.random() * 2;
    }
    for (let i = ripples.length - 1; i >= 0; i--) {
      const r = ripples[i];
      const age = (tick - r.start) / 2.1;
      if (age > 1) {
        ripples.splice(i, 1);
        continue;
      }
      for (const delay of [0, .09, .19]) {
        if (age < delay) continue;
        const radius = Math.sqrt(age - delay) * scale * 216;
        water.globalAlpha = r.strength * (1 - age) * .61;
        water.lineWidth = Math.max(.75, 2 * scale * (1 - age));
        water.strokeStyle = "#ffedba";
        water.beginPath();
        water.ellipse(r.x, r.y, radius, radius * .17, 0, 0, 2 * Math.PI);
        water.stroke();
      }
    }
    water.globalAlpha = 1;
  }

  function waterfallMist() {
    // Position fine ribbons of falling spray in the gorge, beneath the canopy.
    air.save();
    air.translate(artX, artY);
    air.scale(artWidth / 1672, artHeight / 941);
    air.strokeStyle = "#e3f6ff";
    air.lineCap = "round";
    for (let i = 0; i < 84; i++) {
      const phase = (tick * (.41 + .1 * (i % 4)) + i * .618) % 1;
      const x = 711 + (i * 19 % 67) - 49 * Math.sin(phase * 1.24);
      const y = 98 + 300 * phase ** 1.5;
      air.globalAlpha = .23 * Math.sin(Math.PI * phase);
      air.lineWidth = 1 + 1.8 * (i % 3);
      air.beginPath();
      air.moveTo(x, y);
      air.lineTo(x - 4 * (1 - phase), y + 40 * phase);
      air.stroke();
    }
    for (let i = 0; i < 18; i++) {
      const p = (tick * .125 + .618 * i) % 1;
      air.globalAlpha = .34 * Math.sin(p * Math.PI);
      const r = 40 + 80 * p;
      const x = 613 + i * 11 - p * 110;
      const y = 464 - p * 108 + 26 * Math.sin(i);
      air.drawImage(mist, x - r, y - r, r * 2.4, r * 1.6);
    }
    // Changing light as the canopy sways. Only the air below the branches
    // catches the rays, so the roots and bank retain their dark values.
    const sun = air.createRadialGradient(372, 96, 6, 548, 333, 504);
    sun.addColorStop(0, "#ffda80");
    sun.addColorStop(1, "#ffe8ac00");
    air.fillStyle = sun;
    air.globalCompositeOperation = "screen";
    for (let i = 0; i < 7; i++) {
      const d = Math.cos(tick * .41 + i * 3);
      const x = 154 + i * 44;
      const end = x + 127 + i * 44 + d * 17;
      air.globalAlpha = .051 + d * .034;
      air.beginPath();
      air.moveTo(x, 140);
      air.lineTo(x + 17, 140);
      air.lineTo(end + 56, 640);
      air.lineTo(end, 640);
      air.fill();
    }
    air.restore();
  }

  function flight(time) {
    const trail = trails.get(view);
    if (!trail) return;
    const {a, b, color, start, duration, turn} = trail;
    const age = (time - start) / duration;
    if (age >= 1.48) {
      trails.delete(view);
      return;
    }
    const lift = (turn ? 65 : 127) * scale + Math.abs(b.x - a.x) * .08;
    air.save();
    air.globalCompositeOperation = "lighter";
    for (let i = 0; i < 80; i++) {
      const t = age - i * .006;
      if (t < 0 || t > 1) continue;
      const energy = (1 - i / 80) ** 2;
      const x = a.x + (b.x - a.x) * t;
      const y = a.y + (b.y - a.y) * t - 4 * lift * t * (1 - t);
      const spread = i * scale * .24;
      const r = (turn ? 14 : 21) * scale;
      air.globalAlpha = energy * .74;
      air.fillStyle = color;
      air.beginPath();
      air.arc(x, y, r * (.06 + energy * .14), 0, Math.PI * 2);
      air.fill();
      air.drawImage(speck, x - r + spread * Math.cos(i * 2), y - r + spread * Math.sin(i * 5), r * 2, r * 2);
      if (!i) air.drawImage(speck, x - 4 * r, y - 4 * r, r * 8, r * 8);
    }
    air.restore();
  }

  function drift() {
    for (const mote of motes) {
      const p = tick * (.34 + mote.depth * .28) + mote.seed;
      const x = (mote.x + tick * .004) % 1 * w + scale * 42 * Math.sin(p);
      const y = ((mote.y + tick * .009) % 1) * shore + scale * 19 * Math.cos(p * 1.7);
      const radius = (5 + 16 * mote.depth) * scale;
      air.globalAlpha = .36 + .34 * Math.sin(p * 3);
      air.drawImage(speck, x - radius, y - radius, radius * 2, radius * 2);
    }
    air.globalAlpha = 1;
    for (let i = 0; i < 9; i++) {
      const phase = (tick * (.039 + i * .0019) + i * .382) % 1;
      const fall = Math.min(1, phase / .72);
      const sway = fall * 16 + i;
      const drift = Math.max(0, phase - .72) / .28;
      const x = w * (.77 * ((i * .719) % 1) + .2 * fall) + (Math.cos(sway) * 58 + drift * 49) * scale;
      const bottom = shore + h * (.031 + .19 * ((i * .593) % 1));
      const y = bottom * (fall * 1.09 - .09) + scale * (9 * Math.sin(sway * 2) + 12 * drift);
      const depth = scale * (.33 + .095 * i);
      if (drift && !landed.has(i)) {
        if (drift < .075) ripples.push({x, y, start: tick, strength: .48});
        landed.add(i);
      }
      if (!drift) landed.delete(i);
      air.save();
      air.translate(x, y);
      const flat = easeBetween(.982, 1, fall);
      air.scale(depth, depth * (1 - .71 * flat));
      air.rotate(Math.sin(sway) * .88 + i + drift * .66);
      air.scale(1, Math.cos(fall * 13 + i) * (1 - flat) + flat);
      air.globalAlpha = Math.min(.95, (1 - phase) * 8);
      air.fillStyle = maple;
      air.fill(leaf);
      air.strokeStyle = "#ffc462aa";
      air.lineWidth = .72;
      air.beginPath();
      for (const [u, v] of [[-11,-1], [-7,-8], [0,-12], [9,-9], [11,0]]) {
        air.moveTo(0, 6);
        air.lineTo(u, v);
      }
      air.stroke();
      air.restore();
    }
  }

  function paint(time) {
    if (view.closed || doc.body.hasAttribute("data-paused")) return;
    if (!reduceMotion.matches) frame = view.requestAnimationFrame(paint);
    if (time && time - last < 15.5) return;
    if (time && last) tick += Math.min(.3, (time - last) / 1000);
    last = time;
    water.clearRect(0, shore, w, h - shore);
    air.clearRect(0, 0, w, h);
    const state = fox.paint(tick);
    const flowing = current?.paint(tick, artX, artY - shore, artWidth / 1672, w, h - shore, scale, ripples);
    lights.paint(tick, scale, ripples);
    if (!reduceMotion.matches) {
      if (flowing) shoal(water, tick, artX, artY, artWidth / 1672);
      waterfallMist();
      drift();
      shimmer();
      moths(air, state, tick, artX, artY, artWidth / 1672, speck);
      flight(time);
    }
  }

  doc.addEventListener("pointerdown", event => {
    if (event.target.closest("button, #scroll, dialog, #tools") || reduceMotion.matches) return;
    const x = (event.clientX - artX) * 1672 / artWidth;
    const y = (event.clientY - artY) * 941 / artHeight;
    if (x > 795 && y < 535 && (y > 240 || (x > 1260 && y > 130) || x > 1450)) fox.stir(tick);
  });
  if (view === window) {
    createRipple = (x, y) => {
      if (!reduceMotion.matches) ripples.push({x, y, start: tick, strength: .85});
    };
    doc.addEventListener("pointerdown", event => {
      if (event.clientY > shore && !event.target.closest("button, #scroll, dialog, #tools")) {
        createRipple(event.clientX, event.clientY);
        waterDrop(event.clientX / w * 2 - 1);
      }
    });
  }
  view.addEventListener("resize", size);
  function refresh() {
    if (!view.closed && reduceMotion.matches) lights.paint(tick, scale, ripples);
  }
  const orderChanges = new view.MutationObserver(refresh);
  orderChanges.observe(doc.getElementById("lanterns"), {childList: true});
  const reset = () => {
    view.cancelAnimationFrame(frame);
    last = 0;
    paint(0);
  };
  doc.addEventListener("scene-pause", reset);
  reduceMotion.addEventListener("change", reset);
  view.addEventListener("pagehide", () => {
    orderChanges.disconnect();
    reduceMotion.removeEventListener("change", reset);
  }, {once: true});
  size();
  paint(0);
}

function burst(id, text, delay = 0) {
  const raft = document.querySelector('.float[data-id="' + id + '"] .raft');
  if (!raft || reduceMotion.matches) return;
  if (delay) {
    setTimeout(() => {
      if (raft.isConnected) burst(id, text);
    }, delay);
    return;
  }
  const rect = raft.getBoundingClientRect();
  createRipple(rect.left + rect.width / 2, rect.bottom, id);
  const count = document.body.classList.contains("moonlit") ? 0 : 16;
  for (let i = 0; i < count; i++) {
    const spark = document.createElement("i");
    spark.className = "spark";
    spark.style.left = (Math.random() * 100) + "%";
    spark.style.bottom = (Math.random() * 90) + "%";
    raft.append(spark);
    const distance = 4 + Math.random() * 9;
    spark.animate([
      {opacity: 0, transform: "scale(.1)"},
      {opacity: 1, offset: .2},
      {opacity: 0, transform: `translate(${(Math.random() - .5) * 8}rem, -${distance}rem) scale(.3)`},
    ], {duration: 780 + 680 * Math.random(), easing: "ease-out"}).onfinish = () => spark.remove();
  }
  if (text) {
    const note = document.createElement("strong");
    note.className = "delta";
    note.textContent = text;
    raft.append(note);
    note.animate([
      {opacity: 0, transform: "translateY(2rem)"},
      {opacity: 1, offset: .15},
      {opacity: 1, offset: .7},
      {opacity: 0, transform: "translateY(-7rem)"},
    ], 1600).onfinish = () => note.remove();
  }
}

// Layered currents and resonant bell partials, activated by user gesture.
let audio;
let master;
const buses = {};
function mixChannel(input) {
  const level = input.value + "%";
  input.nextElementSibling.value = level;
  input.setAttribute("aria-valuetext", level);
  const bus = buses[input.dataset.bus];
  if (bus) bus.gain.setTargetAtTime((input.valueAsNumber / 100) ** 2, audio.currentTime, .025);
}

function waterfall() {
  audio = new AudioContext();
  master = audio.createGain();
  master.gain.value = volumeGain();
  master.connect(audio.destination);
  for (const input of document.querySelectorAll("[data-bus]")) {
    const channel = audio.createGain();
    channel.gain.value = (input.valueAsNumber / 100) ** 2;
    channel.connect(master);
    buses[input.dataset.bus] = channel;
  }
  // Short, quiet returns from the rocky banks.
  for (const [seconds, position, level] of [[.15, -.61, .16], [.29, .69, .08]]) {
    const echo = audio.createDelay();
    const pan = audio.createStereoPanner();
    const attenuation = audio.createGain();
    echo.delayTime.value = seconds;
    pan.pan.value = position;
    attenuation.gain.value = level;
    master.connect(echo).connect(pan).connect(attenuation).connect(audio.destination);
  }
  // Stagger the loops so the broad near current and the fine spray on
  // the far bank swell independently. Keep the high band well back.
  for (const [hz, gain, position, seconds] of [
    [282, .39, -.33, 11], [687, .175, .48, 9], [1660, .078, -.16, 7], [4560, .013, .35, 5]
  ]) {
    const buffer = audio.createBuffer(1, audio.sampleRate * seconds, audio.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    // Soft, individually decaying air pockets among the rocks.
    if (hz < 1000) {
      for (let t = .1; t < seconds - .24; t += .07 + Math.random() * .64) {
        const f = hz * (.65 + Math.random() * .72);
        const amp = .026 + .134 * Math.random() ** 3;
        const start = Math.floor(t * audio.sampleRate);
        for (let j = 0; j < audio.sampleRate * .22; j++) {
          const u = j / audio.sampleRate;
          samples[start + j] += amp * Math.sin(2*Math.PI*f*u*(1+.94*u)) *
            (1-Math.exp(-u*100))*Math.exp(-u*31);
        }
      }
    }
    const source = audio.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const filter = audio.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = hz;
    filter.Q.value = .72;
    const volume = audio.createGain();
    volume.gain.setValueAtTime(0, audio.currentTime);
    volume.gain.linearRampToValueAtTime(gain, audio.currentTime + 1.45);
    const swell = audio.createOscillator();
    swell.frequency.value = .07 + Math.random() * .13;
    const depth = audio.createGain();
    depth.gain.value = gain * .125;
    swell.connect(depth).connect(volume.gain);
    const pan = audio.createStereoPanner();
    pan.pan.value = position;
    source.connect(filter).connect(volume).connect(pan).connect(buses.ambience);
    source.start();
    swell.start();
  }
  buildWeatherAudio();
  // Look ahead on the audio clock. Music also works in reduced motion.
  let scheduled = 0;
  setInterval(() => {
    if (audio.state !== "running") return;
    const now = audio.currentTime;
    shrineSound(Math.max(scheduled, now), now + .55);
    scheduled = now + .55;
  }, 160);
}

function waterDrop(position) {
  if (!audio || audio.state !== "running") return;
  const pan = audio.createStereoPanner();
  pan.pan.value = position * .76;
  pan.connect(buses.effects);
  const pitch = .955 + Math.random() * .09;
  // A rounded impact, one rising cavity resonance and a much smaller
  // returning bead. The low note decays into the current.
  for (const [hz, end, when, level, attack, duration] of [
    [173, 148, 0, .084, .009, .29],
    [346, 583, .008, .174, .006, .203],
    [616, 837, .119, .041, .007, .18],
    [293.66, 293.66, .025, .056, .039, .96]
  ]) {
    const bubble = audio.createOscillator();
    const volume = audio.createGain();
    const start = audio.currentTime + when;
    bubble.frequency.setValueAtTime(hz * pitch, start);
    bubble.frequency.setTargetAtTime(end * pitch, start, .03);
    volume.gain.setValueAtTime(0, start);
    volume.gain.linearRampToValueAtTime(level, start + attack);
    volume.gain.exponentialRampToValueAtTime(.0001, start + duration);
    bubble.connect(volume).connect(pan);
    bubble.start(start);
    bubble.stop(start + duration);
  }
}

let lastVolume = 70;
let hideVolume;
function volumeGain() {
  return .35 * ($("#volume").valueAsNumber / 70) ** 2;
}

function showLevel(level) {
  const slider = $("#volume");
  slider.value = level;
  slider.setAttribute("aria-valuetext", level + "%");
  $(".volume output").value = level + "%";
  if (level) lastVolume = level;
  if (master) master.gain.setTargetAtTime(volumeGain(), audio.currentTime, .022);
}

function adjustVolume() {
  const level = $("#volume").valueAsNumber;
  showLevel(level);
  const button = $('[data-action="audio"]');
  if ((level > 0) !== (button.getAttribute("aria-pressed") === "true")) toggleAudio(button, false);
}

async function toggleAudio(button, announce = true) {
  const enabled = button.getAttribute("aria-pressed") !== "true";
  try {
    if (enabled && !$("#volume").valueAsNumber) showLevel(lastVolume);
    if (!audio) waterfall();
    button.setAttribute("aria-pressed", String(enabled));
    button.setAttribute("aria-label", enabled ? "Mute sound" : "Enable sound");
    button.innerHTML = icon(enabled ? "volume" : "mute");
    $("#sound").classList.add("adjusting");
    clearTimeout(hideVolume);
    hideVolume = setTimeout(() => $("#sound").classList.remove("adjusting"), 3000);
    if (enabled) {
      await audio.resume();
      if (announce) chime("turn");
    } else await audio.suspend();
  } catch {
    button.setAttribute("aria-pressed", "false");
    button.setAttribute("aria-label", "Enable sound");
    button.innerHTML = icon("mute");
    notify("Audio is unavailable in this browser.");
  }
}

function chime(type, delay = 0) {
  if (!audio || audio.state !== "running") return;
  if((type==="turn"||type==="round")&&document.body.classList.contains("moonlit")){
    // A clear strike, a very slight beat in the bronze and a slow decay.
    const pitch=type==="round"?246.94:329.63;
    const spatial=audio.createStereoPanner();
    spatial.pan.value=.35;spatial.connect(buses.effects);
    const now=audio.currentTime+delay/1000;
    for(const [ratio,level,ring] of [[1,.17,4.3],[1.005,.071,3.8],[2.018,.079,2.5],[2.74,.028,1.53],[4.17,.023,.93],[5.48,.014,.28]]){
      const note=audio.createOscillator(),env=audio.createGain();
      note.frequency.setValueAtTime(pitch*ratio,now);
      env.gain.setValueAtTime(0,now);
      env.gain.linearRampToValueAtTime(level,now+.008);
      env.gain.exponentialRampToValueAtTime(.0001,now+ring);
      note.connect(env).connect(spatial);note.start(now);note.stop(now+ring);
    }
    return;
  }
  const pitch = {turn: 523, target: 784, round: 349, hit: 156, spell: 659, back: 392, touch: 1175}[type];
  const duration = type === "target" ? .85 : 2.8;
  for (const [ratio, gain] of [[1, .29], [2.01, .09], [2.74, .038], [4.08, .022]]) {
    const tone = audio.createOscillator();
    const envelope = audio.createGain();
    const start = audio.currentTime + delay / 1000;
    tone.frequency.value = pitch * ratio;
    tone.connect(envelope).connect(buses.effects);
    envelope.gain.setValueAtTime(0, start);
    envelope.gain.linearRampToValueAtTime(gain, start + .012);
    envelope.gain.exponentialRampToValueAtTime(.0001, start + duration / Math.sqrt(ratio));
    tone.start(start);
    tone.stop(start + duration);
  }
}

// Let the phrases breathe independently of the fox.
// Each note decays on its own. Suspending the audio context also mutes tails.
function shrineSound(before, after) {
  const bar = Math.floor(after / 39);
  for(const [at,note,position] of [
    [1.27,293.66,-.28],[1.82,440,.12],[2.87,587.33,.43],
    [4.76,659.25,-.42],[5.33,880,.29],[5.78,1174.66,.38],
    [13.33,493.88,-.42],[14.31,440,.05],[16.84,329.63,.32],[17.46,293.66,-.19],
    [25.52,220,-.51],[26.14,293.66,.18],[27.8,440,.35],[31.62,329.63,-.3],
  ]){
    // Alternate low echoes, spaces and answering phrases across the banks.
    const phrase = Math.floor(at / 11);
    const variant = (bar * 3 + phrase * 2) % 7;
    const stretch = 1 + .077 * Math.sin(bar * 2.34);
    const start = bar * 39 + at * stretch + .09 * Math.sin(at * bar);
    if(start <= before || start > after)continue;
    if(variant === 6 || (variant === 3 && at > 4 && at < 6))continue;
    const hz = note * (variant === 1 || variant === 5 ? .5 : 1);
    const pan=audio.createStereoPanner();
    pan.pan.value=bar % 2 ? -position : position;
    pan.connect(buses.music);
    for(const [harmonic,strength,decay] of [[1,.135,3.67],[2.008,.051,1.35],[3.016,.031,.8],[4.076,.009,.46]]){
      const osc=audio.createOscillator(),amp=audio.createGain();
      osc.frequency.setValueAtTime(hz*harmonic*1.004,start);
      osc.frequency.exponentialRampToValueAtTime(hz*harmonic,start+.134);
      amp.gain.setValueAtTime(0,start);
      amp.gain.linearRampToValueAtTime(strength,start+.013);
      amp.gain.exponentialRampToValueAtTime(.0001,start+decay);
      osc.connect(amp).connect(pan);
      osc.start(start);osc.stop(start+decay);
    }
  }
}

// Filtered air in the canopy and a finer patter at the waterline.
// The controller alone owns the audio graph, including for a second screen.
let weatherMix;
function buildWeatherAudio(){
  function layer(hz,pan,seconds,drops){
    const buffer=audio.createBuffer(1,audio.sampleRate*seconds,audio.sampleRate);
    const data=buffer.getChannelData(0);
    let tail=0;
    for(let i=0;i<data.length;i++){
      if(drops&&Math.random()<52/audio.sampleRate)tail=Math.random()**3;
      tail*=Math.exp(-134/audio.sampleRate);
      data[i]=(2*Math.random()-1)*(.28+tail);
    }
    const loop=audio.createBufferSource(),filter=audio.createBiquadFilter();
    const volume=audio.createGain(),panner=audio.createStereoPanner();
    loop.loop=true;loop.buffer=buffer;
    filter.type="bandpass";filter.frequency.value=hz;filter.Q.value=.74;
    volume.gain.value=0;panner.pan.value=pan;
    loop.connect(filter).connect(volume).connect(panner).connect(buses.weather);
    loop.start();
    return volume.gain;
  }
  const wind=layer(585,.23,7,false),left=layer(1760,-.68,9,true),right=layer(3270,.57,11,true);
  let last=-1;
  weatherMix=(rain,breeze)=>{
    if(audio.state!=="running"||audio.currentTime-last<.14)return;
    last=audio.currentTime;
    wind.setTargetAtTime(.28*breeze+.065*rain,last,.63);
    left.setTargetAtTime(.24*rain,last,.32);
    right.setTargetAtTime(.127*rain,last,.39);
  };
}

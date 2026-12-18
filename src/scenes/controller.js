"use strict";

// Cues describe changes already visible in two consecutive room revisions.
// Missing history, initial loads and room switches need no catch-up effects.
function sceneCues(previous, view) {
  if (!previous || previous.encounter !== view.encounter ||
      previous.phase !== "fight" || view.phase !== "fight" ||
      view.revision !== previous.revision + 1) return [];

  const cues = [];
  const before = new Map(previous.rows.map(row => [row.id, row]));
  if (previous.round !== view.round) cues.push({kind:"round", round:view.round});
  if (previous.acting !== view.acting && previous.acting != null && view.acting != null &&
      view.rows.some(row => row.id === previous.acting) && view.rows.some(row => row.id === view.acting)) {
    cues.push({kind:"turn", from:previous.acting, id:view.acting});
  }
  for (const row of view.rows) {
    const prior = before.get(row.id);
    if (!prior || prior.masked || row.masked || row.kind !== "Enemy" ||
        row.hp == null || prior.hp == null || row.hp === prior.hp) continue;
    const kind = row.hp === 0 ? "fall" : prior.hp === 0 ? "revive" : row.hp < prior.hp ? "damage" : "heal";
    cues.push({kind, id:row.id});
  }
  return cues;
}

// The controller contains no rendering code. A scene binds its controls and
// effects here, then receives only the projected state sent by Roundtable.
function connectCombatScene({onConnect, onView, onPause, onReply, onTarget, onCue}) {
  let port, view, serial, target = null, pending = null, paused = false;
  let lastTurn = -Infinity;

  function receive({data}) {
    switch (data.type) {
      case "view": {
        const previous = view;
        view = data.view;
        serial = data.serial;
        const fresh = !previous || view.encounter !== previous.encounter;
        if (fresh) {
          target = data.target ?? null;
          lastTurn = -Infinity;
        }
        if (!view.rows.some(row => row.id === target && !row.masked)) target = null;
        onView(view, {previous, fresh});
        if (!paused && onCue) for (const cue of sceneCues(previous, view)) onCue(cue);
        break;
      }
      case "pause":
        paused = data.paused;
        onPause?.(paused);
        break;
      case "reply": {
        const submitted = pending;
        pending = null;
        onReply?.(data.error, submitted);
        break;
      }
    }
  }

  function connect(event) {
    if (event.source !== window.parent || event.data?.type !== "connect" || !event.ports.length) return;
    window.removeEventListener("message", connect);
    port = event.ports[0];
    port.onmessage = receive;
    onConnect?.(event.data.preferences);
    port.postMessage({type:"ready"});
  }
  window.addEventListener("message", connect);
  window.addEventListener("pagehide", () => port?.close(), {once:true});

  return {
    get view() { return view; },
    get target() { return target; },
    get pending() { return pending; },
    setTarget(id) {
      if (!view || paused || (id !== null && !view.rows.some(row => row.id === id && !row.masked))) return false;
      if (target === id) return true;
      target = id;
      port.postMessage({type:"target", encounter:view.encounter, id:target});
      onTarget?.(target);
      return true;
    },
    request(action, id, amount, detail) {
      if (!view || paused || pending || (view.busy && action !== "answer") || !sceneCanRequest(view, action, id, amount, detail)) return false;
      if (action === "next") {
        const now = performance.now();
        if (now - lastTurn < 550) return false;
        lastTurn = now;
      }
      pending = {action, id, detail};
      port.postMessage({type:"request", serial, action, id, amount, detail});
      return true;
    },
    setWallpaper(enabled) {
      port?.postMessage({type:"wallpaper", enabled});
    },
    savePreferences(values) {
      port?.postMessage({type:"preferences", values});
    }
  };
}

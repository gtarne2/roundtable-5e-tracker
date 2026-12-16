"use strict";

// Built-in renderers get a private port and a limited view, never a room lease.
// Classic keeps polling and owns all mutations while the dialog is open.
window.roundtableScenes = (() => {
  const registry = /* built-in scenes */[];
  function connect({settings, anchor, role, project, dispatch}) {
    const key = "roundtable-scene-" + role;
    const group = document.createElement("fieldset");
    group.id = "scene-settings";
    group.className = settings.querySelector("fieldset").className;
    group.innerHTML = '<legend>Combat scene</legend><div><select aria-label="Combat scene"></select><button type="button">Open scene</button></div>';
    settings.querySelector("fieldset").before(group);
    const choice = group.querySelector("select");
    choice.add(new Option("Classic", ""));
    for (const scene of registry) choice.add(new Option(scene.name, scene.id));
    try { choice.value = localStorage.getItem(key) || ""; } catch {}
    if (choice.selectedIndex < 0) choice.selectedIndex = 0;
    const shortcut = document.createElement("button");
    shortcut.type = "button";
    shortcut.id = "scene-open";
    anchor.before(shortcut);
    const dialog = document.createElement("dialog");
    dialog.id = "combat-scene";
    document.body.append(dialog);
    let port, selection, serial = 0, previous, pending = false, available = false, timer;
    const send = message => port?.postMessage(message);
    function close() {
      clearTimeout(timer);
      port?.close();
      port = previous = null;
      dialog.close();
      dialog.replaceChildren();
      dialog.removeAttribute("data-wallpaper");
    }
    function update(enabled = available) {
      available = enabled;
      if (!enabled) selection = null;
      shortcut.hidden = !choice.value;
      if (shortcut.textContent !== choice.selectedOptions[0].text) shortcut.textContent = choice.selectedOptions[0].text;
      shortcut.disabled = group.querySelector("button").disabled = !enabled || !choice.value;
      if (!enabled && dialog.open) close();
      if (!port) return;
      const view = project();
      if (selection && (selection.encounter !== view.encounter || !view.rows.some(row => row.id === selection.id))) selection = null;
      const signature = JSON.stringify(view);
      if (signature === previous) return;
      previous = signature;
      send({type:"view", serial:++serial, view, target:selection?.id});
    }
    async function receive(event) {
      const data = event.data;
      if (event.target !== port || !data) return;
      if (data.type === "wallpaper") {
        dialog.toggleAttribute("data-wallpaper", data.enabled === true);
        return;
      }
      if (data.type === "target") {
        const view = project();
        if (view.encounter === data.encounter) {
          selection = view.rows.some(row => row.id === data.id) ? {encounter:view.encounter, id:data.id} : null;
        }
        return;
      }
      if (data.type === "preferences") {
        const prefs = JSON.stringify(data.values);
        if (prefs?.length < 1024) {
          try { localStorage.setItem(key + "-" + choice.value, prefs); } catch {}
        }
        return;
      }
      if (data.type !== "request") return;
      if (pending) return send({type:"reply", error:"Waiting for the room to confirm the previous change."});
      update();
      const reply = port;
      let error;
      if (data.serial !== serial) error = "The order changed. Check the new turn and try again.";
      else {
        pending = true;
        try {
          const result = await dispatch(data.action, data.id, data.amount);
          if (result === "classic") close();
          else if (!result) error = "Change declined. Check the dashboard and try again.";
        } catch {
          error = "No confirmation from the room. Check Classic before retrying.";
        } finally {
          pending = false;
          update();
        }
      }
      if (reply === port) send({type:"reply", error});
    }
    function open() {
      const scene = registry.find(item => item.id === choice.value);
      if (!scene || !available || dialog.open) return;
      settings.close();
      const frame = document.createElement("iframe");
      frame.title = scene.name;
      frame.sandbox = "allow-scripts";
      const exit = document.createElement("button");
      exit.type = "button";
      exit.className = "scene-exit";
      exit.textContent = "‹ Classic";
      exit.onclick = close;
      const loading = document.createElement("div");
      loading.className = "scene-loading";
      loading.textContent = "Opening " + scene.name + "…";
      dialog.setAttribute("aria-label", scene.name);
      dialog.append(loading, exit);
      dialog.showModal();
      timer = setTimeout(() => loading.textContent = "Scene unavailable. Return to Classic to continue.", 20000);
      frame.onload = () => {
        if (!frame.isConnected || port) return;
        const channel = new MessageChannel();
        channel.port1.onmessage = event => {
          if (event.data?.type !== "ready" || !frame.isConnected) return;
          port = channel.port1;
          clearTimeout(timer);
          loading.remove();
          port.onmessage = receive;
          update();
          frame.focus();
        };
        let preferences;
        try { preferences = JSON.parse(localStorage.getItem(key + "-" + scene.id)); } catch {}
        frame.contentWindow.postMessage({type:"connect", preferences}, "*", [channel.port2]);
      };
      const bytes = Uint8Array.from(atob(scene.html), c => c.charCodeAt(0));
      frame.srcdoc = new TextDecoder().decode(bytes);
      dialog.prepend(frame);
    }
    choice.onchange = () => {
      try { localStorage.setItem(key, choice.value); } catch {}
      update();
    };
    dialog.onclose = () => { if (!dialog.open && dialog.childElementCount) close(); };
    dialog.oncancel = event => { event.preventDefault(); close(); };
    group.querySelector("button").onclick = shortcut.onclick = open;
    update(false);
    return {update};
  }
  return {connect};
})();

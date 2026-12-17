"use strict";

// Private controls live in the owning document. In particular, an iframe message
// can open the player's controls but cannot pick an action, roll or answer for them.
function sceneFolio() {
  const dialog = document.createElement("dialog");
  dialog.id = "scene-folio";
  dialog.setAttribute("aria-labelledby", "folio-title");
  dialog.innerHTML = '<header><h2 id="folio-title"></h2><button type="button" aria-label="Close panel">×</button></header><div class="folio-body"></div><p role="status"></p>';
  document.body.append(dialog);
  const body = dialog.querySelector(".folio-body");
  const status = dialog.querySelector("[role=status]");
  const restored = [];
  let refresh, observer, encounter;
  function borrow(node, destination = body) {
    if (!node) return;
    // Preserve form drafts, attached event handlers, and exact sibling order.
    const mark = document.createComment("scene");
    node.before(mark);
    destination.append(node);
    restored.push(() => mark.replaceWith(node));
  }
  function clear() {
    observer?.disconnect();
    observer = refresh = null;
    while (restored.length) restored.pop()();
    body.replaceChildren();
    status.textContent = "";
  }
  function close() {
    clear();
    if (dialog.open) dialog.close();
  }
  function show(title, id, build) {
    clear();
    encounter = id;
    dialog.querySelector("h2").textContent = title;
    try {
      refresh = build({body, borrow, close, status, onClose:fn=>restored.push(fn)});
      const messages = ["encounter-status","dm-initiative-status","party-encounter-note"].map(id=>document.getElementById(id))
        .concat(document.querySelector(".party-feedback")).filter(Boolean);
      observer = new MutationObserver(records => {
        const line = records.at(-1).target.textContent;
        if (status.textContent !== line) status.textContent = line;
      });
      for (const node of messages) observer.observe(node,{childList:true, subtree:true, characterData:true});
      refresh?.();
      if (!dialog.open) dialog.showModal();
      body.scrollTop = 0;
    } catch (error) {
      close();
      throw error;
    }
  }
  dialog.querySelector("button").onclick = close;
  dialog.oncancel = event => { event.preventDefault(); close(); };
  dialog.onclose = () => { if (!dialog.open) clear(); };
  dialog.onclick = event => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) close();
  };
  function update(id) {
    if (!dialog.open) return;
    if (id !== encounter) return close();
    try { refresh?.(); }
    catch (error) {
      // A stale panel must never interrupt the shared room poll.
      console.error("Could not refresh the scene controls",error);
      clear();
      status.textContent = "These controls could not refresh. Close this panel and check Classic.";
    }
  }
  function replies(id, nodes) {
    show("At the table", id, ({body, borrow}) => {
      const empty = document.createElement("p");
      empty.textContent = "All caught up.";
      body.append(empty);
      for (const node of nodes) borrow(node);
      return () => { empty.hidden = nodes.some(node => !node.hidden); };
    });
  }
  function history(id, events, title) {
    show(title, id, ({body}) => {
      let prior;
      return () => {
        const rows = events().slice(-40).reverse();
        const signature = JSON.stringify(rows);
        if (signature === prior) return;
        prior = signature;
        const list = document.createElement("ol");
        list.className = "folio-log";
        for (const {round,label} of rows) {
          const li = document.createElement("li");
          const when = document.createElement("small");
          when.textContent = round ? "R" + round : "·";
          li.append(when, label);
          list.append(li);
        }
        body.replaceChildren(rows.length ? list : "No activity yet.");
      };
    });
  }
  return {show, close, update, replies, history};
}

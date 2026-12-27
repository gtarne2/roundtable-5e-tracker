"use strict";

// R125: a scene that declares `letters` shows Roundtable's own prompt cards and
// dialogs as letters. The host reads the real controls into a plain description
// (text, choices, ticks, numbers), and an answer from the frame sets or presses
// the exact control it names. Validation, rules and room writes stay with the
// sheet or dashboard code that owns the control. A dialog the sheet opens while
// such a scene is up is kept open but hidden ("ghosted"), so the modal scene
// stays on top and the letter stands in for it.
// `plain` names parts of a form a letter leaves out (settings, rules text, rarely used
// fields): the letter keeps only what a turn needs, and the form keeps its defaults. A left-out
// part with `data-brief` still says that one short line.
// A source reads one kind of card: `title` replaces its heading (or works one out from the card),
// `also` adds the lines of nodes kept elsewhere, and `lines` marks a card with nothing to press,
// which the reader can set aside until the sheet takes it down.
function sceneLetters({sources, plain = "", active, changed}) {
  const ghosts = new Set();
  const read = new Map();
  const aside = new Set();
  let driving = 0, timer = 0;
  const hash = text => {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
    return (h >>> 0).toString(36);
  };
  const clean = text => String(text || "").replace(/\s+/g, " ").trim();
  const CONTROL = "button,select,input,textarea,details";
  function shown(node, root) {
    for (let n = node; n && n !== root.parentElement; n = n.parentElement) {
      if (n.hidden || n.getAttribute?.("aria-hidden") === "true") return false;
      if (n.tagName === "DETAILS" && n !== node && !n.open && !node.closest("summary")) return false;
      if (n.style?.display === "none" || n.ownerDocument.defaultView.getComputedStyle(n).display === "none") return false;
    }
    return true;
  }
  function label(control) {
    const own = control.labels?.[0];
    if (own) {
      const copy = own.cloneNode(true);
      copy.querySelectorAll(CONTROL + ",option").forEach(node => node.remove());
      const text = clean(copy.textContent);
      if (text) return text;
    }
    return clean(control.getAttribute("aria-label") || control.placeholder || control.title || control.name || "");
  }
  // One letter: its title and items in reading order, with each control under a key.
  function describe(root, kind, id, {title:given = "", also = [], lines = false} = {}) {
    const named = typeof given === "function" ? given(root) : given;
    const items = [], nodes = new Map();
    let title = named, line = null, count = 0;
    const heading = named ? null : root.matches("dialog") ? root.querySelector("h1,h2,h3") : root.querySelector(":scope > strong, :scope > h2, :scope > h3, :scope > h4, :scope > p > strong, :scope > span > strong, :scope > .dm-area-head");
    if (heading && shown(heading, root)) title = clean(heading.textContent);
    const put = (item, node) => { const key = item.t[0] + count++; item.k = key; nodes.set(key, node); items.push(item); line = null; };
    const text = (value, block) => {
      const words = clean(value);
      if (!words) return;
      if (!block && line) { line.x = clean(line.x + " " + words); return; }
      line = {t:"text", x:words};
      items.push(line);
      if (block) line = null;
    };
    // Inside a label, the words name the control and are not repeated as text.
    const walk = (node, named) => {
      for (const child of node.childNodes) {
        if (child.nodeType === 3) { if (!named) text(child.textContent, false); continue; }
        if (child.nodeType !== 1 || child === heading || !shown(child, root) || child.matches("script,template,style,svg,datalist,option")) continue;
        if (plain && child.matches(plain)) { text(child.dataset.brief, true); continue; }
        const tag = child.tagName;
        if (tag === "DT") text(child.textContent + ": " + (child.nextElementSibling?.textContent || ""), true);
        else if (tag === "DD") continue;
        else if (tag === "BUTTON") {
          put({t:"press", x:clean(child.textContent) || label(child), off:child.disabled, main:child.type === "submit" || /primary|accept/.test(child.className)}, child);
        } else if (tag === "SELECT") {
          put({t:"pick", x:label(child), v:child.value, off:child.disabled,
            o:[...child.options].filter(option => !option.hidden).map(option => [option.value, clean(option.textContent), option.disabled])}, child);
        } else if (tag === "TEXTAREA" || tag === "INPUT") {
          const type = tag === "TEXTAREA" ? "text" : child.type;
          if (type === "checkbox" || type === "radio") put({t:"tick", x:label(child), v:child.checked, r:type === "radio", off:child.disabled}, child);
          else if (type === "number") put({t:"num", x:label(child), v:child.value, min:child.min, max:child.max, off:child.disabled, need:child.required}, child);
          else if (["text", "search", "email", "url", "tel"].includes(type)) put({t:"write", x:label(child), v:child.value, off:child.disabled, need:child.required}, child);
        } else if (tag === "DETAILS") {
          const summary = child.querySelector(":scope > summary");
          put({t:"fold", x:clean(summary?.textContent) || "More", v:child.open}, child);
          if (child.open) walk(child);
        } else if (tag === "SUMMARY") {
          continue;
        } else if (tag === "LABEL" && child.querySelector("input,select,textarea")) {
          walk(child, true);
        } else if (child.matches("[role=img][aria-label]")) {
          text(child.getAttribute("aria-label"), true);
        } else if (!child.querySelector(CONTROL + ",[role=img][aria-label]")) {
          if (named) continue;
          if (heading && child.contains(heading)) { walk(child); continue; }
          const inline = /^(SPAN|STRONG|B|I|EM|SMALL|A|ABBR|CODE|OUTPUT|DATA|TIME)$/.test(tag);
          if (tag === "LABEL") continue;
          text(child.textContent, !inline);
        } else walk(child);
      }
    };
    for (const node of also.map(selector => document.querySelector(selector)))
      if (node && !node.hidden) for (const part of node.childElementCount ? node.children : [node]) {
        const word = part.querySelector(":scope > b");
        text(word ? word.textContent + " · " + part.textContent.slice(word.textContent.length) : part.textContent, true);
      }
    walk(root);
    if (lines) {
      const shut = document.createElement("button");
      shut.onclick = () => aside.add(id);
      put({t:"press", x:"×", off:false, main:false}, shut);
    }
    const body = {id, kind, title, items};
    return {letter:{...body, sig:hash(JSON.stringify(body))}, nodes, root};
  }
  // Prompt cards keep their identity across re-renders: the room's own ID if the
  // card carries one, otherwise the host and its heading.
  function prompts() {
    const found = [], used = new Map(), up = new Set();
    for (const {selector, kind, open, ...source} of sources()) {
      for (const card of document.querySelectorAll(selector)) {
        // A card with nothing left to press (a settled death save, say) is not a letter. An `open`
        // source also needs a button that still works: once its last choice is spent, the letter goes.
        if (!shown(card, card) || card.closest("[hidden]")
          || !source.lines && ![...card.querySelectorAll("button")].some(button => shown(button, card) && !(open && button.disabled))) continue;
        const own = card.dataset.offerId || card.dataset.id || card.dataset.call;
        const base = own || (card.parentElement?.id || selector) + ":" + hash(clean(card.querySelector("strong,h2,h3,h4,p")?.textContent || card.textContent).slice(0, 80));
        const n = (used.get(base) || 0) + 1;
        used.set(base, n);
        const id = "p:" + base + (n > 1 ? ":" + n : "");
        up.add(id);
        if (!aside.has(id)) found.push(describe(card, kind, id, source));
      }
    }
    for (const id of aside) if (!up.has(id)) aside.delete(id);
    return found;
  }
  function project() {
    read.clear();
    if (!active()) return [];
    const all = prompts();
    for (const dialog of ghosts) if (dialog.open) all.push(describe(dialog, "form", "d:" + (dialog.id || "dialog")));
    for (const entry of all) read.set(entry.letter.id, entry);
    return all.map(entry => entry.letter);
  }
  const fire = (node, ...types) => { for (const type of types) node.dispatchEvent(new Event(type, {bubbles:true})); };
  // Apply one answer, if the letter on screen is still the letter the sheet shows.
  function answer({letter, sig, key, value, cancel}) {
    project();
    const entry = read.get(letter);
    if (!entry || entry.letter.sig !== sig) return "That letter changed. Read it again.";
    if (cancel) {
      if (!entry.root.matches("dialog")) return "";
      const close = [...entry.root.querySelectorAll("button")].find(button => /^(cancel|close|×|not now)$/i.test(clean(button.textContent) || button.getAttribute("aria-label") || "") && !button.disabled);
      driving = performance.now();
      if (close) close.click(); else entry.root.close();
      return "";
    }
    const node = entry.nodes.get(key), item = entry.letter.items.find(candidate => candidate.k === key);
    if (!node || !item || item.off) return "That choice is not available.";
    driving = performance.now();
    switch (item.t) {
      case "press": {
        const form = node.form;
        if (node.type === "submit" && form && !form.noValidate && !form.checkValidity()) {
          const bad = form.querySelector(":invalid");
          return (label(bad) ? label(bad) + ": " : "") + (bad?.validationMessage || "Check the entries.");
        }
        node.click();
        return "";
      }
      case "pick": {
        const option = [...node.options].find(candidate => candidate.value === String(value) && !candidate.disabled);
        if (!option) return "That choice is not available.";
        node.value = option.value;
        fire(node, "input", "change");
        return "";
      }
      case "tick":
        if (node.checked !== Boolean(value)) node.click();
        return "";
      case "num": {
        const text = value === "" || value == null ? "" : String(Math.trunc(Number(value)));
        if (text && !Number.isFinite(Number(text))) return "Write a whole number.";
        node.value = text;
        fire(node, "input", "change");
        return "";
      }
      case "write":
        node.value = String(value ?? "").slice(0, node.maxLength > 0 ? node.maxLength : 1000);
        fire(node, "input", "change");
        return "";
      case "fold":
        node.open = !node.open;
        return "";
    }
    return "That choice is not available.";
  }
  // Refresh the scene's view after the sheet changes a card or a ghosted form.
  const soon = () => { if (!timer) timer = requestAnimationFrame(() => { timer = 0; changed(); }); };
  const watcher = new MutationObserver(soon);
  const watched = new WeakSet();
  function watch() {
    for (const {selector} of sources()) {
      const host = document.querySelector(selector.split(">")[0].trim());
      if (host && !watched.has(host)) {
        watched.add(host);
        watcher.observe(host, {childList:true, subtree:true, characterData:true, attributes:true, attributeFilter:["hidden", "disabled", "open", "value"]});
      }
    }
  }
  function unghost(dialog) {
    ghosts.delete(dialog);
    dialog.classList.remove("scene-ghost");
  }
  const native = HTMLDialogElement.prototype.showModal;
  HTMLDialogElement.prototype.showModal = function showModal() {
    const scene = document.getElementById("combat-scene"), folio = document.getElementById("scene-folio");
    if (this === scene || this === folio || !active() || folio?.open) return native.call(this);
    // The fight recap is the scene's own end-of-fight tale; Classic's Show recap still opens it.
    if (this.id === "recap-popup") return;
    ghosts.add(this);
    this.classList.add("scene-ghost");
    if (!watched.has(this)) {
      watched.add(this);
      watcher.observe(this, {childList:true, subtree:true, characterData:true, attributes:true, attributeFilter:["hidden", "disabled", "open"]});
      this.addEventListener("input", soon);
      this.addEventListener("change", soon);
      this.addEventListener("close", () => { unghost(this); soon(); });
    }
    this.show();
    soon();
  };
  return {
    project,
    answer,
    watch,
    // The scene paused or closed: a hidden form becomes an ordinary panel again.
    release() { for (const dialog of [...ghosts]) unghost(dialog); },
    get driving() { return performance.now() - driving < 1500; }
  };
}

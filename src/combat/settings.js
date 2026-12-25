// Player-sheet settings: assists and tracking the player can switch on or off. Kept in this
// browser, for every character. Other modules read them with sheetSettings.get(name) and
// listen for "sheet-settings-change". R138: profiles work as on the DM dashboard
// (launcher/dm-dashboard.js): the current one is whichever the switches match, otherwise Custom.
const sheetSettings = (() => {
  const KEY = "aurora-sheet-settings-v1";
  // R231: the reminders and their defaults are listed in table-rules.js.
  const DEFAULTS = {trackActions: true, trackActionsSolo: false, autoRollArea: false, autoAcceptOffers: true, rollDeathSaves: false, rollConcentration: false, sendHits: false, recapPopup: true,
    ...tableRules.reminders("sheet", "data-sheet-setting")};
  let values = {...DEFAULTS};
  try { Object.assign(values, JSON.parse(localStorage.getItem(KEY)) || {}); } catch {}
  // UX rework A: damage from the DM and healing from the party apply by themselves (Undo stays
  // on the rail). Settings saved before this change kept the old "off" as a value, not as a
  // choice, so they start on once; turning it off again after that is kept.
  if (!values.offersOnByDefault) { values.autoAcceptOffers = true; values.offersOnByDefault = true; }
  const BASE = {autoRollArea: false, rollConcentration: false, rollDeathSaves: false, autoAcceptOffers: true};
  const PROFILES = {
    default: BASE,
    manual: {...BASE, autoAcceptOffers: false},
    automatic: {...BASE, autoRollArea: true, rollConcentration: true, rollDeathSaves: true},
  };
  const status = document.getElementById("sheet-settings-status");
  const inputs = [...document.querySelectorAll("[data-sheet-setting]")];
  const profileInputs = [...document.querySelectorAll("[data-sheet-profile]")];
  const mix = () => Object.fromEntries(Object.keys(BASE).map((name) => [name, Boolean(values[name])]));
  const profile = () => Object.keys(PROFILES).find((key) => Object.entries(PROFILES[key]).every(([name, on]) => Boolean(values[name]) === on)) || "custom";
  function render() {
    for (const input of inputs) input.checked = Boolean(values[input.dataset.sheetSetting]);
    const current = profile();
    for (const input of profileInputs) {
      input.checked = input.value === current;
      // Custom has nothing to offer until the player has made a mix.
      if (input.value === "custom") input.closest("label").hidden = current !== "custom" && !values.custom;
    }
  }
  function commit() {
    try {
      localStorage.setItem(KEY, JSON.stringify(values));
      status.textContent = "Saved.";
    } catch {
      status.textContent = "Browser storage is unavailable. This applies to this tab.";
    }
    render();
    document.dispatchEvent(new Event("sheet-settings-change"));
    // Option availability depends on turn tracking, so redraw the sheet.
    document.dispatchEvent(new Event("preview-encounter-change"));
  }
  if (profile() === "custom" && !values.custom) values.custom = mix();
  for (const input of inputs) {
    input.addEventListener("change", () => {
      const name = input.dataset.sheetSetting;
      values[name] = input.checked;
      if (name in BASE && profile() === "custom") values.custom = mix();
      commit();
    });
  }
  for (const input of profileInputs) {
    input.addEventListener("change", () => {
      const chosen = input.value === "custom" ? values.custom : PROFILES[input.value];
      if (!input.checked || !chosen) return;
      for (const name of Object.keys(BASE)) values[name] = Boolean(chosen[name]);
      commit();
    });
  }
  // Choices (R103): a select whose value is kept as a string, such as the map outline colour.
  const choices = [...document.querySelectorAll("[data-sheet-choice]")];
  function swatch(select) {
    const box = select.parentElement.querySelector(".outline-swatch");
    if (box) { box.style.background = select.value || "transparent"; box.classList.toggle("is-auto", !select.value); }
  }
  for (const select of choices) {
    const name = select.dataset.sheetChoice;
    if (typeof values[name] === "string" && [...select.options].some(o => o.value === values[name])) select.value = values[name];
    swatch(select);
    select.addEventListener("change", () => {
      values[name] = select.value;
      swatch(select);
      try {
        localStorage.setItem(KEY, JSON.stringify(values));
        status.textContent = "Saved. It applies to templates you place from now on.";
      } catch {
        status.textContent = "Browser storage is unavailable. This applies to this tab.";
      }
      document.dispatchEvent(new Event("sheet-settings-change"));
    });
  }
  // R107: colour palette, shared with the DM dashboard through one browser key. The page's
  // first script already applied it; this wires the picker and follows changes from other tabs.
  const PALETTE_KEY = "roundtable-palette-v1";
  const palettes = [...document.querySelectorAll("[data-palette-choice]")];
  const applyPalette = (name) => {
    const known = palettes.some((input) => input.value === name) ? name : "midnight";
    if (known === "midnight") delete document.documentElement.dataset.palette;
    else document.documentElement.dataset.palette = known;
    for (const input of palettes) input.checked = input.value === known;
  };
  try { applyPalette(localStorage.getItem(PALETTE_KEY)); } catch { applyPalette("midnight"); }
  for (const input of palettes) {
    input.addEventListener("change", () => {
      if (!input.checked) return;
      applyPalette(input.value);
      try { localStorage.setItem(PALETTE_KEY, input.value); status.textContent = "Saved."; } catch { status.textContent = "Browser storage is unavailable. This applies to this tab."; }
    });
  }
  window.addEventListener("storage", (event) => { if (event.key === PALETTE_KEY) applyPalette(event.newValue); });
  render();
  tableRules.pages(document.getElementById("sheet-settings"), "screen");
  return {
    get: (name) => Boolean(values[name] ?? DEFAULTS[name]),
    choice: (name) => (typeof values[name] === "string" ? values[name] : ""),
  };
})();

// R110: "?" opens the list of keyboard shortcuts, except while typing or with a pop-up open.
;(() => {
  const dialog = document.getElementById("sheet-shortcuts");
  if (!dialog) return;
  document.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.key !== "?" || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.target.closest?.("input, textarea, select, [contenteditable]") || document.querySelector("dialog[open]")) return;
    event.preventDefault();
    dialog.showModal();
  });
})();

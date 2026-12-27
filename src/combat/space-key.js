"use strict";

// R240: the space bar presses the one button that is waiting for a yes. `find` gives that button or
// nothing, and `areas` are the elements whose cards can change it. The button shows a small "Space".
function setupSpaceKey(areas, find) {
  let shown = null, since = 0, tabbed = false;
  const visible = button => button.getClientRects().length > 0 && !button.closest("[inert]");
  const waiting = () => {
    const button = document.querySelector("dialog[open]:modal") ? null : find();
    return button && !button.disabled && visible(button) ? button : null;
  };
  function mark() {
    const button = waiting();
    if (button === shown) return;
    shown?.removeAttribute("data-space");
    shown?.removeAttribute("aria-keyshortcuts");
    button?.setAttribute("data-space", "");
    button?.setAttribute("aria-keyshortcuts", "Space");
    // A rebuilt card with the same words is still the same question.
    if (!button || button.dataset.asked !== shown?.dataset.asked || !button.dataset.asked) since = performance.now();
    shown = button;
  }
  const typing = node => node.closest?.("textarea, select, [contenteditable], input:not([type=checkbox], [type=radio], [type=button], [type=submit])");
  const control = node => node.closest?.("button, a, summary, input, [role=button], [tabindex]");
  // Someone who moves with Tab means the button they are on.
  document.addEventListener("keydown", event => { if (event.key === "Tab") tabbed = true; }, true);
  document.addEventListener("pointerdown", () => { tabbed = false; }, true);
  let held = false;
  document.addEventListener("keydown", event => {
    if (event.key !== " " || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.repeat && held) { event.preventDefault(); return; }
    held = false;
    if (event.defaultPrevented || event.repeat || typing(event.target) || tabbed && control(event.target)) return;
    mark();
    if (!shown) return;
    event.preventDefault();
    held = true;
    // A question that only just appeared can't have been read yet.
    if (performance.now() - since > 400) shown.click();
  });
  // Letting go of Space would press the button that was clicked last.
  document.addEventListener("keyup", event => { if (event.key === " " && held) { event.preventDefault(); held = false; } });
  const watch = new MutationObserver(mark);
  for (const area of areas) if (area) watch.observe(area, {childList: true, subtree: true, attributes: true, attributeFilter: ["disabled", "hidden"]});
  mark();
}

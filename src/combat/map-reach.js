// R264: while the DM's Owlbear map is linked, the range printed on an attack or spell is a
// button. It draws that range around this player's token, for the whole table to see. Pressing
// it again, attacking, casting, or the end of the turn takes it away.
const mapReach = (() => {
  // "80/320", "60 feet" and "Touch" can be drawn. "Self", "Sight" and miles can't.
  function read(text) {
    const range = String(text || "").trim().toLowerCase().replaceAll(",", "");
    if (/^touch\b/.test(range)) return {feet: 5};
    if (!range || /^self\b|\bmiles?\b/.test(range)) return null;
    const found = /(\d+)(?:\s*(?:ft\.?|feet|foot|['’′]))?\s*(?:\/\s*(\d+))?\s*(?:ft\b|feet|foot|['’′]|$)?/.exec(range);
    const feet = Number(found?.[1]), long = Number(found?.[2] || 0);
    if (!(feet >= 1 && feet <= 2000) || /^\d+\s*(?:m|km|meters?|metres?)\b/.test(range)) return null;
    return long > feet && long <= 2000 ? {feet, long} : {feet};
  }
  const shown = () => partyInitiative.board()?.reach || null;
  // Helpers from before R264 leave `reach` out.
  const ready = () => {
    const board = partyInitiative.board();
    return Boolean(board?.joined && board.map_linked && board.reach !== undefined);
  };
  const same = (a, b) => Boolean(a && b && a.name === b.name && a.feet === b.feet && (a.long || 0) === (b.long || 0));
  let asked, busy = false; // What was pressed, until the room says the same.

  const rangeFact = body => [...body?.querySelectorAll(".option-facts dt") || []]
    .find(term => term.textContent.trim() === "Range")?.nextElementSibling;
  function reachIn(spot) {
    const row = spot.closest("article");
    const name = row?.querySelector(".option-title")?.textContent.trim().slice(0, 120);
    const feet = read((row?.querySelector(".option-range") || rangeFact(row))?.textContent);
    return name && feet ? {name, ...feet} : null;
  }
  function render() {
    const on = ready(), now = asked === undefined ? shown() : asked;
    for (const label of document.querySelectorAll(".option-range")) {
      const reach = on ? reachIn(label) : null;
      label.classList.toggle("map-reach", Boolean(reach));
      label.classList.toggle("map-reach-on", same(reach, now));
      if (reach) label.title = same(reach, now) ? "Hide this range on the map" : "Show this range on the map";
      else label.removeAttribute("title");
    }
    // The same as a button in the details, for the keyboard.
    for (const article of document.querySelectorAll("article:has(.option-facts)")) {
      const fact = rangeFact(article);
      if (!fact) continue;
      const reach = on ? reachIn(fact) : null;
      let button = fact.parentElement.querySelector(".map-reach-button");
      if (!reach) { button?.remove(); continue; }
      if (!button) {
        button = Object.assign(document.createElement("button"), {type: "button", className: "map-reach-button"});
        fact.after(button);
      }
      const text = same(reach, now) ? "Hide on map" : "Show on map";
      if (button.textContent !== text) button.textContent = text;
    }
  }
  async function show(reach) {
    asked = reach;
    render();
    if (busy) return; // The last press is sent when this one is done.
    busy = true;
    try {
      let sent;
      do { sent = asked; await partyInitiative.showReach(sent); } while (sent !== asked);
    } catch (error) {
      if (asked) partyInitiative.railError("The range didn't reach the map: " + error.message);
    } finally {
      busy = false;
      asked = undefined;
      render();
    }
  }
  /** The attack or spell was used: the map is clear again. */
  function clear() {
    if (asked || (asked === undefined && shown())) void show(null);
  }
  // Ahead of the row's own click, which opens its details.
  document.addEventListener("click", event => {
    const spot = event.target.closest?.(".map-reach, .map-reach-button");
    const reach = spot && ready() && reachIn(spot);
    // Enter on the row's name also arrives as a click, but on the row itself.
    if (!reach) return;
    event.preventDefault();
    event.stopPropagation();
    void show(same(reach, asked === undefined ? shown() : asked) ? null : reach);
  }, true);
  return {read, render, clear};
})();

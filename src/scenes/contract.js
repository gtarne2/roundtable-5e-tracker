"use strict";

// Loaded by the trusted host and each built-in scene. The host validates
// against its own projection before delegating to the sheet or room writer.
function sceneCanInspect(view, row) {
  return Boolean(row && !row.masked &&
    (view.role === "dm" || row.kind === "You" || row.kind === "Your companion"));
}

function sceneRowAction(view, row, target) {
  if (!row || row.masked) return null;
  if (sceneCanInspect(view, row) && (row.id === view.acting || row.id === target)) return "inspect";
  return row.id === target ? "clear" : "target";
}

function sceneCanEndTurn(view) {
  return view.phase === "fight" && view.acting != null && (view.role === "dm" || view.canEnd === true);
}

function sceneWon(view) {
  const foes = view.rows.filter(row => row.kind === "Enemy");
  return view.phase === "fight" && foes.length > 0 && foes.every(row => row.hp === 0 || row.out);
}

function sceneCanRequest(view, action, id, amount, detail) {
  const dm = view.role === "dm";
  const row = view.rows.find(item => item.id === id && !item.masked);
  switch (action) {
    case "classic":
    case "history":
    case "responses":
      return true;
    case "sheet":
      return !dm;
    case "card":
      return dm && Boolean(row);
    case "actions":
      return dm ? row?.kind === "Enemy" && row.actions === true : id == null;
    case "next":
      return sceneCanEndTurn(view) && id === view.acting;
    case "start":
      return dm && view.phase !== "fight" && view.rows.length > 0;
    // R141: a scene ends a won fight. One with an enemy still standing is ended in Classic, which asks first.
    case "end":
      return dm && sceneWon(view);
    case "reveal":
      return dm && row?.kind === "Enemy";
    // R125: scenes that read letters and abilities (see src/scenes/letters.js).
    case "use":
      return dm ? row?.kind === "Enemy" && Boolean(row.rules?.some(rule => rule.id === detail?.ability && rule.ready))
        : id == null && [...(view.abilities || []), ...(view.pages || []).flatMap(page => page.uses)].some(item => item.id === detail?.ability && item.ok);
    case "answer":
      return Boolean(view.letters?.some(letter => letter.id === detail?.letter && letter.sig === detail.sig)) &&
        (detail.cancel === true || typeof detail.key === "string");
    // Holding a candle (long) or the teacup (short) outside a fight: the DM calls a party
    // rest as from Classic; a player opens their own sheet's rest.
    case "rest":
      return view.phase !== "fight" && view.canRest === true && (detail?.kind === "long" || detail?.kind === "short");
    case "damage":
    case "heal":
      // Players' HP goes to their sheet through the room, as from the DM's card in Classic.
      // A player changes only their own HP, as with the sheet's HP box.
      return (dm ? row?.kind === "Enemy" && row.hp != null || row?.kind === "Player" && !(row.guest && row.hp == null) : row?.kind === "You" && row.hp != null) &&
        Number.isInteger(amount) && amount >= 1 && amount <= 100000;
    default:
      return false;
  }
}

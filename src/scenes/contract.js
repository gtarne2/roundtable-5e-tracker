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

function sceneCanRequest(view, action, id, amount) {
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
    case "reveal":
      return dm && row?.kind === "Enemy";
    case "damage":
    case "heal":
      return dm && row?.kind === "Enemy" && row.hp != null &&
        Number.isInteger(amount) && amount >= 1 && amount <= 100000;
    default:
      return false;
  }
}

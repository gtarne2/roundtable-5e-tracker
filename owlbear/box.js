// R165: several tokens boxed on the map. No Owlbear calls here, so tests load it as it is.

/** The encounter rows behind the selected items, in turn order. Companions are left out,
 * because their HP lives on their owner's sheet, and so is anything that isn't a token. */
export function boxedRows(items, table, linkKey) {
  if (!table) return [];
  const ids = new Set();
  for (const item of items) {
    const link = item?.metadata?.[linkKey];
    if (link && link.room === table.room_id) ids.add(link.row);
  }
  return table.encounter.rows.filter((row) => ids.has(row.id) && (row.kind === "enemy" || row.kind === "player"));
}

/** How much of the damage a creature takes, in the order clicking its name goes through. */
export const SHARES = ["full", "half", "none"];

/** Who a box starts out hitting: the enemies still standing. Players caught in the same box
 * start left out, unless the box holds no standing enemies. */
export function startShare(row, rows) {
  if (row.no_hp) return "none";
  const standing = (r) => r.kind === "enemy" && !r.down && !r.no_hp && !r.stance;
  if (rows.some(standing)) return standing(row) ? "full" : "none";
  return row.kind === "player" ? "full" : "none";
}

/** The rows the dashboard ticks for this box: the same ones the menu starts out hitting. */
export function boxTicks(rows) {
  if (rows.length < 2) return [];
  return rows.filter((row) => startShare(row, rows) === "full").map((row) => row.id);
}

export function nextShare(share) {
  return SHARES[(SHARES.indexOf(share) + 1) % SHARES.length];
}

/** Half rounds down, as the rules do. */
export function shareAmount(share, amount) {
  return share === "full" ? amount : share === "half" ? Math.floor(amount / 2) : 0;
}

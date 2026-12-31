"use strict";

const colors = {
  Violet: [228, "#c795ff"], Azure: [141, "#57fbff"], Vermilion: [-31, "#ff6646"],
  Amber: [0, "#ffbf4c"], Rose: [277, "#ff74cc"], Jade: [99, "#46ffa0"],
  Peach: [-14, "#ff9971"], Sunlight: [17, "#ffec67"],
};

// The visible stretch loops through round boundaries. Reserve distant
// positions for both endpoints of spells and turn handoffs.
function poolOrder(rows, first, size, acting, target) {
  const count = Math.min(size, rows.length);
  const end = first + count;
  const near = Array.from({length:count}, (_,i)=>rows[(first+i)%rows.length]);
  const far = [];
  const cap = 24;
  const visible = new Set(near.map(row => row.id));
  const previous = rows[(first + rows.length - 1) % rows.length]?.id;
  const priority = new Set([acting, target, previous].filter(id => id != null && !visible.has(id)));
  for (let n = 0; n < rows.length - near.length && far.length < cap; n++) {
    const index = (end + n) % rows.length;
    const row = rows[index];
    if (!priority.delete(row.id) && far.length >= cap - priority.size) continue;
    far.push({row, index});
  }
  return {near, far};
}

function processionStart(rows, id, size) {
  const i = rows.findIndex(row => row.id === id);
  return rows.length <= size || i < 0 ? 0 : (i + rows.length - 1) % rows.length;
}

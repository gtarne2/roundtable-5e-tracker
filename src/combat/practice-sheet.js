// R156: runs first in the practice sheet. A new practice run starts Lark fresh, at the HP the
// app's own Lark had, and Start over on the dashboard begins again here too.
setup => {
  const RUN = "roundtable-practice-run";
  try {
    if (localStorage.getItem("roundtable-practice-sheet") !== setup.run) {
      for (const key of Object.keys(localStorage)) if (key.includes(setup.profile)) localStorage.removeItem(key);
      localStorage.setItem("aurora-combat-encounter-v1:" + setup.profile, JSON.stringify({
        spent: {}, focus: {active: null, pending: [], last: null, sequence: 0, rules: "2024"},
        progress: {round: 1, current: null, hp: setup.hp, actors: [], sequence: 0, used: {}, resources: [], effects: []},
      }));
      localStorage.setItem("roundtable-practice-sheet", setup.run);
    }
  } catch {}
  window.addEventListener("storage", event => {
    if (event.key === RUN && event.newValue && event.newValue !== setup.run) location.reload();
  });
  // The launcher closes once no page checks in, so this page does as the dashboard does.
  if (setup.heartbeat) {
    const beat = () => fetch(setup.heartbeat + "/heartbeat", {method: "POST", cache: "no-store", referrerPolicy: "no-referrer"}).catch(() => {});
    beat();
    setInterval(beat, 30_000);
  }
}

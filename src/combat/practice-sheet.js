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
  // The sheet is a tab of its own, so it says what to try and where the fight carries on.
  document.addEventListener("DOMContentLoaded", () => {
    const note = document.createElement("p");
    note.id = "practice-note";
    note.style.cssText = "margin:0;padding:8px 20px;border-bottom:1px solid var(--line);font-size:15px";
    document.querySelector(".command-bar")?.after(note);
    // It follows the fight. The room answers a moment after the page opens.
    const tell = () => {
      const board = partyInitiative.board(), progress = previewEncounter.current().progress;
      const goblins = (board?.rows || []).some(row => /goblin/i.test(row.name || "") && !row.down);
      note.textContent = !board?.running ? ""
        : progress?.current !== "owner" ? "Lark's turn comes when you press Next Turn on the DM dashboard tab."
        : progress.castTurn?.turn === (progress.turnSequence || 0) ? "Now go back to the DM dashboard tab."
        : goblins ? "Your turn. Try Fireball: tick the goblins and type 28." : "Your turn. When you're done, press End Turn.";
      note.hidden = !note.textContent;
    };
    tell();
    setInterval(tell, 1000);
  });
  // The launcher closes once no page checks in, so this page does as the dashboard does.
  if (setup.heartbeat) {
    const beat = () => fetch(setup.heartbeat + "/heartbeat", {method: "POST", cache: "no-store", referrerPolicy: "no-referrer"}).catch(() => {});
    beat();
    setInterval(beat, 30_000);
  }
}

"use strict";

// R156: the practice fight. One line under the top bar plays the table: on a hero's turn it says
// what that player tells the DM, on an enemy's turn it says where to click.
(() => {
  const RUN = "roundtable-practice-run", SHEET = "roundtable-practice-sheet";
  const url = document.body.dataset.partyUrl;
  const strip = document.getElementById("dm-practice");
  const who = document.getElementById("dm-practice-who");
  const line = document.getElementById("dm-practice-line");
  const how = document.getElementById("dm-practice-how");
  const open = document.getElementById("dm-practice-sheet");
  const restart = document.getElementById("dm-practice-restart");
  const problem = document.getElementById("dm-practice-problem");
  if (!strip || !url) return;

  async function call(action, body) {
    const response = await fetch(url + "/" + action, {method:"POST", cache:"no-store", referrerPolicy:"no-referrer",
      headers:{"content-type":"application/json"}, body:JSON.stringify(body ?? null)});
    if (!response.ok) throw new Error(await response.text());
    return response.json();
  }

  const the = name => /\d$/.test(name) ? name : "the " + name;
  const pick = (list, round) => list[(round - 1) % list.length];

  // What each player says on their turn. Nothing here is rolled: the DM hears a number and enters it.
  const SAYS = {
    Brannoc(foes, round) {
      const foe = foes.at(-1);
      return pick([
        {say: "I hit " + the(foe) + " twice. 17 damage.", foe, amount: 17},
        {say: "One of my swings hits " + the(foe) + ". 9 damage.", foe, amount: 9},
        {say: "Both hit " + the(foe) + ". 15 damage.", foe, amount: 15},
      ], round);
    },
    Rowan(foes, round) {
      const foe = foes[0];
      return pick([
        {say: "I shoot " + the(foe) + " with Sneak Attack. 18 damage.", foe, amount: 18},
        {say: "Does a 14 hit " + the(foe) + "? If it does, 8 damage.", foe, amount: 8},
        {say: "I shoot " + the(foe) + " with Sneak Attack. 16 damage.", foe, amount: 16},
      ], round);
    },
    Tamsin(foes, round, party) {
      const hurt = party.filter(hero => hero.hp < hero.max).sort((a, b) => a.hp / a.max - b.hp / b.max)[0];
      if (hurt && hurt.hp <= hurt.max * 0.7) {
        return {say: "I cast Cure Wounds on " + (hurt.name === "Tamsin" ? "myself" : hurt.name) + ". That heals 13.", heal: hurt.name, amount: 13};
      }
      const foe = foes[0];
      return {say: "I hit " + the(foe) + " with my mace. 6 damage.", foe, amount: 6};
    },
  };

  function guide(state) {
    const board = state.combat, hero = state.practice.hero;
    if (!board?.running) return {who: "Practice fight", how: "Press Start over to play it again."};
    const row = board.rows.find(entry => entry.id === board.current);
    if (!row) return {who: "Practice fight", how: ""};
    const foes = board.rows.filter(entry => entry.enemy && entry.enemy.hp > 0).map(entry => entry.name);
    if (!foes.length) return {who: "The party won", how: "Press End encounter to see how the fight went."};
    const party = board.rows.filter(entry => !entry.enemy).map(entry => {
      const vitals = state.members.find(member => member.member_id === entry.member_id)?.inspection?.vitals;
      return {name: entry.name, hp: vitals?.current_hp ?? 0, max: vitals?.max_hp ?? 1};
    });
    if (row.enemy) {
      if (row.enemy.hp <= 0) return {who: row.name, how: "It's down. Press Next Turn."};
      const opening = board.round === 1 && row === board.rows.find(entry => entry.enemy);
      return {who: row.name, how: opening
        ? "You play the monsters. Press the gold Use button, choose a hero for each strike and roll. Next Turn when done."
        : "Attack a hero, then Next Turn."};
    }
    if (party.find(entry => entry.name === row.name)?.hp === 0) {
      return {who: row.name, how: "Down at 0 HP. Their death save is rolled for them. Press Next Turn."};
    }
    if (row.name === hero) {
      if (board.areas?.length) return {who: hero, how: "The spell is waiting under Next Turn. Press Apply there."};
      return {who: hero, how: "You can play " + hero + " too. Open the sheet, cast Fireball at the goblins for 28, then come back here."};
    }
    const turn = SAYS[row.name]?.(foes, board.round, party);
    if (!turn) return {who: row.name, how: ""};
    return {who: row.name, say: turn.say, how: turn.heal
      ? "Click " + turn.heal + " in the turn list and heal " + turn.amount + ", then Next Turn."
      : "Click " + turn.foe + " in the turn list and enter " + turn.amount + ", then Next Turn."};
  }

  // A player's words stay the same for the whole turn, though the damage they caused is now in.
  let turnKey, spoken, shown, first = true;
  document.addEventListener("dm-room", ({detail: state}) => {
    const practice = state.practice;
    strip.hidden = !practice || Boolean(state.ended);
    document.body.toggleAttribute("data-practice", Boolean(practice));
    if (strip.hidden) return;
    if (first) {
      first = false;
      // Nobody needs dice at hand to try the app. The switch is in the attack window as always.
      dmSettings.lend("assistDefault", true);
    }
    const board = state.combat;
    const key = [practice.run, board?.round, board?.current, board?.running].join();
    const next = guide(state);
    if (key !== turnKey || !spoken?.say) spoken = next;
    turnKey = key;
    const text = JSON.stringify([spoken, practice.hero]);
    if (text === shown) return;
    shown = text;
    who.textContent = spoken.who;
    line.textContent = spoken.say ? "“" + spoken.say + "”" : "";
    how.textContent = spoken.how;
    open.textContent = "Open " + practice.hero + "'s sheet";
    strip.dataset.lead = String(spoken.who === practice.hero);
  });

  const press = (button, work) => button.addEventListener("click", async () => {
    button.disabled = true;
    problem.textContent = "";
    try { await work(); }
    catch (error) { problem.textContent = error.message; }
    finally { button.disabled = false; }
  });
  press(open, async () => {
    // Opened during the click, so the browser doesn't take it for a pop-up.
    const page = window.open("", SHEET);
    try {
      const sheet = await call("practice_sheet", document.body.dataset.refreshUrl || null);
      if (page) page.location.href = sheet.url;
      else throw new Error("Your browser blocked the sheet. Allow pop-ups for this page and try again.");
    } catch (error) { page?.close(); throw error; }
  });
  press(restart, async () => {
    const practice = await call("practice_restart");
    // An open sheet sees this and begins again with the new fight.
    try { localStorage.setItem(RUN, practice.run); } catch {}
  });
})();

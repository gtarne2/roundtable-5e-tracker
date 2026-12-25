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
  // Between them they finish the fight in about three rounds.
  const SAYS = {
    Lark(foes) {
      const foe = foes[0];
      return {say: "I throw a Fire Bolt at " + the(foe.name) + ". 14 damage.", foe, amount: 14};
    },
    Brannoc(foes, round) {
      const foe = foes.at(-1);
      return pick([
        {say: "I hit " + the(foe.name) + " twice. 17 damage.", foe, amount: 17},
        {say: "Action Surge! I hit " + the(foe.name) + " three times. 25 damage.", foe, amount: 25},
        {say: "Both hit " + the(foe.name) + ". 15 damage.", foe, amount: 15},
      ], round);
    },
    Rowan(foes, round) {
      const foe = foes[0];
      return pick([
        {say: "I shoot " + the(foe.name) + " with Sneak Attack. 18 damage.", foe, amount: 18},
        {say: "Does a 16 hit " + the(foe.name) + "? If it does, 17 damage.", foe, amount: 17, roll: 16},
        {say: "I shoot " + the(foe.name) + " with Sneak Attack. 16 damage.", foe, amount: 16},
      ], round);
    },
    Tamsin(foes, round, party) {
      const hurt = party.filter(hero => hero.hp <= hero.max * 0.7).sort((a, b) => a.hp / a.max - b.hp / b.max)[0];
      if (hurt) {
        return {say: "I cast Cure Wounds on " + (hurt.name === "Tamsin" ? "myself" : hurt.name) + ". That heals 13.", heal: hurt, amount: 13};
      }
      const foe = foes.at(-1);
      return {say: "I hit " + the(foe.name) + " with my mace. 6 damage.", foe, amount: 6};
    },
  };

  function table(state) {
    const rows = state.combat?.rows || [];
    const foes = rows.filter(row => row.enemy).map(row => ({id: row.id, name: row.name, hp: row.enemy.hp, ac: row.enemy.ac}));
    const party = rows.filter(row => !row.enemy).map(row => {
      const vitals = state.members.find(member => member.member_id === row.member_id)?.inspection?.vitals;
      return {id: row.id, name: row.name, hp: vitals?.current_hp ?? 1, max: vitals?.max_hp ?? 1};
    });
    return {foes, party};
  }

  // `turn` is what the player said when their turn began, with everyone's HP at that moment.
  function guide(state, turn) {
    const board = state.combat, hero = state.practice.hero, {foes, party} = table(state);
    const won = foes.length && foes.every(foe => foe.hp <= 0);
    const lost = party.length && party.every(member => member.hp <= 0);
    if (!board?.running) return {who: won ? "The party won" : "Practice fight", how: "Press Start over to play it again, or close this tab when you're done."};
    if (won) return {who: "The party won", how: "End the encounter to see the recap."};
    if (lost) return {who: "The monsters won", how: "Press Start over to try again."};
    const row = board.rows.find(entry => entry.id === board.current);
    if (!row) return {who: "Practice fight", how: ""};
    if (row.enemy) {
      // R220: goblins act together. After one attacks, point at the next that still can.
      const acting = board.rows.filter(entry => (entry === row || entry.with === row.id) && entry.enemy.hp > 0);
      const spent = acting.filter(entry => entry.actions && !entry.actions.action), left = acting.filter(entry => !spent.includes(entry));
      if (spent.length && left.length) return {who: left[0].name, how: "They share this turn. Click " + left[0].name + " in the turn order to attack with it too, or press Next Turn."};
      if (row.enemy.hp <= 0) return {who: row.name, how: "It's down. Press Next Turn."};
      if (row.actions && !row.actions.action) return {who: row.name, how: "Press Next Turn."};
      const opening = row === board.rows.find(entry => entry.enemy);
      return {who: row.name, how: board.round > 1 ? "Attack a hero, then Next Turn."
        : (opening ? "You play the monsters. " : "") + "Press the gold Use button, pick a hero to hit, roll, and record it."};
    }
    if (party.find(member => member.id === row.id)?.hp === 0) {
      return {who: row.name, how: "Down at 0 HP. Their death save is rolled for them. Press Next Turn."};
    }
    if (board.areas?.some(area => !area.results)) return {who: row.name, how: "The spell is here. Press Apply under Next Turn."};
    if (!turn?.said) return {who: row.name, how: ""};
    const {said} = turn;
    const acted = [...foes.map(foe => foe.hp < turn.hp[foe.id]), ...party.map(member => member.hp > turn.hp[member.id])].some(Boolean);
    const right = said.heal ? party.find(member => member.id === said.heal.id)?.hp > turn.hp[said.heal.id]
      : foes.find(foe => foe.id === said.foe.id)?.hp < turn.hp[said.foe.id];
    if (acted && (right || state.practice.sheet_open && row.name === hero)) return {who: row.name, say: said.say, how: "Done. Press Next Turn."};
    if (acted) return {who: row.name, say: said.say, how: "That went to someone else. Type the same number there and press Heal to take it back."};
    if (said.roll && said.roll < said.foe.ac) return {who: row.name, say: said.say, how: "Its AC is " + said.foe.ac + ", so " + said.roll + " misses. Press Next Turn."};
    const how = (said.roll ? "Its AC is " + said.foe.ac + ", so it hits. " : "")
      + "Type " + said.amount + " for " + (said.heal || said.foe).name + " and press " + (said.heal ? "Heal" : "Damage") + ".";
    if (row.name !== hero) return {who: row.name, say: said.say, how};
    const goblins = foes.filter(foe => foe.hp > 0 && /goblin/i.test(foe.name)).length;
    return {who: hero, say: said.say, how: how + (board.round < 3 && goblins > 1
      ? " Or open " + hero + "'s sheet and cast Fireball at the goblins." : " Or play the turn from " + hero + "'s sheet.")};
  }

  // The middle panel shows the creature a player just named, so the number goes in the box in view.
  function show(id) {
    const order = document.getElementById("dm-order");
    if (!order || order.value === id || ![...order.options].some(option => option.value === id)) return;
    order.value = id;
    order.dispatchEvent(new Event("change"));
  }

  // A player's words stay the same for the whole turn, also after a reload.
  const TURN = "roundtable-practice-turn";
  let turn, shown, first = true;
  try { turn = JSON.parse(sessionStorage.getItem(TURN)); } catch {}
  function begin(state, key) {
    const {foes, party} = table(state), standing = foes.filter(foe => foe.hp > 0);
    const row = state.combat?.rows.find(entry => entry.id === state.combat.current);
    const said = row && !row.enemy && standing.length ? SAYS[row.name]?.(standing, state.combat.round, party) : null;
    turn = {key, said, hp: Object.fromEntries([...foes, ...party].map(entry => [entry.id, entry.hp]))};
    try { sessionStorage.setItem(TURN, JSON.stringify(turn)); } catch {}
    if (said && party.find(member => member.id === row.id)?.hp > 0) show((said.heal || said.foe).id);
  }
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
    if (key !== turn?.key) begin(state, key);
    const next = guide(state, turn);
    const text = JSON.stringify([next, practice.hero]);
    if (text === shown) return;
    shown = text;
    who.textContent = next.who;
    line.textContent = next.say ? "“" + next.say + "”" : "";
    how.textContent = next.how;
    open.textContent = "Open " + practice.hero + "'s sheet";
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

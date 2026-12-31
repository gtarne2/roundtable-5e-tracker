const partyInitiative = (() => {
  let view, left = null, lastHeard = "";
  let sendEdit = null, refreshView = null, ask = null;
  const clearing = new Set();
  // R167: the DM's Owlbear room in its own tab. A second click returns to that tab, so the map
  // isn't loaded again. The tab gets no handle on the sheet.
  const mapButton = document.getElementById("open-map");
  const mapRoom = () => (view && !view.ended && view.combat?.map_room) || null;
  let mapTab = null, mapShown = null;
  mapButton.addEventListener("click", () => {
    const room = mapRoom();
    if (!room) return;
    if (!mapTab || mapTab.closed || mapShown !== room) {
      if (!mapTab || mapTab.closed) mapTab = window.open("about:blank");
      if (!mapTab) return;
      try { mapTab.opener = null; } catch {}
      // Owlbear's links end in the room's name, which extensions can't read.
      mapTab.location.replace("https://www.owlbear.rodeo/room/" + encodeURIComponent(room) + "/Map");
      mapShown = room;
    }
    mapTab.focus();
  });
  function rows(state) {
    const clock = state.progress.partyClock;
    if (view?.combat?.id === clock.encounter && view.combat.rows.length)
      return view.combat.rows.map(row => ({...row, rank: 3}));
    return [{key:state.progress.current, name:state.progress.current === "owner" ? "Your turn" : "Party turn", rank:3}];
  }

  function release(progress) {
    if (!progress?.partyClock) return false;
    Object.assign(progress, progress.partyClock.solo);
    delete progress.partyClock;
    delete progress.lastAttack;
    delete progress.lastSpellAttack;
    return true;
  }
  // Keep only fields the clock changed. The owner can repair a mistaken
  // boundary after the DM corrects the pointer, including expired focus.
  function outcomeFields(state) {
    const fields = new Map();
    const progress = state.progress || {};
    const add = (id, object, key) => fields.set(id, {object,key});
    for (const key of ["elapsedSeconds","economyUsed","economyOverrides","spellTurnReminder","turnSequence","rageAsk"])
      add(key, progress, key);
    for (const key of ["active","pending"]) add("focus/" + key, state.focus, key);
    for (const effect of progress.effects || [])
      for (const key of ["remaining","clockLimit","ended","endedByConcentration","targetRemoved","anchorRemoved","kept"])
        add("effect/" + effect.id + "/" + key,effect,key);
    for (const card of state.companions?.cards || [])
      for (const key of ["remaining","timerUnit","rounds"]) add("companion/" + card.id + "/" + key,card,key);
    return fields;
  }

  function remember(before, after) {
    const old = outcomeFields(before);
    const changes = [];
    for (const [id, {object,key}] of outcomeFields(after)) {
      const previous = old.get(id);
      if (!previous) continue;
      const prior = previous.object[previous.key], value = object[key];
      if (JSON.stringify(prior) !== JSON.stringify(value)) changes.push({id,prior,value});
    }
    if (changes.length) after.progress.partyClock.repair = {id:crypto.randomUUID(),turn:turnOf(after.progress),changes};
  }

  const turnOf = progress => progress.round + "/" + progress.current;
  function repair(state, id) {
    const clock = state.progress?.partyClock;
    if (!clock?.repair || clock.repair.id !== id) return false;
    const fields = outcomeFields(state);
    for (const change of clock.repair.changes) {
      const slot = fields.get(change.id);
      if (!slot || JSON.stringify(slot.object[slot.key]) !== JSON.stringify(change.value)) continue;
      if (change.prior === undefined) delete slot.object[slot.key];
      else slot.object[slot.key] = structuredClone(change.prior);
    }
    delete clock.repair;
    previewEncounter.log(state, "override", "Corrected my last DM clock update");
    return "correcting my clock outcomes";
  }

  function apply(state, key, tick) {
    const progress = state.progress ||= previewEncounter.emptyProgress();
    if (tick.phase === "exit") return progress.partyClock?.key === key && release(progress);
    if (progress.partyClock?.key !== key) release(progress);
    progress.partyClock ||= {key, solo:{current:progress.current, round:progress.round, active:progress.active !== false}};
    Object.assign(progress.partyClock, {encounter:tick.encounter_id, separate:tick.separate});
    progress.active = true;
    // R193: the DM took back Next Turn. Only what that same turn changed here goes back.
    const undo = tick.undo && progress.partyClock.repair;
    if (undo && undo.turn === turnOf(progress)) repair(state, undo.id);
    progress.round = tick.wrap ? tick.round - 1 : tick.round;
    if (tick.phase === "step" || tick.phase === "enter")
      encounterTracker.enterTurn(state, tick.phase === "step" ? tick.from : null, tick.to, tick.wrap, tick.passed);
    if (tick.phase === "time") {
      if (tick.rounds) effectControls.advanceRounds(state, tick.rounds);
      else effectControls.advanceTime(state, tick.seconds);
    }
    progress.current = tick.to;
    progress.round = tick.round;
    return true;
  }

  function setup(request, refresh) {
    const panel = document.getElementById("party-initiative");
    const form = panel.querySelector("form");
    const leave = panel.querySelector(".party-leave");
    const status = panel.querySelector("[role=status]");
    const correct = panel.querySelector(".clock-repair");
    correct.onclick = async () => {
      const id = previewEncounter.current().progress?.partyClock?.repair?.id;
      if (!id) return;
      await previewEncounter.transact(draft => repair(draft,id));
      await refresh();
    };
    const send = initiativeWriter(request);
    sendEdit = send;
    refreshView = refresh;
    ask = request;
    const epoch = previewEncounter.restoreEpoch();
    let busy = false;
    let choices = "";
    let order = "";
    let companionSync = "";
    // Everyone's edits share one revision, so players who send initiative in the same moment
    // refuse each other. The same edit goes again once this sheet sees the newer order.
    async function sendFresh(edit, still = () => true) {
      for (let attempt = 1; ; attempt++) {
        const sent = view;
        try { return await send(sent, edit); }
        catch (error) {
          if (attempt === 6 || !/^Initiative changed/.test(error.message)) throw error;
          for (const limit = Date.now() + 5000; view?.combat?.revision === sent.combat.revision && Date.now() < limit; ) {
            await new Promise(resolve => setTimeout(resolve, 150));
            await refresh();
          }
          if (view?.combat?.id !== sent.combat.id || !still()) throw error;
        }
      }
    }
    async function change(edit) {
      if (busy || !view?.combat) return;
      busy = true;
      scene?.sync();
      try {
        await sendFresh(edit);
        // Leaving returns this sheet to solo turns for this encounter; submitting again rejoins.
        left = edit.kind === "leave" ? view.room_id + "/" + view.combat.id : null;
        status.textContent = edit.kind === "leave" ? "Left the shared encounter." : "Initiative submitted.";
        return true; // Settled: sending it again would change nothing.
      } catch (error) { status.textContent = error.message; railError(error.message); return !lostTouch(error); }
      finally { busy = false; await refresh(); }
    }
    const submit = score => {
      const companions = [...form.querySelectorAll("[data-companion]")].map(input => ({
        name:input.dataset.name, local_id:Number(input.dataset.companion), initiative:input.value === "" ? null : input.valueAsNumber
      }));
      return change({kind:"submit", score, companions});
    };
    form.onsubmit = event => {
      event.preventDefault();
      submit(form.elements.score.valueAsNumber);
    };
    leave.onclick = () => change({kind:"leave"});
    // Join from the order and finish the turn from Combat.
    const join = document.getElementById("party-join-form");
    join.onsubmit = event => {
      event.preventDefault();
      submit(join.elements.score.valueAsNumber);
    };
    // R95: d20 plus the sheet's Initiative modifier, for players who roll in the app. The
    // number stays editable before Join.
    document.getElementById("party-join-roll").onclick = () => {
      const text = document.querySelector('[data-open-roll="other|Initiative"] strong')?.textContent || "";
      const bonus = Number.isInteger(Number(text.replace(/[^\d+-]/g, ""))) && /\d/.test(text) ? Number(text.replace(/[^\d+-]/g, "")) : 0;
      const die = Math.floor(Math.random() * 20) + 1;
      join.elements.score.value = die + bonus;
      const note = document.getElementById("party-encounter-note");
      note.textContent = "Rolled " + die + (bonus ? (bonus > 0 ? " + " : " − ") + Math.abs(bonus) : "") + " = " + (die + bonus) + ". Press " + (board()?.rolling ? "Send." : "Join encounter.");
      note.hidden = false;
    };
    const endTurn = document.getElementById("end-my-turn");
    const aligned = (combat = board()) => {
      if (!combat?.joined) return false;
      if (!combat.running) return true;
      const progress = previewEncounter.current().progress;
      const actor = combat.rows.find(row=>row.id === combat.current);
      return Boolean(actor && progress?.round === combat.round && progress.current === actor.key
        && progress.partyClock?.encounter === combat.id && progress.partyClock?.key === view.room_id + "/" + view.self_id);
    };
    const turnReady = id => {
      const combat = board();
      if (!id || !combat?.running || combat.rolling || combat.current !== id || !aligned(combat)) return false;
      const key = combat.rows.find(row => row.id === id)?.key;
      return key === "owner" || Boolean(key?.startsWith("companion:"));
    };
    async function endTurnFor(id) {
      if (!turnReady(id) || busy) return false;
      busy = true;
      endTurn.disabled = true;
      scene?.sync();
      try {
        await sendFresh({kind:"end_turn", id}, () => turnReady(id));
        status.textContent = "";
        return true;
      } catch (error) {
        railError(error.message);
        return false;
      } finally {
        try { await refresh(); }
        finally {
          busy = false;
          endTurn.disabled = false;
          scene?.sync();
        }
      }
    }
    endTurn.onclick = () => endTurnFor(endTurn.dataset.row);
    const scene = window.connectPlayerScene?.({board, turnReady, endTurnFor, aligned:() => !busy && aligned(), busy:() => busy});
    let wasReconnecting = false, wasFighting = null;
    const sync = async state => {
      const hadBoard = Boolean(board());
      view = state;
      // The fight starts while this player reads another page: show their Combat page, unless
      // they are typing or have a window open.
      const fighting = Boolean(board()?.running && board().joined);
      if (wasFighting === false && fighting && document.body.dataset.sessionPage !== "combat"
        && !document.querySelector("dialog[open]") && !document.activeElement?.matches("input, textarea, select, [contenteditable]"))
        document.dispatchEvent(new Event("roundtable-combat"));
      wasFighting = fighting;
      mapReach.render();
      // R110: a portrait that arrives or changes redraws the turn list.
      const portraits = portraitKey();
      if (portraits !== lastPortraits) { lastPortraits = portraits; document.dispatchEvent(new Event("preview-encounter-change")); }
      // R240: something the DM's dashboard heard this player use.
      const heard = JSON.stringify(state?.combat?.heard || []);
      if (heard !== lastHeard) { lastHeard = heard; document.dispatchEvent(new Event("preview-encounter-change")); }
      panel.hidden = !state?.combat || state.ended;
      mapButton.hidden = !mapRoom();
      if (reconnecting() !== wasReconnecting) {
        wasReconnecting = reconnecting();
        document.dispatchEvent(new Event("preview-encounter-change"));
      }
      if (hadBoard && !board()) { order = ""; document.dispatchEvent(new Event("preview-encounter-change")); }
      if (!state?.room_id || !state.self_id || state.role === "host") return;
      const key = state.room_id + "/" + state.self_id;
      // A clock left over from another room or session would otherwise keep claiming "Your
      // turn" in a room whose DM has no encounter running.
      const leftover = clock => clock && (clock.key !== key || !state.combat || state.ended
        || !state.combat.running || !state.combat.joined || clock.encounter !== state.combat.id);
      const dropLeftover = async () => {
        if (!leftover(previewEncounter.current().progress?.partyClock)) return;
        await previewEncounter.transact(draft => leftover(draft.progress?.partyClock) && release(draft.progress) && "leaving a finished party encounter", {undo:false});
        document.dispatchEvent(new Event("preview-encounter-change"));
      };
      if (!state.combat && previewEncounter.current().progress?.partyClock?.key !== key && !state.ended) {
        await dropLeftover();
        return;
      }
      const saved = previewEncounter.delivery().clocks?.[key] || 0;
      // A restored portable snapshot contains the solo pointer. Read the last
      // consumed position as well, so resuming never repeats its mechanics.
      const align = saved > 0 && state.combat?.joined && state.combat.running && !previewEncounter.current().progress?.partyClock;
      let after = align ? saved - 1 : saved;
      for (;;) {
        const events = await request("clock", after);
        for (const {cursor, event} of events) {
          const positionOnly = align && cursor === saved && event.tick.phase !== "exit";
          const mechanical = !positionOnly && ["step","enter","time"].includes(event.tick.phase);
          await previewEncounter.applyClock({key, cursor, epoch, align:positionOnly, mechanical},
            draft => apply(draft, key, positionOnly ? {...event.tick,phase:"position"} : event.tick));
          after = cursor;
        }
        if (events.length < 128) break;
      }
      // Only when this poll brought no clock events, so the room view and the clock agree.
      if (after === (align ? saved - 1 : saved)) await dropLeftover();
      if (panel.hidden) return;
      renderCalls(state);
      renderSaves(state);
      renderRecap(state);
      await syncTemplates(state);
      const mine = state.combat.rows.find(row => row.key === "owner");
      const sheet = previewEncounter.current();
      const cards = (sheet.companions?.cards || []).filter(companionControls.available);
      const next = JSON.stringify([cards.map(c => [c.id,c.name,c.turn,c.initiative]),mine]);
      if (next !== choices) {
        choices = next;
        form.elements.score.value = mine?.score ?? "";
        const target = form.querySelector(".party-companions");
        target.replaceChildren();
        for (const card of cards) {
          const label = document.createElement("label");
          label.textContent = card.name + " initiative (blank to act with you) ";
          const input = document.createElement("input");
          const prior = mine?.companions?.find(c => c.local_id === card.id);
          Object.assign(input, {type:"number",value:prior ? prior.initiative ?? "" : card.turn === "separate" ? card.initiative ?? "" : ""});
          Object.assign(input.dataset, {companion:card.id,name:card.name});
          label.append(input); target.append(label);
        }
      }
      // A companion summoned, destroyed or dismissed mid-fight joins or leaves this sheet's
      // entry in the shared encounter, so the DM sees it. New ones act on this turn unless the
      // sheet gives them their own initiative.
      if (state.combat.joined && mine && !busy) {
        const want = cards.map(c => c.id).sort((a, b) => a - b).join();
        const have = (mine.companions || []).map(c => c.local_id).sort((a, b) => a - b).join();
        if (want !== have && !state.combat.rolling?.length && companionSync !== want + "/" + have) {
          companionSync = want + "/" + have;
          // R241: not awaited, because it ends with a refresh of its own. A lost one is sent again.
          submit(mine.score).then(settled => { if (!settled) companionSync = ""; });
        }
      }
      syncAuras(state, mine, cards);
      leave.hidden = !state.combat.joined;
      correct.hidden = !sheet.progress?.partyClock?.repair;
      const signature = JSON.stringify([state.combat.rows, state.combat.running, state.combat.current, state.combat.next, state.combat.round, state.combat.joined, state.combat.rolling, companionsAtTable()]);
      if (signature !== order) {
        order = signature;
        document.dispatchEvent(new Event("preview-encounter-change"));
      }
    };
    return async state => {
      try { await sync(state); }
      finally { scene?.sync(); }
    };
  }
  // Reaction calls from the DM (R82): a creature is leaving reach, casting a spell or attacking.
  // The player answers React or Pass; an opportunity attack spends the reaction here, and a
  // reaction spell is cast from the sheet as usual.
  const CALL_PHRASES = {leaves_reach: "is leaving your reach", casts_spell: "is casting a spell", attacks: "is attacking", other: "is doing something"};
  const OPPORTUNITY = "Opportunity attack";
  const callChoices = new Map();
  let callsKey, callBusy = false;
  const OTHER = "Another reaction";
  function reactionOptions() {
    const names = [OPPORTUNITY];
    for (const tools of document.querySelectorAll('.option-execute[data-turn-cost="reaction"]')) {
      const row = tools.closest("article");
      const title = row?.querySelector(".option-title") || row?.querySelector("h3");
      const name = title?.textContent.trim();
      if (name && !names.includes(name)) names.push(name);
    }
    names.push(OTHER);
    return names;
  }
  function defaultReaction(trigger, options) {
    const find = pattern => options.find(name => pattern.test(name));
    return (trigger === "casts_spell" ? find(/counterspell|silvery barbs/i)
      : trigger === "attacks" ? find(/^shield\b|protection|parry|uncanny dodge|silvery barbs/i)
      : trigger === "leaves_reach" ? OPPORTUNITY : null) || OTHER;
  }
  // A player who can't react is never prompted: the sheet passes for them and tells the DM
  // why (their reaction is spent, or nothing on the sheet answers this kind of call). A spell
  // call needs a Counterspell-like reaction, an attack call a Shield-like one; anyone can make
  // an opportunity attack. Names are matched across every option and feature on the sheet,
  // because some reactions (such as the Protection fighting style) aren't tagged as reactions.
  const ANSWERS = {
    casts_spell: /counterspell|silvery barbs|^shield\b|absorb elements|spell ?breaker/i,
    attacks: /^shield\b|protection|interception|parry|uncanny dodge|defensive duelist|deflect|silvery barbs|warding flare|cutting words|riposte|sentinel|hellish rebuke|tactical shift|bulwark/i,
  };
  function sheetNames() {
    const names = new Set(reactionOptions());
    for (const title of document.querySelectorAll("#action-groups .option-title")) {
      const name = title.textContent.trim();
      if (name) names.add(name);
    }
    return [...names];
  }
  function unable(call, used) {
    const state = previewEncounter.current();
    if (encounterTracker.hp(state)?.current === 0) return "down";
    // R177: Stunned, Paralyzed and the like take the reaction away while they last.
    const cause = effectControls.incapacitated(state);
    if (cause) return cause;
    if (used) return "used";
    const pattern = ANSWERS[call.trigger];
    return pattern && !sheetNames().some(name => pattern.test(name)) ? "no_reaction" : null;
  }
  const autoPassed = new Set();
  // Calls this sheet has answered (or is answering) whose answer the room's view may not show
  // yet. Spending a reaction on an answered call must not make the sheet pass on it as well.
  const answeredHere = new Set();
  async function autoPass(call, reason) {
    if (autoPassed.has(call.id) || answeredHere.has(call.id)) return;
    autoPassed.add(call.id);
    // The DM's form remembers the other reasons for later calls. Being down passes this one only.
    try { await templateEdit({kind: "answer_call", id: call.id, answer: {reacted: false, note: ["down", "used", "no_reaction"].includes(reason) ? "" : reason, ...(["used", "no_reaction"].includes(reason) ? {unable: reason} : {})}}); }
    catch (error) { autoPassed.delete(call.id); railError(error.message); }
  }
  function renderCalls(state) {
    const host = document.getElementById("party-calls");
    if (!host) return;
    const encounter = previewEncounter.current();
    const used = actionEconomy.tracking(encounter, "owner") ? actionEconomy.reason(encounter, "owner", "reaction", true) : "";
    const all = board() ? state.combat.calls || [] : [];
    for (const call of all) if (!call.answer && !answeredHere.has(call.id)) { const reason = unable(call, used); if (reason) autoPass(call, reason); }
    const calls = all.filter(call => !(call.answer?.unable || autoPassed.has(call.id)));
    const options = reactionOptions();
    const key = JSON.stringify([calls, options, used, callBusy]);
    if (key === callsKey) return;
    callsKey = key;
    for (const id of callChoices.keys()) if (!calls.some(call => call.id === id)) callChoices.delete(id);
    for (const id of autoPassed) if (!all.some(call => call.id === id)) autoPassed.delete(id);
    for (const id of answeredHere) if (!all.some(call => call.id === id)) answeredHere.delete(id);
    host.hidden = !calls.length;
    host.replaceChildren(...calls.map(call => {
      const card = document.createElement("form");
      card.className = "focus-form party-card party-call";
      const heading = document.createElement("strong");
      heading.textContent = call.source + " " + (CALL_PHRASES[call.trigger] || CALL_PHRASES.other) + (call.detail ? ": " + call.detail : "") + ".";
      card.append(heading);
      if (call.answer) {
        card.append(" " + (call.answer.reacted ? "You react" + (call.answer.note ? " with " + call.answer.note : "") + ". The DM has your answer." : "You pass."));
        return card;
      }
      const select = document.createElement("select");
      select.setAttribute("aria-label", "Reaction to use");
      for (const name of options) select.add(new Option(name, name));
      select.value = callChoices.get(call.id) || defaultReaction(call.trigger, options);
      select.onchange = () => callChoices.set(call.id, select.value);
      const react = document.createElement("button");
      react.textContent = "React";
      const pass = document.createElement("button");
      pass.type = "button";
      pass.textContent = "Pass";
      react.disabled = pass.disabled = callBusy;
      const note = document.createElement("small");
      note.textContent = select.value === OPPORTUNITY ? "Reacting spends your reaction here." : "Cast or use it from your sheet as usual.";
      select.addEventListener("change", () => { note.textContent = select.value === OPPORTUNITY ? "Reacting spends your reaction here." : "Cast or use it from your sheet as usual."; });
      const answer = async reacted => {
        if (callBusy) return;
        callBusy = true;
        callsKey = null;
        answeredHere.add(call.id);
        try {
          try { await templateEdit({kind: "answer_call", id: call.id, answer: {reacted, note: reacted && select.value !== OTHER ? select.value : ""}}); }
          catch (error) { answeredHere.delete(call.id); throw error; }
          if (reacted && select.value === OPPORTUNITY)
            await previewEncounter.transact(draft => actionEconomy.spend(draft, "owner", "reaction", true) && "an opportunity attack");
        } catch (error) { railError(error.message); }
        finally { callBusy = false; callsKey = null; renderCalls(view); }
      };
      card.onsubmit = event => { event.preventDefault(); answer(true); };
      pass.onclick = () => answer(false);
      const label = document.createElement("label");
      label.append("Use ", select);
      card.append(label, react, pass, note);
      return card;
    }));
  }
  // R105: saves this player makes against the DM's or another player's area damage. The player
  // rolls (at the table, or here with Roll it for me) and answers; the damage then comes back
  // as an offer that this sheet applies by itself, without the DM.
  const OWN_SAVES = "aurora-party-own-saves";
  let ownSaves = [];
  try { ownSaves = JSON.parse(localStorage.getItem(OWN_SAVES) || "[]"); } catch {}
  const SAVE_KEYS = {strength:"str", dexterity:"dex", constitution:"con", intelligence:"int", wisdom:"wis", charisma:"cha"};
  const saveTitle = ability => ability.charAt(0).toUpperCase() + ability.slice(1);
  // The room names the damage offer for an area after the area and the player (both IDs XORed).
  function xorId(a, b) {
    const x = String(a).replace(/-/g, ""), y = String(b).replace(/-/g, "");
    if (x.length !== 32 || y.length !== 32) return null;
    let hex = "";
    for (let i = 0; i < 32; i++) hex += (parseInt(x[i], 16) ^ parseInt(y[i], 16)).toString(16);
    return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
  }
  function ownSave(offer) {
    if (!view?.self_id || offer?.effect?.kind !== "damage") return false;
    return ownSaves.some(area => xorId(area, view.self_id) === offer.action_id);
  }
  const saveDrafts = new Map();
  let savesKey, saveBusy = false;
  function renderSaves(state) {
    const host = document.getElementById("party-saves");
    if (!host) return;
    const calls = board() ? state.combat.save_calls || [] : [];
    const sheet = previewEncounter.current();
    const about = call => ({ability: SAVE_KEYS[call.save.ability], half: call.save.on_success === "half", spell: call.spell,
      types: [call.damage_type, call.extra?.damage_type]});
    const key = JSON.stringify([calls, saveBusy, [...saveDrafts], calls.map(call => saveNotes.read(sheet, about(call)))]);
    if (key === savesKey) return;
    savesKey = key;
    for (const id of saveDrafts.keys()) if (!calls.some(call => call.id === id)) saveDrafts.delete(id);
    host.hidden = !calls.length;
    host.replaceChildren(...calls.map(call => {
      const card = document.createElement("form");
      card.className = "focus-form party-card party-call party-save";
      const save = call.save;
      // R112: a second damage type is its own part; a success halves each part.
      const extra = call.extra;
      const notes = about(call), evasion = saveNotes.evasion(sheet, notes);
      const halfOf = n => save.on_success === "half" && !evasion ? Math.floor(n / 2) : 0;
      const failOf = n => evasion ? Math.floor(n / 2) : n;
      const full = failOf(call.amount) + (extra ? failOf(extra.amount) : 0);
      const half = halfOf(call.amount) + (extra ? halfOf(extra.amount) : 0);
      const type = extra ? "" : call.damage_type ? " " + call.damage_type : "";
      const parts = (a, b) => extra ? a + " " + (call.damage_type || "") + " + " + b + " " + extra.damage_type + " (" + (a + b) + ")" : String(a);
      const heading = document.createElement("strong");
      heading.textContent = (call.source ? call.source + ": " : "") + call.spell + ". " + saveTitle(save.ability) + " save, DC " + save.dc + ".";
      card.append(heading);
      if (call.answer) {
        card.append(" " + (call.answer.save === "succeeded" ? "You saved" : "You failed") + (call.answer.amount ? " and take " + call.answer.amount + type + " damage." : " and take no damage."));
        return card;
      }
      const stakes = document.createElement("small");
      stakes.textContent = "Fail: " + parts(failOf(call.amount), extra && failOf(extra.amount)) + type + " damage · Success: "
        + (half ? parts(halfOf(call.amount), extra && halfOf(extra.amount)) + type + " damage" : "no damage")
        + (evasion ? " · " + evasion : "");
      const helps = document.createElement("small");
      helps.className = "save-notes";
      saveNotes.show(helps, sheet, notes);
      const swing = saveNotes.swing(sheet, notes);
      const draft = saveDrafts.get(call.id) || {};
      let bonus = null, die = 0;
      try { ({bonus, die} = statEffects.saveParts(previewEncounter.current(), SAVE_KEYS[save.ability])); } catch {}
      const rolled = document.createElement("small");
      if (draft.roll) rolled.textContent = "You rolled " + draft.roll.text + " = " + draft.roll.total + ".";
      const other = Object.assign(document.createElement("input"), {type: "number", min: 0, max: 100000, placeholder: "", value: draft.amount ?? ""});
      other.setAttribute("aria-label", "Damage you take, if not the usual amount");
      other.title = "For anything that changes what you take. Your own resistances are already counted.";
      other.oninput = () => { draft.amount = other.value; saveDrafts.set(call.id, draft); };
      const send = async outcome => {
        if (saveBusy) return;
        const typed = other.value.trim();
        const amount = typed === "" ? (outcome === "failed" ? full : half) : Math.max(0, Math.min(100000, Math.floor(Number(typed)) || 0));
        saveBusy = true;
        savesKey = null;
        ownSaves = [...ownSaves.filter(id => id !== call.id), call.id].slice(-50);
        try { localStorage.setItem(OWN_SAVES, JSON.stringify(ownSaves)); } catch {}
        try { await templateEdit({kind: "answer_save", id: call.id, outcome, amount}); }
        catch (error) { railError(error.message); }
        finally { saveBusy = false; savesKey = null; renderSaves(view); }
      };
      const passed = Object.assign(document.createElement("button"), {type: "button", textContent: "I passed", disabled: saveBusy});
      const failed = Object.assign(document.createElement("button"), {type: "button", textContent: "I failed", disabled: saveBusy});
      passed.onclick = () => send("succeeded");
      failed.onclick = () => send("failed");
      card.onsubmit = event => event.preventDefault();
      const label = document.createElement("label");
      label.append("Other amount ", other);
      card.append(stakes, helps, passed, failed);
      if (Number.isInteger(bonus)) {
        const roll = Object.assign(document.createElement("button"), {type: "button", className: "quiet-button", disabled: saveBusy,
          textContent: "Roll it for me (" + (bonus >= 0 ? "+" : "−") + Math.abs(bonus) + (die ? " + 1d" + die : "") + (swing.swing ? swing.swing > 0 ? ", advantage" : ", disadvantage" : "") + ")"});
        roll.onclick = () => {
          const made = statEffects.rollSave(previewEncounter.current(), SAVE_KEYS[save.ability], saveNotes.swing(previewEncounter.current(), notes));
          saveDrafts.set(call.id, {...draft, roll: made});
          send(made.total >= save.dc ? "succeeded" : "failed");
        };
        card.append(roll);
      }
      card.append(label);
      if (draft.roll) card.append(rolled);
      return card;
    }));
  }
  // End-of-fight recap (R86): once the DM ends the encounter, the room's log summed up, with
  // a button to keep it in the Journal.
  // The pop-up (R101) opens by itself once, when a fight this sheet watched ends.
  let sawRunning = false;
  function renderRecap(state) {
    const host = document.getElementById("party-recap");
    if (!host) return;
    const recap = board() && !state.combat.running ? fightRecap(state.combat.log, state.combat.round) : null;
    const popup = celebrate => recapPopup.show(recap, {celebrate, actions: [{label: "Add to Journal", run: () => {
      recapPopup.close();
      journalControls.draft("Fight recap", recap.text);
    }}]});
    // The log can reach players a poll after the end, so the pop-up waits for it.
    if (board()?.joined && state.combat.running) sawRunning = true;
    else if (sawRunning && recap) { sawRunning = false; if (sheetSettings.get("recapPopup")) popup(true); }
    else if (!board()) sawRunning = false;
    if (!recap) recapPopup.close();
    document.getElementById("party-recap-show").onclick = () => recap && popup(false);
    // R243: the pop-up has the words and Add to Journal, so the column keeps only its button.
    host.hidden = !recap;
  }
  function railError(message) {
    const note = document.getElementById("party-encounter-note");
    if (!note) return;
    note.textContent = message;
    note.hidden = false;
    note.dataset.error = "true";
    setTimeout(() => { delete note.dataset.error; document.dispatchEvent(new Event("preview-encounter-change")); }, 6000);
  }
  // A Protector cannon shows its 10-foot healing range on the map for as long as it is
  // around, as a template centred on the cannon's token. Its inside list picks the allies a
  // Protector activation reaches.
  const AURA = "Protector aura";
  // R104: a calm sea green, never the yellow of the turn ring.
  const AURA_COLOUR = "#4db6ac";
  const auraPending = new Set();
  const isProtector = card => /ELDRITCH_CANNON_PROTECTOR$/i.test(card.templateId || "") || /^Eldritch Cannon\b.*Protector\b/i.test(card.name || "");
  function syncAuras(state, mine, cards) {
    if (!state.combat.joined || !mine) return;
    const submitted = new Set((mine.companions || []).map(c => c.local_id));
    const wanted = cards.filter(card => isProtector(card) && submitted.has(card.id));
    const auras = (state.combat.templates || []).filter(t => t.anchor != null && t.spell === AURA);
    for (const card of wanted) {
      if (auras.some(t => t.anchor === card.id) || auraPending.has(card.id)) continue;
      auraPending.add(card.id);
      templateEdit({kind:"place_template", template:{id:crypto.randomUUID(), spell:AURA, shape:"emanation", size:10, lasts:"removed", anchor:card.id, colour:AURA_COLOUR}})
        .catch(() => {}).finally(() => setTimeout(() => auraPending.delete(card.id), 5000));
    }
    for (const aura of auras) {
      if (wanted.some(card => card.id === aura.anchor) || clearing.has(aura.id)) continue;
      clearing.add(aura.id);
      templateEdit({kind:"clear_template", id:aura.id}).catch(() => clearing.delete(aura.id));
    }
  }
  // Sheet target IDs (see partyActions.targets) inside a cannon's aura, the cannon included,
  // or null while the map has not reported.
  function auraTargets(cardId) {
    const combat = board();
    const aura = (combat?.templates || []).find(t => t.anchor === cardId && t.spell === AURA);
    if (!aura || !Array.isArray(aura.inside)) return null;
    const byRow = new Map();
    for (const row of combat.rows) {
      if (row.key === "owner") {
        byRow.set(row.id, "owner");
        for (const [local, id] of Object.entries(row.companion_rows || {})) byRow.set(id, String(local));
      } else if (row.key?.startsWith("companion:")) byRow.set(row.id, row.key.slice(10));
      // Another player's own row (companion rows name their owner too, but are not that player).
      else if (row.member_id && Array.isArray(row.shared)) byRow.set(row.id, "party:" + view.room_id + ":" + row.member_id);
    }
    const result = new Set([String(cardId)]);
    for (const id of aura.inside) if (byRow.has(id)) result.add(byRow.get(id));
    return result;
  }
  // Owlbear spell templates. The room keeps them; the DM's Owlbear extension draws them.
  const SHAPES = {sphere:"sphere", cylinder:"cylinder", cone:"cone", cube:"cube", line:"line", emanation:"aura around you"};
  const LASTS = {turn:"This turn", concentration:"While you concentrate", removed:"Until you remove it"};
  // R241: a short drop hides the encounter. Wait for it before calling the edit lost.
  const reconnecting = () => /^Reconnecting/.test(view?.state || "");
  async function backInTouch(limit) {
    while (reconnecting() && Date.now() < limit) await new Promise(resolve => setTimeout(resolve, 300));
    if (reconnecting()) throw new Error("The DM's computer can't be reached. Tell the DM instead.");
    if (!sendEdit || !board()?.joined) throw new Error("Join the party encounter to place templates.");
  }
  async function templateEdit(edit) {
    const limit = Date.now() + 20_000;
    // The player's own outline colour from Settings (R103) goes on every template they place.
    const outline = sheetSettings.choice("templateOutline");
    if (edit.kind === "place_template" && /^#[0-9a-f]{6}$/i.test(outline)) edit = {...edit, template: {...edit.template, outline}};
    for (let attempt = 1; ; attempt++) {
      await backInTouch(limit);
      try { await sendEdit(view, edit); break; }
      catch (error) {
        // Another edit landed first. A joined sheet's view of the room can lag by a couple of
        // seconds, so wait for a newer revision and try again.
        if (attempt === 4 || !/revision|updated order/i.test(error.message)) throw error;
        await new Promise(resolve => setTimeout(resolve, 1200));
        await refreshView();
      }
    }
    await refreshView();
  }
  async function syncTemplates(state) {
    const host = document.getElementById("party-templates");
    const templates = state.combat?.templates || [];
    const focus = previewEncounter.current().focus?.active?.id ?? null;
    // Concentration templates go when this sheet's concentration ends or changes.
    for (const template of templates) {
      if (template.lasts !== "concentration" || template.focus === focus || clearing.has(template.id)) continue;
      clearing.add(template.id);
      // Keep the ID after success: this sheet's view can show the template for a moment longer.
      templateEdit({kind:"clear_template", id:template.id}).catch(() => clearing.delete(template.id));
    }
    if (!host) return;
    lastTemplates = templates;
    lastAreas = state.combat?.areas || [];
    renderTemplates();
    combatTools.renderHit();
  }
  // Who is inside each template (O4): the DM's map suggests rows, and the caster confirms or
  // edits the list. Choices stay on this sheet until confirmed.
  let lastTemplates = [], lastAreas = [];
  // Applied notices clear themselves once this player's own next turn has ended.
  let turnsEnded = 0, onTurn = false;
  function watchTurn() {
    const progress = previewEncounter.current().progress;
    const mine = Boolean(progress?.partyClock) && progress.current === "owner";
    if (onTurn && !mine) turnsEnded += 1;
    onTurn = mine;
  }
  function untilMyTurnEnds() {
    watchTurn();
    const due = turnsEnded + (onTurn ? 2 : 1);
    const fight = board()?.running ? board().id : null;
    return () => {
      watchTurn();
      return turnsEnded >= due || Boolean(fight && view && (!board()?.running || board().id !== fight));
    };
  }
  const resolved = new Map();
  function cleared(area) {
    if (!area.results) return false;
    if (!resolved.has(area.id)) resolved.set(area.id, untilMyTurnEnds());
    return resolved.get(area.id)();
  }
  document.addEventListener("preview-encounter-change", () => { watchTurn(); renderTemplates(); });
  // Area damage (O5): roll the template's dice on this sheet. The DM applies saves and defenses.
  function rollDice(text) {
    const terms = String(text || "").replace(/\s+/g, "").match(/[+-]?(\d+d\d+|\d+)/gi) || [];
    let total = 0, dice = false;
    for (const term of terms) {
      const sign = term.startsWith("-") ? -1 : 1;
      const body = term.replace(/^[+-]/, "");
      const [count, sides] = body.toLowerCase().split("d").map(Number);
      if (sides) {
        if (count > 100 || sides > 1000) return null;
        dice = true;
        for (let i = 0; i < count; i++) total += sign * (Math.floor(Math.random() * sides) + 1);
      } else total += sign * count;
    }
    return dice ? Math.max(0, total) : null;
  }
  const ABILITY = {strength:"STR", dexterity:"DEX", constitution:"CON", intelligence:"INT", wisdom:"WIS", charisma:"CHA"};
  const picks = new Map();
  function rowName(row) { return row.key === "owner" ? "You" : row.name; }
  function pickFor(template) {
    const suggested = template.inside || [];
    const key = JSON.stringify(suggested);
    let pick = picks.get(template.id);
    if (!pick) pick = {key, chosen:new Set(template.confirmed || suggested), edited:Boolean(template.confirmed)};
    if (pick.key !== key && !pick.edited) Object.assign(pick, {key, chosen:new Set(suggested)});
    picks.set(template.id, pick);
    return pick;
  }
  function renderTemplates() {
    const host = document.getElementById("party-templates");
    // Companion auras live on the map; the Protector dialog uses them.
    const templates = lastTemplates.filter(t => t.anchor == null);
    // Visible rows only; the server already leaves unrevealed enemies out of the suggestions.
    const rows = (board()?.rows || []).filter(row => row.score !== null || row.key === "owner");
    for (const id of picks.keys()) if (!templates.some(t => t.id === id)) picks.delete(id);
    const NIL = "00000000-0000-0000-0000-000000000000";
    const direct = lastAreas.filter(area => area.template === NIL && area.save && !cleared(area)).slice(-3);
    const signature = JSON.stringify([templates, direct.map(area => area.id), lastAreas, rows.map(r => [r.id, rowName(r)]),
      [...picks].map(([id, p]) => [id, p.key, p.edited, [...p.chosen], p.rolled])]);
    if (host.dataset.signature === signature) return;
    host.dataset.signature = signature;
    // Keep focus in the damage box or a checkbox across the rebuild, so typing is not lost.
    const focusLabel = host.contains(document.activeElement) ? document.activeElement.getAttribute("aria-label") : null;
    queueMicrotask(() => {
      if (!focusLabel) return;
      const again = [...host.querySelectorAll("[aria-label]")].find(node => node.getAttribute("aria-label") === focusLabel);
      again?.focus();
    });
    // Save spells sent from the cast dialog have no template. Show the latest three. A hit (R171)
    // has no save and says what became of it beside its Attack button.
    const names = new Map(rows.map(row => [row.id, rowName(row)]));
    host.hidden = !templates.length && !direct.length;
    const sends = direct.map(area => {
      const card = document.createElement("div");
      card.className = "party-template";
      const line = document.createElement("p");
      line.className = "party-template-note party-template-sent";
      const head = document.createElement("strong");
      head.textContent = area.spell;
      line.append(head, " · " + (area.results
        ? "Applied by the DM: " + (area.results.map(r => (names.get(r.row) || "a hidden creature") + " took " + r.amount).join(", ") || "no damage")
        : "Sent " + area.amount + " damage to the DM. Waiting for saves."));
      card.append(line);
      return card;
    });
    host.replaceChildren(...sends, ...templates.map(template => {
      const card = document.createElement("div");
      card.className = "party-template";
      const title = document.createElement("p");
      const name = document.createElement("strong");
      name.textContent = template.spell;
      const remove = document.createElement("button");
      Object.assign(remove, {type:"button", className:"quiet-button", textContent:"✕", title:"Remove this template from Owlbear"});
      remove.setAttribute("aria-label", "Remove " + template.spell + " template");
      remove.onclick = async () => {
        remove.disabled = true;
        try { await templateEdit({kind:"clear_template", id:template.id}); }
        catch (error) { remove.disabled = false; remove.title = error.message; }
      };
      // The name on its own line with the remove button beside it, and the shape and duration
      // underneath, so a long name never splits the size across lines.
      title.className = "party-template-head";
      const heading = document.createElement("span");
      const meta = document.createElement("small");
      meta.textContent = template.size + "-ft " + (SHAPES[template.shape] || template.shape) + (LASTS[template.lasts] ? " · " + LASTS[template.lasts] : "");
      heading.append(name, meta);
      title.append(heading, remove);
      card.append(title);
      if (template.damage) card.append(ruleLine(template));
      const pick = pickFor(template);
      const suggested = new Set(template.inside || []);
      const note = document.createElement("p");
      note.className = "party-template-note";
      note.className = "party-template-label";
      note.textContent = template.inside === undefined ? "Targets · waiting for the map"
        : suggested.size ? "Targets · inside on the map" : "Targets · nobody inside on the map";
      card.append(note);
      const list = document.createElement("div");
      list.className = "party-template-targets";
      const box = row => {
        const label = document.createElement("label");
        const input = Object.assign(document.createElement("input"), {type:"checkbox", checked:pick.chosen.has(row.id)});
        input.onchange = () => {
          if (input.checked) pick.chosen.add(row.id); else pick.chosen.delete(row.id);
          pick.edited = true;
          renderTemplates();
        };
        label.append(input, document.createTextNode(rowName(row)));
        return label;
      };
      const listed = rows.filter(row => suggested.has(row.id) || pick.chosen.has(row.id));
      list.append(...listed.map(box));
      const others = rows.filter(row => !suggested.has(row.id) && !pick.chosen.has(row.id));
      if (others.length) {
        const more = document.createElement("details");
        const summary = document.createElement("summary");
        summary.textContent = "Add a target";
        more.append(summary, ...others.map(box));
        list.append(more);
      }
      card.append(list);
      const actions = document.createElement("p");
      if (pick.edited && pick.key !== JSON.stringify(template.inside || [])) {
        const reset = Object.assign(document.createElement("button"), {type:"button", className:"quiet-button", textContent:"Use the map's list"});
        reset.onclick = () => { Object.assign(pick, {key:JSON.stringify(template.inside || []), chosen:new Set(template.inside || []), edited:false}); renderTemplates(); };
        actions.append(reset);
      }
      const chosen = rows.filter(row => pick.chosen.has(row.id)).map(row => row.id);
      if (template.damage) {
        card.append(...areaControls(template, pick, chosen, rows));
        card.append(actions);
        return card;
      }
      const same = JSON.stringify(template.confirmed || null) === JSON.stringify(chosen);
      const confirm = Object.assign(document.createElement("button"), {type:"button", textContent: same ? "Targets confirmed" : "Confirm targets", disabled: same});
      confirm.onclick = async () => {
        confirm.disabled = true;
        try {
          await templateEdit({kind:"confirm_template", id:template.id, targets:chosen});
          pick.edited = true;
        } catch (error) { confirm.disabled = false; confirm.title = error.message; }
      };
      actions.append(confirm);
      card.append(actions);
      return card;
    }));
  }
  // "3d8 radiant · WIS save DC 15, half" under the template's name.
  function ruleLine(template) {
    const rule = document.createElement("p");
    rule.className = "party-template-rule";
    const save = template.save ? " · " + ABILITY[template.save.ability] + " save DC " + template.save.dc
      + (template.save.on_success === "half" ? ", half" : ", none") + " on a success" : "";
    rule.textContent = template.damage + " " + (template.damage_type || "")
      + (template.extra_damage ? " + " + template.extra_damage + " " + template.extra_damage_type : "") + save;
    return rule;
  }
  // The damage line, the send button and the outcome of the latest application.
  function areaControls(template, pick, chosen, rows) {
    const nodes = [];
    let send = null;
    const sent = lastAreas.filter(area => area.template === template.id);
    const latest = sent[sent.length - 1];
    // The damage box starts empty unless the player asked the sheet to roll for them. It keeps
    // its number after sending; a zone spell clears it once the DM applies the last send.
    const auto = sheetSettings.get("autoRollArea");
    // R112: a second damage type has its own box, rolled with the first.
    const two = Boolean(template.extra_damage);
    if (pick.rolled === undefined) pick.rolled = auto ? rollDice(template.damage) : null;
    if (two && pick.extra === undefined) pick.extra = auto ? rollDice(template.extra_damage) : null;
    if (latest?.results && pick.resetFor !== latest.id) {
      if (pick.resetFor !== undefined || pick.sentRoll !== undefined) {
        pick.rolled = auto ? rollDice(template.damage) : null;
        if (two) pick.extra = auto ? rollDice(template.extra_damage) : null;
      }
      pick.resetFor = latest.id;
      pick.sentRoll = undefined;
    }
    const line = document.createElement("p");
    line.className = "party-template-damage";
    const amount = Object.assign(document.createElement("input"), {type:"number", min:0, max:100000, value:pick.rolled ?? "",
      placeholder: two ? template.damage_type || "First" : "Total"});
    amount.setAttribute("aria-label", template.spell + (two && template.damage_type ? " " + template.damage_type : "") + " damage");
    amount.oninput = () => {
      pick.rolled = amount.value === "" ? null : amount.valueAsNumber;
      send.disabled = blocked();
    };
    line.append(amount);
    if (two) {
      const second = Object.assign(document.createElement("input"), {type:"number", min:0, max:100000, value:pick.extra ?? "", placeholder:template.extra_damage_type});
      second.setAttribute("aria-label", template.spell + " " + template.extra_damage_type + " damage");
      second.oninput = () => {
        pick.extra = second.value === "" ? null : second.valueAsNumber;
        send.disabled = blocked();
      };
      line.append(" + ", second);
    }
    const reroll = Object.assign(document.createElement("button"), {type:"button", className:"quiet-button",
      textContent: pick.rolled == null ? "Roll" : "Reroll", title:"Roll " + template.damage + (two ? " and " + template.extra_damage : "")});
    reroll.onclick = () => {
      pick.rolled = rollDice(template.damage);
      if (two) pick.extra = rollDice(template.extra_damage);
      renderTemplates();
    };
    line.append(reroll);
    const names = new Map(rows.map(row => [row.id, rowName(row)]));
    if (latest) {
      const outcome = document.createElement("p");
      outcome.className = "party-template-status";
      outcome.dataset.state = latest.results ? "applied" : "waiting";
      outcome.textContent = latest.results
        ? "DM applied: " + (latest.results.map(r => (names.get(r.row) || "a hidden creature") + " took " + r.amount).join(", ") || "no damage")
        : "Sent " + latest.amount + (latest.extra ? " + " + latest.extra.amount : "") + ". Waiting for the DM.";
      nodes.push(outcome);
    }
    // Instant spells are sent once. Zone spells can be sent again on later turns.
    const repeat = template.lasts === "concentration";
    const pending = latest && !latest.results;
    const blocked = () => !chosen.length || pending || (latest && !repeat) || !Number.isInteger(pick.rolled) || (two && !Number.isInteger(pick.extra));
    send = Object.assign(document.createElement("button"), {type:"button",
      className:"party-template-send", textContent: latest && repeat ? "Send again" : "Send to DM", disabled: blocked()});
    send.title = "Send the damage and targets to the DM, who rolls saves and applies it";
    send.onclick = async () => {
      send.disabled = true;
      try {
        const request = {id:crypto.randomUUID(), template:template.id, amount:pick.rolled, targets:chosen};
        if (two) request.extra_amount = pick.extra;
        await templateEdit({kind:"send_area", request});
        pick.edited = true;
        pick.sentRoll = pick.rolled;
      } catch (error) { send.disabled = false; send.title = error.message; }
    };
    line.append(send);
    nodes.push(line);
    return nodes;
  }
  const isEnemy = row => row.key !== "owner" && !String(row.key).startsWith("companion:") && !row.member_id && !Array.isArray(row.shared) && row.stance !== "ally";
  // R240: a cast the DM's dashboard already heard is that entry in the log, by this sheet's name for it.
  const heardFirst = spell => {
    const entry = (board().heard || []).find(entry => templates.heardAs(entry.name).trim().toLowerCase() === spell.trim().toLowerCase());
    return entry ? {heard: entry.id} : {};
  };
  const templates = {
    heardAs: name => name,
    available: () => Boolean(board()?.joined),
    mapLinked: () => Boolean(board()?.map_linked),
    // Rows a cone or line can point at. Hidden enemies are left out.
    targets: () => (board()?.rows || []).filter(row => row.key !== "owner" && row.score !== null && !row.lair_turn)
      .map(row => {
        // The sheet's own key for this creature: another player is listed by member, not by turn.
        const member = Array.isArray(row.shared) && partyActions.members().find(m => m.member_id === row.member_id);
        return {id:row.id, key:member ? partyActions.memberKey(member) : row.key, name:row.name, enemy:isEnemy(row), gone:isEnemy(row) && Boolean(row.down)};
      }),
    // R171: who a hit can land on, once the fight is running.
    foes: () => (board()?.joined && board().running ? board().rows : [])
      .filter(row => isEnemy(row) && row.score !== null && !row.lair_turn && !row.guest && !row.down)
      .map((row, _, all) => ({id:row.id, name:row.name + (all.filter(other => other.name === row.name).length > 1 ? " (" + row.score + ")" : "")})),
    sent: id => lastAreas.find(area => area.id === id),
    // Unrevealed enemies reach this sheet as rows with no score.
    hiddenEnemies: () => (board()?.rows || []).some(row => row.score === null && !row.lair_turn && isEnemy(row)),
    place: template => templateEdit({kind:"place_template", template}),
    clear: id => templateEdit({kind:"clear_template", id}),
    sentFrom: id => lastAreas.filter(area => area.template === id).map(area => area.amount + (area.extra?.amount || 0)),
    // A save spell aimed from the cast dialog without a template (R76).
    sendSpell: request => templateEdit({kind:"send_spell", request}),
    // R216: Sap or Slow on an enemy, until this player's next turn starts.
    markEnemy: (target, mark) => templateEdit({kind:"mark_enemy", target, mark}),
    // Tells the fight log about a cast (R86). Only while the shared encounter is running.
    logCast: spell => board()?.joined && board().running ? templateEdit({kind:"cast", spell, ...heardFirst(spell)}) : Promise.resolve(),
    // HP changed on the sheet itself, for the fight recap (R94). The room credits whoever's turn it is.
    logHp: (healing, amount) => board()?.joined && board().running && Number.isInteger(amount) && amount > 0
      ? templateEdit({kind:"log_hp", healing, amount: Math.min(amount, 1000000)}).catch(() => {}) : Promise.resolve(),
    rollDice,
    auraTargets,
  };
  // The shared encounter as this player sees it, whether or not they have joined it yet.
  function board() {
    if (!view?.combat || view.ended || !view.self_id || view.role === "host") return null;
    if (!view.combat.joined && left === view.room_id + "/" + view.combat.id) return null;
    return view.combat;
  }
  // R264: a range on the DM's map, around this player's token. Null takes it away.
  async function showReach(reach) {
    await ask("reach", reach);
    await refreshView();
  }
  // Other players in the room, for the combat rail. The DM is left out.
  function companionsAtTable() {
    if (!board()) return [];
    return (view.members || []).filter(member => member.member_id !== view.self_id && member.member_id !== view.dm_id)
      .map(member => member.name);
  }
  // R110: the portrait look for a turn-list row: this sheet's own row, or another player's.
  // Enemies and companions get none.
  function lookFor(row) {
    if (row?.key === "owner") return {class: document.body.dataset.class || "", portrait: window.portraitToken?.url?.() || null};
    if (row?.guest) return row.look || {};
    if (!board() || !Array.isArray(row?.shared) || !row.member_id) return null;
    const member = (view.members || []).find(member => member.member_id === row.member_id);
    return member ? member.look || {} : null;
  }
  let lastPortraits = "";
  window.portraitToken?.onChange(() => document.dispatchEvent(new Event("preview-encounter-change")));
  const portraitKey = () => JSON.stringify([(view?.members || []).map(member => [member.member_id, member.look?.class, member.look?.portrait?.length]),
    window.portraitToken?.url?.()?.length]);
  return {rows, setup, release, remember, board, reconnecting, players: companionsAtTable, templates, isEnemy, ownSave, lookFor, portraitKey, untilMyTurnEnds, showReach, railError};
})();

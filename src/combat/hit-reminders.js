// R200 to R203: what a player forgets the moment they are hit. Their own resistance, the
// reactions that answer a hit, what keeps them up at 0 HP, and damage they deal back. Every
// change goes through concentrationControls.applyDamage, which hands the hit over twice:
// arrive() before it lands, and land() after. The last hit is kept as progress.hit, so Undo,
// backups and a reload keep it, and the panel under the turn heading offers what fits it.
const hitReminders = (() => {
  const byId = (id) => document.getElementById(id);
  const {TYPES} = playerTraits;
  const ELEMENTS = ["acid", "cold", "fire", "lightning", "thunder"];
  const half = (amount) => Math.floor(amount / 2);
  const list = (values) => values.length < 2 ? values.join("") : values.slice(0, -1).join(", ") + " and " + values.at(-1);
  const typesOf = (types) => (Array.isArray(types) ? types : []).flatMap(({damage_type, amount}) => {
    const named = TYPES.filter((type) => new RegExp("\\b" + type + "\\b", "i").test(damage_type || ""));
    return named.length ? [{named, amount: Number.isInteger(amount) ? amount : null}] : [];
  });

  /** What a damage offer from the room says about itself. */
  function fromOffer(offer) {
    return {types: offer.types, could: offer.could, by: offer.by, melee: offer.melee, offer: offer.offer_id,
      attack: offer.hit ? true : /^DM( damage)?$/.test(offer.source) ? null : false};
  }

  // C1: what gets through this character's own resistances. Only a known type that is surely
  // resisted halves by itself; anything else waits for the player's Half button.
  function reduce(state, amount, types) {
    const parts = typesOf(types);
    const defenses = playerTraits.defenses(state);
    const met = parts.map(({named}) => {
      const each = named.map((type) => defenses.get(type));
      return each.every((defense) => defense?.sure) ? {factor: Math.max(...each.map((defense) => defense.factor)), why: each[0].why} : null;
    });
    const why = [...new Set(met.filter(Boolean).map((defense) => defense.why))];
    const cut = (value, defense) => defense ? defense.factor ? half(value) : 0 : value;
    if (!why.length) return {taken: amount, why: []};
    if (parts.every((part) => part.amount !== null) && parts.reduce((sum, part) => sum + part.amount, 0) === amount)
      return {taken: parts.reduce((sum, part, index) => sum + cut(part.amount, met[index]), 0), why};
    if (met.every(Boolean) && new Set(met.map((defense) => defense.factor)).size === 1) return {taken: cut(amount, met[0]), why};
    // Part of it is resisted, but nobody said how much that part was.
    return {taken: amount, why: [], part: {types: parts.filter((_, index) => met[index]).flatMap((part) => part.named), why, factor: Math.max(...met.filter(Boolean).map((defense) => defense.factor))}};
  }
  const typeWords = (types) => [...new Set(typesOf(types).flatMap((part) => part.named))].join(" and ");

  function arrive(state, amount, info = {}) {
    const {taken, why, part} = reduce(state, amount, info.types);
    return {raw: amount, taken, why, ...(part ? {part} : {}), ...info};
  }

  const fallen = (hp, amount) => {
    const absorbed = Math.min(hp.temporary || 0, amount);
    return {current: Math.max(0, hp.current - (amount - absorbed)), temporary: (hp.temporary || 0) - absorbed};
  };

  /** Keeps the hit. Returns whether it should hold concentration: the character is at 0 HP,
   *  and something on their sheet could still change that. */
  function land(state, hit, before, pending) {
    if (!before) return false;
    const progress = state.progress ||= previewEncounter.emptyProgress();
    const after = encounterTracker.hp(state);
    const armored = Boolean(playerTraits.effectNamed(state, "Armor of Agathys")?.hitBack);
    progress.hit = {...hit, ...(armored ? {armored} : {}), id: ++progress.sequence, turn: progress.turnSequence || 0, at: Date.now(), pending: pending ?? null,
      before: {current: before.current, temporary: before.temporary || 0}, after: {current: after.current, temporary: after.temporary || 0}};
    const offered = options(state).some((option) => option.saves);
    if (state.focus.active && before.current > 0 && after.current === 0 && offered) progress.hit.held = true;
    return progress.hit.held === true;
  }

  function dropFocus(state) {
    previewEncounter.log(state, "effect", "Concentration ended · " + (state.focus.active?.name || ""));
    state.focus.active = null;
    state.focus.pending = [];
  }

  /** Changes how much of the kept hit got through. Later healing or damage stays as it was. */
  function settle(state, taken, {stay = 0} = {}) {
    const progress = state.progress, hit = progress.hit, hp = encounterTracker.hp(state);
    const next = fallen(hit.before, taken);
    if (stay && next.current === 0) next.current = stay;
    const current = Math.max(0, Math.min(hp.max ?? 0xffffffff, hp.current + next.current - hit.after.current));
    progress.hp = {...hp, current, temporary: (hp.temporary || 0) === hit.after.temporary ? next.temporary : hp.temporary || 0};
    hit.taken = taken;
    hit.after = next;
    const focus = state.focus;
    const check = {damage: taken, dc: Math.max(10, half(taken))};
    if (focus.rules === "2024") check.dc = Math.min(30, check.dc);
    if (current === 0) {
      if (hp.current === 0) delete progress.deathSaves;
      deathSaves.damaged(state, hit.before, Math.max(0, taken - hit.before.temporary));
      if (focus.active && !hit.held) dropFocus(state);
    } else if (hit.held) {
      delete hit.held;
      if (focus.active && taken) focus.pending.push({id: hit.pending = ++focus.sequence, ...check});
    } else {
      const waiting = focus.pending.find((entry) => entry.id === hit.pending);
      if (waiting && taken) Object.assign(waiting, check);
      else if (waiting) focus.pending = focus.pending.filter((entry) => entry !== waiting);
      else if (focus.active && taken && !hit.pending) focus.pending.push({id: hit.pending = ++focus.sequence, ...check});
    }
  }

  // Staying down is the end of the matter once the player goes on: a death save, a new turn.
  previewEncounter.reconcile((draft) => {
    const hit = draft.progress?.hit;
    if (!hit?.held) return;
    const marks = draft.progress.deathSaves;
    const down = encounterTracker.hp(draft)?.current === 0;
    if (down && !marks?.successes && !marks?.failures && !marks?.stable && !marks?.dead && (draft.progress.turnSequence || 0) === hit.turn) return;
    delete hit.held;
    if (down && draft.focus.active) dropFocus(draft);
  });
  // Armor of Agathys lasts only while its temporary HP does.
  previewEncounter.reconcile((draft) => {
    const armor = playerTraits.effectNamed(draft, "Armor of Agathys");
    if (armor?.hitBack && !encounterTracker.hp(draft)?.temporary) armor.ended = true;
  });

  // Reactions that answer damage, read once from the sheet.
  const answers = /\b(?:when|if|immediately after)\b[^.]*\b(?:you (?:take|are (?:hit|damaged)|'re hit)|(?:hits?|damages?|misses or hits) you|(?:deals|dealt) [^.]*to you|damage [^.]*(?:to|against) you)\b/i;
  const halves = /\bhal(?:ve|f)\b[^.]*\bdamage\b/i;
  const lowers = /\breduce(?:s|d)?\b[^.]*\bdamage\b/i;
  const reactions = playerTraits.features.filter((entry) => (entry.timing === "reaction" || /\breaction\b/i.test(entry.text)) && answers.test(entry.text))
    .map((entry) => {
      const sentence = entry.text.split(/(?<=[.!])\s+|\n/).filter((part) => !/\bon a success\b|\bsaving throw\b/i.test(part)).join("\n");
      return {...entry, kind: /hellish rebuke/i.test(entry.text) ? "answer" : halves.test(sentence) ? "half" : lowers.test(sentence) ? "lower" : "answer",
        ranged: /\branged (?:weapon )?attack\b/i.test(entry.text) && !/\bmelee\b/i.test(entry.text), attack: /\battack/i.test(entry.text)};
    });
  const absorb = playerTraits.spell("Absorb Elements"), rebuke = playerTraits.spell("Hellish Rebuke");
  const standFast = playerTraits.matching(/\bdrop to 1(?: hit point| hp)? instead\b|\bhit points? instead (?:change|become)s? to\b/i)
    .filter((entry) => /\b0 (?:hit points|hp)\b/i.test(entry.text));

  const lowestSlot = (state, level) => concentrationControls.availableSlots(state, level)
    .sort((a, b) => Number(a.key.split(":")[1]) - Number(b.key.split(":")[1]))[0];
  const slotName = ({key}) => {
    const level = Number(key.split(":")[1]);
    return /^Pact/.test(key) ? "pact slot" : (["", "1st", "2nd", "3rd"][level] || level + "th") + "-level slot";
  };
  const reactionFree = (state) => !actionEconomy.reason(state, "owner", "reaction") && !state.progress?.economyUsed?.owner?.reaction;
  const record = (state, name, what, source) => previewEncounter.log(state, "action", name + " · " + what, source || "");

  function spendFeature(state, entry) {
    const use = playbook.featureUse(entry.key, state);
    if (use?.reason) return false;
    return !use?.resourceKey || encounterTracker.spendResource(state, use.resourceKey, use.cost ?? 1);
  }
  const rageSaves = (state) => 10 + 5 * (state.progress?.relentlessRage || 0);
  function barbarianLevel() {
    // "Lvl 7 · Barbarian 5 / Fighter 2", or "Lvl 11 · Barbarian · ..." for a single class.
    const line = document.querySelector(".identity")?.textContent || "";
    return Number((/barbarian (\d+)/i.exec(line) || /lvl (\d+)/i.exec(line))?.[1]) || 0;
  }
  function rageHp(state, entry) {
    if (!/\btwice your barbarian level\b/i.test(entry.text)) return 1;
    const level = barbarianLevel();
    return level ? Math.min(2 * level, encounterTracker.hp(state)?.max ?? 2 * level) : 1;
  }

  /** Everything the sheet can offer about the kept hit. `run` changes a draft; `form` asks for a
   *  number first; `saves` marks what could bring the character back from 0 HP. */
  function options(state) {
    const hit = state.progress?.hit;
    if (!hit || hit.done || hit.before.current === 0) return [];
    const found = [];
    const act = (label, run, extra = {}) => found.push({label, run, ...extra});
    const known = typesOf(hit.types).flatMap((part) => part.named);
    const defenses = playerTraits.defenses(state);
    const took = hit.taken;

    if (hit.why?.length && !hit.reacted) act("Take all " + hit.raw, (draft) => {
      const kept = draft.progress.hit;
      kept.why = [];
      kept.undone = true;
      settle(draft, kept.raw);
      return "taking the full damage";
    }, {quiet: true, title: list(hit.why) + " lowered it. Press this if that doesn't apply here."});
    else if (hit.why?.length) { /* Already halved, and a reaction followed. */ }
    else if (hit.part) found.push({form: "How much of it was " + list([...new Set(hit.part.types)]) + "?", label: hit.part.factor ? "Halve that part" : "Ignore that part", max: hit.raw, saves: true, run: (draft, amount) => {
      const kept = draft.progress.hit;
      settle(draft, Math.max(0, kept.taken - (kept.part.factor ? amount - half(amount) : amount)));
      kept.why = kept.part.why;
      delete kept.part;
      return "halving part of the damage";
    }});
    else if (!hit.undone && took > 0) {
      // R243: with no type given, only one the attacker can deal. When nobody can tell, a blow.
      const possible = hit.could?.length ? hit.could : playerTraits.WEAPON;
      const fits = [...defenses].filter(([type, defense]) => known.length ? !defense.sure && known.includes(type) : possible.includes(type));
      if (fits.length) {
        const why = [...new Set(fits.map(([, defense]) => defense.why))];
        const only = known.length ? [] : fits.map(([type]) => type);
        act(only.length === 1 || only.length === 2 ? "Half if " + only.join(" or ") : "Half (" + why.slice(0, 2).join(", ") + ")", (draft) => {
          const kept = draft.progress.hit;
          kept.why = why.slice(0, 2);
          settle(draft, half(kept.taken));
          return "halving the damage";
        }, {saves: true, title: why.map((name) => name + " halves " + list(fits.filter(([, defense]) => defense.why === name).map(([type]) => type))).join(". ") + ". Take " + half(took) + " instead of " + took + "."});
      }
    }

    if (sheetSettings.get("remindHit") && took > 0 && !hit.reacted && reactionFree(state) && !(hit.after.current === 0 && !hit.held && encounterTracker.hp(state)?.current === 0 && state.progress.deathSaves?.dead)) {
      for (const entry of reactions) {
        if (entry.attack && entry.kind !== "answer" && hit.attack === false || entry.ranged && hit.melee === true) continue;
        const use = playbook.featureUse(entry.key, state);
        if (use?.reason) continue;
        const pay = (draft) => (draft.progress.hit.reacted = true) && actionEconomy.spend(draft, "owner", "reaction") && spendFeature(draft, entry);
        if (entry.kind === "half") act(entry.name + " · take " + half(took), (draft) => {
          if (!pay(draft)) return false;
          settle(draft, half(draft.progress.hit.taken));
          record(draft, entry.name, "took " + draft.progress.hit.taken, "option:" + entry.key);
          return "using " + entry.name;
        }, {saves: true, title: "Uses your reaction."});
        else if (entry.kind === "lower") found.push({form: entry.name + " lowers it by", label: "Use", max: took, saves: true, title: "Uses your reaction. Roll it and type the total.", run: (draft, amount) => {
          if (!pay(draft)) return false;
          settle(draft, Math.max(0, draft.progress.hit.taken - amount));
          record(draft, entry.name, "took " + draft.progress.hit.taken, "option:" + entry.key);
          return "using " + entry.name;
        }});
        else if (hit.after.current > 0) act(entry.name, (draft) => {
          if (!pay(draft)) return false;
          record(draft, entry.name, "used as a reaction", "option:" + entry.key);
          return "using " + entry.name;
        }, {title: (entry.text.split("\n")[0] || "") + " Uses your reaction."});
      }
      const elements = known.filter((type) => ELEMENTS.includes(type));
      const slot = absorb && (elements.length || !known.length) && playbook.isPrepared(absorb.key, state) && lowestSlot(state, 1);
      if (slot && !hit.why?.length) act("Absorb Elements · " + slotName(slot) + " · take " + half(took), (draft) => {
        if (!actionEconomy.spend(draft, "owner", "reaction") || !encounterTracker.spendResource(draft, slot.key)) return false;
        const progress = draft.progress, level = Number(slot.key.split(":")[1]) || 1;
        progress.hit.reacted = true;
        settle(draft, half(progress.hit.taken));
        const type = elements.length === 1 ? elements[0] : "";
        (progress.effects ||= []).push({id: ++progress.sequence, name: "Absorb Elements", target: "owner", category: "effect", kind: "end", anchor: "owner",
          remaining: 1, clockLimit: 12, ...(type ? {resist: [type]} : {}), source: "option:" + absorb.key,
          notes: "Your first melee hit on your next turn deals an extra " + level + "d6 " + (type || "damage of the same type") + "."});
        previewEncounter.log(draft, "cast", "Cast Absorb Elements · spell slot · took " + progress.hit.taken, "option:" + absorb.key);
        return "casting Absorb Elements";
      }, {saves: true, title: "Uses your reaction. Halves acid, cold, fire, lightning or thunder damage."});
      if (rebuke && hit.after.current > 0 && playbook.isPrepared(rebuke.key, state) && lowestSlot(state, 1))
        act("Hellish Rebuke", null, {open: () => concentrationControls.openCast(rebuke.cast, true), title: "Cast it back at whoever damaged you. Uses your reaction."});
    }

    if (sheetSettings.get("remindDrop") && hit.after.current === 0 && encounterTracker.hp(state)?.current === 0 && !state.progress.deathSaves?.dead) {
      const stay = (draft, name, hp = 1, cost = {}) => {
        settle(draft, draft.progress.hit.taken, {stay: hp});
        draft.progress.hit.reacted = true;
        draft.progress.hit.stayed = {name, ...cost};
        record(draft, name, "stayed up with " + hp + " HP");
        byId("encounter-status").textContent = name + ": you stay up with " + hp + " HP.";
        return "staying up with " + name;
      };
      const ward = playerTraits.effectNamed(state, "Death Ward");
      if (ward) act("Death Ward · stay at 1 HP", (draft) => {
        playerTraits.effectNamed(draft, "Death Ward").ended = true;
        return stay(draft, "Death Ward", 1, {effect: ward.id});
      }, {saves: true, primary: true});
      for (const entry of standFast) {
        if (/^relentless rage$/.test(entry.id)) {
          if (!playerTraits.isRaging(state)) continue;
          const dc = rageSaves(state), hp = rageHp(state, entry);
          act("Relentless Rage · passed DC " + dc + " Con save · " + hp + " HP", (draft) => {
            draft.progress.relentlessRage = (draft.progress.relentlessRage || 0) + 1;
            return stay(draft, "Relentless Rage", hp, {rage: true});
          }, {saves: true, primary: true, key: entry.key, title: "Roll a Constitution save, DC " + dc + ". The DC goes up by 5 each time until you rest."});
        } else {
          if (playbook.featureUse(entry.key, state)?.reason || state.progress.staysUsed?.includes(entry.key)) continue;
          act(entry.name + " · stay at 1 HP", (draft) => {
            const use = playbook.featureUse(entry.key, draft);
            if (use?.resourceKey) { if (!spendFeature(draft, entry)) return false; }
            else draft.progress.staysUsed = [...draft.progress.staysUsed || [], entry.key];
            return stay(draft, entry.name, 1, use?.resourceKey ? {pool: use.resourceKey, count: use.cost ?? 1} : {feature: entry.key});
          }, {saves: true, primary: true, key: entry.key});
        }
      }
    }

    if (sheetSettings.get("remindHit") && hit.attack !== false && hit.melee !== false && !hit.answered) {
      for (const back of hitBacks(state, hit)) found.push({back, title: hit.melee ? "" : "Only if it was a melee attack."});
    }
    return found;
  }

  // C10: damage this character deals back to whoever hits them in melee.
  function hitBacks(state, hit) {
    return effectControls.entries(state).filter((effect) => effect.target === "owner" && effect.hitBack
      && (effectControls.active(effect) || effect.name === "Armor of Agathys" && hit.before.temporary > 0 && hit.armored))
      .map((effect) => ({name: effect.name, ...effect.hitBack}));
  }
  /** Called with a spell just cast on the caster: Armor of Agathys and Fire Shield strike back. */
  function cast(state, proposal, level) {
    const name = playerTraits.clean(proposal.name);
    if (name !== "armor of agathys" && name !== "fire shield") return;
    const progress = state.progress ||= previewEncounter.emptyProgress();
    const old = playerTraits.effectNamed(state, proposal.name);
    if (old) old.ended = true;
    const cold = 5 * (level || 1);
    (progress.effects ||= []).push({id: ++progress.sequence, name: proposal.name, target: "owner", category: "effect", source: "option:" + proposal.key,
      ...(name === "fire shield"
        ? {kind: "seconds", remaining: 600, hitBack: {dice: "2d8", type: ""}, notes: "Warm: resist cold, deal 2d8 fire back. Chill: resist fire, deal 2d8 cold back."}
        : {kind: "seconds", remaining: 3600, hitBack: {amount: cold, type: "cold"}, notes: cold + " cold damage to a creature that hits you in melee while these temporary HP last."})});
    if (name === "armor of agathys") encounterTracker.grantOwnerTemporaryHp(progress, cold);
  }

  // The panel. It says nothing unless there is something to do about the hit.
  const panel = document.createElement("div");
  panel.id = "hit-reminders";
  panel.className = "hit-reminders";
  panel.hidden = true;
  panel.setAttribute("aria-label", "What you can do about the last hit");
  panel.setAttribute("aria-live", "polite");
  byId("party-offer-rail")?.after(panel);
  const make = (tag, text, className) => Object.assign(document.createElement(tag), text == null ? {} : {textContent: text}, className ? {className} : {});
  const button = (label, title, run) => {
    const node = make("button", label);
    node.type = "button";
    if (title) node.title = title;
    node.onclick = run;
    return node;
  };
  const change = (id, run) => previewEncounter.transact((state) => {
    if (state.progress?.hit?.id !== id) return false;
    return run(state);
  });
  // The offer stays until this player's own turn is over, like the notice above it.
  let shown = null, expired = null, signature = "";
  const sent = new Map();
  function live(state, hit) {
    if (shown !== hit.id) {
      const first = shown === null;
      shown = hit.id;
      const turn = hit.turn;
      const tracked = state.progress.partyClock ? partyInitiative.untilMyTurnEnds() : null;
      // An old hit found on loading the page is no longer news.
      expired = first && Date.now() - (hit.at || 0) > 600000 ? () => true
        : () => tracked?.() || !tracked && (previewEncounter.current().progress?.turnSequence || 0) > turn + 1;
    }
    return !expired();
  }

  function render() {
    const state = previewEncounter.current();
    const hit = state.progress?.hit;
    const offered = hit && live(state, hit) ? options(state) : [];
    const foes = hit?.by ? partyInitiative.templates.foes() : [];
    const foe = foes.find((entry) => entry.id === hit?.by);
    const next = JSON.stringify([hit, offered.map((option) => [option.label, option.form, option.back]), foe, [...sent]]);
    if (next === signature) return;
    signature = next;
    panel.hidden = !offered.length;
    const focused = panel.contains(document.activeElement);
    panel.replaceChildren();
    if (!offered.length) return;
    const {id} = hit;
    // For the 3D scenes: one letter per hit, and none for a resistance that was already counted.
    panel.dataset.id = "hit:" + id;
    panel.toggleAttribute("data-quiet", offered.every((option) => option.quiet));
    // The line above the panel already says so for damage that came from the room.
    if (hit.why?.length && !hit.offer) panel.append(make("p", list(hit.why) + ": took " + hit.taken + " of " + hit.raw + (typeWords(hit.types) ? " " + typeWords(hit.types) : "") + ".", "hit-reminder-note"));
    else if (offered.some((option) => option.primary)) panel.append(make("p", "You're at 0 HP. You can still stay up:", "hit-reminder-note"));
    const row = make("div", null, "hit-reminder-actions");
    for (const option of offered) {
      if (option.back) { row.append(backControl(option, hit, foe)); continue; }
      if (option.form) {
        const form = make("form", null, "hit-reminder-form");
        const label = make("label", option.form + " ");
        const amount = Object.assign(make("input"), {type: "number", min: 1, max: option.max, required: true});
        label.append(amount);
        const use = make("button", option.label);
        if (option.title) form.title = option.title;
        form.append(label, use);
        form.onsubmit = (event) => {
          event.preventDefault();
          const value = amount.valueAsNumber;
          if (Number.isInteger(value)) change(id, (draft) => option.run(draft, value));
        };
        row.append(form);
        continue;
      }
      const node = button(option.label, option.title, option.open || (() => change(id, option.run)));
      if (option.primary) node.className = "party-offer-accept";
      if (option.key) node.dataset.stays = option.key;
      row.append(node);
    }
    if (hit.held) row.append(button("Go down", "Drop to 0 HP. Your concentration ends.", () => change(id, (draft) => {
      const kept = draft.progress.hit;
      delete kept.held;
      kept.done = true;
      dropFocus(draft);
      return "going down";
    })));
    const dismiss = button("×", "", () => change(id, (draft) => {
      const kept = draft.progress.hit;
      if (kept.held) { delete kept.held; dropFocus(draft); }
      return (kept.done = true);
    }));
    dismiss.className = "quiet-button hit-reminder-close";
    dismiss.setAttribute("aria-label", "Dismiss");
    row.append(dismiss);
    panel.append(row);
    if (focused) panel.querySelector("button")?.focus({preventScroll: true});
  }

  // One press sends the damage to the DM when the attacker is known; otherwise it is a line to
  // say aloud. The DM still presses Apply, as for any damage a player sends (R171).
  function backControl({back, title}, hit, foe) {
    const what = back.amount ? back.amount + " " + back.type : back.dice + (back.type ? " " + back.type : "");
    const done = sent.get(hit.id + back.name);
    if (done) return make("span", done, "hit-reminder-note");
    if (!foe) return make("span", back.name + ": tell the DM they take " + what + ".", "hit-reminder-note");
    const send = async (amount) => {
      const request = {id: crypto.randomUUID(), spell: back.name, amount, targets: [foe.id], ...(back.type ? {damage_type: back.type} : {})};
      sent.set(hit.id + back.name, "Sending " + amount + " to the DM…");
      render();
      try {
        await partyInitiative.templates.sendSpell(request);
        sent.set(hit.id + back.name, back.name + ": sent " + amount + " to the DM for " + foe.name + ".");
      } catch (error) {
        sent.delete(hit.id + back.name);
        byId("encounter-status").textContent = "The damage was not sent to the DM: " + error.message;
      }
      render();
    };
    if (back.amount) return button(back.name + " · " + what + " back to " + foe.name, title, () => send(back.amount));
    const form = make("form", null, "hit-reminder-form");
    const amount = Object.assign(make("input"), {type: "number", min: 1, max: 1000, required: true, placeholder: back.dice});
    amount.setAttribute("aria-label", back.name + " damage");
    form.append(back.name + " ", amount, " ", make("button", "Send to DM for " + foe.name));
    form.onsubmit = (event) => { event.preventDefault(); if (Number.isInteger(amount.valueAsNumber)) send(amount.valueAsNumber); };
    return form;
  }

  document.addEventListener("preview-encounter-change", render);
  document.addEventListener("sheet-settings-change", render);
  render();
  /** The DM took the kept hit back, so what it cost to stay up or get up again comes back too. */
  function tookBack(state, offer) {
    const progress = state.progress, hit = progress?.hit;
    if (!hit || hit.offer !== offer) return "";
    const {stayed, tired} = hit, back = [];
    if (stayed) {
      if (stayed.effect) { const ward = effectControls.entries(state).find((effect) => effect.id === stayed.effect); if (ward) delete ward.ended; }
      if (stayed.rage) progress.relentlessRage = Math.max(0, (progress.relentlessRage || 0) - 1);
      if (stayed.pool) progress.used[stayed.pool] = Math.max(0, (progress.used[stayed.pool] || 0) - stayed.count);
      if (stayed.feature) progress.staysUsed = (progress.staysUsed || []).filter((key) => key !== stayed.feature);
      back.push(stayed.name);
    }
    if (tired) { characterTrackers.lessTired(state); back.push("a level of exhaustion"); }
    delete progress.hit;
    return back.length ? list(back) + " undone too" : "";
  }
  function rested(state) {
    if (!state.progress) return;
    delete state.progress.relentlessRage;
    delete state.progress.staysUsed;
    delete state.progress.hit;
  }
  return {arrive, land, reduce, fromOffer, typeWords, cast, rested, tookBack, barbarianLevel, options};
})();

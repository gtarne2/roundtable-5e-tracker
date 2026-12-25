// Condition rules on hover (R102): a short summary of each standard condition, written for this
// app from the SRD (CC BY 4.0). The DM dashboard, the player sheet, the combat scenes and the phone
// page all load this file.
// Where the 2024 rules differ in a way that matters at the table, the summary says so.
// These are function declarations so scripts earlier in the bundle can call them while loading.
function conditionRules() {
  return conditionRules.table ||= {
  blinded: "Can't see; fails checks that need sight. Attacks against it have advantage; its attacks have disadvantage.",
  charmed: "Can't attack the charmer or target it with harmful abilities or magic. The charmer has advantage on social checks with it.",
  deafened: "Can't hear; fails checks that need hearing.",
  exhaustion: "2014: levels 1–6 (disadvantage on checks, speed halved, disadvantage on attacks and saves, HP max halved, speed 0, death). 2024: each level is −2 to d20 tests and −5 ft speed; level 6 is death. A long rest removes one level.",
  frightened: "Disadvantage on checks and attacks while the source of its fear is in sight. Can't willingly move closer to it.",
  grappled: "Speed 0. Ends if the grappler is incapacitated or it is moved out of reach. 2024: also disadvantage on attacks against anyone but the grappler.",
  hexed: "Takes an extra 1d6 necrotic damage each time the caster hits it with an attack. Disadvantage on checks with one ability the caster chose. Ends with the caster's concentration.",
  incapacitated: "Can't take actions or reactions. 2024: also no bonus actions, concentration breaks, can't speak, and disadvantage on initiative.",
  invisible: "Can't be seen without magic or a special sense. Attacks against it have disadvantage; its attacks have advantage.",
  paralyzed: "Incapacitated; can't move or speak. Fails Strength and Dexterity saves. Attacks against it have advantage, and hits from within 5 ft are critical hits.",
  petrified: "Turned to stone: incapacitated, can't move or speak, unaware. Attacks against it have advantage. Fails Strength and Dexterity saves. Resistance to all damage; immune to poison and disease.",
  poisoned: "Disadvantage on attack rolls and ability checks.",
  prone: "Can only crawl unless it spends half its speed to stand. Its attacks have disadvantage. Attacks against it have advantage within 5 ft and disadvantage from farther away.",
  restrained: "Speed 0. Its attacks have disadvantage; attacks against it have advantage. Disadvantage on Dexterity saves.",
  stunned: "Incapacitated. Fails Strength and Dexterity saves. Attacks against it have advantage. 2014: also can't move and can speak only falteringly.",
  unconscious: "Incapacitated, can't move or speak, unaware; drops what it holds and falls prone. Fails Strength and Dexterity saves. Attacks against it have advantage, and hits from within 5 ft are critical hits.",
  sapped: "Disadvantage on its next attack roll, until the start of the attacker's next turn (Sap weapon mastery). Clear it once it has attacked.",
  slowed: "Speed 10 feet lower until the start of the attacker's next turn (Slow weapon mastery). It doesn't add up.",
  concentrating: "Taking damage calls for a Constitution save, DC 10 or half the damage (whichever is higher; 2024 caps it at 30). Incapacitation or casting another concentration spell ends it.",
  };
}
function conditionRule(name) {
  const key = String(name || "").trim().toLowerCase().replace(/\s*\(.*\)$/, "").replace(/\s+\d+( ft)?$/, "");
  return conditionRules()[key === "hex" ? "hexed" : key] || "";
}
// Gives a condition chip its rule as a hover tooltip. Leaves other chips alone.
function withConditionRule(element, name) {
  const rule = conditionRule(name);
  if (rule) {
    element.title = (name.trim() + ": " + rule);
    element.classList.add("has-rule");
  }
  return element;
}

// R161: rules words inside ability text show what they mean on hover, or on a tap. Conditions take
// their text from conditionRules; the rest are written for this app from the SRD (CC BY 4.0).
// Each entry is the pattern that finds the word, the heading and the text. Words every ability
// uses and every player knows (saving throw, bonus action) are left out to keep text readable.
const ruleWords = (() => {
  const TERMS = [
    ["advantage", "Advantage", "Roll two d20s and use the higher. Advantage and disadvantage on the same roll cancel out, however many of each there are."],
    ["disadvantage", "Disadvantage", "Roll two d20s and use the lower. Advantage and disadvantage on the same roll cancel out, however many of each there are."],
    ["difficult terrain", "Difficult terrain", "Every foot moved through it costs 1 extra foot of speed."],
    ["half cover", "Half cover", "+2 to AC and Dexterity saves."],
    ["three[- ]quarters cover", "Three-quarters cover", "+5 to AC and Dexterity saves."],
    ["total cover", "Total cover", "Can't be targeted directly by an attack or a spell."],
    ["opportunity attacks?", "Opportunity attack", "When a creature you can see leaves your reach, you can use your reaction to make one melee attack against it. Disengaging, teleporting or being moved by something else doesn't provoke one."],
    ["temporary hit points", "Temporary hit points", "Lost before real hit points. They don't add together: keep the old ones or take the new ones. Healing doesn't restore them, and a long rest ends them."],
    ["heavily obscured", "Heavily obscured", "Darkness, thick fog and the like. A creature trying to see something there counts as blinded."],
    ["lightly obscured", "Lightly obscured", "Dim light, patchy fog and the like. Disadvantage on Perception checks that rely on sight."],
    ["dim light", "Dim light", "The area is lightly obscured: disadvantage on Perception checks that rely on sight."],
    ["darkvision", "Darkvision", "Within its range, sees in dim light as if it were bright and in darkness as if it were dim, in shades of gray."],
    ["blindsight", "Blindsight", "Perceives its surroundings within its range without relying on sight."],
    ["truesight", "Truesight", "Within its range, sees in darkness, even magical, sees invisible creatures and true forms, sees through visual illusions, and sees into the Ethereal Plane."],
    ["tremorsense", "Tremorsense", "Within its range, pinpoints creatures touching the same ground. It doesn't notice anything in the air."],
    ["resistan(?:ce|t)(?= to\\b)", "Resistance", "Damage of that type is halved, rounded down, after any other changes to it."],
    ["vulnerab(?:le|ility)(?= to\\b)", "Vulnerability", "Damage of that type is doubled, after any other changes to it."],
    ["critical hits?", "Critical hit", "The attack hits, and its damage dice are rolled twice before adding the bonus, unless your table has its own critical hit rule."],
    ["short rest", "Short rest", "At least 1 hour. Hit Dice can be spent to regain hit points."],
    ["long rest", "Long rest", "At least 8 hours. Restores all hit points and spell slots, and removes one exhaustion level. Spent Hit Dice come back too: half your total in 2014, all in 2024."],
    ["death sav(?:ing throw|e)s?", "Death saving throw", "At 0 hit points, roll a d20 at the start of your turn. 10 or more succeeds. Three successes make you stable, three failures kill you. A 1 counts as two failures, and a 20 brings you back with 1 hit point."],
    ["surprised", "Surprised", "2014: can't move or act on its first turn, or react until that turn ends. 2024: disadvantage on initiative."],
    ["bloodied", "Bloodied", "At half its hit points or fewer."],
    ["emanation", "Emanation", "An area that spreads a set distance in every direction from a creature or object, and moves with it."],
    ["heroic inspiration", "Heroic Inspiration", "Spend it to reroll any die right after rolling it. The new roll counts."],
    ["(?:requires )?attunement", "Attunement", "Takes a short rest spent focused on the item. A creature can be attuned to three items at most."],
    // Everyday words too, so these count only when written as the action: "Dash", "the Hide action".
    ["Dash", "Dash", "Extra movement this turn equal to your speed.", true],
    ["Disengage", "Disengage", "Your movement doesn't provoke opportunity attacks for the rest of the turn.", true],
    ["Dodge", "Dodge", "Until your next turn starts, attacks against you have disadvantage if you can see the attacker, and you have advantage on Dexterity saves. Ends if you are incapacitated or your speed is 0.", true],
    ["Help(?= action)", "Help", "Give an ally advantage on a check, or on its next attack against an enemy within 5 ft of you, before your next turn starts.", true],
    ["Hide(?= action)", "Hide", "Make a Dexterity (Stealth) check to go unseen. 2024: DC 15, while heavily obscured or behind three-quarters or total cover and out of every enemy's sight.", true],
    ["Ready(?= action)", "Ready", "Name a trigger and what you will do. When it happens before your next turn starts, use your reaction to do it. A readied spell is cast now and held with concentration.", true],
  ];
  // Where ability text is shown, on the player's sheet and on the DM dashboard.
  const TEXT = ".description, .companion-text, .effect-notes, .reference-note, .rules-text, .rules-summary, .background-reference > p, #scene-folio details > p, "
    + ".dm-sheet-rule, .dm-rule-body, .dm-rule-text, .dm-strike-text, .dm-strike-rule, .dm-reminder small, .sb-entry > p";
  // The phone page and the combat scenes name their own text in data-rule-words on <html> (R163).
  // There a word inside a row or a lantern is marked too, and a tap on it explains the word
  // instead of pressing what it stands on.
  const own = () => document.documentElement.dataset.ruleWords;
  // A word on a control would fight with the control's own click.
  const CONTROLS = "button, a, summary, label, input, textarea, select";
  let terms, pattern, card, popover, area = TEXT, anchor = null, timer;

  function build() {
    const conditions = Object.keys(conditionRules()).filter(name => !["hexed", "concentrating", "sapped", "slowed"].includes(name))
      .map(name => [name, name[0].toUpperCase() + name.slice(1), conditionRules()[name]]);
    terms = [...TERMS, ...conditions, ["concentrat(?:ion|ing)", "Concentration", conditionRules().concentrating]];
    // One capturing group per term, so the group that matched names the term.
    pattern = new RegExp("\\b(?:" + terms.map(term => "(" + term[0] + ")").join("|") + ")\\b", "gi");
  }
  // R236: at a table with its own rest lengths, the two rests say those.
  const ruleOf = term => {
    const kind = {"Short rest": "short", "Long rest": "long"}[term[1]];
    return kind && typeof tableRules !== "undefined" ? term[2].replace(/At least [^.]+/, "At least " + tableRules.rest(kind)[1]) : term[2];
  };
  function lookup(match) {
    const term = terms[match.slice(1).findIndex(group => group !== undefined)];
    return term && !(term[3] && !/^[A-Z]/.test(match[0])) ? term : null;
  }
  // The rules words in a string, in order: [{index, word, name, rule}].
  function find(text) {
    if (!pattern) build();
    return [...text.matchAll(pattern)].flatMap(match => {
      const term = lookup(match);
      return term ? [{index: match.index, word: match[0], name: term[1], rule: ruleOf(term)}] : [];
    });
  }
  function markNode(textNode) {
    const found = find(textNode.data);
    if (!found.length) return;
    const parts = [];
    let from = 0;
    for (const {index, word, name} of found) {
      const span = document.createElement("span");
      span.className = "rule-word";
      span.dataset.ruleName = name;
      span.textContent = word;
      parts.push(textNode.data.slice(from, index), span);
      from = index + word.length;
    }
    parts.push(textNode.data.slice(from));
    textNode.replaceWith(...parts.filter(Boolean));
  }
  function mark(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) {
      const control = walker.currentNode.parentElement.closest(".rule-word, " + CONTROLS);
      if (!control || own() && control !== root && control.contains(root)) nodes.push(walker.currentNode);
    }
    nodes.forEach(markNode);
  }

  function hide() {
    clearTimeout(timer);
    anchor = null;
    if (!popover) card.hidden = true;
    else if (card.matches(":popover-open")) card.hidePopover();
  }
  function show(word) {
    clearTimeout(timer);
    const term = terms.find(term => term[1] === word.dataset.ruleName);
    if (!term || !word.isConnected) return;
    anchor = word;
    card.replaceChildren(Object.assign(document.createElement("strong"), {textContent: term[1]}),
      Object.assign(document.createElement("p"), {textContent: ruleOf(term)}));
    // A dialog makes everything outside it untouchable, so where the card is tapped away it moves in.
    const home = !popover || own() ? word.closest("dialog") || document.body : document.body;
    if (card.parentNode !== home) home.append(card);
    // Shown again each time, so it sits above a dialog opened since.
    if (!popover) card.hidden = false;
    else {
      if (card.matches(":popover-open")) card.hidePopover();
      card.showPopover();
    }
    const at = word.getClientRects()[0], size = card.getBoundingClientRect();
    // Rectangles are in window pixels; lengths are in the page's own, which text size scales (R238).
    const zoom = Number(document.documentElement.style.zoom) || 1;
    if (!at) return hide();
    const below = at.bottom + 6 + size.height <= innerHeight || at.top < size.height + 6;
    card.style.left = Math.max(8, Math.min(at.left, innerWidth - size.width - 8)) / zoom + "px";
    card.style.top = (below ? at.bottom + 6 : at.top - size.height - 6) / zoom + "px";
  }

  function start() {
    build();
    area = own() || TEXT;
    popover = "showPopover" in HTMLElement.prototype;
    card = document.createElement("div");
    card.className = "rule-card";
    card.setAttribute("role", "tooltip");
    if (popover) card.setAttribute("popover", "manual");
    else card.hidden = true;
    document.body.append(card);
    const wordAt = event => event.target instanceof Element ? event.target.closest(".rule-word") : null;
    document.addEventListener("pointerover", event => {
      if (event.pointerType === "touch") return;
      const word = wordAt(event);
      if (word === anchor) return;
      hide();
      // A short wait, so crossing the text doesn't flash cards.
      if (word) timer = setTimeout(show, 150, word);
    });
    document.addEventListener("click", event => {
      const word = wordAt(event);
      if (!word) return hide();
      if (word !== anchor) show(word);
      // The row or lantern under the word stays unpressed.
      if (word.closest(CONTROLS)) { event.preventDefault(); event.stopImmediatePropagation(); }
    }, true);
    if (own()) {
      // iPhones send no click for a tap on plain page, and a tap on the card only puts it away.
      document.addEventListener("pointerdown", event => { if (!wordAt(event) && !card.contains(event.target)) hide(); }, true);
      card.addEventListener("pointerdown", event => event.stopPropagation());
      card.addEventListener("click", event => event.stopPropagation());
    }
    document.addEventListener("keydown", hide);
    document.addEventListener("scroll", hide, {capture: true, passive: true});
    // A lifted finger leaves too, just before its click. Hiding the card then would let the click through it.
    document.documentElement.addEventListener("pointerleave", event => { if (event.pointerType !== "touch") hide(); });
    for (const root of document.querySelectorAll(area)) mark(root);
    const observer = new MutationObserver(records => {
      const roots = new Set();
      for (const {target, addedNodes} of records) {
        if (!addedNodes.length) continue;
        const inside = target.closest?.(area);
        if (inside) roots.add(inside);
        else for (const node of addedNodes) {
          if (node.nodeType !== Node.ELEMENT_NODE) continue;
          if (node.matches(area)) roots.add(node);
          for (const root of node.querySelectorAll(area)) roots.add(root);
        }
      }
      for (const root of roots) if (root.isConnected) mark(root);
      observer.takeRecords(); // Our own spans.
      if (anchor && !anchor.isConnected) hide();
    });
    observer.observe(document.body, {childList: true, subtree: true});
  }
  if (typeof document !== "undefined") {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
    else start();
  }
  return {find};
})();

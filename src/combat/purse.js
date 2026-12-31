// R261: the coins in the header of the Character page, with one box to spend or gain. The Inventory
// page's coin boxes hold the amounts; this reads them and types into them.
const purse = (() => {
  const COINS = [["pp", "platinum", 1000], ["gp", "gold", 100], ["ep", "electrum", 50], ["sp", "silver", 10], ["cp", "copper", 1]];
  const WORTH = {p: 1000, g: 100, e: 50, s: 10, c: 1};

  /** "12", "5 sp" or "2 gp 5 sp" in copper; a bare number is gold. NaN when it isn't an amount. */
  function read(text) {
    const typed = String(text).toLowerCase().replace(/(\d),(?=\d{3}\b)/g, "$1").replace(/,|\band\b/g, " ");
    const part = /(\d+(?:\.\d+)?)\s*(?:([pgesc])p?(?![a-z])|(platinum|gold|electrum|silver|copper))?/g;
    if (!typed.trim() || typed.replace(part, " ").trim()) return NaN;
    let sum = 0;
    for (const [, amount, letter, word] of typed.matchAll(part)) sum += amount * WORTH[(letter || word || "g")[0]];
    return Math.round(sum);
  }
  /** The amount as few coins, in the three every shop uses. */
  const split = (copper) => ({gp: Math.floor(copper / 100), sp: Math.floor(copper % 100 / 10), cp: copper % 10});
  const say = (coins) => COINS.filter(([key]) => coins[key]).map(([key, name]) => coins[key].toLocaleString("en") + " " + name).join(", ") || "nothing";
  const total = (coins) => COINS.reduce((sum, [key, , worth]) => sum + (coins[key] || 0) * worth, 0);

  /** The purse after spending, making change from the next coin up, or null when it isn't enough. */
  function spend(coins, copper) {
    if (total(coins) < copper) return null;
    const after = {...coins}, cost = split(copper);
    for (const key of ["gp", "sp", "cp"]) after[key] = (after[key] || 0) - cost[key];
    after.pp ||= 0;
    after.ep ||= 0;
    const change = (from, to, rate, times) => { after[from] -= times; after[to] += times * rate; };
    // Short of a coin: break a bigger one, smallest first.
    if (after.cp < 0) change("sp", "cp", 10, Math.ceil(-after.cp / 10));
    if (after.sp < 0) change("ep", "sp", 5, Math.min(after.ep, Math.ceil(-after.sp / 5)));
    if (after.sp < 0) change("gp", "sp", 10, Math.ceil(-after.sp / 10));
    if (after.gp < 0) change("pp", "gp", 10, Math.min(after.pp, Math.ceil(-after.gp / 10)));
    // Still short of gold: pay the rest in smaller coins.
    if (after.gp < 0) { const half = Math.min(Math.floor(after.ep / 2), -after.gp); after.ep -= 2 * half; after.gp += half; }
    if (after.gp < 0 && after.ep) { after.ep -= 1; after.sp += 5; }
    if (after.gp < 0) { const silver = Math.min(Math.floor(after.sp / 10), -after.gp); after.sp -= 10 * silver; after.gp += silver; }
    if (after.gp < 0) { after.sp += 10 * after.gp; after.gp = 0; }
    if (after.sp < 0) { after.cp += 10 * after.sp; after.sp = 0; }
    return after;
  }

  function setup() {
    const host = document.getElementById("purse"), boxes = document.getElementById("inventory-currency");
    if (!host || !boxes) return;
    const make = (tag, text, className) => Object.assign(document.createElement(tag), text == null ? {} : {textContent: text}, className ? {className} : {});
    const field = (key) => document.getElementById(COINS.find(([known]) => known === key)[1] + "-amount");
    const now = () => Object.fromEntries(COINS.map(([key]) => [key, Number(field(key).value) || 0]));
    const amounts = make("p", null, "purse-coins"), form = make("form", null, "purse-form"), input = make("input");
    Object.assign(input, {id: "purse-amount", type: "text", autocomplete: "off", placeholder: "12 or 5 sp"});
    input.setAttribute("aria-label", "Coins to spend or gain");
    const pay = make("button", "Spend"), gain = make("button", "Gain"), undo = make("button", "Undo", "quiet-button"), note = make("span", null, "purse-note");
    gain.type = undo.type = "button";
    note.setAttribute("role", "status");
    undo.hidden = true;
    form.append(input, pay, gain, undo, note);
    host.append(amounts, form);
    let before, writing = false;

    function render() {
      const coins = now();
      amounts.replaceChildren(...COINS.filter(([key]) => ["gp", "sp", "cp"].includes(key) || coins[key]).map(([key, name]) => {
        const coin = make("span");
        coin.append(make("strong", field(key).value === "" ? "—" : coins[key].toLocaleString("en")), " " + name);
        return coin;
      }));
    }
    function write(coins) {
      writing = true;
      for (const [key] of COINS) {
        if (coins[key] === (Number(field(key).value) || 0)) continue;
        field(key).value = String(coins[key]);
        field(key).dispatchEvent(new Event("change", {bubbles: true}));
      }
      writing = false;
      render();
    }
    function tell(text, wrong = false) {
      note.textContent = text;
      note.classList.toggle("is-wrong", wrong);
    }
    function move(direction) {
      const copper = read(input.value);
      if (!copper) return tell(input.value.trim() ? "Try 12, or 5 sp" : "Type an amount", true);
      const coins = now(), added = split(copper);
      const after = direction < 0 ? spend(coins, copper) : {...coins, gp: coins.gp + added.gp, sp: coins.sp + added.sp, cp: coins.cp + added.cp};
      if (!after) return tell("You only have " + say(coins), true);
      if (COINS.some(([key]) => after[key] > Number(field(key).dataset.max))) return tell("That's more than the sheet can hold", true);
      before = coins;
      write(after);
      input.value = "";
      undo.hidden = false;
      tell((direction < 0 ? "Spent " : "Gained ") + say(added));
    }
    form.addEventListener("submit", (event) => { event.preventDefault(); move(-1); });
    gain.onclick = () => move(1);
    undo.onclick = () => { write(before); undo.hidden = true; tell("Put back"); input.focus(); };
    // Coins changed on the Inventory page: an older Undo would take that change back too.
    for (const type of ["input", "change"]) boxes.addEventListener(type, () => {
      if (writing) return;
      undo.hidden = true;
      tell("");
      render();
    });
    render();
  }
  return {read, split, spend, total, setup};
})();

// R138: settings profiles on the DM dashboard and the player sheet.
const assert = require("node:assert/strict");
const {setTimeout:delay} = require("node:timers/promises");

module.exports = async function settingsProfiles({launch,pageFor,open,api}) {
  const KEY = "aurora-dm-settings-v1", SHEET_KEY = "aurora-sheet-settings-v1";
  const dm = await launch("dm","dm");
  const page = await pageFor("dm",dm,{localOnly:true});
  const errors = [];
  page.on("pageerror",error=>errors.push(error.message));
  const current = (where, kind) => where.locator(`[data-${kind}-profile]:checked`).inputValue();
  const setting = name => page.evaluate(name=>dmSettings.get(name),name);
  const settings = names => page.evaluate(names=>names.filter(name=>dmSettings.get(name)),names);
  const names = ["autoSaves","assistDefault","quickHit","autoSeat","autoRoll","rollHp","rollMonsterInit","rollMonsterConcentration"];
  const pick = (where, kind, value) => where.locator(`[data-${kind}-profile][value=${value}]`).locator("xpath=..").click();
  const crits = where => where.evaluate(()=>tableRules.get("crits"));
  const tab = (where, side, name) => where.locator(`#${side}-settings-tab-${name}`).click();
  const store = async (key, value) => {
    await page.evaluate(([key,value])=>{ localStorage.removeItem("roundtable-table-rules-v1"); if (value === null) localStorage.removeItem(key); else localStorage.setItem(key,JSON.stringify(value)); },[key,value]);
    await open(page,dm);
  };

  // A new browser follows the rulebook.
  await store(KEY,null);
  assert.equal(await current(page,"dm"),"default");
  assert.deepEqual(await settings(names),["autoSaves","autoSeat"]);
  // Settings saved before profiles keep the full-dice crits they had, and stay as they were.
  await store(KEY,{focusedScreen:false,autoSeat:true});
  assert.equal(await current(page,"dm"),"default");
  assert.equal(await crits(page),"full");
  assert.equal(await setting("focusedScreen"),false);
  await store(KEY,{critFullDice:false});
  assert.equal(await crits(page),"rulebook");
  await store(KEY,{critFullDice:true,autoRoll:true,profiles:true});
  assert.equal(await current(page,"dm"),"custom");
  assert.equal(await crits(page),"full");
  // R230: once moved, the rule stays put when other settings are saved.
  await page.evaluate(()=>dmSettings.set("openMore",true));
  await open(page,dm);
  assert.equal(await crits(page),"full");
  // R231: the one switch for reminders becomes the ticks it covered.
  await store(KEY,{turnReminders:false,profiles:true});
  assert.deepEqual(await settings(["remindRegen","remindSaves","remindFree","remindEnded","remindTurnRules","remindRecharge","remindLegendary","remindHits","remindOver","remindDowned","remindAreas","remindConcentration"]),["remindAreas","remindConcentration"]);

  await store(KEY,{focusedScreen:false,tokenBloodied:true,profiles:true});
  await page.locator("#dm-settings-open").click();
  assert.equal(await page.locator("#dm-settings [role=tab][aria-selected=true]").textContent(),"Table rules");
  await tab(page,"dm","rolls");
  assert.ok(await page.locator("[data-dm-profile][value=custom]").locator("xpath=..").isHidden());
  await pick(page,"dm","automatic");
  assert.deepEqual(await settings(names),["autoSaves","assistDefault","autoSeat","autoRoll","rollHp","rollMonsterInit","rollMonsterConcentration"]);
  await pick(page,"dm","manual");
  assert.deepEqual(await settings(names),["autoSeat"]);
  await pick(page,"dm","default");
  assert.deepEqual(await settings(names),["autoSaves","autoSeat"]);
  // Screen and map choices are outside every profile.
  assert.equal(await setting("focusedScreen"),false);
  assert.equal(await setting("tokenBloodied"),true);
  // A changed switch makes a Custom mix, which comes back after trying a profile and a reload.
  await page.locator("[data-dm-setting=rollHp]").check();
  assert.equal(await current(page,"dm"),"custom");
  await pick(page,"dm","default");
  assert.equal(await setting("rollHp"),false);
  await open(page,dm);
  assert.equal(await current(page,"dm"),"default");
  await page.locator("#dm-settings-open").click();
  await pick(page,"dm","custom");
  assert.deepEqual(await settings(names),["autoSaves","autoSeat","rollHp"]);
  // Roll for me, flipped in the attack window, doesn't overwrite a mix that isn't in use.
  await pick(page,"dm","default");
  await page.evaluate(()=>dmSettings.set("assistDefault",true));
  assert.equal(await current(page,"dm"),"custom");
  await page.evaluate(()=>dmSettings.set("assistDefault",false));
  assert.equal(await current(page,"dm"),"default");
  await pick(page,"dm","custom");
  assert.deepEqual(await settings(names),["autoSaves","autoSeat","rollHp"]);

  // Automatic fills in a monster's initiative and rolls its concentration save.
  await pick(page,"dm","automatic");
  await page.locator("#dm-settings").getByRole("button",{name:"Close"}).click();
  await page.evaluate(()=>{ Math.random = () => .5; });
  await page.getByRole("button",{name:"Monster library",exact:true}).click();
  await page.waitForFunction(()=>document.querySelector("#monster-pack").options.length>0 && !document.querySelector("#monster-import").disabled);
  await page.locator("#monster-pack").selectOption("srd-5.2.1-monsters");
  await page.locator("#monster-search").fill("troll");
  await page.locator("#monster-matches").selectOption("ID_SRD521_MONSTER_TROLL");
  assert.equal(await page.locator("#monster-add [name=score]").inputValue(),"12"); // d20 11 + 1
  await page.getByRole("button",{name:"Add to encounter",exact:true}).click();
  await page.locator("#dm-monster-library").waitFor({state:"hidden"});
  const enemy = async () => (await (await api(dm,"state")).json()).combat.rows.find(row=>row.enemy);
  await page.locator("#dm-order").selectOption((await enemy()).id,{force:true}).catch(()=>{});
  await page.locator("[data-edit=edit]").evaluate(button=>button.click());
  await page.locator("#dm-enemy-form [name=conditions]").fill("Concentrating");
  await page.locator("#dm-enemy-form").getByRole("button",{name:/^Save/}).click();
  const hit = async amount => {
    await page.locator("#dm-enemy-detail .dm-hp-amount").fill(String(amount));
    await page.locator("#dm-enemy-detail").getByRole("button",{name:"Damage",exact:true}).click();
  };
  await page.waitForFunction(()=>document.querySelector("#dm-enemy-detail .dm-hp-amount"));
  await delay(500);
  await hit(4);
  await page.locator("#dm-concentration").getByText("Rolled 11 + 5 = 16. Concentration holds.").waitFor(); // Troll CON 20
  await hit(40);
  await page.locator("#dm-concentration").getByText("Rolled 11 + 5 = 16. Concentration breaks.").waitFor();

  // The player sheet has its own profile.
  const invite = (await (await api(dm,"invite")).json()).invite;
  const guest = await launch("guest","join",invite);
  const sheet = await pageFor("guest",guest,{localOnly:true});
  sheet.on("pageerror",error=>errors.push(error.message));
  await sheet.evaluate(key=>localStorage.removeItem(key),SHEET_KEY);
  await open(sheet,guest);
  assert.equal(await current(sheet,"sheet"),"default");
  await sheet.evaluate(()=>document.getElementById("sheet-settings").showModal());
  await tab(sheet,"sheet","rolls");
  const sheetOn = () => sheet.evaluate(()=>["trackActions","autoRollArea","concentrationReminder","rollConcentration","rollDeathSaves","autoAcceptOffers"].filter(name=>sheetSettings.get(name)));
  await pick(sheet,"sheet","automatic");
  assert.deepEqual(await sheetOn(),["trackActions","autoRollArea","concentrationReminder","rollConcentration","rollDeathSaves","autoAcceptOffers"]);
  await pick(sheet,"sheet","manual");
  assert.deepEqual(await sheetOn(),["trackActions","concentrationReminder"]);
  await sheet.locator("[data-sheet-setting=rollDeathSaves]").check();
  assert.equal(await current(sheet,"sheet"),"custom");
  await open(sheet,guest);
  assert.equal(await current(sheet,"sheet"),"custom");
  assert.deepEqual(await sheetOn(),["trackActions","concentrationReminder","rollDeathSaves"]);
  // R230: the DM's rules reach the sheet, which shows them without offering to change them.
  const rule = sheet.locator("#sheet-settings-rules");
  await page.locator("#dm-settings-open").click();
  await tab(page,"dm","rules");
  await page.locator("[data-table-preset=book]").locator("xpath=..").click();
  await sheet.waitForFunction(()=>/plays by the book/.test(document.querySelector("#sheet-settings-rules").textContent));
  assert.equal(await crits(sheet),"rulebook");
  await sheet.evaluate(()=>document.getElementById("sheet-settings").showModal());
  await tab(sheet,"sheet","rules");
  await page.locator("[data-table-preset=house]").locator("xpath=..").click();
  await rule.getByText("Your DM set these. Your sheet follows them.").waitFor();
  await rule.getByText("House rule").waitFor();
  assert.equal(await rule.locator("[data-table-rules]").locator("select, input").count(),0);
  assert.equal(await crits(sheet),"full");
  await page.locator("[data-table-rule=crits]").selectOption("rulebook");
  await rule.getByText("Your DM plays by the book.").waitFor();
  assert.ok(await page.locator("[data-table-preset=book]").isChecked());
  // A resumed room teaches its rules to a browser that has none, and later choices win over it.
  await page.locator("[data-table-preset=house]").locator("xpath=..").click();
  await rule.getByText("House rule").waitFor();
  await store(KEY,{profiles:true});
  await page.waitForFunction(()=>tableRules.get("crits")==="full");
  assert.deepEqual(errors,[]);
  if (process.env.PROFILE_SHOTS) {
    await page.setViewportSize({width:1920,height:1080}); await sheet.setViewportSize({width:1920,height:1080});
    await page.locator("#dm-settings-open").click();
    await page.screenshot({path:process.env.PROFILE_SHOTS+"/dm.png"}); await sheet.screenshot({path:process.env.PROFILE_SHOTS+"/sheet.png"});
  }
  console.log("Settings profiles: defaults, older settings, custom mixes, automatic rolls and the player sheet passed.");
};

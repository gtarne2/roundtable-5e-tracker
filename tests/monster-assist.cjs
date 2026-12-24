const assert = require("node:assert/strict");
const {randomUUID} = require("node:crypto");
const {setTimeout:delay} = require("node:timers/promises");

module.exports = async function monsterAssist({launch,pageFor,api}) {
  const dm = await launch("dm","dm");
  const dashboard = await pageFor("dm",dm,{localOnly:true});
  const invite = (await (await api(dm,"invite")).json()).invite;
  const guest = await launch("guest","join",invite);
  const observer = await launch("observer","join",invite);
  const player = await pageFor("guest",guest,{localOnly:true});
  const errors = [];
  [dashboard,player].forEach(page=>page.on("pageerror",error=>errors.push(error.message)));
  async function state(helper = dm) { return (await api(helper,"state")).json(); }
  async function wait(read, check, label) {
    const deadline = Date.now()+15000;
    let value;
    do {
      value = await read();
      if (check(value)) return value;
      await delay(100);
    } while (Date.now()<deadline);
    assert.fail(label + " · " + JSON.stringify(value) + " · " + errors.join(", "));
  }
  const playerId = (await state(guest)).self_id, observerId = (await state(observer)).self_id;
  const share = player.getByLabel("Share with this DM");
  await share.selectOption("vitals");
  await wait(state,s=>Number.isInteger(s.members.find(m=>m.member_id===playerId)?.inspection?.vitals?.effective_ac),"Live AC");
  const button = name => dashboard.getByRole("button",{name,exact:true});
  const dialog = dashboard.locator("#dm-action-dialog");
  const setDice = (...values) => dashboard.evaluate(values=>{
    let position = 0;
    const original = Math.random;
    Math.random = () => position < values.length ? values[position++] : original();
  }, values);
  const chooseOutcome = (host, value) => host.getByLabel("Result",{exact:true}).selectOption(value);
  const entry = async () => (await state()).combat.rows.find(row=>row.enemy).actions.history[0];
  const history = id => dashboard.locator('#dm-action-history li[data-action-id="' + id + '"]');
  async function preview(id) {
    await dashboard.locator("#dm-action-rule").selectOption("pack:"+id);
    await dashboard.locator("#dm-preview-action").click();
  }
  async function damage(record, index) {
    await history(record.input.id).getByRole("button",{name:"Resolve damage for strike "+index,exact:true}).click();
  }
  async function loseResponse(kind) {
    const calls = [];
    await dashboard.route("**/initiative",async route=>{
      const data = route.request().postDataJSON();
      const {edit} = data.command;
      if (edit.kind !== kind && edit.action?.kind !== kind) return route.continue();
      calls.push(data);
      if (calls.length!==1) return route.continue();
      const result = await route.fetch();
      assert.ok(result.ok(),await result.text());
      return route.abort();
    });
    return calls;
  }
  async function rollAttack(box, adjustment) {
    await box.getByLabel("Bonus or penalty to the d20").fill(String(adjustment));
    await box.getByRole("button",{name:/^Roll d20/}).click();
  }
  const pack = {schema_version:2,info:{id:"assist-test",edition:"Fixture",source:"Paper Rules",attribution:"Synthetic validation rules"},monsters:[{
    id:"paper-tower",name:"Private Paper Tower",stats:{hp:120,defenses:{ac:13},actions:[
      {id:"needle",name:"Needle",text:"A needle attack. Determine varnish resistance at the table.",
        attack_bonus:4,damage:[{damage_type:"piercing",dice:"1d6 + 2",average:5}],
        resolution:{manual_note:"Conditional varnish resistance requires a table ruling."}},
      {id:"triple",name:"Triple Needles",text:"Make three Needle strikes.",multiattack:["needle","needle","needle"]},
      {id:"wind",name:"Paper Wind",text:"Each target saves against the same wind.",
        damage:[{damage_type:"force",dice:"2d6+1",average:6}],
        resolution:{save:{ability:"dexterity",dc:14,on_success:"half",on_failure:"full"}}}
    ]}
  }]};
  await button("Monster library").click();
  await dashboard.waitForFunction(()=>!document.querySelector("#monster-import").disabled);
  await dashboard.locator("#monster-import").setInputFiles({name:"assist.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(pack))});
  await button("Import pack").click();
  await dashboard.getByText("Imported Paper Rules.",{exact:true}).waitFor();
  await dashboard.locator("#monster-matches").selectOption("paper-tower");
  await button("Add to encounter").click();
  await dashboard.locator("#dm-monster-library").waitFor({state:"hidden"});
  await button("Start encounter").click();
  await preview("triple");
  const [first, second, third] = [0,1,2].map(i=>dialog.locator("fieldset").nth(i));
  const result = box => box.getByLabel("Result",{exact:true}).inputValue();
  // Off by default: no dice in the window. One switch adds them, and is remembered as a setting.
  assert.equal(await dialog.getByRole("button",{name:/^Roll /}).count(),0);
  await dialog.getByLabel("Roll for me").check();
  assert.equal(await dashboard.evaluate(()=>dmSettings.get("assistDefault")),true);
  assert.equal(await dialog.getByRole("checkbox").count(),1);
  await first.getByLabel("Target",{exact:true}).selectOption(observerId);
  await setDice(.98,.98);
  await rollAttack(first,-1);
  // A natural 20 is a crit whatever the AC.
  await first.getByText(/Natural 20: a crit/).waitFor();
  assert.equal(await result(first),"crit");
  // The hit rolled its damage by itself, and a cleared amount stays empty.
  const firstDamage = first.getByLabel("Damage",{exact:true});
  assert.equal(await firstDamage.inputValue(),"14");
  await firstDamage.fill("");
  await first.getByLabel("Target",{exact:true}).selectOption(playerId);
  assert.equal(await result(first),"crit");
  assert.equal(await firstDamage.inputValue(),"");
  await dialog.getByLabel("Roll for me").uncheck();
  assert.equal(await first.getByLabel("Attack roll").inputValue(),"23");
  await dialog.getByLabel("Roll for me").check();
  assert.ok(await first.getByRole("button",{name:/^Roll d20/}).isDisabled());
  await second.getByLabel("Target",{exact:true}).selectOption(playerId);
  await third.getByLabel("Target",{exact:true}).selectOption(playerId);
  await third.getByLabel("Attack roll").fill("20");
  assert.equal(await result(third),"hit");
  await share.selectOption("party_name_only");
  await third.getByText(/Their AC isn't shared/).waitFor();
  assert.equal(await result(third),"table");
  await share.selectOption("vitals");
  await wait(()=>result(third),value=>value==="hit","Hit again once AC is shared");
  assert.equal(await result(first),"crit");
  assert.equal(await third.getByText(/a crit/).count(),0);
  // These settings were saved before profiles, so full-dice crits stay on. The rulebook's doubled dice are checked first.
  assert.equal(await dashboard.evaluate(()=>dmSettings.get("critFullDice")),true);
  await dashboard.evaluate(()=>dmSettings.set("critFullDice",false));
  // A typed total that a natural 20 would give is pointed out, never applied. The dice stay the
  // same between Crit and Hit: 1d6 + 2 becomes 2d6 + 2, with the bonus added once.
  await third.getByLabel("Attack roll").fill("24");
  await third.getByText(/24 could be a natural 20/).waitFor();
  assert.equal(await result(third),"hit");
  await third.locator('[data-result="crit"]').click();
  await setDice(.2,.8);
  await third.getByRole("button",{name:"Roll 2d6 + 2",exact:true}).click();
  assert.equal(await third.getByLabel("Damage",{exact:true}).inputValue(),"9");
  await third.locator('[data-result="hit"]').click();
  assert.equal(await third.getByLabel("Damage",{exact:true}).inputValue(),"4");
  // The table's own crit rule: full dice plus the roll, bonus once. 1d6 + 2 becomes 6 + 1d6 + 2.
  await dashboard.evaluate(()=>dmSettings.set("critFullDice",true));
  await third.locator('[data-result="crit"]').click();
  // Once the dice are rolled, the line no longer says to roll them.
  assert.equal(await third.getByText(/for full dice is already added/).count(),0);
  await third.getByLabel("Damage",{exact:true}).fill("");
  await third.getByText("Roll 1d6 + 8. The 6 for full dice is already added.").waitFor();
  await setDice(.2);
  await third.getByRole("button",{name:"Roll 1d6 + 8",exact:true}).click();
  assert.equal(await third.getByLabel("Damage",{exact:true}).inputValue(),"10");
  await third.locator('[data-result="hit"]').click();
  assert.equal(await third.getByLabel("Damage",{exact:true}).inputValue(),"4");
  await dashboard.evaluate(()=>dmSettings.set("critFullDice",false));
  await third.getByLabel("Damage",{exact:true}).fill("");
  await third.getByLabel("Attack roll").fill("20");
  assert.equal(await third.getByText(/could be a natural 20/).count(),0);
  // The buttons drive the same labelled select.
  await second.locator('[data-result="miss"]').click();
  assert.equal(await result(second),"miss");
  assert.ok(await second.getByLabel("Damage",{exact:true}).isDisabled());
  await second.locator('[data-result="miss"]').click();
  assert.equal(await result(second),"table");

  const records = await loseResponse("record");
  await button("Record action").click();
  await dialog.getByText(/Retry the same entry/).waitFor();
  await button("Record action").click();
  await dialog.waitFor({state:"hidden"});
  assert.deepEqual(records[0],records[1]);
  await dashboard.unroute("**/initiative");
  let multi = await entry();
  assert.deepEqual(multi.input.strikes[0].attack_roll,{natural:20,digital:true,digital_total:23});
  assert.equal(multi.input.strikes[1].outcome,"table");
  assert.equal(multi.input.strikes[2].total,20);
  assert.equal(multi.input.strikes[2].attack_roll,undefined);
  assert.equal((await state()).combat.rows.find(row=>row.enemy).actions.action,false);

  await history(multi.input.id).getByRole("button",{name:"Ask player for strike 1",exact:true}).click();
  await button("Send question").click();
  await dialog.waitFor({state:"hidden"});
  await history(multi.input.id).getByText(/Waiting for reply/).waitFor();
  assert.equal(await history(multi.input.id).getByRole("button",{name:"Resolve damage for strike 1",exact:true}).count(),0);
  await history(multi.input.id).getByRole("button",{name:"Review strike 2",exact:true}).click();
  // A table that crits on a 19 can say so: the choice is kept over the die rolled here.
  await setDice(.94);
  await rollAttack(dialog,50);
  await dialog.locator('[data-result="crit"]').click();
  await button("Save").click();
  await dialog.waitFor({state:"hidden"});
  const wideCrit = (await entry()).input.strikes[1];
  assert.equal(wideCrit.outcome,"hit");
  assert.deepEqual(wideCrit.attack_roll,{natural:20,digital_total:null});
  await history(multi.input.id).getByRole("button",{name:"Review strike 2",exact:true}).click();
  assert.equal(await result(dialog),"crit");
  await dialog.locator('[data-result="miss"]').click();
  await setDice(.01);
  await rollAttack(dialog,50);
  await dialog.getByText(/Natural 1: a miss/).waitFor();
  assert.equal(await result(dialog),"miss");
  await button("Save").click();
  await dialog.waitFor({state:"hidden"});
  const reviewed = await entry();
  assert.equal(reviewed.input.id,multi.input.id);
  assert.equal(reviewed.input.strikes[1].id,multi.input.strikes[1].id);
  assert.deepEqual(reviewed.input.strikes[1].attack_roll,{natural:1,digital:true,digital_total:55});
  assert.equal(reviewed.input.strikes[1].outcome,"miss");
  multi = reviewed;
  const prompt = player.getByRole("region",{name:"DM questions"});
  // The question sits on the Encounter rail, behind the Session dialog the sheet opened with.
  await player.locator("#session-files").getByRole("button",{name:"Close",exact:true}).click();
  await prompt.getByLabel("Answer",{exact:true}).selectOption("hit");
  await prompt.getByRole("button",{name:"Send reply"}).click();
  await history(multi.input.id).getByRole("button",{name:"Use reply on strike 1"}).click();
  await damage(multi,1);
  await dialog.getByText("Conditional varnish resistance requires a table ruling.",{exact:true}).waitFor();
  assert.ok(await dialog.getByLabel("Critical hit: double the dice").isChecked());
  assert.equal(await dialog.getByLabel("Final damage amount").inputValue(),"");
  const rolls = await loseResponse("store_damage_roll");
  await setDice(.2,.8);
  await button("Roll 2d6 + 2").click();
  await wait(()=>dialog.getByLabel("Final damage amount").inputValue(),value=>value==="9","Critical damage");
  assert.equal(rolls.length,1);
  await dashboard.unroute("**/initiative");
  await dialog.getByLabel("Critical hit: double the dice").uncheck();
  assert.equal(await dialog.getByLabel("Final damage amount").inputValue(),"4");
  await dialog.getByLabel("Critical hit: double the dice").check();
  await button("Use the roll (9)").waitFor();
  const sends = await loseResponse("finalize_damage");
  await button("Confirm damage result").click();
  await dialog.getByText(/Retry the same entry/).waitFor();
  await button("Confirm damage result").click();
  await dialog.waitFor({state:"hidden"});
  assert.deepEqual(sends[0],sends[1]);
  await dashboard.unroute("**/initiative");
  const beforeArea = await state();
  assert.deepEqual(beforeArea.combat.damage_rolls[multi.input.strikes[0].id],{normal:4,critical:9});
  assert.equal(beforeArea.offers.length,1);
  assert.equal(beforeArea.offers[0].effect.amount,9);
  assert.equal(beforeArea.offers[0].action_id,multi.input.strikes[0].id);

  await damage(multi,3);
  await dialog.getByLabel("Final damage amount").fill("2");
  await button("Confirm damage result").click();
  await dialog.waitFor({state:"hidden"});
  assert.deepEqual((await state()).offers.find(offer => offer.action_id === multi.input.strikes[2].id).effect,
    {kind:"damage",amount:2});

  await button("Next Turn").click();
  await preview("wind");
  await dialog.getByRole("button",{name:"Add another target"}).click();
  const [passed, failed] = [0,1].map(i=>dialog.locator("fieldset").nth(i));
  await passed.getByLabel("Target",{exact:true}).selectOption(playerId);
  await failed.getByLabel("Target",{exact:true}).selectOption(observerId);
  // A save has no attack roll. Its one damage roll is shared, and each result sets the amount.
  assert.equal(await passed.getByLabel("Attack roll").isVisible(),false);
  await chooseOutcome(passed,"save_success");
  await chooseOutcome(failed,"save_failure");
  await setDice(.4,.8);
  await dialog.getByRole("button",{name:"Roll 2d6 + 1",exact:true}).click();
  assert.equal(await dialog.getByLabel("Damage rolled").inputValue(),"9");
  assert.deepEqual(await Promise.all([passed,failed].map(box=>box.getByLabel("Damage",{exact:true}).inputValue())),["4","9"]);
  await button("Record and send 13 damage").click();
  await dialog.waitFor({state:"hidden"});
  const area = await entry();
  await wait(state,s=>area.input.strikes.every(strike=>s.offers.some(o=>o.action_id===strike.id)),"Both offers");
  const finished = await state();
  assert.equal(Object.keys(finished.combat.damage_rolls).length,1);
  const delivered = area.input.strikes.map(s=>finished.offers.find(o=>o.action_id===s.id));
  assert.deepEqual(delivered.map(o=>[o.recipient,o.effect.amount]),[[playerId,4],[observerId,9]]);
  assert.doesNotMatch(JSON.stringify(await state(guest)),/damage_rolls|digital_total|Private Paper Tower|Conditional varnish resistance/);
  assert.deepEqual(errors,[]);
  console.log("Assist passed natural dice, permitted AC, manual switching, an interrupted multiattack, stored rolls, critical and area damage branches, and exactly-once delivery.");
};

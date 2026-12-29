const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {spawn,execFileSync} = require("node:child_process");
const {once} = require("node:events");
const {createInterface} = require("node:readline");
const {pathToFileURL} = require("node:url");
const https = require("node:https");
const {randomUUID} = require("node:crypto");
const {chromium} = require("playwright");

const root = path.resolve(__dirname,"..");
const scratch = path.join(root,"target","tmp");
fs.mkdirSync(scratch,{recursive:true});
const pkg = fs.mkdtempSync(path.join(scratch,"party-rehearsal-"));
execFileSync("cmd.exe",["/d","/c","launcher\\build.cmd",path.relative(root,pkg)],{cwd:root});
const distribution=fs.readdirSync(pkg).sort();
const csc=path.join(process.env.SystemRoot,"Microsoft.NET","Framework64","v4.0.30319","csc.exe");
const harness=path.join(pkg,"PartyHarness.exe");
const dmAssets=["html","js","css"].map(ext=>"/resource:"+path.join(root,"launcher","dm-dashboard."+ext)+",dm-dashboard."+ext);
dmAssets.push("/resource:"+path.join(scratch,"combat-scenes.html")+",combat-scenes.html");
for (const file of ["table-talk.js","dm-microphone.js","dm-recording.js","dm-voice.js","dm-initiative.js","dm-monsters.js","dm-monster-assist.js","dm-monster-actions.js","dm-reminders.js","dm-table.js","dm-maps.js","dm-practice.js","dm-rules.js"]) dmAssets.push("/resource:"+path.join(root,"launcher",file)+","+file);
for (const file of ["table-rules.js","space-key.js","rules-search.js","rules-search.css","fonts.css","theme.css"]) dmAssets.push("/resource:"+path.join(root,"src","combat",file)+","+file);
execFileSync(csc,["/nologo","/main:PartyHarness","/out:"+harness,"/reference:System.Windows.Forms.dll","/reference:System.Drawing.dll","/reference:System.Web.Extensions.dll","/resource:"+path.join(root,"src","combat","party.js")+",party.js","/resource:"+path.join(root,"src","combat","rule-words.js")+",rule-words.js",...dmAssets,...["tests/PartyHarness.cs","launcher/TrackerLauncher.cs","launcher/RefreshBridge.cs","launcher/PartySession.cs","launcher/CharacterForm.cs"].map(f=>path.join(root,f))],{cwd:root});
const processes=new Map(), profiles=[];
async function launch(profile,mode,invite="") {
  const data=path.join(pkg,profile);
  fs.mkdirSync(data,{recursive:true});
  const save=path.join(data,"review.dnd5e"),xml=path.join(data,"review.xml");
  const isDm = mode === "dm" || mode === "resume-dm";
  if(!isDm && !fs.existsSync(save)){
    let fixture = "combat-sheet";
    if (process.argv.includes("--actions")) fixture = profile === "host" ? "progression" : "infusion-attacks";
    if ((process.argv.includes("--initiative") || process.argv.includes("--strike-windows")) && profile === "guest") fixture = "combat-options";
    fs.copyFileSync(path.join(__dirname,"fixtures",fixture+".dnd5e"),save);
    fs.copyFileSync(path.join(__dirname,"fixtures",fixture+".xml"),xml);
    if (process.argv.includes("--monster-damage") && profile === "observer") {
      fs.writeFileSync(xml,fs.readFileSync(xml,"utf8").replace('<set name="hd">d8</set>', ""));
    }
    if (process.argv.includes("--dashboard") && profile === "guest") {
      const original = fs.readFileSync(save,"utf8");
      fs.writeFileSync(save,original.replace("<backstory>", "<backstory>PrivateRawSaveP05-5023 ")
        .replace("</attacks>", '<attack name="Copper Sling" attack="+2 vs AC" displayed="true" />' +
          '<attack name="Glass Staff" attack="+3 vs AC" displayed="true" /></attacks>'));
    }
  }
  const p=spawn(harness,isDm ? [] : [save,xml],{env:{...process.env,LOCALAPPDATA:data},windowsHide:true});
  const finished=once(p,"exit").then(()=>processes.delete(p));
  processes.set(p,finished);
  let errors="";
  p.stderr.on("data",d=>errors+=d);
  const lines=createInterface({input:p.stdout});
  const ready=once(lines,"line").then(([line])=>JSON.parse(line));
  ready.then(() => lines.on("line", line => {errors += line + "\n";}), () => {});
  p.stdin.write(JSON.stringify({profile:isDm ? "dm" : save,mode:mode==="resume-dm"?"resume":mode,name:profile==="host"?"Warden":"Lark",bind:mode==="host"||mode==="dm"?"127.0.0.1":null,invite})+"\n");
  const info=await Promise.race([ready,finished.then(()=>{throw Error(errors.trim() || "helper stopped");})]);
  return {...info,data,logs:()=>errors,stop:async()=>{p.stdin.end(); await finished;}};
}
async function api(info,action,origin="null") {
  return fetch(info.url+"/"+action,{method:"POST",headers:{origin}});
}
async function pageFor(name,info,{localOnly=false,waitForHeartbeat=false}={}) {
  const profile=await chromium.launchPersistentContext(path.join(pkg,name+"-chrome"),{executablePath:process.env.AURORA_TEST_CHROME});
  profiles.push(profile);
  if (localOnly) {
    await profile.route("**/*", route => {
      const url=new URL(route.request().url());
      if (url.protocol === "file:" || url.protocol === "http:" && url.hostname === "127.0.0.1")
        return route.continue();
      return route.abort("internetdisconnected");
    });
  }
  if (process.argv.includes("--fallback-writer") && (name === "guest"
    || name === "observer" && process.argv.includes("--monster-damage"))) {
    await profile.addInitScript(() => Object.defineProperty(navigator, "locks", {value: undefined}));
  }
  const page=await profile.newPage();
  // Exercise the copy button without replacing the Windows user's clipboard.
  await page.addInitScript(()=>Object.defineProperty(navigator,"clipboard",{value:{writeText:async text=>{window.copiedInvitation=text;}}}));
  await Promise.all([
    waitForHeartbeat && page.waitForResponse(info.refresh+"/heartbeat").then(response=>assert.equal(response.status(),200)),
    open(page,info)
  ]);
  // Exercise both sides of a new table without writing any settings.
  if (process.argv.includes("--saved-fights")) return page;
  // Other scenarios reach every dashboard control, so keep the "More options" sections open and the
  // classic screen (R116's phase screen hides tools a phase doesn't use). They also count rows,
  // so players join only when a scenario seats them, unless it asks for automatic seating.
  // R115 turned automatic acceptance on for new sheets; the offer scenarios check the Accept,
  // Decline and acknowledgment paths, so players start with it off unless a scenario asks.
  // These are written from the loaded page and the page is opened again, never from an init
  // script: in Chromium, an init script that touches localStorage can leave later tabs and
  // reloads of the profile with their own empty storage, which looked like lost sheet state.
  const [key, value] = name === "dm"
    ? ["aurora-dm-settings-v1", {openMore:true, autoSeat:process.argv.includes("--auto-seat"),
      autoRoll:process.argv.includes("--auto-seat"), focusedScreen:false}]
    : ["aurora-sheet-settings-v1", {autoAcceptOffers:process.argv.includes("--auto-accept"), offersOnByDefault:true}];
  const fresh = await page.evaluate(([key, value]) => {
    try { if (localStorage.getItem(key)) return false; localStorage.setItem(key, JSON.stringify(value)); return true; }
    catch { return false; }
  }, [key, value]);
  if (fresh) await open(page,info);
  return page;
}

async function reviewOffers(host, hostPage, guest, guestPage, invite) {
  const context = guestPage.context();
  const third = await launch("observer", "join", invite);
  const thirdPage = await pageFor("observer", third);
  const otherTab = await context.newPage();
  await open(otherTab, guest);
  const state = async helper => (await api(helper, "state")).json();
  const recipient = (await state(guest)).self_id;
  const row = (page, source) => page.getByRole("region", {name:"Party offers"}).locator("article").filter({hasText:source});
  const waitStatus = (page, source, status) => row(page, source).getByText(new RegExp(" · " + status + "$")).waitFor();
  const party = page => page.locator("#party-controls");
  const session = page => page.locator("#session-files");
  const hp = page => page.evaluate(() => encounterTracker.hp(previewEncounter.current()));
  const expectHp = (page, current, temporary) => page.waitForFunction(
    ([current, temporary]) => {
      const hp = encounterTracker.hp(previewEncounter.current());
      return hp.current === current && hp.max === 20 && (hp.temporary || 0) === temporary;
    }, [current, temporary]);
  const reopen = async page => {
    await page.locator(".settings-trigger").click(); await page.getByRole("button", {name: "Session", exact: true}).click();
    if (!await party(page).locator("details").evaluate(el => el.open)) await party(page).locator("summary").click();
  };
  const undo = async page => {
    await session(page).getByRole("button", {name:"Close", exact:true}).click();
    await page.locator("#undo-turn").click();
    await reopen(page);
  };
  async function send(page, kind, amount, source) {
    const form = party(page).locator("form");
    await form.locator("select[name=recipient]").selectOption(recipient);
    await form.locator("select[name=kind]").selectOption(kind);
    await form.getByLabel("Amount", {exact:true}).fill(String(amount));
    await form.getByLabel("From", {exact:true}).fill(source);
    await form.getByRole("button", {name:"Send to party member"}).click();
    await waitStatus(page, source, "Pending");
  }
  async function command(helper, room, kind, offer_id) {
    const response = await fetch(helper.url + "/offer", {method:"POST",headers:{origin:"null"},
      body:JSON.stringify({room_id:room,command_id:randomUUID(),command:{kind,offer_id}})});
    assert.ok(response.ok, await response.text());
  }
  await session(guestPage).getByRole("button", {name:"Close",exact:true}).click();
  await guestPage.getByRole("button", {name:"Set HP", exact:true}).click();
  const hpForm = guestPage.locator("#hp-settings form").filter({has:guestPage.locator("input[name=current]")});
  await hpForm.locator("[name=current]").fill("17");
  await hpForm.locator("[name=max]").fill("20");
  await hpForm.locator("[name=temporary]").fill("9");
  await hpForm.locator('button[type=submit], button:not([type])').click();
  await expectHp(guestPage,17,9);
  await reopen(guestPage);

  const download = guestPage.waitForEvent("download");
  await session(guestPage).getByRole("button", {name:"Export tracker backup"}).click();
  const baseline = fs.readFileSync(await (await download).path());

  let ack = "blocked";
  let acknowledgmentAttempts = 0;
  let forwarded = false;
  let releaseClaim;
  const firstClaim = new Promise(resolve => { releaseClaim = resolve; });
  await context.route("**/offer", async route => {
    const body = route.request().postDataJSON();
    if (body.command.kind === "claim") await firstClaim;
    if (body.command.kind !== "accept") return route.continue();
    acknowledgmentAttempts++;
    if (ack === "blocked") return route.abort();
    if (ack === "lost" && !forwarded) {
      forwarded = true;
      await route.fetch();
      return route.abort();
    }
    return route.continue();
  });
  await send(hostPage, "healing", 8, "Ceiling balm");
  await Promise.all([guestPage, otherTab].map(page => waitStatus(page,"Ceiling balm","Pending")));
  try {
    await Promise.all([guestPage, otherTab].map(page =>
      row(page,"Ceiling balm").getByRole("button",{name:"Accept",exact:true}).dispatchEvent("click")));
  } finally { releaseClaim(); }
  await expectHp(guestPage,20,9);
  await expectHp(otherTab,20,9);
  await waitStatus(hostPage,"Ceiling balm","Claimed");
  const receiptId = (await state(host)).offers.find(offer => offer.source === "Ceiling balm").offer_id;
  const readEnvelope = page => page.evaluate(() => JSON.parse(localStorage.getItem("aurora-combat-encounter-v1:" + document.body.dataset.profile)));
  let envelope = await readEnvelope(guestPage);
  assert.equal(Object.keys(envelope.partyDelivery.receipts).length, 1);
  assert.equal(envelope.partyDelivery.receipts[receiptId], true);
  assert.equal(envelope.progress.activity.filter(entry => entry.label.includes("Ceiling balm")).length, 1);
  await open(guestPage, guest);
  await expectHp(guestPage,20,9);
  const exportAfter = guestPage.waitForEvent("download");
  await session(guestPage).getByRole("button", {name:"Export tracker backup"}).click();
  const portable = fs.readFileSync(await (await exportAfter).path(), "utf8");
  assert.doesNotMatch(portable, /partyDelivery|offer_id|127\.0\.0\.1/);
  assert.ok(!portable.includes(receiptId));
  await undo(guestPage);
  await expectHp(guestPage,17,9);
  await expectHp(otherTab,17,9);
  await otherTab.close();
  ack = "lost";
  await waitStatus(hostPage,"Ceiling balm","Accepted");
  assert.ok(forwarded && acknowledgmentAttempts >= 2);
  assert.deepEqual(await hp(guestPage), {current:17,max:20,temporary:9});

  // Two senders offer at once. The smaller temporary HP offer still gets a receipt.
  ack = "normal";
  await Promise.all([send(hostPage,"temporary_hp",6,"Smaller ward"), send(thirdPage,"healing",2,"Declined draught")]);
  await row(guestPage,"Smaller ward").getByRole("button",{name:"Accept",exact:true}).click();
  await row(guestPage,"Declined draught").getByRole("button",{name:"Decline",exact:true}).click();
  await waitStatus(hostPage,"Smaller ward","Accepted");
  await waitStatus(thirdPage,"Declined draught","Declined");
  await expectHp(guestPage,17,9);
  assert.equal((await readEnvelope(guestPage)).undo.length,envelope.undo.length-1);
  const senderView = await state(host), observerView = await state(third);
  assert.ok(!observerView.offers.some(offer => offer.offer_id === receiptId));
  assert.ok(!senderView.offers.some(offer => offer.source === "Declined draught"));
  for (const response of [senderView,observerView]) {
    assert.doesNotMatch(JSON.stringify(response), /"current_hp"|"max_hp"|"temporary_hp":|"progress"|"hp":/);
  }

  await send(hostPage,"healing",2,"Retry balm");
  await waitStatus(guestPage,"Retry balm","Pending");
  await guestPage.evaluate(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key,value) {
      if (key.startsWith("aurora-combat-encounter") && JSON.parse(value).partyDelivery?.receipts) throw Error("Synthetic write failure");
      return set.call(this,key,value);
    };
  });
  await row(guestPage,"Retry balm").getByRole("button",{name:"Accept",exact:true}).click();
  await party(guestPage).getByText(/Could not save the offer/).waitFor();
  await waitStatus(hostPage,"Retry balm","Claimed");
  await expectHp(guestPage,17,9);
  await open(guestPage,guest);
  await row(guestPage,"Retry balm").getByRole("button",{name:"Apply offer"}).click();
  await waitStatus(hostPage,"Retry balm","Accepted");
  await expectHp(guestPage,19,9);

  for (const source of ["Saved-table cure","Restore and apply","Restore and decline"]) {
    await send(hostPage,"healing",1,source);
  }
  const active = await state(guest);
  const stale = (await state(host)).offers.filter(offer =>
    ["Saved-table cure","Restore and apply","Restore and decline"].includes(offer.source));
  for (const offer of stale) await command(guest,active.room_id,"claim",offer.offer_id);
  await session(guestPage).locator("#import-session").setInputFiles({name:"baseline.json",mimeType:"application/json",buffer:baseline});
  // The sheet reloads after a restore; wait for the new page, not the one already loaded.
  await Promise.all([guestPage.waitForEvent("load"),
    session(guestPage).getByRole("button",{name:"Replace current tracker session"}).click()]);
  await reopen(guestPage);
  await party(guestPage).getByText(/Party detached/).waitFor();
  await expectHp(guestPage,17,9);
  assert.equal((await readEnvelope(guestPage)).partyDelivery.receipts[receiptId],true);
  await guest.stop();
  guest = await launch("guest","resume");
  await open(guestPage,guest);
  await row(guestPage,"Saved-table cure").getByRole("button",{name:"Already handled"}).click();
  await waitStatus(hostPage,"Saved-table cure","Accepted");
  await expectHp(guestPage,17,9);
  await row(guestPage,"Restore and apply").getByRole("button",{name:"Apply offer"}).click();
  await waitStatus(hostPage,"Restore and apply","Accepted");
  await expectHp(guestPage,18,9);
  await row(guestPage,"Restore and decline").getByRole("button",{name:"Decline",exact:true}).click();
  await waitStatus(hostPage,"Restore and decline","Declined");
  await expectHp(guestPage,18,9);
  await third.stop();
  console.log("Party offers passed capped healing, smaller temp HP, simultaneous offers, decline, two tabs, write failure, reload, dropped acknowledgment, undo, backup reconciliation and privacy.");
  return guest;
}
async function open(page,info){
  await page.goto(pathToFileURL(info.preview).href);
  if(await page.locator("#session-files").count()){
    await page.locator(".settings-trigger").click(); await page.getByRole("button", {name: "Session", exact: true}).click();
    await page.locator("#party-controls summary").click();
  }
}
function encode(invite){return "aurora-party."+Buffer.from(JSON.stringify(invite)).toString("base64url");}
function lanPath(invite,route,body){
  const [hostname,port]=invite.endpoint.split(":");
  return new Promise((resolve,reject)=>{
    const der=Buffer.from(invite.certificate,"base64url");
    const ca="-----BEGIN CERTIFICATE-----\n"+der.toString("base64")+"\n-----END CERTIFICATE-----";
    const req=https.request({hostname,port,servername:"aurora-party.invalid",ca,path:route,method:"POST",headers:{"content-type":"application/json"}},res=>{res.resume();resolve(res.statusCode);});
    req.on("error",reject);req.end(body && JSON.stringify(body));
  });
}

async function reviewSavedFights() {
  const dm = await launch("dm","dm");
  const page = await pageFor("dm",dm);
  const button = (name, scope=page) => scope.getByRole("button",{name,exact:true});
  const files = page.locator("#dm-files");
  const saved = name => files.getByRole("listitem",{name,exact:true});
  const board = async () => (await (await api(dm,"state")).json()).combat;
  // R243: during a fight Files waits in the Room menu.
  const openFiles = async () => {
    if (await page.locator("body[data-fight-view]").count()) await page.locator(".party-room summary, .party-room-menu > summary").first().click();
    await button("Files").click();
  };
  const save = async (name, action) => {
    await openFiles();
    await files.getByLabel("Encounter name").fill(name);
    await button(action).click();
    await files.waitFor({state:"hidden"});
  };
  await page.locator("#dm-initiative[data-focused][data-phase=setup]").waitFor();
  await button("Custom enemy").click();
  const custom = page.locator("#dm-custom-form");
  await custom.getByLabel("Name",{exact:true}).fill("Clockwork guard");
  await custom.getByLabel("How many").fill("2");
  await custom.getByLabel("Max HP").fill("12");
  await button("Add to encounter",custom).click();
  await page.locator("#dm-difficulty-line").waitFor();
  assert.match(await page.locator("#dm-difficulty-line").innerText(), /Unrated/);
  // Two guards would share a turn (R220). Split, each has its own to resume.
  await page.locator("#dm-turns li").first().click();
  await page.locator("#dm-more-enemy > summary").click();
  await button("Give each its own turn").click();
  await button("Act together again").waitFor();
  await button("Start encounter").click();
  await button("Next Turn").click();
  await page.locator("#dm-turns li").nth(1).and(page.locator("[aria-current=true]")).waitFor();
  const original = await board();
  assert.equal(original.current,original.rows[1].id);
  await save("Bridge","Save roster");
  await save("Guards","Save enemies");
  await openFiles();
  assert.ok(await button("Restore roster",saved("Bridge")).isDisabled());
  await saved("Bridge").getByText(/Round 1 · Clockwork guard 2 to act/).waitFor();
  assert.match(await saved("Guards").innerText(),/Unrated/);
  await files.getByLabel("Encounter name").fill("Bridge");
  await button("Save enemies").click();
  await files.getByText(/Replace saved roster/).waitFor();
  await page.keyboard.press("Escape");
  await openFiles();
  await button("Add to fight",saved("Guards")).click();
  await files.waitFor({state:"hidden"});
  const reinforced = await board();
  assert.equal(new Set(reinforced.rows.map(r=>r.id)).size,4);
  assert.equal(reinforced.current,original.current);
  await button("End encounter").click();
  await button("End it now").click();
  await page.locator("#dm-initiative:not([data-phase=fight])").waitFor();
  await openFiles();
  await saved("Guards").getByText(/Replaces enemies · Keeps players/).waitFor();
  await button("Restore roster",saved("Bridge")).click();
  await files.waitFor({state:"hidden"});
  assert.deepEqual((await board()).rows,original.rows);
  assert.equal((await board()).current,original.current);

  const guest = await launch("guest","join",(await (await api(dm,"invite")).json()).invite);
  const sheet = await pageFor("guest",guest);
  await sheet.keyboard.press("Escape");
  await page.getByLabel("Initiative for Lark").fill("20");
  await button("Add Lark to the turn order").click();
  await page.locator("#dm-turns li").filter({hasText:"Lark"}).click();
  const hp = page.locator(".dm-player-hp");
  await hp.getByRole("spinbutton").fill("4");
  await button("Damage",hp).click();
  await sheet.locator("#key-stats [data-stat=hp]").filter({hasText:"23 / 27"}).waitFor();
  await sheet.locator("#undo-turn").filter({hasText:"Undo 4 damage"}).click();
  await sheet.locator("#key-stats [data-stat=hp]").filter({hasText:"27 / 27"}).waitFor();
  await button("Start encounter").click();
  await page.locator("#dm-initiative[data-phase=fight]").waitFor();
  assert.equal((await board()).current,original.current);
  // The clock can deliver the new turn before the player's copy of the order catches up.
  const previous = await sheet.waitForResponse(async response => {
    if (response.url() !== guest.url+"/state") return false;
    const {combat} = await response.json();
    return combat?.running && combat.current === original.current;
  });
  const json = await previous.json();
  const holdOrder = route => route.fulfill({json,headers:{"Access-Control-Allow-Origin":"null"}});
  await sheet.route("**/state",holdOrder);
  await button("Next Turn").click();
  await sheet.getByRole("heading",{name:"Your turn",exact:true}).waitFor();
  assert.ok(await sheet.locator("#end-my-turn").isHidden(),"A stale turn order must not send End Turn");
  await sheet.unroute("**/state",holdOrder);
  const endTurn = button("End Turn",sheet);
  await endTurn.waitFor();
  const attack = button("Attack with Signal Bow",sheet.locator("#action-groups"));
  await attack.click();
  await sheet.locator("#last-attack").filter({hasText:"Signal Bow"}).waitFor();
  assert.ok(await attack.isDisabled());
  await endTurn.click();
  await endTurn.waitFor({state:"hidden"});
  const passed = await board();
  assert.equal(passed.current,original.rows[0].id);
  assert.equal(passed.round,2);
  console.log("Fresh player took damage, undid it, attacked and handed the turn back after a named restore.");
}

async function main(){
  if (process.argv.includes("--saved-fights")) return reviewSavedFights();
  if (process.argv.includes("--lifecycle")) {
    for (const mode of ["host","dm"]) {
      const session = await launch(mode,mode);
      const page = await pageFor(mode,session,{waitForHeartbeat:true});
      const secondTab = await page.context().newPage();
      await Promise.all([
        secondTab.waitForResponse(session.refresh+"/heartbeat").then(response=>assert.equal(response.status(),200)),
        secondTab.goto(pathToFileURL(session.preview).href)
      ]);
      await page.close();
      await Promise.all([
        secondTab.waitForResponse(session.refresh+"/heartbeat").then(response=>assert.equal(response.status(),200)),
        secondTab.reload()
      ]);
      const foreign = await api({url:session.refresh},"heartbeat","https://example.invalid").catch(()=>null);
      assert.equal(foreign?.ok ?? false,false);
      await secondTab.close();
      assert.equal((await api(session,"state")).ok,true);
      await session.stop();
    }
    console.log("Player and DM launcher heartbeats, tab reloads, and hosted room continuity passed.");
    return;
  }
  if (process.argv.includes("--monster-assist")) {
    await require("./monster-assist.cjs")({launch,pageFor,api});
    return;
  }
  if (process.argv.includes("--reminders")) {
    await require("./turn-reminders.cjs")({launch,pageFor,open,api});
    return;
  }
  if (process.argv.includes("--profiles")) {
    await require("./settings-profiles.cjs")({launch,pageFor,open,api});
    return;
  }
  if (process.argv.includes("--strike-windows")) {
    await require("./strike-windows.cjs")({launch,pageFor,open,api,lanPath});
    return;
  }
  if (process.argv.includes("--monster-damage")) {
    await require("./monster-damage.cjs")({launch,pageFor,open,api});
    return;
  }
  if (process.argv.includes("--monster-actions")) {
    await require("./monster-actions.cjs")({launch,pageFor,open,api,pkg});
    return;
  }
  if (process.argv.includes("--srd521")) {
    await require("./srd521-pack.cjs")({launch,pageFor,open,api,distribution,pkg});
    return;
  }
  if (process.argv.includes("--srd51")) {
    await require("./srd51-pack.cjs")({launch,pageFor,open,api,distribution,pkg});
    return;
  }
  if (process.argv.includes("--monsters")) {
    await require("./monster-library.cjs")({launch,pageFor,open,api});
    return;
  }
  if (process.argv.includes("--encounters")) {
    await require("./encounter-portability.cjs")({launch,pageFor,api,pkg});
    return;
  }
  if (process.argv.includes("--initiative")) {
    await require("./shared-initiative.cjs")({launch,pageFor,open,api});
    return;
  }
  if (process.argv.includes("--dashboard")) {
    await require("./dm-dashboard.cjs")({launch,pageFor,open,api});
    return;
  }
  let host=await launch("host","host");
  const hostPage=await pageFor("host",host);
  await hostPage.getByText("Hosting",{exact:true}).waitFor();
  await hostPage.getByRole("button",{name:"Copy invite"}).click();
  await hostPage.getByText("Invitation copied.").waitFor();
  const invite=await hostPage.evaluate(()=>window.copiedInvitation);
  const parsed=JSON.parse(Buffer.from(invite.split(".")[1],"base64url"));
  assert.equal(await lanPath(parsed,"/stage"),404);
  assert.equal(await lanPath(parsed,"/end"),404);
  assert.equal((await api(host,"state","https://example.invalid")).status,403);
  assert.equal((await api({url:host.url.replace(/[^/]+$/,"invalid")},"state")).status,403);
  await assert.rejects(launch("wrong-version","join",encode({...parsed,version:9})),/different version/);
  await assert.rejects(launch("unreachable","join",encode({...parsed,endpoint:"127.0.0.1:1"})),/Can.t reach your DM/);
  let guest=await launch("guest","join",invite);
  const guestPage=await pageFor("guest",guest);
  await guestPage.getByText("Lark (you)",{exact:true}).waitFor();
  await hostPage.locator("#party-controls li").filter({hasText:/^Lark$/}).waitFor();
  if(process.argv.includes("--actions")) {
    await require("./party-actions.cjs")({host,hostPage,guest,guestPage,invite,launch,pageFor,open,api});
    return;
  }
  if(process.argv.includes("--review-refresh")){
    execFileSync(process.execPath,[path.join(__dirname,"browser-review.cjs")],{cwd:root,stdio:"inherit",env:{
      ...process.env,AURORA_TEST_LAUNCHER_WORKSPACE:path.join(pkg,"host"),AURORA_TEST_IMPORTER:path.join(pkg,"combat-sheet.exe")
    }});
  }
  const original=(await (await api(guest,"state")).json()).self_id;
  if(process.argv.includes("--offers")) guest=await reviewOffers(host,hostPage,guest,guestPage,invite);
  assert.equal((await api(guest,"end")).ok,false);
  assert.equal((await api(guest,"invite")).ok,false);
  await guestPage.reload(); await guestPage.locator(".settings-trigger").click(); await guestPage.getByRole("button", {name: "Session", exact: true}).click();
  await guestPage.locator("#party-controls summary").click();
  await guestPage.getByText("Lark (you)",{exact:true}).waitFor();

  const refresh=await guestPage.evaluate(async()=>{
    const url=document.body.dataset.refreshUrl;
    const stage=await fetch(url+"/stage",{method:"POST"});
    const html=new DOMParser().parseFromString(await stage.text(),"text/html");
    if(html.body.dataset.partyUrl!==document.body.dataset.partyUrl)throw Error("lost party attachment");
    return (await fetch(url+"/apply/"+html.body.dataset.refreshRevision,{method:"POST"})).status;
  });
  assert.equal(refresh,200);

  await hostPage.getByRole("button",{name:"Close invitations"}).click();
  await hostPage.getByRole("button",{name:"Open invitations"}).waitFor();
  await assert.rejects(launch("late","join",invite),/no longer works/);
  await host.stop();
  await guestPage.getByText(/Reconnecting/).waitFor();
  host=await launch("host","resume");
  await open(hostPage,host);
  await guestPage.getByText("Lark (you)",{exact:true}).waitFor();
  assert.equal((await (await api(guest,"state")).json()).self_id,original);
  await guest.stop();
  await hostPage.locator("#party-controls li").filter({hasText:/^Lark · Offline$/}).first().waitFor();
  guest=await launch("guest","resume");
  await open(guestPage,guest);
  await guestPage.getByText("Lark (you)",{exact:true}).waitFor();
  assert.equal((await (await api(guest,"state")).json()).self_id,original);
  const dm=await launch("dm","dm");
  const dmPage=await pageFor("dm",dm);
  await dmPage.getByText("Hosting as DM",{exact:true}).waitFor();
  const different=JSON.parse(Buffer.from((await (await api(dm,"invite")).json()).invite.split(".")[1],"base64url"));
  const id=()=>require("node:crypto").randomUUID();
  const hostCommand={version:different.version,room:different.room,command_id:id(),credential:id(),request:{kind:"create",mode:"dm"}};
  assert.equal(await lanPath(different,"/v1/party",hostCommand),422);
  await assert.rejects(launch("guest","join",encode({...different,room:parsed.room})),/no longer works/);
  await assert.rejects(launch("fresh","join",encode({...parsed,endpoint:different.endpoint})),/no longer works/);
  guestPage.on("dialog",d=>d.accept());await guestPage.getByRole("button",{name:"Leave party"}).click();
  await guestPage.locator("#party-controls").getByText(/^You left the party/).waitFor();
  await hostPage.getByRole("button",{name:"Open invitations"}).click();
  await hostPage.getByRole("button",{name:"Copy invite"}).waitFor();
  const replacement=(await (await api(host,"invite")).json()).invite;
  assert.notEqual(replacement,invite);
  await assert.rejects(launch("still-closed","join",invite),/no longer works/);
  await guest.stop();
  guest=await launch("guest","join",replacement);
  await open(guestPage,guest);
  await guestPage.getByText("Lark (you)",{exact:true}).waitFor();
  assert.notEqual((await (await api(guest,"state")).json()).self_id,original);
  hostPage.on("dialog",d=>d.accept());await hostPage.getByRole("button",{name:"End room"}).click();
  await hostPage.getByText("This game has ended.",{exact:true}).waitFor();
  await guestPage.getByText("This game has ended.",{exact:true}).waitFor();
  console.log("Packaged launcher components, TLS, scoped loopback controls, refresh, separate profiles, invite errors, reconnect, DM lobby, leave and close passed.");
}
main().catch(error=>{console.error(error.stack);process.exitCode=1;}).finally(async()=>{
  // Pages keep polling until they close. A stub cut off while it fetches from a stopped helper would
  // throw outside the test, failing a run that passed or hiding the real error.
  for (const profile of profiles) for (const routed of [...profile.pages(), profile])
    await routed.unrouteAll({behavior:"ignoreErrors"}).catch(()=>{});
  for (const p of processes.keys()) p.stdin.end();
  await Promise.all([...processes.values(), ...profiles.map(p=>p.close())]);
  // Only this run's mkdtemp directory. Leave failures for inspection.
  if (!process.exitCode && path.dirname(pkg) === scratch)
    fs.rmSync(pkg,{recursive:true,force:true,maxRetries:10});
});

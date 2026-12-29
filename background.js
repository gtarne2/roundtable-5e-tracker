// Background page: owns the DM's connection to the tracker for as long as the room is open,
// and keeps linked tokens in step with the encounter. The popover and the link picker talk to
// it over a BroadcastChannel, because they close often.
import OBR, { buildEffect } from "./obr-sdk-3.1.0.js";
import { BridgeClient } from "./bridge-client.js";
import { LINK, addTokens, anyShownByHand, linkOf, adoptPlayerTokens, applyPickedArt, linkToken, linkedRows, placeNewRows, removeTokens, savedPlaces, sceneTag, settleTokens, shownByHand, syncTokens, tokenPlaces, tokenSpots, undoByHand, unlinkToken, waitingTokens } from "./tokens.js";
import { boxTicks, boxedRows } from "./box.js";
import { look } from "./sight.js";
import { autoMatch } from "./players.js";
import { insideReports, listenForDraws, syncTemplates } from "./template-sync.js";
import { keepTemplateArt } from "./template-effects.js";
import { TEMPLATE } from "./templates.js";
import { TURN_BAR, TURN_BAR_POPOVER, barBox, loadPlace, loadShare, turnBar } from "./turn-order.js";
import { KILL, KillWatch, MOMENTS, moment, momentSettings } from "./moments.js";
import { followPlaces, keepDaylight, openPlace, pickPlaces, switchPlace } from "./places.js";
import { syncReaches } from "./reach.js";
import { startLights, syncLights } from "./lights.js";
import { flashTokens, startHeartbeats } from "./moment-effects.js";

// Send inside reports when they change, and now and then in case the helper restarted.
const RESEND_MS = 10000;
let lastInside = { key: "", at: 0 };
let lastSpots = { key: "", at: 0 };
let lastPlaces = { key: "", at: 0 };
let lastSight = { key: "", at: 0 };
let insideTimer = null;

const POLL_MS = 2000;
const BASE = new URL(".", import.meta.url).href;
const channel = new BroadcastChannel("aurora-obr");
const state = { role: null, connected: false, paired: false, table: null, onMap: {}, error: null, mapError: null, mapNotes: [], checkedAt: null, startedAt: Date.now() };
let client = null;
let badge = null;
let syncing = false;
let moving = false;

function publish() {
  state.connected = Boolean(client && client.connected);
  state.paired = Boolean(client && client.paired);
  channel.postMessage({ type: "state", state });
  if (state.role !== "GM") return;
  // A small badge on the toolbar icon says the link needs attention.
  const next = state.connected && state.paired && !state.error ? "" : "!";
  if (next !== badge) {
    badge = next;
    OBR.action.setBadgeText(next || undefined).catch(() => {});
    if (next) OBR.action.setBadgeBackgroundColor("#c0392b").catch(() => {});
  }
}

async function syncMap() {
  if (!state.table || syncing || moving) return;
  syncing = true;
  try {
    // Players' own tokens first, so a player without the app (R155) who placed one gets no second.
    const matches = autoMatch(state.table.room_id, await OBR.party.getPlayers(), state.table.encounter.rows);
    await adoptPlayerTokens(state.table, matches);
    const elsewhere = await placeNewRows(state.table);
    await followHands();
    await syncTokens(state.table);
    await keepDaylight(state.table);
    await syncLights(state.table);
    state.onMap = await linkedRows(state.table.room_id);
    state.mapNotes = await syncTemplates(state.table);
    await syncReaches(state.table);
    if (elsewhere) spotNote = { until: Date.now() + 120000, text: `${elsewhere === 1 ? "One token was" : `${elsewhere} tokens were`} saved on another map, so ${elsewhere === 1 ? "it went" : "they went"} in the middle of your view. If that map is another scene, open it and press Add all to map.` };
    if (spotNote.until > Date.now()) state.mapNotes = [...state.mapNotes, spotNote.text];
    await reportInside();
    await reportSpots();
    await reportPlaces();
    state.mapError = null;
  } catch (error) {
    state.mapError = error.message || String(error);
  } finally {
    syncing = false;
  }
}

// R267: reveal or hide enemies from the map, with our menu or with Owlbear's own Show and Hide.
const tell = (text) => OBR.notification.show(text, "WARNING").catch(() => {});
async function reveal(rows, revealed) {
  try {
    await client.request("reveal", { rows, revealed });
  } catch (error) {
    // The extension updates by itself, so the tracker on the DM's computer can be older.
    throw error.message === "Unknown request." ? new Error("Update Roundtable on this computer to reveal enemies from the map.") : error;
  }
  for (const row of state.table.encounter.rows) if (rows.includes(row.id)) { row.revealed = revealed; delete row.when_seen; }
}
async function followHands() {
  if (!client?.paired) return;
  const changed = await shownByHand(state.table);
  for (const revealed of [true, false]) {
    const some = changed.filter((change) => change.revealed === revealed);
    if (!some.length) continue;
    try { await reveal([...new Set(some.map((change) => change.row))], revealed); }
    catch (error) {
      await undoByHand(some.map((change) => change.item));
      tell(error.message);
    }
  }
}
async function revealFromMenu(items, revealed) {
  const rows = items.map((item) => state.table && linkOf(item, state.table.room_id)).filter((link) => link?.kind === "enemy").map((link) => link.row);
  if (!rows.length || !client?.paired) return tell("Link the tracker first.");
  try { await reveal([...new Set(rows)], revealed); } catch (error) { return tell(error.message); }
  await refresh();
}

async function reportInside() {
  if (!state.table || !client || !client.paired) return;
  const { reports, note } = await insideReports(state.table);
  if (note) state.mapNotes = [...state.mapNotes, note];
  const key = JSON.stringify(reports);
  if (key === lastInside.key && Date.now() - lastInside.at < RESEND_MS) return;
  await client.request("inside", { reports });
  lastInside = { key, at: Date.now() };
}

// R109: where enemy tokens stand, so the DM can save them with a prepared fight. The scene
// gets our tag the first time, so spots are only reused on the same map.
let spotNote = { until: 0, text: "" };
async function reportSpots() {
  if (!state.table || !client || !client.paired) return;
  const spots = await tokenSpots(state.table, await sceneTag(true));
  const key = JSON.stringify(spots);
  if (key === lastSpots.key && Date.now() - lastSpots.at < RESEND_MS) return;
  await client.request("spots", { spots });
  lastSpots = { key, at: Date.now() };
}

// R244: where everyone stands, so the DM's dashboard understands "the guy next to Lark".
async function reportPlaces() {
  if (!state.table?.places || !client || !client.paired) return;
  const places = await tokenPlaces(state.table);
  const key = JSON.stringify(places);
  if (key === lastPlaces.key && Date.now() - lastPlaces.at < RESEND_MS) return;
  await client.request("places", { places });
  lastPlaces = { key, at: Date.now() };
}

// R265: enemies set to "Show when seen". One counts as seen when two looks a moment apart agree,
// so fog that flickers while the DM redraws it gives nobody away.
const SURE_MS = 250;
const glimpsed = new Map();
let looking = false, sightTimer = null;
async function watchSight() {
  if (looking || moving || !state.table || !client || !client.paired) return;
  if (!state.table.encounter.rows.some((row) => row.when_seen)) { glimpsed.clear(); lastSight.key = ""; return; }
  looking = true;
  try {
    const { items, tokens, dpi } = await waitingTokens(state.table);
    let view = { fog: false, seen: new Set() };
    if (tokens.length) {
      const [local, filled] = await Promise.all([OBR.scene.local.getItems(), OBR.scene.fog.getFilled()]);
      view = look({ items, local, filled, dpi, tokens });
    }
    // Without any fog the whole map is open, which says nothing about who should be known.
    const seen = tokens.filter((token) => view.fog && view.seen.has(token.row));
    const settled = tokens.filter((token) => token.loose && view.fog && !view.seen.has(token.row));
    if (settled.length) await settleTokens(settled.map((token) => token.id));
    const now = Date.now(), ready = seen.filter((token) => !token.loose).map((token) => token.row);
    for (const row of [...glimpsed.keys()]) if (!ready.includes(row)) glimpsed.delete(row);
    for (const row of ready) if (!glimpsed.has(row)) glimpsed.set(row, now);
    const rows = ready.filter((row) => now - glimpsed.get(row) >= SURE_MS);
    const sight = { fog: view.fog, open: seen.filter((token) => token.loose).map((token) => token.row) };
    const key = JSON.stringify(sight);
    if (rows.length || key !== lastSight.key || now - lastSight.at > RESEND_MS) {
      if (moving) return;
      await client.request("seen", { rows, sight });
      lastSight = { key, at: now };
    }
    if (rows.length) setTimeout(refresh, 0);
    else if (ready.length) sightSoon(SURE_MS + 50);
  } finally {
    looking = false;
  }
}
function sightSoon(wait = 100) {
  // Not put off again and again: lights change many times a second while a token is dragged.
  if (sightTimer) return;
  sightTimer = setTimeout(() => { sightTimer = null; watchSight().catch(() => {}); }, wait);
}

// A template or token moved: update the suggestion once a drag pauses.
function insideSoon() {
  clearTimeout(insideTimer);
  insideTimer = setTimeout(() => {
    if (moving) return;
    reportInside().catch(() => {});
    reportSpots().catch(() => {});
    reportPlaces().catch(() => {});
  }, 150);
}

// Selection sync (R95): a token selected here selects its row on the dashboard, and a row
// picked on the dashboard selects its token here. Each side follows only the other's changes.
const picked = { seq: null, sent: undefined };
async function followDashboard() {
  const selected = state.table?.selected;
  if (!selected || selected.seq === picked.seq) return;
  const first = picked.seq === null;
  picked.seq = selected.seq;
  if (first || selected.by !== "dashboard" || !selected.row) return;
  const item = state.onMap[selected.row];
  if (!item) return;
  picked.sent = selected.row;
  await OBR.player.select([item]);
}
// R165: enemies boxed together on the map are ticked on the dashboard, ready for Damage several.
// Clearing the box clears those ticks. A tracker without this answers with an error, and the
// box then only works from its own menu.
let sentBox = "[]";
async function followBox(ids) {
  const items = ids.length > 1 ? await OBR.scene.items.getItems(ids) : [];
  const rows = boxTicks(boxedRows(items, state.table, LINK));
  const key = JSON.stringify(rows);
  if (key === sentBox) return;
  sentBox = key;
  await client.request("box", { rows }).catch(() => {});
}
async function followMap(selection) {
  if (!state.table || !client || !client.paired) return;
  const ids = selection || [];
  await followBox(ids);
  let row = null;
  if (ids.length === 1) {
    const [item] = await OBR.scene.items.getItems(ids);
    row = (item && linkOf(item, state.table.room_id)?.row) || null;
  }
  // Clearing the selection, or picking an unlinked token, leaves the dashboard alone.
  if (!row || row === picked.sent) return;
  picked.sent = row;
  await client.request("select", { row });
}

// R106: the turn bar. The DM's page shares whose turn it is in room metadata; every screen's
// page, the DM's included, shows it as a borderless popover over the map.
let sharedBar;
async function shareTurnBar() {
  if (state.role !== "GM") return;
  const linked = client && client.connected && client.paired;
  const bar = linked && loadShare() ? turnBar(state.table) : null;
  const key = JSON.stringify(bar);
  if (key === sharedBar) return;
  await OBR.room.setMetadata({ [TURN_BAR]: bar });
  sharedBar = key;
}

const barPage = { key: null, openedAt: 0, aliveAt: 0, busy: Promise.resolve() };
function placeTurnBar() {
  barPage.busy = barPage.busy.then(async () => {
    const metadata = await OBR.room.getMetadata();
    const settings = loadPlace();
    // R113: a moment keeps the bar's page open until its banner is done, even once the fight
    // has ended or when the DM doesn't share the turn bar.
    const banner = Date.now() < bannerUntil;
    if ((!metadata?.[TURN_BAR]?.now && !banner) || settings.place === "off") {
      if (barPage.key) await OBR.popover.close(TURN_BAR_POPOVER);
      barPage.key = null;
      return;
    }
    const [width, height] = await Promise.all([OBR.viewport.getWidth(), OBR.viewport.getHeight()]);
    const box = barBox(width, height, settings);
    const key = `${settings.size}:${JSON.stringify(box)}`;
    // Owlbear can close a popover on its own (Escape, a scene change), so a bar page that has
    // gone quiet is opened again.
    const quiet = barPage.key && Date.now() - barPage.openedAt > 6000 && Date.now() - barPage.aliveAt > 6000;
    if (key === barPage.key && !quiet) return;
    await OBR.popover.open({
      id: TURN_BAR_POPOVER,
      url: `${BASE}turn-bar.html?size=${encodeURIComponent(settings.size)}`,
      ...box,
      anchorReference: "POSITION",
      hidePaper: true,
      disableClickAway: true,
    });
    barPage.key = key;
    barPage.openedAt = Date.now();
  }).catch(() => {});
  return barPage.busy;
}

// R113: projector moments. The DM's page notices revealed enemies that just dropped (and the
// last enemy falling) and shares one moment in room metadata; every screen's page flashes the
// tokens on its own map and hands the line to its turn bar. The DM's heartbeat choice goes in
// room metadata too, since every screen draws its own heartbeats.
const killWatch = new KillWatch();
let sharedPulse;
async function shareKills() {
  const kills = killWatch.update(state.table);
  const settings = momentSettings(state.table);
  if (settings.pulse !== sharedPulse) {
    await OBR.room.setMetadata({ [MOMENTS]: { v: 1, pulse: settings.pulse } });
    sharedPulse = settings.pulse;
  }
  const victory = killWatch.victory && settings.victory;
  if (!victory && !(kills.length && settings.kills)) return;
  const shared = moment(kills, state.onMap, state.table.room_id, victory);
  // With kill moments off, a victory still names the last enemy but no token flashes.
  if (!settings.kills) for (const kill of shared.kills) kill.item = null;
  await OBR.room.setMetadata({ [KILL]: shared });
}

// The moment already in the room when this page opened is old news.
let seenKill = null;
let bannerUntil = 0;
let lastMoment = null;
function showKill(metadata) {
  const shared = metadata?.[KILL];
  if (!shared || shared.v !== 1 || !shared.id || shared.id === seenKill) return;
  seenKill = shared.id;
  bannerUntil = Date.now() + 5500;
  // A page that opens for the moment asks for it once it is listening.
  lastMoment = shared;
  placeTurnBar().then(() => channel.postMessage({ type: "kill", moment: shared }));
  flashTokens((shared.kills || []).map((k) => k.item)).catch(() => {});
}

// R263: the DM pressed another map on the dashboard. The tokens wait until it is there.
let told = null;
async function followMaps() {
  const { order, ask } = state.table.maps || {};
  if (ask) pickMaps(ask).catch(() => {});
  if (!order || syncing) return;
  const report = (outcome, text = "") => client.request("place_report", { report: { order: order.id, state: outcome, text } });
  if (!(await OBR.scene.isReady())) {
    if (told !== order.id) await report("waiting", "Open any scene in your Owlbear room, and the map appears there.");
    told = order.id;
    return;
  }
  moving = true;
  try {
    await switchPlace(order.place, state.table, (action, payload) => client.request(action, payload));
    await report("done");
  } catch (error) {
    const why = error?.message || error?.error?.message || "Owlbear refused it";
    await report("failed", `The map didn't change: ${why}`);
  } finally {
    moving = false;
  }
}

async function pickMaps(ask) {
  const { mine } = await client.request("place_ask", { ask: ask.id });
  if (!mine) return;
  let sent = [], text = "";
  try { sent = await pickPlaces(ask.what); } catch (error) { text = error?.message || error?.error?.message || ""; }
  await client.request("place_picked", { ask: ask.id, sent, report: { text } });
}

let refreshedAt = 0;
async function refresh() {
  if (moving) return;
  refreshedAt = Date.now();
  if (client && !client.connected) client.seek();
  if (client && client.connected && client.paired) {
    try {
      state.table = await client.table(OBR.room.id, ...await openPlace());
      state.error = null;
      await followMaps();
      await syncMap();
      await watchSight().catch(() => {});
      await shareKills().catch(() => {});
      await followDashboard();
    } catch (error) {
      state.error = error.message;
      if (!client.paired) state.table = null;
    }
    state.checkedAt = new Date().toISOString();
  }
  await shareTurnBar().catch(() => {});
  publish();
}

async function answer(msg, work) {
  try {
    const result = await work();
    channel.postMessage({ type: "result", id: msg.id, ok: true, result });
  } catch (error) {
    channel.postMessage({ type: "result", id: msg.id, ok: false, error: error.message || String(error) });
  }
  await syncMap();
  publish();
}

function needTable() {
  if (!state.table) throw new Error("Link the tracker first.");
  return state.table;
}

channel.onmessage = async (event) => {
  const msg = event.data || {};
  if (msg.type === "get") publish();
  if (msg.type === "turn-bar-alive") barPage.aliveAt = Date.now();
  if (msg.type === "turn-bar-ready" && lastMoment && Date.now() < bannerUntil - 1500) channel.postMessage({ type: "kill", moment: lastMoment });
  if (msg.type === "turn-bar-settings") {
    await shareTurnBar().catch(() => {});
    await placeTurnBar();
  }
  if (!client) return;
  if (msg.type === "pair") {
    try {
      await client.pair(String(msg.code || ""));
      state.error = null;
      channel.postMessage({ type: "pair-result", id: msg.id, ok: true });
      await refresh();
    } catch (error) {
      channel.postMessage({ type: "pair-result", id: msg.id, ok: false, error: error.message });
    }
  }
  if (msg.type === "forget") {
    client.forget();
    state.table = null;
    state.error = null;
    await shareTurnBar().catch(() => {});
    publish();
  }
  if (msg.type === "hp") {
    await answer(msg, () => client.request("hp", { row: msg.row, amount: msg.amount, healing: Boolean(msg.healing) }));
    await refresh();
  }
  if (msg.type === "add") await answer(msg, async () => {
    const table = needTable();
    return addTokens(table, msg.rows || [], { places: await savedPlaces(table) });
  });
  if (msg.type === "hits") {
    await answer(msg, () => client.request("hits", { hits: msg.hits }).catch((error) => {
      // The extension updates by itself, so the tracker on the DM's computer can be older.
      throw error.message === "Unknown request." ? new Error("Update Roundtable on this computer to damage several at once.") : error;
    }));
    await refresh();
  }
  if (msg.type === "remove") await answer(msg, () => removeTokens(needTable().room_id, msg.rows || []));
  // The popover saved new art for a row: put it on that row's token now.
  if (msg.type === "art") await answer(msg, () => applyPickedArt(needTable(), msg.row));
  if (msg.type === "link") {
    await answer(msg, async () => {
      const table = needTable();
      const row = table.encounter.rows.find((r) => r.id === msg.row);
      if (!row) throw new Error("That row is no longer in the encounter.");
      if ((await linkedRows(table.room_id))[row.id]) throw new Error(`${row.name || "That row"} already has a token.`);
      await linkToken(msg.item, table.room_id, row);
      await OBR.popover.close("com.aurora-tracker/link-picker");
    });
  }
};

// R104: everyone at the table can right-click a linked token to read what its badges mean,
// without switching to their sheet.
function createRulesMenu() {
  OBR.contextMenu.create({
    id: "com.aurora-tracker/conditions",
    icons: [{
      icon: `${BASE}icon-rules.svg`,
      label: "Conditions",
      filter: { max: 1, every: [{ key: ["metadata", LINK], value: undefined, operator: "!=" }] },
    }],
    embed: { url: `${BASE}conditions.html?embed=1`, height: 160 },
    onClick(context, elementId) {
      OBR.popover.open({ id: "com.aurora-tracker/conditions", url: `${BASE}conditions.html`, width: 320, height: 300, anchorElementId: elementId });
    },
  });
}

function createMenus() {
  OBR.contextMenu.create({
    id: "com.aurora-tracker/link",
    icons: [{
      icon: `${BASE}icon-link.svg`,
      label: "Link to tracker row",
      filter: { roles: ["GM"], max: 1, every: [{ key: "layer", value: "CHARACTER" }, { key: ["metadata", LINK], value: undefined }] },
    }],
    onClick(context, elementId) {
      const item = context.items[0];
      OBR.popover.open({
        id: "com.aurora-tracker/link-picker",
        url: `${BASE}link.html?item=${encodeURIComponent(item.id)}`,
        width: 300,
        height: 360,
        anchorElementId: elementId,
      });
    },
  });
  // R98: Owlbear keeps extension entries in the token bar's ⋯ menu (right-clicking a token
  // opens it directly), so Damage or heal is an amount box right in that menu: type, then
  // Damage or Heal, with no pop-up in between.
  OBR.contextMenu.create({
    id: "com.aurora-tracker/hp",
    icons: [{
      icon: `${BASE}icon-hp.svg`,
      label: "Damage or heal",
      filter: { roles: ["GM"], max: 1, every: [
        { key: ["metadata", LINK], value: undefined, operator: "!=" },
        { key: ["metadata", LINK, "kind"], value: "companion", operator: "!=" },
      ] },
    }],
    embed: { url: `${BASE}hp.html?embed=1`, height: 76 },
    onClick(context, elementId) {
      const link = context.items[0].metadata[LINK];
      OBR.popover.open({
        id: "com.aurora-tracker/hp",
        url: `${BASE}hp.html?row=${encodeURIComponent(link.row)}`,
        width: 280,
        height: 170,
        anchorElementId: elementId,
      });
    },
  });
  // R267: a hidden enemy is the only thing with `revealed` false, so a box may hold others too.
  for (const [id, label, icon, revealed, filter] of [
    ["reveal", "Reveal to players", "icon-show.svg", true, { some: [{ key: ["metadata", LINK, "revealed"], value: false }] }],
    ["hide", "Hide from players", "icon-hide.svg", false, { every: [{ key: ["metadata", LINK, "kind"], value: "enemy" }, { key: ["metadata", LINK, "revealed"], value: true }] }],
  ]) OBR.contextMenu.create({
    id: `com.aurora-tracker/${id}`,
    icons: [{ icon: `${BASE}${icon}`, label, filter: { roles: ["GM"], ...filter } }],
    onClick: (context) => revealFromMenu(context.items, revealed),
  });
  // R165: the same for a box dragged around several tokens. "some" rather than "every", since a
  // box also picks up drawings and spell areas; the page keeps to the linked creatures.
  OBR.contextMenu.create({
    id: "com.aurora-tracker/group",
    icons: [{
      icon: `${BASE}icon-hp.svg`,
      label: "Damage them all",
      filter: { roles: ["GM"], min: 2, some: [{ key: ["metadata", LINK], value: undefined, operator: "!=" }] },
    }],
    embed: { url: `${BASE}group.html?embed=1`, height: 150 },
    onClick(context, elementId) {
      OBR.popover.open({ id: "com.aurora-tracker/group", url: `${BASE}group.html`, width: 300, height: 260, anchorElementId: elementId });
    },
  });
  OBR.contextMenu.create({
    id: "com.aurora-tracker/unlink",
    icons: [{
      icon: `${BASE}icon-link.svg`,
      label: "Unlink from tracker",
      filter: { roles: ["GM"], max: 1, every: [{ key: ["metadata", LINK], value: undefined, operator: "!=" }] },
    }],
    async onClick(context) {
      const link = context.items[0].metadata[LINK];
      await unlinkToken(context.items[0].id, link.room);
      await syncMap();
      publish();
    },
  });
}

OBR.onReady(async () => {
  state.role = await OBR.player.getRole();
  createRulesMenu();
  startHeartbeats().catch(() => {});
  startLights();
  followPlaces();
  keepTemplateArt(OBR, buildEffect, TEMPLATE);
  if (state.role === "GM") {
    client = new BridgeClient({
      onChange: () => refresh(),
      // R251: the dashboard keeps time while this tab is in the background.
      onTick: () => { if (Date.now() - refreshedAt >= POLL_MS) refresh(); },
    });
    createMenus();
    setInterval(refresh, POLL_MS);
    let byHand = null;
    OBR.scene.items.onChange((items) => {
      insideSoon();
      sightSoon();
      if (byHand || !state.table?.reveals || !anyShownByHand(items)) return;
      byHand = setTimeout(() => { byHand = null; syncMap().catch(() => {}); }, 150);
    });
    // Walls and lights are this screen's own items; Dynamic Fog moves them with the tokens.
    OBR.scene.local.onChange(() => sightSoon());
    OBR.scene.fog.onChange(() => sightSoon());
  } else {
    // Players' extensions draw the templates they cast, so they own them.
    listenForDraws();
  }
  publish();
  seenKill = (await OBR.room.getMetadata().catch(() => ({})))?.[KILL]?.id || null;
  OBR.room.onMetadataChange((metadata) => {
    showKill(metadata);
    placeTurnBar();
  });
  setInterval(placeTurnBar, 3000);
  placeTurnBar();
  let selection = "";
  OBR.player.onChange((player) => {
    if (player.role !== state.role) location.reload();
    const next = JSON.stringify(player.selection || []);
    if (state.role === "GM" && next !== selection) {
      selection = next;
      followMap(player.selection).catch(() => {});
    }
  });
});

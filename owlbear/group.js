// Damage several tokens at once (R165). The DM drags a box around them with Owlbear's own
// Select tool; this box in the selection's menu gives them all one amount. Clicking a name
// switches that creature to half (it saved, or resists) and then to none.
import OBR from "./obr-sdk-3.1.0.js";
import { boxedRows, nextShare, shareAmount, startShare } from "./box.js";
import { rowLabel } from "./labels.js";

const LINK = "com.aurora-tracker/link";
const $ = (id) => document.getElementById(id);
const channel = new BroadcastChannel("aurora-obr");
if (new URLSearchParams(location.search).has("embed")) document.documentElement.dataset.embed = "true";

let items = [];
let state = null;
let pending = null;
let doneTimer = null;
let following = 0;
// Only the creatures the DM changed; the rest follow the map, so one that drops leaves by itself.
const picked = new Map();

const rows = () => boxedRows(items, state?.table, LINK);
const shareOf = (row, all) => picked.get(row.id) || startShare(row, all);

function render() {
  const all = rows();
  const hit = all.filter((row) => shareOf(row, all) !== "none");
  const enemies = hit.every((row) => row.kind === "enemy");
  $("who").textContent = !hit.length ? "Nobody picked" : `${hit.length} ${enemies ? (hit.length === 1 ? "enemy" : "enemies") : hit.length === 1 ? "creature" : "creatures"}`;
  $("send").disabled = Boolean(pending) || !hit.length;
  if (!doneTimer) $("summary").textContent = !state?.table ? "Link the tracker from the Roundtable toolbar button first."
    : all.length ? "Click a name for half, then none" : "Select tokens that are linked to the tracker.";
  const names = [...$("creatures").querySelectorAll("button")];
  const focused = names.indexOf(document.activeElement);
  $("creatures").replaceChildren(...all.map((row) => {
    const share = shareOf(row, all);
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.share = share;
    button.disabled = Boolean(row.no_hp || pending);
    const label = rowLabel(row);
    const tag = document.createElement("small");
    tag.textContent = row.no_hp ? "keeps own HP" : share === "full" ? "" : share;
    button.append(label, tag);
    button.setAttribute("aria-label", `${label}: ${row.no_hp ? "keeps their own HP" : share + " damage"}`);
    button.onclick = () => {
      picked.set(row.id, nextShare(share));
      render();
    };
    const entry = document.createElement("li");
    entry.append(button);
    return entry;
  }));
  if (focused >= 0) $("creatures").querySelectorAll("button")[focused]?.focus();
}

$("group-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const amount = $("amount").valueAsNumber;
  const all = rows();
  const hits = all.map((row) => ({ row: row.id, amount: shareAmount(shareOf(row, all), amount) })).filter((hit) => hit.amount > 0);
  if (pending || !Number.isInteger(amount) || amount < 1 || !hits.length) {
    $("amount").focus();
    return;
  }
  pending = crypto.randomUUID();
  $("error").hidden = true;
  channel.postMessage({ type: "hits", id: pending, hits });
  render();
});

channel.onmessage = (event) => {
  const msg = event.data || {};
  if (msg.type === "state") {
    state = msg.state;
    render();
  }
  if (msg.type === "result" && msg.id === pending) {
    pending = null;
    if (msg.ok) {
      // The menu stays open, so say it worked and get ready for the next amount.
      picked.clear();
      $("amount").value = "";
      $("summary").textContent = "Done ✓";
      clearTimeout(doneTimer);
      doneTimer = setTimeout(() => { doneTimer = null; render(); }, 2500);
    } else {
      $("error").hidden = false;
      $("error").textContent = msg.error;
    }
    render();
    $("amount").focus();
  }
};

async function followSelection(selection) {
  const ids = selection || [];
  const turn = ++following;
  const next = ids.length ? await OBR.scene.items.getItems(ids) : [];
  // A slower answer for an older box must not replace a newer one.
  if (turn !== following) return;
  const key = (list) => list.map((item) => item.id).sort().join();
  if (key(next) !== key(items)) {
    picked.clear();
    $("error").hidden = true;
  }
  items = next;
  render();
}

OBR.onReady(async () => {
  try { document.documentElement.dataset.theme = (await OBR.theme.getTheme()).mode; } catch {}
  OBR.player.onChange((player) => { followSelection(player.selection).catch(() => {}); });
  await followSelection(await OBR.player.getSelection());
  channel.postMessage({ type: "get" });
});

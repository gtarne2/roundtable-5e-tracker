// Runs for everyone in the room, players and the projector too: when the DM switches place,
// each screen moves its own view to fit the new map.
import OBR from "../../obr-sdk-3.1.0.js";
import { PLACE } from "./places.js?v=4";

let shown = null;
async function follow(metadata) {
  const place = metadata?.[PLACE];
  if (!place?.bounds || place.at === shown) return;
  shown = place.at;
  await OBR.viewport.animateToBounds(place.bounds);
}
OBR.onReady(() => {
  const start = async () => {
    if (await OBR.scene.isReady()) await follow(await OBR.scene.getMetadata());
  };
  OBR.scene.onReadyChange((ready) => { if (ready) start().catch(() => {}); });
  OBR.scene.onMetadataChange((metadata) => { follow(metadata).catch(() => {}); });
  start().catch(() => {});
});

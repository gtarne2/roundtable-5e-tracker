import OBR, { buildShape } from "../obr-sdk-3.1.0.js";
import { FIRE, STRENGTH, diameter, marker } from "./fire.js";

const status = document.getElementById("status");
const run = (work) => async () => {
  try {
    if (!(await OBR.scene.isReady())) status.textContent = "Open a scene first.";
    else status.textContent = await work();
  } catch (error) {
    status.textContent = `Owlbear refused: ${error?.error?.message || error?.message || error}`;
  }
};

OBR.onReady(() => {
  document.getElementById("add").onclick = run(async () => {
    const dpi = await OBR.scene.grid.getDpi();
    const centre = await OBR.viewport.inverseTransformPoint({
      x: (await OBR.viewport.getWidth()) / 2,
      y: (await OBR.viewport.getHeight()) / 2,
    });
    const size = diameter(Number(document.getElementById("radius").value), dpi);
    await OBR.scene.items.addItems([marker(buildShape, centre, size, document.getElementById("strength").value)]);
    return "Fire added.";
  });
  // Changes the fires already on the map too, so the choices can be compared in place.
  document.getElementById("strength").onchange = run(async () => {
    const value = document.getElementById("strength").value;
    const items = await OBR.scene.items.getItems((item) => item.metadata?.[FIRE] === true);
    if (items.length) await OBR.scene.items.updateItems(items.map((item) => item.id), (drafts) => {
      for (const draft of drafts) draft.metadata[STRENGTH] = value;
    });
    return "Strength changed.";
  });
  document.getElementById("clear").onclick = run(async () => {
    const items = await OBR.scene.items.getItems((item) => item.metadata?.[FIRE] === true);
    if (items.length) await OBR.scene.items.deleteItems(items.map((item) => item.id));
    return "Fire removed.";
  });
});

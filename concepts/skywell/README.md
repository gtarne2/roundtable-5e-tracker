# The Skywell · cliffside study

In Roundtable, open **Settings → Combat scene → Skywell → Open scene** from the DM dashboard or a joined player's sheet. The bell advances a permitted turn, the round tablet opens the scroll with Turn order and History, a lantern opens its plaque, the paper slips on the maple are the current abilities, and a note at the fox's paws is a prompt waiting for you. The rest of this guide describes the standalone demo.

Open the downloaded Skywell-3.html in desktop Chrome or Edge with hardware acceleration on. Try a wide window and full screen. The page works offline. It uses a sample encounter that resets when you reload. It has no connection to a room or saved game. The sky, moon, clouds, mountain ranges and distant shrine are built in code. The cliff, flowing water, maple, lanterns, bell, birds and guardian are rendered in WebGL 2. The landscape requires WebGL 2. The fallback has a plain dark background.

## A turn by the pool

- Press M for sound. Hover over the speaker to change the volume.
- Look for turquoise fire above the current character and coral petals around the target. Hover for names and click hints. Hold Shift to identify the boats together.
- Target Pip, the leaf lantern in the middle distance. Click again to inspect. Escape closes the scroll. You can also inspect the active lantern directly.
- Press A for Ysolde’s abilities. Expand Fire Bolt, roll and resolve it, then close the scroll.
- Hover over the bronze bell to see who goes next. Ring it to pass the turn. The tablet beneath it opens turn order. Press Ctrl+Z or Cmd+Z to undo.
- Click the fox or the pool. Drag the scenery and scroll to reframe. R resets the camera. W toggles wallpaper mode. The lotus menu includes graphics, weather and volume settings. Reduced motion keeps the scene still.

## Development handoff

The standalone study is based on Roundtable commit 84f8126. The source includes the Three.js library and license, font license, sample SRD monster data and attribution. Run `node build.cjs` in this directory to recreate `dist/index.html`. No packages are required for the build.

The landscape, waterfall, shrine bell and plaque are in `cliff.js` and `valley.js`. See `shrine.js` for camera limits, `river.js` for boat positions and projected input areas, and `alpine.js` for the procedural mountains. The launcher uses the live controls in `src/scenes/wishing-pool.js`. The standalone controls in `pool.js` use sample combatants.

Run node check-motion.cjs for the offline motion and encounter checks. Pass 3 changes terrain, trees and atmospheric rendering. The main view and an angled camera were checked with software WebGL. Test hardware frame rate on your PC.

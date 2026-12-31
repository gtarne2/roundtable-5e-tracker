# The Wishing Pool · Maple Rain

Open **Wishing Pool.html** from the extracted ZIP in a current browser with hardware acceleration enabled. The page runs offline. It starts with eight sample combatants and resets on reload. Try a 1920 × 1080 window for the full composition.

## Explore the pool

- Let the guardian wake on its own. Watch for a little golden moth between the gate and its front paws. On the first pass the fox shifts its weight to one foreleg before reaching. On later visits it can follow the moth with its eyes, reach or drift back to sleep. Give it a minute or two to see the longer stretches of rest and watchfulness.
- Leave the pointer still and watch the maple leaf tumble past the fox about 14 seconds in. Follow its landing on the water at about 19 seconds. Look above the gate for a shooting star around 29 seconds. Later appearances are spaced farther apart and vary in timing.
- Leave the fox undisturbed to see it wash its cheek twice around 21–24 seconds and stretch its forelegs around 42 seconds. Tapping can interrupt these gestures.
- Watch for five cranes crossing the moon above the gate around 35–38 seconds into the default view. On a quiet stretch, a gust can lift the guardian’s muzzle for a sniff. Its whiskers move with the breath and sometimes twitch in sleep.
- Around 48 seconds into a quiet visit, watch the kitsune draw its forepaw inward and rest its cheek. The collar bell swings as it lowers its head, with the tassels following a beat later.
- **Drag** the scenery to turn the camera or raise it above the pool. **Scroll** to move closer. To see the coat in profile, press **W**, scroll in and watch the fox follow the moth. Dragging or zooming stops the slow camera drift. Press **R** or double-click the scenery to reset the view and resume drifting.
- **Tap the fox** to get its attention. Move your pointer to guide its gaze briefly. The waking fox may also notice a passing koi or a newly active boat. Tap the water near a lily pad or a passing koi. The pads pitch, maple leaves lift and drift outward, and the koi dart under the reflections. A splash near the island may draw a brief look from the kitsune, even while it’s resting.
- Hover over or tap the speaker for the volume slider. **M** mutes or restores the sound. The master starts at 70%. Moving its slider above zero enables audio. The lotus menu’s **Sound mix** has separate levels for river, wind and rain, music and effects.
- Use the lotus in the top right for display options. Press **W** or choose **Wallpaper** to hide the interface. **W**, **Escape** or a tap anywhere in the moonlit scene brings it back.
- In the lotus menu, **Graphics & weather** controls both moonlit windows. **Clear** is the default. **Passing** brings occasional showers, with the first starting around 16 seconds. **Rain** keeps the drizzle going. Watch for rings appearing where drops hit the pool. **Auto** adjusts detail under load. **High** keeps full effects. **Eco** uses fewer pixels and updates shadows every other frame. Choose 30 or 60 fps, or **Display** to follow the monitor. Start with Eco and 30 fps for two windows on a laptop. Hidden windows suspend rendering. The browser remembers graphics, weather and mix levels when local storage is available. Sound starts muted. No encounter or history is saved.
- The moonlit scene uses WebGL 2. If that is unavailable the earlier daylight illustration loads with the same encounter controls. System reduced motion holds the pose and stops ambient animation.

## Run a turn

- Look for the turquoise star and spirit flame on the acting lantern. A coral crosshair and red lotus petals mark the target. The same symbols appear beside Acting and Target below. The daylight fallback uses a diamond and arrows. **End turn** shows who goes next. A change of round sends a breeze across the moonlit shrine.
- Click a lantern or its name to target it. Click it again to inspect. The actor opens directly. Hover or focus a lantern to see its current action. To inspect someone while keeping your target, use **Turn order**. The labels follow the boats as you move the camera. Opening a sheet leaves the boats in place.
- Press **A** for the acting character's abilities. Each inspection starts with abilities collapsed. Expand an entry to see details and available actions. Try Fire Bolt and confirm the result. Use the spell slot dots to adjust remaining uses.
- Use **Checks & saves** for rolls and to start or end concentration. A turquoise strand circles a concentrating character’s lantern in the DM view. Damage to a concentrating character prompts a reminder of the SRD 5.1 saving throw DC. Resolve the save yourself. At zero HP the lantern dims and the DM decides what happens next.
- In the moonlit view, healing sends petals upward, damage scatters sparks and applying a critical hit catches the guardian’s attention. Open **Status** and select the HP line to apply damage or healing. Use **End turn** to advance and **Ctrl+Z** or **Cmd+Z** to undo a recorded change.
- Press **S** for **Status** on the inspected character or current actor. Click the HP line and **Set temp HP** to replace the temporary pool. Damage consumes those points first. Choose conditions and an exhaustion level. These are DM notes. Apply any rules consequences yourself.
- At zero HP, select the number of successes and failures to record death saves. Select the same mark again to remove one. Recovering HP clears both tracks.
- Press **H** or use **History** in **Turn order** to review up to 40 undoable changes, newest first. **Undo latest** restores the preceding encounter state.
- Press **I** or click the round flower to open **Turn order**. Use a crosshair to set a target. Select a name to inspect that character. Use **Status → Make current turn** to correct the acting character. The top-left arrow or **Escape** returns to the same position in the list. Try **Load 24 entries** to test the procession, or **+ Add** to choose a creature or make a player.
- On the DM screen a lantern falls to a pulsing ember at zero HP. Healing from zero sends a ripple across the water. Ending concentration unravels the turquoise thread. The DM still decides when concentration ends.
- Choose **Celebrate victory** in the lotus menu to send golden spirits up from the moonlit pool on both screens. This changes no combat data and is hidden with reduced motion.
- Choose **Public table** from the lotus menu to open a second window for the table. Share only that window. It shows names, turn order, actor, target and who’s next. It can show a spell passing between lanterns. Sheets, HP, concentration, hit feedback and roll results stay on the controller.

## Try a large encounter

Press **I**, choose **Load 24 entries**, and close the scroll. The foreground holds up to eight named lanterns. Smaller lights curve past the lilies toward the gate. Each represents another combatant in the order. On a wide desktop display, hover over a smaller light for its name and click it to bring it forward. The side arrows and Left or Right keys browse one position at a time, wrapping in both directions. Browsing preserves the actor and target. When the order is longer than the visible row, ending a turn brings the new actor to the second berth. The previous actor stays beside them.

With more than eight combatants, **Turn order** includes **Find in order**. Try “goblin” to find Goblin 1, Skulker and Goblin 2. You can also search by role, name or condition. **Enter** opens the first result. Use the Back arrow to return to your search. In the search field, **Escape** clears the filter, then closes the list on the next press.

The moonlit scene draws up to 24 smaller lights beyond the foreground and reserves room for the actor, target and preceding combatant. At high counts or from oblique angles some may be behind scenery. The full list remains available. The daylight fallback uses the same moving order with foreground lanterns only.

## Rebuild

Run `node concepts/wishing-pool/build.cjs` from the repository root or the extracted `source` directory. The result is `target/wishing-pool/index.html`. The build uses Node.js with no package installation. It embeds the art, fonts, scripts, Three.js r160, SRD 5.1 creature data and credits in the page. The vendored Three.js 0.160.1 browser build and its MIT license are under `vendor/`.

Run `node concepts/wishing-pool/check-motion.cjs` to test gesture timing, taps during a reach, varied rest intervals and the reduced-motion pose. The test simulates several frame rates, samples the tail meshes for folds and crossings, and checks lantern lift, drift, tilt and settling for ripples arriving from five directions. It tests attention at different frame rates, the fox’s response to wind and splashes, crane wing motion, an hour of weather and a drifting leaf passing a hull. It also checks frame limits, ultrawide pixel budgets, private and public scene events and the order of foreground and distant lanterns for encounters up to 318 entries.

## How the scene works

`shrine.js` runs the camera and input for each view. `stage.js` defines the materials, shadows and lens. The renderer can lower its internal resolution and turn off multisampling if frames take too long.

`sculpt.js` shapes the face, markings, eyelids and ears. `groom.js` grows a continuous coat from the bridge of the nose over the crown and cheeks. Fine brush strokes follow the same curves as the locks of fur. The red markings pass across the layers, and a breeze stirs the longest cheek hairs. The ears share the coat texture and carry their own fringe when they flick back.

`body.js` shapes the ribcage, waist and folded legs. The ribs expand with each breath and the hip rolls over a planted hind paw. The hind legs and forepaws use the same surface meshing code in `sculpt.js`. Each forepaw bends at the wrist as the foreleg follows the shoulder. Short tapered locks share that bend with the skin.

`ruff.js` combs the chest fur in four layers. Each lock is attached to the throat or shoulder, with a spring controlling how its tip follows changes in direction. `behavior.js` coordinates the gaze, ear flicks, breathing, weight transfer and reach. `kitsune.js` applies the movement to the body, bell and seven tails. The moth and paw share a clock so a tap during a swipe can leave the flight uninterrupted.

The movement studies included [A Chance to Relax](https://commons.wikimedia.org/wiki/File:A_Chance_to_Relax.webm), [Sleepy Fox](https://commons.wikimedia.org/wiki/File:Mountain_Moment-_Sleepy_Fox.webm), [a fox scratching](https://commons.wikimedia.org/wiki/File:Red_fox_%28Vulpes_vulpes%29_scratching.webm) and [a fox searching for a mouse](https://commons.wikimedia.org/wiki/File:Red_fox_%28Vulpes_vulpes%29_looking_for_a_mouse.webm). The scene generates its poses locally.

`weather.js` times passing clouds, gusts, meteors and showers. Rain streaks and impact rings share a location and clock. `atmosphere.js` mixes the wind and rain into the controller’s soundscape. The fox follows a falling maple leaf in 3D, then the pool takes the same position for a ripple. Separate leaves drift around the moving hulls.

`valley.js` builds the shrine, curved ridgelines, waterfall and cedar groves. The cedars share one mesh. Five cranes in `wildlife.js` bank and glide across the valley, each with a separate wing rhythm. `garden.js` creates the folded maple leaves, lotus flowers, moss, ferns and exposed roots. `offerings.js` keeps actor and target markers anchored to their lanterns and handles the round breeze and private reactions.

`river.js` places ribbed paper lanterns in the pool and projects their positions into each camera view to place the labels and accessible buttons. For longer orders the boats carry their wave response between berths. A second camera captures their reflections. The river surface rises at the rims and breaks up the reflected light in each boat’s wake. Each paper shade flickers independently. The four shade and cap styles follow the selected crest. They share the same wooden hull and need no session-specific art.

`channel.js` draws the waiting lights with shared geometry, using the same waves as the larger boats. `shoal.js` animates three koi in a separate underwater pass. The river shader bends that image through the surface independently of the reflection.

For the lantern movement I used [footage of a buoy in the incoming tide in northern Finistère](https://commons.wikimedia.org/wiki/File:Mar%C3%A9e_montante_-_nord_Finist%C3%A8re_-_009.ogv) and the [surface motion of wind waves](https://en.wikipedia.org/wiki/Wind_wave) as references. Each lantern samples the water at its centre and four points around its base. The mean height lifts the boat, opposing edges set the tilt and the crest carries the boat a small distance before it settles.

The controller and public table each render their own scene. The public window only receives the projected encounter fields. Keep the controller private. The second window is intended for displaying to people at the table on the same device.

This browser study has no connection to saved campaigns or live sessions in the Windows tracker.

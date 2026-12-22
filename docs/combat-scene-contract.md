# Roundtable combat scenes

Roundtable can show the same encounter through Classic, Wishing Pool or another built-in scene. The scene supplies the environment, controls and effects. The launcher dashboard owns DM commands, and the joined character sheet owns player actions and replies. Both use the existing encounter rules and room revision checks.

## Add a renderer

1. Add the scene's ID, display name and self-contained HTML to [the resource builder](../tools/build-combat-scenes.cjs). Keep the ID stable because it identifies the local presentation preferences. Include `sceneClientScripts()` before the renderer's own JavaScript. Bundle its rendering library, fonts and art for offline use. Scene frames can use separate library versions.
2. Call `connectCombatScene` from [the controller](../src/scenes/controller.js). Build interaction controls after the first `onView`. Render arbitrary roster sizes with stable row IDs, visible role markers and a searchable way to access off-screen combatants. Pair 3D hit regions with accessible controls for keyboard and touch.
3. Route controls through the operations below. A bell can request the next turn, a parchment can open Actions, and a journal can open History. Roundtable supplies the real panels and confirmations.
4. Suspend rendering and audio in `onPause` and release resources on `pagehide`. The parent provides the Classic exit, including when a renderer fails to load. Presentation settings can be stored through the controller even in the script-only frame.

## Snapshot

`onView(view, {previous, fresh})` receives a new snapshot when the projected data changes. Treat the snapshot as read-only. A renderer can keep its own visual data keyed by opaque row ID. Avoid keying by array position or character name. `fresh` is true on initial load or encounter change. Initialize effects from the current state on a fresh load.

| Field | Meaning |
| --- | --- |
| `role`, `encounter`, `revision` | Parent-assigned role, encounter identity and room revision |
| `phase`, `round`, `acting`, `next` | Encounter phase, round number and IDs for the current and next turn when active |
| `busy`, `canEnd`, `attention` | Room command in progress, permission for a player to end the current turn, and whether the role has table updates |
| `rows` | Initiative order with `id`, `name`, `score` and `kind`. Fields such as `masked`, `skipped`, `revealed`, `hp`, `max`, `temp`, `ac`, `conditions`, `concentration`, `resources` and `actions` are optional and depend on the role. |
| `letters`, `abilities`, `news` | Letter scenes only (R125). `letters` lists the prompt cards and hidden forms shown to this viewer: `id`, `kind`, `title`, `sig` and `items` (`text`, `press`, `pick`, `tick`, `num`, `write`, `fold`, each with a key `k`). `abilities` lists a player's sheet actions (`id`, `name`, `kind`, `hint`, `cost`, `ok`). DM enemy rows add `rules` (`id`, `name`, `cost`, `ready`, `uses`). `news` is the latest status line. `checks` (player, R126) holds the sheet's `abilities` (`name`, `check`, `save`), `skills` (`name`, `bonus`) and `passive` Perception. Rows may carry `deathSaves` (`successes`, `failures`, `stable`, `dead`): the DM's from shared vitals, a player's for their own row only. A player's view shows consecutive hidden rows as one masked row. Letter scenes also get `tale` (R127) once the fight is over: the fight recap cut to `rounds`, `defeated` (`name`, `n`), `people` (`name`, `dealt`, `taken`, `healed`, `temp`, `regained`, `best`, `downs`, `spells`) and a `key` that changes with the log. Letter scenes also get `history` (R130): up to 60 recent log entries, oldest first, as `round` (integer or null) and `label`; the DM's from the room log, a player's from their own activity. |
| `canRest`, `rested`, `riders` | R127. `canRest` says a `rest` request can go out (DM: players at the table; player: joined). A player's `rested` (`kind`, `n`, `at`) changes when their sheet finishes a rest. A companion row with its own initiative carries `owner`, its owner's row ID; `riders` lists companions that act on their owner's turn (no row of their own) as row-shaped entries with `owner`, the player's own with their companion card's HP. |

The DM sees the private roster and currently shared player vitals. Players receive their own HP and tracked resources and those of their companions, with the permitted names and scores for the rest of the order. A masked turn can be displayed with its generic label. Skip its inspection and targeting controls. Render missing HP as unknown, including in potion fill, status badges, damage reactions and wallpaper. The host and adapters keep private forms, room credentials, unpublished enemy information and other players' sheets outside the frame.

`sceneRowAction(view, row, target)` returns `"target"`, `"inspect"`, `"clear"` or `null` for the primary combatant control. `sceneCanInspect(view, row)` also supports a separate roster entry that opens an inspection without changing the target. `sceneCanEndTurn(view)` gives the renderer the button's availability. [The contract](../src/scenes/contract.js) defines the checks used by the frame and host.

## Operations

`scene.request(action, id?, amount?)` returns true when dispatched and false when unavailable. Read `scene.pending` for in-flight state. `onReply(error, submitted)` handles confirmation or rejection. Keep pending edits available on error. A request is valid only for the snapshot serial that was on screen. The host checks the latest view and the existing adapters validate the request against the actual encounter and sheet.

| Operation | DM | Player |
| --- | --- | --- |
| `next` with acting row ID | Advance the current turn | End your turn or your eligible companion's turn |
| `start`, when no fight is running and the order has rows | Start the fight, or say whose initiative is missing | Not available |
| `actions` | Open the configured monster's action panel using its row ID | Open the owner's searchable attacks, spells, tracked features, slots, health, checks and saves. Omit the row ID. |
| `responses` | Review area spells, zones, concentration and reactions | Open your prompts, saves, concentration, reaction and offer forms |
| `history` | View recent combat log | View your recent activity |
| `damage` or `heal` with row ID and amount | Adjust enemy HP using a positive whole number after defenses | Adjust the owner's own HP (own row ID only, R128) through the sheet's HP box, or use the health controls in Actions |
| `reveal` with enemy row ID | Toggle visibility | Unavailable |
| `card` with row ID | Open the combatant's card in Classic | Unavailable |
| `sheet` | Unavailable | Open your Combat sheet |
| `classic` | Return to dashboard | Return to Combat sheet |
| `use` with detail `{ability}` | Open Preview action for that rule of the enemy row ID | Press the sheet control for that ability, with the viewer's target |
| `answer` with detail `{letter, sig, key, value}` | Set or press one control of a letter | Same |
| `rest` with detail `{kind}` (`long` or `short`), outside a fight and when the view says `canRest` | Call the party's rest, as Classic's Long rest / Short rest (R90) | Take the rest the DM called, or open the sheet's own rest; its form comes up as a letter |

Use `scene.setTarget(id)` to suggest a permitted recipient or pass `null` to clear it. Target selection is local to the viewer and persists across scene choices in the same encounter. Existing preview and spell forms still review eligible recipients. Inspecting, targeting and choosing actions can be independent. A scene cannot cast a spell, spend a reaction, submit a reply or rest through the port by itself. A scene registered with `letters: true` (R125) can do what a tap on the sheet would do: `use` presses the ability's own sheet or dashboard control, and `answer` sets or presses one control the host read into a letter, only if the letter's `sig` still matches. The owning code validates and writes as usual. A dialog that code opens while the scene is up is kept open but hidden (`dialog.scene-ghost`), so the scene stays on top and shows it as a letter; pausing the scene returns it to sight. `request(action, id, amount, detail)` carries the detail; `answer` is allowed while the room is busy, and `use` and `answer` skip the snapshot serial check because the host re-reads them. A prompt source marked `open` (R130, the player's hit riders) becomes a letter only while one of its buttons is still enabled. The host's `plain` selector (R126) names parts of a form that a letter leaves out, such as settings and rules text; the form keeps their defaults. The DM's `damage` and `heal` also accept Player rows: the amount goes to the player's sheet as from the DM's card in Classic. A player's `damage` and `heal` accept only their own row (R128) and press the sheet's HP box, so concentration checks, death saves and the room log follow as usual.

`onConnect(preferences)` receives saved presentation values. `scene.savePreferences(values)` stores a small JSON object per role and scene. `scene.setWallpaper(enabled)` tells the host how to present the Classic exit. The renderer controls what its wallpaper view displays.

## Effects and parity

`onCue(cue)` runs after the new snapshot is displayed. It reports a new round, a change of actor, or a visible enemy's damage, healing, defeat or recovery across adjacent fight revisions. It skips paused updates, initial loads and gaps in the revision stream. Continue to draw the latest snapshot even when there is no cue. Keep sound and visual feedback separate from command execution. A renderer can apply a cue to its own object using the supplied opaque IDs.

Potion Archway (R124) covers the operations above in both roles, including Classic for setup and full cards. `concepts/potion-archway/artifact.html` is the exported artifact, unchanged. `concepts/potion-archway/integrate.cjs` swaps its CDN imports for the bundled `vendor/three-r187-archway.js` (Three.js 0.187 and the add-ons it uses, rebuilt from `vendor/three-entry.js` with esbuild), inlines the fonts, removes the sample fight, role selector and demo buttons, and splices in `src/scenes/potion-archway.js`. Each edit must match exactly once, so a re-export that moves code fails the build instead of shipping a half-patched scene. The bridge keeps bottles keyed by row ID, names from the projection, and Acting and Target as separate marks in the room itself. Turn order, History and the DM's inspector live in the artifact's 3D grimoire instead of HTML panels, so the desktop room has no menus; only portrait screens fall back to a drawer. The exported letter, rest and recap interactions stay in the code without triggers. They need their own bridge to existing flows before they can present real prompts and events.

Run the [scene tests](../tests/combat-scenes.cjs) against DM and player views. The tests register a second renderer only in the fixture, switch between renderers inside a live projected encounter, and verify shared controls and privacy. Before shipping another scene, repeat on Windows with two joined clients using different scenes. Exercise a monster attack and a player's reply, a turn advance, a 28-entry roster, hidden enemy reveal, scene switching mid-fight, a reconnect, and operation with Internet access disabled.

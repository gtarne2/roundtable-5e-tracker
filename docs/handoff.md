# Current development handoff

**2026-12-19 · Cloud Linux · Combat scenes phases 2 and 3 (Potion Archway), playtest fixes, tale, rests, temp HP and companions · own HP from the grimoire (R128) · dev ed7398b merged in**

**Current result** — Settings → Combat scene now offers Potion Archway beside Classic and Wishing Pool for the DM and joined players (R124). `concepts/potion-archway/artifact.html` is the exported artifact (v31) unchanged. `concepts/potion-archway/integrate.cjs` turns it into the scene frame at build time: bundled Three.js 0.187 and add-ons (`vendor/three-r187-archway.js`, rebuilt from `vendor/three-entry.js` with esbuild 0.24 `--bundle --format=iife --global-name=PA3 --minify`), inlined fonts, no sample fight, role selector, demo buttons, storage or Claude runtime. `src/scenes/potion-archway.js` connects it to `connectCombatScene`: bottles keyed by row ID, Acting (moonbeam, moth) and Target (amber ring, amber tag line), "Next" on the next tag, bell → `next`, parchment → `actions`, and the 3D grimoire for Turn order, History and a page per combatant (DM: HP dial with Strike/Mend, reveal; everyone: Set target, Actions, Classic card). Grant dislikes HTML menus over the room, so the desktop scene has none; portrait screens get one Journal button and a drawer. Potion fill follows HP only where the projection includes it. Grant dropped the paged shelf, roster search and the 28-combatant case.

**Phase 3 (R125)** — Grant asked for zero traditional buttons in the main loop. The parchment now picks up (as in the artifact) and lists the viewer's abilities in ink: player sheet rows, or the DM's acting/chosen monster rules with Preview action's readiness. A tap sends `use`; the host presses the real control (`roundtableScenes.invoke` for players, the rule picker and Preview action for the DM). Prompt cards and any dialog opened under the scene become letters: `src/scenes/letters.js` reads them into items and `answer` sets or presses the exact control after a `sig` check. Dialogs are ghosted (non-modal, out of sight) by a `showModal` wrapper while a `letters` scene is open. Only the registry entry with `letters:true` gets letters, abilities, `news` and DM `rules`; Wishing Pool's projection is unchanged. Not yet in ink: grimoire History (still the HTML folio), strike riders after an attack (smite and similar follow-ups on the sheet). A player's own HP change is now on their grimoire page (R128).

**Playtest fixes (R126)** — From Grant's first test (DM with Adult Spirit Dragon, player Eggwig). Letters: `plain` selectors (host `connect`) leave settings out of the monster action and cast letters; long letters scroll by whole parts with "earlier"/"more" bands that own their taps (content under a band is never tappable); ink boxes wobble from a seed so redraws keep them. Grimoire: HP label placed after the measured number; "Hit points of <name>" with Damage/Heal, also on Player rows (dashboard `dispatch` sends `row_hp`, the same write as the player card); tighter Turn order. DM bell refuses on a Player's turn. Player projection merges consecutive masked rows into one DM turn; the archway hides that tag's bottle. 0 HP bottles no longer tip over; tags read Unconscious/Stable/Dead; death saves travel as `deathSaves` (DM from shared vitals, player for their own row) and the sheet's death-save box is a letter. Player parchment: unprepared spells dropped, abilities page on the front, back = ability check/save table and skills (`checks` from the sheet); a tap inks "roll a d20 + n". The quill now passes through the inkwell's neck (integrate edit).

**Tale, rests, temp HP and companions (R127)** — Host `connect` takes `recap` (the dashboard's and sheet's `fightRecap`); letter scenes get `view.tale` outside a fight, and `letters.js` no longer opens `#recap-popup` while such a scene is up (Classic's Show recap still does). The adapter (`rtTale`) rolls the parchment to the tale when the phase leaves "fight", quietly if the scene opens after the fight, and back when a new fight starts. Rests: integrate turns the candle/teacup hold into `rtRestAsk` → `rest` request {kind}; DM dispatch clicks `[data-party-rest]`, player dispatch clicks the called rest card's "Take … rest" or `#rest-picker [data-rest]`. The time-lapse plays on the DM's successful reply, or on the player's `rested` (from `sheet-rest-taken`, within 20 s). `wakeRested`/`shortRested` are visual only now. Temp HP: liquid uniforms `tw`/`tA` draw a gold layer above the HP seam; with temp HP the bottle holds HP + temp (scale max(max, hp+temp)). Companions: Rust adds `member_id` to companion rows; projections add `owner` to companion rows and a `riders` list for companions without initiative. The adapter's sill (`rtView.shelf`) puts riders after their owner; `rtLayout`/`rtSlot` replace the artifact's `slotX`/`slotZ` so a vial takes half a place right of its owner (scale .55, own tag hidden, owner's tag names it when acting/next/targeted).

**Verification** — `node tools/build-combat-scenes.cjs`, `node tests/combat-scenes.cjs` and `--player` passed (Wishing Pool and the probe renderer unchanged). New `node tests/combat-scenes.cjs --archway` and `--player --archway` run Potion Archway in software WebGL with every outside request blocked: offline load, no visible HTML panel, live roster, target, shared Actions, DM HP and reveal from the grimoire, History, one bell advance, a switch to Wishing Pool and back keeping round, actor and target, and player privacy (own and companion fill only, no HP or DM tools on another player's page, masked DM turn not targetable, End turn). Each run takes several minutes in software rendering.

**Before release** — See the PR for the list. Short version: the Windows two-client rehearsal from the contract (now also real prompts as letters and long forms such as Multiattack with several strikes), real-GPU performance on Grant's PC, a credits view for the bundled notices, and touch tuning on phones. Still outside the scene's ink: grimoire History (HTML folio) and strike riders after an attack. Grant (2026-12-19): testing up to about 8 enemies is enough.

**Outputs** — The launcher resource is `target/tmp/combat-scenes.html`; the standalone frame is `target/tmp/potion-archway.html`. Screenshots from the rehearsals are under `target/tmp/scenes-work`. Cargo and cmd.exe were unavailable in Cloud Linux. No Windows binaries were rebuilt.

**Skywell 3 (standalone, ed7398b)** — The [Skywell 3 study](../concepts/skywell/README.md) is checked in as an offline concept in `concepts/skywell/` (Grant's patch). It runs its own sample encounter and is not in the scene registry. `node concepts/skywell/build.cjs` builds `concepts/skywell/dist/index.html`; `node concepts/skywell/check-motion.cjs` checks motion. Integrating it would mean porting it onto the shared controller like Wishing Pool and Potion Archway.

## Windows release baseline

A player can see the next attack where they clicked and hand the turn back once the sheet and the room agree.

**2026-12-14 · Windows · player turn and saved-fight update based on `dev` at `7e47f1b`.** The `table-flow` worktree's `target\release\Roundtable 5e Tracker.exe` and both helpers were rebuilt. Verify the commit on any package from GitHub before rehearsing.

**Windows playtest** — [watch one player take two turns on a second computer](next-implementations.md). Record the first hesitation, any wrong result and how long both screens take to agree. There is no human timing baseline.

## Product baseline

Grant hosts for three Chrome players on Windows. Use a separate player-facing Owlbear tab for the projector. The private DM window experiment was reverted. The player owns their sheet, the DM owns the shared order, and the table decides ambiguous calls.

The public name is Roundtable: 5e Tracker. Keep the Aurora data paths, storage keys, helper names and format identifiers for compatibility. Ship the [MIT license](../LICENSE), SRD and third-party notices. Bundle only SRD rules text. An earlier unsigned build triggered a Defender report. Its cause remains unverified. Keep private builds off public scanners.

See the [requirements](requirements.md), [component map](architecture.md#shipped-component-map), [Windows builds](development.md#windows-builds-from-github) and [multiplayer history](local-multiplayer-plan.md#handoff-record). The previous implementation assignments through R121 are complete. Earlier verification notes remain in [the prior handoff](https://github.com/gtarne2/roundtable-5e-tracker/blob/7e47f1ba13842487fdaf1764d2ee65cf4d5784ed/docs/handoff.md) or `git show 7e47f1b:docs/handoff.md`.

## Local changes

- **Player turn** · `src/combat/`, R57, R118–119. One turn heading, End Turn beside the actions, no empty Quick Actions section. The existing attack count drives **Attack again** across eligible options. Hit effects follow the pressed button. If the order lags the clock, wait for both to identify the same turn. The server still checks the revision.
- **Room** · `src/party.rs` and `src/party/`. Latest replies follow activity, including expiry and restart. Old reply chronology cannot be reconstructed. A named save records whether to resume the roster or reuse enemies. An old round-one save without a player or current turn is ambiguous and still loads as reusable enemies. Use matching dashboard and helper versions.
- **DM** · `launcher/dm-*`. One list shows who acts on restore, when players stay, and whether XP is known. Replacing a name requires confirmation. Prepared groups get new IDs with linked timers, lairs and map positions.
- **Verification** · `tests/` and `.github/workflows/windows-build.yml`. Windows now rehearses two attacks and a fresh-profile restore with a delayed order. `tools/build-icons.cjs` accepts Windows line endings.

## Windows verification

Used synthetic saves, separate Chrome profiles, local host and guest helpers, temporary Rust 1.100.1 GNU with `RUSTFLAGS=-C link-self-contained=yes`, and the [development environment variables](development.md#windows-setup). Set `AURORA_TEST_IMPORTER` to the release `combat-sheet.exe` for the solo browser suite.

| Commands | Result |
| --- | --- |
| `cargo test --locked` | 124 passed. Two real-file bestiary tests ignored. Includes old room data, active roster identity, reusable enemies and reply order. |
| `cargo build --release --locked --bins` then `.\launcher\build.cmd` | Passed in the default release directory. |
| `node tests/browser-review.cjs` | Passed, including keyboard, hit effects, filtering, HP Undo across pages, refresh and a second writer. |
| `node tests/party-launcher.cjs` with each of `--saved-fights`, `--initiative`, `--offers`, `--actions`, `--monster-damage`, `--strike-windows` | All passed with and without `--fallback-writer`. The last two also passed with `--assist` in both modes. |
| Same launcher command with each of `--review-refresh`, `--lifecycle`, `--dashboard`, `--encounters`, `--monsters`, `--srd51`, `--srd521`, `--monster-actions`, `--monster-assist` | Passed, including offline play, reconnect and privacy checks. |
| `node tests/owlbear-tokens.cjs`, `node tests/owlbear-turn-bar.cjs`, `node tests/owlbear-moments.cjs`, `node tests/damage-defenses.cjs`, `node tests/stat-buffs.cjs` | Passed. Owlbear tests use simulated rooms. |
| `python tools/build-third-party-notices.py --check`, `node tools/build-rules-db.cjs --check`, `node tools/build-light-palette.cjs --check`, `node tools/build-icons.cjs --check`, `git diff --check` | Passed. |
| `cargo clippy --locked --all-targets --message-format=short` | Completed with 13 existing warnings. ESLint 9.39.1 passed ten correctness rules on all 87 project scripts, excluding the vendored Owlbear SDK. |
| `rustfmt --check --edition 2024 --config skip_children=true src/party.rs src/party/initiative.rs src/party/model.rs tests/party_room.rs tests/table_tools.rs src/combat/html.rs` | Two existing portrait-formatting differences in `src/party.rs`. The other five files passed. |

All 99 relative links in the seven edited Markdown files resolved. The four Windows workflow browser commands passed locally in sequence. Closed all test helpers and profiles. Removed the temporary toolchain, test copies, debug output and review scratch folders. Kept the release build.

A separate local rehearsal switched attacks across ten consecutive rounds at ten window sizes. The next click moved 31 px at 1366 × 657 before the change and 0 px after. Small screens still scroll. Real Wi-Fi, Mac, live Owlbear and Chromecast, the native bestiary picker, personal imports and hosted CI remain unverified.

## Grant's backlog and preferences

Keep common choices visible and assists optional. Keep range rings and music out. Possible later work includes attunement counts and a session note linked to the Journal. Wait for a request before expanding this scope.

## Handoff procedure

Replace the current result and next action when work changes. Record the base, local dependencies, affected paths, exact checks and failures, release status and any leftover processes or files. Keep durable behavior in requirements and design rationale in architecture. Link history from Git.

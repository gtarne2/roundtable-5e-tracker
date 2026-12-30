# Development workflow

## Start a session

Open the repository root. Codex discovers `AGENTS.md`. Claude Code uses the same file through the one-line `CLAUDE.md` import. Keep shared instructions in `AGENTS.md` and use its links to select context for the task. Claude Code's `/memory` lists the loaded instruction files. [Codex instructions](https://learn.chatgpt.com/docs/agent-configuration/agents-md) · [Claude Code imports](https://code.claude.com/docs/en/memory#share-one-file-with-other-coding-tools)

For a continuation, read the [current handoff](handoff.md) and compare its checkout and validation state with yours. For a new task, specify the expected behavior and entry point. The [component map](architecture.md#shipped-component-map) gives the owning paths and links to their design decisions.

For a multiplayer UI task, start with the [UI handoff](multiplayer-ui.md). It maps both browser surfaces and the native picker to their files, tests and state boundaries.

## Windows setup

Use Git, Node.js LTS, stable Rust via rustup, and a C toolchain for bundled SQLite. For the MSVC Rust target, install Microsoft C++ Build Tools with **Desktop development with C++**. The launcher build uses the Windows .NET Framework C# compiler. Playwright and Chrome or Chromium are browser-test dependencies.

If Playwright is unavailable to Node, install it into an ignored directory. Set `AURORA_TEST_CHROME` to an installed browser executable, or install Playwright Chromium.

```powershell
npm install --prefix target\browser-tools playwright
$env:NODE_PATH = (Resolve-Path target\browser-tools\node_modules).Path
$env:AURORA_TEST_CHROME = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
```

## Build and run

From the repository root, build only what the change needs. The first block builds and rehearses the solo browser sheet. The second assembles a Windows package in a separate output directory.

```powershell
cargo build --locked --bin combat-sheet
node tests/browser-review.cjs
```

```powershell
cargo build --release --locked --bins
.\launcher\build.cmd target\tracker-windows
```

The launcher build and packaged rehearsals read the two release binaries from `target/release`. While an existing helper is running, set `CARGO_TARGET_DIR` to `target\alt-build` for both Cargo and packaging, and package into `target\tracker-windows-alt`. Reuse those folders rather than creating new ones, as described in [AGENTS.md](../AGENTS.md#windows-outputs). Rebuild `combat-sheet` after changing embedded sheet assets. Rebuild the release helpers or launcher package after changing their respective Rust code, native code, DM assets, or bundled data. Use Cargo's `--offline` when dependencies are already cached.

With the default Cargo target directory, run `.\launcher\build.cmd` without an output argument to update the repository shortcut's launcher in `target/release`. An open DM dashboard keeps its original helper. If Add to encounter rejects an unknown `license` or `schema_version` field, use **Exit refresh service** in the older launcher's tray menu, then choose **Resume DM room** in the current package. Protocol 2 requires updated helpers on all peers. Resume with the current package to reuse a saved binding.

The solo browser suite defaults to `target/debug/combat-sheet.exe`. Set `AURORA_TEST_IMPORTER` to use another built importer. The packaged suite uses synthetic fixtures, isolated app-data directories and separate Chrome profiles under `target/tmp/`. It builds a temporary launcher and compiles the harness from the current DM assets on each run. A DM markup, CSS or JavaScript change can be rehearsed against unchanged release binaries. A change to an embedded player asset requires rebuilding the release `combat-sheet` for this harness. The suite needs current-user DPAPI and loopback sockets.

## Validation matrix

Use a check that reaches the affected entry point. Add only the neighboring checks that cover a shared boundary. Run `cargo test --locked` for broad Rust coverage when warranted.

| Change | Targeted check |
| --- | --- |
| Aurora parsing, preview, or refresh | `cargo test --locked --test aurora_import --test session_reimport --test preview_cli`. Add the launcher refresh rehearsal for staged apply or failure handling. |
| Player sheet, combat, or persistence | Select the relevant Rust suite such as `combat_sheet`, `encounter`, `effects`, or `companions`. Rebuild `combat-sheet` and run `node tests/browser-review.cjs` for the shipped sheet. |
| Characters from other apps (R154) | `cargo test --locked --test character_import` and `cargo test --locked --lib import`. The fixtures are made up; the PDFs are built inside the test. Never commit a real export. Open the result in a browser for changes to `src/import/sheet.rs`. |
| Typed-in characters (R157) | `cargo test --locked --test character_form`, then `node tests/character-form.cjs [screenshot folder]` after building both programs. It fills in the page, opens the sheet, and edits it from the sheet. |
| Room commands, privacy, or restart | `cargo test --locked --test party_room`, plus the relevant packaged scenario below. |
| Dropped connections, crashes and restarts (R241) | `cargo build --bins`, then `node tests/dropouts.cjs`. It runs a DM helper and a player's sheet through a pretend Wi-Fi that can hang. The phone's part is in `node tests/phone.cjs`. |
| Phone companion | `cargo build --bins`, then `node tests/phone.cjs`. It runs a DM helper and two emulated devices without the launcher. `PHONE_SHOTS=<folder>` saves screenshots, and `AURORA_PARTY` picks another built helper. |
| Practice fight (R156) | `cargo build --bins`, then `node tests/practice.cjs` on Linux or a Mac: a monster attack, Lark's Fireball from the sheet, spoken damage and Start over. `PRACTICE_SHOTS=<folder>` saves screenshots. `node tools/build-practice-hero.cjs --check` confirms Lark's files match the bundled rules. |
| Rules the app follows by itself (R175 to R184) | `cargo test --locked --test turn_flow --test table_rules --test character_form`, `node tests/damage-defenses.cjs`, `cargo build --bins`, then `node tests/rules-fixes.cjs`. `RULES_SHOTS=<folder>` saves screenshots. |
| What the DM is reminded of, conditions sent to players, Undo Next Turn (R185 to R193) | `cargo test --locked --test turn_flow`, `cargo build --bins`, then `node tests/dm-reminders.cjs`, `node tests/turn-reminders.cjs` and `node tests/phone.cjs`. `REMINDER_SHOTS=<folder>` saves screenshots. |
| Time between fights (R223), dawn items and Arcane Recovery on a rest (R224) | `cargo test --locked --test party_room --test table_rules`, `cargo build --bins`, then `node tests/between-fights.cjs`. `BETWEEN_SHOTS=<folder>` saves screenshots. |
| The party at a glance (R221), shared monster turns (R220), fled and allied enemies (R222) | `cargo test --locked --test turn_flow --test table_tools --test table_screen`, `cargo build --bins`, then `node tests/group-turns.cjs` (dashboard, a player's sheet and the recap), `node tests/owlbear-turn-bar.cjs` and `node tests/owlbear-moments.cjs`. `GROUP_SHOTS=<folder>` saves screenshots. |
| DM's Undo for HP (R173) | `cargo test --locked --test table_tools --test guests`, `cargo build --bins`, then `node tests/hp-undo.cjs` (dashboard and a player's sheet) and `node tests/phone.cjs`. `UNDO_SHOTS=<folder>` saves screenshots. |
| Starting a session, Open map, the projector window, finding the DM, the list of games or the short code (R250 to R254, R268) | `cargo build --bins`, then `node tests/start-session.cjs`. Owlbear and the projector's browser are stand-ins. `SESSION_SHOTS=<folder>` saves screenshots. `--door` runs only the parts about rooms and joining, which is what Windows CI does. Finding the DM needs two computers, or two network namespaces, to be tried for real. |
| Maps and Plan fights (R263) | `cargo test --locked --test table_tools`, `cargo test --locked --bin aurora-party places`, `node tests/owlbear-places.cjs` for the switch alone, then `cargo build --bins` and `node tests/maps.cjs` for planning and playing with a stand-in Owlbear. `MAPS_SHOTS=<folder>` saves screenshots. |
| Range on the map (R264) | `cargo test --locked --test owlbear_link`, `cargo build --bins`, then `node tests/map-reach.cjs` (`REACH_SHOTS=<folder>` saves screenshots). |
| Show when seen (R265) | `cargo test --locked --test unseen_enemies`, `cargo build --bins`, then `node tests/seen-enemies.cjs` (`--rules` checks only the geometry, `SEEN_SHOTS=<folder>` saves screenshots). The same script checks players' lights (R266) and revealing from the map (R267). Daylight (R269) is in `tests/maps.cjs` and `tests/owlbear-places.cjs` too. |
| Windows launcher, TLS, or Aurora refresh | `node tests/party-launcher.cjs --review-refresh` with current release binaries. |
| DM and player combat scenes | Run `node concepts/wishing-pool/check-motion.cjs` and `node concepts/skywell/check-motion.cjs`. Run `node tests/combat-scenes.cjs` for each combination of `--player` and `--webgl`, and repeat with `--skywell`. For Potion Archway, run the suite with `--archway` and `--archway --player` (offline, `ARCHWAY_TRACE=1` for step logs). Those two, and `--skywell --webgl`, skip the graphics card's drawing calls, so they finish within a minute side by side; `--drawn` draws every frame and saves pictures, which takes over ten minutes each. **For a change only to how the archway looks**, run `node tools/bench-archway.cjs --look` instead: in under a minute it builds the scene, saves a picture of each view in `target/tmp/archway-bench`, and fails on a shader error, a page error or a grimoire that comes up blurred. Run the two suites as well when the change touches taps, letters, the book, the bell or `src/scenes`. To time it on a real graphics card, run `node tools/build-combat-scenes.cjs` then `node tools/bench-archway.cjs`: it opens a throwaway headless Chrome cold and warm and prints opening stages, slow shaders and frame times. Add `--closeups` to save large pictures of the stone, sill, empty window and owl and to count points that flash, which software WebGL does not show. The scene rehearsals use simulated rooms. WebGL runs save screenshots under `target/tmp/scenes-work`. On Windows run `node tests/party-launcher.cjs --initiative --scenes` for real helpers and a joined player. |
| Launcher browser activity | `node tests/party-launcher.cjs --lifecycle` with current release binaries. |
| HP offers, grants, or sharing | Run `node tests/party-launcher.cjs` with `--offers`, `--actions`, or `--dashboard` for the affected flow. |
| Player turn, shared initiative or saved fights | `node tests/party-launcher.cjs --saved-fights` uses untouched player and DM preferences. Run `node tests/party-launcher.cjs --initiative` for two players, a companion, extra attacks, button placement and reconnect. |
| Manual monster actions and recovery | `node tests/party-launcher.cjs --monster-actions`. |
| Finalized DM damage and owner receipts | `node tests/party-launcher.cjs --monster-damage` and the same command with `--fallback-writer`. |
| DM save and reaction questions | `node tests/party-launcher.cjs --strike-windows` and the same command with `--fallback-writer`. |
| Settings, table rules (R230) and profiles | `cargo test --locked --test table_rules`, then `node tests/party-launcher.cjs --profiles` |
| A calmer fight (R243) | `cargo test --locked --test table_tools`, `cargo build --bins`, then `node tests/calm-fight.cjs`. `CALM_SHOTS=<folder>` saves screenshots. |
| House rules and text size (R232 to R239) | `cargo build --bins`, then `node tests/house-rules.cjs`. `HOUSE_SHOTS=<folder>` saves screenshots. The phone's part is in `node tests/phone.cjs`. |
| Roll for me and damage suggestions | `node tests/party-launcher.cjs --monster-assist`. Add `--assist` to the strike-window and damage suites to exercise their flows with it on. |
| What each stat block ability asks for | `node tests/monster-abilities.cjs` reads every action in both bundled packs. It needs no app or browser. |
| What to do about a hit (R200 to R203) | `cargo test --locked --test table_tools`, `cargo build --bins`, then `node tests/hit-reminders.cjs`. |
| What helps a save, Bardic Inspiration, exhaustion (R204 to R206) | `cargo test --locked --test party_room --test owlbear_link`, `cargo build --bins`, then `node tests/save-reminders.cjs`. |
| Up next, still open, last round, one spell limit, Invisibility (R207 to R211) | `cargo build --bins`, then `node tests/turn-notes.cjs` and `node tests/stat-buffs.cjs`. |
| Rage, Hex, Hunter's Mark, Haste, Heroism, Aid (R212 to R215) | `cargo test --locked --test mechanics_overlay`, `cargo build --bins`, then `node tests/buff-reminders.cjs`. |
| Weapon mastery (R216) | `cargo test --locked mastery`, `cargo build --bins`, then `node tests/weapon-mastery.cjs`. |
| Wild Shape and Polymorph (R217, R218) | After a monster pack changes, `node tools/build-beasts.cjs`. Then `cargo build --bins` and `node tests/beast-shape.cjs`, which also checks the list is current. |
| Smites and other on-hit offers (R166) | `cargo test --locked --lib hit_riders`, `cargo build --bins`, then `node tests/hit-riders.cjs`. |
| Player's turn: damage box, folded options, common actions (R171, R172) | `cargo build --bins`, then `node tests/player-turn.cjs`. It plays Lark in the practice fight with a real helper and DM dashboard. `TURN_SHOTS=<folder>` saves screenshots. |
| Character page outside fights (R261) | `cargo test --locked lines`, the same with `--no-default-features` after a change to `lines.rs`, `cargo test --locked --test combat_sheet`, `cargo build --bins`, then `node tests/character-page.cjs`. `PAGE_SHOTS=<folder>` saves screenshots. |
| Rules words on hover (R161) | `cargo build --bins`, then `node tests/rule-words.cjs`. It checks the word finder on sample text and both bundled packs, then the card on an imported sheet. For the phone page and the scenes (R163), `node tests/phone.cjs` and the DM runs `node tests/combat-scenes.cjs --archway` and `--skywell --webgl` tap a word. |
| Turn reminders | `node tests/turn-reminders.cjs` reads stat blocks and spells without an app. `node tests/party-launcher.cjs --reminders` presses the answers on the DM screen, with a stand-in for a caster's sheet and for Owlbear's "who is inside" lists. `cargo test --locked --test turn_flow` covers a troll at 0 HP. |
| Monster library or encounter snapshots | `node tests/party-launcher.cjs --monsters`. |
| Enemies' AC for players (R273) | `cargo test --locked --test table_rules --test table_screen`, `cargo build --bins`, then `node tests/group-turns.cjs`, `node tests/phone.cjs` and `node tests/smart-tv.cjs`. |
| Smart TV page (R158) | `cargo build --bins`, then `node tests/smart-tv.cjs`. `TV_SHOTS=<folder>` saves screenshots. `TV_CHROME=<path>` also opens the page in an old Chromium; builds 60 (464701) and 69 (575458) from `chromium-browser-snapshots` stand in for 2019 and 2020 TVs. A unit test in `screen.rs` refuses script and CSS newer than Chrome 53. |
| Listen to the table (R240) | `node tests/table-talk.cjs` for what counts as a hit, healing or an ability. `cargo test --locked --bin aurora-party voice`, `cargo test --locked --test table_tools`, `cargo build --bins`, then `node tests/voice.cjs` (scripted words, on the dashboard and a player's sheet; `VOICE_SHOTS=<folder>` saves screenshots). After changing `voice.rs` or `voice_engine.rs`, also `node tests/voice-engine.cjs <sentence.wav>`, which downloads the real recognizer once; the Mac workflows run it on Intel and Apple silicon with the Mac's own voice. Never commit recordings of people. |
| Record the session (R262) | `cargo test --locked --bin aurora-party recording`, `cargo build --bins`, then `node tests/recording.cjs` (`RECORD_SHOTS=<folder>` saves screenshots) and `node tests/voice.cjs`, which shares the microphone code. |
| Table screen (R153) | `cargo test --locked --test table_screen` checks what reaches the page. For its look, host a DM room, press **Table screen** and check 1920×1080 and 1280×720 with a hidden enemy, a downed one and a fight of about twelve rows. |
| Players without the app (R155) | `cargo test --locked --test guests` and `node tests/owlbear-tokens.cjs`. By hand: in a DM room with a connected player, add one with only a name and one with max HP, start with one number missing, attack both, and take one to 0 HP. |
| Owlbear Rodeo link | `cargo test --locked --test owlbear_link --test spell_areas` `node tests/owlbear-box.cjs` (R165 box-select, with the real helper, dashboard and extension pages; needs `cargo build --bins`), `node tests/owlbear-tokens.cjs` (token and template sync against a stand-in SDK, no browser) and `node tests/owlbear-turn-bar.cjs` (R106 turn bar view and placement), `node tests/owlbear-moments.cjs` (R113 kill, victory and heartbeat logic), `node tests/owlbear-effects.cjs` (R160 animated spell areas), then `node tests/owlbear-bridge.cjs` with `AURORA_PARTY` pointing at the built helper. The extension publishes from `gh-pages` on each push to `dev` that touches `owlbear/`; bump `owlbear/manifest.json`'s `version` when it changes. |
| Mechanics overlay, buffs or template looks | `cargo test --locked --test mechanics_overlay --test stat_buffs --test owlbear_link`. After editing `content/mechanics/curated.json`, rerun `node tools/build-mechanics-overlay.cjs <5etools-src checkout>` and commit both JSON files. Regenerate textures with `python tools/build-template-art.py` (numpy and Pillow). For the sheet, `node tests/stat-buffs.cjs`. |
| Our own icons (`icons/*.svg`) | After adding or editing an icon, run `node tools/build-icons.cjs` and commit the SVG with both stylesheets. `node tools/build-icons.cjs --check` fails when a generated block is stale. Use the icon as `<span class="ri" data-icon="<file name>" aria-hidden="true"></span>`. |
| Windows app icon | Edit the drawing in `tools/build-app-icon.cjs`, run `node tools/build-app-icon.cjs [preview-folder]` (Playwright) and commit `launcher/icon/roundtable.ico` and `src/phone/icon-*.png` (the phone home-screen icon). Look at the 16, 24 and 32 px previews on dark and light. `launcher/build.cmd` puts it in the exe. |
| 5etools bestiary import | `cargo test --locked --test fivetools_import`. For real files kept outside Git, `FIVETOOLS_FILE=<path to bestiary-*.json> cargo test --locked --test fivetools_import -- --ignored`. The files are at `raw.githubusercontent.com/5etools-mirror-3/5etools-src` under `data/bestiary/`. |
| Damage defenses, save spells sent from the sheet, enemy timers | `cargo test --locked --test table_rules` and `node tests/damage-defenses.cjs`. |
| Token art | `node tests/owlbear-tokens.cjs`. Rebuild class icons with `node tools/build-class-tokens.cjs` and the enemy token, down veils and condition badges with `node tools/build-token-markers.cjs [sheet.png]` (Playwright; badges are drawn from `icons/<condition>.svg`). |
| Reaction calls, lasting areas, difficulty, fight recap, summons | `cargo test --locked --test table_tools --test mechanics_overlay`. In the Linux cloud, the shared `table-tools/table-demo.cjs` runs the DM and two players through all four table tools with the preview harness (`AURORA_DEMO=<path to table-demo.cjs> AURORA_SHOTS=<folder>`), and `table-tools/summon-check.cjs <shots folder>` casts Summon Beast on the `overlay-spells` fixture with a debug `combat-sheet`. |
| Party offers on the rail and auto-accept | `cargo test --locked --test owlbear_link --test table_rules` for the offer sources. In the Linux cloud, the shared `offers-review/offers-demo.cjs` (`AURORA_DEMO`) covers the rail cards, previews, sender notices, auto-accept and Undo. Run `--offers` and `--monster-damage` for the older flows; in the Linux harness `--offers` stops at the backup-restore step ("Party detached" is hidden), before and after R87. |
| Encounter export and import | `cargo test --locked --test encounter_portability`, then `node tests/party-launcher.cjs --encounters`. |
| Bundled pack or notices | Use the reproducibility and source audits for [SRD 5.1](srd51-pack.md#reproduce-and-audit) or [SRD 5.2.1](srd521-pack.md#reproduce-and-audit), then run the packaged suite with `--srd51` or `--srd521`. |
| Rules database (`content/rules`, `tools/build-rules-db.cjs`) | `node tools/build-rules-db.cjs --check`, `cargo test --locked --test rules_db`, and the project-files demo `rules-search/rules-demo.cjs` through the Linux harness. After editing `curated.json`, run `node tools/build-rules-db.cjs` and commit the regenerated `srd-rules.json`. |

For storage or receipt changes, repeat the applicable player-writer scenario with `--fallback-writer` to exercise the guest's IndexedDB writer. Useful cases include `--offers`, `--initiative`, `--monster-damage` and `--strike-windows`. The browser suites cover different profiles and loopback connectivity. Record physical two-PC Wi-Fi, firewall, Windows picker, and real clipboard checks separately. The clipboard assertion in the launcher harness captures the value passed by **Copy invite**.

To exercise refresh against a running launcher, use an isolated settings directory containing synthetic `review.dnd5e` and `review.xml` copies of the combat-sheet fixtures. Leave the service open and set `AURORA_TEST_LAUNCHER_WORKSPACE` to the parent of its `Aurora Combat Tracker` settings subdirectory. The suite restores the copies after modifying them.

## Windows builds from GitHub

`.github/workflows/windows-build.yml` builds on a Windows runner for code pushed to `dev` or proposed in a PR into `dev`. It builds both release helpers and the launcher and uploads them at once as `Roundtable-Windows-<commit>`, so a build to try is ready before the tests finish; check that the run went green before relying on it. GitHub zips that artifact itself, and it holds one `Roundtable 5e Tracker` folder, so it is unzipped once. The run then does `cargo test --locked`, rehearses a player turn with fresh settings, and checks DM replies with both Web Locks and IndexedDB. A successful push to `dev` refreshes the [rolling Windows download](https://github.com/gtarne2/roundtable-5e-tracker/releases/download/dev-build/Roundtable-5e-Tracker-Windows.zip). The Mac app builds in `.github/workflows/macos-player.yml` as a run artifact, and a successful push to `dev` refreshes the [rolling Mac download](https://github.com/gtarne2/roundtable-5e-tracker/releases/download/dev-build-mac/Roundtable-5e-Tracker-Mac.zip).

## Windows builds from the cloud

For a branch that is not on `dev` yet, a Linux cloud session can build the Windows zip. All three exes import only system DLLs.

1. `rustup target add x86_64-pc-windows-gnu` and `apt-get install gcc-mingw-w64-x86-64`, then `cargo build --release --locked --bins --target x86_64-pc-windows-gnu`. For a quick compile check, `cargo check --locked --target x86_64-pc-windows-gnu --bins`; a Linux build alone does not compile the `cfg(windows)` party runtime on `dev`.
2. `apt-get install mono-mcs mono-devel`, then build the launcher with `mcs -nostdlib -noconfig -target:winexe -optimize+` and every `-r:` pointing into `/usr/lib/mono/4.8-api/` (`mscorlib`, `System`, `System.Core`, `System.Windows.Forms`, `System.Drawing`, `System.Web.Extensions`). Use the same `-resource:` list and source files as `launcher/build.cmd`. Mono's default `mscorlib` binds newer overloads that crash on .NET 4.8 with `MissingMethodException`.
3. Zip `Roundtable 5e Tracker.exe`, `combat-sheet.exe`, `aurora-party.exe`, the two `content/monster-packs/SRD-*-NOTICES.txt` files, `content/rules/SRD-RULES-NOTICES.txt`, `THIRD-PARTY-NOTICES.txt`, and `LICENSE` renamed to `LICENSE.txt`. Name the zip after the branch and short commit. Grant unzips it over `target\release`, which the desktop shortcut runs.

The `mcs` output is deterministic, so a hash of the launcher can be checked against a rebuild from the same commit. The exes are unsigned, and Windows Defender has flagged the launcher as `Trojan:Win32/Wacatac.C!ml` (a false positive). Don't upload builds to public scanners without asking.

## Rehearsals in the Linux cloud

The packaged rehearsals in `tests/party-launcher.cjs` expect Windows. Since the Mac player app (R81) the party runtime builds on Linux with a plain `cargo build --bins`, so the old `aurora_preview` patch is no longer needed. The shared `ui-overhaul/linux-harness/` folder holds `harness.cjs` (stands in for the WinForms launcher) and `run.cjs`; run `node run.cjs --dashboard` (or `--initiative`, `--monster-damage`, `--strike-windows`, `--monsters`, `--monster-actions`, `--encounters`) from the repository root with `AURORA_ROOT` set. `run.cjs` points `XDG_DATA_HOME` at each profile's data folder, where Linux helpers keep app data. `AURORA_DEMO=<script> AURORA_SHOTS=<dir>` runs a demo script instead, such as `death-saves/death-demo.cjs` or `party-rest/rest-demo.cjs` in the project folder. `--offers` stops at the Aurora refresh step, which the harness doesn't emulate. The cloud cannot reach owlbear.rodeo or github.io, so real Owlbear checks happen on Grant's PC.

## Coding conventions

- Format changed Rust files with the crate's edition. Keep domain rules in the owning Rust or browser layer. Extend existing typed command and state paths when adding behavior.
- The player sheet embeds its scripts through `src/combat/html.rs`. The Windows launcher embeds the DM assets through `launcher/build.cmd` and serves the lobby through `PartySession.cs`. Keep script dependency order and render imported or remote values as text unless the owning renderer already handles their escaping.
- Preserve the [regression boundaries](architecture.md#regression-boundaries) and use synthetic fixtures for state and multiplayer tests. The pack rehearsals also verify the published assets that ship with the launcher.
- For a focused syntax and whitespace review, use targeted `rustfmt --edition 2024 --check`, `node --check` for changed scripts, and `git diff --check`.

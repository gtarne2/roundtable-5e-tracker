# Current development handoff

**Hosting from a Mac (R150) on `claude/project-thread-ee2oyd`, from `dev` 26d7890** — The Mac app can host as the DM: `src/bin/party_runtime/host.rs`, started from the first question in `player.rs`. The three commits that give the Mac app its combat scenes are copied from PR #68, so the two merge together. `tests/mac-dm-host.cjs` hosts, joins, resumes and reads the monster library in a browser; it runs on Linux and in the macOS workflow, which also clicks through the app's windows (`tests/mac-dialogs.sh`). A push to `dev` now publishes a Mac download beside the Windows one. **Next** — the DM tries it on their own Mac: first launch, Wi-Fi play with Windows players, and Owlbear in Chrome are unverified. Next free requirement: R154.

**Table screen (R153) on `claude/project-thread-wl1ipc`, from `dev` a88b9ef** — **Table screen** on the DM dashboard opens a TV page with the turn order, served by the DM helper (`src/bin/party_runtime/screen.*`). No saved-data or room format change. Checked with `cargo test --locked` and a Linux rehearsal of a DM with two players at 1920×1080 and 1280×720; not tried on Windows, a Mac or a real TV. The phone and tablet work may mount the same page on the network. **Next** — Grant tries it on a second screen. The character import takes R154.

**Phone companion (R152) on `claude/project-thread-xg10sd`, from `dev` a88b9ef** — A player with a paper sheet joins from a phone or tablet browser through Room → Phones and tablets. See [Phone companion](architecture.md#phone-companion). New crate: `qrcode`. Checked on Linux with `cargo test --locked` and `node tests/phone.cjs` (emulated iPhone, iPad and a DM). **Not checked** — a real phone on real Wi-Fi, and the Windows firewall. Sleeping phones show as offline until they wake, because plain HTTP pages can't keep a screen on. **Next** — Grant said to merge PR #77; he tries it with one phone. The table screen (R153) is meant to be mounted on the same listener. Next free requirement: R155 (R153 and R154 are in other open work).

**Turn reminders for the DM (R151) on `claude/project-thread-2phtu2`, from `dev` a88b9ef** — `launcher/dm-reminders.js` (new, embedded by `launcher/build.cmd` and `PartySession.cs`), `watchTurns` and `renderReminders` in `launcher/dm-initiative.js`, and `Enemy::may_regenerate` in `src/party/initiative.rs`. Also in `launcher/dm-table.js`: area saves (Web, Grease), and lasting damage at the end of a turn where the spell says so (Wall of Fire). No saved-data or protocol change. Checked on Linux with `cargo test --locked`, clippy, `node tests/turn-reminders.cjs` and the DM launcher rehearsals named in the pull request. Not shown in the combat scenes. The Owlbear map still marks a troll at 0 HP as down, plays its kill moment and leaves it out of the coming turns. **Next** — Grant tries it.

**Classic critique rounds (R144–R149) on `claude/project-thread-q6faw7`, from `dev` 26d7890** — Critics played every Classic DM and player flow for seven rounds, with varied creatures, spells and class features; fixes went in after each. DM side in `launcher/`, player side in `src/combat/`, and `src/party/monster_actions.rs` spends an ability used in place of a Multiattack strike. No saved-data or room format change. Checked on Linux with `cargo test --locked`, clippy, every `tests/party-launcher.cjs` rehearsal (damage and strike windows also with `--assist`), `browser-review`, `stat-buffs` and `combat-scenes` with and without `--player`; `--fallback-writer`, Windows and a real Owlbear map were not tried. Left as they were: a Troll at 0 HP is skipped in the turn order, and monsters' spell slots aren't counted. **Next** — merged into `dev` as PR #72; Grant tries it on Windows.

**Reading abilities in Potion Archway (R143) on `claude/project-thread-8yjr1m`, from `dev` eb358d2** — Ability pages in the grimoire (`rtRead`, `rtAbLeft`, `rtAbRight` in `src/scenes/potion-archway.js`), fed by `pages` and `pools` from `src/scenes/player.js`; cannon creation and activation go through `companionControls` and `playbook`. Tapping a line on the parchment now looks at where along the line the tap lands, which also makes **‹ Back** work on a middle page. Browser files only. Checked with both `--archway` suites and a Linux rehearsal with a real artificer sheet. `tests/combat-scenes.cjs --player` stops at `#cast-save-targets` on `dev` too, since R140 unticks the template box. **Next** — merged into `dev` as PR #73; Grant tries it on Windows.

**Archway bottles behind their name tags on `claude/project-thread-jpk4l0`** — A wide bottle in a front seat poked through its own tag; `rtDepth` in `src/scenes/potion-archway.js` now holds it back. Checked with both `--archway` suites and the glass-to-tag distance for eight bottles. **Next** — merge when Grant says.

**Classic UI polish (R142) on `claude/project-thread-pwwgyg`, from `dev` 166c621** — Less repeated text and clutter on both Classic screens, larger ability modifiers on the sheet. The companion editor, Companions page, monster template editor and small pop-ups are tidied too. Browser files and one button class in `src/combat/html.rs`; no saved-data change. Checked at 1920×1080 on Linux with `cargo test`, `node tests/browser-review.cjs` and the `--dashboard`, `--monster-actions`, `--monster-assist`, `--monsters` and `--initiative` rehearsals. The no-flag and `--offers` Linux rehearsals pass: the first needed a refresh bridge in the Linux stand-in (kept outside the repository), the second a test fix that waits for the reload after a restore. Owlbear and the 3D scenes are unchanged. **Next** — merged into `dev` as PR #69; Grant tries it on Windows.

**Template box without a map (R140) on `claude/project-thread-jpk4l0`, from `dev` a48a7c0** — The room marks the combat view `map_linked` while the Owlbear bridge asked for the table in the last 15 s (`RoomService::saw_map`); the cast dialog uses it in `openMap` (`src/combat/concentration.js`). Checked with `cargo test` (table_rules) and a Linux rehearsal with a stand-in bridge. **Next** — untried on Windows with real Owlbear; needs a new Windows build, DM and players both.

**Smaller Owlbear names (R139) on `claude/project-thread-ul7186`, from `dev` 9328893** — Token names scale with the map down to 14 screen pixels (`labelMetrics` in `owlbear/tokens.js`, through the label's `minViewScale`). Checked with `node tests/owlbear-tokens.cjs` and a drawn preview. **Next** — Grant checks the size in real Owlbear once it is on `dev`, which publishes the extension.

**R133, R134, R135 and R137 are together on `dev`** (PRs #59, #60, #62 and #63, merged 2026-12-23). The branch names below are history; start new work from `dev`. The combined build passed the Rust tests, the DM, player and scene browser suites, and the Owlbear checks on Linux. **Next** — Grant tries them in one Windows build. The Mac app is unverified: GitHub had no free Mac machine for the last builds. Next free requirement: R140.

**Settings profiles (R138) on `claude/project-thread-9e0dx1`, from `dev` 9328893** — Default, Our table, Manual, Automatic and a remembered Custom mix on the DM dashboard; Default, Manual, Automatic and Custom on the player sheet. Code is in `launcher/dm-dashboard.js` (`dmSettings`) and `src/combat/settings.js`. Browser settings only, no saved-file or protocol change. Verified on Linux with `--profiles`, `--monster-assist`, `--monster-actions`, `--monsters`, `--initiative` and `--dashboard`. **Next** — Grant tries it on Windows; that build is unverified by hand.

**Player turn list and Roll Bonuses (R135) on `claude/project-thread-p8b52l`, from `dev` 3b85dba**

Players see revealed enemies' conditions, Down and (with the DM's setting) Bloodied in the Classic turn list, plus the conditions and downed state other players share. Roll Bonuses rows are one height. Twelve icons are redrawn and effect and damage-type icons are 16 px, with Owlbear badges rebuilt to match. Checked with a DM and two players in the Linux harness; not yet on Windows. The 3D scenes don't show these fields to players: `src/scenes/player.js` doesn't pass them on.

**DM character and enemy panel (R133), based on `dev` at 3b85dba** — Larger character details, unprepared spells in their own list, an HP line modelled on the player sheet, and damage or healing from the turn list. Code is in `launcher/dm-initiative.js` (`hpAmount`, `quickHp`, `playerHp`, `openRowHp`), `launcher/dm-dashboard.js` (`dmCharacterSections`) and `launcher/dm-dashboard.css`. **Next** — Grant tries it at 1440p.

**Monster attack window (R134) on `claude/project-thread-xozctv`, from `dev` 3b85dba** — The DM's attack window shows only the boxes an ability uses, in plain words. Assist mode and its checkboxes became one **Roll for me** switch. No-roll abilities take one click, and an enemy's actions can be read before the fight. Browser files only, no saved-data or protocol change. Verified on Linux with `node tests/monster-abilities.cjs`, the `--monster-actions`, `--monster-assist`, `--monster-damage` and `--strike-windows` rehearsals (the last two also with `--assist`), `--dashboard`, `--monsters`, and the DM combat scene suites for Wishing Pool, Skywell and Potion Archway. **Next** — Grant tries it at the table. The Windows build is unverified by hand.

**Cloud Linux · Potion Archway R131 on `claude/project-thread-e2bupa`, stacked on R130 (`claude/project-thread-8dy2ig`, 83d82b1)**

**App icon (R136, `claude/project-thread-sbjlju`)** — The launcher exe, its windows and the tray show a round table with a d20, from `launcher/icon/roundtable.ico`. Built by `tools/build-app-icon.cjs`. Browser tabs, the Mac app and the two helper exes keep their default icons.

**Potion Archway (R131)** — A performance pass and a new view. On an RTX 4070 Ti with nothing else using the card, the first open fell from 10.4 s to 3.1 s and a reopen from 7.1 s to 1.7 s. Taking turns in one browser, a frame of the table view fell from 7.2 ms to 2.1 ms at 1920×1080 and from 11.5 ms to 3.6 ms at 2560×1440. Rendered on the processor alone it takes 0.40 of the time it did. The valley is rendered once and lit live, the mirror map no longer compiles a blocking shader, and textures generate faster. See R131 and the [combat scenes notes](architecture.md#combat-scenes) for how it works and what a new material must do. After Grant's first look the frost glints were removed, the stone relief softened, the moth calmed, the view brought into focus when looking up, and the owl redrawn feather by feather. A second round gave the owl a flight line it always points along, the moon the real near side, the forest nine kinds of spruce growing in stands, and the window an oak board sill in place of the stretched stone texture. A third round made held things sharp as they arrive, gave the parchment and the table one blur, put chisel marks and grain back on the stone without the glints, let the DM's bell start a fight, and fixed a requested form landing on the table when the room answered in under half a second. The `--archway` suites now skip drawing and take under a minute, `node tools/bench-archway.cjs --look` checks looks, and the Windows artifact unzips once into one folder. A fourth round tidied the table: grounded ink bottle and saucer, a worn parchment edge, old leather books, real knots, hand-cut name cards, and the bell clear of the last tag on wide and upright screens. The earlier version stays selectable as "Potion Archway (original)" while Grant compares them; retire it by deleting `concepts/potion-archway/original` and its lines in `tools/build-combat-scenes.cjs`. Verified with all four Potion Archway and shared scene suites, and both `--archway` runs with `--original`. **Next** — No laptop has been timed yet, and the Windows two-PC rehearsal and phone taps are still open.

**Matching bottles (R137, `claude/project-thread-e2bupa`, based on `dev` 3b85dba)** — From Grant's first two-screen look. Bottles follow the character's name, wide bottles get the room they need, the round bottle's handle is attached and its glass duller, temporary HP blends in, and a status line no longer makes a scene refuse the bell. All shared, Skywell and Archway scene suites pass, with `--original` too. **Next** — Grant looks at it on two screens; the original Archway still waits for their word to be removed.

**Potion Archway (R130)** — The last menu-free pieces Grant listed: History is an inked grimoire spread on wide screens (H or the History line), hit riders after a player's attack come as an "If it hit" letter, and a monster attack's outcome reads "Result" with "DM's call" instead of "Table ruling". Divine Smite is not a sheet rider in Roundtable yet, so it has no letter. Verified with the fast DM and player scene suites and both `--archway` runs. Still open: the Windows two-PC rehearsal, a real GPU and phone taps; Wishing Pool is left for Grant's model comparison.

**Classic UI refinement (R132, merged into `dev` at a4c5e70)**

**Current result** — The classic player sheet and DM dashboard share a new look in `src/combat/theme.css`: warm ink colours, Alegreya type, ruled lists instead of nested cards, underlined tabs and flat buttons. No markup, behaviour or saved data changed, apart from the default palette's name (**Ink**, stored as `midnight`). The combat scenes keep their own styling.

**Verification** — `cargo test --locked`, `node tests/browser-review.cjs`, both Wishing Pool scene tests without WebGL, the generator `--check` tools and a simulated DM plus two-player walkthrough passed. Compact action list at 1536 × 745 is 264 px (260 px before). Daylight and Ink were checked in screenshots.

**Next** — Grant tries the Windows build. The launcher's C# change (two more embedded style sheets) is first compiled by the Windows workflow.

See the [Potion Archway handoff at 1f86ec1](https://github.com/gtarne2/roundtable-5e-tracker/blob/1f86ec1ee8cf4c4067f88ccd063cbff30fcebea6/docs/handoff.md) for its playtest findings and remaining work.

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

# Current development handoff

**2026-12-17 · Cloud Linux · Wishing Pool art pass 2 · based on local dev 3f20e82, cumulative from f4486a8**

**Current result** — Both launcher views and the offline sample use the revised scene in `concepts/wishing-pool/`. The guardian responds to the same wind as the trees, with small shifts of weight, whisker and muzzle movement, view-dependent eyes and quieter tails at rest. The valley has a continuous shoreline, layered ridges, cedar groves, a broken cascade, moonlit water and flying cranes. Drag or zoom suspends the drift until reset. See [combat scenes](architecture.md#combat-scenes), R122 and R123. Pass 1 combat controls and room permissions remain intact.

**Passed** — Ran `node concepts/wishing-pool/build.cjs`, `node tools/build-combat-scenes.cjs`, `node concepts/wishing-pool/check-motion.cjs`, syntax checks and `git diff --check`. With Playwright and `AURORA_TEST_CHROME=/usr/bin/chromium`, ran `node tests/combat-scenes.cjs` with no flags, `--player`, `--webgl` and `--player --webgl`. These use simulated rooms. Compared the offline scene at matched poses, including oblique views, rain and sleep. A separate Chromium check sampled the camera after drag, wheel, R and double-click. Software WebGL verifies rendering here. Check frame pacing on the Windows host.

**Next** — On Windows run `cargo build --release --locked --bins`, then `.\launcher\build.cmd` without arguments. Run `node tests/party-launcher.cjs --initiative --scenes` and `node tests/party-launcher.cjs --dashboard`. All four were blocked here by missing Cargo and cmd.exe. Windows release binaries have not been refreshed. Test a second weapon attack in the pool after the first in Classic, then a companion turn and reconnect with a second device. The debug sheet check `node tests/stat-buffs.cjs` remains outstanding from pass 1.

**Outputs** — The launcher resource is `target/tmp/combat-scenes.html`. The standalone sample is `target/wishing-pool/index.html`. Patches, the sample and screenshots are under `/workspace/shared`. No test apps or temporary capture files remain.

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

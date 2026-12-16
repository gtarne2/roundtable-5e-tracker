# Current development handoff

**2026-12-16 · Cloud Linux · Wishing Pool final art pass · integration based on dev at f4486a8**

**Current result** — Wishing Pool is available from Settings in the Windows DM dashboard and attached player sheet. R122 covers DM targeting, inspection, enemy HP and visibility, and Next Turn. R123 gives joined players their visible order, own HP and resources, and End Turn for their own turn or a separately acting companion. Combat sheet returns to the existing attack, spell and reply workflows. The DM and player adapters each use the existing room poll and writer.

**Scene polish** — Reflected pool light follows the underside of the guardian’s coat in world space. The ears and tails catch warmer light, and the cheek-to-paw shadow moves with the sleeping pose. The shared renderer retains the settling animation, independent tassels, water interaction and reduced-motion behavior.

**Passed** — The offline bundle rebuilt and the motion suite passed. Chromium rehearsals with simulated rooms exercised DM turns, WebGL and the joined-player scene including privacy, visible resources, prompt handoff and turn eligibility. Verified matched lighting renders of the sleeping pose.

**Next** — Build the Windows helpers and refresh the launcher. Run `node tests/party-launcher.cjs --initiative --scenes` and `node tests/party-launcher.cjs --dashboard`. The first suite now exercises the scene on both the DM and a joined player, including a return to the Classic attack workflow and a companion End Turn. Then run a two-device encounter with a real join and reconnect. This Linux workspace has neither Cargo nor `cmd.exe`, so the packaged rehearsal could not launch here.

**Outputs** — See [combat scene architecture](architecture.md#combat-scenes). The standalone rehearsal is `target/wishing-pool/index.html` and the launcher resource is `target/tmp/combat-scenes.html`. Review files live under `/workspace/shared`.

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

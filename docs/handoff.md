# Current development handoff

**2026-12-16 · Cloud Linux · Wishing Pool final art pass · integration based on dev at f4486a8**

**Current result** — The Windows DM dashboard offers **Settings → Combat scene → Wishing Pool → Open scene**. Classic remains the default. The scene uses the private turn list, shared vitals, next eligible row, final enemy HP adjustments, visibility and the dashboard writer. Click a lantern body to target or its caption to inspect. The round flower opens the full order. Use **Full card in Classic** for detailed actions, typed damage and player offers. A shortcut reopens the scene. Player sheets and Owlbear are unchanged.

**Scene polish** — The shared motion brings a forepaw under the jaw before the kitsune settles. The cheek rests over the paw, nearby locks compress, and the bell and tassels settle at different rates. A nearby splash draws a short glance and sends floating leaves outward before the current catches them again. Tapping the moonlit wallpaper restores the controls. The DM scene gives the current initiative row a visible marker and exposes the full upcoming name to assistive technology.

**Review** — The standalone scene builds to `target/wishing-pool/index.html`. Watch around 48 seconds after opening for the first quiet descent. The motion suite covers paw placement, sustained chin contact, interruption, reduced motion and ripple response. Chromium rehearsals use a simulated room. The full Windows build and joined-device test remain pending.

**Next** — On Windows build both release helpers, run `launcher\build.cmd` and rehearse `node tests/party-launcher.cjs --initiative --scenes` and `node tests/party-launcher.cjs --dashboard`. Check a real join, simultaneous edits, response loss and switching modes. Then add a separate player projection and connect it to existing sheet actions and End Turn eligibility.

**Implementation** — R122 in [architecture](architecture.md#combat-scenes). The Maple Rain source, fonts, notices and Three.js are in `concepts/wishing-pool/`. The study and launcher share `procession.js`. The Node builder writes `target/tmp/combat-scenes.html` for the C# resource in `launcher/build.cmd`, `PartySession.cs` and the party harness. The live controls and scene host are in `src/scenes/`. The room adapter and shared HP helper are in `launcher/dm-initiative.js`. No runtime downloads or new package installs.

**Passed here** — `node --check` on the changed JS and CJS and study scripts, `node tools/build-combat-scenes.cjs`, `node concepts/wishing-pool/build.cjs`, `node concepts/wishing-pool/check-motion.cjs`, `node tests/damage-defenses.cjs`, `node tools/build-light-palette.cjs --check` and Git whitespace checks. With `AURORA_TEST_CHROME=/usr/bin/chromium`, `node tests/combat-scenes.cjs` and its `--webgl` run passed. Both used the dashboard scripts and a simulated helper. Cases include an empty room, duplicate names, a downed lair owner, sharing revoked with the inspector open, stale and rejected commands, double advance, 28 rows, wallpaper, preferences, repeated switches and room closure.

**Release status** — No Windows release refreshed here. Cargo is unavailable for `cargo test --locked --test party_room` and `cargo build --release --locked --bins`. The launcher build and packaged rehearsal need Windows and failed to start without `cmd.exe`. No helpers or browsers left running. Ignored build outputs are the generated launcher resource and `target/wishing-pool/index.html`.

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

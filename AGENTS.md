# Working on Roundtable

Make a turn easier for the person playing it. Show what they can do, what changed and who goes next. Keep the player in control of their sheet and the DM in control of the room.

## Find the right code

Start at the repository root with `git status --short --branch`. Preserve existing work, including untracked files. Base changes and pull requests on current `dev`. Check the [handoff](docs/handoff.md) when resuming.

Use `rg` to find the relevant [requirement](docs/requirements.md), [component](docs/architecture.md#shipped-component-map) and tests. Follow the existing entry point. For specific work see [multiplayer UI](docs/multiplayer-ui.md), [multiplayer phases](docs/local-multiplayer-plan.md#architecture-decisions-for-all-phases), [Owlbear](docs/architecture.md#owlbear-rodeo-link), [mechanics](docs/architecture.md#mechanics-overlay) or the bundled source audits for [2014](docs/srd51-pack.md) and [2024](docs/srd521-pack.md).

## Prove the change

Use synthetic or sanitized fixtures. Keep personal saves and libraries out of Git. Run the [checks](docs/development.md#validation-matrix) that reach the changed behavior, including older saves or snapshots for format changes. Update requirements for lasting behavior and architecture for significant decisions. Leave [one current handoff](docs/handoff.md#handoff-procedure).

## Windows outputs

- After executable changes, refresh `target\release` with `cargo build --release --locked --bins` then `.\launcher\build.cmd` without an output argument. If locked, ask to close the running app and retry. Report the result.
- Reuse `target\tracker-windows` for packaging, or `target\tracker-windows-alt` if locked. If a running helper requires a separate Cargo build, reuse `target\alt-build` for `CARGO_TARGET_DIR` and restore the default for the final build.
- Keep scratch work under `target\tmp`. Close apps and helpers you launched, remove only your scratch files and list any leftovers in the handoff.

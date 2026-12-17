# AGENTS.md

## Engine rules

See `docs/adr/0001-bevy-host-engine-free-encounter.md`.

- Bevy is pinned at `=0.20.1`. Use 0.20.1 docs and examples only. Never upgrade unprompted.
- The `encounter` crate must never depend on Bevy. It uses only `glam`, `parry3d` and plain Rust. Its tests run headless.
- Fixed tick is 120 Hz, set explicitly. Never read Bevy presentation transforms inside the simulation; publish simulation results one way into Bevy.

## Character controller

`docs/movement-playground.md` is the controller spec. Build in its slice order (M00–M12, mapped to milestones in `docs/mvp-brief.md`). Write the failing fixture from its Verification section first. Never claim the game feels good from automated tests alone; flag what needs a physical pad.

## Agent skills

### Issue tracker

GitHub Issues on `cmoyates/sotc-boss-fight` via `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default five: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: root `GLOSSARY.md` + `docs/adr/`. See `docs/agents/domain.md`.

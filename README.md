# One boss fight

A third-person action game about climbing a giant while it fights back. The creature is both the opponent and the terrain. A forearm that looks like a bridge can become a cliff halfway across.

The project explores how far a single encounter can push procedural character animation, visual detail and sustained performance. *Shadow of the Colossus* informs the sense of scale. David Rosen’s work on *Overgrowth* informs how a few authored poses can adapt to movement and contact. The creature, arena and encounter are original designs.

**Status** — Scaffolding. A Cargo workspace with two crates: `encounter`, the engine-free simulation on a 120 Hz fixed tick, and `game`, the Bevy 0.20.1 host. M00 harness: Station 0 runway with a controllable marker, orbit camera, pause menu, take recording and headless replay. No character yet. Work is tracked in [#1](https://github.com/cmoyates/sotc-boss-fight/issues/1).

| Command | What it does |
| --- | --- |
| `cargo run -p game` | Opens Station 0. Needs a controller |
| `cargo run -p encounter --bin replay -- takes/<file>.take [ticks]` | Replays a saved take headlessly and prints the final state |
| `cargo test -p encounter` | Runs the simulation and dependency-rule tests headless, without a window or GPU |
| `cargo test --workspace` | Runs every test, including the Bevy host's headless tests |
| `cargo clippy --workspace --all-targets -- -D warnings` | Lints |

The first build compiles Bevy and takes several minutes.

**Pad controls (M00)** — Left stick moves, relative to the camera. Right stick orbits the camera. South hops. Menu pauses. In the pause menu, the d-pad chooses, South confirms, and East or Menu resumes. **Save take** writes the run since the last restart to `takes/`. Commit a take that reproduces a bug.

**Hard requirement** — The entire fight must feel good on a standard controller. Keep the controls simple and make every step from start to retry playable without a keyboard or mouse. See the [controller playtest](docs/game-design.md#controller-first-play-is-a-hard-requirement).

## First playable goal

Run up a moving forearm, grab an edge as it rolls, brace through a shake, then pull onto the shoulder. A missed grab should lead to a fall the player understands. A successful one should look convincing from arm’s length.

## Design notes

| Question | Start here |
| --- | --- |
| What does the player do, and what still needs deciding? | [Encounter design](docs/game-design.md) |
| How could music follow a climb, shake or fall? | [Adaptive score](docs/game-design.md#adaptive-score-proposal) |
| What can we play and test first? | [Playable milestones](docs/mvp-brief.md) |
| How do we keep a player attached to a rotating surface? | [Simulation and architecture](docs/architecture.md) |
| How does the character controller move, catch and climb? | [Movement playground](docs/movement-playground.md) |
| How do poses, physics and limb placement work together? | [Animation](docs/animation.md) |
| Where should we spend GPU time? | [Rendering](docs/rendering.md) |
| How will we measure a win? | [Performance](docs/performance.md) |
| Which talks, papers and implementations are worth studying? | [Research](docs/research.md) |

Beyond controller-first play and the [engine decision](docs/engine-decision.md) (Bevy 0.20.1 host, engine-free `encounter` simulation), the notes describe proposals. Creature anatomy and combat mechanics are still open.

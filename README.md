# TOLL

One player, one creature, one valley.

You wake in an open stone hand above a meadow. Across the lake something sixty-five metres tall is walking, and
every minute or so it tolls. You have a bronze hook on your back. Nothing in the game tells you what it is for.

TOLL is a third-person browser game built with TypeScript, Three.js and hand-written shaders. A first journey takes about
half an hour. There is no menu to pass, no tutorial and no display on the screen. Headphones help.

## Play

    bun install
    bun run dev      # http://127.0.0.1:5199
    bun run build    # the finished game in dist/

It needs a desktop browser with WebGL2 and a good GPU. Chrome is the best choice for controller rumble.

| | DualSense | Keyboard and mouse |
|---|---|---|
| Move, look | sticks | W A S D, mouse (Alt walks) |
| Jump | Cross | Space |
| **Hold on** | R2 or R1 | left button or F |
| Slide, let go | Circle | Ctrl or C |
| Sprint | L3 or a full stick | Shift |
| Look at what matters | L2 | right button or Q |
| Use | Square | E |
| Pause | Options | Esc |

Holding on is the whole game: hold it near anything rough enough and you climb. Rest on moss.

## How it works

- **The Ringer** is animated by code: feet lock to the ground, hands and feet hold real points of moving rock, and the
  mantle and ribbons are simulated in the same wind as the grass.
- **The Tenor** is 65 m of sculpted, collidable parts on a skeleton that walks, balances, notices, remembers and
  protects itself. It is ground to run on as much as it is an opponent.
- **One wind** moves grass, cloth, water, dust, clouds and sound, because it is the creature's breath.
- **Made for this game**: the terrain, sculptures, sounds and score come from the scripts in `tools/`. The fine grain of stone, earth, bark and metal is scanned from the real thing by [Poly Haven](https://polyhaven.com) (CC0, see `docs/CREDITS.md`).

More in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). [docs/VISION.md](docs/VISION.md) tells the whole story, so play first.

## Work on it

    bun test tests/player                       # tests of one area
    bun tools/legs.ts knee:1 shoulder:2         # let a bot play parts of the game and time it
    bun tools/capture.ts --url "http://127.0.0.1:5199/?capture" --scenario tools/scenarios/places.ts --out .tmp/places

The development server also has `/?stage=struggle`, `surrender`, `silence` and `choice` to arrive later in the story,
and separate pages for the player (`/playground.html`), creature, camera and audio. None of these are in the build.
Dated pictures of the project as it grew are in `progress/`.

# MIRAZH

*Water, water, every where, nor any drop to drink.*

![Mirazh](public/generated/keyart/poster-then.jpg)

Mirazh is an original open-world driving and crime game that runs in the browser. Mirazh was a seaside town until the Harbour Authority sold the rivers that fed its sea; now it is a sun-bleached brutalist resort-port above four kilometres of cracked salt. The game opens with an illustrated, narrated prologue framed on the myth of Tantalus, scored live in the browser, and ends it on a title drop. You take cars, run jobs for the people who still run the docks, and outrun the Harbour Authority across the cracked salt of the old seabed, where stranded freighters stand upright in the haze.

It is a small game in the open-world crime genre, built end to end with AI. Every line of code, every mesh and every image was produced by Claude agents. Planners, parallel builders, a screenshot-only critic and player reviewers worked in one repo under one rulebook. The story is in [`docs/AI_WORKFLOW.md`](docs/AI_WORKFLOW.md).

## Quick start

You need **Node 20.19+ or 22.12+** (Vite 8) and a desktop Chrome, Edge or Safari with WebGL2.

```bash
npm ci
npm run dev                       # http://localhost:5173
```

For a production build:

```bash
npm run build && npm run preview  # http://localhost:4173
```

No API keys are needed to play: every generated asset is committed under `public/generated/`. `npx tsc --noEmit` typechecks.

## Controls

| Key | Action |
|---|---|
| W / ↑ | Throttle |
| S / ↓ | Brake, then reverse |
| A D / ← → | Steer |
| Space | Handbrake (slide) |
| F | Take the car alongside (slow down first) |
| E | Get out / get in · talk to people (on foot) |
| Shift | Run (on foot) |
| R | Right the car · retry a failed job |
| Enter | Acknowledge a notice · next line of dialogue |
| M | Map: click (or arrows + Enter) to set a waypoint, X clears it, C recentres. A minimap sits in the HUD |
| J | Log book: jobs, sea marks, best runs |
| K | Salt squall |
| L | Night / day (day is the default) |
| V | Car radio: Filmi FM (generated in the browser) · Retro 90s (official YouTube embed) · Your Tapes (your own files in `radio/`, git-ignored) |
| N | Mute |
| Esc | Pause · Controls · Settings (graphics, night sailing, reduce motion, large type) |
| Gamepad | Right trigger throttle, left trigger brake, left stick steer, A handbrake |

**Demo keys:** `F9` or `]` skips to the next mission checkpoint, `0` `1` `2` `4` start M0, M1, M2 and M4, `T` advances the hour, and `H` raises heat by one.

## What's in it

- **A narrated prologue.** Thirteen Claude-drawn plates tell how greed drained the sea (the rivers sold to cotton fields, water sold back by the bucket, the ledgers burned tonight), read aloud by the browser's speech voice over a synthesised score that climbs to a Dune-style title drop. Enter turns the page, Esc skips.
- **Street life.** The Nazakat Talkies cinema and hand-painted Bollywood hoardings around town (original art), the Tunday Kebab stall, and people to talk to (E): Raju at his chai kiosk, Salman at the open-air gym, Shahrukh at the end of the pier, Robert under a lamp by the sea wall.

- **A city and its missing sea.** Mikro's slab towers with mosaic murals, the white sanatorium Terraces, the Old Port's cranes and canneries, the Corniche, and *the Floor*: a 3.6 km dried seabed with a ship graveyard, brine pools and a pier that ends in sand.
- **Driving.** Six original late-70s vehicle classes on Rapier raycast physics with tuned arcade handling, handbrake slides, and salt plumes that hang behind you on the Floor.
- **Heat and pursuit.** Five levels, shown as harbour signal flags run up a halyard (not stars). Authority patrols route on the road graph and box you in as rammer, side squeeze and cut-off. Spin them out, break line of sight, or out-run them across the salt. Get caught and you're impounded.
- **Missions.**
  - **Low Water** (M0): take Teodor's orange car, pick up a box of ledgers at the sea wall kiosk and deliver it to Oda Brenn on the Floor.
  - **The Nishita Bridge** (M1): ram the three hydraulic claws of a bascule bridge so it drops onto the Authority's salt barge, then shake the police.
  - **The Blessing of the Water** (M2, the showpiece): steal the Chairman's car from a ceremonial procession and jump it off the end of the pier.
  - **The Last Catch** (M3): drive Old Anzor the fisherman out to the wreck of his trawler.
  - **The Lamp Hour** (M4): chase down an Authority van on the Floor, ram it to a stop, and get the lighthouse lens home before dark.
- **Between jobs.** *The Salt Mile*, a time trial across the Floor. *Ferry Tickets*, a courier run against the clock. Twelve sea marks to find. Slide scores and close-pass chains, a car that wears out, and people who jump clear (nobody gets hurt). A log book keeps your bests across sessions.
- **On foot, and the people of Mirazh.** Walk, and talk to Anzor on the sea wall, Dilnoza at her kiosk, Teodor the mechanic, a harbour pilot with no harbour, a widow feeding gulls, and a boy flying a kite on the Floor.
- **A city with a memory.** Sea marks painted with the years the water left, a ferry office whose every departure is CANCELLED but one, Tide Day bunting, a cinema showing one film forever, and a dry fish fountain.
- **Day into night, and weather.** The light runs from late afternoon through Long Gold to Blue Salt dusk, then *Moon Salt*: the seabed silver under the moon while the city burns sodium and tungsten. A salt squall rolls in off the Floor every so often.
- **A look of its own.** A 35° telephoto, a faded-print colour grade with halation and grain, depth-based dust haze, and a tide line at the old sea level on every hull and wall. The interface is port paperwork: a ferry ticket, Authority forms, a co-driver's pace notes, and a nautical chart of a sea that isn't there.

## URL flags (for reviewers)

| Flag | Effect |
|---|---|
| `?mission=m0` … `m4` | Launch straight into a mission (press Enter on the menu to depart) |
| `?night` | Start at night (Moon Salt) |
| `?q=low` · `medium` · `high` | Force a graphics preset (default: auto from a boot benchmark) |
| `?squall` · `?squall=0.6` | Start inside a salt squall |
| `?nointro` | Skip the 4 s menu intro |
| `?noprologue` · `?prologue` | Skip the prologue · force it in a scripted browser (automation skips it by default) |
| `?nonarration` | Prologue without the narrator's voice |
| `?radio` · `?noradio` | Force the car radio on in a scripted browser · turn it off |
| `?bright` | The older, lighter print grade instead of the dark one |
| `?t=0.55` | Start at a time of day (0 noon · 0.55 Long Gold · 1.0 dusk · 1.15 night) |
| `?nohud` | No menu, no HUD (clean frames) |
| `?shot=mirage` | Fixed hero shot (`mirage`, `mikro`, `tideline`, `seawall`, `dusk`, `chase`, … see `src/debug/shots.ts`) |
| `?nopost=ao,atm,hal,grade` | Switch off individual post passes |
| `?tm=agx` | AgX tone mapping instead of Neutral |
| `?strip=buildings,streets,…` | Skip world dressing passes (perf debugging) |
| `?timing` | Log boot timings to the console |
| `?calm` · `?large` | Reduced motion · large type |

## Repo layout

```
src/
  core/      palette, rng, input, state.ts (the sim ↔ UI contract + event bus)
  render/    renderer + post stack, print grade, atmosphere, sky, time of day, weathered() material, cameras, plume
  world/     seabed, city layout and dressing, ships, cars, characters, NPCs, the city's personality
  physics/   Rapier world, static colliders, seabed trimesh
  sim/       vehicle, traffic, heat/pursuit, missions (data + runner), activities, sea marks, on foot, props
  ui/        loading sheet, menu, HUD, briefs and subtitles, minimap, map, log book, pause and settings
  audio/     synthesised engine, tyres, wind, impacts, ambient bed
  debug/     hero shots
scripts/     screenshot harness, gameplay test benches, asset pipeline (scripts/assets/)
assets/      prompts, style, anchor plates for image generation
public/generated/  generated images + manifest.json (prompt, model and critic scores per image)
planning/    the plans the agents wrote and the merged build plan
docs/        AI workflow, assets, every critic and player review round
```

## Docs

- [`ARCHITECTURE.md`](ARCHITECTURE.md): boot, frame loop, modules, render pipeline, physics, missions as data
- [`docs/AI_WORKFLOW.md`](docs/AI_WORKFLOW.md): how AI agents planned, built, reviewed and illustrated it, with every critic score
- [`docs/AI_ASSETS.md`](docs/AI_ASSETS.md): the image pipeline (Claude SVG + critic, procedural, Codex) and every asset's prompt
- [`planning/`](planning/): art direction, game design, characters, world personality and the merged build plan
- [`docs/review/`](docs/review/): every design-critic and player-review round, with screenshots

## Known limits

- **Desktop only.** It needs keyboard or gamepad and WebGL2. There are no touch controls. Graphics presets (`?q=low`) and dynamic resolution keep slower laptops playable.
- **No photographic image model.** The game's images are drawn by Claude, as SVG scored by a Claude critic or as procedural code. An optional Codex provider can regenerate them as raster images.
- **No recorded audio ships.** The score, Filmi FM and every sound effect are synthesised in WebAudio, and the narrator is the browser's own speech voice, so it sounds different on each OS. Retro 90s needs a network connection (it is YouTube's embedded player).
- **Simplified scope.** There are no weapons (by design: ramming and spin-outs instead). The city is one ~700 m core plus the Floor. There's no save game.
- **No automated test suite.** Scripted Playwright runs in `scripts/` were used for verification instead.
- **The first load compiles every shader up front**, behind a loading sheet, so it takes a few seconds before the menu.

## Credits

All code, geometry and images were produced for this project by Claude agents. Typefaces: Sofia Sans Extra Condensed, Old Standard TT and Martian Mono (SIL Open Font License), via Fontsource. Libraries: three.js, postprocessing, N8AO and Rapier (MIT / Apache-2.0).

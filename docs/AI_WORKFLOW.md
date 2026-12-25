# How AI built MIRAZH

The brief asked for "a simplified version of a gaming application similar to GTA", with the emphasis on the AI used to build it. This is the record of how that went: which agents did what, how they were coordinated, how quality was enforced, and what went wrong. Every artefact named here is in the repo. The git history (`git log`) is the minute-by-minute record: the first commit, a grey box with a drivable car, landed on 20 Dec at 16:37, and the playable game with four missions was committed about 28 hours and 61 commits later. On day 3 (22 Dec), ten agents worked at once, landing quality presets, a salt squall, a fifth mission, side activities, a Claude-driven image pipeline and a gamer-first cut of every screen (§7). From the evening of day 3 into day 4 the work turned to the opening: a narrated, illustrated prologue, a live-synthesised score, a car radio, the Nishita Bridge job and the cinema street, all driven by the user's direction as a player (§8). At the time of writing the history is 125 commits.

Models: **Claude Opus** for the lead and the builder agents, and **Claude Fable** for the screenshot critics and player reviewers. Every line of code, every mesh and every image was produced by Claude agents. The human set direction, approved decisions and pressed commit.

| Round 1 (20 Dec, evening) | Round 8 (21 Dec, evening) |
|---|---|
| ![Mirage Run, round 1](review/round1/world/mirage.png) | ![Mirage Run, round 8](review/round8/world/mirage.png) |

*The same hero shot, "The Mirage Run", before and after the critic loop: the hexagon ground is gone, there are real hulls, staged foreground, contact shadows and a regraded print. The left frame is what the critic called "hexagon-grid ground, blown out near-white".*

---

## 1. Planning: three agents, one merge

Three planning agents ran in parallel. Each had a narrow brief and none saw the others' output:

| Agent | Output | Size |
|---|---|---|
| Art director | [`planning/01-art-direction.md`](../planning/01-art-direction.md): three concepts with one committed, palette, lighting keys, post stack in order, four signature shaders, camera language, UI system, asset prompts, hero shots, risks | 38 KB |
| Game designer | [`planning/02-game-design.md`](../planning/02-game-design.md): core loop, driving targets, heat and pursuit, five missions, a five-minute demo script, MUST / SHOULD / COULD / CUT tiers | 43 KB |
| Technical architect | `03-architecture.md` (superseded by [`ARCHITECTURE.md`](../ARCHITECTURE.md)): stack, runtime architecture, image and video model API research, AI coding workflow, schedule | 43 KB |

They disagreed. The designer pitched *Saffron Heat*, a monsoon port at night. The art director had explicitly rejected "rainy city at night with glowing signs" as one step from the AI default, and recommended **Mirazh**: a brutalist resort-port in hard daylight whose sea has receded four kilometres. The architect chose WebGPU for wet-road reflections. The lead agent merged all three into [`planning/00-build-plan.md`](../planning/00-build-plan.md), a one-page decision table. It kept the art director's world and the designer's gameplay bets (no guns, rally pace notes instead of a GPS line, time of day advancing with mission progress), re-staged in Mirazh, and switched the renderer to WebGL once daylight removed the need for screen-space reflections. Where 00 is silent, 01–03 still stand.

Later, when the user asked for characters, NPCs, a minimap and more personality, the same pattern produced two short contracts: [`planning/04-characters-spec.md`](../planning/04-characters-spec.md), which fixes the exact TypeScript API between the world, gameplay and UI agents, and [`planning/05-world-personality.md`](../planning/05-world-personality.md).

### The art-direction method

The process follows the Lenny's Newsletter guest post on turning your AI into a world-class designer ([lennysnewsletter.com/p/how-to-turn-your-ai-into-a-world](https://www.lennysnewsletter.com/p/how-to-turn-your-ai-into-a-world); the planning docs credit it to Anshu Chimala, Sep 2026). `00-build-plan.md` adopts five techniques from it:

1. **Seed strings for exploration.** Shell-generated random strings are fed to the model as the seed of each variant direction, so it can't converge on its default answer. The seed runs themselves weren't kept in the repo. What survives of the exploration is the three concepts in `01-art-direction.md` §1 (Sodium Monsoon, Misregistration, Mirazh) and the reasons two were rejected.
2. **Push past the default with a ban list.** `01-art-direction.md` §0 opens with the things models reach for first and a replacement for each: neon night city becomes daylight, glassmorphism becomes printed paper, Inter and Orbitron become Sofia Sans Extra Condensed, Old Standard TT and Martian Mono, the wide FOV that widens with speed becomes a fixed 35° telephoto, chromatic aberration becomes halation and grain, and baked AI text becomes text typeset in code. `CLAUDE.md` makes the list binding on every agent.
3. **A separate, screenshot-only critic** (section 4).
4. **Player reviewers** (section 5).
5. **Subtract at every gate.** `CLAUDE.md`: "If a detail does not say 'the sea left', cut it." Critiques were often applied as removals: shared paper stock dropped, microtype deleted, the HUD cut down to two pieces of paper.

The single thesis, *The sea left. The city stayed.*, did more work than any rule. Every agent could test a detail against it, and the world-personality pass (sea marks painted with the years the water left, a ferry office where every departure is CANCELLED, a dry fish fountain) came straight out of it.

## 2. Building: parallel agents, file ownership, one rulebook

The lead agent (Opus) wrote the rendering core and the grey-box world (commit `124bea1`), then split the work across parallel builder agents in **one working tree**:

| Agent | Owns |
|---|---|
| Lead | `src/render/*` (post stack, atmosphere, sky, time of day, plume), `src/world/terrain.ts`, integration in `src/main.ts`, the critic loop, commits |
| World artist | `src/world/*` (buildings, streets, murals, landmarks, sea edge, ships, characters, NPCs, personality), `src/render/weathered.ts`, hero shots |
| Gameplay engineer | `src/sim/*`, vehicle meshes: driving feel, traffic, heat and pursuit, missions, on foot |
| UI designer-engineer | `src/ui/*`, `index.html`: HUD, cards, menu, chart, minimap, log book, settings |
| Asset pipeline engineer | `scripts/assets/*`, `assets/*`, `public/generated/*`, `docs/AI_ASSETS.md` |
| Player reviewers and critics | read-only. They write only to `docs/review/` |
| *Day 3 additions* | a render agent (`quality.ts`, `weather.ts`, night sky, `audio/ambient.ts`, code splitting), a second gameplay round (M4, activities, sea marks, pedestrians, juice), a world builder (`floor.ts`, `skyline.ts`), a characters agent, an assets agent (the Claude provider), and a docs agent (this file) |

The rulebook is [`CLAUDE.md`](../CLAUDE.md). `AGENTS.md` is a symlink to it, so any agent CLI reads the same file. It's 30 lines:

- the hard rules: original IP, the ban list, palette-only colours, `weathered()` on every static mesh, three fonts
- the stack and the world axes
- "verify visually — always", with the exact screenshot commands
- the coordination rules:
  - only edit the files your brief says you own
  - `src/main.ts` is shared, so keep edits there to small, tagged integration calls (`// UI:`, `[gameplay]`, `LEAD:`, all visible in `main.ts` today)
  - never revert someone else's change
  - don't commit, because the lead commits

The contract that made this work is [`src/core/state.ts`](../src/core/state.ts): one plain `state` object and one event bus. The sim writes and the UI reads, and fields are added, never renamed. Each field carries an ownership tag in its comment (`(sim)`, `(ui, optional)`, `(sim, spec 04)`), so the gameplay and UI agents could extend it at the same time, and the UI could ship a feature that degrades gracefully before the sim side existed. See [`ARCHITECTURE.md`](../ARCHITECTURE.md#sim--ui-contract-corestatets).

Commits were landed per pass, per agent, and their messages read as a changelog: `World round 4 + perf: … triangles 6.3M→~1M`, `UI round 5: honest archive provenance …`, `Gameplay final round: …`.

## 3. Giving agents eyes

An agent can't judge a game it can't see, so the first commit already included a screenshot harness.

- [`scripts/shots.mjs`](../scripts/shots.mjs) drives real Chrome (the Metal GPU, not headless SwiftShader) through Playwright. It loads fixed hero shots from [`src/debug/shots.ts`](../src/debug/shots.ts), each with a camera, a time of day and a car position, and writes PNGs. The agents iterated on those five frames like stills.
- `window.__game` exposes `shot()`, `setTime()`, `teleport()`, `drive()`, `state()` and `perf()`. `window.__sim` adds an autopilot. Agents script drives, pursuits and missions with them, and look at the result.
- Gameplay was tuned with numbers as well as screenshots:
  - `drive-test.mjs` logs 0–100 km/h, top speed and braking per vehicle class
  - `wedge-test.mjs` drives into every kind of street furniture at 20 and 50 km/h
  - `mission-run.mjs` and `playthrough.mjs` play the missions, the latter from the real menu with no skips
  - `soak.mjs` tours every district at three times of day and logs errors, fps and falls through the world

## 4. The screenshot-only critic loop

[`docs/review/critic-prompt.md`](review/critic-prompt.md) is a fixed prompt, reused verbatim. Each round, a **fresh** critic agent (Fable) sees only PNGs: no code, no previous critiques, no knowledge of how the game was made. It names the aesthetic it sees, describes how a top studio would execute that exact aesthetic, lists the gaps (object, region, value, what it should be), penalises anything that "looks obviously AI-generated or default", scores out of 10 and ranks the top five fixes by impact per hour. The stop rule (≥ 9/10, or a capped number of rounds) is deliberately **not** in its prompt, and the implementer never writes the rubric.

World and UI were critiqued separately. Each round's critique is saved next to its screenshots in `docs/review/round*/`.

**World (hero shots)**

| Round | Mirage | Mikro | Tide Line | Sea Wall | Dusk | Chase | **Set** |
|---|---|---|---|---|---|---|---|
| 1 | 6.5 | 6.5 | 4 | 5.5 | 5 | 6.5 | **5.5** |
| 2 | 6 | 6.5 | 4.5 | 6 | 5 | 6.5 | **5.5** |
| 3 | 6.5 | 6 | 3.5 | 6 | 5 | 6.5 | **5.5** |
| 4 | 7 | 6 | 5.5 | 6.5 | 4.5 | 6.5 | **6** |
| 5 | 6.5 | 6 | 5.5 | 5.5 | 4.5 | 6.5 | **6** |

**UI (port-paperwork screens)**

| Round | Menu | HUD | Cards (brief / result) | Chart | Archive | Pause | **Set** |
|---|---|---|---|---|---|---|---|
| 1 | 8 | 6 | 7 / 7.5 | blank (bug) | 6.5 | 7 | **6.5** |
| 2 | 8.5 | 5.5 | 6 / 6 | 7.5 | 7.5 | 7 | **6.5** |
| 3 | 8 | 6 | 7 / 7 | 7.5 | 6.5 | 7.5 | **6.5** |
| 4 | 8.5 | 6 | 7.5 | 7.5 | 6 | 6.5 | **7** |
| 5 | 8 | 6 | 6.5 / 6.5 | 8 | 6.5 | 5.5 | **7** |

Rounds 6–8 are capture rounds: the round-5 world and UI final passes, the night mode and world-personality pass (round 7), and the refreshed hero set including three night frames (round 8). Their screenshots are in `docs/review/round6–8/`, but no scored critique was saved for them. Round 9 captured a fresh critic set on day 3 (`docs/review/round9/critic/`, including the menu, the HUD while driving and the street spawn at four times of day), and the start of two player sessions. No written scores for round 9 are saved in the repo.

What the critic changed, by example:

- **"The hexagon-grid ground is the worst offender"** (world round 1). The seabed shader was rewritten as domain-warped, multi-scale Voronoi crust with salt pans, drift sand, damp zones, tyre tracks, and later a fine crack network with salt rims (`6aba628`, `25879f6`, `fc61456`).
- **"Monochrome orange wash … this is sepia"** (world round 2). The grade was redone: less warm tint, teal-green shadows, protected cobalt and sulfur (`6aba628`, `a5b5543`).
- **"Four identical cranes", "no human trace"** (world round 3). The cranes were varied, including one collapsed jib, and gulls, laundry, weeds and fishermen were added (`805e1dc`, `fdffbca`).
- **"Every surface the same cream card"** (UI round 1). The UI moved to four distinct paper stocks, an 11 px type floor and a HUD re-ranked to two objects (`3b88905`, `167cded`).
- **"Archive reads as a build log"** (UI round 4). The provenance stayed honest (provider and model per plate) but dropped the apologetic phrasing.

The scores plateaued at 5.5–6 (world) and 6.5–7 (UI). Following the article's "cap iterations" rule, the lead declared round 5 final for both and did one last subtract-and-fix pass from the round-5 list.

## 5. Player reviewers

[`docs/review/player-prompt.md`](review/player-prompt.md) gives a separate Fable agent a persona (an open-world veteran, an indie and art-game player) and a URL, and nothing else. The reviewer writes its own Playwright script, presses real keys, takes screenshots every few seconds and looks at them, and reports as a player: first 30 seconds, best moment, what felt cheap or broken, whether it would share a screenshot, driving feel, and a score. It may not read the source.

| Round | Veteran | Indie | Headline |
|---|---|---|---|
| 1 | **3** | **4** | The build was broken (see §7). Menu, chart and paper UI 9/10 regardless. "F takes the nearest car, not the mission car." No pursuit in 40 minutes. |
| 2 | **6** | **6.5** | "Art direction 9, game underneath ~4." No police in 25 min, street furniture snags the car dead, the M2 timer is too harsh, no retry. |
| 3 | **6.5** | **6.5** | Best moment: Old Anzor on the sea wall: *"The fish left first. The water went after them, out of politeness."* Pursuit has no teeth, timers start under the briefing card, on-foot camera is lazy. |

The critic's scores barely moved. The player scores doubled, because players found what screenshots can't show: a car that wedges on a kiosk, a timer that starts under a briefing card, a compass that points through walls. Concrete changes that came straight from player reports:

- **Reckless driving raises heat and a pursuit starts within five minutes.** Patrols box you in, with three roles (rammer, side squeeze, cut-off), spin-outs and impounds (`8b09346`, `a745818`).
- **Small props are breakable or drive-through**, and `wedge-test.mjs` now guards it (`a745818`, `d10e3b8`).
- **Missions:** the brief waits for Enter and timers start on `brief:ack`, there's retry after VOID, checkpoints, a visible tide-gauge beacon, and the objective completes when the wheels touch salt, not at a hidden point 70 m out (`d406451`, `d10e3b8`).
- **The take prompt names the car** ("F · TAKE THE APRICOT ESTATE"), and M0 now starts on foot beside a broken sedan with a distinctive two-tone estate up the road (`d10e3b8`).
- **The compass follows the road-graph route waypoint** instead of the straight-line bearing (`4df2d4f`).
- **Night became playable**, because both players found it muddy: Moon Salt with a moonlit key light and silver salt, brighter lamp pools, headlights (`c2c1b2e`, `d7dd656`).
- **Feel:** synthesised engine, tyres and impacts, camera occlusion, distinct car classes, a handbrake that drifts instead of pivot-stopping.

## 6. The asset pipeline, with its own critic

Every 2D image in the game (six mosaic murals, the menu posters, billboards, six portraits, the chart paper, the horizon band) comes out of one script, [`scripts/assets/generate.mjs`](../scripts/assets/generate.mjs):

- **Prompts are data** in `assets/prompts/*.json`, and the style suffix, palette and finishing parameters live once in `assets/style/style.json`.
- **Providers are pluggable**, under `scripts/assets/providers/`.
- **Every output gets the same finishing pass** (`lib/finish.mjs`: palette pull, teal shadows, ink blacks, grain), so images from different makers sit in one world.
- **Every image is recorded** in `public/generated/manifest.json` with its prompt, model, every attempt's score, cost and the critic's notes. (An in-game Archive used to show this. It was cut on day 3, see §7.)

Details are in [`docs/AI_ASSETS.md`](AI_ASSETS.md), which the asset agent owns.

What actually happened: the first provider was the Codex CLI image tool on a ChatGPT subscription. Its login token expired on the build machine, and there's no OpenAI key, so on days 1–2 every image was **procedural**: code-drawn by Claude (litho-press posters, an SVG-to-tile mosaic re-lay, silhouette portraits, a chart computed from the real seabed height field). On day 3 the default became Claude itself.

The default provider is now **`scripts/assets/providers/claude.mjs`**, which runs a critic loop inside the asset pipeline:

```
author (headless Claude, no tools) ──► self-contained SVG ──► validate ──► rasterise (sharp)
   ──► texture stage (litho plates / mosaic tiles / haze) ──► shared finishing pass ──► PNG
   ──► critic (a second headless Claude, Read tool only, looks at the PNG) ──► JSON {score, problems, fix}
   ──► revise the best SVG with the critic's fixes … until score ≥ 7 or 3 attempts
```

- The critic scores against the art direction: 7 = ship, 9 = portfolio. Any banned element (glyph-like marks, neon, gradients) caps the score at 4.
- The best attempt wins, and every attempt's score and critique are recorded.
- The procedural version of each asset is scored by the same critic, and the Claude SVG replaces it only if it scores higher.
- It runs on the Claude Code CLI login (`claude -p`, no API key). A semaphore caps the concurrent headless calls (`CLAUDE_CONCURRENCY`, default 1), because other agents share the machine.

The first run's results (22 Dec, the thirteen images that were redrawn first), as recorded in `public/generated/manifest.json` at the time (model `claude-opus-5-6`). The cost is the authoring calls the manifest logs:

| Asset | Claude attempts (scores) | Kept | Procedural scored | Cost |
|---|---|---|---|---|
| Billboards: resort, sardines, ferry-line, sanatorium | 8 · 8 · 8 · 8 (first try each) | Claude | 5 · 3 · 4 · 4 | $0.82 |
| Poster "then" / poster "now" (menu) | 8 / 8 | Claude | 5 / 6 | $1.07 |
| Horizon band | 6 → 7 | Claude | 4 | $0.57 |
| Mural: The Ferry Sun | 8 | Claude | 6 | $0.21 |
| Mural: The Lighthouse | 7 | Claude | 6 | $0.22 |
| Mural: The Shoal | 6 → 6 → 7 | Claude (7, tie with procedural 7) | 7 | $1.06 |
| Mural: The Diver | 6 → 6 → 6 | Claude (6 vs 5) | 5 | $0.83 |
| Mural: The Anchor | 6 → 7 | Claude | 6 | $0.51 |
| Mural: The Tide Clock | 7 | Claude | 4 | $0.23 |
| Six portraits · the chart · the palette card | n/a | procedural (the chart is computed from the seabed) | n/a | n/a |

The authoring total for those thirteen images was about **$5.53**. The flat graphic pieces (billboards, posters) cleared the bar on the first try. The mosaics struggled: the critic said of *The Diver*, "the fish and the diver's head dissolve at this tile size", and three revisions didn't fix it. Small figures in a coarse tile grid are a hard brief for SVG.

**Where it ended up.** The six portraits followed, then the menu posters were redrawn dark, then thirteen prologue plates and the cinema hoardings. The manifest now holds 35 Claude-drawn images: 4 billboards, the horizon band, 2 menu posters, 6 murals, 6 portraits, 13 prologue plates and 3 cinema hoardings. Their median kept score is 7/10, against a median of 4 for the procedural versions the critic scored. Every attempt the manifest records costs **$34.10** in authoring calls. The git-ignored call log (`assets/raw/claude/calls.jsonl`, author and critic calls since the portrait run) adds up to 141 headless calls and **$45.85** at list price. The prologue plates were the expensive part, at $22.34 for thirteen, because most of them were redrawn two or three times as the story changed.

The pipeline grew three features on the way, each because of a direction from the user:

- **Rubric lines per asset.** A prompt file can append its own criteria to the critic. The prologue and menu posters add *APPEAL / EXAGGERATION* ("a striking, different world… bold exaggerated scale") and *EMOTION*, after the user found the plates correct but flat. The cinema set adds *HOARDING* and *DRAMA* ("does it scream blockbuster melodrama from across a street?"). `scripts/assets/rescore.mjs` re-scores the shipped images against a new line without regenerating them, which is how the plates that needed redrawing were found.
- **Moods.** `dark` (teal-black, slate, oxblood and bruised ochre inks, plus a critic line that caps bright or cheerful images at 5) came from the user's "darker and grotesque, too yellow and bright". `hoarding` allows hot inks in large areas and one painted title, the only written exception to "no text in generated images".
- **Parallel runs.** Several generate runs can now share one manifest: each write re-reads the file and keeps the entries it didn't touch, so two agents drawing different plates don't erase each other.

Per-asset scores, prompts and costs are in [`docs/AI_ASSETS.md`](AI_ASSETS.md).

## 7. Day 3: the gamer-first cut

On day 3 the human played the build and found it over-explained: too much text on screen, and copy explaining how the game was made, which no player cares about. The direction was to treat the user as a gamer and remove anything a player wouldn't miss. The human also asked for review evidence as screenshots rather than recordings, because a recording is a poor way to judge whether a frame actually looks right.

The agents had drifted there for an understandable reason. Every reviewer they had answered to (the critic, the original brief, `02-game-design.md` §7.3, which made provenance "a design feature") rewarded visible evidence of AI. The in-game Archive, the "plates made by machine" menu row and the explanatory captions were all that evidence, put where a player would trip over it.

What the UI agent changed (checkpoint `b108212` and commit `02b8053`):

- **The Archive and provenance view are removed**, along with the P key and the menu row. The build story lives only in these docs and in `public/generated/manifest.json`.
- **Briefs went down to one line.** M0's brief went from *"Your car is done: the clutch went on the hill. Walk to Teodor's estate, find the Corniche, and go down onto the Floor."* to *"Your car is dead. Take Teodor's estate down to the Floor."*
- **Dialogue became subtitles**, set word by word under the car. The result is a stamp with the money counted up. The controls card is twelve keys with one or two words each. The loading sheet has "four words on the page".
- **The HUD at rest is the minimap and a speed ticket.** Everything else appears only when it matters.
- **The menu went down to Depart, Controls and Settings.** Settings has Graphics, Night sailing, Reduce motion and Large type.

*Lesson:* agents write for the reviewer in front of them. A player is a different reviewer, and a human playing the game is the only one who catches "this is for the reviewer, not the player".

## 8. Days 3–4: story, score and street life, directed by a player

From the evening of day 3 the human stopped reviewing screenshots and played the opening over and over, giving one-line direction after each play. Agents turned each note into a commit, usually within the hour, and the commit messages record the direction. The pattern was the same each time: the agents produced something correct, and the human pushed it toward something felt.

**The story.** The prologue went through five versions in about six hours:

1. Four panels with an in-world epigraph (`91a8890`).
2. Eight sincere lines across four plates, so that it read like a story (`68b056e`).
3. One theme, greed drained the sea: the rivers sold to the cotton fields, water sold back by the bucket, the ledgers burned (`ecc88d6`).
4. Framed on the myth of Tantalus, with a thirteen-plate arc: the crime, the curse, the fleeing sea, the Authority, tonight, you. It closes on a Gita echo ("a man has a right to his work but never to its fruits") and the single word *Drive* (`3cfdd0f`).
5. Narrated aloud by the browser's speech voice, with a title drop after *Drive* (`4c34558`).

The epigraph changed three times: Franklin, then Homer's *Odyssey* XI, then Coleridge's "Water, water, every where, nor any drop to drink" (`246258b`). The user asked for it to be shown, not read (`75c6aa4`). Each new line needed a plate, so the asset pipeline drew or redrew plates in parallel with the writing. Plates p1–p4 were redrawn when the user asked for emotion rather than illustration ("the stricken old clerk", "a child's cap left on the cracked stone").

**The music.** The first cue was a desert epic with a throat-sung voice and a duduk-like reed (`1cf18bd`). The user's notes, in order, were: more sombre, a lament; the braam sounds distorted; replace the throat voice with a woman humming; it should climb with the story to a real climax; it must not drop out. Each became a commit (`a8f2e60`, `25e7857`, `1554981`, `c59e9ad`, `1b42bb7`). The drop-outs were the interesting one. The audio thread couldn't keep real time with a long convolution hall and many voices, so the graph was simplified until it could, and the scheduler learned to skip steps it had missed instead of bursting them out late. Then a car radio arrived (`c05bb23`): an original, endlessly generated filmi station, an official YouTube embed of a label's 90s playlist (the player stays visible, per YouTube's terms), and a git-ignored folder for the player's own tapes.

**The text, gamer-first again.** Mission text was rewritten in plain words: "Get in Teodor's orange car", "Ram claw 2 of 3", "Shake off the police cars chasing you". M1 became a concrete set piece the user could picture: break the three claws on Nishita Bridge and drop it on the Authority's salt barge (`8796d82`).

**Defaults, set by playing.** Night became the default after a play, then day came back as the default two hours later, with night on L (`e442a27`, `d24a8ec`). Walking felt too slow, so the default became a jog with Shift to sprint, and it was made camera-relative (`10d3b09`, `e442a27`).

**Street life.** The user asked for a town that feels lived in, with a Lucknow flavour: a cinema with hand-painted Bollywood hoardings, a Tunday Kebab stall, and people called Raju, Salman, Shahrukh and Robert to talk to (`80d2fb9`). The posters are original art: faceless silhouettes, no real likeness and no copy of a real poster. After playing it the user had three notes. One invented title read as a little vulgar, so it was removed and replaced with homages to *Sholay* and *3 Idiots* (a third, *Main Prem Ki Diwani Hoon*, was dropped as non-essential when its art stalled at 6/10), with posters in more places. The kebab stall was hard to find, so a second one went on the first avenue. Esc didn't visibly open the options, so the pause notice became a solid card above the HUD (`25b2e6b`).

**The name.** On day 3 the game was briefly renamed twice, to *Patna Heights* and then *Lucknow Ghoul*, and on day 4 it went back to **MIRAZH**. The rename touched only strings (menu wordmark, title drop, story, chart, page title), so each rename was a one-commit change.

*Lesson:* a critic agent can tell you a frame is well made. Only a person playing it can tell you a line is flat, a drum sounds dirty or a poster is in poor taste. The agents were fast enough that the human's notes became the loop.

## 9. Failures and lessons

- **A broken shader was committed, and the city vanished for the first player round.** A half-written façade shader was committed with a landed pass, "so the city never rendered" (`round1/players/findings.md`). Both player reviewers in round 1 played that build and scored 3 and 4. Their reports were still useful, because the menu, chart and seabed still drew and many findings didn't depend on the city. *Lesson:* look at a screenshot of the integrated build before every commit, not just each agent's own frames, and freeze a build before handing it to reviewers. Later in the day the lead added `scripts/soak.mjs`, which tours every district at three times of day and logs console errors, page errors and falls through the world.
- **The critic flip-flopped.** UI round 2 asked for pins, clips and 4–6 px hard drop shadows. Round 3 asked for "all drop shadows, tilts, paperclips" to be removed. Round 4 wanted print imperfection back. A fresh-context critic has no memory, which is the point, but it also means the critic can't be the only judge. *Lesson:* the human and lead keep a written tie-breaker. Here it was art direction §2.7 (flat ink, hard edges), and the decisions are noted at the bottom of `round3/ui-critique.md` to `round5/ui-critique.md`.
- **Critic scores plateau.** World 5.5 → 5.5 → 5.5 → 6 → 6. Each round fixed the named gaps, and the next fresh critic found new ones at the same altitude. *Lesson:* cap the rounds (the article says so), and put the remaining time where the scores were moving, which was gameplay and the player loop.
- **HMR broke screenshot runs.** With five agents editing one tree, Vite hot-reloaded the page in the middle of a Playwright run, so shots captured half-reloaded scenes or timed out. Two fixes: `shots.mjs` retries across hot reloads, and [`scripts/vite.nohmr.config.mjs`](../scripts/vite.nohmr.config.mjs) serves a second dev server on :5179 with HMR off for scripted runs.
- **Shader artefacts that only a critic sees.** The first grain used a sine hash and produced moiré (`00de01e`, fixed with a PCG hash). The first halation stacked stepped copies, which showed up as red horizontal streaks at dusk (world round 2, fixed in `66c7132`). Neither was visible in the code review, and both were obvious in a PNG.
- **"It renders" isn't "it works".** `CLAUDE.md` has said "Look at them before claiming anything works" since its first version, and the reviews still caught broken states that no agent had reported: a blank chart, a district card stacked under a VOID form, an archive modal with "PLATE MISSING" (UI round 1). The fresh-eyes reviewer is what catches these.
- **Ten agents can hang one laptop.** On day 3, ten agents each running Vite, headless Chrome and their own test scripts made the machine hang. Two fixes: [`scripts/with-browser-lock.sh`](../scripts/with-browser-lock.sh) now serialises every Chrome run across agents, and the Claude asset provider caps its concurrent headless calls (now one by default). Parallelism is bounded by the machine, not by the number of agents you can spawn.
- **An orphaned headless browser ran for two days.** A scripted Chrome run was left behind when its agent stopped, and it kept running in the background, holding memory, until the user asked why the laptop was so slow. The browser lock didn't help, because it serialises launches and can't see a browser whose script has already exited. *Lesson:* close the browser in a `finally`, and check for stray headless Chrome processes when a shared machine slows down, before blaming the game.
- **External tools fail.** Codex's login expired and there was no image-model API key. Because the pipeline was provider-agnostic from the first commit, the game never waited on either: procedural stand-ins shipped, Claude became the default image author, and the manifest says honestly what made each image.

## 10. Build time vs runtime

**Where an LLM sits at build time vs runtime.** All writing (NPC lines, briefs, the ferry board, the sea-mark inscriptions) was authored by Claude at build time and ships as code and data, so the game runs offline with no keys. A hosted LLM could take the same role. Nothing in the runtime depends on a model being reachable.

## Screenshots

| | |
|---|---|
| ![Mikro at Long Gold](review/round8/world/mikro.png) | ![Night on the Floor](review/round8/world/night-floor.png) |
| ![The chart](shots/readme/chart.png) | ![Pursuit HUD](shots/readme/hud-pursuit.png) |

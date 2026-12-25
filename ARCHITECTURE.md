# Architecture

MIRAZH is a single-page TypeScript app with no server. Three.js 0.187 (`WebGLRenderer`) draws the world, pmndrs `postprocessing` and N8AO handle post, Rapier 0.21 (WASM, `@dimforge/rapier3d-compat`) runs the physics, a plain-DOM layer draws the interface, and Vite bundles it all into static files. There's no game engine, no UI framework and no ECS. It's about 20k lines of TypeScript across 81 modules. The renderer and post chain and the Rapier WASM load as separate chunks (dynamic `import()` in `boot()`), fetched in parallel while the loading sheet is up.

Every claim below was checked against the source. File and line references are to `src/` unless noted.

```mermaid
flowchart LR
  subgraph core
    input[input.ts<br/>keyboard · gamepad · harness override]
    state[(state.ts<br/>GameState + bus)]
    palette[palette.ts · rng.ts]
  end
  subgraph sim["sim (60 Hz fixed step)"]
    vehicle[vehicle.ts<br/>Rapier raycast car]
    gameplay[gameplay.ts<br/>orchestrator]
    traffic[traffic.ts]
    heat[heat.ts<br/>Harbour Authority]
    missions[missions.ts + missionData.ts]
    onfoot[onfoot.ts<br/>character controller]
    extra[activities · seamarks · peds<br/>quarry · juice · sfx]
  end
  subgraph world["world (built once at boot)"]
    city[city.ts → buildings · streets · murals<br/>landmarks · seaedge · debris · people<br/>personality · floor · skyline · npcs · cinema]
    nishita[nishita.ts<br/>Nishita Bridge, M1]
    terrain[terrain.ts seabed + brine pools]
    ships[ships.ts]
    car[carMesh.ts · characters.ts]
  end
  subgraph render
    renderer[renderer.ts post stack]
    weathered[weathered.ts shared material]
    tod[timeOfDay.ts · sky.ts · atmosphere.ts]
    cams[cameraRig.ts · onFootCam.ts · plume.ts]
    qw[quality.ts presets · weather.ts squall]
  end
  physics[physics/physics.ts<br/>Rapier world + static colliders]
  ui[ui/*<br/>loading · menu · prologue + narrator · HUD · cards<br/>minimap · chart · log book · pause/settings]
  audio[audio.ts · ambient.ts<br/>score.ts · radio.ts]

  input --> sim
  sim -- writes --> state
  state -- reads + bus events --> ui
  ui -- "mode, paused, bus: brief:ack, dialogue:next" --> state
  world --> physics
  world -. uses .-> weathered
  sim --> physics
  sim --> cams
  tod --> renderer
  state --> audio
  ui -- "prologue: score cues, duck under narrator" --> audio
```

## Module map

| Folder | Responsibility | Key files |
|---|---|---|
| `src/core` | The only allowed colours, seeded RNG and noise, input, and the shared state and event bus | `palette.ts`, `rng.ts`, `input.ts`, `state.ts` |
| `src/render` | Renderer and post stack, quality presets, the shared weathering material, sky, time of day, depth atmosphere, the salt squall, salt plume, chase and on-foot cameras, sodium light pools | `renderer.ts`, `quality.ts`, `grade.ts`, `atmosphere.ts`, `weather.ts`, `weathered.ts`, `timeOfDay.ts`, `sky.ts`, `cameraRig.ts`, `onFootCam.ts`, `plume.ts`, `lightPools.ts` |
| `src/world` | Everything static, built once: the seabed height field and brine pools, the city layout and its dressing passes, the dressed Floor (buoyed channels, fleet, lido, liner), Nishita Bridge (the M1 set piece), the Nazakat Talkies cinema with its film hoardings and the Tunday Kebab stall, district skyline silhouettes, ships, vehicle and character meshes, named NPCs | `terrain.ts`, `city.ts`, `nishita.ts`, `cinema.ts`, `buildings.ts`, `streets.ts`, `murals.ts`, `landmarks.ts`, `seaedge.ts`, `debris.ts`, `personality.ts`, `floor.ts`, `skyline.ts`, `decals.ts`, `glints.ts`, `ships.ts`, `ground.ts`, `life.ts`, `people.ts`, `npcs.ts`, `characters.ts`, `carMesh.ts`, `kit.ts`, `mats.ts`, `signs.ts` |
| `src/physics` | Rapier init, box colliders from world data, the seabed trimesh | `physics.ts` |
| `src/sim` | The player vehicle, traffic on the road graph, heat and pursuit (with roadblocks), the mission runner and mission data, the M4 quarry, side activities, sea marks, pedestrians reacting to cars, slide and close-pass scoring and car damage, on foot, props (pier jump, objective marker), sparks, gameplay sound cues | `vehicle.ts`, `gameplay.ts`, `traffic.ts`, `heat.ts`, `roads.ts`, `missions.ts`, `missionData.ts`, `quarry.ts`, `activities.ts`, `seamarks.ts`, `peds.ts`, `juice.ts`, `onfoot.ts`, `props.ts`, `fx.ts`, `sfx.ts` |
| `src/ui` | DOM overlay: the tide-gauge loading sheet, menu with intro and poster dissolve, the narrated prologue, HUD, briefs, subtitles and result stamps, minimap, chart (map with waypoints), log book, pause, controls and settings, the saved record, UI scaling and preferences | `ui.ts`, `loading.ts`, `menu.ts`, `prologue.ts`, `narrator.ts`, `coach.ts`, `hud.ts`, `cards.ts`, `minimap.ts`, `chart.ts`, `logbook.ts`, `record.ts`, `pause.ts`, `prefs.ts`, `paper.ts`, `manifest.ts` |
| `src/audio` | Synthesised engine, tyres, salt crunch, wind and impacts, an ambient bed (breeze, city hum, gulls by day, rigging and foghorn at night, squall gusts), the opening score, and the car radio. The game ships no sample files | `audio.ts`, `ambient.ts`, `score.ts`, `radio.ts` |
| `src/debug` | Fixed hero shots for the screenshot harness | `shots.ts` |

World axes: +z is south, toward the seabed. The sea wall face is at z ≈ 0–6. The city sits on land at z < 0, y = 0. The seabed (`SEABED` in `terrain.ts`) spans x −1800…1800, z 0…3600, at roughly y −6 to −9. Car forward is local +x. The old sea level, which sets the tide line on every object, is `WORLD.tide = -1.1` in `palette.ts`.

## Boot sequence

`boot()` in `main.ts` runs once:

```mermaid
flowchart TD
  A["start fetching chunks in parallel:<br/>import('./render/renderer') · import('./physics/physics') + RAPIER.init"] --> B[showLoading: tide-gauge sheet, step 0]
  B --> C[createRenderer: WebGLRenderer, shadow map, EffectComposer + passes]
  C --> D[sky dome, sun DirectionalLight, hemisphere light, faint FogExp2 · PMREM env scene · Quality]
  D --> E[await Rapier world · step 1]
  E --> F[buildCity: layout + dressing passes + Floor + skyline + NPCs · step 2]
  F --> G[light pools · static box colliders · buildSeabed → Rapier trimesh · step 3]
  G --> H[brine pools · ships + colliders · player sedan + Vehicle at 4, 1.2, −70 · Plume]
  H --> I[Input · ChaseCam with a Rapier ray occlusion probe]
  I --> J[createUI: menu unless ?shot / ?nohud · chart gets the city plan]
  J --> K[time of day 0.6 Long Gold, or ?t= / ?night · CarAudio · Squall · applyTod]
  K --> L[window.__game harness API · new Gameplay]
  L --> M["step 4: compileAsync each scene child → bus load:progress {stage:'compile', p}"]
  M --> N["quality.pick(?q= or a short GPU benchmark) → load:progress {stage:'warm'}"]
  N --> O[first frame · loading.done lifts the sheet · __game.ready after 600 ms]
```

The loading sheet (`ui/loading.ts`) shows the title and a thin tide-gauge loader whose water rises with each `loading.step(i)` and with the `load:progress` events, so the first thing a player sees is a drawing, never a blank canvas. `?timing` logs boot milestones (`[boot] physics`, `city`, `seabed`, `compiled`, `quality …`, `warm`). If boot throws, the stack trace is printed over the canvas.

## Frame loop

`frame()` in `main.ts`, in order:

```mermaid
sequenceDiagram
  participant RAF as requestAnimationFrame
  participant In as Input
  participant Sim as Vehicle + Gameplay
  participant W as Rapier world
  participant R as Render sync
  participant UI as UI
  participant C as Composer
  RAF->>In: sample() keys, gamepad, harness override
  Note over RAF: R reset · T advance hour · K squall · L night toggle
  loop while acc ≥ 1/60 (skipped while paused or in the menu)
    Sim->>Sim: car.step(input)  (no input while on foot)
    Sim->>Sim: gameplay.fixedStep (traffic, patrol AI)
    Sim->>W: world.step()
    W->>Sim: gameplay.postPhysics (NaN guard, fall rescue, impacts, contacts)
  end
  RAF->>R: advance time of day (holds at Long Gold and Blue Salt)
  R->>R: copy car body → mesh, wheels from suspension
  Sim->>Sim: gameplay.update (car take, missions, heat, traffic spawn, props)
  R->>R: plume emit + update · squall update (re-keys the light while it changes)
  R->>R: audio.update · squall gusts · ambient bed (cityness, night, on the Floor)
  R->>R: camera: shot cam › authored cut › on-foot rig › chase cam
  R->>R: sun + shadow box follow the camera focus
  R->>UI: mirror kmh, heading, player into state → ui.update()
  R->>C: composer.render()
  R->>R: dynamic resolution every 2 s, bounded by the quality preset
```

- The simulation runs on a fixed 60 Hz accumulator (`dt` is capped at 0.1 s). Rendering runs at display rate.
- The shadow box is 280 m square and centred about 85 m ahead of the camera, pulled 35 % toward the car. Near props always cast shadows without a cascade.
- Dynamic resolution: if the mean frame time over 2 s exceeds 21 ms, the pixel ratio drops by 0.15, down to the preset's `minPr`. Under 14 ms it climbs back, up to `min(devicePixelRatio, maxPr)`. On an auto-picked preset, `quality.watch()` steps the preset down once more if frames are still slow at the floor pixel ratio. Pixels go first, effects second.

## Sim ↔ UI contract (`core/state.ts`)

The simulation and the interface share one plain object, `state`, and one synchronous event bus. The rule is in the file header: the sim writes and the UI reads. The UI writes only `state.mode`, `state.paused`, `nightLock` (night sailing) and `waypoint` (the player's own mark on the chart, which the compass and minimap follow). Fields are added, never renamed, so several agents could extend the contract at once without breaking each other.

```mermaid
flowchart LR
  subgraph sim
    G[gameplay / missions / heat / onfoot]
  end
  subgraph state.ts
    S[(state<br/>cash · heat · heatPhase · kmh · heading · player<br/>objective: title, x, z, hint, wx, wz · paceNote<br/>district · missionId · missionTimer · tod<br/>vehicle · canTake · takeLabel · pursuers · pursuerPos<br/>airTime · onFoot · speakTarget · passenger · npcs<br/>seaMarks · activity · drift · nearMissChain · carHealth<br/>quarry · roadblocks · lead · waypoint)]
    B{{bus}}
  end
  subgraph ui
    U[hud · cards · minimap · chart · menu · pause]
  end
  G -- writes every frame --> S
  G -- emits --> B
  S -- read each frame --> U
  B -- subscribed --> U
  U -- "mode · paused · nightLock · waypoint" --> S
  U -- "brief:ack · dialogue:next" --> B
  B --> G
```

Bus events (`GameEvent`):

| Event | Emitted by | Consumed by |
|---|---|---|
| `mission:start {id,title,brief,portrait,speaker}` | missions | brief card (`cards.ts`), night-sailing hook (`ui.ts`) |
| `mission:complete {id,reward,note}` | missions | clearance certificate (the note says what was done) |
| `mission:fail {id,reason}` / `mission:retry` | missions | VOID form, "R · TRY AGAIN" |
| `checkpoint {id,index,title}` | missions | gameplay sound cues |
| `dialogue {speaker,text,portrait,seconds}` | missions, on foot (NPCs), heat (pursuit telegrams) | telegram slip |
| `dialogue:next` | UI (Enter) | on foot: next NPC line |
| `brief:ack {id}` | UI | missions: mission timers start only after this |
| `district:enter {name,subtitle}` | gameplay | enamel street plate |
| `heat:change {from,to}` · `spinout` | heat | sound cues. The HUD's signal plate reads `state.heat` and `heatPhase` |
| `impound {fine}` | heat | impound form, and missions (fails the job) |
| `impact {strength}` | gameplay | car audio thump, HUD, camera and juice effects |
| `car:swap {kind}` | gameplay | sound and juice effects |
| `jump {air,distance}` | missions | surveyor's tape stub in the HUD |
| `toast {text}` | many | telegram tape (`hud.ts`) |
| `seamark` · `drift` · `nearmiss` | sea marks, juice | punched stubs in the HUD, the saved record (log book), sound cues |
| `activity:start` / `activity:gate` / `activity:end` | activities | result stamp, HUD gate count, record of best times |
| `quarry:hit {hits,need}` | quarry (M4) | HUD |
| `ped:scare` · `ped:knock` · `roadblock` · `car:damage` | peds, heat, juice | sound cues and internal state |
| `load:progress {stage,p}` | `main.ts` (shader precompile) | loading sheet |
| `quality {level,auto}` | `render/quality.ts` | Settings ("Graphics") |
| `weather {kind:'squall',on}` | `render/weather.ts` | (available to listeners) |

## Rendering

### The post stack

Built in `render/renderer.ts` on a half-float HDR composer. Each pass can be disabled with `?nopost=ao,atm,hal,grade` to isolate it.

```mermaid
flowchart LR
  RP[RenderPass] --> AO[N8AO<br/>half-res, teal-tinted]
  AO --> ATM[Atmosphere<br/>depth height fog + sun in-scatter]
  ATM --> HAL[Halation<br/>red-orange highlight spread]
  HAL --> BT[Bloom + Tone mapping<br/>Khronos Neutral · ?tm=agx]
  BT --> PG[PrintGrade + SMAA]
  PG --> OUT[canvas]
```

| Pass | What it does | Why |
|---|---|---|
| **N8AO** | Screen-space AO at half resolution, depth-aware upsample, radius 3.2, colour `#2f4a52` | Contact and crevice darkening on box architecture. Tinted teal so shadows "go teal, never black" (art direction §2.3). `transparencyAware` is off, which saves two scene renders per frame. |
| **Atmosphere** (`atmosphere.ts`) | Reconstructs world position from depth. Exponential height fog plus distance fog, with sun in-scatter, aerial perspective (far layers paler and cooler) and a heat-shimmer mask for far, low pixels | The dust haze that thickens low over the salt is what makes a 3.6 km flat read as endless and the telephoto read as depth. Density thins at dusk (`setDensity`, `main.ts`). |
| **Halation** (`grade.ts`) | Spreads bright highlights into a warm red-orange fringe, sampled as a smooth rotated spiral | The film-print signature. An earlier stepped version produced banded red streaks that the critic flagged in round 2, and it was rewritten. |
| **Bloom + tone mapping** | Mip-map bloom with a high threshold (1.35), then Khronos Neutral (AgX via `?tm=agx`) | Only lamps, the sun disc and salt glare bloom. Neutral keeps the palette's hues. |
| **PrintGrade** (`grade.ts`) | Display-space print grade: protects cobalt and sulfur from desaturation, lifts shadows toward teal-green, creams highlights toward paper white, cyan crossover in the mids, S-curve with a soft toe, a "sunstroke" white-out uniform, optical vignette, luminance-weighted PCG-hash grain at 24 fps | The "faded 1970s colour print" look (ORWO, Ghirri). The grain uses an integer hash because the first sin-hash produced moiré (commit `00de01e`). |
| **SMAA** | Edge anti-aliasing | The WebGL canvas is created with `antialias: false`, since MSAA doesn't survive the composer. |

### Quality presets (`render/quality.ts`)

Presets exist so the live demo survives an unknown laptop. `?q=low|medium|high` forces a preset. Otherwise, after shader compile, boot renders a few composer frames at pixel ratio 1 (each forced to finish with a 1-pixel `readPixels`) and takes the median. Under 9 ms gets High, under 22 ms Medium, anything slower Low. The result is capped by the GPU name: software rasterisers get Low, Intel HD/UHD, Mali, Adreno and Apple GPU get Medium. Screenshot runs (`?shot=`) always use High. Settings → Graphics and `__game.setQuality()` switch live.

| Preset | Pixel ratio (start / max / min) | Shadow map | N8AO | Halation taps | Bloom | Far plane |
|---|---|---|---|---|---|---|
| High | 1.5 / 1.5 / 0.75 | 4096 | 16 samples, half-res | 28 | on | 9500 m |
| Medium | 1.0 / 1.25 / 0.7 | 2048 | 8 samples, half-res | 12 | on | 6000 m |
| Low | 0.8 / 1.0 / 0.6 | 1024 | off | off | off | 3600 m |

### `weathered()`: one material for the world

`render/weathered.ts` exports `weathered(opts)`, a `MeshStandardMaterial` extended through `onBeforeCompile`. `CLAUDE.md` makes it a hard rule that every static mesh uses it unless a written reason is given in the file. Such reasons are written into `characters.ts`, `murals.ts`, `signs.ts` and `ground.ts`. The material carries the world's visual grammar:

- **Tide line.** A white salt crust at one absolute altitude (`globalUniforms.uTide`), wobbled with noise, with staining and rust below it. Every hull, wall, crane leg and buoy shares the same line, so the missing sea is legible everywhere.
- **Dust** settles on up-facing surfaces. Large-scale **variation** and board-marked concrete **lines** are added on top.
- Options per surface family: `rust`, `streaks` (grime running down from edges), `bootTop` (antifouling paint below a ship's own waterline), `panels`, `ribs` (corrugation), `road` (asphalt cracks, tar, oil, sand, worn paint), `skin` (silicate brick or raw panel).
- **Procedural façades** (`facade: 1 | 2 | 3`): window bays, recessed balconies, curtains and reveals. Window lights come on in clusters with `uDusk` and `uNight`.
- `duskGlow` adds emissive that only switches on after dusk (lamp heads, kiosks).

Global uniforms (`uTime`, `uDusk`, `uNight`, `uTide`, `uSalt`) are shared by every instance and set once per frame from `main.ts`. The world is drawn with instanced or merged geometry per material (`world/kit.ts`, `world/mats.ts`), with distance culling and shadow-caster pruning. Commit `805e1dc` cut the scene from about 6.3M to about 1M triangles.

### Time of day and night

`render/timeOfDay.ts` interpolates keyed light states with `smoothstep`. `t` is the only clock:

| t | State | Sun elevation |
|---|---|---|
| 0.0 | White Noon | 68° |
| 0.3 | Late afternoon | 34° |
| 0.55 | **Long Gold** (hero light) | 15° |
| 0.78 | Sunset | 2° |
| 1.0 | **Blue Salt** dusk | −4° |
| 1.15–1.25 | **Moon Salt** night: the key light swings to the moon (az 150°, el 27°) | moon-lit |

Each key sets sun colour and intensity, hemisphere sky and ground, fog, sky zenith and haze, and exposure. `applyTod()` in `main.ts` pushes the sample into the lights, the atmosphere pass, both sky domes (scene and PMREM), the `weathered` globals, the grade and the plume. It rebuilds the environment map when `t` has moved more than 0.02.

Pacing: day is the default. The game boots at 0.6, in Long Gold, and drifts at 0.16 per 14 minutes. It holds at Long Gold (0.60–0.64), at Blue Salt (0.95–1.0) and at night (≥ 1.15). Missions push the clock with a `tod` action (the showpiece runs into dusk). `T` advances the hour, `L` toggles night and day (Settings → Night sailing does the same), and `?night` or `?t=` set the starting time. `?bright` drops the darker anti-hero grade for the older, lighter print. At night the sky adds stars, a moon disc and sodium skyglow. Lamp pools (`lightPools.ts`) fade in, and façade windows light in tungsten clusters.

### The salt squall (`render/weather.ts`)

A dust-and-salt storm rolls north off the Floor. It's bright, not brown: the dust is salt-white, lit warm from the sun side and cool on the shadow side.

- **Inside `applyTod()`**, `squall.modify()` thickens the haze, dims the sun to a pale disc and lifts the shadows.
- **In the atmosphere pass**, `setSquall()` streams the haze with the wind.
- **Two particle sets** draw the storm: grains blowing past the lens and lit curtains of salt.
- **The audio** adds gusts, driven by `audio.setSquall()`.

`K` toggles a squall, which rolls in or clears over a few seconds. `?squall` (or `?squall=0.6`) starts inside one. In normal play a squall arrives every 7–12 minutes and lasts 80–110 s. Auto-cycling is off for screenshot runs. Start and end emit `{type:'weather'}` on the bus.

### Cameras

- **Chase** (`cameraRig.ts`): a 35° telephoto that never changes FOV. Speed pulls it back and down. Yaw lag grows with speed so slides are seen from the side. A one-frame impact kick is the only shake. An occlusion probe (a Rapier ray against static colliders, extended by gameplay to vehicles and props) pulls the camera in along the boom when a wall would come between lens and car: it snaps in and eases out.
- **On foot** (`onFootCam.ts`): walking is camera-relative, as in any third-person game: W walks away from the camera and the character turns to face where she walks. A 40° lens, higher and further back, with mouse-drag orbit and the same occlusion probe.
- **Authored cuts**: gameplay can set `camOverride`, for example the side shot of the pier jump. Hero shots (`debug/shots.ts`) override everything.

### Salt plume

`render/plume.ts` draws instanced, camera-facing, sun-lit soft particles that live long enough for a chase to draw lines across the flat. `main.ts` emits them from the rear wheels on the seabed (or when sliding anywhere), spraying outward. Patrol cars emit lighter plumes through `gameplay.emitPlume`. The plume also shortens the Authority's line of sight.

## Physics

```mermaid
flowchart TB
  subgraph static[Static, built once]
    box[city + ships: fixed body, cuboid colliders]
    tri[seabed: trimesh from the displaced grid]
  end
  subgraph dynamic
    pv[player Vehicle: DynamicRayCastVehicleController]
    tr[traffic: kinematic → dynamic on contact]
    pa[patrols: Vehicle driven by AI DriveInput]
  end
  subgraph character
    kcc[on foot: kinematic capsule + KinematicCharacterController]
  end
```

- **Vehicle** (`sim/vehicle.ts`). The vehicle is a Rapier `DynamicRayCastVehicleController` on a dynamic body with explicit mass properties: a low centre of mass and generous roll inertia, so kerbs never flip it. CCD is on and there are 4 extra solver iterations. Rapier provides only suspension and a little friction, since `sideFrictionStiffness` is set to 0.02. Grip is computed by the game:
  - a direct acceleration curve and direct brakes
  - per-axle lateral scrub
  - speed-sensitive steering lock
  - yaw-rate tracking with about 60 % auto-countersteer on the handbrake
  - roll and pitch damping, air control, and auto-right after 1.5 s on the side or roof
- **Vehicle classes** (`SPECS`): six classes (`sedan`, `estate`, `van`, `trike`, `patrol`, `ceremonial`), each with its own mass, top speed, acceleration, grip, steering lock and handbrake behaviour. `scripts/drive-test.mjs` measures 0–100 km/h, top speed and braking per class.
- **Traffic** (`sim/traffic.ts`). Cars follow lanes on the road graph (`roads.ts`, right-hand traffic) and pick turns at junctions. They spawn and despawn in a ring around the player. They're kinematic until something touches them, then become dynamic and tumble for real. Cars tagged for missions never despawn.
- **Heat** (`sim/heat.ts`). Patrols are real raycast vehicles driven by an AI `DriveInput`. Far away they route on the road graph. Close in they chase directly with prediction, in three roles: rammer, side squeeze and cut-off ahead. Ramming a rear quarter spins a patrol out, and three spins retire it. At higher heat the Authority also stands roadblocks (`state.roadblocks`). You escape by breaking line of sight (the search phase) or by out-running them on the Floor.
- **Gameplay safety nets** (`gameplay.postPhysics`):
  - a NaN guard resets the car to its last good pose
  - a fall-through rescue puts the car back at the nearest ramp foot
  - impacts are detected from the player's velocity change, which feeds sparks, dents, audio and camera kick
  - an anti-wedge routine handles cars stuck on props
- **On foot** (`sim/onfoot.ts`). A kinematic capsule (radius 0.3, half-height 0.55) is driven by Rapier's `KinematicCharacterController`, with a 0.8 rad slope limit, 0.45 m autostep, snap-to-ground and sliding. The default pace is a brisk jog (4.8 m/s) and Shift sprints (8.5 m/s). E gets in and out. Near a named NPC (≤ 3 m), E speaks and Enter advances lines. A passenger NPC rides seated in the car.

## Missions as data

`sim/missionData.ts` is plain data. A mission has a title, brief, speaker and portrait, reward, certificate line, optional start time and start position, `next`, and a list of steps. Each step has a `kind`:

`reach · take · lose · slide · jump · talk · board · drop · chase · ram`

Each step can also carry `start` and `done` action lists, `timed` actions, `chatter` lines (fired after N seconds or within N metres), authored pace notes, and a `checkpoint` flag. Actions are a closed union: `say`, `heat`, `heatFloor`, `timer`, `addTime`, `tod`, `parked`, `procession`, `pennants`, `player`, `toast`, `bridgeReset`, `bridgeDrop`, and a few more. `sim/missions.ts` interprets them. It runs one active step at a time and writes `state.objective`, which includes a route waypoint `wx/wz` from the road graph so the compass points along roads rather than through walls. It also writes rally pace notes and emits bus events. Fails and impounds restart from the last checkpoint, and `R` retries.

Writing a new job means adding an entry to `missionData.ts`.

Free roam has more than missions:

- **Side activities** (`activities.ts`): *the Salt Mile*, a flagged time trial across the near Floor, and *Ferry Tickets*, five doors against the clock from the ferry office. They start where they stand in the world and end with a result stamp, without a brief card or retry screen.
- **Sea marks** (`seamarks.ts`): twelve survey stakes hidden in the city and on the Floor. Driving or walking into one records it.
- **Juice** (`juice.ts`): slide scoring, close-pass chains, and car condition. Below 35 % the car steams and loses power.
- **Street life** (`world/cinema.ts`, `world/npcs.ts`): Nazakat Talkies, a small cinema front with a marquee on the Corniche, original Bollywood-homage hoardings (DHURANDHAR, DIL KA SAHIL, SAAHIL SE DOOR, SHOLAY, 3 IDIOTS) framed on the cinema, on the main and mission roads and as torn paste-ups on terrace walls, and a Lucknow-style Tunday Kebab stall on the first avenue and in the Corniche colonnade. The posters are drawn by the asset pipeline as faceless silhouettes, with no real likeness and no copy of a real poster. Named NPCs to talk to (E): Raju at his chai kiosk, Salman at the open-air gym, Shahrukh at the end of the pier and Robert under a failing lamp by the sea wall, alongside Old Anzor, Dilnoza, Teodor, Ketevan and the others.
- **Pedestrians** (`peds.ts`): people run clear of a car, or are knocked down and get up again. Nobody is hurt, but it counts as reckless driving for the Authority.

| Id | Title | Giver | What happens |
|---|---|---|---|
| `m0` | Low Water | Teodor | Tutorial: on foot by a broken sedan, get in Teodor's orange estate, pick up a box at the sea-wall kiosk, drive down the ramp onto the Floor, deliver it to Oda Brenn at the lifeguard tower |
| `m1` | The Nishita Bridge | Oda Brenn | Drive out to Nishita Bridge (`world/nishita.ts`), a double-leaf bascule between two dunes over the Authority's salt barge, held open by three hydraulic claws. Ram each claw above 25 km/h (`ram` steps); the third brings both leaves down on the barge and raises heat to 2. Shake off the police, then get back up the west ramp |
| `m2` | The Blessing of the Water | Oda Brenn | Showpiece: take the Chairman's car from the procession on the Corniche, up through the Terraces, off the end of the pier, lose them on the Floor, into the hold of the *Corvina* |
| `m3` | The Last Catch | Old Anzor | Speak to Anzor on the sea wall, he boards, drive him out to his trawler the *Vera*, let him out by the hull |
| `m4` | The Lamp Hour | Ketevan | Speak to Ketevan at the lighthouse, take the east ramp onto the Floor, ram the Authority van three times (`chase` step, driven by `sim/quarry.ts`), take the van, get the lens back to the lighthouse before dark |

A fresh game (menu → play) auto-starts `m0`, and missions chain through `next`. `m3` is offered by Anzor. `?mission=m1` (or any id) launches a job directly. `0`/`1`/`2`/`4` start M0, M1, M2 and M4, and `F9` or `]` skips to the next checkpoint (the demo key).

## Interface

The UI is a DOM overlay in `#hud` and `#ui` above the canvas. Per the "gamer-first" direction, text in the game is cut to what a player needs at 80 km/h: no explanations of how the game was made. `ui.ts` owns the screen state machine (menu → prologue → play ⇄ pause / controls / settings / chart / log book) and the UI keys (Esc, M, J, Enter). The whole paper UI is laid out on a 1600×900 sheet and scaled to the window (`prefs.ts`). Paper textures are generated in code (`paper.ts`), and motion happens in hard steps, which Reduce motion (`?calm`) switches off.

- **Loading** (`loading.ts`): the title and a thin tide-gauge loader that fills as the world builds and shaders compile.
- **Menu** (`menu.ts`): a 4 s letterpress intro (`?nointro` skips it), then a ferry timetable with *Depart*, *Controls* and *Settings*. On Depart, the litho poster of the bay re-screens into the dry edition and dissolves into the live scene.
- **Prologue** (`prologue.ts`): plays on every Depart, before the player has control, and again from *Story* in the pause notice. It opens on an epigraph, shown and not read: Coleridge, *"Water, water, every where, nor any drop to drink"*. Then thirteen Claude-drawn plates (`public/generated/prologue/p1…p13.webp`), one line each, tell one story framed on the myth of Tantalus: greed drained the sea (the rivers sold to the cotton fields, the water sold back by the bucket, the ledgers burned tonight). It ends on the single word *Drive* and a title drop: a breath of silence, then MIRAZH lands with the drums. Enter (or Space, →) turns the page and Esc skips. The title drop always plays. `?noprologue` skips it, and scripted browsers skip it unless the URL asks with `?prologue`.
- **Narrator** (`narrator.ts`): the browser's own speech synthesis reads each line aloud, picking the most natural English female voice the system has (no recordings ship). Each plate turns when she finishes, and the score ducks under her. N or `?nonarration` silences her.
- **HUD** (`hud.ts`): at rest, just the minimap and speed on a ferry ticket. The rest appears only when it matters: the compass strip while there's somewhere to go, the signal hoist while the Authority is involved (one flag per heat level), money briefly after it changes, the clock on timed jobs, and punched stubs for a jump, slide, close pass or sea mark.
- **Cards** (`cards.ts`): a terse brief that docks on Enter or when you drive off, word-by-word subtitles with the speaker's photograph, a result stamp with the money counted up, and district plates. While a brief or result is open, `body.form-open` pushes the HUD aside.
- **Chart** (`chart.ts`, M): an Admiralty-style chart. Its soundings and isobaths are computed from the real seabed height field. Click, or move the cross with the arrow keys and press Enter, to set a waypoint that the compass and minimap follow. X clears it and C recentres.
- **Minimap** (`minimap.ts`): a north-up square torn from the chart. It isn't a radar circle.
- **Log book** (`logbook.ts`, J): jobs cleared, sea marks, money, and best runs. It's kept in `localStorage` by `record.ts`, so it survives a reload.
- **Pause, Controls, Settings** (`pause.ts`): Esc during play opens the pause notice: Resume, Map, Log book, Controls, Settings, Story (replays the prologue) and Restart. Esc closes it again, and from Controls or Settings it steps back. Settings has Graphics (Auto / Low / Medium / High), Night sailing, Reduce motion and Large type.
- **Coach** (`coach.ts`): a first-minute key-cap coach that shows the next key to press.

## Sound

Everything is synthesised live in WebAudio, except the two radio stations that play someone else's music.

- **Car and world** (`audio.ts`, `ambient.ts`): engine, tyres, salt crunch, impacts and wind, plus the ambient bed.
- **The opening score** (`score.ts`): an original cue in D minor and D Hijaz, written by the code with no samples. It starts on the first key or click of the menu, because browsers allow no sound before one. Its layers:
  - a sombre lament on a reed, and a woman humming it (a formant-synthesised "oo/mm" voice)
  - a low string pad (Dm, B♭, Gm, A), a felt piano arpeggio and a low-string ostinato
  - a taiko ensemble that stomps from the start and builds in sections, and clean horn swells

  The prologue drives it: `scoreAccent()` accents each plate and lifts the intensity, the last line climbs into a climax (cymbal swell, sub drop, high strings, the voice an octave up), and `titleDrop()` times the hit under the title. `duckScore()` lowers it while the narrator speaks. Once the game starts it plays on quietly under the first stretch of driving, then fades out cleanly.

  *Audio-thread fix:* the first version dropped out mid-prologue, because the audio thread couldn't keep real time. The graph was lightened (a shorter reverb hall, single-voice strings and piano, no per-plate tremolo), and the look-ahead scheduler now skips steps it has missed instead of bursting them out late (`1b42bb7`, `1b776b6`).
- **The car radio** (`radio.ts`): plays only in a car and never over the score. V steps through the dial, `,` and `.` change track, and N mutes. It ducks under dialogue, and its AudioContext is suspended whenever it is silent.
  - **Filmi FM**: an original, endlessly generated 90s-filmi dance track: dholak in keherwa, bass, harmonium, a shehnai or sitar lead with meend, written eight bars at a time around a recurring hook.
  - **Retro 90s**: the official YouTube IFrame embed of a label's own playlist. The player stays visible on screen while it plays, as YouTube's terms require, and nothing is downloaded.
  - **Your Tapes**: the player's own files from the git-ignored `radio/` folder at the repo root.

  A real player gets Filmi FM the first time they drive. Scripted browsers get silence unless the URL has `?radio`. `?noradio` turns it off.

## Asset pipeline

Geometry is procedural: box-derived kit, extruded and lathed profiles, and lofted hulls. 2D images (murals, posters, portraits, the chart paper, the horizon band) come from one script:

```mermaid
flowchart LR
  P[assets/prompts/*.json] --> G[scripts/assets/generate.mjs]
  S[assets/style/style.json<br/>suffixes · palette · finish] --> G
  A[assets/anchors/*<br/>reference plates] --> G
  G --> PR{provider}
  PR --> CL[claude.mjs<br/>Claude-authored SVG + critic loop]
  PR --> X[codex.mjs]
  PR --> PC[procedural/*.mjs<br/>code-drawn]
  CL & X & PC --> F[lib/finish.mjs<br/>resize · palette pull · teal shadows · ink blacks · grain]
  F --> O[public/generated/&lt;category&gt;/*]
  F --> MF[public/generated/manifest.json]
  MF --> AR[murals · menu poster · billboards · chart<br/>prologue plates · cinema hoardings]
```

Every image goes through the same finishing pass, whatever made it, so all images sit in the same world. Text is never baked into images, with one written exception (the painted film titles on the cinema hoardings): all other legible text is typeset at runtime (`world/signs.ts`, `world/personality.ts`, the UI). The default provider is `claude`, with `procedural` as fallback: Claude authors an SVG, it's printed through a texture stage and the finishing pass, and a second Claude call scores the PNG and asks for revisions. The result is kept only if it beats the procedural version's score.

- **Rubric lines per asset.** A prompt file can add its own critic criteria. The menu posters and prologue plates add *APPEAL / EXAGGERATION* and *EMOTION*, and the cinema hoardings add *HOARDING* and *DRAMA*. `scripts/assets/rescore.mjs` re-scores shipped images when a rubric line is added, without regenerating them.
- **Moods** (`assets/style/style.json` → `moods`): `dark`, for the menu posters and the prologue plates, adds teal-black, slate, oxblood and bruised ochre inks and a dark-key critic line. `hoarding`, for the cinema posters, allows hot inks in large areas and lets the author paint one title as shapes. That is the single written exception to "no text in generated images".
- **Parallel runs.** Several generate runs can share the manifest, because it's merged on write. `CLAUDE_CONCURRENCY` (default 1) caps the headless calls, since the machine is shared.

Nearly every image in the game is now Claude-drawn (35 entries in the manifest, median kept score 7/10 against a procedural median of 4). Scores, costs, models and prompts per asset are in [`docs/AI_ASSETS.md`](docs/AI_ASSETS.md), and the story of the pipeline is in [`docs/AI_WORKFLOW.md`](docs/AI_WORKFLOW.md) §6.

## Tooling for agents

- `window.__game`: `shot(name)`, `setTime(t)`, `teleport(x,y,z,yawDeg)`, `drive({throttle,brake,steer,handbrake})`, `freeze()`, `releaseCam()`, `state()`, `perf()`, `quality()`, `setQuality(level)`, `squall(k?)`, `ready`. `window.__ui` exposes `bus`, `state` and `open(overlay)`. `window.__sim` holds gameplay hooks such as the autopilot.
- `scripts/shots.mjs`: hero shots in real Chrome through Playwright.
- `scripts/play-shots.mjs`: scripted gameplay scenarios.
- `scripts/mission-run.mjs`, `m3-run.mjs`, `playthrough.mjs`: mission runs, including a bot playthrough with no skips.
- `drive-test.mjs`: handling numbers.
- `wedge-test.mjs`: furniture collisions.
- `soak.mjs`: every district at three times of day, checking errors, fps and fall-through.
- `perf.mjs`: frame times and draw calls per preset.
- `gameplay-test.mjs`: sea marks, activities, M4, heat, pedestrians and juice.
- `render-shots.mjs`: hero shots with extra flags (squall, night).
- `nishita-shots.mjs`, `cinema-shots.mjs`, `world-shots.mjs`: stills of the bridge job, the cinema street and custom world cameras.
- `cinema-talk.mjs`: walks up to each filmi NPC and reads the line that comes up.
- `radio-test.mjs`: gets into a car, presses V, and logs the radio's audio clock against wall time, so dropouts show.
- `scripts/with-browser-lock.sh`: serialises Chrome runs across all agents on the machine. That way ten agents don't launch Chrome at once. A lock older than six minutes counts as stale and is broken.
- `scripts/vite.nohmr.config.mjs` serves on :5179 without HMR, so other agents' edits don't reload a scripted run halfway through.

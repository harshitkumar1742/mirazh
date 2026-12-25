# 01 — Art Direction

Owner: Art Director (planning team of 3) · Written Sun 20 Dec 2026 · Build window Mon 21 – Fri 25 Dec

**Decision in one line:** build **MIRAZH** — an original open-world crime sandbox set in a sun-bleached brutalist resort-port whose sea has receded four kilometres, shot on a long lens in hard daylight, graded like a faded 1970s colour print. Everything below explains why, and exactly how.

Names in this document (city, districts, the Harbour Authority) are my proposals. The gameplay/world plan owns final naming; the visual system does not depend on any of them.

---

## 0. Ground rules

**Thesis.** *The sea left. The city stayed.* A crime game in broad daylight, where the horizon is empty and everything man-made carries a white line at the height the water used to reach.

**Originality rule (hard).** Nothing from GTA: no names, logos, characters, city layouts, radar-circle minimap, star wanted level, weapon wheel, "wasted/busted" treatments, loading-screen comic-panel collage, or radio-station structure. We share a genre (drive, steal, flee, do jobs in an open city), not a look.

**Ban list — the "default AI game" tells we will not ship:**

| Banned | Because | We do instead |
|---|---|---|
| Night city, neon, wet asphalt, magenta/cyan | The first thing every model and every jam game reaches for | Daylight; sodium amber only at dusk |
| Purple/blue gradients, glassmorphism HUD | Default LLM web aesthetic | Printed-paper HUD, flat ink colours |
| Inter / Roboto / Orbitron / Bebas | Default typefaces | Sofia Sans Extra Condensed, Old Standard TT, Martian Mono |
| Flat low-poly with default lights (the Kenney look) | Reads as "asset pack" in one frame | Every mesh goes through one shared weathering material |
| Wide-FOV chase cam that widens with speed | Default racing-game camera | 35° telephoto; the camera dollies back, FOV stays |
| Heavy bloom, chromatic aberration, red damage vignette | Filter-pack look | Halation, grain, over-exposure white-out |
| Text baked into AI images | Garbled glyphs are an instant tell | All legible in-world text is typeset in code |

---

## 1. Three concepts considered

### Concept A — "Sodium Monsoon"
- **World:** Port Saffron, a fictional Indian Ocean trading port, permanent late-monsoon dusk, mid-1990s.
- **Look:** sodium-vapour orange on flooded streets, hand-painted cinema hoardings and lorry art, tarpaulin blue, tram wires, standing water everywhere.
- **Reference:** hand-painted South Asian film hoardings; Satyajit Ray's Calcutta trilogy for street framing.
- **Typography:** sign-painter lettering, Devanagari/Latin pairs.
- **Novelty:** medium. The signage culture is specific and under-used, but the frame is still "rainy city at night with glowing signs", one step from the cliché we were told to avoid.
- **5-day feasibility:** medium. Rain and darkness hide cheap geometry, but convincing wet reflections (SSR or planar) are expensive to tune, and the signage needs dozens of correct text assets.
- **Verdict:** rejected. Too close to the default, and its best feature (reflections) is its riskiest.

### Concept B — "Misregistration"
- **World:** Gutter City, a city that exists as a printed object: two-ink risograph overprint, halftone shadows, paper grain, deliberately misaligned colour plates. Isometric tilt-shift miniature.
- **Reference:** risograph zines, 1960s Polish poster school, architectural paper models.
- **Typography:** wood-type display, mono captions.
- **Novelty:** medium-high for a crime game; lower in general (print-look shaders are well known since Spider-Verse).
- **5-day feasibility:** high. Screen-space halftone and plate offset are a day of shader work, and stylisation forgives simple meshes.
- **Verdict:** strong fallback, not the lead. It is a *filter* idea, not a *world* idea, so it undersells the image model (generated imagery gets flattened to two inks) and does not feel "grandiose".

### Concept C — "Mirazh" ← RECOMMENDED
- **World:** Mirazh, a fictional resort-and-shipping city on an inland sea that has retreated. Piers end in sand. Freighters sit upright on the seabed. A sanatorium hill of white terraces looks out over a salt flat with pink brine pools. Technology is roughly late-1980s. No real country, no real alphabet-specific politics.
- **Mood:** bright, dry, quiet, slightly absurd. Crime happens at noon with nowhere to hide. The enforcement body is the *Harbour Authority* of a harbour with no water.
- **References (none of them GTA):** the Aral Sea ship graveyard at Moynaq; Soviet-era sanatoria and sculptural roadside bus stops as photographed by Christopher Herwig; Yugoslav *spomenik* monuments; monumental mosaic murals on housing blocks; Antonioni's *Red Desert* and *The Passenger* for empty, colour-blocked wide shots; Luigi Ghirri's pale Kodachrome photographs; faded ORWO/Sovcolor print stock.
- **Material language:** board-marked concrete, chalky enamel paint, glazed mosaic tile, oxidised steel, salt crust, sun-rotted canvas.
- **Novelty:** high. Daylight crime, telephoto framing, a white seabed as the open world's "ocean", murals as landmarks, and a single world-space tide line across every object are not in the genre's vocabulary.
- **5-day feasibility:** high, for a structural reason: **the reference architecture is boxes.** Brutalist slabs, panel housing, three-box sedans and container ships are made of the primitives we can afford. Simple geometry looks *chosen*, not cheap. Hard sunlight needs one shadow-casting light. The wow comes from generated surfaces (murals, concrete, posters) plus four small custom shaders, which is exactly where our tools are strongest.

**Commitment:** Concept C. Concept B's halftone pass is kept in reserve as the emergency stylisation (section 6).

---

## 2. The Mirazh visual system

### 2.1 Palette

Proportion rule: **70 % bleached neutrals, 20 % faded pastels, 10 % saturated accents.** Pink appears only on the seabed. Signal red appears only on tail-lights and in the heat UI.

| Role | Name | Hex |
|---|---|---|
| Neutral | Salt white (seabed, highlights, paper) | `#F1ECE1` |
| Neutral | Bone concrete (lit concrete) | `#CFC6B4` |
| Neutral | Dust taupe (concrete in shade, roads' edges) | `#8C8474` |
| Neutral | Asphalt (sun-greyed, never black) | `#4A4640` |
| Shadow | Shadow teal (all shadows tint here, never to black) | `#2F4A52` |
| Ink | Print ink (UI text, darkest value allowed) | `#1B1D1F` |
| Pastel | Sanatorium mint | `#9CC5B3` |
| Pastel | Apricot stucco | `#E8A77C` |
| Pastel | Faded sky enamel | `#A9C4D4` |
| Accent | Ghost cobalt (tiles, hull paint, old sea on maps) | `#1F4FA3` |
| Accent | Sulfur yellow (taxis, cranes, hazard, UI highlight) | `#E6B81C` |
| Accent | Oxide rust | `#A6452A` |
| Accent | Brine pink (halophile pools on the seabed only) | `#D98A94` |
| Signal | Signal red (heat UI, tail-lights only) | `#C8321E` |
| Light | Sodium amber (dusk lamps, Authority beacons) | `#FFA24A` |
| Sky | Noon zenith / horizon haze | `#6FA3C7` / `#E9DDC6` |

Vehicles are painted from a fixed "factory list" of six colours only: salt white, mint, apricot, ghost cobalt, sulfur (taxis), oxide (primer/rust). That constraint alone makes traffic look art-directed.

### 2.2 Lighting and time of day

One directional sun, one hemisphere light, no point lights before dusk.

| State | Sun | Key colour | Ambient (sky / ground bounce) | Character |
|---|---|---|---|---|
| **White Noon** | 68° elevation | `#FFF6E4` | `#BFD6E6` / `#E7D3B0` | Short teal shadows, whites clip slightly, strongest heat haze |
| **Long Gold** (hero) | 12° | `#FFB36B` | `#9FB6CC` / `#E0B48A` | Shadows 8–10× object height, dust plumes backlit |
| **Blue Salt** (dusk) | −4° | none | `#3D5A80` / `#55616B` | Sparse sodium lamps, floodlit murals, hashed lit windows |

- Cycle length 12 minutes, weighted: 35 % noon, 45 % gold, 20 % dusk. No full night in v1 (cut for time; dusk loops back through a fast pre-dawn fade).
- The game **boots into late afternoon**, 90 seconds before Long Gold, so the first minute a reviewer sees is the best one.
- The warm ground-bounce hemisphere term is our fake global illumination: salt throws light upward, so undersides of balconies and car sills glow warm. Cheap and very characteristic.
- Shadows: cascaded shadow maps, 3 cascades, soft PCF. Shadow colour comes from the ambient term, so it lands on shadow teal, not grey.

### 2.3 Post-processing stack (in order)

Assumes Three.js with the pmndrs `postprocessing` composer on an HDR half-float target; the technical plan may substitute equivalents.

1. **Ambient occlusion** — N8AO or GTAO at half resolution, radius tuned for balcony grids and wheel arches.
2. **Dust atmosphere** — in-shader exponential height fog plus distance fog, with sun in-scatter (fog brightens and warms toward the sun). Colour `#E9DDC6`.
3. **Heat haze** — screen-space refraction from scrolling noise, masked to pixels that are far away *and* near ground level. Strength driven by time of day (max at noon, zero at dusk).
4. **Bloom** — high threshold, low intensity. Only the sun disc, chrome glints and lamps should bloom.
5. **Halation** — threshold the highlights, blur wide, tint red-orange, add back. This is the film-print signature that separates us from the stock bloom look.
6. **Tone mapping** — AgX, because it rolls over-exposed colours toward white the way print film does; ACES would push them orange.
7. **LUT grade** — one 32³ 3D LUT, "Faded Print": shadows lifted and pushed teal-green, highlights cream, global saturation −15 % with cobalt and sulfur protected. Three LUT variants blend across the three time states.
8. **Grain** — fine, luminance-weighted (strongest in mid-tones), animated at 24 fps regardless of frame rate.
9. **Vignette** — very light, optical-style. No chromatic aberration.
10. **Letterbox 2.39:1** — cutscenes and district title cards only.

Damage feedback uses the stack: as health drops, exposure climbs and saturation falls (sunstroke white-out). There is no health bar and no red vignette.

### 2.4 Signature shaders (priority order)

1. **Tide line.** A world-space height band shared by every static material: at the old sea level, a 30 cm white salt crust; below it, darker staining and rust streaks; above it, clean. Because it is tied to absolute altitude, the same line runs across piers, hulls, crane legs and sea walls. One uniform, one noise texture. This is the image people will remember.
2. **Dust settle.** Up-facing surfaces blend toward salt white by world-space noise. Vehicles carry a `dust` uniform that rises with distance driven on the seabed, so the player's car visibly whitens.
3. **Salt plume.** Instanced soft particles behind any wheel on the seabed, sun-tinted, long-lived (10–14 s), so a chase draws lines across the flat.
4. **Mosaic glint.** Murals use a generated image for colour, plus a procedural tessera grid in the fragment shader that gives each tile a slightly random normal and gloss. Sun glints travel across the mural as the camera moves.
5. **Mirage horizon.** The far horizon band is mirrored below itself with heat shimmer, so distant ships and cranes appear to float on a strip of sky.
6. **Brine pools.** Flat pink planes with Fresnel sky reflection from the environment map, a crusted white edge from a signed-distance mask, slow ripple normals. No planar reflection.
7. **Windows.** Glass reflects the sky gradient by day. At dusk a per-window hash lights about 20 % of them: warm tungsten, a few flickering television blue-green.
8. **Triplanar concrete with stochastic tiling.** Hides texture seams and repetition on large slabs without needing seamless source images.

### 2.5 Camera language

- **Driving:** 35° field of view, camera far back and low (roughly 14 m behind, 2.2 m up). Telephoto compression stacks buildings behind the car and makes haze and mirage readable. Speed pulls the camera *back and down*; the field of view does not change.
- **On foot:** 40°, higher and further than usual so the figure is small in a large frame. Mild handheld drift only on foot.
- **District title card:** entering a district for the first time triggers a two-second locked-off wide shot with a typeset name, letterboxed.
- **Fail state:** cut to a static extreme wide shot with the player tiny in frame, then a stamped Harbour Authority form slides in. No slow motion, no desaturation.
- **Never:** dutch tilts, speed-lines, screen shake beyond a single impact frame.

### 2.6 Buildings, vehicles, characters

**Buildings — a 10-piece modular kit, all box-derived:**
slab tower (12–16 storeys, blank end wall for murals) · panel housing bar with honeycomb balcony grid · stepped sanatorium terrace · circular "saucer" hall · cannery shed with saw-tooth roof · port gantry crane · sea wall and pier segments · sculptural concrete bus shelter (4 variants, used as collectible landmarks) · inland lighthouse · stranded hulls (freighter, trawler, ferry).

Facade detail comes from generated texture atlases with derived normal maps, not from geometry. Every piece uses the shared weathering material (tide line, dust settle, triplanar concrete).

**Proposed districts (for the world plan to confirm):** The Terraces (white resort hill) · Mikro (panel housing, murals) · Old Port (cranes, canneries, rust) · The Floor (dried seabed: salt flat, ship graveyard, brine pools; the open "ocean" for speed).

**Vehicles:** three-box 1970s–80s silhouettes with upright glass and thin pillars: small sedan, estate, panel van, flatbed, three-wheeled cargo trike, Authority patrol car, bus. Built from extruded side profiles with bevels, so they stay original and cheap. Chalky low-gloss paint, chrome bumpers as the only mirror-like surface, baked vertex ambient occlusion. Authority vehicles carry a single **amber rotating beacon**, not red-and-blue bars. Stretch goal: a wind-driven land yacht for the seabed.

If the technical plan uses CC0 model kits, they must be re-materialised through the shared shader, recoloured to the factory list and given our decals. No kit ships with its original materials.

**Characters:** designed to be read at 40–60 pixels tall. Silhouette first: wide trousers, work jackets, headscarves, flat caps, sailors with no sea. Flat chalky colours from the pastel row, no facial texture at gameplay distance, long shadows doing most of the work. Identity is carried by **portraits** in the dialogue UI: hand-tinted black-and-white studio photographs (aniline-dye colouring, slightly misregistered), generated with the image model.

### 2.7 UI, HUD, menus, typography

**Idea:** the interface is the paperwork of a port that no longer has water: tide tables, manifests, punched tickets, enamel signs. Flat ink on paper tones, hard edges, visible print imperfection. No glows, no blur, no rounded-pill buttons.

**Typefaces** (all SIL Open Font License 1.1 to my knowledge; confirm each licence file at download and vendor the `.woff2` files locally with their `OFL.txt`):

| Use | Typeface | Why |
|---|---|---|
| Signage, HUD labels, title cards, menus | **Sofia Sans Extra Condensed** (800–900, all caps, +4 % tracking) | Drawn from municipal transit signage; tall enamel-sign proportions |
| Dialogue, mission text, documents | **Old Standard TT** | Early-20th-century scientific typesetting; reads as almanac and tide table |
| Money, speed, coordinates, timers | **Martian Mono** (condensed width) | Tabular figures with a stamped, mechanical feel |
| Wordmark (optional) | **Kyiv Type Titling** | Distinctive display forms; use only after confirming its licence, otherwise set the wordmark in Sofia Sans Extra Condensed 900 |

**HUD elements (none shaped like GTA's):**
- **Bearing strip** (top centre): a horizontal ship's-compass ribbon with objective ticks. Replaces the corner radar.
- **Landmark wayfinding:** murals and stranded ships are named and visible from far away; mission text says "behind The Diver", and the bearing strip shows the mural's icon.
- **Signal mast** (top right): heat is shown as maritime storm-warning shapes (cones and balls) hoisted on a small mast, one to five. Replaces stars.
- **Punched ticket** (bottom left): cash in Martian Mono on a ticket stub; each completed job punches a hole.
- **Speed:** a single number in Martian Mono next to the ticket, shown only when driving.
- **Map screen:** an obsolete nautical chart of the bay. Depth soundings still printed across what is now land, the old sea cross-hatched in ghost cobalt, roads over-printed in sulfur.
- **Menus:** a resort brochure. Main menu is a travel poster that dissolves into the live 3D scene from the same camera (hero moment 4).
- **Motion:** elements slide and stamp with hard 2–3 frame eases, like paper being placed. Nothing fades in softly.

---

## 3. Asset pipeline with hosted image and video models

API facts below were checked against the provider's documentation on 20 Dec 2026. Exact model IDs must be confirmed on day 1.

- **Images:** a REST image-generation endpoint with reference images, transparent backgrounds and layer decomposition. A watermark is on by default, so turn it off. Result URLs expire, so download immediately. There is no documented seed, so consistency must come from reference images.
- **Video:** an asynchronous task API (create, then poll) with 4–30 s clips, first-frame and first-plus-last-frame modes, reference images and an integer seed.

### 3.1 Who makes what

| Source | Assets | Approx. count |
|---|---|---|
| **Image model** | Mosaic murals for tower end walls (the landmarks) | 8 |
| | Material albedos: board-marked concrete ×3, stucco ×2, asphalt, salt crust, rust plate, tile, corrugated steel | 12 |
| | Facade atlases: balcony grid, window bands, shopfronts, shutters | 8 |
| | Decals with alpha: rust streaks, cracks, oil stains, peeling paint, road paint wear | 16 |
| | Posters and billboards (image only; text typeset in code on top) | 12 |
| | Horizon band panoramas (ultra-wide tiles: mountains, cranes, far ships) | 4 |
| | Cloud/haze sky layers | 3 |
| | Character portraits, hand-tinted photo style | 8–10 |
| | Loading screens / travel posters, with layer decomposition for parallax | 5 |
| | Nautical chart base art for the map screen | 1 |
| | Key art and README hero image | 2 |
| **Video model** | Intro cinematic: "then / now" match cut (see below) | 1 (20–30 s) |
| | Mission briefing vignettes from stills (first-frame mode) | 3–4 (5–8 s) |
| | In-world television and billboard loops: test card, a weather presenter still reading tide tables, resort advert | 3 (6–10 s, looped) |
| | Animated main-menu background (fallback if the live-scene dissolve slips) | 1 |
| **Procedural / code** | All geometry, the shared weathering shader, sky gradient and sun, particles, tide line, dust, haze, mirage, window lighting, normal/roughness maps derived from albedo, all legible signage and UI text, LUTs, HUD | — |

**Intro cinematic recipe (the showcase for "AI used to build the game"):**
1. Image model: generate a 1970s resort promotional still of the bay with water, bathers, a white ferry.
2. Image-model edit with that still as reference: same framing, sea removed, salt flat, ferry rusted and tilted, pier ending in sand.
3. Video model: animate each still (first-frame mode), or one clip using the two stills as first and last frame for an in-camera dissolve across decades.
4. Cut to the live game camera placed at the same viewpoint.

### 3.2 Post-processing of generated assets (scripted, repeatable)

`generate → download → normalise → derive → compress → manifest`

- **Normalise:** resize to power-of-two, apply the same mild palette-pull LUT and grain to every image so they sit in one world.
- **Derive:** height from luminance, then normal and roughness maps, by script. No extra generations spent on PBR maps.
- **Tiling:** do not depend on seamless output; the triplanar stochastic shader hides seams. Where a true tile is needed, offset by 50 % and run one image-edit pass to heal the cross seam.
- **Compress:** KTX2/Basis for textures, H.264 MP4 plus WebM for video.
- **Manifest:** `assets/manifest.json` records, per asset, the prompt, model, reference images, date and output path. This doubles as the provenance evidence reviewers want, and can drive an in-game "Archive" gallery that shows each asset beside its prompt.

### 3.3 Example prompts

Every prompt ends with the shared **style suffix**:

> `STYLE: faded 1970s colour print photograph, ORWO film stock, sun-bleached, soft cream highlights, teal-green shadows, low saturation, fine grain, hard midday sunlight, no neon, no night, no text, no lettering, no logos, no watermark.`

1. **Mural (landmark, "The Diver")** — `Monumental mosaic mural for the blank end wall of a 16-storey concrete housing block, vertical 9:16. A stylised diver in mid-plunge, arms forward, surrounded by geometric fish and concentric wave rings. Small square glazed ceramic tiles, visible grout, some tiles missing. Colours limited to cobalt blue, sulfur yellow, mint green, off-white and rust. Flat frontal orthographic view, even light, fills the frame edge to edge.` + suffix
2. **Material (concrete)** — `Flat frontal texture of board-marked cast concrete, horizontal timber formwork lines, small air pockets, faint rust streaks from tie holes, pale bone-grey, evenly lit with no shadows and no perspective, uniform across the frame, suitable as a repeating surface, square.` + suffix
3. **Decal (alpha)** — `Vertical rust streak stains running down from a single bolt, orange-brown fading to nothing at the bottom, isolated on a transparent background, flat frontal view, no surface behind it.` (transparent background on; no suffix needed beyond "no text")
4. **Facade atlas** — `Flat frontal elevation of a prefabricated concrete apartment facade, four storeys by six bays, recessed balconies with mint-green and apricot painted panels, some balconies glazed in with mismatched frames, laundry, sun-faded awnings, orthographic, no perspective, no sky, fills the frame.` + suffix
5. **Horizon band** — `Extremely wide panorama, 16:1. A white salt flat to a dead-level horizon under pale haze; far away, three stranded cargo ships sitting upright on dry land and a row of idle port cranes, tiny against the sky; distant low mountains dissolved in dust. Empty lower third. Telephoto compression.` + suffix
6. **Portrait** — `Studio portrait from a small-town photo studio, hand-tinted black-and-white photograph with aniline dyes, colour slightly misregistered. A woman in her fifties, harbour pilot's cap, weathered face, direct calm gaze, plain painted backdrop in mint green. Head and shoulders, 4:5.` + suffix (drop "hard midday sunlight")
7. **Travel poster / loading screen** — `Lithographic travel poster illustration from the 1970s, limited four-colour print, visible paper texture. A white terraced sanatorium on a hill above a bright blue bay, a ferry, bathers on a concrete pier, stylised sun. Large empty band at the top and bottom for lettering to be added later. No text.` (then an edit pass: `Same poster, same composition, but the bay is a dry white salt flat and the ferry sits rusted on the sand.`)
8. **Billboard image** — `1980s product photograph for a tinned fish advert, a single open tin of sardines on a mint-green tablecloth, hard flash, slightly faded, generous empty space on the right side for lettering. No text.` + suffix
9. **Video, intro** — `Archive 16mm resort promotional film, 1970s. Slow pan across a sunny concrete pier: bathers, a white ferry leaving, sparkling water. Gentle gate weave, faded colour, light leaks. Ambient sound of gulls, water and a distant brass band.` (first frame = prompt-7-style still; 8 s; 16:9)
10. **Video, television loop** — `Static shot of a 1980s television studio. A weather presenter in a brown suit stands beside a painted map of a bay and points at tide times with a wooden pointer. Locked-off camera, soft studio light, analogue video softness and scan lines. Seamless idle motion.` (6 s, loop by cross-fade; text on the map is added in code)

### 3.4 Consistency strategy

1. **Anchor plates first.** Before any production asset, generate and hand-pick six images that *are* the style: seabed with ship, tower with mural, port crane detail, sanatorium terrace, a portrait, a poster. These live in `art/anchors/` and never change after day 1.
2. **Reference every call.** Each production prompt passes two or three anchor plates as reference images (the API allows 10–14). References, not seeds, are the consistency mechanism.
3. **Palette card.** A flat swatch image of the palette is included as a reference for murals, posters and facades.
4. **One suffix.** The style suffix is stored once in `art/style.json` and appended by the generation script. Nobody types it by hand.
5. **Sets in one request.** Use grouped sequential generation for families that must match (the four bus shelters, the portrait set, decal sheets).
6. **Same finishing pass.** Every image goes through the identical normalise step.
7. **Three-strikes rule.** If an asset is not right after three generations, change the prompt structure or cut the asset. Do not grind.
8. **Encode it as an agent skill.** Put the palette, ban list, suffix, prompt templates and review checklist in a project skill (for example `.claude/skills/art-direction/`) so every coding or asset agent inherits the same standards. This is also direct evidence for the "LLM and skill" part of the brief.

---

## 4. Principles from Lenny's Podcast, and what each one decides here

**Sourcing note.** The episode pages on lennysnewsletter.com are paywalled beyond titles, dates and chapter lists. I verified those directly. The substance below comes from third-party recaps of the episodes (linked), and for Karri Saarinen from his own published essay. Treat wording as paraphrase, not quotation, unless it is in quotation marks from a cited recap.

| # | Principle | Source | Decision it drives |
|---|---|---|---|
| 1 | **AI manufactures sameness ("zombie UI"); the antidote is a stated point of view.** Generic output copies surface style without intent. | Katie Dill (Stripe), "How to scale intent, quality, and artistry with AI", Lenny & Friends Summit talk released on the podcast feed, Sept 2026. Recaps: [youtubesummary](https://youtubesummary.com/summary/GLvFTMtw4Jk), [Glasp](https://glasp.co/youtube/GLvFTMtw4Jk), [Designlab](https://designlab.com/blog/the-brief-10-2-26) | The one-line thesis and the ban list in section 0. Every asset and screen is checked against "does this say *the sea left*?" |
| 2 | **Scale intent, not just consistency: encode standards into the system the AI builds from.** Stripe got better results from a design-system tool than from loose documentation. | Same talk (recap attributes: "The old system scaled consistency, but the new system needs to scale intent", via [Stackademic](https://blog.stackademic.com/stripes-head-of-design-says-the-object-of-design-is-no-longer-the-screen-and-the-editor-is-the-job-that-survives-0046c5ce019d)) | `art/style.json`, the single shared weathering material, the prompt suffix, and the art-direction agent skill. Agents cannot produce off-style output by default. |
| 3 | **Don't confuse "ready" with "good."** AI makes options cheap and pushes the quality filter later; one Stripe animation took 56 iterations. | Same talk | Three review gates (section 7). The five hero shots get a fixed iteration budget; "it renders" is not acceptance. Three-strikes rule on generations. |
| 4 | **Use AI to expand creativity, with specific, brand-grounded prompts, and keep going past the first draft.** | Same talk | Prompts name materials, eras and print processes instead of adjectives like "cinematic". The time AI saves on geometry is spent on the four signature shaders. |
| 5 | **Explore 8–10 directions before committing; a prototype that points the way beats a polished deck.** | Jenny Wen (head of design for Claude, Anthropic), ["The design process is dead. Here's what's replacing it."](https://www.lennysnewsletter.com/p/the-design-process-is-dead), 1 Mar 2026. Recap: [episode recap](https://kylifornication-code.github.io/lennys-podcast-recapper/episode/jenny-wen) | Day 1 morning: generate 8 key-art variants of Mirazh and pick anchors before writing render code. By end of day 1 a grey-box scene with the real sun, LUT and tide line exists, so direction is judged in-engine. |
| 6 | **"Someone has to decide what is actually going to get built"** and be accountable for it; taste is judgment about trade-offs. | Jenny Wen, same episode (quoted in the recap) | This document commits to one concept. During the build, the human author approves anchors and hero shots personally; agents propose, a person decides. |
| 7 | **Trust comes from visible iteration; rough is fine if you say so and follow up.** | Jenny Wen, same episode | README carries an honest "known rough edges" list and a short changelog. The cut list in section 6 is published, not hidden. |
| 8 | **Quality is a belief plus the taste to recognise it; build opinionated software and judge by feel, not by metrics.** | Karri Saarinen (Linear), ["Inside Linear: Building with taste, craft, and focus"](https://www.lennysnewsletter.com/p/inside-linear-building-with-taste), 8 Oct 2023 (chapters include "Why productivity software should be opinionated"); essay ["Why is quality so rare?"](https://linear.app/now/why-is-quality-so-rare) | No graphics-style options, one camera, a fixed day-cycle weighting, six car colours. Fewer things, each finished. |
| 9 | **When anyone can generate software, craft and design are the differentiator.** | Dylan Field (Figma), ["Why AI makes design, craft, and quality the new moat for startups"](https://www.lennysnewsletter.com/p/dylan-field-2), 16 Oct 2025 (chapters: "The importance of craft", "Developing good taste"). Content not retrieved; cited for its framing only | Justifies the weighting of this whole plan: a smaller map with a finished look beats a bigger map with a default look. |
| 10 | **Review the whole journey as a user would ("walk the store"), not component by component.** | Katie Dill, ["Building beautiful products with Stripe's Head of Design"](https://www.lennysnewsletter.com/p/building-beautiful-products-with), 2023. Recalled from memory, not re-verified this session | A nightly end-to-end playthrough from cold boot with a written friction log. The first 60 seconds (menu → dissolve → first drive at Long Gold) are scripted and polished first. |

---

## 5. Hero moments

Five frames the demo must nail. Each has a fixed camera and time of day so it can be iterated like a still.

1. **The Mirage Run.** Long Gold on the seabed. Camera low and far behind a mint sedan, 35° lens. A backlit salt plume stretches 200 m behind the car. Foreground left: the crusted white rim of a pink brine pool. On the horizon a stranded freighter appears to float above a strip of mirrored sky. Shadows run toward camera. Bearing strip only; no other HUD.
2. **The Diver.** Mikro district, sun at 12° raking across a 16-storey slab. Its whole end wall is the cobalt-and-sulfur diver mosaic, tiles glinting in sequence as the car passes. The tower's shadow lies across three streets and a courtyard of parked cars in factory colours. Laundry on balconies, warm bounce light under them.
3. **The Tide Line.** Old Port at White Noon, on foot. A dry dock with a rusted trawler on blocks, three sulfur-yellow gantry cranes above. The same white salt band crosses the hull, the dock wall, the crane legs and every bollard at exactly one height, a metre above the player's head. Short teal shadows, heat haze at the far end, the figure small in frame.
4. **The Poster Dissolve.** The main menu is a lithographic travel poster of the bay with water. On "Start", parallax layers separate, the blue drains to white, the print grain resolves into film grain, and the frame becomes the live 3D view from the same terrace, no cut. Title card in Sofia Sans Extra Condensed: `MIRAZH`.
5. **Blue Salt Pursuit.** Dusk on the port road. Two Harbour Authority cars behind the player, each with one amber beacon sweeping through hanging dust. Sparse sodium lamps, a floodlit mural in the distance, about a fifth of the windows lit, one flickering television green. Signal mast HUD shows three hoisted shapes. Tail-lights are the only red in the frame.

Bonus still for the README: the **nautical chart map screen**, depth soundings printed across streets.

---

## 6. Risks and fallbacks

| Risk | Signal | Fallback |
|---|---|---|
| Daylight exposes simple geometry | Grey-box at Long Gold looks like blocks, not buildings | Push facade atlases plus ambient occlusion first; shift cycle weighting to 60 % gold (long shadows add structure); raise fog density |
| Cascaded shadows too slow or shimmery | Under 50 fps on an integrated-GPU laptop, or crawling edges | Two cascades; static buildings bake to a single large shadow map updated only when the sun moves by a set angle; blob shadows for pedestrians |
| Heat haze / halation cost | Post stack over 3 ms | Haze drops to noon only at half resolution; halation merges into the bloom pass with a red tint |
| Brine pool and mirage look wrong | Reads as a pink decal, or a mirrored seam | Pools become matte pink crust with a glossy centre; mirage reduced to a simple horizon shimmer |
| Generated textures inconsistent | Assets look like they come from different worlds | Tighten to references plus palette card; normalise harder; fall back to procedural concrete (noise + board lines) with generated imagery only for murals, posters, portraits |
| Seamless tiling fails | Visible repeats on slabs | Stochastic triplanar already planned; add large-scale colour variation noise and decals |
| Model IDs, quotas or rate limits differ from docs | Errors or slow queue on day 1 | Confirm IDs and limits first thing Monday; generate the anchor plates and intro video that day; all runtime assets are static files, so the game never calls the model provider live |
| Video generations miss the look | Too clean, too modern | Always start from an image-model still (first-frame mode); add our grain and LUT in the player; worst case ship animated stills with parallax from layer decomposition |
| Character animation eats the schedule | No walk cycle by end of day 3 | Keep the on-foot camera far and high; simple procedural gait; lean on portraits for personality; on-foot play reduced to short hops between vehicles |
| Third-person 3D itself slips | No drivable car in the lit city by end of day 2 | Lock a high oblique camera (about 55°): same assets, same shaders, tide line and plumes still read, and character detail matters less |
| Whole look fails to cohere | Review gate 2 comparison against anchors fails | Emergency stylisation from Concept B: a screen-space halftone and two-ink pass over the same scene |
| Font licence surprise | Licence file is not OFL | Sofia Sans Extra Condensed and Old Standard TT cover every role; the wordmark face is optional |
| Accidental genre mimicry | A screen resembles GTA's HUD or loading art | Ban list is part of the review checklist; any resemblance is a blocking defect |

**Cut order if time runs out (last cut first to go):** land yacht → television loops → dusk state → brine pool reflections → mirage → mosaic glint. **Never cut:** tide line, salt plume, LUT and grain, telephoto camera, typography. Those five are the identity.

---

## 7. Art schedule and review gates

| Day | Art work | Gate |
|---|---|---|
| **Mon 21** | Confirm model IDs and limits. Eight key-art variants, pick six anchor plates. `style.json`, prompt suffix, generation script, art-direction skill. Grey-box with real sun, AgX, first LUT, tide line. | **Gate 1 (evening):** does the grey-box at Long Gold already feel like the anchors? |
| **Tue 22** | Shared weathering material, modular building kit, materials and facade atlases, first murals. Camera. Salt plume. | — |
| **Wed 23** | Vehicles and factory paint, dust settle, post stack complete, horizon and mirage, HUD in real type. Intro stills generated. | **Gate 2 (evening):** hero shots 1–3 screenshot beside their anchors. Fail triggers a fallback from section 6. |
| **Thu 24** | Dusk state, windows, Authority beacons, portraits, posters, map screen, menu dissolve, video clips. | — |
| **Fri 25** | Polish only: hero shots 4–5, grade tuning, README screenshots, asset manifest and Archive gallery. No new features. | **Gate 3 (midday):** cold-boot playthrough, friction log cleared, ban-list check. |

Performance targets the art must respect: 60 fps at 1440p on a recent laptop GPU with dynamic resolution scaling, under ~300 draw calls through instancing, textures in KTX2, a full post stack under 4 ms.

---

## 8. Open questions for the other two plans

- **Technical:** Three.js WebGL with the pmndrs post stack, or WebGPU/TSL? The shader list in 2.4 is written to work in either, but the shared-material approach needs deciding on day 1.
- **Technical:** procedural vehicles from profiles, or re-materialised CC0 kits? Either is acceptable under the rule in 2.6.
- **World:** do the four proposed districts and the seabed-as-ocean idea fit the mission design? The art needs old sea level to be a single fixed altitude across the map.
- **World:** final names for the city, the enforcement body and the currency, so signage and UI can be typeset once.

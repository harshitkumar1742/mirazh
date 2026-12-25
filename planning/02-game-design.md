# 02 — Game Design

Owner: game design (gameplay, world, content). Companion docs: art direction and technical architecture, planned in parallel. Where this doc touches their territory it states an assumption, marked **[ASSUMPTION]**, rather than a decision.

Build window: Mon 21 Dec (day 1) to Fri 25 Dec 2026 (day 5).

---

## 0. The three design bets

Everything below follows from three decisions. If one of them is rejected, large parts of this doc change.

1. **One night, one debt.** The whole game is a single festival night, dusk to dawn, with one number on screen: a debt counting down. The time of day is driven by mission progress, not a wall clock, so the lighting is the story's clock and the demo always looks the way we planned it.
2. **The car is the verb; there are no guns.** The player never shoots. Pursuit, ramming, stealing, escaping and precision driving carry the game. Gun combat is the most expensive thing to do well in five days and the thing that looks cheapest when done badly.
3. **Pace notes, not a GPS line.** The protagonist is an ex-rally co-driver. Navigation is delivered as rally pace notes ("LEFT 3 · tightens · into market"), spoken and shown. No other open-world crime game navigates this way, and it is cheap to build.

---

## 1. Pitch, setting, protagonist, tone

### Option A (recommended): **SAFFRON HEAT**

**One-line pitch:** One monsoon festival night in a port city of ten thousand lamps: an ex-rally co-driver has until dawn to steal back her neighbourhood's debt from the people who own the harbour.

**Setting: Zafrana.** An invented Indian Ocean port megacity. It is not a stand-in for any real city: the districts, names, institutions and brands are all original. It is the "Night of Ten Thousand Lamps", the city's annual festival, and the monsoon is due to break before morning. Streets are strung with lamps, the flower market is running all night, a society wedding is occupying the seafront, and the police are stretched thin.

**Protagonist: Ila Varma, 29.** Former rally-raid co-driver (the one who reads the notes, never the one who got the trophy). Now drives recovery jobs out of her brother's autorickshaw garage in Stilt Town. Dry, precise, talks to cars more warmly than to people.

**Premise.** The Tide Board, the syndicate that runs the docks, has bought up every debt in Stilt Town and called them in for dawn. Ila's brother Kabir owes 50,000 mohur (ɱ). Farida, known as "Auntie Signal", who runs a pirate radio station from a water tower, feeds Ila jobs. The last job of the night turns out to be the Board chairman's own wedding-procession car, with the district's debt ledgers locked in its boot.

**Cast (all original):**

| Character | Role | Voice |
|---|---|---|
| Ila Varma | Player | Clipped, technical, deadpan |
| Kabir Varma | Brother, mechanic; tutorial voice; runs the garage | Warm, anxious, over-explains |
| Farida "Auntie Signal" | Mission giver, pirate DJ | Amused, imperious, speaks in radio idents |
| Chairman Vikrant Sehgal | Antagonist, heard not seen | Polite menace, on voicemail and billboards |
| Inspector Qureshi | Police scanner voice (ZMP, Zafrana Metropolitan Patrol) | Exhausted, wants to go home |

**Tone:** monsoon noir with a grin. Warm, crowded, celebratory surface; a tense clock underneath. Funny in the margins (radio, signage, scanner chatter), sincere in the centre. No cruelty played for laughs.

### Option B: **POLAR FREEPORT**

**Pitch:** In a Nordic tax-haven harbour during the two-month polar night, a ferry mechanic becomes the getaway driver the customs office cannot catch on ice.

**Setting:** Vintersund, an invented fjord free-port: sodium lamps, snowbanks, frozen harbour you can drive across, aurora overhead. **Protagonist:** Signe Aalto, ferry mechanic. **Hook mechanic:** ice and snow surfaces with distinct grip, so the whole game is about slides.

### Recommendation: Option A

| Criterion | A: Saffron Heat | B: Polar Freeport |
|---|---|---|
| Looks unlike every other GTA-like | Yes; the genre defaults to fake Los Angeles or Miami | Partly; "snowy noir city" exists |
| Density of AI-generated surface art | Very high: shop signs, painted trucks, film posters, lamps | Low: snow hides surfaces |
| Spectacle per engineering hour | High: petals, lamps, fireworks, rain are all particles and emissives | Medium: aurora is one shader, the rest is white |
| Night hides low-poly geometry | Yes | Yes |
| Driving feel risk | Normal arcade model | Ice physics is hard to make fun quickly |
| Crowd requirement | High, which is a cost (see scope tiers) | Low |

A costs more in crowds and signage, and both of those are things the AI asset pipeline is good at. B's best feature, ice handling, is the riskiest thing to tune in five days.

**Care point for A:** Zafrana should read as a specific invented place, not a collage of clichés. All written content goes through one style pass for consistency (section 7), and a human reviews names and signage by hand before release.

---

## 2. Core loop and moment-to-moment feel

### 2.1 Loop

```
Take a job from Auntie Signal  ->  drive or steal to do it  ->  heat rises
        ^                                                        |
        |                                                        v
Debt counter drops, night advances  <-  get paid  <-  lose the police
```

Between jobs: fare runs in the autorickshaw for small money, stunt jumps, or simply driving the city with the radio on. Session target is 20 to 25 minutes for the full night; 5 minutes for the demo path.

### 2.2 Camera **[ASSUMPTION: 3D world, third-person]**

This design assumes a 3D city with a third-person camera. It degrades to a tilted top-down view without losing any mechanic except stunt jumps.

| State | Distance | Pitch | FOV | Notes |
|---|---|---|---|---|
| On foot | 14 m | 35° down | 50° | Deliberately high and far: the character is small, so animation quality is not under scrutiny |
| Driving, cruising | 7 m behind, 2.6 m up | 12° | 60° | Spring-damped follow, 0.25 s lag |
| Driving, top speed | 8.5 m | 10° | 78° | FOV widens with speed; this is most of the sense of speed |
| Drifting | Yaw lags the car by up to 18° | | | Shows the side of the car, which is what makes a drift look like a drift |
| Reversing | Flips after 0.6 s of sustained reverse | | | |
| Scripted moments | Authored | | | Bridge jump, mission intro, bust: see section 8 |

Mouse or right stick orbits; the camera recentres after 1.5 s without input.

### 2.3 Controls

| Action | Keyboard | Gamepad |
|---|---|---|
| Move / steer | WASD | Left stick |
| Sprint / accelerate | Shift / W | A / RT |
| Brake, reverse | S | LT |
| Handbrake | Space | X |
| Enter / exit / steal vehicle | F | Y |
| Shove (on foot) / horn (driving) | E | B |
| Nerve boost | Left Ctrl | LB |
| Radio next | R | D-pad right |
| Map | M | View |
| Provenance view (section 7) | P | D-pad up |

Keyboard is the reviewer's default. Gamepad is SHOULD tier.

### 2.4 On foot

- Walk 2.2 m/s, sprint 6 m/s with no stamina limit. Being on foot is a transition, not a place to spend time; never punish it.
- Auto-vault over obstacles up to 1 m while sprinting.
- **Shove (E):** pushes a pedestrian or officer back 2 m with a short stagger. Its only uses are breaking a grab and clearing a path.
- No health bar on foot. Being grabbed by an officer starts a 1.2 s bust timer that shove or sprint cancels.
- Water: wade to 1 m depth, deeper triggers a fade and a respawn on the nearest quay with 2% of cash lost.

### 2.5 Driving model: arcade targets

Feel reference in words: heavy enough to have momentum, forgiving enough that a first-time player drifts a corner on purpose within 60 seconds.

| Target | Value |
|---|---|
| 0 to 100 km/h (sedan) | 3.8 s |
| Top speed (sedan) | 150 km/h displayed; roughly 30 m/s real, sold by FOV and effects |
| Braking 100 to 0 | 1.6 s |
| Steering | Speed-sensitive: full lock below 30 km/h, 35% lock at top speed |
| Grip model | Lateral grip per axle; no full tyre simulation |
| Handbrake | Rear grip drops to 35%; car rotates; speed loss capped at 15% per second |
| Drift assist | Auto-countersteer up to 60% of what is needed; player supplies the rest |
| Drift exit | Releasing handbrake restores grip over 0.3 s with a small forward kick |
| Air control | Slight pitch and yaw control in the air; landings auto-level within 15° |
| Collisions | Glancing hits deflect and keep 80% of speed; only head-on hits above 60 km/h stop the car |
| Recovery | Car on its roof rights itself after 1.5 s; no manual reset needed |

**Vehicle classes** (five in MUST and SHOULD tiers, each one a distinct feeling):

| Vehicle | Top speed | Accel | Grip | Mass | Personality |
|---|---|---|---|---|---|
| Autorickshaw ("auto") | 85 | Medium | Twitchy, tips on two wheels | Light | Fits through bazaar lanes that nothing else can. Starter vehicle |
| Kestrel sedan (taxi and civilian) | 150 | Medium | Neutral | Medium | The baseline everything is tuned against |
| Sultana Imperial (1958 convertible) | 170 | Slow build | Loose, long slides | Heavy | Showpiece car. Boat-like, glorious |
| Painted haul truck | 95 | Slow | Planted | Very heavy | Ploughs through stalls and roadblocks |
| ZMP patrol jeep | 160 | Fast | Good | Medium | Stealable at heat 2 and above; siren toggles on horn |

Motorbikes are CUT: a rider needs animation the schedule cannot afford.

**Vehicle damage:** one health value per car, 100 points. Visual states at 60 (dented, one headlight out), 30 (smoke, pulls to one side) and 0 (fire; 4 s to bail out, then it burns out without a lethal explosion). The garage repairs for ɱ200.

**Nerve** (SHOULD tier): near misses within 1 m of traffic, drifts over 1 s, and airtime fill a meter. Left Ctrl spends it on a 2 s boost of +25% acceleration with a FOV punch. It rewards stylish driving with speed, which is the whole personality of the game in one mechanic.

### 2.6 Entering and stealing vehicles

- **Parked, unlocked:** F, 0.6 s, in.
- **Parked, locked (mission cars, anything in The Ledger):** hold F for 1.5 s; the alarm sounds and heat goes to 1 if an officer is within 40 m.
- **Occupied and stopped:** F opens the door, the driver gets out and runs. 1.2 s. Heat 1 if witnessed.
- **Occupied and moving above 15 km/h:** not possible; stop it first by blocking or bumping.
- Drivers never fight back and are never hurt. They shout something (LLM-written bark pool) and flee. A portion call the police after 3 s unless you are already gone.
- Exiting a moving car above 30 km/h is a tumble with a 1 s recovery.

### 2.7 Combat: recommend the non-violent alternative

**Recommendation: no weapons, no player-inflicted deaths.**

| Reason | Detail |
|---|---|
| Cost | Shooting needs aiming, enemy AI with cover, hit reactions and death animation. That is two of five days for the weakest part of the game |
| Quality bar | Cheap gunplay is the clearest tell of a game-jam clone. Cheap car chases still feel good |
| Audience | This is shown publicly. A game where nobody dies demos without awkwardness |
| Identity | "The getaway driver who never carries" is a stronger character than another armed protagonist |

What replaces combat:

- **Ramming and PIT manoeuvres.** Hitting a pursuer's rear quarter above 50 km/h spins it out for 4 s. Pursuit vehicles have 3 "spins" before they retire with a smoking engine.
- **Environmental takedowns.** Scripted breakables that stop pursuers: scaffolding, market awnings, stacked crates, the rising drawbridge. Each is marked subtly and each gives a slow-motion beat (section 8).
- **Pedestrians always dodge.** They dive clear with a shout. The player cannot run anyone over. This is cheaper than ragdolls, and it reads as a stylistic choice.

### 2.8 Heat and pursuit

Heat has four levels. **[Suggestion for art direction]** show it as lit lamps rather than stars.

| Heat | Trigger examples | Response |
|---|---|---|
| 1 | Witnessed theft, hitting a patrol jeep, running a checkpoint | The nearest patrol investigates; it will pursue if it sees you |
| 2 | Evading at heat 1 for 30 s, ramming police | 2 to 3 jeeps in active pursuit, attempting to box you in |
| 3 | Disabling 2 police vehicles, 60 s at heat 2 | Roadblocks on arterials ahead of you, 4 pursuers, faster interceptors |
| 4 | Mission-scripted, or 90 s at heat 3 | Helicopter searchlight tracks you; line of sight is much harder to break |

**Escaping:**

1. **Break line of sight.** When no unit has seen you for 3 s, heat lamps start flashing and the chase becomes a search.
2. **Search phase.** Units drive to your last known position and fan out. Their vision cones show on the minimap. Stay unseen for 10 s per heat level.
3. **Shortcuts:**
   - Swap vehicles while unseen: heat drops by one level immediately.
   - Paint-and-plate garage (three in the city): drive in unseen, pay ɱ150 per heat level, heat clears.
   - Lanes: jeeps cannot follow an auto into bazaar lanes narrower than 3 m.
   - Rain (scripted, late night): police sight range falls from 80 m to 45 m.

**Busted:** you are below 5 km/h with a police vehicle touching, or on foot and grabbed, for 2.5 s. Cost: 10% of cash (minimum ɱ100), vehicle lost, respawn outside the nearest ZMP station with the clock unchanged. Missions restart from their last checkpoint. There is no game over; the debt counter is the only stake.

**Police behaviour, kept simple:** pursue along the road graph, predict your position 1.5 s ahead, try to pull alongside and squeeze. They rubber-band lightly (plus or minus 10% speed) so chases stay close without feeling scripted. They never shoot.

### 2.9 Money and progression

- **Currency:** mohur (ɱ).
- **The debt:** ɱ50,000, always on screen. It is the progress bar for the whole game.
- **Income:** missions (the bulk), fare runs (ɱ80 to ɱ250), stunt jumps (ɱ100 each, once), repo list (ɱ400 per car).
- **Costs:** repairs ɱ200, paint-and-plate ɱ150 per heat level, bust fines.
- **Mission payouts** are tuned so the three main jobs alone do not clear the debt; the final job erases the remainder as a story beat (section 4). The player is never asked to grind.
- **Progression is narrative and temporal:** each completed mission advances the night and unlocks the next district's activities. No skill trees, no levelling, no shop of upgrades. Upgrades are on the CUT list.

---

## 3. World

### 3.1 Size and shape

- **Playable area:** about 1.2 km by 1.0 km. Roughly 9 by 8 blocks of varying size, one elevated expressway, one river mouth with a drawbridge, a seafront curve.
- **Crossing time:** 50 to 60 s corner to corner at speed. Small enough to learn in one session, large enough for a two-minute chase without repeating streets.
- **Roads:** a hand-authored graph, not a uniform grid. Three road widths: arterial (4 lanes), street (2 lanes), lane (autorickshaw only). The grid is deliberately broken by the river, the old town's diagonal lanes and the seafront curve, because a perfect grid is the clearest signature of procedural generation.
- **Edges:** sea on the south and east, river on the north, a rail embankment and a tunnel mouth (closed, "festival diversion") on the west. No invisible walls.

### 3.2 Districts

| District | Identity | Roads | Gameplay role | Landmark |
|---|---|---|---|---|
| **Stilt Town** | Houses on stilts over the tidal flat, plank walkways, the expressway roaring overhead. Home | Narrow, wet, a few ramps | Start, garage, Kabir, tutorial | The Varma garage with its hand-painted sign; Auntie Signal's water tower with a radio mast |
| **Lamp Quarter** | Old town. All-night flower market, tailors, sweet shops, lanes strung with lamps | Diagonal lanes, one market street, tight | Escape maze; best place to lose heat in an auto | The Hour Gate, a four-faced clock arch over the market street |
| **The Ledger** | Finance district. Glass towers with video-screen façades, valets, empty wide boulevards at night | Wide, fast, right angles | Top-speed driving, locked luxury cars, most police | Tide Board Tower, tallest building, a slow-scrolling message screen wrapping its crown |
| **The Crescent** | Curving seafront boulevard of 1930s hotels and a sea wall | One long sweeping arterial, a promenade you can drive on | The drift corner of the city; the wedding | Aurelia Palace hotel; the breakwater lighthouse |
| **Kolbari Docks** | Container port, gantry cranes, rail sidings, the syndicate's ground | Open yards, container canyons, ramps | Stunts, deliveries, mission endings | The Tollgate Bascule drawbridge; four gantry cranes |
| **The Spine** | Elevated expressway crossing the city north to south, with one unfinished off-ramp | Four lanes, no cross traffic | Fast travel by skill; one large jump | The unfinished ramp, which ends in mid-air above the docks |

Every landmark is tall, lit and visible from most of the map, so a player navigates by sight within five minutes.

### 3.3 Density targets

Counts are simultaneous and within about 150 m of the player; everything is pooled and recycled outside that radius.

| | MUST | SHOULD | Notes |
|---|---|---|---|
| Moving traffic | 15 | 30 | Follows the road graph, obeys two-phase signals, brakes for the player |
| Parked cars | 40 | 80 | Static until touched |
| Pedestrians | 20 | 60 | Concentrated in Lamp Quarter and The Crescent; almost none in The Ledger at night |
| Police on patrol | 2 | 4 | Before any heat |

Traffic mix by district: autos and painted trucks in Stilt Town and the docks, sedans and taxis elsewhere, the occasional luxury car in The Ledger. Pedestrian behaviour is: walk a path, stop at stalls, dodge cars, flee sirens. Nothing more.

**The procession** in the showpiece mission is a scripted set piece (band, lamp bearers, dancers, the car), not systemic crowd AI.

### 3.4 Time and weather

Time is **tied to mission progress**, with slow drift inside each phase.

| Phase | When | Look and feel |
|---|---|---|
| Dusk | Start through mission 1 | Low gold sun, long shadows, lamps being lit one street at a time |
| Lamp night | Missions 2 and 3 | Full dark, every lamp lit, fireworks over The Crescent at intervals |
| Monsoon break | Triggers mid-chase in mission 3 | Lightning flash, wall of rain, wet reflective roads, grip down 10%, police sight range down |
| Dawn | After the showpiece | Rain clears, pale light, lamps guttering, city nearly empty |

After the story completes, free roam unlocks a 24-minute full cycle (COULD tier).

### 3.5 Radio and ambient audio

Three stations, all original, switched with R. Each is a looped 4 to 6 minute programme of music plus idents and host lines.

| Station | Sound | Host |
|---|---|---|
| **Signal 88.8** (pirate) | Slow synth and tabla night-drive music | Auntie Signal herself; mission-aware lines ("someone is making the Ledger very nervous tonight") |
| **Baaja 101** | Wedding brass band and dhol, flat-out | A hyperactive host; this is the chase station and the showpiece forces it on |
| **Port Control** | No music. A dock dispatcher reading announcements | Deadpan, increasingly strange notices; this is where the jokes live |

**Music sourcing is an open question for the team.** The tool list covers LLMs (Claude or Codex) and hosted image and video models; it does not name a music model. Options in order of preference: (a) a hosted audio or music model if one is available, (b) CC0 tracks with licences recorded in the repo, (c) procedural WebAudio loops. Do not use any music without a clear licence. Host voice lines need text-to-speech; the same question applies. Fallback: host lines appear as on-screen radio text with a squelch sound, which still works.

**Ambient layers:** per-district beds (market murmur, sea wall, dock machinery, expressway hum) crossfaded by position; rain; distant fireworks; temple-less, generic festival bells; sirens with Doppler shift. The police scanner cuts over the radio at heat 2 and above with template-driven lines ("auto, yellow, heading into Lamp Quarter... again").

---

## 4. Content

### 4.1 Missions

Five in total: a tutorial, three jobs and an optional finale. Each lists its beats, what it teaches and its fail conditions.

#### M0: "Keys" (tutorial, 90 s, Stilt Town, dusk)

*Teaches: walking, entering a vehicle, driving, handbrake, pace notes.*

1. Title card dissolves into the garage. Kabir is under a truck, talking. The debt counter appears for the first time: ɱ50,000.
2. Walk to the autorickshaw. Enter.
3. Drive the plank ramp up to the street. First pace note is spoken: "RIGHT 4, opens."
4. Kabir, on the phone: "Handbrake at the water tower. You remember how." A marked hairpin. Drift it.
5. Arrive under the water tower. Auntie Signal's voice comes from a loudspeaker. She offers the first job.

Cannot be failed.

#### M1: "Paper Round" (3 min, Lamp Quarter, dusk)

*Teaches: timed driving in tight spaces, heat 1, escaping through lanes.*

1. Collect three envelopes from shopkeepers around the flower market: 75 s, in the auto.
2. The envelopes are money other families owe; Ila is collecting it before the Tide Board's men do.
3. At the third pickup a Tide Board sedan arrives. Kabir: "Do not let them follow you home."
4. Lose the tail: break line of sight for 8 s. The lanes are the intended answer.
5. A patrol jeep sees the chase. Heat 1. Lose that too. First use of the search phase.
6. Return to the water tower.

Payout: ɱ6,000. Fail: timer expires, or busted. Checkpoint after beat 3.

#### M2: "Borrowed Chrome" (4 min, The Ledger to Kolbari Docks, night)

*Teaches: stealing a locked car, damage, the paint-and-plate garage.*

1. A Kestrel GT sits in the valet line outside Tide Board Tower. A valet walks a 12 s loop.
2. Approach on foot while the valet's back is turned. Hold F for 1.5 s. The alarm goes regardless: heat 2 immediately.
3. Deliver it to a container at the docks. **The payout falls with damage**, shown as a live "condition" value: ɱ12,000 at perfect, ɱ5,000 floor.
4. The buyer will not open the container while you have heat. The pace notes offer a paint-and-plate garage on the way.
5. Drive into the container. Doors close. Auntie Signal mentions, lightly, that the Chairman's son gets married tonight and the procession car is "an heirloom".

Fail: car destroyed, busted. Checkpoint on entering the car.

#### M3: "The Baraat Job" (SHOWPIECE, 4 to 5 min, The Crescent to Lamp Quarter to Kolbari Docks, night into monsoon)

A baraat is a groom's wedding procession. The target is the Chairman's 1958 Sultana Imperial convertible, which leads it. The debt ledgers for all of Stilt Town are locked in its boot.

*Every system in the game appears once, in order, in under five minutes.*

| # | Beat | What the player does | What makes it a showpiece |
|---|---|---|---|
| 1 | **The procession** | Arrives at The Crescent in the auto. The camera lifts in a 4 s authored move over the procession: brass band, lamp bearers, fireworks, the Sultana rolling at walking pace | The single most beautiful frame in the game. Baaja 101 is playing from the band itself, in the world |
| 2 | **The approach** | On foot. Walks into the crowd alongside the car. Guards' attention is shown as cones; a firework burst makes them look up for 3 s | A calm, readable beat before the noise |
| 3 | **The take** | F. Ila vaults the door; the chauffeur bails out | The band stops mid-bar. One beat of silence. Then the dhol comes back at double time, now on the car radio |
| 4 | **Along The Crescent** | Heat 3 at once. A long sweeping drift past the hotels with jeeps joining from side streets | The Sultana's long, loose slide on the game's best corner; garlands streaming off the car |
| 5 | **Through the flower market** | Pace note: "LEFT 2, market, DON'T LIFT." Drives straight down the market street under the Hour Gate | Stalls burst into clouds of marigold petals. Petals stick to the screen edge. A scripted awning collapse takes out the lead jeep in slow motion |
| 6 | **The monsoon breaks** | Exits the market onto the arterial. Lightning, then rain | Whole-screen lighting change in one second; roads turn to mirrors; grip shifts; heat 4, a searchlight finds the car |
| 7 | **The Tollgate Bascule** | Kabir: "They're raising the bridge. Ila. They are raising the bridge." Full throttle up the rising deck | Slow motion at the lip, camera swings to profile, lightning silhouettes the car in the air, radio cuts to silence, lands, music slams back |
| 8 | **Vanishing** | Jeeps stop at the bridge. The searchlight still has her. Into the container canyons; lights off (automatic); break line of sight | Search phase with the helicopter cone sweeping the stacks |
| 9 | **The boot** | Drives into Kabir's waiting truck. Cut to the boot opening: ledgers | The debt counter, on screen all night, flickers and spins down to **ɱ0**. Dawn starts to break |

Fail: car destroyed, busted, falling short of the bridge (respawn at beat 6). Checkpoints at beats 3, 5 and 7. **Demo safety:** the bridge jump has a hidden assist; any approach above 90 km/h succeeds.

Payout: the remaining debt, whatever it is.

#### M4: "Dawn Tide" (finale, COULD tier, 3 min, The Spine to the docks, dawn)

The Chairman's container ship is leaving with the buyers' goods and M2's car. Race the length of The Spine against a visible ship moving down the harbour, take the unfinished off-ramp, and land on the quay to cut the mooring crane's power. Empty roads, pale light, no police: a victory lap with one huge jump. If cut, M3 beat 9 goes directly to the ending card.

### 4.2 Side activities

| Activity | Tier | Description |
|---|---|---|
| **Fare runs** | MUST | In the auto, pick up a waving passenger, deliver before their patience runs out. Each passenger has one preference, shown as a single icon: *fast*, *smooth* (no collisions) or *thrilling* (drifts and near misses). Reuses the mission pickup and drop-off code |
| **Lamp jumps** | SHOULD | 8 stunt ramps, each framed by a ring of lamps. Slow motion and a photo-style freeze frame on a clean landing |
| **Repo list** | SHOULD | 5 specific parked cars around the city, described by Kabir in a one-line clue. Find each, steal it, bring it to the garage |
| **Flash cameras** | COULD | 6 speed cameras; set a top speed past each. Cheap, replayable |
| **Photo mode** | COULD | Pause, free camera, hide UI. Useful for the write-up as much as for the player |

---

## 5. Five-minute demo script

Assumes MUST and SHOULD tiers are complete. The build includes a **demo launcher**: the title screen offers "Begin the night" (full game) and "The Baraat Job" (jumps to M3 with the right time of day, vehicle and cash). A hidden key (F9) skips to the next checkpoint in case something goes wrong live.

| Time | What the reviewer sees and hears |
|---|---|
| 0:00 | `npm run dev`, browser opens. Loads in under 5 s behind a painted key-art card |
| 0:05 | **Title screen.** A looping generated video of Zafrana at dusk behind the title *SAFFRON HEAT*; lamps flicker; Signal 88.8 plays quietly. Menu: Begin the night / The Baraat Job / Made with |
| 0:15 | Presenter selects **Begin the night**. A 6 s illustrated intro: three painted panels with Ila's narration establish the debt and the dawn deadline |
| 0:25 | **M0.** Garage interior opens to the street. Debt counter ticks up to ɱ50,000 and settles in the corner. Presenter walks to the auto, gets in |
| 0:40 | Drives up the ramp. First spoken pace note. Dusk light, lamps coming on along the street as the car passes |
| 0:55 | Handbrake hairpin under the water tower. Camera swings wide; tyres chirp. Auntie Signal offers M1 |
| 1:05 | Presenter declines for now and **free-roams for 40 s**: drives into Lamp Quarter, flags a fare (passenger wants *thrilling*), threads a lane, near-misses fill Nerve, boosts down the market street |
| 1:30 | Presses **P: provenance view.** The world freezes; every AI-generated surface in view gets a label: model, prompt, seed. Presenter points at a film poster and a painted truck. Ten seconds, then resumes |
| 1:45 | Deliberately clips a patrol jeep. Heat 1, then 2. Scanner cuts over the radio. A 20 s chase; ducks into a lane; search cones on the minimap; heat clears. "That is the systemic loop." |
| 2:15 | Pause, **The Baraat Job** from the menu. Hard cut to night |
| 2:20 | **Beat 1.** Camera lifts over the procession. Fireworks. The brass band is audible from the street |
| 2:35 | **Beats 2 and 3.** Walk in, wait for the firework, take the car. Silence, then the dhol |
| 2:50 | **Beat 4.** The Crescent drift, jeeps pouring in, heat 3 |
| 3:15 | **Beat 5.** Flower market. Petals everywhere. Awning takedown in slow motion |
| 3:40 | **Beat 6.** Lightning. Rain. The whole image changes. Heat 4, searchlight |
| 4:00 | **Beat 7.** The bridge. Kabir on the phone. Slow motion, silhouette, silence, landing |
| 4:20 | **Beat 8.** Container canyon, lights off, searchlight sweeping, heat lamps flash and go out |
| 4:40 | **Beat 9.** Into the truck. The boot. The debt counter spins to ɱ0 |
| 4:50 | Dawn. End card: one painted image of Stilt Town in morning light, the title, and a line: *"Every image in this city was generated. Every line was written by a model. Press P anywhere."* |
| 5:00 | Presenter opens the architecture overview |

Rehearse this path daily from day 3. Any bug on this path outranks any feature off it.

---

## 6. Scope tiers

### MUST: playable by end of day 3 (Wed 23 Dec)

- City blockout of all five districts with final road layout, collision, and the six landmarks as recognisable silhouettes
- On-foot movement, enter and exit, steal parked and occupied cars
- Driving model with handbrake drift, tuned for the auto and the sedan
- Chase camera with speed FOV and drift yaw
- Traffic (15) and pedestrians (20) that dodge
- Heat levels 1 to 3, line of sight, search phase, busted
- Debt counter, money, minimap
- M0 and M1 complete
- M3 playable end to end in grey-box form: no petals, no rain, the bridge jump works
- Fare runs
- One radio station with music
- Dusk and night lighting states
- Title screen, pause menu, runs from one command

### SHOULD: end of day 4 (Thu 24 Dec)

- M3 fully dressed: procession, petals, awning takedown, monsoon transition, slow-motion bridge, debt spin-down
- M2
- Heat 4 with searchlight; roadblocks; paint-and-plate garages
- Sultana, truck and police jeep handling
- Pace notes, spoken and on screen
- Nerve meter and boost
- All three radio stations, scanner chatter, district ambience
- AI-generated signage, posters, truck art and portraits placed throughout; provenance view (P)
- Density raised to SHOULD targets
- Lamp jumps, repo list
- Demo launcher and checkpoint-skip key
- Gamepad

### COULD: day 5 (Fri 25 Dec), only after the demo path is rehearsed clean

- M4 "Dawn Tide"
- Generated video on The Ledger's tower screens and for the title loop
- Flash cameras, photo mode
- Free-roam day and night cycle
- Optional runtime LLM radio host (section 7.3)
- Dawn lighting polish, ending card

Day 5 is mostly README, architecture overview, a recorded fallback video of the demo path, and bug fixing. Budget no more than half a day of it for new features.

### CUT: explicitly not building

| Cut | Why |
|---|---|
| Guns, melee combat, player or NPC death | Section 2.7 |
| Motorbikes, boats, aircraft | Animation and physics cost |
| Enterable interiors (beyond the garage as a static scene) | Each one is a level |
| Vehicle upgrades, shops, clothing, safehouses | Progression is the night itself |
| Skill trees, XP, collectibles beyond the 8 jumps | Padding |
| Multiplayer | Out of scope by an order of magnitude |
| Save system beyond "last completed mission" in local storage | A 25-minute game does not need it |
| Mobile and touch controls | Reviewers are on laptops |
| Systemic crowd simulation, pedestrian schedules | Scripted set pieces look better for the cost |
| Full day cycle during the story | Breaks the "one night" structure |
| Branching dialogue, multiple endings | One good ending |
| Difficulty settings | Tuned easy; a reviewer must finish M3 first try |

---

## 7. Where AI-generated content fits

The brief is AI used to **build** the game. The design makes that visible inside the game rather than only in the README.

### 7.1 Image and video models

Model names below are roles, not confirmed IDs; the architecture owner should confirm which image and video models are available.

| Asset | Volume | Use in game | Why it suits generation |
|---|---|---|---|
| Shop signs and hoardings | 80 to 120 | Every storefront in Lamp Quarter and The Crescent | Volume and variety a person could not paint in a week; this is what makes the city look inhabited |
| Film posters, festival posters, political-style notices | 30 to 40 | Walls, bus shelters, the expressway pillars | World-building per square metre |
| Truck and autorickshaw painted liveries | 12 to 16 | Vehicle textures | The most distinctive visual in the setting; each vehicle becomes individual |
| Billboards for invented brands | 15 to 20 | The Ledger, The Spine | Also carries jokes and Chairman Sehgal's face |
| Character portraits | 5, with 3 expressions each | Dialogue cards, phone calls | Gives the cast faces without character modelling |
| Mission briefing and intro panels | 12 to 15 | Mission start, intro, ending | Replaces cutscenes |
| Title key art, loading cards, end card | 4 to 6 | Front end | First impression |
| Sky panoramas | 4 (dusk, night, storm, dawn) | Skybox | If the art direction wants painted skies |
| Radio station logos, UI stamps | 6 to 10 | Radio switcher | Small, cheap, polished |
| **Video:** title-screen loop | 1, 5 to 8 s | Behind the main menu | Strongest single use of the video model |
| **Video:** tower screen loops | 3 to 4 | Video textures on Tide Board Tower | A generated advert playing on a building you drive past |
| **Video:** mission stingers | 2 to 3, 4 s each | M3 intro, ending | COULD tier |

All generated art shares one style prompt prefix owned by the art director, so 200 images read as one city.

### 7.2 LLM-written text (authored at build time, shipped as JSON)

- Mission dialogue and phone calls for the five characters
- Three radio programmes: host scripts, idents, Port Control's announcements
- Pedestrian and driver barks, 150 to 200 lines in pools by situation (dodged, carjacked, passenger thrilled, passenger terrified)
- Police scanner templates with slots for vehicle, colour, district and direction
- Shop names, brand names and billboard copy, which then become the prompts for the signs in 7.1, so text and image stay consistent
- Pace notes for mission routes
- Fare-run passenger one-liners and repo-list clues

One character bible and one tone guide feed every prompt. A human reads and edits the output; the write-up should say so honestly, with examples of what was changed and why.

### 7.3 The provenance view (design feature, not only tooling)

Every generated asset is recorded in a manifest with its model, prompt, seed and date. Pressing **P** in game freezes the world and labels each generated surface in view with that record. The main menu's "Made with" page lists the totals: how many images, videos and lines, from which models.

This is the single most useful feature for this audience. It answers "how was AI used to build this" by letting the reviewer point at anything in the city and see where it came from.

### 7.4 Cheap runtime AI wins (all optional, all with offline fallbacks)

| Idea | Cost | Verdict |
|---|---|---|
| **Scanner chatter from game state** | Templates only, no model call | Do it. Feels intelligent, costs nothing |
| **Live radio host** | One LLM call every 60 to 90 s with a short event log ("stole a taxi, 12 s drift, lost heat 3 in Lamp Quarter"); returns two sentences for Auntie Signal | COULD tier. Off unless an API key is present; canned lines otherwise. Never on the critical path |
| **Post-night newspaper** | One call at the end: a front page for the *Zafrana Tide-Herald* written from the player's actual statistics | COULD tier. Good closing screenshot |
| LLM-driven NPC conversation, generated missions | High cost, high latency, unpredictable in a live demo | No |

The game must run identically with no network connection.

---

## 8. Game feel: what separates premium from generic

Rules first, then the list.

- **Every action gets a response in three channels:** something moves, something sounds, something on the UI acknowledges it.
- **Restraint over constant noise.** Screen shake that never stops is as flat as none. Big effects are reserved for big moments.
- **Silence is an effect.** The two best moments in M3 (the take, the jump) are the two where the music stops.

### Driving

- FOV widens with speed; a slight vignette and edge streaks above 120 km/h
- Camera lags and yaws in drifts; a low shake on rough surfaces (planks, cobbles) and none on tarmac
- Tyre smoke and skid marks that persist for 30 s; marks are wet-dark in rain
- Engine audio as pitch-shifted layered loops with a clear shift point; a chirp on drift entry; a different surface sound per district
- Sparks on scrapes; headlights and tail-lights that respond to braking; brake lights glow on wet road
- Suspension: the body rolls in corners, squats on launch, dips on braking. This is 20 lines of code and makes more difference than any other single item
- Landing a jump: suspension bottoms out, dust or spray ring, a single camera thump, 80 ms of hit-stop

### Impact and consequence

- Hit-stop on heavy collisions: 60 to 100 ms, scaled by impact
- Screen shake scaled by impact energy, directional (away from the hit), decaying in under 0.4 s
- Breakables everywhere along the main routes: stalls, crates, cones, lamp strings, puddles. Each with its own particle and sound. Driving through the flower market should be the most satisfying 6 seconds in the game
- Petals and raindrops that land on the camera lens and slide off
- Environmental takedowns get 0.6 s at 30% speed with the camera turned to look at the pursuer

### Heat

- Raising heat: a lamp ignites on the HUD with a matchstrike sound; the music adds a percussion layer per level
- Siren audio with Doppler; red and blue light sweeps across wet surfaces and building fronts before the jeep is visible
- Search phase: music drops to a low pulse, lamps flicker, the minimap dims except for vision cones
- Clearing heat: lamps go out one at a time with a breath sound; the music exhales into the district's ambience
- Busted: time slows, colour drains, a stamp lands on screen, a scanner voice signs off. Two seconds, then back in the game

### Camera and transitions

- Mission start: a one-line title card over a held frame, with the mission name set as though it were a film poster. No loading screen
- The time-of-day changes are events with a designed transition, never a slider: lamps igniting along a street at dusk, the lightning cut into rain, the rain thinning into dawn
- Entering a vehicle: the camera pulls back and lowers over 0.5 s while the radio fades up from inside the car, muffled until the door shuts
- Authored camera moves only at three moments: the procession reveal, the bridge jump, the boot opening. Rare, so they land

### Audio

- Radio is diegetic: muffled from outside the car, cut by tunnels and underpasses, ducked under phone calls
- The procession band is a positional audio source in the world that hands off to the car radio at the moment of the theft
- Pace notes are voiced by Ila in a flat, quick co-driver's read, and they are slightly ahead of the corner, as real notes are
- UI sounds are physical: paper, brass, glass, matches. No synthetic beeps

### UI moments

- The debt counter is a mechanical-feeling counter: digits roll, it clunks when it settles, and it rattles slightly when you take a fine
- Money earned flies from the world position of the event to the counter
- Minimap is drawn as a hand-inked harbour chart, rotated to heading **[suggestion for art direction]**
- Dialogue appears as a portrait card and one or two lines, never a box of text that blocks the road
- The HUD hides itself after 4 s of uneventful driving and returns on any change. A clean frame is the default state
- Pause is the world frozen and dimmed with the radio still playing, quieter

### The first 30 seconds

Title, a voice, a number, a vehicle, a corner. The player is drifting an autorickshaw around a hairpin under a water tower within 55 seconds of launch, with no tutorial text boxes: Kabir tells you what to do on the phone, and the game waits.

---

## 9. Dependencies and open questions for the other two plans

| For | Item |
|---|---|
| Architecture | This design assumes 3D third-person. Confirm, or the camera table and stunt content change |
| Architecture | Time of day driven by mission state; four discrete lighting states with authored transitions |
| Architecture | Scripted set-piece support: triggers, slow motion (global time scale), authored camera splines, breakables |
| Architecture | Asset manifest with model, prompt and seed per file, readable at runtime for the provenance view |
| Architecture | Demo launcher and checkpoint skip are requirements, not conveniences |
| Art direction | Lamps as the heat indicator; the inked-chart minimap; painted mission cards. All suggestions |
| Art direction | One shared style prefix for all generated images and a review pass on names and signage |
| Art direction | Pedestrians and the on-foot protagonist are seen small and from above by design; the detail budget belongs to vehicles, signage and light |
| All | Music and voice sourcing is unresolved (section 3.5). Needs a decision on day 1 |
| All | The title *Saffron Heat* and the name *Zafrana* should get a quick search for existing games or trademarks before the repo goes out |

## 10. Risks

| Risk | Mitigation |
|---|---|
| Driving does not feel good by day 2 | It is the first thing built and the only thing tuned on day 1. Nothing else matters if this fails |
| M3 set pieces overrun | Grey-box M3 is in MUST. Dressing order on day 4: bridge jump, petals, rain, procession, awning. Stop wherever time runs out; each step is shippable |
| Crowd density hurts frame rate | The procession is scripted and can use cheap flat figures; systemic pedestrians fall back to MUST counts |
| Generated art is inconsistent | Shared style prefix, one palette, a human cull. Generate three times what is needed |
| Live demo failure | Demo launcher, checkpoint skip, bridge-jump assist, a recorded video in the repo |
| The no-guns decision reads as "less than GTA" | State it as a design position in the README, in one paragraph, with the reasons from section 2.7 |

# 00 — Build Plan (merged)

Supersedes conflicts between 01-art-direction, 02-game-design and 03-architecture. Where this file is silent, those docs stand.

## Decisions

| Area | Decision | Why |
|---|---|---|
| Look | **MIRAZH** (01): bleached brutalist resort-port, sea receded 4 km, daylight, telephoto, faded-print grade | Most novel option; box architecture suits a 5-day build |
| Amplification | **"Clean premium"**: fewer, larger, finished surfaces; generous negative space in HUD; crisp silhouettes against haze; restraint over clutter (Lenny article, technique 6: subtract) | User asked for a clean visual appeal that is unparalleled |
| Gameplay | From 02, re-staged in Mirazh: no guns (ramming, spin-outs), rally pace notes instead of GPS line, time of day advances with mission progress (late afternoon → Long Gold → Blue Salt dusk) | Keeps 02's three bets; dusk replaces night |
| Scale | City core ~700 m × 700 m (Terraces, Mikro, Old Port) + **The Floor**: a 3 km × 3 km dried seabed with ship graveyard and brine pools | The seabed is cheap to render and makes the world feel huge in a browser |
| Renderer | **WebGLRenderer + pmndrs `postprocessing` + N8AO**, not WebGPU | 03 chose WebGPU for wet-night SSR; daylight Mirazh does not need SSR, and WebGL is the lower-risk, better-known path. Custom shaders via `onBeforeCompile` |
| Physics | Rapier (`@dimforge/rapier3d-compat`), raycast vehicle | As 03 |
| Stack | Vanilla Three.js, TypeScript, Vite, DOM HUD (no framework unless needed) | As 03 |
| Image assets | **Provider-agnostic pipeline.** Today: Codex CLI image generation (ChatGPT subscription) and procedural textures. Later: a hosted image model, same prompt files | No image-model access yet; do not block on it |
| Video | Deferred until a video model is available; menu uses the live 3D scene | |
| Music / voice | Out of scope for v1. Light procedural SFX only (engine, impacts) | |
| Run | `npm install && npm run dev`, no keys needed | |

## Process (from Lenny's Newsletter, "How to turn your AI into a world-class designer", Anshu Chimala, Sep 2026)

1. **Seed strings** for exploration: shell-generated random strings drive variant directions so the model does not converge on its default.
2. **Critic loop**: a separate Fable critic in a fresh context sees only screenshots, names the aesthetic, imagines a top studio's version, lists the biggest gaps, scores /10, penalises anything obviously AI-made. Fixed critic prompt; stop at ≥9/10 or after a capped number of rounds. Implementer never writes the critic's rubric.
3. **Player reviewers**: separate Fable agents play scripted sessions via Playwright (screenshots + short captured sequences) and report as players: first-30-seconds impression, what felt cheap, what they would screenshot and share.
4. **Real imagery over CSS/gradients**: generated murals, posters, portraits, materials.
5. **Subtract pass** at every gate: list what to remove before adding anything.

## Schedule

| Day | Goal | Gate |
|---|---|---|
| Sun 20 (tonight) | Scaffold, renderer, sun, AgX, grade, tide-line shader, grey-box city + seabed, drivable car, screenshot harness | Grey-box at Long Gold feels like the anchors |
| Mon 21 | Building kit + facades, vehicles + factory paint, camera, salt plume, dust, first generated murals/materials | Critic round 1 on hero shots 1–3 |
| Tue 22 | Traffic, Authority pursuit + signal-mast heat, HUD in real type, missions M0–M1, menu dissolve | Player-review round 1 |
| Wed 23 | Showpiece mission, dusk state, windows, beacons, portraits, map screen | Feature freeze tonight; critic + player round 2 |
| Thu 24 | Polish, performance, subtract pass, README, ARCHITECTURE.md, AI_WORKFLOW.md, clean-clone test | Critic ≥9/10 on hero shots |
| Fri 25 | Submit | |

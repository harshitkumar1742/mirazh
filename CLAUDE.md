# MIRAZH — agent instructions

Original open-world driving/crime sandbox in the browser. A fictional brutalist resort-port whose sea has receded 4 km. Daylight, telephoto, faded-print grade. **Visual quality is the top priority.**

Read first: `planning/00-build-plan.md` (decisions), `planning/01-art-direction.md` (the look; its ban list is binding), `planning/02-game-design.md` (gameplay, re-staged in Mirazh per 00).

## Hard rules
- Original IP. No GTA names, characters, map layouts, star wanted level, radar-circle minimap, weapon wheel, "wasted/busted" screens, or loading-art style.
- Ban list: no neon/night-city look, no purple/blue gradients or glassmorphism, no Inter/Roboto/Orbitron/Bebas, no stock low-poly look, no chromatic aberration, no text baked into generated images.
- Colours only from `src/core/palette.ts`. Traffic paint only from `FACTORY`.
- Every static mesh uses `weathered()` from `src/render/weathered.ts` (tide line, dust, variation) unless there is a written reason.
- Fonts: Sofia Sans Extra Condensed (signage/HUD), Old Standard TT (text), Martian Mono (numbers). Already installed via @fontsource.
- Subtract before you add. If a detail does not say "the sea left", cut it.

## Stack
Three.js 0.187 (WebGLRenderer) + pmndrs `postprocessing` + N8AO, Rapier 0.21 (`@dimforge/rapier3d-compat`), TypeScript, Vite. No framework for the HUD (plain DOM + CSS).

## Layout
- `src/core` palette, rng, input · `src/render` renderer, grade, sky, weathered material, camera, plume, time of day
- `src/world` terrain (seabed, pools), city (roads, blocks, sea wall, ramps, cranes), ships, car mesh
- `src/physics` Rapier setup · `src/sim` vehicle and gameplay systems · `src/ui` HUD · `src/debug/shots.ts` hero shots
- World axes: +z = south = toward the seabed; coast/sea wall at z=0; city on land z<0 at y=0; seabed ~y=-6 to -9. Car forward is local +x.

## Verify visually — always
`npm run dev` (port 5173), then `node scripts/shots.mjs [shotName ...]` writes PNGs to `docs/shots/tmp/`. Look at them before claiming anything works. `window.__game` exposes `shot(name)`, `setTime(t)`, `teleport(x,y,z,yawDeg)`, `drive({throttle,steer,handbrake})`, `state()`.
Run `npx tsc --noEmit` before finishing.

## Working with other agents
Several agents work in this tree at once. Only edit the files your brief says you own. `src/main.ts` is shared: keep edits there to small, clearly commented integration calls. Never revert someone else's change. Don't commit; the lead commits.

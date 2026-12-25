import * as THREE from 'three';
import { WORLD, P } from '../core/palette';

/**
 * The shared MIRAZH weathering material (art direction §2.4):
 *  - tide line: a white salt crust at one absolute altitude across every object
 *  - staining + rust streaks below it
 *  - dust settle on up-facing surfaces
 *  - large-scale colour variation, board-marked concrete lines
 *  - optional procedural facade (window bays, recessed balconies, lit windows at dusk)
 * Every static mesh in the world goes through this. No asset ships with stock materials.
 */
export const globalUniforms = {
  uTide: { value: WORLD.tide },
  uTime: { value: 0 },
  uDusk: { value: 0 }, // 0 day → 1 blue salt
  uNight: { value: 0 }, // 0 → 1 Moon Salt
  uSquall: { value: 0 }, // 0 → 1 salt squall (render/weather.ts); the seabed streams salt snakes
  uSalt: { value: new THREE.Color(P.salt) },
};

export interface WeatherOpts {
  color: number;
  roughness?: number;
  metalness?: number;
  tide?: number; // strength of tide line 0..1
  dust?: number; // dust settle 0..1
  lines?: number; // board-marked concrete 0..1
  facade?: 0 | 1 | 2 | 3; // 0 none, 1 slab windows (3.0 m bays), 2 panel housing (3.6 m bays, balcony doors), 3 terrace (4.0 m bays, tall glass)
  variation?: number;
  rust?: number;
  /** Emissive glow that only switches on at dusk (lamp heads, kiosk windows). Colour hex. */
  duskGlow?: number;
  duskGlowI?: number;
  /** rust/grime streaks running down from edges at any height (cranes, hulls, walls) 0..1 */
  streaks?: number;
  streakColor?: number;
  /** painted boot-top: below this height above the object's origin the hull is antifouling-dark. <0 = off */
  bootTop?: number;
  bootColor?: number;
  /** cast-in-place panels: width in metres; per-panel value shifts + joint lines. 0 = off */
  panels?: number;
  /** vertical corrugation pitch in metres (sheds, containers). 0 = off */
  ribs?: number;
  /** 1 = asphalt (cracks, tar patches, oil, sand), 2 = road paint (worn, broken up toward asphalt) */
  road?: number;
  /** surface family: 1 = white silicate brick (coursing + staggered joints), 2 = raw grey panel (dark seams every bay/floor) */
  skin?: number;
}

const NOISE = /* glsl */ `
float mzHash(vec2 p){ p = fract(p*vec2(123.34,456.21)); p += dot(p,p+45.32); return fract(p.x*p.y); }
float mzHash3(vec3 p){ return fract(sin(dot(p, vec3(12.9898,78.233,37.719)))*43758.5453); }
float mzNoise(vec2 p){ vec2 i=floor(p), f=fract(p); vec2 u=f*f*(3.0-2.0*f);
  return mix(mix(mzHash(i),mzHash(i+vec2(1,0)),u.x), mix(mzHash(i+vec2(0,1)),mzHash(i+vec2(1,1)),u.x), u.y); }
float mzFbm(vec2 p){ float v=0.0, a=0.5; for(int i=0;i<4;i++){ v+=a*mzNoise(p); p*=2.03; a*=0.5; } return v; }
`;

export function weathered(o: WeatherOpts): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({
    color: o.color,
    roughness: o.roughness ?? 0.92,
    metalness: o.metalness ?? 0,
  });
  const local = {
    uTideAmt: { value: o.tide ?? 1 },
    uDustAmt: { value: o.dust ?? 0.6 },
    uLines: { value: o.lines ?? 0 },
    uFacade: { value: o.facade ?? 0 },
    uVar: { value: o.variation ?? 0.08 },
    uRust: { value: o.rust ?? 0.5 },
    uDuskGlow: { value: new THREE.Color(o.duskGlow ?? 0x000000).multiplyScalar(o.duskGlowI ?? 0) },
    uStreaks: { value: o.streaks ?? 0 },
    uStreakCol: { value: new THREE.Color(o.streakColor ?? 0x6e3a22) },
    uBootTop: { value: o.bootTop ?? -1 },
    uBootCol: { value: new THREE.Color(o.bootColor ?? 0x5a2a1c) },
    uPanels: { value: o.panels ?? 0 },
    uRibs: { value: o.ribs ?? 0 },
    uRoad: { value: o.road ?? 0 },
    uSkin: { value: o.skin ?? 0 },
  };
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, globalUniforms, local);
    sh.vertexShader = sh.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         varying vec3 vMzW; varying vec3 vMzN; varying vec3 vMzO; varying vec3 vMzS;`,
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
         vec4 mzW = vec4(transformed,1.0);
         vec3 mzN = objectNormal;
         vec3 mzO = vec3(0.0);
         vec3 mzS = vec3(1000.0);
         #ifdef USE_INSTANCING
           mzW = instanceMatrix * mzW; mzN = mat3(instanceMatrix) * mzN; mzO = instanceMatrix[3].xyz;
           mzS = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
         #endif
         mzW = modelMatrix * mzW; mzO = (modelMatrix * vec4(mzO,1.0)).xyz;
         vMzW = mzW.xyz; vMzN = normalize(mat3(modelMatrix) * mzN); vMzO = mzO; vMzS = mzS;`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         varying vec3 vMzW; varying vec3 vMzN; varying vec3 vMzO; varying vec3 vMzS;
         uniform float uTide, uTime, uDusk, uTideAmt, uDustAmt, uLines, uFacade, uVar, uRust;
         uniform vec3 uSalt; uniform vec3 uDuskGlow;
         uniform float uStreaks, uBootTop, uPanels, uRibs, uRoad, uSkin; uniform float uNight; uniform vec3 uStreakCol, uBootCol;
         ${NOISE}
         float mzWin = 0.0; float mzGlass = 0.0; vec3 mzGlassCol = vec3(1.0, 0.66, 0.36); float mzVert = 0.0;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          vec3 W = vMzW; vec3 N = normalize(vMzN);
          vec3 base = diffuseColor.rgb;
          // planar coordinate along the face for wall patterns
          vec2 wallUV = abs(N.x) > abs(N.z) ? vec2(W.z, W.y) : vec2(W.x, W.y);
          float vert = 1.0 - abs(N.y);
          mzVert = vert;
          // large-scale variation (sun-bleaching, repairs)
          float lv = mzFbm(W.xz*0.035 + W.y*0.02);
          base *= 1.0 + (lv-0.5)*uVar*2.0;
          // board-marked concrete: horizontal formwork lines + tie holes
          if (uLines > 0.0) {
            float board = abs(fract(W.y/0.3) - 0.5);
            float l = smoothstep(0.47, 0.5, board) * 0.06 * vert;
            float grain = (mzNoise(wallUV*vec2(0.6,9.0)) - 0.5) * 0.05;
            base *= 1.0 - (l - grain) * uLines;
          }
          // cast-in-place panels: each pour a slightly different value, dark joints between them
          if (uPanels > 0.0 && vert > 0.5) {
            float pid = floor(wallUV.x / uPanels);
            float pv = mzHash(vec2(pid, floor(W.y / (uPanels * 0.75)) * 0.0 + 3.7));
            base *= 0.9 + 0.2 * pv;
            float jx = abs(fract(wallUV.x / uPanels) - 0.5);
            base *= 1.0 - smoothstep(0.485, 0.5, jx) * 0.25;
            // patched repairs: a few rectangles of fresher concrete
            vec2 rc = floor(wallUV / vec2(uPanels * 0.5, 1.7));
            base = mix(base, base * 1.12, step(0.93, mzHash(rc + 9.1)) * 0.8);
          }
          // second material families for Mikro
          if (uSkin > 0.5 && vert > 0.5) {
            float fl = (W.y - vMzO.y);
            if (uSkin < 1.5) {
              // silicate brick: courses every 0.3 m, staggered head joints, joints fade out at distance
              float row = floor(fl / 0.3);
              float bx = fract(wallUV.x / 0.9 + mod(row, 2.0) * 0.5);
              float by = fract(fl / 0.3);
              float aa = clamp(1.0 - fwidth(fl) * 6.0, 0.0, 1.0);
              float joint = max(1.0 - smoothstep(0.0, 0.08, by), 1.0 - smoothstep(0.0, 0.03, min(bx, 1.0 - bx)));
              base *= 1.0 - joint * 0.16 * aa;
              base *= 0.96 + 0.08 * mzHash(vec2(floor(wallUV.x / 0.9 + mod(row, 2.0) * 0.5), row));
              // soot under every sill-line, lime bloom near the ground
              base = mix(base, base * 0.85, smoothstep(0.75, 1.0, fract(fl / 3.0)) * 0.4);
            } else {
              // raw grey panel: dark caulked seams at every floor and every 3.6 m, each panel a slightly different pour
              float sy = abs(fract(fl / 3.0 + 0.5) - 0.5) * 3.0;
              float sx = abs(fract(wallUV.x / 3.6) - 0.5) * 3.6;
              float seam = max(1.0 - smoothstep(0.02, 0.06, sy), 1.0 - smoothstep(0.02, 0.06, 1.8 - sx));
              base *= 0.92 + 0.12 * mzHash(floor(vec2(wallUV.x / 3.6, fl / 3.0)) + 4.0);
              base = mix(base, vec3(0.16, 0.16, 0.15), seam * 0.7);
              // rain-wash below each seam
              base *= 1.0 - smoothstep(0.5, 0.0, fract(fl / 3.0)) * 0.06;
            }
          }
          // asphalt: a worn street, not a render
          if (uRoad > 0.5 && uRoad < 1.5 && N.y > 0.5) {
            vec2 q = W.xz;
            // tar patches: rectangles of darker, fresher asphalt on a 7 m grid
            vec2 pc = floor(q / vec2(7.0, 5.0));
            vec2 pf = fract(q / vec2(7.0, 5.0));
            float isP = step(0.72, mzHash(pc + 3.3));
            float pr = step(0.12, pf.x) * step(pf.x, 0.12 + 0.3 + 0.5 * mzHash(pc)) * step(0.2, pf.y) * step(pf.y, 0.85);
            base = mix(base, vec3(0.045, 0.042, 0.04) * (0.9 + 0.2 * mzNoise(q * 2.0)), isP * pr * 0.85);
            base *= 1.0 - (1.0 - smoothstep(0.0, 0.015, min(min(abs(pf.x - 0.12), abs(pf.y - 0.2)), abs(pf.y - 0.85)))) * isP * 0.5; // patch edges
            // cracks: thin lines along noise ridges, a crocodile network in old patches
            float cn = abs(mzNoise(q * 0.45) - 0.5) + abs(mzNoise(q * 1.7 + 7.0) - 0.5) * 0.5;
            float crack = (1.0 - smoothstep(0.0, 0.045, cn)) * smoothstep(0.25, 0.55, mzNoise(q * 0.08 + 2.0));
            base *= 1.0 - crack * 0.75;
            // oil stains: dark soft blobs, more often in the middle of lanes
            float oil = smoothstep(0.72, 0.9, mzNoise(q * 0.35 + 11.0)) * smoothstep(0.4, 0.7, mzNoise(q * 0.05));
            base = mix(base, base * 0.4, oil * 0.75);
            // blown sand in pale drifts
            float sand = smoothstep(0.55, 0.85, mzFbm(q * 0.06 + 5.0)) * (0.6 + 0.4 * mzNoise(q * 1.2));
            base = mix(base, vec3(0.78, 0.71, 0.58), sand * 0.55);
          }
          if (uRoad > 1.5 && N.y > 0.5) {
            float wear = smoothstep(0.25, 0.75, mzNoise(W.xz * 0.9)) * 0.6 + smoothstep(0.35, 0.8, mzNoise(W.xz * 4.0)) * 0.3 + smoothstep(0.5, 0.9, mzNoise(W.xz * 14.0)) * 0.3;
            base = mix(base, vec3(0.29, 0.27, 0.25), clamp(wear, 0.0, 0.85));
          }
          // corrugated sheet: vertical ribs read as fine light/dark lines
          if (uRibs > 0.0 && vert > 0.5) {
            float r = sin(wallUV.x / uRibs * 6.2831);
            base *= 0.94 + 0.06 * r;
          }
          // painted boot-top on hulls: the old antifouling below the ship's own waterline
          if (uBootTop > 0.0) {
            float bh = W.y - vMzO.y - uBootTop + (mzNoise(wallUV * vec2(0.6, 2.0)) - 0.5) * 0.25;
            float boot = 1.0 - smoothstep(-0.04, 0.04, bh);
            base = mix(base, uBootCol * (0.85 + 0.3 * mzNoise(wallUV * vec2(1.5, 6.0))), boot * vert);
            // a narrow scuffed white line at the boot-top edge
            base = mix(base, uSalt * 0.9, (1.0 - smoothstep(0.0, 0.12, abs(bh - 0.1))) * 0.5 * vert);
          }
          // rust and grime streaks running down from every top edge, at any height
          if (uStreaks > 0.0 && vert > 0.3) {
            float col = mzNoise(vec2(wallUV.x * 3.1, 0.5)) * 0.6 + mzNoise(vec2(wallUV.x * 11.0, 2.5)) * 0.4;
            float run = smoothstep(0.55, 0.85, col) * (0.5 + 0.5 * mzNoise(vec2(wallUV.x * 5.0, wallUV.y * 0.35)));
            float patchy = smoothstep(0.45, 0.8, mzFbm(wallUV * vec2(0.35, 0.6) + 4.0));
            base = mix(base, uStreakCol, clamp(run * 0.55 + patchy * 0.35, 0.0, 1.0) * uStreaks);
          }
          // procedural facade. Bays sit on a WORLD grid so the kit's real geometry (fins, balconies) lines up.
          // Slab towers (facade 1) keep their short end walls blank: those are the mural canvases.
          bool endWall = uFacade < 1.5 && ((abs(N.x) > abs(N.z)) ? (vMzS.z < 20.0 && vMzS.x > vMzS.z*1.6) : (vMzS.x < 20.0 && vMzS.z > vMzS.x*1.6));
          if (uFacade > 0.5 && vert > 0.5 && !endWall) {
            float seed = mzHash(vMzO.xz*0.13);
            float floorH = 3.0;
            float bay = uFacade > 2.5 ? 4.0 : (uFacade > 1.5 ? 3.6 : 3.0);
            vec2 g = vec2(wallUV.x / bay, (W.y - vMzO.y) / floorH);
            vec2 cell = floor(g); vec2 f = fract(g);
            float topFloor = step(vMzS.y/floorH - 1.0, cell.y);
            float x0 = 0.2, x1 = 0.8, y0 = 0.30, y1 = 0.86;
            if (uFacade > 2.5) { x0 = 0.1; x1 = 0.9; y0 = 0.08; y1 = 0.8; }
            if (uFacade > 1.5 && uFacade < 2.5) {
              // balcony bays (checkerboard, matches the kit) get a door + window, others a single window
              float balc = 1.0 - mod(cell.x + cell.y, 2.0);
              x0 = mix(0.24, 0.12, balc); x1 = mix(0.76, 0.88, balc); y0 = mix(0.32, 0.06, balc);
            }
            float wx = smoothstep(x0-0.01, x0+0.01, f.x) * (1.0 - smoothstep(x1-0.01, x1+0.01, f.x));
            float wy = smoothstep(y0-0.01, y0+0.01, f.y) * (1.0 - smoothstep(y1-0.01, y1+0.01, f.y));
            float gfl = uFacade > 2.5 ? 1.0 : step(0.5, cell.y); // terraces are glazed down to the ground
            float win = wx * wy * gfl;
            mzWin = win;
            // per-flat variation: every window is somebody's choice
            float wh = mzHash(cell * 1.31 + seed * 7.0);
            // lit windows come in flats (three bays together) and in stairwell columns, not random confetti
            float flatLit = step(mix(0.7, 0.6, uNight), mzHash(vec2(floor(cell.x / 3.0), cell.y) + floor(seed*91.0))); // ~35% of flats at night
            float stair = step(4.5, mod(cell.x + floor(seed * 7.0), 7.0)) * step(4.5, mod(cell.x + floor(seed * 7.0), 7.0) + 0.0) * step(0.62, mzHash(vec2(cell.y, seed * 13.0)));
            stair *= 1.0 - step(5.5, mod(cell.x + floor(seed * 7.0), 7.0)); // one bay wide
            float lit = clamp(flatLit + stair, 0.0, 1.0) * uDusk;
            float tv = step(0.993, mzHash(cell*3.1+seed)) * uDusk;
            float glassT = clamp((f.y-y0)/(y1-y0),0.0,1.0);
            vec3 sky = mix(vec3(0.16,0.22,0.25), vec3(0.42,0.55,0.62), glassT*(1.0-uDusk*0.85));
            sky *= 0.8 + 0.4 * mzHash(cell * 2.7 + seed);                  // reflections differ pane to pane
            float mull = 1.0 - (1.0-smoothstep(0.0,0.012,abs(f.x-0.5)))*step(uFacade,2.5);
            vec3 glass = sky * mix(0.6, 1.0, mull);
            vec3 fabric = wh < 0.5 ? vec3(0.78,0.70,0.56) : (wh < 0.75 ? vec3(0.62,0.74,0.66) : vec3(0.83,0.62,0.48));
            fabric *= 1.0 - uDusk * 0.65; // unlit curtains go dark at dusk: no pale window cards
            float kind = mzHash(cell * 4.9 + seed * 13.0);
            if (kind < 0.14) glass = fabric * 0.8;                                        // curtains drawn
            else if (kind < 0.30) glass = mix(glass, fabric * 0.95, step(0.5, fract(f.y * 18.0)) * 0.7);   // blinds
            else if (kind < 0.40) glass = vec3(0.07, 0.08, 0.09);                         // open, dark room
            else if (kind < 0.60) glass = mix(glass, fabric * 0.85, smoothstep(y1-0.28, y1-0.22, f.y));    // half curtain
            // reveal depth: a shadowed inner edge on the left and top of every opening
            float revealL = smoothstep(x0, x0+0.06, f.x); float revealT = 1.0 - smoothstep(y1-0.07, y1, f.y);
            glass *= mix(0.45, 1.0, revealL*revealT);
            // painted frames: one colour per building, some flats repainted
            vec3 frame = mzHash(vec2(seed, 1.0)) < 0.5 ? vec3(0.92,0.90,0.84) : vec3(0.55,0.70,0.62);
            frame = mix(frame, vec3(0.83,0.62,0.48), step(0.88, wh));
            float fx = smoothstep(x0-0.01, x0+0.01, f.x) * (1.0 - smoothstep(x0+0.025, x0+0.035, f.x)) + smoothstep(x1-0.035, x1-0.025, f.x) * (1.0 - smoothstep(x1-0.01, x1+0.01, f.x));
            float fy = (smoothstep(y0-0.01, y0+0.01, f.y) * (1.0 - smoothstep(y0+0.02, y0+0.03, f.y)));
            glass = mix(glass, frame, clamp(fx + fy, 0.0, 1.0) * 0.8);
            base = mix(base, glass, win*0.95);
            // dusk: each lit window its own warmth and brightness, brighter low where the lamp stands
            float li = 0.55 + 0.6 * mzHash(cell * 7.3 + seed);
            mzGlassCol = mix(vec3(1.0, 0.56, 0.26), vec3(0.95, 0.68, 0.42), step(0.6, wh)); // dim tungsten, two warmths
            mzGlassCol = mix(mzGlassCol, vec3(0.62, 0.74, 0.66), tv);
            mzGlassCol = mix(mzGlassCol, vec3(0.8, 0.84, 0.74), stair * (1.0 - flatLit) * 0.5); // fluorescent landings, subtle
            // tungsten falloff inside the room: brightest low and centred, dim toward the frame; curtains glow softer
            float fall = (1.0 - pow(abs(f.x - 0.5) * 2.0, 2.0) * 0.55) * mix(0.45, 1.0, 1.0 - glassT);
            float inner = fall * (kind < 0.14 ? 0.55 : (kind < 0.30 ? 0.75 : 1.0)) * (0.7 + 0.3 * step(0.5, fract(f.y * 18.0) + step(0.30, kind)));
            mzGlass = win * clamp(lit + tv, 0.0, 1.0) * li * inner * (1.0 - step(0.30, kind) * (1.0 - step(0.40, kind)));
            // sill shadow line under each window (sun-raking depth cue)
            float sill = smoothstep(y0-0.04,y0-0.01,f.y)*(1.0-smoothstep(y0-0.01,y0,f.y))*wx*step(0.5, cell.y);
            base *= 1.0 - sill*0.35;
          }
          // ---- the tide line, legible at gameplay distance ----
          // salt rim above, a dark algae/waterline band just below, then a dried, paler, stained zone with rust runs
          float wob = (mzNoise(W.xz*0.5 + W.y)*2.0-1.0)*0.06 + (mzNoise(W.xz*0.07)-0.5)*0.12;
          float h = W.y - (uTide + wob);
          float below = 1.0 - smoothstep(-0.05, 0.02, h);
          float tA = uTideAmt * vert;
          float stain = below * (0.22 + 0.14*mzNoise(wallUV*vec2(3.0,0.4)));
          base = mix(base, base*vec3(0.74,0.71,0.64), stain*tA);
          // algae band: darkest right under the line, ragged lower edge
          float algaeN = mzNoise(wallUV*vec2(1.3, 0.5)) * 0.5 + mzNoise(wallUV*vec2(7.0, 2.0)) * 0.5;
          float algae = (1.0 - smoothstep(-0.02, 0.03, h)) * smoothstep(-1.5 - algaeN * 0.6, -0.9 - algaeN * 0.3, h);
          base = mix(base, vec3(0.24, 0.25, 0.19) * (0.85 + 0.3 * algaeN), algae * 0.72 * tA);
          float streak = below * smoothstep(0.62, 0.9, mzNoise(vec2(wallUV.x*2.3, 0.0))) * smoothstep(-3.5, -0.5, h) * uRust;
          base = mix(base, vec3(0.50,0.26,0.15), streak*0.55*tA);
          // the salt crust rim itself: thicker, brighter, crystalline
          float crust = smoothstep(-0.12, 0.0, h) * (1.0 - smoothstep(0.32, 0.42, h));
          float crustN = smoothstep(0.3, 0.7, mzNoise(wallUV*vec2(6.0,14.0)));
          float drip = smoothstep(0.72, 0.95, mzNoise(vec2(wallUV.x*7.0, 0.0))) * smoothstep(-1.4,-0.1,h)*(1.0-step(0.0,h));
          base = mix(base, uSalt * 1.04, clamp(crust*(0.7+0.3*crustN) + drip*0.4, 0.0, 1.0) * uTideAmt);
          // the sea left in stages: a salt line and a thin dark line at each old resting level
          for (int k = 1; k <= 3; k++) {
            float lvl = float(k) * 1.35 + float(k*k) * 0.12;
            float hk = h + lvl + (mzNoise(wallUV * vec2(0.4, 1.0) + float(k)) - 0.5) * 0.15;
            float band = smoothstep(-0.06, 0.0, hk) * (1.0 - smoothstep(0.1, 0.18, hk));
            float dark = (1.0 - smoothstep(-0.02, 0.0, hk)) * smoothstep(-0.35, -0.12, hk);
            base = mix(base, uSalt * 0.98, band * (0.75 - float(k) * 0.12) * tA * (0.6 + 0.4 * crustN));
            base = mix(base, vec3(0.30, 0.29, 0.23), dark * (0.5 - float(k) * 0.08) * tA);
          }
          // dust settle on up-facing surfaces
          float up = smoothstep(0.55, 0.95, N.y);
          float dn = smoothstep(0.3, 0.8, mzFbm(W.xz*0.4));
          base = mix(base, uSalt*0.96, up*dn*uDustAmt*0.7);
          diffuseColor.rgb = base;
        }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
         roughnessFactor = mix(roughnessFactor, 0.18, mzWin*(1.0-uDusk*0.5));`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
         totalEmissiveRadiance += mzGlass * mzGlassCol * 0.85 + uDuskGlow * (uDusk + uNight * 0.6);
         // moonlit facade lift: at night vertical surfaces keep a faint cool value so building masses read against the sky
         totalEmissiveRadiance += diffuseColor.rgb * vec3(0.30, 0.38, 0.52) * 0.14 * uNight * mzVert;`,
      );
  };
  m.customProgramCacheKey = () => `mzw-${o.facade ?? 0}`;
  return m;
}

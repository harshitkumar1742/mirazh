import * as THREE from 'three';
import { P } from '../core/palette';
import { weathered } from '../render/weathered';

/**
 * The world's material library. Few materials, many instances: colour variety comes from per-instance
 * colour (multiplied with a white or near-white base), so a whole district costs a handful of draw calls.
 * Instance colours are always palette entries (or palette lerps toward a neutral for fading).
 */
let lib: ReturnType<typeof make> | null = null;

/** Crane enamel: palette mint faded through taupe and bone. Derived, not a new palette entry. */
export const CRANE = new THREE.Color(P.mint).lerp(new THREE.Color(P.taupe), 0.42).lerp(new THREE.Color(P.bone), 0.3).getHex();
/** Crane ochre: palette sulfur, chalked by the sun toward bone and taupe. Derived, not a new palette entry. */
export const OCHRE = new THREE.Color(P.sulfur).lerp(new THREE.Color(P.bone), 0.38).lerp(new THREE.Color(P.taupe), 0.16).getHex();

function make() {
  const m = {
    /** slab towers: board-marked concrete with 3 m window bays */
    slab: weathered({ color: P.bone, lines: 1, facade: 1, variation: 0.12, panels: 6, streaks: 0.18, streakColor: 0x7d7262 }),
    /** white silicate brick slabs (Mikro's second family) */
    slabBrick: weathered({ color: 0xe8e3d8, lines: 0, facade: 1, variation: 0.08, skin: 1, streaks: 0.15, streakColor: 0x8a8070 }),
    /** raw grey panel bars with dark seams */
    panelGrey: weathered({ color: new THREE.Color(P.taupe).lerp(new THREE.Color(P.bone), 0.55).getHex(), lines: 0, facade: 2, variation: 0.1, skin: 2, streaks: 0.25, streakColor: 0x55524a }),
    /** panel housing bars: smoother panels, 3.6 m bays with balcony doors */
    panel: weathered({ color: 0xd8d0c0, lines: 0.35, facade: 2, variation: 0.06 }),
    /** sanatorium terraces: chalk white, tall glass */
    terrace: weathered({ color: 0xf3eee4, lines: 0.15, facade: 3, variation: 0.04, roughness: 0.85 }),
    /** plain board-marked concrete, tinted per instance (fins, ledges, columns, kerbs, shelters) */
    concrete: weathered({ color: 0xffffff, lines: 1, variation: 0.12 }),
    /** smooth painted render / enamel, tinted per instance (parapets, kiosks, awnings, hulls) */
    paint: weathered({ color: 0xffffff, lines: 0, variation: 0.1, roughness: 0.82, rust: 0.6 }),
    /** dark glass: shopfronts, clerestories, stair slits */
    glass: weathered({ color: P.shadowTeal, lines: 0, variation: 0.08, roughness: 0.2, tide: 0.4, dust: 0.15 }),
    /** painted steel: rails, posts, poles, frames (tint per instance) */
    steel: weathered({ color: 0xffffff, lines: 0, variation: 0.25, roughness: 0.6, metalness: 0.25, rust: 1, dust: 0.4, streaks: 0.15 }),
    /** sulfur-yellow paint, kept for taxis and small hazard accents */
    sulfur: weathered({ color: P.sulfur, roughness: 0.7, variation: 0.06, dust: 0.3, rust: 0.8 }),
    /** crane paint: sulfur sun-chalked toward bone and taupe (OCHRE), with rust bleeding from every joint */
    /** crane enamel: a faded grey-green, chalky, rust running from every joint */
    crane: weathered({ color: CRANE, roughness: 0.9, variation: 0.25, dust: 0.5, rust: 1, streaks: 0.6, streakColor: 0x6e3a22 }),
    ochre: weathered({ color: OCHRE, roughness: 0.88, variation: 0.22, dust: 0.45, rust: 1, streaks: 0.55, streakColor: 0x7a3c22 }),
    /** shed walls: corrugated sheet, grime runs */
    shed: weathered({ color: 0xbfb6a3, lines: 0.0, variation: 0.18, rust: 1, ribs: 0.25, streaks: 0.35, streakColor: 0x7d6a55 }),
    /** containers: corrugated, rusting */
    container: weathered({ color: 0xffffff, roughness: 0.8, variation: 0.25, rust: 1, ribs: 0.3, streaks: 0.45 }),
    /** sea wall: cast-in-place panels, tide banding comes from the shared tide shader */
    seawall: weathered({ color: 0xc3b9a6, lines: 1, variation: 0.22, rust: 0.8, panels: 8, streaks: 0.2, streakColor: 0x8a7a64 }),
    /** canvas and cloth: sun-rotted, matte */
    cloth: weathered({ color: 0xffffff, lines: 0, variation: 0.3, roughness: 1, tide: 0, dust: 0.25 }),
    /** dry vegetation: palm fronds, tamarisk */
    leaf: weathered({ color: 0xffffff, lines: 0, variation: 0.35, roughness: 1, tide: 0, dust: 0.5 }),
    /** road paint: faded, offset to avoid z-fighting with the asphalt */
    marking: weathered({ color: 0xffffff, lines: 0, variation: 0.45, roughness: 0.95, tide: 0, dust: 0.6, road: 2 }),
    /** lamp heads: sodium glow at dusk only */
    lamp: weathered({ color: 0xece4d2, lines: 0, variation: 0.05, roughness: 0.35, tide: 0, dust: 0.1, duskGlow: P.sodium, duskGlowI: 5.5 }),
    /** overhead wires: thin print-ink lines */
    wire: new THREE.LineBasicMaterial({ color: P.ink, transparent: true, opacity: 0.55, fog: true }),
  };
  // closed sheds and saw-tooth teeth: render back faces into the shadow map, no acne on the sloped glazing
  m.shed.shadowSide = THREE.BackSide;
  m.marking.polygonOffset = true;
  m.marking.polygonOffsetFactor = -2;
  m.marking.polygonOffsetUnits = -2;
  return m;
}

export function mats() { return (lib ??= make()); }

/** Palette colour faded toward a neutral (sun-bleaching), k in 0..1. */
export function faded(hex: number, k: number, toward: number = P.salt) {
  return new THREE.Color(hex).lerp(new THREE.Color(toward), k).getHex();
}

# 04 — Characters, NPCs, minimap, M3 (contract between agents)

Requested by the user on 21 Dec: a minimap, a playable character, named NPCs, and one small NPC mission.

## Ownership
| Piece | Owner | Files |
|---|---|---|
| Character art + animation rig (protagonist, NPCs, generic pedestrians reuse) | World artist | `src/world/characters.ts` (new) |
| NPC placement data (who stands where) | World artist | `src/world/npcs.ts` (new) |
| On-foot controller, enter/exit car, NPC interaction, passenger, mission M3 | Gameplay | `src/sim/onfoot.ts` (new), `src/sim/*`, small `[gameplay]` lines in `main.ts` |
| Minimap, "E · SPEAK" prompt, NPC dialogue presentation | UI | `src/ui/minimap.ts` (new), `src/ui/*` |

## `src/world/characters.ts` API
```ts
export type CharKind = 'protagonist' | 'fisherman' | 'kioskKeeper' | 'mechanic' | 'pilot' | 'widow' | 'boy';
export interface Character {
  group: THREE.Group;              // feet at y=0, facing +x like cars
  setAction(a: 'idle' | 'walk' | 'run' | 'sit' | 'fish' | 'talk' | 'wave'): void;
  update(dt: number, speed: number): void; // procedural gait from speed (m/s)
  dispose(): void;
}
export function createCharacter(kind: CharKind): Character;
```
Style: art direction §2.6. Silhouette first, read at 40–60 px tall, flat chalky palette colours, no facial texture, long shadows. Original designs. Protagonist: a woman in her thirties, ex-rally co-driver, work jacket, scarf, flat cap (the HUD calls her "the driver"). Procedural animation only (no imported rigs): hip sway, leg/arm swing from phase, head look-at target.

## `src/world/npcs.ts` data
```ts
export interface NpcDef { id: string; kind: CharKind; name: string; x: number; y: number; z: number; yawDeg: number; action: 'idle'|'sit'|'fish'; lines: string[]; missionId?: string; }
export const NPCS: NpcDef[];
```
At least: Old Anzor the fisherman on the sea wall (gives M3), Dilnoza at a Corniche kiosk, Teodor the mechanic at the Old Port sheds (existing mission voice), a harbour pilot with no harbour on a terrace bench, a widow feeding gulls at the lighthouse plaza, a boy with a kite on the Floor edge. Each has 3–4 short, specific lines in the game's voice (dry, melancholy, funny).

## Gameplay
- `E` (or `F` when on foot near no car) exits/enters. On foot: WASD walk relative to camera, Shift run, Space hop (optional). Camera: on-foot rig (40° lens, higher and further, art doc §2.5).
- Near an NPC (≤ 3 m) the UI shows "E · SPEAK"; speaking emits `dialogue` events line by line (Enter to advance).
- Passenger: an NPC can sit in the player car (character in seat, visible through glass).
- **M3 "The Last Catch"** (small, ~3 min): talk to Anzor on the sea wall → he asks to be driven out across the Floor to the wreck of his trawler (an existing stranded hull) → he rides as passenger, with 2–3 lines on the way → at the wreck he gets out, walks to the hull, stands; final lines; reward and a small keepsake toast. Optional twist: an Authority patrol notices you on the Floor (heat 1).
- New state fields (add, don't rename): `onFoot: boolean`, `speakTarget: { id, name } | null`, `passenger: string | null`, `npcs: { id, name, x, z }[]` (for the minimap).

## Minimap (UI)
Not a radar circle. A small square inset (~200 px) torn from the nautical chart, bottom-right or top-left (keep the HUD at two resting objects plus this inset; the inset may replace the compass's objective distance as the secondary readout). Rotates with heading (north arrow printed) or north-up with a rotating player arrow, whichever reads better. Shows: roads (hairlines), coast/sea wall, the old sea hatched in ghost cobalt, objective (sulfur flag), pursuers (red ink ticks), NPCs with names on hover-range (small ink dots), player arrow. Zooms out at speed. Hidden in menus and cards.

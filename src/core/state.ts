/**
 * Shared game state + event bus: the contract between sim (gameplay) and ui (HUD).
 * sim writes, ui reads. Keep it plain data.
 */
export interface Objective {
  id: string;
  title: string; // e.g. "Collect the manifest"
  /** world position of the target, for the bearing strip */
  x: number;
  z: number;
  /** short landmark phrase: "behind The Diver" */
  hint?: string;
  /** (ui, optional) landmark glyph on the bearing strip; inferred from `hint` when absent */
  icon?: 'ship' | 'crane' | 'diver' | 'tower' | 'lighthouse' | 'pool' | 'pier';
  /** (sim) next point along the route (road graph / nearest ramp through the sea wall); the compass should point here */
  wx?: number;
  wz?: number;
  /** (sim) what the step asks for: reach | take | lose | slide | jump | talk | board | drop | chase (side activities: 'gate' | 'deliver'; free roam: 'lead' | 'return') */
  kind?: string;
}

export interface GameState {
  cash: number;
  heat: number; // 0..5 (signal-mast shapes)
  heatPhase: 'calm' | 'pursuit' | 'search';
  kmh: number;
  heading: number; // radians, car yaw (0 = +x / east)
  player: { x: number; y: number; z: number };
  objective: Objective | null;
  /** rally pace note currently being called, e.g. "LEFT 4 · DON'T CUT" */
  paceNote: string | null;
  district: string | null;
  missionId: string | null;
  missionTimer: number | null; // seconds remaining, if timed
  tod: number;
  paused: boolean;
  mode: 'menu' | 'play' | 'cutscene' | 'map';
  /** (ui, optional) jobs completed: holes punched in the cash ticket. UI counts mission:complete if absent */
  jobsDone?: number;
  /** (ui, optional) search phase progress 0..1 (1 = about to lose them) */
  searchProgress?: number;
  /** (sim) kind of car the player is in: sedan | estate | van | trike | patrol | ceremonial */
  vehicle?: string;
  /** (sim) true when a takeable car is close enough for F (show a prompt) */
  canTake?: boolean;
  /** (ui, optional) what F would take, e.g. 'the apricot estate'; the prompt reads "F · TAKE THE APRICOT ESTATE" */
  takeLabel?: string;
  /** (sim) active Harbour Authority units chasing / searching */
  pursuers?: number;
  /** (sim) seconds airborne, >0 only while in the air */
  airTime?: number;
  /** (sim, spec 04) the driver is out of the car */
  onFoot?: boolean;
  /** (sim, spec 04) the NPC within speaking range, for the "E · SPEAK" prompt */
  speakTarget?: { id: string; name: string } | null;
  /** (sim, spec 04) NPC id riding in the car */
  passenger?: string | null;
  /** (sim, spec 04) named NPCs, for the minimap */
  npcs?: { id: string; name: string; x: number; z: number }[];
  /** (ui) the player chose the night sailing: missions should keep tod at night (> 1.0) rather than set their own hour */
  nightLock?: boolean;
  /** (ui, optional) Authority unit positions for the minimap's red ticks */
  pursuerPos?: { x: number; z: number }[];
  /** (ui) the driver's own mark, pencilled on the chart (M, click or Enter); the compass and minimap follow it. The UI clears it on arrival */
  waypoint?: { x: number; z: number } | null;
  // ---- (sim) gameplay round 2: everything below is optional; the UI may show any of it ----
  /** sea marks found (12 survey stakes hidden in the city and on the Floor) */
  seaMarks?: { found: number; total: number };
  /** the nearest sea mark not yet found, once you are within ~60 m of it (a hint for the minimap); null otherwise */
  seaMarkNear?: { x: number; z: number } | null;
  /** a side activity in progress (Salt Mile time trial, ferry-ticket courier run); null when none */
  activity?: { id: string; title: string; step: number; steps: number; time: number; best: number | null } | null;
  /** where side activities start, for the minimap (kind: 'trial' | 'courier') */
  activityPosts?: { id: string; kind: string; title: string; x: number; z: number }[];
  /** best results per activity id (seconds for the trial, tickets for the courier) */
  records?: Record<string, number>;
  /** a slide being scored right now (points so far); null when not sliding */
  drift?: { score: number } | null;
  /** close passes in the current chain (resets after a few quiet seconds or a crash) */
  nearMissChain?: number;
  /** the player's car: 1 = sound, below 0.35 it steams and loses power, 0 = the engine is gone */
  carHealth?: number;
  /** which key takes the car in reach: 'F' from the wheel, 'E' on foot (state.canTake says there is one) */
  takeKey?: 'E' | 'F';
  /** M4: the van being chased, for the minimap; hits = rams landed so far */
  quarry?: { x: number; z: number; hits: number; need: number } | null;
  /** Authority roadblocks currently standing (minimap) */
  roadblocks?: { x: number; z: number }[];
  /** a skill the current step is teaching: tries = failed attempts so far, ok = just done (M0's slide: 'Hold Space and steer') */
  coach?: { kind: 'slide'; tries: number; ok: boolean } | null;
  /** (sim) same facts under the name the UI coach reads: non-null only while the step in hand is a slide */
  slideStep?: { active: boolean; tries: number; ok: boolean } | null;
  /** first-minute facts for key hints: has she walked, got into a car, driven 50 m */
  tutorial?: { moved: boolean; enteredCar: boolean; drove50m: boolean };
  /** a job-giver is waiting for the player (free roam): the compass may point here */
  lead?: { npc: string; name: string; x: number; z: number } | null;
  /** (audio/radio.ts) the car radio: the station tuned in while the driver is in a car; null when off or on foot. V cycles */
  radio?: { station: string } | null;
}

export const state: GameState = {
  cash: 0,
  heat: 0,
  heatPhase: 'calm',
  kmh: 0,
  heading: 0,
  player: { x: 0, y: 0, z: 0 },
  objective: null,
  paceNote: null,
  district: null,
  missionId: null,
  missionTimer: null,
  tod: 0.46,
  // day by default again (user, 22 Dec); ?night, L, or Settings > Night sailing turn the night on
  nightLock: typeof location !== 'undefined' && /[?&]night/.test(location.search),
  paused: false,
  mode: 'menu',
};

export type GameEvent = RenderEvent
  | { type: 'mission:start'; id: string; title: string; brief: string; portrait?: string; speaker?: string }
  | { type: 'mission:complete'; id: string; reward: number; note?: string /* (sim) what the certificate should say was done */ }
  | { type: 'mission:fail'; id: string; reason: string }
  | { type: 'dialogue'; speaker: string; text: string; portrait?: string; seconds?: number }
  | { type: 'district:enter'; name: string; subtitle?: string }
  | { type: 'heat:change'; from: number; to: number }
  | { type: 'impact'; strength: number }
  | { type: 'toast'; text: string }
  // (sim) added by gameplay
  | { type: 'car:swap'; kind: string }
  | { type: 'checkpoint'; id: string; index: number; title: string }
  | { type: 'spinout'; x: number; z: number; retired: boolean }
  | { type: 'impound'; fine: number }
  // (sim) after a mission:fail — show "R · TRY AGAIN"; R restarts the job from its first step
  | { type: 'mission:retry'; id: string; reason: string }
  | { type: 'jump'; air: number; distance: number }
  // (ui) the player pressed Enter on an NPC's line: the speaker may say the next one
  | { type: 'dialogue:next' }
  // (ui) the player acknowledged (or the UI lifted) a mission brief: gameplay may start its timer now
  | { type: 'brief:ack'; id: string }
  // ---- (sim) gameplay round 2 ----
  | { type: 'seamark'; id: string; found: number; total: number; label: string; reward: number }
  | { type: 'nearmiss'; bonus: number; chain: number }
  | { type: 'drift'; score: number; bonus: number }
  | { type: 'activity:start'; id: string; title: string; brief: string }
  | { type: 'activity:gate'; id: string; index: number; total: number }
  | { type: 'activity:end'; id: string; ok: boolean; time: number; best: number | null; reward: number; record: boolean; note: string }
  | { type: 'ped:scare'; x: number; z: number }
  | { type: 'ped:knock'; x: number; z: number }
  | { type: 'roadblock'; x: number; z: number }
  | { type: 'car:damage'; health: number }
  | { type: 'quarry:hit'; hits: number; need: number };

/** (render) boot/render events: see src/render/quality.ts, src/render/weather.ts */
export type RenderEvent =
  // shader precompile during the loading sheet: p goes 0 → 1 (stage 'compile'), then 'warm' once the post chain has drawn a frame
  | { type: 'load:progress'; stage: 'compile' | 'warm'; p: number }
  // the quality preset changed (auto = picked by the boot benchmark / runtime fallback, not the player or ?q=)
  | { type: 'quality'; level: 'low' | 'medium' | 'high'; auto: boolean }
  // a salt squall started rolling in (on) or began to clear (off)
  | { type: 'weather'; kind: 'squall'; on: boolean };

type Handler = (e: GameEvent) => void;
const handlers = new Set<Handler>();
export const bus = {
  on(h: Handler) { handlers.add(h); return () => handlers.delete(h); },
  emit(e: GameEvent) { for (const h of handlers) h(e); },
};

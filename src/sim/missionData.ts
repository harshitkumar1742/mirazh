import { P } from '../core/palette';
import { JUMP } from './props';
import type { VehicleKind, MeshOpts } from '../world/carMesh';
import type { QuarryDef } from './quarry';
import { LIGHTHOUSE } from '../world/landmarks';
import { LIFEGUARD } from '../world/floor';
import { NISHITA } from '../world/nishita';

/**
 * Missions as data (game design §4.1, re-staged for Mirazh). The runner in missions.ts
 * interprets these. Writing a new job = adding an entry here.
 *
 * Cast (portrait ids match public/generated/portraits/<id>.png when the asset agent delivers them):
 *  - pilot     Oda Brenn, harbour pilot with no harbour left to pilot. Gives the jobs.
 *  - mechanic  Teodor, keeps the cars running in a cannery shed. Talks you through things.
 *  - chairman  Chairman Vey of the Harbour Authority. Blesses the sea that left, every year.
 */
export type Action =
  | { do: 'say'; speaker: string; portrait?: string; text: string; seconds?: number }
  | { do: 'heat'; n: number }
  | { do: 'heatClear' }
  | { do: 'alarm'; k: number }
  | { do: 'addTime'; s: number }
  | { do: 'heatFloor'; n: number; lock?: boolean }
  | { do: 'tod'; t: number }
  | { do: 'timer'; s: number | null }
  | { do: 'parked'; kind: VehicleKind; paint: number; x: number; z: number; yaw: number; tag: string; opts?: MeshOpts }
  | { do: 'brokenStart' }
  | { do: 'quiet'; x: number; z: number; r: number }
  | { do: 'unquiet' }
  | { do: 'procession' }
  | { do: 'endProcession' }
  | { do: 'pennants'; on: boolean }
  | { do: 'player'; kind: VehicleKind; paint?: number; x: number; y: number; z: number; yaw: number }
  | { do: 'toast'; text: string }
  /** Nishita Bridge (world/nishita.ts): put it back up and clamped, or let it fall on the barge */
  | { do: 'bridgeReset' }
  /** heat: raised when the cut ends, so nobody is impounded while watching it */
  | { do: 'bridgeDrop'; heat?: number };

export interface Note { x: number; z: number; r: number; text: string }

export interface Step {
  kind: 'reach' | 'take' | 'lose' | 'slide' | 'jump' | 'talk' | 'board' | 'drop' | 'chase' | 'ram';
  /** 'ram': which Nishita Bridge claw (0..2) the car has to hit at speed */
  claw?: number;
  /** 'chase': the car to run down and stop by ramming (quarry.ts) */
  quarry?: QuarryDef;
  /** 'talk' / 'board' / 'drop': the NPC (npcs.ts id) */
  npc?: string;
  /** 'drop': where the passenger walks to after getting out */
  at?: { x: number; z: number };
  /** lines said during the step: after N seconds, or once within N metres of the target */
  chatter?: { after?: number; near?: number; text: string; speaker?: string; portrait?: string }[];
  /** actions that fire N seconds into the step */
  timed?: { after: number; action: Action }[];
  title: string;
  hint?: string;
  icon?: 'ship' | 'crane' | 'diver' | 'tower' | 'lighthouse' | 'pool' | 'pier';
  x?: number; z?: number; r?: number;
  /** 'take': tag of the car to take. 'reach' on the Floor: require being down on the seabed */
  tag?: string;
  /** 'take': what the F prompt calls the car, e.g. "the apricot estate" */
  label?: string;
  /** 'slide': seconds of slide needed */
  seconds?: number;
  start?: Action[];
  done?: Action[];
  /** authored pace notes that override the computed ones inside their radius */
  notes?: Note[];
  /** snapshot the player here so a fail/impound restarts from this step */
  checkpoint?: boolean;
}

export interface Mission {
  id: string;
  title: string;
  brief: string;
  speaker: string;
  portrait: string;
  reward: number;
  /** one line for the completion certificate: what was actually done */
  certificate?: string;
  tod?: number;
  /** where to put the player when the mission is launched directly (menu / debug) */
  startAt?: { kind: VehicleKind; paint?: number; x: number; y: number; z: number; yaw: number };
  next?: string;
  /** a job given on foot by an NPC (first step is 'talk'): when they will offer it and what they say */
  giver?: { after: string; offer: string[]; tease: string[]; busy: string[]; done: string[] };
  steps: Step[];
}

/** M3: Anzor's spot on the sea wall, and the Vera (the apricot trawler on the Floor, ships.ts) */
const VERA_SHIP = { x: -880, z: 600, yaw: 2.6 };
const perp = { x: Math.sin(VERA_SHIP.yaw), z: Math.cos(VERA_SHIP.yaw) };
export const VERA = {
  anzor: { x: -76, z: 4.75 },
  hull: { x: VERA_SHIP.x + perp.x * 8.5, z: VERA_SHIP.z + perp.z * 8.5 },
  drop: { x: VERA_SHIP.x + perp.x * 22, z: VERA_SHIP.z + perp.z * 22 },
};

export const MISSIONS: Record<string, Mission> = {
  // Text rule (user, 22 Dec): written for someone playing, not reading. Objectives 2–5 words, briefs one
  // line, one spoken line per beat at most, no lore paragraphs.
  // ---------------- M0: tutorial ----------------
  m0: {
    id: 'm0', certificate: 'One box of ledgers delivered to Oda Brenn', title: 'The Ledger Box', speaker: 'Teodor', portrait: 'mechanic', reward: 400, tod: 0.62, next: 'm1',
    brief: 'Take Teodor\'s car, pick up a box of ledgers at the sea wall kiosk, and deliver it to Oda Brenn out on the dry seabed.',
    startAt: { kind: 'sedan', paint: P.mint, x: 4, y: 0.6, z: -100, yaw: -90 },
    steps: [
      {
        kind: 'take', title: 'Get in Teodor\'s orange car', hint: 'Walk to it and press E', tag: 'm0-estate', label: 'the estate', checkpoint: true,
        start: [
          { do: 'quiet', x: 4, z: -88, r: 60 },
          { do: 'brokenStart' },
          { do: 'parked', kind: 'estate', paint: P.apricot, x: 4 + 5.9, z: -80, yaw: -Math.PI / 2, tag: 'm0-estate', opts: { lower: P.salt, rack: true } }, // straight ahead of where she steps out, in frame
          { do: 'say', speaker: 'Teodor', portrait: 'mechanic', text: 'Yours is dead, so take mine, the orange one, and don\'t ask her for more than she has', seconds: 6 },
        ],
        done: [{ do: 'unquiet' }, { do: 'say', speaker: 'Teodor', portrait: 'mechanic', text: 'There\'s a box waiting at the kiosk on the sea wall, and you don\'t open it', seconds: 5 }],
      },
      {
        kind: 'reach', title: 'Pick up the box at the sea wall kiosk', hint: 'Straight ahead, where the road meets the wall', x: 4, z: -14, r: 16, checkpoint: true,
        done: [{ do: 'toast', text: 'Box of ledgers picked up' }, { do: 'say', speaker: 'Teodor', portrait: 'mechanic', text: 'Take it to Oda Brenn, out on the salt by the fire at the old lifeguard tower', seconds: 6 }],
      },
      {
        kind: 'reach', title: 'Drive down the ramp onto the seabed', hint: 'Through the gate, keep your foot down', icon: 'pier', x: 4, z: 78, r: 30, tag: 'onto-floor',
        notes: [{ x: 4, z: -10, r: 26, text: 'STRAIGHT · RAMP · DON\'T LIFT' }],
      },
      {
        kind: 'reach', title: 'Deliver the box to Oda at the lifeguard tower', hint: 'Follow the fire out on the salt', icon: 'lighthouse', x: LIFEGUARD.x, z: LIFEGUARD.z, r: 26, tag: 'floor',
        done: [{ do: 'toast', text: 'Box delivered' }, { do: 'say', speaker: 'Oda Brenn', portrait: 'pilot', text: 'That\'s one box, but the Authority\'s barge leaves tonight with every grain of the city\'s salt, and Nishita Bridge is the only thing that can stop it', seconds: 7 }],
      },
    ],
  },

  // ---------------- M1: Nishita Bridge ----------------
  m1: {
    id: 'm1', certificate: 'Nishita Bridge dropped on the Authority\'s salt barge', title: 'The Nishita Bridge', speaker: 'Oda Brenn', portrait: 'pilot', reward: 2500, tod: 0.5, next: 'm2',
    brief: 'The Authority\'s salt barge is leaving with the city\'s salt; break the three claws on Nishita Bridge so it falls on the barge.',
    startAt: { kind: 'estate', paint: P.apricot, x: 4, y: 0.6, z: -30, yaw: -90 },
    steps: [
      {
        kind: 'reach', title: 'Drive to Nishita Bridge out on the salt', hint: 'Down any ramp, then west across the salt to the two towers on the dunes', icon: 'crane', x: NISHITA.approach.x + 34, z: NISHITA.approach.z + 40, r: 30, tag: 'floor', checkpoint: true,
        start: [{ do: 'bridgeReset' }],
        done: [{ do: 'say', speaker: 'Oda Brenn', portrait: 'pilot', text: 'Three claws hold the bridge up over the barge, hit each one hard and it lets go', seconds: 6 }],
      },
      ...NISHITA.claws.map((c, i): Step => ({
        kind: 'ram', claw: i, title: `Ram the red claws under the bridge (${i + 1} of 3)`, hint: 'Any of the three red jaws beside the barge, hit it above 25 km/h', icon: 'crane', x: c.x, z: c.z, r: 5, checkpoint: i === 0,
        done: i < 2
          ? [{ do: 'toast', text: `Claw ${i + 1} of 3 broken` }]
          : [
            { do: 'toast', text: 'Claw 3 of 3 broken' },
            { do: 'bridgeDrop', heat: 2 },
            { do: 'say', speaker: 'Oda Brenn', portrait: 'pilot', text: 'There it goes, the salt stays where the sea left it, and now they know your car', seconds: 6 },
          ],
      })),
      { kind: 'lose', title: 'Shake off the patrol cars chasing you', hint: 'Out-run them on the open salt until they lose sight of you', checkpoint: true },
      {
        kind: 'reach', title: 'Drive back up the west ramp to the city', hint: 'The west ramp, back toward the cranes', x: -188, z: -14, r: 18,
        done: [{ do: 'say', speaker: 'Oda Brenn', portrait: 'pilot', text: 'The barge is going nowhere, but the book that sold the salt is still with the Chairman', seconds: 6 }],
      },
    ],
  },

  // ---------------- M2: the showpiece (re-staged "Baraat Job") ----------------
  m2: {
    id: 'm2', certificate: 'The Chairman\'s car and the last ledger, in the hold of the Corvina', title: 'The Blessing of the Water', speaker: 'Oda Brenn', portrait: 'pilot', reward: 25000, tod: 0.55,
    brief: 'Steal the Chairman\'s car and deliver it to the blue freighter out on the seabed. He blesses a sea he sold.',
    startAt: { kind: 'trike', paint: P.sulfur, x: 196, y: 0.6, z: -100, yaw: -90 },
    steps: [
      {
        kind: 'take', title: 'Steal the Chairman\'s car', hint: 'On the Corniche', tag: 'chairman', label: 'the Chairman\'s car', checkpoint: true,
        notes: [{ x: 196, z: -60, r: 40, text: 'SQUARE RIGHT · PROCESSION · WALKING PACE' }],
        start: [
          { do: 'pennants', on: true },
          { do: 'procession' },
          { do: 'say', speaker: 'Oda Brenn', portrait: 'pilot', text: 'The black car. Two escorts. A man who needs guards has already told you what he owns.', seconds: 4 },
        ],
        done: [
          { do: 'endProcession' },
          { do: 'heat', n: 3 },
          { do: 'heatFloor', n: 3, lock: true },
          { do: 'say', speaker: 'Teodor', portrait: 'mechanic', text: 'She is heavy. She slides. Let her. Break their line in the Terraces.', seconds: 4 },
        ],
      },
      { kind: 'reach', title: 'Climb through the Terraces', hint: 'Tight corners', icon: 'tower', x: 196, z: -144, r: 16, checkpoint: true },
      {
        kind: 'reach', title: 'Back down to the sea wall', hint: 'South', x: 196, z: -22, r: 16, checkpoint: true,
        done: [{ do: 'say', speaker: 'Teodor', portrait: 'mechanic', text: 'Left onto the pier. It ends. You do not. Keep your foot in.', seconds: 4 }],
      },
      {
        kind: 'jump', title: 'Jump off the pier', hint: 'Flat out', icon: 'pier', x: JUMP.x, z: JUMP.zEnd + 50, r: 80, checkpoint: true,
        notes: [
          { x: 175, z: -14, r: 22, text: 'SQUARE LEFT · 50 · ONTO PIER' },
          { x: JUMP.x, z: -6, r: 12, text: 'FLAT · OVER KERB · KEEP MIDDLE' },
          { x: JUMP.x, z: 60, r: 56, text: 'FLAT · DON\'T LIFT · JUMP' },
          { x: JUMP.x, z: 135, r: 26, text: 'FLAT · JUMP · KEEP STRAIGHT' },
        ],
        done: [{ do: 'heatFloor', n: 0, lock: false }],
      },
      { kind: 'lose', title: 'Shake off the patrol cars', hint: 'Flat out across the open salt until they lose sight of you', icon: 'pool' },
      {
        kind: 'reach', title: 'Deliver the car to the blue freighter', hint: 'The blue freighter', icon: 'ship', x: -20, z: 640, r: 22, tag: 'floor',
        done: [
          { do: 'tod', t: 0.9 },
          { do: 'say', speaker: 'Oda Brenn', portrait: 'pilot', text: 'Every roof on the hill has its own name on it again. Look at the light.', seconds: 6 },
        ],
      },
    ],
  },

  // ---------------- M3: The Last Catch (spec 04: a small NPC job, given on foot) ----------------
  m3: {
    id: 'm3', certificate: 'One fisherman returned to his boat', title: 'The Last Catch', speaker: 'Old Anzor', portrait: 'anzor', reward: 1200,
    brief: 'Drive Old Anzor out to his stranded trawler. A man may own a boat the sea has left.',
    startAt: { kind: 'estate', paint: P.apricot, x: -72, y: 0.8, z: -5.2, yaw: 180 },
    giver: {
      after: 'm1',
      offer: [], // his own lines (npcs.ts) are the offer
      tease: ['The salt keeps. Finish with Oda first.'],
      busy: ['You are on another man\'s errand. I can wait. I am good at it.'],
      done: ['She knew me. A boat does not forget who paid for her.'],
    },
    steps: [
      { kind: 'talk', npc: 'anzor', title: 'Talk to Anzor', hint: 'On the sea wall', x: VERA.anzor.x, z: VERA.anzor.z },
      { kind: 'board', npc: 'anzor', title: 'Pull up next to him', hint: 'Stop beside him', x: VERA.anzor.x, z: VERA.anzor.z },
      {
        kind: 'reach', title: 'Drive to his trawler', hint: 'West, on the Floor', icon: 'ship', x: VERA.drop.x, z: VERA.drop.z, r: 26, tag: 'floor', checkpoint: true,
        chatter: [
          { after: 8, speaker: 'Old Anzor', portrait: 'anzor', text: 'The Authority drew a line on a map and called the Floor theirs. Fish never read maps.' },
          { near: 170, speaker: 'Old Anzor', portrait: 'anzor', text: 'There. The Vera. Smaller than my memory. Memory is a generous shipwright.' },
        ],
        timed: [{ after: 30, action: { do: 'heat', n: 1 } }],
      },
      {
        kind: 'drop', npc: 'anzor', title: 'Stop by the hull', x: VERA.drop.x, z: VERA.drop.z, r: 30, at: VERA.hull,
        done: [
          { do: 'say', speaker: 'Old Anzor', portrait: 'anzor', text: 'Hello, old girl.', seconds: 4 },
          { do: 'say', speaker: 'Old Anzor', portrait: 'anzor', text: 'Leave me. I will walk back. It is only the bottom of the sea.', seconds: 5 },
        ],
      },
    ],
  },

  // ---------------- M4: The Lamp Hour (the chase: run a van down on the Floor at dusk, bring it home) ----------------
  m4: {
    id: 'm4', certificate: 'One lens returned to its lamp before dark', title: 'The Lamp Hour', speaker: 'Ketevan', portrait: 'ketevan', reward: 6000, tod: 0.8,
    brief: 'Chase down the van that stole the lighthouse lens and bring it back. A dark tower belongs to whoever says so.',
    startAt: { kind: 'estate', paint: P.apricot, x: 205, y: 0.8, z: -166, yaw: 0 },
    giver: {
      after: 'm2',
      offer: [
        'They came at noon with a van and a paper. The paper said the light was surplus.',
        'A lamp that is lit is a claim. A dark one is a vacancy. Their van is on the Floor. Bring my lens home before dark.',
      ],
      tease: ['Oda has the first claim on you. I keep the second.'],
      busy: ['Finish your errand. The light has waited twenty years.'],
      done: ['It is lit. Let them write that in their book.'],
    },
    steps: [
      { kind: 'talk', npc: 'ketevan', title: 'Talk to Ketevan', hint: 'The lighthouse', icon: 'lighthouse', x: 228, z: -173 },
      {
        kind: 'reach', title: 'Take the east ramp down', hint: 'The van went this way', icon: 'pier', x: 292, z: 96, r: 34, tag: 'floor', checkpoint: true,
        notes: [{ x: 292, z: -10, r: 26, text: 'STRAIGHT · RAMP · DON\'T LIFT' }],
      },
      {
        kind: 'chase', title: 'Ram the van', hint: 'Ram it three times', icon: 'ship', checkpoint: true,
        quarry: {
          kind: 'van', paint: P.salt, opts: { authority: true }, hits: 3, tag: 'm4-van',
          path: [[318, 190], [470, 380], [480, 640], [330, 800], [200, 1100], [420, 1340], [700, 1150], [830, 800], [640, 660], [460, 880], [560, 1180], [800, 1020], [870, 640]],
        },
        start: [{ do: 'say', speaker: 'Teodor', portrait: 'mechanic', text: 'The works van. Heavy, slow, and sure of itself. Put your nose in its tail.', seconds: 5 }],
        chatter: [{ after: 40, speaker: 'Teodor', portrait: 'mechanic', text: 'It dodges what sits behind it. Come up one side. Turn in.' }],
      },
      {
        kind: 'take', title: 'Take the van', hint: 'Pull up beside it', tag: 'm4-van', label: 'the van',
        done: [
          { do: 'timer', s: 190 },
          { do: 'heat', n: 2 },
          { do: 'alarm', k: 2 },
          { do: 'say', speaker: 'Ketevan', portrait: 'ketevan', text: 'Now home. It is glass. So is their patience.', seconds: 4 },
        ],
      },
      {
        kind: 'reach', title: 'Return the lens', hint: 'Before dark', icon: 'lighthouse', x: LIGHTHOUSE.x - 30, z: LIGHTHOUSE.z + 22, r: 20, checkpoint: true,
        done: [
          { do: 'timer', s: null },
          { do: 'heatClear' },
          { do: 'tod', t: 0.95 },
          { do: 'say', speaker: 'Ketevan', portrait: 'ketevan', text: 'There is no ship left to warn. It turns anyway. That is what ownership looks like.', seconds: 6 },
        ],
      },
    ],
  },
};

/** The procession route: along the Corniche westbound lane, walking pace. */
export const PROCESSION = { startX: 330, endX: -360, z: -14 - 3.4, speed: 3.2 };

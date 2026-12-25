import * as THREE from 'three';
import { P } from '../core/palette';
import { weathered, globalUniforms } from '../render/weathered';
import { seabedHeight } from './terrain';
import { createCharacter } from './characters';
import type { CharKind, CharAction, Character } from './characters';
import { registerLightPool } from '../render/lightPools';

/**
 * Named people of Mirazh (planning/04-characters-spec.md). Placement, names and lines; buildNpcs() spawns them
 * (it is called from buildCity, so they exist as soon as the world does) with the small props they belong to.
 * yawDeg follows the vehicle convention: forward = (cos y, 0, −sin y); −90 faces the old sea (+z).
 */

export interface NpcDef {
  id: string; kind: CharKind; name: string;
  x: number; y: number; z: number; yawDeg: number;
  action: 'idle' | 'sit' | 'fish';
  lines: string[];
  missionId?: string;
}

const floorY = (x: number, z: number) => seabedHeight(x, z);

export const NPCS: NpcDef[] = [
  {
    id: 'anzor', kind: 'fisherman', name: 'Old Anzor', x: -76, y: 0.2, z: 4.75, yawDeg: -90, action: 'fish', missionId: 'm3',
    lines: [
      'Forty years I fished this wall. The fish left first. The water went after them, out of politeness.',
      'My boat is still out there. The Vera. She is waiting for a tide that is not coming.',
      'You drive? Take me out to her. I want to see if she still knows me.',
      'Don\u2019t look at the line. I know there is nothing on it. It\u2019s the waiting I\u2019m good at.',
    ],
  },
  {
    id: 'dilnoza', kind: 'kioskKeeper', name: 'Dilnoza', x: 211.9, y: 0.2, z: -4.2, yawDeg: 90, action: 'idle',
    lines: [
      'Cigarettes, matches, sunflower seeds, postcards of the sea. The postcards sell best.',
      'Tourists ask me where the beach is. I point at all of it.',
      'The Authority buys tea here. They pay with fines they wrote for other people.',
      'Shut the hatch when you go. Sand gets into the chocolate. Everything here is a little gritty.',
    ],
  },
  {
    id: 'teodor', kind: 'mechanic', name: 'Teodor', x: -197.6, y: 0.18, z: -64, yawDeg: 0, action: 'idle',
    lines: [
      'That engine of yours sounds like a confession. Drive gently or I\u2019ll hear the rest.',
      'I used to fix outboards. Now I fix cars that drive where the boats were. Same customers. Drier.',
      'The cranes still work, you know. Nobody asks them to.',
      'If the Authority stops you, say Teodor did the brakes. They\u2019ll understand. They won\u2019t believe it.',
    ],
  },
  {
    id: 'ilyas', kind: 'pilot', name: 'Pilot Ilyas', x: 52, y: 0.18, z: -22.6, yawDeg: -90, action: 'sit',
    lines: [
      'Harbour pilot. Fully licensed. Twenty-two years I brought ships through that channel.',
      'Now I bring in pigeons. They don\u2019t take instruction either.',
      'Every morning I read the tide tables. They are very precise about water we no longer have.',
      'Sit, if you like. The bench faces the sea. Out of habit.',
    ],
  },
  {
    id: 'ketevan', kind: 'widow', name: 'Ketevan', x: 228, y: 0.34, z: -173, yawDeg: 35, action: 'idle',
    lines: [
      'My husband kept the light. I keep the gulls. Someone has to feed something.',
      'They say the lighthouse is useless now. It is lit every night. So am I.',
      'He always said the sea would come back. He was a patient man. He is still waiting, over there.',
      'Bread is cheaper than grief, and gulls are cheaper than company.',
    ],
  },
  {
    id: 'timur', kind: 'boy', name: 'Timur', x: 28, y: floorY(28, 44), z: 44, yawDeg: -90, action: 'idle',
    lines: [
      'Grandfather says all this was water. I think he made it up. Look how dry it is.',
      'The kite goes higher here than anywhere. There\u2019s nothing in the way. There\u2019s nothing at all.',
      'You can hold it. Don\u2019t let go. Things go very far out there.',
      'When I\u2019m big I\u2019ll be a sailor. Grandfather laughed so long he had to sit down.',
    ],
  },
  {
    id: 'rustam', kind: 'ferryClerk', name: 'Rustam', x: -129.4, y: 0.2, z: -5.1, yawDeg: 90, action: 'idle',
    lines: [
      'Ticket? Every destination is available. None of them are departing.',
      'I stamp the ledger each morning: no sailing. Thirty-one years without a mistake.',
      'The 14:40 is on time. It has been on time since 1987. Nobody has seen it.',
      'Returns are half price. Optimism is extra.',
    ],
  },
  {
    id: 'gulnara', kind: 'saltHarvester', name: 'Gulnara', x: -138, y: floorY(-138, 300), z: 300, yawDeg: -60, action: 'idle',
    lines: [
      'The sea left us the salt. Generous, for something that walked out.',
      'Rake it into rows, let the sun finish it, sell it back to the city that complains about the dust.',
      'Mind my rows. I can tell your tyres from a camel\u2019s, and I like the camel better.',
      'My mother harvested fish here. I harvest what they were swimming in.',
    ],
  },
  {
    id: 'sergeant', kind: 'policeman', name: 'Sergeant Oskan', x: 15.6, y: 0.2, z: 2.9, yawDeg: 180, action: 'idle',
    lines: [
      'Harbour Authority. Keep to the right of the waterline. Which waterline? The official one.',
      'Mooring without a permit is a fine. Mooring a car is a bigger fine. I have the forms.',
      'I arrested two boats this year. They came quietly. They had no choice.',
      'Move along. The sea may return without warning, and I will need this pavement.',
    ],
  },
  // ---- filmi homages: first names and archetypes only (no likeness, no quoted film dialogue) ----
  {
    id: 'raju', kind: 'raju', name: 'Raju', x: 114.1, y: 0.2, z: -3.0, yawDeg: -70, action: 'idle',
    lines: [
      'Chai, chai, garam chai! One cup and your troubles are half. Two cups and they are my troubles. That is the scheme.',
      'I had a business plan, dost. Buy low, sell high. Then the sea went low and stayed there. Kya karein.',
      'Everybody in this town is a hero. Somebody has to hold the cups. That is also a role, haan?',
      'Pay tomorrow. Everyone pays Raju tomorrow. Tomorrow I will be a very rich man.',
    ],
  },
  {
    id: 'shahrukh', kind: 'shahrukh', name: 'Shahrukh', x: 148.6, y: 0.2, z: 157.2, yawDeg: -90, action: 'idle',
    lines: [
      'Arms open since the morning. She will turn around. The sea, I mean. Bas, any minute now.',
      'They told me love means going to the very end of the pier. Nobody mentioned that the pier simply stops.',
      'Somewhere a mandolin is playing, kahin toh. I have looked. It is not on this pier.',
      'Don\u2019t feel bad for me, dost. A man with open arms is never empty-handed. He is only waiting.',
    ],
  },
  {
    id: 'salman', kind: 'salman', name: 'Salman', x: 139.8, y: 0.2, z: -2.4, yawDeg: -65, action: 'idle',
    lines: [
      'Bhai does not lift weights. The weights request an appointment, and bhai considers it.',
      'This bracelet? Lucky hai. The day I take it off, the sea comes back. So it stays on. Too much paperwork otherwise.',
      'Once I took my shirt off on this beach. The tide went out and never returned. Sharam, you understand.',
      'Go, drive. If anybody troubles you, tell them one thing only: you know a man who knows me.',
    ],
  },
  {
    // under the Corniche lamp at x = 202, by the parapet, a few steps from Dilnoza's kiosk (the first mission passes here)
    id: 'robert', kind: 'robert', name: 'Robert', x: 203.4, y: 0.2, z: 4.6, yawDeg: -90, action: 'idle',
    // by day he would rather be talking at night (uNight is the render clock's night weight: 1 after dark)
    get lines() {
      return globalUniforms.uNight.value < 0.5 ? [
        'Could we do this after dark? I\u2019m better at night. Everything about me is, frankly.',
        'I don\u2019t really do sunlight. Come back when the lamp is on. I have a whole speech.',
      ] : [
        'I don\u2019t really do sunlight. This town has rather a lot of it. We are working on the relationship.',
        'Someone has to watch this city at night. Apparently it\u2019s me. Nobody asked, which is how you know it\u2019s a calling.',
        'I was told the sea would sparkle. I was the one who sparkled. It left anyway. Better taste than to stay.',
        'Every city deserves a vigilante. This one mostly needs a plumber. I am neither, but I own the coat.',
      ];
    },
  },
];

export interface NpcRuntime {
  /** spawned characters by NpcDef.id */
  characters: Record<string, Character>;
  /** animate all self-updating NPCs (called internally every frame; safe to call yourself instead) */
  update(dt: number): void;
}

/** Spawn every NPC and its props into `parent`. Characters animate themselves until gameplay sets autoUpdate=false. */
export function buildNpcs(parent: THREE.Object3D): NpcRuntime {
  const characters: Record<string, Character> = {};
  const root = new THREE.Group();
  root.name = 'npcs';
  parent.add(root);
  for (const d of NPCS) {
    const c = createCharacter(d.kind);
    c.group.position.set(d.x, d.y, d.z);
    c.group.rotation.y = THREE.MathUtils.degToRad(d.yawDeg);
    c.setAction(d.action as CharAction);
    c.autoUpdate = true;
    c.group.name = `npc:${d.id}`;
    c.group.userData.npc = d;
    root.add(c.group);
    characters[d.id] = c;
  }
  props(root);
  // debug: ?lineup puts every kind side by side on the Corniche promenade (x −12…12, z ≈ 0); each cycles through
  // walk, run, sit, talk, wave (and fish for Anzor) every 4 s, so every action can be checked in one frame series
  const lineup: Character[] = [];
  if (typeof location !== 'undefined' && new URLSearchParams(location.search).has('lineup')) {
    const kinds: CharKind[] = ['protagonist', 'fisherman', 'kioskKeeper', 'mechanic', 'pilot', 'widow', 'boy', 'ferryClerk', 'saltHarvester', 'policeman'];
    kinds.forEach((kd, i) => {
      const c = createCharacter(kd);
      c.group.position.set(-11.25 + i * 2.5, 0.2, 0);
      c.group.rotation.y = -Math.PI / 2 + 0.45;
      c.autoUpdate = true;
      root.add(c.group);
      characters[`lineup-${kd}`] = c;
      lineup.push(c);
    });
    const q = new URLSearchParams(location.search).get('lineup');
    const fixed = q && q.length ? (q as CharAction) : null;
    const ACTS: CharAction[] = ['walk', 'run', 'sit', 'talk', 'wave', 'idle', 'flee', 'down', 'fish'];
    let tt = 0;
    setInterval(() => {
      tt++;
      lineup.forEach((c, i) => c.setAction(fixed ?? ACTS[(tt + i) % ACTS.length]));
    }, 4000);
    lineup.forEach((c, i) => c.setAction(fixed ?? ACTS[i % ACTS.length]));
  }
  let last = performance.now();
  const update = (dt: number) => { for (const [id, c] of Object.entries(characters)) if (c.autoUpdate) c.update(dt, id.startsWith('lineup') ? 0 : 0); };
  // drive the idle animation from the render loop without a main.ts hook (one update per frame)
  const tick = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
  tick.frustumCulled = false;
  tick.onBeforeRender = () => {
    const now = performance.now();
    const dt = (now - last) / 1000;
    if (dt < 0.004) return; // already ran this frame (shadow/AO passes call this too)
    last = now;
    update(Math.min(dt, 0.1));
  };
  root.add(tick);
  return { characters, update };
}

/** The props the NPCs belong to: Dilnoza's kiosk, Ilyas's bench, Teodor's toolbox, Ketevan's gulls, Anzor's bucket. */
function props(root: THREE.Group) {
  const cache = new Map<number, THREE.Material>();
  const matFor = (col: number) => { let m = cache.get(col); if (!m) { m = weathered({ color: col, lines: 0, variation: 0.25, roughness: 0.85, rust: 0.6 }); cache.set(col, m); } return m; };
  const add = (w: number, h: number, d: number, x: number, y: number, z: number, col: number, ry = 0) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d).translate(0, h / 2, 0), matFor(col));
    m.position.set(x, y, z); m.rotation.y = ry;
    m.castShadow = m.receiveShadow = true;
    root.add(m);
  };
  // Dilnoza's Corniche kiosk: a faded mint box with a serving hatch, a striped awning, a lamp
  add(2.6, 2.5, 2.0, 210, 0.2, -3.6, new THREE.Color(P.mint).lerp(new THREE.Color(P.bone), 0.3).getHex());
  add(3.2, 0.18, 2.6, 210, 2.7, -3.6, P.salt);
  add(1.8, 0.9, 0.06, 210, 1.1, -4.62, new THREE.Color(P.shadowTeal).getHex());
  add(2.6, 0.06, 0.45, 210, 1.05, -4.8, P.salt);
  for (let k = 0; k < 4; k++) add(0.65, 0.04, 0.9, 209.0 + k * 0.65, 2.45, -5.0, k % 2 ? P.salt : new THREE.Color(P.apricot).lerp(new THREE.Color(P.bone), 0.3).getHex());
  registerLightPool(210, 0.2, -6, 4.5, 0.2);
  // Ilyas's bench on the terrace pavement, facing the sea
  add(2.0, 0.08, 0.5, 52, 0.62, -22.5, new THREE.Color(P.cobalt).lerp(new THREE.Color(P.bone), 0.5).getHex());
  add(2.0, 0.42, 0.06, 52, 0.7, -22.78, new THREE.Color(P.cobalt).lerp(new THREE.Color(P.bone), 0.5).getHex());
  for (const e of [-0.85, 0.85]) add(0.08, 0.44, 0.5, 52 + e, 0.18, -22.5, new THREE.Color(P.ink).lerp(new THREE.Color(P.taupe), 0.3).getHex());
  // Teodor's toolbox, a tyre and an oil drum at the shed door
  add(0.6, 0.32, 0.3, -198.6, 0.18, -62.6, new THREE.Color(P.oxide).lerp(new THREE.Color(P.taupe), 0.3).getHex());
  add(0.7, 0.95, 0.7, -199.2, 0.18, -65.8, new THREE.Color(P.cobalt).lerp(new THREE.Color(P.taupe), 0.45).getHex());
  // Ketevan's gulls: a few birds on the plaza around her, and crumbs
  for (let k = 0; k < 7; k++) {
    const a = k * 0.9 + 0.3, r = 1.4 + (k % 3) * 0.7;
    const gx = 228 + Math.cos(a) * r + 1.2, gz = -173 + Math.sin(a) * r + 0.8;
    add(0.14, 0.16, 0.36, gx, 0.34, gz, P.salt, a);
    add(0.1, 0.1, 0.1, gx + Math.cos(a) * 0.18, 0.46, gz - Math.sin(a) * 0.18, P.salt, a);
  }
  // Gulnara's salt rows on the Floor: raked white cones and a wooden barrow
  for (let k = 0; k < 6; k++) {
    const hx = -134 + (k % 3) * 2.6, hz = 302.5 + Math.floor(k / 3) * 2.4;
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.55 + (k % 2) * 0.15, 0.6 + (k % 3) * 0.12, 9), matFor(P.salt));
    cone.position.set(hx, floorY(hx, hz) + 0.3, hz); cone.castShadow = cone.receiveShadow = true; root.add(cone);
  }
  add(1.1, 0.4, 0.7, -140.2, floorY(-140.2, 301.5) + 0.25, 301.5, new THREE.Color(P.taupe).lerp(new THREE.Color(P.bone), 0.3).getHex(), 0.4);
  // Raju's chai kiosk on the Corniche: a faded sulfur box, an oxide awning, a kettle on a burner, glasses on the counter
  {
    const kx = 112, kz = -3.6, body = new THREE.Color(P.sulfur).lerp(new THREE.Color(P.bone), 0.55).getHex(), ox = new THREE.Color(P.oxide).lerp(new THREE.Color(P.bone), 0.3).getHex();
    add(2.4, 2.4, 1.9, kx, 0.2, kz, body);
    add(3.0, 0.16, 2.5, kx, 2.6, kz, P.salt);
    add(1.7, 0.85, 0.06, kx, 1.15, kz + 0.96, new THREE.Color(P.shadowTeal).getHex()); // hatch, sea side (the promenade walk)
    add(2.4, 0.06, 0.5, kx, 1.08, kz + 1.2, P.salt); // counter
    for (let k = 0; k < 4; k++) add(0.62, 0.04, 0.9, kx - 0.93 + k * 0.62, 2.38, kz + 1.4, k % 2 ? P.salt : ox);
    add(0.3, 0.26, 0.3, kx - 0.7, 1.14, kz + 1.2, new THREE.Color(P.taupe).lerp(new THREE.Color(P.ink), 0.4).getHex()); // burner
    add(0.24, 0.22, 0.24, kx - 0.7, 1.4, kz + 1.2, new THREE.Color(P.bone).lerp(new THREE.Color(P.taupe), 0.3).getHex()); // kettle
    for (let k = 0; k < 5; k++) add(0.06, 0.09, 0.06, kx + 0.1 + k * 0.16, 1.14, kz + 1.25, new THREE.Color(P.oxide).lerp(new THREE.Color(P.apricot), 0.5).getHex()); // glasses of chai
    add(0.5, 0.42, 0.5, kx + 2.9, 0.2, kz + 1.5, ox, 0.3); add(0.5, 0.42, 0.5, kx + 3.3, 0.2, kz + 0.4, body, 0.7); // two stools
    registerLightPool(kx, 0.2, kz + 2.4, 4.5, 0.4);
  }
  // Salman's open-air gym on the promenade: a bench, a rack with a loaded bar, dumbbells, a pull-up frame
  {
    const gx = 142, gz = -3.4, iron = new THREE.Color(P.ink).lerp(new THREE.Color(P.taupe), 0.3).getHex(), plate = new THREE.Color(P.oxide).lerp(new THREE.Color(P.taupe), 0.4).getHex();
    add(0.5, 0.1, 1.5, gx, 0.6, gz, new THREE.Color(P.cobalt).lerp(new THREE.Color(P.taupe), 0.5).getHex());
    for (const e of [-0.6, 0.6]) add(0.4, 0.4, 0.08, gx, 0.2, gz + e, iron);
    for (const e of [-0.55, 0.55]) add(0.07, 1.15, 0.07, gx + e, 0.2, gz - 0.55, iron); // rack uprights
    add(1.9, 0.05, 0.05, gx, 1.32, gz - 0.55, P.bone); // the bar
    for (const e of [-0.82, 0.82]) for (const d of [0, 0.07]) add(0.05, 0.46, 0.46, gx + e + Math.sign(e) * d, 1.11, gz - 0.55, plate);
    for (let k = 0; k < 3; k++) { add(0.36, 0.12, 0.12, gx + 1.5 + k * 0.5, 0.2, gz + 0.6, iron, 0.3 * k); }
    for (const e of [-0.9, 0.9]) add(0.08, 2.5, 0.08, gx + 3.6 + e, 0.2, gz - 0.3, iron); // pull-up frame
    add(1.9, 0.06, 0.06, gx + 3.6, 2.66, gz - 0.3, iron);
    registerLightPool(gx + 0.5, 0.2, gz + 1.2, 5, 0.6);
  }
  registerLightPool(148.6, 0.2, 156.4, 4.5, 0.6); // the pier-end lamp finds Shahrukh
  // Robert's lamp: the old Corniche lamp over him has a failing ballast and burns a faint red at night
  {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(7, 7).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
      uniforms: { uNight: globalUniforms.uNight, uDusk: globalUniforms.uDusk, uTime: globalUniforms.uTime },
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -3,
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'uniform float uNight, uDusk, uTime; varying vec2 vUv; void main(){ float r = length(vUv); float a = max(0.0, 1.0 / (1.0 + r * r * 9.0) - 0.1) * (1.0 - smoothstep(0.7, 1.0, r)); float f = 0.85 + 0.15 * sin(uTime * 1.7) * sin(uTime * 0.53); gl_FragColor = vec4(vec3(0.95, 0.12, 0.08) * a * f * (uDusk * 0.15 + uNight * 0.42), 1.0); }',
    }));
    m.position.set(203.2, 0.29, 3.9); m.renderOrder = 2;
    root.add(m);
    add(0.3, 0.1, 0.3, 202, 8.2, 3.2, P.signal); // a red gel someone wired under the lamp head
  }
  // (Sergeant Oskan stands under the ramp-gate pylon's light pool, seaedge.ts: readable at night)
  // Anzor's bucket and stool by the parapet
  add(0.32, 0.36, 0.32, -76.8, 0.2, 4.4, new THREE.Color(P.cobalt).lerp(new THREE.Color(P.taupe), 0.4).getHex());
  add(0.4, 0.42, 0.36, -75.2, 0.2, 4.2, new THREE.Color(P.taupe).lerp(new THREE.Color(P.ink), 0.2).getHex());
}

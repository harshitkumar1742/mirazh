import { ROADS_X, ROADS_Z, ROAD_W, RAMPS } from '../world/city';

/**
 * Road graph over the city grid (read-only use of city.ts exports): junction nodes, lanes,
 * shortest paths, rally pace notes, district names. Right-hand traffic.
 *
 * Yaw convention matches the vehicle: forward = (cos y, 0, -sin y), right = (sin y, 0, cos y).
 */
export const LANE = 3.4;
export const CORNICHE_Z = -14;
export const JUNCTION_R = ROAD_W / 2 + 1.5;

export interface RNode { id: number; x: number; z: number; nb: number[]; ramp?: boolean; floor?: boolean }
export const NODES: RNode[] = [];
const key = (x: number, z: number) => `${Math.round(x)},${Math.round(z)}`;
const byKey = new Map<string, number>();

function addNode(x: number, z: number, extra: Partial<RNode> = {}) {
  const k = key(x, z);
  if (byKey.has(k)) return byKey.get(k)!;
  const id = NODES.length;
  NODES.push({ id, x, z, nb: [], ...extra });
  byKey.set(k, id);
  return id;
}
function link(a: number, b: number) {
  if (!NODES[a].nb.includes(b)) NODES[a].nb.push(b);
  if (!NODES[b].nb.includes(a)) NODES[b].nb.push(a);
}

const ZS = [...ROADS_Z].sort((a, b) => a - b);
const XS = [...ROADS_X].sort((a, b) => a - b);
for (const x of XS) for (const z of ZS) addNode(x, z);
for (const x of XS) for (let j = 0; j < ZS.length - 1; j++) link(byKey.get(key(x, ZS[j]))!, byKey.get(key(x, ZS[j + 1]))!);
for (const z of ZS) for (let i = 0; i < XS.length - 1; i++) link(byKey.get(key(XS[i], z))!, byKey.get(key(XS[i + 1], z))!);
// the Corniche runs on along the coast beyond the grid
const cw = addNode(-900, CORNICHE_Z), ce = addNode(900, CORNICHE_Z);
link(cw, byKey.get(key(XS[0], CORNICHE_Z))!);
link(ce, byKey.get(key(XS[XS.length - 1], CORNICHE_Z))!);
/** Ramps down to the Floor: a node at the foot of each ramp (pathfinding only, no traffic). */
export const RAMP_FOOT: number[] = [];
for (const r of RAMPS) {
  const top = byKey.get(key(r.x, CORNICHE_Z));
  if (top == null) continue;
  const foot = addNode(r.x, 78, { ramp: true });
  link(top, foot);
  RAMP_FOOT.push(foot);
}

export function nodeAt(x: number, z: number) { return byKey.get(key(x, z)); }

/** Nearest graph node (optionally restricted) */
export function nearestNode(x: number, z: number, filter?: (n: RNode) => boolean) {
  let best = -1, bd = Infinity;
  for (const n of NODES) {
    if (filter && !filter(n)) continue;
    const d = (n.x - x) ** 2 + (n.z - z) ** 2;
    if (d < bd) { bd = d; best = n.id; }
  }
  return best;
}

/** Dijkstra from every node to `target` (world point). Floor targets are reached from ramp feet. */
export function costField(tx: number, tz: number) {
  const N = NODES.length;
  const dist = new Float64Array(N).fill(Infinity);
  const onFloor = tz > 20;
  // seed: nodes that can reach the target directly
  for (const n of NODES) {
    if (onFloor ? n.ramp : !n.ramp) {
      const d = Math.hypot(n.x - tx, n.z - tz);
      if (onFloor || d < 140) dist[n.id] = d * (onFloor ? 1 : 1.3);
    }
  }
  const done = new Uint8Array(N);
  for (let it = 0; it < N; it++) {
    let u = -1, ud = Infinity;
    for (let i = 0; i < N; i++) if (!done[i] && dist[i] < ud) { ud = dist[i]; u = i; }
    if (u < 0) break;
    done[u] = 1;
    for (const v of NODES[u].nb) {
      const w = Math.hypot(NODES[u].x - NODES[v].x, NODES[u].z - NODES[v].z);
      if (dist[u] + w < dist[v]) dist[v] = dist[u] + w;
    }
  }
  return dist;
}

export function isOnFloor(z: number) { return z > 24; }

/** distance of a point to the nearest road centreline, and whether that road runs along x or z */
export function roadInfo(x: number, z: number) {
  let dx = Infinity, dz = Infinity;
  for (const rx of XS) if (z < 12 && z > ZS[0] - 40) dx = Math.min(dx, Math.abs(x - rx));
  for (const rz of ZS) if (Math.abs(x) < XS[XS.length - 1] + 8 || rz === CORNICHE_Z) dz = Math.min(dz, Math.abs(z - rz));
  return { dx, dz, onRoad: Math.min(dx, dz) < ROAD_W / 2 + 1 };
}

// ---------- pace notes ----------
const DIST_STEPS = [30, 50, 80, 100, 120, 150, 200, 250, 300, 400, 500, 600, 800, 1000];
export function roundCall(d: number) {
  let best = DIST_STEPS[0];
  for (const s of DIST_STEPS) if (Math.abs(s - d) < Math.abs(best - d)) best = s;
  return best;
}
/** Rally severity from turn angle in radians: 1 = hairpin … 6 = nearly flat */
export function grade(angle: number) {
  const a = Math.abs(angle) * 180 / Math.PI;
  if (a < 8) return 0;
  if (a < 20) return 6;
  if (a < 35) return 5;
  if (a < 55) return 4;
  if (a < 80) return 3;
  if (a < 120) return 2;
  return 1;
}

/**
 * Compute the next pace note from the player's position + heading toward a target.
 * Returns e.g. "150 · SQUARE RIGHT", "FLAT 300 · RAMP · DON'T LIFT", "LEFT 4 · 600".
 */
export function paceNote(px: number, pz: number, yaw: number, tx: number, tz: number, field: Float64Array): { text: string; dist: number } {
  const fx = Math.cos(yaw), fz = -Math.sin(yaw);
  const dT = Math.hypot(tx - px, tz - pz);
  // on the Floor, or close to a city target: bearing call, no graph
  const playerFloor = isOnFloor(pz);
  if ((playerFloor && isOnFloor(tz)) || dT < 70) return bearingCall(px, pz, fx, fz, tx, tz, dT);
  if (playerFloor && !isOnFloor(tz)) {
    // heading back up: aim for the nearest ramp foot
    const foot = NODES[nearestNode(px, pz, (n) => !!n.ramp)];
    const r = bearingCall(px, pz, fx, fz, foot.x, foot.z - 40, Math.hypot(foot.x - px, foot.z - 40 - pz));
    return { text: r.text.replace(/·\s*\d+$/, '') + ' · RAMP UP', dist: r.dist };
  }
  // choose the node ahead that minimises distance-to-node + remaining cost
  let best = -1, bc = Infinity;
  for (const n of NODES) {
    const ox = n.x - px, oz = n.z - pz;
    const d = Math.hypot(ox, oz);
    if (d > 260) continue;
    const ahead = (ox * fx + oz * fz) / Math.max(d, 1e-3);
    if (d > 6 && ahead < 0.55) continue;
    const c = d * (ahead > 0.9 ? 1 : 1.6) + field[n.id];
    if (c < bc) { bc = c; best = n.id; }
  }
  if (best < 0) return bearingCall(px, pz, fx, fz, tx, tz, dT);
  // walk the downhill path from `best`, accumulating straight distance until a turn
  let cur = NODES[best];
  let inX = cur.x - px, inZ = cur.z - pz;
  let along = Math.hypot(inX, inZ);
  if (along < JUNCTION_R) { inX = fx; inZ = fz; }
  for (let hop = 0; hop < 12; hop++) {
    // next node = neighbour with lowest field
    let nx = -1, nc = field[cur.id];
    for (const v of cur.nb) if (field[v] < nc) { nc = field[v]; nx = v; }
    if (nx < 0) {
      // final approach from this node to the target
      const r = bearingCall(cur.x, cur.z, norm(inX, inZ)[0], norm(inX, inZ)[1], tx, tz, Math.hypot(tx - cur.x, tz - cur.z));
      return { text: along > 25 ? `${r.text.split(' · ')[0]} · ${roundCall(along)}` : r.text, dist: along };
    }
    const nn = NODES[nx];
    const [ix, iz] = norm(inX, inZ);
    const [ox, oz] = norm(nn.x - cur.x, nn.z - cur.z);
    const cross = -iz * ox + ix * oz; // >0 = right
    const dot = ix * ox + iz * oz;
    if (dot < 0.7) {
      const dir = cross > 0 ? 'RIGHT' : 'LEFT';
      const shape = dot < -0.5 ? `HAIRPIN ${dir}` : `SQUARE ${dir}`;
      const mod = nn.ramp ? ' · INTO RAMP' : '';
      return { text: along > 25 ? `${shape} · ${roundCall(along)}${mod}` : `${shape}${mod}`, dist: along };
    }
    if (nn.ramp) return { text: `${along > 25 ? `FLAT ${roundCall(along)} · ` : ''}OVER CREST · RAMP · DON'T LIFT`, dist: along };
    along += Math.hypot(nn.x - cur.x, nn.z - cur.z);
    inX = nn.x - cur.x; inZ = nn.z - cur.z;
    cur = nn;
    if (along > 900) break;
  }
  return { text: `FLAT ${roundCall(Math.min(along, 1000))}`, dist: along };
}

function norm(x: number, z: number): [number, number] { const l = Math.hypot(x, z) || 1; return [x / l, z / l]; }

function bearingCall(px: number, pz: number, fx: number, fz: number, tx: number, tz: number, d: number) {
  const [ox, oz] = norm(tx - px, tz - pz);
  const cross = -fz * ox + fx * oz;
  const dot = fx * ox + fz * oz;
  const ang = Math.atan2(cross, dot);
  const g = grade(ang);
  const dir = ang > 0 ? 'RIGHT' : 'LEFT';
  const dist = roundCall(d);
  if (g === 0) return { text: `FLAT · ${dist}`, dist: d };
  if (g >= 5) return { text: `KEEP ${dir} · ${dist}`, dist: d };
  return { text: `${dir} ${g} · ${dist}`, dist: d };
}

// ---------- districts ----------
export function districtName(x: number, z: number): { name: string; subtitle: string } {
  if (z > 24) return { name: 'The Floor', subtitle: 'Seabed · formerly 11 fathoms' };
  if (z > -30) return { name: 'The Corniche', subtitle: 'Promenade · no bathing' };
  if (z > -230) return x < 0 ? { name: 'Old Port', subtitle: 'Canneries · cranes · customs' } : { name: 'The Terraces', subtitle: 'Sanatorium hill' };
  return { name: 'Mikro', subtitle: 'Housing district 4' };
}

/**
 * Where to point the compass: the next step along the route rather than straight at the target.
 * Across the sea wall → the nearest ramp (top or foot); in town → the next junction on the shortest path
 * (when the target isn't simply ahead along open ground); on the Floor → the target itself.
 */
export function nextWaypoint(px: number, pz: number, py: number, yaw: number, tx: number, tz: number, field: Float64Array): { x: number; z: number } {
  const playerFloor = pz > 6 && py < -2, targetFloor = isOnFloor(tz);
  const rampX = (x: number) => [...NODES].filter((n) => n.ramp).reduce((a, b) => (Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a)).x;
  if (playerFloor && targetFloor) return { x: tx, z: tz };
  if (playerFloor && !targetFloor) { const rx = rampX(px); return Math.hypot(px - rx, pz - 70) > 25 ? { x: rx, z: 80 } : { x: rx, z: -14 }; }
  if (!playerFloor && targetFloor) {
    const rx = rampX(px);
    if (pz > -20 && Math.abs(px - rx) < 10) return { x: tx, z: tz }; // on the ramp road: straight on
    if (pz > -24 && pz < -4) return { x: rx, z: -14 }; // on the Corniche: along to the ramp
  }
  if (Math.hypot(tx - px, tz - pz) < 60) return { x: tx, z: tz };
  // the junction ahead that minimises distance + remaining cost (same choice the pace notes make)
  const fx = Math.cos(yaw), fz = -Math.sin(yaw);
  let best = -1, bc = Infinity;
  for (const n of NODES) {
    if (n.ramp && !targetFloor) continue;
    const ox = n.x - px, oz = n.z - pz, d = Math.hypot(ox, oz);
    if (d > 260 || d < 8) continue;
    const ahead = (ox * fx + oz * fz) / d;
    const c = d * (ahead > 0.5 ? 1 : 1.8) + field[n.id];
    if (c < bc) { bc = c; best = n.id; }
  }
  return best >= 0 ? { x: NODES[best].x, z: NODES[best].z } : { x: tx, z: tz };
}

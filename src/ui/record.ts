/**
 * The driver's record: what the Log Book (J) prints and what the chart remembers.
 * Kept by the UI from bus events and a few state fields, and saved in localStorage, so a
 * career survives a reload even though the sim starts every session fresh.
 * Also owns the driver's own chart mark (state.waypoint): set from the chart, cleared on arrival.
 */
import { state, bus } from '../core/state';

const KEY = 'mirazh.log.v1';

export interface Job { title: string; reward: number; times: number; note?: string }
export interface SeaMark { id: string; label: string; x: number; z: number }
export interface Log {
  jobs: Record<string, Job>;
  /** order of first clearance */
  jobOrder: string[];
  voided: number;
  impounds: number;
  fines: number;
  earned: number;
  seaMarks: SeaMark[];
  seaTotal: number;
  bestDrift: number;
  bestChain: number;
  bestJump: number;
  bestAir: number;
  topKmh: number;
  km: number;
  floorKm: number;
  /** best per activity id (seconds for trials, count for couriers), with its printed title */
  records: Record<string, { title: string; best: number; kind: string }>;
  pursuitsLost: number;
}

const blank = (): Log => ({ jobs: {}, jobOrder: [], voided: 0, impounds: 0, fines: 0, earned: 0, seaMarks: [], seaTotal: 12, bestDrift: 0, bestChain: 0, bestJump: 0, bestAir: 0, topKmh: 0, km: 0, floorKm: 0, records: {}, pursuitsLost: 0 });

export let log: Log = blank();
try { log = { ...blank(), ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Log>) }; } catch { /* private mode */ }

let dirty = false;
const touch = () => { dirty = true; };
const save = () => { if (!dirty) return; dirty = false; try { localStorage.setItem(KEY, JSON.stringify(log)); } catch { /* ignore */ } };

export function resetLog() { log = blank(); dirty = true; save(); }

const titles = new Map<string, string>();
const actTitles = new Map<string, string>();

let installed = false;
export function installRecord() {
  if (installed) return;
  installed = true;
  setInterval(save, 2000);
  addEventListener('pagehide', save);
  bus.on((e) => {
    switch (e.type) {
      case 'mission:start': titles.set(e.id, e.title); break;
      case 'mission:complete': {
        const j = log.jobs[e.id] ?? (log.jobs[e.id] = { title: titles.get(e.id) ?? e.id, reward: 0, times: 0 });
        if (!log.jobOrder.includes(e.id)) log.jobOrder.push(e.id);
        j.title = titles.get(e.id) ?? j.title; j.reward = e.reward; j.times++; j.note = e.note;
        log.earned += e.reward; touch(); break;
      }
      case 'mission:fail': log.voided++; touch(); break;
      case 'impound': log.impounds++; log.fines += e.fine; touch(); break;
      case 'seamark':
        log.seaTotal = e.total;
        if (!log.seaMarks.some((m) => m.id === e.id)) log.seaMarks.push({ id: e.id, label: e.label, x: Math.round(state.player.x), z: Math.round(state.player.z) });
        log.earned += e.reward; touch(); break;
      case 'drift': if (e.score > log.bestDrift) { log.bestDrift = e.score; touch(); } break;
      case 'nearmiss': if (e.chain > log.bestChain) { log.bestChain = e.chain; touch(); } break;
      case 'jump': if (e.distance > log.bestJump) { log.bestJump = Math.round(e.distance); touch(); } if (e.air > log.bestAir) { log.bestAir = +e.air.toFixed(2); touch(); } break;
      case 'activity:start': actTitles.set(e.id, e.title); break;
      case 'activity:end': {
        if (!e.ok) break;
        const title = actTitles.get(e.id) ?? state.activityPosts?.find((p) => p.id === e.id)?.title ?? e.id;
        const kind = state.activityPosts?.find((p) => p.id === e.id)?.kind ?? 'trial';
        const prev = log.records[e.id];
        const best = e.best ?? e.time;
        if (!prev || (kind === 'trial' ? best < prev.best : best > prev.best)) { log.records[e.id] = { title, best, kind }; touch(); }
        log.earned += e.reward; touch(); break;
      }
      case 'heat:change': if (e.to === 0 && e.from > 0 && state.heatPhase !== 'pursuit') { log.pursuitsLost++; touch(); } break;
    }
  });
}

/** once per frame, from the HUD: distance, top speed, and the driver's mark */
export function tickRecord(dt: number) {
  if (state.mode !== 'play' || state.paused) return;
  const kmh = Math.abs(state.kmh);
  if (kmh > 2 && kmh < 400) {
    const d = (kmh / 3600) * dt;
    log.km += d;
    if (state.player.z > 30 && state.player.y < -2.5) log.floorKm += d;
    if (!state.onFoot && kmh > log.topKmh + 1) log.topKmh = Math.round(kmh);
    dirty = true;
  }
  const w = state.waypoint;
  if (w && Math.hypot(w.x - state.player.x, w.z - state.player.z) < 22) {
    state.waypoint = null;
    bus.emit({ type: 'toast', text: 'At your mark' });
  }
}

/** mm:ss.t for trial times */
export function fmtTime(s: number) {
  const m = Math.floor(s / 60), r = s - m * 60;
  return `${String(m).padStart(2, '0')}:${r.toFixed(1).padStart(4, '0')}`;
}

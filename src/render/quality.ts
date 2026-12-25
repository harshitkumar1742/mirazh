import * as THREE from 'three';
import type { RenderCtx } from './renderer';
import { bus } from '../core/state';

/**
 * Quality presets (Low / Medium / High) for the live demo on an unknown laptop.
 *
 *   ?q=low|medium|high   force a preset (skips the benchmark)
 *   __game.quality()     current preset; __game.setQuality('low') switches live
 *
 * Boot picks a preset from a short GPU benchmark (a few composer frames forced to finish with a
 * 1-pixel readback) capped by the GPU name (software rasterisers and old integrated chips never
 * get High). While running on an auto-picked preset, a sustained slow frame rate at the lowest
 * pixel ratio steps the preset down once more: pixels go first, effects second.
 * Every change emits bus { type: 'quality', level, auto }.
 */
export type QualityLevel = 'low' | 'medium' | 'high';

export interface Preset {
  /** starting and max pixel ratio (multiplied into devicePixelRatio caps) */
  pr: number; maxPr: number; minPr: number;
  shadowMap: number;
  /** N8AO: null = off */
  ao: { samples: number; denoise: number; halfRes: boolean } | null;
  /** halation taps: 0 = pass disabled */
  halation: number;
  /** camera far plane (m): draw distance; the sky dome is scaled to sit inside it */
  far: number;
  bloom: boolean;
}

export const PRESETS: Record<QualityLevel, Preset> = {
  high: { pr: 1.5, maxPr: 1.5, minPr: 0.75, shadowMap: 4096, ao: { samples: 16, denoise: 8, halfRes: true }, halation: 28, far: 9500, bloom: true },
  medium: { pr: 1.0, maxPr: 1.25, minPr: 0.7, shadowMap: 2048, ao: { samples: 8, denoise: 4, halfRes: true }, halation: 12, far: 6000, bloom: true },
  low: { pr: 0.8, maxPr: 1.0, minPr: 0.6, shadowMap: 1024, ao: null, halation: 0, far: 3600, bloom: false },
};
const ORDER: QualityLevel[] = ['low', 'medium', 'high'];

export interface QualityTargets {
  ctx: RenderCtx;
  sun: THREE.DirectionalLight;
  camera: THREE.PerspectiveCamera;
  /** sky dome meshes to scale inside the far plane (radius 9000 geometry) */
  skies: THREE.Object3D[];
}

export class Quality {
  level: QualityLevel = 'high';
  auto = true;
  preset: Preset = PRESETS.high;
  private slowWindows = 0;
  constructor(private t: QualityTargets) {}

  /** devicePixelRatio-aware caps for the dynamic resolution scaler in main.ts */
  get maxPr() { return Math.min(devicePixelRatio, this.preset.maxPr); }
  get minPr() { return Math.min(this.maxPr, this.preset.minPr); }

  set(level: QualityLevel, auto = false) {
    const p = PRESETS[level];
    this.level = level; this.auto = auto; this.preset = p;
    const { ctx, sun, camera, skies } = this.t;
    // pixels
    ctx.renderer.setPixelRatio(Math.min(devicePixelRatio, p.pr));
    // shadows: a new map size needs the old map freed
    if (sun.shadow.mapSize.x !== p.shadowMap) {
      sun.shadow.mapSize.set(p.shadowMap, p.shadowMap);
      sun.shadow.map?.dispose();
      (sun.shadow as { map: THREE.WebGLRenderTarget | null }).map = null;
    }
    // AO
    const ao = ctx.ao;
    if (ao) {
      ao.enabled = !!p.ao;
      if (p.ao) {
        ao.configuration.aoSamples = p.ao.samples;
        ao.configuration.denoiseSamples = p.ao.denoise;
        ao.configuration.halfRes = p.ao.halfRes;
      }
    }
    // halation
    ctx.halationPass.enabled = p.halation > 0;
    ctx.halation.taps = Math.max(1, p.halation);
    ctx.bloom.intensity = p.bloom ? 0.55 : 0;
    // draw distance
    camera.far = p.far;
    camera.updateProjectionMatrix();
    for (const s of skies) s.scale.setScalar(Math.min(1, (p.far * 0.92) / 9000));
    ctx.setSize();
    bus.emit({ type: 'quality', level, auto });
  }

  /**
   * Short GPU benchmark at boot: renders `frames` composer frames at High, each forced to finish
   * with a 1-pixel readback, and returns the median ms. Run after shaders are compiled.
   */
  benchmark(frames = 6): number {
    const { ctx } = this.t;
    const gl = ctx.renderer.getContext();
    const px = new Uint8Array(4);
    const times: number[] = [];
    for (let i = 0; i < frames + 2; i++) {
      const t0 = performance.now();
      ctx.composer.render(1 / 60);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      if (i >= 2) times.push(performance.now() - t0); // first two frames still upload/allocate
    }
    times.sort((a, b) => a - b);
    return times[Math.floor(times.length / 2)];
  }

  /** GPU-name ceiling: software and weak integrated GPUs never start on High */
  static gpuCap(renderer: THREE.WebGLRenderer): QualityLevel {
    const gl = renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)).toLowerCase();
    if (/swiftshader|llvmpipe|software|microsoft basic/.test(name)) return 'low';
    if (/intel.*(hd|uhd)|mali|adreno|powervr|apple gpu/.test(name)) return 'medium';
    return 'high';
  }

  /** pick a preset: ?q= override, else benchmark (at High) capped by the GPU name */
  pick(override: string | null): { level: QualityLevel; ms: number | null } {
    if (override && override in PRESETS) { this.set(override as QualityLevel, false); return { level: this.level, ms: null }; }
    this.set('high', true);
    // measure at a fixed pixel ratio so a retina screen doesn't double-count
    this.t.ctx.renderer.setPixelRatio(1); this.t.ctx.setSize();
    const ms = this.benchmark();
    const cap = Quality.gpuCap(this.t.ctx.renderer);
    // budget at pr 1: High's 1.5 costs ~2.2x the pixels, Medium's 1.0 the same
    let level: QualityLevel = ms < 9 ? 'high' : ms < 22 ? 'medium' : 'low';
    if (ORDER.indexOf(level) > ORDER.indexOf(cap)) level = cap;
    this.set(level, true);
    return { level, ms };
  }

  /**
   * Called by the dynamic-resolution scaler every ~2 s with the window's mean frame ms and the
   * current pixel ratio. Auto presets step down after three slow windows at the floor.
   */
  watch(ms: number, pr: number) {
    if (!this.auto || this.level === 'low') return;
    if (ms > 30 && pr <= this.minPr + 1e-3) this.slowWindows++;
    else this.slowWindows = 0;
    if (this.slowWindows >= 3) {
      this.slowWindows = 0;
      this.set(ORDER[ORDER.indexOf(this.level) - 1], true);
    }
  }
}

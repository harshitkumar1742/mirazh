import { bus } from '../core/state';
import { Ambient, type AmbientParams, type OneShot, type OneShotOpts } from './ambient';
export type { AmbientParams, OneShot, OneShotOpts } from './ambient';

let singleton: CarAudio | null = null;
/** Gameplay hook: play a synthesised cue. Safe before the first gesture (no-op) and when muted (silent). */
export function playOneShot(kind: OneShot, opts?: OneShotOpts) { singleton?.playOneShot(kind, opts); }

/**
 * Synthesised car audio (no samples, no music: the brief excludes music/voice).
 * Engine: two detuned oscillators through a resonant low-pass, pitch from a simulated 4-speed box.
 * Tyres: band-passed noise driven by slip. Salt: high-passed crunch on the Floor. Wind: low noise with speed.
 * Impacts: short filtered noise thumps from bus 'impact'. Starts on the first user gesture (autoplay rules).
 */
export class CarAudio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private engA!: OscillatorNode;
  private engB!: OscillatorNode;
  private engC!: OscillatorNode;
  private engPulse!: OscillatorNode;
  private burbleG!: GainNode;
  private shiftT = 0;
  private engF!: BiquadFilterNode;
  private engG!: GainNode;
  private tyreG!: GainNode;
  private saltG!: GainNode;
  private windG!: GainNode;
  private windF!: BiquadFilterNode;
  private noise!: AudioBuffer;
  private gear = 1;
  private rpm = 900;
  muted = false;
  private ambient: Ambient | null = null;
  private ambParams: AmbientParams = { tod: 0.4, night: 0, dusk: 0, cityness: 0, onFloor: false };
  private squall = 0;

  constructor() {
    singleton = this;
    (window as any).__audio = this; // debug
    const start = () => { this.init(); removeEventListener('keydown', start); removeEventListener('pointerdown', start); };
    addEventListener('keydown', start);
    addEventListener('pointerdown', start);
    addEventListener('keydown', (e) => { if (e.code === 'KeyN') this.toggleMute(); });
    bus.on((e) => { if (e.type === 'impact') this.impact(e.strength); });
  }

  private init() {
    if (this.ctx) return;
    const ctx = new AudioContext();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0.55;
    const comp = ctx.createDynamicsCompressor();
    this.master.connect(comp).connect(ctx.destination);

    // white noise buffer shared by all noise voices
    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

    // engine (rewritten 24 Dec: the raw saw + square read as a buzz). A round fundamental, a sub-octave rumble,
    // a little saw for bite through a gentle low-pass, soft saturation, and an exhaust burble: noise pulsed at the firing rate
    this.engA = ctx.createOscillator(); this.engA.type = 'triangle';
    this.engB = ctx.createOscillator(); this.engB.type = 'sine';
    this.engC = ctx.createOscillator(); this.engC.type = 'sawtooth';
    this.engF = ctx.createBiquadFilter(); this.engF.type = 'lowpass'; this.engF.Q.value = 0.9;
    this.engG = ctx.createGain(); this.engG.gain.value = 0;
    const aG = ctx.createGain(); aG.gain.value = 0.8;
    const bGain = ctx.createGain(); bGain.gain.value = 0.9;
    const cG = ctx.createGain(); cG.gain.value = 0.16;
    const sat = ctx.createWaveShaper();
    const curve = new Float32Array(512); for (let i = 0; i < 512; i++) { const x = i / 255.5 - 1; curve[i] = Math.tanh(x * 1.8) / Math.tanh(1.8); }
    sat.curve = curve;
    this.engA.connect(aG).connect(this.engF); this.engB.connect(bGain).connect(this.engF); this.engC.connect(cG).connect(this.engF);
    this.engF.connect(sat).connect(this.engG).connect(this.master);
    // exhaust burble: band-passed noise whose level is pulsed by an oscillator at the firing frequency
    const bSrc = ctx.createBufferSource(); bSrc.buffer = this.noise; bSrc.loop = true;
    const bBp = ctx.createBiquadFilter(); bBp.type = 'bandpass'; bBp.frequency.value = 220; bBp.Q.value = 1.4;
    this.burbleG = ctx.createGain(); this.burbleG.gain.value = 0;
    const pulse = ctx.createGain(); pulse.gain.value = 0.5;
    this.engPulse = ctx.createOscillator(); this.engPulse.type = 'square';
    const pulseDepth = ctx.createGain(); pulseDepth.gain.value = 0.5;
    this.engPulse.connect(pulseDepth).connect(pulse.gain);
    bSrc.connect(bBp).connect(pulse).connect(this.burbleG).connect(this.master);
    this.engA.start(); this.engB.start(); this.engC.start(); this.engPulse.start(); bSrc.start();

    const loopNoise = (filterType: BiquadFilterType, freq: number, q: number) => {
      const src = ctx.createBufferSource(); src.buffer = this.noise; src.loop = true;
      const f = ctx.createBiquadFilter(); f.type = filterType; f.frequency.value = freq; f.Q.value = q;
      const g = ctx.createGain(); g.gain.value = 0;
      src.connect(f).connect(g).connect(this.master); src.start();
      return { g, f };
    };
    this.tyreG = loopNoise('bandpass', 1400, 3.5).g;
    this.saltG = loopNoise('highpass', 2600, 0.7).g;
    const w = loopNoise('lowpass', 400, 0.5); this.windG = w.g; this.windF = w.f;

    this.ambient = new Ambient(ctx, this.master, this.noise);
    this.ambient.setParams(this.ambParams);
    this.ambient.setSquall(this.squall);
  }

  /** ambient bed inputs; call every frame (cheap, no allocation) */
  setAmbient(p: AmbientParams) {
    const a = this.ambParams; a.tod = p.tod; a.night = p.night; a.dusk = p.dusk; a.cityness = p.cityness; a.onFloor = p.onFloor;
    this.ambient?.setParams(a);
  }
  /** salt squall wind layer, 0..1 */
  setSquall(k: number) { this.squall = k; this.ambient?.setSquall(k); }
  /** one-shot cue (see playOneShot) */
  playOneShot(kind: OneShot, opts?: OneShotOpts) {
    if (!this.ctx || this.muted) return;
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    this.ambient?.play(kind, opts);
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.ctx) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.55, this.ctx.currentTime, 0.05);
  }

  /** call every frame */
  update(dt: number, kmh: number, throttle: number, slip: number, onSalt: boolean, active: boolean) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const v = Math.abs(kmh);
    // 4-speed box: shift up at 6200 rpm, down at 2600
    const ratios = [0, 95, 58, 40, 30];
    let target = 900 + v * ratios[this.gear];
    if (target > 6200 && this.gear < 4) { this.gear++; this.shiftT = 0.14; }
    else if (target < 2600 && this.gear > 1) { this.gear--; this.shiftT = 0.08; }
    this.shiftT = Math.max(0, this.shiftT - dt);
    target = Math.max(900 + throttle * 1500 * (v < 3 ? 1 : 0), 800 + v * ratios[this.gear]);
    this.rpm += (Math.min(target, 6800) - this.rpm) * Math.min(1, dt * 8);
    const f0 = this.rpm / 60 * 2; // 4-stroke 4-cylinder firing frequency
    this.engA.frequency.setTargetAtTime(f0, t, 0.03);
    this.engB.frequency.setTargetAtTime(f0 * 0.5, t, 0.03);
    this.engC.frequency.setTargetAtTime(f0 * 1.003, t, 0.03);
    this.engPulse.frequency.setTargetAtTime(f0 * 0.5, t, 0.03);
    this.engF.frequency.setTargetAtTime(220 + this.rpm * 0.22 + throttle * 600, t, 0.06);
    this.ambient?.update(dt);
    const on = active ? 1 : 0;
    const dip = this.shiftT > 0 ? 0.35 : 1; // the lift as the box changes gear
    this.engG.gain.setTargetAtTime(on * dip * (0.08 + throttle * 0.1), t, 0.05);
    // burble: strongest on a closed throttle at speed (overrun), a low putter at idle
    this.burbleG.gain.setTargetAtTime(on * (0.05 + (1 - throttle) * Math.min(v / 60, 1) * 0.09 + throttle * 0.03), t, 0.08);
    this.tyreG.gain.setTargetAtTime(on * Math.min(slip, 1) * Math.min(v / 40, 1) * 0.22, t, 0.05);
    this.saltG.gain.setTargetAtTime(on * (onSalt ? Math.min(v / 90, 1) * 0.07 : 0), t, 0.08);
    this.windG.gain.setTargetAtTime(on * Math.min(v / 160, 1) * 0.16, t, 0.1);
    this.windF.frequency.setTargetAtTime(250 + v * 6, t, 0.1);
  }

  impact(strength: number) {
    const ctx = this.ctx;
    if (!ctx || strength < 0.05) return;
    const src = ctx.createBufferSource(); src.buffer = this.noise;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 500 + strength * 1500;
    const g = ctx.createGain();
    const t = ctx.currentTime;
    const peak = Math.min(1, 0.25 + strength) * 0.7;
    g.gain.setValueAtTime(peak, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.25 + strength * 0.4);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random()); src.stop(t + 0.8);
  }
}

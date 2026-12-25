import * as THREE from 'three';
import type { TodState } from './timeOfDay';
import { P } from '../core/palette';
import { bus } from '../core/state';

/**
 * Salt squall: a dust-and-salt storm rolling north off the Floor. The sea's old bed lifts into the
 * air: the haze thickens and streams with the wind, the sun goes to a pale disc behind a lit
 * curtain of salt, and fine grains blow past the lens. It is bright, not brown: the dust is
 * salt-white, lit warm from the sun side and cool on the shadow side.
 *
 *   K           toggle (rolls in / clears over ~8 s)
 *   ?squall     start inside one (?squall=0.6 for a partial one)
 *   otherwise   one rolls in every 7–12 min of play, lasts 80–110 s
 *
 * Render-side only. main.ts calls update() every frame and modify() inside applyTod().
 * Emits bus { type: 'weather', kind: 'squall', on } when one starts or clears.
 */
const WIND_DIR = new THREE.Vector3(0.38, 0, -0.92).normalize(); // off the Floor (+z) toward the city, a little east
const DUST_DAY = new THREE.Color(P.haze).lerp(new THREE.Color(P.salt), 0.35);
const tmpC = new THREE.Color(), tmpN = new THREE.Color();

export class Squall {
  /** 0..1, linear; read `eased` */
  k = 0;
  target = 0;
  /** wind speed (m/s) at full strength */
  readonly windSpeed = 17;
  readonly wind = new THREE.Vector3();
  readonly grains: THREE.Mesh;
  readonly sheets: THREE.Mesh;
  private uniforms = {
    uTime: { value: 0 },
    uK: { value: 0 },
    uWind: { value: new THREE.Vector3() },
    uCam: { value: new THREE.Vector3() },
    uSunDir: { value: new THREE.Vector3(0, 0.3, 1) },
    uSunCol: { value: new THREE.Color(1, 0.8, 0.6) },
    uAmb: { value: new THREE.Color(0.8, 0.8, 0.78) },
    uDust: { value: new THREE.Color(DUST_DAY) },
  };
  private nextAt: number;
  private endAt = Infinity;
  private gust = 1;
  /** seconds of unpaused play counted toward the cycle */
  private clock = 0;
  /** auto-cycling on (off for screenshot runs) */
  auto = true;

  constructor(initial = 0) {
    this.k = this.target = initial;
    this.nextAt = 420 + Math.random() * 300;
    this.grains = this.makeGrains(3200);
    this.sheets = this.makeSheets(70);
  }

  toggle() {
    this.target = this.target > 0.5 ? 0 : 1;
    this.endAt = this.target > 0 ? this.clock + 80 + Math.random() * 30 : Infinity;
    if (this.target === 0) this.nextAt = this.clock + 420 + Math.random() * 300;
    bus.emit({ type: 'weather', kind: 'squall', on: this.target > 0 });
  }

  /** advance; returns true when the strength changed, so the light should be re-applied */
  update(dt: number, elapsed: number, camera: THREE.Camera, running: boolean) {
    if (running) {
      this.clock += dt;
      if (this.auto && this.target === 0 && this.clock > this.nextAt) this.toggle();
      else if (this.target > 0 && this.clock > this.endAt) this.toggle();
    }
    const prev = this.k;
    const rate = this.target > this.k ? 0.13 : 0.18; // rolls in over ~8 s, clears a little faster
    this.k = this.target > this.k ? Math.min(this.target, this.k + dt * rate) : Math.max(this.target, this.k - dt * rate);
    this.gust = 0.75 + 0.18 * Math.sin(elapsed * 0.53) + 0.12 * Math.sin(elapsed * 1.37 + 1.3);
    const ek = this.eased;
    this.wind.copy(WIND_DIR).multiplyScalar(this.windSpeed * this.gust * (0.3 + 0.7 * ek));
    const u = this.uniforms;
    u.uTime.value = elapsed;
    u.uK.value = ek;
    u.uWind.value.copy(WIND_DIR).multiplyScalar(this.windSpeed);
    camera.getWorldPosition(u.uCam.value);
    this.grains.visible = this.sheets.visible = ek > 0.002;
    return this.k !== prev;
  }

  /** constant full-strength wind for the haze's advection (gusts would make it jump) */
  get advect() { return this.uniforms.uWind.value; }
  /** smoothstepped strength, what everything reads */
  get eased() { const k = this.k; return k * k * (3 - 2 * k); }
  /** 0.45..1.05: slow gust envelope (audio reads this) */
  get gustiness() { return this.gust; }

  /** fold the squall into the time-of-day light state (mutates s) */
  modify(s: TodState) {
    const k = this.eased;
    const u = this.uniforms;
    u.uSunDir.value.copy(s.sunDir);
    u.uSunCol.value.copy(s.sunColor).multiplyScalar(s.sunI / 3.2);
    u.uAmb.value.copy(s.sky).lerp(s.ground, 0.5).multiplyScalar(s.hemiI * 1.6);
    // dust colour: lit salt by day, warmer at gold, the night's own haze lifted by night
    tmpC.copy(DUST_DAY).lerp(s.sunColor, 0.14);
    tmpC.lerp(s.fog, 0.25 + s.dusk * 0.45);
    if (s.night > 0) tmpC.lerp(tmpN.copy(s.fog).multiplyScalar(1.8), s.night);
    u.uDust.value.copy(tmpC);
    if (k <= 0) return;
    s.fog.lerp(tmpC, k * 0.85);
    s.haze.lerp(tmpC, k * 0.8);
    s.zenith.lerp(tmpN.copy(tmpC).multiplyScalar(0.9), k * 0.6);
    s.sunI *= 1 - 0.5 * k;
    s.hemiI *= 1 + 0.35 * k; // the dust scatters the sun into the shadows
    s.sky.lerp(tmpC, k * 0.3);
  }

  /** fine salt grains blowing past the lens: GPU-advected streaks wrapped in a box around the camera */
  private makeGrains(n: number) {
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        attribute vec4 aSeed;
        uniform float uTime, uK; uniform vec3 uWind, uCam;
        varying vec2 vUv; varying float vA; varying float vDist;
        void main(){
          vec3 box = vec3(90.0, 26.0, 90.0);
          vec3 drift = uWind * (0.75 + aSeed.w * 0.5) * uTime;
          drift.y += sin(uTime * (0.7 + aSeed.w) + aSeed.x * 40.0) * 1.5 - uTime * 0.4;
          vec3 p = mod(aSeed.xyz * box + drift - uCam + box * 0.5, box) - box * 0.5 + uCam;
          p.y = max(p.y, -8.6);
          vec4 mv = viewMatrix * vec4(p, 1.0);
          // streak along the wind, as the lens sees it
          vec3 wv = (viewMatrix * vec4(normalize(uWind), 0.0)).xyz;
          vec2 dir = length(wv.xy) > 1e-3 ? normalize(wv.xy) : vec2(1.0, 0.0);
          vec2 nrm = vec2(-dir.y, dir.x);
          float len = 0.4 + aSeed.w * 0.7, wid = 0.018 + aSeed.y * 0.02;
          mv.xy += dir * position.x * len + nrm * position.y * wid;
          gl_Position = projectionMatrix * mv;
          vUv = uv;
          vDist = -mv.z;
          vec3 rel = (p - uCam) / (box * 0.5);
          float edge = 1.0 - smoothstep(0.7, 1.0, max(abs(rel.x), max(abs(rel.y), abs(rel.z))));
          vA = uK * edge * step(aSeed.z, 0.25 + 0.75 * uK) * smoothstep(4.0, 12.0, vDist); // none right on the lens: they read as scratches
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uSunCol, uAmb, uDust;
        varying vec2 vUv; varying float vA; varying float vDist;
        void main(){
          float a = (1.0 - abs(vUv.y - 0.5) * 2.0) * smoothstep(0.0, 0.3, vUv.x) * smoothstep(1.0, 0.6, vUv.x);
          a *= vA * 0.55 * (1.0 - smoothstep(30.0, 60.0, vDist));
          if (a < 0.004) discard;
          vec3 col = min(uDust * 0.55 + uAmb * 0.25 + uSunCol * 0.35, vec3(1.15));
          gl_FragColor = vec4(col, a);
        }`,
    });
    return this.instanced(n, mat, 3);
  }

  /** big soft sheets of blown salt sweeping low over the ground: the "rolling" read at distance */
  private makeSheets(n: number) {
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        attribute vec4 aSeed;
        uniform float uTime, uK; uniform vec3 uWind, uCam, uSunDir;
        varying vec2 vUv; varying float vA; varying float vBack; varying float vDist; varying float vSeed;
        void main(){
          vec3 box = vec3(420.0, 1.0, 420.0);
          vec3 drift = uWind * (0.8 + aSeed.w * 0.4) * uTime;
          vec3 p = mod(aSeed.xyz * box + drift - uCam + box * 0.5, box) - box * 0.5 + uCam;
          float size = 28.0 + aSeed.y * 46.0;
          // hug the ground: seabed on the Floor, street level in the city
          p.y = (p.z > 20.0 ? -7.5 : 0.0) + size * 0.28;
          vec4 mv = viewMatrix * vec4(p, 1.0);
          mv.xy += position.xy * vec2(size * 1.8, size);
          gl_Position = projectionMatrix * mv;
          vUv = uv;
          vSeed = aSeed.x;
          vDist = -mv.z;
          vec3 rel = (p - uCam) / (box * 0.5);
          float edge = 1.0 - smoothstep(0.6, 1.0, max(abs(rel.x), abs(rel.z)));
          vA = uK * edge * smoothstep(18.0, 60.0, vDist);
          vec3 viewSun = normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz);
          vBack = max(dot(normalize(-mv.xyz), -viewSun), 0.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uSunCol, uAmb, uDust; uniform float uTime;
        varying vec2 vUv; varying float vA; varying float vBack; varying float vDist; varying float vSeed;
        float h(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
        float n(vec2 p){ vec2 i=floor(p),f=fract(p); vec2 u=f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1,0)),u.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),u.x),u.y); }
        void main(){
          vec2 d = (vUv - 0.5) * 2.0;
          vec2 q = vUv * vec2(3.0, 2.0) + vec2(uTime * 0.05 + vSeed * 9.0, 0.0);
          float wisp = n(q) * 0.6 + n(q * 2.7 + 3.1) * 0.4;
          float a = smoothstep(1.0, 0.2, length(d * vec2(1.0, 1.25)) + (wisp - 0.5) * 0.9);
          a *= smoothstep(0.0, 0.35, vUv.y) * (1.0 - smoothstep(0.55, 1.0, vUv.y)); // thick low, frayed on top
          a *= vA * 0.2;
          if (a < 0.003) discard;
          vec3 col = uDust * (0.8 + 0.2 * vUv.y) + uSunCol * pow(vBack, 4.0) * 0.45; // backlit salt glows
          gl_FragColor = vec4(min(col, vec3(1.2)), a);
        }`,
    });
    return this.instanced(n, mat, 2);
  }

  private instanced(n: number, mat: THREE.ShaderMaterial, order: number) {
    const base = new THREE.PlaneGeometry(1, 1);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index;
    geo.setAttribute('position', base.attributes.position);
    geo.setAttribute('uv', base.attributes.uv);
    const seed = new Float32Array(n * 4);
    for (let i = 0; i < n * 4; i++) seed[i] = Math.random();
    geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4));
    geo.instanceCount = n;
    const m = new THREE.Mesh(geo, mat);
    m.frustumCulled = false;
    m.renderOrder = order;
    m.visible = false;
    return m;
  }
}

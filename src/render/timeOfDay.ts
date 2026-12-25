import * as THREE from 'three';

/**
 * Three keyed light states (art direction §2.2): White Noon → Long Gold → Blue Salt.
 * t in [0,1]: 0 = noon, 0.55 = long gold (hero), 1 = blue salt dusk.
 */
interface Key { t: number; elev: number; sun: number; sunI: number; sky: number; ground: number; hemiI: number; fog: number; zenith: number; haze: number; exposure: number; }
const KEYS: Key[] = [
  { t: 0.0, elev: 68, sun: 0xfff3e2, sunI: 3.0, sky: 0xb2cbe0, ground: 0xd8ccb4, hemiI: 0.5, fog: 0xd2d9dc, zenith: 0x4f8cc4, haze: 0xdfe3e0, exposure: 1.0 },
  { t: 0.3, elev: 34, sun: 0xffe8c8, sunI: 3.3, sky: 0x9cbec6, ground: 0xd4c4a8, hemiI: 0.45, fog: 0xd6d8d2, zenith: 0x528dc2, haze: 0xe6e0d0, exposure: 1.0 },
  { t: 0.55, elev: 15, sun: 0xffc184, sunI: 4.0, sky: 0x7ea2aa, ground: 0xc8b49c, hemiI: 0.36, fog: 0xd6d2c8, zenith: 0x5a8dbf, haze: 0xeed6b4, exposure: 1.05 },
  { t: 0.78, elev: 2, sun: 0xff8a4c, sunI: 2.2, sky: 0x7a95a0, ground: 0xb98a72, hemiI: 0.38, fog: 0xc9a690, zenith: 0x4a6f80, haze: 0xd9a88a, exposure: 1.1 },
  { t: 1.0, elev: -4, sun: 0x6f8f96, sunI: 0.25, sky: 0x3e5e66, ground: 0x5c6360, hemiI: 0.35, fog: 0x5d6b6a, zenith: 0x1f3a42, haze: 0x8c8676, exposure: 1.25 },
  // Moon Salt: the light is the moon, the salt glows silver-blue, the city burns sodium and tungsten
  { t: 1.15, elev: -20, sun: 0xa8c2e6, sunI: 1.7, sky: 0x36557c, ground: 0x404750, hemiI: 0.56, fog: 0x1b2633, zenith: 0x050912, haze: 0x26344a, exposure: 1.4 },
  { t: 1.25, elev: -20, sun: 0xa8c2e6, sunI: 1.7, sky: 0x36557c, ground: 0x404750, hemiI: 0.56, fog: 0x1b2633, zenith: 0x050912, haze: 0x26344a, exposure: 1.4 },
];

const c1 = new THREE.Color(), c2 = new THREE.Color();
function lerpColor(a: number, b: number, k: number, out: THREE.Color) { return out.copy(c1.set(a)).lerp(c2.set(b), k); }

export interface TodState {
  sunDir: THREE.Vector3; sunColor: THREE.Color; sunI: number; sky: THREE.Color; ground: THREE.Color; hemiI: number;
  fog: THREE.Color; zenith: THREE.Color; haze: THREE.Color; dusk: number; exposure: number;
  night: number; moonDir: THREE.Vector3; trueSunDir: THREE.Vector3;
}

export function sampleTod(t: number, azimuthDeg = 200): TodState {
  t = THREE.MathUtils.clamp(t, 0, 1.25);
  let i = 0;
  while (i < KEYS.length - 2 && t > KEYS[i + 1].t) i++;
  const a = KEYS[i], b = KEYS[i + 1];
  const k = THREE.MathUtils.smoothstep(t, a.t, b.t);
  const elev = THREE.MathUtils.degToRad(THREE.MathUtils.lerp(a.elev, b.elev, k));
  // sun swings from south-high toward south-west as it sets: we look out over the seabed (+z) into it
  const az = THREE.MathUtils.degToRad(azimuthDeg + Math.min(t, 1) * 40);
  const sunDir = new THREE.Vector3(Math.sin(az) * Math.cos(elev), Math.sin(elev), -Math.cos(az) * Math.cos(elev)).normalize();
  // moon hangs over the seabed to the south-east; at night the key light swings to it
  const night = THREE.MathUtils.smoothstep(t, 1.0, 1.12);
  const maz = THREE.MathUtils.degToRad(150), mel = THREE.MathUtils.degToRad(27);
  const moonDir = new THREE.Vector3(Math.sin(maz) * Math.cos(mel), Math.sin(mel), -Math.cos(maz) * Math.cos(mel)).normalize();
  const trueSunDir = sunDir.clone();
  const keyDir = night > 0 ? sunDir.clone().lerp(moonDir, night).normalize() : sunDir;
  if (night > 0 && keyDir.y < 0.05) keyDir.copy(moonDir);
  return {
    sunDir: keyDir, night, moonDir, trueSunDir,
    sunColor: lerpColor(a.sun, b.sun, k, new THREE.Color()),
    sunI: THREE.MathUtils.lerp(a.sunI, b.sunI, k),
    sky: lerpColor(a.sky, b.sky, k, new THREE.Color()),
    ground: lerpColor(a.ground, b.ground, k, new THREE.Color()),
    hemiI: THREE.MathUtils.lerp(a.hemiI, b.hemiI, k),
    fog: lerpColor(a.fog, b.fog, k, new THREE.Color()),
    zenith: lerpColor(a.zenith, b.zenith, k, new THREE.Color()),
    haze: lerpColor(a.haze, b.haze, k, new THREE.Color()),
    dusk: THREE.MathUtils.smoothstep(t, 0.72, 1.0),
    exposure: THREE.MathUtils.lerp(a.exposure, b.exposure, k),
  };
}

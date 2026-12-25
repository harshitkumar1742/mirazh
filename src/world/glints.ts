import * as THREE from 'three';
import { globalUniforms } from '../render/weathered';

/**
 * Practical lights seen from far away (Moon Salt): anchor lights on the stranded ships, the lamps on the
 * channel markers, a lantern on the lifeguard tower, the bulbs still alive on the Wheel. One additive
 * point-sprite draw call for all of them. They never shrink below a couple of pixels, so a line of marker
 * lamps stays readable to the horizon. Warm only: tungsten (warm 0) to sodium (warm 1).
 * Written exception to weathered(): a light source, no surface of its own.
 */
const data: number[] = []; // x, y, z, size, warm, seed

/** size = apparent lamp diameter in metres (the halo is drawn around it). */
export function addGlint(x: number, y: number, z: number, size = 0.5, warm = 1) {
  data.push(x, y, z, size, warm, (Math.sin(x * 12.9898 + z * 78.233) * 43758.5453) % 1);
}

export function buildGlints() {
  const n = data.length / 6;
  const pos = new Float32Array(n * 3), aux = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    pos.set(data.slice(i * 6, i * 6 + 3), i * 3);
    aux.set(data.slice(i * 6 + 3, i * 6 + 6), i * 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aAux', new THREE.BufferAttribute(aux, 3));
  const mat = new THREE.ShaderMaterial({
    uniforms: { uDusk: globalUniforms.uDusk, uNight: globalUniforms.uNight, uTime: globalUniforms.uTime },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      attribute vec3 aAux; uniform float uDusk, uNight, uTime;
      varying float vWarm; varying float vI; varying float vCore;
      void main(){
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        float d = -mv.z;
        float on = clamp(max(uDusk * 0.85, uNight), 0.0, 1.0);
        // halo is ~7x the lamp; never below 3 px so far lamps stay pinpricks, not nothing
        float px = aAux.x * 7.0 * projectionMatrix[1][1] * 450.0 / max(d, 1.0);
        float size = clamp(px, 3.0, 90.0);
        vCore = clamp(px / 3.0, 0.35, 1.0); // sub-pixel lamps dim instead of shrinking
        // far lights shimmer a little in the night air
        float tw = 1.0 - 0.22 * smoothstep(300.0, 1500.0, d) * (0.5 + 0.5 * sin(uTime * 2.3 + aAux.z * 60.0));
        vI = on * tw * mix(1.0, 0.55, smoothstep(800.0, 3200.0, d));
        vWarm = aAux.y;
        gl_PointSize = size * step(0.004, on);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying float vWarm; varying float vI; varying float vCore;
      void main(){
        float r = length(gl_PointCoord - 0.5) * 2.0;
        float core = exp(-r * r * 26.0);
        float halo = exp(-r * r * 4.5) * 0.22 * (1.0 - smoothstep(0.8, 1.0, r));
        vec3 col = mix(vec3(1.0, 0.84, 0.62), vec3(1.0, 0.68, 0.34), vWarm);
        gl_FragColor = vec4(col * (core * 3.2 + halo) * vI * vCore, 1.0);
      }`,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  pts.renderOrder = 6;
  data.length = 0;
  return pts;
}

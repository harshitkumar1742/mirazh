import * as THREE from 'three';
import { globalUniforms } from './weathered';

/**
 * Sodium light pools (Blue Salt dusk): soft additive ellipses on the ground under street lamps,
 * fading in with uDusk. World code calls registerLightPool() at each lamp head; buildLightPools() once.
 */
/** render-side knobs main.ts drives (salt squall widens and softens the pools) */
export const poolUniforms = { uSquall: { value: 0 } };

const pools: { x: number; y: number; z: number; r: number; warm: number }[] = [];

export function registerLightPool(x: number, groundY: number, z: number, radius = 9, warm = 1) {
  pools.push({ x, y: groundY, z, r: radius, warm });
}

export function buildLightPools() {
  const geo = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
  const mat = new THREE.ShaderMaterial({
    uniforms: { uDusk: globalUniforms.uDusk, uNight: globalUniforms.uNight, uTime: globalUniforms.uTime, uSquall: poolUniforms.uSquall },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    vertexShader: /* glsl */ `
      attribute float aWarm; attribute float aSeed; uniform float uTime, uSquall; varying vec2 vUv; varying float vWarm; varying float vFlick;
      void main(){
        vUv = uv*2.0-1.0; vWarm = aWarm;
        // about one sodium lamp in sixteen is old and cycles: dims, buzzes back, steadies
        float f = 1.0;
        if (aSeed > 0.94) { float c = fract(uTime * (0.05 + (aSeed - 0.94) * 0.6) + aSeed * 13.0); f = c < 0.1 ? 0.35 + 0.65 * step(0.5, fract(uTime * 9.0 + aSeed * 7.0)) : smoothstep(0.1, 0.22, c) * 0.85 + 0.15; }
        vFlick = f;
        vec3 pos = position * (1.0 + uSquall * 0.45); // salt in the air spreads each pool
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(pos,1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uDusk, uNight, uSquall; varying vec2 vUv; varying float vWarm; varying float vFlick;
      void main(){
        float r = length(vUv);
        float a = (1.0/(1.0 + r*r*14.0) - 0.067) / 0.933; a = max(a, 0.0) * (1.0 - smoothstep(0.75, 1.0, r));
        vec3 sodium = vec3(1.0, 0.56, 0.22);
        vec3 cool = vec3(0.75, 0.9, 0.85);
        gl_FragColor = vec4(mix(cool, sodium, vWarm) * a * 1.3 * uDusk * (1.0 + uNight * 0.7) * vFlick * (1.0 - uSquall * 0.3), 1.0);
      }`,
  });
  const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, pools.length));
  const warm = new Float32Array(Math.max(1, pools.length));
  const seed = new Float32Array(Math.max(1, pools.length));
  const m = new THREE.Matrix4();
  pools.forEach((p, i) => {
    m.compose(new THREE.Vector3(p.x, p.y + 0.07, p.z), new THREE.Quaternion(), new THREE.Vector3(p.r, 1, p.r));
    mesh.setMatrixAt(i, m);
    warm[i] = p.warm;
    const h = Math.sin(p.x * 12.9898 + p.z * 78.233) * 43758.5453;
    seed[i] = h - Math.floor(h);
  });
  mesh.count = pools.length;
  geo.setAttribute('aWarm', new THREE.InstancedBufferAttribute(warm, 1));
  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 1));
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  return mesh;
}

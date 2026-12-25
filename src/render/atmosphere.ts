import { Effect, EffectAttribute, BlendFunction } from 'postprocessing';
import * as THREE from 'three';

/**
 * Dust atmosphere (art direction §2.3 step 2): exponential height fog + distance fog with sun in-scatter,
 * reconstructed from depth, so the haze thickens low over the salt and warms toward the sun.
 * Also drives the heat haze shimmer mask for far, low pixels.
 */
const frag = /* glsl */ `
uniform mat4 uProjInv;
uniform mat4 uCamWorld;
uniform vec3 uCamPos;
uniform vec3 uSunDir;
uniform vec3 uFogCol;
uniform vec3 uSunCol;
uniform float uDensity;
uniform float uFalloff;
uniform float uBase;
uniform float uSquall;
uniform vec3 uWind;
uniform float uTime;
float ah(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
float an(vec2 p){ vec2 i=floor(p),f=fract(p); vec2 u=f*f*(3.0-2.0*f); return mix(mix(ah(i),ah(i+vec2(1,0)),u.x),mix(ah(i+vec2(0,1)),ah(i+vec2(1,1)),u.x),u.y); }

void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor){
  if (depth >= 0.99999) {
    // sky handles its own haze; in a squall, also veil whatever sits on the horizon without writing depth (far cards)
    if (uSquall > 0.001) {
      vec4 r0 = uProjInv * vec4(uv*2.0-1.0, 1.0, 1.0);
      vec3 rw = normalize((uCamWorld * vec4(r0.xyz / r0.w, 0.0)).xyz);
      float veil = uSquall * 0.92 * (1.0 - smoothstep(-0.02, 0.22, rw.y));
      vec3 vc = mix(uFogCol, uSunCol, pow(max(dot(rw, normalize(uSunDir)), 0.0), 5.0) * 0.75); // same in-scatter as the ground
      outputColor = vec4(mix(inputColor.rgb, vc, veil), inputColor.a);
    } else outputColor = inputColor;
    return;
  }
  float viewZ = getViewZ(depth);
  vec4 r = uProjInv * vec4(uv*2.0-1.0, 1.0, 1.0);
  vec3 rayV = r.xyz / r.w;
  vec3 posV = rayV * (viewZ / rayV.z);
  vec3 posW = (uCamWorld * vec4(posV, 1.0)).xyz;
  vec3 d = posW - uCamPos;
  float dist = length(d);
  vec3 rd = d / max(dist, 1e-4);
  // height fog integral along the ray (IQ)
  float ry = abs(rd.y) < 1e-3 ? 1e-3 : rd.y;
  float camH = uCamPos.y - uBase;
  float fog = uDensity * exp(-camH * uFalloff) * (1.0 - exp(-dist * ry * uFalloff)) / (ry * uFalloff);
  fog = 1.0 - exp(-fog);
  float sunDot = max(dot(rd, normalize(uSunDir)), 0.0);
  if (uSquall > 0.001) {
    // salt squall: streaming dust, heaviest low, advected by the wind (sampled partway along the ray)
    vec3 sp = uCamPos + rd * min(dist, 220.0) * 0.55;
    vec2 wq = sp.xz * 0.011 - uWind.xz * uTime * 0.011;
    float nn = an(wq) * 0.6 + an(wq * 2.3 + 7.1) * 0.3 + an(wq * 5.3 - uTime * 0.05) * 0.1;
    float low = exp(-max(min(uCamPos.y, posW.y) - uBase, 0.0) * 0.012);
    float sq = uSquall * (0.45 + 1.1 * nn) * low;
    float extra = 1.0 - exp(-dist * 0.0052 * sq);
    fog = 1.0 - (1.0 - fog) * (1.0 - extra);
  }
  fog = clamp(fog, 0.0, mix(0.96, 0.985, uSquall));
  float sunAmt = pow(sunDot, mix(12.0, 5.0, uSquall));
  vec3 fc = mix(uFogCol, uSunCol, sunAmt * mix(0.45, 0.75, uSquall)); // in a squall the sun side of the dust glows
  // aerial perspective: far layers step back paler and cooler
  fc = mix(fc, vec3(dot(fc, vec3(0.33)))*vec3(0.92,0.98,1.06), smoothstep(350.0, 2200.0, dist)*0.45*(1.0-sunAmt)*(1.0-uSquall)); // a squall is one colour all the way out
  outputColor = vec4(mix(inputColor.rgb, fc, fog), inputColor.a);
}
`;

export class Atmosphere extends Effect {
  constructor(private camera: THREE.PerspectiveCamera) {
    super('Atmosphere', frag, {
      blendFunction: BlendFunction.NORMAL,
      attributes: EffectAttribute.DEPTH,
      uniforms: new Map<string, THREE.Uniform>([
        ['uProjInv', new THREE.Uniform(new THREE.Matrix4())],
        ['uCamWorld', new THREE.Uniform(new THREE.Matrix4())],
        ['uCamPos', new THREE.Uniform(new THREE.Vector3())],
        ['uSunDir', new THREE.Uniform(new THREE.Vector3(0, 0.2, 1))],
        ['uFogCol', new THREE.Uniform(new THREE.Color(0xe9ddc6))],
        ['uSunCol', new THREE.Uniform(new THREE.Color(0xffc890))],
        ['uDensity', new THREE.Uniform(0.00055)],
        ['uFalloff', new THREE.Uniform(0.018)],
        ['uBase', new THREE.Uniform(-9)],
        ['uSquall', new THREE.Uniform(0)],
        ['uWind', new THREE.Uniform(new THREE.Vector3())],
        ['uTime', new THREE.Uniform(0)],
      ]),
    });
  }
  /** salt squall strength 0..1, wind (m/s, world) and time for the streaming dust */
  setSquall(k: number, wind: THREE.Vector3, time: number) {
    this.uniforms.get('uSquall')!.value = k;
    this.uniforms.get('uWind')!.value.copy(wind);
    this.uniforms.get('uTime')!.value = time;
  }
  setDensity(d: number) { this.uniforms.get('uDensity')!.value = d; }
  setLight(sunDir: THREE.Vector3, fog: THREE.Color, sun: THREE.Color) {
    this.uniforms.get('uSunDir')!.value.copy(sunDir);
    this.uniforms.get('uFogCol')!.value.copy(fog);
    this.uniforms.get('uSunCol')!.value.copy(sun);
  }
  override update() {
    const c = this.camera;
    this.uniforms.get('uProjInv')!.value.copy(c.projectionMatrixInverse);
    this.uniforms.get('uCamWorld')!.value.copy(c.matrixWorld);
    this.uniforms.get('uCamPos')!.value.setFromMatrixPosition(c.matrixWorld);
  }
}

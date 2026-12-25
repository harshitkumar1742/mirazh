import { Effect, BlendFunction, EffectAttribute } from 'postprocessing';
import * as THREE from 'three';

/**
 * "Faded Print" grade + halation + 24fps grain + optical vignette (art direction §2.3 steps 5,7,8,9).
 * Runs after AgX tone mapping, in display space.
 */
const frag = /* glsl */ `
uniform float uTime, uGrain, uDusk, uExposureWhite, uLift, uDark;
uniform sampler2D uBloomless;
uint pcg(uint v){ uint s = v*747796405u + 2891336453u; uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u; return (w >> 22u) ^ w; }
float hash3(uvec3 p){ return float(pcg(p.x + pcg(p.y + pcg(p.z)))) / 4294967295.0; }
vec3 sat(vec3 c, float s){ float l = dot(c, vec3(0.2126,0.7152,0.0722)); return mix(vec3(l), c, s); }
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor){
  vec3 c = inputColor.rgb;
  float l = dot(c, vec3(0.2126,0.7152,0.0722));
  // protect cobalt and sulfur from desaturation
  float cob = smoothstep(0.12, 0.3, c.b - max(c.r, c.g)*0.9);
  float sul = smoothstep(0.15, 0.35, min(c.r, c.g) - c.b) * step(0.35, l);
  float s = mix(1.1, 1.18, max(cob, sul)); // keep the poster's blues, corals and mints alive
  s = mix(s, mix(0.92, 1.04, cob), uDark); // darker key: colour is rationed, blues survive
  c = sat(c, s);
  // darker key (user, 22 Dec: "slightly darker, more anti-hero"): pull bright yellows toward bruised ochre,
  // bring exposure down and let the shadows go deep instead of lifting them
  float yel = smoothstep(0.04, 0.22, min(c.r, c.g) - c.b);
  c = mix(c, c * vec3(0.93, 0.84, 0.80), yel * 0.65 * uDark);
  c *= mix(1.0, 0.86, uDark);
  // lift shadows toward teal-green, cream the highlights
  vec3 shadowTint = mix(vec3(0.06,0.15,0.15), vec3(0.05,0.10,0.13), uDusk);
  c = c + shadowTint * uLift * mix(1.0, 0.3, uDark) * (1.0 - smoothstep(0.0, 0.55, l));
  c = mix(c, mix(c, vec3(0.97,0.96,0.93), mix(0.25, 0.1, uDark)), smoothstep(0.7, 1.0, l)); // highlights toward paper-white
  // print crossover: mids lean faintly cyan so warm light doesn't turn sepia
  c = mix(c, c*vec3(0.97,1.0,1.02), smoothstep(0.15,0.4,l)*(1.0-smoothstep(0.55,0.8,l)));
  // print contrast: S-curve around mid grey, then a soft toe so blacks stay ink, never void
  c = clamp(c, 0.0, 1.0);
  c = mix(c, c*c*(3.0-2.0*c), mix(0.5, 0.75, uDark));
  c = 0.006 + c*0.985; // a real black point in recesses, print toe stays soft
  // sunstroke white-out (damage feedback)
  c = mix(c, vec3(0.98,0.96,0.9), uExposureWhite);
  // optical vignette
  vec2 d = uv - 0.5; d.x *= 1.25;
  c *= 1.0 - dot(d,d)*mix(0.32, 0.55, uDark);
  // luminance-weighted grain at 24fps
  uint t = uint(floor(uTime*24.0));
  uvec2 px = uvec2(gl_FragCoord.xy);
  float g = (hash3(uvec3(px, t)) + hash3(uvec3(px, t + 7919u)) - 1.0) * 0.8; // triangular-ish distribution
  float mid = 1.0 - abs(l-0.5)*1.4;
  c += g * uGrain * (0.5 + 0.5*mid) * mix(0.45, 1.0, smoothstep(0.02, 0.25, l)); // quieter grain in deep night shadows
  outputColor = vec4(c, inputColor.a);
}
`;

export class PrintGrade extends Effect {
  constructor() {
    super('PrintGrade', frag, {
      blendFunction: BlendFunction.NORMAL,
      uniforms: new Map<string, THREE.Uniform>([
        ['uTime', new THREE.Uniform(0)],
        ['uGrain', new THREE.Uniform(0.045)],
        ['uDusk', new THREE.Uniform(0)],
        ['uExposureWhite', new THREE.Uniform(0)],
        ['uLift', new THREE.Uniform(0.22)],
        // 1 = the darker anti-hero key (default); ?bright restores the original faded-print grade
        ['uDark', new THREE.Uniform(new URLSearchParams(location.search).has('bright') ? 0 : 1)],
      ]),
    });
  }
  set time(v: number) { this.uniforms.get('uTime')!.value = v; }
  set dusk(v: number) { this.uniforms.get('uDusk')!.value = v; }
  set whiteout(v: number) { this.uniforms.get('uExposureWhite')!.value = v; }
}

/** Halation: wide red-orange tinted glow from highlights only, added before tone mapping. */
const halFrag = /* glsl */ `
uniform float uStrength, uTaps;
float hh(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233)))*43758.5453); }
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor){
  vec2 px = 1.0 / resolution;
  // golden-angle spiral with per-pixel rotation: smooth wide glow, no stepped copies
  float rot = hh(gl_FragCoord.xy) * 6.2831;
  vec3 acc = vec3(0.0); float w = 0.0;
  for (int i = 0; i < 28; i++) {
    if (float(i) >= uTaps) break; // quality preset: Medium uses 12 taps
    float fi = float(i) + 0.5;
    float r = sqrt(fi / uTaps) * 22.0;
    float a = fi * 2.39996 + rot;
    vec2 o = vec2(cos(a), sin(a)) * r * px;
    vec3 s = texture2D(inputBuffer, uv + o).rgb;
    float k = exp(-r*r/180.0);
    acc += max(s - 1.7, 0.0) * k; w += k;
  }
  acc /= w;
  vec3 hal = acc * vec3(1.0, 0.42, 0.22) * uStrength;
  outputColor = vec4(inputColor.rgb + hal, inputColor.a);
}
`;
export class Halation extends Effect {
  constructor() {
    super('Halation', halFrag, {
      blendFunction: BlendFunction.NORMAL,
      attributes: EffectAttribute.CONVOLUTION,
      uniforms: new Map([['uStrength', new THREE.Uniform(0.45)], ['uTaps', new THREE.Uniform(28)]]),
    });
  }
  set taps(v: number) { this.uniforms.get('uTaps')!.value = v; }
  set strength(v: number) { this.uniforms.get('uStrength')!.value = v; }
}

import * as THREE from 'three';

/**
 * Salt plume (art direction §2.4.3): long-lived, sun-lit soft particles thrown up behind wheels
 * on the seabed, so a chase draws lines across the flat. Instanced camera-facing quads.
 */
export class Plume {
  readonly mesh: THREE.Mesh;
  private max: number;
  private head = 0;
  private offsets: Float32Array;
  private vel: Float32Array;
  private born: Float32Array;
  private seeds: Float32Array;
  private aOffset: THREE.InstancedBufferAttribute;
  private aBorn: THREE.InstancedBufferAttribute;
  readonly uniforms;

  constructor(max = 6000) {
    this.max = max;
    this.offsets = new Float32Array(max * 3).fill(-9999);
    this.vel = new Float32Array(max * 3);
    this.born = new Float32Array(max).fill(-1000);
    this.seeds = new Float32Array(max);
    for (let i = 0; i < max; i++) this.seeds[i] = Math.random();
    const base = new THREE.PlaneGeometry(1, 1);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index;
    geo.setAttribute('position', base.attributes.position);
    geo.setAttribute('uv', base.attributes.uv);
    this.aOffset = new THREE.InstancedBufferAttribute(this.offsets, 3);
    this.aOffset.setUsage(THREE.DynamicDrawUsage);
    this.aBorn = new THREE.InstancedBufferAttribute(this.born, 1);
    this.aBorn.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aOffset', this.aOffset);
    geo.setAttribute('aBorn', this.aBorn);
    geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(this.seeds, 1));
    geo.instanceCount = max;
    this.uniforms = {
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0, 0.2, 1) },
      uSunCol: { value: new THREE.Color(0xffb36b) },
      uAmb: { value: new THREE.Color(0xd8d2c4) },
      uLife: { value: 12 },
      uFogColor: { value: new THREE.Color(0xe9ddc6) },
      uFogDensity: { value: 0.0005 },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        attribute vec3 aOffset; attribute float aBorn; attribute float aSeed;
        uniform float uTime, uLife; uniform vec3 uSunDir;
        varying vec2 vUv; varying float vA; varying float vBack; varying float vDist;
        void main(){
          float age = uTime - aBorn;
          float k = clamp(age / uLife, 0.0, 1.0);
          float size = mix(1.2, 12.0 + aSeed*9.0, pow(k, 0.4));
          vec3 p = aOffset + vec3(0.0, size*0.32 + k*2.5, 0.0);
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          float rot = aSeed*6.28 + age*0.08;
          vec2 c = position.xy; c = mat2(cos(rot),-sin(rot),sin(rot),cos(rot))*c;
          mv.xy += c * size;
          gl_Position = projectionMatrix * mv;
          vUv = uv;
          vA = (age < 0.0 || age > uLife) ? 0.0 : smoothstep(0.0, 0.08, k) * pow(1.0 - k, 1.6);
          vec3 viewSun = normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz);
          vBack = max(dot(normalize(-mv.xyz), -viewSun), 0.0); // looking toward the sun
          vDist = -mv.z;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uSunCol, uAmb, uFogColor; uniform float uFogDensity;
        varying vec2 vUv; varying float vA; varying float vBack; varying float vDist;
        float h(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
        float n(vec2 p){ vec2 i=floor(p),f=fract(p); vec2 u=f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1,0)),u.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),u.x),u.y); }
        void main(){
          vec2 d = vUv - 0.5;
          float r = length(d)*2.0;
          float puff = n(vUv*5.0)*0.5 + n(vUv*11.0)*0.3;
          float a = smoothstep(0.95, 0.45, r + (puff-0.45)*0.7) * vA * 0.32;
          a *= smoothstep(6.0, 22.0, vDist); // never fog the lens: fade puffs near the camera
          if (a < 0.003) discard;
          // forward scattering: backlit dust glows warm
          vec3 salt = vec3(1.0, 0.97, 0.92);
          vec3 lit = uAmb * 1.1 + uSunCol * (0.55 + pow(vBack, 3.0) * 1.4);
          float L = dot(lit, vec3(0.3, 0.55, 0.15));
          vec3 col = salt * mix(vec3(L), lit, 0.35); // mostly neutral salt dust, only a hint of the light's tint
          col *= mix(0.78, 1.05, vUv.y); // self-shadowed underside
          col = min(col, vec3(1.1)); // stay under the halation/bloom threshold: defined puffs, not glow
          float fog = (1.0 - exp(-uFogDensity*uFogDensity*vDist*vDist)) * 0.6;
          col = mix(col, uFogColor, fog);
          gl_FragColor = vec4(col, a);
        }
      `,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }

  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, now: number) {
    const i = this.head;
    this.head = (this.head + 1) % this.max;
    this.offsets[i * 3] = x; this.offsets[i * 3 + 1] = y; this.offsets[i * 3 + 2] = z;
    this.vel[i * 3] = vx; this.vel[i * 3 + 1] = vy; this.vel[i * 3 + 2] = vz;
    this.born[i] = now;
  }

  update(dt: number, now: number) {
    this.uniforms.uTime.value = now;
    const o = this.offsets, v = this.vel;
    const damp = Math.exp(-dt * 0.9);
    for (let i = 0; i < this.max; i++) {
      if (now - this.born[i] > 14) continue;
      v[i * 3] *= damp; v[i * 3 + 1] *= damp; v[i * 3 + 2] *= damp;
      o[i * 3] += v[i * 3] * dt + 0.25 * dt; // faint wind drift east
      o[i * 3 + 1] += v[i * 3 + 1] * dt;
      o[i * 3 + 2] += v[i * 3 + 2] * dt;
    }
    this.aOffset.needsUpdate = true;
    this.aBorn.needsUpdate = true;
  }
}

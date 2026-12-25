import * as THREE from 'three';
import { P } from '../core/palette';

/**
 * Impact sparks: one pooled point cloud, additive sodium-white streak points with gravity.
 * Cheap (1 draw call), short-lived (≤0.5 s), reserved for real hits.
 */
export class Sparks {
  readonly points: THREE.Points;
  private pos: Float32Array;
  private vel: Float32Array;
  private life: Float32Array;
  private next = 0;
  constructor(scene: THREE.Scene, private n = 160) {
    this.pos = new Float32Array(n * 3).fill(-9999);
    this.vel = new Float32Array(n * 3);
    this.life = new Float32Array(n);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('aLife', new THREE.BufferAttribute(this.life, 1));
    const m = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(P.sodium).lerp(new THREE.Color(0xffffff), 0.45) } },
      vertexShader: `attribute float aLife; varying float vL;
        void main(){ vL = aLife; vec4 mv = modelViewMatrix * vec4(position,1.0); gl_Position = projectionMatrix * mv;
          gl_PointSize = aLife > 0.0 ? clamp(90.0 / -mv.z, 1.5, 7.0) : 0.0; }`,
      fragmentShader: `uniform vec3 uColor; varying float vL;
        void main(){ vec2 c = gl_PointCoord - 0.5; float a = smoothstep(0.5, 0.0, length(c)) * clamp(vL * 3.0, 0.0, 1.0);
          gl_FragColor = vec4(uColor * a * 2.2, a); }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
    this.points.renderOrder = 6;
    scene.add(this.points);
  }

  burst(x: number, y: number, z: number, nx: number, nz: number, count: number, speed: number) {
    for (let i = 0; i < count; i++) {
      const k = this.next; this.next = (this.next + 1) % this.n;
      this.pos[k * 3] = x; this.pos[k * 3 + 1] = y; this.pos[k * 3 + 2] = z;
      const s = speed * (0.4 + Math.random() * 0.8);
      this.vel[k * 3] = nx * s + (Math.random() - 0.5) * speed;
      this.vel[k * 3 + 1] = 1.5 + Math.random() * speed * 0.5;
      this.vel[k * 3 + 2] = nz * s + (Math.random() - 0.5) * speed;
      this.life[k] = 0.25 + Math.random() * 0.3;
    }
  }

  update(dt: number) {
    let any = false;
    for (let k = 0; k < this.n; k++) {
      if (this.life[k] <= 0) continue;
      any = true;
      this.life[k] -= dt;
      this.vel[k * 3 + 1] -= 14 * dt;
      this.pos[k * 3] += this.vel[k * 3] * dt;
      this.pos[k * 3 + 1] += this.vel[k * 3 + 1] * dt;
      this.pos[k * 3 + 2] += this.vel[k * 3 + 2] * dt;
    }
    if (any) {
      this.points.geometry.attributes.position.needsUpdate = true;
      this.points.geometry.attributes.aLife.needsUpdate = true;
    }
  }
}

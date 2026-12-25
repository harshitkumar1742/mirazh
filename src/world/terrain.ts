import * as THREE from 'three';
import { fbm, vnoise } from '../core/rng';
import { WORLD, P } from '../core/palette';
import { globalUniforms } from '../render/weathered';

/** Brine pools on the Floor: centre x,z and radius. Seabed dips under each. */
export const POOLS: { x: number; z: number; r: number }[] = [
  { x: -160, z: 380, r: 70 }, { x: 240, z: 520, r: 110 }, { x: -520, z: 760, r: 150 },
  { x: 120, z: 980, r: 90 }, { x: 640, z: 900, r: 130 }, { x: -260, z: 1300, r: 180 },
  { x: 420, z: 1560, r: 120 }, { x: -900, z: 1100, r: 90 }, { x: 980, z: 1400, r: 160 },
];

export const SEABED = { minX: -1800, maxX: 1800, minZ: 0, maxZ: 3600, res: 240 };

/** Height of the dried seabed. Shelves from the sea wall, undulates, dips under brine pools. */
export function seabedHeight(x: number, z: number) {
  const shelf = THREE.MathUtils.smoothstep(z, 0, 260);
  let h = WORLD.seabed - shelf * 2.2;
  h += (fbm(x / 420, z / 420) - 0.5) * 5.0 * shelf;
  h += (vnoise(x / 60, z / 60) - 0.5) * 0.6 * shelf;
  for (const p of POOLS) {
    const d = Math.hypot(x - p.x, z - p.z) / p.r;
    if (d < 1.6) h -= (1 - THREE.MathUtils.smoothstep(d, 0.6, 1.6)) * 1.1;
  }
  // far horizon: very gentle rise so the flat reads as endless
  h += THREE.MathUtils.smoothstep(z, 2400, 3600) * 3.0;
  return h;
}

export function poolLevel(p: { x: number; z: number; r: number }) {
  return seabedHeight(p.x, p.z) + 0.75;
}

function seabedMaterial() {
  const m = new THREE.MeshStandardMaterial({ color: P.salt, roughness: 0.86, envMapIntensity: 0.8 });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, globalUniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSW;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvSW = (modelMatrix*vec4(transformed,1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vSW; uniform float uTime; uniform float uSquall;
        vec2 h2(vec2 p){ p = vec2(dot(p,vec2(127.1,311.7)), dot(p,vec2(269.5,183.3))); return fract(sin(p)*43758.5453); }
        float h1(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
        float vn(vec2 p){ vec2 i=floor(p),f=fract(p); vec2 u=f*f*(3.0-2.0*f); return mix(mix(h1(i),h1(i+vec2(1,0)),u.x),mix(h1(i+vec2(0,1)),h1(i+vec2(1,1)),u.x),u.y); }
        // distance to voronoi edge: polygonal salt cracks
        float crack(vec2 p){
          vec2 n = floor(p), f = fract(p); vec2 mg, mr; float md = 8.0;
          for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){ vec2 g=vec2(i,j); vec2 o=h2(n+g); vec2 r=g+o-f; float d=dot(r,r); if(d<md){ md=d; mr=r; mg=g; } }
          md = 8.0;
          for(int j=-2;j<=2;j++) for(int i=-2;i<=2;i++){ vec2 g=mg+vec2(i,j); vec2 o=h2(n+g); vec2 r=g+o-f; if(dot(mr-r,mr-r)>0.00001) md=min(md, dot(0.5*(mr+r), normalize(r-mr))); }
          return md;
        }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          vec2 p = vSW.xz;
          float dist = length(vSW - cameraPosition);
          // broad value field: salt-white patches over mid-sand crust, damp taupe zones
          float big = vn(p*0.0035)*0.55 + vn(p*0.017)*0.3 + vn(p*0.09)*0.15;
          float saltP = smoothstep(0.52, 0.68, big);
          float damp = smoothstep(0.42, 0.28, vn(p*0.006 + 7.3)*0.7 + vn(p*0.05)*0.3);
          vec3 c = mix(vec3(0.78,0.74,0.66), vec3(0.90,0.88,0.84), saltP);
          c = mix(c, vec3(0.70,0.64,0.56), damp*0.55);
          // where the crust is cracked at all: large smooth salt pans and drift sand break the pattern up
          float crackZone = smoothstep(0.38, 0.62, vn(p*0.0065 + 3.1)*0.75 + vn(p*0.04)*0.25);
          crackZone = max(crackZone, 1.0 - smoothstep(160.0, 320.0, p.y)); // shore mud is always cracked
          float drift = smoothstep(0.55, 0.8, vn(vec2(p.x*0.012, p.y*0.05) + 11.0)) * (1.0 - crackZone*0.6);
          // drift sand: warmer, finely rippled, no cracks
          float ripple = sin(dot(p, vec2(0.35, 1.9)) + vn(p*0.2)*5.0)*0.5+0.5;
          c = mix(c, vec3(0.80,0.72,0.60) * (0.95 + ripple*0.06), drift*0.8);
          // smooth pans: brighter, glassy, with faint polygonal ridges only
          float fade = (1.0 - smoothstep(50.0, 240.0, dist)) * crackZone;
          if (fade > 0.001) {
            vec2 w = p + vec2(vn(p*0.06), vn(p*0.06+31.7))*6.0 + vec2(vn(p*0.45), vn(p*0.45+9.1))*0.9;
            // large plates (~6 m) with heavy cracks
            float dL = crack(w*0.16);
            float wL = mix(0.006, 0.016, vn(p*0.03));
            float eL = 1.0 - smoothstep(wL*0.5, wL, dL);
            float rimL = smoothstep(wL, wL*1.6, dL) * (1.0 - smoothstep(wL*1.6, wL*4.0, dL));
            // medium plates (~1.5 m), cracks vary in width and fade out in patches
            float sc = mix(0.55, 0.85, vn(p*0.01));
            float d1 = crack(w*sc + 5.0);
            float wid = mix(0.01, 0.035, vn(p*0.08));
            float patchy = smoothstep(0.12, 0.4, vn(p*0.05 + 17.0));
            float e1 = (1.0 - smoothstep(0.0, wid, d1)) * patchy;
            float rim = smoothstep(wid, wid+0.05, d1) * (1.0 - smoothstep(wid+0.05, wid+0.16, d1)) * patchy;
            c = mix(c, c*vec3(0.55,0.52,0.50), eL*fade*0.55);
            c = mix(c, vec3(0.97,0.96,0.93), rimL*fade*0.55); // salt-white curled rim
            c = mix(c, c*vec3(0.62,0.58,0.54), e1*fade*mix(0.35, 0.75, vn(p*0.11)));
            c = mix(c, vec3(0.96,0.95,0.91), rim*fade*0.35);
            if (dist < 160.0) {
              float d2 = crack(w*2.4 + 13.0);
              float e2 = 1.0 - smoothstep(0.0, 0.035, d2);
              c = mix(c, c*0.80, e2*(1.0 - smoothstep(60.0, 160.0, dist))*0.45*(1.0-e1));
            }
          }
          // tyre tracks: old ruts fanning out from the ramps across the flat
          for (int k = 0; k < 4; k++) {
            float fk = float(k);
            float x0 = -188.0 + fk*160.0;
            float cx = x0 + sin(p.y*0.004 + fk*1.7)*140.0 + sin(p.y*0.013 + fk)*25.0;
            float dx = abs(abs(p.x - cx) - 0.8);
            float trk = (1.0 - smoothstep(0.12, 0.3, dx)) * smoothstep(40.0, 80.0, p.y) * (1.0 - smoothstep(900.0 + fk*300.0, 1400.0 + fk*300.0, p.y));
            c = mix(c, c*vec3(0.80,0.76,0.70), trk*0.55*(0.6 + 0.4*vn(p*0.3)));
          }
          // salt blooms: irregular near-white efflorescence patches
          float bloom = smoothstep(0.66, 0.74, vn(p*0.045 + 41.0)*0.7 + vn(p*0.35)*0.3);
          c = mix(c, vec3(0.97,0.96,0.93), bloom*0.75);
          // old tidal shelf: darker, damper near the wall, brightening to salt over ~600 m
          float shelfK = 1.0 - smoothstep(30.0, 650.0, p.y);
          c = mix(c, c*vec3(0.80,0.78,0.76), shelfK*0.55);
          // debris line where the water last stood (~z 140): a thin band of darker grit
          float wrack = exp(-pow((p.y - 140.0 - vn(p*0.01)*40.0) / 6.0, 2.0));
          c = mix(c, c*vec3(0.72,0.68,0.62), wrack*0.5*(0.5 + 0.5*vn(p*0.4)));
          // crust mottling at two scales so smooth pans are never flat
          c *= 0.93 + vn(p*0.55)*0.09 + vn(p*2.1)*0.04;
          // fine speckle so the near ground has tooth
          c *= 0.96 + vn(p*3.0)*0.06;
          // pink halophile tint only in the deepest hollows
          float low = smoothstep(-9.8, -11.0, vSW.y);
          c = mix(c, vec3(0.84,0.64,0.64), low*0.45);
          // long tidal ripple bands, very faint
          float rip = sin(p.y*0.045 + vn(p*0.01)*6.0)*0.5+0.5;
          c *= 0.98 + rip*0.03;
          // (render) salt squall: snakes of blown salt streaming downwind over the crust
          if (uSquall > 0.001) {
            vec2 wd = vec2(0.38, -0.92);
            float along = dot(p, wd) - uTime * 15.0, across = dot(p, vec2(-wd.y, wd.x));
            float snake = vn(vec2(across * 0.35 + vn(p * 0.02) * 4.0, along * 0.025));
            snake = smoothstep(0.55, 0.85, snake) * (0.6 + 0.4 * vn(vec2(across * 0.05, along * 0.004)));
            c = mix(c, vec3(0.97, 0.96, 0.93), snake * uSquall * 0.55 * (1.0 - smoothstep(120.0, 380.0, dist)));
          }
          diffuseColor.rgb = c;
        }`,
      );
  };
  return m;
}

export function buildSeabed() {
  const { minX, maxX, minZ, maxZ, res } = SEABED;
  const geo = new THREE.PlaneGeometry(maxX - minX, maxZ - minZ, res, res);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) + (minX + maxX) / 2;
    const z = pos.getZ(i) + (minZ + maxZ) / 2;
    pos.setXYZ(i, x, seabedHeight(x, z), z);
  }
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, seabedMaterial());
  mesh.receiveShadow = true;
  mesh.name = 'seabed';
  return mesh;
}

export function buildPools() {
  const group = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: 0xdcaab0, roughness: 0.22, metalness: 0.0, envMapIntensity: 0.7 });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, globalUniforms);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vPUv;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvPUv = uv;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      varying vec2 vPUv; uniform float uTime;
      float ph(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
      float pn(vec2 p){ vec2 i=floor(p),f=fract(p); vec2 u=f*f*(3.0-2.0*f); return mix(mix(ph(i),ph(i+vec2(1,0)),u.x),mix(ph(i+vec2(0,1)),ph(i+vec2(1,1)),u.x),u.y); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float r = length(vPUv-0.5)*2.0;
        float wob = pn(vPUv*9.0)*0.18 + pn(vPUv*31.0)*0.06;
        float edge = smoothstep(0.90-wob, 0.915-wob, r);
        float wet = smoothstep(0.62-wob, 0.8-wob, r) * (1.0 - edge);
        diffuseColor.rgb = mix(diffuseColor.rgb*vec3(1.0,0.92,0.94), diffuseColor.rgb*vec3(0.86,0.8,0.82), wet*0.6);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.97,0.95,0.91), edge);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb*vec3(0.95,0.9,0.93), (1.0-r)*0.15);
        if (r > 1.0 - wob*0.4) discard;`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        { float r = length(vPUv-0.5)*2.0; roughnessFactor = mix(0.05, 0.95, smoothstep(0.62, 0.85, r)); }`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        { vec2 q = vPUv*60.0; float t = uTime*0.3; normal = normalize(normal + vec3(sin(q.x+t)*0.015, cos(q.y*1.3-t)*0.015, 0.0)); }`);
  };
  for (const p of POOLS) {
    const g = new THREE.CircleGeometry(p.r * 0.95, 64);
    g.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, mat);
    m.position.set(p.x, poolLevel(p), p.z);
    m.scale.set(1, 1, 0.7 + ((p.x * 13) % 7) / 20);
    m.receiveShadow = true;
    group.add(m);
  }
  return group;
}

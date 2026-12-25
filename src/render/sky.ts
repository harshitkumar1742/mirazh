import * as THREE from 'three';

/**
 * Sky dome: zenith enamel → cream haze, sun disc with wide glow, and the mirage horizon:
 * a thin band of mirrored sky just above the horizon line that makes distant objects float.
 */
export function makeSky() {
  const uniforms = {
    uSunDir: { value: new THREE.Vector3(0.3, 0.2, -1).normalize() },
    uZenith: { value: new THREE.Color(0x6fa3c7) },
    uHaze: { value: new THREE.Color(0xe9ddc6) },
    uSunCol: { value: new THREE.Color(0xffb36b) },
    uDusk: { value: 0 },
    uNight: { value: 0 },
    uMoonDir: { value: new THREE.Vector3(0.4, 0.45, 0.8).normalize() },
    uTime: { value: 0 },
    uSquall: { value: 0 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main(){ vDir = normalize(position); vec4 p = modelViewMatrix*vec4(position,1.0); gl_Position = projectionMatrix*p; gl_Position.z = gl_Position.w; }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir, uZenith, uHaze, uSunCol, uMoonDir; uniform float uDusk, uTime, uNight, uSquall;
      varying vec3 vDir;
      float h(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
      float n(vec2 p){ vec2 i=floor(p),f=fract(p); vec2 u=f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1,0)),u.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),u.x),u.y); }
      void main(){
        vec3 d = normalize(vDir);
        float y = d.y;
        // shimmer in the mirage band
        float shim = (n(vec2(atan(d.z,d.x)*180.0, uTime*1.5))-0.5)*0.004;
        float yy = y + shim*smoothstep(0.04,0.0,abs(y));
        float t = pow(clamp(yy,0.0,1.0), mix(0.55, 0.35, uDusk));
        vec3 zen = mix(uZenith, vec3(0.12,0.2,0.24), uDusk);
        vec3 hz  = mix(uHaze, vec3(0.78,0.58,0.46), uDusk); // peach afterglow at the horizon
        zen = mix(zen, uZenith, uNight); hz = mix(hz, uHaze, uNight); // night uses the keyed colours
        vec3 col = mix(hz, zen, t);
        col += vec3(0.35, 0.2, 0.08) * uNight * smoothstep(0.08, 0.0, abs(yy)) * 0.18; // faint sodium on the whole horizon
        // the city's sodium dome: amber light scattered up over the land (north, -z), strongest low
        float cityDir = smoothstep(-0.05, -0.6, d.z) * (1.0 - smoothstep(0.55, 0.95, abs(d.x)));
        float dome = cityDir * exp(-max(yy, 0.0) * 9.0) * smoothstep(-0.03, 0.01, yy);
        col += vec3(1.0, 0.56, 0.24) * dome * 0.11 * uNight * (1.0 - uSquall * 0.5);
        // below horizon: haze continues (salt flat glare), slightly darker
        col = mix(col, hz*0.97, smoothstep(0.0,-0.05,yy));
        float sd = max(dot(d, normalize(uSunDir)), 0.0);
        vec3 sc = mix(uSunCol, vec3(1.0,0.55,0.35), uDusk);
        sc = mix(sc, uSunCol * 0.3, uNight); // at night the key is the moon: no orange afterglow around it
        col += sc * pow(sd, mix(6.0, 3.0, uSquall)) * 0.35 * (1.0-uDusk*0.6) * (1.0 + uSquall * 0.6);   // wide warm glow (a squall spreads it)
        col += sc * pow(sd, 64.0) * 0.6 * (1.0 - uSquall * 0.55);
        // disc: in a squall a soft pale coin seen through the salt, no hard edge
        float disc = mix(smoothstep(0.9993, 0.9997, sd) * 6.0, smoothstep(0.9975, 0.9995, sd) * 0.9, uSquall);
        col += vec3(1.0,0.97,0.9) * disc * (1.0-uDusk);
        // high cloud: domain-warped fbm decks, thin and broken, lit from the sun side
        vec2 cp = d.xz/(max(y,0.03)) * 0.35;
        vec2 wq = vec2(n(cp*0.7 + uTime*0.004), n(cp*0.7 + 5.2));
        float f = n(cp + wq*1.6)*0.55 + n(cp*2.3 + wq)*0.3 + n(cp*5.1)*0.15;
        float cov = smoothstep(0.52, 0.78, f) * smoothstep(0.03, 0.18, y) * (1.0 - smoothstep(0.55, 0.95, y));
        float lit = pow(max(dot(d, normalize(uSunDir)), 0.0), 3.0);
        vec3 cc = mix(mix(vec3(0.97,0.95,0.9), hz, 0.35), sc*1.1, lit*0.6);
        cc = mix(cc, vec3(0.42,0.48,0.52), uDusk*0.55);
        // night: thin dark clouds with a moonlit rim, mostly clear so the stars show
        float mrim = pow(max(dot(d, normalize(uMoonDir)), 0.0), 6.0);
        cc = mix(cc, vec3(0.05,0.065,0.09) + vec3(0.25,0.3,0.4)*mrim, uNight);
        col = mix(col, cc, cov*mix(0.55, 0.35, uNight)*(1.0 - uSquall*0.85));
        // Moon Salt night: stars, the moon and its halo
        if (uNight > 0.001) {
          float clear = (1.0 - cov * 0.9) * (1.0 - uSquall * 0.92) * max(1.0 - dome * 6.0, 0.0);
          // stars: two densities, sizes and colour temperatures from the cell hash; they scintillate
          // more near the horizon (more air) and fade into it (extinction)
          float star = 0.0; vec3 scol = vec3(0.0);
          for (int L = 0; L < 2; L++) {
            float sc2 = L == 0 ? 420.0 : 190.0;
            vec3 sd3 = d * sc2;
            vec3 cell = floor(sd3); vec3 f3 = fract(sd3) - 0.5;
            float hs = fract(sin(dot(cell, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
            float hb = fract(hs * 91.7);
            float thr = L == 0 ? 0.9945 : 0.9988;
            float on = step(thr, hs);
            float sz = L == 0 ? 0.32 : 0.42;
            float core = smoothstep(sz, 0.0, length(f3 - (vec3(hb, fract(hb*7.3), fract(hb*3.1)) - 0.5) * 0.5));
            float tw = 1.0 + (0.35 + 0.5 * (1.0 - smoothstep(0.05, 0.45, y))) * sin(uTime * (2.0 + hs * 9.0) + hs * 60.0) * sin(uTime * (1.3 + hb * 5.0));
            float b = on * core * tw * (L == 0 ? (0.5 + hb) : (1.6 + hb * 1.4));
            vec3 tint = mix(vec3(1.0, 0.86, 0.72), vec3(0.8, 0.88, 1.0), hb); // warm and cool whites
            star += b; scol += tint * b;
          }
          scol *= smoothstep(0.02, 0.28, y) * clear;
          col += scol * 2.0 * uNight;
          // faint milky band
          float band = exp(-pow(dot(d, normalize(vec3(0.3, 0.6, -0.74))) * 4.0, 2.0)) * n(d.xz * 30.0 + d.y * 9.0);
          col += vec3(0.18, 0.2, 0.26) * band * 0.25 * uNight * smoothstep(0.05, 0.3, y) * clear;
          // the moon: disc with faint maria, a tight halo, a wide glow, and a 22-degree ring when the salt is up
          vec3 md3 = normalize(uMoonDir);
          float md = max(dot(d, md3), 0.0);
          vec3 mx = normalize(cross(md3, vec3(0.0, 1.0, 0.0))), my = cross(mx, md3);
          vec2 mp = vec2(dot(d, mx), dot(d, my)) / 0.0215; // ~1.2 deg disc
          float maria = n(mp * 3.0 + 2.0) * 0.6 + n(mp * 7.0) * 0.4;
          float mdisc = smoothstep(0.99955, 0.99975, md);
          float mDim = 1.0 - uSquall * 0.7;
          col += vec3(0.95, 0.97, 1.0) * mdisc * mix(3.6, 2.4, smoothstep(0.45, 0.75, maria)) * uNight * mDim;
          col += vec3(0.6, 0.68, 0.85) * pow(md, 90.0) * 0.55 * uNight * mDim;          // halo
          col += vec3(0.32, 0.4, 0.56) * pow(md, 8.0) * mix(0.14, 0.3, uSquall) * uNight; // wide glow (the salt spreads it)
          col += vec3(0.4, 0.45, 0.55) * smoothstep(0.012, 0.0, abs(acos(clamp(md, -1.0, 1.0)) - 0.384)) * 0.05 * uNight * (0.3 + uSquall); // 22-degree ring
        }
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(9000, 48, 24), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  return { mesh, uniforms };
}

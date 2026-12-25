import '@fontsource/sofia-sans-extra-condensed/800.css';
import '@fontsource/sofia-sans-extra-condensed/900.css';
import '@fontsource/old-standard-tt/400.css';
import '@fontsource/old-standard-tt/400-italic.css';
import '@fontsource/martian-mono/400.css';
import './ui/hud.css';
import * as THREE from 'three';
import type { RenderCtx } from './render/renderer'; // LEAD: renderer + postprocessing + N8AO load as their own chunk (dynamic import in boot)
import { Quality } from './render/quality'; // LEAD: Low/Medium/High presets, boot benchmark, ?q=
import { Squall } from './render/weather'; // LEAD: salt squall (K, ?squall)
import { poolUniforms } from './render/lightPools';
import { makeSky } from './render/sky';
import { sampleTod } from './render/timeOfDay';
import { globalUniforms } from './render/weathered';
import { ChaseCam } from './render/cameraRig';
import { Plume } from './render/plume';
import { buildCity } from './world/city';
import { buildLightPools } from './render/lightPools';
import { buildSeabed, buildPools } from './world/terrain';
import { buildShips } from './world/ships';
import { buildSedan } from './world/carMesh';
import { Vehicle } from './sim/vehicle';
import { Gameplay } from './sim/gameplay';
import { Input } from './core/input';
import { P } from './core/palette';
import { CarAudio } from './audio/audio';
import './audio/radio'; // RADIO: the car radio (V cycles stations); self-installing, see src/audio/radio.ts
import { createUI } from './ui/ui'; // UI: HUD + paper overlays (menu, chart, archive, pause)
import { showLoading } from './ui/loading'; // UI: tide-gauge loading sheet, covers world build + shader compile
import { state, bus } from './core/state';
import { SHOTS } from './debug/shots';

async function boot() {
  const canvas = document.getElementById('scene') as HTMLCanvasElement;
  const params = new URLSearchParams(location.search);
  // LEAD: code split: start fetching the post chain and the Rapier wasm chunk at once, in parallel with the loading sheet
  const renderMod = import('./render/renderer');
  const physMod = import('./physics/physics').then(async (m) => ({ m, ...(await m.initPhysics()) }));
  const loading = showLoading(params.has('shot') || params.has('nohud')); await loading.step(0); // UI: loading sheet up before anything heavy
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(35, innerWidth / innerHeight, 2.0, 9500);
  const ctx: RenderCtx = (await renderMod).createRenderer(canvas, scene, camera); // LEAD

  // --- light ---
  const sky = makeSky();
  scene.add(sky.mesh);
  const sun = new THREE.DirectionalLight(0xffffff, 3);
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  const sc = sun.shadow.camera as THREE.OrthographicCamera;
  sc.left = -140; sc.right = 140; sc.top = 140; sc.bottom = -140; sc.near = 10; sc.far = 1600;
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.35;
  scene.add(sun, sun.target);
  const hemi = new THREE.HemisphereLight(0xbfd6e6, 0xe7d3b0, 1);
  scene.add(hemi);
  scene.fog = new THREE.FogExp2(P.haze, 0.00012); // faint; main haze is the depth-based Atmosphere pass

  // --- environment from the sky (IBL for glass, paint, brine) ---
  const pmrem = new THREE.PMREMGenerator(ctx.renderer);
  const envScene = new THREE.Scene();
  const envSky = makeSky();
  envScene.add(envSky.mesh);
  const quality = new Quality({ ctx, sun, camera, skies: [sky.mesh] }); // LEAD: preset picked after shader compile
  let envRT: THREE.WebGLRenderTarget | null = null;
  let lastEnvT = -1;

  // --- world ---
  const T0 = performance.now(); const mark = (n: string) => params.has("timing") && console.info(`[boot] ${n} ${(performance.now() - T0).toFixed(0)} ms`); // LEAD: boot timing
  const { RAPIER, world, m: { addStatic, addTrimesh } } = await physMod; mark('physics'); // LEAD: lazy Rapier chunk
  await loading.step(1); // UI:
  const city = buildCity(); mark('city');
  scene.add(city.group);
  await loading.step(2); // UI:
  scene.add(buildLightPools()); // LEAD: sodium pools registered by street lamps during buildCity
  addStatic(RAPIER, world, city.colliders);
  const seabed = buildSeabed();
  scene.add(seabed);
  addTrimesh(RAPIER, world, seabed); mark('seabed');
  await loading.step(3); // UI:
  scene.add(buildPools());
  const ships = buildShips();
  scene.add(ships.group);
  addStatic(RAPIER, world, ships.colliders);

  // --- player car ---
  let sedan = buildSedan(P.mint); // [gameplay] reassigned on car swap
  scene.add(sedan.group);
  const spawn = new THREE.Vector3(4, 1.2, -70);
  let car = new Vehicle(RAPIER, world, spawn, -Math.PI / 2); // facing +z (toward the sea); [gameplay] reassigned on car swap
  const plume = new Plume();
  scene.add(plume.mesh);
  (window as any).__plume = plume; // debug

  const input = new Input();
  const chase = new ChaseCam(camera);
  // LEAD: camera occlusion probe against static world colliders only (not cars)
  {
    const ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });
    const flags = RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC | RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC | RAPIER.QueryFilterFlags.EXCLUDE_SENSORS;
    chase.occlude = (o, d, max) => {
      ray.origin = { x: o.x, y: o.y, z: o.z }; ray.dir = { x: d.x, y: d.y, z: d.z };
      const hit = world.castRay(ray, max, true, flags);
      return hit ? hit.timeOfImpact : null;
    };
  }
  // UI: main menu is skipped for screenshots (?shot=) and ?nohud
  const ui = createUI({ skipMenu: params.has('shot') || params.has('nohud'), onRestart: () => car.reset() });
  ui.setCityPlan(city.buildings); // UI: building footprints for the chart screen

  // --- time of day: boots 90 s before Long Gold ---
  let tod = params.has('night') ? 1.15 : params.has('t') ? parseFloat(params.get('t')!) : 0.6; // LEAD: start in Long Gold by day (user 22 Dec); ?night, L or Settings for Moon Salt
  // LEAD: slow drift from late afternoon into Long Gold, then hold; missions push the clock (dusk on the showpiece)
  let todRate = 0.16 / (14 * 60);
  const audio = new CarAudio(); // LEAD: synthesised engine/tyres/salt/wind/impacts (N mutes)
  const ambP = { tod: 0, night: 0, dusk: 0, cityness: 0, onFloor: false }; // LEAD: reused ambient params
  let frozen = params.has('shot');
  // LEAD: salt squall (render/weather.ts): K toggles, ?squall[=k] starts inside one; auto-cycles in play
  const squallK = params.has('squall') ? (params.get('squall') ? parseFloat(params.get('squall')!) || 1 : 1) : 0;
  const squall = new Squall(squallK);
  squall.auto = !params.has('shot');
  scene.add(squall.grains, squall.sheets);
  const applyTod = () => {
    const s = sampleTod(tod);
    squall.modify(s); // LEAD: squall thickens the haze, dims the sun, lifts the shadows
    sun.color.copy(s.sunColor);
    sun.intensity = s.sunI;
    hemi.color.copy(s.sky);
    hemi.groundColor.copy(s.ground);
    hemi.intensity = s.hemiI;
    (scene.fog as THREE.FogExp2).color.copy(s.fog);
    ctx.atmosphere.setLight(s.sunDir, s.fog, s.sunColor);
    ctx.atmosphere.setDensity(THREE.MathUtils.lerp(0.00055, 0.0003, s.dusk)); // LEAD: thinner haze at dusk so the Floor doesn't drown
    for (const u of [sky.uniforms, envSky.uniforms]) {
      u.uSunDir.value.copy(s.sunDir);
      u.uZenith.value.copy(s.zenith);
      u.uHaze.value.copy(s.haze);
      u.uSunCol.value.copy(s.sunColor);
      u.uDusk.value = s.dusk;
      u.uNight.value = s.night; u.uMoonDir.value.copy(s.moonDir); // LEAD: Moon Salt
      u.uSquall.value = squall.eased; // LEAD
    }
    globalUniforms.uDusk.value = s.dusk;
    globalUniforms.uNight.value = s.night;
    ctx.grade.dusk = s.dusk;
    plume.uniforms.uSunDir.value.copy(s.sunDir);
    plume.uniforms.uSunCol.value.copy(s.sunColor).multiplyScalar(s.sunI / 3);
    plume.uniforms.uAmb.value.copy(s.sky).lerp(s.ground, 0.5).multiplyScalar(s.hemiI * 0.75);
    plume.uniforms.uFogColor.value.copy(s.fog);
    if (Math.abs(tod - lastEnvT) > 0.02) {
      envRT?.dispose();
      envRT = pmrem.fromScene(envScene, 0, 1, 20000);
      scene.environment = envRT.texture;
      scene.environmentIntensity = 0.35;
      lastEnvT = tod;
    }
    return s;
  };
  let todState = applyTod();

  // --- harness API for screenshots and player-review agents ---
  let shotCam: { pos: THREE.Vector3; look: THREE.Vector3 } | null = null;
  // --- perf counters (world artist): __game.perf() returns the last frame's renderer totals ---
  let perfSnap = { calls: 0, triangles: 0, geometries: 0, textures: 0, pr: 1 };
  // --- end perf counters ---
  const api = {
    ready: false,
    perf() { return { ...perfSnap, quality: quality.level }; },
    quality() { return { level: quality.level, auto: quality.auto, preset: quality.preset }; }, // LEAD
    setQuality(l: 'low' | 'medium' | 'high') { quality.set(l, false); }, // LEAD
    squall(k?: number) { if (k == null) squall.toggle(); else { squall.k = squall.target = k; todState = applyTod(); } }, // LEAD

    setTime(t: number) { tod = t; todState = applyTod(); },
    freeze(v = true) { frozen = v; },
    teleport(x: number, y: number, z: number, yawDeg: number) { car.reset(new THREE.Vector3(x, y, z), THREE.MathUtils.degToRad(yawDeg)); chase.yaw = THREE.MathUtils.degToRad(yawDeg); },
    drive(o: Partial<Input> | null) { input.override = o as any; },
    shot(name: string) {
      const s = SHOTS[name];
      if (!s) return false;
      api.setTime(s.t);
      if (s.car) api.teleport(...s.car);
      shotCam = s.cam ? { pos: new THREE.Vector3(...s.cam.pos), look: new THREE.Vector3(...s.cam.look) } : null;
      return true;
    },
    releaseCam() { shotCam = null; },
    state() {
      const t = car.body.translation();
      return { x: t.x, y: t.y, z: t.z, kmh: car.speed * 3.6, tod, fps: Math.round(fps) };
    },
  };
  (window as any).__game = api;

  // [gameplay] traffic, Harbour Authority pursuit, missions, car swap (src/sim/gameplay.ts)
  const gameplay = new Gameplay({
    RAPIER, world, scene, input, car, mesh: sedan, camera, // [gameplay] camera: the on-foot rig
    onSwap: (v, m) => { car = v; sedan = m; },
    setTod: (t) => api.setTime(t),
    kick: (a) => { chase.kick = Math.max(chase.kick, a); },
  });

  // --- loop ---
  let last = performance.now(), acc = 0, elapsed = 0, fps = 60;
  let perfAcc = 0, perfFrames = 0;
  let drsSlow = 0, drsFast = 0, drsUps = 0; // LEAD: dynamic-resolution hysteresis
  const shadowFocus = new THREE.Vector3(), shadowDir = new THREE.Vector3();
  const carPos = new THREE.Vector3(), carQuat = new THREE.Quaternion();
  const tmp = new THREE.Vector3();
  let emitAcc = 0;
  // [gameplay] Authority patrols and other cars on the Floor draw their own (lighter) plume lines
  gameplay.emitPlume = (x, y, z, vx, vy, vz) => plume.emit(x, y, z, vx, vy, vz, elapsed);
  { // [gameplay] add a vehicles/props probe to the lead's static one; the on-foot rig shares the result
    const staticProbe = chase.occlude;
    chase.occlude = (o, d, max) => {
      const a = staticProbe ? staticProbe(o, d, max) : null, b = gameplay.occludeVehicles(o, d, max);
      return a == null ? b : b == null ? a : Math.min(a, b);
    };
    gameplay.onfoot.cam.occlude = chase.occlude;
  }

  function frame(now: number) {
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    fps = fps * 0.95 + (1 / Math.max(dt, 1e-3)) * 0.05;
    elapsed += dt;
    acc += dt;
    input.sample();
    if (input.hit('KeyR')) car.reset();
    if (input.hit('KeyT')) { tod = tod >= 1.15 ? 0.3 : Math.min(1.15, tod + 0.1); todState = applyTod(); }
    if (input.hit('KeyK')) squall.toggle(); // LEAD: salt squall toggle
    if (input.hit('KeyL')) { tod = tod >= 1.0 ? 0.55 : 1.15; todState = applyTod(); } // LEAD: night mode toggle
    // UI: hold the simulation while the menu, pause card or chart is up
    if (state.paused || state.mode === 'menu') acc = 0;
    while (acc >= 1 / 60) {
      car.step(1 / 60, gameplay.carInput(input)); // [gameplay] no driver input while she's on foot
      gameplay.fixedStep(1 / 60); // [gameplay]
      world.step();
      gameplay.postPhysics(1 / 60); // [gameplay]
      acc -= 1 / 60;
    }
    if (!frozen) {
      // hold at Long Gold (0.60) and at Blue Salt (0.95); anything a mission sets keeps drifting gently
      const hold = (tod >= 0.6 && tod < 0.64) || (tod >= 0.95 && tod < 1.0) || tod >= 1.15;
      if (!hold) { tod += dt * todRate; todState = applyTod(); }
    }

    // sync car visual
    const t = car.body.translation(), r = car.body.rotation();
    carPos.set(t.x, t.y, t.z);
    carQuat.set(r.x, r.y, r.z, r.w);
    sedan.group.position.copy(carPos);
    sedan.group.quaternion.copy(carQuat);
    for (let i = 0; i < 4; i++) {
      const w = sedan.wheels[i];
      const susp = car.ctrl.wheelSuspensionLength(i) ?? car.rest;
      w.position.y = car.wheelPos[i].y - susp;
      w.rotation.y = i < 2 ? car.steer : 0;
      w.children[0].rotation.z = -car.wheelSpin[i];
    }

    if (!(state.paused || state.mode === 'menu')) gameplay.update(dt, elapsed); // [gameplay]

    // plume: emit from rear wheels when on the seabed (z > 30) or sliding anywhere
    const onFloor = t.z > 40 && t.y < -2.5; // [gameplay] not on the pier deck
    const sp = Math.abs(car.speed);
    emitAcc += dt * (onFloor ? Math.min(sp, 30) * 1.5 : car.slip * sp * 1.0);
    const carRight = new THREE.Vector3(0, 0, 1).applyQuaternion(carQuat);
    while (emitAcc > 1) {
      emitAcc -= 1;
      for (const wi of [2, 3]) {
        if (!car.ctrl.wheelIsInContact(wi)) continue;
        tmp.copy(car.wheelPos[wi]).setY(0.05).applyQuaternion(carQuat).add(carPos);
        const lv = car.body.linvel();
        // LEAD: spray outward from each rear wheel so the plume billows beside the car, in frame
        const side = (wi === 2 ? 1 : -1) * (2.5 + Math.random() * 4.5);
        const rx = carRight.x * side, rz = carRight.z * side;
        plume.emit(tmp.x + (Math.random() - 0.5), tmp.y, tmp.z + (Math.random() - 0.5), -lv.x * 0.12 + rx + (Math.random() - 0.5) * 2, 1.6 + Math.random() * 2.2, -lv.z * 0.12 + rz + (Math.random() - 0.5) * 2, elapsed);
      }
    }
    plume.update(dt, elapsed);
    // LEAD: salt squall: ease strength, re-key the light while it changes, feed the haze and the gust audio
    if (squall.update(dt, elapsed, camera, !(state.paused || state.mode === 'menu') && !frozen)) todState = applyTod();
    ctx.atmosphere.setSquall(squall.eased, squall.advect, elapsed);
    poolUniforms.uSquall.value = globalUniforms.uSquall.value = squall.eased;
    audio.setSquall(squall.eased * squall.gustiness);
    audio.update(dt, car.speed * 3.6, input.throttle, Math.max(car.slip, input.handbrake && sp > 4 ? 0.8 : 0), onFloor, !(state.paused || state.mode === 'menu')); // LEAD
    { const pz = state.player.z, px = Math.abs(state.player.x); ambP.tod = tod; ambP.night = todState.night; ambP.dusk = todState.dusk; ambP.onFloor = onFloor; ambP.cityness = THREE.MathUtils.clamp(1 - (pz + 40) / 260, 0, 1) * THREE.MathUtils.clamp(1 - (px - 500) / 400, 0, 1); audio.setAmbient(ambP); } // LEAD: ambient bed (gulls, rigging, foghorn, city hum)

    // camera
    const heading = new THREE.Euler().setFromQuaternion(carQuat, 'YXZ').y;
    const camOv = gameplay.camOverride; // [gameplay] authored cut (pier jump side shot)
    if (shotCam) { camera.position.copy(shotCam.pos); camera.lookAt(shotCam.look); }
    else if (camOv) { camera.position.copy(camOv.pos); camera.lookAt(camOv.look); }
    else if (gameplay.footCamera(dt, elapsed)) { /* [gameplay] on-foot rig */ }
    else chase.update(dt, carPos, heading, car.speed);

    // sun + shadow follow the camera focus
    // LEAD: shadow box centred ~110 m ahead of the camera so near props always cast
    const focus = shadowFocus.copy(camera.position).addScaledVector(camera.getWorldDirection(shadowDir).setY(0).normalize(), 85);
    if (!shotCam) focus.lerp(carPos, 0.35);
    sun.target.position.copy(focus);
    sun.position.copy(focus).addScaledVector(todState.sunDir, 700);
    sun.shadow.camera.updateProjectionMatrix();

    sky.mesh.position.copy(camera.position);
    globalUniforms.uTime.value = elapsed;
    sky.uniforms.uTime.value = elapsed;
    ctx.grade.time = elapsed;

    // UI: mirror car telemetry into the shared state (sim may also write these), then draw the HUD
    state.tod = tod;
    if (!gameplay.onfoot.active) { // [gameplay] on foot, gameplay writes the walker's position/heading
      state.kmh = Math.abs(car.speed * 3.6); state.heading = heading;
      state.player.x = t.x; state.player.y = t.y; state.player.z = t.z;
    }
    ui.update();
    // --- perf counters (world artist): one frame's totals across every composer pass ---
    ctx.renderer.info.autoReset = false; ctx.renderer.info.reset();
    ctx.composer.render(dt);
    perfSnap = { calls: ctx.renderer.info.render.calls, triangles: ctx.renderer.info.render.triangles, geometries: ctx.renderer.info.memory.geometries, textures: ctx.renderer.info.memory.textures, pr: ctx.renderer.getPixelRatio() };
    // --- end perf counters ---
    // LEAD: dynamic resolution: trade pixels for frame rate before anything else degrades
    perfAcc += dt; perfFrames++;
    if (perfAcc > 2) {
      const ms = (perfAcc / perfFrames) * 1000;
      const pr = ctx.renderer.getPixelRatio();
      const maxPr = quality.maxPr, minPr = quality.minPr; // LEAD: bounds come from the quality preset
      let next = pr;
      // LEAD: every resize rebuilds the post targets (AO/SMAA history) and reads as a flicker, so this is
      // lazy: step down after two slow windows, step up only after five fast ones, and stop raising after 3 ups
      drsSlow = ms > 24 ? drsSlow + 1 : 0;
      drsFast = ms < 12 ? drsFast + 1 : 0;
      if (drsSlow >= 2 && pr > minPr) { next = Math.max(minPr, pr - 0.15); drsSlow = 0; }
      else if (drsFast >= 5 && pr < maxPr && drsUps < 3) { next = Math.min(maxPr, pr + 0.1); drsFast = 0; drsUps++; }
      if (next !== pr && !params.has('shot') && !(state.paused || state.mode === 'menu')) { ctx.renderer.setPixelRatio(next); ctx.setSize(); }
      if (!params.has('shot')) quality.watch(ms, pr); // LEAD: auto preset steps down if the floor pixel ratio is still slow
      perfAcc = 0; perfFrames = 0;
    }
    input.endFrame();
    requestAnimationFrame(frame);
  }

  // warm up shaders before first frame
  mark('pre-compile');
  await loading.step(4); // UI:
  // LEAD: precompile every material object by object (progress -> bus 'load:progress'), with the squall's
  // particles made visible so their programs are built too; then draw the post chain once ('warm')
  {
    squall.grains.visible = squall.sheets.visible = true;
    const kids = scene.children.slice();
    for (let i = 0; i < kids.length; i++) {
      await ctx.renderer.compileAsync(kids[i], camera, scene);
      bus.emit({ type: 'load:progress', stage: 'compile', p: (i + 1) / kids.length });
    }
    mark('compiled');
    // LEAD: quality preset: ?q=low|medium|high, else a short benchmark (renders the post chain, which also warms it)
    const pick = quality.pick(params.get('q') ?? (params.has('shot') ? 'high' : null)); // screenshots are always High unless ?q=
    if (params.has('timing')) console.info(`[boot] quality ${pick.level}${pick.ms != null ? ` (bench ${pick.ms.toFixed(1)} ms)` : ''}`);
    squall.grains.visible = squall.sheets.visible = squall.eased > 0.002;
    bus.emit({ type: 'load:progress', stage: 'warm', p: 1 }); mark('warm');
  }
  if (params.has('shot')) api.shot(params.get('shot')!);
  requestAnimationFrame((n) => { last = n; frame(n); });
  loading.done(); // UI: stamp the sheet and lift it
  setTimeout(() => { api.ready = true; document.body.classList.add('ready'); }, 600);
}

boot().catch((e) => {
  console.error(e);
  document.body.insertAdjacentHTML('beforeend', `<pre style="position:fixed;inset:0;color:#c8321e;padding:2em">${String(e?.stack ?? e)}</pre>`);
});

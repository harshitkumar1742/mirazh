import * as THREE from 'three';
import {
  EffectComposer, RenderPass, EffectPass, BloomEffect, ToneMappingEffect, ToneMappingMode, SMAAEffect,
} from 'postprocessing';
import { N8AOPostPass } from 'n8ao';
import { PrintGrade, Halation } from './grade';
import { Atmosphere } from './atmosphere';

export interface RenderCtx {
  renderer: THREE.WebGLRenderer;
  composer: EffectComposer;
  grade: PrintGrade;
  ao: any;
  bloom: BloomEffect;
  atmosphere: Atmosphere;
  halation: Halation;
  halationPass: EffectPass;
  setSize: () => void;
}

export function createRenderer(canvas: HTMLCanvasElement, scene: THREE.Scene, camera: THREE.PerspectiveCamera): RenderCtx {
  const renderer = new THREE.WebGLRenderer({
    canvas, antialias: false, stencil: false, depth: true, powerPreference: 'high-performance',
    preserveDrawingBuffer: new URLSearchParams(location.search).has('shot'),
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.NoToneMapping; // AgX is done in the composer
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const off = new Set((new URLSearchParams(location.search).get('nopost') ?? '').split(','));
  const composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType });
  composer.addPass(new RenderPass(scene, camera));

  const ao = new N8AOPostPass(scene, camera, window.innerWidth, window.innerHeight);
  ao.configuration.aoRadius = 3.2;
  ao.configuration.distanceFalloff = 1.2;
  ao.configuration.intensity = 2.6;
  ao.configuration.color = new THREE.Color(0x2f4a52); // shadows go teal, never black
  ao.configuration.halfRes = true;
  ao.configuration.depthAwareUpsampling = true;
  ao.configuration.gammaCorrection = false;
  ao.configuration.transparencyAware = false; // avoids two extra full-scene renders + traversals per frame
  if (!off.has('ao')) composer.addPass(ao);

  const atmosphere = new Atmosphere(camera);
  if (!off.has('atm')) composer.addPass(new EffectPass(camera, atmosphere));

  const halation = new Halation();
  const halationPass = new EffectPass(camera, halation);
  if (!off.has('hal')) composer.addPass(halationPass);

  const bloom = new BloomEffect({ luminanceThreshold: 1.35, luminanceSmoothing: 0.2, intensity: 0.55, mipmapBlur: true, radius: 0.7 });
  const tone = new ToneMappingEffect({ mode: (new URLSearchParams(location.search).get('tm') === 'agx' ? ToneMappingMode.AGX : ToneMappingMode.NEUTRAL) });
  const grade = new PrintGrade();
  const smaa = new SMAAEffect();
  composer.addPass(new EffectPass(camera, bloom, tone));
  composer.addPass(off.has('grade') ? new EffectPass(camera, smaa) : new EffectPass(camera, grade, smaa));

  const setSize = () => {
    const w = window.innerWidth, h = window.innerHeight;
    renderer.setSize(w, h, false);
    composer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  setSize();
  window.addEventListener('resize', setSize);
  return { renderer, composer, grade, ao, bloom, atmosphere, halation, halationPass, setSize };
}

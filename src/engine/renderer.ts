import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import {
  anticipateCurve,
  blinkAtTime,
  captionPopScale,
  clamp,
  easeInOutCubic,
  easeOutCubic,
  invLerp,
  lerp,
  noise1,
  smoothstep,
} from '../story/math';
import { findActiveWord, speechEnvelopeAt, type WordTiming } from '../story/narrationData';
import { findSceneAt, type ExpressionType, type SceneDefinition } from '../story/scenes';
import { applyCharacterPose, createCharacter, type CharacterRig } from './character';
import { buildStreetSet, type StreetSet } from './streetSet';
import { createTextureLibrary, type TextureLibrary } from './textures';

/** Pre-allocated math helpers so render(t) never churns GC */
const _camPos = new THREE.Vector3();
const _camTarget = new THREE.Vector3();
const _skyColor = new THREE.Color();
const _fogColor = new THREE.Color();

const NIGHT_SKY = new THREE.Color('#131428');
const WARNING_SKY = new THREE.Color('#1d1324');
const DANGER_SKY = new THREE.Color('#2a0d16');
const DARK_SKY = new THREE.Color('#060711');
const MORNING_SKY = new THREE.Color('#8ea5c4');

const WARM_LAMP = 0xffbd63;
const GOLD_WARN = 0xffd046;
const RED_DANGER = 0xff3b3b;

function detectSoftwareGl(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

/** Draw the exact bold yellow black-outlined pop-in caption onto any 2D canvas */
export function drawCaptionOnCanvas(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  word: WordTiming | null,
  t: number,
): void {
  if (!word) return;
  const elapsed = t - word.start;
  const scale = captionPopScale(elapsed / 0.14);
  if (scale <= 0.02) return;

  const text = word.word.toUpperCase();
  const fontSize = Math.round(w * 0.092);
  ctx.save();
  ctx.translate(w / 2, h * 0.72);
  ctx.scale(scale, scale);
  ctx.font = `900 ${fontSize}px "Inter", system-ui, -apple-system, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;

  // Thick black outer drop shadow & crisp stroke
  ctx.shadowColor = 'rgba(0,0,0,0.68)';
  ctx.shadowBlur = Math.round(w * 0.022);
  ctx.shadowOffsetY = Math.round(w * 0.008);
  ctx.strokeStyle = '#09090d';
  ctx.lineWidth = Math.max(8, Math.round(fontSize * 0.22));
  ctx.strokeText(text, 0, 0);

  ctx.shadowColor = 'transparent';
  ctx.fillStyle = '#ffe033';
  ctx.fillText(text, 0, 0);
  ctx.restore();
}

export class StoryRenderer {
  public readonly isSoftwareGl: boolean;
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private tex: TextureLibrary;
  private street: StreetSet;
  private hemiLight: THREE.HemisphereLight;
  private moonKey: THREE.DirectionalLight;
  private rimLight: THREE.DirectionalLight;
  private narrator: CharacterRig;
  private friend: CharacterRig;
  private townA: CharacterRig;
  private townB: CharacterRig;
  private shadowA: CharacterRig;
  private shadowB: CharacterRig;
  private width: number;
  private height: number;
  private lastStepIndex = -1;
  private lastBlinkKey = '';

  constructor(container: HTMLElement, width: number, height: number) {
    this.width = width;
    this.height = height;
    this.isSoftwareGl = detectSoftwareGl();

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.display = 'block';
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = NIGHT_SKY.clone();
    this.scene.fog = new THREE.FogExp2(NIGHT_SKY.getHex(), 0.031);

    // Procedural studio reflections so metal lanterns/brass knobs stay rich
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    this.camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 140);
    this.camera.position.set(0.9, 6.2, 11.5);
    this.camera.lookAt(0, 2.2, -16);

    // Balanced warm/cool night lighting rig (<= 3 shadow casters)
    this.hemiLight = new THREE.HemisphereLight('#7889c8', '#2c2233', 0.95);
    this.scene.add(this.hemiLight);

    this.moonKey = new THREE.DirectionalLight('#b7c9ff', 1.45);
    this.moonKey.position.set(-10, 18, 8);
    this.moonKey.castShadow = !this.isSoftwareGl;
    this.moonKey.shadow.mapSize.set(1024, 1024);
    this.moonKey.shadow.camera.near = 2;
    this.moonKey.shadow.camera.far = 65;
    this.moonKey.shadow.camera.left = -16;
    this.moonKey.shadow.camera.right = 16;
    this.moonKey.shadow.camera.top = 18;
    this.moonKey.shadow.camera.bottom = -28;
    this.moonKey.shadow.bias = -0.0005;
    this.moonKey.shadow.normalBias = 0.025;
    this.scene.add(this.moonKey);

    this.rimLight = new THREE.DirectionalLight('#ff9a68', 0.72);
    this.rimLight.position.set(8, 7, -18);
    this.scene.add(this.rimLight);

    // Procedural textures & street set
    const maxAniso = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    this.tex = createTextureLibrary(maxAniso);
    this.street = buildStreetSet(this.tex, this.isSoftwareGl);
    this.scene.add(this.street.group);

    // Cast
    this.narrator = createCharacter('narrator', this.tex.shadowDiscMap);
    this.friend = createCharacter('friend', this.tex.shadowDiscMap);
    this.townA = createCharacter('townsfolk_a', this.tex.shadowDiscMap);
    this.townB = createCharacter('townsfolk_b', this.tex.shadowDiscMap);
    this.shadowA = createCharacter('shadow_a', this.tex.shadowDiscMap);
    this.shadowB = createCharacter('shadow_b', this.tex.shadowDiscMap);
    this.shadowA.root.visible = false;
    this.shadowB.root.visible = false;
    this.scene.add(this.narrator.root);
    this.scene.add(this.friend.root);
    this.scene.add(this.townA.root);
    this.scene.add(this.townB.root);
    this.scene.add(this.shadowA.root);
    this.scene.add(this.shadowB.root);

    // GPU post-processing bloom (skipped on software WebGL for speed)
    if (!this.isSoftwareGl) {
      this.composer = new EffectComposer(this.renderer);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.bloomPass = new UnrealBloomPass(
        new THREE.Vector2(width, height),
        0.48, // crisp warm lantern halo
        0.55,
        0.72,
      );
      this.composer.addPass(this.bloomPass);
    }

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }
  }

  public setSize(width: number, height: number): void {
    this.width = width;
    this.height = height;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
    if (this.composer) {
      this.composer.setSize(width, height);
    }
    if (this.bloomPass) {
      this.bloomPass.resolution.set(width, height);
    }
  }

  /**
   * Pure deterministic render(t).
   * Returns optional SFX triggers when playback crosses a foot plant or lamp blink.
   */
  public render(
    t: number,
    scenes: SceneDefinition[],
    words: WordTiming[],
    opts?: {
      triggerSfx?: {
        onStep?: () => void;
        onBlink?: (danger: boolean) => void;
        onMood?: (danger: number, morning: number) => void;
      };
    },
  ): void {
    const activeScene = findSceneAt(scenes, t);
    const sceneP = invLerp(activeScene.start, activeScene.end, t);
    const easedP = easeInOutCubic(sceneP);
    const isInteriorShot = activeScene.id >= 15 && activeScene.id <= 17;
    this.street.setInteriorMode(isInteriorShot);

    // --- Walk trajectory (exact ground-matched distance so feet NEVER slide!) ---
    // Shots 1-4 (0.00-11.54s): Approved straight walk along -Z at 1.38 m/s (stride = 0.69m).
    const walkSpeed = 1.38;
    const stepLen = 0.69;
    const stepFreq = walkSpeed / stepLen; // 2.0 steps/sec
    const startZ = 1.6;
    const pauseFactor = smoothstep(9.55, 9.72, t) * (1 - smoothstep(9.95, 10.35, t));

    let narratorX = 0.08 + Math.sin(t * 0.4) * 0.05;
    let narratorY = 0;
    let narratorZ = startZ;
    let narratorFacingY = Math.PI;
    let currentWalkSpeed = walkSpeed;
    let walkPhase = 0;
    let leanForward = 0.055;
    let narratorVisible = true;
    let effectiveWalkT = t;

    // Sprint footstep trail helper for Shot 6
    let sprintP = 0;
    const sprintStartX = 0.08;
    const sprintStartZ = -14.85;
    const doorEntryX = 6.25;
    const doorEntryZ = -18.9;
    const doorAngle = Math.atan2(doorEntryX - sprintStartX, doorEntryZ - sprintStartZ);

    // Shared Shot 8-14 friends parameters
    const fWalkSpeed = 1.32;
    const fStepLen = 0.66;
    const fStartZ = -1.0;
    const fStopZ = -12.6;
    let friendX = 0.44;
    let friendY = 0;
    let friendZ = -0.82;
    let friendFacingY = Math.PI;
    let friendWalkSpeed = 0;
    let friendWalkPhase = 0;
    let friendLean = 0.04;
    let friendVisible = false;
    let fWalkDist = 0;
    let s14SprintDistN = 0;
    const s14StartNX = -0.58;
    const s14StartNZ = -12.6;
    const s14StartFX = 0.58;
    const s14StartFZ = -12.9;
    const s14DoorAngleN = Math.atan2(doorEntryX - s14StartNX, doorEntryZ - s14StartNZ);
    const s14DoorAngleF = Math.atan2(doorEntryX - s14StartFX, doorEntryZ - s14StartFZ);

    if (t <= 11.54) {
      // Approved Step 2 walk (0.00 - 11.54s) — untouched!
      effectiveWalkT = t - pauseFactor * 0.14;
      narratorZ = startZ - effectiveWalkT * walkSpeed;
      currentWalkSpeed = walkSpeed * (1 - pauseFactor * 0.72);
      walkPhase = effectiveWalkT * stepFreq * Math.PI;
      leanForward = 0.055 * clamp(currentWalkSpeed, 0, 1);
    } else if (t < 14.38) {
      // Shot 5: slows smoothly to a tense halt near z=-14.85, refusing to turn around
      const decelP = invLerp(11.54, 12.6, t);
      const extraDist = 0.53 * (1 - Math.pow(1 - decelP, 2));
      const baseZ = startZ - 11.54 * walkSpeed;
      narratorZ = baseZ - extraDist;
      currentWalkSpeed = t < 12.55 ? lerp(walkSpeed * 0.7, 0, decelP) : 0;
      effectiveWalkT = 11.54 + extraDist / walkSpeed;
      walkPhase = effectiveWalkT * stepFreq * Math.PI;
      leanForward = 0.03 * (1 - decelP);
    } else if (t < 20.4) {
      // Shot 6: blackout shock -> sharp turn -> sprint straight through hero doorway before count of 5!
      const sprintStartT = 15.28;
      const sprintEndT = 19.45;
      const turnP = smoothstep(14.95, 15.5, t);
      narratorFacingY = lerp(Math.PI, doorAngle, turnP);

      if (t < sprintStartT) {
        narratorX = 0.08;
        narratorZ = sprintStartZ;
        currentWalkSpeed = 0;
        walkPhase = (11.54 + 0.53 / walkSpeed) * stepFreq * Math.PI;
        leanForward = 0.0;
      } else {
        sprintP = invLerp(sprintStartT, sprintEndT, t);
        const moveP = easeInOutCubic(sprintP);
        narratorX = lerp(sprintStartX, doorEntryX, moveP);
        narratorZ = lerp(sprintStartZ, doorEntryZ, moveP);
        // Step smoothly onto stone doorstep (x >= 4.9 -> y climbs to 0.22)
        narratorY = smoothstep(4.7, 5.25, narratorX) * 0.22;
        const speedBell = Math.sin(clamp(sprintP, 0, 1) * Math.PI);
        currentWalkSpeed = lerp(1.5, 2.75, speedBell);
        const sprintDist = Math.hypot(narratorX - sprintStartX, narratorZ - sprintStartZ);
        walkPhase = (sprintDist / 0.78) * Math.PI;
        leanForward = 0.22 * clamp(currentWalkSpeed / 2.2, 0, 1);
      }
      // Inside house safely behind closing door!
      narratorVisible = t < 19.1;
    } else if (activeScene.id === 7) {
      // Shot 7: narrator is safely inside while town watches
      narratorVisible = false;
      narratorX = doorEntryX;
      narratorZ = doorEntryZ;
      currentWalkSpeed = 0;
    } else if (activeScene.id === 8 || activeScene.id === 9 || activeScene.id === 10) {
      // Shots 8-10: Two friends walk side by side along -Z, stopping cleanly at z=-12.6
      narratorVisible = true;
      friendVisible = true;
      narratorX = -0.58;
      friendX = 0.58;
      if (t < 32.1) {
        fWalkDist = (t - 26.03) * fWalkSpeed;
        currentWalkSpeed = fWalkSpeed;
        friendWalkSpeed = fWalkSpeed;
      } else {
        // Smooth continuous deceleration over Shots 10 -> 11 (exact integral from z=-9.02 to -12.6)
        const baseDist = (32.1 - 26.03) * fWalkSpeed; // 8.0124m -> z=-9.01
        const rem = Math.abs(fStopZ - (fStartZ - baseDist)); // 3.5876m
        const dP = clamp(invLerp(32.1, 34.68, t), 0, 1);
        fWalkDist = baseDist + rem * (1 - Math.pow(1 - dP, 2));
        const sp = dP < 0.99 ? lerp(fWalkSpeed, 0, dP) : 0;
        currentWalkSpeed = sp;
        friendWalkSpeed = sp;
      }
      narratorZ = fStartZ - fWalkDist;
      friendZ = narratorZ + (t < 32.1 ? 0.16 : lerp(0.16, 0, smoothstep(32.1, 34.5, t)));
      walkPhase = (fWalkDist / fStepLen) * Math.PI;
      friendWalkPhase = walkPhase + 0.85;
      leanForward = 0.05 * clamp(currentWalkSpeed, 0, 1);
      friendLean = 0.045 * clamp(friendWalkSpeed, 0, 1);
      effectiveWalkT = fWalkDist / fWalkSpeed;
    } else if (activeScene.id === 11 || activeScene.id === 12 || activeScene.id === 13) {
      // Shots 11-13: Both stopped cleanly with breathing room for Shot 12 arm grab
      narratorVisible = true;
      friendVisible = true;
      narratorX = -0.58;
      narratorZ = fStopZ;
      friendX = 0.58;
      friendZ = fStopZ;
      currentWalkSpeed = 0;
      friendWalkSpeed = 0;
      walkPhase = 0;
      friendWalkPhase = 0;
      leanForward = 0.02;
      friendLean = 0.02;
      if (activeScene.id === 12) {
        const grabAngle = smoothstep(37.65, 38.12, t) * (1 - smoothstep(40.15, 40.6, t));
        friendFacingY = Math.PI + grabAngle * 0.34;
        narratorFacingY = Math.PI - grabAngle * 0.1;
      }
    } else if (activeScene.id === 14) {
      // Shot 14: Both friends turn and sprint diagonally straight through hero doorway before 5!
      const nStart = 44.32;
      const nEnd = 47.45;
      const fStart = 44.48;
      const fEnd = 47.82;
      const nTurnP = smoothstep(44.05, 44.48, t);
      const fTurnP = smoothstep(44.18, 44.62, t);
      narratorFacingY = lerp(Math.PI, s14DoorAngleN, nTurnP);
      friendFacingY = lerp(Math.PI, s14DoorAngleF, fTurnP);

      if (t < nStart) {
        narratorX = s14StartNX;
        narratorZ = s14StartNZ;
        currentWalkSpeed = 0;
        leanForward = 0;
      } else {
        const pN = invLerp(nStart, nEnd, t);
        const mN = easeInOutCubic(pN);
        narratorX = lerp(s14StartNX, doorEntryX, mN);
        narratorZ = lerp(s14StartNZ, doorEntryZ, mN);
        narratorY = smoothstep(4.7, 5.25, narratorX) * 0.22;
        s14SprintDistN = Math.hypot(narratorX - s14StartNX, narratorZ - s14StartNZ);
        const bell = Math.sin(clamp(pN, 0, 1) * Math.PI);
        currentWalkSpeed = lerp(1.6, 2.85, bell);
        walkPhase = (s14SprintDistN / 0.78) * Math.PI;
        leanForward = 0.22 * clamp(currentWalkSpeed / 2.2, 0, 1);
      }

      if (t < fStart) {
        friendX = s14StartFX;
        friendZ = s14StartFZ;
        friendWalkSpeed = 0;
        friendLean = 0;
      } else {
        const pF = invLerp(fStart, fEnd, t);
        const mF = easeInOutCubic(pF);
        friendX = lerp(s14StartFX, doorEntryX, mF);
        friendZ = lerp(s14StartFZ, doorEntryZ, mF);
        friendY = smoothstep(4.7, 5.25, friendX) * 0.22;
        const sprintDistF = Math.hypot(friendX - s14StartFX, friendZ - s14StartFZ);
        const bell = Math.sin(clamp(pF, 0, 1) * Math.PI);
        friendWalkSpeed = lerp(1.55, 2.75, bell);
        friendWalkPhase = (sprintDistF / 0.78) * Math.PI;
        friendLean = 0.21 * clamp(friendWalkSpeed / 2.2, 0, 1);
      }

      narratorVisible = t < nEnd;
      friendVisible = t < fEnd;
    } else if (isInteriorShot) {
      // Shots 15-17: Safely inside furnished foyer facing the real window (-X)
      narratorVisible = true;
      friendVisible = true;
      const leanIn = activeScene.id === 17 ? smoothstep(53.7, 55.6, t) : 0;
      narratorX = lerp(6.72, 6.26, leanIn);
      narratorY = 0.08;
      narratorZ = -17.35;
      narratorFacingY = -Math.PI / 2;
      friendX = lerp(6.68, 6.24, leanIn);
      friendY = 0.08;
      friendZ = -18.25;
      friendFacingY = -Math.PI / 2;
      currentWalkSpeed = 0;
      friendWalkSpeed = 0;
      leanForward = lerp(0.05, 0.22, leanIn);
      friendLean = lerp(0.04, 0.2, leanIn);
    } else {
      // Shots 18-21: Exterior shadows or sunlit morning town — friends remain inside
      narratorVisible = false;
      friendVisible = false;
      currentWalkSpeed = 0;
      friendWalkSpeed = 0;
    }

    // Footstep sound trigger when crossing each integer step boundary (or phantom Shot 11 footsteps)
    const phantomStepIdx = activeScene.id === 11 && t >= 34.8 ? Math.floor((t - 34.8) / 0.48) : -1;
    const stepIndex =
      activeScene.id === 6 && t >= 15.28 && t < 19.45
        ? Math.floor(Math.hypot(narratorX - sprintStartX, narratorZ - sprintStartZ) / 0.78)
        : activeScene.id === 14 && t >= 44.32
          ? Math.floor(s14SprintDistN / 0.78)
          : activeScene.id === 11
            ? 1000 + phantomStepIdx
            : Math.floor(effectiveWalkT * stepFreq);
    const shouldPlayStep =
      (activeScene.id === 11 && phantomStepIdx >= 0) ||
      (currentWalkSpeed > 0.25 && narratorVisible);
    if (opts?.triggerSfx?.onStep && stepIndex !== this.lastStepIndex && shouldPlayStep) {
      this.lastStepIndex = stepIndex;
      opts.triggerSfx.onStep();
    }

    // --- Hero hinged front door + warm interior spill light (Shots 6 & 14!) ---
    let doorOpen = 0;
    if (activeScene.id === 6) {
      const openIn = smoothstep(17.25, 17.9, t);
      const closeOut = 1 - smoothstep(19.15, 19.85, t);
      doorOpen = openIn * closeOut;
    } else if (activeScene.id === 14) {
      const openIn = smoothstep(45.55, 46.2, t);
      const closeOut = 1 - smoothstep(47.88, 48.45, t);
      doorOpen = openIn * closeOut;
    }
    this.street.heroDoorPivot.rotation.y = doorOpen * 1.38;
    const isBlackout =
      (activeScene.id === 6 && t >= 14.82) ||
      (activeScene.id === 13 && t >= 41.3) ||
      activeScene.id === 14 ||
      activeScene.id === 15 ||
      (activeScene.id === 16 && t < 51.58);
    this.street.heroDoorGlowMat.color.setHex(doorOpen > 0.05 ? 0xffe4a8 : 0xffcc77);
    this.street.heroDoorSpillMat.opacity = isBlackout
      ? 0.26 + doorOpen * 0.52
      : 0.18 + doorOpen * 0.45;
    if (this.street.heroPorchLight) {
      this.street.heroPorchLight.intensity = isBlackout ? 6.5 + doorOpen * 8.5 : 4.2 + doorOpen * 5.0;
    }

    // --- Palette & danger mood blending ---
    let dangerAmt = 0;
    let morningAmt = 0;
    let darkAmt = 0;
    const morningCycle = (t * 1.15) % 1.8;
    const morningBlinkPeak =
      (activeScene.id === 20 || activeScene.id === 21) && morningCycle >= 0.5 && morningCycle < 1.25
        ? Math.sin(clamp((morningCycle - 0.5) / 0.75, 0, 1) * Math.PI)
        : 0;
    if (activeScene.palette === 'danger') dangerAmt = 0.92;
    else if (activeScene.palette === 'warning') {
      const s2Pulse = Math.exp(-Math.pow((t - 5.15) / 0.85, 2));
      const s4Pulse = Math.exp(-Math.pow((t - 9.72) / 0.55, 2));
      const s5Pulse1 = Math.exp(-Math.pow((t - 12.02) / 0.36, 2));
      const s5Pulse2 = Math.exp(-Math.pow((t - 12.46) / 0.42, 2));
      const s9Pulse = Math.exp(-Math.pow((t - 30.35) / 0.48, 2));
      const s17Pulse = smoothstep(54.2, 56.4, t) * 0.48;
      dangerAmt = clamp(
        Math.max(s2Pulse * 0.72, s4Pulse * 0.85, s5Pulse1 * 0.8, s5Pulse2 * 0.92, s9Pulse * 0.78, s17Pulse),
        0,
        1,
      );
    } else if (activeScene.palette === 'dark') {
      if (activeScene.id === 6) darkAmt = smoothstep(14.72, 14.92, t) * 0.92;
      else if (activeScene.id === 13) darkAmt = smoothstep(41.05, 43.1, t) * 0.94;
      else darkAmt = 0.92;
    } else if (activeScene.palette === 'morning') {
      morningAmt = 0.95;
      dangerAmt = morningBlinkPeak * (activeScene.id === 21 ? 0.36 : 0.2);
    } else if (activeScene.id === 16 && t < 51.58) {
      darkAmt = 0.85;
    }

    _skyColor.copy(NIGHT_SKY);
    if (darkAmt > 0) _skyColor.lerp(DARK_SKY, darkAmt);
    if (dangerAmt > 0 && morningAmt < 0.5) _skyColor.lerp(DANGER_SKY, dangerAmt);
    if (morningAmt > 0) {
      _skyColor.lerp(MORNING_SKY, morningAmt);
      if (dangerAmt > 0) _skyColor.lerp(DANGER_SKY, dangerAmt * 0.58);
    } else if (activeScene.palette === 'warning') {
      _skyColor.lerp(WARNING_SKY, 0.35);
    }

    (this.scene.background as THREE.Color).copy(_skyColor);
    _fogColor.copy(_skyColor);
    (this.scene.fog as THREE.FogExp2).color.copy(_fogColor);
    (this.scene.fog as THREE.FogExp2).density =
      morningAmt > 0.5
        ? 0.017
        : activeScene.id === 18 || activeScene.id === 19
          ? 0.025
          : darkAmt > 0.5
            ? 0.044
            : 0.031;

    // Light rig adapts smoothly (warm amber streetlight pours back into foyer in Shot 16+!)
    const foyerLit = isInteriorShot && (activeScene.id >= 17 || t >= 51.58);
    const interiorBoost = isInteriorShot ? (foyerLit ? 0.78 : 0.58) : 0;
    const isShadowShot = activeScene.id === 18 || activeScene.id === 19;
    this.hemiLight.intensity = lerp(0.95, 1.85, morningAmt) * lerp(1, 0.38, darkAmt) + interiorBoost;
    this.moonKey.intensity = lerp(1.45, 2.2, morningAmt) * lerp(1, 0.32, darkAmt) + interiorBoost * 0.72;
    this.moonKey.color.setHex(
      foyerLit
        ? 0xffcf88
        : dangerAmt > 0.45 && morningAmt < 0.5
          ? 0xff7784
          : morningAmt > 0.5
            ? 0xfff3de
            : 0xb7c9ff,
    );
    this.rimLight.color.setHex(
      foyerLit ? 0xffae60 : isShadowShot ? 0xff2f45 : dangerAmt > 0.4 ? 0xff3b4d : 0xff9a68,
    );
    this.rimLight.intensity = isShadowShot
      ? 1.95
      : lerp(0.72, 1.35, dangerAmt) * lerp(1, 0.25, darkAmt) + (foyerLit ? 0.45 : 0);

    if (this.bloomPass) {
      this.bloomPass.strength = 0.44 + dangerAmt * 0.3 + doorOpen * 0.16 + (isShadowShot ? 0.14 : 0);
    }

    opts?.triggerSfx?.onMood?.(dangerAmt, morningAmt);

    // --- Streetlamp states (blinks, warnings, blackouts, morning crimson blinks) ---
    let blinkFired = false;
    this.street.lamps.forEach((lamp, idx) => {
      let intensity = 1.0;
      let colorHex = WARM_LAMP;
      let ringP = 0;
      let ringCol = GOLD_WARN;
      const hum = 0.96 + noise1(t * 9.0, idx + 3) * 0.04;

      if (activeScene.id === 2) {
        const pulse = Math.exp(-Math.pow((t - 5.15) / 0.72, 2));
        if (idx === 2) {
          intensity = hum * (1.0 + pulse * 0.55);
          if (pulse > 0.28) {
            colorHex = RED_DANGER;
            ringCol = RED_DANGER;
            ringP = clamp((t - 4.7) / 1.3, 0, 1);
          }
        } else {
          intensity = hum;
        }
      } else if (activeScene.id === 5) {
        // Double sharp crimson blink directly behind narrator (lamps idx 2 & 3)!
        const off1 = t >= 11.96 && t < 12.14;
        const off2 = t >= 12.38 && t < 12.56;
        if (idx === 2 || idx === 3) {
          if (off1 || off2) {
            intensity = 0.08;
            blinkFired = true;
          } else if (t >= 12.14 && t < 13.7) {
            intensity = 1.45 - smoothstep(12.56, 13.7, t) * 0.4;
            colorHex = RED_DANGER;
            ringCol = RED_DANGER;
            ringP = clamp((t - 12.48) / 1.15, 0, 1);
          } else {
            intensity = hum;
          }
        } else {
          intensity = hum * 0.85;
        }
      } else if (activeScene.id === 6) {
        // Lamps snap pitch dark at 14.82s!
        if (t < 14.82) {
          intensity = hum * (t > 14.65 ? 0.45 : 1.0);
        } else {
          intensity = 0.025;
          if (t < 14.98) blinkFired = true;
        }
      } else if (activeScene.id === 8) {
        // First warning lamp flicker near the end of Shot 8
        if (idx === 2 && t >= 29.45) {
          const dt = t - 29.45;
          if (dt < 0.2) {
            intensity = 0.08;
            blinkFired = true;
          } else {
            intensity = 1.3;
            colorHex = GOLD_WARN;
            ringCol = GOLD_WARN;
            ringP = clamp((dt - 0.16) / 0.9, 0, 1);
          }
        } else {
          intensity = hum;
        }
      } else if (activeScene.id === 9) {
        // Sharp single blink on lamp idx=2 as they keep walking
        if (idx === 2) {
          const dt = t - 30.22;
          if (dt >= 0 && dt < 0.22) {
            intensity = 0.08;
            blinkFired = true;
          } else if (dt >= 0.22) {
            intensity = 1.4 - easeOutCubic(clamp((dt - 0.22) / 1.3, 0, 1)) * 0.38;
            colorHex = dt < 0.95 ? GOLD_WARN : RED_DANGER;
            ringCol = RED_DANGER;
            ringP = clamp((dt - 0.18) / 1.25, 0, 1);
          }
        } else {
          intensity = hum;
        }
      } else if (activeScene.id === 10) {
        // Crimson double-blink on lamp idx=3 directly overhead!
        if (idx === 3) {
          const off1 = t >= 33.32 && t < 33.5;
          const off2 = t >= 33.72 && t < 33.9;
          if (off1 || off2) {
            intensity = 0.06;
            blinkFired = true;
          } else if (t >= 33.5) {
            intensity = 1.65;
            colorHex = RED_DANGER;
            ringCol = RED_DANGER;
            ringP = clamp((t - 33.85) / 0.85, 0, 1);
          } else {
            intensity = hum * 1.1;
            colorHex = GOLD_WARN;
          }
        } else {
          intensity = hum * 0.85;
        }
      } else if (activeScene.id === 13) {
        // Sequential blackout cascade down the entire avenue (nearest -> farthest)!
        const offAt = 41.05 + idx * 0.34;
        if (t >= offAt) {
          intensity = 0.02;
          if (t < offAt + 0.14) blinkFired = true;
        } else if (t >= offAt - 0.12) {
          intensity = 0.35;
        } else {
          intensity = hum * 0.9;
        }
      } else if (activeScene.id === 16) {
        // All streetlights abruptly snap back ON at 51.58s with warm amber surge!
        if (t < 51.58) {
          intensity = 0.03;
        } else {
          const flare = Math.exp(-Math.pow((t - 51.72) / 0.25, 2));
          intensity = 1.0 + flare * 0.75;
          colorHex = WARM_LAMP;
          if (t < 51.72) blinkFired = true;
        }
      } else if (activeScene.id === 17) {
        intensity = hum * 0.98;
        colorHex = idx === 3 && t > 54.6 ? RED_DANGER : t > 55.2 ? GOLD_WARN : WARM_LAMP;
        if (idx === 3 && t > 54.6) {
          ringCol = RED_DANGER;
          ringP = ((t - 54.6) * 0.7) % 1;
        }
      } else if (activeScene.id === 18 || activeScene.id === 19) {
        intensity = 1.12 + Math.sin(t * 5.2 + idx) * 0.16;
        colorHex = RED_DANGER;
        ringCol = RED_DANGER;
        ringP = (t * 0.58 + idx * 0.2) % 1;
      } else if (activeScene.id === 20 || activeScene.id === 21) {
        // Synchronized morning double-blink crimson wave across EVERY lamp in town!
        const off1 = morningCycle > 0.1 && morningCycle < 0.24;
        const off2 = morningCycle > 0.36 && morningCycle < 0.5;
        if (off1 || off2) {
          intensity = 0.06;
          if (idx === 0) blinkFired = true;
        } else {
          intensity = 2.05;
          colorHex = RED_DANGER;
          ringCol = RED_DANGER;
          ringP = morningCycle > 0.5 && morningCycle < 1.55 ? (morningCycle - 0.5) / 1.05 : 0;
        }
      } else if (activeScene.lampEvent === 'blink-once') {
        const blinkAt = activeScene.id === 4 ? 9.72 : activeScene.start + 0.55;
        if (idx === 2 || idx === 3) {
          const dt = t - blinkAt;
          if (dt >= 0 && dt < 0.22) {
            intensity = 0.08;
            blinkFired = true;
          } else if (dt >= 0.22 && dt < 1.35) {
            intensity = 1.35 - easeOutCubic((dt - 0.22) / 1.13) * 0.35;
            colorHex = dt < 0.85 ? GOLD_WARN : WARM_LAMP;
            ringP = clamp((dt - 0.18) / 1.15, 0, 1);
            ringCol = RED_DANGER;
          }
        }
      } else if (activeScene.lampEvent === 'blink-twice' || activeScene.lampEvent === 'morning-blink') {
        const cycle = (t * 1.15 + idx * 0.12) % 1.8;
        const off1 = cycle > 0.1 && cycle < 0.24;
        const off2 = cycle > 0.36 && cycle < 0.5;
        intensity = off1 || off2 ? 0.08 : 1.2;
        colorHex = RED_DANGER;
        ringCol = RED_DANGER;
        ringP = cycle > 0.5 && cycle < 1.55 ? (cycle - 0.5) / 1.05 : 0;
      } else if (activeScene.lampEvent === 'all-out') {
        intensity = 0.03;
      } else if (activeScene.lampEvent === 'danger-red') {
        intensity = 0.92 + Math.sin(t * 6 + idx) * 0.12;
        colorHex = RED_DANGER;
        ringCol = RED_DANGER;
        ringP = (t * 0.65 + idx * 0.22) % 1;
      } else {
        intensity = hum * (activeScene.id === 7 ? 0.86 : 1.0);
      }

      lamp.setState({ intensity, colorHex, ringProgress: ringP, ringColorHex: ringCol });
    });

    if (blinkFired && opts?.triggerSfx?.onBlink) {
      const bKey = `${activeScene.id}_${Math.floor(t * 3)}`;
      if (bKey !== this.lastBlinkKey) {
        this.lastBlinkKey = bKey;
        opts.triggerSfx.onBlink(dangerAmt > 0.35 || activeScene.id === 6);
      }
    }

    // --- Glowing ground marks left right as each foot plants (bloom -> fade!) ---
    const markCount = this.street.footMarks.length;
    if (activeScene.id === 6 && t >= 15.28 && t <= 20.3) {
      const totalSteps = Math.floor(Math.hypot(narratorX - sprintStartX, narratorZ - sprintStartZ) / 0.78);
      for (let i = 0; i < markCount; i++) {
        const m = this.street.footMarks[i];
        const sn = totalSteps - i;
        if (sn < 0) {
          m.mesh.visible = false;
          continue;
        }
        const frac = clamp((sn * 0.78) / Math.hypot(doorEntryX - sprintStartX, doorEntryZ - sprintStartZ), 0, 1);
        const stepApproxT = 15.28 + frac * (19.45 - 15.28);
        const age = t - stepApproxT;
        const life = 1.65;
        if (age < 0 || age > life) {
          m.mesh.visible = false;
          continue;
        }
        const mx = lerp(sprintStartX, doorEntryX, frac);
        const mz = lerp(sprintStartZ, doorEntryZ, frac);
        const perp = (sn % 2 === 0 ? -0.14 : 0.14);
        const pLife = age / life;
        m.mesh.visible = true;
        m.mesh.position.set(mx + perp * 0.6, smoothstep(4.7, 5.25, mx) * 0.22 + 0.025, mz + perp * 0.8);
        const sc = 0.75 + easeOutCubic(pLife) * 1.5;
        m.mesh.scale.set(sc, sc, 1);
        m.mat.color.setHex(0xffc966);
        m.mat.opacity = (1 - pLife) * (1 - pLife) * 0.78;
      }
    } else if (activeScene.id === 11) {
      // Phantom footsteps marching closer across EMPTY cobblestones behind the friends!
      for (let i = 0; i < markCount; i++) {
        const m = this.street.footMarks[i];
        const stepT = 34.8 + i * 0.48;
        const age = t - stepT;
        const life = 1.65;
        if (i > 6 || age < 0 || age > life) {
          m.mesh.visible = false;
          continue;
        }
        const pLife = age / life;
        const pz = -5.2 - i * 0.72;
        const side = i % 2 === 0 ? -0.18 : 0.18;
        m.mesh.visible = true;
        m.mesh.position.set(side, 0.025, pz);
        const sc = 0.78 + easeOutCubic(pLife) * 1.55;
        m.mesh.scale.set(sc, sc, 1);
        m.mat.color.setHex(RED_DANGER);
        m.mat.opacity = (1 - pLife) * (1 - pLife) * 0.86;
      }
    } else if (activeScene.id === 8 || activeScene.id === 9 || activeScene.id === 10) {
      // Paired glowing rings beneath both friends' footsteps
      const latestStep = Math.floor(fWalkDist / fStepLen);
      for (let i = 0; i < markCount; i++) {
        const m = this.street.footMarks[i];
        const isFriendMark = i % 2 === 1;
        const pairOffset = Math.floor(i / 2);
        const stepNum = latestStep - pairOffset;
        if (stepNum < 0) {
          m.mesh.visible = false;
          continue;
        }
        const stepT = 26.03 + (stepNum * fStepLen) / fWalkSpeed;
        const age = t - stepT;
        const life = 2.1;
        if (age < 0 || age > life) {
          m.mesh.visible = false;
          continue;
        }
        const zFoot = fStartZ - stepNum * fStepLen + (isFriendMark ? 0.16 : 0);
        const baseX = isFriendMark ? 0.58 : -0.58;
        const side = stepNum % 2 === 0 ? -0.12 : 0.12;
        const pLife = age / life;
        m.mesh.visible = true;
        m.mesh.position.set(baseX + side, 0.025, zFoot);
        const sc = 0.7 + easeOutCubic(pLife) * 1.35;
        m.mesh.scale.set(sc, sc, 1);
        m.mat.color.setHex(activeScene.id === 10 || stepT > 30.15 ? RED_DANGER : 0xffd97a);
        m.mat.opacity = (1 - pLife) * (1 - pLife) * 0.7;
      }
    } else if (activeScene.id === 14 && t >= 44.32) {
      // Dual sprint golden step trails racing toward hero doorway
      const totalStepsN = Math.floor(s14SprintDistN / 0.78);
      const totalDistN = Math.hypot(doorEntryX - s14StartNX, doorEntryZ - s14StartNZ);
      for (let i = 0; i < markCount; i++) {
        const m = this.street.footMarks[i];
        const isFriendMark = i % 2 === 1;
        const sn = totalStepsN - Math.floor(i / 2);
        if (sn < 0) {
          m.mesh.visible = false;
          continue;
        }
        const frac = clamp((sn * 0.78) / totalDistN, 0, 1);
        const stepApproxT = (isFriendMark ? 44.48 : 44.32) + frac * 3.15;
        const age = t - stepApproxT;
        const life = 1.5;
        if (age < 0 || age > life) {
          m.mesh.visible = false;
          continue;
        }
        const sx = isFriendMark ? s14StartFX : s14StartNX;
        const sz = isFriendMark ? s14StartFZ : s14StartNZ;
        const mx = lerp(sx, doorEntryX, frac);
        const mz = lerp(sz, doorEntryZ, frac);
        const pLife = age / life;
        m.mesh.visible = true;
        m.mesh.position.set(mx, smoothstep(4.7, 5.25, mx) * 0.22 + 0.025, mz);
        const sc = 0.75 + easeOutCubic(pLife) * 1.45;
        m.mesh.scale.set(sc, sc, 1);
        m.mat.color.setHex(0xffc966);
        m.mat.opacity = (1 - pLife) * (1 - pLife) * 0.76;
      }
    } else if (t <= 14.5) {
      const latestStep = Math.floor(effectiveWalkT * stepFreq);
      for (let i = 0; i < markCount; i++) {
        const m = this.street.footMarks[i];
        const stepNum = latestStep - i;
        if (stepNum < 0) {
          m.mesh.visible = false;
          continue;
        }
        const stepT = stepNum / stepFreq;
        const age = t - stepT;
        const life = 2.4;
        if (age < 0 || age > life) {
          m.mesh.visible = false;
          continue;
        }
        const zFoot = startZ - stepNum * stepLen;
        const side = stepNum % 2 === 0 ? -0.14 : 0.14;
        const pLife = age / life;
        m.mesh.visible = true;
        m.mesh.position.set(0.08 + side, 0.025, zFoot);
        const sc = 0.72 + easeOutCubic(pLife) * 1.45;
        m.mesh.scale.set(sc, sc, 1);
        m.mat.color.setHex(dangerAmt > 0.38 || stepT > 9.4 ? RED_DANGER : stepT > 3.7 ? GOLD_WARN : 0xffebb0);
        m.mat.opacity = (1 - pLife) * (1 - pLife) * 0.72;
      }
    } else {
      for (let i = 0; i < markCount; i++) {
        this.street.footMarks[i].mesh.visible = false;
      }
    }

    // --- Narrator pose: eyes & head turn first, expression shifts, breathing, blinking ---
    const speech = speechEnvelopeAt(words, t);
    let nExpr: ExpressionType = 'neutral';
    let headYaw = 0;
    let headPitch = 0;
    let gazeX = 0;
    let gazeY = 0;
    let shockAmt = 0;
    let lookUpSign = 0;

    let nLeftArm: [number, number, number] | undefined;

    if (activeScene.id === 1) {
      nExpr = 'neutral';
      headYaw = Math.sin(t * 0.65) * 0.16;
      gazeX = Math.sin(t * 0.65) * 0.55;
    } else if (activeScene.id === 2) {
      nExpr = t > 4.6 ? 'suspicious' : 'neutral';
      headYaw = smoothstep(4.3, 4.9, t) * -0.45 * (1 - smoothstep(5.8, 6.3, t));
      gazeX = headYaw * 1.3;
      lookUpSign = smoothstep(4.5, 5.1, t) * 0.55;
    } else if (activeScene.id === 3) {
      nExpr = 'suspicious';
      headYaw = 0.42 * smoothstep(6.55, 7.1, t) * (1 - smoothstep(8.2, 8.7, t));
      gazeX = 0.7;
      lookUpSign = 0.35;
    } else if (activeScene.id === 4) {
      const blinkShock = Math.exp(-Math.pow((t - 9.95) / 0.42, 2));
      nExpr = t > 9.72 && t < 10.65 ? 'shocked' : 'scared';
      shockAmt = blinkShock * 0.62;
      lookUpSign = smoothstep(9.1, 9.72, t) * 0.65;
      gazeY = 0.6;
    } else if (activeScene.id === 5) {
      // Double-blink terror: eyes dart nervously side to side, flinch on each blink, NEVER turn around!
      const b1 = Math.exp(-Math.pow((t - 12.1) / 0.24, 2));
      const b2 = Math.exp(-Math.pow((t - 12.55) / 0.28, 2));
      nExpr = b1 > 0.35 || b2 > 0.35 ? 'shocked' : 'scared';
      shockAmt = clamp((b1 * 0.35 + b2 * 0.68), 0, 0.72);
      // Small tense side glance (head refuses to whip backward!)
      gazeX = Math.sin((t - 11.54) * 2.4) * 0.85;
      headYaw = Math.sin((t - 11.54) * 1.5) * 0.14;
      headPitch = 0.08;
    } else if (activeScene.id === 6) {
      // Blackout shock at 14.85s -> urgent sprint focus at doorway
      const bShock = Math.exp(-Math.pow((t - 15.05) / 0.32, 2));
      nExpr = t < 15.6 ? 'shocked' : 'scared';
      shockAmt = bShock * 0.82;
      headYaw = (1 - smoothstep(15.2, 15.6, t)) * -0.38;
      gazeX = 0.25;
      gazeY = 0.1;
    } else if (activeScene.id === 8) {
      nExpr = t > 29.4 ? 'suspicious' : 'neutral';
      headYaw = t > 29.4 ? -0.2 : -0.34 * Math.max(0, Math.sin(t * 1.4));
      gazeX = headYaw * 1.2;
      lookUpSign = t > 29.3 ? smoothstep(29.3, 29.7, t) * 0.5 : 0;
    } else if (activeScene.id === 9) {
      nExpr = t > 30.3 && t < 31.1 ? 'shocked' : 'scared';
      shockAmt = Math.exp(-Math.pow((t - 30.45) / 0.36, 2)) * 0.52;
      lookUpSign = 0.45;
      gazeY = 0.4;
    } else if (activeScene.id === 10) {
      nExpr = t > 33.3 ? 'shocked' : 'scared';
      shockAmt = Math.exp(-Math.pow((t - 33.78) / 0.42, 2)) * 0.68;
      lookUpSign = smoothstep(32.35, 33.15, t) * 0.78;
      gazeY = 0.7;
    } else if (activeScene.id === 11) {
      nExpr = 'scared';
      gazeX = Math.sin(t * 2.5) * 0.55;
      headYaw = -0.14;
    } else if (activeScene.id === 12) {
      // Eyes dart first -> head anticipates turning back -> friend catches left forearm!
      const eyeLead = smoothstep(36.88, 37.2, t) * (1 - smoothstep(37.9, 38.35, t));
      const tryLook = smoothstep(37.02, 37.65, t) * (1 - smoothstep(37.92, 38.4, t));
      const grabHold = smoothstep(37.68, 38.05, t) * (1 - smoothstep(40.15, 40.55, t));
      const flinch = Math.exp(-Math.pow((t - 37.92) / 0.34, 2));
      nExpr = flinch > 0.3 ? 'shocked' : 'scared';
      headYaw = -0.84 * tryLook + grabHold * 0.16;
      gazeX = -0.9 * eyeLead + grabHold * 0.38;
      shockAmt = flinch * 0.52;
      nLeftArm = [-0.42 * grabHold, -0.05 - 0.34 * grabHold, -0.5 * grabHold];
    } else if (activeScene.id === 13) {
      nExpr = t > 41.3 ? 'shocked' : 'scared';
      shockAmt = Math.exp(-Math.pow((t - 42.15) / 0.55, 2)) * 0.72;
      lookUpSign = 0.55;
    } else if (activeScene.id === 14) {
      nExpr = 'scared';
      shockAmt = 0;
      gazeY = 0.08;
    } else if (isInteriorShot) {
      nExpr = activeScene.id === 17 && t > 54.4 ? 'shocked' : activeScene.id === 17 ? 'suspicious' : 'scared';
      gazeX = activeScene.id === 17 ? 0.25 : 0;
      headPitch = activeScene.id === 17 ? 0.08 : 0.04;
      shockAmt = activeScene.id === 16 ? Math.exp(-Math.pow((t - 51.72) / 0.35, 2)) * 0.5 : 0;
    } else {
      nExpr = activeScene.palette === 'danger' ? 'scared' : 'suspicious';
    }

    this.narrator.root.visible = narratorVisible;
    if (narratorVisible) {
      applyCharacterPose(this.narrator, {
        x: narratorX,
        y: narratorY,
        z: narratorZ,
        facingY: narratorFacingY,
        walkSpeed: currentWalkSpeed,
        walkPhase,
        strideLength: stepLen,
        leanForward,
        headYawOffset: headYaw,
        headPitchOffset: headPitch,
        torsoTwist: headYaw * 0.25,
        expression: nExpr,
        blink: blinkAtTime(t, 1, nExpr === 'shocked'),
        mouthOpen: activeScene.id === 8 ? Math.max(0, Math.sin(t * 7.5)) * 0.45 : speech * 0.65,
        gazeX,
        gazeY,
        breathPhase:
          t *
          (activeScene.id === 5 || activeScene.id === 6 || activeScene.id === 14 || activeScene.id === 15
            ? 1.9
            : 1.0),
        weightShift: 0.2,
        shockAmount: shockAmt,
        lookUpSign,
        leftArmOverride: nLeftArm,
      });
    }

    // --- Friend B (distinct maroon jacket + scarf) joins for Shots 8-17 ---
    this.friend.root.visible = friendVisible;
    if (friendVisible) {
      let fExpr: ExpressionType = 'neutral';
      let fHeadYaw = 0;
      let fHeadPitch = 0;
      let fGazeX = -0.2;
      let fShock = 0;
      let fLookUp = 0;
      let fRightArm: [number, number, number] | undefined;

      if (activeScene.id === 8) {
        fExpr = t > 29.4 ? 'suspicious' : 'happy';
        fHeadYaw = t > 29.4 ? 0.15 : 0.34 * Math.max(0, -Math.sin(t * 1.4));
        fLookUp = t > 29.3 ? smoothstep(29.3, 29.7, t) * 0.45 : 0;
      } else if (activeScene.id === 9 || activeScene.id === 10) {
        fExpr = activeScene.id === 10 && t > 33.3 ? 'shocked' : 'scared';
        fShock = activeScene.id === 10 ? Math.exp(-Math.pow((t - 33.78) / 0.4, 2)) * 0.58 : 0;
        fLookUp = activeScene.id === 10 ? 0.72 : 0.42;
      } else if (activeScene.id === 11) {
        fExpr = 'scared';
        fHeadYaw = 0.12;
      } else if (activeScene.id === 12) {
        // Friend lunges RIGHT arm with anticipation/overshoot to grab Narrator's forearm, shaking head hard!
        const reachIn = anticipateCurve(invLerp(37.55, 38.05, t), 0.12);
        const releaseOut = 1 - smoothstep(40.15, 40.55, t);
        const grabP = clamp(reachIn, -0.15, 1.12) * releaseOut;
        const shakeEnv = smoothstep(38.45, 38.75, t) * (1 - smoothstep(40.05, 40.4, t));
        fExpr = 'scared';
        fHeadYaw = Math.sin((t - 38.5) * 14.5) * 0.54 * shakeEnv;
        fGazeX = -0.62 * clamp(grabP, 0, 1);
        fRightArm = [-0.95 * grabP, 0.05 + 0.62 * grabP, -0.48 * grabP];
      } else if (activeScene.id === 13) {
        fExpr = t > 41.3 ? 'shocked' : 'scared';
        fShock = Math.exp(-Math.pow((t - 42.22) / 0.55, 2)) * 0.68;
        fLookUp = 0.52;
      } else if (activeScene.id === 14) {
        fExpr = 'scared';
      } else if (isInteriorShot) {
        fExpr = activeScene.id === 17 && t > 54.5 ? 'shocked' : activeScene.id === 17 ? 'suspicious' : 'scared';
        fHeadPitch = activeScene.id === 17 ? 0.08 : 0.03;
        fShock = activeScene.id === 16 ? Math.exp(-Math.pow((t - 51.72) / 0.35, 2)) * 0.46 : 0;
      }

      applyCharacterPose(this.friend, {
        x: friendX,
        y: friendY,
        z: friendZ,
        facingY: friendFacingY,
        walkSpeed: friendWalkSpeed,
        walkPhase: friendWalkPhase,
        strideLength: fStepLen,
        leanForward: friendLean,
        headYawOffset: fHeadYaw,
        headPitchOffset: fHeadPitch,
        torsoTwist: activeScene.id === 12 ? 0.14 : -0.08,
        expression: fExpr,
        blink: blinkAtTime(t, 2, fExpr === 'shocked'),
        mouthOpen: activeScene.id === 8 ? Math.max(0, -Math.sin(t * 7.5)) * 0.4 : speech * 0.3,
        gazeX: fGazeX,
        gazeY: fLookUp * 0.5,
        breathPhase: t * (isInteriorShot && activeScene.id === 15 ? 2.0 : 1.05) + 1.1,
        weightShift: 1.4,
        shockAmount: fShock,
        lookUpSign: fLookUp,
        rightArmOverride: fRightArm,
      });
    }

    // --- Living Shadow Entities outside window (Shots 16-19!) ---
    const showShadows =
      (activeScene.id === 16 && t >= 51.58) ||
      activeScene.id === 17 ||
      activeScene.id === 18 ||
      activeScene.id === 19;
    this.shadowA.root.visible = showShadows;
    this.shadowB.root.visible = showShadows;
    if (showShadows) {
      // Head turns FIRST toward +X (hero house/camera), torso follows from PI -> PI/2!
      const headLead = activeScene.id === 19 ? easeInOutCubic(invLerp(59.45, 60.65, t)) : 0;
      const bodyTurn = activeScene.id === 19 ? easeInOutCubic(invLerp(60.15, 61.95, t)) : 0;
      const eyeGlow =
        activeScene.id === 18
          ? smoothstep(57.8, 59.3, t) * 0.16
          : activeScene.id === 19
            ? lerp(0.16, 1.0, smoothstep(59.55, 60.55, t))
            : 0;
      const sFacing = lerp(Math.PI, Math.PI / 2, bodyTurn);
      const sHeadYaw = -(Math.PI / 2) * (headLead - bodyTurn);
      const sLean = activeScene.id === 19 ? lerp(0.04, 0.14, smoothstep(61.1, 62.5, t)) : 0.04;

      applyCharacterPose(this.shadowA, {
        x: -0.35,
        y: 0,
        z: -17.45,
        facingY: sFacing,
        walkSpeed: 0,
        walkPhase: 0,
        strideLength: stepLen,
        leanForward: sLean,
        headYawOffset: sHeadYaw,
        headPitchOffset: -0.05 * headLead,
        torsoTwist: -0.12 * (headLead - bodyTurn),
        expression: 'neutral',
        blink: 0,
        mouthOpen: 0,
        gazeX: 0,
        gazeY: 0,
        breathPhase: t * 0.55,
        weightShift: 0.4,
        shockAmount: 0,
        lookUpSign: 0,
        shadowEyeGlow: eyeGlow,
      });

      const headLeadB = activeScene.id === 19 ? easeInOutCubic(invLerp(59.68, 60.85, t)) : 0;
      const bodyTurnB = activeScene.id === 19 ? easeInOutCubic(invLerp(60.38, 62.15, t)) : 0;
      const sFacingB = lerp(Math.PI, Math.PI / 2, bodyTurnB);
      const sHeadYawB = -(Math.PI / 2) * (headLeadB - bodyTurnB);
      const sLeanB = activeScene.id === 19 ? lerp(0.03, 0.13, smoothstep(61.25, 62.55, t)) : 0.03;

      applyCharacterPose(this.shadowB, {
        x: 0.38,
        y: 0,
        z: -18.2,
        facingY: sFacingB,
        walkSpeed: 0,
        walkPhase: 0,
        strideLength: stepLen,
        leanForward: sLeanB,
        headYawOffset: sHeadYawB,
        headPitchOffset: -0.06 * headLeadB,
        torsoTwist: -0.12 * (headLeadB - bodyTurnB),
        expression: 'neutral',
        blink: 0,
        mouthOpen: 0,
        gazeX: 0,
        gazeY: 0,
        breathPhase: t * 0.5 + 1.8,
        weightShift: 1.9,
        shockAmount: 0,
        lookUpSign: 0,
        shadowEyeGlow: eyeGlow,
      });
    }

    // --- Living background townsfolk (subtle breathing, blinking, weight shift, morning shock!) ---
    const isMorning = activeScene.id >= 20;
    const morningRecoil = isMorning ? 0.24 + morningBlinkPeak * 0.36 : 0;
    const hideTowns = isInteriorShot || activeScene.id === 18 || activeScene.id === 19;
    this.townA.root.visible = !hideTowns;
    this.townB.root.visible = !hideTowns;
    if (!hideTowns) {
      applyCharacterPose(this.townA, {
        x: -3.72,
        y: 0.08,
        z: -6.8,
        facingY: Math.PI * 0.42,
        walkSpeed: 0,
        walkPhase: 0,
        strideLength: stepLen,
        leanForward: isMorning ? -0.04 : 0.02,
        headYawOffset:
          isMorning
            ? Math.sin(t * 0.7) * 0.28
            : activeScene.id === 7
              ? Math.sin(t * 0.85) * 0.42
              : Math.sin(t * 0.5) * 0.22,
        headPitchOffset: 0,
        torsoTwist: activeScene.id === 7 ? Math.sin(t * 0.85) * 0.12 : 0,
        expression: isMorning ? 'shocked' : activeScene.id === 7 ? 'scared' : dangerAmt > 0.35 ? 'scared' : 'suspicious',
        blink: blinkAtTime(t, 7, isMorning),
        mouthOpen: 0,
        gazeX: isMorning
          ? Math.sin(t * 0.9) * 0.35
          : activeScene.id === 7
            ? Math.sin(t * 1.1) * 0.7
            : clamp((narratorZ + 6.8) * 0.08, -0.8, 0.8),
        gazeY: isMorning ? 0.78 : 0,
        breathPhase: t + 2.3,
        weightShift: 0.8,
        shockAmount: morningRecoil,
        lookUpSign: isMorning ? 0.82 : activeScene.id === 7 ? 0.22 : 0,
      });

      applyCharacterPose(this.townB, {
        x: 3.9,
        y: 0.08,
        z: -11.4,
        facingY: -Math.PI * 0.48,
        walkSpeed: 0,
        walkPhase: 0,
        strideLength: stepLen,
        leanForward: isMorning ? -0.03 : 0,
        headYawOffset:
          isMorning
            ? -0.2 + Math.sin(t * 0.6 + 0.8) * 0.3
            : activeScene.id === 7
              ? -0.35 + Math.sin(t * 0.7 + 1.1) * 0.3
              : Math.sin(t * 0.45 + 1.5) * 0.18,
        headPitchOffset: 0,
        torsoTwist: 0,
        expression: isMorning ? 'scared' : activeScene.id === 7 ? 'suspicious' : dangerAmt > 0.35 ? 'shocked' : 'neutral',
        blink: blinkAtTime(t, 13, isMorning),
        mouthOpen: 0,
        gazeX: isMorning ? Math.sin(t * 0.8 + 1.0) * 0.3 : -0.35,
        gazeY: isMorning ? 0.75 : 0,
        breathPhase: t + 4.1,
        weightShift: 2.2,
        shockAmount: morningRecoil * 0.85,
        lookUpSign: isMorning ? 0.78 : activeScene.id === 7 ? 0.18 : 0,
      });
    }

    // --- Street dust, drifting blossom petals, moon/stars ---
    this.street.updateAmbient(t, dangerAmt, morningAmt);

    // --- Smooth Camera Move + Subtle Scare Shake ONLY on danger moments ---
    const cam = activeScene.camera;
    _camPos.set(
      lerp(cam.fromPos[0], cam.toPos[0], easedP),
      lerp(cam.fromPos[1], cam.toPos[1], easedP),
      lerp(cam.fromPos[2], cam.toPos[2], easedP),
    );
    _camTarget.set(
      lerp(cam.fromTarget[0], cam.toTarget[0], easedP),
      lerp(cam.fromTarget[1], cam.toTarget[1], easedP),
      lerp(cam.fromTarget[2], cam.toTarget[2], easedP),
    );

    // Keep tracking cameras framed cleanly on narrator
    if (activeScene.id === 2) {
      _camPos.z = narratorZ + 3.25;
      _camTarget.z = narratorZ - 0.55;
      _camTarget.x = narratorX;
    } else if (activeScene.id === 4) {
      _camPos.z = narratorZ + 2.75;
      _camTarget.z = narratorZ - 3.0;
    } else if (activeScene.id === 5) {
      // Face close-up looking directly back past narrator at the double-blinking crimson lamp
      _camPos.z = narratorZ - 2.05;
      _camTarget.x = narratorX;
      _camTarget.y = 1.48;
      _camTarget.z = narratorZ;
    } else if (activeScene.id === 6) {
      // Smooth chase angle linking running narrator straight into glowing hero porch door
      _camTarget.x = lerp(narratorX, 5.2, smoothstep(17.2, 19.6, t));
      _camTarget.y = 1.38 + narratorY * 0.6;
      _camTarget.z = lerp(narratorZ, doorEntryZ, smoothstep(16.6, 19.6, t));
    } else if (activeScene.id === 8) {
      _camPos.z = narratorZ + 3.95;
      _camTarget.x = 0.0;
      _camTarget.y = 1.38;
      _camTarget.z = narratorZ - 1.5;
    } else if (activeScene.id === 9) {
      _camPos.x = -1.75;
      _camPos.y = 0.96;
      _camPos.z = narratorZ + 2.05;
      _camTarget.x = 0.0;
      _camTarget.y = 0.88;
      _camTarget.z = narratorZ - 0.85;
    } else if (activeScene.id === 14) {
      _camTarget.x = lerp(narratorX * 0.4 + friendX * 0.6, 5.3, smoothstep(46.2, 48.0, t));
      _camTarget.y = 1.38 + Math.max(narratorY, friendY) * 0.6;
      _camTarget.z = lerp(narratorZ, doorEntryZ, smoothstep(45.8, 48.0, t));
    }

    // Subtle jolt shake on blackout lamp cascade snap-offs in Shot 13
    let cascadeJolt = 0;
    if (activeScene.id === 13) {
      for (let i = 0; i < 7; i++) {
        const dt = t - (41.05 + i * 0.34);
        if (dt >= 0 && dt < 0.22) {
          cascadeJolt = Math.max(cascadeJolt, Math.exp(-dt * 18) * 0.055);
        }
      }
    }
    const shakeBase =
      (cam.shakeAmount || 0) * (dangerAmt > 0.25 || isBlackout ? 1.0 : 0.35) + cascadeJolt;
    if (shakeBase > 0.001) {
      _camPos.x += noise1(t * 17.3, 9) * shakeBase;
      _camPos.y += noise1(t * 15.1, 14) * shakeBase;
    }

    this.camera.position.copy(_camPos);
    this.camera.fov = lerp(cam.fromFov, cam.toFov, easedP);
    this.camera.updateProjectionMatrix();
    this.camera.lookAt(_camTarget);

    // Render frame
    if (this.composer) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  /**
   * Composite the exact 1080x1920 WebGL frame + bold yellow word caption
   * onto a target 2D canvas for frame-by-frame MP4 export.
   */
  public renderCompositeToCanvas(
    t: number,
    scenes: SceneDefinition[],
    words: WordTiming[],
    targetCtx: CanvasRenderingContext2D,
    targetW: number,
    targetH: number,
  ): void {
    this.render(t, scenes, words);
    targetCtx.drawImage(this.renderer.domElement, 0, 0, targetW, targetH);
    const activeWord = findActiveWord(words, t);
    drawCaptionOnCanvas(targetCtx, targetW, targetH, activeWord, t);
  }

  public dispose(): void {
    this.narrator.dispose();
    this.friend.dispose();
    this.townA.dispose();
    this.townB.dispose();
    this.shadowA.dispose();
    this.shadowB.dispose();
    this.street.dispose();
    this.tex.dispose();
    this.composer?.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode) {
      this.renderer.domElement.parentNode.removeChild(this.renderer.domElement);
    }
  }
}

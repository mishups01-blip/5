import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { clamp, lerp } from '../story/math';
import type { ExpressionType } from '../story/scenes';
import { drawCharacterFace } from './textures';

export type CharacterArchetype =
  | 'narrator'
  | 'friend'
  | 'mom'
  | 'dad'
  | 'townsfolk_a'
  | 'townsfolk_b'
  | 'shadow_a'
  | 'shadow_b';

export interface CharacterPoseState {
  x: number;
  y: number;
  z: number;
  facingY: number; // radians; 0 = looking toward +Z, Math.PI = walking toward -Z
  walkSpeed: number; // meters/sec for foot-planted stride matching
  walkPhase: number; // exact continuous stride phase in radians (0..2*PI per full L+R cycle)
  strideLength: number; // full step distance per foot in meters
  leanForward: number;
  headYawOffset: number; // head turns first, body follows
  headPitchOffset: number;
  torsoTwist: number;
  expression: ExpressionType;
  blink: number;
  mouthOpen: number;
  gazeX: number;
  gazeY: number;
  breathPhase: number;
  weightShift: number;
  shockAmount: number; // 0..1 flinch back + lifted hand + hold beat
  lookUpSign: number; // 0..1 glance toward streetlight sign
  shadowMode?: boolean;
  /** Optional expressive reach override [shoulderX, shoulderZ, elbowX] */
  leftArmOverride?: [number, number, number];
  rightArmOverride?: [number, number, number];
  shadowEyeGlow?: number; // 0..1 glowing red eyes for living shadow entities
}

export interface CharacterRig {
  archetype: CharacterArchetype;
  root: THREE.Group;
  hips: THREE.Group;
  waist: THREE.Group;
  torso: THREE.Group;
  neck: THREE.Group;
  head: THREE.Group;
  leftShoulder: THREE.Group;
  leftElbow: THREE.Group;
  rightShoulder: THREE.Group;
  rightElbow: THREE.Group;
  leftHip: THREE.Group;
  leftKnee: THREE.Group;
  rightHip: THREE.Group;
  rightKnee: THREE.Group;
  contactShadow: THREE.Mesh;
  faceCanvas: HTMLCanvasElement;
  faceCtx: CanvasRenderingContext2D;
  faceTex: THREE.CanvasTexture;
  faceMat: THREE.MeshStandardMaterial;
  skinHex: string;
  hasGlasses: boolean;
  isShadow: boolean;
  lastFaceKey: string;
  hipRestY: number;
  thighLen: number;
  shinLen: number;
  soleOffset: number;
  dispose: () => void;
}

interface OutfitSpec {
  skin: string;
  hair: string;
  shirt: string;
  jacket: string;
  accent: string;
  pants: string;
  shoes: string;
  shoulderScale: number;
  hasHood: boolean;
  hasScarf: boolean;
  hasGlasses: boolean;
  bobHair: boolean;
  hairClip: boolean;
  beanie: boolean;
  shadowMode?: boolean;
}

const OUTFITS: Record<CharacterArchetype, OutfitSpec> = {
  narrator: {
    skin: '#f2ca9e',
    hair: '#4d3020',
    shirt: '#f0e8d8',
    jacket: '#2a7f80',
    accent: '#e4c17a',
    pants: '#28324a',
    shoes: '#d49a35',
    shoulderScale: 1.0,
    hasHood: true,
    hasScarf: false,
    hasGlasses: false,
    bobHair: false,
    hairClip: false,
    beanie: false,
  },
  friend: {
    skin: '#dba37c',
    hair: '#1d181e',
    shirt: '#f2efe6',
    jacket: '#842b3c',
    accent: '#ebdcc4',
    pants: '#252a38',
    shoes: '#e9ebf2',
    shoulderScale: 1.04,
    hasHood: false,
    hasScarf: true,
    hasGlasses: false,
    bobHair: false,
    hairClip: false,
    beanie: false,
  },
  mom: {
    skin: '#f3cfb2',
    hair: '#3a221c',
    shirt: '#f5efe6',
    jacket: '#6b3b60',
    accent: '#d9b56a',
    pants: '#2f3240',
    shoes: '#4e3124',
    shoulderScale: 0.94,
    hasHood: false,
    hasScarf: false,
    hasGlasses: false,
    bobHair: true,
    hairClip: true,
    beanie: false,
  },
  dad: {
    skin: '#e8be98',
    hair: '#696870',
    shirt: '#702632',
    jacket: '#4d5940',
    accent: '#3b2b23',
    pants: '#2a2c33',
    shoes: '#2b1e19',
    shoulderScale: 1.08,
    hasHood: false,
    hasScarf: false,
    hasGlasses: true,
    bobHair: false,
    hairClip: false,
    beanie: false,
  },
  townsfolk_a: {
    skin: '#edc4a0',
    hair: '#6c4932',
    shirt: '#e3dcd2',
    jacket: '#455475',
    accent: '#b88b64',
    pants: '#2b2c38',
    shoes: '#3f2e24',
    shoulderScale: 0.98,
    hasHood: false,
    hasScarf: true,
    hasGlasses: false,
    bobHair: false,
    hairClip: false,
    beanie: true,
  },
  townsfolk_b: {
    skin: '#c7906c',
    hair: '#22181c',
    shirt: '#efe7dc',
    jacket: '#705245',
    accent: '#d19b58',
    pants: '#272a36',
    shoes: '#302420',
    shoulderScale: 0.96,
    hasHood: false,
    hasScarf: false,
    hasGlasses: false,
    bobHair: true,
    hairClip: false,
    beanie: false,
  },
  shadow_a: {
    skin: '#06060b',
    hair: '#06060b',
    shirt: '#06060b',
    jacket: '#07070d',
    accent: '#15080f',
    pants: '#05050a',
    shoes: '#05050a',
    shoulderScale: 1.0,
    hasHood: true,
    hasScarf: false,
    hasGlasses: false,
    bobHair: false,
    hairClip: false,
    beanie: false,
    shadowMode: true,
  },
  shadow_b: {
    skin: '#06060b',
    hair: '#06060b',
    shirt: '#06060b',
    jacket: '#07070d',
    accent: '#15080f',
    pants: '#05050a',
    shoes: '#05050a',
    shoulderScale: 1.04,
    hasHood: false,
    hasScarf: true,
    hasGlasses: false,
    bobHair: false,
    hairClip: false,
    beanie: false,
    shadowMode: true,
  },
};

function matPlastic(color: string, roughness = 0.45, metalness = 0.04): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness });
}

/** Build the iconic classic Roblox rounded vertical cylinder head via LatheGeometry */
function createRobloxHeadGeo(radius: number, height: number): THREE.LatheGeometry {
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(radius * 0.68, 0.0),
    new THREE.Vector2(radius * 0.88, height * 0.045),
    new THREE.Vector2(radius * 0.97, height * 0.13),
    new THREE.Vector2(radius, height * 0.24),
    new THREE.Vector2(radius, height * 0.76),
    new THREE.Vector2(radius * 0.97, height * 0.87),
    new THREE.Vector2(radius * 0.88, height * 0.955),
    new THREE.Vector2(radius * 0.68, height),
    new THREE.Vector2(0.0, height),
  ];
  return new THREE.LatheGeometry(pts, 28);
}

/** Snug rounded dome shell that wraps cleanly over the classic Roblox head crown */
function createRobloxHairCapGeo(radius: number, height: number): THREE.LatheGeometry {
  const r = radius + 0.017;
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(r, height * 0.68),
    new THREE.Vector2(r, height * 0.82),
    new THREE.Vector2(r * 0.96, height * 0.92),
    new THREE.Vector2(r * 0.86, height * 0.99),
    new THREE.Vector2(r * 0.64, height * 1.045),
    new THREE.Vector2(0.0, height * 1.06),
  ];
  return new THREE.LatheGeometry(pts, 26);
}

export function createCharacter(
  archetype: CharacterArchetype,
  shadowDiscMap: THREE.Texture,
): CharacterRig {
  const spec = OUTFITS[archetype];
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  // Classic satin ABS plastic toy finish so warm lamps & red rim light catch every bevel
  const skinMat = trackMat(matPlastic(spec.skin, spec.shadowMode ? 0.86 : 0.34, 0.04));
  const hairMat = trackMat(matPlastic(spec.hair, spec.shadowMode ? 0.9 : 0.44, 0.05));
  const jacketMat = trackMat(matPlastic(spec.jacket, spec.shadowMode ? 0.88 : 0.56, 0.03));
  const shirtMat = trackMat(matPlastic(spec.shirt, spec.shadowMode ? 0.88 : 0.62, 0.02));
  const accentMat = trackMat(matPlastic(spec.accent, spec.shadowMode ? 0.86 : 0.42, 0.16));
  const pantsMat = trackMat(matPlastic(spec.pants, spec.shadowMode ? 0.9 : 0.64, 0.02));
  const shoeMat = trackMat(matPlastic(spec.shoes, spec.shadowMode ? 0.88 : 0.38, 0.06));
  const soleMat = trackMat(matPlastic(spec.shadowMode ? '#090910' : '#eceef2', 0.58, 0.02));

  // Classic chunky R15 Roblox proportions calibrated to keep eye height at 1.51m (matching all 21 cameras!)
  const hipOffsetFromPelvis = 0.02;
  const thighLen = 0.34;
  const kneeToSole = 0.38; // shin (0..-0.24) + shoe (-0.24..-0.354) + sole (-0.354..-0.380)
  const hipRestY = hipOffsetFromPelvis + thighLen + kneeToSole; // 0.74m

  const root = new THREE.Group();
  root.name = `char_${archetype}`;

  // Contact shadow disc grounded flush at y = 0.018
  const shadowMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: shadowDiscMap,
      transparent: true,
      depthWrite: false,
      opacity: 0.65,
    }),
  );
  const contactShadow = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(1.06, 0.86)), shadowMat);
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.y = 0.018;
  root.add(contactShadow);

  const hips = new THREE.Group();
  hips.position.set(0, hipRestY, 0);
  root.add(hips);

  const torsoW = 0.58 * spec.shoulderScale;
  const torsoH = 0.52;
  const torsoD = 0.3;

  // Flush R15 pelvis block (matches torso & chunky leg width seamlessly)
  const pelvis = new THREE.Mesh(trackGeo(new RoundedBoxGeometry(torsoW * 0.98, 0.145, torsoD * 0.98, 2, 0.022)), pantsMat);
  pelvis.position.y = 0.02;
  pelvis.castShadow = true;
  pelvis.receiveShadow = true;
  hips.add(pelvis);

  // Subtle belt trim right along waist seam
  const belt = new THREE.Mesh(trackGeo(new RoundedBoxGeometry(torsoW * 0.99, 0.048, torsoD * 0.995, 1, 0.012)), accentMat);
  belt.position.y = 0.072;
  hips.add(belt);

  // Waist pivot
  const waist = new THREE.Group();
  waist.position.set(0, 0.075, 0);
  hips.add(waist);

  const torso = new THREE.Group();
  waist.add(torso);

  // Classic wide square-blocky Roblox R15 torso with satin beveled edges
  const bodyMesh = new THREE.Mesh(trackGeo(new RoundedBoxGeometry(torsoW, torsoH, torsoD, 3, 0.03)), jacketMat);
  bodyMesh.position.y = torsoH / 2;
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  torso.add(bodyMesh);

  // Printed inner tee strip + zipper front detail (classic Roblox shirt layer)
  const shirtPanel = new THREE.Mesh(trackGeo(new RoundedBoxGeometry(0.19, torsoH - 0.03, 0.03, 1, 0.01)), shirtMat);
  shirtPanel.position.set(0, torsoH / 2 + 0.005, torsoD / 2 + 0.006);
  torso.add(shirtPanel);

  // Crisp jacket collar band
  const collar = new THREE.Mesh(trackGeo(new RoundedBoxGeometry(0.28, 0.055, torsoD * 0.92, 1, 0.014)), jacketMat);
  collar.position.set(0, torsoH - 0.015, 0.01);
  torso.add(collar);

  if (spec.hasHood) {
    // Hood resting across upper back + drawstrings + classic blocky backpack
    const hoodBack = new THREE.Mesh(trackGeo(new RoundedBoxGeometry(0.46, 0.19, 0.14, 2, 0.03)), jacketMat);
    hoodBack.position.set(0, torsoH - 0.06, -torsoD / 2 - 0.045);
    hoodBack.castShadow = true;
    torso.add(hoodBack);

    const cordL = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.013, 0.013, 0.18, 6)), accentMat);
    cordL.position.set(-0.085, torsoH - 0.12, torsoD / 2 + 0.022);
    torso.add(cordL);
    const cordR = cordL.clone();
    cordR.position.x = 0.085;
    torso.add(cordR);

    const pack = new THREE.Mesh(trackGeo(new RoundedBoxGeometry(0.39, 0.4, 0.17, 2, 0.03)), trackMat(matPlastic('#382d2b', 0.65, 0.06)));
    pack.position.set(0, 0.24, -torsoD / 2 - 0.075);
    pack.castShadow = true;
    torso.add(pack);
    const packFlap = new THREE.Mesh(trackGeo(new RoundedBoxGeometry(0.41, 0.11, 0.185, 2, 0.022)), accentMat);
    packFlap.position.set(0, 0.39, -torsoD / 2 - 0.075);
    torso.add(packFlap);
  }

  if (spec.hasScarf) {
    const scarf = new THREE.Mesh(trackGeo(new RoundedBoxGeometry(torsoW * 0.88, 0.105, torsoD + 0.055, 2, 0.025)), accentMat);
    scarf.position.set(0, torsoH - 0.015, 0);
    scarf.castShadow = true;
    torso.add(scarf);
    const scarfTail = new THREE.Mesh(trackGeo(new RoundedBoxGeometry(0.115, 0.26, 0.05, 1, 0.015)), accentMat);
    scarfTail.position.set(0.12, torsoH - 0.16, torsoD / 2 + 0.032);
    torso.add(scarfTail);
  }

  // Short sturdy Roblox neck (head sits snugly on shoulders with zero giraffe gap!)
  const neck = new THREE.Group();
  neck.position.set(0, torsoH, 0);
  torso.add(neck);

  const neckPeg = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.095, 0.105, 0.065, 12)), skinMat);
  neckPeg.position.y = 0.022;
  neck.add(neckPeg);

  const head = new THREE.Group();
  head.position.set(0, 0.02, 0);
  neck.add(head);

  // Iconic classic Roblox rounded cylindrical pill-head
  const headR = 0.195;
  const headH = 0.36;
  const headMesh = new THREE.Mesh(trackGeo(createRobloxHeadGeo(headR, headH)), skinMat);
  headMesh.castShadow = true;
  headMesh.receiveShadow = true;
  head.add(headMesh);

  // Transparent vector face decal wrapped smoothly onto the curved +Z front face!
  const faceCanvas = document.createElement('canvas');
  faceCanvas.width = 256;
  faceCanvas.height = 256;
  const faceCtx = faceCanvas.getContext('2d')!;
  if (!spec.shadowMode) {
    drawCharacterFace(faceCtx, {
      skinHex: spec.skin,
      expression: 'neutral',
      blink: 0,
      mouthOpen: 0,
      gazeX: 0,
      gazeY: 0,
      hasGlasses: spec.hasGlasses,
    });
  }
  const faceTex = new THREE.CanvasTexture(faceCanvas);
  faceTex.colorSpace = THREE.SRGBColorSpace;

  const faceMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: faceTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
      roughness: spec.shadowMode ? 0.6 : 0.3,
      metalness: 0.02,
      emissive: spec.shadowMode ? new THREE.Color('#ff2233') : new THREE.Color('#000000'),
      emissiveMap: spec.shadowMode ? faceTex : null,
      emissiveIntensity: 0.0,
    }),
  );

  // CylinderGeometry angle theta=0 faces +Z directly; arc = 1.56 rad (~89 deg) fits cheeks seamlessly!
  const faceDecal = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(headR + 0.0035, headR + 0.0035, 0.255, 24, 1, true, -0.78, 1.56)),
    faceMat,
  );
  faceDecal.position.y = 0.165;
  head.add(faceDecal);

  // Snug sculpted Roblox hair cap + character-specific hair silhouettes
  if (spec.beanie) {
    const beanieCap = new THREE.Mesh(
      trackGeo(createRobloxHairCapGeo(headR + 0.008, headH + 0.012)),
      trackMat(matPlastic('#8d4138', 0.72, 0.02)),
    );
    beanieCap.position.y = -0.01;
    beanieCap.castShadow = true;
    head.add(beanieCap);

    // Ribbed folded beanie cuff wrapping around forehead
    const cuff = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(headR + 0.014, 0.036, 10, 28)),
      trackMat(matPlastic('#78332c', 0.78, 0.02)),
    );
    cuff.rotation.x = Math.PI / 2;
    cuff.position.y = headH * 0.73;
    head.add(cuff);

    const pom = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.062, 12, 10)),
      trackMat(matPlastic('#e6dfd2', 0.85, 0)),
    );
    pom.position.set(0, headH + 0.06, -0.015);
    head.add(pom);
  } else {
    // Base dome hugging the cylindrical Roblox head
    const cap = new THREE.Mesh(trackGeo(createRobloxHairCapGeo(headR, headH)), hairMat);
    cap.castShadow = true;
    head.add(cap);

    // Curved back hair wrap covering the rear hemisphere cleanly
    const backHair = new THREE.Mesh(
      trackGeo(
        new THREE.CylinderGeometry(
          headR + 0.017,
          headR + 0.012,
          spec.bobHair ? 0.34 : 0.21,
          20,
          1,
          false,
          Math.PI * 0.56,
          Math.PI * 0.88,
        ),
      ),
      hairMat,
    );
    backHair.position.y = spec.bobHair ? 0.14 : 0.205;
    backHair.castShadow = true;
    head.add(backHair);

    if (spec.bobHair) {
      // Classic Roblox shoulder-length bob locks framing face cleanly
      const sideL = new THREE.Mesh(trackGeo(new RoundedBoxGeometry(0.085, 0.3, 0.22, 2, 0.03)), hairMat);
      sideL.position.set(-headR - 0.01, 0.16, -0.01);
      sideL.castShadow = true;
      head.add(sideL);
      const sideR = sideL.clone();
      sideR.position.x = headR + 0.01;
      head.add(sideR);
      // Soft straight bangs
      const bangs = new THREE.Mesh(trackGeo(new RoundedBoxGeometry(0.32, 0.075, 0.09, 2, 0.025)), hairMat);
      bangs.position.set(0, 0.295, headR - 0.01);
      bangs.rotation.x = 0.22;
      head.add(bangs);
      if (spec.hairClip) {
        const clip = new THREE.Mesh(trackGeo(new RoundedBoxGeometry(0.05, 0.032, 0.095, 1, 0.01)), accentMat);
        clip.position.set(headR + 0.032, 0.25, 0.07);
        head.add(clip);
      }
    } else {
      // Classic layered messy/fluffy Roblox boy hair bangs & swept tufts
      const bangL = new THREE.Mesh(trackGeo(new RoundedBoxGeometry(0.18, 0.09, 0.12, 2, 0.03)), hairMat);
      bangL.position.set(-0.085, 0.31, headR - 0.01);
      bangL.rotation.set(0.32, 0.16, -0.26);
      bangL.castShadow = true;
      head.add(bangL);

      const bangR = new THREE.Mesh(trackGeo(new RoundedBoxGeometry(0.17, 0.085, 0.115, 2, 0.03)), hairMat);
      bangR.position.set(0.08, 0.315, headR - 0.015);
      bangR.rotation.set(0.3, -0.18, 0.22);
      bangR.castShadow = true;
      head.add(bangR);

      const topTuft = new THREE.Mesh(trackGeo(new RoundedBoxGeometry(0.24, 0.09, 0.2, 2, 0.035)), hairMat);
      topTuft.position.set(0, headH + 0.02, -0.02);
      topTuft.rotation.set(-0.18, 0.1, -0.08);
      topTuft.castShadow = true;
      head.add(topTuft);

      // Subtle sideburn locks
      const sideL = new THREE.Mesh(trackGeo(new RoundedBoxGeometry(0.06, 0.12, 0.11, 1, 0.02)), hairMat);
      sideL.position.set(-headR - 0.005, 0.24, 0.04);
      head.add(sideL);
      const sideR = sideL.clone();
      sideR.position.x = headR + 0.005;
      head.add(sideR);
    }
  }

  // Classic chunky R15 Roblox arms flush against torso sides (NO skinny sticks or tiny cube hands!)
  const armW = 0.258;
  const armD = 0.262;
  const buildArm = (side: -1 | 1) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * (torsoW / 2 + armW / 2 + 0.008), torsoH - 0.095, 0);
    torso.add(shoulder);

    // Upper sleeve
    const upperArm = new THREE.Mesh(trackGeo(new RoundedBoxGeometry(armW, 0.255, armD, 2, 0.026)), jacketMat);
    upperArm.position.y = -0.065;
    upperArm.castShadow = true;
    shoulder.add(upperArm);

    const elbow = new THREE.Group();
    elbow.position.set(0, -0.195, 0);
    shoulder.add(elbow);

    // Lower sleeve cuff
    const forearm = new THREE.Mesh(trackGeo(new RoundedBoxGeometry(armW - 0.004, 0.165, armD - 0.004, 2, 0.022)), jacketMat);
    forearm.position.y = -0.082;
    forearm.castShadow = true;
    elbow.add(forearm);

    // Crisp cuff trim ring separating sleeve from blocky Roblox hand
    const cuff = new THREE.Mesh(trackGeo(new RoundedBoxGeometry(armW + 0.006, 0.032, armD + 0.006, 1, 0.008)), accentMat);
    cuff.position.y = -0.16;
    elbow.add(cuff);

    // Full-width classic Roblox blocky skin hand
    const hand = new THREE.Mesh(trackGeo(new RoundedBoxGeometry(armW - 0.01, 0.13, armD - 0.01, 2, 0.03)), skinMat);
    hand.position.y = -0.232;
    hand.castShadow = true;
    elbow.add(hand);

    return { shoulder, elbow };
  };

  const leftArm = buildArm(-1);
  const rightArm = buildArm(1);

  // Classic chunky R15 Roblox legs flush near center line with painted integrated sneakers
  const legW = 0.272;
  const legD = 0.288;
  const buildLeg = (side: -1 | 1) => {
    const hip = new THREE.Group();
    hip.position.set(side * (legW / 2 + 0.008), -hipOffsetFromPelvis, 0);
    hips.add(hip);

    const thigh = new THREE.Mesh(trackGeo(new RoundedBoxGeometry(legW, thighLen + 0.015, legD, 2, 0.024)), pantsMat);
    thigh.position.y = -thighLen / 2;
    thigh.castShadow = true;
    thigh.receiveShadow = true;
    hip.add(thigh);

    const knee = new THREE.Group();
    knee.position.set(0, -thighLen, 0);
    hip.add(knee);

    // Upper pants shin (0 .. -0.24)
    const shin = new THREE.Mesh(trackGeo(new RoundedBoxGeometry(legW - 0.004, 0.25, legD - 0.004, 2, 0.022)), pantsMat);
    shin.position.y = -0.125;
    shin.castShadow = true;
    shin.receiveShadow = true;
    knee.add(shin);

    // Integrated chunky R15 sneaker/boot block (-0.24 .. -0.354)
    const shoe = new THREE.Mesh(trackGeo(new RoundedBoxGeometry(legW + 0.004, 0.118, legD + 0.016, 2, 0.02)), shoeMat);
    shoe.position.set(0, -0.296, 0.008);
    shoe.castShadow = true;
    shoe.receiveShadow = true;
    knee.add(shoe);

    // Thin crisp sole bottom (-0.354 .. -0.380 EXACTLY!)
    const sole = new THREE.Mesh(trackGeo(new RoundedBoxGeometry(legW + 0.008, 0.026, legD + 0.022, 1, 0.008)), soleMat);
    sole.position.set(0, -0.367, 0.009);
    knee.add(sole);

    return { hip, knee };
  };

  const leftLeg = buildLeg(-1);
  const rightLeg = buildLeg(1);

  return {
    archetype,
    root,
    hips,
    waist,
    torso,
    neck,
    head,
    leftShoulder: leftArm.shoulder,
    leftElbow: leftArm.elbow,
    rightShoulder: rightArm.shoulder,
    rightElbow: rightArm.elbow,
    leftHip: leftLeg.hip,
    leftKnee: leftLeg.knee,
    rightHip: rightLeg.hip,
    rightKnee: rightLeg.knee,
    contactShadow,
    faceCanvas,
    faceCtx,
    faceTex,
    faceMat,
    skinHex: spec.skin,
    hasGlasses: spec.hasGlasses,
    isShadow: Boolean(spec.shadowMode),
    lastFaceKey: '',
    hipRestY,
    thighLen,
    shinLen: kneeToSole,
    soleOffset: 0,
    dispose: () => {
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      faceTex.dispose();
    },
  };
}

/**
 * Deterministic articulated R15 Roblox pose & planted-foot walk solver.
 * Exact knee-to-sole distance guarantees zero foot sliding or floor clipping.
 */
export function applyCharacterPose(rig: CharacterRig, pose: CharacterPoseState): void {
  rig.root.position.set(pose.x, pose.y, pose.z);
  rig.root.rotation.set(0, pose.facingY, 0);

  const isWalking = pose.walkSpeed > 0.05;
  const walkBlend = clamp(pose.walkSpeed / 1.15, 0, 1);

  // Continuous subtle breathing & weight shift (never frozen)
  const breath = Math.sin(pose.breathPhase * 2.1);
  const swayX = (1 - walkBlend) * Math.sin(pose.breathPhase * 0.9 + pose.weightShift) * 0.022;

  const p = pose.walkPhase;
  const sinP = Math.sin(p);
  const sinPOpp = Math.sin(p + Math.PI);

  const maxHipSwing = lerp(0, 0.54, walkBlend);
  const lHipRaw = sinP * maxHipSwing;
  const rHipRaw = sinPOpp * maxHipSwing;

  const lLift = Math.max(0, Math.cos(p));
  const rLift = Math.max(0, Math.cos(p + Math.PI));
  const lKneeBend = lerp(0.04, lLift * 0.68 + Math.max(0, -sinP) * 0.14, walkBlend);
  const rKneeBend = lerp(0.04, rLift * 0.68 + Math.max(0, -sinPOpp) * 0.14, walkBlend);

  // Exact straight-leg hip drop: hipOffset (0.02) + thighLen (0.34) + kneeToSole (0.38)
  const stepBounce = isWalking ? Math.abs(Math.sin(p)) * 0.022 * walkBlend : 0;
  const lowestFootDrop =
    rig.thighLen * Math.max(Math.cos(lHipRaw), Math.cos(rHipRaw)) +
    rig.shinLen * Math.max(Math.cos(lHipRaw - lKneeBend), Math.cos(rHipRaw - rKneeBend)) +
    0.02;

  const targetHipY = clamp(lowestFootDrop + stepBounce * 0.25, 0.66, rig.hipRestY + 0.03);
  const shock = clamp(pose.shockAmount, 0, 1);

  rig.hips.position.set(swayX, targetHipY - shock * 0.038, -shock * 0.075);
  rig.hips.rotation.set(
    0,
    Math.sin(p) * 0.085 * walkBlend,
    Math.sin(p) * 0.026 * walkBlend + swayX * 0.85,
  );

  rig.waist.rotation.set(
    pose.leanForward - shock * 0.17 + breath * 0.014,
    pose.torsoTwist - Math.sin(p) * 0.12 * walkBlend,
    -Math.sin(p) * 0.02 * walkBlend,
  );

  rig.torso.scale.set(1 + breath * 0.01, 1 + breath * 0.014, 1 + breath * 0.018);

  rig.leftHip.rotation.set(-lHipRaw, 0, 0);
  rig.leftKnee.rotation.set(lKneeBend, 0, 0);
  rig.rightHip.rotation.set(-rHipRaw, 0, 0);
  rig.rightKnee.rotation.set(rKneeBend, 0, 0);

  // Opposite arm swing (subtle flare outward so thick R15 arms never clip wide torso!)
  const armSwing = lerp(0, 0.52, walkBlend);
  const idleSway = (1 - walkBlend) * 0.038 * Math.sin(pose.breathPhase * 1.1);

  let lShoulderX = sinPOpp * armSwing + idleSway;
  let lElbowX = lerp(-0.14, -0.24 - Math.max(0, -sinPOpp) * 0.4, walkBlend);
  let rShoulderX = sinP * armSwing - idleSway;
  let rElbowX = lerp(-0.14, -0.24 - Math.max(0, -sinP) * 0.4, walkBlend);

  if (shock > 0.01) {
    rShoulderX = lerp(rShoulderX, -1.2, shock);
    rElbowX = lerp(rElbowX, -1.25, shock);
    lShoulderX = lerp(lShoulderX, -0.62, shock);
    lElbowX = lerp(lElbowX, -0.82, shock);
  }

  let lShoulderZ = -0.05 - breath * 0.012 - shock * 0.2;
  let rShoulderZ = 0.05 + breath * 0.012 + shock * 0.2;

  if (pose.leftArmOverride) {
    lShoulderX = pose.leftArmOverride[0];
    lShoulderZ = pose.leftArmOverride[1];
    lElbowX = pose.leftArmOverride[2];
  }
  if (pose.rightArmOverride) {
    rShoulderX = pose.rightArmOverride[0];
    rShoulderZ = pose.rightArmOverride[1];
    rElbowX = pose.rightArmOverride[2];
  }

  rig.leftShoulder.rotation.set(lShoulderX, 0, lShoulderZ);
  rig.leftElbow.rotation.set(lElbowX, 0, 0);
  rig.rightShoulder.rotation.set(rShoulderX, 0, rShoulderZ);
  rig.rightElbow.rotation.set(rElbowX, 0, 0);

  // Eyes & head turn first!
  rig.neck.rotation.set(
    pose.headPitchOffset * 0.45 - pose.lookUpSign * 0.22 + breath * 0.01,
    pose.headYawOffset * 0.4,
    0,
  );
  rig.head.rotation.set(
    pose.headPitchOffset * 0.55 - pose.lookUpSign * 0.16,
    pose.headYawOffset * 0.6,
    Math.sin(p) * 0.016 * walkBlend,
  );

  // Dynamic transparent vector face decals (or crimson glowing Roblox eyes on living shadows!)
  if (rig.isShadow) {
    const glow = clamp(pose.shadowEyeGlow ?? 0, 0, 1);
    rig.faceMat.emissiveIntensity = glow * 2.9;
    const gKey = `shadow_${Math.round(glow * 10)}`;
    if (gKey !== rig.lastFaceKey) {
      rig.lastFaceKey = gKey;
      const ctx = rig.faceCtx;
      ctx.clearRect(0, 0, 256, 256);
      if (glow > 0.05) {
        ctx.fillStyle = `rgba(255,40,58,${Math.min(1, glow * 1.15)})`;
        ctx.beginPath();
        ctx.ellipse(82, 112, 18, 9 + glow * 5, -0.16, 0, Math.PI * 2);
        ctx.ellipse(174, 112, 18, 9 + glow * 5, 0.16, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = `rgba(255,220,220,${glow * 0.92})`;
        ctx.beginPath();
        ctx.arc(82, 112, 5.2, 0, Math.PI * 2);
        ctx.arc(174, 112, 5.2, 0, Math.PI * 2);
        ctx.fill();
      }
      rig.faceTex.needsUpdate = true;
    }
  } else {
    const blinkBucket = Math.round(pose.blink * 8);
    const mouthBucket = Math.round(pose.mouthOpen * 6);
    const gxBucket = Math.round(pose.gazeX * 5);
    const gyBucket = Math.round(pose.gazeY * 5);
    const faceKey = `${pose.expression}_${blinkBucket}_${mouthBucket}_${gxBucket}_${gyBucket}`;
    if (faceKey !== rig.lastFaceKey) {
      rig.lastFaceKey = faceKey;
      drawCharacterFace(rig.faceCtx, {
        skinHex: rig.skinHex,
        expression: pose.expression,
        blink: blinkBucket / 8,
        mouthOpen: mouthBucket / 6,
        gazeX: gxBucket / 5,
        gazeY: gyBucket / 5,
        hasGlasses: rig.hasGlasses,
      });
      rig.faceTex.needsUpdate = true;
    }
  }

  rig.contactShadow.scale.setScalar(1 + shock * 0.08 + stepBounce * 0.35);
  const sMat = rig.contactShadow.material as THREE.MeshBasicMaterial;
  sMat.opacity = clamp(0.68 - stepBounce * 1.4, 0.45, 0.72);
}

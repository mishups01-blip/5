import * as THREE from 'three';
import { mulberry32 } from '../story/math';
import type { TextureLibrary } from './textures';

export interface StreetLampHandle {
  group: THREE.Group;
  x: number;
  z: number;
  side: -1 | 1;
  bulbMat: THREE.MeshStandardMaterial;
  glassMat: THREE.MeshBasicMaterial;
  poolMat: THREE.MeshBasicMaterial;
  coneMat: THREE.MeshBasicMaterial;
  ringMesh: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  pointLight: THREE.PointLight | null;
  setState: (opts: {
    intensity: number; // 0 = dark, 1 = normal, >1 = bright flash
    colorHex: number;
    ringProgress: number; // 0..1 expanding fade ring (0 = hidden)
    ringColorHex: number;
  }) => void;
}

export interface FootMarkHandle {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
}

export interface StreetSet {
  group: THREE.Group;
  lamps: StreetLampHandle[];
  heroDoorPivot: THREE.Group;
  blossomInstanced: THREE.InstancedMesh[];
  petalPoints: THREE.Points;
  dustPoints: THREE.Points;
  footMarks: FootMarkHandle[];
  starsPoints: THREE.Points;
  moonMesh: THREE.Mesh;
  heroDoorGlowMat: THREE.MeshBasicMaterial;
  heroDoorSpillMat: THREE.MeshBasicMaterial;
  heroPorchLight: THREE.PointLight | null;
  setInteriorMode: (active: boolean) => void;
  updateAmbient: (t: number, dangerAmount: number, morningAmount: number) => void;
  dispose: () => void;
}

function makePlinth(w: number, h: number, d: number, mat: THREE.Material, trackGeo: <T extends THREE.BufferGeometry>(g: T) => T) {
  const m = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w, h, d)), mat);
  m.position.y = h / 2;
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

export function buildStreetSet(tex: TextureLibrary, isSoftwareGl: boolean): StreetSet {
  const rand = mulberry32(4242);
  const group = new THREE.Group();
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

  // --- Shared PBR materials ---
  const cobbleMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: tex.cobbleMap,
      bumpMap: tex.cobbleBump,
      bumpScale: 0.08,
      roughnessMap: tex.cobbleRough,
      roughness: 0.85,
      metalness: 0.12,
    }),
  );
  const sidewalkMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: tex.sidewalkMap,
      roughness: 0.88,
      metalness: 0.06,
    }),
  );
  const curbMat = trackMat(new THREE.MeshStandardMaterial({ color: '#45485a', roughness: 0.9, metalness: 0.04 }));
  const stonePlinthMat = trackMat(new THREE.MeshStandardMaterial({ color: '#3b3c4b', roughness: 0.92, metalness: 0.05 }));
  const darkWoodMat = trackMat(new THREE.MeshStandardMaterial({ color: '#2b1e19', roughness: 0.84, metalness: 0.04 }));
  const oakDoorMat = trackMat(new THREE.MeshStandardMaterial({ color: '#4f3222', roughness: 0.72, metalness: 0.05 }));
  const heroDoorGlowMat = trackMat(new THREE.MeshBasicMaterial({ color: '#ffdf9e' }));
  const heroDoorSpillMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: tex.groundPoolMap,
      color: '#ffce78',
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  const heroPorchLight = isSoftwareGl ? null : new THREE.PointLight('#ffcc78', 4.5, 9.5, 1.7);
  if (heroPorchLight) {
    heroPorchLight.position.set(5.15, 2.15, -18.9);
    group.add(heroPorchLight);
  }
  const roofMat = trackMat(new THREE.MeshStandardMaterial({ map: tex.roofMap, roughness: 0.78, metalness: 0.08 }));
  const ironMat = trackMat(new THREE.MeshStandardMaterial({ color: '#1b1d24', roughness: 0.36, metalness: 0.85 }));
  const trunkMat = trackMat(new THREE.MeshStandardMaterial({ color: '#382522', roughness: 0.92, metalness: 0.02 }));
  const fenceMat = trackMat(new THREE.MeshStandardMaterial({ map: tex.woodFenceMap, roughness: 0.86, metalness: 0.03 }));
  const grassMat = trackMat(new THREE.MeshStandardMaterial({ color: '#1a2329', roughness: 0.96, metalness: 0.02 }));
  const brassMat = trackMat(new THREE.MeshStandardMaterial({ color: '#d4ab4e', roughness: 0.28, metalness: 0.9 }));

  // --- Ground extending smoothly into horizon fog (no floating slab edge!) ---
  const terrain = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(140, 180)), grassMat);
  terrain.rotation.x = -Math.PI / 2;
  terrain.position.set(0, -0.06, -24);
  terrain.receiveShadow = true;
  group.add(terrain);

  // Main cobblestone avenue (6.2m wide, 110m long)
  const road = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(6.2, 115)), cobbleMat);
  road.rotation.x = -Math.PI / 2;
  road.position.set(0, 0, -24);
  road.receiveShadow = true;
  group.add(road);

  // Raised sidewalks & stone curbs
  for (const side of [-1, 1] as const) {
    const sw = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.6, 0.08, 115)), sidewalkMat);
    sw.position.set(side * 4.4, 0.04, -24);
    sw.receiveShadow = true;
    group.add(sw);

    const curb = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.18, 0.11, 115)), curbMat);
    curb.position.set(side * 3.12, 0.055, -24);
    curb.receiveShadow = true;
    group.add(curb);
  }

  // --- Sky moon & twinkling night stars ---
  const moonMat = trackMat(new THREE.MeshBasicMaterial({ color: '#dce6ff', fog: false }));
  const moonMesh = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(2.8, 24, 24)), moonMat);
  moonMesh.position.set(-14, 24, -68);
  group.add(moonMesh);

  // Moon soft halo
  const moonHalo = new THREE.Sprite(
    trackMat(
      new THREE.SpriteMaterial({
        map: tex.softGlowSprite,
        color: '#889cff',
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
        fog: false,
      }),
    ),
  );
  moonHalo.position.copy(moonMesh.position);
  moonHalo.scale.set(16, 16, 1);
  group.add(moonHalo);

  // Warm morning sun orb (Shots 20-21)
  const sunMat = trackMat(new THREE.MeshBasicMaterial({ color: '#fff1b5', fog: false }));
  const sunMesh = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(5.2, 24, 24)), sunMat);
  sunMesh.position.set(12, 16, -72);
  sunMesh.visible = false;
  group.add(sunMesh);

  const sunHalo = new THREE.Sprite(
    trackMat(
      new THREE.SpriteMaterial({
        map: tex.softGlowSprite,
        color: '#ffe299',
        transparent: true,
        opacity: 0.58,
        depthWrite: false,
        fog: false,
      }),
    ),
  );
  sunHalo.position.copy(sunMesh.position);
  sunHalo.scale.set(34, 34, 1);
  sunHalo.visible = false;
  group.add(sunHalo);

  const starCount = 260;
  const starPos = new Float32Array(starCount * 3);
  for (let i = 0; i < starCount; i++) {
    starPos[i * 3] = (rand() - 0.5) * 90;
    starPos[i * 3 + 1] = 10 + rand() * 32;
    starPos[i * 3 + 2] = -35 - rand() * 48;
  }
  const starGeo = trackGeo(new THREE.BufferGeometry());
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
  const starMat = trackMat(
    new THREE.PointsMaterial({
      color: '#dce8ff',
      size: 0.38,
      map: tex.softGlowSprite,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      fog: false,
    }),
  );
  const starsPoints = new THREE.Points(starGeo, starMat);
  group.add(starsPoints);

  // --- Far Horizon Steeple & Silhouette Hills (prevents void cutoff!) ---
  const steepleGroup = new THREE.Group();
  steepleGroup.position.set(0, 0, -56);
  const towerMat = trackMat(new THREE.MeshStandardMaterial({ color: '#1b1b2c', roughness: 0.92 }));
  const tower = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(6.8, 13, 6.8)), towerMat);
  tower.position.y = 6.5;
  steepleGroup.add(tower);
  const spire = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(4.8, 14, 4)), towerMat);
  spire.position.y = 20;
  spire.rotation.y = Math.PI / 4;
  steepleGroup.add(spire);
  // Warm clock face glow on spire
  const clockGlow = new THREE.Mesh(
    trackGeo(new THREE.CircleGeometry(1.15, 20)),
    trackMat(new THREE.MeshBasicMaterial({ color: '#ffd98e' })),
  );
  clockGlow.position.set(0, 10.6, 3.45);
  steepleGroup.add(clockGlow);
  group.add(steepleGroup);

  // --- Half-Timbered European Houses ---
  const buildHouse = (
    x: number,
    z: number,
    side: -1 | 1,
    width: number,
    depth: number,
    plasterIdx: number,
    isHero = false,
  ): { doorPivot: THREE.Group | null; houseGroup: THREE.Group } => {
    const hGroup = new THREE.Group();
    hGroup.position.set(x, 0.08, z);
    // Face inward toward the road
    hGroup.rotation.y = side === -1 ? Math.PI / 2 : -Math.PI / 2;

    const plasterMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: tex.plasterVariants[plasterIdx % tex.plasterVariants.length],
        roughness: 0.88,
        metalness: 0.02,
      }),
    );

    const floor1H = 2.85;
    const floor2H = 2.75;

    // Stone plinth base
    const plinth = makePlinth(width + 0.16, 0.45, depth + 0.16, stonePlinthMat, trackGeo);
    hGroup.add(plinth);

    // Ground floor
    const f1 = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(width, floor1H, depth)), plasterMat);
    f1.position.y = 0.45 + floor1H / 2;
    f1.castShadow = true;
    f1.receiveShadow = true;
    hGroup.add(f1);

    // Jettied upper floor overhanging toward road (authentic medieval European silhouette!)
    const overhang = 0.32;
    const f2 = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(width + 0.24, floor2H, depth + overhang)),
      plasterMat,
    );
    f2.position.set(0, 0.45 + floor1H + floor2H / 2, overhang / 2);
    f2.castShadow = true;
    f2.receiveShadow = true;
    hGroup.add(f2);

    // Oak beam band separating stories
    const beam = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(width + 0.38, 0.2, depth + overhang + 0.14)),
      darkWoodMat,
    );
    beam.position.set(0, 0.45 + floor1H, overhang / 2);
    beam.castShadow = true;
    hGroup.add(beam);

    // Steep pitched gable roof
    const roofPeak = 2.95;
    const roofShape = new THREE.Shape();
    const hw = width / 2 + 0.42;
    roofShape.moveTo(-hw, 0);
    roofShape.lineTo(0, roofPeak);
    roofShape.lineTo(hw, 0);
    roofShape.closePath();
    const roofGeo = trackGeo(
      new THREE.ExtrudeGeometry(roofShape, {
        depth: depth + overhang + 0.72,
        bevelEnabled: false,
      }),
    );
    roofGeo.translate(0, 0, -(depth + overhang + 0.72) / 2);
    const roof = new THREE.Mesh(roofGeo, roofMat);
    roof.position.set(0, 0.45 + floor1H + floor2H, overhang / 2);
    roof.castShadow = true;
    roof.receiveShadow = true;
    hGroup.add(roof);

    // Chimney
    const chimney = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.75, 1.85, 0.75)), stonePlinthMat);
    chimney.position.set(width * 0.22, 0.45 + floor1H + floor2H + 1.8, -0.3);
    chimney.castShadow = true;
    hGroup.add(chimney);

    // Helper: recessed framed mullioned window + wooden shutters + flower box
    const addWindow = (wx: number, wy: number, wz: number, litMode: 'warm' | 'dim' | 'dark') => {
      const wTex =
        litMode === 'warm' ? tex.windowLitWarm : litMode === 'dim' ? tex.windowLitDim : tex.windowDark;
      const paneMat = trackMat(
        litMode === 'warm'
          ? new THREE.MeshBasicMaterial({ map: wTex })
          : new THREE.MeshStandardMaterial({ map: wTex, roughness: 0.25, metalness: 0.2 }),
      );
      const frame = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.12, 1.42, 0.14)), darkWoodMat);
      frame.position.set(wx, wy, wz);
      hGroup.add(frame);

      const pane = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(0.92, 1.2)), paneMat);
      pane.position.set(wx, wy, wz + 0.08);
      hGroup.add(pane);

      // Shutters
      const shutterL = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.28, 1.38, 0.08)), fenceMat);
      shutterL.position.set(wx - 0.68, wy, wz + 0.03);
      hGroup.add(shutterL);
      const shutterR = shutterL.clone();
      shutterR.position.x = wx + 0.68;
      hGroup.add(shutterR);

      // Flower box under window
      const box = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.18, 0.22, 0.28)), darkWoodMat);
      box.position.set(wx, wy - 0.78, wz + 0.14);
      hGroup.add(box);
      const bloomMat = trackMat(
        new THREE.MeshStandardMaterial({
          color: rand() > 0.5 ? '#e695b5' : '#d65d82',
          roughness: 0.85,
        }),
      );
      const blooms = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.04, 0.18, 0.22)), bloomMat);
      blooms.position.set(wx, wy - 0.62, wz + 0.14);
      hGroup.add(blooms);
    };

    // Upper floor windows
    addWindow(-width * 0.26, 0.45 + floor1H + 1.35, depth / 2 + overhang + 0.02, rand() > 0.28 ? 'warm' : 'dim');
    addWindow(width * 0.26, 0.45 + floor1H + 1.35, depth / 2 + overhang + 0.02, rand() > 0.45 ? 'warm' : 'dark');

    // Ground floor doorway + warm porch lantern
    const doorX = isHero ? -0.9 : width * 0.2;
    const doorFrame = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.38, 2.28, 0.24)), darkWoodMat);
    doorFrame.position.set(doorX, 1.54, depth / 2 + 0.05);
    hGroup.add(doorFrame);

    // Stone doorstep(s)
    const step = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.78, 0.22, 0.65)), stonePlinthMat);
    step.position.set(doorX, 0.11, depth / 2 + 0.36);
    step.receiveShadow = true;
    hGroup.add(step);

    // Hinged door pivot
    let doorPivot: THREE.Group | null = null;
    if (isHero) {
      // Warm interior glow visible behind the oak door when it swings open
      const foyerBack = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(1.1, 2.1)), heroDoorGlowMat);
      foyerBack.position.set(doorX, 1.48, depth / 2 + 0.035);
      hGroup.add(foyerBack);

      // Doorway light spill across porch & sidewalk
      const spill = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(2.8, 3.6)), heroDoorSpillMat);
      spill.rotation.x = -Math.PI / 2;
      spill.position.set(doorX, 0.03, depth / 2 + 1.85);
      hGroup.add(spill);

      // Hanging porch beacon lantern beside door frame
      const pLantern = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.18, 0.24, 0.18)),
        trackMat(new THREE.MeshBasicMaterial({ color: '#ffd98a' })),
      );
      pLantern.position.set(doorX + 0.88, 2.12, depth / 2 + 0.24);
      hGroup.add(pLantern);
      const pCap = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.16, 0.12, 4)), ironMat);
      pCap.position.set(doorX + 0.88, 2.28, depth / 2 + 0.24);
      pCap.rotation.y = Math.PI / 4;
      hGroup.add(pCap);

      doorPivot = new THREE.Group();
      doorPivot.position.set(doorX - 0.54, 1.48, depth / 2 + 0.1);
      const dMesh = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.08, 2.08, 0.12)), oakDoorMat);
      dMesh.position.set(0.54, 0, 0);
      dMesh.castShadow = true;
      doorPivot.add(dMesh);
      const knob = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.065, 10, 10)), brassMat);
      knob.position.set(0.95, -0.05, 0.09);
      doorPivot.add(knob);
      hGroup.add(doorPivot);
    } else {
      const door = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.1, 2.08, 0.14)), oakDoorMat);
      door.position.set(doorX, 1.48, depth / 2 + 0.08);
      hGroup.add(door);
      const knob = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.055, 8, 8)), brassMat);
      knob.position.set(doorX + 0.38, 1.42, depth / 2 + 0.17);
      hGroup.add(knob);
    }

    // Ground floor window
    const gfWinX = isHero ? 1.1 : -width * 0.24;
    addWindow(gfWinX, 1.82, depth / 2 + 0.02, isHero ? 'warm' : rand() > 0.32 ? 'warm' : 'dim');

    // Small awning above hero door
    if (isHero) {
      const awning = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.1, 0.14, 1.15)), roofMat);
      awning.position.set(doorX, 2.75, depth / 2 + 0.48);
      awning.rotation.x = 0.26;
      awning.castShadow = true;
      hGroup.add(awning);
    }

    group.add(hGroup);
    return { doorPivot, houseGroup: hGroup };
  };

  let heroDoorPivot: THREE.Group = new THREE.Group();
  let heroHouseGroup: THREE.Group | null = null;
  const houseSlots = [
    { z: 5, w: 6.4, d: 5.0 },
    { z: -2.4, w: 6.0, d: 4.8 },
    { z: -10.0, w: 6.4, d: 5.0 },
    { z: -18.0, w: 6.8, d: 5.4, heroRight: true },
    { z: -26.2, w: 6.2, d: 5.0 },
    { z: -34.2, w: 6.6, d: 5.2 },
    { z: -42.5, w: 7.0, d: 5.2 },
  ];

  houseSlots.forEach((slot, idx) => {
    buildHouse(-8.4, slot.z, -1, slot.w, slot.d, idx, false);
    const res = buildHouse(8.4, slot.z, 1, slot.w, slot.d, idx + 2, Boolean(slot.heroRight));
    if (res.doorPivot) {
      heroDoorPivot = res.doorPivot;
      heroHouseGroup = res.houseGroup;
    }
  });

  // --- Furnished Interior Foyer (visible during Shots 15-17 looking straight through window onto street!) ---
  const foyerGroup = new THREE.Group();
  foyerGroup.visible = false;
  const foyerWallMat = trackMat(new THREE.MeshStandardMaterial({ color: '#3b3342', roughness: 0.9 }));
  const foyerTrimMat = trackMat(new THREE.MeshStandardMaterial({ color: '#261b18', roughness: 0.82 }));
  const foyerFloorMat = trackMat(new THREE.MeshStandardMaterial({ map: tex.woodFenceMap, roughness: 0.68 }));
  const rugMat = trackMat(new THREE.MeshStandardMaterial({ color: '#5c2432', roughness: 0.95 }));
  const curtainMat = trackMat(new THREE.MeshStandardMaterial({ color: '#472838', roughness: 0.92 }));
  const glassPaneMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#a8c2e6',
      transparent: true,
      opacity: 0.14,
      roughness: 0.12,
      metalness: 0.1,
      depthWrite: false,
    }),
  );

  // Floor & rug (flush at y=0.08)
  const fFloor = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(3.8, 0.12, 4.9)), foyerFloorMat);
  fFloor.position.set(7.6, 0.02, -18.0);
  fFloor.receiveShadow = true;
  foyerGroup.add(fFloor);
  const fRug = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(2.1, 2.8)), rugMat);
  fRug.rotation.x = -Math.PI / 2;
  fRug.position.set(7.2, 0.095, -18.0);
  foyerGroup.add(fRug);

  // Side walls & ceiling
  const fSideL = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(3.8, 3.1, 0.16)), foyerWallMat);
  fSideL.position.set(7.6, 1.62, -15.6);
  foyerGroup.add(fSideL);
  const fSideR = fSideL.clone();
  fSideR.position.z = -20.4;
  foyerGroup.add(fSideR);
  const fCeil = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(3.8, 0.16, 4.9)), foyerTrimMat);
  fCeil.position.set(7.6, 3.18, -18.0);
  foyerGroup.add(fCeil);

  // Front wall facing -X with REAL see-through mullioned window opening (z: -19.0..-16.6, y: 1.0..2.38)
  const fwBot = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.18, 0.96, 4.9)), foyerWallMat);
  fwBot.position.set(5.74, 0.56, -18.0);
  foyerGroup.add(fwBot);
  const fwTop = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.18, 0.8, 4.9)), foyerWallMat);
  fwTop.position.set(5.74, 2.78, -18.0);
  foyerGroup.add(fwTop);
  const fwLeft = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.18, 1.38, 1.05)), foyerWallMat);
  fwLeft.position.set(5.74, 1.71, -16.08);
  foyerGroup.add(fwLeft);
  const fwRight = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.18, 1.38, 1.45)), foyerWallMat);
  fwRight.position.set(5.74, 1.71, -19.7);
  foyerGroup.add(fwRight);

  // Window frame, mullions, thin glass & side curtains
  const winGlass = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(2.38, 1.38)), glassPaneMat);
  winGlass.rotation.y = -Math.PI / 2;
  winGlass.position.set(5.74, 1.71, -17.8);
  foyerGroup.add(winGlass);
  const mullionV = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.08, 1.42, 0.08)), foyerTrimMat);
  mullionV.position.set(5.74, 1.71, -17.8);
  foyerGroup.add(mullionV);
  const mullionH = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.08, 0.08, 2.42)), foyerTrimMat);
  mullionH.position.set(5.74, 1.74, -17.8);
  foyerGroup.add(mullionH);
  const sill = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.32, 0.1, 2.58)), foyerTrimMat);
  sill.position.set(5.82, 1.04, -17.8);
  foyerGroup.add(sill);
  const curtL = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.18, 1.72, 0.42)), curtainMat);
  curtL.position.set(5.86, 1.7, -16.65);
  foyerGroup.add(curtL);
  const curtR = curtL.clone();
  curtR.position.z = -18.92;
  foyerGroup.add(curtR);

  // Cozy console table beside window
  const cTable = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.55, 0.78, 1.2)), foyerTrimMat);
  cTable.position.set(6.2, 0.47, -16.3);
  foyerGroup.add(cTable);
  const tLamp = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.14, 0.22, 0.28, 10)),
    trackMat(new THREE.MeshBasicMaterial({ color: '#ffd996' })),
  );
  tLamp.position.set(6.2, 1.08, -16.3);
  foyerGroup.add(tLamp);

  group.add(foyerGroup);

  const setInteriorMode = (active: boolean) => {
    foyerGroup.visible = active;
    if (heroHouseGroup) heroHouseGroup.visible = !active;
  };

  // --- Wooden picket & wrought-iron garden fences along sidewalks ---
  const addFenceRun = (side: -1 | 1, zStart: number, zEnd: number, wrought: boolean) => {
    const len = Math.abs(zEnd - zStart);
    const zMid = (zStart + zEnd) / 2;
    const xPos = side * 5.2;
    if (wrought) {
      const railTop = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.08, 0.08, len)), ironMat);
      railTop.position.set(xPos, 0.96, zMid);
      group.add(railTop);
      const railBot = railTop.clone();
      railBot.position.y = 0.24;
      group.add(railBot);
      const pickets = Math.max(4, Math.floor(len / 0.42));
      for (let i = 0; i <= pickets; i++) {
        const pz = zStart - (i / pickets) * len;
        const bar = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.025, 0.025, 1.02, 6)), ironMat);
        bar.position.set(xPos, 0.56, pz);
        bar.castShadow = true;
        group.add(bar);
      }
    } else {
      const panel = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.14, 0.88, len)), fenceMat);
      panel.position.set(xPos, 0.5, zMid);
      panel.castShadow = true;
      panel.receiveShadow = true;
      group.add(panel);
    }
  };
  addFenceRun(-1, 2.0, -5.8, false);
  addFenceRun(-1, -7.8, -14.2, true);
  addFenceRun(1, 2.0, -5.2, true);
  addFenceRun(1, -7.5, -14.2, false);

  // --- Curfew rule sign & Lantern Lane street sign ---
  const signPostGroup = new THREE.Group();
  signPostGroup.position.set(2.95, 0.08, -7.9);
  signPostGroup.rotation.y = -0.35;
  const postMesh = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.07, 0.09, 2.3, 10)), ironMat);
  postMesh.position.y = 1.15;
  postMesh.castShadow = true;
  signPostGroup.add(postMesh);
  const boardMesh = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(1.18, 0.88, 0.08)),
    [
      darkWoodMat,
      darkWoodMat,
      darkWoodMat,
      darkWoodMat,
      trackMat(new THREE.MeshStandardMaterial({ map: tex.ruleSignMap, roughness: 0.65 })),
      darkWoodMat,
    ],
  );
  boardMesh.position.set(0, 1.88, 0.06);
  boardMesh.castShadow = true;
  signPostGroup.add(boardMesh);
  group.add(signPostGroup);

  const streetSignGroup = new THREE.Group();
  streetSignGroup.position.set(-2.95, 0.08, -1.6);
  const sPost = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.055, 0.07, 2.8, 8)), ironMat);
  sPost.position.y = 1.4;
  streetSignGroup.add(sPost);
  const sBoard = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(1.05, 0.34, 0.06)),
    [
      ironMat,
      ironMat,
      ironMat,
      ironMat,
      trackMat(new THREE.MeshStandardMaterial({ map: tex.streetSignMap, roughness: 0.5 })),
      ironMat,
    ],
  );
  sBoard.position.set(0.5, 2.48, 0);
  streetSignGroup.add(sBoard);
  group.add(streetSignGroup);

  // Small park bench & barrels for street richness
  const bench = new THREE.Group();
  bench.position.set(3.95, 0.08, -6.3);
  bench.rotation.y = -Math.PI / 2;
  const seat = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.65, 0.1, 0.55)), darkWoodMat);
  seat.position.y = 0.46;
  seat.castShadow = true;
  bench.add(seat);
  const back = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.65, 0.48, 0.08)), darkWoodMat);
  back.position.set(0, 0.78, -0.22);
  back.castShadow = true;
  bench.add(back);
  for (const bx of [-0.68, 0.68]) {
    const leg = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.1, 0.46, 0.48)), ironMat);
    leg.position.set(bx, 0.23, 0);
    bench.add(leg);
  }
  group.add(bench);

  // --- Pink Cherry Blossom Trees (composite trunks + InstancedMesh blossom puffs) ---
  const blossomInstanced: THREE.InstancedMesh[] = [];
  const treeCoords: Array<[number, number, number]> = [
    [-4.35, -3.5, 1.0],
    [4.45, -1.2, 0.92],
    [-4.45, -12.8, 1.08],
    [4.35, -13.6, 0.95],
    [-4.35, -23.0, 1.04],
    [4.4, -29.0, 0.98],
    [-4.4, -36.0, 1.1],
  ];

  const blossomGeo = trackGeo(new THREE.IcosahedronGeometry(0.52, 1));
  const blossomMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.85,
      metalness: 0.0,
      emissive: '#421a2d',
      emissiveIntensity: 0.35,
    }),
  );
  const puffCountPerTree = 22;
  const totalPuffs = treeCoords.length * puffCountPerTree;
  const blossomMesh = new THREE.InstancedMesh(blossomGeo, blossomMat, totalPuffs);
  blossomMesh.castShadow = !isSoftwareGl;
  blossomMesh.receiveShadow = true;
  const dummy = new THREE.Object3D();
  const cTmp = new THREE.Color();
  let puffIdx = 0;

  treeCoords.forEach(([tx, tz, sc]) => {
    const tGroup = new THREE.Group();
    tGroup.position.set(tx, 0.08, tz);
    const trunk = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.14 * sc, 0.28 * sc, 2.7 * sc, 9)), trunkMat);
    trunk.position.y = 1.35 * sc;
    trunk.rotation.z = (rand() - 0.5) * 0.1;
    trunk.castShadow = true;
    tGroup.add(trunk);

    // Secondary branches
    for (let b = 0; b < 3; b++) {
      const ang = (b / 3) * Math.PI * 2 + rand() * 0.8;
      const br = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.06 * sc, 0.12 * sc, 1.55 * sc, 7)), trunkMat);
      br.position.set(Math.cos(ang) * 0.45 * sc, 2.7 * sc, Math.sin(ang) * 0.45 * sc);
      br.rotation.z = -Math.cos(ang) * 0.52;
      br.rotation.x = Math.sin(ang) * 0.52;
      br.castShadow = true;
      tGroup.add(br);
    }
    group.add(tGroup);

    // Instanced pink blossom canopy
    for (let p = 0; p < puffCountPerTree; p++) {
      const a = rand() * Math.PI * 2;
      const rad = 0.25 + rand() * 1.45;
      const hOff = 2.65 + rand() * 1.55;
      dummy.position.set(tx + Math.cos(a) * rad * sc, 0.08 + hOff * sc, tz + Math.sin(a) * rad * sc);
      const ps = (0.72 + rand() * 0.58) * sc;
      dummy.scale.set(ps, ps * 0.78, ps);
      dummy.rotation.set(rand() * Math.PI, rand() * Math.PI, rand() * Math.PI);
      dummy.updateMatrix();
      blossomMesh.setMatrixAt(puffIdx, dummy.matrix);

      // Subtle pink/rose/peach tint variation
      const hue = 0.92 + (rand() - 0.5) * 0.05;
      const sat = 0.48 + rand() * 0.22;
      const lit = 0.68 + rand() * 0.18;
      cTmp.setHSL(hue, sat, lit);
      blossomMesh.setColorAt(puffIdx, cTmp);
      puffIdx++;
    }
  });
  blossomMesh.instanceMatrix.needsUpdate = true;
  if (blossomMesh.instanceColor) blossomMesh.instanceColor.needsUpdate = true;
  blossomMesh.computeBoundingSphere();
  group.add(blossomMesh);
  blossomInstanced.push(blossomMesh);

  // --- Composite Multi-Part Cast-Iron Streetlamps ---
  const lampSpecs: Array<{ x: number; z: number; side: -1 | 1; realLight: boolean }> = [
    { x: -2.9, z: 1.5, side: -1, realLight: false },
    { x: 2.9, z: -2.6, side: 1, realLight: true },
    { x: -2.9, z: -8.8, side: -1, realLight: true },
    { x: 2.9, z: -15.2, side: 1, realLight: true },
    { x: -2.9, z: -22.2, side: -1, realLight: false },
    { x: 2.9, z: -29.8, side: 1, realLight: false },
    { x: -2.9, z: -37.2, side: -1, realLight: false },
  ];

  const lamps: StreetLampHandle[] = lampSpecs.map(({ x, z, side, realLight }) => {
    const lGroup = new THREE.Group();
    lGroup.position.set(x, 0.08, z);

    // Octagonal plinth & fluted post
    const plinth = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.22, 0.3, 0.52, 8)), ironMat);
    plinth.position.y = 0.26;
    plinth.castShadow = true;
    lGroup.add(plinth);

    const pole = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.065, 0.1, 3.85, 10)), ironMat);
    pole.position.y = 2.42;
    pole.castShadow = true;
    lGroup.add(pole);

    // Ornate arm extending over road
    const armDir = -side;
    const arm = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.75, 0.08, 0.08)), ironMat);
    arm.position.set(armDir * 0.36, 4.22, 0);
    lGroup.add(arm);

    const lanternX = armDir * 0.68;
    const lanternY = 3.92;

    // Lantern cap & base cage
    const cap = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.28, 0.26, 6)), ironMat);
    cap.position.set(lanternX, lanternY + 0.28, 0);
    lGroup.add(cap);

    const cageBot = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.18, 0.09, 0.14, 6)), ironMat);
    cageBot.position.set(lanternX, lanternY - 0.22, 0);
    lGroup.add(cageBot);

    const glassMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: '#ffe09c',
        transparent: true,
        opacity: 0.92,
      }),
    );
    const glass = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.2, 0.15, 0.36, 6)), glassMat);
    glass.position.set(lanternX, lanternY, 0);
    lGroup.add(glass);

    const bulbMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#fff4d4',
        emissive: '#ffbc5e',
        emissiveIntensity: 2.2,
        roughness: 0.2,
      }),
    );
    const bulb = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.11, 10, 10)), bulbMat);
    bulb.position.set(lanternX, lanternY, 0);
    lGroup.add(bulb);

    // Volumetric soft light cone
    const coneMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: '#ffc675',
        transparent: true,
        opacity: 0.085,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
      }),
    );
    const cone = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(2.15, 3.85, 20, 1, true)), coneMat);
    cone.position.set(lanternX, 1.9, 0);
    lGroup.add(cone);

    // Soft glowing light pool on cobblestone
    const poolMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: tex.groundPoolMap,
        color: '#ffc678',
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    const pool = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(4.8, 4.8)), poolMat);
    pool.rotation.x = -Math.PI / 2;
    pool.position.set(lanternX, -0.055, 0); // flush above road y=0 (since lamp group is y=0.08)
    lGroup.add(pool);

    // Expanding warning pulse ring on cobblestone when blinking
    const ringMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: tex.glowRingMap,
        color: '#ff4242',
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    const ringMesh = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(2.0, 2.0)), ringMat);
    ringMesh.rotation.x = -Math.PI / 2;
    ringMesh.position.set(lanternX, -0.045, 0);
    lGroup.add(ringMesh);

    let pointLight: THREE.PointLight | null = null;
    if (realLight) {
      pointLight = new THREE.PointLight('#ffbd69', 9.5, 13.5, 1.7);
      pointLight.position.set(lanternX, lanternY - 0.15, 0);
      lGroup.add(pointLight);
    }

    group.add(lGroup);

    return {
      group: lGroup,
      x: x + lanternX,
      z,
      side,
      bulbMat,
      glassMat,
      poolMat,
      coneMat,
      ringMesh,
      ringMat,
      pointLight,
      setState: ({ intensity, colorHex, ringProgress, ringColorHex }) => {
        const clamped = Math.max(0, intensity);
        bulbMat.emissive.setHex(colorHex);
        bulbMat.emissiveIntensity = clamped * 2.5;
        glassMat.color.setHex(colorHex);
        glassMat.opacity = clamped > 0.05 ? Math.min(0.95, 0.25 + clamped * 0.7) : 0.16;
        poolMat.color.setHex(colorHex);
        poolMat.opacity = Math.min(0.68, clamped * 0.44);
        coneMat.color.setHex(colorHex);
        coneMat.opacity = Math.min(0.22, clamped * 0.085);
        if (pointLight) {
          pointLight.color.setHex(colorHex);
          pointLight.intensity = clamped * 9.5;
        }
        if (ringProgress > 0.001 && ringProgress < 0.999) {
          const s = 0.75 + ringProgress * 4.4;
          ringMesh.scale.set(s, s, 1);
          ringMat.color.setHex(ringColorHex);
          ringMat.opacity = (1 - ringProgress) * (1 - ringProgress) * 0.78;
          ringMesh.visible = true;
        } else {
          ringMesh.visible = false;
        }
      },
    };
  });

  // --- Reusable glowing footstep/warning mark pool (blooms when foot lands, then fades!) ---
  const footMarks: FootMarkHandle[] = [];
  for (let i = 0; i < 16; i++) {
    const mat = trackMat(
      new THREE.MeshBasicMaterial({
        map: tex.glowRingMap,
        color: '#ffd97a',
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    const mesh = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(0.65, 0.65)), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = 0.025;
    mesh.visible = false;
    group.add(mesh);
    footMarks.push({ mesh, mat });
  }

  // --- Floating night dust particles ---
  const dustCount = 180;
  const dustBase = new Float32Array(dustCount * 3);
  const dustPos = new Float32Array(dustCount * 3);
  for (let i = 0; i < dustCount; i++) {
    dustBase[i * 3] = (rand() - 0.5) * 14;
    dustBase[i * 3 + 1] = 0.4 + rand() * 5.2;
    dustBase[i * 3 + 2] = 6 - rand() * 44;
    dustPos[i * 3] = dustBase[i * 3];
    dustPos[i * 3 + 1] = dustBase[i * 3 + 1];
    dustPos[i * 3 + 2] = dustBase[i * 3 + 2];
  }
  const dustGeo = trackGeo(new THREE.BufferGeometry());
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
  const dustMat = trackMat(
    new THREE.PointsMaterial({
      color: '#ffd99e',
      size: 0.14,
      map: tex.softGlowSprite,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  const dustPoints = new THREE.Points(dustGeo, dustMat);
  group.add(dustPoints);

  // --- Drifting pink blossom petals ---
  const petalCount = 85;
  const petalBase = new Float32Array(petalCount * 3);
  const petalPos = new Float32Array(petalCount * 3);
  for (let i = 0; i < petalCount; i++) {
    petalBase[i * 3] = (rand() - 0.5) * 11;
    petalBase[i * 3 + 1] = 0.3 + rand() * 5.0;
    petalBase[i * 3 + 2] = 5 - rand() * 38;
  }
  const petalGeo = trackGeo(new THREE.BufferGeometry());
  petalGeo.setAttribute('position', new THREE.BufferAttribute(petalPos, 3));
  const petalMat = trackMat(
    new THREE.PointsMaterial({
      color: '#ffb7cf',
      size: 0.16,
      map: tex.softGlowSprite,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    }),
  );
  const petalPoints = new THREE.Points(petalGeo, petalMat);
  group.add(petalPoints);

  const updateAmbient = (t: number, dangerAmount: number, morningAmount: number) => {
    // Deterministic floating dust motion
    const dAttr = dustPoints.geometry.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < dustCount; i++) {
      const bx = dustBase[i * 3];
      const by = dustBase[i * 3 + 1];
      const bz = dustBase[i * 3 + 2];
      dAttr.setXYZ(
        i,
        bx + Math.sin(t * 0.42 + i * 0.7) * 0.35,
        by + Math.sin(t * 0.31 + i * 1.1) * 0.22,
        bz + Math.cos(t * 0.25 + i * 0.5) * 0.28,
      );
    }
    dAttr.needsUpdate = true;
    dustMat.color.setHex(dangerAmount > 0.35 ? 0xff7b7b : morningAmount > 0.5 ? 0xfff5d6 : 0xffd99e);

    // Deterministic drifting pink petals
    const pAttr = petalPoints.geometry.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < petalCount; i++) {
      const bx = petalBase[i * 3];
      const by = petalBase[i * 3 + 1];
      const bz = petalBase[i * 3 + 2];
      const fall = ((by - t * (0.28 + (i % 5) * 0.04)) % 5.2 + 5.2) % 5.2;
      pAttr.setXYZ(
        i,
        bx + Math.sin(t * 0.7 + i * 0.9) * 0.55,
        fall + 0.12,
        bz + Math.cos(t * 0.55 + i * 0.4) * 0.35,
      );
    }
    pAttr.needsUpdate = true;

    // Stars & moon fade in morning; morning sun rises!
    starMat.opacity = Math.max(0, (1 - morningAmount * 1.4) * (0.72 + Math.sin(t * 1.2) * 0.08));
    moonMesh.visible = morningAmount < 0.72;
    moonHalo.visible = morningAmount < 0.72;
    sunMesh.visible = morningAmount > 0.25;
    sunHalo.visible = morningAmount > 0.25;
    sunMesh.position.y = 11 + morningAmount * 9;
    sunHalo.position.copy(sunMesh.position);
  };

  return {
    group,
    lamps,
    heroDoorPivot,
    blossomInstanced,
    petalPoints,
    dustPoints,
    footMarks,
    starsPoints,
    moonMesh,
    heroDoorGlowMat,
    heroDoorSpillMat,
    heroPorchLight,
    setInteriorMode,
    updateAmbient,
    dispose: () => {
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}

import * as THREE from 'three';
import { mulberry32 } from '../story/math';
import type { ExpressionType } from '../story/scenes';

export interface TextureLibrary {
  cobbleMap: THREE.CanvasTexture;
  cobbleBump: THREE.CanvasTexture;
  cobbleRough: THREE.CanvasTexture;
  sidewalkMap: THREE.CanvasTexture;
  roofMap: THREE.CanvasTexture;
  plasterVariants: THREE.CanvasTexture[];
  windowLitWarm: THREE.CanvasTexture;
  windowLitDim: THREE.CanvasTexture;
  windowDark: THREE.CanvasTexture;
  woodFenceMap: THREE.CanvasTexture;
  ruleSignMap: THREE.CanvasTexture;
  streetSignMap: THREE.CanvasTexture;
  softGlowSprite: THREE.CanvasTexture;
  shadowDiscMap: THREE.CanvasTexture;
  groundPoolMap: THREE.CanvasTexture;
  glowRingMap: THREE.CanvasTexture;
  dispose: () => void;
}

function finalizeColorTex(
  canvas: HTMLCanvasElement,
  repeatX = 1,
  repeatY = 1,
  maxAnisotropy = 4,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

function finalizeDataTex(
  canvas: HTMLCanvasElement,
  repeatX = 1,
  repeatY = 1,
  maxAnisotropy = 4,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

function createCobblestoneTextures(maxAniso: number) {
  const size = 512;
  const colorC = document.createElement('canvas');
  const bumpC = document.createElement('canvas');
  const roughC = document.createElement('canvas');
  colorC.width = bumpC.width = roughC.width = size;
  colorC.height = bumpC.height = roughC.height = size;
  const cctx = colorC.getContext('2d')!;
  const bctx = bumpC.getContext('2d')!;
  const rctx = roughC.getContext('2d')!;

  // Damp mortar base
  cctx.fillStyle = '#1b1d28';
  cctx.fillRect(0, 0, size, size);
  bctx.fillStyle = '#181818';
  bctx.fillRect(0, 0, size, size);
  rctx.fillStyle = '#999999';
  rctx.fillRect(0, 0, size, size);

  const rand = mulberry32(101);
  const rows = 12;
  const rowH = size / rows;
  for (let r = 0; r < rows; r++) {
    const cols = 8;
    const baseW = size / cols;
    const offset = r % 2 === 0 ? 0 : baseW * 0.5;
    for (let c = -1; c <= cols; c++) {
      const jitterW = (rand() - 0.5) * 6;
      const x = c * baseW + offset + 3;
      const y = r * rowH + 3;
      const w = baseW - 6 + jitterW;
      const h = rowH - 6;

      // Rich night slate / blue-grey stone tones
      const l = 38 + rand() * 24;
      const bShift = rand() * 14;
      const rCol = Math.round(l + (rand() - 0.5) * 8);
      const gCol = Math.round(l + 3 + (rand() - 0.5) * 6);
      const bCol = Math.round(l + 14 + bShift);

      const drawRounded = (ctx: CanvasRenderingContext2D, rad: number) => {
        ctx.beginPath();
        ctx.moveTo(x + rad, y);
        ctx.lineTo(x + w - rad, y);
        ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
        ctx.lineTo(x + w, y + h - rad);
        ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
        ctx.lineTo(x + rad, y + h);
        ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
        ctx.lineTo(x, y + rad);
        ctx.quadraticCurveTo(x, y, x + rad, y);
        ctx.closePath();
      };

      drawRounded(cctx, 6);
      const grad = cctx.createLinearGradient(x, y, x, y + h);
      grad.addColorStop(0, `rgb(${rCol + 8},${gCol + 8},${bCol + 10})`);
      grad.addColorStop(1, `rgb(${Math.max(12, rCol - 8)},${Math.max(12, gCol - 8)},${Math.max(18, bCol - 6)})`);
      cctx.fillStyle = grad;
      cctx.fill();

      // Subtle bevel highlight
      cctx.strokeStyle = `rgba(190,200,235,${0.06 + rand() * 0.08})`;
      cctx.lineWidth = 1.5;
      cctx.stroke();

      // Bump height
      const bv = Math.round(165 + rand() * 65);
      drawRounded(bctx, 6);
      bctx.fillStyle = `rgb(${bv},${bv},${bv})`;
      bctx.fill();

      // Damp patches: lower roughness on glossy night cobbles
      const wet = rand() > 0.62 ? 0.34 : 0.72 + rand() * 0.2;
      const rv = Math.round(wet * 255);
      drawRounded(rctx, 6);
      rctx.fillStyle = `rgb(${rv},${rv},${rv})`;
      rctx.fill();
    }
  }

  return {
    cobbleMap: finalizeColorTex(colorC, 2.2, 16, maxAniso),
    cobbleBump: finalizeDataTex(bumpC, 2.2, 16, maxAniso),
    cobbleRough: finalizeDataTex(roughC, 2.2, 16, maxAniso),
  };
}

function createSidewalkTex(maxAniso: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#252633';
  ctx.fillRect(0, 0, 256, 256);
  const rand = mulberry32(202);
  const rows = 4;
  const cols = 4;
  for (let r = 0; r < rows; r++) {
    for (let col = 0; col < cols; col++) {
      const off = r % 2 === 0 ? 0 : 32;
      const x = (col * 64 + off) % 256;
      const y = r * 64;
      const v = 56 + rand() * 18;
      ctx.fillStyle = `rgb(${Math.round(v)},${Math.round(v + 2)},${Math.round(v + 12)})`;
      ctx.fillRect(x + 2, y + 2, 60, 60);
      ctx.strokeStyle = 'rgba(255,255,255,0.06)';
      ctx.strokeRect(x + 3, y + 3, 58, 58);
    }
  }
  return finalizeColorTex(c, 1.2, 18, maxAniso);
}

function createRoofTex(maxAniso: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#1d192b';
  ctx.fillRect(0, 0, 256, 256);
  const rand = mulberry32(303);
  for (let r = 0; r < 10; r++) {
    const y = r * 26;
    const off = r % 2 === 0 ? 0 : 16;
    for (let x = -32; x < 288; x += 32) {
      const tone = 34 + rand() * 24;
      ctx.fillStyle = `rgb(${Math.round(tone + 8)},${Math.round(tone)},${Math.round(tone + 20)})`;
      ctx.beginPath();
      ctx.moveTo(x + off, y);
      ctx.lineTo(x + off + 30, y);
      ctx.lineTo(x + off + 30, y + 18);
      ctx.quadraticCurveTo(x + off + 15, y + 27, x + off, y + 18);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.45)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }
  return finalizeColorTex(c, 3, 2, maxAniso);
}

function createHalfTimberPlaster(baseHex: string, beamHex: string, seed: number, maxAniso: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 256, 256);

  // Subtle plaster grain
  const rand = mulberry32(seed);
  for (let i = 0; i < 650; i++) {
    const x = rand() * 256;
    const y = rand() * 256;
    const s = 1 + rand() * 4;
    ctx.fillStyle = rand() > 0.5 ? 'rgba(255,248,236,0.06)' : 'rgba(20,14,24,0.08)';
    ctx.fillRect(x, y, s, s);
  }

  // Dark oak framing beams
  ctx.fillStyle = beamHex;
  ctx.fillRect(0, 0, 256, 18);
  ctx.fillRect(0, 122, 256, 16);
  ctx.fillRect(0, 238, 256, 18);
  ctx.fillRect(0, 0, 16, 256);
  ctx.fillRect(120, 0, 16, 256);
  ctx.fillRect(240, 0, 16, 256);

  // Diagonal bracing
  ctx.strokeStyle = beamHex;
  ctx.lineWidth = 12;
  ctx.beginPath();
  ctx.moveTo(14, 130);
  ctx.lineTo(126, 14);
  ctx.moveTo(242, 130);
  ctx.lineTo(130, 14);
  ctx.moveTo(14, 242);
  ctx.lineTo(126, 130);
  ctx.moveTo(242, 242);
  ctx.lineTo(130, 130);
  ctx.stroke();

  // Subtle bevel shadow under horizontal beam
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  ctx.fillRect(0, 18, 256, 6);
  ctx.fillRect(0, 138, 256, 6);

  return finalizeColorTex(c, 1, 1, maxAniso);
}

function createWindowTex(lit: 'warm' | 'dim' | 'dark', maxAniso: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 160;
  const ctx = c.getContext('2d')!;
  if (lit === 'warm') {
    const g = ctx.createRadialGradient(64, 90, 10, 64, 80, 95);
    g.addColorStop(0, '#fff0b8');
    g.addColorStop(0.55, '#f2b154');
    g.addColorStop(1, '#9c5222');
    ctx.fillStyle = g;
  } else if (lit === 'dim') {
    const g = ctx.createLinearGradient(0, 0, 0, 160);
    g.addColorStop(0, '#5a6085');
    g.addColorStop(1, '#2f3554');
    ctx.fillStyle = g;
  } else {
    const g = ctx.createLinearGradient(0, 0, 0, 160);
    g.addColorStop(0, '#1a2038');
    g.addColorStop(1, '#0e1120');
    ctx.fillStyle = g;
  }
  ctx.fillRect(0, 0, 128, 160);

  // Subtle curtains on warm windows
  if (lit === 'warm') {
    ctx.fillStyle = 'rgba(90,42,32,0.42)';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(38, 0);
    ctx.quadraticCurveTo(22, 85, 8, 160);
    ctx.lineTo(0, 160);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(128, 0);
    ctx.lineTo(90, 0);
    ctx.quadraticCurveTo(106, 85, 120, 160);
    ctx.lineTo(128, 160);
    ctx.closePath();
    ctx.fill();
  }

  // Mullions
  ctx.strokeStyle = '#261a14';
  ctx.lineWidth = 10;
  ctx.strokeRect(4, 4, 120, 152);
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(64, 0);
  ctx.lineTo(64, 160);
  ctx.moveTo(0, 80);
  ctx.lineTo(128, 80);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

function createWoodFenceTex(maxAniso: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const rand = mulberry32(404);
  ctx.fillStyle = '#3a2a21';
  ctx.fillRect(0, 0, 256, 128);
  for (let i = 0; i < 8; i++) {
    const shade = 48 + Math.round(rand() * 22);
    ctx.fillStyle = `rgb(${shade + 14},${shade},${shade - 10})`;
    ctx.fillRect(i * 32 + 2, 0, 28, 128);
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    for (let g = 0; g < 6; g++) {
      ctx.fillRect(i * 32 + 4 + rand() * 20, 0, 2, 128);
    }
  }
  return finalizeColorTex(c, 2, 1, maxAniso);
}

function createSignTex(title: string, lines: string[], bg: string, border: string, maxAniso: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 384;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 512, 384);
  ctx.strokeStyle = border;
  ctx.lineWidth = 18;
  ctx.strokeRect(14, 14, 484, 356);
  ctx.strokeStyle = 'rgba(255,215,120,0.35)';
  ctx.lineWidth = 4;
  ctx.strokeRect(30, 30, 452, 324);

  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffd966';
  ctx.font = 'bold 46px Georgia, serif';
  ctx.fillText(title, 256, 98);

  ctx.fillStyle = '#f3e8d2';
  ctx.font = 'bold 34px system-ui, sans-serif';
  lines.forEach((line, idx) => {
    if (idx === lines.length - 1 && lines.length >= 3) {
      ctx.fillStyle = '#ff6b6b';
    }
    ctx.fillText(line, 256, 174 + idx * 58);
  });

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

function createRadialTex(stops: Array<[number, string]>): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(128, 128, 4, 128, 128, 124);
  for (const [pos, col] of stops) {
    g.addColorStop(pos, col);
  }
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createRingTex(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 256);
  const g = ctx.createRadialGradient(128, 128, 52, 128, 128, 124);
  g.addColorStop(0.0, 'rgba(255,255,255,0)');
  g.addColorStop(0.32, 'rgba(255,255,255,0.18)');
  g.addColorStop(0.62, 'rgba(255,255,255,0.95)');
  g.addColorStop(0.76, 'rgba(255,255,255,0.55)');
  g.addColorStop(1.0, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(128, 128, 124, 0, Math.PI * 2);
  ctx.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createTextureLibrary(maxAniso: number): TextureLibrary {
  const cobble = createCobblestoneTextures(maxAniso);
  const sidewalkMap = createSidewalkTex(maxAniso);
  const roofMap = createRoofTex(maxAniso);
  const plasterVariants = [
    createHalfTimberPlaster('#c9b8a0', '#2c1f1a', 11, maxAniso),
    createHalfTimberPlaster('#b59f88', '#251916', 22, maxAniso),
    createHalfTimberPlaster('#9ba49d', '#231c1a', 33, maxAniso),
    createHalfTimberPlaster('#bda09c', '#2a1c19', 44, maxAniso),
  ];
  const windowLitWarm = createWindowTex('warm', maxAniso);
  const windowLitDim = createWindowTex('dim', maxAniso);
  const windowDark = createWindowTex('dark', maxAniso);
  const woodFenceMap = createWoodFenceTex(maxAniso);
  const ruleSignMap = createSignTex(
    'CURFEW RULES',
    ['1 BLINK: KEEP WALKING', '2 BLINKS: DO NOT TURN', 'OUT: INSIDE BY 5'],
    '#241c1a',
    '#4f3b2e',
    maxAniso,
  );
  const streetSignMap = createSignTex(
    'LANTERN LANE',
    ['OLD QUARTER'],
    '#1f2836',
    '#4a5568',
    maxAniso,
  );
  const softGlowSprite = createRadialTex([
    [0, 'rgba(255,255,255,1)'],
    [0.35, 'rgba(255,244,214,0.6)'],
    [1, 'rgba(255,220,180,0)'],
  ]);
  const shadowDiscMap = createRadialTex([
    [0, 'rgba(4,5,12,0.82)'],
    [0.55, 'rgba(4,5,12,0.38)'],
    [1, 'rgba(4,5,12,0)'],
  ]);
  const groundPoolMap = createRadialTex([
    [0, 'rgba(255,242,200,0.88)'],
    [0.42, 'rgba(255,198,118,0.38)'],
    [0.78, 'rgba(255,170,92,0.08)'],
    [1, 'rgba(255,150,70,0)'],
  ]);
  const glowRingMap = createRingTex();

  const all: THREE.Texture[] = [
    cobble.cobbleMap,
    cobble.cobbleBump,
    cobble.cobbleRough,
    sidewalkMap,
    roofMap,
    ...plasterVariants,
    windowLitWarm,
    windowLitDim,
    windowDark,
    woodFenceMap,
    ruleSignMap,
    streetSignMap,
    softGlowSprite,
    shadowDiscMap,
    groundPoolMap,
    glowRingMap,
  ];

  return {
    cobbleMap: cobble.cobbleMap,
    cobbleBump: cobble.cobbleBump,
    cobbleRough: cobble.cobbleRough,
    sidewalkMap,
    roofMap,
    plasterVariants,
    windowLitWarm,
    windowLitDim,
    windowDark,
    woodFenceMap,
    ruleSignMap,
    streetSignMap,
    softGlowSprite,
    shadowDiscMap,
    groundPoolMap,
    glowRingMap,
    dispose: () => {
      all.forEach((t) => t.dispose());
    },
  };
}

/**
 * Dynamic classic Roblox-style face decal painter.
 * Renders crisp transparent-background vector eyes, brows, blush, glasses,
 * and mouths onto a 256x256 CanvasTexture wrapped cleanly onto the curved
 * cylindrical Roblox head with zero rectangular seam.
 */
export function drawCharacterFace(
  ctx: CanvasRenderingContext2D,
  opts: {
    skinHex: string;
    expression: ExpressionType;
    blink: number; // 0 open .. 1 closed
    mouthOpen: number; // 0 closed .. 1 open
    gazeX: number; // -1 left .. +1 right
    gazeY: number; // -1 down .. +1 up
    hasGlasses?: boolean;
    blush?: boolean;
  },
): void {
  const { expression, blink, mouthOpen, gazeX, gazeY, hasGlasses, blush } = opts;
  ctx.clearRect(0, 0, 256, 256);

  // Subtle rosy cheeks (soft classic Roblox touch)
  if (blush !== false) {
    ctx.fillStyle = 'rgba(232,110,118,0.22)';
    ctx.beginPath();
    ctx.ellipse(52, 148, 22, 11, 0, 0, Math.PI * 2);
    ctx.ellipse(204, 148, 22, 11, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  const gx = Math.max(-1, Math.min(1, gazeX)) * 11;
  const gy = -Math.max(-1, Math.min(1, gazeY)) * 6;

  // Classic Roblox vertical pill eyes (tall shiny ovals when calm, wide white sclera when scared/shocked)
  let eyeH = expression === 'shocked' ? 40 : expression === 'scared' ? 35 : expression === 'suspicious' ? 19 : 30;
  const eyeW = expression === 'shocked' ? 28 : expression === 'scared' ? 24 : 21;
  eyeH = Math.max(4, eyeH * (1 - blink * 0.92));

  const eyeY = 108;
  const leftX = 82;
  const rightX = 174;

  const drawEye = (cx: number) => {
    ctx.save();
    ctx.translate(cx, eyeY);
    if (blink > 0.72) {
      ctx.strokeStyle = '#121016';
      ctx.lineWidth = 9;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-eyeW * 0.8, 3);
      ctx.quadraticCurveTo(0, 10, eyeW * 0.8, 3);
      ctx.stroke();
      ctx.restore();
      return;
    }

    if (expression === 'shocked' || expression === 'scared') {
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.ellipse(0, 0, eyeW * 0.95, eyeH * 0.86, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#121016';
      ctx.lineWidth = 6.5;
      ctx.stroke();

      // Tiny panicked Roblox pupil
      const pr = expression === 'shocked' ? 8.5 : 10.5;
      ctx.fillStyle = '#100e15';
      ctx.beginPath();
      ctx.arc(gx * 0.72, gy * 0.72, pr, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(gx * 0.72 - 3, gy * 0.72 - 3, 3.0, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // Classic glossy black Roblox pill eye with crisp top-left highlight
      ctx.fillStyle = '#121016';
      ctx.beginPath();
      ctx.ellipse(gx * 0.62, gy * 0.5, eyeW * 0.54, eyeH * 0.68, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(gx * 0.62 - 4, gy * 0.5 - 7, 4.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(gx * 0.62 + 3.5, gy * 0.5 + 6, 2.1, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  };

  drawEye(leftX);
  drawEye(rightX);

  // Expressive curved Roblox eyebrows
  ctx.strokeStyle = '#1f1512';
  ctx.lineWidth = 9.5;
  ctx.lineCap = 'round';
  const drawBrow = (cx: number, side: -1 | 1) => {
    let yOff = -36;
    let tilt = 0;
    let arch = -6;
    if (expression === 'suspicious') {
      yOff = side === -1 ? -28 : -44;
      tilt = side === -1 ? 9 : -5;
      arch = side === -1 ? -2 : -10;
    } else if (expression === 'scared') {
      yOff = -46;
      tilt = side * -12;
      arch = -8;
    } else if (expression === 'shocked') {
      yOff = -56;
      tilt = side * -7;
      arch = -12;
    } else if (expression === 'happy') {
      yOff = -40;
      tilt = side * -3;
      arch = -10;
    }
    ctx.beginPath();
    ctx.moveTo(cx - 22, eyeY + yOff + tilt);
    ctx.quadraticCurveTo(cx, eyeY + yOff + arch, cx + 22, eyeY + yOff - tilt);
    ctx.stroke();
  };
  drawBrow(leftX, -1);
  drawBrow(rightX, 1);

  // Classic square-rim glasses for Dad silhouette
  if (hasGlasses) {
    ctx.strokeStyle = '#1c1719';
    ctx.lineWidth = 7;
    ctx.lineJoin = 'round';
    ctx.strokeRect(48, 82, 68, 52);
    ctx.strokeRect(140, 82, 68, 52);
    ctx.beginPath();
    ctx.moveTo(116, 106);
    ctx.lineTo(140, 106);
    ctx.stroke();
  }

  // Iconic clean Roblox mouth decals
  ctx.strokeStyle = '#181014';
  ctx.fillStyle = '#3d151d';
  ctx.lineWidth = 8.5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const mY = 178;
  const openH = mouthOpen * 26;

  if (expression === 'shocked') {
    ctx.beginPath();
    ctx.ellipse(128, mY + 2, 19, 23 + openH * 0.45, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#e0677a';
    ctx.beginPath();
    ctx.ellipse(128, mY + 14 + openH * 0.15, 11, 7, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (expression === 'scared') {
    ctx.beginPath();
    ctx.ellipse(128, mY + 4, 24, 12 + openH * 0.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#f5f5fa';
    ctx.fillRect(110, mY - 3, 36, 7);
    ctx.stroke();
  } else if (expression === 'happy') {
    if (openH > 5) {
      ctx.beginPath();
      ctx.arc(128, mY - 10, 32, 0.08 * Math.PI, 0.92 * Math.PI);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(102, mY - 10, 52, 9);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(128, mY - 22, 38, 0.22 * Math.PI, 0.78 * Math.PI);
      ctx.stroke();
    }
  } else if (expression === 'suspicious') {
    ctx.beginPath();
    ctx.moveTo(96, mY + 4);
    ctx.quadraticCurveTo(128, mY - 3, 156, mY - 9);
    ctx.stroke();
  } else {
    if (openH > 5) {
      ctx.beginPath();
      ctx.ellipse(128, mY, 18, 7 + openH * 0.55, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(128, mY - 28, 42, 0.3 * Math.PI, 0.7 * Math.PI);
      ctx.stroke();
    }
  }
}

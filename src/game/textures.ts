import * as THREE from 'three';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

function hash2(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function valueNoise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm(x: number, y: number, octaves = 4): number {
  let v = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    v += amp * valueNoise(x * freq, y * freq);
    freq *= 2.02;
    amp *= 0.5;
  }
  return v;
}

function heightToNormalCanvas(heightData: Float32Array, size: number, strength: number): HTMLCanvasElement {
  const [canvas, ctx] = makeCanvas(size, size);
  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const hL = heightData[y * size + xm];
      const hR = heightData[y * size + xp];
      const hD = heightData[ym * size + x];
      const hU = heightData[yp * size + x];
      let nx = (hL - hR) * strength;
      let ny = (hD - hU) * strength;
      let nz = 1.0;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;
      const idx = (y * size + x) * 4;
      d[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      d[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      d[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

function configureTexture(
  canvas: HTMLCanvasElement,
  isColor: boolean,
  anisotropy: number,
  repeatX = 1,
  repeatY = 1,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = anisotropy;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export interface BridgePBRSet {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  aoMap: THREE.CanvasTexture;
  crackEmissiveMap: THREE.CanvasTexture;
  runeStripMap: THREE.CanvasTexture;
  dispose: () => void;
}

export function createBridgePBRTextures(maxAnisotropy: number): BridgePBRSet {
  const size = 1024;
  const rand = mulberry32(1337);

  const [albC, albCtx] = makeCanvas(size, size);
  const [rghC, rghCtx] = makeCanvas(size, size);
  const [aoC, aoCtx] = makeCanvas(size, size);
  const [crkC, crkCtx] = makeCanvas(size, size);

  const albImg = albCtx.createImageData(size, size);
  const rghImg = rghCtx.createImageData(size, size);
  const aoImg = aoCtx.createImageData(size, size);
  const height = new Float32Array(size * size);

  // Chiseled basalt block layout
  const rows = 8;
  const rowH = size / rows;
  const cols = 4;
  const colW = size / cols;

  // Build base stone noise + ashlar seams
  for (let y = 0; y < size; y++) {
    const r = Math.floor(y / rowH);
    const yInRow = y - r * rowH;
    const xOffset = (r % 2) * (colW * 0.5);
    for (let x = 0; x < size; x++) {
      const xs = (x + xOffset) % size;
      const c = Math.floor(xs / colW);
      const xInCol = xs - c * colW;
      const blockId = r * 17 + c * 31;
      const blockTone = (hash2(blockId, 7.1) - 0.5) * 18;

      const edgeX = Math.min(xInCol, colW - xInCol);
      const edgeY = Math.min(yInRow, rowH - yInRow);
      const edgeDist = Math.min(edgeX, edgeY);

      const n1 = fbm((x / size) * 12, (y / size) * 12, 4);
      const n2 = fbm((x / size) * 42, (y / size) * 42, 3);
      const soot = Math.max(0, fbm((x / size) * 5 + 11.3, (y / size) * 5 + 4.7, 3) - 0.42) * 1.4;

      const mortarMask = edgeDist < 6 ? Math.max(0, 1 - edgeDist / 6) : 0;
      const bevelMask = edgeDist < 16 ? 1 - edgeDist / 16 : 0;

      // Geometric carved trim inside outer slabs
      const localU = xInCol / colW;
      const localV = yInRow / rowH;
      const frame =
        Math.abs(localU - 0.1) < 0.012 ||
        Math.abs(localU - 0.9) < 0.012 ||
        Math.abs(localV - 0.15) < 0.02 ||
        Math.abs(localV - 0.85) < 0.02;
      const carveDepth = frame && edgeDist > 12 ? 0.25 : 0;

      let h = 0.56 + (n1 - 0.5) * 0.26 + (n2 - 0.5) * 0.12 - bevelMask * 0.2 - mortarMask * 0.46 - carveDepth;
      h = Math.max(0, Math.min(1, h));
      height[y * size + x] = h;

      // Basalt color (cool charcoal with soot stains and subtle mineral flecks)
      const mineral = n2 > 0.72 ? 12 : 0;
      const base = 56 + blockTone + (n1 - 0.5) * 28 + (n2 - 0.5) * 16 - soot * 24 + mineral;
      const red = Math.max(14, Math.min(130, base * 0.96 - mortarMask * 26));
      const grn = Math.max(15, Math.min(132, base * 0.99 - mortarMask * 26));
      const blu = Math.max(18, Math.min(145, base * 1.09 - mortarMask * 24));

      const idx = (y * size + x) * 4;
      albImg.data[idx] = red;
      albImg.data[idx + 1] = grn;
      albImg.data[idx + 2] = blu;
      albImg.data[idx + 3] = 255;

      // Wet-patched stone roughness (0.34 in glossy worn patches, 0.92 in mortar/soot)
      const wetPatch = Math.max(0, fbm((x / size) * 4 + 3.2, (y / size) * 4 + 9.4, 3) - 0.56) * 1.8;
      let rgh = 0.72 + (n2 - 0.5) * 0.2 + soot * 0.18 + mortarMask * 0.24 - wetPatch * 0.42;
      rgh = Math.max(0.26, Math.min(0.98, rgh));
      const rghB = Math.round(rgh * 255);
      rghImg.data[idx] = rghB;
      rghImg.data[idx + 1] = rghB;
      rghImg.data[idx + 2] = rghB;
      rghImg.data[idx + 3] = 255;

      // Ambient occlusion
      let ao = 1.0 - mortarMask * 0.7 - bevelMask * 0.2 - carveDepth * 0.65 - soot * 0.15;
      ao = Math.max(0.18, Math.min(1, ao));
      const aoB = Math.round(ao * 255);
      aoImg.data[idx] = aoB;
      aoImg.data[idx + 1] = aoB;
      aoImg.data[idx + 2] = aoB;
      aoImg.data[idx + 3] = 255;
    }
  }

  albCtx.putImageData(albImg, 0, 0);
  rghCtx.putImageData(rghImg, 0, 0);
  aoCtx.putImageData(aoImg, 0, 0);

  // Subtle carved battle cracks on albedo + emissive molten stress-crack map
  crkCtx.fillStyle = '#000000';
  crkCtx.fillRect(0, 0, size, size);
  const drawCrack = (sx: number, sy: number, angle: number, steps: number, width: number) => {
    let x = sx;
    let y = sy;
    let a = angle;
    albCtx.beginPath();
    albCtx.moveTo(x, y);
    crkCtx.beginPath();
    crkCtx.moveTo(x, y);
    for (let i = 0; i < steps; i++) {
      a += (rand() - 0.5) * 0.85;
      const len = 10 + rand() * 18;
      x += Math.cos(a) * len;
      y += Math.sin(a) * len;
      albCtx.lineTo(x, y);
      crkCtx.lineTo(x, y);
      if (i % 5 === 2 && rand() > 0.45 && width > 1.5) {
        drawCrack(x, y, a + (rand() > 0.5 ? 0.7 : -0.7), Math.floor(steps * 0.45), width * 0.6);
      }
    }
    albCtx.strokeStyle = 'rgba(10, 11, 14, 0.78)';
    albCtx.lineWidth = width;
    albCtx.stroke();

    crkCtx.strokeStyle = 'rgba(255, 88, 16, 0.55)';
    crkCtx.lineWidth = width * 2.1;
    crkCtx.stroke();
    crkCtx.strokeStyle = 'rgba(255, 224, 130, 0.95)';
    crkCtx.lineWidth = Math.max(0.8, width * 0.65);
    crkCtx.stroke();
  };

  for (let i = 0; i < 16; i++) {
    drawCrack(rand() * size, rand() * size, rand() * Math.PI * 2, 10 + Math.floor(rand() * 14), 2.4 + rand() * 1.8);
  }

  const nrmC = heightToNormalCanvas(height, size, 5.2);

  // Recessed Dwarven angular rune strip for the Z=0 barrier
  const [rnC, rnCtx] = makeCanvas(1024, 128);
  rnCtx.clearRect(0, 0, 1024, 128);
  rnCtx.strokeStyle = '#93c5fd';
  rnCtx.lineWidth = 4;
  rnCtx.beginPath();
  rnCtx.moveTo(0, 18);
  rnCtx.lineTo(1024, 18);
  rnCtx.moveTo(0, 110);
  rnCtx.lineTo(1024, 110);
  rnCtx.stroke();

  // Angular Khazad geometric runes (repeating diamonds + vertical glyphs)
  rnCtx.lineWidth = 5;
  rnCtx.strokeStyle = '#e0f2fe';
  for (let i = 0; i < 16; i++) {
    const cx = i * 64 + 32;
    const cy = 64;
    rnCtx.beginPath();
    rnCtx.moveTo(cx, cy - 30);
    rnCtx.lineTo(cx, cy + 30);
    if (i % 3 === 0) {
      rnCtx.moveTo(cx - 18, cy - 10);
      rnCtx.lineTo(cx, cy - 28);
      rnCtx.lineTo(cx + 18, cy - 10);
      rnCtx.lineTo(cx, cy + 20);
      rnCtx.closePath();
    } else if (i % 3 === 1) {
      rnCtx.moveTo(cx - 16, cy - 22);
      rnCtx.lineTo(cx + 16, cy);
      rnCtx.lineTo(cx - 16, cy + 22);
    } else {
      rnCtx.moveTo(cx - 16, cy);
      rnCtx.lineTo(cx, cy - 22);
      rnCtx.lineTo(cx + 16, cy);
      rnCtx.moveTo(cx - 12, cy + 16);
      rnCtx.lineTo(cx + 12, cy + 16);
    }
    rnCtx.stroke();
  }

  const map = configureTexture(albC, true, maxAnisotropy, 1.5, 6);
  const normalMap = configureTexture(nrmC, false, maxAnisotropy, 1.5, 6);
  const roughnessMap = configureTexture(rghC, false, maxAnisotropy, 1.5, 6);
  const aoMap = configureTexture(aoC, false, maxAnisotropy, 1.5, 6);
  const crackEmissiveMap = configureTexture(crkC, true, maxAnisotropy, 1.5, 6);
  const runeStripMap = configureTexture(rnC, true, maxAnisotropy, 1, 1);

  return {
    map,
    normalMap,
    roughnessMap,
    aoMap,
    crackEmissiveMap,
    runeStripMap,
    dispose: () => {
      map.dispose();
      normalMap.dispose();
      roughnessMap.dispose();
      aoMap.dispose();
      crackEmissiveMap.dispose();
      runeStripMap.dispose();
    },
  };
}

export interface MaterialTexturePair {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap?: THREE.CanvasTexture;
  emissiveMap?: THREE.CanvasTexture;
  dispose: () => void;
}

export function createWizardRobeTextures(maxAnisotropy: number): MaterialTexturePair {
  const size = 512;
  const [albC, albCtx] = makeCanvas(size, size);
  const [rghC, rghCtx] = makeCanvas(size, size);
  const alb = albCtx.createImageData(size, size);
  const rgh = rghCtx.createImageData(size, size);
  const h = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const warp = Math.sin(x * 0.55) * 0.5 + 0.5;
      const weft = Math.sin(y * 0.55) * 0.5 + 0.5;
      const weave = ((x + y) & 2) === 0 ? warp : weft;
      const macro = fbm(x / 64, y / 64, 3);
      const hv = 0.5 + (weave - 0.5) * 0.25 + (macro - 0.5) * 0.2;
      h[y * size + x] = hv;

      const idx = (y * size + x) * 4;
      const base = 152 + (macro - 0.5) * 42 + (weave - 0.5) * 18;
      alb.data[idx] = Math.min(240, base * 0.96);
      alb.data[idx + 1] = Math.min(240, base * 0.98);
      alb.data[idx + 2] = Math.min(245, base * 1.03);
      alb.data[idx + 3] = 255;

      const rb = Math.round((0.78 + (1 - weave) * 0.16) * 255);
      rgh.data[idx] = rb;
      rgh.data[idx + 1] = rb;
      rgh.data[idx + 2] = rb;
      rgh.data[idx + 3] = 255;
    }
  }
  albCtx.putImageData(alb, 0, 0);
  rghCtx.putImageData(rgh, 0, 0);
  const nrmC = heightToNormalCanvas(h, size, 3.0);

  const map = configureTexture(albC, true, maxAnisotropy, 3, 3);
  const normalMap = configureTexture(nrmC, false, maxAnisotropy, 3, 3);
  const roughnessMap = configureTexture(rghC, false, maxAnisotropy, 3, 3);
  return {
    map,
    normalMap,
    roughnessMap,
    dispose: () => {
      map.dispose();
      normalMap.dispose();
      roughnessMap.dispose();
    },
  };
}

export function createStaffBarkTextures(maxAnisotropy: number): MaterialTexturePair {
  const size = 256;
  const [albC, albCtx] = makeCanvas(size, size);
  const h = new Float32Array(size * size);
  const alb = albCtx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const twist = x + Math.sin((y / size) * Math.PI * 4) * 18;
      const groove = fbm(twist / 14, y / 60, 4);
      h[y * size + x] = groove;
      const idx = (y * size + x) * 4;
      alb.data[idx] = Math.round(42 + groove * 54);
      alb.data[idx + 1] = Math.round(30 + groove * 38);
      alb.data[idx + 2] = Math.round(22 + groove * 26);
      alb.data[idx + 3] = 255;
    }
  }
  albCtx.putImageData(alb, 0, 0);
  const nrmC = heightToNormalCanvas(h, size, 4.5);
  const map = configureTexture(albC, true, maxAnisotropy, 1, 2);
  const normalMap = configureTexture(nrmC, false, maxAnisotropy, 1, 2);
  return {
    map,
    normalMap,
    dispose: () => {
      map.dispose();
      normalMap.dispose();
    },
  };
}

export function createBalrogSkinTextures(maxAnisotropy: number): MaterialTexturePair {
  const size = 512;
  const [albC, albCtx] = makeCanvas(size, size);
  const [emiC, emiCtx] = makeCanvas(size, size);
  const alb = albCtx.createImageData(size, size);
  const emi = emiCtx.createImageData(size, size);
  const h = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = x / size;
      const ny = y / size;
      const ridge = Math.abs(fbm(nx * 9, ny * 9, 4) - 0.5) * 2.0;
      const fine = fbm(nx * 24, ny * 24, 3);
      // Cracked volcanic fissure lines where ridge is close to 0
      const fissure = Math.pow(Math.max(0, 1 - ridge * 4.4), 2.4);
      h[y * size + x] = Math.max(0, 0.72 + (fine - 0.5) * 0.28 - fissure * 0.65);

      const idx = (y * size + x) * 4;
      const obs = 18 + fine * 22;
      alb.data[idx] = Math.round(obs * 1.12);
      alb.data[idx + 1] = Math.round(obs * 0.96);
      alb.data[idx + 2] = Math.round(obs * 1.04);
      alb.data[idx + 3] = 255;

      // Molten veins glow incandescent orange -> white-yellow inside deepest cracks
      const hot = Math.pow(fissure, 1.8);
      emi.data[idx] = Math.min(255, Math.round(fissure * 290));
      emi.data[idx + 1] = Math.min(255, Math.round(fissure * 115 + hot * 145));
      emi.data[idx + 2] = Math.min(255, Math.round(hot * 95));
      emi.data[idx + 3] = 255;
    }
  }
  albCtx.putImageData(alb, 0, 0);
  emiCtx.putImageData(emi, 0, 0);
  const nrmC = heightToNormalCanvas(h, size, 5.5);

  const map = configureTexture(albC, true, maxAnisotropy, 1, 1);
  const normalMap = configureTexture(nrmC, false, maxAnisotropy, 1, 1);
  const emissiveMap = configureTexture(emiC, true, maxAnisotropy, 1, 1);
  return {
    map,
    normalMap,
    emissiveMap,
    dispose: () => {
      map.dispose();
      normalMap.dispose();
      emissiveMap.dispose();
    },
  };
}

export function createRuneGlyphTexture(char: string): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(128, 128);
  ctx.clearRect(0, 0, 128, 128);
  const grad = ctx.createRadialGradient(64, 64, 6, 64, 64, 58);
  grad.addColorStop(0, 'rgba(255, 245, 200, 0.95)');
  grad.addColorStop(0.45, 'rgba(125, 211, 252, 0.45)');
  grad.addColorStop(1, 'rgba(125, 211, 252, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  ctx.font = '700 68px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(char, 64, 66);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createSoftGlowTexture(inner = 'rgba(255,255,255,1)', outer = 'rgba(255,120,20,0)'): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(128, 128);
  const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 62);
  g.addColorStop(0, inner);
  g.addColorStop(0.45, outer.replace(/,0\)$/, ',0.35)'));
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

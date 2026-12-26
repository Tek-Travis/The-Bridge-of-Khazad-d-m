import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MaterialTexturePair, createSoftGlowTexture } from './textures';
import {
  applyCloakWindShader,
  createFlameBladeMaterial,
  createSoftGlobeShieldMaterial,
  createStaffLightBeamMaterial,
  createVolumetricFireMaterial,
} from './shaders';

export const BALROG_MODEL_URL = `${import.meta.env.BASE_URL}assets/aistudio/AOTR_Durins_Bane_Animated.glb`;
export const GANDALF_MODEL_URL = `${import.meta.env.BASE_URL}assets/aistudio/gandalf_9a1af872.txt`;

const _vTmp = new THREE.Vector3();

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function makeBone(
  name: string,
  parent: THREE.Bone | null,
  wx: number,
  wy: number,
  wz: number,
): THREE.Bone {
  const bone = new THREE.Bone();
  bone.name = name;
  if (parent) {
    parent.getWorldPosition(_vTmp);
    bone.position.set(wx - _vTmp.x, wy - _vTmp.y, wz - _vTmp.z);
    parent.add(bone);
  } else {
    bone.position.set(wx, wy, wz);
  }
  bone.updateMatrixWorld(true);
  return bone;
}

function normalizeWeights(pairs: Array<[number, number]>): Array<[number, number]> {
  const sorted = pairs
    .filter(([, w]) => w > 0.0005)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4);
  if (sorted.length === 0) return [[0, 1]];
  const sum = sorted.reduce((acc, [, w]) => acc + w, 0);
  if (sum <= 1e-6) return [[sorted[0][0], 1]];
  return sorted.map(([idx, w]) => [idx, w / sum]);
}

function buildSkinnedMeshFromStatic(
  sourceMesh: THREE.Mesh,
  modelRoot: THREE.Object3D,
  bones: THREE.Bone[],
  skeleton: THREE.Skeleton,
  material: THREE.Material | THREE.Material[],
  weightFn: (x: number, y: number, z: number, meshName: string) => Array<[number, number]>,
  meshName: string,
): THREE.SkinnedMesh {
  modelRoot.updateMatrixWorld(true);
  sourceMesh.updateMatrixWorld(true);

  // Clone geometry and bake its transform relative to modelRoot so bone coords match raw space
  const invRoot = new THREE.Matrix4().copy(modelRoot.matrixWorld).invert();
  const relativeMat = new THREE.Matrix4().multiplyMatrices(invRoot, sourceMesh.matrixWorld);
  const geo = sourceMesh.geometry.clone();
  geo.applyMatrix4(relativeMat);
  if (!geo.attributes.normal) geo.computeVertexNormals();

  const pos = geo.attributes.position as THREE.BufferAttribute;
  const count = pos.count;
  const skinIndices = new Uint16Array(count * 4);
  const skinWeights = new Float32Array(count * 4);

  for (let i = 0; i < count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const weights = normalizeWeights(weightFn(x, y, z, meshName));
    const base = i * 4;
    for (let k = 0; k < weights.length; k++) {
      skinIndices[base + k] = weights[k][0];
      skinWeights[base + k] = weights[k][1];
    }
  }

  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));

  const skinned = new THREE.SkinnedMesh(geo, material);
  skinned.name = `${meshName}_skinned`;
  skinned.castShadow = true;
  skinned.receiveShadow = true;
  skinned.frustumCulled = false;
  skinned.bind(skeleton);

  // Verify bones reference kept intact
  if (bones.length === 0) {
    throw new Error('Cannot bind skinned mesh without bones.');
  }
  return skinned;
}

interface ParsedGlb {
  scene: THREE.Group;
  animations: THREE.AnimationClip[];
}

async function parseGlbFromUrl(url: string): Promise<ParsedGlb> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to fetch model ${url} (${res.status})`);
  }
  const buffer = await res.arrayBuffer();
  const loader = new GLTFLoader();
  return new Promise((resolve, reject) => {
    loader.parse(
      buffer,
      '',
      (gltf) => resolve({ scene: gltf.scene, animations: gltf.animations || [] }),
      (err) => reject(err instanceof Error ? err : new Error(String(err))),
    );
  });
}

function tuneEmbeddedColorTexture(
  tex: THREE.Texture | null | undefined,
  maxAniso: number,
): void {
  if (!tex) return;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
}

export interface BalrogMagmaUniforms {
  uTime: { value: number };
  uMagmaGlow: { value: number };
  uBlind: { value: number };
  uEnrage: { value: number };
}

function applyBalrogMagmaShader(
  mat: THREE.MeshStandardMaterial,
  sharedUniforms: BalrogMagmaUniforms,
  isWing: boolean,
): void {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = sharedUniforms.uTime;
    shader.uniforms.uMagmaGlow = sharedUniforms.uMagmaGlow;
    shader.uniforms.uBlind = sharedUniforms.uBlind;
    shader.uniforms.uEnrage = sharedUniforms.uEnrage;
    shader.uniforms.uIsWing = { value: isWing ? 1.0 : 0.0 };

    shader.vertexShader =
      `varying vec3 vBalrogLocalPos;\n` + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      /* glsl */ `
      #include <begin_vertex>
      vBalrogLocalPos = position;
      `,
    );

    shader.fragmentShader =
      /* glsl */ `
      uniform float uTime;
      uniform float uMagmaGlow;
      uniform float uBlind;
      uniform float uEnrage;
      uniform float uIsWing;
      varying vec3 vBalrogLocalPos;

      float bHash(vec3 p) {
        p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3));
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }
      float bNoise(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(bHash(i + vec3(0,0,0)), bHash(i + vec3(1,0,0)), f.x),
              mix(bHash(i + vec3(0,1,0)), bHash(i + vec3(1,1,0)), f.x), f.y),
          mix(mix(bHash(i + vec3(0,0,1)), bHash(i + vec3(1,0,1)), f.x),
              mix(bHash(i + vec3(0,1,1)), bHash(i + vec3(1,1,1)), f.x), f.y),
          f.z
        );
      }
      float bFbm(vec3 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 3; i++) {
          v += a * bNoise(p);
          p *= 2.07;
          a *= 0.5;
        }
        return v;
      }
      ` + shader.fragmentShader;

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      /* glsl */ `
      #include <emissivemap_fragment>
      // Retuned for AOTR_Durins_Bane_Animated.glb (~70 raw units, +X forward, Z wingspan)
      vec3 scaledPos = vBalrogLocalPos * 0.092;
      float albedoLum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
      vec3 fPos = scaledPos * vec3(1.25, 1.35, 1.15) + vec3(0.0, -uTime * 0.48, uTime * 0.14);
      float n1 = bFbm(fPos * 1.45);
      float n2 = bFbm(fPos * 2.95 + vec3(4.1, -uTime * 0.38, 1.9));
      float crack = pow(clamp(1.0 - abs(n1 * 2.0 - 1.0), 0.0, 1.0), 3.4);
      float fineCrack = pow(clamp(1.0 - abs(n2 * 2.0 - 1.0), 0.0, 1.0), 4.2);

      // Keep dark rocky armor/scales readable while igniting deep fissures & wing veins
      float bodyMask = 1.0 - smoothstep(1.8, 5.2, abs(scaledPos.z));
      float wingEmber = smoothstep(2.0, 8.5, abs(scaledPos.z)) * (0.14 + uEnrage * 0.24) * crack;
      float crevice = smoothstep(0.46, 0.06, albedoLum);
      float chestCore = smoothstep(1.2, 4.6, scaledPos.y) * (1.0 - smoothstep(5.4, 7.2, scaledPos.y)) * smoothstep(-1.2, 2.8, scaledPos.x);
      float pulse = 0.86 + 0.14 * sin(uTime * (2.3 + uEnrage * 3.8) + scaledPos.y * 1.5);

      float rawHeat = mix(
        (crack * 0.42 + fineCrack * 0.22) * (0.18 + crevice * 0.65) * (bodyMask + chestCore * 0.35),
        wingEmber * 0.45 + crack * 0.14 * crevice,
        uIsWing
      );
      float heat = rawHeat * uMagmaGlow * pulse * mix(1.0, 0.2, uBlind);

      vec3 emberCol = mix(vec3(0.62, 0.11, 0.015), vec3(1.28, 0.42, 0.06), clamp(heat * 1.25, 0.0, 1.0));
      totalEmissiveRadiance += emberCol * clamp(heat, 0.0, 0.56);
      `,
    );
  };
  mat.customProgramCacheKey = () => (isWing ? 'balrog-magma-v2-wing' : 'balrog-magma-v2-body');
}

export type BalrogClipName =
  | 'mubalrog_idla'
  | 'mubalrog_idlb'
  | 'mubalrog_idlc'
  | 'mubalrog_wlka'
  | 'mubalrog_trna'
  | 'mubalrog_trnb'
  | 'mubalrog_jmp1'
  | 'mubalrog_jmp2'
  | 'mubalrog_flya'
  | 'mubalrog_lnd1'
  | 'mubalrog_lnd2'
  | 'mubalrog_atka'
  | 'mubalrog_atkb'
  | 'mubalrog_wipa'
  | 'mubalrog_wipx'
  | 'mubalrog_fira'
  | 'mubalrog_ignta'
  | 'mubalrog_igntb'
  | 'mubalrog_rora'
  | 'mubalrog_rorb'
  | 'mubalrog_rorc'
  | 'mubalrog_hita'
  | 'mubalrog_hitb'
  | 'mubalrog_diea';

export interface PlayClipOptions {
  fade?: number;
  loop?: boolean;
  clamp?: boolean;
  speed?: number;
  forceRestart?: boolean;
}

export interface ImportedBalrogRig {
  root: THREE.Group;
  modelHolder: THREE.Group;
  mixer: THREE.AnimationMixer;
  availableClips: BalrogClipName[];
  currentClip: BalrogClipName;
  playClip: (name: BalrogClipName, opts?: PlayClipOptions) => number;
  updateMixer: (dt: number) => void;
  getClipDuration: (name: BalrogClipName) => number;
  getClipProgress: () => number;
  isCurrentClipFinished: () => boolean;
  setFlightHeight: (height: number) => void;
  resetAnimation: () => void;
  magmaUniforms: BalrogMagmaUniforms;
  mawLight: THREE.PointLight;
  fireLight: THREE.PointLight;
  whipLight: THREE.PointLight;
  swordLight: THREE.PointLight;
  swordFlameMat: THREE.ShaderMaterial;
  swordGroup: THREE.Group;
  fireMats: THREE.ShaderMaterial[];
  whipAnchor: THREE.Object3D;
  mouthAnchor: THREE.Object3D;
  setFade: (alpha: number) => void;
  dispose: () => void;
}

export async function loadImportedBalrog(
  isSoftwareGl: boolean,
  maxAniso: number,
): Promise<ImportedBalrogRig> {
  const { scene: gltfScene, animations } = await parseGlbFromUrl(BALROG_MODEL_URL);

  const root = new THREE.Group();
  const modelHolder = new THREE.Group();
  root.add(modelHolder);
  modelHolder.add(gltfScene);

  // Measure body bounds in raw space (+X forward, +Y up, Z wingspan) before rotating/scaling
  gltfScene.updateMatrixWorld(true);
  const bodyBounds = new THREE.Box3();
  const sourceMeshes: THREE.Mesh[] = [];
  gltfScene.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      sourceMeshes.push(obj);
      const name = obj.name || '';
      if (name === 'BALROG' || name.startsWith('BALROG_')) {
        bodyBounds.expandByObject(obj);
      }
    }
  });
  if (bodyBounds.isEmpty()) {
    bodyBounds.setFromObject(gltfScene);
  }
  const rawHeight = Math.max(1, bodyBounds.max.y - bodyBounds.min.y);
  const scale = 8.2 / rawHeight;
  const baseOffsetY = -bodyBounds.min.y * scale;

  modelHolder.scale.setScalar(scale);
  // Rotate -90 deg around Y so raw +X (head/chest/eyes facing) maps cleanly to world +Z (toward Gandalf)
  modelHolder.rotation.y = -Math.PI / 2;
  modelHolder.position.y = baseOffsetY;

  const magmaUniforms: BalrogMagmaUniforms = {
    uTime: { value: 0 },
    uMagmaGlow: { value: 1.0 },
    uBlind: { value: 0.0 },
    uEnrage: { value: 0.0 },
  };

  const ownedGeos: THREE.BufferGeometry[] = [];
  const ownedMats: THREE.Material[] = [];
  const ownedTex: THREE.Texture[] = [];
  const fadeableStdMats: THREE.MeshStandardMaterial[] = [];

  let eyeMat: THREE.MeshStandardMaterial | null = null;
  const builtinFireMats: THREE.MeshStandardMaterial[] = [];

  for (const src of sourceMeshes) {
    const meshName = src.name || '';
    const parentName = src.parent?.name || '';
    const combinedName = `${meshName} ${parentName}`.toUpperCase();

    // Hide the model's built-in sword & sword-fire meshes — user requested keeping the custom procedural flame sword
    if (
      meshName === 'SWORD' ||
      meshName === 'SWORDFIRE' ||
      parentName === 'SWORD' ||
      parentName === 'SWORDFIRE' ||
      /^SWORD(_|$|\.)/i.test(meshName)
    ) {
      src.visible = false;
      continue;
    }

    const isEyeMesh = combinedName.includes('BALROGGLOWING');
    const isBuiltinFire = combinedName.includes('BALROGFIRENORMA');
    const isWingMesh = combinedName.includes('WINGS');

    const srcMats = Array.isArray(src.material) ? src.material : [src.material];
    const clonedMats = srcMats.map((rawMat) => {
      const m = rawMat as THREE.MeshStandardMaterial;
      const mat = new THREE.MeshStandardMaterial({
        map: m?.map || null,
        normalMap: m?.normalMap || null,
        emissiveMap: m?.emissiveMap || null,
        emissive: m?.emissive ? m.emissive.clone() : new THREE.Color(0x000000),
        emissiveIntensity: isEyeMesh ? 2.4 : isBuiltinFire ? 1.75 : 0.0,
        roughness: isEyeMesh || isBuiltinFire ? 0.35 : isWingMesh ? 0.84 : 0.74,
        metalness: isEyeMesh || isBuiltinFire ? 0.0 : isWingMesh ? 0.08 : 0.16,
        envMapIntensity: 0.85,
        color: m?.color ? m.color.clone() : new THREE.Color(0xffffff),
        side: THREE.DoubleSide,
        transparent: isEyeMesh || isBuiltinFire,
        depthWrite: !(isEyeMesh || isBuiltinFire),
        blending: isBuiltinFire ? THREE.AdditiveBlending : THREE.NormalBlending,
        opacity: isBuiltinFire ? 0.68 : 1.0,
      });

      if (mat.map) {
        tuneEmbeddedColorTexture(mat.map, maxAniso);
        ownedTex.push(mat.map);
      }
      if (mat.emissiveMap) {
        tuneEmbeddedColorTexture(mat.emissiveMap, maxAniso);
        ownedTex.push(mat.emissiveMap);
      }

      if (isEyeMesh) {
        mat.emissive.setHex(0xff9c38);
        eyeMat = mat;
      } else if (isBuiltinFire) {
        mat.emissive.setHex(0xff6b1e);
        builtinFireMats.push(mat);
      } else {
        applyBalrogMagmaShader(mat, magmaUniforms, isWingMesh);
        fadeableStdMats.push(mat);
      }

      ownedMats.push(mat);
      return mat;
    });

    src.material = Array.isArray(src.material) ? clonedMats : clonedMats[0];
    src.castShadow = !isEyeMesh && !isBuiltinFire;
    src.receiveShadow = !isEyeMesh && !isBuiltinFire;
    src.frustumCulled = false;
  }

  // Locate animated skeleton bones by exact name
  const findBone = (name: string): THREE.Object3D | null => {
    let found: THREE.Object3D | null = null;
    gltfScene.traverse((obj) => {
      if (!found && obj.name === name && obj.type === 'Bone') {
        found = obj;
      }
    });
    if (!found) {
      found = gltfScene.getObjectByName(name) || null;
    }
    return found;
  };

  const swordBone = findBone('SWORD') || findBone('SWORDBONE');
  const handL = findBone('BAT_HAND_L');
  const handR = findBone('BAT_HAND_R');
  const headBone = findBone('BAT_HEAD') || findBone('BAT_NECK') || gltfScene;
  const screamBone = findBone('BALROGSCREAM');
  const spineBone = findBone('BAT_SPINE_2') || findBone('BAT_SPINE_1') || findBone('BAT_PELVIS') || gltfScene;

  // Deduplicate the 24 unique mubalrog_* animation clips (ignoring .001 duplicates)
  const mixer = new THREE.AnimationMixer(gltfScene);
  const actions = new Map<BalrogClipName, THREE.AnimationAction>();
  const clipDurations = new Map<BalrogClipName, number>();
  const availableClips: BalrogClipName[] = [];

  for (const clip of animations) {
    if (!clip.name || clip.name.endsWith('.001')) continue;
    const baseName = clip.name.toLowerCase() as BalrogClipName;
    if (actions.has(baseName)) continue;
    const action = mixer.clipAction(clip);
    actions.set(baseName, action);
    clipDurations.set(baseName, clip.duration);
    availableClips.push(baseName);
  }

  let currentClip: BalrogClipName = actions.has('mubalrog_idla')
    ? 'mubalrog_idla'
    : availableClips[0] || 'mubalrog_idla';
  let currentAction: THREE.AnimationAction | null = actions.get(currentClip) || null;
  let currentLoop = true;

  if (currentAction) {
    currentAction.reset();
    currentAction.setLoop(THREE.LoopRepeat, Infinity);
    currentAction.play();
    mixer.update(0);
  }

  // Contact shadow grounded beneath the Balrog (shrinks/fades subtly during Winged Leap)
  const shadowTex = createSoftGlowTexture('rgba(0,0,0,0.82)', 'rgba(0,0,0,0)');
  const shadowGeo = new THREE.PlaneGeometry(10.5, 9.0);
  const shadowMat = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.72,
  });
  const shadow = new THREE.Mesh(shadowGeo, shadowMat);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.set(0, 0.04, -0.3);
  root.add(shadow);
  ownedGeos.push(shadowGeo);
  ownedMats.push(shadowMat);
  ownedTex.push(shadowTex);

  // Mouth anchor attached to animated BALROGSCREAM / BAT_HEAD bone
  const mouthAnchor = new THREE.Object3D();
  if (screamBone) {
    mouthAnchor.position.set(0, 0, 0);
    screamBone.add(mouthAnchor);
  } else {
    mouthAnchor.position.set(6.5, -1.5, -4.5);
    headBone.add(mouthAnchor);
  }

  // Whip anchor attached to whichever hand is opposite the animated SWORD bone
  const whipAnchor = new THREE.Object3D();
  gltfScene.updateMatrixWorld(true);
  let whipHand: THREE.Object3D | null = handL;
  if (handL && handR && swordBone) {
    const pS = new THREE.Vector3();
    const pL = new THREE.Vector3();
    const pR = new THREE.Vector3();
    swordBone.getWorldPosition(pS);
    handL.getWorldPosition(pL);
    handR.getWorldPosition(pR);
    whipHand = pL.distanceToSquared(pS) >= pR.distanceToSquared(pS) ? handL : handR;
  }
  if (whipHand) {
    whipAnchor.position.set(1.5, 0, 0);
    whipHand.add(whipAnchor);
  } else {
    whipAnchor.position.set(1.2, 3.2, 1.5);
    root.add(whipAnchor);
  }

  // Custom procedural blazing broadsword mounted directly inside the animated SWORD bone
  const swordGroup = new THREE.Group();
  // Match original child [91] SWORD mesh transform (+90° around X) so blade extends along the animated sword arc
  const swordMount = new THREE.Group();
  swordMount.quaternion.set(Math.SQRT1_2, 0, 0, Math.SQRT1_2);
  swordMount.add(swordGroup);
  // Normalize back to world meters and scale slightly to match the animated Balrog's imposing greatsword length (~7.2m)
  const swordScale = 1.48 / scale;
  swordGroup.scale.setScalar(swordScale);
  swordGroup.position.set(0, 0.35 / scale, 0);

  if (swordBone) {
    swordBone.add(swordMount);
  } else {
    modelHolder.add(swordMount);
  }

  const hiltIronMat = new THREE.MeshStandardMaterial({
    color: 0x1e1918,
    roughness: 0.55,
    metalness: 0.85,
  });
  const blazingSteelMat = new THREE.MeshStandardMaterial({
    color: 0x3b1810,
    emissive: new THREE.Color(0xff5212),
    emissiveIntensity: 1.75,
    roughness: 0.32,
    metalness: 0.68,
  });
  const swordFlameMat = createFlameBladeMaterial();
  ownedMats.push(hiltIronMat, blazingSteelMat, swordFlameMat);
  fadeableStdMats.push(hiltIronMat, blazingSteelMat);

  // Grip & spiked pommel
  const bGripGeo = new THREE.CylinderGeometry(0.085, 0.095, 0.92, 10);
  const bGrip = new THREE.Mesh(bGripGeo, hiltIronMat);
  bGrip.position.y = -0.32;
  const bPommelGeo = new THREE.OctahedronGeometry(0.16, 0);
  const bPommel = new THREE.Mesh(bPommelGeo, hiltIronMat);
  bPommel.position.y = -0.82;
  bPommel.scale.set(0.95, 1.35, 0.95);

  // Heavy jagged crossguard
  const bGuardGeo = new THREE.BoxGeometry(1.52, 0.19, 0.28);
  const bGuard = new THREE.Mesh(bGuardGeo, hiltIronMat);
  bGuard.position.y = 0.18;
  const bGuardSpikeGeo = new THREE.ConeGeometry(0.11, 0.42, 6);
  const bSpikeL = new THREE.Mesh(bGuardSpikeGeo, hiltIronMat);
  bSpikeL.position.set(0.76, 0.24, 0);
  bSpikeL.rotation.z = -1.15;
  const bSpikeR = new THREE.Mesh(bGuardSpikeGeo, hiltIronMat);
  bSpikeR.position.set(-0.76, 0.24, 0);
  bSpikeR.rotation.z = 1.15;

  // Heavy tapered movie-style greatsword blade
  const bBladeShape = new THREE.Shape();
  bBladeShape.moveTo(-0.30, 0);
  bBladeShape.lineTo(0.30, 0);
  bBladeShape.lineTo(0.24, 3.65);
  bBladeShape.lineTo(0, 4.48);
  bBladeShape.lineTo(-0.24, 3.65);
  bBladeShape.closePath();
  const bBladeGeo = new THREE.ExtrudeGeometry(bBladeShape, {
    depth: 0.06,
    bevelEnabled: true,
    bevelThickness: 0.035,
    bevelSize: 0.025,
    bevelSegments: 2,
  });
  bBladeGeo.translate(0, 0, -0.03);
  const bBlade = new THREE.Mesh(bBladeGeo, blazingSteelMat);
  bBlade.position.y = 0.24;

  // Crossed constant licking flame sheets hugging the full blade length
  const bFlameGeo = new THREE.PlaneGeometry(1.18, 4.85, 6, 16);
  bFlameGeo.translate(0, 2.38, 0);
  const bFlameA = new THREE.Mesh(bFlameGeo, swordFlameMat);
  bFlameA.position.y = 0.18;
  const bFlameB = new THREE.Mesh(bFlameGeo, swordFlameMat);
  bFlameB.position.y = 0.18;
  bFlameB.rotation.y = Math.PI * 0.5;
  const bFlameC = new THREE.Mesh(bFlameGeo, swordFlameMat);
  bFlameC.position.y = 0.18;
  bFlameC.rotation.y = Math.PI * 0.25;

  // Dedicated warm blade firelight
  const swordLight = new THREE.PointLight(0xff6218, 16, 14, 1.7);
  swordLight.position.set(0, 2.2, 0);

  swordGroup.add(bGrip, bPommel, bGuard, bSpikeL, bSpikeR, bBlade, bFlameA, bFlameB, bFlameC, swordLight);
  ownedGeos.push(bGripGeo, bPommelGeo, bGuardGeo, bGuardSpikeGeo, bBladeGeo, bFlameGeo);

  // Subtle maw internal firelight attached to mouthAnchor
  const mawLight = new THREE.PointLight(0xff7418, 4.2, 12, 1.8);
  mawLight.position.set(0, 0, 0);
  mouthAnchor.add(mawLight);

  // Restrained volumetric flame/smoke wisps along the animated back/spine
  const fireMats: THREE.ShaderMaterial[] = [];
  const spineFlameMount = new THREE.Group();
  spineFlameMount.scale.setScalar(1 / scale);
  spineBone.add(spineFlameMount);

  const flameConfigs: Array<[number, number, number, number, number, number]> = [
    [-0.9, 1.2, 0.0, 2.1, 2.6, Math.PI * 0.5],
    [-0.7, 0.85, -1.0, 1.65, 2.0, Math.PI * 0.35],
    [-0.7, 0.85, 1.0, 1.65, 2.0, Math.PI * 0.65],
  ];
  for (const [fx, fy, fz, w, h, ry] of flameConfigs) {
    const fm = createVolumetricFireMaterial();
    fireMats.push(fm);
    ownedMats.push(fm);
    const fg = new THREE.PlaneGeometry(w, h, 4, 8);
    ownedGeos.push(fg);
    const plane = new THREE.Mesh(fg, fm);
    plane.position.set(fx, fy, fz);
    plane.rotation.y = ry;
    spineFlameMount.add(plane);
  }

  // Balanced warm firelight attached to spine
  const fireLight = new THREE.PointLight(0xff6418, 28, 34, 1.55);
  fireLight.position.set(1.2, 0.8, 0);
  if (!isSoftwareGl) {
    fireLight.castShadow = true;
    fireLight.shadow.mapSize.set(1024, 1024);
    fireLight.shadow.bias = -0.0015;
  }
  spineFlameMount.add(fireLight);

  const whipLight = new THREE.PointLight(0xff7b1f, 0, 18, 1.65);
  whipLight.position.set(0, 2, -6);

  const playClip = (name: BalrogClipName, opts: PlayClipOptions = {}): number => {
    const targetAction = actions.get(name) || actions.get('mubalrog_idla');
    if (!targetAction) return 0;
    const resolvedName = actions.has(name) ? name : 'mubalrog_idla';
    const fade = opts.fade ?? 0.2;
    const loop = opts.loop ?? false;
    const clamp = opts.clamp ?? !loop;
    const speed = opts.speed ?? 1.0;

    if (currentAction === targetAction && !opts.forceRestart) {
      targetAction.setEffectiveTimeScale(speed);
      return clipDurations.get(resolvedName) ?? 1.0;
    }

    targetAction.enabled = true;
    targetAction.setEffectiveTimeScale(speed);
    targetAction.setEffectiveWeight(1.0);
    targetAction.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1);
    targetAction.clampWhenFinished = clamp;
    targetAction.reset();

    if (currentAction && currentAction !== targetAction && fade > 0) {
      currentAction.crossFadeTo(targetAction, fade, false);
    }
    targetAction.play();

    currentAction = targetAction;
    currentClip = resolvedName;
    currentLoop = loop;
    return clipDurations.get(resolvedName) ?? 1.0;
  };

  let currentFlightH = 0;

  return {
    root,
    modelHolder,
    mixer,
    availableClips,
    get currentClip() {
      return currentClip;
    },
    playClip,
    updateMixer: (dt: number) => {
      mixer.update(dt);
    },
    getClipDuration: (name: BalrogClipName) => clipDurations.get(name) ?? 1.0,
    getClipProgress: () => {
      if (!currentAction) return 0;
      const dur = currentAction.getClip().duration || 1;
      return THREE.MathUtils.clamp(currentAction.time / dur, 0, 1);
    },
    isCurrentClipFinished: () => {
      if (!currentAction || currentLoop) return false;
      const dur = currentAction.getClip().duration || 1;
      return currentAction.time >= dur - 0.03;
    },
    setFlightHeight: (height: number) => {
      currentFlightH = Math.max(0, height);
      modelHolder.position.y = baseOffsetY + currentFlightH;
      const s = THREE.MathUtils.clamp(1.0 - currentFlightH * 0.045, 0.45, 1.0);
      shadow.scale.setScalar(s);
    },
    resetAnimation: () => {
      currentFlightH = 0;
      modelHolder.position.y = baseOffsetY;
      shadow.scale.setScalar(1.0);
      mixer.stopAllAction();
      currentAction = null;
      playClip('mubalrog_idla', { fade: 0, loop: true, forceRestart: true });
      mixer.update(0);
    },
    magmaUniforms,
    mawLight,
    fireLight,
    whipLight,
    swordLight,
    swordFlameMat,
    swordGroup,
    fireMats,
    whipAnchor,
    mouthAnchor,
    setFade: (alpha: number) => {
      const a = THREE.MathUtils.clamp(alpha, 0, 1);
      const isFading = a < 0.995;
      root.visible = a > 0.01;
      for (const m of fadeableStdMats) {
        if (m.transparent !== isFading) {
          m.transparent = isFading;
          m.needsUpdate = true;
        }
        m.opacity = a;
      }
      if (eyeMat) {
        eyeMat.opacity = a;
        eyeMat.emissiveIntensity = 2.4 * a;
      }
      for (const bm of builtinFireMats) {
        bm.opacity = 0.68 * a;
        bm.emissiveIntensity = 1.75 * a;
      }
      blazingSteelMat.emissiveIntensity = 1.75 * a;
      shadowMat.opacity = 0.72 * a * THREE.MathUtils.clamp(1.0 - currentFlightH * 0.06, 0.2, 1.0);
      swordGroup.visible = a > 0.04;
      if (isFading) {
        magmaUniforms.uMagmaGlow.value *= a;
        swordFlameMat.uniforms.uFlare.value *= a;
        fireLight.intensity *= a;
        mawLight.intensity *= a;
        swordLight.intensity *= a;
        whipLight.intensity *= a;
        for (const fm of fireMats) {
          fm.uniforms.uDim.value = Math.max(fm.uniforms.uDim.value, 1 - a);
          fm.uniforms.uFlare.value *= a;
        }
      }
    },
    dispose: () => {
      mixer.stopAllAction();
      mixer.uncacheRoot(gltfScene);
      ownedGeos.forEach((g) => g.dispose());
      ownedMats.forEach((m) => m.dispose());
      ownedTex.forEach((t) => t.dispose());
    },
  };
}

export interface ImportedGandalfRig {
  root: THREE.Group;
  modelHolder: THREE.Group;
  skeleton: THREE.Skeleton;
  bones: {
    hips: THREE.Bone;
    spine: THREE.Bone;
    chest: THREE.Bone;
    head: THREE.Bone;
    leftLeg: THREE.Bone;
    rightLeg: THREE.Bone;
    staffArm: THREE.Bone;
    staffForearm: THREE.Bone;
    staffHand: THREE.Bone;
    castArm: THREE.Bone;
    castForearm: THREE.Bone;
    castHand: THREE.Bone;
    cape1: THREE.Bone;
    cape2: THREE.Bone;
    cape3: THREE.Bone;
  };
  restRotations: Map<string, THREE.Euler>;
  bodyMeshes: THREE.SkinnedMesh[];
  cloakUniforms: { uTime: { value: number }; uWind: { value: number } };
  crystalMat: THREE.MeshPhysicalMaterial;
  crystalCore: THREE.Mesh;
  staffLight: THREE.PointLight;
  staffTip: THREE.Object3D;
  staffGroup: THREE.Group;
  staffBeamMesh: THREE.Mesh;
  staffBeamMat: THREE.ShaderMaterial;
  swordGroup: THREE.Group;
  shieldMesh: THREE.Mesh;
  shieldMat: THREE.ShaderMaterial;
  shieldRefractionMesh: THREE.Mesh;
  setFade: (alpha: number) => void;
  dispose: () => void;
}

export async function loadImportedGandalf(
  barkTex: MaterialTexturePair,
  isSoftwareGl: boolean,
  maxAniso: number,
): Promise<ImportedGandalfRig> {
  const { scene: gltfScene } = await parseGlbFromUrl(GANDALF_MODEL_URL);

  const root = new THREE.Group();
  const modelHolder = new THREE.Group();
  const scale = 1.14;
  // Raw Gandalf faces +Z with cape trailing toward -Z. Rotate 180° around Y so he faces Balrog (-Z).
  modelHolder.rotation.y = Math.PI;
  modelHolder.scale.setScalar(scale);
  modelHolder.position.y = -0.01 * scale; // Seat boots flush on bridge surface
  root.add(modelHolder);

  // Build articulated Gandalf skeleton in raw GLB space (+Y up, +Z front, -Z cape, +X = visual left staff side after 180° yaw)
  const rootBone = makeBone('root', null, 0, 0, 0);
  const hips = makeBone('hips', rootBone, 0, 0.88, 0);

  const leftLeg = makeBone('leftLeg', hips, 0.14, 0.85, 0);
  const rightLeg = makeBone('rightLeg', hips, -0.14, 0.85, 0);

  const spine = makeBone('spine', hips, 0, 1.08, 0);
  const chest = makeBone('chest', spine, 0, 1.32, 0);
  const head = makeBone('head', chest, 0, 1.48, 0);

  // Raw +X → world LEFT after 180° Y-rotation (holds ancient gnarled staff)
  const staffArm = makeBone('staffArm', chest, 0.19, 1.34, -0.02);
  const staffForearm = makeBone('staffForearm', staffArm, 0.42, 1.12, 0.01);
  const staffHand = makeBone('staffHand', staffForearm, 0.63, 0.90, 0.04);

  // Raw -X → world RIGHT after 180° Y-rotation (holds Glamdring elven broadsword)
  const castArm = makeBone('castArm', chest, -0.19, 1.34, -0.02);
  const castForearm = makeBone('castForearm', castArm, -0.42, 1.12, 0.01);
  const castHand = makeBone('castHand', castForearm, -0.63, 0.90, 0.04);

  // Multi-bone flowing cape trailing back toward -Z (world +Z toward camera)
  const cape1 = makeBone('cape1', chest, 0, 1.38, -0.14);
  const cape2 = makeBone('cape2', cape1, 0, 0.96, -0.66);
  const cape3 = makeBone('cape3', cape2, 0, 0.56, -1.24);

  const allBones: THREE.Bone[] = [
    rootBone, // 0
    hips, // 1
    leftLeg, // 2
    rightLeg, // 3
    spine, // 4
    chest, // 5
    head, // 6
    staffArm, // 7
    staffForearm, // 8
    staffHand, // 9
    castArm, // 10
    castForearm, // 11
    castHand, // 12
    cape1, // 13
    cape2, // 14
    cape3, // 15
  ];

  rootBone.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(allBones);
  modelHolder.add(rootBone);

  const restRotations = new Map<string, THREE.Euler>();
  for (const b of allBones) restRotations.set(b.name, b.rotation.clone());

  // Weight function tuned to Gandalf's 5 named material/mesh sub-parts
  const gandalfWeights = (x: number, y: number, z: number, matHint: string): Array<[number, number]> => {
    const key = matHint.toLowerCase();

    // Cape mesh → smooth shoulder-to-tip flowing cape chain
    if (key.includes('cape')) {
      const c1 = smoothstep(0.02, -0.22, z);
      const c2 = smoothstep(-0.32, -0.82, z);
      const c3 = smoothstep(-0.88, -1.35, z);
      return [
        [5, 1 - c1],
        [13, c1 * (1 - c2)],
        [14, c2 * (1 - c3)],
        [15, c3],
      ];
    }

    // Head & Hair meshes → rigid head + subtle lower beard follow with chest
    if (key.includes('head') || key.includes('hair')) {
      if (key.includes('hairgear')) {
        // HairGear actually contains boots at bottom & gauntlets/hands at wide X!
        const absX = Math.abs(x);
        if (absX > 0.36 && y > 0.72 && y < 1.25) {
          const isStaffSide = x >= 0;
          const handT = smoothstep(0.46, 0.59, absX);
          return [
            [isStaffSide ? 8 : 11, 1 - handT],
            [isStaffSide ? 9 : 12, handT],
          ];
        }
        if (y < 0.85) {
          const sideT = smoothstep(-0.08, 0.08, x);
          return [
            [3, 1 - sideT],
            [2, sideT],
          ];
        }
        return [[5, 1]];
      }
      const headT = smoothstep(1.38, 1.52, y);
      return [
        [5, 1 - headT],
        [6, headT],
      ];
    }

    // Robe mesh → arms (|X| > 0.23, Y > 0.82), legs/skirt below hips, torso above
    const absX = Math.abs(x);
    if (absX > 0.23 && y > 0.80 && y < 1.44) {
      const isStaffSide = x >= 0;
      const shoulder = isStaffSide ? 7 : 10;
      const fore = isStaffSide ? 8 : 11;
      const hand = isStaffSide ? 9 : 12;
      const armT = smoothstep(0.18, 0.30, absX);
      const foreT = smoothstep(0.32, 0.46, absX);
      const handT = smoothstep(0.50, 0.62, absX);
      return [
        [5, 1 - armT],
        [shoulder, armT * (1 - foreT)],
        [fore, foreT * (1 - handT)],
        [hand, handT],
      ];
    }

    if (y < 0.90) {
      const legMask = 1 - smoothstep(0.70, 0.94, y);
      const sideT = smoothstep(-0.14, 0.14, x);
      return [
        [1, 1 - legMask],
        [3, legMask * (1 - sideT)],
        [2, legMask * sideT],
      ];
    }

    const sT = smoothstep(0.90, 1.15, y);
    const cT = smoothstep(1.16, 1.38, y);
    return [
      [1, 1 - sT],
      [4, sT * (1 - cT)],
      [5, sT * cT],
    ];
  };

  let cloakUniforms = { uTime: { value: 0 }, uWind: { value: 1.0 } };
  const bodyMeshes: THREE.SkinnedMesh[] = [];
  const ownedGeos: THREE.BufferGeometry[] = [];
  const ownedMats: THREE.Material[] = [];
  const ownedTex: THREE.Texture[] = [];

  const sourceMeshes: THREE.Mesh[] = [];
  gltfScene.traverse((obj) => {
    if (obj instanceof THREE.Mesh) sourceMeshes.push(obj);
  });

  for (const src of sourceMeshes) {
    const srcMat = (Array.isArray(src.material) ? src.material[0] : src.material) as THREE.MeshStandardMaterial;
    const matName = srcMat?.name || src.name || '';
    const isAlphaMask = /cape|hair/i.test(matName) && !/hairgear/i.test(matName);
    const isCape = /cape/i.test(matName);

    const mat = new THREE.MeshStandardMaterial({
      map: srcMat?.map || null,
      roughness: /hairgear/i.test(matName) ? 0.65 : isCape ? 0.92 : 0.86,
      metalness: /hairgear/i.test(matName) ? 0.28 : 0.04,
      envMapIntensity: 0.72,
      color: srcMat?.color ? srcMat.color.clone() : new THREE.Color(0xffffff),
      side: isAlphaMask || isCape ? THREE.DoubleSide : THREE.FrontSide,
      alphaTest: isAlphaMask ? 0.42 : 0,
    });
    if (mat.map) {
      tuneEmbeddedColorTexture(mat.map, maxAniso);
      ownedTex.push(mat.map);
    }
    if (isCape) {
      cloakUniforms = applyCloakWindShader(mat);
    }
    ownedMats.push(mat);

    const skinned = buildSkinnedMeshFromStatic(
      src,
      gltfScene,
      allBones,
      skeleton,
      mat,
      gandalfWeights,
      matName || src.name,
    );
    ownedGeos.push(skinned.geometry);
    bodyMeshes.push(skinned);
    modelHolder.add(skinned);
  }

  // Contact shadow beneath Gandalf's boots
  const shadowTex = createSoftGlowTexture('rgba(0,0,0,0.68)', 'rgba(0,0,0,0)');
  const shadowGeo = new THREE.PlaneGeometry(2.1, 2.1);
  const shadowMat = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.56,
  });
  const shadow = new THREE.Mesh(shadowGeo, shadowMat);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.03;
  root.add(shadow);
  ownedGeos.push(shadowGeo);
  ownedMats.push(shadowMat);
  ownedTex.push(shadowTex);

  // Ancient gnarled crystal staff mounted cleanly inside Gandalf's staffHand bone (world left)
  const staffGroup = new THREE.Group();
  // Keep staff proportional in Gandalf raw space (1.14× world scale gives ~2.25 m tall staff!)
  staffGroup.scale.setScalar(1 / scale);
  staffGroup.position.set(0.02, -0.02, 0.04);
  staffHand.add(staffGroup);

  const staffCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, -1.02, 0),
    new THREE.Vector3(0.03, -0.35, 0.02),
    new THREE.Vector3(-0.04, 0.30, -0.02),
    new THREE.Vector3(0.02, 0.88, 0),
    new THREE.Vector3(0, 1.28, 0),
  ]);
  const staffMat = new THREE.MeshStandardMaterial({
    map: barkTex.map,
    normalMap: barkTex.normalMap,
    normalScale: new THREE.Vector2(1.4, 1.4),
    roughness: 0.88,
    metalness: 0.05,
  });
  ownedMats.push(staffMat);

  const shaftGeo = new THREE.TubeGeometry(staffCurve, 18, 0.04, 8, false);
  ownedGeos.push(shaftGeo);
  const staffShaft = new THREE.Mesh(shaftGeo, staffMat);
  staffShaft.castShadow = true;
  staffGroup.add(staffShaft);

  // Crown prongs cradling the glowing crystal focus
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    const prongCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(Math.cos(a) * 0.04, 1.15, Math.sin(a) * 0.04),
      new THREE.Vector3(Math.cos(a) * 0.14, 1.35, Math.sin(a) * 0.14),
      new THREE.Vector3(Math.cos(a) * 0.07, 1.56, Math.sin(a) * 0.07),
    ]);
    const pg = new THREE.TubeGeometry(prongCurve, 8, 0.017, 6, false);
    ownedGeos.push(pg);
    staffGroup.add(new THREE.Mesh(pg, staffMat));
  }

  const crystalMat = new THREE.MeshPhysicalMaterial({
    color: 0xeef6ff,
    roughness: 0.06,
    metalness: 0.0,
    transmission: isSoftwareGl ? 0 : 0.9,
    transparent: true,
    opacity: isSoftwareGl ? 0.55 : 1.0,
    ior: 1.5,
    thickness: 0.55,
    clearcoat: 1.0,
    emissive: new THREE.Color(0xcce7ff),
    emissiveIntensity: 1.35,
  });
  ownedMats.push(crystalMat);
  const crystalGeo = new THREE.OctahedronGeometry(0.11, 0);
  ownedGeos.push(crystalGeo);
  const crystal = new THREE.Mesh(crystalGeo, crystalMat);
  crystal.position.set(0, 1.39, 0);
  crystal.scale.set(0.85, 1.35, 0.85);
  staffGroup.add(crystal);

  const coreGeo = new THREE.SphereGeometry(0.052, 10, 10);
  const coreMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 3.3, 3.8) });
  ownedGeos.push(coreGeo);
  ownedMats.push(coreMat);
  const crystalCore = new THREE.Mesh(coreGeo, coreMat);
  crystalCore.position.set(0, 1.39, 0);
  staffGroup.add(crystalCore);

  const staffLight = new THREE.PointLight(0xdceeff, 13, 22, 1.6);
  staffLight.position.set(0, 1.39, 0);
  if (!isSoftwareGl) {
    staffLight.castShadow = true;
    staffLight.shadow.mapSize.set(512, 512);
    staffLight.shadow.bias = -0.002;
  }
  staffGroup.add(staffLight);

  const staffTip = new THREE.Object3D();
  staffTip.position.set(0, 1.44, 0);
  staffGroup.add(staffTip);

  // Soft volumetric light beam cone oriented dynamically from staffTip toward Balrog by the engine
  const staffBeamGeo = new THREE.CylinderGeometry(0.14, 1.55, 1.0, 24, 1, true);
  staffBeamGeo.translate(0, -0.5, 0); // Origin at y=0 (staff crystal), flares along -Y toward target
  const staffBeamMat = createStaffLightBeamMaterial();
  const staffBeamMesh = new THREE.Mesh(staffBeamGeo, staffBeamMat);
  staffBeamMesh.frustumCulled = false;
  staffBeamMesh.renderOrder = 3;
  staffBeamMesh.visible = false;
  ownedGeos.push(staffBeamGeo);
  ownedMats.push(staffBeamMat);

  // Glamdring — Gandalf's elven broadsword mounted inside castHand (anatomical RIGHT hand, world +X)
  const swordGroup = new THREE.Group();
  swordGroup.scale.setScalar(1 / scale);
  swordGroup.position.set(-0.02, -0.02, 0.05);
  castHand.add(swordGroup);

  const gGripMat = new THREE.MeshStandardMaterial({
    color: 0x1d2638,
    roughness: 0.72,
    metalness: 0.12,
  });
  const gSilverMat = new THREE.MeshStandardMaterial({
    color: 0xcbd5e1,
    roughness: 0.28,
    metalness: 0.92,
  });
  const gBladeMat = new THREE.MeshStandardMaterial({
    color: 0xe6effa,
    roughness: 0.16,
    metalness: 0.94,
    emissive: new THREE.Color(0x6db6ff),
    emissiveIntensity: 0.22,
  });
  ownedMats.push(gGripMat, gSilverMat, gBladeMat);

  const gGripGeo = new THREE.CylinderGeometry(0.019, 0.022, 0.27, 8);
  const gGrip = new THREE.Mesh(gGripGeo, gGripMat);
  gGrip.position.y = -0.10;
  const gPommelGeo = new THREE.SphereGeometry(0.032, 10, 10);
  const gPommel = new THREE.Mesh(gPommelGeo, gSilverMat);
  gPommel.scale.set(0.85, 1.25, 0.85);
  gPommel.position.y = -0.25;

  // Flared elven crossguard
  const gGuardGeo = new THREE.BoxGeometry(0.24, 0.026, 0.042);
  const gGuard = new THREE.Mesh(gGuardGeo, gSilverMat);
  gGuard.position.y = 0.045;
  const gQuillonGeo = new THREE.ConeGeometry(0.016, 0.085, 6);
  const gQuilL = new THREE.Mesh(gQuillonGeo, gSilverMat);
  gQuilL.position.set(0.13, 0.06, 0);
  gQuilL.rotation.z = -1.1;
  const gQuilR = new THREE.Mesh(gQuillonGeo, gSilverMat);
  gQuilR.position.set(-0.13, 0.06, 0);
  gQuilR.rotation.z = 1.1;

  // Double-edged tapering silver elven blade (~0.98m long)
  const gBladeShape = new THREE.Shape();
  gBladeShape.moveTo(-0.034, 0);
  gBladeShape.lineTo(0.034, 0);
  gBladeShape.lineTo(0.022, 0.84);
  gBladeShape.lineTo(0, 1.02);
  gBladeShape.lineTo(-0.022, 0.84);
  gBladeShape.closePath();
  const gBladeGeo = new THREE.ExtrudeGeometry(gBladeShape, {
    depth: 0.012,
    bevelEnabled: true,
    bevelThickness: 0.008,
    bevelSize: 0.006,
    bevelSegments: 2,
  });
  gBladeGeo.translate(0, 0, -0.006);
  const gBlade = new THREE.Mesh(gBladeGeo, gBladeMat);
  gBlade.position.y = 0.055;

  swordGroup.add(gGrip, gPommel, gGuard, gQuilL, gQuilR, gBlade);
  ownedGeos.push(gGripGeo, gPommelGeo, gGuardGeo, gQuillonGeo, gBladeGeo);

  // Soft translucent blue-white Istari globe shield (ultra-smooth sphere — ZERO hexagons or hard tiles!)
  const shieldGeo = new THREE.SphereGeometry(2.32, 48, 36);
  ownedGeos.push(shieldGeo);
  const shieldRefrMat = new THREE.MeshPhysicalMaterial({
    color: 0xcfe8ff,
    roughness: 0.14,
    metalness: 0.0,
    transmission: 0,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    side: THREE.FrontSide,
  });
  ownedMats.push(shieldRefrMat);
  const shieldRefractionMesh = new THREE.Mesh(shieldGeo, shieldRefrMat);
  shieldRefractionMesh.position.y = 1.22;
  shieldRefractionMesh.renderOrder = 4;
  root.add(shieldRefractionMesh);

  const shieldMat = createSoftGlobeShieldMaterial();
  ownedMats.push(shieldMat);
  const shieldMesh = new THREE.Mesh(shieldGeo, shieldMat);
  shieldMesh.position.y = 1.22;
  shieldMesh.renderOrder = 5;
  root.add(shieldMesh);

  return {
    root,
    modelHolder,
    skeleton,
    bones: {
      hips,
      spine,
      chest,
      head,
      leftLeg,
      rightLeg,
      staffArm,
      staffForearm,
      staffHand,
      castArm,
      castForearm,
      castHand,
      cape1,
      cape2,
      cape3,
    },
    restRotations,
    bodyMeshes,
    cloakUniforms,
    crystalMat,
    crystalCore,
    staffLight,
    staffTip,
    staffGroup,
    staffBeamMesh,
    staffBeamMat,
    swordGroup,
    shieldMesh,
    shieldMat,
    shieldRefractionMesh,
    setFade: (alpha: number) => {
      const a = THREE.MathUtils.clamp(alpha, 0, 1);
      const isFading = a < 0.995;
      root.visible = a > 0.01;
      for (const m of ownedMats) {
        if (m === shieldMat || m === shieldRefrMat || m === staffBeamMat || m === shadowMat || m === crystalMat) continue;
        if (m instanceof THREE.MeshStandardMaterial) {
          const isMasked = m.alphaTest > 0;
          if (!isMasked && m.transparent !== isFading) {
            m.transparent = isFading;
            m.needsUpdate = true;
          } else if (isMasked && isFading && !m.transparent) {
            m.transparent = true;
            m.needsUpdate = true;
          } else if (isMasked && !isFading && m.transparent) {
            m.transparent = false;
            m.needsUpdate = true;
          }
          m.opacity = a;
        }
      }
      crystalMat.opacity = isSoftwareGl ? 0.55 * a : a;
      crystalMat.emissiveIntensity = 1.15 * a;
      coreMat.transparent = isFading;
      coreMat.opacity = a;
      shadowMat.opacity = 0.56 * a;
      if (isFading) {
        staffLight.intensity *= a;
        staffBeamMesh.visible = false;
        shieldMat.uniforms.uOpacity.value *= a;
      }
    },
    dispose: () => {
      skeleton.dispose();
      ownedGeos.forEach((g) => g.dispose());
      ownedMats.forEach((m) => m.dispose());
      ownedTex.forEach((t) => t.dispose());
    },
  };
}

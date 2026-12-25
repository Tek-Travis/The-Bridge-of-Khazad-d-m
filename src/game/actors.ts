import * as THREE from 'three';
import {
  BridgePBRSet,
  MaterialTexturePair,
  createSoftGlowTexture,
} from './textures';
import {
  applyCloakWindShader,
  createAbyssMagmaMaterial,
  createShadowWingMaterial,
  createShieldHexMaterial,
  createVolumetricFireMaterial,
  createVolumetricGodRayMaterial,
} from './shaders';
import { WORLD_CONFIG } from './types';

export interface BridgeWorld {
  group: THREE.Group;
  farSpan: THREE.Group;
  wardGlowMesh: THREE.Mesh;
  wardWallMat: THREE.MeshBasicMaterial;
  wardMat: THREE.MeshStandardMaterial;
  deckMat: THREE.MeshStandardMaterial;
  magmaMat: THREE.ShaderMaterial;
  godRayMats: THREE.ShaderMaterial[];
  parapetBlocks: THREE.Mesh[];
  debrisPool: THREE.Mesh[];
  resetSpan: () => void;
}

export function buildKhazadDumEnvironment(
  pbr: BridgePBRSet,
): BridgeWorld {
  const group = new THREE.Group();

  // Deck PBR material (1024x1024 albedo, normal, roughness, AO + phase stress-crack emissive)
  const deckMat = new THREE.MeshStandardMaterial({
    map: pbr.map,
    normalMap: pbr.normalMap,
    normalScale: new THREE.Vector2(1.4, 1.4),
    roughnessMap: pbr.roughnessMap,
    roughness: 1.0,
    metalness: 0.14,
    aoMap: pbr.aoMap,
    aoMapIntensity: 0.85,
    emissive: new THREE.Color(0xff5a12),
    emissiveMap: pbr.crackEmissiveMap,
    emissiveIntensity: 0.06,
  });

  const parapetMat = new THREE.MeshStandardMaterial({
    map: pbr.map,
    normalMap: pbr.normalMap,
    normalScale: new THREE.Vector2(1.6, 1.6),
    roughnessMap: pbr.roughnessMap,
    roughness: 0.96,
    metalness: 0.08,
    color: new THREE.Color(0x88909d),
  });

  const trimMetalMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x7c8ea4),
    metalness: 0.9,
    roughness: 0.25,
  });

  // Near span (player side: Z from 0 to +30)
  const nearGeo = new THREE.BoxGeometry(WORLD_CONFIG.bridgeWidth, 3.2, 30, 8, 2, 16);
  nearGeo.setAttribute('uv2', nearGeo.attributes.uv);
  const nearDeck = new THREE.Mesh(nearGeo, deckMat);
  nearDeck.position.set(0, -1.6, 15);
  nearDeck.receiveShadow = true;
  nearDeck.castShadow = true;
  group.add(nearDeck);

  // Under-bridge stone arches (near)
  const archMat = new THREE.MeshStandardMaterial({
    color: 0x262a33,
    normalMap: pbr.normalMap,
    roughness: 0.88,
    metalness: 0.08,
  });
  for (let i = 0; i < 3; i++) {
    const rib = new THREE.Mesh(new THREE.BoxGeometry(WORLD_CONFIG.bridgeWidth - 0.8, 2.8, 1.9), archMat);
    rib.position.set(0, -4.4, 5 + i * 10);
    rib.castShadow = true;
    rib.receiveShadow = true;
    group.add(rib);
  }

  // Far span (Z from -30 to 0) — stays completely rock solid throughout the entire duel
  const farSpan = new THREE.Group();
  const farGeo = new THREE.BoxGeometry(WORLD_CONFIG.bridgeWidth, 3.2, 30, 8, 2, 16);
  farGeo.setAttribute('uv2', farGeo.attributes.uv);
  const farDeck = new THREE.Mesh(farGeo, deckMat);
  farDeck.position.set(0, -1.6, -15);
  farDeck.receiveShadow = true;
  farDeck.castShadow = true;
  farSpan.add(farDeck);
  for (let i = 0; i < 3; i++) {
    const rib = new THREE.Mesh(new THREE.BoxGeometry(WORLD_CONFIG.bridgeWidth - 0.8, 2.8, 1.9), archMat);
    rib.position.set(0, -4.4, -5 - i * 10);
    rib.receiveShadow = true;
    farSpan.add(rib);
  }
  group.add(farSpan);

  // Raised, battle-worn broken stone parapets along both edges
  const parapetBlocks: THREE.Mesh[] = [];
  for (let side of [-1, 1]) {
    const px = side * (WORLD_CONFIG.bridgeHalfW - WORLD_CONFIG.parapetWidth * 0.5);
    for (let z = -28; z <= 28; z += 4) {
      const broken = Math.abs(z) % 12 === 4 ? 0.42 : 0;
      const h = Math.max(0.45, 0.92 - broken + (Math.sin(z * 1.7 + side) * 0.14));
      const len = 3.55;
      const block = new THREE.Mesh(new THREE.BoxGeometry(WORLD_CONFIG.parapetWidth, h, len), parapetMat);
      block.position.set(px, h * 0.5, z);
      block.rotation.z = (Math.sin(z * 3.1) * 0.04) * side;
      block.castShadow = true;
      block.receiveShadow = true;
      if (z < 0) farSpan.add(block);
      else group.add(block);
      parapetBlocks.push(block);
    }

    // Continuous carved Dwarven edge cornice under deck
    const cornice = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.45, WORLD_CONFIG.bridgeLength), trimMetalMat);
    cornice.position.set(side * (WORLD_CONFIG.bridgeHalfW + 0.08), -0.35, 0);
    group.add(cornice);
  }

  // Grand monumental arch piers framing the far cavern entrance & near hall
  for (const zGate of [-30.5, 30.5]) {
    for (const side of [-1, 1]) {
      const pylon = new THREE.Mesh(new THREE.BoxGeometry(4.2, 34, 4.4), parapetMat);
      pylon.position.set(side * (WORLD_CONFIG.bridgeHalfW + 1.8), 11, zGate);
      pylon.receiveShadow = true;
      pylon.castShadow = true;
      group.add(pylon);
    }
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(WORLD_CONFIG.bridgeWidth + 7.8, 3.6, 4.6), parapetMat);
    lintel.position.set(0, 27.5, zGate);
    group.add(lintel);
  }

  // Bridge center divider removed — keep hidden/unmounted so the stone span is one unbroken bridge
  const wardMat = new THREE.MeshStandardMaterial({
    color: 0x000000,
    emissive: new THREE.Color(0x000000),
    emissiveIntensity: 0,
    transparent: true,
    opacity: 0,
    visible: false,
  });
  const wardGlowMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.1, 0.1), wardMat);
  wardGlowMesh.visible = false;

  // Kept invisible/unmounted to preserve interface compatibility without placing a glass wall between actors
  const wardWallMat = new THREE.MeshBasicMaterial({
    color: 0xbae6fd,
    transparent: true,
    opacity: 0,
    visible: false,
  });

  // Abyssal Magma Ocean at Y = -35
  const magmaMat = createAbyssMagmaMaterial();
  const magmaPlane = new THREE.Mesh(new THREE.PlaneGeometry(320, 320, 1, 1), magmaMat);
  magmaPlane.rotation.x = -Math.PI / 2;
  magmaPlane.position.set(0, WORLD_CONFIG.abyssY, 0);
  group.add(magmaPlane);

  // Massive fluted Dwarven stone pillars rising from the abyss into darkness
  const pillarMat = new THREE.MeshStandardMaterial({
    color: 0x161b24,
    normalMap: pbr.normalMap,
    roughness: 0.86,
    metalness: 0.1,
  });
  const pillarGeo = new THREE.CylinderGeometry(3.8, 4.4, 118, 12, 1);
  const plinthGeo = new THREE.BoxGeometry(10.5, 4.5, 10.5);
  const pillarPositions: [number, number, number][] = [
    [-28, -28, 1.0],
    [28, -28, 1.0],
    [-34, -4, 1.15],
    [34, -4, 1.15],
    [-30, 22, 1.05],
    [30, 22, 1.05],
    [-46, -54, 1.35],
    [46, -54, 1.35],
    [-18, -68, 1.2],
    [18, -68, 1.2],
    [-56, 8, 1.25],
    [56, 8, 1.25],
  ];
  for (const [x, z, s] of pillarPositions) {
    const p = new THREE.Mesh(pillarGeo, pillarMat);
    p.position.set(x, 14, z);
    p.scale.set(s, 1, s);
    group.add(p);
    const base = new THREE.Mesh(plinthGeo, pillarMat);
    base.position.set(x, -31, z);
    base.scale.set(s, 1, s);
    group.add(base);
  }

  // Height-based soft volumetric crimson mist layers drifting below the bridge
  const mistTex = createSoftGlowTexture('rgba(160, 42, 18, 0.24)', 'rgba(80, 12, 8, 0)');
  for (let i = 0; i < 6; i++) {
    const mist = new THREE.Mesh(
      new THREE.PlaneGeometry(110 + i * 16, 110 + i * 12),
      new THREE.MeshBasicMaterial({
        map: mistTex,
        transparent: true,
        opacity: 0.26,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    mist.rotation.x = -Math.PI / 2;
    mist.position.set((i % 2 === 0 ? -1 : 1) * 14, -22 + i * 2.2, -18 + (i - 3) * 12);
    group.add(mist);
  }

  // Subtle shafts of cold slate-blue subterranean skylight piercing down from cavern fissures
  const godRayMats: THREE.ShaderMaterial[] = [];
  const rayGeo = new THREE.PlaneGeometry(16, 62);
  const rayConfigs: [number, number, number, number][] = [
    [-20, 24, -14, -0.22],
    [22, 26, -8, 0.24],
    [0, 28, 12, -0.06],
    [-12, 26, -34, 0.16],
  ];
  for (const [x, y, z, rz] of rayConfigs) {
    const rm = createVolumetricGodRayMaterial();
    godRayMats.push(rm);
    const mesh = new THREE.Mesh(rayGeo, rm);
    mesh.position.set(x, y, z);
    mesh.rotation.z = rz;
    mesh.rotation.y = 0.25;
    group.add(mesh);
  }

  // Pre-allocated stone debris chunks for shatter climax
  const debrisPool: THREE.Mesh[] = [];
  const chunkGeo = new THREE.DodecahedronGeometry(0.95, 0);
  for (let i = 0; i < 24; i++) {
    const d = new THREE.Mesh(chunkGeo, parapetMat);
    d.visible = false;
    group.add(d);
    debrisPool.push(d);
  }

  return {
    group,
    farSpan,
    wardGlowMesh,
    wardWallMat,
    wardMat,
    deckMat,
    magmaMat,
    godRayMats,
    parapetBlocks,
    debrisPool,
    resetSpan: () => {
      farSpan.position.set(0, 0, 0);
      farSpan.rotation.set(0, 0, 0);
      deckMat.emissiveIntensity = 0.05;
      wardMat.emissiveIntensity = 0;
      debrisPool.forEach((d) => (d.visible = false));
    },
  };
}

export interface WizardActor {
  root: THREE.Group;
  body: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  cloakUniforms: { uTime: { value: number }; uWind: { value: number } };
  crystalMat: THREE.MeshPhysicalMaterial;
  crystalCore: THREE.Mesh;
  staffLight: THREE.PointLight;
  staffTip: THREE.Object3D;
  bladeMat: THREE.MeshStandardMaterial;
  runeEdgeMat: THREE.MeshBasicMaterial;
  swordTip: THREE.Object3D;
  slashRibbon: THREE.Mesh;
  slashRibbonMat: THREE.MeshBasicMaterial;
  shieldMesh: THREE.Mesh;
  shieldMat: THREE.ShaderMaterial;
  shieldRefractionMesh: THREE.Mesh;
}

export function buildWizardActor(
  robeTex: MaterialTexturePair,
  barkTex: MaterialTexturePair,
  isSoftwareGl: boolean,
): WizardActor {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  const robeMat = new THREE.MeshStandardMaterial({
    map: robeTex.map,
    normalMap: robeTex.normalMap,
    roughnessMap: robeTex.roughnessMap,
    roughness: 0.9,
    metalness: 0.05,
    color: new THREE.Color(0xc8ced6),
  });

  const cloakMat = new THREE.MeshStandardMaterial({
    map: robeTex.map,
    normalMap: robeTex.normalMap,
    roughness: 0.92,
    metalness: 0.04,
    color: new THREE.Color(0xdbe1e8),
    side: THREE.DoubleSide,
  });
  const cloakUniforms = applyCloakWindShader(cloakMat);

  const leatherMat = new THREE.MeshStandardMaterial({
    color: 0x3b2c20,
    roughness: 0.78,
    metalness: 0.12,
  });

  // Ground contact shadow
  const shadowTex = createSoftGlowTexture('rgba(0,0,0,0.65)', 'rgba(0,0,0,0)');
  const contactShadow = new THREE.Mesh(
    new THREE.PlaneGeometry(1.9, 1.9),
    new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, opacity: 0.55 }),
  );
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.y = 0.03;
  root.add(contactShadow);

  // Lower robe skirt (LatheGeometry for tailored silhouette)
  const skirtPts = [
    new THREE.Vector2(0.56, 0.0),
    new THREE.Vector2(0.46, 0.55),
    new THREE.Vector2(0.32, 1.15),
    new THREE.Vector2(0.36, 1.48),
  ];
  const skirt = new THREE.Mesh(new THREE.LatheGeometry(skirtPts, 18), robeMat);
  skirt.castShadow = true;
  skirt.receiveShadow = true;
  body.add(skirt);

  // Upper tunic + leather sash belt
  const tunic = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.3, 0.52, 14), robeMat);
  tunic.position.y = 1.42;
  tunic.castShadow = true;
  body.add(tunic);

  const belt = new THREE.Mesh(new THREE.TorusGeometry(0.33, 0.045, 8, 18), leatherMat);
  belt.rotation.x = Math.PI / 2;
  belt.position.y = 1.16;
  body.add(belt);

  // Shoulder mantle
  const mantle = new THREE.Mesh(new THREE.ConeGeometry(0.58, 0.42, 16, 1, true), cloakMat);
  mantle.position.y = 1.56;
  mantle.castShadow = true;
  body.add(mantle);

  // Flowing cloak with vertex-shader thermal updraft ripples
  const cloakGeo = new THREE.PlaneGeometry(0.98, 1.45, 10, 14);
  const cloak = new THREE.Mesh(cloakGeo, cloakMat);
  cloak.position.set(0, 0.96, 0.33);
  cloak.rotation.x = 0.14;
  cloak.castShadow = true;
  body.add(cloak);

  // Head, silver-white beard, pointed wizard hat
  const head = new THREE.Mesh(
    new THREE.SphereGeometry(0.18, 14, 12),
    new THREE.MeshStandardMaterial({ color: 0xd6bfa8, roughness: 0.72 }),
  );
  head.position.set(0, 1.82, 0);
  head.castShadow = true;
  body.add(head);

  const beardMat = new THREE.MeshStandardMaterial({ color: 0xe6e8ec, roughness: 0.95 });
  const beard = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.42, 10), beardMat);
  beard.rotation.x = Math.PI;
  beard.position.set(0, 1.62, -0.11);
  body.add(beard);

  const hatBrim = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.48, 0.04, 18), robeMat);
  hatBrim.position.set(0, 1.94, 0.01);
  hatBrim.rotation.x = -0.12;
  hatBrim.castShadow = true;
  body.add(hatBrim);

  const hatCone = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.68, 14), robeMat);
  hatCone.position.set(0, 2.26, 0.08);
  hatCone.rotation.x = -0.26;
  hatCone.castShadow = true;
  body.add(hatCone);

  // LEFT ARM — Ancient Gnarled Staff with Refractive Crystal Focus
  const leftArm = new THREE.Group();
  leftArm.position.set(-0.42, 1.48, -0.05);
  body.add(leftArm);

  const sleeveGeo = new THREE.CylinderGeometry(0.1, 0.15, 0.56, 10);
  const leftSleeve = new THREE.Mesh(sleeveGeo, robeMat);
  leftSleeve.position.set(-0.08, -0.16, -0.2);
  leftSleeve.rotation.x = 1.05;
  leftSleeve.castShadow = true;
  leftArm.add(leftSleeve);

  const staffGroup = new THREE.Group();
  staffGroup.position.set(-0.18, -0.08, -0.52);
  staffGroup.rotation.x = 0.12;
  leftArm.add(staffGroup);

  const staffCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, -1.18, 0),
    new THREE.Vector3(0.03, -0.45, 0.02),
    new THREE.Vector3(-0.04, 0.25, -0.02),
    new THREE.Vector3(0.02, 0.85, 0),
    new THREE.Vector3(0, 1.24, 0),
  ]);
  const staffMat = new THREE.MeshStandardMaterial({
    map: barkTex.map,
    normalMap: barkTex.normalMap,
    normalScale: new THREE.Vector2(1.4, 1.4),
    roughness: 0.88,
    metalness: 0.05,
  });
  const staffShaft = new THREE.Mesh(new THREE.TubeGeometry(staffCurve, 18, 0.042, 8, false), staffMat);
  staffShaft.castShadow = true;
  staffGroup.add(staffShaft);

  // Gnarled crown prongs cradling the refractive crystal
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    const prongCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(Math.cos(a) * 0.04, 1.12, Math.sin(a) * 0.04),
      new THREE.Vector3(Math.cos(a) * 0.14, 1.32, Math.sin(a) * 0.14),
      new THREE.Vector3(Math.cos(a) * 0.07, 1.54, Math.sin(a) * 0.07),
    ]);
    const prong = new THREE.Mesh(new THREE.TubeGeometry(prongCurve, 8, 0.018, 6, false), staffMat);
    staffGroup.add(prong);
  }

  // Translucent refractive crystal (transmission 0.9, ior 1.5 on GPU)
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
    emissiveIntensity: 1.25,
  });
  const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.11, 0), crystalMat);
  crystal.position.set(0, 1.36, 0);
  crystal.scale.set(0.85, 1.35, 0.85);
  staffGroup.add(crystal);

  const crystalCore = new THREE.Mesh(
    new THREE.SphereGeometry(0.052, 10, 10),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 3.3, 3.8) }),
  );
  crystalCore.position.set(0, 1.36, 0);
  staffGroup.add(crystalCore);

  const staffLight = new THREE.PointLight(0xdceeff, 11, 20, 1.6);
  staffLight.position.set(0, 1.36, 0);
  if (!isSoftwareGl) {
    staffLight.castShadow = true;
    staffLight.shadow.mapSize.set(512, 512);
    staffLight.shadow.bias = -0.002;
  }
  staffGroup.add(staffLight);

  const staffTip = new THREE.Object3D();
  staffTip.position.set(0, 1.4, 0);
  staffGroup.add(staffTip);

  // RIGHT ARM — Glamdring (Mirror-Polished Elven Broadsword)
  const rightArm = new THREE.Group();
  rightArm.position.set(0.42, 1.48, -0.05);
  body.add(rightArm);

  const rightSleeve = new THREE.Mesh(sleeveGeo, robeMat);
  rightSleeve.position.set(0.08, -0.16, -0.2);
  rightSleeve.rotation.x = 1.05;
  rightSleeve.castShadow = true;
  rightArm.add(rightSleeve);

  const swordGroup = new THREE.Group();
  swordGroup.position.set(0.16, -0.05, -0.45);
  swordGroup.rotation.set(-0.62, 0.08, -0.12);
  rightArm.add(swordGroup);

  const hiltMat = new THREE.MeshStandardMaterial({ color: 0xc2d0e0, metalness: 0.92, roughness: 0.2 });
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.028, 0.28, 8), leatherMat);
  grip.rotation.x = Math.PI / 2;
  swordGroup.add(grip);

  const pommel = new THREE.Mesh(new THREE.OctahedronGeometry(0.042, 0), hiltMat);
  pommel.position.z = 0.16;
  swordGroup.add(pommel);

  const crossguard = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.036, 0.042), hiltMat);
  crossguard.position.z = -0.14;
  swordGroup.add(crossguard);

  const bladeMat = new THREE.MeshStandardMaterial({
    color: 0xdbeafe,
    metalness: 0.95,
    roughness: 0.15,
    emissive: new THREE.Color(0x1f6fa8),
    emissiveIntensity: 0.45,
  });
  const blade = new THREE.Mesh(new THREE.BoxGeometry(0.078, 0.018, 1.24), bladeMat);
  blade.position.z = -0.78;
  blade.castShadow = true;
  swordGroup.add(blade);

  // Etched glowing cyan elvish rune fuller
  const runeEdgeMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0.55, 1.65, 2.6),
    transparent: true,
    opacity: 0.72,
    blending: THREE.AdditiveBlending,
  });
  const fuller = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.024, 0.98), runeEdgeMat);
  fuller.position.z = -0.72;
  swordGroup.add(fuller);

  const swordTip = new THREE.Object3D();
  swordTip.position.set(0, 0, -1.4);
  swordGroup.add(swordTip);

  // Motion-blur luminous slash ribbon
  const slashRibbonMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0.85, 1.9, 2.9),
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const slashRibbon = new THREE.Mesh(
    new THREE.RingGeometry(1.1, 2.25, 24, 1, -Math.PI * 0.6, Math.PI * 1.2),
    slashRibbonMat,
  );
  slashRibbon.position.set(0.1, 1.25, -0.7);
  slashRibbon.rotation.x = Math.PI * 0.48;
  root.add(slashRibbon);

  // Istari Sphere Shield (refraction MeshPhysicalMaterial + Fresnel Hex-Ripple Shader)
  const shieldGeo = new THREE.IcosahedronGeometry(2.35, 4);
  const shieldRefractionMesh = new THREE.Mesh(
    shieldGeo,
    new THREE.MeshPhysicalMaterial({
      color: 0xdbeeff,
      roughness: 0.08,
      metalness: 0.05,
      transmission: 0,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.FrontSide,
    }),
  );
  shieldRefractionMesh.position.y = 1.25;
  shieldRefractionMesh.renderOrder = 4;
  root.add(shieldRefractionMesh);

  const shieldMat = createShieldHexMaterial();
  const shieldMesh = new THREE.Mesh(shieldGeo, shieldMat);
  shieldMesh.position.y = 1.25;
  shieldMesh.renderOrder = 5;
  root.add(shieldMesh);

  return {
    root,
    body,
    leftArm,
    rightArm,
    cloakUniforms,
    crystalMat,
    crystalCore,
    staffLight,
    staffTip,
    bladeMat,
    runeEdgeMat,
    swordTip,
    slashRibbon,
    slashRibbonMat,
    shieldMesh,
    shieldMat,
    shieldRefractionMesh,
  };
}

export interface BalrogActor {
  root: THREE.Group;
  torso: THREE.Group;
  head: THREE.Group;
  jaw: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  leftWing: THREE.Group;
  rightWing: THREE.Group;
  skinMat: THREE.MeshStandardMaterial;
  eyeMat: THREE.MeshBasicMaterial;
  mawLight: THREE.PointLight;
  fireLight: THREE.PointLight;
  whipLight: THREE.PointLight;
  fireMats: THREE.ShaderMaterial[];
  wingMats: THREE.ShaderMaterial[];
  whipAnchor: THREE.Object3D;
  mouthAnchor: THREE.Object3D;
}

export function buildBalrogActor(
  skinTex: MaterialTexturePair,
  isSoftwareGl: boolean,
): BalrogActor {
  const root = new THREE.Group();
  const torso = new THREE.Group();
  torso.position.y = 3.2;
  root.add(torso);

  const skinMat = new THREE.MeshStandardMaterial({
    map: skinTex.map,
    normalMap: skinTex.normalMap,
    normalScale: new THREE.Vector2(1.9, 1.9),
    emissive: new THREE.Color(0xff5212),
    emissiveMap: skinTex.emissiveMap,
    emissiveIntensity: 1.55,
    roughness: 0.72,
    metalness: 0.18,
  });

  const hornMat = new THREE.MeshStandardMaterial({
    color: 0x16141a,
    roughness: 0.42,
    metalness: 0.32,
  });

  const eyeMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(3.6, 2.75, 0.9),
  });

  // Ground contact shadow
  const shadowTex = createSoftGlowTexture('rgba(0,0,0,0.75)', 'rgba(0,0,0,0)');
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(7.2, 6.2),
    new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, opacity: 0.72 }),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.04;
  root.add(shadow);

  // Muscular obsidian legs (digitigrade titan stance)
  for (const side of [-1, 1]) {
    const leg = new THREE.Group();
    leg.position.set(side * 1.15, 2.8, 0);
    const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.5, 2.1, 10), skinMat);
    thigh.position.set(0, -0.7, 0.25);
    thigh.rotation.x = -0.3;
    thigh.castShadow = true;
    leg.add(thigh);
    const shin = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.36, 1.9, 10), skinMat);
    shin.position.set(0, -1.9, -0.2);
    shin.rotation.x = 0.36;
    shin.castShadow = true;
    leg.add(shin);
    const hoof = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.45, 1.35), hornMat);
    hoof.position.set(0, -2.58, 0.25);
    leg.add(hoof);
    root.add(leg);
  }

  // Hunched massive chest / abdomen
  const waist = new THREE.Mesh(new THREE.CylinderGeometry(1.45, 1.1, 1.8, 12), skinMat);
  waist.position.set(0, -0.1, 0);
  waist.castShadow = true;
  torso.add(waist);

  const chest = new THREE.Mesh(new THREE.DodecahedronGeometry(2.15, 1), skinMat);
  chest.position.set(0, 1.65, 0.35);
  chest.scale.set(1.22, 1.05, 0.96);
  chest.castShadow = true;
  torso.add(chest);

  // Armored shoulder pauldrons & jagged dorsal spikes
  for (const side of [-1, 1]) {
    const shoulder = new THREE.Mesh(new THREE.DodecahedronGeometry(1.05, 0), skinMat);
    shoulder.position.set(side * 2.35, 2.35, 0.25);
    shoulder.scale.set(1.15, 0.95, 1.0);
    shoulder.castShadow = true;
    torso.add(shoulder);
  }
  for (let i = 0; i < 5; i++) {
    const spike = new THREE.Mesh(new THREE.ConeGeometry(0.28, 1.45 - i * 0.14, 6), hornMat);
    spike.position.set(0, 3.3 - i * 0.65, -1.1 - i * 0.12);
    spike.rotation.x = -0.68;
    torso.add(spike);
  }

  // Head & hinged snarling jaw radiating internal firelight
  const head = new THREE.Group();
  head.position.set(0, 3.15, 1.35);
  torso.add(head);

  const skull = new THREE.Mesh(new THREE.DodecahedronGeometry(0.95, 1), skinMat);
  skull.scale.set(0.96, 1.0, 1.24);
  skull.castShadow = true;
  head.add(skull);

  // Glowing molten white-gold eyes
  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 10), eyeMat);
    eye.scale.set(1.3, 0.72, 0.8);
    eye.position.set(side * 0.42, 0.26, 0.98);
    head.add(eye);

    // Massive curved ridged horns
    const hornCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.65, 0.52, 0.1),
      new THREE.Vector3(side * 1.45, 1.2, -0.3),
      new THREE.Vector3(side * 2.05, 1.55, 0.55),
      new THREE.Vector3(side * 1.85, 2.15, 1.15),
    ]);
    const horn = new THREE.Mesh(new THREE.TubeGeometry(hornCurve, 18, 0.24, 8, false), hornMat);
    horn.castShadow = true;
    head.add(horn);
  }

  const jaw = new THREE.Group();
  jaw.position.set(0, -0.32, 0.58);
  head.add(jaw);

  const lowerJaw = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.36, 1.05), skinMat);
  lowerJaw.position.set(0, -0.1, 0.35);
  jaw.add(lowerJaw);

  // Jagged glowing fangs inside roaring maw
  const fangMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 1.65, 0.8) });
  for (let i = -2; i <= 2; i++) {
    const f = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.28, 5), fangMat);
    f.position.set(i * 0.2, 0.18, 0.72);
    jaw.add(f);
  }

  const mawLight = new THREE.PointLight(0xff8a1f, 8, 16, 1.6);
  mawLight.position.set(0, -0.1, 0.9);
  head.add(mawLight);

  const mouthAnchor = new THREE.Object3D();
  mouthAnchor.position.set(0, -0.12, 1.15);
  head.add(mouthAnchor);

  // Muscular arms + claws
  const leftArm = new THREE.Group();
  leftArm.position.set(-2.5, 2.2, 0.35);
  torso.add(leftArm);
  const rightArm = new THREE.Group();
  rightArm.position.set(2.5, 2.2, 0.35);
  torso.add(rightArm);

  for (const [arm, side] of [
    [leftArm, -1],
    [rightArm, 1],
  ] as const) {
    const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.42, 2.4, 10), skinMat);
    upper.position.set(side * 0.25, -1.1, 0.2);
    upper.rotation.z = side * 0.22;
    upper.castShadow = true;
    arm.add(upper);

    const fore = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.32, 2.2, 10), skinMat);
    fore.position.set(side * 0.42, -2.55, 0.95);
    fore.rotation.x = -0.82;
    fore.castShadow = true;
    arm.add(fore);

    const claw = new THREE.Mesh(new THREE.DodecahedronGeometry(0.45, 0), hornMat);
    claw.position.set(side * 0.42, -3.15, 1.85);
    arm.add(claw);
  }

  const whipAnchor = new THREE.Object3D();
  whipAnchor.position.set(0.42, -3.15, 1.9);
  rightArm.add(whipAnchor);

  // Colossal tattered shadow-smoke wings
  const wingMats: THREE.ShaderMaterial[] = [];
  const makeWing = (side: -1 | 1): THREE.Group => {
    const wg = new THREE.Group();
    wg.position.set(side * 1.65, 2.55, -1.05);

    const boneCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(side * 3.1, 2.9, -0.8),
      new THREE.Vector3(side * 6.8, 3.6, -0.4),
      new THREE.Vector3(side * 9.0, 1.6, 0.6),
    ]);
    wg.add(new THREE.Mesh(new THREE.TubeGeometry(boneCurve, 18, 0.16, 6, false), hornMat));

    const wm = createShadowWingMaterial();
    wingMats.push(wm);
    const membrane = new THREE.Mesh(new THREE.PlaneGeometry(9.6, 6.2, 1, 1), wm);
    membrane.position.set(side * 4.8, 0.7, -0.2);
    membrane.rotation.y = side > 0 ? -0.18 : Math.PI + 0.18;
    wg.add(membrane);
    return wg;
  };
  const leftWing = makeWing(-1);
  const rightWing = makeWing(1);
  torso.add(leftWing);
  torso.add(rightWing);

  // Layered multi-plane volumetric blackbody fire enveloping back, shoulders, and crown
  const fireMats: THREE.ShaderMaterial[] = [];
  const flamePlanes: [number, number, number, number, number, number][] = [
    [0, 3.55, -1.0, 4.8, 5.8, 0],
    [0, 3.2, -1.45, 5.6, 6.2, 0.35],
    [-1.9, 3.0, -0.65, 3.2, 4.6, -0.42],
    [1.9, 3.0, -0.65, 3.2, 4.6, 0.42],
    [0, 4.35, -0.15, 3.2, 4.2, Math.PI / 2],
  ];
  for (const [x, y, z, w, h, ry] of flamePlanes) {
    const fm = createVolumetricFireMaterial();
    fireMats.push(fm);
    const p = new THREE.Mesh(new THREE.PlaneGeometry(w, h, 4, 8), fm);
    p.position.set(x, y, z);
    p.rotation.y = ry;
    torso.add(p);
  }

  // Two high-intensity flickering dynamic orange-red PointLights (back/chest + whip tip)
  const fireLight = new THREE.PointLight(0xff6418, 85, 42, 1.45);
  fireLight.position.set(0, 2.8, 1.2);
  if (!isSoftwareGl) {
    fireLight.castShadow = true;
    fireLight.shadow.mapSize.set(1024, 1024);
    fireLight.shadow.bias = -0.0015;
  }
  torso.add(fireLight);

  const whipLight = new THREE.PointLight(0xff7b1f, 34, 24, 1.5);
  whipLight.position.set(0, 2, -6);

  return {
    root,
    torso,
    head,
    jaw,
    leftArm,
    rightArm,
    leftWing,
    rightWing,
    skinMat,
    eyeMat,
    mawLight,
    fireLight,
    whipLight,
    fireMats,
    wingMats,
    whipAnchor,
    mouthAnchor,
  };
}

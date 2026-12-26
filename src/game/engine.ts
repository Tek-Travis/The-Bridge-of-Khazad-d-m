import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import {
  BalrogAttackType,
  BalrogStatus,
  COMBAT_CONFIG,
  CameraMode,
  GamePhase,
  HudSnapshot,
  INITIAL_HUD,
  WORLD_CONFIG,
} from './types';
import {
  createBridgePBRTextures,
  createRuneGlyphTexture,
  createSoftGlowTexture,
  createStaffBarkTextures,
} from './textures';
import {
  CinematicShader,
  createCurlEmberSystem,
  createVolumetricGodRayMaterial,
  createWhipFireMaterial,
} from './shaders';
import { BridgeWorld, buildKhazadDumEnvironment } from './actors';
import {
  ImportedBalrogRig,
  ImportedGandalfRig,
  loadImportedBalrog,
  loadImportedGandalf,
} from './modelLoader';
import { CinemaAudioEngine } from './audio';

// Reusable scratch math objects (zero-GC inside render loop)
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _vDown = new THREE.Vector3(0, -1, 0);
const _rayOrigin = new THREE.Vector2();

interface MeteorItem {
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  start: THREE.Vector3;
  target: THREE.Vector3;
  progress: number;
  duration: number;
  active: boolean;
}

interface BurstParticle {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  kind: 'spark' | 'wind' | 'breath' | 'dust';
  active: boolean;
}

interface RuneFloat {
  sprite: THREE.Sprite;
  velY: number;
  life: number;
  maxLife: number;
  active: boolean;
}

interface RingWave {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
  maxScale: number;
  active: boolean;
}

export class KhazadDumEngine {
  private container: HTMLElement;
  private onHud: (s: HudSnapshot) => void;
  private renderer!: THREE.WebGLRenderer;
  private scene!: THREE.Scene;
  private camera!: THREE.PerspectiveCamera;
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private cinePass: ShaderPass | null = null;
  private smaaPass: SMAAPass | null = null;
  private isSoftwareGl = false;

  private audio = new CinemaAudioEngine();
  private world!: BridgeWorld;
  private wizard: ImportedGandalfRig | null = null;
  private balrog: ImportedBalrogRig | null = null;
  private modelsReady = false;
  private walkPhase = 0;
  private embers!: { points: THREE.Points; material: THREE.ShaderMaterial };

  // Verlet flaming whip (dark charred idle, ignites only on windup/slash)
  private whipNodes: THREE.Vector3[] = [];
  private whipPrev: THREE.Vector3[] = [];
  private whipMesh!: THREE.Mesh;
  private whipMat!: THREE.ShaderMaterial;
  private whipActive = false;
  private whipGlow = 0;
  private whipAttackHitDone = false;
  private swordAttackHitDone = false;

  // Spell FX pools
  private lightningLines: THREE.Line[] = [];
  private lightningTimer = 0;
  private novaSphere!: THREE.Mesh;
  private novaMat!: THREE.MeshBasicMaterial;
  private novaTimer = 0;
  private pillarGroup!: THREE.Group;
  private pillarMat!: THREE.ShaderMaterial;
  private pillarTimer = 0;
  private meteors: MeteorItem[] = [];
  private runes: RuneFloat[] = [];
  private waves: RingWave[] = [];

  // Particle pool for fire breath (shield-deflecting!), sparks, wind, dust
  private readonly maxParticles = 620;
  private particles: BurstParticle[] = [];
  private particlePositions!: Float32Array;
  private particleColors!: Float32Array;
  private particleGeo!: THREE.BufferGeometry;
  private breathActiveTimer = 0;

  // Input
  private keys = new Set<string>();
  private pointerNdc = new THREE.Vector2(0, 0.08);
  private raycaster = new THREE.Raycaster();
  private bridgePlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private aimPoint = new THREE.Vector3(0, 1.5, -14);

  // Game State
  private phase: GamePhase = 'title';
  private cameraMode: CameraMode = 'third';
  private playerPos = new THREE.Vector3(0, 0, 14);
  private playerVel = new THREE.Vector3();
  private playerHp: number = COMBAT_CONFIG.playerMaxHp;
  private willpower: number = COMBAT_CONFIG.maxWillpower;
  private dodgeTimer = 0;
  private dodgeDir = new THREE.Vector3();
  private shieldActive = false;
  private shieldRaisedAt = 0;
  private shieldImpact = 0;
  private shieldParryVisual = 0;
  private protectionTimer = 0;
  private slashAnim = 0;
  private slashCombo = 0;
  private staffSlamAnim = 0;
  private staffRaiseAnim = 0;
  private staffBeamTimer = 0;
  private staffBeamMax = 0.36;
  private cooldowns = { slash: 0, dodge: 0, light: 0, speech: 0, pillar: 0 };

  private balrogPos = new THREE.Vector3(0, 0, -14.5);
  private balrogVelX = 0;
  private balrogVelZ = 0;
  private balrogYaw = 0;
  private playerYaw = 0;
  private balrogHp: number = COMBAT_CONFIG.balrogMaxHp;
  private balrogPhase: 1 | 2 | 3 | 4 = 1;
  private balrogStatus: BalrogStatus = 'calm';
  private balrogStatusTimer = 0;
  private balrogAttack: BalrogAttackType = 'none';
  private balrogAttackStage: 'idle' | 'windup' | 'active' | 'recover' = 'idle';
  private balrogAttackTimer = 1.4;
  private balrogAttackDur = 1.2;
  private balrogLaneX = 0;
  private balrogTargetZ = -8.5;
  private balrogIdleVariantTimer = 3.8;
  private balrogJumpStage: 'none' | 'takeoff' | 'fly' | 'land' = 'none';
  private balrogFlightHeight = 0;
  private balrogLeapStart = new THREE.Vector3();
  private balrogLeapTarget = new THREE.Vector3();
  private balrogLeapFlyTime = 0;
  private balrogLeapFlyDur = 1.05;
  private balrogIgniteTimer = 0;
  private balrogRoarHitDone = false;
  private balrogTurnClip: 'none' | 'left' | 'right' = 'none';
  private balrogLastHitClip: 'mubalrog_hita' | 'mubalrog_hitb' = 'mubalrog_hita';
  private balrogDeathStarted = false;
  private balrogAnimLocked = 0;

  private clock = new THREE.Clock();
  private elapsed = 0;
  private duelTime = 0;
  private parries = 0;
  private hitstop = 0;
  private timeScale = 1.0;
  private trauma = 0;
  private damageFlash = 0;
  private parryFlash = 0;
  private speechFlash = 0;
  private lightFlash = 0;
  private exposureSpike = 0;
  private calloutText = '';
  private calloutTimer = 0;
  private defeatReason: 'fallen' | 'abyss' | '' = '';
  private finaleTimer = 0;
  private finaleTarget: 'balrog' | 'player' = 'balrog';

  private camPosCurrent = new THREE.Vector3(2.2, 4.4, 21.8);
  private camLookCurrent = new THREE.Vector3(0, 3.2, -12);
  private frameId = 0;
  private disposed = false;
  private hudThrottle = 0;
  private disposables: Array<() => void> = [];

  constructor(container: HTMLElement, onHud: (s: HudSnapshot) => void) {
    this.container = container;
    this.onHud = onHud;
    this.init();
  }

  private detectSoftwareWebGL(): boolean {
    try {
      const probe = document.createElement('canvas');
      const gl = probe.getContext('webgl2') || probe.getContext('webgl');
      if (!gl) return true;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      const gpu = String(gl.getParameter(param) || '');
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    } catch {
      return true;
    }
  }

  private init(): void {
    this.isSoftwareGl = this.detectSoftwareWebGL();
    try {
      this.renderer = new THREE.WebGLRenderer({
        antialias: false, // SMAA handles AA in composer
        powerPreference: 'high-performance',
      });
    } catch {
      this.onHud({ ...INITIAL_HUD, webglError: 'WebGL2 is unavailable in this browser context.' });
      return;
    }

    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.container.appendChild(this.renderer.domElement);

    // WebGL context loss/restore guards
    const onLost = (e: Event) => {
      e.preventDefault();
      cancelAnimationFrame(this.frameId);
      clearTimeout(this.frameId);
    };
    const onRestored = () => this.scheduleNext();
    this.renderer.domElement.addEventListener('webglcontextlost', onLost);
    this.renderer.domElement.addEventListener('webglcontextrestored', onRestored);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x060910);
    this.scene.fog = new THREE.FogExp2(0x0b1019, 0.0145);

    this.camera = new THREE.PerspectiveCamera(58, w / h, 0.25, 260);
    this.camera.position.copy(this.camPosCurrent);

    // Dynamic dark-cavern-and-magma PMREM environment reflection map
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(0x0d1524);
    const envBot = new THREE.Mesh(
      new THREE.SphereGeometry(20, 16, 12, 0, Math.PI * 2, Math.PI * 0.52, Math.PI * 0.48),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 0.58, 0.12), side: THREE.BackSide }),
    );
    const envTop = new THREE.Mesh(
      new THREE.SphereGeometry(18, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.38),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0.55, 0.85, 1.35), side: THREE.BackSide }),
    );
    envScene.add(envBot, envTop);
    const envRT = pmrem.fromScene(envScene, 0.08);
    this.scene.environment = envRT.texture;
    pmrem.dispose();
    this.disposables.push(() => envRT.dispose());

    // Cool slate-blue cavern rim lighting + crimson magma underglow + key light
    const hemi = new THREE.HemisphereLight(0x6b92bd, 0x8a2c12, 1.05);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(0x9bc0e8, 1.25);
    key.position.set(-18, 34, 24);
    if (!this.isSoftwareGl) {
      key.castShadow = true;
      key.shadow.mapSize.set(2048, 2048);
      key.shadow.camera.near = 6;
      key.shadow.camera.far = 96;
      key.shadow.camera.left = -26;
      key.shadow.camera.right = 26;
      key.shadow.camera.top = 34;
      key.shadow.camera.bottom = -34;
      key.shadow.bias = -0.0005;
      key.shadow.normalBias = 0.03;
    }
    this.scene.add(key);

    const underGlow = new THREE.PointLight(0xd63612, 62, 68, 1.35);
    underGlow.position.set(0, -14, -8);
    this.scene.add(underGlow);

    // Procedural PBR textures for bridge environment & Gandalf's gnarled staff
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    const bridgePbr = createBridgePBRTextures(maxAniso);
    const barkTex = createStaffBarkTextures(maxAniso);
    this.disposables.push(bridgePbr.dispose, barkTex.dispose);

    // Build World
    this.world = buildKhazadDumEnvironment(bridgePbr);
    this.scene.add(this.world.group);

    // Load & procedurally rig both imported GLB models asynchronously
    Promise.all([
      loadImportedGandalf(barkTex, this.isSoftwareGl, maxAniso),
      loadImportedBalrog(this.isSoftwareGl, maxAniso),
    ])
      .then(([gandalfRig, balrogRig]) => {
        if (this.disposed) {
          gandalfRig.dispose();
          balrogRig.dispose();
          return;
        }
        this.wizard = gandalfRig;
        this.wizard.root.position.copy(this.playerPos);
        this.scene.add(this.wizard.root);
        this.scene.add(this.wizard.staffBeamMesh);
        this.disposables.push(() => {
          this.scene.remove(gandalfRig.staffBeamMesh);
          gandalfRig.dispose();
        });

        this.balrog = balrogRig;
        this.balrog.root.position.copy(this.balrogPos);
        this.scene.add(this.balrog.root);
        this.scene.add(this.balrog.whipLight);
        this.disposables.push(balrogRig.dispose);

        this.modelsReady = true;
        this.pushHud();
      })
      .catch((err) => {
        console.error('Failed to load imported 3D models:', err);
        this.onHud({
          ...INITIAL_HUD,
          webglError: 'Could not load the uploaded 3D character models.',
        });
      });

    // GPU curl-noise rising ember particles
    this.embers = createCurlEmberSystem(this.isSoftwareGl ? 700 : 2200);
    this.scene.add(this.embers.points);

    // Verlet flaming whip
    this.initVerletWhip();
    // Spell FX & particle pool
    this.initSpellPools();

    // Multi-pass HDR EffectComposer on GPU
    if (!this.isSoftwareGl) {
      const rt = new THREE.WebGLRenderTarget(w, h, {
        type: THREE.HalfFloatType,
        format: THREE.RGBAFormat,
        colorSpace: THREE.LinearSRGBColorSpace,
      });
      this.composer = new EffectComposer(this.renderer, rt);
      this.composer.addPass(new RenderPass(this.scene, this.camera));

      this.bloomPass = new UnrealBloomPass(new THREE.Vector2(w, h), 0.9, 0.65, 0.85);
      this.composer.addPass(this.bloomPass);

      this.cinePass = new ShaderPass(CinematicShader);
      this.cinePass.uniforms.uResolution.value.set(w, h);
      this.composer.addPass(this.cinePass);

      this.smaaPass = new SMAAPass();
      this.composer.addPass(this.smaaPass);

      this.renderer.compile(this.scene, this.camera);
    }

    this.bindEvents();
    this.pushHud();
    this.clock.start();
    this.scheduleNext();
  }

  private initVerletWhip(): void {
    const segs = 16;
    for (let i = 0; i < segs; i++) {
      const v = new THREE.Vector3(2.8, 4.5 - i * 0.14, -14 + i * 0.55);
      this.whipNodes.push(v.clone());
      this.whipPrev.push(v.clone());
    }
    this.whipMat = createWhipFireMaterial();
    const curve = new THREE.CatmullRomCurve3(this.whipNodes);
    this.whipMesh = new THREE.Mesh(new THREE.TubeGeometry(curve, 24, 0.16, 6, false), this.whipMat);
    this.whipMesh.frustumCulled = false;
    this.scene.add(this.whipMesh);
  }

  private initSpellPools(): void {
    // Branching fractal sky-lightning lines
    for (let i = 0; i < 4; i++) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(22 * 3), 3));
      const m = new THREE.LineBasicMaterial({
        color: i === 0 ? new THREE.Color(2.2, 3.0, 4.2) : new THREE.Color(0.9, 1.8, 3.2),
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
      });
      const line = new THREE.Line(g, m);
      line.frustumCulled = false;
      this.scene.add(line);
      this.lightningLines.push(line);
    }

    // Light of Anor expanding blinding nova sphere
    this.novaMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(4.5, 4.2, 3.4),
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.novaSphere = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), this.novaMat);
    this.scene.add(this.novaSphere);

    // Flame of Anor celestial vertical pillar
    this.pillarGroup = new THREE.Group();
    this.pillarMat = createVolumetricGodRayMaterial();
    this.pillarMat.uniforms.uColor.value.set(0xfff0c2);
    this.pillarMat.uniforms.uOpacity.value = 0;
    const cylGeo = new THREE.CylinderGeometry(2.6, 3.2, 54, 24, 1, true);
    const cyl = new THREE.Mesh(cylGeo, this.pillarMat);
    cyl.position.y = 26;
    const inner = new THREE.Mesh(
      new THREE.CylinderGeometry(1.1, 1.4, 54, 16, 1, true),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(3.8, 3.5, 2.6),
        transparent: true,
        opacity: 0.75,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    inner.position.y = 26;
    this.pillarGroup.add(cyl, inner);
    this.pillarGroup.visible = false;
    this.scene.add(this.pillarGroup);

    // Molten slag meteor pool (NO pre-impact floor area markers or splash rings!)
    const meteorMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 1.1, 0.25) });
    for (let i = 0; i < 6; i++) {
      const mesh = new THREE.Mesh(new THREE.DodecahedronGeometry(0.68, 1), meteorMat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.meteors.push({
        mesh,
        pos: new THREE.Vector3(),
        start: new THREE.Vector3(),
        target: new THREE.Vector3(),
        progress: 0,
        duration: 1.5,
        active: false,
      });
    }

    // Floating ancient glowing rune sprites for Wizard Speech
    const chars = ['ᚦ', 'ᚱ', 'ᚨ', 'ᛟ', 'ᛊ', 'ᛉ', 'ᚹ', 'ᛞ'];
    for (let i = 0; i < 14; i++) {
      const tex = createRuneGlyphTexture(chars[i % chars.length]);
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: tex,
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      sprite.scale.set(1.8, 1.8, 1);
      this.scene.add(sprite);
      this.runes.push({ sprite, velY: 2.8, life: 0, maxLife: 1.4, active: false });
    }

    // Expanding shockwave rings
    const ringGeo = new THREE.RingGeometry(0.6, 1.0, 40);
    for (let i = 0; i < 6; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(2.4, 2.1, 1.4),
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(ringGeo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.y = 0.1;
      mesh.visible = false;
      this.scene.add(mesh);
      this.waves.push({ mesh, mat, life: 0, maxLife: 0.8, maxScale: 16, active: false });
    }

    // Dynamic particle buffer for fire breath (shield-parting!), sparks, wind, dust
    this.particlePositions = new Float32Array(this.maxParticles * 3);
    this.particleColors = new Float32Array(this.maxParticles * 3);
    for (let i = 0; i < this.maxParticles; i++) {
      this.particles.push({
        pos: new THREE.Vector3(0, -100, 0),
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 1,
        kind: 'spark',
        active: false,
      });
      this.particlePositions[i * 3 + 1] = -100;
    }
    this.particleGeo = new THREE.BufferGeometry();
    this.particleGeo.setAttribute('position', new THREE.BufferAttribute(this.particlePositions, 3));
    this.particleGeo.setAttribute('color', new THREE.BufferAttribute(this.particleColors, 3));
    const pTex = createSoftGlowTexture('rgba(255,255,255,1)', 'rgba(255,140,40,0)');
    const pMat = new THREE.PointsMaterial({
      size: 0.95,
      map: pTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
    });
    const points = new THREE.Points(this.particleGeo, pMat);
    points.frustumCulled = false;
    this.scene.add(points);
  }

  private spawnParticle(
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    maxLife: number,
    kind: BurstParticle['kind'],
  ): void {
    for (let i = 0; i < this.maxParticles; i++) {
      const p = this.particles[i];
      if (!p.active) {
        p.active = true;
        p.pos.copy(pos);
        p.vel.copy(vel);
        p.life = 0;
        p.maxLife = maxLife;
        p.kind = kind;
        return;
      }
    }
  }

  private spawnRingWave(x: number, z: number, colorHex: number, maxScale: number, duration = 0.85): void {
    const w = this.waves.find((it) => !it.active);
    if (!w) return;
    w.active = true;
    w.life = 0;
    w.maxLife = duration;
    w.maxScale = maxScale;
    w.mesh.position.set(x, 0.14, z);
    w.mesh.scale.setScalar(0.5);
    w.mesh.visible = true;
    w.mat.color.setHex(colorHex).multiplyScalar(2.4);
    w.mat.opacity = 0.95;
  }

  private triggerCallout(text: string, duration = 2.0): void {
    this.calloutText = text;
    this.calloutTimer = duration;
  }

  // Public Controls
  public startDuel(): void {
    this.audio.unlock();
    this.audio.playSoundtrack(true);
    this.resetState();
    this.phase = 'playing';
    this.triggerCallout('Hold the Bridge', 2.0);
    window.setTimeout(() => {
      if (!this.disposed && this.phase === 'playing') {
        this.audio.playBalrogVoice('roar', true);
      }
    }, 380);
    this.pushHud();
  }

  public toggleCamera(): void {
    this.cameraMode = this.cameraMode === 'third' ? 'first' : 'third';
    this.pushHud();
  }

  public toggleMute(): void {
    this.audio.unlock();
    this.audio.setMuted(!this.audio.muted);
    this.pushHud();
  }

  public setVolume(v: number): void {
    this.audio.unlock();
    this.audio.setVolume(v);
    this.pushHud();
  }

  public setMusicVolume(v: number): void {
    this.audio.unlock();
    this.audio.setMusicVolume(v);
    this.pushHud();
  }

  public setSfxVolume(v: number): void {
    this.audio.unlock();
    this.audio.setSfxVolume(v);
    this.pushHud();
  }

  public triggerSpell(key: 'slash' | 'shield' | 'light' | 'speech' | 'pillar' | 'dodge', down = true): void {
    this.audio.unlock();
    if (this.phase !== 'playing') return;
    if (key === 'shield') {
      if (down && !this.shieldActive && this.willpower > 6) {
        this.shieldActive = true;
        this.shieldRaisedAt = this.elapsed;
      } else if (!down) {
        this.shieldActive = false;
      }
      return;
    }
    if (!down) return;
    if (key === 'slash') this.castSlash();
    if (key === 'dodge') this.castDodge();
    if (key === 'light') this.castLightOfAnor();
    if (key === 'speech') this.castWizardSpeech();
    if (key === 'pillar') this.castFlamePillar();
  }

  private resetState(): void {
    this.world.resetSpan();
    this.playerPos.set(0, 0, 14);
    this.playerVel.set(0, 0, 0);
    this.playerHp = COMBAT_CONFIG.playerMaxHp;
    this.willpower = COMBAT_CONFIG.maxWillpower;
    this.dodgeTimer = 0;
    this.shieldActive = false;
    this.shieldImpact = 0;
    this.shieldParryVisual = 0;
    this.protectionTimer = 0;
    this.cooldowns = { slash: 0, dodge: 0, light: 0, speech: 0, pillar: 0 };

    this.balrogPos.set(0, 0, -14.5);
    this.balrogVelX = 0;
    this.balrogVelZ = 0;
    this.balrogYaw = 0;
    this.playerYaw = 0;
    if (this.balrog) {
      this.balrog.root.position.copy(this.balrogPos);
      this.balrog.root.rotation.set(0, 0, 0);
      this.balrog.setFade(1.0);
      this.balrog.resetAnimation();
    }
    if (this.wizard) {
      this.wizard.setFade(1.0);
      this.wizard.staffBeamMesh.visible = false;
      this.wizard.staffBeamMat.uniforms.uIntensity.value = 0;
    }
    if (this.whipMesh) this.whipMesh.visible = true;
    this.staffBeamTimer = 0;
    this.balrogHp = COMBAT_CONFIG.balrogMaxHp;
    this.balrogPhase = 1;
    this.balrogStatus = 'calm';
    this.balrogStatusTimer = 0;
    this.balrogAttack = 'none';
    this.balrogAttackStage = 'idle';
    this.balrogAttackTimer = 1.6;
    this.balrogIdleVariantTimer = 4.0;
    this.balrogJumpStage = 'none';
    this.balrogFlightHeight = 0;
    this.balrogLeapFlyTime = 0;
    this.balrogIgniteTimer = 0;
    this.balrogRoarHitDone = false;
    this.balrogTurnClip = 'none';
    this.balrogDeathStarted = false;
    this.balrogAnimLocked = 0;
    this.breathActiveTimer = 0;
    this.whipActive = false;
    this.whipGlow = 0;
    this.swordAttackHitDone = false;

    this.meteors.forEach((m) => {
      m.active = false;
      m.mesh.visible = false;
    });
    this.particles.forEach((p) => (p.active = false));
    this.waves.forEach((w) => {
      w.active = false;
      w.mesh.visible = false;
    });
    this.pillarTimer = 0;
    this.pillarGroup.visible = false;
    this.novaTimer = 0;
    this.novaMat.opacity = 0;

    this.duelTime = 0;
    this.parries = 0;
    this.timeScale = 1.0;
    this.trauma = 0;
    this.hitstop = 0;
    this.damageFlash = 0;
    this.parryFlash = 0;
    this.speechFlash = 0;
    this.lightFlash = 0;
    this.exposureSpike = 0;
    this.defeatReason = '';
    this.finaleTimer = 0;
    this.finaleTarget = 'balrog';
  }

  private castDodge(): void {
    if (this.cooldowns.dodge > 0 || this.willpower < COMBAT_CONFIG.costs.dodge) return;
    this.cooldowns.dodge = COMBAT_CONFIG.cooldowns.dodge;
    this.willpower = Math.max(0, this.willpower - COMBAT_CONFIG.costs.dodge);
    this.dodgeTimer = 0.28;
    const dx = (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) -
      (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
    const dz = (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0) -
      (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0);
    this.dodgeDir.set(dx !== 0 || dz !== 0 ? dx : (this.playerPos.x > 0 ? -1 : 1), 0, dz).normalize();
    this.audio.playDodge();
    for (let i = 0; i < 20; i++) {
      this.spawnParticle(
        _v1.set(this.playerPos.x, 1.0 + Math.random() * 0.8, this.playerPos.z),
        _v2.set(-this.dodgeDir.x * (4 + Math.random() * 4), Math.random() * 2, -this.dodgeDir.z * 3),
        0.42,
        'wind',
      );
    }
  }

  private castSlash(): void {
    if (this.cooldowns.slash > 0) return;
    this.cooldowns.slash = COMBAT_CONFIG.cooldowns.slash;
    this.slashAnim = 0.32;
    this.slashCombo = (this.slashCombo + 1) % 2;

    const launchLightning = this.willpower >= COMBAT_CONFIG.costs.lightning;
    if (launchLightning) {
      this.willpower -= COMBAT_CONFIG.costs.lightning;
      this.staffBeamTimer = 0.36;
      this.staffBeamMax = 0.36;
      this.spawnFractalLightning();
      // Splitting incoming fire breath with Sword Lightning
      if (this.breathActiveTimer > 0) {
        this.breathActiveTimer *= 0.4;
        this.triggerCallout('Flame Stream Cleaved', 1.2);
      }
      const mult = this.balrogStatus === 'blinded' || this.balrogStatus === 'staggered' ? 1.45 : 1.0;
      this.damageBalrog(Math.round(36 * mult));
    }
    this.audio.playSwordSlash(launchLightning);
    this.trauma = Math.min(1, this.trauma + 0.14);

    // Close-range whip deflection
    if (this.whipActive && !this.whipAttackHitDone) {
      const tip = this.whipNodes[this.whipNodes.length - 1];
      if (tip.distanceTo(this.playerPos) < 4.5) {
        this.whipAttackHitDone = true;
        this.parries += 1;
        this.parryFlash = 0.8;
        this.audio.playParry();
        this.spawnShieldSparks(tip, 24);
        this.triggerCallout('Whip Deflected', 1.2);
      }
    }
  }

  private spawnFractalLightning(): void {
    this.lightningTimer = 0.24;
    const start = _v1;
    if (this.wizard) {
      this.wizard.staffTip.getWorldPosition(start);
    } else {
      start.set(this.playerPos.x - 0.55, 2.2, this.playerPos.z - 0.5);
    }
    const end = _v2.set(
      this.balrogPos.x + (Math.random() - 0.5) * 2.2,
      4.2 + Math.random() * 2.6,
      this.balrogPos.z + (Math.random() - 0.5) * 1.4,
    );

    this.lightningLines.forEach((line, idx) => {
      const attr = line.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = attr.array as Float32Array;
      const count = 22;
      const branch = idx > 0;
      const bStart = branch ? 0.25 + idx * 0.18 : 0;
      for (let i = 0; i < count; i++) {
        const t = i / (count - 1);
        const lerpT = branch ? bStart + t * (0.45) : t;
        const jitter = (1 - Math.abs(t - 0.5) * 1.8) * (branch ? 2.4 : 1.6);
        arr[i * 3] = THREE.MathUtils.lerp(start.x, end.x, lerpT) + (Math.random() - 0.5) * jitter;
        arr[i * 3 + 1] = THREE.MathUtils.lerp(start.y, end.y, lerpT) + (Math.random() - 0.5) * jitter + (branch ? (idx % 2 === 0 ? 1.8 : -1.2) * t : 0);
        arr[i * 3 + 2] = THREE.MathUtils.lerp(start.z, end.z, lerpT) + (Math.random() - 0.5) * jitter * 0.4;
      }
      attr.needsUpdate = true;
      (line.material as THREE.LineBasicMaterial).opacity = branch ? 0.65 : 1.0;
    });
  }

  private castLightOfAnor(): void {
    if (this.cooldowns.light > 0 || this.willpower < COMBAT_CONFIG.costs.light) return;
    this.cooldowns.light = COMBAT_CONFIG.cooldowns.light;
    this.willpower -= COMBAT_CONFIG.costs.light;
    this.staffRaiseAnim = 0.72;
    this.staffBeamTimer = 0.78;
    this.staffBeamMax = 0.78;
    this.novaTimer = 0.85;
    this.lightFlash = 1.0;
    this.exposureSpike = 1.25;
    this.trauma = Math.min(1, this.trauma + 0.42);
    this.audio.playLightOfAnor();
    this.audio.playGandalfVoice('shadow', true);

    if (this.wizard) {
      this.wizard.staffTip.getWorldPosition(_v1);
      this.novaSphere.position.copy(_v1);
    } else {
      this.novaSphere.position.set(this.playerPos.x, 2.8, this.playerPos.z);
    }
    this.novaSphere.scale.setScalar(0.8);
    this.spawnRingWave(this.playerPos.x, this.playerPos.z, 0xfff8dc, 22, 0.9);

    // Blind & interrupt the Balrog with animated stagger flinch
    this.balrogStatus = 'blinded';
    this.balrogStatusTimer = 3.8;
    this.balrogAttackStage = 'recover';
    this.balrogAttack = 'none';
    this.balrogJumpStage = 'none';
    this.balrogFlightHeight = 0;
    this.balrogAttackTimer = 1.8;
    this.whipActive = false;
    this.breathActiveTimer = 0;
    this.triggerBalrogHitReaction();
    this.damageBalrog(55);
    this.triggerCallout('Return to the Shadow!', 2.2);
  }

  private castWizardSpeech(): void {
    if (this.cooldowns.speech > 0 || this.willpower < COMBAT_CONFIG.costs.speech) return;
    this.cooldowns.speech = COMBAT_CONFIG.cooldowns.speech;
    this.willpower = Math.min(COMBAT_CONFIG.maxWillpower, this.willpower - COMBAT_CONFIG.costs.speech + 26);
    this.playerHp = Math.min(COMBAT_CONFIG.playerMaxHp, this.playerHp + 155);
    this.protectionTimer = 6.0;
    this.staffSlamAnim = 0.65;
    this.speechFlash = 0.9;
    this.hitstop = 0.08;
    this.trauma = 0.88;
    this.audio.playStaffSlam(true);
    this.audio.playGandalfVoice('fire', true);

    // Protective shockwave ring around Gandalf
    this.spawnRingWave(this.playerPos.x, this.playerPos.z, 0x93d5ff, 26, 1.05);
    this.spawnRingWave(this.playerPos.x, this.playerPos.z, 0xf8e3a1, 14, 0.95);

    // Ascending glowing Dwarven protection runes encircling Gandalf
    this.runes.forEach((r, idx) => {
      r.active = true;
      r.life = 0;
      r.maxLife = 1.45 + Math.random() * 0.55;
      r.velY = 2.8 + Math.random() * 2.2;
      const angle = (idx / this.runes.length) * Math.PI * 2;
      r.sprite.position.set(
        this.playerPos.x + Math.cos(angle) * (1.9 + Math.random() * 1.4),
        0.75 + Math.random() * 0.8,
        this.playerPos.z + Math.sin(angle) * (1.9 + Math.random() * 1.4),
      );
      (r.sprite.material as THREE.SpriteMaterial).opacity = 1.0;
    });

    // Push the Balrog back along the live duel axis (works anywhere on the full bridge!)
    _v1.subVectors(this.balrogPos, this.playerPos);
    _v1.y = 0;
    if (_v1.lengthSq() < 0.01) _v1.set(0, 0, -1);
    _v1.normalize();
    this.balrogPos.z = THREE.MathUtils.clamp(this.balrogPos.z + _v1.z * 6.5, -24.5, 24.5);
    this.balrogPos.x = THREE.MathUtils.clamp(this.balrogPos.x + _v1.x * 3.0, -5.2, 5.2);
    this.balrogStatus = 'enraged';
    this.balrogStatusTimer = 5.5;
    this.balrogAttackStage = 'recover';
    this.balrogAttack = 'none';
    this.balrogJumpStage = 'none';
    this.balrogFlightHeight = 0;
    this.balrogAttackTimer = 1.3;
    this.whipActive = false;
    this.breathActiveTimer = 0;
    this.triggerBalrogHitReaction();
    this.damageBalrog(105);
    this.audio.playBalrogVoice('durin', true);
    this.triggerCallout('The Dark Fire Will Not Avail You!', 2.6);
  }

  private castFlamePillar(): void {
    if (this.cooldowns.pillar > 0 || this.willpower < COMBAT_CONFIG.costs.pillar) return;
    this.cooldowns.pillar = COMBAT_CONFIG.cooldowns.pillar;
    this.willpower -= COMBAT_CONFIG.costs.pillar;
    this.pillarTimer = 1.95;
    this.pillarGroup.position.set(this.balrogPos.x, 0, this.balrogPos.z);
    this.pillarGroup.visible = true;
    this.exposureSpike = 0.85;
    this.trauma = 0.82;
    this.audio.playStaffSlam(true);
    this.audio.playLightOfAnor();
    this.audio.playGandalfVoice('shadow', true);
    this.spawnRingWave(this.balrogPos.x, this.balrogPos.z, 0xffe49a, 14, 0.95);

    const bonus = this.balrogStatus === 'blinded' || this.balrogStatus === 'staggered' ? 1.55 : 1.0;
    this.triggerBalrogHitReaction();
    this.damageBalrog(Math.round(165 * bonus));
    this.triggerCallout(bonus > 1 ? 'Flame of Anor — Critical' : 'Flame of Anor', 2.0);
  }

  private triggerBalrogHitReaction(): void {
    if (!this.balrog || this.phase !== 'playing' || this.balrogDeathStarted) return;
    const clip = this.balrogLastHitClip === 'mubalrog_hita' ? 'mubalrog_hitb' : 'mubalrog_hita';
    this.balrogLastHitClip = clip;
    this.balrog.setFlightHeight(0);
    const dur = this.balrog.playClip(clip, { fade: 0.14, loop: false, speed: 1.25, forceRestart: true });
    this.balrogAnimLocked = Math.min(dur / 1.25, 1.35);
  }

  private damageBalrog(amount: number): void {
    if (this.phase !== 'playing') return;
    this.balrogHp = Math.max(0, this.balrogHp - amount);
    const ratio = this.balrogHp / COMBAT_CONFIG.balrogMaxHp;
    const prevPhase = this.balrogPhase;
    this.balrogPhase = ratio > 0.75 ? 1 : ratio > 0.5 ? 2 : ratio > 0.25 ? 3 : 4;
    if (this.balrogPhase !== prevPhase && this.balrogHp > 0) {
      this.trauma = Math.max(this.trauma, 0.72);
      this.audio.playBalrogVoice('durin', true);
      if (this.balrog && this.balrogJumpStage === 'none') {
        const roarClips = ['mubalrog_rora', 'mubalrog_rorb', 'mubalrog_rorc'] as const;
        const rClip = roarClips[(this.balrogPhase - 2) % roarClips.length];
        const dur = this.balrog.playClip(rClip, { fade: 0.18, loop: false, speed: 1.15, forceRestart: true });
        this.balrogAnimLocked = Math.min(dur / 1.15, 1.8);
        this.balrogAttack = 'roar';
        this.balrogAttackStage = 'active';
        this.balrogAttackDur = this.balrogAnimLocked;
        this.balrogAttackTimer = this.balrogAnimLocked;
        this.balrogRoarHitDone = true;
      }
      this.triggerCallout(`Phase ${this.balrogPhase} — The Shadow Rages`, 2.0);
    }
    if (this.balrogHp <= 0) {
      this.beginVictoryFinale();
    }
  }

  private damagePlayer(amount: number, knockbackZ = 0, sourcePos?: THREE.Vector3): void {
    if (this.phase !== 'playing' || this.dodgeTimer > 0) return;

    // Check Shield / Golden Parry
    if (this.shieldActive) {
      const sinceRaise = this.elapsed - this.shieldRaisedAt;
      this.shieldImpact = 1.0;
      if (sourcePos && this.wizard) {
        this.wizard.shieldMat.uniforms.uImpactPos.value.copy(sourcePos).sub(this.playerPos);
      }
      this.spawnShieldSparks(this.playerPos, 28);
      if (sinceRaise <= COMBAT_CONFIG.parryWindowSec) {
        this.parries += 1;
        this.shieldParryVisual = 1.0;
        this.parryFlash = 1.0;
        this.hitstop = 0.095;
        this.trauma = Math.max(this.trauma, 0.65);
        this.balrogStatus = 'staggered';
        this.balrogStatusTimer = 3.2;
        this.balrogAttackStage = 'recover';
        this.balrogAttack = 'none';
        this.balrogJumpStage = 'none';
        this.balrogFlightHeight = 0;
        this.balrogAttackTimer = 1.6;
        this.whipActive = false;
        this.triggerBalrogHitReaction();
        this.audio.playParry();
        this.spawnRingWave(this.playerPos.x, this.playerPos.z, 0xf8e3a1, 10, 0.65);
        this.triggerCallout('Golden Parry', 1.4);
        return;
      }
      // Normal shield block absorbs damage generously
      this.willpower = Math.max(0, this.willpower - (this.protectionTimer > 0 ? 4 : 9));
      this.trauma = Math.max(this.trauma, 0.22);
      return;
    }

    // Wizard Speech Protection Ward reduces incoming damage by 55%
    const protectScale = this.protectionTimer > 0 ? 0.45 : 1.0;
    this.playerHp = Math.max(0, this.playerHp - Math.round(amount * 2.6 * protectScale));
    if (this.protectionTimer > 0) this.shieldImpact = Math.max(this.shieldImpact, 0.65);
    this.damageFlash = 0.85 * protectScale;
    this.trauma = Math.max(this.trauma, 0.52 * protectScale);
    this.playerVel.z += knockbackZ * 0.65 * protectScale;
    this.audio.playHit();

    if (this.playerHp <= 0) {
      this.beginDefeatFinale();
    }
  }

  private spawnShieldSparks(origin: THREE.Vector3, count: number): void {
    for (let i = 0; i < count; i++) {
      this.spawnParticle(
        _v1.set(origin.x + (Math.random() - 0.5) * 1.4, 1.4 + Math.random() * 1.3, origin.z - 1.3),
        _v2.set((Math.random() - 0.5) * 12, 2 + Math.random() * 8, -2 + (Math.random() - 0.5) * 8),
        0.55 + Math.random() * 0.25,
        'spark',
      );
    }
  }

  private beginVictoryFinale(): void {
    this.phase = 'finale';
    this.finaleTarget = 'balrog';
    this.finaleTimer = 0;
    this.timeScale = 0.55;
    this.staffRaiseAnim = 0.85;
    this.staffBeamTimer = 0;
    this.whipActive = false;
    this.breathActiveTimer = 0;
    this.balrogJumpStage = 'none';
    this.balrogFlightHeight = 0;
    if (this.balrog && !this.balrogDeathStarted) {
      this.balrogDeathStarted = true;
      this.balrog.setFlightHeight(0);
      this.balrog.playClip('mubalrog_diea', { fade: 0.22, loop: false, clamp: true, speed: 1.0, forceRestart: true });
    }
    this.audio.playBalrogVoice('roar', true);
    this.audio.playGandalfVoice('shadow', true);
    this.spawnRingWave(this.balrogPos.x, this.balrogPos.z, 0xd8ecff, 22, 1.4);
    this.triggerCallout('The Shadow Fades', 2.8);
    this.pushHud();
  }

  private beginDefeatFinale(): void {
    this.phase = 'finale';
    this.finaleTarget = 'player';
    this.finaleTimer = 0;
    this.timeScale = 0.45;
    this.whipActive = false;
    this.breathActiveTimer = 0;
    this.shieldActive = false;
    this.staffBeamTimer = 0;
    this.spawnRingWave(this.playerPos.x, this.playerPos.z, 0xcbe6ff, 14, 1.4);
    this.triggerCallout('Fading into Light', 2.6);
    this.pushHud();
  }

  private updateVerletWhip(dt: number, anchor: THREE.Vector3): void {
    const n = this.whipNodes.length;
    this.whipNodes[0].copy(anchor);

    const restLen = this.whipActive ? 1.55 : 0.72;
    const gravity = -10.5;
    for (let i = 1; i < n; i++) {
      const cur = this.whipNodes[i];
      const prev = this.whipPrev[i];
      const vx = (cur.x - prev.x) * 0.92;
      const vy = (cur.y - prev.y) * 0.92 + gravity * dt * dt;
      const vz = (cur.z - prev.z) * 0.92;
      prev.copy(cur);
      cur.x += vx;
      cur.y += vy;
      cur.z += vz;
    }

    // Drive tip toward attack arc aimed at Gandalf across the open bridge, or coil beside Balrog
    const tip = this.whipNodes[n - 1];
    if (this.balrogAttackStage === 'windup' && (this.balrogAttack === 'whipHorizontal' || this.balrogAttack === 'whipVertical')) {
      const p = 1 - Math.max(0, this.balrogAttackTimer / this.balrogAttackDur);
      const sideCos = Math.cos(this.balrogYaw);
      const sideSin = Math.sin(this.balrogYaw);
      tip.set(
        this.balrogPos.x + sideCos * (3.2 + Math.sin(p * Math.PI) * 6.5) - sideSin * 2.2,
        6.5 + Math.sin(p * Math.PI) * 3.5,
        this.balrogPos.z - sideSin * (3.2 + Math.sin(p * Math.PI) * 6.5) - sideCos * 2.2,
      );
    } else if (this.whipActive) {
      const p = 1 - Math.max(0, this.balrogAttackTimer / this.balrogAttackDur);
      if (this.balrogAttack === 'whipHorizontal') {
        const sweepX = THREE.MathUtils.lerp(-7.2, 7.2, Math.sin(p * Math.PI * 0.85));
        tip.set(
          THREE.MathUtils.clamp(this.playerPos.x * 0.35 + sweepX * 0.85, -7.2, 7.2),
          1.35 + Math.sin(p * Math.PI) * 0.6,
          this.playerPos.z,
        );
      } else {
        tip.set(this.balrogLaneX, THREE.MathUtils.lerp(10.5, 0.35, Math.min(1, p * 1.4)), this.playerPos.z);
      }
      // Hit test once near apex
      if (!this.whipAttackHitDone && p > 0.36 && p < 0.72) {
        const hit =
          this.balrogAttack === 'whipHorizontal'
            ? Math.abs(this.playerPos.z - tip.z) < 2.8 && this.dodgeTimer <= 0
            : Math.abs(this.playerPos.x - this.balrogLaneX) < 2.4 && Math.abs(this.playerPos.z - tip.z) < 4.5 && this.dodgeTimer <= 0;
        if (hit) {
          this.whipAttackHitDone = true;
          this.damagePlayer(22, 11, tip);
        }
      }
    } else {
      const sideCos = Math.cos(this.balrogYaw);
      const sideSin = Math.sin(this.balrogYaw);
      tip.lerp(
        _v3.set(
          this.balrogPos.x + sideCos * 5.2 + sideSin * 3.8,
          1.35 + Math.sin(this.elapsed * 2.2) * 0.55,
          this.balrogPos.z - sideSin * 5.2 + sideCos * 3.8,
        ),
        Math.min(1, dt * 6),
      );
    }

    // Distance constraints
    for (let iter = 0; iter < 5; iter++) {
      this.whipNodes[0].copy(anchor);
      for (let i = 0; i < n - 1; i++) {
        const a = this.whipNodes[i];
        const b = this.whipNodes[i + 1];
        _v1.subVectors(b, a);
        const dist = _v1.length() || 0.001;
        const diff = (dist - restLen) / dist;
        if (i === 0) b.addScaledVector(_v1, -diff);
        else {
          a.addScaledVector(_v1, diff * 0.48);
          b.addScaledVector(_v1, -diff * 0.52);
        }
        if (b.y < 0.18) b.y = 0.18;
      }
    }

    // Update live TubeGeometry & gate whip glow so it ONLY lights up on windup/slash!
    const isWhipWarning =
      (this.balrogAttackStage === 'windup' || this.balrogAttackStage === 'active') &&
      (this.balrogAttack === 'whipHorizontal' || this.balrogAttack === 'whipVertical');
    this.whipGlow = THREE.MathUtils.damp(this.whipGlow, isWhipWarning ? 1.0 : 0.0, isWhipWarning ? 11 : 3.2, dt);

    const curve = new THREE.CatmullRomCurve3(this.whipNodes);
    this.whipMesh.geometry.dispose();
    this.whipMesh.geometry = new THREE.TubeGeometry(curve, 22, this.whipActive ? 0.21 : 0.13, 6, false);
    this.whipMat.uniforms.uTime.value = this.elapsed;
    this.whipMat.uniforms.uGlow.value = this.whipGlow;
    this.whipMat.uniforms.uIntensity.value = this.balrogStatus === 'blinded' ? 0.28 : 1.18;
    if (this.balrog) {
      this.balrog.whipLight.position.copy(tip);
      const flicker = 0.85 + Math.sin(this.elapsed * 28) * 0.15;
      this.balrog.whipLight.intensity = THREE.MathUtils.lerp(0.0, 26.0, this.whipGlow) * flicker;
    }

    if (this.whipGlow > 0.35 && Math.random() < (this.whipActive ? 0.78 : 0.3)) {
      this.spawnParticle(tip, _v2.set((Math.random() - 0.5) * 6, 2 + Math.random() * 4, (Math.random() - 0.5) * 6), 0.38, 'spark');
    }
  }

  private updateBalrogAI(dt: number): void {
    const rageMul =
      (this.balrogStatus === 'enraged' ? 1.42 : 1.0 + (this.balrogPhase - 1) * 0.1) *
      (this.balrogIgniteTimer > 0 ? 1.25 : 1.0);
    if (this.balrogIgniteTimer > 0) this.balrogIgniteTimer = Math.max(0, this.balrogIgniteTimer - dt);
    if (this.balrogAnimLocked > 0) this.balrogAnimLocked = Math.max(0, this.balrogAnimLocked - dt);

    // Pause AI attacks while blinded or staggered
    if (this.balrogStatus === 'blinded' || this.balrogStatus === 'staggered') {
      this.balrogVelX = THREE.MathUtils.damp(this.balrogVelX, 0, 5, dt);
      this.balrogVelZ = THREE.MathUtils.damp(this.balrogVelZ, 0, 5, dt);
      this.balrogFlightHeight = THREE.MathUtils.damp(this.balrogFlightHeight, 0, 7, dt);
      return;
    }

    const dx = this.playerPos.x - this.balrogPos.x;
    const dz = this.playerPos.z - this.balrogPos.z;
    const dist = Math.hypot(dx, dz) || 1;
    const nx = dx / dist;
    const nz = dz / dist;

    // Handle active Winged Leap sequence: jmp1/jmp2 -> flya -> lnd1/lnd2
    if (this.balrogJumpStage !== 'none') {
      this.balrogVelX = 0;
      this.balrogVelZ = 0;
      if (this.balrogJumpStage === 'takeoff') {
        const p = this.balrog ? this.balrog.getClipProgress() : 1;
        this.balrogFlightHeight = Math.sin(Math.min(1, p) * Math.PI * 0.5) * 4.5;
        if (this.balrogAttackTimer <= 0) {
          this.balrogJumpStage = 'fly';
          this.balrogLeapStart.copy(this.balrogPos);
          this.balrogLeapTarget.set(
            THREE.MathUtils.clamp(this.playerPos.x * 0.85, -4.6, 4.6),
            0,
            THREE.MathUtils.clamp(this.playerPos.z - nz * 5.8, -23.5, 23.5),
          );
          this.balrogLeapFlyTime = 0;
          this.balrogLeapFlyDur = Math.max(0.85, Math.min(1.45, dist / 14));
          this.balrog?.playClip('mubalrog_flya', { fade: 0.16, loop: true, speed: 1.15 });
          this.audio.playBalrogVoice('roar', false);
        }
      } else if (this.balrogJumpStage === 'fly') {
        this.balrogLeapFlyTime += dt;
        const t = Math.min(1, this.balrogLeapFlyTime / this.balrogLeapFlyDur);
        this.balrogPos.lerpVectors(this.balrogLeapStart, this.balrogLeapTarget, t);
        this.balrogFlightHeight = 4.5 + Math.sin(t * Math.PI) * 5.2;
        if (t >= 1) {
          this.balrogJumpStage = 'land';
          this.balrogFlightHeight = 1.6;
          const landClip = Math.random() < 0.5 ? 'mubalrog_lnd1' : 'mubalrog_lnd2';
          const dur = this.balrog ? this.balrog.playClip(landClip, { fade: 0.12, loop: false, speed: 1.25, forceRestart: true }) : 0.7;
          this.balrogAttackDur = Math.min(dur / 1.25, 1.2);
          this.balrogAttackTimer = this.balrogAttackDur;
          this.balrogAnimLocked = this.balrogAttackDur;
          this.spawnRingWave(this.balrogPos.x, this.balrogPos.z, 0xff7b28, 16, 0.85);
          this.spawnShieldSparks(this.balrogPos, 28);
          this.trauma = Math.max(this.trauma, 0.72);
          this.audio.playStaffSlam(true);
          if (Math.hypot(this.playerPos.x - this.balrogPos.x, this.playerPos.z - this.balrogPos.z) < 8.2 && this.dodgeTimer <= 0) {
            this.damagePlayer(28, 14, this.balrogPos);
          }
        }
      } else if (this.balrogJumpStage === 'land') {
        this.balrogFlightHeight = THREE.MathUtils.damp(this.balrogFlightHeight, 0, 12, dt);
        if (this.balrogAttackTimer <= 0) {
          this.balrogJumpStage = 'none';
          this.balrogFlightHeight = 0;
          this.balrogAttackStage = 'recover';
          this.balrogAttackTimer = 0.85;
        }
      }
      if (this.phase === 'playing') {
        this.balrogAttackTimer -= dt;
      }
      return;
    }

    this.balrogFlightHeight = THREE.MathUtils.damp(this.balrogFlightHeight, 0, 10, dt);

    // Full passable bridge pursuit when idle/moving (hold ground during attack clips)
    const canMove = this.balrogAttackStage === 'idle' && this.balrogAnimLocked <= 0;
    if (canMove) {
      const desiredRange = 8.8;
      const desiredX = this.playerPos.x * 0.68 + Math.sin(this.elapsed * 0.65 * rageMul) * 3.0;
      const chaseZ = dist > desiredRange + 1.5 ? nz * 4.2 * rageMul : dist < desiredRange - 2.0 ? -nz * 2.4 : 0;

      this.balrogVelX = THREE.MathUtils.damp(this.balrogVelX, (desiredX - this.balrogPos.x) * 1.25, 3.8, dt);
      this.balrogVelZ = THREE.MathUtils.damp(this.balrogVelZ, chaseZ, 3.0, dt);
      this.balrogPos.x = THREE.MathUtils.clamp(this.balrogPos.x + this.balrogVelX * dt, -5.0, 5.0);
      this.balrogPos.z = THREE.MathUtils.clamp(this.balrogPos.z + this.balrogVelZ * dt, -24.5, 24.5);
    } else {
      this.balrogVelX = THREE.MathUtils.damp(this.balrogVelX, 0, 6, dt);
      this.balrogVelZ = THREE.MathUtils.damp(this.balrogVelZ, 0, 6, dt);
    }

    if (this.phase !== 'playing') return;

    this.balrogAttackTimer -= dt * rageMul;
    if (this.balrogAttackStage === 'idle' && this.balrogAttackTimer <= 0 && this.balrogAnimLocked <= 0) {
      const roll = Math.random();
      if (dist > 14.5 && roll < 0.42) {
        this.balrogAttack = 'wingedLeap';
      } else if (dist < 10.5 && roll < 0.52) {
        this.balrogAttack = 'swordCleave';
      } else if (roll < 0.24) {
        this.balrogAttack = 'whipHorizontal';
      } else if (roll < 0.40) {
        this.balrogAttack = 'whipVertical';
      } else if (roll < 0.58) {
        this.balrogAttack = 'flameBreath';
      } else if (roll < 0.72) {
        this.balrogAttack = 'wingedLeap';
      } else if (roll < 0.82 && this.balrogIgniteTimer <= 0) {
        this.balrogAttack = 'ignite';
      } else if (roll < 0.90) {
        this.balrogAttack = 'roar';
      } else {
        this.balrogAttack = 'emberBarrage';
      }

      this.balrogLaneX = THREE.MathUtils.clamp(this.playerPos.x, -4.8, 4.8);
      this.whipAttackHitDone = false;
      this.swordAttackHitDone = false;
      this.balrogRoarHitDone = false;

      if (this.balrogAttack === 'wingedLeap') {
        const jmpClip = Math.random() < 0.5 ? 'mubalrog_jmp1' : 'mubalrog_jmp2';
        const dur = this.balrog ? this.balrog.playClip(jmpClip, { fade: 0.16, loop: false, speed: 1.25, forceRestart: true }) : 0.9;
        this.balrogJumpStage = 'takeoff';
        this.balrogAttackStage = 'active';
        this.balrogAttackDur = Math.min(dur / 1.25, 1.15);
        this.balrogAttackTimer = this.balrogAttackDur;
        this.balrogAnimLocked = this.balrogAttackDur;
        this.audio.playBalrogVoice('durin', false);
        return;
      }

      if (this.balrogAttack === 'swordCleave') {
        const atkClip = Math.random() < 0.5 ? 'mubalrog_atka' : 'mubalrog_atkb';
        const dur = this.balrog ? this.balrog.playClip(atkClip, { fade: 0.16, loop: false, speed: 1.22, forceRestart: true }) : 1.8;
        this.balrogAttackStage = 'active';
        this.balrogAttackDur = dur / 1.22;
        this.balrogAttackTimer = this.balrogAttackDur;
        this.balrogAnimLocked = this.balrogAttackDur;
        this.audio.playBalrogVoice('roar', false);
        this.audio.playSwordSlash(false);
        return;
      }

      if (this.balrogAttack === 'whipHorizontal' || this.balrogAttack === 'whipVertical') {
        const wipClip = this.balrogAttack === 'whipHorizontal' ? 'mubalrog_wipa' : 'mubalrog_wipx';
        const dur = this.balrog ? this.balrog.playClip(wipClip, { fade: 0.18, loop: false, speed: 1.25, forceRestart: true }) : 2.1;
        this.balrogAttackStage = 'windup';
        this.balrogAttackDur = Math.min(0.85, (dur / 1.25) * 0.38);
        this.balrogAttackTimer = this.balrogAttackDur;
        this.balrogAnimLocked = dur / 1.25;
        return;
      }

      if (this.balrogAttack === 'flameBreath') {
        const dur = this.balrog ? this.balrog.playClip('mubalrog_fira', { fade: 0.2, loop: false, speed: 1.28, forceRestart: true }) : 3.2;
        this.balrogAttackStage = 'windup';
        this.balrogAttackDur = 0.72;
        this.balrogAttackTimer = this.balrogAttackDur;
        this.balrogAnimLocked = Math.min(dur / 1.28, 3.1);
        this.audio.playBalrogVoice('durin', false);
        return;
      }

      if (this.balrogAttack === 'ignite') {
        const igntClip = Math.random() < 0.5 ? 'mubalrog_ignta' : 'mubalrog_igntb';
        const dur = this.balrog ? this.balrog.playClip(igntClip, { fade: 0.18, loop: false, speed: 1.1, forceRestart: true }) : 1.5;
        this.balrogAttackStage = 'active';
        this.balrogAttackDur = dur / 1.1;
        this.balrogAttackTimer = this.balrogAttackDur;
        this.balrogAnimLocked = this.balrogAttackDur;
        this.balrogIgniteTimer = 7.5;
        this.balrogStatus = 'enraged';
        this.balrogStatusTimer = 5.5;
        this.spawnRingWave(this.balrogPos.x, this.balrogPos.z, 0xff5a18, 15, 0.9);
        this.spawnShieldSparks(this.balrogPos, 32);
        this.trauma = Math.max(this.trauma, 0.52);
        this.audio.playBalrogVoice('durin', true);
        return;
      }

      if (this.balrogAttack === 'roar') {
        const roarClips = ['mubalrog_rora', 'mubalrog_rorb', 'mubalrog_rorc'] as const;
        const rClip = roarClips[Math.floor(Math.random() * roarClips.length)];
        const dur = this.balrog ? this.balrog.playClip(rClip, { fade: 0.18, loop: false, speed: 1.15, forceRestart: true }) : 2.1;
        this.balrogAttackStage = 'active';
        this.balrogAttackDur = Math.min(dur / 1.15, 2.4);
        this.balrogAttackTimer = this.balrogAttackDur;
        this.balrogAnimLocked = this.balrogAttackDur;
        this.audio.playBalrogVoice('roar', true);
        return;
      }

      // emberBarrage
      const roarClip = Math.random() < 0.5 ? 'mubalrog_rorb' : 'mubalrog_rorc';
      const dur = this.balrog ? this.balrog.playClip(roarClip, { fade: 0.18, loop: false, speed: 1.25, forceRestart: true }) : 1.6;
      this.balrogAttackStage = 'windup';
      this.balrogAttackDur = 0.75;
      this.balrogAttackTimer = this.balrogAttackDur;
      this.balrogAnimLocked = Math.min(dur / 1.25, 1.8);
      this.audio.playBalrogVoice('roar', false);
    } else if (this.balrogAttackStage === 'windup') {
      if (this.balrogAttackTimer <= 0) {
        this.balrogAttackStage = 'active';
        if (this.balrogAttack === 'whipHorizontal' || this.balrogAttack === 'whipVertical') {
          this.whipActive = true;
          this.balrogAttackDur = 1.1;
          this.balrogAttackTimer = this.balrogAttackDur;
          this.audio.playWhipCrack(this.balrogPos.x / 7);
          this.trauma = Math.max(this.trauma, 0.36);
        } else if (this.balrogAttack === 'flameBreath') {
          this.breathActiveTimer = 2.05;
          this.balrogAttackDur = 2.1;
          this.balrogAttackTimer = this.balrogAttackDur;
          this.audio.playFlameBreath();
          this.trauma = Math.max(this.trauma, 0.4);
        } else {
          // Molten slag meteor barrage (no floor warning rings!)
          this.spawnMeteors(2 + Math.floor(this.balrogPhase / 2));
          this.balrogAttackDur = 1.1;
          this.balrogAttackTimer = this.balrogAttackDur;
        }
      }
    } else if (this.balrogAttackStage === 'active') {
      const p = 1 - Math.max(0, this.balrogAttackTimer / Math.max(0.01, this.balrogAttackDur));
      if (this.balrogAttack === 'swordCleave' && !this.swordAttackHitDone) {
        if (p > 0.32 && p < 0.72 && dist < 10.2 && this.dodgeTimer <= 0) {
          this.swordAttackHitDone = true;
          this.damagePlayer(26, 12, this.balrogPos);
        }
      } else if (this.balrogAttack === 'roar' && !this.balrogRoarHitDone && p > 0.38) {
        this.balrogRoarHitDone = true;
        this.spawnRingWave(this.balrogPos.x, this.balrogPos.z, 0xffaa44, 20, 0.95);
        this.trauma = Math.max(this.trauma, 0.62);
        if (dist < 14 && this.dodgeTimer <= 0) {
          this.damagePlayer(10, 18, this.balrogPos);
        }
      }
      if (this.balrogAttackTimer <= 0) {
        this.whipActive = false;
        this.balrogAttackStage = 'recover';
        this.balrogAttackTimer = 1.05;
        this.balrogTargetZ = this.playerPos.z;
      }
    } else if (this.balrogAttackStage === 'recover' && this.balrogAttackTimer <= 0) {
      this.balrogAttackStage = 'idle';
      this.balrogAttack = 'none';
      this.balrogAttackTimer = 0.95;
    }
  }

  private spawnMeteors(count: number): void {
    let spawned = 0;
    for (const m of this.meteors) {
      if (m.active || spawned >= count) continue;
      m.active = true;
      m.progress = 0;
      m.duration = 1.55 + Math.random() * 0.4;
      m.start.set(this.balrogPos.x + (Math.random() - 0.5) * 4, 8.2, this.balrogPos.z);
      m.target.set(
        THREE.MathUtils.clamp(this.playerPos.x + (Math.random() - 0.5) * 7.5, -5.8, 5.8),
        0.2,
        THREE.MathUtils.clamp(this.playerPos.z + (Math.random() - 0.5) * 6.5, -24, 24),
      );
      m.pos.copy(m.start);
      m.mesh.visible = true;
      spawned++;
    }
  }

  private updateParticles(dt: number): void {
    // Emit torrent of volumetric flames aimed directly from Balrog's mouth toward Gandalf
    if (this.breathActiveTimer > 0) {
      this.breathActiveTimer -= dt;
      if (this.balrog) {
        this.balrog.mouthAnchor.getWorldPosition(_v1);
      } else {
        _v1.set(this.balrogPos.x, 4.4, this.balrogPos.z + 2.2);
      }
      const bDir = _v3.subVectors(this.playerPos, _v1);
      bDir.y = Math.min(-0.18, bDir.y * 0.45);
      if (bDir.lengthSq() < 0.01) bDir.set(0, -0.25, 1);
      bDir.normalize();
      for (let i = 0; i < 16; i++) {
        const speed = 24 + Math.random() * 8;
        this.spawnParticle(
          _v1,
          _v2.set(
            bDir.x * speed + (Math.random() - 0.5) * 2.4,
            bDir.y * speed + (Math.random() - 0.5) * 1.1,
            bDir.z * speed + (Math.random() - 0.5) * 2.4,
          ),
          1.25,
          'breath',
        );
      }
      // Check periodic breath hit against player
      const dToPlayer = Math.hypot(this.playerPos.x - this.balrogPos.x, this.playerPos.z - this.balrogPos.z);
      if (dToPlayer < 19 && Math.abs(this.playerPos.x - this.balrogPos.x) < 3.4 && Math.random() < dt * 3.5) {
        this.damagePlayer(14, 7, this.balrogPos);
      }
    }

    const shieldRadius = 2.65;
    const shieldCenter = _v3.set(this.playerPos.x, 1.35, this.playerPos.z);

    for (let i = 0; i < this.maxParticles; i++) {
      const p = this.particles[i];
      const idx = i * 3;
      if (!p.active) {
        this.particlePositions[idx + 1] = -100;
        continue;
      }
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        this.particlePositions[idx + 1] = -100;
        continue;
      }

      if (p.kind === 'breath') {
        p.pos.addScaledVector(p.vel, dt);
        if (p.pos.y < 0.45) p.pos.y = 0.45;
        // Deflect & part flame particles smoothly around the outside of the Wizard's Istari Shield dome!
        if (this.shieldActive) {
          _v1.subVectors(p.pos, shieldCenter);
          const dist = _v1.length();
          if (dist < shieldRadius && dist > 0.001) {
            _v1.normalize();
            p.pos.copy(shieldCenter).addScaledVector(_v1, shieldRadius + 0.06);
            p.vel.x += (_v1.x >= 0 ? 1 : -1) * 20 * dt + _v1.x * 14 * dt;
            p.vel.y += Math.abs(_v1.y) * 9 * dt;
            this.shieldImpact = Math.min(1, this.shieldImpact + 0.08);
          }
        }
      } else {
        p.vel.y += (p.kind === 'spark' ? -11 : 1.5) * dt;
        p.pos.addScaledVector(p.vel, dt);
      }

      this.particlePositions[idx] = p.pos.x;
      this.particlePositions[idx + 1] = p.pos.y;
      this.particlePositions[idx + 2] = p.pos.z;

      const fade = 1 - p.life / p.maxLife;
      if (p.kind === 'breath') {
        this.particleColors[idx] = (1.6 + fade * 1.4) * fade;
        this.particleColors[idx + 1] = (0.35 + fade * 1.0) * fade;
        this.particleColors[idx + 2] = 0.08 * fade;
      } else if (p.kind === 'spark') {
        this.particleColors[idx] = 2.4 * fade;
        this.particleColors[idx + 1] = 1.65 * fade;
        this.particleColors[idx + 2] = 0.45 * fade;
      } else {
        this.particleColors[idx] = 0.9 * fade;
        this.particleColors[idx + 1] = 1.4 * fade;
        this.particleColors[idx + 2] = 2.0 * fade;
      }
    }
    (this.particleGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (this.particleGeo.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
  }

  private tick(): void {
    if (this.disposed) return;
    const rawDt = Math.min(this.clock.getDelta(), 0.05);

    if (this.hitstop > 0) {
      this.hitstop -= rawDt;
      this.renderFrame();
      this.scheduleNext();
      return;
    }

    const dt = rawDt * this.timeScale;
    this.elapsed += dt;

    // Decay HUD/FX flashes
    this.damageFlash = Math.max(0, this.damageFlash - rawDt * 2.2);
    this.parryFlash = Math.max(0, this.parryFlash - rawDt * 2.6);
    this.speechFlash = Math.max(0, this.speechFlash - rawDt * 2.1);
    this.lightFlash = Math.max(0, this.lightFlash - rawDt * 1.7);
    this.exposureSpike = Math.max(0, this.exposureSpike - rawDt * 2.2);
    this.shieldImpact = Math.max(0, this.shieldImpact - rawDt * 2.8);
    this.shieldParryVisual = Math.max(0, this.shieldParryVisual - rawDt * 2.4);
    this.trauma = Math.max(0, this.trauma - rawDt * 1.6);
    if (this.calloutTimer > 0) {
      this.calloutTimer -= rawDt;
      if (this.calloutTimer <= 0) this.calloutText = '';
    }

    // Cooldowns & Willpower
    (Object.keys(this.cooldowns) as Array<keyof typeof this.cooldowns>).forEach((k) => {
      this.cooldowns[k] = Math.max(0, this.cooldowns[k] - rawDt);
    });
    if (this.phase === 'playing') {
      this.duelTime += rawDt;
      if (this.shieldActive) {
        this.willpower = Math.max(0, this.willpower - COMBAT_CONFIG.shieldDrainPerSec * rawDt);
        if (this.willpower <= 0.1) this.shieldActive = false;
      } else {
        this.willpower = Math.min(COMBAT_CONFIG.maxWillpower, this.willpower + COMBAT_CONFIG.willpowerRegen * rawDt);
      }
    }

    // Player movement across the FULL passable bridge (Z = -26.5 to +26.5)
    if (this.protectionTimer > 0) this.protectionTimer = Math.max(0, this.protectionTimer - rawDt);
    if (this.phase === 'playing') {
      // Derive camera-relative ground movement basis so WASD feels natural from any angle
      const dirX = this.balrogPos.x - this.playerPos.x;
      const dirZ = this.balrogPos.z - this.playerPos.z;
      const dLen = Math.hypot(dirX, dirZ) || 1;
      const fwdX = dirX / dLen;
      const fwdZ = dirZ / dLen;
      const rightX = -fwdZ;
      const rightZ = fwdX;

      if (this.dodgeTimer > 0) {
        this.dodgeTimer -= rawDt;
        this.playerPos.addScaledVector(this.dodgeDir, 18 * rawDt);
      } else {
        const mx = (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) -
          (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
        const mz = (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) -
          (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
        const spd = this.shieldActive ? 5.2 : 8.8;
        const targetVX = (rightX * mx + fwdX * mz) * spd;
        const targetVZ = (rightZ * mx + fwdZ * mz) * spd;
        this.playerVel.x = THREE.MathUtils.damp(this.playerVel.x, targetVX, 10, rawDt);
        this.playerVel.z = THREE.MathUtils.damp(this.playerVel.z, targetVZ, 10, rawDt);
        this.playerPos.x += this.playerVel.x * rawDt;
        this.playerPos.z += this.playerVel.z * rawDt;
      }

      // Soft physical separation so actors can circle & cross the full bridge without clipping inside each other
      const sepX = this.playerPos.x - this.balrogPos.x;
      const sepZ = this.playerPos.z - this.balrogPos.z;
      const sepDist = Math.hypot(sepX, sepZ);
      const minSep = 5.2;
      if (sepDist < minSep && sepDist > 0.001) {
        const push = minSep - sepDist;
        this.playerPos.x += (sepX / sepDist) * push * 0.7;
        this.playerPos.z += (sepZ / sepDist) * push * 0.7;
      }

      // Full bridge clamping — zero glass wall at Z = 0!
      this.playerPos.x = THREE.MathUtils.clamp(this.playerPos.x, -WORLD_CONFIG.bridgeHalfW + 1.35, WORLD_CONFIG.bridgeHalfW - 1.35);
      this.playerPos.z = THREE.MathUtils.clamp(this.playerPos.z, -WORLD_CONFIG.bridgeHalfL + 2.8, WORLD_CONFIG.bridgeHalfL - 2.8);
    }

    // Advance finale fade clock (applied right after rig updates so lights/flames fade cleanly)
    let finaleAlpha = 1;
    if (this.phase === 'finale') {
      this.finaleTimer += rawDt;
      const t = Math.min(1, this.finaleTimer / 2.2);
      finaleAlpha = Math.max(0, 1 - t * t);
      if (this.finaleTimer >= 2.3) {
        this.timeScale = 1.0;
        if (this.finaleTarget === 'balrog') {
          this.phase = 'victory';
        } else {
          this.phase = 'defeat';
          this.defeatReason = 'fallen';
        }
        this.pushHud();
      }
    }

    // Status timer
    if (this.balrogStatusTimer > 0) {
      this.balrogStatusTimer -= dt;
      if (this.balrogStatusTimer <= 0) this.balrogStatus = 'calm';
    }

    // Update Balrog AI & articulated skeletal animations
    if (this.phase !== 'finale' && this.phase !== 'victory') {
      this.updateBalrogAI(dt);
    }
    const breathPulse = Math.sin(this.elapsed * 2.6) * 0.5 + 0.5;
    const isBlinded = this.balrogStatus === 'blinded';
    const isEnraged = this.balrogStatus === 'enraged';
    const isBreathing = this.breathActiveTimer > 0;
    const flare = isEnraged ? 1.85 : isBlinded ? 0.35 : 1.0 + (this.balrogPhase - 1) * 0.22;

    // Smoothly face both combatants toward each other across the full bridge (shortest-angle wrap!)
    const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
    const toBalrogYaw = Math.atan2(-(this.balrogPos.x - this.playerPos.x), -(this.balrogPos.z - this.playerPos.z));
    const toPlayerYaw = Math.atan2(this.playerPos.x - this.balrogPos.x, this.playerPos.z - this.balrogPos.z);
    const yawDelta = wrapAngle(toPlayerYaw - this.balrogYaw);
    this.playerYaw += wrapAngle(toBalrogYaw - this.playerYaw) * Math.min(1, rawDt * 7);
    if (!this.balrogDeathStarted) {
      this.balrogYaw += yawDelta * Math.min(1, dt * 5);
    }

    if (this.balrog) {
      this.balrog.root.position.copy(this.balrogPos);
      this.balrog.root.rotation.y = this.balrogYaw;
      this.balrog.setFlightHeight(this.balrogFlightHeight);

      const bSpeed = Math.hypot(this.balrogVelX, this.balrogVelZ);
      const isSwordActive = this.balrogAttackStage === 'active' && this.balrogAttack === 'swordCleave';
      const isIgnited = this.balrogIgniteTimer > 0 || this.balrogAttack === 'ignite';

      // Drive skeletal AnimationMixer locomotion & idle variations when not locked in combat/reaction/death clip
      if (
        !this.balrogDeathStarted &&
        this.phase !== 'victory' &&
        this.balrogJumpStage === 'none' &&
        this.balrogAttackStage === 'idle' &&
        this.balrogAnimLocked <= 0
      ) {
        if (Math.abs(yawDelta) > 0.36 && bSpeed < 1.2) {
          const wantedTurn = yawDelta > 0 ? 'left' : 'right';
          if (this.balrogTurnClip !== wantedTurn) {
            this.balrogTurnClip = wantedTurn;
            this.balrog.playClip(wantedTurn === 'left' ? 'mubalrog_trna' : 'mubalrog_trnb', {
              fade: 0.2,
              loop: true,
              speed: 1.15,
            });
          }
        } else if (bSpeed > 0.45) {
          this.balrogTurnClip = 'none';
          this.balrog.playClip('mubalrog_wlka', {
            fade: 0.22,
            loop: true,
            speed: THREE.MathUtils.clamp(bSpeed / 2.6, 0.85, 1.55),
          });
        } else {
          this.balrogTurnClip = 'none';
          this.balrogIdleVariantTimer -= rawDt;
          const cur = this.balrog.currentClip;
          const inVariant = cur === 'mubalrog_idlb' || cur === 'mubalrog_idlc';
          if (inVariant && !this.balrog.isCurrentClipFinished()) {
            // Let idle variation finish playing
          } else if (this.balrogIdleVariantTimer <= 0) {
            const variant = Math.random() < 0.5 ? 'mubalrog_idlb' : 'mubalrog_idlc';
            this.balrog.playClip(variant, { fade: 0.32, loop: false, clamp: false, speed: 1.0, forceRestart: true });
            this.balrogIdleVariantTimer = 6.5 + Math.random() * 4.5;
          } else {
            this.balrog.playClip('mubalrog_idla', { fade: 0.28, loop: true, speed: 1.0 });
          }
        }
      } else if (
        !this.balrogDeathStarted &&
        this.balrogJumpStage === 'none' &&
        this.balrogAttackStage === 'recover' &&
        this.balrogAnimLocked <= 0 &&
        this.balrogStatus !== 'blinded' &&
        this.balrogStatus !== 'staggered'
      ) {
        this.balrogTurnClip = 'none';
        this.balrog.playClip('mubalrog_idla', { fade: 0.24, loop: true, speed: 1.0 });
      }

      // Advance skeletal AnimationMixer (use rawDt during death finale so collapse reads heroically)
      this.balrog.updateMixer(this.balrogDeathStarted ? rawDt : dt);

      // Keep Balrog's custom procedural blazing broadsword burning & flickering on SWORD bone
      this.balrog.swordFlameMat.uniforms.uTime.value = this.elapsed;
      this.balrog.swordFlameMat.uniforms.uFlare.value = isBlinded
        ? 0.65
        : isSwordActive || isEnraged || isIgnited
          ? 1.42
          : 1.08;
      this.balrog.swordLight.intensity =
        (isBlinded ? 9 : isSwordActive || isEnraged || isIgnited ? 28 : 17) *
        (0.88 + Math.sin(this.elapsed * 21) * 0.12);

      // Tuned Balrog magma cracks shader, flame wisps & point lights
      this.balrog.magmaUniforms.uTime.value = this.elapsed;
      this.balrog.magmaUniforms.uMagmaGlow.value =
        (isIgnited ? 1.15 : isEnraged ? 0.88 : isBlinded ? 0.24 : 0.48) + breathPulse * 0.12;
      this.balrog.magmaUniforms.uBlind.value = isBlinded ? 1 : 0;
      this.balrog.magmaUniforms.uEnrage.value = isEnraged || isIgnited ? 1 : 0;

      this.balrog.fireLight.intensity =
        (isBlinded ? 14 : isIgnited ? 58 : isEnraged ? 48 : 30) * (0.9 + Math.sin(this.elapsed * 23) * 0.1);
      this.balrog.mawLight.intensity =
        (isBreathing ? 16 : isIgnited ? 11 : isEnraged ? 8 : 4.6) * (0.88 + Math.sin(this.elapsed * 19) * 0.12);
      this.balrog.fireMats.forEach((fm) => {
        fm.uniforms.uTime.value = this.elapsed;
        fm.uniforms.uFlare.value = flare * (isIgnited ? 0.92 : 0.65);
        fm.uniforms.uDim.value = isBlinded ? 0.9 : 0.15;
      });

      // Update Verlet whip anchored directly to the Balrog's free hand bone
      this.balrog.whipAnchor.getWorldPosition(_v1);
      this.updateVerletWhip(dt, _v1);
    }

    // Update imported Gandalf rig, articulated movement, staff light & protection shield
    if (this.wizard) {
      this.wizard.root.position.copy(this.playerPos);
      this.wizard.root.rotation.y = this.playerYaw;
      const wb = this.wizard.bones;
      const moveSpeed = Math.hypot(this.playerVel.x, this.playerVel.z);
      const moveAmt = THREE.MathUtils.clamp(moveSpeed / 8.0, 0, 1);
      this.walkPhase += rawDt * (1.8 + moveSpeed * 1.15);

      // Cloak shader ripple intensified by movement, dodge, and incoming flame breath
      this.wizard.cloakUniforms.uTime.value = this.elapsed;
      this.wizard.cloakUniforms.uWind.value =
        1.0 + moveAmt * 0.65 + (isBreathing ? 1.9 : 0) + (this.dodgeTimer > 0 ? 1.5 : 0);
      const staffSurge = this.staffBeamTimer > 0 ? 18 : 0;
      this.wizard.staffLight.intensity = 5.5 + Math.sin(this.elapsed * 3.0) * 1.1 + this.lightFlash * 24 + staffSurge;
      this.wizard.crystalCore.scale.setScalar(
        0.92 + Math.sin(this.elapsed * 3.6) * 0.09 + this.lightFlash * 0.55 + (this.staffBeamTimer > 0 ? 0.42 : 0),
      );

      // Natural hip bob, forward/strafe banking & leg stride
      const bob = Math.abs(Math.sin(this.walkPhase)) * 0.045 * moveAmt + Math.sin(this.elapsed * 2.0) * 0.012;
      const leanZ = THREE.MathUtils.clamp(this.playerVel.x * 0.02, -0.18, 0.18);
      const leanX = this.dodgeTimer > 0 ? 0.26 : THREE.MathUtils.clamp(moveAmt * 0.06, -0.12, 0.12);

      wb.hips.position.y = THREE.MathUtils.damp(wb.hips.position.y, 0.88 + bob - (this.shieldActive ? 0.04 : 0), 10, rawDt);
      wb.spine.rotation.x = THREE.MathUtils.damp(wb.spine.rotation.x, leanX + (this.shieldActive ? 0.09 : 0.04), 9, rawDt);
      wb.spine.rotation.z = THREE.MathUtils.damp(wb.spine.rotation.z, leanZ, 9, rawDt);
      wb.chest.rotation.x = THREE.MathUtils.damp(wb.chest.rotation.x, Math.sin(this.elapsed * 2.0) * 0.025, 8, rawDt);

      wb.head.rotation.y = THREE.MathUtils.damp(wb.head.rotation.y, 0, 7, rawDt);
      wb.head.rotation.x = THREE.MathUtils.damp(wb.head.rotation.x, -0.06 + Math.sin(this.elapsed * 1.4) * 0.02, 6, rawDt);

      // Natural walking/strafing leg swing
      const stride = Math.sin(this.walkPhase) * 0.42 * moveAmt;
      wb.leftLeg.rotation.x = THREE.MathUtils.damp(wb.leftLeg.rotation.x, stride + (this.shieldActive ? -0.12 : 0), 10, rawDt);
      wb.rightLeg.rotation.x = THREE.MathUtils.damp(wb.rightLeg.rotation.x, -stride + (this.shieldActive ? 0.12 : 0), 10, rawDt);

      // Flowing multi-bone cape billowing behind Gandalf
      const windLift = 0.08 + moveAmt * 0.16 + (isBreathing ? 0.34 : 0) + (this.dodgeTimer > 0 ? 0.28 : 0);
      wb.cape1.rotation.x = THREE.MathUtils.damp(wb.cape1.rotation.x, windLift + Math.sin(this.elapsed * 3.1) * 0.06, 8, rawDt);
      wb.cape2.rotation.x = THREE.MathUtils.damp(wb.cape2.rotation.x, windLift * 0.7 + Math.sin(this.elapsed * 3.8 - 0.8) * 0.1, 8, rawDt);
      wb.cape3.rotation.x = THREE.MathUtils.damp(wb.cape3.rotation.x, Math.sin(this.elapsed * 4.4 - 1.6) * 0.14, 8, rawDt);
      wb.cape2.rotation.y = Math.sin(this.elapsed * 2.2) * 0.08 + leanZ * 0.8;
      wb.cape3.rotation.y = Math.sin(this.elapsed * 2.6 - 1.0) * 0.12 + leanZ * 1.1;

      // Right arm (raw -X -> world +X) holds GLAMDRING elven broadsword in a heroic guard / sweeping slash
      let castArmX = -0.44 + Math.sin(this.elapsed * 1.9) * 0.04;
      let castArmZ = 0.76;
      let castForeX = -0.48;
      let swordTiltX = 0.56;
      let swordTiltZ = -0.14;
      if (this.protectionTimer > 4.8) {
        castArmX = -0.95;
        castArmZ = 0.46;
        castForeX = -0.24;
        swordTiltX = 0.18;
      } else if (this.slashAnim > 0) {
        const p = 1 - Math.max(0, this.slashAnim / 0.32);
        const swing = Math.sin(p * Math.PI);
        const dir = this.slashCombo === 0 ? 1 : -1;
        castArmX = -0.82 - swing * 0.36;
        castArmZ = 0.52 - dir * swing * 0.42;
        castForeX = -0.22;
        swordTiltX = 0.92 + swing * 0.35;
        swordTiltZ = dir * 0.25;
      } else if (this.shieldActive) {
        castArmX = -0.68;
        castArmZ = 0.54;
        castForeX = -0.42;
        swordTiltX = 0.38;
      }
      wb.castArm.rotation.x = THREE.MathUtils.damp(wb.castArm.rotation.x, castArmX, 12, rawDt);
      wb.castArm.rotation.z = THREE.MathUtils.damp(wb.castArm.rotation.z, castArmZ, 12, rawDt);
      wb.castForearm.rotation.x = THREE.MathUtils.damp(wb.castForearm.rotation.x, castForeX, 12, rawDt);

      // Counter-rotate Glamdring inside castHand so the elven blade angles cleanly forward toward the Balrog
      this.wizard.swordGroup.rotation.x = -(wb.castArm.rotation.x + wb.castForearm.rotation.x) + swordTiltX;
      this.wizard.swordGroup.rotation.z = -(wb.castArm.rotation.z + wb.castForearm.rotation.z) + swordTiltZ;

      // Left arm (raw +X -> world -X) holds STAFF shining bright light & firing lightning (LMB), slams for E, raises for Q
      let staffArmX = -0.44;
      let staffArmZ = -0.78;
      let staffForeX = -0.42;
      let staffTiltX = 0.20;
      if (this.slashAnim > 0) {
        this.slashAnim -= rawDt;
        const p = 1 - Math.max(0, this.slashAnim / 0.32);
        const surge = Math.sin(p * Math.PI);
        staffArmX = -0.95 - surge * 0.32;
        staffArmZ = -0.56;
        staffForeX = -0.18;
        staffTiltX = 0.42 * surge + 0.16;
      } else if (this.staffSlamAnim > 0) {
        this.staffSlamAnim -= rawDt;
        const sp = Math.sin((this.staffSlamAnim / 0.65) * Math.PI);
        staffArmX = -1.15 + sp * 0.95;
        staffArmZ = -0.58;
        staffForeX = -0.2;
        staffTiltX = 0.26;
      } else if (this.staffRaiseAnim > 0) {
        this.staffRaiseAnim -= rawDt;
        const rp = Math.sin((this.staffRaiseAnim / 0.72) * Math.PI);
        staffArmX = -0.42 - rp * 1.15;
        staffArmZ = -0.52 + rp * 0.25;
        staffForeX = -0.25;
        staffTiltX = 0.04;
      } else if (this.shieldActive) {
        staffArmX = -0.88;
        staffArmZ = -0.52;
        staffForeX = -0.35;
        staffTiltX = 0.12;
      }
      wb.staffArm.rotation.x = THREE.MathUtils.damp(wb.staffArm.rotation.x, staffArmX, 12, rawDt);
      wb.staffArm.rotation.z = THREE.MathUtils.damp(wb.staffArm.rotation.z, staffArmZ, 12, rawDt);
      wb.staffForearm.rotation.x = THREE.MathUtils.damp(wb.staffForearm.rotation.x, staffForeX, 12, rawDt);

      // Counter-rotate staffGroup inside staffHand so the crystal staff always stands heroically upright/angled toward Balrog
      this.wizard.staffGroup.rotation.x = -(wb.staffArm.rotation.x + wb.staffForearm.rotation.x) + staffTiltX;
      this.wizard.staffGroup.rotation.z = -(wb.staffArm.rotation.z + wb.staffForearm.rotation.z) + 0.06;

      // Staff light beam fires STRICTLY when Gandalf shoots the Balrog (LMB or Q Light of Anor) — OFF at rest!
      if (this.staffBeamTimer > 0 && this.phase === 'playing') {
        this.staffBeamTimer = Math.max(0, this.staffBeamTimer - rawDt);
        this.wizard.staffBeamMesh.visible = true;
        this.wizard.staffTip.getWorldPosition(_v1);
        _v2.set(this.balrogPos.x, 3.85, this.balrogPos.z);
        _v3.subVectors(_v2, _v1);
        const beamLen = Math.max(0.5, _v3.length());
        _v3.divideScalar(beamLen);
        this.wizard.staffBeamMesh.position.copy(_v1);
        this.wizard.staffBeamMesh.quaternion.setFromUnitVectors(_vDown, _v3);
        this.wizard.staffBeamMesh.scale.set(1, Math.min(beamLen, 36), 1);

        const p = Math.sin((this.staffBeamTimer / Math.max(0.01, this.staffBeamMax)) * Math.PI);
        const peak = this.staffBeamMax > 0.5 ? 1.35 : 1.05;
        this.wizard.staffBeamMat.uniforms.uIntensity.value = p * peak;
        this.wizard.staffBeamMat.uniforms.uTime.value = this.elapsed;
      } else {
        this.staffBeamTimer = 0;
        this.wizard.staffBeamMesh.visible = false;
        this.wizard.staffBeamMat.uniforms.uIntensity.value = 0;
      }

      // Soft translucent blue-white globe shield — calm shimmer during Wizard Speech, fuller on RMB hold
      const shieldTarget = this.shieldActive ? 0.85 : this.protectionTimer > 0 ? 0.42 : 0;
      const sOp = this.wizard.shieldMat.uniforms.uOpacity.value;
      this.wizard.shieldMat.uniforms.uOpacity.value = THREE.MathUtils.damp(sOp, shieldTarget, 10, rawDt);
      this.wizard.shieldMat.uniforms.uTime.value = this.elapsed;
      this.wizard.shieldMat.uniforms.uImpact.value = this.shieldImpact;
      this.wizard.shieldMat.uniforms.uParry.value = this.shieldParryVisual + (this.protectionTimer > 0 && !this.shieldActive ? 0.22 : 0);
      (this.wizard.shieldRefractionMesh.material as THREE.MeshPhysicalMaterial).opacity =
        this.wizard.shieldMat.uniforms.uOpacity.value * 0.08;
    }

    // Apply shadow/light dissolution AFTER rig animations so flames & point lights dim smoothly to 0
    if (this.phase === 'finale') {
      if (this.finaleTarget === 'balrog') {
        this.balrog?.setFade(finaleAlpha);
        this.whipMat.uniforms.uGlow.value = 0;
        this.whipMesh.visible = finaleAlpha > 0.08;
      } else {
        this.wizard?.setFade(finaleAlpha);
      }
    } else if (this.phase === 'victory') {
      this.balrog?.setFade(0);
      this.whipMesh.visible = false;
    } else if (this.phase === 'defeat') {
      this.wizard?.setFade(0);
    }

    // Update World shaders (rock-solid unbroken bridge — no center divider glow or deck cracking)
    this.world.magmaMat.uniforms.uTime.value = this.elapsed;
    this.world.deckMat.emissiveIntensity = 0.05;
    this.world.godRayMats.forEach((rm) => (rm.uniforms.uTime.value = this.elapsed));
    this.embers.material.uniforms.uTime.value = this.elapsed;
    this.embers.material.uniforms.uEnergy.value = isEnraged ? 1.1 : isBlinded ? 0.4 : 0.75;

    // Update Spell FX
    if (this.lightningTimer > 0) {
      this.lightningTimer -= rawDt;
      const o = Math.max(0, this.lightningTimer / 0.24);
      this.lightningLines.forEach((l, i) => ((l.material as THREE.LineBasicMaterial).opacity = o * (i === 0 ? 1 : 0.6)));
    }
    if (this.novaTimer > 0) {
      this.novaTimer -= rawDt;
      const p = 1 - Math.max(0, this.novaTimer / 0.85);
      this.novaSphere.scale.setScalar(1 + p * 26);
      this.novaMat.opacity = (1 - p) * 0.85;
    } else this.novaMat.opacity = 0;

    if (this.pillarTimer > 0) {
      this.pillarTimer -= rawDt;
      const p = Math.min(1, this.pillarTimer / 0.4);
      this.pillarMat.uniforms.uOpacity.value = 0.62 * p;
      this.pillarMat.uniforms.uTime.value = this.elapsed;
      this.pillarGroup.position.set(this.balrogPos.x, 0, this.balrogPos.z);
    } else this.pillarGroup.visible = false;

    this.waves.forEach((w) => {
      if (!w.active) return;
      w.life += rawDt;
      if (w.life >= w.maxLife) {
        w.active = false;
        w.mesh.visible = false;
        return;
      }
      const p = w.life / w.maxLife;
      w.mesh.scale.setScalar(0.5 + p * w.maxScale);
      w.mat.opacity = (1 - p) * 0.88;
    });

    this.runes.forEach((r) => {
      if (!r.active) return;
      r.life += rawDt;
      if (r.life >= r.maxLife) {
        r.active = false;
        (r.sprite.material as THREE.SpriteMaterial).opacity = 0;
        return;
      }
      r.sprite.position.y += r.velY * rawDt;
      const p = r.life / r.maxLife;
      (r.sprite.material as THREE.SpriteMaterial).opacity = Math.sin(p * Math.PI);
    });

    this.meteors.forEach((m) => {
      if (!m.active) return;
      m.progress += dt / m.duration;
      if (m.progress >= 1) {
        m.active = false;
        m.mesh.visible = false;
        this.spawnShieldSparks(m.target, 20);
        if (Math.hypot(this.playerPos.x - m.target.x, this.playerPos.z - m.target.z) < 2.65) {
          this.damagePlayer(18, 8, m.target);
        }
        return;
      }
      const t = m.progress;
      m.pos.lerpVectors(m.start, m.target, t);
      m.pos.y += Math.sin(t * Math.PI) * 14.5;
      m.mesh.position.copy(m.pos);
      m.mesh.rotation.x += dt * 4;
    });

    this.updateParticles(dt);

    // Update Free Cursor Aim ray
    _rayOrigin.copy(this.pointerNdc);
    this.raycaster.setFromCamera(_rayOrigin, this.camera);
    this.raycaster.ray.intersectPlane(this.bridgePlane, this.aimPoint);

    // Camera choreography (low-angle cinematic over-the-shoulder / 1st person with breathing sway & trauma shake)
    const shake = this.trauma * this.trauma * 0.65;
    const sx = (Math.sin(this.elapsed * 47) * 0.5 + (Math.random() - 0.5) * 0.5) * shake;
    const sy = (Math.cos(this.elapsed * 41) * 0.5 + (Math.random() - 0.5) * 0.5) * shake;

    const targetFov = 58 + (this.dodgeTimer > 0 ? 10 : 0) + (this.lightFlash > 0.2 ? 8 : 0);
    this.camera.fov = THREE.MathUtils.damp(this.camera.fov, targetFov, 7, rawDt);
    this.camera.updateProjectionMatrix();

    if (this.cameraMode === 'first' && this.phase === 'playing') {
      if (this.wizard) this.wizard.bodyMeshes.forEach((m) => (m.visible = false));
      const fdx = this.balrogPos.x - this.playerPos.x;
      const fdz = this.balrogPos.z - this.playerPos.z;
      const flen = Math.hypot(fdx, fdz) || 1;
      _v1.set(
        this.playerPos.x + (fdx / flen) * 0.35 + sx * 0.35,
        1.85 + Math.sin(this.elapsed * 1.8) * 0.04 + sy * 0.35,
        this.playerPos.z + (fdz / flen) * 0.35,
      );
      _v2.set(this.balrogPos.x + this.pointerNdc.x * 3.8, 4.2 + this.pointerNdc.y * 2.2, this.balrogPos.z);
    } else {
      if (this.wizard) this.wizard.bodyMeshes.forEach((m) => (m.visible = true));
      const aimParallaxX = this.pointerNdc.x * 1.45;
      const aimParallaxY = this.pointerNdc.y * 0.65;
      if (this.phase === 'title') {
        _v1.set(2.8 + Math.sin(this.elapsed * 0.35) * 1.2, 3.8 + Math.sin(this.elapsed * 0.5) * 0.25, 21.8);
        _v2.set(0, 4.1, -11.5);
      } else {
        // Orbit smoothly behind Gandalf looking straight across toward the Balrog anywhere on the bridge
        const bdx = this.balrogPos.x - this.playerPos.x;
        const bdz = this.balrogPos.z - this.playerPos.z;
        const bLen = Math.hypot(bdx, bdz) || 1;
        const backX = -bdx / bLen;
        const backZ = -bdz / bLen;
        const sideX = -backZ;
        const sideZ = backX;
        _v1.set(
          this.playerPos.x + backX * 7.6 + sideX * (1.85 + aimParallaxX) + sx,
          3.6 + Math.sin(this.elapsed * 1.4) * 0.07 + aimParallaxY + sy,
          this.playerPos.z + backZ * 7.6 + sideZ * (1.85 + aimParallaxX),
        );
        _v2.set(
          THREE.MathUtils.lerp(this.playerPos.x, this.balrogPos.x, 0.58),
          3.5,
          THREE.MathUtils.lerp(this.playerPos.z, this.balrogPos.z, 0.58),
        );
      }
    }
    this.camPosCurrent.lerp(_v1, Math.min(1, rawDt * 6.5));
    this.camLookCurrent.lerp(_v2, Math.min(1, rawDt * 7.5));
    this.camera.position.copy(this.camPosCurrent);
    this.camera.lookAt(this.camLookCurrent);

    // Ambient stereo Web Audio update
    this.audio.updateAmbience(
      (this.breathActiveTimer > 0 ? 1.5 : 0.7) * flare,
      this.balrogPos.x / 7.5,
      (this.balrogPhase - 1) / 3,
    );

    // Post-FX dynamic uniforms (heat-haze center projected from Balrog)
    if (this.cinePass) {
      _v1.set(this.balrogPos.x, 4.2, this.balrogPos.z).project(this.camera);
      this.cinePass.uniforms.uTime.value = this.elapsed;
      this.cinePass.uniforms.uHazeCenter.value.set(_v1.x * 0.5 + 0.5, _v1.y * 0.5 + 0.5);
      this.cinePass.uniforms.uHazeStrength.value = this.breathActiveTimer > 0 ? 0.0065 : isEnraged ? 0.0042 : 0.002;
      this.cinePass.uniforms.uExposureBoost.value = 1.0 + this.exposureSpike * 0.75;
    }

    this.renderFrame();

    // Throttled HUD snapshot push (~20Hz)
    this.hudThrottle += rawDt;
    if (this.hudThrottle >= 0.05) {
      this.hudThrottle = 0;
      this.pushHud();
    }

    this.scheduleNext();
  }

  private renderFrame(): void {
    if (this.composer && !this.isSoftwareGl) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  private scheduleNext(): void {
    if (this.disposed) return;
    if (this.isSoftwareGl) {
      const gl = this.renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
      if (sync) gl.flush();
      const poll = () => {
        if (this.disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const state = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
        if (state === gl.UNSIGNALED) {
          this.frameId = window.setTimeout(poll, 6);
        } else {
          if (sync) gl.deleteSync(sync);
          this.frameId = window.setTimeout(() => this.tick(), 80);
        }
      };
      this.frameId = window.setTimeout(poll, 6);
    } else {
      this.frameId = requestAnimationFrame(() => this.tick());
    }
  }

  private pushHud(): void {
    this.onHud({
      phase: this.phase,
      cameraMode: this.cameraMode,
      muted: this.audio.muted,
      volume: this.audio.volume,
      musicVolume: this.audio.musicVolume,
      sfxVolume: this.audio.sfxVolume,
      playerHp: Math.round(this.playerHp),
      playerMaxHp: COMBAT_CONFIG.playerMaxHp,
      willpower: Math.round(this.willpower),
      maxWillpower: COMBAT_CONFIG.maxWillpower,
      balrogHp: Math.round(this.balrogHp),
      balrogMaxHp: COMBAT_CONFIG.balrogMaxHp,
      balrogPhase: this.balrogPhase,
      balrogStatus: this.balrogStatus,
      balrogStatusTimer: this.balrogStatusTimer,
      balrogAttack: this.balrogAttack,
      shieldActive: this.shieldActive,
      cooldowns: { ...this.cooldowns },
      maxCooldowns: { ...COMBAT_CONFIG.cooldowns },
      cursorX: this.pointerNdc.x * 0.5 + 0.5,
      cursorY: -this.pointerNdc.y * 0.5 + 0.5,
      duelTime: this.duelTime,
      parries: this.parries,
      damageFlash: this.damageFlash,
      parryFlash: this.parryFlash,
      speechFlash: this.speechFlash,
      lightFlash: this.lightFlash,
      calloutText: this.calloutText,
      defeatReason: this.defeatReason,
      webglError: '',
      modelsReady: this.modelsReady,
    });
  }

  private handleKeyDown = (e: KeyboardEvent) => {
    this.keys.add(e.code);
    if (e.code === 'Space') {
      e.preventDefault();
      this.castDodge();
    } else if (e.code === 'KeyQ') {
      this.castLightOfAnor();
    } else if (e.code === 'KeyE') {
      this.castWizardSpeech();
    } else if (e.code === 'KeyR') {
      this.castFlamePillar();
    } else if (e.code === 'KeyV') {
      this.toggleCamera();
    }
  };

  private handleKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
  };

  private handlePointerMove = (e: PointerEvent) => {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    this.pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  };

  private handleMouseDown = (e: MouseEvent) => {
    if (this.phase !== 'playing') return;
    if ((e.target as HTMLElement)?.closest('button, input, [data-ui-panel]')) return;
    this.audio.unlock();
    this.audio.playSoundtrack(false);
    if (e.button === 0) this.castSlash();
    if (e.button === 2) {
      this.shieldActive = true;
      this.shieldRaisedAt = this.elapsed;
    }
  };

  private handleMouseUp = (e: MouseEvent) => {
    if (e.button === 2) this.shieldActive = false;
  };

  private handleContextMenu = (e: MouseEvent) => e.preventDefault();

  private handleResize = () => {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    if (this.composer) this.composer.setSize(w, h);
    if (this.bloomPass) this.bloomPass.resolution.set(w, h);
    if (this.cinePass) this.cinePass.uniforms.uResolution.value.set(w, h);
  };

  private bindEvents(): void {
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('mousedown', this.handleMouseDown);
    window.addEventListener('mouseup', this.handleMouseUp);
    window.addEventListener('resize', this.handleResize);
    this.renderer.domElement.addEventListener('contextmenu', this.handleContextMenu);
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('mousedown', this.handleMouseDown);
    window.removeEventListener('mouseup', this.handleMouseUp);
    window.removeEventListener('resize', this.handleResize);
    this.audio.dispose();
    this.disposables.forEach((fn) => fn());
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}

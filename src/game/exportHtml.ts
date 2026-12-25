export function downloadStandaloneHtml(): void {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width,initial-scale=1.0" />
<title>The Bridge of Khazad-dûm — Standalone 3D Duel</title>
<script type="importmap">
{
  "imports": {
    "three": "https://cdn.jsdelivr.net/npm/three@0.172.0/build/three.module.js",
    "three/addons/": "https://cdn.jsdelivr.net/npm/three@0.172.0/examples/jsm/"
  }
}
</script>
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  body{background:#05070c;color:#e2e8f0;font-family:system-ui,-apple-system,sans-serif;overflow:hidden;user-select:none}
  canvas{display:block;width:100vw;height:100vh}
  .hud{position:fixed;inset:0;pointer-events:none;z-index:10}
  .top{position:absolute;top:18px;left:50%;transform:translateX(-50%);width:min(540px,88vw);text-align:center}
  .name{font-family:Georgia,serif;letter-spacing:.14em;font-size:13px;color:#fcd39e;margin-bottom:6px;text-shadow:0 1px 10px rgba(0,0,0,.9)}
  .bar{height:8px;background:rgba(12,15,22,.82);border:1px solid rgba(251,191,36,.32);overflow:hidden}
  .fill-b{height:100%;background:linear-gradient(90deg,#991b1b,#ea580c,#fde68a);transition:width .12s linear}
  .bottom{position:absolute;bottom:18px;left:50%;transform:translateX(-50%);width:min(560px,92vw);display:flex;flex-direction:column;gap:8px;align-items:center}
  .meters{width:100%;display:grid;grid-template-columns:1fr 1fr;gap:12px}
  .fill-hp{height:100%;background:linear-gradient(90deg,#991b1b,#ef4444)}
  .fill-mp{height:100%;background:linear-gradient(90deg,#1d4ed8,#7dd3fc)}
  .keys{display:flex;gap:8px;flex-wrap:wrap;justify-content:center}
  .key{background:rgba(8,10,16,.78);border:1px solid rgba(226,232,240,.18);padding:6px 10px;font-size:11px;letter-spacing:.03em;color:#cbd5e1}
  .overlay{position:fixed;inset:0;background:radial-gradient(circle,rgba(8,10,16,.45),rgba(5,7,12,.9));display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;z-index:20;pointer-events:auto}
  .overlay h1{font-family:Georgia,serif;font-size:clamp(28px,5vw,56px);letter-spacing:.08em;color:#f8fafc;text-align:center}
  .btn{background:#f8e3a1;color:#0b0e14;border:none;padding:12px 28px;font-weight:700;letter-spacing:.08em;cursor:pointer;font-size:13px}
  .btn:hover{background:#fff3c4}
  .callout{position:absolute;top:24%;left:50%;transform:translateX(-50%);font-family:Georgia,serif;font-size:clamp(20px,3vw,34px);color:#fef3c7;letter-spacing:.12em;text-shadow:0 0 24px rgba(245,158,11,.8);opacity:0;transition:opacity .25s}
</style>
</head>
<body>
<div class="hud">
  <div class="top" id="topHud" style="opacity:0">
    <div class="name" id="bLabel">Durin's Bane · 100%</div>
    <div class="bar"><div class="fill-b" id="bBar" style="width:100%"></div></div>
  </div>
  <div class="callout" id="callout"></div>
  <div class="bottom" id="botHud" style="opacity:0">
    <div class="meters">
      <div class="bar"><div class="fill-hp" id="hpBar" style="width:100%"></div></div>
      <div class="bar"><div class="fill-mp" id="mpBar" style="width:100%"></div></div>
    </div>
    <div class="keys">
      <span class="key">WASD Move</span>
      <span class="key">Space Dodge</span>
      <span class="key">LMB Lightning Slash</span>
      <span class="key">RMB Shield</span>
      <span class="key">Q Light of Anor</span>
      <span class="key">E You Shall Not Pass</span>
      <span class="key">R Flame Pillar</span>
      <span class="key">V View</span>
    </div>
  </div>
</div>
<div class="overlay" id="menu">
  <h1>The Bridge of Khazad-dûm</h1>
  <button class="btn" id="playBtn">Enter Duel</button>
</div>
<script type="module">
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';

const w = window.innerWidth, h = window.innerHeight;
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
renderer.setSize(w, h);
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x060910);
scene.fog = new THREE.FogExp2(0x0b1019, 0.015);
const camera = new THREE.PerspectiveCamera(58, w / h, 0.25, 240);

const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType }));
composer.addPass(new RenderPass(scene, camera));
composer.addPass(new UnrealBloomPass(new THREE.Vector2(w, h), 0.9, 0.65, 0.85));
composer.addPass(new SMAAPass());

scene.add(new THREE.HemisphereLight(0x6b92bd, 0x8a2c12, 1.1));
const key = new THREE.DirectionalLight(0x9bc0e8, 1.25); key.position.set(-16, 30, 22); key.castShadow = true; scene.add(key);

// Bridge (15x60) + Z=0 ward
const bridgeMat = new THREE.MeshStandardMaterial({ color: 0x3b4250, roughness: 0.78, metalness: 0.14 });
const nearDeck = new THREE.Mesh(new THREE.BoxGeometry(15, 3, 30), bridgeMat); nearDeck.position.set(0, -1.5, 15); nearDeck.receiveShadow = true; scene.add(nearDeck);
const farSpan = new THREE.Group();
const farDeck = new THREE.Mesh(new THREE.BoxGeometry(15, 3, 30), bridgeMat); farDeck.position.set(0, -1.5, -15); farDeck.receiveShadow = true; farSpan.add(farDeck);
scene.add(farSpan);
const ward = new THREE.Mesh(new THREE.PlaneGeometry(14.6, 0.85), new THREE.MeshBasicMaterial({ color: 0x93d5ff, transparent: true, opacity: 0.9 }));
ward.rotation.x = -Math.PI / 2; ward.position.y = 0.04; scene.add(ward);

// Abyss magma
const magma = new THREE.Mesh(new THREE.PlaneGeometry(280, 280), new THREE.MeshBasicMaterial({ color: 0xb91c1c }));
magma.rotation.x = -Math.PI / 2; magma.position.y = -35; scene.add(magma);

// Pillars
for (const [px, pz] of [[-28,-24],[28,-24],[-32,4],[32,4],[-28,24],[28,24]]) {
  const col = new THREE.Mesh(new THREE.CylinderGeometry(3.8,4.2,110,12), new THREE.MeshStandardMaterial({ color: 0x161b24, roughness: 0.88 }));
  col.position.set(px, 12, pz); scene.add(col);
}

// Wizard & Shield
const wiz = new THREE.Group();
const robe = new THREE.Mesh(new THREE.ConeGeometry(0.65, 2.0, 14), new THREE.MeshStandardMaterial({ color: 0xd1d5db, roughness: 0.9 }));
robe.position.y = 1.0; wiz.add(robe);
const staffLight = new THREE.PointLight(0xdceeff, 10, 18); staffLight.position.set(-0.5, 2.0, -0.4); wiz.add(staffLight);
const shield = new THREE.Mesh(new THREE.IcosahedronGeometry(2.3, 3), new THREE.MeshBasicMaterial({ color: 0x7dd3fc, wireframe: true, transparent: true, opacity: 0 }));
shield.position.y = 1.25; wiz.add(shield);
wiz.position.set(0, 0, 14); scene.add(wiz);

// Balrog
const balrog = new THREE.Group();
const bodyMat = new THREE.MeshStandardMaterial({ color: 0x1b1518, emissive: 0xff4d14, emissiveIntensity: 1.4, roughness: 0.65 });
const torso = new THREE.Mesh(new THREE.DodecahedronGeometry(2.6, 1), bodyMat); torso.position.y = 4.6; balrog.add(torso);
const eyeMat = new THREE.MeshBasicMaterial({ color: 0xfde68a });
for (const s of [-1,1]) {
  const e = new THREE.Mesh(new THREE.SphereGeometry(0.22,8,8), eyeMat); e.position.set(s*0.65, 6.2, 2.0); balrog.add(e);
  const wing = new THREE.Mesh(new THREE.PlaneGeometry(8,5), new THREE.MeshBasicMaterial({ color: 0x0a070c, side: THREE.DoubleSide, transparent: true, opacity: 0.85 }));
  wing.position.set(s*5.2, 5.8, -1.2); balrog.add(wing);
}
const bLight = new THREE.PointLight(0xff6418, 70, 38); bLight.position.set(0, 5.5, 2.5); balrog.add(bLight);
balrog.position.set(0, 0, -14.5); scene.add(balrog);

// Rising embers
const ePos = new Float32Array(1200 * 3);
for (let i = 0; i < 1200; i++) { ePos[i*3]=(Math.random()-0.5)*70; ePos[i*3+1]=-32+Math.random()*60; ePos[i*3+2]=(Math.random()-0.5)*90; }
const eGeo = new THREE.BufferGeometry(); eGeo.setAttribute('position', new THREE.BufferAttribute(ePos, 3));
const embers = new THREE.Points(eGeo, new THREE.PointsMaterial({ color: 0xff922b, size: 0.35, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending }));
scene.add(embers);

let playing = false, firstPerson = false, hp = 140, mp = 100, bhp = 1000, shieldOn = false, attackTimer = 2.0, blinded = 0, shake = 0, finale = 0;
const keys = new Set();
const audio = () => (window._ac = window._ac || new (window.AudioContext || window.webkitAudioContext)());
function beep(f, d = 0.25, g = 0.2) {
  const ac = audio(); const o = ac.createOscillator(); const gn = ac.createGain();
  o.frequency.setValueAtTime(f, ac.currentTime); o.frequency.exponentialRampToValueAtTime(Math.max(30, f * 0.4), ac.currentTime + d);
  gn.gain.setValueAtTime(g, ac.currentTime); gn.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + d);
  o.connect(gn).connect(ac.destination); o.start(); o.stop(ac.currentTime + d);
}
function call(t) { const el = document.getElementById('callout'); el.textContent = t; el.style.opacity = '1'; setTimeout(()=>el.style.opacity='0', 1400); }
function dmgB(n) { bhp = Math.max(0, bhp - n); if (bhp === 0 && finale === 0) { finale = 0.01; call('The Bridge Breaks!'); beep(65, 1.2, 0.5); } }
function start() {
  playing = true; hp = 140; mp = 100; bhp = 1000; finale = 0; farSpan.position.y = 0; farSpan.rotation.x = 0;
  wiz.position.set(0,0,14); balrog.position.set(0,0,-14.5); balrog.rotation.x = 0;
  document.getElementById('menu').style.display = 'none';
  document.getElementById('topHud').style.opacity = '1';
  document.getElementById('botHud').style.opacity = '1';
  call('Hold the Bridge');
}
document.getElementById('playBtn').onclick = start;
window.onkeydown = (e) => {
  keys.add(e.code);
  if (e.code === 'KeyV') firstPerson = !firstPerson;
  if (!playing) return;
  if (e.code === 'KeyQ' && mp >= 22) { mp -= 22; blinded = 3.2; dmgB(60); shake = 0.5; call('Light of Anor'); beep(540, 0.7, 0.25); }
  if (e.code === 'KeyE' && mp >= 26) { mp -= 26; balrog.position.z = Math.max(-23, balrog.position.z - 5); dmgB(120); shake = 0.9; call('You Shall Not Pass!'); beep(95, 0.9, 0.45); }
  if (e.code === 'KeyR' && mp >= 40) { mp -= 40; dmgB(blinded > 0 ? 240 : 165); shake = 0.85; call('Flame of Anor'); beep(180, 1.0, 0.4); }
};
window.onkeyup = (e) => keys.delete(e.code);
window.onmousedown = (e) => {
  if (!playing) return;
  if (e.button === 0) { dmgB(38); mp = Math.max(0, mp - 6); shake = 0.16; beep(420, 0.18, 0.18); }
  if (e.button === 2) shieldOn = true;
};
window.onmouseup = (e) => { if (e.button === 2) shieldOn = false; };
window.oncontextmenu = (e) => e.preventDefault();
window.onresize = () => { camera.aspect = innerWidth/innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); composer.setSize(innerWidth, innerHeight); };

const clock = new THREE.Clock();
function tick() {
  requestAnimationFrame(tick);
  const dt = Math.min(clock.getDelta(), 0.05);
  const t = clock.elapsedTime;
  const arr = eGeo.attributes.position.array;
  for (let i = 0; i < 1200; i++) { arr[i*3+1] += dt * 4.2; if (arr[i*3+1] > 28) arr[i*3+1] = -32; }
  eGeo.attributes.position.needsUpdate = true;

  if (playing && finale === 0) {
    const mx = (keys.has('KeyD')||keys.has('ArrowRight')?1:0) - (keys.has('KeyA')||keys.has('ArrowLeft')?1:0);
    const mz = (keys.has('KeyS')||keys.has('ArrowDown')?1:0) - (keys.has('KeyW')||keys.has('ArrowUp')?1:0);
    wiz.position.x = THREE.MathUtils.clamp(wiz.position.x + mx * 8.5 * dt, -6.2, 6.2);
    wiz.position.z = THREE.MathUtils.clamp(wiz.position.z + mz * 8.5 * dt, 2.2, 26);
    if (shieldOn) { mp = Math.max(0, mp - 14 * dt); if (mp < 1) shieldOn = false; } else mp = Math.min(100, mp + 15 * dt);
    shield.material.opacity = shieldOn ? 0.48 : 0;
    blinded = Math.max(0, blinded - dt);
    bodyMat.emissiveIntensity = blinded > 0 ? 0.3 : 1.45 + Math.sin(t * 3) * 0.3;
    balrog.position.x = Math.sin(t * 0.7) * 3.8;
    balrog.position.z = Math.min(-5.4, balrog.position.z + dt * 0.7);
    attackTimer -= dt;
    if (attackTimer <= 0 && blinded <= 0) {
      attackTimer = 2.8;
      if (!shieldOn) { hp = Math.max(0, hp - 14); shake = 0.45; beep(110, 0.28, 0.3); call('Whip Strike'); }
      else { shake = 0.2; call('Shield Blocked'); beep(660, 0.2, 0.22); }
      if (hp <= 0) { playing = false; document.getElementById('menu').style.display='flex'; document.querySelector('#menu h1').textContent='Fallen in Shadow'; document.getElementById('playBtn').textContent='Play Again'; }
    }
  } else if (finale > 0) {
    finale += dt * 0.45;
    farSpan.rotation.x = -finale * finale * 0.7;
    farSpan.position.y = -finale * finale * 18;
    balrog.position.y = -finale * finale * 36;
    if (finale > 1.35) { playing = false; finale = 0; document.getElementById('menu').style.display='flex'; document.querySelector('#menu h1').textContent='Victory'; document.getElementById('playBtn').textContent='Play Again'; }
  }

  shake = Math.max(0, shake - dt * 1.8);
  const s = shake * shake * 0.6;
  if (firstPerson && playing) { wiz.visible = false; camera.position.set(wiz.position.x, 1.9, wiz.position.z); camera.lookAt(balrog.position.x * 0.5, 4.2, -14); }
  else { wiz.visible = true; camera.position.set(wiz.position.x*0.8 + 1.8 + (Math.random()-0.5)*s, 3.8 + (Math.random()-0.5)*s, wiz.position.z + 7.6); camera.lookAt(balrog.position.x*0.4, 4.0, -12); }

  document.getElementById('bBar').style.width = (bhp / 10) + '%';
  document.getElementById('bLabel').textContent = "Durin's Bane · " + Math.round(bhp / 10) + '%';
  document.getElementById('hpBar').style.width = (hp / 140 * 100) + '%';
  document.getElementById('mpBar').style.width = mp + '%';
  composer.render();
}
tick();
</script>
</body>
</html>`;

  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'bridge-of-khazad-dum.html';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

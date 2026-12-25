import * as THREE from 'three';

const NOISE_GLSL = /* glsl */ `
vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 permute(vec4 x) { return mod289(((x * 34.0) + 1.0) * x); }
vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }

float snoise(vec3 v) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod289(i);
  vec4 p = permute(permute(permute(
    i.z + vec4(0.0, i1.z, i2.z, 1.0))
    + i.y + vec4(0.0, i1.y, i2.y, 1.0))
    + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}

float fbm3(vec3 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * snoise(p);
    p *= 2.04;
    a *= 0.5;
  }
  return v;
}
`;

export function createAbyssMagmaMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uIntensity;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      ${NOISE_GLSL}
      void main() {
        vec3 p = vec3(vWorldPos.xz * 0.036, uTime * 0.06);
        float warp = fbm3(p + vec3(3.1, 1.7, 0.0));
        float n = fbm3(p * 1.4 + vec3(warp * 1.6, warp * 1.2, uTime * 0.09));
        float lava = smoothstep(-0.32, 0.45, n);
        float veins = pow(smoothstep(0.05, 0.62, n), 2.1);

        vec3 ash = vec3(0.04, 0.015, 0.012);
        vec3 crimson = vec3(0.62, 0.08, 0.02);
        vec3 orange = vec3(1.28, 0.34, 0.04);
        vec3 gold = vec3(2.2, 1.25, 0.32);

        vec3 col = mix(ash, crimson, lava);
        col = mix(col, orange, smoothstep(0.32, 0.72, veins));
        col = mix(col, gold, smoothstep(0.72, 0.98, veins));

        float dist = length(vWorldPos.xz);
        float fade = 1.0 - smoothstep(45.0, 145.0, dist);
        gl_FragColor = vec4(col * uIntensity * fade, 1.0);
      }
    `,
    fog: false,
  });
}

export function createVolumetricFireMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uFlare: { value: 1.0 },
      uDim: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vLocalPos;
      uniform float uTime;
      uniform float uFlare;
      void main() {
        vUv = uv;
        vec3 p = position;
        float h = uv.y;
        float sway = sin(uTime * 4.5 + p.x * 1.6 + h * 5.0) * 0.25 * h * uFlare;
        float swayZ = cos(uTime * 3.8 + p.z * 1.8 + h * 4.0) * 0.2 * h;
        p.x += sway;
        p.z += swayZ;
        vLocalPos = p;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uFlare;
      uniform float uDim;
      varying vec2 vUv;
      varying vec3 vLocalPos;
      ${NOISE_GLSL}
      void main() {
        float y = vUv.y;
        float x = abs(vUv.x - 0.5) * 2.0;
        vec3 nPos = vec3(vUv.x * 3.2, y * 2.8 - uTime * (1.8 + uFlare * 0.7), uTime * 0.55);
        float n = fbm3(nPos);
        float shape = (1.0 - x) * pow(1.0 - y, 0.58) + n * 0.55;
        float alpha = smoothstep(0.26, 0.68, shape) * smoothstep(0.0, 0.14, y);
        if (alpha < 0.01) discard;

        // Restrained blackbody temperature ramp -> thick curling dark smoke
        float heat = clamp((shape - 0.30) * 1.05 * (1.0 - y * 0.65), 0.0, 1.0);
        heat *= mix(0.75, 0.14, uDim);
        vec3 smoke = vec3(0.03, 0.025, 0.025);
        vec3 crimson = vec3(0.55, 0.07, 0.015);
        vec3 orange = vec3(0.95, 0.28, 0.04);
        vec3 whiteHot = vec3(1.35, 0.82, 0.32);

        vec3 col = mix(smoke, crimson, smoothstep(0.08, 0.38, heat));
        col = mix(col, orange, smoothstep(0.36, 0.72, heat));
        col = mix(col, whiteHot, smoothstep(0.72, 1.0, heat * (0.72 + uFlare * 0.2)));
        gl_FragColor = vec4(col, alpha * mix(0.48, 0.24, uDim));
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
  });
}

export function createShadowWingMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uEnrage: { value: 0 },
      uBlind: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uEnrage;
      uniform float uBlind;
      varying vec2 vUv;
      ${NOISE_GLSL}
      void main() {
        vec3 p = vec3(vUv * vec2(3.6, 2.8), uTime * 0.32);
        float n = fbm3(p);
        float edge = smoothstep(0.0, 0.32, vUv.y + n * 0.32) * smoothstep(1.0, 0.72, vUv.x - n * 0.18);
        float tatter = smoothstep(0.28, 0.75, n + (1.0 - vUv.y) * 0.45);
        float alpha = edge * tatter * 0.92;
        if (alpha < 0.02) discard;

        float emberEdge = smoothstep(0.18, 0.0, abs(vUv.y - 0.16 + n * 0.15)) * (0.45 + uEnrage * 0.75);
        vec3 shadowCol = vec3(0.015, 0.012, 0.02);
        vec3 emberCol = vec3(1.5, 0.32, 0.04) * mix(1.0, 0.15, uBlind);
        gl_FragColor = vec4(shadowCol + emberCol * emberEdge * (0.6 + n * 0.5), alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

export function createSoftGlobeShieldMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      uImpact: { value: 0 },
      uImpactPos: { value: new THREE.Vector3(0, 0, 1) },
      uParry: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;
      void main() {
        vLocalPos = position;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uOpacity;
      uniform float uImpact;
      uniform vec3 uImpactPos;
      uniform float uParry;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;
      ${NOISE_GLSL}
      void main() {
        if (uOpacity <= 0.005) discard;
        vec3 nW = normalize(vNormalW);
        vec3 vD = normalize(vViewDir);
        float ndotv = max(0.0, dot(nW, vD));

        // Pure silky spherical Fresnel rim glow — zero hexagons, zero hard tiles
        float rimSoft = pow(1.0 - ndotv, 2.6);
        float rimWide = pow(1.0 - ndotv, 1.35);

        // Very gentle drifting ethereal mist across the globe surface
        float mist = fbm3(normalize(vLocalPos) * 2.2 + vec3(uTime * 0.18, -uTime * 0.24, uTime * 0.12));
        float shimmer = 0.88 + 0.12 * mist;

        // Smooth traveling energy ripple radiating from incoming impact direction
        float distHit = distance(normalize(vLocalPos), normalize(uImpactPos));
        float rippleWave = sin(distHit * 11.0 - uTime * 11.0) * 0.5 + 0.5;
        float hitGlow = smoothstep(1.35, 0.0, distHit) * (0.35 + 0.65 * rippleWave) * uImpact;

        // Soft translucent blue-white tint (slight luminous white brighten on parry)
        vec3 coreBlueWhite = vec3(0.42, 0.72, 1.05);
        vec3 brightRim = vec3(0.76, 0.90, 1.25);
        vec3 col = mix(coreBlueWhite, brightRim, rimSoft * 0.75 + uParry * 0.35 + hitGlow * 0.4);
        col *= (0.55 + rimSoft * 1.15 + rimWide * 0.28 + hitGlow * 1.25) * shimmer;

        float alpha = clamp(
          (0.06 + rimWide * 0.16 + rimSoft * 0.52 + hitGlow * 0.36 + uParry * 0.14) * uOpacity,
          0.0,
          0.72
        );
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
  });
}

// Legacy alias kept for compatibility with procedural fallback module
export const createShieldHexMaterial = createSoftGlobeShieldMaterial;

export function createWhipFireMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 1.0 },
      uGlow: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uIntensity;
      uniform float uGlow;
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      ${NOISE_GLSL}
      void main() {
        float g = clamp(uGlow, 0.0, 1.0);
        float n = fbm3(vec3(vUv.x * 16.0 - uTime * (4.0 + g * 12.0), vUv.y * 4.5, uTime * 1.6));
        float rim = pow(1.0 - max(0.0, dot(normalize(vNormalW), normalize(vViewDir))), 2.2);

        // Dark charred lash with very faint cooling cracks while idle
        vec3 charred = vec3(0.05, 0.03, 0.025);
        float faintEmber = smoothstep(0.32, 0.72, n) * (0.14 + 0.12 * rim);
        vec3 idleCol = charred + vec3(0.35, 0.07, 0.01) * faintEmber;

        // Roaring incandescent fire surging down the whip ONLY on windup & active slash
        float core = clamp(0.42 + n * 0.68, 0.0, 1.0);
        vec3 flameCol = mix(vec3(1.15, 0.18, 0.02), vec3(2.45, 1.48, 0.42), core);
        float tipHot = smoothstep(0.62, 1.0, vUv.x);
        flameCol += vec3(1.25, 0.85, 0.30) * tipHot;
        flameCol *= max(0.2, uIntensity);

        vec3 col = mix(idleCol, flameCol, g);
        gl_FragColor = vec4(col, mix(0.92, 0.96, g));
      }
    `,
    transparent: true,
    depthWrite: true,
    blending: THREE.NormalBlending,
    side: THREE.DoubleSide,
  });
}

export function createFlameBladeMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uFlare: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      uniform float uTime;
      uniform float uFlare;
      void main() {
        vUv = uv;
        vec3 p = position;
        // Organic flickering flame tongues dancing along the blade length
        float h = uv.y;
        float sway = sin(uTime * 10.5 + h * 11.0) * 0.045 * h * uFlare;
        float pulse = cos(uTime * 14.0 + h * 7.0 + p.x * 4.0) * 0.03 * uFlare;
        p.x += sway;
        p.z += pulse;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uFlare;
      varying vec2 vUv;
      ${NOISE_GLSL}
      void main() {
        float y = vUv.y;
        float x = abs(vUv.x - 0.5) * 2.0;
        vec3 nPos = vec3(vUv.x * 4.2, y * 4.8 - uTime * 3.8, uTime * 0.85);
        float n = fbm3(nPos);

        // Hugs blade edges tightly and flares into ragged licking flames toward the tip
        float edgeMask = (1.0 - smoothstep(0.55, 1.02, x)) * smoothstep(0.0, 0.08, y);
        float flameShape = edgeMask + n * 0.45 * (0.45 + 0.55 * y);
        float alpha = smoothstep(0.24, 0.72, flameShape) * (1.0 - smoothstep(0.86, 1.0, y) * 0.35);
        if (alpha < 0.02) discard;

        float heat = clamp((flameShape - 0.22) * 1.15 * uFlare, 0.0, 1.0);
        vec3 deepRed = vec3(0.65, 0.06, 0.01);
        vec3 molten = vec3(1.55, 0.42, 0.04);
        vec3 whiteGold = vec3(2.45, 1.55, 0.48);

        vec3 col = mix(deepRed, molten, smoothstep(0.18, 0.58, heat));
        col = mix(col, whiteGold, smoothstep(0.62, 1.0, heat));
        gl_FragColor = vec4(col, alpha * 0.76);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
}

export function createStaffLightBeamMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 0.32 },
      uColor: { value: new THREE.Color(0xd2e8ff) },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uIntensity;
      uniform vec3 uColor;
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      void main() {
        if (uIntensity <= 0.005) discard;
        // Cone goes from tip (y=1, tight bright origin) to wide soft spread at target (y=0)
        float ndotv = abs(dot(normalize(vNormalW), normalize(vViewDir)));
        float edgeFade = pow(ndotv, 1.85);
        float lenFade = smoothstep(0.0, 0.65, vUv.y) * smoothstep(1.0, 0.90, vUv.y);
        float originBoost = smoothstep(0.72, 0.99, vUv.y) * 0.85;
        float shimmer = 0.90 + 0.10 * sin(vUv.y * 14.0 - uTime * 3.2);

        float alpha = clamp((lenFade * 0.85 + originBoost) * edgeFade * uIntensity * shimmer * 0.42, 0.0, 0.65);
        vec3 col = mix(uColor, vec3(1.15, 1.25, 1.45), originBoost) * (1.25 + uIntensity * 0.65);
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
}

export function createVolumetricGodRayMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(0x5f88b8) },
      uOpacity: { value: 0.14 },
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uTime;
      varying vec2 vUv;
      void main() {
        float side = sin(vUv.x * 3.14159265);
        float vertical = smoothstep(0.0, 0.35, vUv.y) * smoothstep(1.0, 0.55, vUv.y);
        float shimmer = 0.86 + 0.14 * sin(vUv.x * 9.0 + uTime * 0.45);
        float a = pow(side, 1.8) * vertical * uOpacity * shimmer;
        gl_FragColor = vec4(uColor * 1.4, a);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
}

export function createCurlEmberSystem(count: number): {
  points: THREE.Points;
  material: THREE.ShaderMaterial;
} {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(count * 3);
  const seeds = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    pos[i * 3] = (Math.random() - 0.5) * 90;
    pos[i * 3 + 1] = -32 + Math.random() * 68;
    pos[i * 3 + 2] = (Math.random() - 0.5) * 110;
    seeds[i * 3] = Math.random();
    seeds[i * 3 + 1] = 0.45 + Math.random() * 1.65;
    seeds[i * 3 + 2] = Math.random() * Math.PI * 2;
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 3));

  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      uEnergy: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aSeed;
      uniform float uTime;
      uniform float uPixelRatio;
      uniform float uEnergy;
      varying float vLife;
      varying float vHeat;
      void main() {
        vec3 p = position;
        float speed = aSeed.y * (2.6 + uEnergy * 1.6);
        float yRange = 68.0;
        float y = mod(p.y + 32.0 + uTime * speed, yRange) - 32.0;
        // Turbulent curl-inspired updraft spiral
        float t = uTime * 0.75 + aSeed.z;
        p.x += sin(y * 0.14 + t) * 2.8 + cos(t * 0.6 + aSeed.x * 8.0) * 1.5;
        p.z += cos(y * 0.12 + t * 1.1) * 2.6 + sin(t * 0.5 + aSeed.x * 6.0) * 1.4;
        p.y = y;
        vLife = clamp((y + 32.0) / yRange, 0.0, 1.0);
        vHeat = aSeed.x;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = (2.8 + aSeed.x * 4.4) * uPixelRatio * (52.0 / max(8.0, -mv.z));
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vLife;
      varying float vHeat;
      uniform float uEnergy;
      void main() {
        vec2 c = gl_PointCoord - 0.5;
        float d = length(c) * 2.0;
        if (d > 1.0) discard;
        float glow = pow(1.0 - d, 2.2);
        vec3 ember = mix(vec3(1.1, 0.22, 0.02), vec3(2.4, 1.45, 0.35), vHeat);
        float alpha = glow * sin(vLife * 3.14159265) * 0.9 * clamp(uEnergy, 0.4, 1.6);
        gl_FragColor = vec4(ember, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const points = new THREE.Points(geo, material);
  points.frustumCulled = false;
  return { points, material };
}

export function applyCloakWindShader(mat: THREE.MeshStandardMaterial): { uTime: { value: number }; uWind: { value: number } } {
  const uniforms = {
    uTime: { value: 0 },
    uWind: { value: 1.0 },
  };
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.uniforms.uWind = uniforms.uWind;
    shader.vertexShader = `uniform float uTime;\nuniform float uWind;\n` + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      /* glsl */ `
      #include <begin_vertex>
      float cloakFactor = clamp(1.0 - (position.y + 0.65) / 1.4, 0.0, 1.0);
      float ripple = sin(uTime * 3.8 + position.y * 5.2 + position.x * 4.0) * 0.11;
      float gust = sin(uTime * 2.1 + position.x * 2.4) * 0.07;
      transformed.z += (0.14 + ripple + gust) * cloakFactor * cloakFactor * uWind;
      transformed.x += sin(uTime * 2.9 + position.y * 4.0) * 0.05 * cloakFactor * uWind;
      `,
    );
  };
  return uniforms;
}

export const CinematicShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uResolution: { value: new THREE.Vector2(1280, 720) },
    uHazeCenter: { value: new THREE.Vector2(0.5, 0.56) },
    uHazeStrength: { value: 0.0025 },
    uExposureBoost: { value: 1.0 },
    uVignette: { value: 0.42 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform vec2 uResolution;
    uniform vec2 uHazeCenter;
    uniform float uHazeStrength;
    uniform float uExposureBoost;
    uniform float uVignette;
    varying vec2 vUv;

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    void main() {
      // Heat-haze UV distortion near Balrog and fire breath
      vec2 toHaze = vUv - uHazeCenter;
      float distH = length(toHaze * vec2(1.15, 0.95));
      float hazeMask = smoothstep(0.46, 0.04, distH);
      vec2 hazeOff = vec2(
        sin(vUv.y * 55.0 - uTime * 9.0) * 0.6,
        cos(vUv.x * 40.0 + uTime * 7.2) * 0.4
      ) * uHazeStrength * hazeMask;

      vec2 uv = clamp(vUv + hazeOff, 0.001, 0.999);
      vec3 col = texture2D(tDiffuse, uv).rgb;

      // Subtle horizontal anamorphic lens flare streak on high-energy highlights
      vec3 streak = vec3(0.0);
      for (int i = -4; i <= 4; i++) {
        if (i == 0) continue;
        vec2 suv = clamp(uv + vec2(float(i) * 0.011, 0.0), 0.001, 0.999);
        vec3 s = texture2D(tDiffuse, suv).rgb;
        float lum = dot(s, vec3(0.2126, 0.7152, 0.0722));
        float bright = max(0.0, lum - 0.92);
        float w = 1.0 - abs(float(i)) / 5.0;
        streak += s * bright * w * 0.042;
      }
      col += streak * vec3(1.12, 0.95, 0.85);

      col *= uExposureBoost;

      // Optical vignette
      float r = length((vUv - 0.5) * vec2(1.15, 1.0));
      col *= 1.0 - smoothstep(0.42, 0.98, r) * uVignette;

      // Micro film-grain
      float grain = (hash12(vUv * uResolution + fract(uTime) * 120.0) - 0.5) * 0.022;
      col += grain;

      gl_FragColor = vec4(max(col, 0.0), 1.0);
    }
  `,
};

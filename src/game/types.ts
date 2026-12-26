export type GamePhase = 'title' | 'playing' | 'finale' | 'victory' | 'defeat';
export type CameraMode = 'third' | 'first';
export type BalrogStatus = 'calm' | 'blinded' | 'staggered' | 'enraged';
export type BalrogAttackType =
  | 'none'
  | 'whipHorizontal'
  | 'whipVertical'
  | 'flameBreath'
  | 'emberBarrage'
  | 'swordCleave'
  | 'wingedLeap'
  | 'ignite'
  | 'roar';

export interface CooldownMap {
  slash: number;
  dodge: number;
  light: number;
  speech: number;
  pillar: number;
}

export interface HudSnapshot {
  phase: GamePhase;
  cameraMode: CameraMode;
  muted: boolean;
  volume: number;
  musicVolume: number;
  sfxVolume: number;
  playerHp: number;
  playerMaxHp: number;
  willpower: number;
  maxWillpower: number;
  balrogHp: number;
  balrogMaxHp: number;
  balrogPhase: 1 | 2 | 3 | 4;
  balrogStatus: BalrogStatus;
  balrogStatusTimer: number;
  balrogAttack: BalrogAttackType;
  shieldActive: boolean;
  cooldowns: CooldownMap;
  maxCooldowns: CooldownMap;
  cursorX: number;
  cursorY: number;
  duelTime: number;
  parries: number;
  damageFlash: number;
  parryFlash: number;
  speechFlash: number;
  lightFlash: number;
  calloutText: string;
  defeatReason: 'fallen' | 'abyss' | '';
  webglError: string;
  modelsReady: boolean;
}

export const WORLD_CONFIG = {
  bridgeWidth: 15,
  bridgeLength: 60,
  bridgeHalfW: 7.5,
  bridgeHalfL: 30,
  parapetWidth: 0.72,
  abyssY: -35,
  wardZ: 0,
  balrogMinDistFromWard: 5.4,
  playerHeight: 2.0,
  balrogHeight: 8.2,
} as const;

export const COMBAT_CONFIG = {
  playerMaxHp: 1000,
  maxWillpower: 100,
  willpowerRegen: 15,
  shieldDrainPerSec: 16,
  parryWindowSec: 0.44,
  balrogMaxHp: 1000,
  costs: {
    slash: 0,
    lightning: 8,
    dodge: 10,
    light: 22,
    speech: 26,
    pillar: 42,
  },
  cooldowns: {
    slash: 0.42,
    dodge: 0.95,
    light: 6.5,
    speech: 7.5,
    pillar: 13.0,
  } satisfies CooldownMap,
} as const;

export const INITIAL_HUD: HudSnapshot = {
  phase: 'title',
  cameraMode: 'third',
  muted: false,
  volume: 0.75,
  musicVolume: 0.75,
  sfxVolume: 0.7,
  playerHp: COMBAT_CONFIG.playerMaxHp,
  playerMaxHp: COMBAT_CONFIG.playerMaxHp,
  willpower: COMBAT_CONFIG.maxWillpower,
  maxWillpower: COMBAT_CONFIG.maxWillpower,
  balrogHp: COMBAT_CONFIG.balrogMaxHp,
  balrogMaxHp: COMBAT_CONFIG.balrogMaxHp,
  balrogPhase: 1,
  balrogStatus: 'calm',
  balrogStatusTimer: 0,
  balrogAttack: 'none',
  shieldActive: false,
  cooldowns: { slash: 0, dodge: 0, light: 0, speech: 0, pillar: 0 },
  maxCooldowns: { ...COMBAT_CONFIG.cooldowns },
  cursorX: 0.5,
  cursorY: 0.45,
  duelTime: 0,
  parries: 0,
  damageFlash: 0,
  parryFlash: 0,
  speechFlash: 0,
  lightFlash: 0,
  calloutText: '',
  defeatReason: '',
  webglError: '',
  modelsReady: false,
};

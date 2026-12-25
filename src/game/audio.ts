export class CinemaAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private fireGain: GainNode | null = null;
  private firePan: StereoPannerNode | null = null;
  private windGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private started = false;
  private soundtrack: HTMLAudioElement | null = null;
  private readonly soundtrackUrl = `${import.meta.env.BASE_URL}assets/aistudio/aotr_balrogfight_f329b2a8.mp3`;
  private readonly voiceUrls = {
    gandalfShadow: `${import.meta.env.BASE_URL}assets/aistudio/guganda_attackbalrog01_bd79e21c.wav`,
    gandalfFire: `${import.meta.env.BASE_URL}assets/aistudio/guganda_attackbalrog02_8215978b.wav`,
    balrogDurin: `${import.meta.env.BASE_URL}assets/aistudio/mSpBalrog_DurinsBaneRoar_93e962ad.wav`,
    balrogRoar: `${import.meta.env.BASE_URL}assets/aistudio/mSpBalrog_NewRoar_cd8d4864.wav`,
  } as const;
  private clipBuffers = new Map<keyof typeof this.voiceUrls, AudioBuffer>();
  private loadingClips = false;
  private activeGandalfSrc: AudioBufferSourceNode | null = null;
  private activeBalrogSrc: AudioBufferSourceNode | null = null;
  private lastBalrogRoarAt = -10;
  private lastGandalfLineAt = -10;
  public muted = false;
  public volume = 0.75;
  public musicVolume = 0.75;
  public sfxVolume = 0.7;

  constructor() {
    this.loadPreferences();
  }

  private loadPreferences(): void {
    try {
      const saved = localStorage.getItem('khazad-dum-audio');
      if (!saved) return;
      const parsed = JSON.parse(saved) as Partial<{
        muted: boolean;
        volume: number;
        musicVolume: number;
        sfxVolume: number;
      }>;
      if (typeof parsed.muted === 'boolean') this.muted = parsed.muted;
      if (typeof parsed.volume === 'number') this.volume = Math.max(0, Math.min(1, parsed.volume));
      if (typeof parsed.musicVolume === 'number') this.musicVolume = Math.max(0, Math.min(1, parsed.musicVolume));
      if (typeof parsed.sfxVolume === 'number') this.sfxVolume = Math.max(0, Math.min(1, parsed.sfxVolume));
    } catch {
      // Ignore storage access errors
    }
  }

  private savePreferences(): void {
    try {
      localStorage.setItem(
        'khazad-dum-audio',
        JSON.stringify({
          muted: this.muted,
          volume: this.volume,
          musicVolume: this.musicVolume,
          sfxVolume: this.sfxVolume,
        }),
      );
    } catch {
      // Ignore storage access errors
    }
  }

  private get effectiveSfxGain(): number {
    return this.muted ? 0 : this.volume * this.sfxVolume * 0.85;
  }

  private get effectiveMusicGain(): number {
    return this.muted ? 0 : Math.max(0, Math.min(1, this.volume * this.musicVolume));
  }

  private ensureSoundtrack(): HTMLAudioElement | null {
    if (this.soundtrack) return this.soundtrack;
    try {
      const audio = new Audio(this.soundtrackUrl);
      audio.loop = true;
      audio.preload = 'auto';
      audio.volume = this.effectiveMusicGain;
      this.soundtrack = audio;
      return audio;
    } catch {
      return null;
    }
  }

  private applyVolumes(): void {
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.effectiveSfxGain, this.ctx.currentTime, 0.04);
    }
    if (this.soundtrack) {
      this.soundtrack.volume = this.effectiveMusicGain;
    }
  }

  public unlock(): void {
    this.ensureSoundtrack();
    if (this.started) {
      if (this.ctx?.state === 'suspended') {
        void this.ctx.resume();
      }
      this.preloadVoiceClips();
      return;
    }
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    this.ctx = ctx;
    const master = ctx.createGain();
    master.gain.value = this.effectiveSfxGain;
    master.connect(ctx.destination);
    this.masterGain = master;

    // Reusable 2.5s white noise buffer
    const sampleRate = ctx.sampleRate;
    const length = Math.floor(sampleRate * 2.5);
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    this.noiseBuffer = buffer;

    // Subterranean wind & rumble loop
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = buffer;
    windSrc.loop = true;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'lowpass';
    windFilter.frequency.value = 115;
    windFilter.Q.value = 1.1;
    const windGain = ctx.createGain();
    windGain.gain.value = 0.16;
    windSrc.connect(windFilter).connect(windGain).connect(master);
    windSrc.start();
    this.windGain = windGain;

    // Deep cavern sub-drone
    const drone = ctx.createOscillator();
    drone.type = 'sine';
    drone.frequency.value = 41;
    const droneGain = ctx.createGain();
    droneGain.gain.value = 0.09;
    drone.connect(droneGain).connect(master);
    drone.start();

    // Stereo-panned crackling fire bed
    const fireSrc = ctx.createBufferSource();
    fireSrc.buffer = buffer;
    fireSrc.loop = true;
    const fireFilter = ctx.createBiquadFilter();
    fireFilter.type = 'bandpass';
    fireFilter.frequency.value = 380;
    fireFilter.Q.value = 0.7;
    const fireGain = ctx.createGain();
    fireGain.gain.value = 0.09;
    const firePan = ctx.createStereoPanner();
    firePan.pan.value = 0;
    fireSrc.connect(fireFilter).connect(fireGain).connect(firePan).connect(master);
    fireSrc.start();
    this.fireGain = fireGain;
    this.firePan = firePan;

    this.started = true;
    this.preloadVoiceClips();
  }

  private preloadVoiceClips(): void {
    if (this.loadingClips || !this.ctx) return;
    this.loadingClips = true;
    const ctx = this.ctx;
    (Object.keys(this.voiceUrls) as Array<keyof typeof this.voiceUrls>).forEach((key) => {
      if (this.clipBuffers.has(key)) return;
      fetch(this.voiceUrls[key])
        .then((res) => (res.ok ? res.arrayBuffer() : Promise.reject(new Error(`HTTP ${res.status}`))))
        .then((buf) => ctx.decodeAudioData(buf))
        .then((decoded) => {
          this.clipBuffers.set(key, decoded);
        })
        .catch(() => {
          // Non-fatal; synthetic audio remains as fallback while loading
        });
    });
  }

  public playGandalfVoice(which: 'fire' | 'shadow', force = false): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    if (!force && now - this.lastGandalfLineAt < 1.8) return;
    const key = which === 'fire' ? 'gandalfFire' : 'gandalfShadow';
    const buffer = this.clipBuffers.get(key);
    if (!buffer) return;
    try {
      if (this.activeGandalfSrc) {
        this.activeGandalfSrc.stop();
      }
    } catch {
      // Already ended
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    const gain = this.ctx.createGain();
    gain.gain.value = 1.15;
    src.connect(gain).connect(this.masterGain);
    src.onended = () => {
      if (this.activeGandalfSrc === src) this.activeGandalfSrc = null;
    };
    this.activeGandalfSrc = src;
    this.lastGandalfLineAt = now;
    src.start(now);
  }

  public playBalrogVoice(which: 'durin' | 'roar' | 'auto' = 'auto', force = false): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    if (!force && now - this.lastBalrogRoarAt < 2.2) return;
    const key =
      which === 'durin'
        ? 'balrogDurin'
        : which === 'roar'
          ? 'balrogRoar'
          : Math.random() < 0.5
            ? 'balrogDurin'
            : 'balrogRoar';
    const buffer = this.clipBuffers.get(key) || this.clipBuffers.get(key === 'balrogDurin' ? 'balrogRoar' : 'balrogDurin');
    if (!buffer) {
      this.playRoar(key === 'balrogDurin' ? 68 : 80);
      return;
    }
    try {
      if (this.activeBalrogSrc) {
        this.activeBalrogSrc.stop();
      }
    } catch {
      // Already ended
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    const gain = this.ctx.createGain();
    gain.gain.value = 0.95;
    src.connect(gain).connect(this.masterGain);
    src.onended = () => {
      if (this.activeBalrogSrc === src) this.activeBalrogSrc = null;
    };
    this.activeBalrogSrc = src;
    this.lastBalrogRoarAt = now;
    src.start(now);
  }

  public playSoundtrack(restart = false): void {
    const track = this.ensureSoundtrack();
    if (!track) return;
    track.volume = this.effectiveMusicGain;
    if (restart) {
      try {
        track.currentTime = 0;
      } catch {
        // Ignore seek error before metadata loads
      }
    }
    if (track.paused) {
      const promise = track.play();
      if (promise && typeof promise.catch === 'function') {
        promise.catch(() => {
          // Autoplay may be blocked until next gesture
        });
      }
    }
  }

  public setMuted(m: boolean): void {
    this.muted = m;
    this.applyVolumes();
    this.savePreferences();
  }

  public setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.volume > 0 && this.muted) this.muted = false;
    this.applyVolumes();
    this.savePreferences();
  }

  public setMusicVolume(v: number): void {
    this.musicVolume = Math.max(0, Math.min(1, v));
    this.applyVolumes();
    this.savePreferences();
  }

  public setSfxVolume(v: number): void {
    this.sfxVolume = Math.max(0, Math.min(1, v));
    this.applyVolumes();
    this.savePreferences();
  }

  public updateAmbience(fireIntensity: number, panX: number, tension: number): void {
    if (!this.ctx || !this.fireGain || !this.firePan || !this.windGain) return;
    const now = this.ctx.currentTime;
    this.fireGain.gain.setTargetAtTime(Math.min(0.45, 0.1 + fireIntensity * 0.22), now, 0.12);
    this.firePan.pan.setTargetAtTime(Math.max(-0.8, Math.min(0.8, panX)), now, 0.1);
    this.windGain.gain.setTargetAtTime(0.2 + tension * 0.14, now, 0.2);
  }

  public playWhipCrack(panX = 0): void {
    if (!this.ctx || !this.noiseBuffer || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'highpass';
    bp.frequency.setValueAtTime(1400, now);
    bp.frequency.exponentialRampToValueAtTime(240, now + 0.18);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.01, now);
    gain.gain.linearRampToValueAtTime(0.75, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
    const pan = this.ctx.createStereoPanner();
    pan.pan.value = Math.max(-0.8, Math.min(0.8, panX));
    src.connect(bp).connect(gain).connect(pan).connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.28);
  }

  public playSwordSlash(lightning = true): void {
    if (!this.ctx || !this.noiseBuffer || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    // Metallic ring
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(620, now);
    osc.frequency.exponentialRampToValueAtTime(190, now + 0.19);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.22, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.24);

    if (lightning) {
      const z = this.ctx.createBufferSource();
      z.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2400, now);
      bp.frequency.exponentialRampToValueAtTime(520, now + 0.25);
      bp.Q.value = 1.6;
      const zg = this.ctx.createGain();
      zg.gain.setValueAtTime(0.32, now);
      zg.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
      z.connect(bp).connect(zg).connect(this.masterGain);
      z.start(now);
      z.stop(now + 0.3);
    }
  }

  public playParry(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    [523.25, 1046.5, 1567.98].forEach((freq, i) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      osc.type = i === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, now);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.24 / (i + 1), now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.72);
      osc.connect(g).connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.75);
    });
  }

  public playStaffSlam(withChoir = true): void {
    if (!this.ctx || !this.noiseBuffer || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    // Sub-bass slam
    const sub = this.ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(110, now);
    sub.frequency.exponentialRampToValueAtTime(32, now + 0.85);
    const sg = this.ctx.createGain();
    sg.gain.setValueAtTime(0.85, now);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 0.95);
    sub.connect(sg).connect(this.masterGain);
    sub.start(now);
    sub.stop(now + 1.0);

    // Stone thunder burst
    const n = this.ctx.createBufferSource();
    n.buffer = this.noiseBuffer;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(700, now);
    lp.frequency.exponentialRampToValueAtTime(110, now + 0.9);
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.55, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 1.0);
    n.connect(lp).connect(ng).connect(this.masterGain);
    n.start(now);
    n.stop(now + 1.05);

    if (withChoir) {
      [220, 330, 440, 554.37, 659.25].forEach((freq, i) => {
        if (!this.ctx || !this.masterGain) return;
        const osc = this.ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + 0.04);
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.001, now);
        g.gain.linearRampToValueAtTime(0.09 / (i * 0.35 + 1), now + 0.14);
        g.gain.exponentialRampToValueAtTime(0.001, now + 1.5);
        osc.connect(g).connect(this.masterGain);
        osc.start(now);
        osc.stop(now + 1.55);
      });
    }
  }

  public playLightOfAnor(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    [293.66, 440, 587.33, 880, 1174.66].forEach((freq, i) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      osc.type = i % 2 === 0 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(freq * 1.015, now + 1.4);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.11 / (i * 0.3 + 1), now + 0.08);
      g.gain.exponentialRampToValueAtTime(0.001, now + 1.65);
      osc.connect(g).connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 1.7);
    });
  }

  public playRoar(pitch = 78): void {
    if (!this.ctx || !this.noiseBuffer || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(pitch * 1.3, now);
    osc.frequency.exponentialRampToValueAtTime(pitch * 0.55, now + 0.95);
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(340, now);
    lp.frequency.exponentialRampToValueAtTime(120, now + 0.95);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.01, now);
    g.gain.linearRampToValueAtTime(0.32, now + 0.12);
    g.gain.exponentialRampToValueAtTime(0.001, now + 1.1);
    osc.connect(lp).connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 1.15);

    const n = this.ctx.createBufferSource();
    n.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(280, now);
    bp.Q.value = 1.2;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.28, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 1.0);
    n.connect(bp).connect(ng).connect(this.masterGain);
    n.start(now);
    n.stop(now + 1.05);
  }

  public playFlameBreath(): void {
    if (!this.ctx || !this.noiseBuffer || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(210, now);
    bp.frequency.linearRampToValueAtTime(480, now + 0.35);
    bp.frequency.exponentialRampToValueAtTime(180, now + 1.8);
    bp.Q.value = 0.85;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.01, now);
    g.gain.linearRampToValueAtTime(0.45, now + 0.25);
    g.gain.exponentialRampToValueAtTime(0.001, now + 1.9);
    src.connect(bp).connect(g).connect(this.masterGain);
    src.start(now);
    src.stop(now + 1.95);
  }

  public playDodge(): void {
    if (!this.ctx || !this.noiseBuffer || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(600, now);
    bp.frequency.exponentialRampToValueAtTime(1800, now + 0.14);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.18, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    src.connect(bp).connect(g).connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.22);
  }

  public playHit(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.22);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.42, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
    osc.connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.28);
  }

  public dispose(): void {
    if (this.soundtrack) {
      this.soundtrack.pause();
      this.soundtrack.src = '';
      this.soundtrack = null;
    }
    try {
      this.activeGandalfSrc?.stop();
    } catch {
      // Ignore
    }
    try {
      this.activeBalrogSrc?.stop();
    } catch {
      // Ignore
    }
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
    this.started = false;
  }
}

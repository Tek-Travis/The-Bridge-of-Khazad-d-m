import { useEffect, useRef, useState } from 'react';
import {
  Download,
  Eye,
  EyeOff,
  Flame,
  Settings,
  Shield,
  Sparkles,
  Volume2,
  VolumeX,
  Wind,
  X,
  Zap,
} from 'lucide-react';
import { KhazadDumEngine } from './game/engine';
import { downloadStandaloneHtml } from './game/exportHtml';
import { HudSnapshot, INITIAL_HUD } from './game/types';

function formatTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

interface SpellTileProps {
  label: string;
  keyHint: string;
  remaining: number;
  max: number;
  active?: boolean;
  icon: React.ReactNode;
  onPress: () => void;
}

function SpellTile({ label, keyHint, remaining, max, active, icon, onPress }: SpellTileProps) {
  const ready = remaining <= 0.05;
  const pct = max > 0 ? Math.min(1, remaining / max) : 0;
  const radius = 22;
  const circumference = 2 * Math.PI * radius;

  return (
    <button
      type="button"
      onClick={onPress}
      title={`${label} (${keyHint})`}
      aria-label={`${label} (${keyHint})`}
      className={`group relative flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-md border transition-transform active:scale-95 ${
        active
          ? 'border-amber-200/80 bg-[#1a1f2e]/95 text-amber-100'
          : ready
            ? 'border-slate-200/20 bg-[#0b0f17]/82 text-slate-100 hover:border-slate-200/45'
            : 'border-slate-500/20 bg-[#07090e]/78 text-slate-400'
      }`}
    >
      <svg className="pointer-events-none absolute inset-0 h-full w-full -rotate-90" viewBox="0 0 56 56">
        <circle
          cx="28"
          cy="28"
          r={radius}
          fill="none"
          stroke="rgba(226,232,240,0.08)"
          strokeWidth="2.5"
        />
        {pct > 0 && (
          <circle
            cx="28"
            cy="28"
            r={radius}
            fill="none"
            stroke="rgba(246,223,160,0.8)"
            strokeWidth="2.5"
            strokeDasharray={circumference}
            strokeDashoffset={circumference * (1 - pct)}
          />
        )}
      </svg>
      <span className="relative z-10">{icon}</span>
      <span className="relative z-10 mt-0.5 text-[10px] font-medium tracking-wide text-slate-300 tabular-nums">
        {ready ? keyHint : remaining.toFixed(1)}
      </span>
    </button>
  );
}

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<KhazadDumEngine | null>(null);
  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [hudHidden, setHudHidden] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!mountRef.current) return;
    const engine = new KhazadDumEngine(mountRef.current, (snapshot) => {
      setHud(snapshot);
    });
    engineRef.current = engine;

    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'KeyH') setHudHidden((prev) => !prev);
      if (e.code === 'Escape') setSettingsOpen(false);
    };
    const onPointerDown = (e: PointerEvent) => {
      if (settingsRef.current && !settingsRef.current.contains(e.target as Node)) {
        setSettingsOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onPointerDown);
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const balrogPct = Math.max(0, Math.min(100, (hud.balrogHp / hud.balrogMaxHp) * 100));
  const hpPct = Math.max(0, Math.min(100, (hud.playerHp / hud.playerMaxHp) * 100));
  const wpPct = Math.max(0, Math.min(100, (hud.willpower / hud.maxWillpower) * 100));

  const statusText =
    hud.balrogStatus === 'blinded'
      ? 'Blinded'
      : hud.balrogStatus === 'staggered'
        ? 'Staggered'
        : hud.balrogAttack === 'wingedLeap'
          ? 'Winged Leap'
          : hud.balrogAttack === 'ignite'
            ? 'Shadow & Flame'
            : hud.balrogAttack === 'roar'
              ? 'Dread Roar'
              : hud.balrogAttack === 'flameBreath'
                ? 'Flame Breath'
                : hud.balrogAttack === 'swordCleave'
                  ? 'Blazing Cleave'
                  : hud.balrogAttack === 'whipHorizontal' || hud.balrogAttack === 'whipVertical'
                    ? 'Whip Lash'
                    : hud.balrogAttack === 'emberBarrage'
                      ? 'Slag Barrage'
                      : hud.balrogStatus === 'enraged'
                        ? 'Enraged'
                        : '';

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-[#05070c] text-slate-100">
      {/* Isolated WebGL2 Mount Host */}
      <div ref={mountRef} className="absolute inset-0 h-full w-full" />

      {/* Diegetic Screen-Edge Vignette & Spell Flashes (Compositor Opacity Only) */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          opacity: hud.damageFlash * 0.65,
          background: 'radial-gradient(circle, transparent 42%, rgba(185, 28, 28, 0.85) 100%)',
        }}
      />
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          opacity: hud.lightFlash * 0.55,
          background: 'radial-gradient(circle, rgba(255, 250, 230, 0.92) 0%, rgba(255, 240, 200, 0.15) 65%, transparent 100%)',
        }}
      />
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          opacity: hud.parryFlash * 0.45,
          background: 'radial-gradient(circle, transparent 48%, rgba(246, 223, 160, 0.8) 100%)',
        }}
      />
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          opacity: hud.speechFlash * 0.35,
          background: 'radial-gradient(circle, transparent 52%, rgba(125, 211, 252, 0.72) 100%)',
        }}
      />

      {/* Free-Cursor Aim Reticle during Active Play */}
      {hud.phase === 'playing' && !hudHidden && (
        <div
          className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-1/2"
          style={{ left: `${hud.cursorX * 100}%`, top: `${hud.cursorY * 100}%` }}
        >
          <div className="h-5 w-5 rounded-full border border-slate-100/55" />
          <div className="absolute left-1/2 top-1/2 h-1 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-sky-200/90" />
        </div>
      )}

      {/* Top-Right Compact Utility Controls & Settings Menu */}
      <div ref={settingsRef} data-ui-panel="true" className="pointer-events-auto absolute right-5 top-5 z-30 flex flex-col items-end">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => engineRef.current?.toggleCamera()}
            className="flex h-9 items-center gap-1.5 whitespace-nowrap rounded-md border border-slate-200/18 bg-[#07090e]/78 px-3 text-xs font-medium text-slate-200 transition-colors hover:border-slate-200/40"
            title="Toggle camera perspective (V)"
          >
            <Eye className="h-3.5 w-3.5" />
            <span>{hud.cameraMode === 'third' ? '3rd Person' : '1st Person'}</span>
          </button>
          <button
            type="button"
            onClick={() => engineRef.current?.toggleMute()}
            className="flex h-9 w-9 items-center justify-center rounded-md border border-slate-200/18 bg-[#07090e]/78 text-slate-200 transition-colors hover:border-slate-200/40"
            aria-label={hud.muted ? 'Unmute audio' : 'Mute audio'}
            title={hud.muted ? 'Unmute audio' : 'Mute audio'}
          >
            {hud.muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={() => setSettingsOpen((prev) => !prev)}
            className={`flex h-9 w-9 items-center justify-center rounded-md border transition-colors ${
              settingsOpen
                ? 'border-amber-200/60 bg-[#141824] text-amber-100'
                : 'border-slate-200/18 bg-[#07090e]/78 text-slate-200 hover:border-slate-200/40'
            }`}
            aria-label="Settings"
            title="Settings"
            aria-expanded={settingsOpen}
          >
            <Settings className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setHudHidden((prev) => !prev)}
            className="flex h-9 w-9 items-center justify-center rounded-md border border-slate-200/18 bg-[#07090e]/78 text-slate-200 transition-colors hover:border-slate-200/40"
            aria-label={hudHidden ? 'Show HUD' : 'Hide HUD'}
            title={hudHidden ? 'Show HUD (H)' : 'Hide HUD (H)'}
          >
            {hudHidden ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={downloadStandaloneHtml}
            className="flex h-9 items-center gap-1.5 whitespace-nowrap rounded-md border border-slate-200/18 bg-[#07090e]/78 px-3 text-xs font-medium text-slate-200 transition-colors hover:border-slate-200/40"
            title="Download standalone single-file HTML edition"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Download HTML</span>
          </button>
        </div>

        {settingsOpen && (
          <div className="mt-2.5 w-72 rounded-md border border-slate-200/18 bg-[#080b12]/95 p-4 shadow-2xl">
            <div className="mb-3.5 flex items-center justify-between border-b border-slate-200/12 pb-2.5">
              <span className="font-display text-sm tracking-[0.08em] text-amber-100">Settings</span>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="rounded p-1 text-slate-400 transition-colors hover:text-slate-100"
                aria-label="Close settings"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <label htmlFor="master-volume" className="font-medium text-slate-200">
                    Master Volume
                  </label>
                  <span className="text-slate-400 tabular-nums">
                    {hud.muted ? 'Muted' : `${Math.round(hud.volume * 100)}%`}
                  </span>
                </div>
                <input
                  id="master-volume"
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={hud.muted ? 0 : Math.round(hud.volume * 100)}
                  onChange={(e) => engineRef.current?.setVolume(Number(e.target.value) / 100)}
                  className="khazad-slider"
                />
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <label htmlFor="music-volume" className="font-medium text-slate-200">
                    Soundtrack
                  </label>
                  <span className="text-slate-400 tabular-nums">
                    {Math.round(hud.musicVolume * 100)}%
                  </span>
                </div>
                <input
                  id="music-volume"
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={Math.round(hud.musicVolume * 100)}
                  onChange={(e) => engineRef.current?.setMusicVolume(Number(e.target.value) / 100)}
                  className="khazad-slider"
                />
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <label htmlFor="sfx-volume" className="font-medium text-slate-200">
                    Sound Effects
                  </label>
                  <span className="text-slate-400 tabular-nums">
                    {Math.round(hud.sfxVolume * 100)}%
                  </span>
                </div>
                <input
                  id="sfx-volume"
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={Math.round(hud.sfxVolume * 100)}
                  onChange={(e) => engineRef.current?.setSfxVolume(Number(e.target.value) / 100)}
                  className="khazad-slider"
                />
              </div>

              <div className="flex items-center justify-between border-t border-slate-200/12 pt-3">
                <span className="text-xs font-medium text-slate-200">Mute All Audio</span>
                <button
                  type="button"
                  onClick={() => engineRef.current?.toggleMute()}
                  className={`rounded border px-3 py-1 text-xs font-medium transition-colors ${
                    hud.muted
                      ? 'border-amber-200/60 bg-amber-200/15 text-amber-100'
                      : 'border-slate-200/20 bg-[#0d111a] text-slate-300 hover:border-slate-200/40'
                  }`}
                >
                  {hud.muted ? 'Muted' : 'On'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Active Gameplay Minimalist Diegetic HUD */}
      {(hud.phase === 'playing' || hud.phase === 'finale') && !hudHidden && (
        <>
          {/* Top Center: Balrog Shadow & Flame Integrity */}
          <div className="pointer-events-none absolute left-1/2 top-5 z-20 w-[min(540px,82vw)] -translate-x-1/2">
            <div className="mb-1.5 flex items-baseline justify-between text-xs">
              <span className="font-display text-sm tracking-[0.14em] text-amber-100">
                Balrog of Morgoth
              </span>
              <div className="flex items-center gap-2 text-slate-300 tabular-nums">
                {statusText && (
                  <>
                    <span className={hud.balrogStatus === 'enraged' ? 'text-amber-300' : 'text-sky-200'}>
                      {statusText}
                    </span>
                    <span aria-hidden="true" className="text-slate-500">·</span>
                  </>
                )}
                <span>Phase {hud.balrogPhase}</span>
                <span aria-hidden="true" className="text-slate-500">·</span>
                <span>{Math.round(balrogPct)}%</span>
              </div>
            </div>
            <div className="relative h-2.5 w-full overflow-hidden rounded-sm border border-amber-200/25 bg-[#07090e]/85">
              <div
                className="h-full bg-gradient-to-r from-red-800 via-orange-500 to-amber-200 transition-all duration-100"
                style={{ width: `${balrogPct}%` }}
              />
              {/* Phase notches at 25%, 50%, 75% */}
              <div className="pointer-events-none absolute inset-y-0 left-1/4 w-px bg-black/60" />
              <div className="pointer-events-none absolute inset-y-0 left-1/2 w-px bg-black/60" />
              <div className="pointer-events-none absolute inset-y-0 left-3/4 w-px bg-black/60" />
            </div>
          </div>

          {/* Center Callout Banner */}
          {hud.calloutText && (
            <div className="pointer-events-none absolute left-1/2 top-[22%] z-20 -translate-x-1/2 text-center">
              <p className="font-display text-2xl tracking-[0.12em] text-amber-100 drop-shadow-[0_2px_18px_rgba(245,158,11,0.75)] sm:text-3xl">
                {hud.calloutText}
              </p>
            </div>
          )}

          {/* Bottom Center: Wizard Vitality, Willpower & 6 Compact Spell Tiles */}
          <div className="pointer-events-auto absolute bottom-5 left-1/2 z-20 flex w-[min(560px,94vw)] -translate-x-1/2 flex-col items-center gap-3">
            <div className="grid w-full grid-cols-2 gap-4">
              <div>
                <div className="mb-1 flex justify-between text-[11px] text-slate-300 tabular-nums">
                  <span>Health</span>
                  <span>
                    {hud.playerHp} / {hud.playerMaxHp}
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded-sm border border-slate-200/16 bg-[#07090e]/85">
                  <div
                    className="h-full bg-gradient-to-r from-red-800 to-rose-400 transition-all duration-100"
                    style={{ width: `${hpPct}%` }}
                  />
                </div>
              </div>
              <div>
                <div className="mb-1 flex justify-between text-[11px] text-slate-300 tabular-nums">
                  <span>Willpower</span>
                  <span>
                    {hud.willpower} / {hud.maxWillpower}
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded-sm border border-slate-200/16 bg-[#07090e]/85">
                  <div
                    className="h-full bg-gradient-to-r from-sky-700 via-sky-400 to-slate-100 transition-all duration-100"
                    style={{ width: `${wpPct}%` }}
                  />
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2.5">
              <SpellTile
                label="Staff Light & Glamdring"
                keyHint="LMB"
                remaining={hud.cooldowns.slash}
                max={hud.maxCooldowns.slash}
                icon={<Zap className="h-4 w-4 text-sky-200" />}
                onPress={() => engineRef.current?.triggerSpell('slash', true)}
              />
              <SpellTile
                label="Istari Shield"
                keyHint="RMB"
                remaining={0}
                max={1}
                active={hud.shieldActive}
                icon={<Shield className="h-4 w-4 text-amber-200" />}
                onPress={() => engineRef.current?.triggerSpell('shield', !hud.shieldActive)}
              />
              <SpellTile
                label="Light of Anor"
                keyHint="Q"
                remaining={hud.cooldowns.light}
                max={hud.maxCooldowns.light}
                icon={<Sparkles className="h-4 w-4 text-slate-50" />}
                onPress={() => engineRef.current?.triggerSpell('light', true)}
              />
              <SpellTile
                label="Wizard Speech (Protect)"
                keyHint="E"
                remaining={hud.cooldowns.speech}
                max={hud.maxCooldowns.speech}
                icon={<Zap className="h-4 w-4 text-sky-200" />}
                onPress={() => engineRef.current?.triggerSpell('speech', true)}
              />
              <SpellTile
                label="Flame of Anor"
                keyHint="R"
                remaining={hud.cooldowns.pillar}
                max={hud.maxCooldowns.pillar}
                icon={<Flame className="h-4 w-4 text-amber-200" />}
                onPress={() => engineRef.current?.triggerSpell('pillar', true)}
              />
              <SpellTile
                label="Wind Dash"
                keyHint="SPC"
                remaining={hud.cooldowns.dodge}
                max={hud.maxCooldowns.dodge}
                icon={<Wind className="h-4 w-4 text-slate-200" />}
                onPress={() => engineRef.current?.triggerSpell('dodge', true)}
              />
            </div>
          </div>
        </>
      )}

      {/* Title Screen Overlay over Live 3D Cavern */}
      {hud.phase === 'title' && (
        <div
          className="pointer-events-auto absolute inset-0 z-20 flex flex-col items-center justify-center px-6 text-center"
          style={{
            background: 'radial-gradient(circle at 50% 45%, rgba(6,9,16,0.22) 0%, rgba(5,7,12,0.82) 100%)',
          }}
        >
          <h1
            className="font-display max-w-2xl text-4xl font-bold tracking-[0.08em] text-slate-50 sm:text-6xl"
            style={{ textWrap: 'balance' }}
          >
            The Bridge of Khazad-dûm
          </h1>
          <p className="mt-4 max-w-md text-sm leading-relaxed text-slate-300">
            Hold the stone span with your staff, the Istari ward, and the Flame of Anor against the demon of shadow and fire.
          </p>
          <div className="mt-8 flex items-center gap-4">
            <button
              type="button"
              disabled={!hud.modelsReady}
              onClick={() => engineRef.current?.startDuel()}
              className="rounded-md bg-[#f6dfa0] px-8 py-3 text-sm font-semibold tracking-wide text-[#090c12] transition-colors hover:bg-[#fff0c4] disabled:cursor-wait disabled:opacity-60"
            >
              {hud.modelsReady ? 'Enter Duel' : 'Summoning Figures…'}
            </button>
          </div>
          <p className="mt-6 text-xs text-slate-400">
            WASD move · Space dodge · LMB lightning &amp; Glamdring · RMB globe shield · Q blind · E protection · R pillar · V camera
          </p>
          <p className="mt-5 max-w-2xl text-[11px] leading-relaxed text-slate-400/80">
            Unofficial Non-Profit Fan Project. All Rights Reserved to the respective copyright and trademark holders. The Lord of the Rings, Middle-earth, Gandalf, the Balrog, and all related characters, names, and elements are the exclusive property of The Tolkien Estate, Middle-earth Enterprises, LLC (Embracer Group), and New Line Productions, Inc. / Warner Bros. Entertainment Inc. Created purely for non-commercial fan enjoyment with no affiliation or endorsement implied.
          </p>
        </div>
      )}

      {/* Victory / Defeat Overlay */}
      {(hud.phase === 'victory' || hud.phase === 'defeat') && (
        <div
          className="pointer-events-auto absolute inset-0 z-30 flex flex-col items-center justify-center px-6 text-center"
          style={{ background: 'rgba(5, 7, 12, 0.78)' }}
        >
          <h2 className="font-display text-4xl font-bold tracking-[0.08em] text-amber-100 sm:text-5xl">
            {hud.phase === 'victory' ? 'The Darkness Falls' : 'Fallen on the Bridge'}
          </h2>
          <p className="mt-3 text-sm text-slate-300 tabular-nums">
            Time {formatTime(hud.duelTime)} · Parries {hud.parries}
            {hud.phase === 'defeat' && hud.defeatReason === 'abyss' ? ' · Cast into the chasm' : ''}
          </p>
          <div className="mt-8 flex items-center gap-4">
            <button
              type="button"
              onClick={() => engineRef.current?.startDuel()}
              className="rounded-md bg-[#f6dfa0] px-8 py-3 text-sm font-semibold tracking-wide text-[#090c12] transition-colors hover:bg-[#fff0c4]"
            >
              Play Again
            </button>
            <button
              type="button"
              onClick={downloadStandaloneHtml}
              className="rounded-md border border-slate-200/25 bg-[#0b0f17] px-6 py-3 text-sm font-medium text-slate-200 transition-colors hover:border-slate-200/50"
            >
              Download HTML
            </button>
          </div>
        </div>
      )}

      {/* WebGL Unavailable Fallback */}
      {hud.webglError && (
        <div className="absolute inset-0 z-40 flex flex-col items-center justify-center bg-[#05070c] p-6 text-center">
          <p className="font-display text-2xl text-amber-100">WebGL2 Required</p>
          <p className="mt-2 text-sm text-slate-300">{hud.webglError}</p>
        </div>
      )}
    </div>
  );
}

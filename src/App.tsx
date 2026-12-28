import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Download,
  Film,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Subtitles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { createStoryAudio, type StoryAudioController } from './engine/audio';
import { exportMp4FrameByFrame, type ExportProgress } from './engine/mp4Export';
import { StoryRenderer } from './engine/renderer';
import { captionPopScale, clamp } from './story/math';
import {
  buildDefaultWordTimings,
  findActiveWord,
  TEST_SEGMENT_END,
  TOTAL_DURATION,
  type WordTiming,
} from './story/narrationData';
import { findSceneAt, INITIAL_SCENES, type SceneDefinition } from './story/scenes';

type RangeMode = 'test' | 'full';
type InspectorTab = 'scenes' | 'words' | 'export';

function formatTime(sec: number): string {
  const s = Math.max(0, sec);
  const mins = Math.floor(s / 60);
  const rem = Math.floor(s % 60);
  const hundredths = Math.floor((s - Math.floor(s)) * 100);
  return `${mins}:${String(rem).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}`;
}

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const rendererRef = useRef<StoryRenderer | null>(null);
  const audioRef = useRef<StoryAudioController | null>(null);
  const rafRef = useRef<number>(0);
  const timeoutRef = useRef<number>(0);
  const playOriginWallRef = useRef<number>(0);
  const playOriginTRef = useRef<number>(0);

  const [scenes, setScenes] = useState<SceneDefinition[]>(() => INITIAL_SCENES);
  const [words, setWords] = useState<WordTiming[]>(() => buildDefaultWordTimings());
  const [rangeMode, setRangeMode] = useState<RangeMode>('full');
  const [currentTime, setCurrentTime] = useState<number>(0.0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [controlsOpen, setControlsOpen] = useState<boolean>(true);
  const [inspectorOpen, setInspectorOpen] = useState<boolean>(false);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('scenes');
  const [exportRange, setExportRange] = useState<RangeMode>('full');
  const [exportProgress, setExportProgress] = useState<ExportProgress | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);

  // Refs synced for animation loop without tearing down WebGL
  const scenesRef = useRef(scenes);
  const wordsRef = useRef(words);
  const timeRef = useRef(currentTime);
  const playingRef = useRef(isPlaying);
  const rangeEndRef = useRef(TOTAL_DURATION);
  const isMutedRef = useRef(isMuted);

  const builtScenes = useMemo(() => scenes.filter((s) => s.id <= 4), [scenes]);
  const rangeEnd = rangeMode === 'test' ? TEST_SEGMENT_END : TOTAL_DURATION;

  useEffect(() => {
    scenesRef.current = scenes;
  }, [scenes]);
  useEffect(() => {
    wordsRef.current = words;
  }, [words]);
  useEffect(() => {
    rangeEndRef.current = rangeEnd;
  }, [rangeEnd]);
  useEffect(() => {
    isMutedRef.current = isMuted;
    audioRef.current?.setMuted(isMuted);
  }, [isMuted]);

  const drawFrame = useCallback((t: number, withSfx = false) => {
    const r = rendererRef.current;
    if (!r) return;
    r.render(
      t,
      scenesRef.current,
      wordsRef.current,
      withSfx && !isMutedRef.current
        ? {
            triggerSfx: {
              onStep: () => audioRef.current?.triggerStepSfx(),
              onBlink: (danger) => audioRef.current?.triggerBlinkSfx(danger),
              onMood: (danger, morning) => audioRef.current?.setMoodLevel(danger, morning),
            },
          }
        : undefined,
    );
  }, []);

  // Initialize Three.js renderer + audio once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const storyAudio = createStoryAudio();
    audioRef.current = storyAudio;

    // Preview resolution crisp 540x960 (exact 9:16 aspect of 1080x1920; export renders full 1080x1920)
    const renderer = new StoryRenderer(container, 540, 960);
    rendererRef.current = renderer;

    // Initial landing frame at 1.8s so narrator & half-timbered street read unmistakably!
    timeRef.current = 1.8;
    setCurrentTime(1.8);
    drawFrame(1.8, false);

    return () => {
      cancelAnimationFrame(rafRef.current);
      window.clearTimeout(timeoutRef.current);
      exportAbortRef.current?.abort();
      storyAudio.dispose();
      audioRef.current = null;
      renderer.dispose();
      rendererRef.current = null;
    };
  }, [drawFrame]);

  // Software-WebGL-safe scheduling helper matching SKILL.md §2.3
  const scheduleNextSoft = useCallback((renderer: StoryRenderer, cb: () => void) => {
    const gl = renderer.renderer.getContext() as WebGL2RenderingContext;
    if (typeof gl.fenceSync === 'function') {
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          timeoutRef.current = window.setTimeout(poll, 8);
        } else {
          if (sync) gl.deleteSync(sync);
          timeoutRef.current = window.setTimeout(cb, 80);
        }
      };
      timeoutRef.current = window.setTimeout(poll, 8);
    } else {
      timeoutRef.current = window.setTimeout(cb, 80);
    }
  }, []);

  // Playback loop
  useEffect(() => {
    playingRef.current = isPlaying;
    cancelAnimationFrame(rafRef.current);
    window.clearTimeout(timeoutRef.current);

    if (!isPlaying) {
      audioRef.current?.pause();
      return;
    }

    const startT = timeRef.current >= rangeEndRef.current - 0.05 ? 0 : timeRef.current;
    timeRef.current = startT;
    playOriginTRef.current = startT;
    playOriginWallRef.current = performance.now();
    audioRef.current?.playFrom(startT);

    const step = () => {
      if (!playingRef.current) return;
      const renderer = rendererRef.current;
      if (!renderer) return;

      const audioEl = audioRef.current?.element;
      let nextT: number;
      if (audioEl && !audioEl.paused && !Number.isNaN(audioEl.currentTime) && audioEl.readyState >= 2) {
        // Voice-over MP3 is master clock — never cut or speed it up!
        nextT = audioEl.currentTime;
      } else {
        nextT = playOriginTRef.current + (performance.now() - playOriginWallRef.current) / 1000;
      }

      if (nextT >= rangeEndRef.current) {
        // Loop back cleanly inside Step 2 test range, or stop at end of full timeline
        if (rangeMode === 'test') {
          nextT = 0;
          playOriginTRef.current = 0;
          playOriginWallRef.current = performance.now();
          audioRef.current?.playFrom(0);
        } else {
          nextT = rangeEndRef.current;
          timeRef.current = nextT;
          setCurrentTime(nextT);
          drawFrame(nextT, false);
          setIsPlaying(false);
          return;
        }
      }

      timeRef.current = nextT;
      setCurrentTime(nextT);
      drawFrame(nextT, true);

      if (renderer.isSoftwareGl) {
        scheduleNextSoft(renderer, step);
      } else {
        rafRef.current = requestAnimationFrame(step);
      }
    };

    if (rendererRef.current?.isSoftwareGl) {
      scheduleNextSoft(rendererRef.current, step);
    } else {
      rafRef.current = requestAnimationFrame(step);
    }

    return () => {
      cancelAnimationFrame(rafRef.current);
      window.clearTimeout(timeoutRef.current);
    };
  }, [isPlaying, rangeMode, drawFrame, scheduleNextSoft]);

  // Re-render paused frame whenever scene data or word edits change
  useEffect(() => {
    if (!isPlaying) {
      drawFrame(timeRef.current, false);
    }
  }, [scenes, words, isPlaying, drawFrame]);

  const seekTo = useCallback(
    (rawT: number) => {
      const clamped = clamp(rawT, 0, TOTAL_DURATION);
      timeRef.current = clamped;
      playOriginTRef.current = clamped;
      playOriginWallRef.current = performance.now();
      setCurrentTime(clamped);
      audioRef.current?.seek(clamped);
      drawFrame(clamped, false);
    },
    [drawFrame],
  );

  const togglePlay = useCallback(() => {
    audioRef.current?.unlock();
    setIsPlaying((prev) => !prev);
  }, []);

  const handleRestart = useCallback(() => {
    seekTo(0);
    if (!isPlaying) setIsPlaying(true);
  }, [seekTo, isPlaying]);

  // Editor keyboard shortcuts (ignored when typing inside inputs)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        seekTo(timeRef.current - 0.5);
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        seekTo(timeRef.current + 0.5);
      } else if (e.code === 'Home') {
        e.preventDefault();
        handleRestart();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [togglePlay, seekTo, handleRestart]);

  const handleExport = useCallback(async () => {
    setExportError(null);
    setIsPlaying(false);
    const ac = new AbortController();
    exportAbortRef.current = ac;
    const endSec = exportRange === 'test' ? TEST_SEGMENT_END : TOTAL_DURATION;
    try {
      const blob = await exportMp4FrameByFrame({
        startSec: 0,
        endSec,
        scenes,
        words,
        signal: ac.signal,
        onProgress: setExportProgress,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = exportRange === 'test' ? 'in_this_town_opening.mp4' : 'in_this_town_full.mp4';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Export failed');
      setExportProgress(null);
    }
  }, [exportRange, scenes, words]);

  const activeScene = useMemo(() => findSceneAt(scenes, currentTime), [scenes, currentTime]);
  const activeWord = useMemo(() => findActiveWord(words, currentTime), [words, currentTime]);
  const captionScale = activeWord ? captionPopScale((currentTime - activeWord.start) / 0.14) : 0;

  const updateSceneField = <K extends keyof SceneDefinition>(
    id: number,
    key: K,
    value: SceneDefinition[K],
  ) => {
    setScenes((prev) => prev.map((sc) => (sc.id === id ? { ...sc, [key]: value } : sc)));
  };

  const updateWordField = <K extends keyof WordTiming>(
    id: number,
    key: K,
    value: WordTiming[K],
  ) => {
    setWords((prev) => prev.map((w) => (w.id === id ? { ...w, [key]: value } : w)));
  };

  return (
    <div className="relative flex h-full w-full items-center justify-center bg-[#090a10] text-zinc-100 select-none overflow-hidden">
      {/* Subtle top-left minimal title badge */}
      <div className="pointer-events-none fixed top-4 left-4 z-20 flex flex-col gap-0.5">
        <div className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#ffe033]">
          In This Town
        </div>
        <div className="text-xs font-medium text-zinc-400">
          Shot {activeScene.id}: {activeScene.title}
        </div>
      </div>

      {/* Top-right compact inspector toggle */}
      <div className="fixed top-4 right-4 z-20 flex items-center gap-2">
        <button
          onClick={() => setRangeMode((m) => (m === 'test' ? 'full' : 'test'))}
          className="rounded-lg border border-white/15 bg-[#12141e]/92 px-3 py-1.5 text-xs font-semibold text-zinc-200 transition hover:border-[#ffe033]/60 hover:text-[#ffe033]"
        >
          {rangeMode === 'test' ? `Range: Opening (${TEST_SEGMENT_END.toFixed(1)}s)` : `Range: Full (${TOTAL_DURATION.toFixed(1)}s)`}
        </button>
        <button
          onClick={() => setInspectorOpen((o) => !o)}
          className="flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#12141e]/92 px-3 py-1.5 text-xs font-semibold text-zinc-200 transition hover:border-[#ffe033]/60 hover:text-[#ffe033]"
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
          {inspectorOpen ? 'Hide Data' : 'Scenes & Words'}
        </button>
      </div>

      {/* Center Unobstructed 9:16 Vertical Stage */}
      <div className="relative flex h-full w-full items-center justify-center px-4 pb-24 pt-14">
        <div
          className="relative overflow-hidden rounded-2xl border border-white/12 bg-black shadow-[0_24px_80px_rgba(0,0,0,0.85)]"
          style={{
            aspectRatio: '9 / 16',
            height: 'min(calc(100vh - 150px), 860px)',
            maxWidth: '94vw',
          }}
        >
          {/* Isolated WebGL canvas mount */}
          <div ref={mountRef} className="h-full w-full" />

          {/* Lower-middle one-word bold yellow TikTok caption (never covers faces) */}
          {activeWord && (
            <div
              className="pointer-events-none absolute inset-x-0 flex items-center justify-center px-3"
              style={{ top: '72%', transform: 'translateY(-50%)' }}
            >
              <span
                className="caption-word inline-block text-center"
                style={{
                  fontSize: 'clamp(28px, 4.6vh, 46px)',
                  transform: `scale(${captionScale})`,
                }}
              >
                {activeWord.word}
              </span>
            </div>
          )}

          {/* Subtle storyboard marker when previewing unbuilt Step 3 shots */}
          {!activeScene.built && (
            <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 rounded-md border border-amber-300/35 bg-[#12101a]/88 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-amber-200 whitespace-nowrap">
              Step 3 Preview · Camera & Light Beat
            </div>
          )}
        </div>
      </div>

      {/* Collapsible Unified Bottom Control Dock */}
      <div className="fixed bottom-4 left-1/2 z-20 flex w-[min(780px,94vw)] -translate-x-1/2 flex-col items-center">
        <button
          onClick={() => setControlsOpen((o) => !o)}
          className="mb-1 flex items-center gap-1 rounded-t-lg border border-b-0 border-white/15 bg-[#12141e]/95 px-3 py-0.5 text-[11px] font-medium text-zinc-300 transition hover:text-white"
        >
          {controlsOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronUp className="h-3 w-3" />}
          {controlsOpen ? 'Hide Controls' : 'Show Controls'}
        </button>

        {controlsOpen && (
          <div className="w-full rounded-xl border border-white/14 bg-[#12141e]/96 px-4 py-3 shadow-2xl">
            <div className="flex items-center gap-3">
              <button
                onClick={togglePlay}
                aria-label={isPlaying ? 'Pause' : 'Play'}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#ffe033] text-black transition hover:bg-[#ffeb70]"
              >
                {isPlaying ? <Pause className="h-4 w-4 fill-current" /> : <Play className="h-4 w-4 fill-current ml-0.5" />}
              </button>
              <button
                onClick={handleRestart}
                aria-label="Restart"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/12 bg-white/5 text-zinc-200 transition hover:bg-white/10"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>

              <div className="flex flex-1 flex-col gap-1">
                <div className="relative flex items-center">
                  <input
                    type="range"
                    min={0}
                    max={rangeEnd}
                    step={0.01}
                    value={clamp(currentTime, 0, rangeEnd)}
                    onChange={(e) => seekTo(parseFloat(e.target.value))}
                    className="scrub-slider w-full"
                    aria-label="Timeline scrubber"
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] font-mono text-zinc-400">
                  <span>{formatTime(currentTime)}</span>
                  <span className="truncate px-2 text-zinc-300 font-sans font-medium">
                    {activeScene.narration}
                  </span>
                  <span>{formatTime(rangeEnd)}</span>
                </div>
              </div>

              <button
                onClick={() => setIsMuted((m) => !m)}
                aria-label={isMuted ? 'Unmute audio' : 'Mute audio'}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/12 bg-white/5 text-zinc-200 transition hover:bg-white/10"
              >
                {isMuted ? <VolumeX className="h-4 w-4 text-red-400" /> : <Volume2 className="h-4 w-4" />}
              </button>
            </div>

            {/* Scene jump strip */}
            <div className="studio-scroll mt-2.5 flex gap-1.5 overflow-x-auto pb-1">
              {(rangeMode === 'test' ? builtScenes : scenes).map((sc) => {
                const isActive = sc.id === activeScene.id;
                return (
                  <button
                    key={sc.id}
                    onClick={() => seekTo(sc.start + 0.05)}
                    className={`shrink-0 rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                      isActive
                        ? 'border-[#ffe033] bg-[#ffe033]/18 text-[#ffe033]'
                        : sc.built
                          ? 'border-white/12 bg-white/5 text-zinc-300 hover:bg-white/10'
                          : 'border-white/8 bg-white/[0.02] text-zinc-500 hover:text-zinc-300'
                    }`}
                  >
                    {sc.id}. {sc.title}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Slide-out Editable Data Drawer (Scenes, Word Timing Table, MP4 Export) */}
      {inspectorOpen && (
        <aside className="fixed top-0 right-0 z-30 flex h-full w-[min(430px,95vw)] flex-col border-l border-white/12 bg-[#0e1018]/98 shadow-2xl">
          <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => setInspectorTab('scenes')}
                className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold transition ${
                  inspectorTab === 'scenes' ? 'bg-[#ffe033] text-black' : 'text-zinc-300 hover:bg-white/8'
                }`}
              >
                <Film className="h-3.5 w-3.5" />
                Scenes ({scenes.length})
              </button>
              <button
                onClick={() => setInspectorTab('words')}
                className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold transition ${
                  inspectorTab === 'words' ? 'bg-[#ffe033] text-black' : 'text-zinc-300 hover:bg-white/8'
                }`}
              >
                <Subtitles className="h-3.5 w-3.5" />
                Words ({words.length})
              </button>
              <button
                onClick={() => setInspectorTab('export')}
                className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold transition ${
                  inspectorTab === 'export' ? 'bg-[#ffe033] text-black' : 'text-zinc-300 hover:bg-white/8'
                }`}
              >
                <Download className="h-3.5 w-3.5" />
                Export
              </button>
            </div>
            <button
              onClick={() => setInspectorOpen(false)}
              aria-label="Close inspector"
              className="rounded-md p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="studio-scroll flex-1 overflow-y-auto p-4">
            {inspectorTab === 'scenes' && (
              <div className="flex flex-col gap-3">
                {scenes.map((sc) => (
                  <div
                    key={sc.id}
                    className={`rounded-lg border p-3 transition ${
                      sc.id === activeScene.id
                        ? 'border-[#ffe033]/65 bg-[#ffe033]/8'
                        : 'border-white/10 bg-white/[0.03]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        onClick={() => seekTo(sc.start + 0.05)}
                        className="text-left text-xs font-bold text-white hover:text-[#ffe033]"
                      >
                        Shot {sc.id}: {sc.title}
                      </button>
                      <span className="text-[10px] font-semibold uppercase tracking-wide text-zinc-400">
                        {sc.palette}
                      </span>
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-2 text-[11px]">
                      <label className="flex flex-col gap-0.5 text-zinc-400">
                        Start (s)
                        <input
                          type="number"
                          step="0.05"
                          value={sc.start}
                          onChange={(e) => updateSceneField(sc.id, 'start', parseFloat(e.target.value) || 0)}
                          className="rounded border border-white/12 bg-black/40 px-2 py-1 font-mono text-zinc-100"
                        />
                      </label>
                      <label className="flex flex-col gap-0.5 text-zinc-400">
                        End (s)
                        <input
                          type="number"
                          step="0.05"
                          value={sc.end}
                          onChange={(e) => updateSceneField(sc.id, 'end', parseFloat(e.target.value) || 0)}
                          className="rounded border border-white/12 bg-black/40 px-2 py-1 font-mono text-zinc-100"
                        />
                      </label>
                    </div>
                    <div className="mt-2 text-[11px] text-zinc-300 leading-relaxed">“{sc.narration}”</div>
                    <div className="mt-1 text-[10px] text-zinc-500">
                      {sc.camera.type} · {sc.palette} · {sc.actionSummary}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {inspectorTab === 'words' && (
              <div className="flex flex-col gap-1">
                <div className="mb-2 grid grid-cols-[1fr_68px_68px] gap-2 px-1 text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                  <span>Word</span>
                  <span>Start</span>
                  <span>End</span>
                </div>
                {words.map((w) => {
                  const active = activeWord?.id === w.id;
                  return (
                    <div
                      key={w.id}
                      className={`grid grid-cols-[1fr_68px_68px] items-center gap-2 rounded px-1.5 py-1 ${
                        active ? 'bg-[#ffe033]/18 ring-1 ring-[#ffe033]/50' : 'hover:bg-white/5'
                      }`}
                    >
                      <input
                        type="text"
                        value={w.word}
                        onClick={() => seekTo(w.start + 0.02)}
                        onChange={(e) => updateWordField(w.id, 'word', e.target.value)}
                        className="w-full rounded border border-transparent bg-transparent px-1 py-0.5 text-xs font-semibold text-zinc-100 focus:border-white/20 focus:bg-black/40"
                      />
                      <input
                        type="number"
                        step="0.02"
                        value={w.start}
                        onChange={(e) => updateWordField(w.id, 'start', parseFloat(e.target.value) || 0)}
                        className="rounded border border-white/10 bg-black/40 px-1.5 py-0.5 font-mono text-[11px] text-zinc-200"
                      />
                      <input
                        type="number"
                        step="0.02"
                        value={w.end}
                        onChange={(e) => updateWordField(w.id, 'end', parseFloat(e.target.value) || 0)}
                        className="rounded border border-white/10 bg-black/40 px-1.5 py-0.5 font-mono text-[11px] text-zinc-200"
                      />
                    </div>
                  );
                })}
              </div>
            )}

            {inspectorTab === 'export' && (
              <div className="flex flex-col gap-4">
                <div className="rounded-lg border border-white/12 bg-white/[0.03] p-4">
                  <div className="text-sm font-bold text-white">Frame-by-Frame MP4 Export</div>
                  <p className="mt-1 text-xs leading-relaxed text-zinc-400">
                    Renders each exact 1080×1920 vertical frame at 30 FPS with WebCodecs and muxes your master narration MP3 directly into an MP4 file (no screen recording).
                  </p>
                  <div className="mt-3 flex gap-2">
                    <button
                      onClick={() => setExportRange('test')}
                      className={`flex-1 rounded-md border px-2.5 py-1.5 text-xs font-semibold transition ${
                        exportRange === 'test'
                          ? 'border-[#ffe033] bg-[#ffe033]/18 text-[#ffe033]'
                          : 'border-white/12 bg-white/5 text-zinc-300'
                      }`}
                    >
                      Opening ({TEST_SEGMENT_END.toFixed(1)}s)
                    </button>
                    <button
                      onClick={() => setExportRange('full')}
                      className={`flex-1 rounded-md border px-2.5 py-1.5 text-xs font-semibold transition ${
                        exportRange === 'full'
                          ? 'border-[#ffe033] bg-[#ffe033]/18 text-[#ffe033]'
                          : 'border-white/12 bg-white/5 text-zinc-300'
                      }`}
                    >
                      Full Video ({TOTAL_DURATION.toFixed(1)}s)
                    </button>
                  </div>

                  {exportProgress && exportProgress.phase !== 'done' ? (
                    <div className="mt-4 flex flex-col gap-2">
                      <div className="flex justify-between text-xs text-zinc-300">
                        <span className="capitalize">{exportProgress.phase}…</span>
                        <span className="font-mono">
                          {exportProgress.frame}/{exportProgress.totalFrames} ({exportProgress.percent}%)
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
                        <div
                          className="h-full bg-[#ffe033] transition-all"
                          style={{ width: `${exportProgress.percent}%` }}
                        />
                      </div>
                      <button
                        onClick={() => exportAbortRef.current?.abort()}
                        className="mt-1 rounded-md border border-red-400/40 px-3 py-1.5 text-xs font-semibold text-red-300 hover:bg-red-500/15"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      onClick={handleExport}
                      className="mt-4 flex w-full items-center justify-center gap-2 rounded-lg bg-[#ffe033] px-4 py-2.5 text-xs font-bold text-black transition hover:bg-[#ffeb70]"
                    >
                      <Download className="h-4 w-4" />
                      Export 1080×1920 MP4
                    </button>
                  )}

                  {exportError && (
                    <div className="mt-3 rounded-md border border-red-400/35 bg-red-500/12 px-3 py-2 text-xs text-red-200">
                      {exportError}
                    </div>
                  )}
                  {exportProgress?.phase === 'done' && (
                    <div className="mt-3 rounded-md border border-emerald-400/35 bg-emerald-500/12 px-3 py-2 text-xs text-emerald-200">
                      MP4 download complete.
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </aside>
      )}
    </div>
  );
}

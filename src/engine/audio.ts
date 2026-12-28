/**
 * Master voice-over audio controller + quiet procedural ambient music & SFX.
 * Never cuts or speeds up the narration MP3; syncs playback cleanly to timeline t.
 */

import { AUDIO_URL } from '../story/narrationData';

export interface StoryAudioController {
  element: HTMLAudioElement;
  unlock: () => void;
  playFrom: (t: number) => void;
  pause: () => void;
  seek: (t: number) => void;
  setMuted: (muted: boolean) => void;
  setMoodLevel: (danger: number, morning: number) => void;
  triggerBlinkSfx: (danger?: boolean) => void;
  triggerStepSfx: () => void;
  dispose: () => void;
}

export function createStoryAudio(): StoryAudioController {
  const el = new Audio(AUDIO_URL);
  el.preload = 'auto';
  el.crossOrigin = 'anonymous';
  el.volume = 1.0;

  let ctx: AudioContext | null = null;
  let droneGain: GainNode | null = null;
  let droneOscA: OscillatorNode | null = null;
  let droneOscB: OscillatorNode | null = null;
  let droneFilter: BiquadFilterNode | null = null;
  let isMuted = false;
  let stepToggle = 0;

  const ensureCtx = () => {
    if (ctx) return ctx;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    ctx = new AudioCtx();

    // Very quiet eerie night ambient bed (under the voice)
    droneFilter = ctx.createBiquadFilter();
    droneFilter.type = 'lowpass';
    droneFilter.frequency.value = 320;
    droneFilter.Q.value = 0.7;

    droneGain = ctx.createGain();
    droneGain.gain.value = 0.0;

    droneOscA = ctx.createOscillator();
    droneOscA.type = 'sine';
    droneOscA.frequency.value = 65.4; // C2 moody drone

    droneOscB = ctx.createOscillator();
    droneOscB.type = 'triangle';
    droneOscB.frequency.value = 98.0; // G2 fifth

    droneOscA.connect(droneFilter);
    droneOscB.connect(droneFilter);
    droneFilter.connect(droneGain);
    droneGain.connect(ctx.destination);

    droneOscA.start();
    droneOscB.start();
    return ctx;
  };

  const setDroneLevel = (target: number) => {
    if (!ctx || !droneGain) return;
    droneGain.gain.cancelScheduledValues(ctx.currentTime);
    droneGain.gain.setTargetAtTime(isMuted ? 0 : target, ctx.currentTime, 0.25);
  };

  const unlock = () => {
    const c = ensureCtx();
    if (c && c.state === 'suspended') {
      c.resume().catch(() => {});
    }
  };

  const playFrom = (t: number) => {
    unlock();
    try {
      if (Math.abs(el.currentTime - t) > 0.12) {
        el.currentTime = Math.max(0, t);
      }
      el.muted = isMuted;
      el.play().catch(() => {});
    } catch {
      // ignore autoplay blocks until user interacts
    }
    setDroneLevel(0.032);
  };

  const pause = () => {
    el.pause();
    setDroneLevel(0.0);
  };

  const seek = (t: number) => {
    try {
      el.currentTime = Math.max(0, Math.min(el.duration || 72.91, t));
    } catch {
      // element may not be ready yet
    }
  };

  const setMuted = (muted: boolean) => {
    isMuted = muted;
    el.muted = muted;
    if (muted) setDroneLevel(0);
    else if (!el.paused) setDroneLevel(0.032);
  };

  const setMoodLevel = (danger: number, morning: number) => {
    if (!ctx || !droneGain || !droneFilter || isMuted || el.paused) return;
    const clampedD = Math.max(0, Math.min(1, danger));
    const clampedM = Math.max(0, Math.min(1, morning));
    const targetGain = 0.026 + clampedD * 0.024 + clampedM * 0.008;
    const targetCutoff = 260 + clampedD * 220 + clampedM * 90;
    droneGain.gain.setTargetAtTime(targetGain, ctx.currentTime, 0.35);
    droneFilter.frequency.setTargetAtTime(targetCutoff, ctx.currentTime, 0.35);
  };

  const triggerBlinkSfx = (danger = false) => {
    if (isMuted) return;
    const c = ensureCtx();
    if (!c || c.state !== 'running') return;
    const now = c.currentTime;

    // Electric relay clack + low sub pulse
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = danger ? 'sawtooth' : 'square';
    osc.frequency.setValueAtTime(danger ? 110 : 185, now);
    osc.frequency.exponentialRampToValueAtTime(danger ? 42 : 70, now + 0.18);
    g.gain.setValueAtTime(0.06, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);

    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = danger ? 480 : 900;

    osc.connect(lp);
    lp.connect(g);
    g.connect(c.destination);
    osc.start(now);
    osc.stop(now + 0.24);
  };

  const triggerStepSfx = () => {
    if (isMuted) return;
    const c = ensureCtx();
    if (!c || c.state !== 'running') return;
    const now = c.currentTime;

    // Subtle cobblestone heel tap with deterministic alternating L/R pitch
    stepToggle = 1 - stepToggle;
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(stepToggle ? 128 : 144, now);
    osc.frequency.exponentialRampToValueAtTime(48, now + 0.06);
    g.gain.setValueAtTime(0.025, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);
    osc.connect(g);
    g.connect(c.destination);
    osc.start(now);
    osc.stop(now + 0.07);
  };

  const dispose = () => {
    el.pause();
    el.src = '';
    if (droneOscA) {
      try {
        droneOscA.stop();
      } catch {
        /* ignore */
      }
    }
    if (droneOscB) {
      try {
        droneOscB.stop();
      } catch {
        /* ignore */
      }
    }
    if (ctx) {
      ctx.close().catch(() => {});
    }
  };

  return {
    element: el,
    unlock,
    playFrom,
    pause,
    seek,
    setMuted,
    setMoodLevel,
    triggerBlinkSfx,
    triggerStepSfx,
    dispose,
  };
}

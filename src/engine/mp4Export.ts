/**
 * Real frame-by-frame MP4 export using WebCodecs VideoEncoder + AudioEncoder + mp4-muxer.
 * Never uses screen recording — renders each exact t = frame / 30 deterministically.
 */

import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import { AUDIO_URL, FPS, VIDEO_HEIGHT, VIDEO_WIDTH, type WordTiming } from '../story/narrationData';
import type { SceneDefinition } from '../story/scenes';
import { StoryRenderer } from './renderer';

export interface ExportProgress {
  phase: 'preparing' | 'rendering' | 'audio' | 'muxing' | 'done';
  frame: number;
  totalFrames: number;
  percent: number;
}

export async function exportMp4FrameByFrame(opts: {
  startSec: number;
  endSec: number;
  scenes: SceneDefinition[];
  words: WordTiming[];
  onProgress: (p: ExportProgress) => void;
  signal?: AbortSignal;
}): Promise<Blob> {
  const { startSec, endSec, scenes, words, onProgress, signal } = opts;
  const duration = Math.max(0.5, endSec - startSec);
  const totalFrames = Math.ceil(duration * FPS);

  if (typeof VideoEncoder === 'undefined') {
    throw new Error('WebCodecs VideoEncoder is not supported in this browser. Please use desktop Chrome or Edge.');
  }

  onProgress({ phase: 'preparing', frame: 0, totalFrames, percent: 2 });

  // Dedicated offscreen 1080x1920 renderer & composite canvas so live preview is untouched
  const offHost = document.createElement('div');
  offHost.style.position = 'fixed';
  offHost.style.left = '-99999px';
  offHost.style.top = '0';
  offHost.style.width = `${VIDEO_WIDTH}px`;
  offHost.style.height = `${VIDEO_HEIGHT}px`;
  document.body.appendChild(offHost);

  const offRenderer = new StoryRenderer(offHost, VIDEO_WIDTH, VIDEO_HEIGHT);
  const compCanvas = document.createElement('canvas');
  compCanvas.width = VIDEO_WIDTH;
  compCanvas.height = VIDEO_HEIGHT;
  const compCtx = compCanvas.getContext('2d')!;

  // Decode exact master MP3 slice for muxing if AudioEncoder is supported
  let audioBuffer: AudioBuffer | null = null;
  let canEncodeAudio = typeof AudioEncoder !== 'undefined';
  if (canEncodeAudio) {
    try {
      const resp = await fetch(AUDIO_URL);
      const arr = await resp.arrayBuffer();
      const ac = new OfflineAudioContext(2, Math.ceil(duration * 48000), 48000);
      const decoded = await ac.decodeAudioData(arr);
      const src = ac.createBufferSource();
      src.buffer = decoded;
      src.connect(ac.destination);
      src.start(0, startSec, duration);
      audioBuffer = await ac.startRendering();
    } catch {
      canEncodeAudio = false;
    }
  }

  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: {
      codec: 'avc',
      width: VIDEO_WIDTH,
      height: VIDEO_HEIGHT,
    },
    ...(canEncodeAudio && audioBuffer
      ? {
          audio: {
            codec: 'aac',
            sampleRate: audioBuffer.sampleRate,
            numberOfChannels: audioBuffer.numberOfChannels,
          },
        }
      : {}),
    fastStart: 'in-memory',
  });

  try {
    // 1. Encode Video Frame-by-Frame (with codec fallback + backpressure for 72.9s renders)
    let encoderError: Error | null = null;
    const candidateCodecs = ['avc1.64002a', 'avc1.640028', 'avc1.4d002a', 'avc1.42002a'];
    let chosenCodec = 'avc1.640028';
    for (const codec of candidateCodecs) {
      try {
        const res = await VideoEncoder.isConfigSupported({
          codec,
          width: VIDEO_WIDTH,
          height: VIDEO_HEIGHT,
          bitrate: 8_000_000,
          framerate: FPS,
        });
        if (res.supported) {
          chosenCodec = codec;
          break;
        }
      } catch {
        // try next codec profile
      }
    }

    const videoEncoder = new VideoEncoder({
      output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
      error: (err) => {
        encoderError = err instanceof Error ? err : new Error(String(err));
      },
    });

    videoEncoder.configure({
      codec: chosenCodec,
      width: VIDEO_WIDTH,
      height: VIDEO_HEIGHT,
      bitrate: 8_000_000,
      framerate: FPS,
    });

    for (let f = 0; f < totalFrames; f++) {
      if (signal?.aborted) throw new Error('Export cancelled');
      if (encoderError) throw encoderError;

      while (videoEncoder.encodeQueueSize > 8) {
        if (signal?.aborted) throw new Error('Export cancelled');
        if (encoderError) throw encoderError;
        await new Promise((r) => setTimeout(r, 4));
      }

      const t = startSec + f / FPS;
      offRenderer.renderCompositeToCanvas(t, scenes, words, compCtx, VIDEO_WIDTH, VIDEO_HEIGHT);

      const frame = new VideoFrame(compCanvas, {
        timestamp: Math.round((f / FPS) * 1_000_000),
        duration: Math.round((1 / FPS) * 1_000_000),
      });
      videoEncoder.encode(frame, { keyFrame: f % (FPS * 2) === 0 });
      frame.close();

      if (f % 3 === 0 || f === totalFrames - 1) {
        onProgress({
          phase: 'rendering',
          frame: f + 1,
          totalFrames,
          percent: Math.round(5 + ((f + 1) / totalFrames) * (canEncodeAudio ? 80 : 90)),
        });
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    await videoEncoder.flush();
    videoEncoder.close();
    if (encoderError) throw encoderError;

    // 2. Encode Master Audio Track
    if (canEncodeAudio && audioBuffer) {
      onProgress({ phase: 'audio', frame: totalFrames, totalFrames, percent: 90 });
      let audioError: Error | null = null;
      const audioEncoder = new AudioEncoder({
        output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
        error: (err) => {
          audioError = err instanceof Error ? err : new Error(String(err));
        },
      });
      audioEncoder.configure({
        codec: 'mp4a.40.2',
        sampleRate: audioBuffer.sampleRate,
        numberOfChannels: audioBuffer.numberOfChannels,
        bitrate: 128_000,
      });

      const channels = audioBuffer.numberOfChannels;
      const sampleRate = audioBuffer.sampleRate;
      const blockSize = 1024;
      const totalSamples = audioBuffer.length;

      for (let offset = 0; offset < totalSamples; offset += blockSize) {
        if (signal?.aborted) throw new Error('Export cancelled');
        if (audioError) throw audioError;
        while (audioEncoder.encodeQueueSize > 32) {
          await new Promise((r) => setTimeout(r, 2));
        }
        const len = Math.min(blockSize, totalSamples - offset);
        const planar = new Float32Array(len * channels);
        for (let ch = 0; ch < channels; ch++) {
          const chData = audioBuffer.getChannelData(ch);
          planar.set(chData.subarray(offset, offset + len), ch * len);
        }
        const aData = new AudioData({
          format: 'f32-planar',
          sampleRate,
          numberOfFrames: len,
          numberOfChannels: channels,
          timestamp: Math.round((offset / sampleRate) * 1_000_000),
          data: planar,
        });
        audioEncoder.encode(aData);
        aData.close();
      }
      await audioEncoder.flush();
      audioEncoder.close();
      if (audioError) throw audioError;
    }

    onProgress({ phase: 'muxing', frame: totalFrames, totalFrames, percent: 97 });
    muxer.finalize();

    const blob = new Blob([target.buffer], { type: 'video/mp4' });
    onProgress({ phase: 'done', frame: totalFrames, totalFrames, percent: 100 });
    return blob;
  } finally {
    offRenderer.dispose();
    if (offHost.parentNode) offHost.parentNode.removeChild(offHost);
  }
}

/**
 * Master narration timeline and editable word-timing table.
 * Synced directly to /assets/aistudio/first_in_this_town_fb83ca12.mp3
 * Total duration measured via ffprobe: 72.907750s
 * Phrase boundaries measured via ffmpeg silencedetect (-32dB, 0.18s min).
 */

export const AUDIO_URL = '/assets/aistudio/first_in_this_town_fb83ca12.mp3';
export const TOTAL_DURATION = 72.91;
export const TEST_SEGMENT_END = 11.54;
export const FPS = 30;
export const VIDEO_WIDTH = 1080;
export const VIDEO_HEIGHT = 1920;

export interface WordTiming {
  id: number;
  word: string;
  start: number;
  end: number;
  phraseIndex: number;
}

interface PhraseSpec {
  start: number;
  end: number;
  text: string;
}

/** Exact spoken segments from ffmpeg silencedetect on the attached MP3 */
export const NARRATION_PHRASES: PhraseSpec[] = [
  { start: 0.05, end: 3.36, text: "In this town, streetlights don't just illuminate the roads," },
  { start: 3.73, end: 6.06, text: "they warn you when something is following you." },
  { start: 6.43, end: 8.48, text: "The locals follow three simple rules." },
  { start: 8.82, end: 10.25, text: "If a streetlight blinks once," },
  { start: 10.51, end: 11.14, text: "keep walking." },
  { start: 11.54, end: 12.59, text: "If it blinks twice," },
  { start: 12.82, end: 14.08, text: "never turn around." },
  { start: 14.38, end: 16.07, text: "And if the light suddenly goes out," },
  { start: 16.43, end: 20.06, text: "find the nearest house and get inside before you count to five." },
  { start: 20.40, end: 23.11, text: "Nobody knows what happens if you ignore these rules," },
  { start: 23.40, end: 25.67, text: "but everyone knows why they exist." },
  { start: 26.03, end: 29.73, text: "One night, two friends were walking home when the first streetlight blinked." },
  { start: 30.08, end: 30.57, text: "Once." },
  { start: 30.96, end: 31.75, text: "They kept walking." },
  { start: 32.09, end: 34.34, text: "Then, the next streetlight blinked twice." },
  { start: 34.68, end: 36.46, text: "One of them heard footsteps behind them." },
  { start: 36.82, end: 40.36, text: "He wanted to look back, but his friend grabbed his arm and shook his head." },
  { start: 40.70, end: 43.60, text: "Suddenly, every streetlight on the road went dark." },
  { start: 43.93, end: 48.29, text: "They ran toward the nearest house and rushed inside just before the count of five." },
  { start: 48.63, end: 49.27, text: "For a moment," },
  { start: 49.57, end: 50.67, text: "everything was silent." },
  { start: 51.02, end: 51.38, text: "Then," },
  { start: 51.61, end: 53.20, text: "the streetlights turned back on." },
  { start: 53.59, end: 54.37, text: "Through the window," },
  { start: 54.63, end: 56.15, text: "they noticed something strange." },
  { start: 56.50, end: 58.95, text: "Their shadows were still standing outside." },
  { start: 59.31, end: 62.25, text: "Both shadows slowly turned toward the house." },
  { start: 62.58, end: 63.30, text: "The next morning," },
  { start: 63.61, end: 65.89, text: "every streetlight in town blinked twice." },
  { start: 66.19, end: 67.76, text: "Even though the sun was already up." },
  { start: 68.13, end: 69.28, text: "And according to the rules," },
  { start: 69.59, end: 72.76, text: "that meant something was following the entire town." },
];

/** Estimate spoken weight for a word so captions track natural syllable cadence */
function wordWeight(raw: string): number {
  const clean = raw.replace(/[^a-zA-Z']/g, '');
  if (!clean) return 1;
  const vowels = clean.match(/[aeiouyAEIOUY]+/g);
  const syllables = vowels ? vowels.length : 1;
  let w = Math.max(0.85, syllables * 0.92 + clean.length * 0.08);
  if (raw.endsWith(',') || raw.endsWith('.')) w += 0.25;
  return w;
}

/** Generate default editable word-timing table aligned inside every phrase boundary */
export function buildDefaultWordTimings(): WordTiming[] {
  const out: WordTiming[] = [];
  let id = 0;
  NARRATION_PHRASES.forEach((phrase, phraseIndex) => {
    const tokens = phrase.text.split(/\s+/).filter(Boolean);
    const weights = tokens.map(wordWeight);
    const totalW = weights.reduce((a, b) => a + b, 0);
    const dur = Math.max(0.15, phrase.end - phrase.start);
    let cursor = phrase.start;
    tokens.forEach((token, idx) => {
      const share = (weights[idx] / totalW) * dur;
      const start = Math.round(cursor * 100) / 100;
      const end =
        idx === tokens.length - 1
          ? Math.round(phrase.end * 100) / 100
          : Math.round((cursor + share) * 100) / 100;
      out.push({
        id: id++,
        word: token,
        start,
        end: Math.max(start + 0.08, end),
        phraseIndex,
      });
      cursor += share;
    });
  });
  return out;
}

export function findActiveWord(words: WordTiming[], t: number): WordTiming | null {
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (t >= w.start && t < w.end) return w;
  }
  return null;
}

/** Rough speaking envelope [0..1] for mouth animation synchronized to word timings */
export function speechEnvelopeAt(words: WordTiming[], t: number): number {
  const active = findActiveWord(words, t);
  if (!active) return 0;
  const dur = Math.max(0.08, active.end - active.start);
  const p = (t - active.start) / dur;
  const syllablePulse = 0.6 + 0.4 * Math.sin(p * Math.PI * Math.max(1, Math.min(3, Math.round(active.word.length / 2.5))));
  const edge = Math.sin(p * Math.PI);
  return Math.max(0, Math.min(1, edge * syllablePulse));
}

import type { ContentCategory } from "@quran-journey/schema";
import type { StoryPhase, StorySegment } from "@quran-journey/content";

/** Browser-safe helpers for Listen & Understand (components/story-mode.tsx). Types only from the content package. */

export interface ReciterChoice {
  id: string;
  name: string;
  bitrate: number;
}

/** A verse's recitation on AlQuran Cloud's audio CDN (journey.json → recitation). */
export function recitationUrl(reciter: ReciterChoice, verseNumber: number): string {
  return `https://cdn.islamic.network/quran/audio/${reciter.bitrate}/${reciter.id}/${verseNumber}.mp3`;
}

/** The basmala before a surah's first verse is recited from Al-Fatihah 1:1, as Qur'an players do. */
export const BASMALA_VERSE = 1;

/**
 * The cues to say before screen i of what is playing (the screens at the reader's depth): the phase
 * when it begins, then the kind of statement when it differs from the one just heard. So listeners
 * always know whether they are hearing the Qur'an, a scholar or our own summary, without hearing
 * "Our summary" before every single insight.
 */
export function cuesBefore(list: StorySegment[], i: number): { phase?: StoryPhase; category?: ContentCategory } {
  const s = list[i];
  const prev = list[i - 1];
  if (!s) return {};
  const phaseBegins = !prev || prev.phase !== s.phase;
  return {
    ...(phaseBegins ? { phase: s.phase } : {}),
    ...(s.cue && (phaseBegins || prev?.lastCategory !== s.cue) ? { category: s.cue } : {}),
  };
}

/** How long a screen stays up when nothing can be heard: ~180 wpm for English, slower for Arabic. */
export function readingMs(words: number, arabic: boolean): number {
  return arabic ? Math.max(5000, words * 900 + 1500) : Math.min(45000, Math.max(4000, (words / 3) * 1000 + 1500));
}

/** The best installed voice for a language: neural/natural voices first, then local ones. */
export function pickVoice(voices: readonly SpeechSynthesisVoice[], lang: string): SpeechSynthesisVoice | null {
  const want = lang.toLowerCase();
  const base = want.split("-")[0];
  const score = (v: SpeechSynthesisVoice) =>
    (/natural|neural|enhanced|premium|siri/i.test(v.name) ? 8 : 0) +
    (/google/i.test(v.name) ? 4 : 0) +
    (v.lang.toLowerCase().replace("_", "-") === want ? 2 : 0) +
    (v.localService ? 1 : 0);
  return (
    voices
      .filter((v) => v.lang.toLowerCase().replace("_", "-").split("-")[0] === base)
      .sort((a, b) => score(b) - score(a))[0] ?? null
  );
}

/** Text for a device voice, sentence by sentence: some browsers stop long utterances part-way. */
export function speechChunks(text: string, max = 220): string[] {
  const sentences = text.match(/[^.!?…]+(?:[.!?…]+["'’”)\]]*|$)/g)?.map((s) => s.trim()).filter(Boolean) ?? [text];
  const out: string[] = [];
  for (const s of sentences) {
    const last = out.at(-1);
    if (last && last.length + 1 + s.length <= max) out[out.length - 1] = `${last} ${s}`;
    else out.push(s);
  }
  return out;
}

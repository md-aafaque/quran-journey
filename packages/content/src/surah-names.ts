/** Surah names as readers see them (an editorial choice). Tanzil's transliteration is the fallback. */
const SURAH_NAMES: Record<number, string> = { 1: "Al-Fatihah", 2: "Al-Baqarah" };

export function surahName(surah: number, fallback?: string): string {
  return SURAH_NAMES[surah] ?? fallback ?? `Surah ${surah}`;
}

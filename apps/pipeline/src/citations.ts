/**
 * Checks a draft's citations against the texts the model was given. A tafsir citation must quote words that
 * really are in that text; a reference to a verse the model was not given must quote a few of its words.
 */
import { parseVerseLocator } from "@quran-journey/content";
import { tafsirLocator, type TafsirText } from "./tafsir";

export interface Sources {
  tafsir: TafsirText[];
  /** Keys ("2:67") of the verses the model was given. */
  givenVerses: Set<string>;
  /** The whole Qur'an in each script, verse by verse, to check references to other verses. */
  quran: Map<string, { text: string }>[];
}

/** Works a draft may cite besides the tafsirs it was given. */
export const QURAN = "quran";
export const RUKUS = "ruku-divisions";

/**
 * Words as they are compared: without vowel marks, punctuation or digits, and with letters that are often
 * written for each other (such as أ and ا) made the same.
 */
function words(text: string): { word: string; start: number; end: number }[] {
  return [...text.matchAll(/[\p{L}\p{M}]+/gu)]
    .map((m) => ({
      word: m[0]
        .replace(/[\p{M}\u0640\u06E5\u06E6]/gu, "")
        .replace(/[أإآٱ]/g, "ا")
        .replace(/[ىئ]/g, "ي")
        .replace(/ؤ/g, "و")
        .replace(/ة/g, "ه"),
      start: m.index,
      end: m.index + m[0].length,
    }))
    .filter((w) => w.word);
}

/** Finds `quote` in `text`, as one unbroken run of words, and returns it in the text's own characters. */
export function findQuote(quote: string, text: string): { excerpt: string; onlyVerse: boolean } | null {
  const wanted = words(quote);
  const all = words(text);
  const at = wanted.length ? all.findIndex((_, i) => wanted.every((w, j) => all[i + j]?.word === w.word)) : -1;
  if (at < 0) return null;
  const found = all.slice(at, at + wanted.length);
  let { start } = found[0]!;
  let { end } = found.at(-1)!;
  // Tafsirs quote the Qur'an inside { }. Keep a brace that touches the quote if its pair is in the quote.
  const inVerse = (i: number) => text.lastIndexOf("{", i) > text.lastIndexOf("}", i);
  const onlyVerse = found.every((w) => inVerse(w.start));
  if (text[start - 1] === "{" && text.slice(start, end).includes("}")) start--;
  if (text[end] === "}" && text.slice(start, end).includes("{")) end++;
  return { excerpt: text.slice(start, end).replace(/\s+/g, " "), onlyVerse };
}

/** Every citation in a draft, with its path, e.g. "tafsirInsights[2].views[0].sources[1]". */
function* citationsIn(value: unknown, at = ""): Generator<[string, Record<string, unknown>]> {
  if (!value || typeof value !== "object") return;
  if ("work" in value && "locator" in value) return yield [at, value as Record<string, unknown>];
  for (const [key, child] of Object.entries(value)) yield* citationsIn(child, Array.isArray(value) ? `${at}[${key}]` : at ? `${at}.${key}` : key);
}

/**
 * Returns a problem for each citation that fails. Also rewrites every `excerpt` in the draft: a tafsir's
 * becomes the source's own characters, and any other is removed (Parts never copy the Qur'an's text).
 */
export function checkCitations(draft: unknown, sources: Sources): string[] {
  const problems: string[] = [];
  for (const [at, citation] of citationsIn(draft)) {
    const quote = typeof citation.excerpt === "string" ? citation.excerpt : "";
    delete citation.excerpt;
    const result = checkCitation(String(citation.work), String(citation.locator), quote, sources);
    if (result?.excerpt) citation.excerpt = result.excerpt;
    if (result?.problem) problems.push(`${at}: ${result.problem}`);
  }
  return problems;
}

function checkCitation(work: string, locator: string, quote: string, sources: Sources): { excerpt?: string; problem?: string } | undefined {
  if (work === RUKUS) return;
  if (work === QURAN) {
    const range = parseVerseLocator(locator);
    if (!range) return; // The content validator explains the format.
    const keys = Array.from({ length: range.to - range.from + 1 }, (_, i) => `${range.surah}:${range.from + i}`);
    if (keys.every((k) => sources.givenVerses.has(k))) return;
    const confirmed = sources.quran.some((script) => {
      const text = keys.map((k) => script.get(k)?.text ?? "").join(" ");
      return words(quote).length >= Math.min(3, words(text).length) && findQuote(quote, text);
    });
    if (confirmed) return;
    return {
      problem:
        `${locator} is not one of the verses you were given, and the words in "excerpt" don't confirm it. ` +
        "Put at least three Arabic words in a row from that verse in excerpt, or remove the reference if you aren't sure of it.",
    };
  }

  const texts = sources.tafsir.filter((t) => t.work === work);
  if (!texts.length)
    return { problem: `you were not given "${work}". Cite only ${[...new Set(sources.tafsir.map((t) => t.work)), QURAN, RUKUS].join(", ")}.` };
  const range = locator.startsWith("on ") ? parseVerseLocator(locator.slice(3)) : null;
  const cited = range && range.from >= texts[0]!.from && range.to <= texts.at(-1)!.to ? texts.filter((t) => t.surah === range.surah && t.from <= range.to && t.to >= range.from) : [];
  if (!cited.length) return { problem: `"${locator}" is not a text you were given. Use one of: ${texts.map(tafsirLocator).join(", ")}.` };
  if (words(quote).length < 4) return { problem: `excerpt must hold at least four words in a row, copied from ${work} ${locator}.` };

  for (const { text } of cited) {
    const found = findQuote(quote, text);
    if (found?.onlyVerse) return { problem: `the excerpt "${quote}" is only the verse being explained. Quote the scholar's own words.` };
    if (found) return { excerpt: found.excerpt };
  }
  const elsewhere = sources.tafsir.find((t) => findQuote(quote, t.text));
  return {
    problem: elsewhere
      ? `the excerpt "${quote}" is in ${elsewhere.work} ${tafsirLocator(elsewhere)}, not in ${work} ${locator}. Correct the citation.`
      : `the excerpt "${quote}" is not in ${work} ${locator}. Copy one unbroken run of words from it, or remove the claim if the text doesn't support it.`,
  };
}

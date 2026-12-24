import { createHash } from "node:crypto";
import type { Claim, ContentCategory, JourneyPart, PartStatus, RawVerse, SurahInfo } from "@quran-journey/schema";

/*
 * Story Mode, "Listen & Understand" (product spec §9.3). Shared by the web app, which plays it, and by
 * tools/narration, which records the narrator's clips, so both always agree on what is said.
 *
 * What is heard:
 * - The Qur'an: a human reciter only. Never synthesized.
 * - Translations of the meaning: read aloud by the listener's own device. They are the publishers'
 *   text, so no recording of them is made or redistributed.
 * - The Part's own explanations (the editorial layer, exactly as shown on screen): a recorded AI
 *   narrator, announced by kind of statement so listeners can tell the Qur'an, the scholars and our
 *   own summary apart without looking (AGENTS.md rule 3). Nothing is improvised.
 */

/** The Part sections Story Mode draws on (web app section ids); it plays only the reader's depth. */
export type StorySection = "previous" | "verses" | "context" | "summary" | "scholars" | "insights" | "takeaways" | "misunderstandings" | "reflect";

/** Story Mode's phases, in the order of product spec §9.3. */
export const STORY_PHASES = ["Recitation", "Translation", "Context", "Explanation", "Key insights", "Takeaways", "Misunderstandings", "Reflection"] as const;
export type StoryPhase = (typeof STORY_PHASES)[number];

/** Something the narrator says: the Part's own text (with a recorded clip, once made), or a cue naming the kind of statement that follows. */
export type SpeechItem = { say: string; clip?: string | null } | { cue: ContentCategory };

/** One screen of Story Mode, built from the Part's own sections. */
export interface StorySegment {
  phase: StoryPhase;
  /** The Part section this screen comes from. */
  section: StorySection;
  /** The kind of statement on screen (shown as a label). */
  category?: ContentCategory;
  /** Verbatim Arabic per script dataset id (recitation phase only). */
  arabic?: Record<string, string>;
  /** Verbatim basmala per script dataset id, shown and recited before a surah's first verse. */
  bismillah?: Record<string, string>;
  /** Verbatim translation per dataset id (translation phase only); footnote markers are dropped. */
  translation?: Record<string, string>;
  surah?: number;
  ayah?: number;
  /** The verse's position in the whole Qur'an (1:1 = 1, 2:1 = 8), as recitation sources number files. */
  verseNumber?: number;
  lines: string[];
  /** Editorial screens: what the narrator reads, in order. */
  speech?: SpeechItem[];
  /** The kind of statement to announce before this screen, when it differs from the one just heard. */
  cue?: ContentCategory;
  /** The kind of statement the listener heard last on this screen. */
  lastCategory?: ContentCategory;
}

/** Spoken before a statement of each kind; the same words as the labels on screen. */
export const CATEGORY_CUE: Record<ContentCategory, string> = {
  established: "The Qur'an states.",
  scholarly_interpretation: "Scholarly explanation.",
  scholarly_disagreement: "Scholars differ.",
  editorial_synthesis: "Our summary.",
  reflection: "Reflection.",
};

/** Spoken when a phase begins. Recitation needs no announcement. */
export const PHASE_CUE: Partial<Record<StoryPhase, string>> = {
  Translation: "The translation of the meaning.",
  Context: "Background.",
  Explanation: "Explanation.",
  "Key insights": "Key insights.",
  Takeaways: "Takeaways.",
  Misunderstandings: "Common misunderstandings.",
  Reflection: "To reflect on.",
};

/** Spoken before a Part that is not yet approved: the review banner, for listeners who aren't looking. */
export const STATUS_NOTICE: Partial<Record<PartStatus, string>> = {
  DRAFT: "This Part is an early draft and has not been reviewed.",
  AI_GENERATED: "This Part is an AI-assisted draft. It has not yet been checked by an editor or a scholar.",
  SOURCE_CHECKED: "This Part's sources have been checked, but it has not yet been reviewed by a scholar.",
  EDITOR_REVIEW: "This Part is in editorial review. It has not yet been reviewed by a scholar.",
  SCHOLAR_REVIEW: "This Part is being reviewed by a scholar.",
  NEEDS_REVISION: "This Part has been flagged for revision, and some of it may change.",
};

/** Takeaways and reflection are always our own words; their phase cue says so. */
const PHASE_NAMES_KIND: readonly StoryPhase[] = ["Takeaways", "Reflection"];

/** Running number of a verse in the whole Qur'an, from the surahs' ayah counts. */
export function verseNumber(surahs: Map<number, SurahInfo>, surah: number, ayah: number): number {
  let n = 0;
  for (let s = 1; s < surah; s++) {
    const info = surahs.get(s);
    if (!info) throw new Error(`No metadata for surah ${s}`);
    n += info.ayahs;
  }
  return n + ayah;
}

const stop = (s: string) => {
  const t = s.trim();
  return /[.!?…:;]["'’”)\]]*$/.test(t) ? t : `${t}.`;
};
const claimLines = (claim: Claim): string[] => [claim.text, ...(claim.views ?? []).map((v) => `${v.holder}: ${v.text}`)];

const REF = String.raw`(\d{1,3}):(\d{1,3})(?:\s*[–-]\s*(?:(\d{1,3}):)?(\d{1,3}))?`;
const REF_ONLY_PARENS = new RegExp(String.raw`\s*\((?:(?:\s*(?:see|also|cf\.|compare|and|[,;]))*\s*${REF})+\s*\)`, "gi");
const REF_IN_SENTENCE = new RegExp(String.raw`\b(verses?\s+)?${REF}`, "gi");

/** The honorific after the Prophet's name, said in words as English speakers say it aloud. */
const SALUTATION = "peace and blessings be upon him";

/**
 * How a screen's text is said aloud. Citations in brackets, like "(2:5)", are for readers and are not
 * read out (the screen still shows them); references within a sentence are spoken in words, relative
 * to the Part's own surah: "as 2:2 does" → "as verse 2 does", "15:87" → "surah 15, verse 87"; and the
 * honorific ﷺ is said in words. Nothing else changes: the narrator reads the Part's text, never new words.
 */
export function forSpeech(text: string, surah: number): string {
  return text
    .replace(/\s*ﷺ\s*([,.;:!?])/g, `, ${SALUTATION}$1`)
    .replace(/\s*ﷺ\s*/g, `, ${SALUTATION}, `)
    .replace(REF_ONLY_PARENS, "")
    .replace(REF_IN_SENTENCE, (match, _verseWord: string | undefined, s: string, a: string, s2: string | undefined, b: string | undefined, offset: number, whole: string) => {
      const before = whole.slice(0, offset).trimEnd();
      const startsSentence = before === "" || /[.!?]["'’”)]*$/.test(before);
      const own = Number(s) === surah;
      let words: string;
      if (s2 && s2 !== s) words = `surah ${s}, verse ${a}, to surah ${s2}, verse ${b}`;
      else if (b) words = own ? `verses ${a} to ${b}` : `surah ${s}, verses ${a} to ${b}`;
      else words = own ? `verse ${a}` : `surah ${s}, verse ${a}`;
      void match;
      return startsSentence ? words[0]!.toUpperCase() + words.slice(1) : words;
    })
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();
}

const spokenIn = (surah: number) => (lines: string[]) => lines.map((l) => stop(forSpeech(l, surah))).join(" ");

function mapValues<T>(record: Record<string, T>, f: (v: T) => string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(record)) {
    const s = f(v);
    if (s) out[k] = s;
  }
  return out;
}

/**
 * The Part as Story Mode screens, in the spec's order: recitation → translation → context →
 * explanation → insights → takeaways → misunderstandings → reflection. Only the Part's own,
 * reviewed text is used; nothing new is written for narration.
 */
export function buildStory(part: JourneyPart, verses: RawVerse[], surahs: Map<number, SurahInfo>): StorySegment[] {
  const segments: StorySegment[] = [];
  for (const v of verses) {
    const bismillah = mapValues(v.scripts, (s) => s.bismillah);
    segments.push({
      phase: "Recitation",
      section: "verses",
      arabic: mapValues(v.scripts, (s) => s.text),
      ...(Object.keys(bismillah).length ? { bismillah } : {}),
      surah: v.surah,
      ayah: v.ayah,
      verseNumber: verseNumber(surahs, v.surah, v.ayah),
      lines: [],
    });
  }
  for (const v of verses)
    // Footnote markers are dropped in Story Mode only; the reading view shows the notes in full.
    segments.push({
      phase: "Translation",
      section: "verses",
      translation: mapValues(v.translations, (t) => t.text.replace(/\[\d+\]/g, "").replace(/\s{2,}/g, " ").trim()),
      surah: v.surah,
      ayah: v.ayah,
      lines: [],
    });

  const spoken = spokenIn(part.surah);
  const add = (phase: StoryPhase, section: StorySection, claim: Claim) => {
    const lines = claimLines(claim);
    segments.push({ phase, section, category: claim.category, lines, speech: [{ say: spoken(lines) }], cue: claim.category, lastCategory: claim.category });
  };
  if (part.connectionToPrevious) add("Context", "previous", part.connectionToPrevious);
  part.context.forEach((c) => add("Context", "context", c));
  add("Explanation", "summary", part.summary);
  part.tafsirInsights.forEach((c) => add("Explanation", "scholars", c));
  part.keyInsights.forEach((c) => add("Key insights", "insights", c));
  const takeaways = part.takeaways.map((t) => t.text);
  segments.push({ phase: "Takeaways", section: "takeaways", category: "editorial_synthesis", lines: takeaways, speech: [{ say: spoken(takeaways) }] });
  part.commonMisunderstandings.forEach((m) => {
    const misreading = `A common misreading: ${m.misreading}`;
    segments.push({
      phase: "Misunderstandings",
      section: "misunderstandings",
      category: m.clarification.category,
      lines: [misreading, m.clarification.text],
      // The misreading is not the clarification's kind of statement: its cue comes between them.
      speech: [{ say: spoken([misreading]) }, { cue: m.clarification.category }, { say: spoken([m.clarification.text]) }],
      lastCategory: m.clarification.category,
    });
  });
  segments.push({ phase: "Reflection", section: "reflect", category: "reflection", lines: part.reflectionQuestions, speech: [{ say: spoken(part.reflectionQuestions) }] });

  for (const s of segments) if (PHASE_NAMES_KIND.includes(s.phase)) delete s.cue;
  return segments;
}

// ── The narrator ────────────────────────────────────────────────────────────────────────────

/** The voice the clips in apps/web/public/narration are recorded with (tools/narration). Changing it renames every clip. */
export const NARRATOR = { engine: "kokoro-82m-v1.0-fp32", voice: "am_michael" } as const;

/**
 * Respellings that make the narrator pronounce Arabic names and terms closely to the Arabic; each was
 * checked against the phonemes the synthesizer produces (e.g. "Allah" → /ɐlˈɑː/, not /ˈælə/).
 * Applied only when recording; the screen always shows the original spelling.
 */
const RESPELL: [RegExp, string][] = [
  [/\bTafheem-ul-Qur['’]an\b/g, "Tafheem ul Kur-aan"],
  [/\b[Aa]l-Qur['’]an\b/g, "al Kur-aan"],
  [/\bQur['’]anic\b/g, "Kur-aanic"],
  [/\bQur['’]an\b/g, "Kur-aan"],
  [/\b[Aa]l-Sa['’]di\b/g, "Assaadee"],
  [/\bSa['’]di\b/g, "Saadee"],
  [/\bAbdullah\b/g, "Abdul-laah"],
  [/\bAllah\b/g, "Alaah"],
  [/\bKathir\b/g, "Katheer"],
  [/\bAbbas\b/g, "Ab-baass"],
  [/\bMujahid\b/g, "Moo-jaa-hid"],
  [/\bQatadah\b/g, "Ka-taa-dah"],
  [/\b[Aa]l-Fatihah\b/g, "al Faa-tiha"],
  [/\bFatihah\b/g, "Faa-tiha"],
  [/\b[Aa]l-Aliyah\b/g, "al-Aaliya"],
  [/\bMadinah\b/g, "Ma-deenah"],
  [/\bMadinan\b/g, "Ma-deenan"],
  [/\bMas['’]ud\b/g, "Mas-ood"],
  [/\b[Aa]l-Suddi\b/g, "Assuddee"],
  [/\b[Aa]l-Tabari\b/g, "at-Taba-ree"],
  [/\b[Aa]l-Qurtubi\b/g, "al-Kurtubee"],
  [/\b[Aa]l-Bukhari\b/g, "al-Bukhaari"],
  [/\b[Aa]l-Rabi['’]?(?![\w-])/g, "ar-Ra-bee"],
  [/\bZayd\b/g, "Zaid"],
  [/\bUbayy\b/g, "Oobay"],
  [/\bIblis\b/g, "Ib-leess"],
  [/\bMa['’]arif\b/g, "Ma-aarif"],
  [/\b[Aa]l-Rahman\b/g, "ar-Rahmaan"],
  [/\bSa['’]id\b/g, "Sa-eed"],
  [/\bJubayr\b/g, "Jubair"],
  [/\bUmar\b/g, "Oomar"],
  [/\b[Aa]l-Baqarah\b/g, "al-Ba-ka-rah"],
  [/\bBaqarah\b/g, "Ba-ka-rah"],
  [/\bIshaq\b/g, "Is-haaq"],
  [/\b[Aa]l-Basri\b/g, "al-Basree"],
  [/\b[Aa]l-Tirmidhi\b/g, "at-Tirmizee"],
  [/\bHurayrah\b/g, "Hoo-rai-rah"],
  [/\bAta['’](?!\w)/g, "Ah-taa"],
  [/\b[Aa]l-Zuhri\b/g, "az-Zuhree"],
  [/\bSayyid\b/g, "Sai-yid"],
  [/\bAbul A['’]la\b/g, "Abul Aa-laa"],
  [/\bMaududi\b/g, "Maudoodee"],
  [/\bKa['’]b\b/g, "Kaab"],
  [/\bYa['’]qub\b/g, "Ya-koob"],
  [/\b[Aa]l-A['’]raf\b/g, "al-Aaraaf"],
  [/\bA['’]raf\b/g, "Aaraaf"],
  [/\bKufan\b/g, "Koofan"],
  [/\bKhazraj\b/g, "Khaz-raj"],
  [/\brahman\b/gi, "rahmaan"],
  [/\btaqwa\b/gi, "taqwaa"],
  [/\bzakah\b/gi, "za-kaah"],
  [/\bnifaq\b/gi, "nifaaq"],
  [/\bhadiths\b/gi, "ha-deeths"],
  [/\bhadith\b/gi, "ha-deeth"],
  [/\bsurahs\b/gi, "soorahs"],
  [/\bsurah\b/gi, "soorah"],
  [/\bkhalifah\b/gi, "kha-lee-fah"],
  [/\bsabi['’]un\b/gi, "saa-bee-oon"],
  [/\bsalwa\b/gi, "salwaa"],
  [/\bibadah\b/gi, "ee-baa-dah"],
  [/\bna['’]budu\b/gi, "na-budu"],
  [/\bnasta['’]in\b/gi, "nasta-een"],
  [/\bmuqatta['’]at\b/gi, "moo-kat-ta-aat"],
  [/\bla['’]allakum\b/gi, "la-allakum"],
  [/\bbari['’]ikum\b/gi, "baari-ikum"],
];

/** The text as the narrator is given it: Arabic names respelled for pronunciation. */
export function respell(text: string): string {
  let out = text;
  for (const [pattern, spelling] of RESPELL)
    out = out.replace(pattern, (m) => (m[0] === m[0]!.toUpperCase() && m[0] !== m[0]!.toLowerCase() ? spelling[0]!.toUpperCase() + spelling.slice(1) : spelling));
  return out;
}

/**
 * File name of the recorded clip for a text: a hash of the voice and the respelled text. Edit a Part
 * (or a respelling) and only the clips whose words changed need recording again.
 */
export function clipFile(text: string): string {
  return `${createHash("sha256").update(`${NARRATOR.engine}|${NARRATOR.voice}|${respell(text)}`).digest("hex").slice(0, 20)}.mp3`;
}

/** Every text the narrator reads in a story (cues and notices are in fixedNarration). */
export function narrationTexts(story: StorySegment[]): string[] {
  return story.flatMap((s) => (s.speech ?? []).flatMap((i) => ("say" in i ? [i.say] : [])));
}

/** The cues and review notices, recorded once for every Part. */
export function fixedNarration(): string[] {
  return [...Object.values(CATEGORY_CUE), ...Object.values(PHASE_CUE), ...Object.values(STATUS_NOTICE)];
}

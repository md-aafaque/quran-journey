import fs from "node:fs";
import path from "node:path";
import { buildStory as buildScreens, CATEGORY_CUE, clipFile, PHASE_CUE, STATUS_NOTICE, type StoryPhase, type StorySegment } from "@quran-journey/content";
import type { ContentCategory, JourneyPart, RawVerse } from "@quran-journey/schema";
import { getContent } from "./content";
import type { SectionId } from "./reading-prefs";

export type { SpeechItem, StoryPhase, StorySegment } from "@quran-journey/content";

/** Something the narrator says, with its recorded clip if one has been made; otherwise the device reads it aloud. */
export interface Spoken {
  text: string;
  clip: string | null;
}

/** Everything Story Mode needs for a Part (built at build time, on the server). */
export interface Story {
  segments: StorySegment[];
  /** The review status, said before anything else while a Part is not yet approved. */
  notice: Spoken | null;
  cues: { phase: Partial<Record<StoryPhase, Spoken>>; category: Record<ContentCategory, Spoken> };
}

// Story Mode's sections must be the reader's section ids, so it can follow their depth.
const sectionsMatch: StorySegment["section"] extends SectionId ? true : never = true;
void sectionsMatch;

const CLIPS = path.join(process.cwd(), "public", "narration");
let recorded: Set<string> | null = null;

/** The URL of a text's recorded clip (tools/narration), if it has been recorded. */
function clip(text: string): string | null {
  recorded ??= new Set(fs.existsSync(CLIPS) ? fs.readdirSync(CLIPS) : []);
  const file = clipFile(text);
  return recorded.has(file) ? `/narration/${file}` : null;
}
const spoken = (text: string): Spoken => ({ text, clip: clip(text) });

export function buildStory(part: JourneyPart, verses: RawVerse[]): Story {
  if (process.env.NODE_ENV !== "production") recorded = null; // pick up clips recorded while `pnpm dev` runs
  const segments = buildScreens(part, verses, getContent().surahs).map((s) =>
    s.speech ? { ...s, speech: s.speech.map((item) => ("say" in item ? { say: item.say, clip: clip(item.say) } : item)) } : s,
  );
  const notice = STATUS_NOTICE[part.status];
  return {
    segments,
    notice: notice ? spoken(notice) : null,
    cues: {
      phase: Object.fromEntries(Object.entries(PHASE_CUE).map(([phase, text]) => [phase, spoken(text!)])),
      category: Object.fromEntries(Object.entries(CATEGORY_CUE).map(([category, text]) => [category, spoken(text)])) as Record<ContentCategory, Spoken>,
    },
  };
}

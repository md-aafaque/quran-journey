import { buildStory, loadContent } from "@quran-journey/content";
import { describe, expect, it } from "vitest";
import { cuesBefore, pickVoice, readingMs, recitationUrl, speechChunks } from "./listen";
import { DEPTH_IDS, inDepth, normalizePrefs } from "./reading-prefs";

const content = loadContent();
const stories = content.parts.map((p) => buildStory(p, content.verses(p.surah, p.startAyah, p.endAyah), content.surahs));

describe("Listen & Understand", () => {
  it("streams each verse from the recitation CDN by its running number", () => {
    expect(recitationUrl({ id: "ar.mahermuaiqly", name: "Maher al-Muaiqly", bitrate: 64 }, 8)).toBe(
      "https://cdn.islamic.network/quran/audio/64/ar.mahermuaiqly/8.mp3",
    );
  });

  it("always tells the listener what kind of statement they are hearing, at every depth", () => {
    for (const story of stories)
      for (const depth of DEPTH_IDS) {
        const list = story.filter((s) => inDepth(s.section, depth));
        let heard: string | undefined; // the kind of statement last announced
        list.forEach((s, i) => {
          const cues = cuesBefore(list, i);
          if (i === 0 || list[i - 1]!.phase !== s.phase) {
            expect(cues.phase).toBe(s.phase);
            heard = undefined;
          } else expect(cues.phase).toBeUndefined();
          if (cues.category) heard = cues.category;
          if (s.cue) expect(heard, `${s.phase}: ${s.lines[0]}`).toBe(s.cue);
          for (const item of s.speech ?? []) if ("cue" in item) heard = item.cue;
          if (s.lastCategory) heard = s.lastCategory;
        });
      }
  });

  it("does not repeat the same announcement before consecutive statements of one kind", () => {
    const insights = stories.flatMap((story) => story.filter((s) => s.phase === "Key insights"));
    const runs = insights.filter((s, i) => i > 0 && insights[i - 1]!.cue === s.cue && insights[i - 1]!.phase === s.phase);
    expect(runs.length).toBeGreaterThan(0);
    for (const story of stories)
      story.forEach((s, i) => {
        const prev = story[i - 1];
        if (prev && prev.phase === s.phase && prev.lastCategory === s.cue) expect(cuesBefore(story, i).category).toBeUndefined();
      });
  });

  it("splits long text for device voices at sentence ends", () => {
    const text = "One sentence here. ".repeat(30).trim();
    const chunks = speechChunks(text, 100);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((c) => c.length <= 100 && /\.$/.test(c))).toBe(true);
    expect(chunks.join(" ")).toBe(text);
  });

  it("prefers natural voices in the right language, and has none for a missing one", () => {
    const voice = (name: string, lang: string, localService = true) => ({ name, lang, localService, default: false, voiceURI: name }) as SpeechSynthesisVoice;
    const voices = [voice("Basic English", "en-US"), voice("Microsoft Aria Online (Natural)", "en-US", false), voice("Lekha", "hi-IN")];
    expect(pickVoice(voices, "en")?.name).toBe("Microsoft Aria Online (Natural)");
    expect(pickVoice(voices, "hi")?.name).toBe("Lekha");
    expect(pickVoice(voices, "ur")).toBeNull();
  });

  it("gives silent screens a sensible reading time", () => {
    expect(readingMs(1, true)).toBe(5000);
    expect(readingMs(10_000, false)).toBe(45000);
  });

  it("keeps listening preferences valid", () => {
    expect(normalizePrefs({ reciter: "ar.alafasy", listenRate: 1.25 })).toMatchObject({ reciter: "ar.alafasy", listenRate: 1.25 });
    expect(normalizePrefs({ reciter: "ar.unknown", listenRate: 9 }, { reciters: ["ar.alafasy"] })).toMatchObject({ reciter: null, listenRate: 1 });
    expect(normalizePrefs({})).toMatchObject({ reciter: null, listenRate: 1 });
  });
});

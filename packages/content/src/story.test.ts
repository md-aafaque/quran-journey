import { describe, expect, it } from "vitest";
import { buildStory, CATEGORY_CUE, clipFile, fixedNarration, forSpeech, loadContent, narrationTexts, respell, verseNumber } from "./index";

const content = loadContent();
const stories = content.parts.map((p) => ({ part: p, story: buildStory(p, content.verses(p.surah, p.startAyah, p.endAyah), content.surahs) }));
const allSaid = stories.flatMap(({ story }) => narrationTexts(story));

describe("Story Mode screens", () => {
  it("numbers verses as recitation sources do", () => {
    expect(verseNumber(content.surahs, 1, 1)).toBe(1);
    expect(verseNumber(content.surahs, 2, 1)).toBe(8);
    expect(verseNumber(content.surahs, 2, 66)).toBe(73);
    expect(verseNumber(content.surahs, 3, 1)).toBe(294);
  });

  it("recites and translates every verse of the Part, in order", () => {
    for (const { part, story } of stories) {
      const count = part.endAyah - part.startAyah + 1;
      const recitation = story.filter((s) => s.phase === "Recitation");
      expect(recitation.map((s) => s.ayah)).toEqual(Array.from({ length: count }, (_, i) => part.startAyah + i));
      expect(recitation.every((s) => s.verseNumber && !s.speech)).toBe(true);
      expect(story.filter((s) => s.phase === "Translation")).toHaveLength(count);
    }
  });

  it("never gives the narrator the Qur'an or a translation to read", () => {
    const translations = new Set(content.parts.flatMap((p) => content.verses(p.surah, p.startAyah, p.endAyah).flatMap((v) => Object.values(v.translations).map((t) => t.text))));
    for (const text of allSaid) {
      expect(text, text).not.toMatch(/[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿]/); // no Arabic script
      expect(translations.has(text)).toBe(false);
    }
    for (const { story } of stories)
      for (const s of story) if (s.phase === "Recitation" || s.phase === "Translation") expect(s.speech).toBeUndefined();
  });

  it("leaves no verse reference for the synthesizer to read as a time", () => {
    for (const text of allSaid) {
      expect(text, text).not.toMatch(/\d+:\d+/);
      expect(text, text).not.toMatch(/\(\s*(see\s+)?verses?\s+\d/i);
    }
  });

  it("names the kind of every statement it narrates", () => {
    for (const { story } of stories)
      for (const s of story) {
        if (!s.speech) continue;
        if (s.phase === "Takeaways" || s.phase === "Reflection") expect(s.cue).toBeUndefined(); // the phase cue says it
        else if (s.phase === "Misunderstandings") expect(s.speech.some((i) => "cue" in i)).toBe(true); // between misreading and clarification
        else expect(s.cue).toBe(s.category);
      }
  });
});

describe("spoken references", () => {
  it("drops citations in brackets and speaks the rest in words", () => {
    expect(forSpeech("It speaks of it (1:1–4).", 1)).toBe("It speaks of it.");
    expect(forSpeech("Maududi reads 2:2–4 as a list (2:2; see also 2:5).", 2)).toBe("Maududi reads verses 2 to 4 as a list.");
    expect(forSpeech("pointing to 15:87, which", 2)).toBe("pointing to surah 15, verse 87, which");
    expect(forSpeech("2:29 mentions the earth.", 2)).toBe("Verse 29 mentions the earth.");
    expect(forSpeech("read with verses 2:21–22 in mind", 2)).toBe("read with verses 21 to 22 in mind");
    expect(forSpeech("in 24:39–40", 2)).toBe("in surah 24, verses 39 to 40");
  });

  it("says the honorific after the Prophet's name in words", () => {
    expect(forSpeech("following the Prophet ﷺ and his two successors", 1)).toBe("following the Prophet, peace and blessings be upon him, and his two successors");
    expect(forSpeech("as the Prophet ﷺ said.", 1)).toBe("as the Prophet, peace and blessings be upon him, said.");
    expect(forSpeech("the Prophet ﷺ.", 1)).toBe("the Prophet, peace and blessings be upon him.");
  });
});

describe("the narrator's voice", () => {
  it("respells Arabic names for pronunciation, keeping capitals", () => {
    expect(respell("Allah's guidance in the Qur'an")).toBe("Alaah's guidance in the Kur-aan");
    expect(respell("Al-Sa'di and Ibn Kathir")).toBe("Assaadee and Ibn Katheer");
    expect(respell("Surah after surah")).toBe("Soorah after soorah");
    expect(respell("Tafheem-ul-Qur'an")).toBe("Tafheem ul Kur-aan");
    expect(respell("The Allahabad road")).toBe("The Allahabad road"); // whole words only
  });

  it("names clips by voice and words, so only changed text is recorded again", () => {
    const a = clipFile("Our summary.");
    expect(a).toMatch(/^[0-9a-f]{20}\.mp3$/);
    expect(clipFile("Our summary.")).toBe(a);
    expect(clipFile("Our summary!")).not.toBe(a);
  });

  it("has a clip name for every cue, and the cues match the on-screen labels", () => {
    expect(CATEGORY_CUE.scholarly_interpretation).toBe("Scholarly explanation.");
    const fixed = fixedNarration();
    expect(new Set(fixed.map(clipFile)).size).toBe(fixed.length);
  });
});

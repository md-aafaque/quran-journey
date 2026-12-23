import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { contentDir, loadContent, sha256, validateContent } from "@quran-journey/content";
import { checkDraft, draftPart, gatherMaterials, planPart, type Reply } from "./draft";
import { materialsMessage } from "./prompt";
import type { TafsirText } from "./tafsir";

// Real sentences from the two tafsirs (Tafsir Center for Quranic Studies, tafsir.net, CC BY 4.0).
const TAFSIR: TafsirText[] = [
  {
    work: "tafsir-ibn-kathir", surah: 2, from: 68, to: 68,
    text: "أخبر تعالى عن تعنت بني إسرائيل، وكثرة سؤالهم لرسولهم؛ ولهذا لما ضيقوا على أنفسهم ضيق (الله) عليهم، ولو أنهم ذبحوا أي بقرة كانت لوقعت الموقع عنهم، كما قال ابن عباس، وعبيدة وغير واحد",
  },
  {
    work: "tafsir-ibn-kathir", surah: 2, from: 71, to: 71,
    text: "{فَذَبَحُوهَا وَمَا كَادُوا يَفْعَلُونَ} قال الضحاك عن ابن عباس: كادوا أن لا يفعلوا، ولم يكن ذلك الذي أرادوا؛ لأنهم أرادوا ألا يذبحوها.\nوقال محمد بن كعب، ومحمد بن قيس: فذبحوها وما كادوا يفعلون لكثرة ثمنها. وفي هذا نظر؛ لأن كثرة الثمن لم يثبت إلا من نقل بني إسرائيل",
  },
  {
    work: "tafsir-al-tabari", surah: 2, from: 67, to: 67,
    text: "ولا يَنْبَغِى أن يَكونَ مِن أنْبياءِ اللهِ -فيما أخْبَرَتْ عن اللهِ مِن أمرٍ أو نهيٍ- هُزُؤٌ أو لعبٌ",
  },
];

const temporary: string[] = [];
const newFolder = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "drafting-"));
  temporary.push(dir);
  return dir;
};
afterAll(() => temporary.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

/** A copy of content/ with its first ten Parts, so 2:67-73 comes next however long the journey has become. */
function tenParts() {
  const dir = newFolder();
  fs.cpSync(contentDir(), dir, { recursive: true });
  const file = path.join(dir, "journey.json");
  const journey = JSON.parse(fs.readFileSync(file, "utf8")) as { parts: string[] };
  fs.writeFileSync(file, JSON.stringify({ ...journey, parts: journey.parts.slice(0, 10) }));
  fs.readdirSync(path.join(dir, "parts")).slice(10).forEach((name) => fs.rmSync(path.join(dir, "parts", name)));
  return loadContent(dir);
}

const content = tenParts();
const plan = planPart(content, "2:67-73");
const { materials, sources } = gatherMaterials(content, plan, TAFSIR);

// A draft as the model writes it: every field present, null where there is nothing to say.
const quran = (locator: string, excerpt: string | null = null) => ({ work: "quran", excerpt, note: null, locator });
const tafsir = (work: string, locator: string, excerpt: string | null) => ({ work, excerpt, note: null as string | null, locator });
const claim = (id: string, category: string, text: string, claimSources: object[], more: object = {}) => ({
  id, category, text, sources: claimSources, views: null, sensitive: null, ...more,
});
const ENOUGH = tafsir("tafsir-ibn-kathir", "on 2:68", "ولو أنهم ذبحوا أي بقرة كانت لوقعت الموقع عنهم كما قال ابن عباس");
const insight = (source: object, more: object = {}) =>
  claim("any-cow-would-do", "scholarly_interpretation", "Ibn Kathir explains that any cow would have been enough: they made it hard for themselves with their questions.", [source], more);

const goodDraft = () => ({
  title: "The Cow They Almost Didn't Slaughter",
  subtitle: null as string | null,
  learningObjectives: ["Know the command given through Moses, and how the people answered it."],
  connectionToPrevious: claim("previous-a-way-around", "editorial_synthesis", "The Sabbath-breakers looked for a way around a command. Here another command is met with question after question.", [quran("2:65-67")]),
  context: [] as object[],
  summary: claim("summary", "editorial_synthesis", "Moses tells his people that Allah commands them to slaughter a cow (2:67). They ask what kind, what colour, and which one, and almost don't do it (2:68–71).", [quran("2:67-73")]),
  tafsirInsights: [
    insight(ENOUGH),
    claim("why-almost-not", "scholarly_disagreement", "Why did they almost not do it (2:71)?", [], {
      views: [
        { holder: "Ibn 'Abbas (through al-Dahhak)", text: "They did not want to slaughter it.", sources: [tafsir("tafsir-ibn-kathir", "on 2:71", "كادوا أن لا يفعلوا، ولم يكن ذلك الذي أرادوا")] },
        { holder: "Muhammad ibn Ka'b and Muhammad ibn Qays", text: "Its price was very high.", sources: [tafsir("tafsir-ibn-kathir", "on 2:71", "وما كادوا يفعلون لكثرة ثمنها")] },
      ],
      sensitive: ["historical"],
    }),
  ],
  keyInsights: [] as object[],
  commonMisunderstandings: [] as object[],
  takeaways: [
    claim("takeaway-act", "editorial_synthesis", "When a command is clear, act on it.", [quran("2:68")]),
    claim("takeaway-mockery", "established", "Moses sought refuge in Allah from being ignorant (2:67).", [quran("2:67")]),
    claim("takeaway-hidden", "established", "Allah brings out what people hide (2:72).", [quran("2:72")]),
  ],
  reflectionQuestions: ["Which clear command do you keep asking questions about?"],
  connectionToNext: claim("next-hard-hearts", "editorial_synthesis", "After this sign their hearts became hard, like stones or harder (2:74).", [quran("2:74")]),
  segmentationRationale: {
    text: "The story of the cow runs from the command (2:67) to the sign it led to (2:73), across the edge of two rukus.",
    basis: "editorial",
    sources: [{ work: "ruku-divisions", excerpt: null, note: null, locator: "Al-Baqarah, ruku 8 (2:62–71)" }],
  },
});

const check = (draft: unknown) => checkDraft(content, plan, sources, { text: JSON.stringify(draft), model: "test-model" });
const withInsight = (source: object, more?: object) => ({ ...goodDraft(), tafsirInsights: [insight(source, more)] });

/** A stand-in for the model that gives these answers in turn, repeating the last one. */
function standIn(...answers: Array<object | Partial<Reply>>) {
  const asked: string[] = [];
  const ask = (message: string): Promise<Reply> => {
    asked.push(message);
    const answer = answers[Math.min(asked.length, answers.length) - 1]!;
    const reply = "stopped" in answer ? answer : { text: JSON.stringify(answer) };
    return Promise.resolve({ model: "test-model", seconds: 60, tokensIn: 50_000, tokensOut: 20_000, dollars: 0.6, ...reply });
  };
  return { ask, asked };
}

async function run(model: ReturnType<typeof standIn>, maxAttempts = 3) {
  const own = tenParts();
  const runDir = newFolder();
  const files = () => Object.fromEntries((fs.readdirSync(own.dir, { recursive: true }) as string[]).filter((f) => fs.statSync(path.join(own.dir, f)).isFile()).map((f) => [f, sha256(fs.readFileSync(path.join(own.dir, f)))]));
  const before = files();
  const result = await draftPart({ content: own, plan, sources, message: materialsMessage(materials), ask: model.ask, maxAttempts, runDir });
  return { ...result, dir: own.dir, before, after: files(), report: fs.readFileSync(path.join(runDir, "report.md"), "utf8"), kept: fs.readdirSync(runDir).sort() };
}

describe("planning the next Part", () => {
  it("numbers and names it after the Part before", () => {
    expect(plan).toMatchObject({ id: "part-0011", partNumber: 11, heading: "Al-Baqarah 2:67–73", file: "0011-al-baqarah-2-67-73.json" });
  });

  it("refuses a range that skips or repeats verses, or that doesn't exist", () => {
    expect(() => planPart(content, "2:68-73")).toThrow("must start at 2:67");
    expect(() => planPart(content, "2:66-73")).toThrow("must start at 2:67");
    expect(() => planPart(content, "2:67-287")).toThrow("not a range of verses");
    expect(() => planPart(content, "the cow")).toThrow("not a range of verses");
  });
});

describe("what the model may read", () => {
  it("gets the verses, the ruku edges and the previous Part's closing link", () => {
    const message = materialsMessage(materials);
    expect(materials.passage.map((v) => v.key)).toEqual(["2:67", "2:68", "2:69", "2:70", "2:71", "2:72", "2:73"]);
    expect(materials.following.map((v) => v.key)).toEqual(["2:74", "2:75", "2:76", "2:77", "2:78", "2:79", "2:80", "2:81", "2:82"]);
    expect(materials.rukus).toEqual(["Al-Baqarah, ruku 8 (2:62–71)", "Al-Baqarah, ruku 9 (2:72–82)"]);
    expect(message).toContain(plan.previous.connectionToNext!.text);
    expect(message).toContain(TAFSIR[0]!.text);
  });

  it("never gets the text of a copyrighted work", () => {
    expect(() => gatherMaterials(content, plan, [{ ...TAFSIR[0]!, work: "tafsir-al-sadi" }])).toThrow("tafsir-al-sadi is not a public-domain work");
  });
});

describe("checking a draft", () => {
  it("accepts a sound one, and keeps the tafsir's own characters in the excerpts", () => {
    const { part, problems } = check(goodDraft());
    expect(problems).toEqual([]);
    expect(part!.tafsirInsights[0]!.sources).toEqual([
      { work: "tafsir-ibn-kathir", locator: "on 2:68", excerpt: "ولو أنهم ذبحوا أي بقرة كانت لوقعت الموقع عنهم، كما قال ابن عباس" },
    ]);
    expect(part!.subtitle).toBeUndefined();
  });

  it.each<[string, object, string]>([
    ["an invented quote", withInsight({ ...ENOUGH, excerpt: "وقد كانت هذه البقرة أجمل بقرة في الأرض" }), "is not in tafsir-ibn-kathir on 2:68"],
    ["a quote with words left out", withInsight({ ...ENOUGH, excerpt: "أخبر تعالى عن تعنت بني إسرائيل … ولو أنهم ذبحوا أي بقرة" }), "Copy one unbroken run of words"],
    ["a quote from another verse", withInsight({ ...ENOUGH, locator: "on 2:71" }), "is in tafsir-ibn-kathir on 2:68, not in tafsir-ibn-kathir on 2:71"],
    ["a quote of the verse instead of the scholar", withInsight({ ...ENOUGH, locator: "on 2:71", excerpt: "فذبحوها وما كادوا يفعلون" }), "Quote the scholar's own words"],
    ["a tafsir without a quote", withInsight({ ...ENOUGH, excerpt: null }), "at least four words in a row"],
    ["a tafsir on a verse outside the passage", withInsight({ ...ENOUGH, locator: "on 2:102" }), "Use one of: on 2:68, on 2:71"],
    ["a copyrighted work", withInsight({ ...ENOUGH, work: "tafsir-al-sadi" }), 'you were not given "tafsir-al-sadi"'],
    ["a claim without a source", { ...goodDraft(), keyInsights: [claim("no-source", "editorial_synthesis", "The people were tired.", [])] }, "must cite what it synthesizes"],
    ["a Part that takes too long to read", { ...goodDraft(), context: [claim("long", "editorial_synthesis", "word ".repeat(13_000), [quran("2:67")])] }, "and 60 is the limit"],
    ["another verse without its words", { ...goodDraft(), context: [claim("heifer", "established", "Allah asks for no more than a soul can bear (2:286).", [quran("2:286")])] }, "2:286 is not one of the verses you were given"],
    ["another verse with the wrong words", { ...goodDraft(), context: [claim("heifer", "established", "Allah asks for no more than a soul can bear.", [quran("2:285", "لا يكلف الله نفسا إلا وسعها")])] }, "2:285 is not one of the verses you were given"],
  ])("rejects %s", (_what, draft, problem) => {
    const result = check(draft);
    expect(result.part).toBeUndefined();
    expect(result.problems.join("\n")).toContain(problem);
  });

  it("accepts another verse when its words confirm it, without copying them into the Part", () => {
    const bears = claim("no-more-than-it-can-bear", "established", "Allah asks for no more than a soul can bear (2:286).", [quran("2:286", "لا يكلف الله نفسا إلا وسعها")]);
    const { part, problems } = check({ ...goodDraft(), context: [bears] });
    expect(problems).toEqual([]);
    expect(part!.context[0]!.sources).toEqual([{ work: "quran", locator: "2:286" }]);
  });

  it("never lets the model set a status, a reviewer or its own place in the journey", () => {
    for (const field of [{ status: "PUBLISHED" }, { review: { history: [] } }, { partNumber: 1 }]) {
      const result = check({ ...goodDraft(), ...field });
      expect(result.part).toBeUndefined();
      expect(result.problems).toEqual([`Unrecognized key: "${Object.keys(field)[0]}"`]);
    }
  });

  it("lists all the problems at once", () => {
    const draft = { ...withInsight({ ...ENOUGH, excerpt: null }), title: "x", takeaways: [] };
    const { problems } = check(draft);
    expect(problems.map((p) => p.split(":")[0])).toEqual(["tafsirInsights[0].sources[0]", "title", "takeaways"]);
  });
});

describe("drafting", () => {
  it("adds a draft that passes to the journey, as AI_GENERATED by the model that wrote it", async () => {
    const { attempts, dir } = await run(standIn(goodDraft()));
    expect(attempts).toHaveLength(1);
    const saved = loadContent(dir);
    expect(validateContent(saved).filter((i) => i.level === "error")).toEqual([]);
    expect(saved.journey.parts.at(-1)).toBe("part-0011");
    const part = saved.parts.at(-1)!;
    expect(part).toMatchObject({ id: "part-0011", surah: 2, startAyah: 67, endAyah: 73, status: "AI_GENERATED" });
    expect(part.review.generatedBy).toContain("test-model");
    expect(part.review.history).toMatchObject([{ by: "test-model", actor: "ai", from: null, to: "AI_GENERATED" }]);
  });

  it("sends the problems back and saves the corrected draft", async () => {
    const model = standIn(withInsight({ ...ENOUGH, excerpt: null }), goodDraft());
    const { part, attempts } = await run(model);
    expect(part?.id).toBe("part-0011");
    expect(attempts.map((a) => a.problems.length)).toEqual([1, 0]);
    expect(model.asked[1]).toContain(attempts[0]!.problems[0]);
  });

  it("stops after the last attempt, leaves content/ untouched and reports every problem", async () => {
    const model = standIn(withInsight({ ...ENOUGH, excerpt: null }), withInsight({ ...ENOUGH, work: "tafsir-al-sadi" }));
    const { part, attempts, before, after, report, kept } = await run(model, 3);
    expect(part).toBeUndefined();
    expect(model.asked).toHaveLength(3);
    expect(after).toEqual(before);
    expect(kept).toEqual(["attempt-1.json", "attempt-2.json", "attempt-3.json", "report.md"]);
    expect(report).toContain("Not written: no draft has passed every check.");
    expect(report).toContain("3 attempts, 180 s, $1.80");
    for (const { problems } of attempts) expect(report).toContain(problems[0]);
  });

  it("sends the same message again after an unfinished answer", async () => {
    const model = standIn({ stopped: "the model stopped without a complete answer (max_tokens)." }, goodDraft());
    const { part } = await run(model);
    expect(part?.id).toBe("part-0011");
    expect(model.asked[1]).toBe(model.asked[0]);
  });

  it("doesn't ask again when the model refuses", async () => {
    const model = standIn({ stopped: "the model stopped without a complete answer (refusal).", refused: true });
    const { part, before, after } = await run(model);
    expect(part).toBeUndefined();
    expect(model.asked).toHaveLength(1);
    expect(after).toEqual(before);
  });
});

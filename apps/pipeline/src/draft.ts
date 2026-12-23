/**
 * Drafts the next Part: plans it, gathers what the model may read, checks every answer, and saves only a
 * draft that passes. Which model answers is up to the caller (claude.ts), so tests use a stand-in.
 */
import fs from "node:fs";
import path from "node:path";
import {
  estimateMinutes,
  findDataset,
  parseTanzilQuranXml,
  parseVerseLocator,
  validateContent,
  type LoadedContent,
} from "@quran-journey/content";
import { surahName } from "@quran-journey/content/surah-names";
import { JourneyPart, PartDraft } from "@quran-journey/schema";
import type { z } from "zod";
import { checkCitations, type Sources } from "./citations";
import { correctionMessage, type Materials, type Verse } from "./prompt";
import type { TafsirText } from "./tafsir";

/** Standard modern spelling, like the verses quoted in the tafsirs. */
const SCRIPT_FOR_MODEL = "tanzil-simple";

export interface Plan {
  id: string;
  partNumber: number;
  surah: number;
  startAyah: number;
  endAyah: number;
  /** e.g. "Al-Baqarah 2:67–73". */
  heading: string;
  /** File name in content/parts. */
  file: string;
  previous: JourneyPart;
}

/** One answer from the model, and what it took. */
export interface Reply {
  /** Missing when the model stopped before it finished an answer. */
  text?: string;
  /** Why there is no text. */
  stopped?: string;
  /** The model declined, so asking again is pointless. */
  refused?: boolean;
  /** The exact model that answered. */
  model: string;
  seconds: number;
  tokensIn: number;
  tokensOut: number;
  dollars: number;
}

/** Sends the next message of one conversation. */
export type Ask = (message: string) => Promise<Reply>;

export type Attempt = Reply & { problems: string[] };

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

function verseAfter(content: LoadedContent, surah: number, ayah: number): { surah: number; ayah: number } | undefined {
  if (ayah < (content.surahs.get(surah)?.ayahs ?? 0)) return { surah, ayah: ayah + 1 };
  return content.surahs.has(surah + 1) ? { surah: surah + 1, ayah: 1 } : undefined;
}

function rukusOf(content: LoadedContent, surah: number): { number: number; from: number; to: number }[] {
  const starts = [...content.rukuStarts]
    .map((key) => key.split(":").map(Number))
    .filter(([s]) => s === surah)
    .map(([, ayah]) => ayah!)
    .sort((a, b) => a - b);
  return starts.map((from, i) => ({ number: i + 1, from, to: (starts[i + 1] ?? content.surahs.get(surah)!.ayahs + 1) - 1 }));
}

/** Works out the next Part for a range like "2:67-73". Throws if the journey can't take it, before any money is spent. */
export function planPart(content: LoadedContent, locator: string): Plan {
  const broken = validateContent(content).find((i) => i.level === "error");
  if (broken) throw new Error(`Fix the existing content first (run \`pnpm schema:validate\`). ${broken.where}: ${broken.message}`);

  const verses = parseVerseLocator(locator);
  const surah = verses && content.surahs.get(verses.surah);
  if (!verses || !surah || verses.to > surah.ayahs) throw new Error(`"${locator}" is not a range of verses. Write it like 2:67-73.`);

  const previous = content.parts.find((p) => p.id === content.journey.parts.at(-1))!;
  const next = verseAfter(content, previous.surah, previous.endAyah);
  if (verses.surah !== next?.surah || verses.from !== next.ayah)
    throw new Error(
      `${locator} doesn't follow Part ${previous.partNumber}, which ends at ${previous.surah}:${previous.endAyah}. ` +
        (next ? `The next Part must start at ${next.surah}:${next.ayah}, so that no verse is skipped or repeated.` : "The journey is complete."),
    );
  if (!previous.connectionToNext) throw new Error(`Part ${previous.partNumber} needs a connectionToNext before another Part can follow it.`);

  const missing = [...content.journey.scripts, ...content.journey.translations]
    .map((d) => d.dataset)
    .filter((id) => range(verses.from, verses.to).some((ayah) => !content.coverage(id, verses.surah, ayah)));
  if (missing.length) throw new Error(`Surah ${verses.surah} isn't downloaded for ${missing.join(", ")}. Run \`pnpm raw:fetch --suras=${verses.surah}\`.`);

  const partNumber = previous.partNumber + 1;
  const number = String(partNumber).padStart(4, "0");
  const id = `part-${number}`;
  if (content.parts.some((p) => p.id === id)) throw new Error(`content/parts already has a file for ${id} that journey.json doesn't list. List it or remove it first.`);

  const name = surahName(verses.surah, surah.tname);
  const ayahs = verses.to > verses.from ? [verses.from, verses.to] : [verses.from];
  return {
    id,
    partNumber,
    surah: verses.surah,
    startAyah: verses.from,
    endAyah: verses.to,
    heading: `${name} ${verses.surah}:${ayahs.join("–")}`,
    file: `${[number, name.toLowerCase().replace(/[^a-z]+/g, "-"), verses.surah, ...ayahs].join("-")}.json`,
    previous,
  };
}

/** What the model gets to read, and what its citations are checked against. */
export function gatherMaterials(content: LoadedContent, plan: Plan, tafsir: TafsirText[]): { materials: Materials; sources: Sources } {
  for (const work of new Set(tafsir.map((t) => t.work)))
    if (content.works.get(work)?.rights !== "public_domain") throw new Error(`${work} is not a public-domain work, so its text must not be sent to a model.`);

  const script = (dataset: string) =>
    parseTanzilQuranXml(fs.readFileSync(path.join(content.dir, "raw", findDataset(content.manifest, dataset).files[0]!.path), "utf8"));
  const arabic = script(SCRIPT_FOR_MODEL);
  const take = (surah: number, from: number, to: number): Verse[] =>
    range(from, to).map((ayah) => ({ key: `${surah}:${ayah}`, text: arabic.get(`${surah}:${ayah}`)!.text }));

  const { previous } = plan;
  const next = verseAfter(content, plan.surah, plan.endAyah);
  const materials: Materials = {
    heading: plan.heading,
    passage: take(plan.surah, plan.startAyah, plan.endAyah),
    previous: {
      partNumber: previous.partNumber,
      title: previous.title,
      closingLink: previous.connectionToNext!.text,
      verses: take(previous.surah, previous.startAyah, previous.endAyah),
    },
    // To the end of the ruku that comes next, enough to say where the passage leads.
    following: next ? take(next.surah, next.ayah, rukusOf(content, next.surah).find((r) => r.to >= next.ayah)!.to) : [],
    rukus: rukusOf(content, plan.surah)
      .filter((r) => r.from <= plan.endAyah && r.to >= plan.startAyah)
      .map((r) => `${surahName(plan.surah, content.surahs.get(plan.surah)?.tname)}, ruku ${r.number} (${plan.surah}:${r.from}–${r.to})`),
    tafsir,
  };
  return {
    materials,
    sources: {
      tafsir,
      givenVerses: new Set([...materials.passage, ...materials.previous.verses, ...materials.following].map((v) => v.key)),
      quran: content.journey.scripts.map((s) => script(s.dataset)),
    },
  };
}

/** Zod's issues as "path: message" lines. */
function explain(error: z.ZodError): string[] {
  return error.issues.map((issue) => {
    const at = issue.path.reduce<string>((so, key) => (typeof key === "number" ? `${so}[${key}]` : so ? `${so}.${String(key)}` : String(key)), "");
    return at ? `${at}: ${issue.message}` : issue.message;
  });
}

/** Returns the finished Part, or everything that is wrong with the answer. */
export function checkDraft(
  content: LoadedContent,
  plan: Plan,
  sources: Sources,
  answer: { text: string; model: string },
  now = new Date(),
): { part?: JourneyPart; problems: string[] } {
  let draft: unknown;
  try {
    // The model writes null where a field doesn't apply; the schema leaves such fields out.
    draft = JSON.parse(answer.text, (_key, value: unknown) => value ?? undefined);
  } catch {
    return { problems: ["the answer is not valid JSON."] };
  }

  const problems = checkCitations(draft, sources);
  const fields = PartDraft.safeParse(draft);
  if (!fields.success) problems.push(...explain(fields.error));

  // Only the pipeline sets these. Whatever the model says, the status is AI_GENERATED and the actor is "ai".
  const whole = JourneyPart.safeParse({
    ...(draft as object),
    schemaVersion: 1,
    id: plan.id,
    partNumber: plan.partNumber,
    surah: plan.surah,
    startAyah: plan.startAyah,
    endAyah: plan.endAyah,
    estimatedMinutes: 1, // replaced below, once there is a text to measure
    audioScript: null,
    status: "AI_GENERATED",
    review: {
      generatedBy: `${answer.model} (pnpm pipeline:generate)`,
      history: [
        {
          at: now.toISOString(),
          by: answer.model,
          actor: "ai",
          from: null,
          to: "AI_GENERATED",
          note: "Drafted from the Arabic text of Ibn Kathir and al-Tabari (Tafsir Center dataset). A program found every tafsir excerpt in that text. Not yet reviewed by a human.",
        },
      ],
    },
  });
  if (!whole.success) return { problems: [...new Set([...problems, ...explain(whole.error)])] };

  const estimatedMinutes = estimateMinutes(whole.data, content);
  const longest = JourneyPart.shape.estimatedMinutes.maxValue ?? Infinity;
  if (estimatedMinutes > longest) problems.push(`the Part takes about ${estimatedMinutes} minutes to read, and ${longest} is the limit. Make it shorter.`);
  const part = { ...whole.data, estimatedMinutes };
  const withPart = { ...content, journey: { ...content.journey, parts: [...content.journey.parts, part.id] }, parts: [...content.parts, part] };
  for (const issue of validateContent(withPart)) if (issue.level === "error") problems.push(`${issue.where}: ${issue.message}`);
  return problems.length ? { problems } : { part, problems };
}

/** Writes the Part and lists it in journey.json. Never overwrites a Part. */
export function savePart(contentDir: string, file: string, part: JourneyPart): void {
  const write = (to: string, data: unknown, flag: "w" | "wx") => fs.writeFileSync(to, `${JSON.stringify(data, null, 2)}\n`, { flag });
  const journeyFile = path.join(contentDir, "journey.json");
  const journey = JSON.parse(fs.readFileSync(journeyFile, "utf8")) as { parts: string[] };
  write(path.join(contentDir, "parts", file), part, "wx");
  write(journeyFile, { ...journey, parts: [...journey.parts, part.id] }, "w");
}

export interface Job {
  content: LoadedContent;
  plan: Plan;
  sources: Sources;
  /** The first message; later ones carry the problems found. */
  message: string;
  ask: Ask;
  maxAttempts: number;
  /** Keeps each answer and the report, outside content/. */
  runDir: string;
  log?: (line: string) => void;
}

/** Asks until a draft passes every check, then saves it. After `maxAttempts` failures it saves nothing in content/. */
export async function draftPart({ content, plan, sources, message, ask, maxAttempts, runDir, log = () => {} }: Job): Promise<{ part?: JourneyPart; attempts: Attempt[] }> {
  const attempts: Attempt[] = [];
  let part: JourneyPart | undefined;
  while (!part && attempts.length < maxAttempts && !attempts.at(-1)?.refused) {
    const n = attempts.length + 1;
    log(`Attempt ${n} of ${maxAttempts}: waiting for the model (this takes minutes)…`);
    const reply = await ask(message);
    const { text } = reply;
    const result = text === undefined ? { problems: [reply.stopped ?? "the model gave no answer."] } : checkDraft(content, plan, sources, { text, model: reply.model });
    attempts.push({ ...reply, problems: result.problems });
    part = result.part;
    // Written straight away, so that nothing paid for is lost if a later request fails.
    if (text !== undefined) fs.writeFileSync(path.join(runDir, `attempt-${n}.json`), text);
    fs.writeFileSync(path.join(runDir, "report.md"), report(plan, attempts, Boolean(part)));
    log(`  ${summarise(attempts.at(-1)!)}`);
    // An unfinished answer isn't part of the conversation, so the same message is sent again.
    if (text !== undefined) message = correctionMessage(result.problems);
  }
  if (part) savePart(content.dir, plan.file, part);
  return { attempts, ...(part ? { part } : {}) };
}

const summarise = (a: Attempt) =>
  `${a.problems.length ? `${a.problems.length} problem${a.problems.length > 1 ? "s" : ""}` : "passed"} · ${a.seconds} s · ` +
  `${a.tokensIn.toLocaleString("en")} tokens in, ${a.tokensOut.toLocaleString("en")} out · $${a.dollars.toFixed(2)}`;

export function totals(attempts: Attempt[]): string {
  const sum = (key: "seconds" | "dollars") => attempts.reduce((n, a) => n + a[key], 0);
  return `${attempts.length} attempt${attempts.length > 1 ? "s" : ""}, ${sum("seconds")} s, $${sum("dollars").toFixed(2)}`;
}

function report(plan: Plan, attempts: Attempt[], passed: boolean): string {
  return [
    `# Part ${plan.partNumber}, ${plan.heading}`,
    passed ? `Passed every check and written to content/parts/${plan.file} as AI_GENERATED.` : "Not written: no draft has passed every check.",
    `Model: ${attempts.at(-1)!.model}. Total: ${totals(attempts)}.`,
    ...attempts.map((a, i) => [`## Attempt ${i + 1}`, summarise(a), a.problems.map((p, j) => `${j + 1}. ${p}`).join("\n")].filter(Boolean).join("\n\n")),
  ].join("\n\n") + "\n";
}

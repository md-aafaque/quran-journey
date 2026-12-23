/**
 * `pnpm pipeline:generate <range> [--attempts 3] [--dry-run]`, e.g. `pnpm pipeline:generate 2:67-73`
 *
 * Drafts the next Part with Claude and adds it to content/ as AI_GENERATED, if it passes every check.
 * If it never does, content/ stays as it was and the command exits with 1. It costs money on each run;
 * --dry-run shows what would be sent and an estimate, without calling the model.
 * How it works, and what it can't check: docs/drafting-pipeline.md
 */
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import Anthropic from "@anthropic-ai/sdk";
import { loadContent } from "@quran-journey/content";
import { QURAN, RUKUS } from "./citations";
import { MAX_TOKENS_OUT, MODEL, askClaude, dollars } from "./claude";
import { draftPart, gatherMaterials, planPart, totals } from "./draft";
import { INSTRUCTIONS, materialsMessage } from "./prompt";
import { pipelineDir, readTafsir, verifiedTafsirFile } from "./tafsir";

/** Stops a range that is far too long from becoming an expensive request. */
const MAX_TOKENS_IN = 200_000;
/** What one answer is expected to take, thinking included. Only used for the estimate. */
const EXPECTED_TOKENS_OUT = 20_000;

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { attempts: { type: "string", default: "3" }, "dry-run": { type: "boolean", default: false } },
  });
  const [locator] = positionals;
  const maxAttempts = Number(values.attempts);
  if (!locator || positionals.length > 1 || !Number.isInteger(maxAttempts) || maxAttempts < 1)
    throw new Error("Usage: pnpm pipeline:generate <range> [--attempts 3] [--dry-run], e.g. pnpm pipeline:generate 2:67-73");

  const content = loadContent();
  const plan = planPart(content, locator);
  const tafsir = readTafsir(verifiedTafsirFile(content.manifest), plan.surah, plan.startAyah, plan.endAyah);
  const { materials, sources } = gatherMaterials(content, plan, tafsir);
  const message = materialsMessage(materials);

  // About two characters a token for vowelled Arabic. The exact count comes back with each answer.
  const tokensIn = Math.round((INSTRUCTIONS.length + message.length) / 2);
  console.log(`Part ${plan.partNumber}, ${plan.heading}, with ${MODEL}`);
  console.log(`About ${tokensIn.toLocaleString("en")} tokens to read. One attempt: about $${dollars(tokensIn, EXPECTED_TOKENS_OUT).toFixed(2)}, at most about $${dollars(tokensIn, MAX_TOKENS_OUT).toFixed(2)}.`);
  if (tokensIn > MAX_TOKENS_IN) throw new Error(`That is over the limit of ${MAX_TOKENS_IN.toLocaleString("en")} tokens. Choose a shorter range.`);

  const runDir = pipelineDir("runs", `${new Date().toLocaleString("sv").replace(" ", "T").replace(/:/g, "")}-${locator.replace(":", "-")}`);
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(runDir, "prompt.md"), `${INSTRUCTIONS}\n\n---\n\n${message}\n`);
  const shownDir = path.relative(process.cwd(), runDir);
  if (values["dry-run"]) return console.log(`Dry run: nothing was sent. The full prompt is in ${path.join(shownDir, "prompt.md")}`);

  const ask = askClaude(INSTRUCTIONS, [...new Set(tafsir.map((t) => t.work)), QURAN, RUKUS]);
  console.log(`Every answer and its problems are kept in ${shownDir}\n`);
  const { part, attempts } = await draftPart({ content, plan, sources, message, ask, maxAttempts, runDir, log: console.log });
  console.log(`\nTotal: ${totals(attempts)}`);
  if (!part) throw new Error(`No draft passed every check, so nothing was written to content/. See ${path.join(shownDir, "report.md")}`);
  console.log(`Wrote content/parts/${plan.file} (AI_GENERATED) and listed it in content/journey.json.

Now it needs people:
  1. Check every claim against its source, and add what al-Sa'di, Tafheem and Ma'arif say yourself: they are copyrighted, so the model never saw them.
  2. Update "scope" in content/journey.json and the pilot scope in README.md.
  3. Run \`pnpm schema:validate\`, then commit.`);
}

main().catch((e: unknown) => {
  if (e instanceof Anthropic.CredentialsError)
    console.error("No Claude API sign-in found. Run `ant auth login`, or set ANTHROPIC_API_KEY. The ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart");
  else console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});

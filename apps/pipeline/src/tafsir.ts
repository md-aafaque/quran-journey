/**
 * The classical tafsirs a drafting model reads, in Arabic: Ibn Kathir and al-Tabari, from the Tafsir Center's
 * file. It is raw-layer data like the rest, but at 234 MB it is too big for git: `pnpm raw:fetch --tafsir`
 * downloads it, content/raw/manifest.json pins its hash, and the hash is checked here on every run.
 */
import fs from "node:fs";
import path from "node:path";
import { findDataset, findRepoRoot, sha256 } from "@quran-journey/content";
import type { RawManifest } from "@quran-journey/schema";

export const TAFSIR_DATASET = "tafsir-center";

/** The file's table for each work (ids from content/works.json). */
const TABLES = { "tafsir-ibn-kathir": "tafsir_katheer", "tafsir-al-tabari": "tafsir_tabary" };

/** What one tafsir says about one verse, or about several verses it treats together. */
export interface TafsirText {
  work: string;
  surah: number;
  from: number;
  to: number;
  text: string;
}

/** The locator a citation uses, e.g. "on 2:67" or "on 2:17-18". */
export function tafsirLocator({ surah, from, to }: Pick<TafsirText, "surah" | "from" | "to">): string {
  return `on ${surah}:${from}${to > from ? `-${to}` : ""}`;
}

/** Git-ignored: the large sources kept on this machine, and a folder for each drafting run. */
export function pipelineDir(...segments: string[]): string {
  return path.join(findRepoRoot(), ".pipeline", ...segments);
}

/** The downloaded file, once it is known to be byte for byte the one pinned in the manifest. */
export function verifiedTafsirFile(manifest: RawManifest, dir = pipelineDir("sources")): string {
  const pinned = findDataset(manifest, TAFSIR_DATASET).files[0]!;
  const file = path.join(dir, pinned.path);
  if (!fs.existsSync(file)) throw new Error("The tafsir texts are not on this machine yet. Run `pnpm raw:fetch --tafsir` once (234 MB).");
  if (sha256(fs.readFileSync(file)) !== pinned.sha256)
    throw new Error(`${file} is not the file pinned in content/raw/manifest.json. Run \`pnpm raw:fetch --tafsir\` to download it again.`);
  return file;
}

/** Everything the tafsirs say about these verses, in the authors' words only. */
export function readTafsir(file: string, surah: number, from: number, to: number): TafsirText[] {
  const sqlite = process.getBuiltinModule?.("node:sqlite");
  if (!sqlite) throw new Error(`Reading the tafsir texts needs Node 22.13 or later (this is ${process.version}).`);
  const db = new sqlite.DatabaseSync(file, { readOnly: true });
  try {
    const texts: TafsirText[] = [];
    for (const [work, table] of Object.entries(TABLES)) {
      const select = db.prepare(`SELECT tafsir FROM ${table} WHERE sura = ? AND aya = ?`);
      for (let ayah = from; ayah <= to; ayah++) {
        const raw = select.get(surah, ayah)?.tafsir;
        if (typeof raw !== "string") throw new Error(`The tafsir file has no ${work} text for ${surah}:${ayah}.`);
        const text = authorsText(raw, `${work} on ${surah}:${ayah}`);
        // Verses that an author treats together repeat the same text.
        const last = texts.at(-1);
        if (last?.work === work && last.text === text) last.to = ayah;
        else texts.push({ work, surah, from: ayah, to: ayah, text });
      }
    }
    return texts;
  } finally {
    db.close();
  }
}

/**
 * Removes what isn't the author's: the modern editors' notes (the file marks them ¬…¥), the numbers that
 * point to them, and page formatting. Where the marks don't pair up, a note can't be told apart from the
 * tafsir itself, so the verse is refused instead of guessed at.
 */
export function authorsText(raw: string, where: string): string {
  const text = raw
    .replace(/¬[^¬¥]*¥/g, "")
    .replace(/<+br>|<\/?(?:p|div)>/g, "\n")
    .replace(/&nbsp;/g, " ")
    .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, "") // invisible formatting characters
    .replace(/\{[^{}]*\}|\s*\(\d+\)/g, (m) => (m.startsWith("{") ? m : "")) // "(6)" is a verse number inside {…}, a note number elsewhere
    .replace(/[^\S\n]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
  const leftover = text.match(/[¬¥<>]|&\w+;/);
  if (leftover)
    throw new Error(`${where}: can't separate the editors' notes from the tafsir (unexpected "${leftover[0]}"), so this verse can't be sent to a model.`);
  return text;
}

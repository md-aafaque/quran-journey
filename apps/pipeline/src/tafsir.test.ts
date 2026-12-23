import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { contentDir, readManifest } from "@quran-journey/content";
import { authorsText, readTafsir, tafsirLocator, verifiedTafsirFile } from "./tafsir";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tafsir-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("the authors' words", () => {
  it("leaves out the editors' notes, their numbers and the page formatting", () => {
    const raw = "{لَا شِيَةَ فِيهَا (71)} أي: ليس فيها لون (2) ¬في (ن): \"بياض\".¥غير لونها.<br>قال\u200f مجاهد&nbsp;: مسلمة من الشية (3).";
    expect(authorsText(raw, "")).toBe("{لَا شِيَةَ فِيهَا (71)} أي: ليس فيها لون غير لونها.\nقال مجاهد : مسلمة من الشية.");
  });

  it("refuses a text whose notes can't be told apart from it", () => {
    for (const raw of ["قال مجاهد ¬في (ن): بياض", "قال مجاهد في (ن): بياض¥", "قال <i>مجاهد</i>"])
      expect(() => authorsText(raw, "tafsir-al-tabari on 74:9")).toThrow("tafsir-al-tabari on 74:9: can't separate the editors' notes");
  });
});

// Node's own SQLite reader comes with Node 22.13 and later.
describe.skipIf(!process.getBuiltinModule?.("node:sqlite"))("the tafsir file", () => {
  const file = path.join(dir, "small.db");
  if (process.getBuiltinModule?.("node:sqlite")) {
    const db = new (process.getBuiltinModule("node:sqlite").DatabaseSync)(file);
    db.exec(`
      CREATE TABLE tafsir_katheer (sura INTEGER, aya INTEGER, tafsir TEXT);
      CREATE TABLE tafsir_tabary (sura INTEGER, aya INTEGER, tafsir TEXT);
      INSERT INTO tafsir_katheer VALUES (2, 17, 'قول واحد ¬حاشية المحقق¥'), (2, 18, 'قول واحد ¬حاشية أخرى¥'), (2, 19, 'قول ثان');
      INSERT INTO tafsir_tabary VALUES (2, 17, 'أول'), (2, 18, 'ثان'), (2, 19, 'ثالث ¬حاشية بلا نهاية');
    `);
    db.close();
  }

  it("gives each text once, even where the author treats verses together", () => {
    const texts = readTafsir(file, 2, 17, 18);
    expect(texts.map((t) => `${t.work} ${tafsirLocator(t)}: ${t.text}`)).toEqual([
      "tafsir-ibn-kathir on 2:17-18: قول واحد",
      "tafsir-al-tabari on 2:17: أول",
      "tafsir-al-tabari on 2:18: ثان",
    ]);
  });

  it("refuses a verse with a note that has no end, and a verse it doesn't have", () => {
    expect(() => readTafsir(file, 2, 17, 19)).toThrow("tafsir-al-tabari on 2:19: can't separate the editors' notes");
    expect(() => readTafsir(file, 2, 20, 20)).toThrow("no tafsir-ibn-kathir text for 2:20");
  });

  it("is used only if it is the file pinned in the manifest", () => {
    const manifest = readManifest(path.join(contentDir(), "raw"));
    expect(() => verifiedTafsirFile(manifest, dir)).toThrow("Run `pnpm raw:fetch --tafsir`");
    fs.mkdirSync(path.join(dir, "tafsir-center"));
    fs.copyFileSync(file, path.join(dir, "tafsir-center", "quran.db"));
    expect(() => verifiedTafsirFile(manifest, dir)).toThrow("is not the file pinned in content/raw/manifest.json");
  });
});

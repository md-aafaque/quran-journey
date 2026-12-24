/**
 * Records the Listen & Understand narrator, on this machine, with Kokoro: an open-source voice model
 * (Apache-2.0, https://huggingface.co/hexgrad/Kokoro-82M). Free; no account or key.
 *
 *   pnpm narration:generate              record every clip that is missing (the first run downloads ~330 MB)
 *   pnpm narration:generate --dry-run    only list what would be recorded
 *   pnpm narration:generate --prune      also delete clips nothing uses any more
 *
 * Clips go to apps/web/public/narration/<hash>.mp3, named after the voice and the exact words
 * (packages/content/src/story.ts → clipFile), so after editing a Part only the changed clips are
 * recorded again. The narrator reads only the Parts' own text: never the Qur'an (always a human
 * reciter) and never a translation (read by the listener's device). Run it after content changes,
 * then commit the new clips.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Mp3Encoder } from "@breezystack/lamejs";
import { KokoroTTS } from "kokoro-js";
import { buildStory, clipFile, fixedNarration, loadContent, narrationTexts, NARRATOR, respell } from "../../packages/content/src/index";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const OUT = path.join(ROOT, "apps", "web", "public", "narration");
const RATE = 24000; // Kokoro's sample rate
const KBPS = 40;
const MAX_CHUNK = 280; // characters per synthesis call: Kokoro truncates inputs past ~510 phonemes
const GAP_S = 0.28; // pause between sentences that were synthesized separately

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const prune = args.includes("--prune");

// Everything the narrator says, across every Part (visible or not), plus the fixed cues and notices.
const content = loadContent(path.join(ROOT, "content"));
const texts = new Set(fixedNarration());
for (const part of content.parts)
  for (const t of narrationTexts(buildStory(part, content.verses(part.surah, part.startAyah, part.endAyah), content.surahs))) texts.add(t);
const wanted = new Map([...texts].map((t) => [clipFile(t), t] as const));

fs.mkdirSync(OUT, { recursive: true });
const existing = new Set(fs.readdirSync(OUT).filter((f) => f.endsWith(".mp3")));
const missing = [...wanted].filter(([file]) => !existing.has(file));
const unused = [...existing].filter((f) => !wanted.has(f));
console.log(`Narrator ${NARRATOR.voice} (${NARRATOR.engine}): ${wanted.size} clips, ${wanted.size - missing.length} recorded, ${missing.length} to record, ${unused.length} unused.`);

if (prune && unused.length) {
  for (const f of unused) fs.rmSync(path.join(OUT, f));
  console.log(`Deleted ${unused.length} unused clips.`);
}
if (dryRun) {
  for (const [file, text] of missing) console.log(`  ${file}  ${text.slice(0, 90)}${text.length > 90 ? "…" : ""}`);
} else if (missing.length) {
  await record(missing);
}

/** Sentences, packed into chunks short enough for one synthesis call. */
function chunks(text: string): string[] {
  const sentences = text.match(/[^.!?…]+(?:[.!?…]+["'’”)\]]*|$)/g)?.map((s) => s.trim()).filter(Boolean) ?? [text];
  const pieces = sentences.flatMap((s) => (s.length <= MAX_CHUNK ? [s] : splitLong(s)));
  const out: string[] = [];
  for (const p of pieces) {
    const last = out.at(-1);
    if (last && last.length + 1 + p.length <= MAX_CHUNK) out[out.length - 1] = `${last} ${p}`;
    else out.push(p);
  }
  return out;
}

/** A sentence too long for one call: split after commas, semicolons or colons, then at spaces. */
function splitLong(sentence: string): string[] {
  const out: string[] = [];
  let rest = sentence;
  while (rest.length > MAX_CHUNK) {
    const window = rest.slice(0, MAX_CHUNK);
    const cut = Math.max(window.lastIndexOf(", "), window.lastIndexOf("; "), window.lastIndexOf(": "));
    const at = cut > MAX_CHUNK / 3 ? cut + 1 : window.lastIndexOf(" ");
    out.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) out.push(rest);
  return out;
}

/** Brings a clip to a common loudness (about -21 dBFS RMS) without clipping, so cues and clips match. */
function level(samples: Float32Array): Float32Array {
  let sum = 0;
  let peak = 0;
  for (const s of samples) {
    sum += s * s;
    peak = Math.max(peak, Math.abs(s));
  }
  const rms = Math.sqrt(sum / Math.max(1, samples.length));
  if (!rms || !peak) return samples;
  const gain = Math.min(0.09 / rms, 0.97 / peak);
  return samples.map((s) => s * gain);
}

function mp3(samples: Float32Array): Buffer {
  const encoder = new Mp3Encoder(1, RATE, KBPS);
  const pcm = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) pcm[i] = Math.max(-32768, Math.min(32767, Math.round(samples[i]! * 32767)));
  const parts: Buffer[] = [];
  for (let i = 0; i < pcm.length; i += 1152) {
    const frame = encoder.encodeBuffer(pcm.subarray(i, i + 1152));
    if (frame.length) parts.push(Buffer.from(frame));
  }
  const end = encoder.flush();
  if (end.length) parts.push(Buffer.from(end));
  return Buffer.concat(parts);
}

async function record(list: [string, string][]) {
  console.log("Loading the voice model…");
  const tts = await KokoroTTS.from_pretrained("onnx-community/Kokoro-82M-v1.0-ONNX", { dtype: "fp32", device: "cpu" });
  const totalChars = list.reduce((n, [, t]) => n + t.length, 0);
  const started = Date.now();
  let doneChars = 0;
  let seconds = 0;
  for (const [i, [file, text]] of list.entries()) {
    const audio: Float32Array[] = [];
    for (const [n, chunk] of chunks(respell(text)).entries()) {
      if (n) audio.push(new Float32Array(Math.round(GAP_S * RATE)));
      audio.push((await tts.generate(chunk, { voice: NARRATOR.voice })).audio as Float32Array);
    }
    const samples = new Float32Array(audio.reduce((n, a) => n + a.length, 0));
    let at = 0;
    for (const a of audio) {
      samples.set(a, at);
      at += a.length;
    }
    const tmp = path.join(OUT, `${file}.part`);
    fs.writeFileSync(tmp, mp3(level(samples)));
    fs.renameSync(tmp, path.join(OUT, file)); // a clip appears only once complete, so a stopped run resumes cleanly
    doneChars += text.length;
    seconds += samples.length / RATE;
    const elapsed = (Date.now() - started) / 1000;
    const eta = (elapsed / doneChars) * (totalChars - doneChars);
    console.log(`[${i + 1}/${list.length}] ${file}  ${(samples.length / RATE).toFixed(1)}s  · ${Math.round(seconds / 60)} min recorded · about ${Math.ceil(eta / 60)} min left`);
  }
}

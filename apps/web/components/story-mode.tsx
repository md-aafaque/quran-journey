"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Story } from "@/lib/story";
import { CATEGORY, arabicDigits } from "@/lib/format";
import { BASMALA_VERSE, cuesBefore, pickVoice, readingMs, recitationUrl, speechChunks, type ReciterChoice } from "@/lib/listen";
import { chosenReciter, chosenScript, chosenTranslations, setPrefs, usePrefs } from "@/lib/prefs-client";
import { depthInfo, inDepth, LISTEN_RATES } from "@/lib/reading-prefs";
import { ChevronLeftIcon, ChevronRightIcon, CloseIcon, HeadphonesIcon, PauseIcon, PlayIcon } from "./icons";

/** One thing to hear, in order. */
type Step =
  /** A human reciter's audio. If it can't play (e.g. offline), the verse stays up as a silent read-along. */
  | { kind: "recite"; src: string; words: number }
  /** The narrator's recorded clip; without one (or if it fails), the device reads the same text aloud. */
  | { kind: "voice"; text: string; clip: string | null; lang: string }
  /** Nothing to hear: the screen stays up for a reading time. */
  | { kind: "pause"; ms: number };

type Heard = "reciter" | "narrator" | "device" | "silent";

const countWords = (s: string) => s.split(/\s+/).filter(Boolean).length;

let silent: string | null = null;
/** A tenth of a second of silence. Playing it inside the tap that opens the player unlocks audio on iPhones. */
function silentWav(): string {
  if (silent) return silent;
  const n = 800;
  const bytes = new Uint8Array(44 + n);
  const view = new DataView(bytes.buffer);
  const text = (at: number, s: string) => [...s].forEach((c, i) => (bytes[at + i] = c.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + n, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true);
  view.setUint32(28, 8000, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  text(36, "data");
  view.setUint32(40, n, true);
  bytes.fill(128, 44);
  silent = `data:audio/wav;base64,${btoa(String.fromCharCode(...bytes))}`;
  return silent;
}

/**
 * "Listen & Understand" (product spec §9.3): the Part as a guided audio lesson at the reader's depth.
 * The Qur'an is heard only from a human reciter; translations are read by the reader's own device;
 * the Part's explanations by a recorded narrator, announced by kind of statement (lib/listen.ts).
 */
export function StoryMode({
  story,
  title,
  reciters,
  scripts,
  translations,
}: {
  story: Story;
  title: string;
  /** Reciters offered (journey.json), the first being the default. */
  reciters: ReciterChoice[];
  /** Script dataset ids readers can choose (first = default). */
  scripts: string[];
  /** Translations readers can choose (first = default), with what is needed to set lang/dir. */
  translations: { id: string; language: string; dir: "ltr" | "rtl" }[];
}) {
  const prefs = usePrefs();
  const segments = useMemo(() => story.segments.filter((s) => inDepth(s.section, prefs.depth)), [story.segments, prefs.depth]);
  const script = chosenScript(prefs, scripts);
  const primaryId = chosenTranslations(
    prefs,
    translations.map((t) => t.id),
  )[0];
  const primary = translations.find((t) => t.id === primaryId) ?? translations[0];
  const reciterId = chosenReciter(
    prefs,
    reciters.map((r) => r.id),
  );
  const reciter = reciters.find((r) => r.id === reciterId) ?? null;
  const rate = prefs.listenRate;

  const dialog = useRef<HTMLDialogElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const playButton = useRef<HTMLButtonElement>(null);
  const voices = useRef<SpeechSynthesisVoice[]>([]);
  const lastRun = useRef("");
  const [open, setOpen] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [index, setIndex] = useState(0);
  const [step, setStep] = useState(0);
  const [heard, setHeard] = useState<Heard | null>(null);
  const [ended, setEnded] = useState(false);

  const at = Math.min(index, Math.max(0, segments.length - 1));
  const segment = segments[at];
  const arabic = segment?.arabic?.[script] ?? (segment?.arabic ? Object.values(segment.arabic)[0] : undefined);
  const bismillah = segment?.bismillah?.[script];
  const translation = primary ? segment?.translation?.[primary.id] : undefined;

  const phases = useMemo(() => {
    const seen = new Map<string, number>();
    segments.forEach((s, i) => {
      if (!seen.has(s.phase)) seen.set(s.phase, i);
    });
    return [...seen.entries()].map(([phase, start]) => ({ phase, start }));
  }, [segments]);

  /** What is heard on screen i, in order: the review notice first, then cues, then the screen itself. */
  const stepsFor = useCallback(
    (i: number): Step[] => {
      const s = segments[i];
      if (!s) return [];
      const steps: Step[] = [];
      const say = (text: string, clip: string | null) => steps.push({ kind: "voice", text, clip, lang: "en" });
      if (i === 0 && story.notice) say(story.notice.text, story.notice.clip);
      const cues = cuesBefore(segments, i);
      const phaseCue = cues.phase ? story.cues.phase[cues.phase] : undefined;
      if (phaseCue) say(phaseCue.text, phaseCue.clip);
      if (cues.category) say(story.cues.category[cues.category].text, story.cues.category[cues.category].clip);

      if (s.phase === "Recitation") {
        const words = countWords(s.arabic?.[script] ?? Object.values(s.arabic ?? {})[0] ?? "");
        if (reciter && s.verseNumber) {
          if (s.bismillah) steps.push({ kind: "recite", src: recitationUrl(reciter, BASMALA_VERSE), words: 4 });
          steps.push({ kind: "recite", src: recitationUrl(reciter, s.verseNumber), words });
        } else steps.push({ kind: "pause", ms: readingMs(words, true) });
      } else if (s.phase === "Translation") {
        const text = primary ? s.translation?.[primary.id] : undefined;
        if (text && primary) steps.push({ kind: "voice", text, clip: null, lang: primary.language });
      } else
        for (const item of s.speech ?? []) {
          if ("say" in item) say(item.say, item.clip ?? null);
          else say(story.cues.category[item.cue].text, story.cues.category[item.cue].clip);
        }
      return steps;
    },
    [segments, story, script, reciter, primary],
  );

  // Installed voices arrive asynchronously in some browsers.
  useEffect(() => {
    const synth = typeof window !== "undefined" ? window.speechSynthesis : undefined;
    if (!synth) return;
    const load = () => {
      voices.current = synth.getVoices();
    };
    load();
    synth.addEventListener("voiceschanged", load);
    return () => synth.removeEventListener("voiceschanged", load);
  }, []);

  /** Plays one file on the shared audio element. Returns a function that stops it. */
  const playFile = useCallback((src: string, speed: number, fresh: boolean, onEnd: () => void, onFail: () => void) => {
    const el = audio.current;
    if (!el) {
      onFail();
      return () => {};
    }
    let live = true;
    const ended = () => live && onEnd();
    const failed = () => live && onFail();
    el.addEventListener("ended", ended);
    el.addEventListener("error", failed);
    if (fresh || el.getAttribute("src") !== src) el.src = src; // a new step starts from the beginning; a resumed one carries on
    el.defaultPlaybackRate = speed;
    el.playbackRate = speed;
    el.play().catch((e: unknown) => {
      if (!live) return;
      if (e instanceof DOMException && e.name === "NotAllowedError") setPlaying(false); // needs a tap first
      else if (!(e instanceof DOMException && e.name === "AbortError")) failed();
    });
    return () => {
      live = false;
      el.removeEventListener("ended", ended);
      el.removeEventListener("error", failed);
      el.pause();
    };
  }, []);

  /** Reads text aloud with the device's own voice. Returns a function that stops it. */
  const speak = useCallback((text: string, lang: string, speed: number, onEnd: () => void, onFail: () => void) => {
    const synth = window.speechSynthesis;
    const voice = synth ? pickVoice(voices.current, lang) : null;
    if (!synth || !voice) {
      onFail();
      return () => {};
    }
    const parts = speechChunks(text);
    let i = 0;
    let stopped = false;
    // Some phones never report the end of an utterance: move on after a generous estimate.
    const guard = window.setTimeout(
      () => {
        if (stopped) return;
        stopped = true;
        synth.cancel();
        onEnd();
      },
      (countWords(text) / 2.2 / speed) * 1000 * 2 + 6000,
    );
    const next = () => {
      if (stopped) return;
      if (i >= parts.length) {
        stopped = true;
        window.clearTimeout(guard);
        onEnd();
        return;
      }
      const u = new SpeechSynthesisUtterance(parts[i++]);
      u.voice = voice;
      u.lang = voice.lang;
      u.rate = speed;
      u.onend = next;
      u.onerror = (e) => {
        if (!stopped && e.error !== "interrupted" && e.error !== "canceled") next();
      };
      synth.speak(u);
    };
    if (synth.speaking || synth.pending) synth.cancel();
    next();
    return () => {
      stopped = true;
      window.clearTimeout(guard);
      synth.cancel();
    };
  }, []);

  // The engine: runs the current step; when it ends, the next one; at the end of a screen, the next screen.
  useEffect(() => {
    if (!open || !playing) return;
    const steps = stepsFor(at);
    const current = steps[step];
    if (!current) {
      if (at >= segments.length - 1) {
        setPlaying(false);
        setEnded(true);
        setHeard(null);
      } else {
        setIndex(at + 1);
        setStep(0);
      }
      return;
    }
    const key = `${at}:${step}`;
    const fresh = lastRun.current !== key;
    lastRun.current = key;
    let finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      setStep((n) => n + 1);
    };
    let stop = () => {};
    const quietly = (ms: number) => {
      setHeard("silent");
      const t = window.setTimeout(done, ms);
      stop = () => window.clearTimeout(t);
    };
    if (current.kind === "pause") quietly(current.ms);
    else if (current.kind === "recite") {
      setHeard("reciter");
      stop = playFile(current.src, 1, fresh, done, () => quietly(readingMs(current.words, true)));
    } else {
      const device = () => {
        setHeard("device");
        stop = speak(current.text, current.lang, rate, done, () => quietly(readingMs(countWords(current.text), false)));
      };
      if (current.clip) {
        setHeard("narrator");
        stop = playFile(current.clip, rate, fresh, done, device);
      } else device();
    }
    return () => {
      finished = true;
      stop();
    };
  }, [open, playing, at, step, stepsFor, segments.length, playFile, speak, rate]);

  const goTo = useCallback((i: number) => {
    setIndex(i);
    setStep(0);
    setEnded(false);
    lastRun.current = "";
  }, []);
  /** Play/pause; after the end, Play starts the Part again from the beginning. */
  const toggle = useCallback(() => {
    if (ended) {
      goTo(0);
      setPlaying(true);
    } else setPlaying((p) => !p);
  }, [ended, goTo]);
  const next = useCallback(() => {
    if (at < segments.length - 1) goTo(at + 1);
  }, [at, segments.length, goTo]);
  const prev = useCallback(() => goTo(Math.max(0, at - 1)), [at, goTo]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") next();
      else if (e.key === "ArrowLeft") prev();
      else if (e.key === " " && (e.target as HTMLElement | null)?.tagName !== "BUTTON") {
        e.preventDefault();
        toggle();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, next, prev, toggle]);

  // Keep the screen awake while listening (the device voice stops when a phone locks).
  useEffect(() => {
    if (!open || !playing || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let alive = true;
    const acquire = () =>
      navigator.wakeLock
        .request("screen")
        .then((l) => {
          if (alive) lock = l;
          else void l.release();
        })
        .catch(() => undefined);
    void acquire();
    const onVisible = () => document.visibilityState === "visible" && void acquire();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", onVisible);
      void lock?.release().catch(() => undefined);
    };
  }, [open, playing]);

  // Lock-screen and headset controls.
  useEffect(() => {
    if (!open || !("mediaSession" in navigator)) return;
    const ms = navigator.mediaSession;
    ms.metadata = new MediaMetadata({ title, artist: "Listen & Understand", artwork: [{ src: "/icon-512.png", sizes: "512x512", type: "image/png" }] });
    ms.setActionHandler("play", () => setPlaying(true));
    ms.setActionHandler("pause", () => setPlaying(false));
    ms.setActionHandler("nexttrack", next);
    ms.setActionHandler("previoustrack", prev);
    return () => {
      for (const action of ["play", "pause", "nexttrack", "previoustrack"] as const) ms.setActionHandler(action, null);
      ms.metadata = null;
    };
  }, [open, title, next, prev]);
  useEffect(() => {
    if ("mediaSession" in navigator) navigator.mediaSession.playbackState = open ? (playing ? "playing" : "paused") : "none";
  }, [open, playing]);

  // A new narration speed applies at once to the clip that is playing.
  useEffect(() => {
    const el = audio.current;
    if (el && heard === "narrator") el.playbackRate = rate;
  }, [rate, heard]);

  const start = useCallback(() => {
    goTo(0);
    setOpen(true);
    setPlaying(true);
    if (!dialog.current?.open) dialog.current?.showModal();
    // iPhones only allow audio and speech to start inside a tap: start both now, silently.
    const el = audio.current;
    if (el) {
      el.src = silentWav();
      el.play().catch(() => undefined);
    }
    try {
      window.speechSynthesis?.speak(new SpeechSynthesisUtterance(" "));
    } catch {
      /* no speech synthesis: the device-voice steps fall back to reading along */
    }
    playButton.current?.focus(); // keyboard users land on play/pause, not the first phase chip
  }, [goTo]);
  const close = () => dialog.current?.close();

  // A shared link to /parts/N#listen opens straight into Story Mode (paused until a tap, on most phones).
  useEffect(() => {
    if (window.location.hash === "#listen") start();
  }, [start]);

  const nextRate = () => {
    const i = LISTEN_RATES.indexOf(rate as (typeof LISTEN_RATES)[number]);
    setPrefs({ listenRate: LISTEN_RATES[(i + 1) % LISTEN_RATES.length] });
  };
  const heardLabel: Record<Heard, string> = {
    reciter: reciter ? `Recited by ${reciter.name}` : "Recitation",
    narrator: "Narrated by an AI voice",
    device: "Read aloud by your device",
    silent: "Read along",
  };

  return (
    <>
      <button
        type="button"
        onClick={start}
        className="group inline-flex items-center gap-3 rounded-full bg-ink px-5 py-3 text-paper shadow-sm transition hover:opacity-90"
      >
        <HeadphonesIcon className="h-5 w-5" />
        <span className="text-start leading-tight">
          <span className="block text-sm font-semibold">Listen &amp; Understand</span>
          <span className="block text-[0.7rem] opacity-70">
            {reciter ? "Recitation and narration" : "Guided read-along"} · follows your depth ({depthInfo(prefs.depth).label})
          </span>
        </span>
      </button>

      <dialog
        ref={dialog}
        className="story"
        onClose={() => {
          setOpen(false);
          setPlaying(false);
          setHeard(null);
        }}
        aria-label={`Listen and understand: ${title}`}
      >
        <div className="flex h-full flex-col bg-[#14120e] text-[#efe9dd]">
          <header className="flex items-center gap-3 border-b border-white/10 px-4 py-3 sm:px-6">
            <p className="hidden min-w-0 flex-1 truncate font-serif text-sm opacity-80 sm:block">{title}</p>
            <nav aria-label="Phases" className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto sm:flex-none">
              {phases.map((p) => (
                <button
                  key={p.phase}
                  type="button"
                  onClick={() => goTo(p.start)}
                  className={`shrink-0 rounded-full px-3 py-1 text-xs transition ${
                    p.phase === segment?.phase ? "bg-[#efe9dd] text-[#14120e]" : "bg-white/5 text-[#efe9dd]/70 hover:bg-white/10"
                  }`}
                >
                  {p.phase}
                </button>
              ))}
            </nav>
            <button type="button" onClick={close} className="shrink-0 rounded-full p-2 hover:bg-white/10" aria-label="Close and switch to reading">
              <CloseIcon className="h-5 w-5" />
            </button>
          </header>

          <main className="flex flex-1 items-center justify-center overflow-y-auto px-5 py-8 sm:px-10">
            {segment && (
              <div key={at} className="fade-in w-full max-w-3xl text-center">
                <p className="text-xs uppercase tracking-[0.2em] text-[#d4b26b]">
                  {segment.phase}
                  {segment.category && segment.phase !== "Recitation" && CATEGORY[segment.category].label !== segment.phase
                    ? ` · ${CATEGORY[segment.category].label}`
                    : ""}
                </p>
                {arabic ? (
                  <>
                    {bismillah && (
                      <p className="mt-6 font-quran text-2xl leading-loose opacity-70" lang="ar" dir="rtl">
                        {bismillah}
                      </p>
                    )}
                    <p className="mt-8 font-quran text-[2.1rem] leading-[2.3] sm:text-[2.6rem]" lang="ar" dir="rtl">
                      {arabic}
                      <span className="ayah-mark">{arabicDigits(segment.ayah ?? 0)}</span>
                    </p>
                  </>
                ) : translation !== undefined && primary ? (
                  <p className="story-translation mt-6 font-serif text-xl leading-relaxed sm:text-2xl" lang={primary.language} dir={primary.dir}>
                    <span className="me-2 align-top font-sans text-xs text-[#d4b26b]" dir="ltr">
                      {segment.surah}:{segment.ayah}
                    </span>
                    {translation}
                  </p>
                ) : (
                  <div className="mt-6 space-y-5">
                    {segment.lines.map((line, i) => (
                      <p
                        key={i}
                        className={
                          i === 0
                            ? "font-serif text-xl leading-relaxed sm:text-2xl"
                            : "mx-auto max-w-2xl text-base leading-relaxed opacity-80"
                        }
                      >
                        {line}
                      </p>
                    ))}
                  </div>
                )}
              </div>
            )}
          </main>

          <footer className="border-t border-white/10 px-4 pb-6 pt-4 sm:px-6">
            <div className="mx-auto flex max-w-3xl flex-col gap-4">
              <div className="flex gap-1" aria-hidden="true">
                {segments.map((_, i) => (
                  <span key={i} className={`h-1 flex-1 rounded-full ${i <= at ? "bg-[#d4b26b]" : "bg-white/10"}`} />
                ))}
              </div>
              <p className="min-h-4 text-center text-xs opacity-60" aria-live="polite">
                {playing && heard ? heardLabel[heard] : " "}
              </p>
              <div className="flex items-center justify-center gap-4">
                <button
                  type="button"
                  onClick={nextRate}
                  className="w-14 rounded-full px-2 py-2 text-sm tabular-nums hover:bg-white/10"
                  aria-label={`Narration speed ${rate}×. Change speed`}
                  title="Narration speed (the recitation keeps its own pace)"
                >
                  {rate}×
                </button>
                <button type="button" onClick={prev} disabled={at === 0} className="rounded-full p-3 hover:bg-white/10 disabled:opacity-30" aria-label="Previous">
                  <ChevronLeftIcon className="h-6 w-6" />
                </button>
                <button
                  ref={playButton}
                  type="button"
                  onClick={toggle}
                  className="grid h-14 w-14 place-items-center rounded-full bg-[#efe9dd] text-[#14120e] transition hover:opacity-90"
                  aria-label={playing ? "Pause" : ended ? "Play again from the start" : "Play"}
                >
                  {playing ? <PauseIcon className="h-6 w-6" /> : <PlayIcon className="h-6 w-6" />}
                </button>
                <button
                  type="button"
                  onClick={next}
                  disabled={at >= segments.length - 1}
                  className="rounded-full p-3 hover:bg-white/10 disabled:opacity-30"
                  aria-label="Next"
                >
                  <ChevronRightIcon className="h-6 w-6" />
                </button>
                <span className="w-14" aria-hidden="true" />
              </div>
              <p className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs opacity-60">
                {reciter && (
                  <Link href="/settings#listening" className="underline-offset-2 hover:underline hover:opacity-90" onClick={close}>
                    Reciter: {reciter.name}
                  </Link>
                )}
                <button type="button" onClick={close} className="underline-offset-2 hover:underline hover:opacity-90">
                  Switch to reading
                </button>
              </p>
            </div>
          </footer>
          <audio ref={audio} preload="auto" />
        </div>
      </dialog>
    </>
  );
}

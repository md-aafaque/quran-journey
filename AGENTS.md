# AGENTS.md — Qur'an Guided Learning Platform

This file is read automatically by opencode (and other AGENTS.md-aware agents) at the start of every session in this repo. It is the persistent contract for how work gets done here. Full product/content reasoning lives in `docs/product-spec.md` — read it before any task touching content, schema, or segmentation; this file is the condensed, always-loaded ruleset.

> The planning documents this file refers to (`docs/product-spec.md`, `docs/implementation-guide.md`) are private and kept outside version control.

## What this project is

A guided, sequential Qur'an-understanding platform. Users move through **Learning Parts** (curated passages, not raw verse browsing) that combine Qur'an text, translation, context, tafsir insights, takeaways, and reflection, each explicitly connected to the one before and after. Full detail: `docs/product-spec.md`.

## Non-negotiable content rules

These apply to any code, schema, or content this agent touches — violating them is a bug, not a style preference.

1. **Raw source layer vs. editorial layer are separate and one-directional.** Qur'an Arabic text, translations, tafsir source text, and structural metadata (juz/hizb/ruku/manzil) live in the raw layer and are **never** written to by AI-generated code or content scripts. AI/editorial content (summaries, insights, connections, narration) only ever writes to the editorial layer, which always references back to raw-layer IDs — never duplicates or paraphrases raw text into itself without a source pointer.
2. **Every non-trivial claim needs a source.** Any generated `tafsirInsights`, `keyInsights`, `context`, or `commonMisunderstandings` entry must carry a `sources[]` reference. Content without a traceable source should fail validation, not ship.
3. **No invented certainty.** Generated content must be tagged as one of: `established` (Qur'an itself states X), `scholarly_interpretation` (a named tafsir explains X), `scholarly_disagreement` (multiple recognized views exist), `editorial_synthesis` (platform-authored summary of sources), or `reflection` (personal, explicitly non-authoritative). Never collapse these into one undifferentiated blob of text in the UI or the data model.
4. **`commonMisunderstandings: []` is a valid, expected, and common output.** Never generate a filler entry to make the array non-empty.
5. **Every `JourneyPart` needs a `segmentationRationale`** — a human-readable justification for why this verse range is one coherent unit, not just the range itself.
6. **Content status is a first-class field**, not a convention: `DRAFT → AI_GENERATED → SOURCE_CHECKED → EDITOR_REVIEW → SCHOLAR_REVIEW → APPROVED → PUBLISHED` (or `NEEDS_REVISION` at any point). Nothing reaches `PUBLISHED` through code alone — publishing is a human/editorial action, never something a script does automatically after generation.
7. **Never fabricate historical context or sabab al-nuzul.** If a script or prompt can't find a sourced answer, the correct output is an empty/flagged field, not a plausible-sounding guess.

If a task seems to require bending any of these seven rules to "make the feature work," stop and flag it instead of working around it.

## Tech stack (see `docs/implementation-guide.md` for full rationale)

- **Frontend:** Next.js 16 (App Router) + TypeScript + Tailwind CSS 4, mobile-first (`apps/web`)
- **Data layer (MVP):** content lives in git, not a database.
  - Raw layer = `content/raw/`: downloaded verbatim by `pnpm raw:fetch`, sha256-pinned in `content/raw/manifest.json`. The validator fails on any byte change. The tafsir texts for drafting are pinned there too, but at 234 MB they stay outside git: `pnpm raw:fetch --tafsir` puts them in `.pipeline/sources/`, and the pipeline checks their hash on every run.
  - Editorial layer = `content/parts/*.json` + `content/works.json` (bibliography) + `content/journey.json`. Parts reference verses by surah + ayah range and never copy verse text.
  - User progress and reading preferences are per-device (localStorage). Issue reports go to `apps/web/.data/reports.jsonl`, or to Supabase/Postgres when `SUPABASE_URL` + `SUPABASE_SECRET_KEY` are set (the legacy `SUPABASE_SERVICE_ROLE_KEY` also works; table and grants in `supabase/migrations/`).
  - Part boundaries follow the traditional rukus where possible: cite them as `{ "work": "ruku-divisions", "locator": "Al-Baqarah, ruku 3 (2:21–29)" }`; the validator checks the range against the raw metadata.
- **Shared schema:** Zod schemas in `packages/schema` are the single source of truth — used to validate both LLM pipeline output and app-level types. Don't hand-roll parallel TypeScript interfaces that can drift from these. Cross-file rules (contiguity, citations, excerpt rights, raw integrity) live in `packages/content/src/validate.ts`.
- **Content pipeline:** standalone scripts in `apps/pipeline`, run offline/manually, never part of the user-facing runtime request path
- **Hosting:** Vercel (project Root Directory `apps/web`) + Supabase, or any single Node server. `apps/web/vercel.json` runs the server routes in Mumbai (`bom1`) and calls `/api/keepalive` daily so a free Supabase project isn't paused. Configuration is documented in `apps/web/.env.example`; `/internal-review` needs `REVIEW_PASSWORD` in production (`apps/web/proxy.ts`).
- **Installable app / offline reading:** `apps/web/app/manifest.ts`, the service worker `apps/web/public/sw.js` (production builds only) and `apps/web/components/pwa.tsx`. Pages are network-first, so online readers always get the current text; saved copies are only used offline.

## Conventions

- Arabic and translation text are always visually and semantically distinct in the UI — never merge them into one string or one styled block.
- RTL handling: Arabic verse text renders `dir="rtl"`; surrounding UI chrome stays LTR. Test both independently.
- Prefer editing/extending existing components over creating near-duplicate ones — check `apps/web/components` before adding new UI.
- Every new content-facing field added to the schema needs a one-line comment explaining what layer it belongs to (raw vs. editorial) and whether it's user-visible.
- Commit messages: short, imperative, scoped (`content-pipeline: add source-citation validation`).
- Service worker: bump `VERSION` in `apps/web/public/sw.js` whenever you change what it caches or how, and never let it cache `/api/*` or `/internal-review`.

## Commands

- Install: `pnpm install`
- Dev server: `pnpm dev` (http://localhost:3000; shows unreviewed drafts with a status banner. `/internal-review` needs `INTERNAL_REVIEW=true` in `apps/web/.env.local`)
- Production build: `pnpm build` (shows only Parts at `EDITOR_REVIEW` or beyond unless `CONTENT_VISIBILITY` is set; see `apps/web/.env.example`)
- Validate all content (raw integrity + schema + cross-file rules): `pnpm schema:validate`
- Validate a generated Part file against the schema: `pnpm schema:validate <file>`
- Fetch/refresh raw source data (verbatim, hashed): `pnpm raw:fetch [--suras=1,2] [--force]`
- Record Listen & Understand narration after editing any Part text: `pnpm narration:generate [--dry-run] [--prune]`, then commit the new clips in `apps/web/public/narration/`. It runs the open-source Kokoro voice locally (`tools/narration`, installed with npm outside the workspace; the first run downloads ~330 MB). What is said comes from `packages/content/src/story.ts`: the narrator reads only editorial text; the Qur'an is only ever a human reciter (`content/journey.json` → `recitation`) and translations are read by the listener's device. The reciter and the narration speed are reader preferences like those listed below. Never synthesize Qur'an audio, and never record or redistribute a translation as audio without the publisher's permission.
- Tests: `pnpm test` · Typecheck: `pnpm typecheck`
- Change a Part's review status: `pnpm content:status <part> <STATUS> --by "Name"`. **Human-only:** it refuses to run without an interactive terminal. Agents must never run it or edit `status`/`review.history` by hand (rule 6).
- New Parts are drafted in Claude Code sessions from the cited sources, as Parts 1–10 were. There is also a scripted way, not yet run with the real model: `pnpm pipeline:generate <range> [--attempts 3] [--dry-run]`, e.g. `2:67-73` (needs `pnpm raw:fetch --tafsir` once). It calls the paid Claude API. **Each run costs money: agents ask first**, `--dry-run` is free. A human chooses the range. It can only write `AI_GENERATED`, and writes nothing to `content/` unless every check passes: see `docs/drafting-pipeline.md`. Only public-domain tafsirs go to the model; copyrighted ones are added by a human.
- Reader preferences (depth, section order, script, translations, scholars first, theme) are client-only and mirrored onto `<html>` before first paint: see `docs/personalisation.md` and `apps/web/lib/reading-prefs.ts`. Preferences may change emphasis and order, never substance: a `scholarly_disagreement` always shows every view.

(Update this section as real scripts are added — keep it accurate, this is what the agent will actually run.)

## When in doubt

Ask, don't assume, for anything touching: segmentation boundaries, tafsir attribution, translation choice, or what counts as "established" vs. "scholarly interpretation." These are content/editorial calls, not engineering calls — flag them rather than silently picking an answer.

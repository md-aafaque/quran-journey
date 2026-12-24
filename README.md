# Qur'an Journey (working title)

A guided, sequential path through the Qur'an in short, connected **Parts**. Each Part shows:
- the Arabic text and a translation of its meaning;
- what is happening in the passage;
- what named scholars explain, and where they differ;
- takeaways and reflection;

and each connects to the Part before and after. Rules for AI agents working in this repo: [`AGENTS.md`](AGENTS.md).

**Pilot scope:** Al-Fatihah and Al-Baqarah 2:1–66, in 10 Parts. All ten are `AI_GENERATED` drafts awaiting human review.

**Reading your way** ([`docs/personalisation.md`](docs/personalisation.md)): a depth switch on every page (**Read · Understand · Study**), a section rail you can reorder, a first-visit setup at `/welcome`, `/settings`, and light/dark mode. Readers choose the Arabic script (Uthmani or Simple) and one or more translations (Saheeh International, Rowwad, Junagarhi Urdu, al-Omari Hindi). All of it is stored on the device only.

**Listen & Understand:** every Part plays as a guided audio lesson at the reader's depth. The Qur'an is recited by a human reciter (Maher al-Muaiqly by default; six to choose from); the translation is read aloud by the reader's own device; the Part's explanations are read by a recorded AI voice, word for word as on screen, with each kind of statement announced ("Scholarly explanation", "Our summary") so listeners can tell them apart.

**On phones:** the site installs like an app (home-screen icon, full-screen), and every Part a reader has opened stays readable offline. Settings → *On your phone* saves all Parts at once.

## Run it

```bash
pnpm install
pnpm dev            # http://localhost:3000
```

| Command | What it does |
|---|---|
| `pnpm schema:validate` | Raw-layer integrity, schema and cross-file rules for all content |
| `pnpm test` | Unit tests, including negative tests that prove each content rule actually fires |
| `pnpm build` | Production build (shows only reviewed Parts by default, see below) |
| `pnpm pipeline:generate <range>` | Draft the next Part with Claude, always as `AI_GENERATED` (paid API, see below) |
| `pnpm raw:fetch` | Re-download Qur'an text / translation verbatim and re-pin their hashes |
| `pnpm narration:generate` | Record the Listen & Understand narration for new or edited text (see below) |
| `pnpm content:status <part> <STATUS> --by "Name"` | Record a review step (human-only, interactive terminal) |

## How content is organised

```
content/
  raw/           RAW LAYER: verbatim downloads + manifest.json (license + sha256). Never edited.
  journey.json   which Parts, in which order, over which raw datasets
  works.json     bibliography: every tafsir / hadith work cited, with its rights status
  parts/*.json   EDITORIAL LAYER: one file per Part (validated by packages/schema)
```

Every claim in a Part is tagged with one of five types: `established`, `scholarly_interpretation`, `scholarly_disagreement`, `editorial_synthesis` or `reflection`. Every claim carries sources. The validator rejects:
- claims with no sources;
- an "established" claim that doesn't cite the Qur'an;
- a disagreement with fewer than two attributed views;
- verbatim excerpts from copyrighted works;
- gaps or overlaps between Parts;
- an AI actor moving a Part past `AI_GENERATED`;
- approval of sensitive Parts (belief, law, hadith, history, other faiths) without a scholar's sign-off.

## Drafting a Part

```bash
pnpm raw:fetch --tafsir                   # once per machine: the Arabic tafsir texts (234 MB, kept outside git)
ant auth login                            # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
pnpm pipeline:generate 2:67-73 --dry-run  # what would be sent, and an estimate of the cost
pnpm pipeline:generate 2:67-73
```

You choose the verses. Claude fills in the Part's own schema from two public-domain tafsirs, Ibn Kathir and al-Tabari, and a program checks the result: every rule above, and that every tafsir quote really is in the source. Problems go back to Claude, up to three attempts. A draft that passes is added as `AI_GENERATED`; if none does, `content/` stays as it was. Nothing in the pipeline can move a Part further. How it works, what it costs and what it can't check: [`docs/drafting-pipeline.md`](docs/drafting-pipeline.md).

## Reviewing a Part

1. Run `pnpm dev`, open **http://localhost:3000/internal-review**. It needs `INTERNAL_REVIEW=true` in `apps/web/.env.local`, which is already set locally. The page shows validation results, issue reports and every claim grouped by type, with its sources.
2. Check claims against the sources. Each source chip opens to show the exact location, and the Arabic excerpt for public-domain works. Fix text by editing `content/parts/000N-*.json`, then run `pnpm schema:validate`.
3. Record the step: `pnpm content:status 1 SOURCE_CHECKED --by "Your Name" --note "checked all citations"`. The order is `SOURCE_CHECKED → EDITOR_REVIEW → SCHOLAR_REVIEW → APPROVED → PUBLISHED`.
4. Commit the file. Git history is the audit trail.

## Sharing the pilot with friends

The production build hides anything below `EDITOR_REVIEW` (`CONTENT_VISIBILITY=reviewed`).

To let a closed group test unreviewed drafts, build with `CONTENT_VISIBILITY=drafts`. That is a deliberate editorial choice: every Part keeps its review-status banner, and every page is marked `noindex` so search engines leave the drafts out.

Issue reports are written to `apps/web/.data/reports.jsonl` locally, or to Supabase/Postgres when `SUPABASE_URL` and `SUPABASE_SECRET_KEY` are set (needed on serverless hosts such as Vercel; table in `supabase/migrations/`). Configuration: [`apps/web/.env.example`](apps/web/.env.example).

## Deploying

The app is set up for **Vercel** (pre-rendered pages on the CDN, two small server routes) with **Supabase** for issue reports.

1. **Supabase:** create a project and run `supabase/migrations/0001_reports.sql` in its SQL editor.
2. **Vercel:** import the repository with **Root Directory `apps/web`**. [`apps/web/vercel.json`](apps/web/vercel.json) runs the server routes in Mumbai (`bom1`) and calls `/api/keepalive` once a day, so a free Supabase project is never paused for inactivity.
3. Set the environment variables listed in [`apps/web/.env.example`](apps/web/.env.example), then deploy. Parts are pre-rendered, so redeploy after a review-status change.

Any Node host works too (`pnpm build && pnpm start`); without Supabase, reports are written to `apps/web/.data/reports.jsonl`.

## Sources & licensing (read before any public launch)

- **Qur'an text:** Tanzil Project, Uthmani v1.1, CC BY 3.0. Verbatim only, credit Tanzil with a link (done in the footer). Its notice is kept inside the stored file.
- **Qur'an text, Simple script:** Tanzil Project, Simple v1.1, same terms as above.
- **Translations:** Saheeh International (default), Rowwad Translation Center, Muhammad Junagarhi (Urdu) and Azizul Haq al-Omari (Hindi), all via QuranEnc.com. Republish only unmodified, credit the publisher + QuranEnc + version, and **keep them updated** (`pnpm raw:fetch --force` when QuranEnc publishes a new version). Commercial use isn't addressed by their terms; ask them before monetising. Which translations and scripts are offered is set in `content/journey.json`.
- **Tafsir:**
  - Ibn Kathir, al-Tabari and al-Qurtubi (Arabic originals) are public domain; short Arabic excerpts are quoted for verification.
  - The drafting pipeline reads Ibn Kathir and al-Tabari from a dataset by the [Tafsir Center for Quranic Studies](https://tafsir.net) (CC BY 4.0), pinned in `content/raw/manifest.json` and credited on the About page.
  - Al-Sa'di (d. 1956), Tafheem-ul-Qur'an and Ma'arif al-Qur'an are treated as copyrighted: cited and summarized only. **Get written permission for Tafheem and Ma'arif before a public launch.**
- **Recitation audio:** streamed verse by verse from [AlQuran Cloud](https://alquran.cloud) (Islamic Network), whose [terms](https://alquran.cloud/terms-and-conditions) allow streaming and embedding for personal and educational use; recitations remain their reciters', who may ask a commercial product to remove them. The reciters offered are listed in `content/journey.json`. Qur'an audio is never synthesized.
- **Narration voice:** [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M), an open-source speech model (Apache 2.0), run locally by `pnpm narration:generate` (in `tools/narration`, outside the workspace, so the app and Vercel never install it). It reads only the Parts' own text; after editing a Part, run it and commit the new clips in `apps/web/public/narration/` (named by a hash of their words, so only changed text is recorded again; `--prune` removes clips nothing uses). Translations are not recorded: they are read aloud by the reader's device, so no audio rendering of a publisher's translation is redistributed.

## Not built yet

- Accounts and cross-device sync.
- Offline listening (Listen & Understand needs a connection for the recitation; offline it reads along).

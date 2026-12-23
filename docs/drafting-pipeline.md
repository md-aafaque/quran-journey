# Drafting a Part with Claude

`pnpm pipeline:generate <range>` drafts the next Part and adds it to `content/` as `AI_GENERATED`. It takes over the slow first pass: reading two long Arabic tafsirs and filling in the Part's structure, with a source on every claim. The result is still an unreviewed draft. Only named people can move it further.

## Using it

```bash
pnpm raw:fetch --tafsir                   # once per machine: the tafsir texts (234 MB, kept outside git)
ant auth login                            # or set ANTHROPIC_API_KEY
pnpm pipeline:generate 2:67-73 --dry-run  # free: writes the full prompt to a file and estimates the cost
pnpm pipeline:generate 2:67-73            # paid; add --attempts 1 to stop after the first answer
```

The [ant CLI](https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart) signs you in through the browser. API use is billed to your Claude Console account. The command needs Node 22.13 or later.

You choose the range, because where a Part begins and ends is an editorial decision. It must start right after the last Part.

Once a draft is in:

1. Check every claim against its source.
2. Add what al-Sa'di, Tafheem-ul-Qur'an and Ma'arif al-Qur'an say yourself. They are copyrighted, so the model never sees them and may not cite them.
3. Update `scope` in `content/journey.json` and the pilot scope in `README.md`.
4. Run `pnpm schema:validate`, then commit. From there the [review steps](../README.md#reviewing-a-part) are the same as for any Part.

## What happens in a run

1. **Plan.** The command refuses a range that skips or repeats verses, and stops if the existing content has errors. Nothing has been spent at this point.
2. **Gather.** The model gets the verses in Arabic, what Ibn Kathir and al-Tabari say about each, the edges of the rukus, the previous Part's verses and closing link, and the verses that follow. It gets no translation, no copyrighted work, and none of the modern editors' footnotes.
3. **Ask.** Claude Opus 5.6 fills in a JSON schema made from the app's own Part schema (`PartDraft` in `packages/schema`). It has no field for the verse range, the status or the review history. The command sets those itself: always `AI_GENERATED`, with the exact model that answered recorded as an `ai` actor.
4. **Check.** Each answer has to pass:
   - the Part schema, including which kind of statement each section may hold;
   - every cross-file rule that `pnpm schema:validate` applies, with the new Part in place;
   - a quote check. Every tafsir citation must quote at least four words in a row that really are in that tafsir on that verse, and that are more than the verse itself. The quote is saved in the source's own characters. A reference to a verse the model wasn't given must come with a few of its Arabic words, which are checked and then dropped.
5. **Correct.** If anything fails, the model gets the whole list of problems and tries again, three attempts in all by default.
6. **Save or stop.** A draft that passes is written to `content/parts/` and listed in `content/journey.json`, uncommitted. If none passes, `content/` is left exactly as it was and the command exits with an error.

Each run keeps its prompt, every answer and a report of the problems, time and cost in `.pipeline/runs/`, which git ignores.

## What the checks can't tell you

They show that a quote is real. They can't show that:

- the English says what the Arabic says;
- the quote supports the claim, or a verse referred to fits it;
- a statement is in the right category, or every sensitive one is flagged for a scholar;
- nothing important was left out.

That is what the review is for.

## Cost and time

**These are estimates. No draft has been generated with the real API yet.** For 2:67–73, at December 2026 prices ($4 per million tokens read, $20 per million written):

| | Tokens read | Tokens written | Cost |
|---|---|---|---|
| First draft passes | about 49,000 | 20,000 (assumed, thinking included) | about $0.60 |
| All three attempts needed | about 210,000 in total | 60,000 | about $2 |
| The most three attempts can cost | about 343,000 in total | 192,000 (the limit) | about $5.20 |

The time per attempt hasn't been measured. Every run prints its real tokens, seconds and cost, so replace this table after the first one. Longer passages cost more to read: the ranges of Parts 1–10 hold roughly 14,000 to 99,000 tokens of tafsir each. The command refuses anything over 200,000.

## The tafsir texts

They come from a dataset by the [Tafsir Center for Quranic Studies](https://tafsir.net) ([on Hugging Face](https://huggingface.co/datasets/tafsircenter/tafsir-mcp-data), CC BY 4.0). The file is raw-layer data: downloaded byte for byte from one fixed revision and pinned by hash in `content/raw/manifest.json`. It is too big for git, so it lives in `.pipeline/sources/`, and its hash is checked on every run.

The editors' footnotes are marked in the file and removed before anything is sent. In 12 of the 6,236 verses the marks don't pair up, so a note can't be told apart from the tafsir. The command refuses those verses: 1:1, 2:58, 2:59, 3:1, 3:90, 19:56, 19:57, 21:87, 39:36, 58:15, 74:9 and 74:10.

## The code

Everything is in `apps/pipeline/src/`:

| File | What it does |
|---|---|
| `generate.ts` | the command |
| `draft.ts` | plans the Part, checks answers, repeats, saves |
| `prompt.ts` | the instructions and the material the model gets |
| `citations.ts` | the quote check |
| `tafsir.ts` | reads the tafsir file and removes the editors' notes |
| `claude.ts` | the only file that knows about the API: model, price, schema |

The tests put a stand-in in place of the model, so `pnpm test` needs no network, API access or tafsir download.

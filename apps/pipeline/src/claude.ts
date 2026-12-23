/** Asks Claude for a draft, as JSON that follows the Part's own schema. */
import Anthropic from "@anthropic-ai/sdk";
import { jsonSchemaOutputFormat } from "@anthropic-ai/sdk/helpers/json-schema";
import { Citation, PartDraft } from "@quran-journey/schema";
import { z } from "zod";
import type { Ask } from "./draft";

export const MODEL = "claude-opus-5-6";

/** The model's thinking counts too, so this is several times what a Part needs. */
export const MAX_TOKENS_OUT = 64_000;

/** US dollars per million tokens, December 2026: https://platform.claude.com/docs/en/about-claude/pricing */
const PRICE = { in: 4, out: 20 };

export const dollars = (tokensIn: number, tokensOut: number) => (tokensIn * PRICE.in + tokensOut * PRICE.out) / 1e6;

/**
 * One conversation with Claude. It signs in the way the Anthropic SDK does: ANTHROPIC_API_KEY, or `ant auth login`.
 * It retries more than the SDK's usual twice, so that a brief outage doesn't waste the attempts already paid for.
 */
export function askClaude(system: string, works: string[], client = new Anthropic({ maxRetries: 5 })): Ask {
  const { type, schema } = jsonSchemaOutputFormat(draftJsonSchema(works));
  const conversation: Anthropic.MessageParam[] = [];
  return async (content) => {
    const question: Anthropic.MessageParam = { role: "user", content };
    const started = Date.now();
    // No prompt caching: a run is one to three requests, often more than the cache's five minutes apart.
    const reply = await client.messages
      .stream({
        model: MODEL,
        max_tokens: MAX_TOKENS_OUT,
        system,
        messages: [...conversation, question],
        output_config: { effort: "high", format: { type, schema } },
      })
      .finalMessage();
    const { input_tokens: tokensIn, output_tokens: tokensOut } = reply.usage;
    const facts = { model: reply.model, seconds: Math.round((Date.now() - started) / 1000), tokensIn, tokensOut, dollars: dollars(tokensIn, tokensOut) };
    const text = reply.content.findLast((block) => block.type === "text")?.text;
    if (reply.stop_reason !== "end_turn" || !text)
      return { ...facts, refused: reply.stop_reason === "refusal", stopped: `the model stopped without a complete answer (${reply.stop_reason}).` };
    conversation.push(question, { role: "assistant", content: reply.content });
    return { ...facts, text };
  };
}

/** The draft's schema in the form structured outputs need, with only the works the model was given. */
export function draftJsonSchema(works: string[]): { type: "object" } {
  const schema = z.toJSONSchema(PartDraft, {
    reused: "ref",
    override: ({ zodSchema, jsonSchema }) => {
      delete jsonSchema.default;
      if ((zodSchema as unknown) !== Citation) return;
      // The locator goes last: a list can end early when its items end in long free text.
      const { excerpt, note, locator } = jsonSchema.properties!;
      jsonSchema.properties = { work: { type: "string", enum: works }, excerpt: excerpt!, note: note!, locator: locator! };
    },
  });
  requireEverything(schema);
  return schema as { type: "object" };
}

/** The model can overlook an optional property, so each one is required, and null stands for "none". */
function requireEverything(node: unknown): void {
  if (!node || typeof node !== "object") return;
  const object = node as { properties?: Record<string, unknown>; required?: string[] };
  if (object.properties) {
    for (const [key, value] of Object.entries(object.properties))
      if (!object.required?.includes(key)) object.properties[key] = { anyOf: [value, { type: "null" }] };
    object.required = Object.keys(object.properties);
  }
  Object.values(node).forEach(requireEverything);
}

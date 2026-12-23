import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { MODEL, askClaude, draftJsonSchema } from "./claude";

const WORKS = ["tafsir-ibn-kathir", "quran"];

/** The API, played by a function: answers each request with the next of these stop reasons and texts. */
function fakeApi(...answers: Array<{ stop: string; text: string }>) {
  const requests: Array<{ model: string; messages: Array<{ role: string; content: unknown }>; output_config: { effort: string; format: { type: string; schema: object } } }> = [];
  const thinking = { type: "thinking", thinking: "", signature: "signed" };
  const fetch = (_url: unknown, init?: { body?: unknown }) => {
    requests.push(JSON.parse(String(init?.body)));
    const { stop, text } = answers[requests.length - 1]!;
    const events = [
      { type: "message_start", message: { id: "msg", type: "message", role: "assistant", model: "claude-opus-5-6", content: [], stop_reason: null, usage: { input_tokens: 50_000, output_tokens: 1 } } },
      { type: "content_block_start", index: 0, content_block: { ...thinking, signature: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: "signed" } },
      { type: "content_block_stop", index: 0 },
      { type: "content_block_start", index: 1, content_block: { type: "text", text: "" } },
      { type: "content_block_delta", index: 1, delta: { type: "text_delta", text } },
      { type: "content_block_stop", index: 1 },
      { type: "message_delta", delta: { stop_reason: stop }, usage: { output_tokens: 20_000 } },
      { type: "message_stop" },
    ];
    const body = events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
    return Promise.resolve(new Response(body, { headers: { "content-type": "text/event-stream" } }));
  };
  const ask = askClaude("Instructions", WORKS, new Anthropic({ apiKey: "test", fetch: fetch as typeof globalThis.fetch }));
  return { ask, requests, thinking };
}

describe("asking Claude", () => {
  it("asks for the Part's schema and reports the model, tokens and cost", async () => {
    const { ask, requests } = fakeApi({ stop: "end_turn", text: '{"title":"x"}' });
    expect(await ask("Materials")).toMatchObject({ text: '{"title":"x"}', model: "claude-opus-5-6", tokensIn: 50_000, tokensOut: 20_000, dollars: 0.6 });
    expect(requests[0]).toMatchObject({ model: MODEL, output_config: { effort: "high", format: { type: "json_schema" } }, messages: [{ role: "user", content: "Materials" }] });
  });

  it("sends a correction with the whole conversation, the model's thinking unchanged", async () => {
    const { ask, requests, thinking } = fakeApi({ stop: "end_turn", text: "{}" }, { stop: "end_turn", text: "{}" });
    await ask("Materials");
    await ask("Problems");
    expect(requests[1]!.messages).toMatchObject([
      { role: "user", content: "Materials" },
      { role: "assistant", content: [thinking, { type: "text", text: "{}" }] },
      { role: "user", content: "Problems" },
    ]);
  });

  it("leaves an unfinished answer out of the conversation", async () => {
    const { ask, requests } = fakeApi({ stop: "max_tokens", text: '{"title":' }, { stop: "refusal", text: "No." });
    const first = await ask("Materials");
    expect(first.text).toBeUndefined();
    expect(first).toMatchObject({ refused: false, stopped: "the model stopped without a complete answer (max_tokens).", dollars: 0.6 });
    expect(await ask("Materials")).toMatchObject({ refused: true });
    expect(requests[1]!.messages).toHaveLength(1);
  });
});

describe("the schema sent to the API", () => {
  const objects: Array<{ properties: Record<string, { enum?: string[] }>; required: string[] }> = [];
  JSON.stringify(draftJsonSchema(WORKS), (_key, node) => {
    if (node?.properties) objects.push(node);
    return node;
  });

  it("requires every property, so that the model can't overlook one", () => {
    expect(objects.length).toBeGreaterThan(4);
    for (const { properties, required } of objects) expect(required).toEqual(Object.keys(properties));
  });

  it("allows only the works the model was given", () => {
    const citations = objects.filter((o) => "locator" in o.properties);
    expect(citations.length).toBeGreaterThan(0);
    for (const { properties } of citations) expect(properties.work?.enum).toEqual(WORKS);
  });

  it("has no field for a status, a review or a place in the journey", () => {
    const fields = Object.keys(objects[0]!.properties);
    expect(fields).toContain("tafsirInsights");
    for (const name of ["id", "status", "review", "partNumber", "surah", "startAyah", "endAyah"]) expect(fields).not.toContain(name);
  });
});

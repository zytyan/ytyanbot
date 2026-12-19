import { assert, assertEquals, assertRejects } from "@std/assert";
import { createAiGenerator } from "../../src/ai/providers.ts";
import { SDK_PAYLOAD_FORMAT } from "../../src/ai/messages.ts";
import { MODEL_OPTIONS, parseModelCallback, supportsImages } from "../../src/ai/types.ts";
import type { AiMessage, AiRequest, AiResult } from "../../src/ai/types.ts";
import { parseConfig } from "../../src/config.ts";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const user = (overrides: Partial<AiMessage> = {}): AiMessage => ({
  chatId: -1,
  messageId: 1,
  sentAt: 1_700_000_000,
  userId: 7,
  username: "测试用户",
  role: "user",
  messageType: "text",
  text: "你好",
  media: [],
  ...overrides,
});
const assistant = (result: AiResult): AiMessage =>
  user({
    messageId: 2,
    role: "model",
    text: result.displayText,
    assistantPayload: result.assistantPayload,
    assistantPayloadFormat: result.assistantPayloadFormat,
  });
const request = (messages: AiMessage[], overrides: Partial<AiRequest> = {}): AiRequest => ({
  sessionId: 9,
  provider: "gemini",
  model: "gemini-3-flash-preview",
  systemPrompt: "system",
  messages,
  newMessages: messages.slice(-1),
  historyRebuildLossy: false,
  allowCodeExecution: true,
  explicitCache: false,
  state: {},
  ...overrides,
});
const config = parseConfig(`
database-path: /tmp/unused.db
gemini-key: mock-gemini
cliproxyapi-key: mock-cpa
cliproxyapi-base-url: https://cpa.example
openai-key: mock-openai
deepseek-key: mock-deepseek
deepseek-base-url: https://deepseek.example
`);
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });
const nativeResponse = () => ({
  candidates: [{
    content: { role: "model", parts: [{ text: "回答", thoughtSignature: "AQID" }] },
    finishReason: "STOP",
  }],
  usageMetadata: {
    promptTokenCount: 11,
    cachedContentTokenCount: 4,
    candidatesTokenCount: 3,
    thoughtsTokenCount: 2,
  },
  unknown_field: { must_preserve: true },
});
const interactionResponse = () => ({
  id: "interaction-2",
  status: "completed",
  steps: [{ type: "thought", signature: "AQID", summary: [{ type: "text", text: "思考" }] }, {
    type: "model_output",
    content: [{ type: "text", text: "完成" }],
  }],
  usage: {
    total_input_tokens: 20,
    total_cached_tokens: 5,
    total_output_tokens: 4,
    total_thought_tokens: 2,
  },
});
const deepseekResponse = () => ({
  id: "mock",
  created: 1,
  model: "deepseek-v4-flash",
  object: "chat.completion",
  choices: [{
    index: 0,
    message: { role: "assistant", content: "回答", reasoning_content: "思考" },
    finish_reason: "stop",
  }],
  usage: {
    prompt_tokens: 12,
    prompt_cache_hit_tokens: 4,
    completion_tokens: 7,
    completion_tokens_details: { reasoning_tokens: 3 },
    total_tokens: 19,
  },
});
type Call = { url: string; headers: Headers; body: Record<string, unknown> };
function intercepted(responder: (call: Call, index: number) => Response) {
  const calls: Call[] = [];
  const fetcher: typeof fetch = (input, init) => {
    const call = {
      url: String(input),
      headers: new Headers(init?.headers),
      body: JSON.parse(String(init?.body)),
    };
    calls.push(call);
    return Promise.resolve(responder(call, calls.length));
  };
  return { calls, generate: createAiGenerator(() => config, fetcher, () => Promise.resolve()) };
}

const openaiResponse = (model: string) => ({
  id: "resp_1",
  model,
  status: "completed",
  output: [
    { type: "reasoning", id: "rs_1", summary: [], encrypted_content: "opaque" },
    {
      type: "message",
      id: "msg_1",
      role: "assistant",
      phase: "final_answer",
      content: [{ type: "output_text", text: "回答", annotations: [] }],
    },
  ],
  usage: {
    input_tokens: 12,
    input_tokens_details: { cached_tokens: 4 },
    output_tokens: 7,
    output_tokens_details: { reasoning_tokens: 3 },
    total_tokens: 19,
  },
});

Deno.test("OpenAI Responses replays encrypted reasoning and images locally without Gemini state", async () => {
  const mock = intercepted(({ body }) => json(openaiResponse(String(body.model))));
  const options = {
    provider: "openai" as const,
    model: "gpt-6.3-astra",
    explicitCache: true,
    state: { geminiInteractionId: "old", windowStartMessageId: 1, geminiCacheName: "cached" },
  };
  const photo = user({
    media: [{ kind: "image", mimeType: "image/jpeg", bytes: new Uint8Array([1, 2, 3]) }],
  });
  const first = await mock.generate(request([photo], options));
  const { url, headers, body } = mock.calls[0]!;
  assertEquals(url, "https://api.openai.com/v1/responses");
  assertEquals(headers.get("authorization"), "Bearer mock-openai");
  assertEquals(body.model, options.model);
  assertEquals(body.store, false);
  assertEquals(body.include, ["reasoning.encrypted_content"]);
  assertEquals(body.tools, [{ type: "web_search" }]);
  assertEquals(body.max_tool_calls, 3);
  assertEquals(first.displayText, "回答");
  assertEquals(first.state, {});
  assertEquals(first.usage, {
    inputTokens: 12,
    cachedInputTokens: 4,
    outputTokens: 7,
    thinkingTokens: 3,
  });
  const saved = JSON.parse(decoder.decode(first.assistantPayload));
  assertEquals(saved.provider, "openai");
  assertEquals(saved.mode, "openai-responses");
  assertEquals(saved.native, openaiResponse(options.model).output);
  assertEquals(
    saved.messages[0].content[0].providerOptions.openai.reasoningEncryptedContent,
    "opaque",
  );
  const history = [photo, assistant(first), user({ messageId: 3 })];
  await mock.generate(request(history, options));
  const follow = mock.calls[1]!.body;
  assertEquals(follow.previous_response_id, undefined);
  const input = follow.input as Record<string, unknown>[];
  assertEquals(input[0]!.role, "developer");
  assertEquals((input[1]!.content as unknown[])[1], {
    type: "input_image",
    image_url: "data:image/jpeg;base64,AQID",
  });
  assertEquals(input[2]!.encrypted_content, "opaque");
  assertEquals(input[3]!.content, "回答");
  assertEquals(input[4]!.role, "user");
  await mock.generate(
    request(history, { ...options, model: "gpt-6.2-sol", historyRebuildLossy: true }),
  );
  assertEquals(mock.calls[2]!.body.model, "gpt-6.2-sol");
  assertEquals(mock.calls[2]!.body.tools, undefined);
  assertEquals(mock.calls[2]!.body.max_tool_calls, undefined);
  const rebuilt = JSON.stringify(mock.calls[2]!.body.input);
  assert(rebuilt.includes("回答") && !rebuilt.includes("opaque"));
});

Deno.test("Astra shows cited links once and replays the answer without old search calls", async () => {
  const options = { provider: "openai" as const, model: "gpt-6.3-astra" };
  const response = openaiResponse(options.model);
  const citation = {
    type: "url_citation",
    start_index: 0,
    end_index: 2,
    title: "来源",
    url: "https://example.org/a",
  };
  const output = [
    response.output[0],
    {
      type: "web_search_call",
      id: "ws_1",
      status: "completed",
      action: { type: "search", query: "query" },
    },
    {
      ...response.output[1],
      content: [{
        type: "output_text",
        text: "回答 [原文](https://example.org/b)",
        annotations: [citation, citation, { ...citation, url: "https://example.org/b" }],
      }],
    },
  ];
  const mock = intercepted(() => json({ ...response, output }));
  const first = await mock.generate(request([user()], options));
  assertEquals(
    first.displayText,
    "回答 [原文](https://example.org/b)\n\n搜索来源：\n- [来源](https://example.org/a)",
  );
  const saved = JSON.parse(decoder.decode(first.assistantPayload));
  assertEquals(saved.native, output);
  assert(JSON.stringify(saved.messages).includes("ws_1"));
  assertEquals(first.usage.outputTokens, 7);
  await mock.generate(request([user(), assistant(first), user({ messageId: 3 })], options));
  assertEquals(mock.calls.length, 2);
  const history = JSON.stringify(mock.calls[1]!.body.input);
  assert(history.includes("opaque") && history.includes("回答"));
  assert(!history.includes("ws_1") && !history.includes("搜索来源"));
});

Deno.test("OpenAI rejects missing credentials and does not retry an authentication failure", async () => {
  const input = request([user()], { provider: "openai", model: "gpt-6.2-sol" });
  await assertRejects(
    () => createAiGenerator(() => ({ ...config, openaiKey: "" }))(input),
    Error,
    "API Key 未配置",
  );
  const mock = intercepted(() => json({ error: { message: "invalid key" } }, 401));
  await assertRejects(() => mock.generate(input), Error, "invalid key");
  assertEquals(mock.calls.length, 1);
});

Deno.test("DeepSeek SDK preserves native payload, reasoning replay and usage exactly once", async () => {
  const mock = intercepted(() => json(deepseekResponse()));
  const first = await mock.generate(
    request([user()], { provider: "deepseek", model: "deepseek-v4-flash" }),
  );
  assertEquals(first.displayText, "回答");
  assertEquals(first.usage, {
    inputTokens: 12,
    cachedInputTokens: 4,
    outputTokens: 7,
    thinkingTokens: 3,
  });
  assertEquals(first.assistantPayloadFormat, SDK_PAYLOAD_FORMAT);
  assertEquals(JSON.parse(decoder.decode(first.raw)), deepseekResponse());
  await mock.generate(
    request([user(), assistant(first), user({ messageId: 3 })], {
      provider: "deepseek",
      model: "deepseek-v4-flash",
    }),
  );
  const messages = mock.calls[1]!.body.messages as Record<string, unknown>[];
  assertEquals(messages[2]!.reasoning_content, "思考");
  assertEquals(mock.calls[0]!.url, "https://deepseek.example/chat/completions");
  assertEquals(mock.calls[0]!.headers.get("authorization"), "Bearer mock-deepseek");
  assertEquals(mock.calls[0]!.body.thinking, { type: "enabled" });
});

Deno.test("DeepSeek vision receives images while text-only selection does not", async () => {
  const mock = intercepted(() => json(deepseekResponse()));
  const message = user({
    messageType: "image",
    media: [{ kind: "image", mimeType: "image/png", bytes: new Uint8Array([1, 2, 3]) }],
  });
  await mock.generate(
    request([message], { provider: "deepseek", model: "deepseek-v4-flash-vision-exp" }),
  );
  const vision = mock.calls[0]!.body.messages as { content: unknown }[];
  assertEquals(vision[1]!.content, [
    { type: "text", text: "[ 测试用户 2023-11-15 06:13:20 ]\n你好" },
    { type: "image_url", image_url: { url: "data:image/png;base64,AQID" } },
  ]);
  await mock.generate(request([message], { provider: "deepseek", model: "deepseek-v4-flash" }));
  assert(!JSON.stringify(mock.calls[1]!.body).includes("image_url"));
  await assertRejects(
    () =>
      mock.generate(
        request([user({ text: undefined, messageType: "video" })], {
          provider: "deepseek",
          model: "deepseek-v4-flash",
        }),
      ),
    Error,
    "当前模型不处理视频",
  );
  assertEquals(mock.calls.length, 2);
});

Deno.test("paused CPA and archived Sub2API models make zero API requests", async () => {
  const mock = intercepted(() => json(nativeResponse()));
  for (
    const model of [
      "claude-sonnet-4-6",
      "claude-opus-5-5-high",
      "gemini-3.8-flash-high",
      "gemini-4-hydrogen-xhigh",
      "gemini-4-argon-high",
      "gemini-4-neon-xhigh",
      "unknown",
    ]
  ) {
    await assertRejects(
      () => mock.generate(request([user()], { provider: "cliproxyapi", model })),
      Error,
      "CPA 模型已暂停",
    );
  }
  await assertRejects(
    () => mock.generate(request([user()], { provider: "sub2api" as AiRequest["provider"] })),
    Error,
    "unsupported AI provider",
  );
  assertEquals(mock.calls.length, 0);
});

Deno.test("DeepSeek vision merges adjacent photo and text but keeps images before an assistant reply", async () => {
  const mock = intercepted(() => json(deepseekResponse()));
  const photo = user({
    text: undefined,
    messageType: "image",
    media: [{ kind: "image", mimeType: "image/png", bytes: new Uint8Array([1, 2, 3]) }],
  });
  const vision = { provider: "deepseek" as const, model: "deepseek-v4-flash-vision-exp" };
  await mock.generate(request([photo, user({ messageId: 2, text: "describe" })], vision));
  const adjacent = mock.calls[0]!.body.messages as Record<string, unknown>[];
  assertEquals(adjacent.length, 2);
  assert(JSON.stringify(adjacent[1]).includes("image_url"));
  await mock.generate(
    request([
      photo,
      user({ role: "model", messageId: 2, text: "old answer" }),
      user({ messageId: 3, text: "followup" }),
    ], vision),
  );
  const followup = mock.calls[1]!.body.messages as Record<string, unknown>[];
  assert(JSON.stringify(followup[1]).includes("image_url"));
  assert(!JSON.stringify(followup.at(-1)).includes("image_url"));
  assertEquals(photo.media.length, 1);
});

Deno.test("Gemini SDK Interactions preserves signature, state and delta continuation", async () => {
  const mock = intercepted(() => json(interactionResponse()));
  const first = await mock.generate(request([user()]));
  assertEquals(first.displayText, "完成");
  assertEquals(first.state.geminiInteractionId, "interaction-2");
  assertEquals(first.usage, {
    inputTokens: 20,
    cachedInputTokens: 5,
    outputTokens: 6,
    thinkingTokens: 2,
  });
  assertEquals(mock.calls[0]!.headers.get("Api-Revision"), "2026-05-20");
  await mock.generate(
    request([user(), assistant(first), user({ messageId: 3 })], { state: first.state }),
  );
  assertEquals(mock.calls[1]!.body.previous_interaction_id, "interaction-2");
  assertEquals((mock.calls[1]!.body.input as unknown[]).length, 1);
  await mock.generate(request([user(), assistant(first), user({ messageId: 3 })]));
  const steps = mock.calls[2]!.body.input as Record<string, unknown>[];
  assertEquals(steps.find((step) => step.type === "thought")?.signature, "AQID");
});

Deno.test("Expired Interactions retries full history once; compatible endpoint falls back to native", async () => {
  const mock = intercepted((_call, index) =>
    index <= 2 ? json({ error: { message: "unsupported" } }, 404) : json(nativeResponse())
  );
  const result = await mock.generate(
    request([user()], { state: { geminiInteractionId: "expired", windowStartMessageId: 1 } }),
  );
  assertEquals(result.displayText, "回答");
  assertEquals(mock.calls.length, 3);
  assertEquals(mock.calls[0]!.body.previous_interaction_id, "expired");
  assertEquals(mock.calls[1]!.body.previous_interaction_id, undefined);
  assert(mock.calls[2]!.url.endsWith(":generateContent"));
  assertEquals(result.state, {});
});

Deno.test("Native legacy payloads replay exactly, including unknown signed tool parts", async () => {
  const native = {
    role: "model",
    parts: [{ text: "old", thoughtSignature: "signed" }, { custom_field: { secret: "preserve" } }],
  };
  const mock = intercepted(() => json(nativeResponse()));
  await mock.generate(
    request([
      user(),
      user({
        role: "model",
        messageId: 2,
        sentAt: Math.floor(Date.now() / 1000),
        text: "old",
        assistantPayloadFormat: "gemini-content-v1",
        assistantPayload: encoder.encode(JSON.stringify(native)),
      }),
      user({ messageId: 3 }),
    ], { explicitCache: true, model: "gemini-3.8-flash" }),
  );
  assertEquals((mock.calls[0]!.body.contents as unknown[])[1], native);
});

Deno.test("Legacy Interactions steps and DeepSeek reasoning replay without flattening", async () => {
  const steps = [{ type: "thought", signature: "signed", summary: [] }, {
    type: "model_output",
    content: [{ type: "text", text: "old" }],
  }, { type: "google_search_result", result: "keep" }];
  const gemini = intercepted(() => json(interactionResponse()));
  await gemini.generate(
    request([
      user(),
      user({
        role: "model",
        messageId: 2,
        text: "old",
        assistantPayloadFormat: "gemini-interaction-steps-v1",
        assistantPayload: encoder.encode(JSON.stringify(steps)),
      }),
      user({ messageId: 3 }),
    ]),
  );
  assertEquals((gemini.calls[0]!.body.input as unknown[]).slice(1, 4), steps);
  const message = {
    role: "assistant",
    content: "old",
    reasoning_content: "retain",
    unknown: "native",
  };
  const deepseek = intercepted(() => json(deepseekResponse()));
  await deepseek.generate(
    request([
      user(),
      user({
        role: "model",
        messageId: 2,
        text: "old",
        assistantPayloadFormat: "deepseek-message-v1",
        assistantPayload: encoder.encode(JSON.stringify(message)),
      }),
      user({ messageId: 3 }),
    ], { provider: "deepseek", model: "deepseek-v4-flash" }),
  );
  assertEquals((deepseek.calls[0]!.body.messages as unknown[])[2], message);
});

Deno.test("Provider/model switching does not replay another provider's opaque payload", async () => {
  const mock = intercepted(() => json(deepseekResponse()));
  await mock.generate(request([
    user(),
    user({
      role: "model",
      messageId: 2,
      text: "portable",
      assistantPayloadFormat: SDK_PAYLOAD_FORMAT,
      assistantPayload: encoder.encode(
        JSON.stringify({
          provider: "gemini",
          mode: "interactions",
          messages: [{ role: "assistant", content: "MUST_NOT_REPLAY" }],
        }),
      ),
    }),
    user({ messageId: 3 }),
  ], { provider: "deepseek", model: "deepseek-v4-flash", historyRebuildLossy: true }));
  assert(!JSON.stringify(mock.calls[0]!.body).includes("MUST_NOT_REPLAY"));
  assert(JSON.stringify(mock.calls[0]!.body).includes("portable"));
});

Deno.test("Transient errors have five bounded attempts and cancellation/missing key makes no request", async () => {
  const mock = intercepted(() => json({ error: { message: "busy" } }, 503));
  await assertRejects(() => mock.generate(request([user()])));
  assertEquals(mock.calls.length, 5);
  const abort = new AbortController();
  abort.abort(new Error("cancelled"));
  await assertRejects(
    () => mock.generate(request([user()], { signal: abort.signal })),
    Error,
    "cancelled",
  );
  assertEquals(mock.calls.length, 5);
  await assertRejects(
    () =>
      createAiGenerator(() => ({ ...config, geminiKey: "" }))(
        request([user()], { explicitCache: true }),
      ),
    Error,
    "API Key 未配置",
  );
});

Deno.test("Corrupt legacy payload is rejected rather than dropping its signatures", async () => {
  const mock = intercepted(() => json(nativeResponse()));
  await assertRejects(() =>
    mock.generate(
      request([
        user(),
        user({
          role: "model",
          assistantPayloadFormat: "gemini-content-v1",
          assistantPayload: encoder.encode("{bad"),
        }),
        user({ messageId: 3 }),
      ], { explicitCache: true }),
    )
  );
  assertEquals(mock.calls.length, 0);
});

Deno.test("transient recovery returns successful usage once and terminal errors do not retry", async () => {
  for (const status of [408, 429, 503]) {
    const mock = intercepted((_call, index) =>
      index === 1 ? json({ error: { message: "temporary" } }, status) : json(nativeResponse())
    );
    const result = await mock.generate(request([user()], { explicitCache: true }));
    assertEquals(mock.calls.length, 2);
    assertEquals(result.usage.inputTokens, 11);
    assertEquals(result.usage.outputTokens, 5);
  }
  for (const status of [400, 401, 403, 404]) {
    const mock = intercepted(() => json({ error: { message: "terminal" } }, status));
    await assertRejects(() => mock.generate(request([user()], { explicitCache: true })));
    assertEquals(mock.calls.length, 1);
  }
});

Deno.test("cancelling retry backoff sends no further generation attempts", async () => {
  const abort = new AbortController();
  let calls = 0, waits = 0;
  const generate = createAiGenerator(() => config, () => {
    calls++;
    return Promise.resolve(json({ error: { message: "busy" } }, 503));
  }, (_delay, signal) => {
    waits++;
    abort.abort(new Error("cancelled during backoff"));
    return Promise.reject(signal!.reason);
  });
  await assertRejects(
    () => generate(request([user()], { explicitCache: true, signal: abort.signal })),
    Error,
    "cancelled during backoff",
  );
  assertEquals([calls, waits], [1, 1]);
});

Deno.test("native Gemini usage includes tool-use prompts and adds reasoning only once", async () => {
  const body = nativeResponse();
  const mock = intercepted(() =>
    json({
      ...body,
      usageMetadata: {
        promptTokenCount: 5210,
        toolUsePromptTokenCount: 4194,
        candidatesTokenCount: 283,
        thoughtsTokenCount: 305,
        totalTokenCount: 9992,
      },
    })
  );
  const result = await mock.generate(request([user()], { explicitCache: true }));
  assertEquals(result.usage.inputTokens, 9404);
  assertEquals(result.usage.outputTokens, 588);
  assertEquals(result.usage.thinkingTokens, 305);
});

Deno.test("SDK round-trips Gemini provider-executed code results without local tool execution", async () => {
  const wire = {
    ...nativeResponse(),
    candidates: [{
      content: {
        role: "model",
        parts: [
          { executableCode: { language: "PYTHON", code: "print(1)" }, thoughtSignature: "AQID" },
          { codeExecutionResult: { outcome: "OUTCOME_OK", output: "1" } },
          { text: "结果是 1" },
        ],
      },
      finishReason: "STOP",
    }],
  };
  const mock = intercepted(() => json(wire));
  const first = await mock.generate(
    request([user()], { explicitCache: true, model: "gemini-3.8-flash" }),
  );
  assertEquals(mock.calls.length, 1);
  await mock.generate(
    request([
      user(),
      { ...assistant(first), sentAt: Math.floor(Date.now() / 1000) },
      user({ messageId: 3 }),
    ], {
      explicitCache: true,
      model: "gemini-3.8-flash",
    }),
  );
  const contents = mock.calls[1]!.body.contents as { parts: Record<string, unknown>[] }[];
  assert(contents.some((content) => content.parts.some((part) => part.executableCode)));
  assert(contents.some((content) => content.parts.some((part) => part.codeExecutionResult)));
});

Deno.test("Interactions window change and lossy rebuild never reuse a stale remote chain", async () => {
  const mock = intercepted(() => json(interactionResponse()));
  const state = { geminiInteractionId: "stale", windowStartMessageId: 999 };
  await mock.generate(request([user()], { state }));
  await mock.generate(
    request([user()], { state: { ...state, windowStartMessageId: 1 }, historyRebuildLossy: true }),
  );
  mock.calls.forEach((call) => assertEquals(call.body.previous_interaction_id, undefined));
});

Deno.test("Provider response bytes are retained verbatim, not reconstructed from SDK's parsed body", async () => {
  const raw = `\n ${JSON.stringify(nativeResponse(), null, 2)}\n`;
  const generate = createAiGenerator(
    () => config,
    () => Promise.resolve(new Response(raw, { headers: { "content-type": "application/json" } })),
  );
  const result = await generate(request([user()], { explicitCache: true }));
  assertEquals(decoder.decode(result.raw), raw);
});

Deno.test("Gemini safety block still retains raw response, reason and billable usage", async () => {
  const wire = {
    promptFeedback: { blockReason: "SAFETY" },
    usageMetadata: { promptTokenCount: 11 },
  };
  const mock = intercepted(() => json(wire));
  const result = await mock.generate(request([user()], { explicitCache: true }));
  assertEquals(result.displayText, "");
  assertEquals(result.feedback, "SAFETY");
  assertEquals(result.usage.inputTokens, 11);
  assertEquals(JSON.parse(decoder.decode(result.raw)), wire);
  assertEquals(mock.calls.length, 1);
});

Deno.test("Cancellation during provider call aborts the request without a retry", async () => {
  const abort = new AbortController();
  let calls = 0;
  const generate = createAiGenerator(() => config, (_url, init) => {
    calls++;
    return new Promise((_resolve, reject) => {
      init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason), { once: true });
      abort.abort(new Error("cancelled in flight"));
    });
  });
  await assertRejects(
    () => generate(request([user()], { explicitCache: true, signal: abort.signal })),
    Error,
    "cancelled in flight",
  );
  assertEquals(calls, 1);
});

Deno.test("model callbacks reserve retired slots and fit Telegram's byte limit", () => {
  for (const index of [0, 2, 8, 9, 11, 12, 13, 14]) {
    assertEquals(parseModelCallback(`aimodel3:9:${index}`), undefined);
  }
  assertEquals(parseModelCallback("aimodel3:9:17")?.option, {
    model: "gemini-3.8-flash",
    label: "Gemini 3.8 Flash",
    provider: "gemini",
  });
  MODEL_OPTIONS.forEach((option, index) => {
    if (!option) return;
    const data = `aimodel3:9007199254740991:${index}`;
    assert(encoder.encode(data).length <= 64);
    assertEquals(parseModelCallback(data), { sessionId: Number.MAX_SAFE_INTEGER, option });
  });
  [
    "aimodel:0:gemini-3.8-flash-high",
    "aimodel2:0:1",
    "aimodel3:-1:0",
    "aimodel3:0:99",
    "aimodel3:9007199254740992:0",
    "aimodel3:1:0junk",
  ].forEach((data) => assertEquals(parseModelCallback(data), undefined));
});

Deno.test("Carbon menu selects official Gemini and preserves two-turn native replay", async () => {
  assertEquals(parseModelCallback("aimodel3:9:10")?.option, {
    model: "gemini-4-carbon",
    label: "Gemini 4 Carbon",
    provider: "gemini",
  });
  const mock = intercepted(() => json(nativeResponse()));
  const currentUser = user({ sentAt: Math.floor(Date.now() / 1000) });
  const first = await mock.generate(request([currentUser], {
    model: "gemini-4-carbon",
    explicitCache: true,
  }));
  await mock.generate(
    request([
      currentUser,
      { ...assistant(first), sentAt: currentUser.sentAt },
      user({ messageId: 3 }),
    ], {
      model: "gemini-4-carbon",
      explicitCache: true,
      state: first.state,
    }),
  );
  assertEquals(mock.calls.length, 2);
  for (const call of mock.calls) {
    assert(call.url.endsWith("/models/gemini-4-carbon:generateContent"));
  }
  const contents = mock.calls[1]!.body.contents as { parts: { thoughtSignature?: string }[] }[];
  assertEquals(contents.length, 3);
  assert(contents[1]!.parts.some((part) => part.thoughtSignature === "AQID"));
  assertEquals(first.usage.outputTokens, 5);
});

for (
  const [index, model, label] of [
    [15, "gemini-4-neon", "Gemini 4 Neon"],
    [16, "gemini-4-hydrogen", "Gemini 4 Hydrogen"],
    [21, "gemini-helium", "Gemini Helium"],
  ] as const
) {
  Deno.test(`${label} uses official Interactions and skips explicit caching`, async () => {
    const option = parseModelCallback(`aimodel3:9:${index}`)!.option;
    assertEquals(option, { model, label, provider: "gemini" });
    const mock = intercepted((call) => {
      assertEquals(call.url, "https://generativelanguage.googleapis.com/v1beta/interactions");
      assertEquals(call.headers.get("x-goog-api-key"), "mock-gemini");
      assertEquals(call.body.model, model);
      assertEquals(
        (call.body.generation_config as { thinking_level?: string }).thinking_level,
        "low",
      );
      return json(interactionResponse());
    });
    const history = [user(), user({ messageId: 2, role: "model", text: "old answer" })];
    const prompt = user({ messageId: 3 });
    const options = { ...option, explicitCache: true };
    const first = await mock.generate(request([...history, prompt], options));
    const reply = { ...assistant(first), messageId: 4 };
    await mock.generate(request([...history, prompt, reply, user({ messageId: 5 })], {
      ...options,
      state: first.state,
    }));
    assertEquals(mock.calls.length, 2);
    assertEquals(mock.calls[1]!.body.previous_interaction_id, "interaction-2");
    assertEquals((mock.calls[1]!.body.input as unknown[]).length, 1);
    assertEquals(first.usage.cachedInputTokens, 5);
  });

  Deno.test(`${label} uses low thinking on native compatibility fallback`, async () => {
    const mock = intercepted((_call, attempt) =>
      attempt === 1
        ? json({ error: { message: "unsupported endpoint" } }, 404)
        : json(nativeResponse())
    );
    await mock.generate(request([user()], { model, explicitCache: true }));
    assertEquals(mock.calls.length, 2);
    const fallback = mock.calls[1]!;
    assert(fallback.url.endsWith(`/models/${model}:generateContent`));
    assertEquals(
      (fallback.body.generationConfig as { thinkingConfig: { thinkingLevel?: string } })
        .thinkingConfig.thinkingLevel,
      "low",
    );
  });
}

Deno.test("Argon is appended to model choices and uses medium Interactions despite explicit cache settings", async () => {
  const index = MODEL_OPTIONS.findIndex((option) => option?.model === "gemini-4-argon");
  assertEquals(index, 6);
  assertEquals(parseModelCallback(`aimodel3:9:${index}`)?.option.provider, "gemini");
  const mock = intercepted(() => json(interactionResponse()));
  const first = await mock.generate(request([user()], {
    model: "gemini-4-argon",
    explicitCache: true,
    state: { geminiCacheName: "old", geminiCacheExpireTime: 9999999999 },
  }));
  assertEquals(mock.calls.length, 1);
  assert(mock.calls[0]!.url.endsWith("/interactions"));
  assertEquals(mock.calls[0]!.body.model, "gemini-4-argon");
  assertEquals(
    (mock.calls[0]!.body.generation_config as Record<string, unknown>).thinking_level,
    "medium",
  );
  assertEquals(first.usage.outputTokens, 6);
  await mock.generate(request([user(), assistant(first), user({ messageId: 3 })], {
    model: "gemini-4-argon",
    explicitCache: true,
    state: first.state,
  }));
  assertEquals(mock.calls[1]!.body.previous_interaction_id, "interaction-2");
  assertEquals((mock.calls[1]!.body.input as unknown[]).length, 1);
});

Deno.test("Argon native compatibility fallback uses its real model ID and medium thinking without explicit cache", async () => {
  const mock = intercepted((_call, index) =>
    index === 1 ? json({ error: { message: "unsupported endpoint" } }, 404) : json(nativeResponse())
  );
  await mock.generate(request([user()], { model: "gemini-4-argon", explicitCache: true }));
  assertEquals(mock.calls.length, 2);
  assert(mock.calls[1]!.url.endsWith("/models/gemini-4-argon:generateContent"));
  const body = mock.calls[1]!.body;
  assertEquals(
    (body.generationConfig as { thinkingConfig: { thinkingLevel: string } }).thinkingConfig
      .thinkingLevel,
    "medium",
  );
  assertEquals(body.cachedContent, undefined);
});

const nativeDeepseekResponse = () => ({
  id: "msg-ds",
  type: "message",
  role: "assistant",
  model: "deepseek-flash",
  content: [
    { type: "thinking", thinking: "reasoning", signature: "signed-reasoning" },
    {
      type: "server_tool_use",
      id: "srvtoolu-1",
      name: "web_search",
      input: { query: "latest release" },
    },
    {
      type: "web_search_tool_result",
      tool_use_id: "srvtoolu-1",
      content: [
        {
          type: "web_search_result",
          url: "https://example.com/release",
          title: "Release",
          encrypted_content: "opaque",
          page_age: null,
        },
      ],
    },
    {
      type: "text",
      text: "Latest release",
      citations: [{
        type: "web_search_result_location",
        url: "https://example.com/release",
        title: "Release",
        encrypted_index: "opaque-citation",
        cited_text: "Release details",
      }],
    },
  ],
  stop_reason: "end_turn",
  stop_sequence: null,
  usage: {
    input_tokens: 20,
    output_tokens: 6,
    cache_read_input_tokens: 4,
    cache_creation_input_tokens: 0,
  },
});

Deno.test("DeepSeek sends answer and reasoning in follow-ups without old search blocks or citations", async () => {
  const mock = intercepted(() => json(nativeDeepseekResponse()));
  const first = await mock.generate(
    request([user()], { provider: "deepseek", model: "deepseek-flash" }),
  );
  assertEquals(mock.calls[0]!.url, "https://deepseek.example/anthropic/v1/messages");
  assertEquals(mock.calls[0]!.headers.get("x-api-key"), "mock-deepseek");
  const tools = mock.calls[0]!.body.tools as { type: string; max_uses: number }[];
  assertEquals(tools[0]!.type, "web_search_20250305");
  assertEquals(tools[0]!.max_uses, 3);
  assertEquals(first.usage.inputTokens, 24);
  assertEquals(first.usage.cachedInputTokens, 4);
  assertEquals(first.usage.outputTokens, 6);
  assert(first.displayText.includes("https://example.com/release"));
  assertEquals(JSON.parse(decoder.decode(first.raw)), nativeDeepseekResponse());
  const saved = JSON.parse(decoder.decode(first.assistantPayload));
  assertEquals(saved.mode, "deepseek-anthropic");
  assertEquals(saved.native, nativeDeepseekResponse().content);
  await mock.generate(
    request([user(), assistant(first), user({ messageId: 3 })], {
      provider: "deepseek",
      model: "deepseek-flash",
    }),
  );
  assertEquals(mock.calls[1]!.body.tools, tools);
  const messages = mock.calls[1]!.body.messages as { role: string; content: unknown[] }[];
  assertEquals(messages.find((message) => message.role === "assistant")?.content, [
    { type: "thinking", thinking: "reasoning", signature: "signed-reasoning" },
    { type: "text", text: "Latest release" },
  ]);
});

Deno.test("latest DeepSeek imports old Chat history portably and Pro exposes the same native search", async () => {
  const mock = intercepted(() => json(nativeDeepseekResponse()));
  const old = user({
    role: "model",
    messageId: 2,
    text: "old answer",
    assistantPayloadFormat: "deepseek-message-v1",
    assistantPayload: encoder.encode(
      JSON.stringify({
        role: "assistant",
        content: "old answer",
        reasoning_content: "legacy reasoning",
      }),
    ),
  });
  await mock.generate(
    request([user(), old, user({ messageId: 3 })], {
      provider: "deepseek",
      model: "deepseek-v4-pro",
    }),
  );
  assertEquals(mock.calls[0]!.body.model, "deepseek-v4-pro");
  assert(JSON.stringify(mock.calls[0]!.body.messages).includes("old answer"));
  assertEquals(
    JSON.parse(decoder.decode(old.assistantPayload!)).reasoning_content,
    "legacy reasoning",
  );
});

Deno.test("latest Flash supports images and retired menu slots retain stable callback indexes", async () => {
  assertEquals(supportsImages("deepseek", "deepseek-flash"), true);
  assertEquals(supportsImages("deepseek", "deepseek-v4-pro"), false);
  for (const index of [3, 4, 5]) {
    assertEquals(parseModelCallback(`aimodel3:9:${index}`)?.option.model, "deepseek-flash");
  }
  assertEquals(parseModelCallback("aimodel3:9:6")?.option.model, "gemini-4-argon");
  const mock = intercepted(() => json(nativeDeepseekResponse()));
  const photo = user({
    messageType: "image",
    media: [{ kind: "image", mimeType: "image/png", bytes: new Uint8Array([1, 2, 3]) }],
  });
  await mock.generate(request([photo], { provider: "deepseek", model: "deepseek-flash" }));
  assert(JSON.stringify(mock.calls[0]!.body.messages).includes('"type":"image"'));
});

Deno.test("DeepSeek Flash keeps a screenshot on its original turn across text follow-ups", async () => {
  const mock = intercepted(() => json(nativeDeepseekResponse()));
  const photo = user({
    text: undefined,
    messageType: "image",
    media: [{ kind: "image", mimeType: "image/png", bytes: new Uint8Array([1, 2, 3]) }],
  });
  await mock.generate(request([
    photo,
    user({ role: "model", messageId: 2, text: "I see the crash." }),
    user({ messageId: 3, text: "The workaround helped." }),
    user({ role: "model", messageId: 4, text: "Good." }),
    user({ messageId: 5, text: "I'll try another core." }),
  ], { provider: "deepseek", model: "deepseek-flash" }));
  const messages = mock.calls[0]!.body.messages as { role: string; content: { type: string }[] }[];
  assertEquals(
    messages.filter((m) => m.role === "user").map((m) => m.content.map((part) => part.type)),
    [["text", "image"], ["text"], ["text"]],
  );
});

for (const code of ["max_uses_exceeded", "too_many_requests", "unavailable"]) {
  Deno.test(`DeepSeek search error array ${code} preserves answer, raw bytes, usage and continuation`, async () => {
    const base = nativeDeepseekResponse();
    const errorBlock = {
      type: "web_search_tool_result",
      tool_use_id: "srvtoolu-error",
      content: [{ type: "web_search_tool_result_error", error_code: code }],
    };
    const response = {
      ...base,
      content: [
        ...base.content.slice(0, -1),
        {
          type: "server_tool_use",
          id: "srvtoolu-error",
          name: "web_search",
          input: { query: "more" },
        },
        errorBlock,
        base.content.at(-1),
      ],
    };
    const original = `\n ${JSON.stringify(response, null, 2)}\n`;
    const mock = intercepted(() =>
      new Response(original, {
        headers: {
          "content-type": "application/json",
          "content-length": String(encoder.encode(original).length),
        },
      })
    );
    const first = await mock.generate(
      request([user()], { provider: "deepseek", model: "deepseek-flash" }),
    );
    assertEquals(mock.calls.length, 1);
    assert(first.displayText.includes("Latest release"));
    assert(first.displayText.includes("https://example.com/release"));
    assertEquals(first.usage.inputTokens, 24);
    assertEquals(first.usage.outputTokens, 6);
    assertEquals(decoder.decode(first.raw), original);
    const saved = JSON.parse(decoder.decode(first.assistantPayload));
    assertEquals(saved.native, response.content);
    assert(JSON.stringify(saved.messages).includes(code));
    await mock.generate(request([user(), assistant(first), user({ messageId: 3 })], {
      provider: "deepseek",
      model: "deepseek-flash",
    }));
    assertEquals(mock.calls.length, 2);
    const history = JSON.stringify(mock.calls[1]!.body.messages);
    assert(history.includes("signed-reasoning"));
    assert(history.includes("Latest release"));
    assert(!history.includes("srvtoolu-"));
    assert(!history.includes("web_search_tool_result"));
    assert(!history.includes("opaque"));
  });
}

Deno.test("DeepSeek search errors without display text still retain successful usage and original payload", async () => {
  const response = {
    ...nativeDeepseekResponse(),
    content: [
      {
        type: "server_tool_use",
        id: "srvtoolu-error",
        name: "web_search",
        input: { query: "more" },
      },
      {
        type: "web_search_tool_result",
        tool_use_id: "srvtoolu-error",
        content: [{ type: "web_search_tool_result_error", error_code: "max_uses_exceeded" }],
      },
    ],
  };
  const mock = intercepted(() => json(response));
  const result = await mock.generate(
    request([user()], { provider: "deepseek", model: "deepseek-flash" }),
  );
  assertEquals(result.displayText, "");
  assertEquals(result.usage.inputTokens, 24);
  assertEquals(result.usage.outputTokens, 6);
  assertEquals(JSON.parse(decoder.decode(result.raw)), response);
  assertEquals(mock.calls.length, 1);
  await mock.generate(request([user(), assistant(result), user({ messageId: 3 })], {
    provider: "deepseek",
    model: "deepseek-flash",
  }));
  const history = mock.calls[1]!.body.messages as { role: string }[];
  assert(history.every((message) => message.role === "user"));
  assert(JSON.stringify(history).includes("你好"));
});

Deno.test("DeepSeek ambiguous mixed search arrays remain invalid rather than discarding results", async () => {
  const response = nativeDeepseekResponse();
  const mixed = {
    ...response,
    content: [
      ...response.content.slice(0, -1),
      {
        type: "web_search_tool_result",
        tool_use_id: "srvtoolu-error",
        content: [
          { type: "web_search_tool_result_error", error_code: "max_uses_exceeded" },
          {
            type: "web_search_result",
            url: "https://example.com",
            title: "result",
            encrypted_content: "opaque",
          },
        ],
      },
      response.content.at(-1),
    ],
  };
  const mock = intercepted(() => json(mixed));
  await assertRejects(
    () => mock.generate(request([user()], { provider: "deepseek", model: "deepseek-flash" })),
    Error,
    "Invalid JSON response",
  );
  assertEquals(mock.calls.length, 1);
});

Deno.test("linked Gemini retries only the delta and never resolves deferred history on transient errors", async () => {
  let loads = 0;
  const mock = intercepted((_call, index) =>
    index < 3 ? json({ error: { message: "busy" } }, 503) : json(interactionResponse())
  );
  await mock.generate(request([user(), user({ messageId: 3, text: "new tail" })], {
    newMessages: [user({ messageId: 3, text: "new tail" })],
    explicitCache: true,
    state: { geminiInteractionId: "remote", windowStartMessageId: 1 },
    loadHistory: () => {
      loads++;
      throw new Error("history must remain deferred");
    },
  }));
  assertEquals(mock.calls.length, 3);
  assertEquals(loads, 0);
  for (const call of mock.calls) {
    assertEquals(call.body.previous_interaction_id, "remote");
    assertEquals((call.body.input as unknown[]).length, 1);
    assert(JSON.stringify(call.body.input).includes("new tail"));
  }
});

Deno.test("exhausted shared attempt budget does not trigger unnecessary media reconstruction", async () => {
  let loads = 0;
  const mock = intercepted((_call, index) =>
    json({ error: { message: "unavailable" } }, index < 5 ? 503 : 404)
  );
  await assertRejects(() =>
    mock.generate(request([user()], {
      state: { geminiInteractionId: "remote", windowStartMessageId: 1 },
      loadHistory: () => {
        loads++;
        return Promise.resolve([user()]);
      },
    }))
  );
  assertEquals(mock.calls.length, 5);
  assertEquals(loads, 0);
});

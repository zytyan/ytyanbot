import { assertEquals, assertRejects, assertStringIncludes } from "@std/assert";
import { AgentApp, type ContentBlock, type Stream } from "@agentclientprotocol/sdk/unstable";
import { acpTurn, AgyError } from "../../src/ai/agy.ts";
import type { AiMessage, AiRequest } from "../../src/ai/types.ts";

function message(id: number, role: AiMessage["role"] = "user"): AiMessage {
  return {
    messageId: id,
    chatId: 1,
    role,
    text: "message " + id,
    username: "alice",
    sentAt: 1,
    userId: 1,
    messageType: "text",
    media: [],
  };
}

function fixture(onPrompt?: () => Promise<void>) {
  const history = [message(1), message(2, "model"), message(3)];
  const request: AiRequest = {
    sessionId: 1,
    provider: "agy",
    model: "default",
    systemPrompt: "trusted",
    messages: history,
    newMessages: history.slice(2),
    allowCodeExecution: false,
    explicitCache: false,
    state: {},
    historyRebuildLossy: false,
  };
  const prompts: ContentBlock[][] = [];
  const calls: string[] = [];
  const cancelled = Promise.withResolvers<void>();
  const agent = new AgentApp()
    .onRequest(
      "initialize",
      () => ({
        protocolVersion: 1,
        agentCapabilities: {
          sessionCapabilities: { resume: {} },
          promptCapabilities: { image: true },
        },
      }),
    )
    .onRequest("session/new", () => {
      calls.push("new");
      return { sessionId: "remote" };
    })
    .onNotification("session/cancel", () => {
      calls.push("cancel");
      cancelled.resolve();
    })
    .onRequest("session/resume", () => {
      calls.push("resume");
      return {};
    })
    .onRequest("session/prompt", async ({ client, params }) => {
      prompts.push(params.prompt);
      await onPrompt?.();
      const permission = await client.request("session/request_permission", {
        sessionId: "remote",
        toolCall: { toolCallId: "t" },
        options: [],
      });
      assertEquals(permission.outcome, { outcome: "cancelled" });
      for (const sessionUpdate of ["agent_thought_chunk", "agent_message_chunk"] as const) {
        await client.notify("session/update", {
          sessionId: "remote",
          update: { sessionUpdate, content: { type: "text", text: sessionUpdate } },
        });
      }
      return { stopReason: "end_turn" };
    });
  const toClient = new TransformStream(), toAgent = new TransformStream();
  const peer = agent.connect({ readable: toAgent.readable, writable: toClient.writable });
  const stream: Stream = { readable: toClient.readable, writable: toAgent.writable };
  return {
    stream,
    request,
    calls,
    prompts,
    peer,
    disconnect: () => toClient.writable.close(),
    cancelled: cancelled.promise,
  };
}

Deno.test("ACP rebuilds portable history, declines permissions and excludes thoughts from delivery", async () => {
  const f = fixture();
  try {
    const result = await acpTurn(f.request, "/workspace", f.stream);
    assertEquals(f.calls, ["new"]);
    assertEquals(f.prompts[0]?.length, 3);
    assertStringIncludes(JSON.stringify(f.prompts[0]), "assistant");
    assertEquals(result.displayText, "agent_message_chunk");
    assertEquals(result.usage.inputTokens, null);
  } finally {
    f.peer.close();
  }
});

Deno.test("ACP resumes at confirmed delivery and sends only the new tail", async () => {
  const f = fixture();
  try {
    await acpTurn(
      {
        ...f.request,
        state: {
          windowStartMessageId: 1,
          acp: {
            id: "remote",
            cwd: "/workspace",
            lastInput: 1,
            model: "default",
            deliveredMessageId: 2,
          },
        },
      },
      "/workspace",
      f.stream,
    );
    assertEquals(f.calls, ["resume"]);
    assertEquals(f.prompts[0]?.length, 1);
  } finally {
    f.peer.close();
  }
});

Deno.test("ACP rejects unsupported media before prompt submission", async () => {
  const f = fixture();
  try {
    await assertRejects(
      () =>
        acpTurn(
          {
            ...f.request,
            messages: [{
              ...message(4),
              media: [{ kind: "audio", mimeType: "audio/mpeg", bytes: new Uint8Array([1]) }],
            }],
          },
          "/workspace",
          f.stream,
        ),
      AgyError,
      "audio/mpeg",
    );
    assertEquals(f.prompts, []);
  } finally {
    f.peer.close();
  }
});

Deno.test("ACP discards an unmatched delivery position and sends the image with rebuilt history", async () => {
  const f = fixture();
  try {
    const last = {
      ...message(3),
      media: [{ kind: "photo", mimeType: "image/png", bytes: new Uint8Array([1, 2, 3]) }],
    };
    await acpTurn(
      {
        ...f.request,
        messages: [...f.request.messages.slice(0, 2), last],
        newMessages: [last],
        state: {
          windowStartMessageId: 1,
          acp: {
            id: "remote",
            cwd: "/workspace",
            lastInput: 1,
            model: "default",
            deliveredMessageId: 999,
          },
        },
      },
      "/workspace",
      f.stream,
    );
    assertEquals(f.calls, ["new"]);
    assertEquals(f.prompts[0]?.at(-1), { type: "image", mimeType: "image/png", data: "AQID" });
  } finally {
    f.peer.close();
  }
});

Deno.test("a lost ACP prompt response is surfaced without a second prompt", async () => {
  const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const f = fixture(() => {
    started.resolve();
    return release.promise;
  });
  const result = acpTurn(f.request, "/workspace", f.stream);
  await started.promise;
  await f.disconnect();
  await assertRejects(() => result, AgyError, "结果未知");
  release.resolve();
  f.peer.close();
  assertEquals(f.prompts.length, 1);
});

Deno.test("ACP cancellation sends session/cancel and ends the pending call", async () => {
  const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const controller = new AbortController();
  const f = fixture(() => {
    started.resolve();
    return release.promise;
  });
  try {
    const result = acpTurn({ ...f.request, signal: controller.signal }, "/workspace", f.stream);
    await started.promise;
    controller.abort();
    await assertRejects(() => result);
    await f.cancelled;
    assertEquals(f.calls, ["new", "cancel"]);
  } finally {
    release.resolve();
    f.peer.close();
  }
});

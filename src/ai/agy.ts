import {
  ClientApp,
  type ContentBlock,
  ndJsonStream,
  type NewSessionResponse,
  type PromptCapabilities,
  RequestError,
  type SessionConfigOption,
  type Stream,
} from "@agentclientprotocol/sdk/unstable";
import { Buffer } from "node:buffer";
import { compactText } from "./messages.ts";
import type { AiMessage, AiRequest, AiResult } from "./types.ts";

export class AgyError extends Error {}
const encoder = new TextEncoder();
const socketPath = "/run/ytyan-agy/acp.sock";

export function acpPrompt(messages: readonly AiMessage[], capabilities: PromptCapabilities) {
  const blocks: ContentBlock[] = [];
  for (const message of messages) {
    if (message.role === "system") continue;
    blocks.push({
      type: "text",
      text: JSON.stringify({
        role: message.role === "model" ? "assistant" : "user",
        message: compactText(message),
        quote: message.quotePart,
      }),
    });
    for (const item of message.media) {
      const type = item.mimeType.startsWith("image/")
        ? "image"
        : item.mimeType.startsWith("audio/")
        ? "audio"
        : undefined;
      if (!type || !capabilities[type]) {
        throw new AgyError(`agy 不支持此媒体（${item.mimeType}），请使用 /model 切换模型。`);
      }
      blocks.push({
        type,
        mimeType: item.mimeType,
        data: Buffer.from(item.bytes).toString("base64"),
      });
    }
  }
  return blocks;
}

// Older ACP agents expose the model selector on session.models.
type AgySessionInfo = {
  configOptions?: SessionConfigOption[] | null;
  models?: { currentModelId: string; availableModels: { modelId: string; name: string }[] } | null;
};
function modelSelector(info: AgySessionInfo) {
  const option = info.configOptions?.find((item) =>
    item.type === "select" && (item.category === "model" || item.id === "model")
  );
  if (option?.type === "select") {
    return {
      configId: option.id,
      current: option.currentValue,
      models: option.options.flatMap((item) => "options" in item ? item.options : [item]),
    };
  }
  if (info.models) {
    return {
      configId: null,
      current: info.models.currentModelId,
      models: info.models.availableModels.map((item) => ({ value: item.modelId, name: item.name })),
    };
  }
}

export async function acpTurn(request: AiRequest, cwd: string, stream: Stream): Promise<AiResult> {
  let sessionId = "";
  let displayText = "";
  let collecting = false;
  const client = new ClientApp()
    .onRequest("session/request_permission", () => ({ outcome: { outcome: "cancelled" } }))
    .onNotification("session/update", ({ params }) => {
      const update = params.update;
      if (
        collecting && params.sessionId === sessionId &&
        update.sessionUpdate === "agent_message_chunk" && update.content.type === "text"
      ) {
        displayText += update.content.text;
      }
    }).connect(stream);
  const { agent } = client;
  const abort = () => {
    if (collecting) {
      const force = setTimeout(() => client.close(request.signal?.reason), 100);
      void agent.notify("session/cancel", { sessionId }).catch(() => {}).finally(() => {
        clearTimeout(force);
        client.close(request.signal?.reason);
      });
      return;
    }
    client.close(request.signal?.reason);
  };
  request.signal?.addEventListener("abort", abort, { once: true });
  try {
    request.signal?.throwIfAborted();
    const init = await agent.request("initialize", { protocolVersion: 1, clientCapabilities: {} });
    if (init.protocolVersion !== 1) throw new AgyError("agy ACP 协议版本不兼容。");
    const params = { cwd, mcpServers: [] };
    const saved = request.state.acp;
    const tail = request.messages.length - request.newMessages.length;
    let linked = false;
    let info: AgySessionInfo = {};
    if (
      saved && !request.historyRebuildLossy && saved.cwd === cwd &&
      init.agentCapabilities?.sessionCapabilities?.resume &&
      request.state.windowStartMessageId === request.messages[0]?.messageId &&
      request.messages[tail - 1]?.role === "model" &&
      request.messages[tail - 1]?.messageId === saved.deliveredMessageId &&
      request.messages[tail - 2]?.messageId === saved.lastInput
    ) {
      try {
        const resumed = await agent.request("session/resume", { ...params, sessionId: saved.id });
        sessionId = saved.id;
        info = resumed;
        const resumedModel = modelSelector(info)?.current;
        linked = !resumedModel || resumedModel === saved.model;
      } catch (e) {
        if (
          !(e instanceof RequestError) ||
          !/session.*(not found|does not exist)|trajectory not found/i.test(e.message)
        ) throw e;
      }
    }
    if (!linked) {
      const created = await agent.request<NewSessionResponse>("session/new", params);
      sessionId = created.sessionId;
      info = created;
    }
    const selector = modelSelector(info);
    let model = selector?.current ?? (linked ? saved!.model : "default");
    if (request.model !== "default" && model !== request.model) {
      if (!selector?.models.some((item) => item.value === request.model)) {
        throw new AgyError("agy 账号当前没有此模型，请重新使用 /model。");
      }
      if (selector.configId) {
        await agent.request("session/set_config_option", {
          sessionId,
          configId: selector.configId,
          value: request.model,
        });
      } else {
        await agent.request("session/set_model", { sessionId, modelId: request.model });
      }
      model = request.model;
    }
    const prompt = acpPrompt(
      linked ? request.newMessages : request.messages,
      init.agentCapabilities?.promptCapabilities ?? {},
    );
    if (request.chatName) {
      prompt.unshift({ type: "text", text: JSON.stringify({ chatName: request.chatName }) });
    }
    collecting = true;
    const response = await agent.request("session/prompt", { sessionId, prompt });
    collecting = false;
    if (response.stopReason === "cancelled") throw new AgyError("agy 请求已取消。");
    // Only the prompt response may report turn usage. usage_update describes context occupancy.
    const usage = response.usage;
    const last = request.messages.at(-1)!.messageId;
    return {
      displayText,
      usage: {
        inputTokens: usage?.inputTokens ?? null,
        outputTokens: usage?.outputTokens ?? null,
        cachedInputTokens: usage?.cachedReadTokens ?? null,
        thinkingTokens: usage?.thoughtTokens ?? null,
      },
      assistantPayload: encoder.encode(
        JSON.stringify({ protocol: "acp", stopReason: response.stopReason, model }),
      ),
      assistantPayloadFormat: "agy-acp-v1",
      raw: new Uint8Array(),
      state: {
        windowStartMessageId: request.messages[0]?.messageId,
        acp: {
          id: sessionId,
          cwd,
          lastInput: last,
          model,
        },
      },
      inputMessageCount: request.messages.length,
      inputFirstMessageId: Math.min(...request.messages.map((m) => m.messageId)),
      inputLastMessageId: Math.max(...request.messages.map((m) => m.messageId)),
    };
  } catch (e) {
    if (e instanceof AgyError || request.signal?.aborted) throw e;
    if (e instanceof RequestError && (e.code === -32000 || /authenticat/i.test(e.message))) {
      throw new AgyError("agy 需要管理员重新登录，请使用 /model 切换。");
    }
    if (e instanceof RequestError && /quota|rate limit/i.test(e.message)) {
      throw new AgyError("agy 配额暂不可用，请使用 /model 切换。");
    }
    throw new AgyError(
      collecting
        ? "agy 请求结果未知，本次请求已停止。可使用 /model 切换。"
        : "agy 会话不可用，请检查服务或使用 /model 切换。",
    );
  } finally {
    request.signal?.removeEventListener("abort", abort);
    client.close();
  }
}

async function withWorker<T>(
  request: Pick<AiRequest, "sessionId" | "systemPrompt" | "signal">,
  operation: (cwd: string, stream: Stream) => Promise<T>,
): Promise<T> {
  request.signal?.throwIfAborted();
  const socket = await Deno.connect({ transport: "unix", path: socketPath }).catch(() => {
    throw new AgyError("agy 服务不可用，请使用 /model 切换。");
  });
  const close = () => {
    try {
      socket.close();
    } catch { /* already closed */ }
  };
  request.signal?.addEventListener("abort", close, { once: true });
  try {
    request.signal?.throwIfAborted();
    const writer = socket.writable.getWriter();
    await writer.write(
      encoder.encode(
        JSON.stringify({ session: request.sessionId, prompt: request.systemPrompt }) + "\n",
      ),
    );
    writer.releaseLock();
    // No ACP bytes can arrive until initialize is sent.
    const buffer = new Uint8Array(256);
    let cwd = "";
    while (!cwd.endsWith("\n") && cwd.length < 256) {
      const size = await socket.read(buffer);
      if (!size) throw new AgyError("agy 启动失败。");
      cwd += new TextDecoder().decode(buffer.subarray(0, size));
    }
    cwd = cwd.trimEnd();
    if (!/^\/var\/lib\/ytyan-agy\/workspaces\/\d+-[0-9a-f]{64}$/.test(cwd)) {
      throw new AgyError("agy 工作目录无效。");
    }
    request.signal?.removeEventListener("abort", close);
    return await operation(cwd, ndJsonStream(socket.writable, socket.readable));
  } finally {
    request.signal?.removeEventListener("abort", close);
    close();
  }
}

export function generateAgy(request: AiRequest) {
  return withWorker(request, (cwd, stream) => acpTurn(request, cwd, stream));
}

export function listAgyModels() {
  const signal = AbortSignal.timeout(15000);
  return withWorker(
    { sessionId: 0, systemPrompt: "Telegram chat model selection", signal },
    async (cwd, stream) => {
      const client = new ClientApp().connect(stream);
      const abort = () => client.close(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
      try {
        signal.throwIfAborted();
        await client.agent.request("initialize", { protocolVersion: 1, clientCapabilities: {} });
        const created = await client.agent.request<NewSessionResponse>("session/new", {
          cwd,
          mcpServers: [],
        });
        return modelSelector(created)?.models ?? [];
      } finally {
        signal.removeEventListener("abort", abort);
        client.close();
      }
    },
  );
}

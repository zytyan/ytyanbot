import { assertEquals, assertRejects } from "@std/assert";
import { AiService, type IncomingAiMessage } from "../../src/ai/service.ts";
import { AiRepository } from "../../src/ai/repository.ts";
import { TelegramMediaStore } from "../../src/ai/media_store.ts";
import { parseConfig } from "../../src/config.ts";
import { FakeTelegram, temporaryDatabase } from "./helpers.ts";

Deno.test("SDK and ACP switches share the generation lock, history and saved delivery", async () => {
  const temp = await temporaryDatabase();
  try {
    const repository = new AiRepository(temp.db);
    const telegram = new FakeTelegram();
    const config = (backend: string) =>
      parseConfig(
        `database-path: ":memory:"\nai-chats: [-100]\nai: {backend: ${backend}, agyEnabled: true}`,
      );
    let settings = config("sdk");
    const requests: string[] = [];
    const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
    const service = new AiService(
      repository,
      async (request) => {
        requests.push(request.provider);
        if (requests.length === 1) {
          started.resolve();
          await release.promise;
        }
        if (requests.length === 2) {
          assertEquals(request.messages.some((m) => m.text === "gemini reply"), true);
        }
        if (requests.length === 3) {
          assertEquals(
            request.messages.some((m) => m.text === "agy reply"),
            true,
          );
        }
        const agy = request.provider === "agy";
        return {
          displayText: request.provider + " reply",
          state: agy
            ? {
              acp: {
                id: "remote",
                model: "account-model",
                cwd: "/work",
                lastInput: request.messages.at(-1)!.messageId,
              },
            }
            : {},
          usage: {
            inputTokens: agy ? null : 3,
            outputTokens: agy ? null : 2,
            cachedInputTokens: null,
            thinkingTokens: null,
          },
          raw: new Uint8Array(),
          assistantPayload: new TextEncoder().encode("{}"),
          assistantPayloadFormat: agy ? "agy-acp-v1" : "sdk",
          inputMessageCount: request.messages.length,
        };
      },
      telegram,
      new TelegramMediaStore(temp.path + ".media"),
      () => settings,
      { id: 99, username: "bot", firstName: "bot" },
    );
    const incoming: IncomingAiMessage = {
      chatId: -100,
      chatName: "group",
      chatType: "group",
      messageId: 10,
      sentAt: 1,
      userId: 1,
      username: "user",
      media: [],
      text: "@bot",
    };
    const first = service.handle(incoming);
    await started.promise;
    const change = service.setSessionModel(1, "agy", "default", 1);
    assertEquals(repository.getSession(1)?.provider, "gemini");
    release.resolve();
    await Promise.all([first, change]);
    settings = config("agy");
    const next = { ...incoming, messageId: 11, text: "@bot @1" };
    const original = telegram.sendRichMessage.bind(telegram);
    telegram.sendRichMessage = () => Promise.reject(new Error("Telegram unavailable"));
    await assertRejects(() => service.handle(next), Error, "Telegram unavailable");
    assertEquals(repository.loadProviderState(1), {});
    telegram.sendRichMessage = original;
    await service.handle(next);
    assertEquals(repository.loadProviderState(1).acp?.deliveredMessageId, 101);
    await service.setSessionModel(1, "gemini", "gemini-3-flash-preview", 2);
    await service.handle({ ...next, messageId: 12 });
    await service.handle({ ...next, messageId: 13, text: "@new" });
    assertEquals(requests, ["gemini", "agy", "gemini", "agy"]);
    assertEquals(repository.getSession(2)?.provider, "agy");
    assertEquals(temp.db.get("SELECT backend,input_tokens FROM ai_runs WHERE request_msg_id=11"), {
      backend: "agy",
      input_tokens: null,
    });
  } finally {
    await temp.close();
  }
});

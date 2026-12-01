import { assertEquals, assertFalse } from "@std/assert";
import { createHmac } from "node:crypto";
import { adminHandler } from "../../src/admin/http.ts";
import { AiRepository } from "../../src/ai/repository.ts";
import { AiService } from "../../src/ai/service.ts";
import { TelegramMediaStore } from "../../src/ai/media_store.ts";
import { parseConfig } from "../../src/config.ts";
import { StatsService } from "../../src/stats/service.ts";
import { FakeTelegram, temporaryDatabase } from "./helpers.ts";

Deno.test("owner API rejects outsiders everywhere and applies scoped settings to running services", async () => {
  const { db, close } = await temporaryDatabase();
  const config = parseConfig(
    "database-path: unused\nbot-token: test\ngod: 123\nmy-chats: [-100, -200]\nai-chats: [-100]\ngemini-key: test",
  );
  const repo = new AiRepository(db), stats = new StatsService(db), tg = new FakeTelegram();
  const ai = new AiService(
    repo,
    () => {
      throw Error("unexpected model call");
    },
    tg,
    new TelegramMediaStore("unused"),
    () => config,
    { id: 1, firstName: "Bot", username: "bot" },
  );
  let level = 0;
  const handler = adminHandler({
    db,
    config: () => config,
    ai,
    stats,
    telegram: tg,
    logging: {
      get: () => level,
      set: (l) => {
        level = l;
      },
    },
    signal: new AbortController().signal,
  });
  function call(path: string, value?: unknown, user = 123) {
    const now = Math.floor(Date.now() / 1000);
    const data = new URLSearchParams({
      auth_date: String(now),
      user: JSON.stringify({ id: user }),
    });
    const secret = createHmac("sha256", "WebAppData").update("test").digest();
    data.set(
      "hash",
      createHmac("sha256", secret).update("auth_date=" + now + "\nuser=" + data.get("user")).digest(
        "hex",
      ),
    );
    return handler(
      new Request("http://localhost/api/" + path, {
        method: value === undefined ? "GET" : "POST",
        headers: { authorization: "tma " + data, "content-type": "application/json" },
        body: value === undefined ? undefined : JSON.stringify(value),
      }),
    );
  }
  try {
    for (
      const path of [
        "ops",
        "overview",
        "image?id=photo",
        "runs",
        "group?chatId=-100",
        "gallery",
        "redeliver",
      ]
    ) {
      assertEquals((await call(path, undefined, 124)).status, 403);
      assertEquals((await handler(new Request("http://localhost/api/" + path))).status, 401);
    }
    assertEquals((await call("backup", { includeMedia: true }, 124)).status, 403);
    assertEquals((await handler(new Request("http://localhost/backupdb"))).status, 404);
    const group = await (await call("group?chatId=-100")).json();
    assertEquals(group.id, -100);
    assertEquals(group.models.every((m: { provider: string }) => m.provider === "gemini"), true);
    assertEquals(
      (await call("group-setting", { chatId: -100, field: "auto_calculate", value: true })).status,
      200,
    );
    assertEquals(stats.config(-100).autoCalculate, true);
    assertEquals(
      (await call("group-setting", { chatId: -100, field: "god", value: true })).status,
      400,
    );
    assertEquals(
      (await call("group-setting", { chatId: -987, field: "auto_calculate", value: true })).status,
      404,
    );
    assertEquals(
      (await call("prompt", { chatId: -100, topicId: 8, prompt: "test prompt" })).status,
      200,
    );
    assertEquals(repo.getSystemPrompt(-100, 8), "test prompt");
    assertEquals(repo.getSystemPrompt(-100, 0), undefined);
    assertEquals((await call("prompt", { chatId: -100, topicId: 8, prompt: null })).status, 200);
    assertEquals(repo.getSystemPrompt(-100, 8), undefined);
    const s = repo.createSession({
      chatId: -100,
      chatName: "test",
      chatType: "supergroup",
      now: 1,
      provider: "gemini",
      model: "previous",
    });
    const model = group.models[0];
    assertEquals((await call("model", { chatId: -200, sessionId: s.id, ...model })).status, 404);
    assertEquals((await call("model", { chatId: -100, sessionId: s.id, ...model })).status, 200);
    assertEquals(repo.getSession(s.id)?.model, model.model);
    assertEquals((await call("model", { chatId: -100, ...model })).status, 200);
    assertEquals(repo.getSelection(-100).model, model.model);
    assertEquals((await call("suspension", { sessionId: s.id, duration: "1h" })).status, 200);
    assertEquals(repo.isSessionSuspended(s.id, Math.floor(Date.now() / 1000)), true);
    assertEquals((await call("suspension", { sessionId: s.id, duration: "off" })).status, 200);
    assertFalse(repo.isSessionSuspended(s.id, 1));
    assertEquals((await call("redeliver", { runId: 999 })).status, 409);
    assertEquals((await call("log-level", { name: "ai", level: 4 })).status, 200);
    assertEquals(level, 4);
    assertEquals((await call("ops")).headers.get("cache-control"), "private, no-store");
    assertEquals((await call("image?id=missing")).status, 404);
    assertEquals(tg.calls.length, 0);
  } finally {
    await close();
  }
});

import { NsfwService } from "../../src/nsfw/service.ts";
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
  let config = parseConfig(
    "database-path: unused\nbot-token: test\ngod: 123\nmy-chats: [-100, -200]\nai-chats: [-100]\ngemini-key: test\ncliproxyapi-key: test",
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
    assertEquals(
      (await call("model", {
        chatId: -100,
        provider: "cliproxyapi",
        model: "gemini-4-neon-xhigh",
      })).status,
      400,
    );
    const astra = { provider: "openai", model: "gpt-6.3-astra", label: "GPT-6.3 Astra（搜索）" };
    assertEquals((await call("model", { chatId: -100, ...astra })).status, 400);
    config = { ...config, openaiKey: "test-openai" };
    const enabled = await (await call("group?chatId=-100")).json();
    assertEquals(enabled.models.filter((m: { provider: string }) => m.provider === "openai"), [
      astra,
      { provider: "openai", model: "gpt-6.2-sol", label: "GPT-6.2 Sol" },
    ]);
    assertFalse(JSON.stringify(enabled).includes("test-openai"));
    const model = astra;
    assertEquals((await call("model", { chatId: -200, sessionId: s.id, ...model })).status, 404);
    assertEquals((await call("model", { chatId: -100, sessionId: s.id, ...model })).status, 200);
    assertEquals(repo.getSession(s.id)?.model, model.model);
    assertEquals(repo.getSession(s.id)?.provider, model.provider);
    assertEquals(await (await call("model", { chatId: -100, ...model })).json(), {
      provider: model.provider,
      model: model.model,
    });
    assertEquals(repo.getSelection(-100).model, model.model);
    assertEquals((await call("suspension", { sessionId: s.id, duration: "1h" })).status, 200);
    assertEquals(repo.isSessionSuspended(s.id, Math.floor(Date.now() / 1000)), true);
    assertEquals(await (await call("suspension", { sessionId: s.id, duration: "off" })).json(), {
      suspended: false,
      untilAt: null,
    });
    assertFalse(repo.isSessionSuspended(s.id, 1));
    const groupPrompt = { scope: "group", chatId: -100, prompt: "全群规则" };
    assertEquals((await call("prompt", groupPrompt, 124)).status, 403);
    assertEquals((await call("prompt", { ...groupPrompt, chatId: -200 })).status, 409);
    const savedPrompt = await (await call("prompt", groupPrompt)).json();
    assertEquals([
      savedPrompt.prompt,
      savedPrompt.groupPrompt,
      savedPrompt.groupCustom,
      savedPrompt.topicCustom,
    ], ["全群规则", "全群规则", true, false]);
    assertEquals(repo.getEffectiveSystemPrompt(-100, 123), "全群规则");
    assertEquals((await (await call("group?chatId=-100&topicId=8")).json()).prompt, "全群规则");
    assertEquals(
      (await call("prompt", { chatId: -100, topicId: 8, prompt: "话题规则" })).status,
      200,
    );
    assertEquals(repo.getEffectiveSystemPrompt(-100, 8), "话题规则");
    assertEquals(repo.getEffectiveSystemPrompt(-100, 0), "全群规则");
    assertEquals((await call("prompt", { ...groupPrompt, prompt: null })).status, 200);
    assertEquals(repo.getEffectiveSystemPrompt(-100, 8), "话题规则");
    assertEquals(repo.getEffectiveSystemPrompt(-100, 0), undefined);

    db.run(
      "INSERT INTO saved_pics(file_uid,file_id,bot_rate,rand_key) VALUES('p','p-id',2,1),('q','q-id',0,2)",
    );
    db.run("INSERT INTO saved_pics_rating(file_uid,user_id,rating) VALUES('p',7,4)");
    const rate = { ids: ["p", "q"], rating: -1 };
    assertEquals((await call("gallery-rating", rate, 124)).status, 403);
    assertEquals((await call("gallery-rating", { ...rate, ids: ["p", "gone"] })).status, 409);
    assertEquals((await (await call("gallery")).json()).items.length, 2);
    assertEquals((await call("gallery-rating", { ...rate, rating: 8 })).status, 400);
    assertEquals((await call("gallery-rating", rate)).status, 200);
    db.run("UPDATE saved_pics_rating SET rating=6 WHERE file_uid='p'");
    assertEquals((await (await call("gallery")).json()).items.length, 0);
    assertEquals((await (await call("gallery?min=-1&max=-1")).json()).items.length, 2);
    const nsfw = new NsfwService(db, tg, () => config, () => {});
    assertEquals(nsfw.randomPicture(0, 7), undefined);
    nsfw.savePicture({ fileUniqueId: "p", fileId: "refreshed", width: 320, height: 640 }, 2);
    assertEquals(nsfw.randomPicture(0, 7), undefined);
    assertEquals((await call("gallery-rating", { ids: ["p", "p"], rating: 5 })).status, 200);
    assertEquals(nsfw.randomPicture(5, 5), { fileId: "refreshed", fileUniqueId: "p" });
    const metadata = { id: "p", width: 123, height: 234, themeColor: "#ab4521" };
    assertEquals((await call("gallery-metadata", metadata, 124)).status, 403);
    assertEquals((await call("gallery-metadata", metadata)).status, 200);
    assertEquals(
      (await call("gallery-metadata", { ...metadata, themeColor: "#ffffff" })).status,
      200,
    );
    const item = (await (await call("gallery")).json()).items[0];
    assertEquals([
      item.width,
      item.height,
      item.themeColor,
      item.userRate,
      item.galleryRate,
      item.ratingCount,
    ], [320, 640, "#ab4521", 6, 5, 1]);
    assertEquals((await call("redeliver", { runId: 999 })).status, 409);
    assertEquals((await call("log-level", { name: "ai", level: 4 })).status, 200);
    assertEquals(level, 4);
    assertEquals((await call("ops")).headers.get("cache-control"), "private, no-store");
    db.run(
      "INSERT INTO group_directory(chat_id,title,avatar_file_id,avatar_unique_id) VALUES(-100,'群名','private-avatar','avatar-uid')",
    );
    assertEquals((await call("group-avatar?id=-100", undefined, 124)).status, 403);
    assertEquals((await call("group-avatar?id=-999")).status, 404);
    const picture = await call("image?id=p");
    assertEquals(picture.status, 200);
    assertEquals(picture.headers.get("cache-control"), "private, max-age=31536000, immutable");
    assertEquals(picture.headers.get("vary"), "Authorization");
    const forbidden = await call("image?id=p", undefined, 124);
    assertEquals(forbidden.status, 403);
    assertEquals(forbidden.headers.get("cache-control"), "private, no-store");
    const avatar = await call("group-avatar?id=-100");
    assertEquals(avatar.status, 200);
    assertEquals(avatar.headers.get("content-type"), "image/jpeg");
    assertEquals(new Uint8Array(await avatar.arrayBuffer()), tg.fileBytes);
    const info = await (await call("group?chatId=-100")).json();
    assertEquals([info.name, info.hasAvatar], ["群名", true]);
    assertFalse(JSON.stringify(info).includes("private-avatar"));
    assertEquals((await call("image?id=missing")).status, 404);
    assertEquals(tg.calls.length, 0);
  } finally {
    await close();
  }
});

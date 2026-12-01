import { assert, assertEquals, assertThrows } from "@std/assert";
import { adminRead, galleryFileId, groupIdentity, groupTopics } from "../../src/admin/read.ts";
import { AiRepository } from "../../src/ai/repository.ts";
import { StatsService } from "../../src/stats/service.ts";
import { SQL } from "../../src/db/queries.ts";
import { temporaryDatabase } from "./helpers.ts";

Deno.test("owner reports preserve chat timezones, buffered statistics, pagination and known groups", async () => {
  const fixture = await temporaryDatabase();
  const { db } = fixture, stats = new StatsService(db), repo = new AiRepository(db);
  const config = { myChats: [-11, -12], aiChats: [-11] };
  const now = Date.parse("2026-12-01T01:00:00Z") / 1000;
  const view = (path: string, query = "") =>
    adminRead(path, new URLSearchParams(query), db, config, stats, now);
  try {
    db.run(SQL.EnsureChatConfig, -11, -4 * 3600);
    repo.createSession({
      chatId: -11,
      topicId: 4,
      chatName: "Group A",
      chatType: "supergroup",
      provider: "gemini",
      model: "demo",
      now,
    });
    repo.setSystemPrompt(-11, 12, "private instruction", now);
    const groupA = {
      id: -11,
      name: "Group A",
      hasAvatar: false,
      aiEnabled: true,
      yesterdayMessages: 0,
    };
    const groupB = {
      id: -12,
      name: "-12",
      hasAvatar: false,
      aiEnabled: false,
      yesterdayMessages: 0,
    };
    assertEquals(groupIdentity(db, config, -11), groupA);
    assertEquals(groupIdentity(db, config, -12), groupB);
    assertEquals(groupIdentity(db, config, 999), undefined);
    assertEquals(groupTopics(db, -11), [0, 4, 12]);
    assertEquals(view("groups", "limit=1&pages=1&offset=50"), { pages: 2 });
    assertEquals(view("groups", "limit=1&pages=1&ai=1"), { pages: 1 });
    assertEquals(view("groups", "limit=1"), { items: [groupB], hasMore: true });
    assertEquals(view("groups", "limit=1&offset=1"), {
      items: [groupA],
      hasMore: false,
    });
    assertEquals(view("groups", "q=group"), {
      items: [groupA],
      hasMore: false,
    });

    stats.record({
      chatId: -11,
      messageId: 1,
      sentAt: now,
      user: { id: 7, firstName: "A", lastName: "B" },
      text: "not exposed",
      photo: true,
      video: false,
      forwarded: false,
      sticker: false,
    });
    const hours = Array(24).fill(0);
    hours[21] = 1;
    assertEquals(view("stats", "chatId=-11&days=1"), {
      timezone: -14400,
      hours,
      days: [
        { date: "2026-11-30", messages: 1, photos: 1, videos: 0, forwards: 0, stickers: 0 },
      ],
      ranking: [{ userId: 7, name: "A B", messages: 1 }],
    });
    // At the same instant, yesterday is November 29 at UTC-4 and November 30 at UTC+8.
    const day = (date: string) => Date.parse(date + "T00:00:00Z") / 86_400_000;
    db.run(
      "INSERT INTO chat_stat_daily(chat_id,stat_date,message_count) VALUES (-11,?,9),(-12,?,5),(-12,?,100)",
      day("2026-11-29"),
      day("2026-11-30"),
      day("2026-11-29"),
    );
    assertEquals(view("groups", "limit=1"), {
      items: [{ ...groupA, yesterdayMessages: 9 }],
      hasMore: true,
    });
    assertEquals(view("groups", "offset=1"), {
      items: [{ ...groupB, yesterdayMessages: 5 }],
      hasMore: false,
    });
    assertEquals(view("groups", "q=Group&ai=1"), {
      items: [{ ...groupA, yesterdayMessages: 9 }],
      hasMore: false,
    });
    assertEquals(view("groups", "q=-12&ai=1"), { items: [], hasMore: false });
    assertThrows(() => view("stats", "chatId=-11&date=2026-02-31"), RangeError);
    assertThrows(() => view("sessions", "limit=101"), RangeError);
    assertThrows(() => view("sessions", "sessionId=2&sessionId=3"), RangeError);
  } finally {
    await fixture.close();
  }
});

Deno.test("owner AI reports account once, filter by report day and expose only safely redeliverable results", async () => {
  const fixture = await temporaryDatabase(), { db } = fixture;
  const stats = new StatsService(db), repo = new AiRepository(db);
  const config = { myChats: [], aiChats: [-123] };
  const now = Date.parse("2026-11-30T16:10:00Z") / 1000;
  const view = (path: string, query = "") =>
    adminRead(path, new URLSearchParams(query), db, config, stats, now);
  try {
    const s = repo.createSession({
      chatId: -123,
      topicId: 1,
      chatName: "group",
      chatType: "supergroup",
      provider: "gemini",
      model: "demo",
      now,
    });
    for (
      const [messageId, time, status] of [[1, now - 3600, "delivered"], [2, now, "model_failed"], [
        3,
        now,
        "delivery_failed",
      ]] as const
    ) {
      db.run(
        "INSERT INTO ai_messages(chat_id,msg_id,sent_at,user_id,username,msg_type,text) VALUES(-123,?,?,7,'A','text','private message')",
        messageId,
        time,
      );
      db.run(
        `INSERT INTO ai_runs(session_id,request_chat_id,request_msg_id,status,provider,model,requested_at,
        input_tokens,output_tokens,cached_input_tokens,assistant_payload,error_code,error_message)
        VALUES(?,-123,?,?,'gemini','demo',?,?,?,?,?,?,'raw private detail')`,
        s.id,
        messageId,
        status,
        time,
        status === "model_failed" ? null : 10,
        status === "model_failed" ? null : 7,
        status === "model_failed" ? null : 2,
        status === "delivery_failed" ? new Uint8Array([1, 2]) : null,
        "Secret error name",
      );
    }
    assertEquals(view("usage", "pages=1&groupBy=model&limit=1"), { pages: 1 });
    assertEquals(view("runs", "pages=1&limit=2"), { pages: 2 });
    assertEquals(view("sessions", "pages=1&chatId=999"), { pages: 0 });
    const overview = view("overview");
    assert(overview && "trend" in overview);
    assertEquals({ ...overview, trend: undefined }, {
      date: "2026-12-01",
      requests: 2,
      inputTokens: 10,
      outputTokens: 7,
      cachedTokens: 2,
      modelFailed: 1,
      deliveryFailed: 1,
      trend: undefined,
    });
    assertEquals(overview.trend.slice(-2), [{ date: "2026-11-30", requests: 1 }, {
      date: "2026-12-01",
      requests: 2,
    }]);
    assertEquals(
      view("usage", "from=2026-11-30&to=2026-12-01&groupBy=model&chatId=-123&provider=gemini"),
      {
        items: [{ key: "demo", requests: 3, inputTokens: 20, outputTokens: 14, cachedTokens: 4 }],
        hasMore: false,
      },
    );
    const runs = view("runs", "date=2026-12-01&status=delivery_failed");
    assert(runs && "items" in runs);
    assertEquals(runs.items, [{
      id: 3,
      sessionId: s.id,
      chatId: -123,
      topicId: 1,
      requestMessageId: 3,
      status: "delivery_failed",
      provider: "gemini",
      model: "demo",
      requestedAt: now,
      completedAt: null,
      inputTokens: 10,
      outputTokens: 7,
      cachedTokens: 2,
      errorCode: "Error",
      recoverable: true,
      errorSummary: "生成结果未完成 Telegram 交付。",
    }]);
    repo.setSessionSuspension(s.id, null);
    assertEquals(JSON.stringify(view("runs", "runId=3")).includes('"recoverable":false'), true);
    const rows = view("sessions", "topicId=1&sessionId=1&chatId=-123");
    assert(rows && "items" in rows);
    assertEquals(rows.items, [{
      id: s.id,
      chatId: -123,
      chatName: "group",
      topicId: 1,
      model: "demo",
      provider: "gemini",
      status: "active",
      updatedAt: now,
      suspended: true,
      untilAt: null,
    }]);
    repo.setSessionSuspension(s.id, now);
    assertEquals(JSON.stringify(view("runs", "runId=3")).includes('"recoverable":true'), true);
    repo.setSessionModel(s.id, "gemini", "other", now);
    assertEquals(JSON.stringify(view("runs", "runId=3")).includes('"recoverable":false'), true);
    assertThrows(() => view("usage", "from=2027-12-01&to=2026-12-01"), RangeError);
  } finally {
    await fixture.close();
  }
});

Deno.test("owner library reports filter cache media and keep Telegram file recovery server side", async () => {
  const fixture = await temporaryDatabase(), { db } = fixture, stats = new StatsService(db);
  const view = (path: string, query = "") =>
    adminRead(path, new URLSearchParams(query), db, { myChats: [], aiChats: [] }, stats, 0);
  try {
    db.run(
      `INSERT INTO yt_dl_results(url,audio_only,resolution,file_id,title,description,uploader,upload_count)
      VALUES('https://example.test/source',1,0,'telegram-private','Music','details','Person',2)`,
    );
    db.run(
      "INSERT INTO saved_pics(file_uid,file_id,bot_rate,rand_key) VALUES('pic','telegram-private',4,19)",
    );
    db.run("INSERT INTO saved_pics_rating(file_uid,user_id,rating) VALUES('pic',1,3)");
    assertEquals(view("downloads", "q=mus&type=audio"), {
      items: [{
        url: "https://example.test/source",
        audioOnly: true,
        resolution: 0,
        title: "Music",
        uploader: "Person",
        uploadCount: 2,
      }],
      hasMore: false,
    });
    assertEquals(view("downloads", "type=video"), { items: [], hasMore: false });
    assertEquals(view("gallery", "min=2&max=3"), {
      items: [{
        id: "pic",
        botRate: 4,
        userRate: 3,
        galleryRate: 3,
        ownerRate: null,
        ratingCount: 1,
        width: null,
        height: null,
        themeColor: null,
      }],
      hasMore: false,
    });
    assertEquals(view("downloads", "pages=1&type=audio"), { pages: 1 });
    assertEquals(view("gallery", "pages=1&min=4"), { pages: 0 });
    assertEquals(view("gallery", "min=4"), { items: [], hasMore: false });
    assertEquals(galleryFileId(db, "pic"), "telegram-private");
    assertEquals(galleryFileId(db, "other"), undefined);
    assertThrows(() => view("gallery", "min=7&max=-1"), RangeError);
  } finally {
    await fixture.close();
  }
});

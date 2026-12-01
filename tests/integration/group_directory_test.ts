import { assertEquals } from "@std/assert";
import { groupObserver, refreshGroupProfile } from "../../src/telegram/group_directory.ts";
import { SQL } from "../../src/db/queries.ts";
import { MainDatabase } from "../../src/db/database.ts";
import type { Message } from "grammy/types";

Deno.test("group directory seeds historical names and reconciles Telegram profile changes safely", async () => {
  const db = new MainDatabase(":memory:");
  const signal = new AbortController().signal;
  try {
    db.initialize(9);
    db.run(
      "INSERT INTO ai_sessions(chat_id,chat_name,chat_type,provider,model,created_at,updated_at) VALUES(-150,'旧群名','supergroup','gemini','model',1,1)",
    );
    db.upgrade();
    const data = () =>
      db.get("SELECT title,avatar_file_id FROM group_directory WHERE chat_id=-150");
    assertEquals(data(), { title: "旧群名", avatar_file_id: null });
    const observe = groupObserver(db);
    const message = (title: string, extra: object = {}) =>
      ({
        message_id: 1,
        date: 1,
        chat: { type: "supergroup", id: -150, title },
        ...extra,
      }) as Message;
    const full = {
      type: "supergroup" as const,
      id: -150,
      title: "当前群名",
      photo: {
        small_file_id: "small",
        small_file_unique_id: "uid",
        big_file_id: "big",
        big_file_unique_id: "large-uid",
      },
    };
    await refreshGroupProfile(db, () => Promise.resolve(full), 10, signal, []);
    assertEquals(data(), { title: "当前群名", avatar_file_id: "small" });
    observe(message("改名"));
    observe(message("改名"));
    assertEquals(data(), { title: "改名", avatar_file_id: "small" });
    observe(message("改名", { delete_chat_photo: true }));
    assertEquals(data(), { title: "改名", avatar_file_id: null });
    db.run(SQL.DeferGroupProfile, 0, -150);
    await refreshGroupProfile(
      db,
      () => {
        observe(
          message("最新", {
            new_chat_photo: [{ file_id: "fresh", file_unique_id: "new", width: 80, height: 80 }],
          }),
        );
        return Promise.resolve(full);
      },
      12,
      signal,
      [],
    );
    assertEquals(data(), { title: "最新", avatar_file_id: "fresh" });
    await refreshGroupProfile(db, () => Promise.reject({ error_code: 403 }), 13, signal, []);
    assertEquals(data(), { title: "最新", avatar_file_id: "fresh" });
    assertEquals(
      await refreshGroupProfile(
        db,
        () => {
          throw Error("unexpected call");
        },
        14,
        signal,
        [],
      ),
      60,
    );
  } finally {
    db.close();
  }
});

import type { Api } from "grammy";
import type { Message } from "grammy/types";
import type { MainDatabase } from "../db/database.ts";
import { SQL } from "../db/queries.ts";
import { systemClock } from "../shared/types.ts";
import { logger } from "../logging.ts";

export function groupObserver(db: MainDatabase) {
  const titles = new Map<number, string | null>();
  return (message: Message) => {
    const chat = message.chat;
    if (chat.type !== "group" && chat.type !== "supergroup") return;
    const photo = message.new_chat_photo?.[0];
    const title = message.new_chat_title ?? chat.title ?? null;
    if (
      !photo && !message.delete_chat_photo && !message.new_chat_title &&
      titles.get(chat.id) === title
    ) return;
    db.run(
      SQL.ObserveGroup,
      chat.id,
      title,
      photo?.file_id ?? null,
      photo?.file_unique_id ?? null,
      Number(Boolean(photo || message.delete_chat_photo)),
    );
    titles.set(chat.id, title);
  };
}

type GetChat = (
  id: number,
  signal: AbortSignal,
) => Promise<Pick<Awaited<ReturnType<Api["getChat"]>>, "id" | "type" | "title" | "photo">>;
const DAY = 86400;

export async function refreshGroupProfile(
  db: MainDatabase,
  getChat: GetChat,
  now: number,
  signal: AbortSignal,
  preferred: readonly number[],
) {
  const row = db.get<{ chat_id: number; title: string | null; avatar_file_id: string | null }>(
    SQL.DueGroupProfile,
    now,
    JSON.stringify(preferred),
  );
  if (!row) return 60;
  let chat;
  try {
    chat = await getChat(row.chat_id, AbortSignal.any([signal, AbortSignal.timeout(10_000)]));
  } catch (error) {
    if (signal.aborted) return 0;
    const e = error as { error_code?: number; parameters?: { retry_after?: number } };
    const retryAfter = Math.max(1, Number(e.parameters?.retry_after) || 1);
    const delay = e.error_code === 429
      ? retryAfter
      : [400, 403].includes(e.error_code ?? 0)
      ? DAY
      : 300;
    db.run(SQL.DeferGroupProfile, now + delay, row.chat_id);
    return e.error_code === 429 ? retryAfter : 1;
  }
  if (signal.aborted) return 0;
  if (chat.id !== row.chat_id) {
    db.run(SQL.DeferGroupProfile, now + DAY, row.chat_id);
    return 1;
  }
  const group = chat.type === "group" || chat.type === "supergroup";
  db.run(
    SQL.StoreGroupProfile,
    group ? (chat.title || row.title) : row.title,
    group ? chat.photo?.small_file_id ?? null : null,
    group ? chat.photo?.small_file_unique_id ?? null : null,
    now + 7 * DAY,
    Number(group),
    row.chat_id,
    row.title,
    row.avatar_file_id,
  );
  return 1;
}

export async function syncGroupDirectory(
  db: MainDatabase,
  configured: () => readonly number[],
  getChat: GetChat,
  signal: AbortSignal,
) {
  let enrolled = "";
  while (!signal.aborted) {
    let pause = 60;
    try {
      const preferred = configured();
      const ids = JSON.stringify(preferred);
      if (ids !== enrolled) {
        db.run(SQL.EnrollConfiguredGroups, ids);
        enrolled = ids;
      }
      pause = await refreshGroupProfile(
        db,
        getChat,
        Math.floor(Date.now() / 1000),
        signal,
        preferred,
      );
    } catch {
      logger("runtime").warn("group directory refresh deferred");
    }
    if (!signal.aborted) await systemClock.sleep(pause * 1000, signal).catch(() => {});
  }
}

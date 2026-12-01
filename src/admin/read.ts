import type { AppConfig } from "../config.ts";
import type { MainDatabase } from "../db/database.ts";
import { SQL } from "../db/queries.ts";
import type { StatsService } from "../stats/service.ts";

type ChatLists = Pick<AppConfig, "myChats" | "aiChats">;
type Params = URLSearchParams;
interface SessionEntry {
  id: number;
  chatId: number;
  chatName: string;
  topicId: number;
  provider: string;
  model: string;
  updatedAt: number;
  status: string;
  suspended: number;
  untilAt: number | null;
}

interface RunEntry {
  id: number;
  sessionId: number;
  chatId: number;
  topicId: number;
  requestMessageId: number;
  status: string;
  provider: string;
  model: string;
  requestedAt: number;
  completedAt: number | null;
  inputTokens: number | null;
  cachedTokens: number | null;
  outputTokens: number | null;
  errorCode: string | null;
  recoverable: number | null;
}

interface UsageEntry {
  key: string;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
}

interface DownloadEntry {
  title: string;
  url: string;
  uploader: string;
  audioOnly: number;
  resolution: number;
  uploadCount: number;
}

interface GalleryEntry {
  width: number | null;
  height: number | null;
  themeColor: string | null;
  galleryRate: number;
  ownerRate: number | null;
  id: string;
  userRate: number;
  botRate: number;
  ratingCount: number;
}

const DAY = 86400;
const REPORT_OFFSET = 8 * 3600;
const STATUSES = [
  "pending",
  "generated",
  "delivered",
  "model_failed",
  "delivery_failed",
  "persistence_failed",
] as const;
const ERROR_SUMMARIES: Record<string, string> = {
  model_failed: "模型生成失败。",
  delivery_failed: "生成结果未完成 Telegram 交付。",
  persistence_failed: "请求状态写入失败。",
};

function textParam(params: Params, name: string): string | null {
  const values = params.getAll(name);
  if (values.length > 1 || (values[0]?.length ?? 0) > 256) throw new RangeError(name);
  return values[0] || null;
}

function integer(
  params: Params,
  name: string,
  min = Number.MIN_SAFE_INTEGER,
  max = Number.MAX_SAFE_INTEGER,
) {
  const raw = textParam(params, name);
  if (raw === null) return null;
  const value = Number(raw);
  if (!/^-?\d+$/.test(raw) || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new RangeError(name);
  }
  return value;
}

function choice<T extends string>(params: Params, name: string, options: readonly T[]) {
  const value = textParam(params, name);
  if (value !== null && !options.includes(value as T)) throw new RangeError(name);
  return value as T | null;
}

function dayLabel(day: number) {
  return new Date(day * DAY * 1000).toISOString().slice(0, 10);
}

function dateParam(params: Params, name: string) {
  const date = textParam(params, name);
  if (date === null) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new RangeError(name);
  const day = Date.parse(date + "T00:00:00Z") / (DAY * 1000);
  if (!Number.isSafeInteger(day) || dayLabel(day) !== date) throw new RangeError(name);
  return day;
}

function page<T>(rows: T[], limit: number) {
  return { items: rows.slice(0, limit), hasMore: rows.length > limit };
}

interface GroupEntry {
  id: number;
  name: string;
  hasAvatar: number;
  aiEnabled: number;
  yesterdayMessages: number;
}

function groupParams(
  config: ChatLists,
  id: number | null,
  q: string,
  now: number,
  aiOnly: boolean,
) {
  return [
    JSON.stringify([...config.myChats, ...config.aiChats]),
    id,
    q,
    JSON.stringify(config.aiChats),
    now,
    Number(aiOnly),
  ];
}
function groupInfo(row: GroupEntry) {
  return { ...row, hasAvatar: Boolean(row.hasAvatar), aiEnabled: Boolean(row.aiEnabled) };
}

export function groupIdentity(db: MainDatabase, config: ChatLists, chatId: number) {
  const row = db.get<GroupEntry>(
    SQL.AdminGroups,
    ...groupParams(config, chatId, "", Math.floor(Date.now() / 1000), false),
    1,
    0,
  );
  return row && groupInfo(row);
}

export function groupTopics(db: MainDatabase, chatId: number) {
  return db.all<{ topicId: number }>(SQL.AdminGroupTopics, chatId).map((row) => row.topicId);
}

export function galleryFileId(db: MainDatabase, id: string) {
  return db.get<{ fileId: string }>(SQL.AdminGalleryFile, id)?.fileId;
}

function groupStats(params: Params, db: MainDatabase, stats: StatsService, now: number) {
  const chatId = integer(params, "chatId");
  if (!chatId) throw new RangeError("chatId");
  const days = Number(choice(params, "days", ["1", "7", "30"]) ?? "7");
  const timezone = stats.config(chatId).timezone;
  const end = dateParam(params, "date") ?? Math.floor((now + timezone) / DAY);
  const start = end - days + 1;
  // The running bot buffers new counters. Flush them before reading the aggregate tables.
  stats.flush();
  const daily = db.all<{
    day: number;
    messages: number;
    photos: number;
    videos: number;
    stickers: number;
    forwards: number;
  }>(SQL.AdminStatsDays, chatId, start, end);
  const byDay = new Map(daily.map((row) => [row.day, row]));
  const hours: number[] = Array(24).fill(0);
  for (
    const row of db.all<{ hour: number; messages: number }>(SQL.AdminStatsHours, chatId, start, end)
  ) {
    hours[row.hour] = row.messages;
  }
  return {
    timezone,
    days: Array.from({ length: days }, (_, index) => {
      const day = start + index, row = byDay.get(day);
      return {
        date: dayLabel(day),
        messages: row?.messages ?? 0,
        photos: row?.photos ?? 0,
        videos: row?.videos ?? 0,
        stickers: row?.stickers ?? 0,
        forwards: row?.forwards ?? 0,
      };
    }),
    hours,
    ranking: db.all<{ userId: number; name: string; messages: number }>(
      SQL.AdminStatsRanking,
      chatId,
      start,
      end,
    ),
  };
}

/** Read-only admin views. No chat text, provider payload, credential or paths leave these queries. */
export function adminRead(
  path: string,
  params: Params,
  db: MainDatabase,
  config: ChatLists,
  stats: StatsService,
  now: number,
) {
  const today = Math.floor((now + REPORT_OFFSET) / DAY);
  if (path === "overview") {
    const start = today * DAY - REPORT_OFFSET;
    const totals = db.get<Record<string, number>>(SQL.AdminOverview, start, start + DAY)!;
    const recent = db.all<{ date: string; requests: number }>(
      SQL.AdminRequestTrend,
      start - 6 * DAY,
      start + DAY,
    );
    const counts = new Map(recent.map((row) => [row.date, row.requests]));
    const trend = Array.from({ length: 7 }, (_, index) => {
      const date = dayLabel(today - 6 + index);
      return { date, requests: counts.get(date) ?? 0 };
    });
    return { date: dayLabel(today), ...totals, trend };
  }
  if (path === "stats") return groupStats(params, db, stats, now);
  const limit = integer(params, "limit", 1, 100) ?? 30, offset = integer(params, "offset", 0) ?? 0;
  const pagesOnly = choice(params, "pages", ["1"]) === "1";
  function list<T extends object, R = T>(
    name:
      | "AdminGroups"
      | "AdminSessions"
      | "AdminRuns"
      | "AdminUsage"
      | "AdminDownloads"
      | "AdminGallery",
    args: (number | string | null)[],
    format?: (row: T) => R,
  ) {
    if (pagesOnly) {
      const { total } = db.get<{ total: number }>(SQL[`${name}Count`], ...args)!;
      return { pages: Math.ceil(total / limit) };
    }
    const rows = db.all<T>(SQL[name], ...args, limit + 1, offset);
    return page<T | R>(format ? rows.map(format) : rows, limit);
  }
  switch (path) {
    case "groups":
      stats.flush();
      return list(
        "AdminGroups",
        groupParams(
          config,
          null,
          textParam(params, "q") ?? "",
          now,
          choice(params, "ai", ["1", "0"]) === "1",
        ),
        groupInfo,
      );
    case "sessions":
      return list("AdminSessions", [
        now,
        integer(params, "chatId"),
        integer(params, "topicId", 0),
        integer(params, "sessionId", 1),
      ], (row: SessionEntry) => ({ ...row, suspended: row.suspended === 1 }));
    case "runs": {
      const date = dateParam(params, "date");
      return list(
        "AdminRuns",
        [
          now,
          JSON.stringify(config.aiChats),
          integer(params, "chatId"),
          integer(params, "sessionId", 1),
          choice(params, "status", STATUSES),
          date === null ? null : date * DAY - REPORT_OFFSET,
          integer(params, "runId", 1),
        ],
        (row: RunEntry) => ({
          ...row,
          recoverable: row.recoverable === 1,
          errorSummary: ERROR_SUMMARIES[row.status] ?? null,
        }),
      );
    }
    case "usage": {
      const end = dateParam(params, "to") ?? today;
      const start = dateParam(params, "from") ?? end - 6;
      if (end < start) throw new RangeError("from");
      return list<UsageEntry>("AdminUsage", [
        choice(params, "groupBy", ["date", "chat", "model", "provider"]) ?? "date",
        start * DAY - REPORT_OFFSET,
        (end + 1) * DAY - REPORT_OFFSET,
        integer(params, "chatId"),
        textParam(params, "provider"),
        textParam(params, "model"),
      ]);
    }
    case "downloads": {
      const type = choice(params, "type", ["video", "audio"]);
      return list("AdminDownloads", [
        type === null ? null : Number(type === "audio"),
        textParam(params, "q") ?? "",
      ], (row: DownloadEntry) => ({ ...row, audioOnly: row.audioOnly === 1 }));
    }
    case "gallery": {
      const min = integer(params, "min", -1, 7) ?? 0, max = integer(params, "max", -1, 7) ?? 7;
      if (min > max) throw new RangeError("min");
      return list<GalleryEntry>("AdminGallery", [min, max]);
    }
    default:
      return undefined;
  }
}

import { SQL } from "../db/queries.ts";
import { z } from "zod";
import { type AiService, DEFAULT_SYSTEM_PROMPT } from "../ai/service.ts";
import { MODEL_OPTIONS } from "../ai/types.ts";
import { parseSuspension } from "../ai/suspend.ts";
import type { AppConfig } from "../config.ts";
import type { MainDatabase } from "../db/database.ts";
import { backupDownload, readJsonObject } from "../inner_http.ts";
import { LOG_NAMES, logger, type LoggingControl } from "../logging.ts";
import { latencySnapshot } from "../shared/latency.ts";
import type { TelegramPort } from "../shared/types.ts";
import type { StatsService } from "../stats/service.ts";
import { ownerAuthStatus } from "./auth.ts";
import { adminRead, galleryFileId, groupIdentity, groupTopics } from "./read.ts";

const int = z.number().int();
const chat = int.refine((id) => id !== 0);
const topic = int.nonnegative().default(0);
const session = int.positive();
const changes = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("group-setting"),
    chatId: chat,
    field: z.enum([
      "auto_cvt_bili",
      "auto_calculate",
      "auto_exchange",
      "auto_check_adult",
      "resp_nsfw_msg",
    ]),
    value: z.boolean(),
  }),
  z.object({
    action: z.literal("model"),
    chatId: chat,
    topicId: topic,
    sessionId: session.optional(),
    provider: z.string(),
    model: z.string(),
  }),
  z.object({
    action: z.literal("prompt"),
    scope: z.enum(["group", "topic"]).default("topic"),
    chatId: chat,
    topicId: topic,
    prompt: z.string().trim().min(1).nullable(),
  }),
  z.object({ action: z.literal("suspension"), sessionId: session, duration: z.string() }),
  z.object({
    action: z.literal("gallery-metadata"),
    id: z.string().min(1),
    width: int.positive(),
    height: int.positive(),
    themeColor: z.string().regex(/^#[0-9a-f]{6}$/).nullable(),
  }),
  z.object({
    action: z.literal("gallery-rating"),
    ids: z.array(z.string().min(1)).nonempty(),
    rating: int.min(-1).max(7),
  }),
  z.object({ action: z.literal("redeliver"), runId: session }),
  z.object({
    action: z.literal("log-level"),
    name: z.enum(LOG_NAMES),
    level: int.min(-128).max(127),
  }),
  z.object({ action: z.literal("backup"), includeMedia: z.boolean() }),
]);

const staticAssets = new Map<string, readonly [string, string]>(
  [
    ["/", ["index.html", "text/html; charset=utf-8"]],
    ["/chino-cafe.webp", ["chino-cafe.webp", "image/webp"]],
    ["/app.js", ["app.js", "text/javascript; charset=utf-8"]],
    ["/app.css", ["app.css", "text/css; charset=utf-8"]],
  ] as const,
);
const headers = {
  "cache-control": "private, no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "content-security-policy":
    "default-src 'none'; script-src 'self' https://telegram.org; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self' data:; connect-src 'self'; frame-ancestors https://web.telegram.org https://*.web.telegram.org; base-uri 'none'; form-action 'none'",
};
function error(status: number, message: string) {
  return Response.json({ error: message }, { status, headers });
}

function models(config: AppConfig) {
  const keys = {
    agy: false,
    deepseek: config.deepSeekKey,
    openai: config.openaiKey,
    gemini: config.geminiKey,
  };
  return MODEL_OPTIONS.filter((option, i) =>
    option && keys[option.provider] &&
    MODEL_OPTIONS.findIndex((o) => o?.model === option.model && o?.provider === option.provider) ===
      i
  ).filter((option) => option !== undefined);
}

class MissingPicture extends Error {}

interface AdminOptions {
  db: MainDatabase;
  config: () => AppConfig;
  ai: AiService;
  stats: StatsService;
  logging: LoggingControl;
  telegram: Pick<TelegramPort, "getFile" | "downloadFile">;
  signal: AbortSignal;
}

export function adminHandler(options: AdminOptions) {
  const { db, ai, stats, logging, telegram } = options;
  const repo = ai.repository;
  function promptFields(chatId: number, topicId: number) {
    const group = repo.getGroupPrompt(chatId), topic = repo.getSystemPrompt(chatId, topicId);
    return {
      groupPrompt: group ?? DEFAULT_SYSTEM_PROMPT,
      groupCustom: group !== undefined,
      topicCustom: topic !== undefined,
      prompt: topic ?? group ?? DEFAULT_SYSTEM_PROMPT,
      topics: groupTopics(db, chatId),
    };
  }
  return async (request: Request): Promise<Response> => {
    const { pathname, searchParams } = new URL(request.url);
    const asset = staticAssets.get(pathname);
    const now = Math.floor(Date.now() / 1000);
    const config = options.config();
    const signal = AbortSignal.any([request.signal, options.signal]);
    try {
      if (asset && request.method === "GET") {
        const bytes = await Deno.readFile(new URL("../assets/admin/" + asset[0], import.meta.url));
        return new Response(bytes, { headers: { ...headers, "content-type": asset[1] } });
      }
      if (!pathname.startsWith("/api/")) return error(404, "页面不存在");
      const auth = ownerAuthStatus(
        request.headers.get("authorization"),
        config.botToken,
        config.god,
        now,
      );
      if (auth !== 200) {
        return error(auth, auth === 403 ? "仅 Bot 所有者可访问" : "请从 Telegram 私聊重新打开后台");
      }
      const action = pathname.slice(5);
      const json = (value: unknown) => Response.json(value, { headers });
      if (request.method === "GET") {
        if (action === "ops") {
          const latency = latencySnapshot();
          return json({
            version: "Deno " + Deno.version.deno,
            uptimeSeconds: Math.floor(performance.now() / 1000),
            rssBytes: Deno.memoryUsage().rss,
            lagMs: latency.event_loop_recent_max_lag_ms,
            active: latency.active_count,
            queued: latency.pending_dispatch_count,
            loggers: LOG_NAMES.map((name) => ({ name, level: logging.get(name) })),
          });
        }
        if (action === "group") {
          const id = searchParams.get("chatId") ?? "";
          const topicText = searchParams.get("topicId") ?? "0";
          if (
            !/^-?[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id)) ||
            !/^\d+$/.test(topicText) || !Number.isSafeInteger(Number(topicText))
          ) return error(400, "群或话题 ID 无效");
          const found = groupIdentity(db, config, Number(id));
          if (!found) return error(404, "群组不存在");
          const aiEnabled = config.aiChats.includes(found.id);
          return json({
            ...found,
            aiEnabled,
            ...promptFields(found.id, Number(topicText)),
            config: stats.config(found.id),
            selection: repo.getSelection(found.id),
            models: models(config),
          });
        }
        if (action === "image" || action === "group-avatar") {
          const id = searchParams.get("id") ?? "";
          if (
            action === "group-avatar" &&
            (!/^-[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id)))
          ) {
            return error(400, "群 ID 无效");
          }
          const fileId = action === "image"
            ? galleryFileId(db, id)
            : db.get<{ fileId: string }>(SQL.GroupAvatar, Number(id))?.fileId;
          if (!fileId) return error(404, "图片不存在");
          const file = await telegram.getFile(fileId, signal);
          const bytes = await telegram.downloadFile(file, signal);
          return new Response(new Blob([Uint8Array.from(bytes)], { type: "image/jpeg" }), {
            headers: {
              ...headers,
              "content-type": "image/jpeg",
              ...(action === "image"
                ? { "cache-control": "private, max-age=31536000, immutable", vary: "Authorization" }
                : {}),
            },
          });
        }
        const value = adminRead(action, searchParams, db, config, stats, now);
        return value === undefined ? error(404, "页面不存在") : json(value);
      }
      if (request.method !== "POST") return error(405, "请求方式无效");
      if (request.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json") {
        return error(415, "需要 JSON 请求");
      }
      let raw;
      try {
        raw = await readJsonObject(request, 1_048_576);
      } catch {
        return error(400, "请求内容无效");
      }
      const parsed = changes.safeParse({ ...raw, action });
      if (!parsed.success) return error(400, "参数无效");
      const change = parsed.data;
      if ("chatId" in change && !groupIdentity(db, config, change.chatId)) {
        return error(404, "群组不存在");
      }
      switch (change.action) {
        case "group-setting":
          stats.setConfigField(change.chatId, change.field, change.value);
          break;
        case "model": {
          const option = models(config).find((o) =>
            o.model === change.model && o.provider === change.provider
          );
          if (!option) return error(400, "该模型尚未配置");
          if (change.sessionId) {
            const target = repo.getSession(change.sessionId);
            if (!target || target.chatId !== change.chatId) return error(404, "会话不存在");
            if (target.model !== option.model || target.provider !== option.provider) {
              await ai.setSessionModel(target.id, option.provider, option.model, now);
              return json({ provider: option.provider, model: option.model, updatedAt: now });
            }
          } else {
            repo.setChatModel(change.chatId, option.provider, option.model, now);
            ai.resetCurrent(change.chatId, change.topicId);
          }
          return json({ provider: option.provider, model: option.model });
        }
        case "prompt":
          if (!options.config().aiChats.includes(change.chatId)) {
            return error(409, "该群尚未启用 AI");
          }
          if (change.scope === "group") {
            if (change.prompt === null) db.run(SQL.ResetGroupPrompt, change.chatId);
            else db.run(SQL.SetGroupPrompt, change.chatId, change.prompt, now);
          } else if (change.prompt === null) repo.resetSystemPrompt(change.chatId, change.topicId);
          else repo.setSystemPrompt(change.chatId, change.topicId, change.prompt, now);
          return json(promptFields(change.chatId, change.topicId));
        case "suspension": {
          if (!repo.getSession(change.sessionId)) return error(404, "会话不存在");
          const duration = parseSuspension(change.duration);
          if (
            duration === undefined ||
            typeof duration === "number" && !Number.isSafeInteger(now + duration)
          ) return error(400, "暂停时长无效");
          const until = typeof duration === "number" ? now + duration : duration;
          ai.setSessionSuspension(change.sessionId, until);
          return json({
            suspended: until !== "off",
            untilAt: typeof until === "number" ? until : null,
          });
        }
        case "gallery-metadata":
          db.run(
            SQL.FillGalleryMetadata,
            change.width,
            change.height,
            change.themeColor,
            change.id,
          );
          break;
        case "gallery-rating": {
          const ids = [...new Set(change.ids)];
          // Check the affected set before committing so stale selections cannot partially apply.
          try {
            db.transaction(() => {
              const updated = db.all(SQL.AdminRatePictures, change.rating, JSON.stringify(ids));
              if (updated.length !== ids.length) throw new MissingPicture();
            });
          } catch (err) {
            if (err instanceof MissingPicture) {
              return error(409, "部分选图已不存在，未修改评分，请刷新");
            }
            throw err;
          }
          return json({ updated: ids.length });
        }
        case "redeliver":
          if (!await ai.redeliverSaved(change.runId, signal)) {
            return error(409, "请求状态已变化，当前无法重新交付");
          }
          return json(
            adminRead(
              "runs",
              new URLSearchParams({ runId: String(change.runId) }),
              db,
              config,
              stats,
              now,
            ),
          );
        case "log-level":
          logging.set(change.level, change.name);
          break;
        case "backup": {
          const response = await backupDownload(
            db,
            stats,
            config.aiMediaPath,
            change.includeMedia,
            AbortSignal.any([
              signal,
              AbortSignal.timeout(change.includeMedia ? 30 * 60_000 : 30_000),
            ]),
          );
          for (const [key, value] of Object.entries(headers)) response.headers.set(key, value);
          return response;
        }
      }
      return json({ ok: true });
    } catch (cause) {
      if (cause instanceof RangeError) return error(400, "筛选参数无效");
      // URLs, initData, Telegram paths and provider error messages may contain secrets.
      logger("runtime").warn("owner admin request failed", request.method, asset ? "asset" : "api");
      return error(500, "操作失败，请刷新查看当前状态");
    }
  };
}

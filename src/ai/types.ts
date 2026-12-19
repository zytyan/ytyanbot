export const MODEL_GEMINI_ARGON = "gemini-4-argon";
export const MODEL_GEMINI_CARBON = "gemini-4-carbon";
export const MODEL_GEMINI_NEON = "gemini-4-neon";
export const MODEL_GEMINI_HYDROGEN = "gemini-4-hydrogen";
export const MODEL_GEMINI_HELIUM = "gemini-helium";
export const MODEL_OPENAI_ASTRA = "gpt-6.3-astra";
export const MODEL_GEMINI_FLASH = "gemini-3-flash-preview";
export const MODEL_SONNET_46 = "claude-sonnet-4-6";
export const MODEL_OPUS_55 = "claude-opus-5-5-high";
export const isCpaClaudeModel = (model: string) =>
  model === MODEL_SONNET_46 || model === MODEL_OPUS_55;
const MODEL_GEMINI_38_FLASH = "gemini-3.8-flash";
const officialRedirects = new Map([
  ["gemini-3.7-flash", MODEL_GEMINI_38_FLASH],
  ["gemini-3.5-flash", "gemini-3.6-flash"],
  ["gemini-2.5-pro", MODEL_GEMINI_38_FLASH],
  ["gemini-2.5-flash", "gemini-3.5-flash-lite"],
]);

export function activeModel(provider: AiProviderName, model: string): string {
  return provider === "gemini" ? officialRedirects.get(model) ?? model : model;
}

export const CPA_PAUSED =
  "CPA 模型已暂停。请管理员使用 /model 更改聊天默认模型，或回复原会话消息使用 /model 切换该会话。";
export const MODEL_DEEPSEEK_FLASH = "deepseek-flash";
export const MODEL_DEEPSEEK_PRO = "deepseek-v4-pro";
export const isRetiredDeepSeekModel = (model: string) =>
  [
    "deepseek-v4-flash",
    "deepseek-v4-flash-vision-exp",
    "deepseek-v4.1-flash-expires-on-0910",
    "deepseek-chat",
    "deepseek-reasoner",
  ].includes(model);

export type AiProviderName = "gemini" | "cliproxyapi" | "deepseek" | "openai" | "agy";
export type AiRole = "user" | "model" | "system";

export interface AiMedia {
  readonly fileUniqueId?: string;
  readonly kind: string;
  readonly mimeType: string;
  readonly bytes: Uint8Array;
}

export interface AiMessage {
  readonly chatId: number;
  readonly messageId: number;
  readonly sentAt: number;
  readonly userId: number;
  readonly username: string;
  readonly atableUsername?: string;
  readonly role: AiRole;
  readonly messageType: string;
  readonly text?: string;
  readonly replyToMessageId?: number;
  readonly quotePart?: string;
  readonly media: readonly AiMedia[];
  readonly assistantPayload?: Uint8Array;
  readonly assistantPayloadFormat?: string;
}

export interface AiUsage {
  readonly inputTokens: number | null;
  readonly cachedInputTokens: number | null;
  readonly outputTokens: number | null;
  readonly thinkingTokens: number | null;
}

export interface ProviderState {
  readonly acp?: {
    id: string;
    cwd: string;
    lastInput: number;
    deliveredMessageId?: number;
    model: string;
  };
  readonly geminiInteractionId?: string;
  readonly windowStartMessageId?: number;
  readonly geminiCacheName?: string;
  readonly geminiCacheExpireTime?: number;
  readonly geminiCacheStartMessageId?: number;
  readonly geminiCacheEndMessageId?: number;
  readonly geminiCacheTokenCount?: number;
  readonly geminiCacheFingerprint?: string;
}

export interface AiRequest {
  readonly chatName?: string;
  readonly sessionId: number;
  readonly provider: AiProviderName;
  readonly model: string;
  readonly systemPrompt: string;
  readonly messages: readonly AiMessage[];
  readonly newMessages: readonly AiMessage[];
  // Present only when older media was deferred for a linked remote conversation.
  readonly loadHistory?: (signal?: AbortSignal) => Promise<readonly AiMessage[]>;
  readonly historyRebuildLossy: boolean;
  readonly allowCodeExecution: boolean;
  readonly explicitCache: boolean;
  readonly state: ProviderState;
  readonly signal?: AbortSignal;
}

export interface AiResult {
  readonly displayText: string;
  readonly assistantPayload: Uint8Array;
  readonly assistantPayloadFormat: string;
  readonly usage: AiUsage;
  readonly raw: Uint8Array;
  readonly thoughtSignature?: string;
  readonly feedback?: string;
  readonly state: ProviderState;
  readonly inputMessageCount: number;
  readonly inputFirstMessageId?: number;
  readonly inputLastMessageId?: number;
}

export interface AiSession {
  readonly id: number;
  readonly chatId: number;
  readonly topicId?: number;
  readonly provider: AiProviderName;
  readonly model: string;
  readonly historyRebuildLossy: boolean;
}

// aimodel3 callbacks use stable indexes; append new options and leave removed slots undefined.
export const MODEL_OPTIONS = Object.freeze([
  undefined, // 0: retired Gemini 3.7 Flash callback.
  { model: MODEL_GEMINI_FLASH, label: "Gemini 3 Flash Preview", provider: "gemini" as const },
  undefined, // Retired Gemini 3.1 Flash-Lite; old callbacks must not select another model.
  {
    model: MODEL_DEEPSEEK_FLASH,
    label: "DeepSeek V4.1 Flash（图片/搜索）",
    provider: "deepseek" as const,
  },
  {
    model: MODEL_DEEPSEEK_FLASH,
    label: "DeepSeek V4.1 Flash（图片/搜索）",
    provider: "deepseek" as const,
  },
  {
    model: MODEL_DEEPSEEK_FLASH,
    label: "DeepSeek V4.1 Flash（图片/搜索）",
    provider: "deepseek" as const,
  },
  { model: MODEL_GEMINI_ARGON, label: "Gemini 4 Argon", provider: "gemini" as const },
  { model: MODEL_DEEPSEEK_PRO, label: "DeepSeek V4 Pro（搜索）", provider: "deepseek" as const },
  undefined, // 8: CPA Sonnet
  undefined, // 9: CPA Flash
  { model: MODEL_GEMINI_CARBON, label: "Gemini 4 Carbon", provider: "gemini" as const },
  undefined, // 11: CPA Opus
  undefined, // 12: CPA Hydrogen
  undefined, // 13: CPA Argon
  undefined, // 14: CPA Neon
  { model: MODEL_GEMINI_NEON, label: "Gemini 4 Neon", provider: "gemini" as const },
  { model: MODEL_GEMINI_HYDROGEN, label: "Gemini 4 Hydrogen", provider: "gemini" as const },
  { model: MODEL_GEMINI_38_FLASH, label: "Gemini 3.8 Flash", provider: "gemini" as const },
  { model: "default", label: "agy（默认模型）", provider: "agy" as const },
  { model: MODEL_OPENAI_ASTRA, label: "GPT-6.3 Astra（搜索）", provider: "openai" as const },
  { model: "gpt-6.2-sol", label: "GPT-6.2 Sol", provider: "openai" as const },
  { model: MODEL_GEMINI_HELIUM, label: "Gemini Helium", provider: "gemini" as const },
]);

export function supportsImages(provider: AiProviderName, model: string): boolean {
  return provider !== "deepseek" || model === MODEL_DEEPSEEK_FLASH ||
    model === "deepseek-v4-flash-vision-exp" ||
    model === "deepseek-v4.1-flash-expires-on-0910";
}

export function parseModelCallback(data: string) {
  const match = /^aimodel3:(\d+):(\d+)$/.exec(data);
  if (!match) return undefined;
  const sessionId = Number(match[1]);
  const option = MODEL_OPTIONS[Number(match[2])];
  return Number.isSafeInteger(sessionId) && option ? { sessionId, option } : undefined;
}

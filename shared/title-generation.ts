import { defineRpc, defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

/**
 * AI 生成标题 (better-paseo 移植): a helper agent summarizes a conversation into a card title. Settings are host-wide
 * (`title-generation`), the prompt is user-editable, and the model either follows the card's agent or is picked here.
 */

export const TITLE_HELPER_LABEL = "c4isr.purpose";
export const TITLE_HELPER_PURPOSE = "title-generation";

/** 谁来起名: a configured Agent (profile) or a specific provider+model — null means follow the card's session. */
export const titleRunnerSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("profile"), profileId: z.string().min(1).max(200) }),
  z.object({ kind: z.literal("provider"), provider: z.string().min(1).max(120), model: z.string().min(1).max(240).nullable(), thinkingOptionId: z.string().min(1).max(120).nullable() }),
]);
export type TitleRunner = z.output<typeof titleRunnerSchema>;

export const DEFAULT_TITLE_PROMPT = "Generate a concise, specific task title from the supplied conversation. Use the language of the first user message. Focus on the actual goal and preserve key module names, issue numbers, and technical identifiers. Limit the title to 60 characters including spaces. Return only the title, without quotes, explanations, or Markdown.";

export const titleGenerationSettingsSchema = z.object({
  /** 新任务自动起名: generate from the first prompt when a fresh agent's turn starts; off by default. */
  afterFirstReply: z.boolean().catch(false),
  /** 关闭思考: pin the helper's thinking to off or the lowest level (default on). Only pins runners without their own thinking choice. */
  disableThinking: z.boolean().catch(true),
  /** 生成提示词: what the model follows; 8000 characters. */
  prompt: z.string().trim().min(1).max(8000).catch(DEFAULT_TITLE_PROMPT),
  /** 谁来起名: null = 跟随卡片会话 (the card Agent's provider and model). */
  runner: titleRunnerSchema.nullable().catch(null),
});
export const TITLE_GENERATION_SETTINGS = defineSettings({ id: "title-generation", scope: "host", version: 1, schema: titleGenerationSettingsSchema });
export type TitleGenerationSettings = z.output<typeof titleGenerationSettingsSchema>;
export const TITLE_GENERATION_DEFAULTS: TitleGenerationSettings = titleGenerationSettingsSchema.parse({});

export const titleUpdateStateSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("idle") }),
  /** The title so far in `text` while the helper writes it. */
  z.object({ state: z.literal("running"), text: z.string().optional() }),
  z.object({ state: z.literal("done"), title: z.string() }),
  z.object({ state: z.literal("error"), error: z.string() }),
]);
export type TitleUpdateState = z.output<typeof titleUpdateStateSchema>;

/** Jobs outlive the menu and fit the host's 30-second RPC limit: `start` returns at once, `status` polls.
 *  `manual` marks a user-initiated job: apply mode's placeholder guard only protects the auto path. */
/** 「正在起名」总表：卡片标题旁的转圈靠它，连自动任务（server 自启、无人 start 轮询）也能被看见。 */
export const titleJobsSchema = z.object({ state: z.literal("jobs"), ids: z.array(z.string()) });
export type TitleJobsState = z.output<typeof titleJobsSchema>;

export const titleUpdateRpc = defineRpc({
  name: "observatory.title.update",
  input: z.object({ agentId: z.string().min(1).max(256).optional(), action: z.enum(["start", "status", "list"]), mode: z.enum(["apply", "preview"]).default("apply"), manual: z.boolean().default(false) }),
  output: z.union([titleUpdateStateSchema, titleJobsSchema]),
});

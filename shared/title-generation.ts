import { defineRpc, defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

/**
 * AI 生成标题 (better-paseo 移植): a helper agent summarizes a conversation into a card title. Settings are host-wide
 * (`title-generation`), the prompt is user-editable, and the model either follows the card's agent or is picked here.
 */

export const TITLE_HELPER_LABEL = "c4isr.purpose";
export const TITLE_HELPER_PURPOSE = "title-generation";

export const DEFAULT_TITLE_PROMPT = "Generate a concise, specific task title from the supplied conversation. Use the language of the first user message. Focus on the actual goal and preserve key module names, issue numbers, and technical identifiers. Limit the title to 60 characters including spaces. Return only the title, without quotes, explanations, or Markdown.";

export const titleGenerationSettingsSchema = z.object({
  /** 新任务自动起名: generate from the first prompt when a fresh agent's turn starts; off by default. */
  afterFirstReply: z.boolean().catch(false),
  /** 自定义模型: off follows the card agent's provider, model and thinking level; on uses the picks below. */
  customModel: z.boolean().catch(false),
  /** 关闭思考: pin the helper's thinking to off or the lowest level (default on). */
  disableThinking: z.boolean().catch(true),
  provider: z.string().max(120).catch(""),
  model: z.string().max(240).catch(""),
  thinkingOptionId: z.string().max(120).catch(""),
  /** 生成提示词: what the model follows; 8000 characters. */
  prompt: z.string().trim().min(1).max(8000).catch(DEFAULT_TITLE_PROMPT),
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

/** Jobs outlive the menu and fit the host's 30-second RPC limit: `start` returns at once, `status` polls. */
export const titleUpdateRpc = defineRpc({
  name: "observatory.title.update",
  input: z.object({ agentId: z.string().min(1).max(256), action: z.enum(["start", "status"]), mode: z.enum(["apply", "preview"]).default("apply") }),
  output: titleUpdateStateSchema,
});

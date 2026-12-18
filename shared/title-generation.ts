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

export const DEFAULT_TITLE_PROMPT = `生成任务标题，签名式格式：\`<中文分类>：<描述>；<状态>\`，用第一条用户消息的语言。

分类是冒号结尾的中文大分类（≤4 字），看**整个会话的主导性质**而非当前阶段（先调研再开发再排错再测试的会话，就是那个功能的开发会话）。参考：设计（视觉/logo/UI样式）、方案（新想法/新方案/新增）、排错（修复/调整）、文档（文档/笔记/流程）、代码（编程/调试/技术验证）、摄影（相机/录音/器材）、调研（调研/对比选型）、生活（生活/采购/设备设置）、健康、验证（测试/核对）。可按需用更贴的字，不限于这些。

描述回答「当初为什么启动这个会话、针对哪个功能/目标」——取整段对话的主线意图，不是最后一轮的话题；最新状态细节不进标题。保留关键模块名、编号、技术标识符。

结尾状态（；后）= 阶段+球 两段：阶段是主干弧线走到哪个里程碑的粗粒度一词（调研中/调研完/方案成/实现中/实现完/排查完/联调中/成稿/迁移完/验证中/验证完/已提PR/已上线/已收尾…开放集），球从这些选一个：待拍板/待审批/待回复/待验收/卡住；已收尾后不加球。例：方案成待拍板、联调中待回复、验证完待拍板、已上线8红待拍板。

若对话开头有 "Chat history from a previous Paseo agent"（fork 继承），标题以 \`↗\` 开头（紧跟分类）；若本会话主干意图是新目标而非延续旧话题，按本会话主干命名、不提旧话题。

总长不超过 30 个汉字。只返回标题本身，无引号、解释或 Markdown。`;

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

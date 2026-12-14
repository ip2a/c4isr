import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";
import { t } from "./text";

/**
 * 使用习惯 (2.19): the observatory's configurable habits, saved as the host setting `habits`
 * (`$PASEO_HOME/plugin-settings/c4isr/habits.json`) so every device shares them. All optional with defaults, so an older
 * server strips nothing and a fresh install behaves as before. The server reads only the view defaults
 * (shared/preferences.ts `defaultViewPreferences`); everything else is client-side.
 */
export const workflowTagSchema = z.object({ name: z.string().min(1).max(24), pinned: z.boolean() });
export type WorkflowTag = z.infer<typeof workflowTagSchema>;
export const habitsSettingsSchema = z.object({
  /** 稍后处理时长: how long a snoozed result waits before it returns to 需要处理. */
  snoozeMinutes: z.number().int().min(1).max(43_200).default(60),
  /** 默认时间范围: a fresh page's time window (重置项目与时间 uses it too). */
  defaultRange: z.enum(["24h", "7d", "30d", "90d", "all"]).default("7d"),
  /** 默认排序 / 默认视图: a fresh overview page's list order and shape (归档 keeps its own). */
  defaultSort: z.enum(["attention", "recent"]).default("attention"),
  defaultViewMode: z.enum(["tree", "list"]).default("tree"),
  /** 「最近」折叠条数: the board's 最近 fold shows at most this many top-level threads. */
  recentThreads: z.number().int().min(5).max(200).default(20),
  /** 「最近」单独一列: the board shows 最近 as a third standing column instead of the fold at 需要处理's tail. */
  recentColumn: z.boolean().default(true),
  /** 新标签页打开会话 (仅网页版): 打开会话 opens the host's own agent deep link (/h/{serverId}/agent/{agentId}) in a new
   *  browser tab, so the board stays; desktop and native keep in-place navigation. */
  openInNewTab: z.boolean().default(false),
  /** 上下文提示阈值: the percent where a session's context use turns amber, then red. */
  contextHigh: z.number().int().min(50).max(99).default(85),
  contextCritical: z.number().int().min(60).max(100).default(95),
  /** 快捷回复文案: overrides by `nudge:key` (go-ahead:go / go-ahead:hold / keep-going:finish / keep-going:hold). */
  quickReplies: z.record(z.string().min(1).max(64), z.string().min(1).max(200)).default({}),
  /** 卡片显示字段 (better-paseo FieldChip 对应物): which lines/chips a session card shows; a hidden field hides everywhere. */
  cardFields: z.object({
    path: z.boolean().default(true),
    recap: z.boolean().default(true),
    meta: z.boolean().default(true),
    rate: z.boolean().default(true),
    context: z.boolean().default(true),
    cache: z.boolean().default(true),
    heartbeats: z.boolean().default(true),
    delegated: z.boolean().default(true),
    lineage: z.boolean().default(true),
  }).prefault({}),
  /** 工作流标签词汇表 (标签管理): user-managed tags; name doubles as the display text, pinned ones are quick chips in 编辑标签. */
  workflowTags: z.array(workflowTagSchema).max(16)
    .default([{ name: "搁置", pinned: true }, { name: "阻塞", pinned: true }, { name: "保留", pinned: true }]),
  /** 默认工作流标签: 暂存并搁置 files this one; the settings UI keeps it a member of workflowTags. */
  workflowDefaultTag: z.string().min(1).max(24).default("搁置"),
  /** 首页组件 (client/home-widgets 注册表): the ids the home detail panel shows, registry order; ids the current
   * build does not know are skipped, so an older client renders the subset it has. */
  homeWidgets: z.array(z.string().min(1).max(64)).max(32).default(["stats.hero", "tokens.live"]),
});
export const habitsSettings = defineSettings({ id: "habits", scope: "host", version: 1, schema: habitsSettingsSchema });
export type HabitsSettings = z.output<typeof habitsSettingsSchema>;
export type CardFields = HabitsSettings["cardFields"];
export const HABITS_DEFAULTS: HabitsSettings = habitsSettingsSchema.parse({});

/** 稍后处理时长 as words: 「1 小时」. Options are whole hours or minutes, so no fractions show. */
export function snoozeLabel(minutes: number): string {
  if (minutes % 1440 === 0) return t("sharedHabits.days", { value1: minutes / 1440 });
  if (minutes % 60 === 0) return t("sharedHabits.hours", { value1: minutes / 60 });
  return t("sharedHabits.minutes", { value1: minutes });
}

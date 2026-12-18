import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";
import { t } from "./text";

/**
 * 使用习惯 (2.19): the observatory's configurable habits, saved as the host setting `habits`
 * (`$PASEO_HOME/plugin-settings/c4isr/habits.json`) so every device shares them. All optional with defaults, so an older
 * server strips nothing and a fresh install behaves as before. The server reads only the view defaults
 * (shared/preferences.ts `defaultViewPreferences`); everything else is client-side.
 */
/** 标签展示区域: sheet=「编辑标签」快捷 chips, header=会话操作热区(详情头部按钮), menu=会话折叠区(三个点/右键菜单)。 */
export const workflowTagZones = ["sheet", "header", "menu"] as const;
export type WorkflowTagZone = (typeof workflowTagZones)[number];
export const workflowTagSchema = z.object({
  name: z.string().min(1).max(24),
  show: z.array(z.enum(workflowTagZones)).max(3).default([]),
});
export type WorkflowTag = z.output<typeof workflowTagSchema>;
/** 某区域里的标签名列表（保持配置顺序）。 */
export const tagsInZone = (tags: readonly WorkflowTag[], zone: WorkflowTagZone): string[] =>
  tags.filter(tag => tag.show.includes(zone)).map(tag => tag.name);
const habitsShape = {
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
  /** 工作流标签词汇表 (标签管理): user-managed tags; name doubles as the display text, `show` picks the zones. */
  workflowTags: z.array(workflowTagSchema).max(16).default([
    { name: "搁置", show: ["sheet", "header", "menu"] }, { name: "阻塞", show: ["sheet", "menu"] }, { name: "保留", show: [] },
  ]),
  /** 首页组件 (client/home-widgets 注册表): the ids the home detail panel shows, registry order; ids the current
   * build does not know are skipped, so an older client renders the subset it has. */
  homeWidgets: z.array(z.string().min(1).max(64)).max(32).default(["stats.hero", "tokens.live"]),
  /** 看板顶部标签 (client/hero-chips 注册表): the chips row under 使用概览 shows these ids, registry order; ids the
   * current build does not know are skipped, so an older client renders the subset it has. */
  heroChips: z.array(z.string().min(1).max(64)).max(32).default(["live.running", "live.approvals", "live.unread", "live.idle", "tokens.today", "quota"]),
};
/**
 * 旧版标签 {name, pinned} 在读取期换成 {name, show}：常驻 = [sheet, menu]，旧 workflowDefaultTag 那个标签额外进
 * header（热区按钮原来只给默认标签）。新版落盘只写 show，workflowDefaultTag 字段退役。
 */
export const habitsSettingsSchema = z.preprocess((raw) => {
  const data = raw as { workflowTags?: unknown; workflowDefaultTag?: unknown };
  if (!data || typeof data !== "object" || !Array.isArray(data.workflowTags)) return raw;
  const migrated = (data.workflowTags as Array<Record<string, unknown>>).map(tag =>
    tag && typeof tag === "object" && !("show" in tag)
      ? { name: tag.name, show: tag.pinned ? (tag.name === data.workflowDefaultTag ? ["sheet", "header", "menu"] : ["sheet", "menu"]) : [] }
      : tag);
  return { ...data, workflowTags: migrated };
}, z.object(habitsShape));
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

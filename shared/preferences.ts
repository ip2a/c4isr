import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { AGENT_STATUSES, knownCompletionAt, stopUnseen, timestamp, type AgentRecord } from "./model";

const iso = z.iso.datetime({ offset: true });
const viewKey = z.string().min(1).max(256);
export const viewPreferencesSchema = z.object({
  query: z.string().max(1000), status: z.enum(["all", ...AGENT_STATUSES]),
  readFilter: z.enum(["all", "unread", "read"]),
  workspace: z.string().max(512), project: z.string().max(1024), checkout: z.string().max(2048), provider: z.string().max(128),
  range: z.enum(["24h", "7d", "30d", "90d", "all"]), sessionScope: z.enum(["all", "current", "history"]),
  view: z.enum(["tree", "list"]), sort: z.enum(["attention", "recent"]),
  expanded: z.array(z.string().min(1).max(256)).max(2000), scrollOffset: z.number().finite().min(0).max(100_000_000),
  // 2.2 quick scope「需要处理」. Optional so views stored by older versions still parse; older servers strip it.
  focus: z.enum(["all", "attention"]).optional(),
});
export const savedViewSchema = z.object({
  id: z.string().min(1).max(128), name: z.string().trim().min(1).max(80), createdAt: iso, updatedAt: iso, view: viewPreferencesSchema,
});
export const completionSnoozeSchema = z.object({
  // The token this snooze holds (a completion ISO stamp, or an opaque `perm:`/`issue:` key — string-compared, not parsed).
  agentId: z.string().min(1).max(256), completionAt: z.string().min(1).max(300), until: iso,
});
/** Host-wide settings, shared by every page and the sidebar badge. */
export const observatorySettingsSchema = z.object({
  /** 「子 Agent 完成计入需要处理」: off by default, the parent has the result already. */
  childCompletions: z.boolean(),
  /**
   * 「显示后台工作区里的 Agent」: Agents in background workspaces (Paseo 0.12+; Paseo Bots keeps its chats there) are listed and counted too.
   * Off by default, as in Paseo's own lists. Optional so a reply from an older server still parses.
   */
  backgroundWorkspaces: z.boolean().optional(),
});
export const defaultObservatorySettings: ObservatorySettings = { childCompletions: false, backgroundWorkspaces: false };
export const preferencesSnapshotSchema = z.object({
  revision: z.number().int().nonnegative(), view: viewPreferencesSchema,
  savedViews: z.array(savedViewSchema).max(12), snoozes: z.array(completionSnoozeSchema).max(2000), error: z.string().nullable(),
  // Optional so a reply from an older server still parses.
  settings: observatorySettingsSchema.optional(),
});
export const getPreferences = defineRpc({
  name: "observatory.preferences.get", input: z.object({ viewKey }), output: preferencesSnapshotSchema,
});
export const updatePreferences = defineRpc({
  name: "observatory.preferences.update",
  input: z.object({
    viewKey, expectedRevision: z.number().int().nonnegative(), view: viewPreferencesSchema.partial().optional(),
    saveView: z.object({ id: z.string().min(1).max(128).optional(), name: z.string().trim().min(1).max(80), view: viewPreferencesSchema }).optional(),
    deleteSavedViewId: z.string().min(1).max(128).optional(),
    snooze: completionSnoozeSchema.optional(),
    // completionAt is the opaque snooze token (completion stamp, `perm:`/`issue:` key or the 泳道 fallback anchor) — string-compared, never parsed.
    unsnooze: z.object({ agentId: z.string().min(1).max(256), completionAt: z.string().min(1).max(300) }).optional(),
    settings: observatorySettingsSchema.partial().optional(),
  }),
  output: preferencesSnapshotSchema.extend({ status: z.enum(["updated", "conflict"]) }),
});

export type ViewPreferences = z.infer<typeof viewPreferencesSchema>;
export type ObservatorySettings = z.infer<typeof observatorySettingsSchema>;
export type SavedView = z.infer<typeof savedViewSchema>;
export type CompletionSnooze = z.infer<typeof completionSnoozeSchema>;
export type PreferencesSnapshot = z.infer<typeof preferencesSnapshotSchema>;
export type PreferencesUpdate = z.infer<typeof updatePreferences.input>;
export type PreferencesUpdateResult = z.infer<typeof updatePreferences.output>;

export function defaultViewPreferences(key = "overview", habits?: { defaultRange?: ViewPreferences["range"]; defaultSort?: ViewPreferences["sort"]; defaultViewMode?: ViewPreferences["view"] }): ViewPreferences {
  const archived = key === "archives" || key.endsWith(":archives");
  return { query: "", status: "all", readFilter: "all", workspace: "all", project: "all", checkout: "all", provider: "all",
    range: archived ? "7d" : habits?.defaultRange ?? "7d", sessionScope: "all", view: archived ? "list" : habits?.defaultViewMode ?? "tree",
    sort: archived ? "recent" : habits?.defaultSort ?? "attention", expanded: [], scrollOffset: 0 };
}

/**
 * What a snooze is tied to (the 「稍后处理」 token). Every 待我处理 kind has one: the completion or the host's attention
 * stamp of the reply that asks you (opus-F1); the current permission set for 待审批/计划/提问; the live issue's key for
 * 打转/卡住. A newer result, request or issue has a newer token and is shown again.
 * 泳道规则（2026-12）：稍后处理是「延时回到待我处理」的简单决定，不挑二级状态——兜底锚点用最近活动时间，
 * 任何待我处理会话（甚至执行中打转前的普通运行轮）都有 token 可延。
 */
export function snoozeToken(agent: AgentRecord): string | null {
  if (agent.archivedAt) return null;
  // 待审批/计划/提问: anchor on the current request set (count + per-request ids/titles) — stable while the same
  // request waits, different the moment the host adds a different one.
  if (agent.pendingPermissionCount > 0 || agent.status === "waiting") {
    const ids = (agent.pending ?? []).map(request => request.requestId ?? request.title ?? "").join("|");
    return `perm:${agent.pendingPermissionCount}:${ids}`;
  }
  // 运行中打转/卡住: LiveIssue.key is per-occurrence by contract (a new pattern or a later turn is a new key).
  if (agent.status === "running" && agent.issue && !agent.issue.seen) return `issue:${agent.issue.kind}:${agent.issue.key}`;
  if (agent.status === "idle" && !agent.archivedAt && agent.requiresAttention === true && agent.attentionReason === "finished") {
    // The host's stamp stays at the first reply nobody read (edge-triggered): after a newer prompt, that prompt names the turn.
    // A heartbeat (any system notification) moves neither, so a turn this plugin saw start after both is named by that start:
    // known while the turn ran, the same on the page and for the badge, and new each round (codex-obs-attn-F1).
    const stamp = timestamp(agent.attentionTimestamp), prompt = timestamp(agent.lastUserMessageAt), started = timestamp(agent.observedTurnStartedAt);
    if (stamp !== null && started !== null && started > stamp && (prompt === null || started > prompt)) return agent.observedTurnStartedAt ?? null;
    return prompt !== null && (stamp === null || prompt > stamp) ? agent.lastUserMessageAt : agent.attentionTimestamp ?? null;
  }
  // 兜底：完成时间、注意力戳都算不出（运行中的普通轮、刚创建、已读静置…）——用最近活动时刻锚这个状态。
  // 一轮结束/新消息会换 token，旧的延后自然失效，会话重新回到待我处理。
  const anchor = agent.lastUserMessageAt ?? agent.attentionTimestamp ?? agent.activeTurnStartedAt ?? agent.createdAt;
  return anchor ?? `lane:${agent.status}`;
}
/** Whether the row offers 稍后处理: 泳道规则后 token 永远兜底得出，唯一硬边界是未确认的停止——知道了是那条路的出口，延后搁不下一个限额/停止 (P3-1)。归档没有待我处理态。 */
export function snoozeAvailable(agent: AgentRecord): boolean {
  if (agent.archivedAt || stopUnseen(agent)) return false;
  return snoozeToken(agent) !== null;
}
/** Snoozing affects only one completion token; it never changes native read state. */
export function isCompletionSnoozed(agent: AgentRecord, snoozes: readonly CompletionSnooze[], now = Date.now()): boolean {
  return activeSnoozeUntil(agent, snoozes, now) !== null;
}
/** The `until` of the snooze holding this token now, or null: the row's countdown runs to it. Tokens are opaque strings (completion stamps and `perm:`/`issue:` keys), compared as strings. */
export function activeSnoozeUntil(agent: AgentRecord, snoozes: readonly CompletionSnooze[], now = Date.now()): string | null {
  const token = snoozeToken(agent);
  if (!token) return null;
  return snoozes.find(snooze => snooze.agentId === agent.id && snooze.completionAt === token && Date.parse(snooze.until) > now)?.until ?? null;
}
/** The earliest instant after `now` at which one snooze stops applying; Infinity if none. */
export function nextSnoozeExpiry(snoozes: readonly CompletionSnooze[], now: number): number {
  let next = Infinity;
  for (const snooze of snoozes) { const until = Date.parse(snooze.until); if (until > now) next = Math.min(next, until); }
  return next;
}

import { onTextChange } from "./i18n";
import { t } from "./text";
import type { AgentRecord } from "./model";
import { workflowLane } from "./workflow";
import { timestamp } from "./model";
export type TimeRange = "24h" | "7d" | "30d" | "90d" | "all";
export const DEFAULT_TIME_RANGE: TimeRange = "7d";
export let rangeLabels: Record<TimeRange, string> = { "24h": t("sharedTimeRange.m001"), "7d": t("sharedTimeRange.m002"), "30d": t("sharedTimeRange.m003"), "90d": t("sharedTimeRange.m005"), all: t("sharedTimeRange.m004") };
/** Rolling window length in days; a relative window that includes its start and the present moment. */
export const rangeSpanDays = (range: TimeRange): number => range === "all" ? Number.POSITIVE_INFINITY : range === "24h" ? 1 : range === "7d" ? 7 : range === "30d" ? 30 : 90;
/** Best known execution timestamp; archival metadata alone is never execution. */
export function historyActivityTimestamp(agent: AgentRecord): number | null {
  if (!agent.archivedAt) return timestamp(agent.lastActivityAt) ?? timestamp(agent.updatedAt) ?? timestamp(agent.createdAt);
  const markers = [agent.lastExecutionAt, agent.lastUserMessageAt, agent.activeTurnStartedAt, agent.attentionTimestamp]
    .map(timestamp).filter((value): value is number => value !== null);
  if (markers.length) return Math.max(...markers);
  const archiveTime = timestamp(agent.archivedAt);
  const retained = [agent.lastActivityAt, agent.updatedAt].map(timestamp)
    .filter((value): value is number => value !== null && archiveTime !== null && value < archiveTime);
  return retained.length ? Math.max(...retained) : timestamp(agent.createdAt);
}
/** Time scopes apply to filed history, never to pending or live work. */
function pinned(agent: AgentRecord): boolean {
  const lane = workflowLane(agent);
  return lane === "needsMe" || lane === "running";
}
export function withinRange(agent: AgentRecord, range: TimeRange = DEFAULT_TIME_RANGE, now = Date.now()): boolean {
  if (range === "all") return true;
  if (pinned(agent)) return true;
  if (!Number.isFinite(now)) return false;
  const time = historyActivityTimestamp(agent);
  // `now` is the dashboard's 30 s snapshot clock, not real time: activity newer than it is the round that just finished.
  // Excluding it would blink a just-filed read session off the board until the next tick, so the window is lower-bounded only.
  return time !== null && time >= now - rangeSpanDays(range) * 86400_000;
}
/** The earliest instant after `now` at which `withinRange` can change for one of these agents; Infinity if none. */
export function nextRangeChange(agents: readonly AgentRecord[], range: TimeRange, now: number): number {
  if (range === "all" || !Number.isFinite(now)) return Infinity;
  const span = rangeSpanDays(range) * 86400_000;
  let next = Infinity;
  for (const agent of agents) {
    if (pinned(agent)) continue;
    const time = historyActivityTimestamp(agent);
    if (time === null) continue;
    if (time > now) next = Math.min(next, time);
    if (time + span + 1 > now) next = Math.min(next, time + span + 1);
  }
  return next;
}
/** The earliest instant after `now` at which one of these timestamps leaves the range window; Infinity if none. */
export function nextWindowExit(times: readonly number[], range: TimeRange, now: number): number {
  if (range === "all" || !Number.isFinite(now)) return Infinity;
  const span = rangeSpanDays(range) * 86400_000;
  let next = Infinity;
  for (const time of times) if (Number.isFinite(time) && time + span + 1 > now) next = Math.min(next, time + span + 1);
  return next;
}

// Refresh module-level display text when the selected language changes.
onTextChange(() => {
  rangeLabels = { "24h": t("sharedTimeRange.m001"), "7d": t("sharedTimeRange.m002"), "30d": t("sharedTimeRange.m003"), "90d": t("sharedTimeRange.m005"), all: t("sharedTimeRange.m004") };
});

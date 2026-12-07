import { currentLanguage } from "../shared/i18n";
import { t } from "../shared/text";
import type { ReactNode } from "react";
import { useState } from "react";
import { Text, View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/react-native";
import { STATS_RANGES, vendorNames, type StatsBreakdownRow, type StatsRange, type StatsSnapshot } from "../shared/stats";
import { rangeLabels } from "../shared/time-range";
import { Banner, EmptyState, Segmented, Skeleton, Spacer, fontSize, hue, hueFor, isDarkTheme, relativeTime, space, withAlpha, type Hue } from "./kit";
import { InfoButton } from "./ui";
import { ProjectSheet, ScopeChip } from "./filters";

export interface ProjectOption { id: string; name: string; count: number }
export const rangeOptions = STATS_RANGES.map(value => ({ value, get label() { return rangeLabels[value]; } }));
export interface StatsViewProps {
  theme: PluginTheme; compact: boolean; stats?: StatsSnapshot; loading: boolean; error?: string;
  range: StatsRange; onRange: (range: StatsRange) => void; onRefresh: () => void;
  /** The one global scope, shared with the session list's project filter: "all" (or absent) = no project filter. */
  project?: string; projects?: readonly ProjectOption[]; onProject?: (id: string) => void;
}

/** Vendor brand-ish colours; a vendor's second and third models take neighbouring hues. */
const vendorHues: Record<string, readonly Hue[]> = {
  anthropic: ["orange", "amber", "red"], openai: ["green", "teal", "lime"], google: ["blue", "sky", "cyan"], xai: ["violet", "fuchsia", "indigo"],
  moonshot: ["indigo", "violet", "blue"], deepseek: ["sky", "blue", "cyan"], bytedance: ["cyan", "teal", "sky"], alibaba: ["amber", "orange", "lime"],
  zhipu: ["teal", "green", "cyan"], other: ["pink", "fuchsia", "gray"],
};
export const vendorHue = (vendor: string | null | undefined): Hue => (vendorHues[vendor ?? "other"] ?? vendorHues.other!)[0]!;
/** Colour per breakdown row: vendor families for models / harnesses / vendors, the shared project hue for projects. */
export function rowHues(rows: readonly StatsBreakdownRow[], kind: "model" | "provider" | "vendor" | "project"): Map<string, Hue> {
  const used = new Map<string, number>(), result = new Map<string, Hue>();
  for (const row of rows) {
    if (row.key === "__other__" || row.key === "unknown") { result.set(row.key, "gray"); continue; }
    if (kind === "project") { result.set(row.key, hueFor(row.label)); continue; }
    const family = vendorHues[row.vendor ?? "other"] ?? vendorHues.other!, index = used.get(row.vendor ?? "other") ?? 0;
    used.set(row.vendor ?? "other", index + 1);
    result.set(row.key, family[index % family.length]!);
  }
  return result;
}
export const vendorLabel = (vendor: string | null | undefined) => vendorNames[vendor ?? "other"] ?? vendor ?? t("secondaryStatsCommon.other");

/** Icon in the metric's hue — no filled disk behind it. */
export function IconDisk({ theme, icon, colors, size = 28 }: { theme: PluginTheme; icon: string; colors: readonly [Hue, Hue] | readonly [Hue]; size?: number }) {
  return <Icon name={icon} size={Math.round(size * 0.72)} color={hue(theme, colors[0])} />;
}

/** Range picker + project scope + freshness line + ⓘ, shared by 看板 / 明细 / 横评 / Token. Both filters are the
 * global scope (the toolbar's own); a page never keeps its own copy. */
export function StatsHeader({ theme, compact, stats, range, onRange, project, projects, onProject, extra, generatedAt, info, infoTitle = t("secondaryStatsCommon.aboutStatistics") }: {
  theme: PluginTheme; compact: boolean; stats?: StatsSnapshot; range: StatsRange; onRange: (range: StatsRange) => void;
  project?: string; projects?: readonly ProjectOption[]; onProject?: (id: string) => void;
  extra?: ReactNode; generatedAt?: string; info?: readonly string[]; infoTitle?: string;
}) {
  const [projectOpen, setProjectOpen] = useState(false);
  const updated = generatedAt ?? stats?.generatedAt;
  const scoped = !!project && project !== "all" && !!onProject;
  const projectLabel = scoped ? projects?.find(item => item.id === project)?.name ?? t("coreDashboard.project") : t("coreFilters.allProjects");
  const projectTotal = projects?.reduce((sum, item) => sum + item.count, 0) ?? 0;
  return <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm, flexWrap: "wrap" }}>
    <Segmented theme={theme} size="sm" value={range} onChange={onRange} accessibilityLabel={t("secondaryStatsCommon.statisticsRange")} options={rangeOptions} />
    {onProject ? <>
      <ScopeChip theme={theme} icon="Layers" label={projectLabel} speak={t("coreFilters.projects")} selected={scoped} shrink onPress={() => setProjectOpen(true)} />
      <ProjectSheet theme={theme} open={projectOpen} onClose={() => setProjectOpen(false)} projects={projects ?? []} value={project ?? "all"} total={projectTotal}
        onChange={id => { onProject(id); setProjectOpen(false); }} />
    </> : null}
    {extra}
    <Spacer />
    {updated && !compact ? <Text style={{ color: theme.colors.foregroundMuted, fontSize: fontSize.meta }}>{t("secondaryStatsCommon.updated", { value1: relativeTime(updated) })}</Text> : null}
    <InfoButton theme={theme} title={infoTitle} lines={info ?? [
      t("secondaryStatsCommon.sessionCountsIncludeAllPaseoSessions"),
      stats?.project ? t("secondaryStatsCommon.projectScopeCoversThisProjectsSessions") : null,
      stats?.observedSince ? t("secondaryStatsCommon.thePluginHasTrackedTurnsDuration", { value1: new Date(stats.observedSince).toLocaleDateString(currentLanguage()) }) : t("secondaryStatsCommon.turnsDurationAndConcurrencyAccumulateFrom"),
      stats?.contentSince ? t("secondaryStatsCommon.messagesToolCallsAndLinesOf", { value1: new Date(stats.contentSince).toLocaleDateString(currentLanguage()) }) : t("secondaryStatsCommon.messageToolCallAndCodeLine"),
      t("secondaryStatsCommon.codeLineCountsAreEstimatedFrom"),
      t("secondaryStatsCommon.successRateCompletedCompletedFailedTurns"),
      t("secondaryStatsCommon.periodComparisonsUseTheImmediatelyPreceding"),
    ].filter((line): line is string => line !== null)} />
  </View>;
}

/** Loading / error / empty wrapper for statistics pages. */
export function StatsGate({ theme, stats, loading, error, onRefresh, children }: { theme: PluginTheme; stats?: StatsSnapshot; loading: boolean; error?: string; onRefresh: () => void; children: (stats: StatsSnapshot) => ReactNode }) {
  if (!stats) return loading ? <Skeleton theme={theme} rows={6} />
    : <EmptyState theme={theme} icon={error ? "WifiOff" : "ChartNoAxesCombined"} tone={error ? "danger" : "violet"} title={error ? t("secondaryStatsCommon.statisticsAreTemporarilyUnavailable") : t("secondaryStatsCommon.noStatisticsYet")} message={error ?? t("secondaryStatsCommon.sendOutAnAgentToStart")} action={{ label: t("secondaryStatsCommon.retry"), onPress: onRefresh, icon: "RefreshCw" }} />;
  return <>{error ? <Banner theme={theme} tone="warning" message={t("secondaryStatsCommon.statisticsSyncFailedShowingThePrevious", { value1: error })} action={{ label: t("secondaryStatsCommon.retry"), onPress: onRefresh }} /> : null}{children(stats)}</>;
}

export const surfaceFor = (theme: PluginTheme) => isDarkTheme(theme) ? theme.colors.surface1 : theme.colors.surface0;
export const trackFor = (theme: PluginTheme) => isDarkTheme(theme) ? withAlpha("#ffffff", 0.08) : withAlpha("#000000", 0.06);
export const hueText = (theme: PluginTheme, name: Hue) => hue(theme, name, "text");

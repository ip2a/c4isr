import { t } from "../shared/text";
import type { ReactNode } from "react";
import { ScrollView, View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { useSettings } from "@getpaseo/plugin/client";
import { SettingsCard, SettingsSection, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import { HABITS_DEFAULTS, habitsSettings, type HabitsSettings } from "../shared/habits";
import { achievements } from "../shared/stats-view";
import { tokenTotal, type TokenLive, type TokenSnapshot } from "../shared/tokens";
import type { StatsSnapshot } from "../shared/stats";
import { KpiTile, ModelMixCard, StatsHero, CalendarCard, GrowthCard, HighlightsCard, RhythmCard, TrendCard, tiles, type LiveCounts, type SessionScopeTarget, type TokenShortcut } from "./stats-board";
import { CompositionCard, ProviderCard, RhythmCard as TokenRhythmCard, SessionsCard, TrendCard as TokenTrendCard } from "./token-board";
import { LiveRateCard } from "./live-rate";
import { space } from "./kit";

/**
 * 组件注册表 (看板/Token 第一票): every board card is a widget with a stable id, a title and declared data needs, so
 * the same component renders the page and any composed surface (today: the home detail panel; later: a gallery page,
 * per-widget embedding). The home layout is the host-level `habits.homeWidgets` id list — settings reset covers it.
 */
export interface HomeWidgetContext {
  theme: PluginTheme;
  stats?: StatsSnapshot; tokens?: TokenSnapshot;
  tokenLive?: TokenLive; tokenLiveError?: string; liveWindow: 30 | 60; onLiveWindow: (minutes: 30 | 60) => void;
  /** Live counts from the session list's directory, and the Token hero shortcut + quota chip from the board. */
  liveCounts?: LiveCounts; tokensShortcut?: TokenShortcut; quotaChip?: ReactNode;
  onOpenScope?: (scope: SessionScopeTarget) => void; onOpenAgent?: (agentId: string) => void; onOpenBreakdown?: () => void;
  /** The one flexible widget on a short list stretches (the old 首页 look); a long list scrolls instead. */
  fill?: boolean;
}
export interface HomeWidget { id: string; title: () => string; needs: { stats?: boolean; tokens?: boolean; live?: boolean }; render: (ctx: HomeWidgetContext) => ReactNode }

const kpiGrid = (ctx: HomeWidgetContext) => {
  const { theme, stats } = ctx;
  if (!stats) return null;
  return <View key="kpis" style={{ flexDirection: "row", flexWrap: "wrap", margin: -4 }}>{tiles(stats).map(tile => <KpiTile key={tile.key} theme={theme} tile={tile} width="50%" />)}</View>;
};

export const HOME_WIDGETS: readonly HomeWidget[] = [
  { id: "stats.hero", title: () => t("homeWidgets.statsHero"), needs: { stats: true }, render: ctx => ctx.stats ? <StatsHero key="hero" theme={ctx.theme} stats={ctx.stats} onOpenScope={ctx.onOpenScope} tokens={ctx.tokensShortcut} live={ctx.liveCounts} quota={ctx.quotaChip} /> : null },
  { id: "stats.kpis", title: () => t("homeWidgets.statsKpis"), needs: { stats: true }, render: kpiGrid },
  { id: "stats.trend", title: () => t("secondaryStatsBoard.trend"), needs: { stats: true }, render: ctx => ctx.stats ? <TrendCard key="trend" theme={ctx.theme} stats={ctx.stats} /> : null },
  { id: "stats.calendar", title: () => t("secondaryStatsBoard.yearlyActivity"), needs: { stats: true }, render: ctx => ctx.stats ? <CalendarCard key="calendar" theme={ctx.theme} stats={ctx.stats} /> : null },
  { id: "stats.growth", title: () => t("secondaryStatsBoard.growthProfile"), needs: { stats: true }, render: ctx => ctx.stats ? <GrowthCard key="growth" theme={ctx.theme} badges={achievements(ctx.stats)} /> : null },
  { id: "stats.highlights", title: () => t("secondaryStatsBoard.highlights"), needs: { stats: true }, render: ctx => ctx.stats ? <HighlightsCard key="highlights" theme={ctx.theme} stats={ctx.stats} onOpenAgent={ctx.onOpenAgent} /> : null },
  { id: "stats.rhythm", title: () => t("secondaryStatsBoard.activeHours"), needs: { stats: true }, render: ctx => ctx.stats ? <RhythmCard key="rhythm" theme={ctx.theme} stats={ctx.stats} /> : null },
  { id: "stats.modelMix", title: () => t("secondaryStatsBoard.modelLineup"), needs: { stats: true }, render: ctx => ctx.stats ? <ModelMixCard key="mix" theme={ctx.theme} stats={ctx.stats} onOpenBreakdown={ctx.onOpenBreakdown} /> : null },
  { id: "tokens.live", title: () => t("homeWidgets.liveRate"), needs: { live: true }, render: ctx => <LiveRateCard key="live" theme={ctx.theme} live={ctx.tokenLive} error={ctx.tokenLiveError} windowMinutes={ctx.liveWindow} onWindow={ctx.onLiveWindow} onOpenAgent={ctx.onOpenAgent} fill={ctx.fill} /> },
  { id: "tokens.trend", title: () => t("secondaryTokenBoard.tokenTrend"), needs: { tokens: true }, render: ctx => ctx.tokens ? <TokenTrendCard key="ttrend" theme={ctx.theme} snapshot={ctx.tokens} /> : null },
  { id: "tokens.composition", title: () => t("secondaryTokenBoard.tokenComposition"), needs: { tokens: true }, render: ctx => ctx.tokens ? <CompositionCard key="comp" theme={ctx.theme} counts={ctx.tokens.totals} /> : null },
  { id: "tokens.providers", title: () => t("secondaryTokenBoard.providerUsage"), needs: { tokens: true }, render: ctx => ctx.tokens ? <ProviderCard key="prov" theme={ctx.theme} snapshot={ctx.tokens} total={tokenTotal(ctx.tokens.totals)} /> : null },
  { id: "tokens.sessions", title: () => t("secondaryTokenBoard.sessionsUsingTheMostTokens"), needs: { tokens: true }, render: ctx => ctx.tokens ? <SessionsCard key="sessions" theme={ctx.theme} snapshot={ctx.tokens} onOpenAgent={ctx.onOpenAgent} /> : null },
  { id: "tokens.rhythm", title: () => t("secondaryTokenBoard.hoursAndRecords"), needs: { tokens: true }, render: ctx => ctx.tokens ? <TokenRhythmCard key="trhythm" theme={ctx.theme} snapshot={ctx.tokens} /> : null },
];

const HOME_WIDGET_MAP = new Map(HOME_WIDGETS.map(widget => [widget.id, widget]));
export const homeWidget = (id: string): HomeWidget | undefined => HOME_WIDGET_MAP.get(id);
/** Drop unknown/stale ids, keep registry order — a layout saved before an id was renamed still renders. */
export function normalizeHomeWidgets(value: readonly string[]): string[] {
  const seen = new Set<string>();
  for (const id of value) if (HOME_WIDGET_MAP.has(id) && !seen.has(id)) seen.add(id);
  return [...seen];
}

export function renderHomeWidgets(ids: readonly string[], ctx: HomeWidgetContext): ReactNode {
  return ids.map(id => HOME_WIDGET_MAP.get(id)?.render(ctx)).filter((node): node is ReactNode => node !== null);
}

/** 设置页 section: pick which registered widgets the home detail panel shows (host-level, all devices share). */
export function HomeWidgetsSection({ theme }: { theme: PluginTheme }) {
  const store = useSettings(habitsSettings);
  const values: HabitsSettings = store.status === "ready" ? store.values : HABITS_DEFAULTS;
  const ready = store.status === "ready" && !store.saving;
  const enabled = new Set(normalizeHomeWidgets(values.homeWidgets));
  const save = (ids: Iterable<string>) => { if (store.status === "ready") void store.save({ ...store.values, homeWidgets: [...ids] }, store.revision); };
  const toggle = (id: string, on: boolean) => {
    const next = on ? [...normalizeHomeWidgets(values.homeWidgets), id] : normalizeHomeWidgets(values.homeWidgets).filter(item => item !== id);
    // 至少留一个组件，空首页没有意义。
    if (next.length) save(next);
  };
  return <SettingsSection title={t("homeWidgets.title")} info={t("homeWidgets.hint")}>
    <SettingsCard>
      {HOME_WIDGETS.map(widget => <SettingsSwitch key={widget.id} label={widget.title()} disabled={!ready}
        value={enabled.has(widget.id)} onValueChange={value => toggle(widget.id, value)} />)}
    </SettingsCard>
  </SettingsSection>;
}

/** The home detail panel over the enabled ids: short list keeps the old flex column (流速 fills the rest), long list scrolls. */
export function HomeWidgetPanel({ ids, ctx }: { ids: readonly string[]; ctx: HomeWidgetContext }) {
  const nodes = renderHomeWidgets(ids, { ...ctx, fill: !!ctx.fill && ids.length <= 2 });
  if (ids.length > 2) return <ScrollView style={{ flex: 1, minHeight: 0 }} contentContainerStyle={{ gap: space.md, paddingBottom: space.lg }}>{nodes}</ScrollView>;
  return <View style={{ flex: 1, minHeight: 0, gap: space.md }}>{nodes}</View>;
}

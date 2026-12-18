import { t } from "../shared/text";
import type { ReactNode } from "react";
import { View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { useSettings } from "@getpaseo/plugin/client";
import { SettingsCard, SettingsSection, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import type { TokenShortcut } from "./stats-board";
import { HABITS_DEFAULTS, habitsSettings, type HabitsSettings } from "../shared/habits";
import { bigNumber } from "../shared/stats-view";
import { Chip, space } from "./kit";

/**
 * 看板顶部标签组件注册表 (照着 client/home-widgets 的壳): 使用概览下方那排 chips 里的每一个都是一条注册项——
 * 稳定 id、设置项标题、数据需求。要加新 chip 只加一条 `{ id, title, render }`：设置开关、持久化、未知 id 跳过、
 * 恢复默认全部自动生效。布局存在 host 设置 `habits.heroChips` 里，所有设备一致。
 */
/** What a tapped pill filters the board to (client/stats-board re-exports for its callers). */
export type SessionScopeTarget = "running" | "approval" | "unread" | "idle";
/** The page's own live counts (its directory, the list's rules, 稍后处理 excluded): what a tapped pill then shows. */
export interface LiveCounts { running: number; approvals: number; unread: number; idle: number }
export interface HeroChipContext {
  theme: PluginTheme;
  live?: LiveCounts;
  /** Today's token total shortcut (Token → 今日 Token). */
  tokens?: TokenShortcut;
  /** The tightest usage window node (Token → 额度), rendered verbatim so the caller keeps owning QuotaChip. */
  quota?: ReactNode;
  /** A tapped count pill asks the board to show exactly those sessions. */
  onOpenScope?: (scope: SessionScopeTarget) => void;
}
export interface HeroChip { id: string; title: () => string; render: (ctx: HeroChipContext) => ReactNode }

export const HERO_CHIPS: readonly HeroChip[] = [
  { id: "live.running", title: () => t("secondaryStatsBoard.running"), render: ctx => <Chip theme={ctx.theme} label={t("secondaryStatsBoard.running")} count={ctx.live?.running} icon="LoaderCircle" onPress={ctx.onOpenScope ? () => ctx.onOpenScope!("running") : undefined} /> },
  { id: "live.approvals", title: () => t("secondaryStatsBoard.waitingForApproval"), render: ctx => <Chip theme={ctx.theme} label={t("secondaryStatsBoard.waitingForApproval")} count={ctx.live?.approvals} icon="Hand" onPress={ctx.onOpenScope ? () => ctx.onOpenScope!("approval") : undefined} /> },
  { id: "live.unread", title: () => t("secondaryStatsBoard.unread"), render: ctx => <Chip theme={ctx.theme} label={t("secondaryStatsBoard.unread")} count={ctx.live?.unread} icon="Mail" onPress={ctx.onOpenScope ? () => ctx.onOpenScope!("unread") : undefined} /> },
  { id: "live.idle", title: () => t("secondaryStatsBoard.waitingForReply"), render: ctx => <Chip theme={ctx.theme} label={t("secondaryStatsBoard.waitingForReply")} count={ctx.live?.idle} icon="MessageCircleMore" onPress={ctx.onOpenScope ? () => ctx.onOpenScope!("idle") : undefined} /> },
  { id: "tokens.today", title: () => t("secondaryStatsBoard.todaySTokens"), render: ctx => ctx.tokens ? <Chip theme={ctx.theme} label={`${t("secondaryStatsBoard.todaySTokens")} ${bigNumber(ctx.tokens.today)}`} icon="Coins" onPress={ctx.tokens.onOpen} /> : null },
  { id: "quota", title: () => t("heroChips.quota"), render: ctx => ctx.quota ?? null },
];

const HERO_CHIP_MAP = new Map(HERO_CHIPS.map(chip => [chip.id, chip]));
/** Drop unknown/stale ids, keep registry order — a layout saved before an id was renamed still renders. */
export function normalizeHeroChips(value: readonly string[]): string[] {
  const seen = new Set<string>();
  for (const id of value) if (HERO_CHIP_MAP.has(id) && !seen.has(id)) seen.add(id);
  return [...seen];
}

/** The chips row over the enabled ids, registry order; chips whose data is absent render nothing. */
export function HeroChipRow({ ids, ctx }: { ids: readonly string[]; ctx: HeroChipContext }) {
  return <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm, alignItems: "center" }}>
    {ids.map(id => { const node = HERO_CHIP_MAP.get(id)?.render(ctx); return node ? <View key={id}>{node}</View> : null; })}
  </View>;
}

/** The row wired to the host `habits.heroChips` layout: reads the saved ids and renders the registered chips. */
export function HeroChips({ ctx }: { ctx: HeroChipContext }) {
  const store = useSettings(habitsSettings);
  const ids = normalizeHeroChips((store.status === "ready" ? store.values : HABITS_DEFAULTS).heroChips);
  return <HeroChipRow ids={ids} ctx={ctx} />;
}

/** 设置页 section: pick which registered chips the 使用概览 row shows (host-level, all devices share). */
export function HeroChipsSection({ theme: _theme }: { theme: PluginTheme }) {
  const store = useSettings(habitsSettings);
  const values: HabitsSettings = store.status === "ready" ? store.values : HABITS_DEFAULTS;
  const ready = store.status === "ready" && !store.saving;
  const enabled = new Set(normalizeHeroChips(values.heroChips));
  const save = (ids: Iterable<string>) => { if (store.status === "ready") void store.save({ ...store.values, heroChips: [...ids] }, store.revision); };
  const toggle = (id: string, on: boolean) => {
    const next = on ? [...normalizeHeroChips(values.heroChips), id] : normalizeHeroChips(values.heroChips).filter(item => item !== id);
    save(next);
  };
  return <SettingsSection title={t("heroChips.title")} info={t("heroChips.hint")}>
    <SettingsCard>
      {HERO_CHIPS.map(chip => <SettingsSwitch key={chip.id} label={chip.title()} disabled={!ready}
        value={enabled.has(chip.id)} onValueChange={value => toggle(chip.id, value)} />)}
    </SettingsCard>
  </SettingsSection>;
}

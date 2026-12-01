import { t } from "../shared/text";
import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type ComponentProps, type ComponentRef, type ReactElement, type ReactNode, type Ref } from "react";
import { Animated, Easing, Platform, Pressable, Text, View, type LayoutChangeEvent } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { FlatList, Icon, ScrollView } from "@getpaseo/plugin/client/react-native";
import { columnGeometry, RECENT_THREAD_LIMIT, SESSION_COLUMN } from "../shared/dashboard-model";
import { GroupHeader, SessionRowItem, groupTitles, mixHex, type SessionItem } from "./session-list";
import { aria, fontSize, hairline, isDarkTheme, radius, space, webTransition } from "./kit";
import { Breathe, useReducedMotion } from "./motion";
import { Spinner, hueColor } from "./status";
import { useHostLabels } from "./hosts";
import type { WindowPoint } from "./web";
import type { HeartbeatSummary } from "../shared/schedules";
import type { RecapView } from "../shared/recap";

/** 会话抽屉聚焦回列表行时要用到的 ref。 */
type PressableRef = ComponentRef<typeof Pressable>;
type RowItem = Extract<SessionItem, { kind: "row" }>;
/** `SessionRowItem` 的公共环境（除 `item`/`pressRef`），列、列尾「暂存箱」共用一份。 */
type RowEnv = Omit<ComponentProps<typeof SessionRowItem>, "item" | "pressRef">;

export interface SessionColumnsData {
  attention: RowItem[]; running: RowItem[];
  /** 「暂存箱」折叠段最多展示 `RECENT_THREAD_LIMIT` 个顶层线程；`recentHidden` 是折掉的数量。 */
  recent: RowItem[]; threads: { attention: number; running: number; recent: number }; recentHidden: number;
}
export interface SessionColumnsHandle { /** 抽屉关闭后把焦点还给刚选的卡。 */ focusRow(agentId: string): void }

/** Tracks top-level thread ids and claims the entrance of a single new arrival (单个新线程 160 ms 短入场). */
function useArrivals(resetKey: string, topIds: readonly string[]): (id: string) => boolean {
  const seen = useRef<{ ids: Set<string>; loaded: boolean; reset: string } | null>(null);
  const fresh = useRef(new Set<string>());
  // Reset on filter changes: 筛选出的「新」线程是揭示，不是新消息（审美定稿）。
  if (!seen.current || seen.current.reset !== resetKey) seen.current = { ids: new Set(topIds), loaded: topIds.length > 0, reset: resetKey };
  else {
    const state = seen.current;
    if (!state.loaded) state.loaded = topIds.length > 0; // 首次装载直接就位
    else {
      const added = topIds.filter(id => !state.ids.has(id));
      if (added.length === 1) fresh.current.add(added[0]!); // 批量更新（2 个及以上）不入场
    }
    for (const id of topIds) state.ids.add(id);
  }
  return useCallback((id: string) => { if (!fresh.current.has(id)) return false; fresh.current.delete(id); return true; }, []);
}

/** Fades the new thread's first card in and up 4 px into place, once (160 ms, 审美定值); consumed at mount so scrolling back never replays. */
function Arrive({ claim, children }: { claim: () => boolean; children: ReactNode }) {
  const reduce = useReducedMotion();
  const [animate] = useState(() => claim() && !reduce);
  const value = useRef(new Animated.Value(animate ? 0 : 1)).current;
  useEffect(() => {
    if (!animate) return;
    const animation = Animated.timing(value, { toValue: 1, duration: 160, easing: Easing.out(Easing.quad), useNativeDriver: Platform.OS !== "web" });
    animation.start();
    return () => animation.stop();
  }, [animate, value]);
  if (!animate) return <>{children}</>;
  return <Animated.View style={{ opacity: value, transform: [{ translateY: value.interpolate({ inputRange: [0, 1], outputRange: [4, 0] }) }] }}>{children}</Animated.View>;
}

/** 「暂存箱」折叠段：细分隔线、灰色时钟、标题、展开箭头；默认展开，最多 20 个顶层线程（仍受当前时间窗筛选）。无记录整段隐藏。
 *  v2：还没有人工已读记录的会话也先显示在这里——折叠头下的一行提示提供一次性批量标记（规格 §4.2）。 */
function RecentFold({ theme, threads, rows, hidden, open, onToggle, env, limit, undecided, onMarkUndecided }: {
  theme: PluginTheme; threads: number; rows: RowItem[]; hidden: number; open: boolean; onToggle: () => void; env: RowEnv; limit: number;
  undecided?: number; onMarkUndecided?: () => void;
}) {
  const { colors } = theme;
  return <View>
    <Pressable accessibilityRole="button" accessibilityLabel={t(open ? "secondarySessionColumns.collapseRecent" : "secondarySessionColumns.expandRecent")} accessibilityState={{ expanded: open }} {...aria({ expanded: open })} onPress={onToggle}
      style={{ flexDirection: "row", alignItems: "center", gap: space.xs + 2, minHeight: 32, marginTop: space.sm, paddingHorizontal: space.md, paddingTop: space.sm, borderTopWidth: hairline, borderTopColor: colors.border }}>
      <Icon name="History" size={12} color={colors.foregroundMuted} />
      <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta, fontWeight: "600" }}>{groupTitles.recent}</Text>
      <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta, fontVariant: ["tabular-nums"] }}>{threads}</Text>
      <View style={{ flex: 1 }} />
      <Icon name={open ? "ChevronDown" : "ChevronRight"} size={12} color={colors.foregroundMuted} />
    </Pressable>
    {open ? <>
      {undecided && undecided > 0 && onMarkUndecided ? <UndecidedHint theme={theme} count={undecided} onMark={onMarkUndecided} /> : null}
      {rows.map(item => <SessionRowItem key={item.key} item={item} {...env} />)}
      {hidden > 0 ? <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta, lineHeight: 17, paddingHorizontal: space.md, paddingTop: space.xs }}>
        {t("secondarySessionColumns.recentLimit", { count: limit })}
      </Text> : null}
    </> : null}
  </View>;
}

/** 批量标记提示行：N 个会话还没有已读记录 + 「全部标为已读」。 */
function UndecidedHint({ theme, count, onMark }: { theme: PluginTheme; count: number; onMark: () => void }) {
  const { colors } = theme;
  return <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm, paddingHorizontal: space.md, paddingTop: space.xs }}>
    <Text numberOfLines={1} style={{ flex: 1, color: colors.foregroundMuted, fontSize: fontSize.meta, lineHeight: 17 }}>
      {t("secondarySessionColumns.undecidedHint", { count })}
    </Text>
    <Pressable accessibilityRole="button" accessibilityLabel={t("secondarySessionColumns.markUndecided")} onPress={onMark}
      style={state => ({ minHeight: 24, paddingHorizontal: space.sm - 2, borderRadius: 999, justifyContent: "center", borderWidth: hairline, borderColor: colors.border, backgroundColor: (state as { hovered?: boolean }).hovered ? colors.surface1 : "transparent", ...webTransition })}>
      <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta }}>{t("secondarySessionColumns.markUndecided")}</Text>
    </Pressable>
  </View>;
}

/** 骨架卡第二行宽度轮换（better-paseo SKELETON_WIDTHS）：一样的三张卡，一眼读出「还没好」而不是「空的」。 */
const SKELETON_WIDTHS = ["58%", "72%", "46%"] as const;

/** 首载骨架卡（better-paseo SkeletonCard 移植）：假卡轮廓——图标块、标题条、meta 条、三颗 pill。 */
function SkeletonCard({ theme, index }: { theme: PluginTheme; index: number }) {
  const { colors } = theme;
  const dark = isDarkTheme(theme);
  const surface = dark ? colors.surface2 : colors.surface0;
  const bar = mixHex(surface, colors.foreground, dark ? 0.1 : 0.06);
  const pill = 16;
  return <View style={{ paddingHorizontal: space.md, paddingTop: space.sm, paddingBottom: space.sm + 2, borderWidth: hairline, borderColor: colors.border,
    borderRadius: radius.md, backgroundColor: surface }}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, height: 14 }}>
      <View style={{ width: 14, height: 14, borderRadius: 4, backgroundColor: bar }} />
      <View style={{ width: "48%", height: 8, borderRadius: 2, backgroundColor: bar }} />
    </View>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 5, height: 10 }}>
      <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: bar }} />
      <View style={{ width: SKELETON_WIDTHS[index % SKELETON_WIDTHS.length], height: 10, borderRadius: 2, backgroundColor: bar }} />
    </View>
    <View style={{ flexDirection: "row", gap: 4, marginTop: 10 }}>
      <View style={{ width: "42%", height: pill, borderRadius: pill / 2, backgroundColor: bar }} />
      <View style={{ width: "16%", height: pill, borderRadius: pill / 2, backgroundColor: bar }} />
      <View style={{ width: "12%", height: pill, borderRadius: pill / 2, backgroundColor: bar }} />
    </View>
  </View>;
}

function Column({ group, title, threads, rows, empty, footer, env, claim, extraData, width, flex, ready = true, collapsed = false, onToggleCollapsed }: {
  group: "attention" | "running" | "recent"; title: string; threads: number; rows: RowItem[]; empty: string; footer?: ReactElement | null; env: RowEnv;
  claim: (id: string) => boolean; extraData: string; width?: number; flex?: boolean;
  /** 首轮数据未就绪：画三张呼吸骨架卡，不画「空」文案（空是结论，骨架是进行时）。 */
  ready?: boolean;
  /** 泳道折叠（better-paseo 移植）：true 时整列收成 40px 竖条，点竖条展开。 */
  collapsed?: boolean;
  /** 折叠按钮（列头右侧）与竖条的共同开关。 */
  onToggleCollapsed?: () => void;
}) {
  const { theme } = env;
  const { colors } = theme;
  const dark = isDarkTheme(theme);
  // Linear 泳道面板（better-paseo boardPalette 定值）：亮色取 surface1↔surface2 中点（比 surface1 深半档，
  // 白卡浮得上），暗色 surface1；面板圆角、overflow 裁掉卡片阴影出界。
  const panel = dark ? colors.surface1 : mixHex(colors.surface1, colors.surface2, 0.5);
  const iconColor = group === "recent" ? colors.foregroundMuted : hueColor(theme, group === "attention" ? "warn" : "run");
  const titleColor = group === "recent" ? colors.foregroundMuted : hueColor(theme, group === "attention" ? "warn" : "run", "text");
  if (collapsed) {
    // 折叠竖条（better-paseo LANES.collapsed = 40）：整条是一个可点按钮，hover 只给阴影（卡片同款），按下微热。
    // 不给 flex：Yoga 里 flex-basis 0% 压过 width，竖条会被拉回半幅宽（宿主真机踩过，preview 的 RN-web 恰好反着遮住了）。
    const stripHot = mixHex(panel, colors.foreground, dark ? 0.06 : 0.04);
    return <View style={{ width: 40, minHeight: 0, borderRadius: radius.sm, backgroundColor: panel, overflow: "hidden" }}>
      <Pressable accessibilityRole="button" accessibilityLabel={t("secondarySessionColumns.expandColumn", { value1: title })} onPress={onToggleCollapsed}
        style={state => ({ flex: 1, alignItems: "center", gap: space.sm, paddingTop: space.sm + 4, paddingBottom: space.sm + 4,
          backgroundColor: (state as { pressed?: boolean }).pressed ? stripHot : "transparent",
          boxShadow: (state as { hovered?: boolean }).hovered ? `0px 2px 6px rgba(0, 0, 0, ${dark ? 0.38 : 0.14})` : undefined, ...webTransition })}>
        {group === "running" ? <Spinner size={12} color={iconColor} active={threads > 0} /> : <Icon name={group === "attention" ? "BellRing" : "History"} size={12} color={iconColor} />}
        {/* CJK 列名竖排：宽度收到一个字，自然一字一行（竞品 VerticalLabel 的拉丁旋转用不上）。 */}
        <Text numberOfLines={6} style={{ width: fontSize.meta + 1, fontSize: fontSize.meta, lineHeight: 18, fontWeight: "600", textAlign: "center", color: titleColor }}>{title}</Text>
        {ready ? <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta, fontVariant: ["tabular-nums"] }}>{threads}</Text> : null}
      </Pressable>
    </View>;
  }
  // better-paseo 定值（FlatList）：首屏 8 张、每批补 4 张——一次 mount 二十张不可见卡在切换帧上卡出一个 60 ms 长帧（iPad 实测）。
  return <View style={[{ minHeight: 0, borderRadius: radius.sm, backgroundColor: panel, overflow: "hidden", paddingTop: space.xs, paddingHorizontal: space.xs },
    flex ? { flex: 1 } : { width }]}>
    <View style={{ position: "relative" }}>
      <GroupHeader theme={theme} group={group} title={title} count={threads} />
      <Pressable accessibilityRole="button" accessibilityLabel={t("secondarySessionColumns.collapseColumn", { value1: title })} onPress={onToggleCollapsed}
        style={state => ({ position: "absolute", top: space.sm, right: space.xs + 2, width: 24, height: 24, borderRadius: 6, alignItems: "center", justifyContent: "center",
          backgroundColor: (state as { pressed?: boolean }).pressed ? mixHex(panel, colors.foreground, dark ? 0.08 : 0.05) : "transparent",
          boxShadow: (state as { hovered?: boolean }).hovered ? `0px 2px 6px rgba(0, 0, 0, ${dark ? 0.38 : 0.14})` : undefined, ...webTransition })}>
        <Icon name="FoldHorizontal" size={14} color={colors.foregroundMuted} />
      </Pressable>
    </View>
    {!ready ? <Breathe>
      <View style={{ paddingTop: space.xs, paddingBottom: space.sm, gap: space.sm }}>
        {[0, 1, 2].map(index => <SkeletonCard key={index} theme={theme} index={index} />)}
      </View>
    </Breathe> : <FlatList data={rows} keyExtractor={item => item.key} style={{ flex: 1, minHeight: 0 }} contentContainerStyle={{ paddingTop: space.xs, paddingBottom: space.xl }}
      initialNumToRender={8} maxToRenderPerBatch={4} windowSize={7} keyboardShouldPersistTaps="handled" extraData={extraData}
      ListEmptyComponent={<Text style={{ color: theme.colors.foregroundMuted, fontSize: fontSize.small, lineHeight: 19, paddingHorizontal: space.md, paddingTop: space.xs }}>{empty}</Text>}
      ListFooterComponent={footer}
      renderItem={({ item }) => {
        const row = <SessionRowItem item={item} {...env} />;
        // 只有新顶层线程的首卡入场；子行、滚动重挂载、树展开都直接就位。
        return item.row.depth === 0 ? <Arrive claim={() => claim(item.key)}>{row}</Arrive> : row;
      }} />}
  </View>;
}

/**
 * 方案 A 的会话板：左「执行中」右「待我处理」等宽竖排，列头（GroupHeader）钉在各自顶部；「暂存箱」默认折在待我处理
 * 列尾（使用习惯 recentColumn 开启时升为第三条立柱，使用习惯 recentThreads 只约束折叠形态）。可用宽度容不下全部
 * 320 px 列时板区横向滚动，单列不缩。页面 surface0，各列为 Linear 式泳道面板（亮色 surface1↔surface2 中点、暗色 surface1）。
 */
export const SessionColumns = memo(forwardRef(function SessionColumns({ theme, columns, filtered, resetKey, now, selectedId, expanded, forceExpanded, signals, rates, heartbeats, recaps, recapsRevision, marked, serverId, navigation, recentLimit = RECENT_THREAD_LIMIT, recentColumn = false, undecided = 0, onMarkUndecided, onToggle, onSelect, onContext, ready = true }: {
  theme: PluginTheme; columns: SessionColumnsData; filtered: boolean; resetKey: string; now: number; selectedId: string | null; expanded: ReadonlySet<string>;
  forceExpanded?: boolean; signals: ReadonlyMap<string, string>; rates?: ReadonlyMap<string, number>; heartbeats?: ReadonlyMap<string, HeartbeatSummary[]>;
  recaps?: ReadonlyMap<string, RecapView>; recapsRevision?: string; marked?: ReadonlySet<string>; serverId?: string; navigation?: PluginSurfaceProps["navigation"];
  /** 使用习惯 「暂存箱」折叠条数 (shared/habits.ts); the default stands until the host setting is read. */
  recentLimit?: number;
  /** 使用习惯 「暂存箱」单独一列: render the recent rows as a third standing column instead of the fold. */
  recentColumn?: boolean; undecided?: number; onMarkUndecided?: () => void;
  onToggle: (agentId: string) => void; onSelect: (agentId: string) => void;
  /** A right click on a card opens the board's context menu (web). */
  onContext?: (agentId: string, at: WindowPoint) => void;
  /** 首轮数据未就绪（dashboard 的 `!data.loading`）：各列画呼吸骨架卡而不是空文案。 */
  ready?: boolean;
}, ref) {
  const { colors } = theme;
  const [width, setWidth] = useState(0);
  const [recentOpen, setRecentOpen] = useState(true);
  // 泳道折叠（better-paseo 移植）：会话内状态，重载即忘；要跨会话记忆再进 habits。
  const [foldedColumns, setFoldedColumns] = useState<ReadonlySet<"running" | "attention" | "recent">>(() => new Set());
  const toggleColumn = useCallback((group: "running" | "attention" | "recent") => setFoldedColumns(current => {
    const next = new Set(current);
    if (next.has(group)) next.delete(group); else next.add(group);
    return next;
  }), []);
  const rows = useRef<Map<string, PressableRef>>(new Map());
  useImperativeHandle(ref, () => ({
    focusRow: (agentId: string) => { const node = rows.current.get(agentId) as { focus?: () => void } | undefined; node?.focus?.(); },
  }), []);
  const hostLabels = useHostLabels();
  // Rows re-render only when a shown rate changes (rounded to 0.1 tok/s) — same extraData contract as SessionList.
  const ratesKey = useMemo(() => [...(rates ?? [])].map(([id, rate]) => `${id}:${rate.toFixed(1)}`).join(","), [rates]);
  const extraData = `${now}:${selectedId}:${expanded.size}:${forceExpanded}:${signals.size}:${ratesKey}:${heartbeats?.size ?? 0}:${marked?.size ?? 0}:${recapsRevision}:${hostLabels.size}`;
  const topIds = useMemo(() => [...columns.attention, ...columns.running].filter(item => item.row.depth === 0).map(item => item.row.node.agent.id), [columns]);
  const claim = useArrivals(resetKey, topIds);
  const env: RowEnv = { theme, compact: false, selectedId, expanded, forceExpanded, now, signals, rates, heartbeats, recaps, marked, serverId, navigation, onToggle, onSelect, onContext };
  const count = recentColumn ? 3 : 2;
  const geometry = useMemo(() => columnGeometry(width || count * SESSION_COLUMN.min + (count - 1) * SESSION_COLUMN.gap + 2 * SESSION_COLUMN.inset, count), [width, count]);
  const onLayout = (event: LayoutChangeEvent) => setWidth(Math.round(event.nativeEvent.layout.width));
  const emptyOf = (group: "attention" | "running" | "recent") => filtered ? t("secondarySessionColumns.emptyFiltered")
    : group === "attention" ? t("secondarySessionColumns.emptyAttention") : group === "running" ? t("secondarySessionColumns.emptyRunning") : t("secondarySessionColumns.emptyRecent");
  const recent = recentColumn ? null : columns.threads.recent > 0
    ? <RecentFold theme={theme} threads={columns.threads.recent} rows={columns.recent} hidden={columns.recentHidden} open={recentOpen}
      onToggle={() => setRecentOpen(value => !value)} env={env} limit={recentLimit} undecided={undecided} onMarkUndecided={onMarkUndecided} />
    : null;
  const recentColumnView = (fit: { flex?: boolean; width?: number }) => recentColumn
    ? <Column group="recent" title={groupTitles.recent} threads={columns.threads.recent} rows={columns.recent} empty={emptyOf("recent")} footer={undecided && onMarkUndecided ? <UndecidedHint theme={theme} count={undecided} onMark={onMarkUndecided} /> : null} collapsed={foldedColumns.has("recent")} onToggleCollapsed={() => toggleColumn("recent")} {...fit} {...shared} />
    : null;
  const shared = { env, claim, extraData, ready };
  // 页面即 surface0，层次交给泳道面板（Linear 式）；亮色 surface1 与白卡几乎不可分，弃用。
  return <View onLayout={onLayout} style={{ flex: 1, minHeight: 0, backgroundColor: colors.surface0 }}>
    {geometry.sideBySide
      ? <View style={{ flex: 1, minHeight: 0, flexDirection: "row", gap: space.sm, paddingHorizontal: SESSION_COLUMN.inset }}>
        <Column group="running" title={groupTitles.running} threads={columns.threads.running} rows={columns.running} empty={emptyOf("running")} collapsed={foldedColumns.has("running")} onToggleCollapsed={() => toggleColumn("running")} flex {...shared} />
        <Column group="attention" title={groupTitles.attention} threads={columns.threads.attention} rows={columns.attention} empty={emptyOf("attention")} footer={recent} collapsed={foldedColumns.has("attention")} onToggleCollapsed={() => toggleColumn("attention")} flex {...shared} />
        {recentColumnView({ flex: true })}
      </View>
      : <ScrollView horizontal showsHorizontalScrollIndicator contentContainerStyle={{ flexDirection: "row", gap: space.sm, paddingHorizontal: SESSION_COLUMN.inset, minHeight: "100%" }}>
        <Column group="running" title={groupTitles.running} threads={columns.threads.running} rows={columns.running} empty={emptyOf("running")} collapsed={foldedColumns.has("running")} onToggleCollapsed={() => toggleColumn("running")} width={geometry.columnWidth} {...shared} />
        <Column group="attention" title={groupTitles.attention} threads={columns.threads.attention} rows={columns.attention} empty={emptyOf("attention")} footer={recent} collapsed={foldedColumns.has("attention")} onToggleCollapsed={() => toggleColumn("attention")} width={geometry.columnWidth} {...shared} />
        {recentColumnView({ width: geometry.columnWidth })}
      </ScrollView>}
  </View>;
}));

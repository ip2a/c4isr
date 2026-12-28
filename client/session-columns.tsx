import { t } from "../shared/text";
import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type ComponentProps, type ComponentRef, type ReactElement, type ReactNode, type Ref } from "react";
import { Animated, Easing, Platform, Pressable, Text, View, type FlatList as NativeFlatList, type LayoutChangeEvent } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { FlatList, Icon, ScrollView } from "@getpaseo/plugin/client/react-native";
import { LaneMotionLayer, LaneMotionProvider, scrollNode, useLaneCovered, useLaneMotion, useLaneTarget } from "./lane-motion";
import { laneWidth as computeLaneWidth, RECENT_THREAD_LIMIT, SESSION_COLUMN } from "../shared/dashboard-model";
import type { CardFields } from "../shared/habits";
import type { AgentRecord } from "../shared/model";
import type { LineageAncestor } from "../shared/lineage";
import { GroupHeader, SessionRowItem, groupTitles, mixHex, type SessionItem } from "./session-list";
import { QuickChatCard } from "./quick-chat";
import { BacklogLane } from "./todo-board";
import { boardLanePanel } from "./board-shell";
import { aria, fontSize, hairline, isDarkTheme, radius, space, webTransition } from "./kit";
import { Breathe, useReducedMotion } from "./motion";
import { Spinner, hueColor } from "./status";
import { useHostLabels } from "./hosts";
import { ensureLaneScrollStyles, type WindowPoint } from "./web";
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
export interface SessionColumnsHandle {
  /** 抽屉关闭后把焦点还给刚选的卡。 */ focusRow(agentId: string): void;
  /** 方向键翻卡的滚动跟随：scrollIntoView 到最小可见，不抢焦点（焦点常驻抽屉回复框）。 */ revealRow(agentId: string): void;
}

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

/** 泳道折叠的宽度过渡（better-paseo useLaneWidth）：220ms cubic-bezier(0.2,0,0,1)，只动外层 clip，内容一次就位
 * （卡片只布局一次，不逐帧重排）。只有折叠开关触发过渡（seq 变化），窗口缩放直接就位；中途反折从当前帧继续。
 * 减少动效时不播。 */
function useFoldWidth(target: number, seq: number): { width: number | Animated.Value; moving: boolean } {
  const reduced = useReducedMotion();
  const [seen, setSeen] = useState({ target, seq });
  const [resize, setResize] = useState<{ from: number; to: number; id: number } | null>(null);
  const now = useRef(target);
  if (seen.seq !== seq || seen.target !== target) {
    const easing = seen.seq !== seq && seq > 0 && !reduced;
    setSeen({ target, seq });
    setResize(easing ? { from: resize ? now.current : seen.target, to: target, id: (resize?.id ?? 0) + 1 } : null);
  }
  const value = useMemo(() => (resize ? new Animated.Value(resize.from) : null), [resize?.id]);
  useEffect(() => {
    if (!resize || !value) return;
    now.current = resize.from;
    const listener = value.addListener(({ value: width }) => { now.current = width; });
    const animation = Animated.timing(value, { toValue: resize.to, duration: 220, easing: Easing.bezier(0.2, 0, 0, 1), useNativeDriver: false });
    animation.start(({ finished }) => { if (finished) setResize(current => current === resize ? null : current); });
    return () => { animation.stop(); value.removeListener(listener); };
  }, [resize, value]);
  return { width: value ?? target, moving: resize !== null };
}

/** 过渡中换入的内容淡入（better-paseo LaneSwap，160ms）：remount 决定是否播——只有折叠切换换入的才淡，重排不闪。 */
function Swap({ fade, children }: { fade: boolean; children: ReactNode }) {
  const play = useRef(fade).current;
  const opacity = useRef(new Animated.Value(play ? 0 : 1)).current;
  useEffect(() => {
    if (!play) return;
    const animation = Animated.timing(opacity, { toValue: 1, duration: 160, easing: Easing.bezier(0.2, 0, 0, 1), useNativeDriver: Platform.OS !== "web" });
    animation.start();
    return () => animation.stop();
  }, [play, opacity]);
  return <Animated.View style={{ flex: 1, minHeight: 0, opacity }}>{children}</Animated.View>;
}

function Column({ group, title, threads, rows, empty, footer, env, claim, extraData, width, ready = true, collapsed = false, onToggleCollapsed }: {
  group: "attention" | "running" | "recent"; title: string; threads: number; rows: RowItem[]; empty: string; footer?: ReactElement | null; env: RowEnv;
  claim: (id: string) => boolean; extraData: string; width?: number;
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
  // 泳道动效（better-paseo）：列的落点注册（展开列 → 列表节点，可无动画滚动补偿；
  // 折叠列 → 竖条），native 上内容变化时列表藏成透明、副本替它出场。
  const listRef = useRef<NativeFlatList<RowItem> | null>(null);
  const pillRef = useRef<PressableRef | null>(null);
  const covered = useLaneCovered(group);
  useLaneTarget(group, () => (collapsed ? pillRef.current : scrollNode(listRef.current)), (offset) => listRef.current?.scrollToOffset({ offset, animated: false }));
  // Linear 泳道面板（better-paseo boardPalette 定值）：亮色取 surface1↔surface2 中点（比 surface1 深半档，
  // 白卡浮得上），暗色 surface1；面板圆角、overflow 裁掉卡片阴影出界。
  const panel = boardLanePanel(theme);
  const iconColor = group === "recent" ? colors.foregroundMuted : hueColor(theme, group === "attention" ? "warn" : "run");
  const titleColor = group === "recent" ? colors.foregroundMuted : hueColor(theme, group === "attention" ? "warn" : "run", "text");
  // 折叠竖条（better-paseo LANES.collapsed = 40、gap 10、paddingVertical 11）：整条是一个可点按钮，hover 只给
  // 阴影（卡片同款），按下微热；列名竖排 = 竞品 VerticalLabel 的 zh 路径，一字一个 Text。
  const stripHot = mixHex(panel, colors.foreground, dark ? 0.06 : 0.04);
  const strip = <Pressable ref={pillRef} accessibilityRole="button" accessibilityLabel={t("secondarySessionColumns.expandColumn", { value1: title })} onPress={onToggleCollapsed}
    style={state => ({ flex: 1, width: 40, alignItems: "center", gap: 10, paddingVertical: 11,
      backgroundColor: (state as { pressed?: boolean }).pressed ? stripHot : "transparent",
      boxShadow: (state as { hovered?: boolean }).hovered ? `0px 2px 6px rgba(0, 0, 0, ${dark ? 0.38 : 0.14})` : undefined, ...webTransition })}>
    {group === "running" ? <Spinner size={14} color={iconColor} active={threads > 0} /> : <Icon name={group === "attention" ? "Megaphone" : "History"} size={14} color={iconColor} />}
    <View style={{ alignItems: "center" }}>
      {Array.from(title).map((char, index) => <Text key={index} style={{ fontSize: fontSize.small, lineHeight: 19, fontWeight: "500", color: titleColor }}>{char}</Text>)}
    </View>
    {ready ? <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta, fontVariant: ["tabular-nums"] }}>{threads}</Text>
      : <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta }}>{""}</Text>}
  </Pressable>;
  // 宽度过渡（better-paseo useLaneWidth）：clip 在折叠宽度 ↔ 展开宽度之间缓动。列宽是父级算好的定值（laneWidth），
  // 折叠不改变邻列宽——动画期间行被 overflow hidden 裁住，腾出的空隙由详情半区吃掉。不掺 flex 进动画容器
  // （Yoga flex-basis 0% 压过 width，宿主踩过；两个尺寸来源只留一个）。
  const foldCount = useRef(0);
  const wasCollapsed = useRef(collapsed);
  if (wasCollapsed.current !== collapsed) { wasCollapsed.current = collapsed; foldCount.current += 1; }
  const expandedTarget = width ?? 0;
  const { width: foldWidth, moving } = useFoldWidth(collapsed ? 40 : expandedTarget, foldCount.current);
  // better-paseo 定值（FlatList）：首屏 8 张、每批补 4 张——一次 mount 二十张不可见卡在切换帧上卡出一个 60 ms 长帧（iPad 实测）。
  const body = collapsed ? strip : <>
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
    </Breathe> : <FlatList ref={listRef} testID="board-lane-scroll" data={rows} keyExtractor={item => item.key}
      style={covered ? { flex: 1, minHeight: 0, opacity: 0 } : { flex: 1, minHeight: 0 }} contentContainerStyle={{ paddingTop: space.xs, paddingBottom: space.xl }}
      initialNumToRender={8} maxToRenderPerBatch={4} windowSize={7} keyboardShouldPersistTaps="handled" extraData={extraData}
      ListEmptyComponent={<Text style={{ color: theme.colors.foregroundMuted, fontSize: fontSize.small, lineHeight: 19, paddingHorizontal: space.md, paddingTop: space.xs }}>{empty}</Text>}
      ListFooterComponent={footer}
      renderItem={({ item }) => {
        const row = <SessionRowItem item={item} {...env} />;
        // 只有新顶层线程的首卡入场；子行、滚动重挂载、树展开都直接就位。
        return item.row.depth === 0 ? <Arrive claim={() => claim(item.key)}>{row}</Arrive> : row;
      }} />}
  </>;
  // 外层 clip 缓动宽度；内层 surface 一次就位到目标宽（内容只重排一次），换入的整块淡入。
  return <Animated.View style={[{ minHeight: 0, borderRadius: radius.sm, backgroundColor: panel, overflow: "hidden" },
    collapsed || moving ? { width: foldWidth, flexShrink: 0 } : { width }]}>
    <View style={{ width: collapsed || moving ? (collapsed ? 40 : expandedTarget) : undefined, flex: 1, minHeight: 0,
      paddingTop: collapsed ? 0 : space.xs, paddingHorizontal: collapsed ? 0 : space.xs }}>
      <Swap key={collapsed ? "strip" : "list"} fade={moving}>{body}</Swap>
    </View>
  </Animated.View>;
}

/**
 * 方案 A 的会话板：左「执行中」右「待我处理」等宽竖排，列头（GroupHeader）钉在各自顶部；「暂存箱」默认折在待我处理
 * 列尾（使用习惯 recentColumn 开启时升为第三条立柱，使用习惯 recentThreads 只约束折叠形态）。可用宽度容不下全部
 * 320 px 列时板区横向滚动，单列不缩。页面 surface0，各列为 Linear 式泳道面板（亮色 surface1↔surface2 中点、暗色 surface1）。
 */
export const SessionColumns = memo(forwardRef(function SessionColumns({ theme, columns, filtered, resetKey, boardWidth, laneWidth, foldedColumns, onToggleColumn, now, selectedId, expanded, forceExpanded, signals, rates, heartbeats, recaps, recapsRevision, ancestors, ancestorsRevision, marked, fields, serverId, navigation, boardTodos, recentLimit = RECENT_THREAD_LIMIT, recentColumn = false, undecided = 0, onMarkUndecided, onSnooze, onSnoozeCancel, onToggle, onSelect, onContext, onQuickChat, ready = true }: {
  theme: PluginTheme; columns: SessionColumnsData; filtered: boolean; resetKey: string; boardWidth?: number; now: number; selectedId: string | null; expanded: ReadonlySet<string>;
  forceExpanded?: boolean; signals: ReadonlyMap<string, string>; rates?: ReadonlyMap<string, number>; heartbeats?: ReadonlyMap<string, HeartbeatSummary[]>;
  recaps?: ReadonlyMap<string, RecapView>; recapsRevision?: string;
  /** 卡片血脉行: per-card direct-ancestor chains (shared/lineage ancestorsOf), and the scan revision that produced them. */
  ancestors?: ReadonlyMap<string, LineageAncestor[]>; ancestorsRevision?: string; marked?: ReadonlySet<string>; fields?: CardFields; serverId?: string; navigation?: PluginSurfaceProps["navigation"];
  /** 派发待办索引（agentId → todo），会话卡挂 lightbulb 状态行。 */
  boardTodos?: ReadonlyMap<string, import("../shared/todo").Todo>;
  /** 展开列的定宽（dashboard 按 surfaceWidth 算出，折叠无关——折叠列只让详情半区变宽，邻列不动）。 */
  laneWidth?: number;
  /** 泳道折叠集合（dashboard 持有：既是这里的高矮，也是板宽与方向键导航的输入）。 */
  foldedColumns: ReadonlySet<"running" | "attention" | "recent" | "backlog">;
  onToggleColumn: (group: "running" | "attention" | "recent" | "backlog") => void;
  /** 使用习惯 「暂存箱」折叠条数 (shared/habits.ts); the default stands until the host setting is read. */
  recentLimit?: number;
  /** 使用习惯 「暂存箱」单独一列: render the recent rows as a third standing column instead of the fold. */
  recentColumn?: boolean; undecided?: number; onMarkUndecided?: () => void;
  /** 稍后处理（悬停排）: defers the blocking token. */
  onSnooze?: (agent: AgentRecord) => void;
  onSnoozeCancel?: (agent: AgentRecord) => void;
  onToggle: (agentId: string) => void; onSelect: (agentId: string) => void;
  /** A right click on a card opens the board's context menu (web). */
  onContext?: (agentId: string, at: WindowPoint) => void;
  /** 快速想法: opens the quick-chat sheet; present = the 执行中 lane keeps its permanent 「+」 ghost card. */
  onQuickChat?: () => void;
  /** 首轮数据未就绪（dashboard 的 `!data.loading`）：各列画呼吸骨架卡而不是空文案。 */
  ready?: boolean;
}, ref) {
  const { colors } = theme;
  const [width, setWidth] = useState(0);
  const [recentOpen, setRecentOpen] = useState(true);
  const rows = useRef<Map<string, PressableRef>>(new Map());
  useImperativeHandle(ref, () => ({
    focusRow: (agentId: string) => { const node = rows.current.get(agentId) as { focus?: () => void } | undefined; node?.focus?.(); },
    revealRow: (agentId: string) => { const node = rows.current.get(agentId) as unknown as { scrollIntoView?: (options?: { block?: string }) => void } | undefined; node?.scrollIntoView?.({ block: "nearest" }); },
  }), []);
  const hostLabels = useHostLabels();
  // Rows re-render only when a shown rate changes (rounded to 0.1 tok/s) — same extraData contract as SessionList.
  const ratesKey = useMemo(() => [...(rates ?? [])].map(([id, rate]) => `${id}:${rate.toFixed(1)}`).join(","), [rates]);
  const boardTodosKey = useMemo(() => boardTodos?.size
    ? [...boardTodos.entries()].map(([id, todo]) => `${id}:${todo.status}:${todo.updatedAt}`).join(",")
    : "", [boardTodos]);
  const extraData = `${now}:${selectedId}:${expanded.size}:${forceExpanded}:${signals.size}:${ratesKey}:${heartbeats?.size ?? 0}:${marked?.size ?? 0}:${recapsRevision}:${ancestorsRevision}:${hostLabels.size}:${fields ? JSON.stringify(fields) : ""}:${boardTodosKey}`;
  const topIds = useMemo(() => [...columns.attention, ...columns.running].filter(item => item.row.depth === 0).map(item => item.row.node.agent.id), [columns]);
  const claim = useArrivals(resetKey, topIds);
  const env: RowEnv = { theme, compact: false, selectedId, expanded, forceExpanded, now, signals, rates, heartbeats, recaps, ancestors, marked, fields, serverId, navigation, boardTodos, onSnooze, onSnoozeCancel, onToggle, onSelect, onContext,
    // 行注册：focusRow（方向键滚动跟随/抽屉关闭焦点归还）按 id 找回卡片的 Pressable。
    registerRow: useCallback((agentId: string, node: ComponentRef<typeof Pressable> | null) => { if (node) rows.current.set(agentId, node); else rows.current.delete(agentId); }, []) };
  // 泳道动效（better-paseo useLaneMotion 移植）：卡换列时旧列合拢、新列让位、卡本身飞过去。
  // scope=resetKey：筛选/搜索这类用户主动的整板重排直接就位，不播动画；native 一次变化跨列的卡
  // 超过 6 张也整批放弃（每张在屏卡都要出副本，量产动画会拖垮那一帧）。
  const reduced = useReducedMotion();
  const laneModels = useMemo(() => ({
    running: { cards: columns.running.map(item => ({ id: item.row.node.agent.id, card: item })) },
    attention: { cards: columns.attention.map(item => ({ id: item.row.node.agent.id, card: item })) },
    recent: { cards: columns.recent.map(item => ({ id: item.row.node.agent.id, card: item })) },
  }), [columns]);
  const motion = useLaneMotion(laneModels, { enabled: ready && !reduced, scope: resetKey, flights: true, churnLimit: Platform.OS === "web" ? undefined : 6 });
  const renderCopy = useCallback((item: RowItem) => <SessionRowItem item={item} {...env} copy />, [env]);
  const count = (recentColumn ? 3 : 2) + 1; // +1 驻留待办列（在执行中左侧）
  // 展开列宽是定值：dashboard 按 surfaceWidth 算好传进（laneWidth，折叠无关——折叠列只收缩板宽让详情半区变宽，
  // 邻列一像素不动）。settings-preview 不传 prop 时走 boardWidth/自测兜底（无折叠，老算法等价）。
  const lane = laneWidth ?? computeLaneWidth(boardWidth ?? (width || count * SESSION_COLUMN.min + (count - 1) * SESSION_COLUMN.gap + 2 * SESSION_COLUMN.inset), count);
  // 与 min 相等即滚动模式的老 320 定宽；并列放下时用定宽铺满（板宽公式保证刚好，不加 flex 让两个尺寸来源打架）。
  const sideBySide = lane > SESSION_COLUMN.min;
  const onLayout = (event: LayoutChangeEvent) => setWidth(Math.round(event.nativeEvent.layout.width));
  const emptyOf = (group: "attention" | "running" | "recent") => filtered ? t("secondarySessionColumns.emptyFiltered")
    : group === "attention" ? t("secondarySessionColumns.emptyAttention") : group === "running" ? t("secondarySessionColumns.emptyRunning") : t("secondarySessionColumns.emptyRecent");
  const recent = recentColumn ? null : columns.threads.recent > 0
    ? <RecentFold theme={theme} threads={columns.threads.recent} rows={columns.recent} hidden={columns.recentHidden} open={recentOpen}
      onToggle={() => setRecentOpen(value => !value)} env={env} limit={recentLimit} undecided={undecided} onMarkUndecided={onMarkUndecided} />
    : null;
  const recentColumnView = () => recentColumn
    ? <Column group="recent" title={groupTitles.recent} threads={columns.threads.recent} rows={columns.recent} empty={emptyOf("recent")} footer={undecided && onMarkUndecided ? <UndecidedHint theme={theme} count={undecided} onMark={onMarkUndecided} /> : null} collapsed={foldedColumns.has("recent")} onToggleCollapsed={() => onToggleColumn("recent")} width={lane} {...shared} />
    : null;
  const shared = { env, claim, extraData, ready };
  // 快速想法占位卡（2.25）：执行中列尾常驻一张虚线「+」卡，点开快速想法 sheet。
  const quickChatFooter = onQuickChat ? <QuickChatCard theme={theme} onPress={onQuickChat} /> : null;
  const backlog = <BacklogLane theme={theme} width={lane} navigation={navigation}
    collapsed={foldedColumns.has("backlog")} onToggleCollapsed={() => onToggleColumn("backlog")} />;
  // 页面即 surface0，层次交给泳道面板（Linear 式）；亮色 surface1 与白卡几乎不可分，弃用。
  // 泳道动效：Provider 供列/卡读取 store；幽灵层垫在最后（绝对定位盖住列区，pointerEvents none），副本画在列上方。
  useEffect(() => { ensureLaneScrollStyles(); }, []);
  return <View onLayout={onLayout} style={{ flex: 1, minHeight: 0, backgroundColor: colors.surface0 }}>
    <LaneMotionProvider value={motion}>
      {sideBySide
        ? <View testID="board-lanes" style={{ flex: 1, minHeight: 0, flexDirection: "row", gap: space.sm, paddingHorizontal: SESSION_COLUMN.inset, overflow: "hidden" }}>
          {backlog}
          <Column group="running" title={groupTitles.running} threads={columns.threads.running} rows={columns.running} empty={emptyOf("running")} footer={quickChatFooter} collapsed={foldedColumns.has("running")} onToggleCollapsed={() => onToggleColumn("running")} width={lane} {...shared} />
          <Column group="attention" title={groupTitles.attention} threads={columns.threads.attention} rows={columns.attention} empty={emptyOf("attention")} footer={recent} collapsed={foldedColumns.has("attention")} onToggleCollapsed={() => onToggleColumn("attention")} width={lane} {...shared} />
          {recentColumnView()}
        </View>
        : <ScrollView horizontal showsHorizontalScrollIndicator contentContainerStyle={{ flexDirection: "row", gap: space.sm, paddingHorizontal: SESSION_COLUMN.inset, minHeight: "100%" }}>
          {backlog}
          <Column group="running" title={groupTitles.running} threads={columns.threads.running} rows={columns.running} empty={emptyOf("running")} footer={quickChatFooter} collapsed={foldedColumns.has("running")} onToggleCollapsed={() => onToggleColumn("running")} width={lane} {...shared} />
          <Column group="attention" title={groupTitles.attention} threads={columns.threads.attention} rows={columns.attention} empty={emptyOf("attention")} footer={recent} collapsed={foldedColumns.has("attention")} onToggleCollapsed={() => onToggleColumn("attention")} width={lane} {...shared} />
          {recentColumnView()}
        </ScrollView>}
      <LaneMotionLayer store={motion} renderCard={renderCopy} />
    </LaneMotionProvider>
  </View>;
}));

import { canFileWorkflowBatch, hasPendingClaim, hasWorkflowDecision, workflowLane, workflowToken, type WorkflowEntry } from "../shared/workflow";
import { t } from "../shared/text";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Text, View, Platform, type FlatList as NativeFlatList } from "react-native";
import { usePaseo, useRpc, useSettings, type PluginSurfaceProps, type PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { copyText, useToast } from "@getpaseo/plugin/client/react-native";
import { useQueryClient } from "@tanstack/react-query";
import { useInvalidateAttention } from "./attention-context";
import { acknowledgement, AGENT_STATUSES, applyArchiveReadOrigin, applyReadReceipt, completionReadState, heldBySnooze, isUnreadCompletion, knownCompletionAt, matchesAgentStatus, matchesStatus, stopUnseen, waitingKind, type AgentRecord, type AgentStatus } from "../shared/model";
import { applyLiveExtras, threadAttention } from "../shared/attention";
import { enrichAgents, type BackgroundState } from "../shared/background";
import { buildDashboardRows, columnsBoardWidth, dashboardColumns, groupDashboardRows, laneWidth, needsAttention, sectionOrderByActivity, sessionColumnsLayout, type DashboardRow } from "../shared/dashboard-model";
import { hiddenEventCount, type TelemetrySnapshot } from "../shared/telemetry";
import { historyActivityTimestamp, nextRangeChange, nextWindowExit, rangeSpanDays, withinRange, rangeLabels, type TimeRange } from "../shared/time-range";
import type { AnalyticsSnapshot } from "../shared/analytics";
import { decisionSignals } from "../shared/decision-signals";
import { defaultObservatorySettings, activeSnoozeUntil, isCompletionSnoozed, nextSnoozeExpiry, snoozeAvailable, snoozeToken, type CompletionSnooze, type ViewPreferences } from "../shared/preferences";
import { markCompletionUnread, setWorkflowDecision, type ReadReceipt } from "../shared/read-state";
import { useObservatory } from "./use-observatory";
import { telemetryQueryKey, useTelemetry } from "./use-telemetry";
import { useAnalytics } from "./use-analytics";
import { useViewPreferences } from "./use-view-preferences";
import { readReceiptQueryKey, useReadReceipts } from "./use-read-receipts";
import { useLineage, useLineageRescan } from "./use-lineage";
import { forkEdgeMap, type LineageBackfillState } from "../shared/lineage-rpc";
import { ancestorsOf, type LineageAncestor } from "../shared/lineage";
import { useAgentActivity } from "./use-agent-activity";
import { backgroundQueryKey, useBackground } from "./use-background";
import { liveExtrasQueryKey, useLiveExtras } from "./use-live-extras";
import { useHeartbeatCheck, useHeartbeats } from "./use-schedules";
import { archiveReadCandidates, confirmArchive, heartbeatGuard, type ArchiveOffer } from "../shared/schedules";
import { useStats } from "./use-stats";
import { useTokenLive, useTokens } from "./use-tokens";
import { useQuota } from "./use-quota";
import { QuotaChip } from "./quota-card";
import { HomeWidgetPanel, normalizeHomeWidgets, type HomeWidgetContext } from "./home-widgets";
import { recapsQueryKey, useRecaps } from "./use-recaps";
import { AgentDetail, type AgentDetailHandle } from "./agent-detail";
import { AnalyticsDashboard } from "./analytics-dashboard";
import { InsightsHub } from "./insights";
import { SettingsPage } from "./settings-page";
import { TodoBoard, todosByAgentId } from "./todo-board";
import { readFoldedColumns, writeFoldedColumns, type FoldedColumn } from "./folded-columns";
import { LineageBoard } from "./lineage-board";
import { useTodos } from "./use-todos";
import { ActivityFeed } from "./activity-feed";
import { StatsBoard, type SessionScopeTarget } from "./stats-board";
import { StatsBreakdown, type BreakdownDimension } from "./stats-breakdown";
import { StatsCompare } from "./stats-compare";
import { TokenBoard } from "./token-board";
import { sessionOutputRates, tokenTotal } from "../shared/tokens";
import { ViewTabs, type ViewTab } from "./view-tabs";
import { Swimlane } from "./swimlane";
import { SessionList, countRunningDescendants, groupTitles, type SessionItem } from "./session-list";
import { SessionColumns, type SessionColumnsHandle, type SessionColumnsData } from "./session-columns";
import { QuickChatSheet } from "./quick-chat";
import { boardNav, locate, type NavDir, type NavPosition } from "./board-nav";
import { isShortcutMac, readOpenAgentShortcut, shortcutFromEvent } from "./shortcut-model";

/** 方向键导航用的最小 DOM 形状（项目无 DOM lib，学 open-shortcut.ts 手写）。捕获期挂 window，
 * 因为 RN-web 的 TextInput 在元素层 keydown 就 stopPropagation——冒泡到不了 document（实测 bubble=0）。 */
interface DomKeyEvent {
  key: string; code: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; repeat: boolean; defaultPrevented: boolean; isComposing: boolean;
  preventDefault(): void; stopImmediatePropagation(): void;
}
interface DomScroller { scrollBy(options: { top: number; behavior?: string }): void; clientHeight: number }
interface DomDocument {
  activeElement?: { tagName: string; isContentEditable: boolean; value?: string; getAttribute?(name: string): string | null; closest?(selectors: string): unknown } | null;
  querySelector(selectors: string): unknown;
  addEventListener(type: "keydown", listener: (event: DomKeyEvent) => void, capture?: boolean): void;
  removeEventListener(type: "keydown", listener: (event: DomKeyEvent) => void, capture?: boolean): void;
}
import { ContextMenu } from "./context-menu";
import { useWorkflowAction, withWorkflow } from "./use-workflow-action";
import { openAgentInNewTab, visibleDialog, type WindowPoint } from "./web";
import { useRenameAgent } from "./use-rename";
import { onTitleEvent, useTitleUpdate } from "./title-update";
import { stopAgentRpc } from "../shared/stop";
import { DetailDrawer } from "./detail-drawer";
import { HABITS_DEFAULTS, habitsSettings, snoozeLabel } from "../shared/habits";
import { hueColor } from "./status";
import { FilterSheet, RunningProjectsBar, readFilterNames, sessionScopeNames, type FilterState, type SessionScope, type StatusCounts } from "./filters";
import { readBoardScopeMemory, writeBoardScopeMemory } from "./board-scope-memory";
import { ActionMenu, Banner, Button, Chip, ChipBar, EmptyState, IconButton, SearchField, Sheet, Skeleton, Spacer, SplitView, Toolbar, fontSize, hairline, isDarkTheme, radius, space, useCompactLayout, type MenuAction } from "./kit";
import { checkoutName, statusNames, useClock } from "./ui";
import { tint, tintAlpha } from "./status";
import type { ScheduleFocus } from "./schedule-focus";
import { AllHostsView, useOtherHosts } from "./all-hosts";
import { canReachOtherHosts, useHostList } from "./hosts";
import { buildAllHosts, otherHosts, rowTarget, type HostRow } from "../shared/all-hosts";

type DashboardProps = PluginSurfaceProps & { workspaceId?: string; initialAgentId?: string;
  /** Resident 的 tab 标题 store：筛选了项目时把项目名报成前缀（「项目名 | 观测台」）。 */ tabTitle?: import("./tab-title").TabTitleStore;
  /** Opens on the 已归档 tab (deep link / command center / preview `?archives=1`). */ archiveMode?: boolean;
  /** Opens 定时运行 on one schedule (from an Agent's 定时任务 card). */ onOpenSchedules?: (focus: ScheduleFocus) => void;
  /** Paseo 0.11 screen params: `agent` selects one Agent, `focus: "attention"` shows 需要处理, `tab: "archives"` opens 已归档. */ params?: Readonly<Record<string, string>> };
type ScheduleLink = { onOpenSchedules?: (focus: ScheduleFocus) => void };
export type ObservatoryData = ReturnType<typeof useObservatory>;
/** 会话 · 已归档 · 所有主机 (only with another host added) · 看板 · Token · 明细 (internal value "analytics") · 横评 · 事件 · 分析 */
export type DashboardTab = "agents" | "hosts" | "archives" | "lineage" | "todos" | "board" | "tokens" | "analytics" | "compare" | "activity" | "insights" | "settings";
export type { DashboardRow } from "../shared/dashboard-model";
const noSnoozes: CompletionSnooze[] = [];
// Search text stays on this device for this app session. Synced, it followed people to other devices and emptied the list there.
const sessionQueries = new Map<string, string>();
// 显示后台工作区 per host as last read, so a page opened again reads the right directory before its settings arrive.
const backgroundShown = new Map<string, boolean>();

type SessionRowItem = Extract<SessionItem, { kind: "row" }>;
export function DashboardSurface(props: DashboardProps) {
  const [backgroundWorkspaces, setBackgroundWorkspaces] = useState(() => backgroundShown.get(props.host.id) ?? false);
  // Live + archived in one directory so the 已归档 tab can switch without remounting a second page.
  const data = useObservatory({ includeArchived: true, backgroundWorkspaces });
  const showBackground = useCallback((value: boolean) => { backgroundShown.set(props.host.id, value); setBackgroundWorkspaces(value); }, [props.host.id]);
  const [observing, setObserving] = useState(false);
  const telemetry = useTelemetry(props.host.id);
  // Observation analytics (明细 → 观测) is only read while it is on screen.
  const analytics = useAnalytics(props.host.id, observing);
  const readReceipts = useReadReceipts();
  // 血脉回溯: fork edges recovered from provider logs (server/fork-scan); archived sessions take part in the graph.
  const lineage = useLineage();
  const rescanLineage = useLineageRescan();
  const background = useBackground(props.host.id, true);
  const cache = useQueryClient();
  // Directory events from the owned observation refresh lifecycle data sooner than the fallback polls. A turn that just
  // ended may leave subagents working (后台执行中); the 看板 counts (read only while shown) follow too.
  // A turn's start or end also changes its 每轮小结 (out of date, then 更新中).
  useAgentActivity(() => { for (const queryKey of [telemetryQueryKey(props.host.id), readReceiptQueryKey, backgroundQueryKey(props.host.id), liveExtrasQueryKey(props.host.id), recapsQueryKey(props.host.id), ["c4isr", props.host.id, "stats"]]) void cache.invalidateQueries({ queryKey }); });
  return <DashboardView key={props.host.id} {...props} workflowEntries={readReceipts.data?.workflow} readReceipts={readReceipts.data?.receipts} lineage={lineage.data} onRescanLineage={rescanLineage} archiveOrigins={readReceipts.data?.archiveOrigins} unreadMarks={readReceipts.data?.unreads} readReceiptError={readReceipts.error?.message ?? readReceipts.data?.error ?? undefined} analytics={analytics.data} analyticsLoading={analytics.isPending} analyticsError={analytics.error?.message} data={data} telemetry={telemetry.data} telemetryError={telemetry.error?.message} background={background.data} onAnalyticsVisible={setObserving} onBackgroundWorkspaces={showBackground} onRefresh={() => { void data.refresh(); void telemetry.refetch(); if (observing) void analytics.refetch(); void readReceipts.refetch(); void cache.invalidateQueries({ queryKey: backgroundQueryKey(props.host.id) }); }} />;
}
/** Deep-link / command-center entry: same surface, starts on 已归档. */
export function ArchivedSurface(props: DashboardProps) { return <DashboardSurface {...props} archiveMode />; }
export function WorkspaceDashboard(props: PluginWorkspacePanelProps & ScheduleLink) { return <DashboardSurface {...props} />; }

const projectKey = (agent: AgentRecord) => agent.projectId || agent.projectRootPath || agent.projectName;
const checkoutKey = (agent: AgentRecord) => agent.worktreePath || agent.checkoutKind;
/** A project leaves the running-projects bar this long after its last activity (still-running ones never age out). */
const RUNNING_WINDOW_MS = 7 * 3_600_000;
/** 级联筛选选项的单维度封顶数：超出部分折叠成「还有 N 项」。 */
const CASCADE_CAP = 16;
const filed = (agent: AgentRecord) => workflowLane(agent) === "holding";

export function DashboardView({ theme, layout, host, navigation, workspaceId, initialAgentId, params, data, telemetry, telemetryError, background, analytics, analyticsLoading, analyticsError, workflowEntries, readReceipts, lineage, onRescanLineage, archiveOrigins, unreadMarks, readReceiptError, archiveMode: startArchives = false, onOpenSchedules, onRefresh, onAnalyticsVisible, onBackgroundWorkspaces, tabTitle }: DashboardProps & {
  data: ObservatoryData; workflowEntries?: WorkflowEntry[]; readReceipts?: ReadReceipt[]; lineage?: LineageBackfillState; onRescanLineage?: () => Promise<void>; archiveOrigins?: Array<{agentId:string;archivedAt:string;lastUserMessageAt:string|null}>; unreadMarks?: Array<{agentId:string;markedAt:string}>; readReceiptError?: string; analytics?: AnalyticsSnapshot; analyticsLoading?: boolean; analyticsError?: string; telemetry?: TelemetrySnapshot; telemetryError?: string;
  /** Provider subagents still working after their parent's turn (后台执行中). */ background?: BackgroundState;
  onRefresh: () => void; onAnalyticsVisible?: (visible: boolean) => void;
  /** The host setting 显示后台工作区, once read: which directory `data` should come from. */ onBackgroundWorkspaces?: (shown: boolean) => void;
}) {
  const { colors } = theme;
  const { compact, width: surfaceWidth, onLayout } = useCompactLayout(layout.compact);
  const toast = useToast(), paseo = usePaseo();
  const stopTurn = useRpc(stopAgentRpc);
  const [tab, setTab] = useState<DashboardTab>(() => startArchives || params?.tab === "archives" ? "archives" : "agents");
  const archiveMode = tab === "archives";
  const viewStorageKey = `${host.id}:${workspaceId ?? "global"}:${archiveMode ? "archives" : "overview"}`;
  const preferences = useViewPreferences(viewStorageKey);
  const hydrated = useRef(false);
  const list = useRef<NativeFlatList<SessionItem>>(null);
  const scrollOffset = useRef(0), pendingScroll = useRef<number | null>(null), scrollSave = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [harvestQueue, setHarvestQueue] = useState<Array<{ id: string; token: string }>>([]);
  const [queuePosition, setQueuePosition] = useState(0);
  const [showSnoozed, setShowSnoozed] = useState(false);
  const [query, setQuery] = useState("");
  const [readFilter, setReadFilter] = useState<"all" | "unread" | "read">("all");
  const [status, setStatus] = useState<AgentStatus | "all">("all");
  const [focus, setFocus] = useState<"all" | "attention">("all");
  const [workspace, setWorkspace] = useState(workspaceId ?? "all");
  const [project, setProject] = useState("all");
  const [range, setRange] = useState<TimeRange>("7d");
  // 第一票: one global project + time range per host & workspace, shown and edited only in the toolbar, shared by
  // every root tab (普通/归档 included). 顶栏已选值是这两维的唯一用户意图来源; the overview/archives preferences
  // keep only their local view fields, and their stored project/range columns stay as untouched legacy values.
  const scopeKey = `${host.id}:${workspaceId ?? "global"}:scope`;
  const scope = useViewPreferences(scopeKey);
  const scopeTouched = useRef(false);
  const scopeHydrated = useRef(false);
  useEffect(() => { scopeHydrated.current = false; scopeTouched.current = false; }, [scopeKey]);
  // 本标签页的记忆优先于共享 scope: 别的标签页改了全局项目，回看板仍回到我上次留在这里的两维。
  // 借 scopeTouched 挡掉迟到的共享 snapshot，否则它会把记忆又盖回去。
  useEffect(() => { const mine = readBoardScopeMemory(scopeKey); if (mine) { scopeTouched.current = true; setProject(mine.project); setRange(mine.range); } }, [scopeKey]);
  useEffect(() => {
    if (!scope.snapshot || scopeHydrated.current) return;
    scopeHydrated.current = true;
    // 用户刚选的值优先于迟到的恢复: a pick made while the snapshot was in flight is never overwritten.
    if (scopeTouched.current) return;
    setProject(scope.snapshot.view.project);
    setRange(scope.snapshot.view.range);
  }, [scope.snapshot]);
  /** The toolbar's edit path — the only writes to the two global dimensions; each pick persists under the scope key. */
  const changeScope = (patch: { project?: string; range?: TimeRange }) => {
    scopeTouched.current = true;
    const next = { project: patch.project ?? project, range: patch.range ?? range };
    setProject(next.project); setRange(next.range);
    writeBoardScopeMemory(scopeKey, next);
    void scope.mutate({ view: patch }).catch(() => {});
  };
  /** Switching the global project clears the local workspace/checkout it is incompatible with, nothing else. */
  const changeProject = (value: string) => { changeScope({ project: value }); setWorkspace(workspaceId ?? "all"); setCheckout("all"); setBranch("all"); };
  const changeRange = (value: TimeRange) => changeScope({ range: value });
  const [provider, setProvider] = useState("all");
  const [sessionScope, setSessionScope] = useState<SessionScope>("all");
  const [view, setView] = useState<"tree" | "list">(archiveMode ? "list" : "tree");
  const [sort, setSort] = useState<"attention" | "recent">(archiveMode ? "recent" : "attention");
  const [evidenceTarget, setEvidenceTarget] = useState<{ agentId: string; ref: string } | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(initialAgentId ?? null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [checkout, setCheckout] = useState("all");
  // 分支筛选（执行中项目条数字下拉里点分支）：轻量即时维度，label 与分支卡聚合同源（agent.branch || checkoutName），
  // 不进 ViewPreferences 持久化——换项目/重置/存视图一律归 all。
  const [branch, setBranch] = useState("all");
  const [sheet, setSheet] = useState<"filters" | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  // 归档已读完成 (opus-B18): the first tap marks the rows, the second archives exactly those still eligible.
  const [archiveMarks, setArchiveMarks] = useState<ReadonlySet<string> | null>(null), [archivingMarked, setArchivingMarked] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  // ? 快捷键表（GitHub/Linear/Trello 惯例）：开着时键盘全归它（selectionRef.open）。
  const [helpOpen, setHelpOpen] = useState(false);
  // 快速想法 (2.25): the 执行中 lane's 「+」 ghost card opens this sheet.
  const [quickChatOpen, setQuickChatOpen] = useState(false);
  const [hubPushed, setHubPushed] = useState(false);
  // 看板 / Token / 明细 / 横评 share the toolbar's scope directly (24h/7d/30d/90d/all + project); "all" projects → no filter.
  const [dimension, setDimension] = useState<BreakdownDimension>("models");
  // 所有主机: offered once this app has another host; other hosts are read only while it shows.
  const hostList = useHostList();
  const hostsTab = !archiveMode && !workspaceId && canReachOtherHosts() && otherHosts(hostList, host.id) > 0, hostsShown = hostsTab && tab === "hosts";
  const otherHostsData = useOtherHosts(hostList, host.id, hostsShown);
  useEffect(() => { if (tab === "hosts" && !hostsTab) setTab("agents"); }, [tab, hostsTab]);
  const now = useClock(30_000);
  // 行/泳道吃分钟取整的时钟（LESSONS：时钟 props 会打穿 memo）：它们的标签全是分钟粒度，
  // mm:ss 是 LiveTimer/SnoozeCountdown 自走表不走这个 prop。取整后一半的 tick 不再全行重渲染。
  const rowNow = Math.floor(now / 60_000) * 60_000;
  // 方案 A: the two-column board only for the default grouped view on a wide layout (archive, 列表, 按最近活动 stay single-column).
  const columnsMode = sessionColumnsLayout({ archiveMode, compact, sort, view });
  const columnsRef = useRef<SessionColumnsHandle>(null);
  // Arrival entrances reset when any filter changes: revealed threads are reveals, not new messages (审美定稿).
  const resetKey = useMemo(() => [query, status, readFilter, focus, showSnoozed, workspace, project, checkout, provider, sessionScope, range].join("|"), [query, status, readFilter, focus, showSnoozed, workspace, project, checkout, provider, sessionScope, range]);
  const observing = tab === "analytics" && dimension === "observed";
  // Statistics are read only while 看板 / 明细 / 横评 show them.
  // Empty session detail reuses 看板 Hero + 实时流速 until a home-panel preference exists; with the board's
  // drawer covering it, the Hero stays mounted underneath and keeps its data fresh for the close.
  const emptyDetailLive = !archiveMode && tab === "agents" && (!selectedId || columnsMode);
  const statsTab = !archiveMode && (tab === "board" || tab === "compare" || (tab === "analytics" && !observing) || emptyDetailLive);
  const stats = useStats(host.id, { range, project: project === "all" ? undefined : project }, statsTab);
  const [liveWindow, setLiveWindow] = useState<30 | 60>(30);
  const tokenTab = !archiveMode && tab === "tokens";
  // 看板 / empty detail show today's tokens as a shortcut into the Token view.
  const tokens = useTokens(host.id, { range, project: project === "all" ? undefined : project }, tokenTab || (!archiveMode && tab === "board") || emptyDetailLive), tokenLive = useTokenLive(host.id, tokenTab || emptyDetailLive, "full", liveWindow);
  // 额度 on the Token page, 看板, and the empty detail hero.
  const quota = useQuota(host.id, !archiveMode && (tokenTab || tab === "board" || emptyDetailLive));
  // 每轮小结 on the session rows (only while the list shows; the archive has none).
  const recaps = useRecaps(host.id, !archiveMode && tab === "agents"), recapMap = recaps.data?.enabled ? recaps.data.byAgent : undefined;
  // 代办 tab (2.21): the open count (未完结) feeds the tab chip; the query shares the board's cache and revision short-circuit.
  const todos = useTodos();
  const todoOpenCount = useMemo(() => todos.data?.mode === "full" ? todos.data.todos.filter(entry => entry.status === "backlog" || entry.status === "ready").length : 0, [todos.data]);
  const boardTodos = useMemo(() => todos.data?.mode === "full" ? todosByAgentId(todos.data.todos) : new Map(), [todos.data]);
  // Running rows show their live output speed; read only while the session list shows something running.
  const runningCount = useMemo(() => data.agents.filter(agent => agent.status === "running" && !agent.archivedAt).length + (background?.agents.length ?? 0), [data.agents, background]);
  const rowLive = useTokenLive(host.id, !archiveMode && tab === "agents" && runningCount > 0, "agents");
  // Todo progress of running turns and the host's notes (the one-line reasons), read while something runs or waits for you.
  const liveWanted = useMemo(() => !archiveMode && data.agents.some(agent => !agent.archivedAt && (agent.status === "running" || agent.requiresAttention === true || agent.pendingPermissionCount > 0)), [archiveMode, data.agents]);
  const liveExtras = useLiveExtras(host.id, liveWanted);
  // Heartbeats that will wake an Agent: 「22:35 唤醒」 on its row and a card in its detail (opus-B8).
  const heartbeats = useHeartbeats(host.id, tab === "agents" || tab === "activity" || !!selectedId), checkHeartbeats = useHeartbeatCheck(host.id);
  // A whole-turn row's rate is an arrival rate, never shown as the row's tok/s pill.
  const rates = useMemo(() => sessionOutputRates(rowLive.data?.agents ?? []), [rowLive.data]);
  useEffect(() => { setWorkspace(workspaceId ?? "all"); }, [workspaceId]);
  useEffect(() => { onAnalyticsVisible?.(observing); }, [observing, onAnalyticsVisible]);
  const syncedView: ViewPreferences = useMemo(() => ({ query: "", status, readFilter, workspace, project, checkout, provider, range, sessionScope, view, sort, expanded: [...expanded], scrollOffset: 0, focus }), [status, readFilter, workspace, project, checkout, provider, range, sessionScope, view, sort, expanded, focus]);
  const currentView: ViewPreferences = useMemo(() => ({ ...syncedView, query }), [syncedView, query]);
  const withScroll = (next: ViewPreferences): ViewPreferences => ({ ...next, scrollOffset: Math.round(scrollOffset.current) });
  // Applying a view restores the local fields; only an explicit bookmark/saved view also restores the two global
  // dimensions (显式应用书签才恢复项目与时间). The automatic hydration never rewrites them (restoreScope = false).
  const applyView = (next: ViewPreferences, restoreScroll = false, restoreScope = true) => { setBranch("all"); setQuery(next.query); setStatus(next.status); setReadFilter(next.readFilter); setWorkspace(workspaceId ?? next.workspace); setCheckout(next.checkout); setProvider(next.provider); setSessionScope(next.sessionScope); setView(next.view); setSort(next.sort); setExpanded(new Set(next.expanded)); setFocus(next.focus ?? "all"); if (restoreScope) changeScope({ project: next.project, range: next.range }); pendingScroll.current = restoreScroll ? next.scrollOffset : 0; };
  useEffect(() => { hydrated.current = false; }, [viewStorageKey]);
  useEffect(() => { if (!preferences.snapshot || hydrated.current) return; applyView({ ...preferences.snapshot.view, query: sessionQueries.get(viewStorageKey) ?? "" }, false, false); hydrated.current = true; }, [preferences.snapshot]);
  useEffect(() => { if (!hydrated.current) return; if (query) sessionQueries.set(viewStorageKey, query); else sessionQueries.delete(viewStorageKey); }, [query, viewStorageKey]);
  useEffect(() => { if (!hydrated.current) return; const timer = setTimeout(() => { void preferences.saveView(withScroll(syncedView)).catch(() => {}); }, 650); return () => clearTimeout(timer); }, [syncedView, preferences.saveView]);
  useEffect(() => () => { if (scrollSave.current) clearTimeout(scrollSave.current); }, []);
  const snoozes = preferences.snapshot?.snoozes ?? noSnoozes;
  // Analysis sessions the observatory starts itself (智能分析 runners) are reached from their reports, not listed as work.
  const loadedAgents = useMemo(() => {
    const receipts = new Map(readReceipts?.map(item => [item.agentId, item])), origins = new Map(archiveOrigins?.map(item => [item.agentId, item]));
    const unreads = new Map(unreadMarks?.map(item => [item.agentId, item])), workflow = new Map(workflowEntries?.map(item => [item.agentId, item]));
    return applyLiveExtras(enrichAgents(data.agents.filter(agent => agent.labels["observatory.role"] !== "insight"), telemetry, background), liveExtras.data?.agents).map(agent => {
      const enriched = applyReadReceipt(applyArchiveReadOrigin(agent, origins.get(agent.id)), receipts.get(agent.id), unreads.get(agent.id));
      const entry = workflow.get(agent.id);
      return withWorkflow(enriched, workflowEntries ? entry ?? null : undefined);
    });
  }, [data.agents, telemetry, background, workflowEntries, readReceipts, archiveOrigins, unreadMarks, liveExtras.data]);
  // 卡片血脉行 (shared/lineage ancestorsOf): every card's direct-ancestor chain. The edge map is the backfill scan's
  // recovered forks — useLineage already polls at the dashboard root and its revision short-circuit read is cheap.
  const lineageEdges = useMemo(() => forkEdgeMap(lineage?.edges ?? []), [lineage?.edges]);
  const ancestorMap = useMemo(() => {
    const byId = new Map(loadedAgents.map(agent => [agent.id, agent]));
    const map = new Map<string, LineageAncestor[]>();
    for (const agent of loadedAgents) {
      const chain = ancestorsOf(agent.id, byId, lineageEdges);
      if (chain.length) map.set(agent.id, chain);
    }
    return map;
  }, [loadedAgents, lineageEdges]);
  const agents = useMemo(() => loadedAgents.filter(agent => archiveMode ? !!agent.archivedAt : !agent.archivedAt), [loadedAgents, archiveMode]);
  // Range, snooze and event-window filters change only at exact boundaries; between them the
  // derived lists keep their identity while displayed relative times still tick with `now`.
  const filterClock = useRef<{ at: number; until: number; agents: AgentRecord[]; range: TimeRange; snoozes: readonly CompletionSnooze[]; events?: TelemetrySnapshot["events"] } | null>(null);
  const clock = filterClock.current;
  if (!clock || clock.agents !== agents || clock.range !== range || clock.snoozes !== snoozes || clock.events !== telemetry?.events || now >= clock.until) {
    filterClock.current = { at: now, agents, range, snoozes, events: telemetry?.events, until: Math.min(nextRangeChange(agents, range, now), nextSnoozeExpiry(snoozes, now),
      nextWindowExit((telemetry?.events ?? []).map(event => Date.parse(event.at)), range, now)) };
  }
  const filterNow = filterClock.current!.at;
  const ranged = useMemo(() => agents.filter(agent => withinRange(agent, range, filterNow)), [agents, range, filterNow]);
  const inPlace = useCallback((agent: AgentRecord) => (checkout === "all" || checkoutKey(agent) === checkout) && (project === "all" || projectKey(agent) === project) && (!workspaceId || agent.workspaceId === workspaceId) && (workspace === "all" || agent.workspaceId === workspace) && (provider === "all" || agent.provider === provider) && (branch === "all" || (agent.branch || checkoutName(agent)) === branch), [checkout, project, workspaceId, workspace, provider, branch]);
  const harvestScope = useMemo(() => ranged.filter(inPlace), [ranged, inPlace]);
  const scoped = useMemo(() => harvestScope.filter(agent => sessionScope === "all" || (sessionScope === "history" ? !!agent.archivedAt || filed(agent) : !agent.archivedAt && !filed(agent))), [harvestScope, sessionScope]);
  // 已归档 tab 常驻计数: 与归档页 scoped 同一套筛选 (range/位置/sessionScope) 打在 archived 子集上, 数据本就在目录里 (includeArchived), 零额外请求; 点进归档页 scoped.length 与它一致.
  const archivedCount = useMemo(() => loadedAgents.reduce((n, agent) => n + (agent.archivedAt && withinRange(agent, range, filterNow) && inPlace(agent) && sessionScope !== "current" ? 1 : 0), 0), [loadedAgents, range, filterNow, inPlace, sessionScope]);
  // Project candidates follow the loaded directory (active + archived, every time range), never the current tab,
  // local filters or time window; counts are loaded-session counts (the sheet says so), not lifetime statistics.
  const scopeAgents = useMemo(() => loadedAgents.filter(agent => !workspaceId || agent.workspaceId === workspaceId), [loadedAgents, workspaceId]);
  const projectNames = useRef(new Map<string, string>());
  const projects = useMemo(() => { const found = new Map<string, { id: string; name: string; count: number }>(); for (const agent of scopeAgents) { const key = projectKey(agent); const entry = found.get(key) ?? { id: key, name: agent.projectName, count: 0 }; entry.count++; projectNames.current.set(key, agent.projectName); found.set(key, entry); } return [...found.values()].sort((a, b) => a.name.localeCompare(b.name)); }, [scopeAgents]);
  // tab 标题前缀: 筛选了项目 → 项目名（resident 包装层拼成「项目名 | 观测台」写 document.title）；卸载时清掉，别污染别的 screen。
  useEffect(() => { tabTitle?.set(project === "all" ? null : projects.find(entry => entry.id === project)?.name ?? null); return () => tabTitle?.set(null); }, [tabTitle, project, projects]);
  // 级联筛选选项（检出 / 工作区 / provider）：候选跟随其它已选维度——选了项目只列该项目里出现过的
  // 检出与工作区，选了工作区再收窄检出；按最近活动排序、封顶 CASCADE_CAP（超出给「还有 N 项」提示），
  // 当前已选值保证始终在列表里。项目表保持全局（顶栏项目表共用，见 scopeAgents 注释）。
  const cascadePool = useCallback((except: "workspace" | "checkout" | "provider") => agents.filter(a =>
    (!workspaceId || a.workspaceId === workspaceId) &&
    (project === "all" || projectKey(a) === project) &&
    (except === "workspace" || workspace === "all" || a.workspaceId === workspace) &&
    (except === "checkout" || checkout === "all" || checkoutKey(a) === checkout) &&
    (except === "provider" || provider === "all" || a.provider === provider)), [agents, workspaceId, project, workspace, checkout, provider]);
  const [workspaces, moreWorkspaces] = useMemo(() => {
    const found = new Map<string, { name: string; folder: string }>();
    for (const agent of agents) if (agent.workspaceId && !found.has(agent.workspaceId)) { const folder = agent.cwd?.split("/").filter(Boolean).pop() || t("coreDashboard.workspace"); found.set(agent.workspaceId, { name: agent.workspaceName || folder, folder }); }
    const repeated = new Set([...found.values()].map(item => item.name).filter((name, index, names) => names.indexOf(name) !== index));
    const label = (id: string) => { const item = found.get(id); return item ? (repeated.has(item.name) ? t("coreDashboard.message", { value1: item.name, value2: item.folder }) : item.name) : id; };
    const at = new Map<string, number>();
    for (const agent of cascadePool("workspace")) if (agent.workspaceId) at.set(agent.workspaceId, Math.max(at.get(agent.workspaceId) ?? 0, historyActivityTimestamp(agent) ?? 0));
    const ranked = [...at.entries()].sort((x, y) => y[1] - x[1] || label(x[0]).localeCompare(label(y[0]))).map(([id]) => [id, label(id)] as const);
    const visible = ranked.slice(0, CASCADE_CAP);
    // Workspaces may share a title; the folder tells them apart.
    if (workspace !== "all" && !visible.some(([id]) => id === workspace)) visible.push([workspace, label(workspace)]);
    return [visible, Math.max(0, ranked.length - CASCADE_CAP)] as const;
  }, [agents, cascadePool, workspace]);
  const [checkouts, moreCheckouts] = useMemo(() => {
    const at = new Map<string, { label: string; at: number }>();
    for (const agent of cascadePool("checkout")) { const id = checkoutKey(agent); const stamp = historyActivityTimestamp(agent) ?? 0; const cur = at.get(id); if (cur) cur.at = Math.max(cur.at, stamp); else at.set(id, { label: checkoutName(agent), at: stamp }); }
    const ranked = [...at.entries()].sort((x, y) => y[1].at - x[1].at || x[1].label.localeCompare(y[1].label)).map(([id, v]) => [id, v.label] as const);
    const visible = ranked.slice(0, CASCADE_CAP);
    if (checkout !== "all" && !visible.some(([id]) => id === checkout)) { const sel = agents.find(a => checkoutKey(a) === checkout); if (sel) visible.push([checkout, checkoutName(sel)]); }
    return [visible, Math.max(0, ranked.length - CASCADE_CAP)] as const;
  }, [agents, cascadePool, checkout]);
  const [providers, moreProviders] = useMemo(() => {
    const ranked = [...new Set(cascadePool("provider").map(a => a.provider))].sort((a, b) => a.localeCompare(b));
    const visible = ranked.slice(0, CASCADE_CAP);
    if (provider !== "all" && !visible.includes(provider)) visible.push(provider);
    return [visible, Math.max(0, ranked.length - CASCADE_CAP)] as const;
  }, [cascadePool, provider]);
  const snoozedAt = useCallback((agent: AgentRecord) => isCompletionSnoozed(agent, snoozes, filterNow), [snoozes, filterNow]);
  // Host-wide settings (shared with the sidebar badge): child Agents' results count only when asked to (opus-F15).
  const settings = preferences.snapshot?.settings ?? defaultObservatorySettings;
  // 使用习惯 (2.19): the host's `habits` setting, defaults until it is read.
  const habitStore = useSettings(habitsSettings);
  const habits = habitStore.status === "ready" ? habitStore.values : HABITS_DEFAULTS;
  /** The explicit global reset (顶栏): back to 全部项目 + the habits' default time. Local filters stay untouched. */
  const resetScope = () => { changeScope({ project: "all", range: habits.defaultRange }); setWorkspace(workspaceId ?? "all"); setCheckout("all"); };
  // 首页右侧布局 (组件注册表): the enabled widget ids, unknown ids dropped, registry order.
  const homeWidgets = useMemo(() => normalizeHomeWidgets(habits.homeWidgets), [habits.homeWidgets]);
  // 显示后台工作区, host-wide like the badge's: once the settings are read, the page reads the directory they ask for.
  const settingsKnown = !!preferences.snapshot, backgroundWorkspaces = settings.backgroundWorkspaces === true;
  useEffect(() => { if (settingsKnown) onBackgroundWorkspaces?.(backgroundWorkspaces); }, [settingsKnown, backgroundWorkspaces, onBackgroundWorkspaces]);
  const attentionOf = useCallback((agent: AgentRecord) => needsAttention(agent, snoozedAt(agent), { childCompletions: settings.childCompletions }), [snoozedAt, settings.childCompletions]);
  // This host's rows are the board's own (its 需要处理 rule, snoozes included); other hosts' are what Paseo reports there.
  const allHosts = useMemo(() => hostsShown ? buildAllHosts({ self: { serverId: host.id, label: host.label }, hosts: hostList, remote: otherHostsData.remote, options: { childCompletions: settings.childCompletions },
    local: { agents, loading: data.loading, error: data.error, truncated: data.truncated, attention: attentionOf } }) : null,
  [hostsShown, host.id, host.label, hostList, otherHostsData.remote, settings.childCompletions, agents, data.loading, data.error, data.truncated, attentionOf]);
  // 待回复 counts the Agents waiting on your answer to a question; 待审批 the ones waiting on a permission or plan (opus-F12).
  const liveTally = useCallback((list: readonly AgentRecord[]) => { let attention = 0, approvals = 0, running = 0, unread = 0, snoozed = 0, idle = 0; for (const agent of list) { if (attentionOf(agent)) attention++; const waiting = agent.archivedAt ? null : waitingKind(agent); if (waiting && waiting !== "question") approvals++; if (matchesStatus(agent.status, "running")) running++; if (!agent.archivedAt && (waiting === "question" || (agent.status === "idle" && !agent.pendingPermissionCount))) idle++; if (isUnreadCompletion(agent)) { if (heldBySnooze(agent, snoozedAt(agent))) snoozed++; else unread++; } } return { attention, approvals, running, unread, snoozed, idle }; }, [attentionOf, snoozedAt]);
  const counts = useMemo(() => liveTally(harvestScope), [harvestScope, liveTally]);
  // v2 批量标记（规格 §4.2）：还没有任何人工决定、也不在待我处理认领里的顶层会话，先按已读显示（不写记录）。
  // 这里提供一次性批量落决定：范围就是当前看板范围，逐个按现行事件指纹确认——失败的会话留待重试。
  const decide = useRpc(setWorkflowDecision);
  const markUnread = useRpc(markCompletionUnread);
  const cache = useQueryClient();
  const invalidateAttention = useInvalidateAttention();
  const undecided = useMemo(() => scoped.filter(agent => !agent.parentAgentId && !agent.archivedAt && canFileWorkflowBatch(agent) && !hasWorkflowDecision(agent) && !hasPendingClaim(agent)), [scoped]);
  const markingAll = useRef(false);
  const holdAllUndecided = useCallback(async () => {
    if (!undecided.length || markingAll.current) return;
    markingAll.current = true;
    try {
      const results = await Promise.allSettled(undecided.map(agent => decide({ agentId: agent.id, readToken: workflowToken(agent) })));
      const failed = results.filter(item => item.status === "rejected").length;
      if (failed) toast.error(t("secondarySessionColumns.markUndecidedFailed", { count: failed }));
      else toast.show(t("secondarySessionColumns.markUndecidedDone", { count: undecided.length }), { variant: "success" });
    } finally { markingAll.current = false; }
  }, [decide, toast, undecided]);
  // 看板's live pills open the list with every time range: they count the same way over the same Agents (opus-F14).
  // The Hero's live chips follow the same global project as the snapshot beside them: a number and the list it opens
  // must cover the same sessions.
  const boardCounts = useMemo(() => liveTally(agents.filter(agent => (!workspaceId || agent.workspaceId === workspaceId) && (project === "all" || projectKey(agent) === project))), [agents, workspaceId, project, liveTally]);
  // 筛选条左侧的执行中项目条: host-visible unarchived sessions only (the boardCounts scope), never cut by the
  // current filters — the counts are "what is running", whatever the list below shows. A project stays visible
  // while it has running sessions (historyActivityTimestamp cannot age one out) or its last activity is within
  // 7 hours; the branch breakdown counts running sessions only.
  const runningProjects = useMemo(() => {
    const found = new Map<string, { key: string; name: string; count: number; attention: number; last: number; branches: Map<string, number>; attentionBranches: Map<string, number> }>();
    for (const agent of loadedAgents) {
      if (agent.archivedAt || (workspaceId && agent.workspaceId !== workspaceId)) continue;
      const key = projectKey(agent);
      const entry = found.get(key) ?? { key, name: agent.projectName, count: 0, attention: 0, last: 0, branches: new Map<string, number>(), attentionBranches: new Map<string, number>() };
      entry.last = Math.max(entry.last, historyActivityTimestamp(agent) ?? 0);
      const branch = agent.branch || checkoutName(agent);
      if (matchesStatus(agent.status, "running")) {
        entry.count++;
        entry.branches.set(branch, (entry.branches.get(branch) ?? 0) + 1);
      }
      if (attentionOf(agent)) {
        entry.attention++;
        entry.attentionBranches.set(branch, (entry.attentionBranches.get(branch) ?? 0) + 1);
      }
      found.set(key, entry);
    }
    const pack = (branches: Map<string, number>) => [...branches].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count);
    return [...found.values()].filter(item => item.count > 0 || item.attention > 0 || now - item.last <= RUNNING_WINDOW_MS).sort((a, b) => b.last - a.last)
      .map(({ key, name, count, attention, last, branches, attentionBranches }) => ({
        key, name, count, attention, lastActiveAt: last, branches: pack(branches), attentionBranches: pack(attentionBranches),
      }));
  }, [loadedAgents, workspaceId, now, attentionOf]);
  // Search and state filters reveal matching descendants (see buildDashboardRows); place filters keep the tree as is.
  const revealing = !!query.trim() || status !== "all" || readFilter !== "all" || focus !== "all";
  const filtered = revealing || workspace !== (workspaceId ?? "all") || project !== "all" || checkout !== "all" || provider !== "all" || sessionScope !== "all" || branch !== "all";
  // The 未读 list leaves out what the 未读 chip counts as 稍后, by the same rule: a stop not seen yet is never held back (P3-1).
  const { rows } = useMemo(() => buildDashboardRows(scoped.filter(agent => readFilter !== "unread" || showSnoozed || !heldBySnooze(agent, snoozedAt(agent))), { query, status, view, sort, expanded, readFilter, focus: focus === "attention" ? attentionOf : undefined }), [scoped, query, status, view, sort, expanded, readFilter, showSnoozed, snoozedAt, focus, attentionOf]);
  const { items, columns } = useMemo(() => {
    const grouped = sort === "attention" && !archiveMode;
    // 卡片顺序写死「最新的在上面」：待我处理和暂存箱两列都按各自顶级线程的最近活动排（执行中列保持原状）。
    // 手机单列把「执行中」提到「待我处理」上面（正在跑的先看）；桌面泳道顺序不动。
    const laneOrder = compact ? { running: 0, attention: 1, recent: 2 } as const : { attention: 0, running: 1, recent: 2 } as const;
    const sections = grouped ? groupDashboardRows(rows, attentionOf, snoozedAt).map(section => section.group === "running" ? section : sectionOrderByActivity(section)).sort((a, b) => laneOrder[a.group] - laneOrder[b.group]) : [{ group: "recent" as const, rows, threads: 0 }];
    // A collapsed thread in 需要处理 for its descendants says why on its parent row (P3-3); unread ones not counted there show apart.
    const toItem = (row: DashboardRow): SessionRowItem => {
      const thread = row.node.children.length ? threadAttention(row.node, attentionOf) : null;
      const snoozed = snoozedAt(row.node.agent);
      return { kind: "row", key: row.node.agent.id, row, childUnread: thread?.unread ?? 0, childAttention: thread?.count ?? 0, childPhase: thread?.phase ?? null,
        childRunning: row.node.children.length ? countRunningDescendants(row) : 0, snoozed, snoozeUntil: snoozed ? activeSnoozeUntil(row.node.agent, snoozes, filterNow) : null };
    };
    if (columnsMode) {
      // 「最近」单独一列时整列可滚动（FlatList 虚拟化），折叠条数只约束折叠形态。
      const buckets = dashboardColumns(sections, habits.recentColumn ? Number.POSITIVE_INFINITY : habits.recentThreads);
      return { items: [] as SessionItem[], columns: {
        attention: buckets.attention.rows.map(toItem), running: buckets.running.rows.map(toItem), recent: buckets.recent.rows.map(toItem),
        threads: { attention: buckets.attention.threads, running: buckets.running.threads, recent: buckets.recent.threads }, recentHidden: buckets.recentHidden } };
    }
    const items: SessionItem[] = [];
    for (const section of sections) {
      if (grouped) items.push({ kind: "section", key: `section:${section.group}`, group: section.group, title: groupTitles[section.group], count: section.threads });
      for (const row of section.rows) items.push(toItem(row));
    }
    return { items, columns: null };
  }, [rows, sort, archiveMode, columnsMode, compact, attentionOf, snoozedAt, habits.recentThreads, habits.recentColumn]);
  // The board's columns scroll on their own; the single-column offset memory only applies to SessionList.
  useEffect(() => { if (columnsMode) { pendingScroll.current = null; return; } if (pendingScroll.current === null || !items.length) return; const offset = pendingScroll.current; pendingScroll.current = null; scrollOffset.current = offset; if (offset > 0) setTimeout(() => list.current?.scrollToOffset({ offset, animated: false }), 0); }, [items.length, columnsMode]);
  // Detail selection reads the full directory, not the tab's list: 血脉 jumps land on archived ancestors and the
  // drawer shows them right here (the archives tab proves the drawer handles archived sessions).
  const selected = selectedId ? loadedAgents.find(agent => agent.id === selectedId) : undefined;
  const eventAgents = useMemo(() => scoped.filter(agent => matchesAgentStatus(agent, status) && (readFilter === "all" || (readFilter === "read" ? filed(agent) : isUnreadCompletion(agent))) && (focus === "all" || attentionOf(agent))), [scoped, status, readFilter, focus, attentionOf]);
  const scopeIds = useMemo(() => new Set(eventAgents.map(agent => agent.id)), [eventAgents]);
  // Provider subagents only: a Paseo child's work shows on the child's own lane, never double-counted on the parent.
  const subs = useMemo(() => { const map = new Map<string, string>(); for (const entry of background?.agents ?? []) if (entry.running > 0 && entry.since) map.set(entry.agentId, entry.since); return map; }, [background]);
  const eventSince = range === "all" ? -Infinity : filterNow - rangeSpanDays(range) * 86400_000;
  const events = useMemo(() => (telemetry?.events ?? []).filter(event => scopeIds.has(event.agentId) && Date.parse(event.at) >= eventSince), [telemetry, scopeIds, eventSince]);
  // Clearing filters cannot reveal deleted/archived Agents or leave a workspace-scoped page and its time range.
  const availableEventAgents = useMemo(() => new Set(ranged.filter(agent => !workspaceId || agent.workspaceId === workspaceId).map(agent => agent.id)), [ranged, workspaceId]);
  const hiddenEvents = useMemo(() => hiddenEventCount(telemetry?.events ?? [], events, eventSince, availableEventAgents), [telemetry, events, eventSince, availableEventAgents]);
  const signals = useMemo(() => { const labels = new Map<string, string>(); for (const signal of decisionSignals(agents, telemetry?.events ?? [], now)) { if (signal.kind === "quiet") labels.set(signal.agentId, t("coreDashboard.noRecentUpdates")); else if (signal.kind === "repeated_failure") labels.set(signal.agentId, t("coreDashboard.failedTimes", { value1: signal.count })); } return labels; }, [agents, telemetry, now]);
  const toggle = useCallback((id: string) => setExpanded(previous => { const next = new Set(previous); next.has(id) ? next.delete(id) : next.add(id); return next; }), []);
  async function exportSnapshot() {
    try { await copyText(JSON.stringify({ exportedAt: new Date().toISOString(), host: host.label, agents: scoped, observation: telemetry ? { startedAt: telemetry.startedAt, agents: telemetry.agents.filter(item => scopeIds.has(item.agentId)) } : null }, null, 2)); toast.show(t("coreDashboard.observationSnapshotCopied"), { variant: "success" }); }
    catch { toast.error(t("coreDashboard.couldNotCopyCheckClipboardPermissionsAnd")); }
  }
  const onScrollEnd = (offset: number) => {
    const moved = Math.abs(offset - scrollOffset.current) > 40; scrollOffset.current = offset;
    if (!moved || !hydrated.current) return;
    if (scrollSave.current) clearTimeout(scrollSave.current);
    scrollSave.current = setTimeout(() => { void preferences.saveView(withScroll(syncedView)).catch(() => {}); }, 1500);
  };
  // 局部重置只清局部: the global project/time are the toolbar's business (局部「清除/重置」不碰顶栏两维).
  function resetFilters() { setReadFilter("all"); setQuery(""); setStatus("all"); setFocus("all"); setShowSnoozed(false); setWorkspace(workspaceId ?? "all"); setProvider("all"); setSessionScope("all"); setCheckout("all"); setBranch("all"); }
  function selectAgent(agentId: string) {
    const agent = agents.find(candidate => candidate.id === agentId);
    if (agent) {
      if (!harvestQueue.length && isUnreadCompletion(agent) && !stopUnseen(agent)) { const queue = harvestScope.filter(item => isUnreadCompletion(item) && !stopUnseen(item) && !isCompletionSnoozed(item, snoozes, Date.now())).map(item => ({ id: item.id, token: knownCompletionAt(item)! })); setHarvestQueue(queue); setQueuePosition(Math.max(0, queue.findIndex(item => item.id === agentId))); }
      setSelectedId(agentId); return;
    }
    // 血脉/卡片祖先跳转: a loaded session outside the current tab's list (archived, other range) still has its record —
    // open the detail drawer for it instead of bouncing to the host's own conversation page.
    if (loadedAgents.some(candidate => candidate.id === agentId)) { setSelectedId(agentId); return; }
    setSelectedId(null);
    if (!navigation?.openAgent) { toast.error(t("coreDashboard.thisAgentIsNotInTheCurrent")); return; }
    try { Promise.resolve(navigation.openAgent({ agentId })).catch(error => toast.error(t("coreDashboard.couldNotOpenSession", { value1: error instanceof Error ? error.message : t("coreDashboard.tryAgainLater") }))); }
    catch (error) { toast.error(t("coreDashboard.couldNotOpenSession", { value1: error instanceof Error ? error.message : t("coreDashboard.tryAgainLater") })); }
  }
  const changeTab = (next: DashboardTab) => {
    if ((tab === "archives") !== (next === "archives")) { setSelectedId(null); setHarvestQueue([]); setEvidenceTarget(null); }
    setTab(next);
  };
  // 观测排名跳转: explicitly selecting a project keeps the global time (点项目排名保留时间, no implicit setRange).
  function selectProject(projectId: string) {
    setReadFilter("all"); setFocus("all"); setSessionScope("all"); setQuery(""); setStatus("all"); setProvider("all");
    setSelectedId(null); changeProject(projectId); changeTab("agents");
  }
  const selectRef = useRef(selectAgent);
  selectRef.current = selectAgent;
  const selectRow = useCallback((agentId: string) => selectRef.current(agentId), []);
  // 预览卡片右键 (web): the board's context menu — 打开会话 / 更改标题 / 稍后处理 / 归档.
  const [cardMenu, setCardMenu] = useState<{ id: string; at: WindowPoint | null } | null>(null);
  /* ---- 方向键导航（better-paseo board/navigation.ts 移植）：焦点就是选中卡的高亮，抽屉内容跟着翻。
     上下在列内移动、左右跨列（空列不进 lane 列表；折叠列排除）。
     列表模式单列可见行：左右不动，上下跟着列表滚（scrollToIndex 自带）。 ---- */
  // 泳道折叠的 source of truth：同时驱动板宽（折叠列收缩、邻列定宽、腾出的宽给详情半区）、导航跳过和 SessionColumns。
  // 设备级 localStorage（client/folded-columns）——刷新后仍按上次折叠。
  const [foldedColumns, setFoldedColumns] = useState<ReadonlySet<FoldedColumn>>(readFoldedColumns);
  const toggleColumn = useCallback((group: FoldedColumn) => setFoldedColumns(current => {
    const next = new Set(current);
    if (next.has(group)) next.delete(group); else next.add(group);
    writeFoldedColumns(next);
    return next;
  }), []);
  const navigable = useMemo(() => {
    if (columns) {
      type LaneGroup = "running" | "attention" | "recent";
      const all: { ids: string[]; group: LaneGroup }[] = [
        { group: "running", ids: columns.running.filter(item => item.row.depth === 0).map(item => item.row.node.agent.id) },
        { group: "attention", ids: columns.attention.filter(item => item.row.depth === 0).map(item => item.row.node.agent.id) },
        // 折叠形态的暂存箱在 attention 列尾，方向键不下来（仍可点）；单独成列时才是一条泳道。
        ...(habits.recentColumn ? [{ group: "recent" as const, ids: columns.recent.map(item => item.row.node.agent.id) }] : []),
      ];
      const lanes: { ids: string[] }[] = all.filter((lane): lane is { ids: string[]; group: LaneGroup } => lane.ids.length > 0 && !foldedColumns.has(lane.group));
      return { lanes, ids: lanes.flatMap(lane => lane.ids), offset: 0 };
    }
    const ids = items.filter(item => item.kind === "row").map(item => item.key);
    return { lanes: [{ ids }], ids, offset: items.findIndex(item => item.kind === "row") };
  }, [columns, items, foldedColumns, habits.recentColumn]);
  const navRef = useRef(navigable);
  navRef.current = navigable;
  // 焦点失效时的回退落点：每次渲染记下当前选中卡的位置；卡被筛掉/归档后 locate 落空，保留旧位置供夹紧。
  const lastNavRef = useRef<NavPosition | null>(null);
  const navSpot = locate(navigable.lanes, selectedId);
  if (navSpot) lastNavRef.current = navSpot;
  // 详情聚焦模式：卡片上的第一次 Enter 把右侧详情圈进聚焦环（DetailDrawer navFocus），此后方向键在卡内
  // 翻页而不再翻卡；Esc 退环回到看板导航。换卡/关抽屉/换 tab 一律自动退环。
  const [detailNav, setDetailNav] = useState(false);
  const detailNavRef = useRef(false);
  useEffect(() => { detailNavRef.current = false; setDetailNav(false); }, [selectedId, tab]);
  // 继续处理：回复发送成功后选区落到「回车之前」的下一张卡。必须在 Enter 按下的那一刻记下下一张——
  // 发送会把卡片换列（空闲→执行中），等 onReplied 回来泳道顺序已经变了，再算就指到别处。
  const advanceRef = useRef<string | null>(null);
  useEffect(() => { advanceRef.current = null; }, [selectedId]);
  const selectionRef = useRef<{ id: string | null; open: boolean; sessions: boolean }>({ id: null, open: false, sessions: true });
  // open 的 cardMenu 用 .at 判：菜单关掉后 cardMenu 故意残留（WorkflowCardMenu 注释：保住 tag 编辑器），
  // 但 point 已是 null——若按整个对象判真，右键一次之后 selectionRef.open 永远 true，键盘导航全死。
  selectionRef.current = { id: selectedId, open: !!sheet || helpOpen || quickChatOpen || menuOpen || !!cardMenu?.at, sessions: (tab === "agents" || tab === "archives") && !compact };
  const applyRef = useRef<(id: string) => void>(() => {});
  applyRef.current = (id: string) => {
    selectRow(id);
    // 焦点常驻抽屉回复框（换卡 InlineReply autoFocus，打开即输入）——翻卡不抢焦点；
    // 列板滚动跟随走 scrollIntoView（不聚焦），列表走 scrollToIndex。
    if (columnsMode) { requestAnimationFrame(() => columnsRef.current?.revealRow(id)); return; }
    const snapshot = navRef.current;
    const index = snapshot.ids.indexOf(id);
    if (snapshot.offset >= 0 && index >= 0) list.current?.scrollToIndex({ index: index + snapshot.offset, animated: true, viewPosition: 0.3 });
  };
  // 双击空格打开会话（焦点卡的「打开会话」，跟随新标签页配置）：打开逻辑与卡片菜单同款，经 ref 进 key handler。
  const openFocusedRef = useRef<(id: string) => void>(() => {});
  // 详情键盘操作面板（详情聚焦态第二次 Enter 调出）：ref 进 key handler 触发；开合态挡看板自己的键。
  const detailHandleRef = useRef<AgentDetailHandle>(null);
  const actionsMenuOpenRef = useRef(false);
  openFocusedRef.current = (id: string) => {
    if (habits.openInNewTab && openAgentInNewTab(id)) return;
    if (!navigation?.openAgent) { selectRow(id); return; }
    try { Promise.resolve(navigation.openAgent({ agentId: id })).catch(error => toast.error(t("coreAgentDetail.couldNotOpenSession", { value1: error instanceof Error ? error.message : t("coreAgentDetail.tryAgainLater") }))); }
    catch (error) { toast.error(t("coreAgentDetail.couldNotOpenSession", { value1: error instanceof Error ? error.message : t("coreAgentDetail.tryAgainLater") })); }
  };
  const lastSpaceRef = useRef(0);
  // 清除筛选（Alt/⌥+Shift+C）：handler 只挂一次（依赖 columnsMode），经 ref 现读最新 resetFilters/resetScope。
  const resetFiltersRef = useRef(() => {});
  resetFiltersRef.current = resetFilters;
  const resetScopeRef = useRef(() => {});
  resetScopeRef.current = resetScope;
  const toastRef = useRef(toast);
  toastRef.current = toast;
  useEffect(() => {
    if (Platform.OS !== "web") return;
    const doc = (globalThis as { document?: DomDocument }).document;
    const body = (globalThis as { document?: { body?: unknown } }).document?.body;
    if (!doc) return;
    const onKey = (event: DomKeyEvent) => {
      // 宿主可能同时挂两份 surface（Esc 藏旧 + 快捷键开新）：不可见的这份永远不认领按键，
      // 让路给可见实例的键盘域——否则先注册的隐藏实例吞键，看板方向键全死。
      if (!visibleRef.current) return;
      const dir = ({ ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right", Home: "start", End: "end" } as Record<string, NavDir | undefined>)[event.key];
      const jumpAll = (event.ctrlKey || event.metaKey) && !event.altKey && (event.key === "Home" || event.key === "End");
      // 打开会话键（设置页可录制，默认 Space 双击）：每次按下现读存储，改动即时生效；裸键双击、带修饰键单击。
      const openChord = shortcutFromEvent(event, isShortcutMac(), false);
      const isOpen = openChord !== null && openChord === readOpenAgentShortcut();
      const clearChord = shortcutFromEvent(event, isShortcutMac());
      if (!dir && !isOpen && clearChord !== "Alt+Shift+KeyC" && event.key !== "Escape" && event.key !== "Enter" && event.key !== "/" && event.key !== "?"
        && event.key !== "r" && event.key !== "t") return;
      // Ctrl/⌘+Home/End 是全板首末跳转（APG grid）；Alt/⌥+Shift+U 清筛选；其余修饰键组合只归录制的会话键/系统。
      if ((event.metaKey || event.ctrlKey || event.altKey) && !isOpen && !jumpAll && clearChord !== "Alt+Shift+KeyC") return;
      // 清筛选是 BAB 手势合成的全局组合键，必须先于焦点/弹层守卫执行（⌥⇧C；别用 E/U/I/N——美式键盘的
      // ⌥ 死键字母，合成事件进组合输入态会被下面的守卫吞，⌥⇧U 就这么死的）——手势是刻意动作，一律清。
      if (clearChord === "Alt+Shift+KeyC") {
        event.preventDefault();
        event.stopImmediatePropagation();
        resetFiltersRef.current();
        resetScopeRef.current();
        return;
      }
      if (event.defaultPrevented || event.isComposing) return;
      const step = jumpAll ? (event.key === "Home" ? "first" : "last") : dir;
      // 详情键盘操作面板开着：↑↓/Enter 全归面板（ContextMenu 的捕获监听后注册后执行，这里必须
      // 无拦截早退——stopImmediatePropagation 会把键吞掉，面板就死了）。Esc 不在这里退：面板自己的
      // Popover 关闭先发生，关闭回调把本 ref 置 false，下一次 Esc 才退详情聚焦环。
      if (actionsMenuOpenRef.current && event.key !== "Escape") return;
      const now = selectionRef.current;
      if (!now.sessions || now.open) return; // 筛选/菜单弹着时键盘归它们
      // 宿主 Modal（改名/定时发送/tag 编辑，kit Sheet → 宿主 role=dialog）开着时键盘全归它——
      // 这些 Modal 不在 selectionRef.open 的账上，不挡住的话 Esc 会被下面的退环分支吃掉。
      if (visibleDialog()) return;
      const active = doc.activeElement;
      // 抽屉回复框是导航的常驻焦点（autoFocus）：空框方向键归看板、非空归光标（写一半要用 ↑↓ 改字）、
      // Esc 先退出输入回到看板；其他输入框/按钮（搜索/改名，用户主动聚焦）一律让路。
      const inReply = !!active && active.getAttribute?.("data-testid") === "inline-reply-input";
      // 回复框里的 Enter(+有字) 是发送：发送会把卡片换列，下一张必须此刻就记下（见 advanceRef 注释）。
      if (event.key === "Enter" && inReply && (active?.value ?? "") !== "" && !event.shiftKey) {
        const snapshot = navRef.current;
        advanceRef.current = snapshot.ids[snapshot.ids.indexOf(now.id ?? "") + 1] ?? null;
      }
      // 详情聚焦环开着时 Esc 先退环（回到看板导航态），之后才是原有档位：退输入 → 关抽屉。
      // 操作面板开着时它排在前面：这次 Esc 只关面板（Popover 原生关闭），不在这里退环。
      if (event.key === "Escape" && detailNavRef.current && !actionsMenuOpenRef.current) {
        event.preventDefault();
        event.stopImmediatePropagation();
        detailNavRef.current = false; setDetailNav(false);
        if (inReply) (active as unknown as { blur(): void }).blur();
        return;
      }
      // 搜索框里 Esc：清空查询并回到看板（"/" 闭环的另一半）；其余键都归输入框本身。
      const inSearch = !!active && active.getAttribute?.("data-testid") === "board-search-input";
      if (inSearch && event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        setQuery(""); setSearchOpen(false);
        (active as unknown as { blur(): void }).blur();
        return;
      }
      // 看板自己的卡片按钮不算「外来输入控件」：真实鼠标点卡后焦点常留在卡上（InlineReply autoFocus 被
      // 宿主定时器阻塞时抢不到——setTimeout violation 拖慢主线程的机器上必现），之前在这里整体让路，
      // 方向键全死、刷新才活。卡在本板泳道内 → 键盘导航照常接管（按钮上的空格/Enter 由下面分支处理）。
      // 泳道内的非卡按钮（折叠列头/卡菜单按钮）同理：点完留在原地时方向键也得活，不然点哪死哪。
      const inBoardArea = !!active && active !== body && !inReply && /^(BUTTON|DIV)$/.test(active.tagName)
        && !!active.closest?.('[data-testid="board-lanes"]');
      if (active && active !== body && !inReply && !inBoardArea && (active.isContentEditable || /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(active.tagName))) return;
      if (inReply && event.key === "Escape") { (active as unknown as { blur(): void }).blur(); return; }
      // "/" 聚焦搜索并全选查询词（GitHub/Linear/Trello 惯例）；回复框/输入框聚焦时照常打字。
      if (event.key === "/" && !inReply) {
        event.preventDefault();
        event.stopImmediatePropagation();
        // 只在本实例里找（宿主会同时挂多份 surface，doc.querySelector 会摸到隐藏实例的搜索框，
        // focus() 对 display:none 无声失败——和方向键死是同一类多实例问题）。隐藏实例键盘域根本
        // 不会执行到这里（visibleRef 守卫），所以 rootRef 里第一个搜索框就是自己的。
        const rootEl = (rootRef.current as unknown as { querySelector?(selectors: string): unknown } | null) ?? null;
        const field = (rootEl?.querySelector?.('[data-testid="board-search-input"]') ?? null) as { focus(options?: { preventScroll: boolean }): void; select?(): void } | null;
        if (field) { field.focus({ preventScroll: true }); field.select?.(); }
        return;
      }
      // ? 弹快捷键表（同上三家惯例；Shift+/ 即问号，布局里就是 "?" 键值）。
      if (event.key === "?" && !inReply) { event.preventDefault(); event.stopImmediatePropagation(); setHelpOpen(true); return; }
      // 打开焦点卡（裸键双击 350ms 窗口、组合键单击）：与方向键同一焦点域；回复框里有字时按键归光标。
      if (isOpen) {
        if (inReply && (active?.value ?? "") !== "") return;
        if (!now.id) return;
        event.preventDefault();
        event.stopImmediatePropagation(); // 不让 RN-web 的元素层收到（它会吞传播）
        if (event.repeat) { lastSpaceRef.current = 0; return; }
        const at = Date.now();
        if (!openChord!.includes("+") && at - lastSpaceRef.current > 350) { lastSpaceRef.current = at; return; }
        lastSpaceRef.current = 0;
        openFocusedRef.current(now.id);
        return;
      }
      const replyText = active?.value ?? "";
      // 卡片上的第一次 Enter：聚焦右侧详情（聚焦环可见）；打字后 Enter 是发送，归 inline-reply 的 onKeyPress。
      // 详情聚焦态的第二次 Enter：调出详情的纯操作面板（↑↓ 选择、Enter 执行、Esc 关面板）。
      if (event.key === "Enter") {
        if (!now.id || (inReply && replyText !== "")) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (detailNavRef.current) detailHandleRef.current?.openActionsMenu();
        else { detailNavRef.current = true; setDetailNav(true); }
        return;
      }
      if (!step || (inReply && replyText !== "") || actionsMenuOpenRef.current) return;
      event.preventDefault();
      event.stopImmediatePropagation(); // 不让 RN-web 的元素层收到（它会吞传播）
      if (detailNavRef.current) {
        // 详情聚焦：↑↓ 在卡内翻页（约一屏，平滑）；←→ 和首末跳转不动详情也不翻卡。
        if (step === "up" || step === "down") {
          const scroller = doc.querySelector('[data-testid="detail-scroller"]') as unknown as DomScroller | null;
          if (scroller) scroller.scrollBy({ top: (step === "down" ? 1 : -1) * Math.max(240, scroller.clientHeight * 0.85), behavior: "smooth" });
        }
        return;
      }
      const next = boardNav(step, now.id, navRef.current.lanes, lastNavRef.current);
      if (!next || next === now.id) return;
      applyRef.current(next);
    };
    doc.addEventListener("keydown", onKey, true);
    return () => doc.removeEventListener("keydown", onKey, true);
  }, [columnsMode]);
  const rename = useRenameAgent();
  // AI 生成标题 (better-paseo 移植): menu entry applies directly; results toast through the shared bridge
  // (the rename itself lands via the daemon's push, so success is also visible on the card).
  const titleApply = useTitleUpdate("apply", cardMenu?.id ?? null);
  useEffect(() => onTitleEvent(event => {
    if (event.state.state === "done") toast.show(t("coreAgentDetail.titleUpdated", { value1: event.state.title }), { variant: "success" });
    else if (event.state.state === "error") toast.error(event.state.error);
  }), [toast]);
  const onCardContext = useCallback((id: string, at: WindowPoint) => setCardMenu({ id, at }), []);
  // Stable identity (the ref pattern above): StatsBoard/TokenBoard/LiveRateCard put it behind memo walls, and a
  // fresh inline closure here would re-render those subtrees on every dashboard render.
  const openRef = useRef<(agentId: string) => void>(() => {});
  openRef.current = (agentId: string) => { changeTab("agents"); selectAgent(agentId); };
  const openFromView = useCallback((agentId: string) => openRef.current(agentId), []);
  // A row of 所有主机 opens where it lives: this host's in the detail here, another host's in Paseo on that host, never elsewhere.
  const openHostRow = (row: HostRow) => {
    const target = rowTarget(row);
    if (target.kind === "detail") { openFromView(target.agentId); return; }
    if (!navigation?.openAgent) { toast.show(t("coreAllHosts.openOnHost", { host: row.hostLabel })); return; }
    const failed = (error: unknown) => toast.error(t("coreDashboard.couldNotOpenSession", { value1: error instanceof Error ? error.message : t("coreDashboard.tryAgainLater") }));
    try { Promise.resolve(navigation.openAgent({ agentId: target.agentId, serverId: target.serverId })).catch(failed); } catch (error) { failed(error); }
  };
  const openHostRef = useRef(openHostRow);
  openHostRef.current = openHostRow;
  const openHost = useCallback((row: HostRow) => openHostRef.current(row), []);
  const breakdownRef = useRef<() => void>(() => {});
  breakdownRef.current = () => { setDimension("models"); changeTab("analytics"); };
  const openBreakdown = useCallback(() => breakdownRef.current(), []);
  const nextHarvest = (currentId: string) => { const start = harvestQueue.findIndex(item => item.id === currentId); for (let offset = 1; offset <= harvestQueue.length; offset++) { const index = (Math.max(0, start) + offset) % harvestQueue.length; const item = harvestQueue[index]!; const next = agents.find(agent => agent.id === item.id); if (item.id !== currentId && next && isUnreadCompletion(next) && !stopUnseen(next) && knownCompletionAt(next) === item.token && !isCompletionSnoozed(next, snoozes, Date.now())) { setQueuePosition(index); setSelectedId(item.id); return; } } setSelectedId(null); setHarvestQueue([]); toast.show(t("coreDashboard.allUnreadResultsInThisBatchHave"), { variant: "success" }); };
  // A result or a reply that asks you (待回复): the snooze is tied to it, a newer one shows again (opus-F1).
  // 标为未读: plugin-local mark only (the host's native attention is already clear) — the round's dot and the
  // 未读 filter come back; lanes never move. Lives in the card context menu; the hover row is workflow-only.
  const markUnreadAgent = async (agent: AgentRecord) => {
    try {
      const answer = await markUnread({ agentId: agent.id });
      if (answer.status === "unread" && answer.markedAt) {
        cache.setQueryData(readReceiptQueryKey, (previous: { receipts: ReadReceipt[]; unreads?: Array<{ agentId: string; markedAt: string }>; error: string | null } | undefined) =>
          ({ ...previous, receipts: (previous?.receipts ?? []).filter(item => item.agentId !== agent.id), unreads: [...(previous?.unreads ?? []).filter(item => item.agentId !== agent.id), { agentId: agent.id, markedAt: answer.markedAt! }], error: null }));
        toast.show(answer.message, { variant: "success" });
      } else toast.error(answer.message);
      void cache.invalidateQueries({ queryKey: readReceiptQueryKey });
      invalidateAttention(host.id);
    } catch (error) { toast.error(error instanceof Error ? error.message : t("coreAgentDetail.couldNotSyncReadStatus")); }
  };
  const snoozeAgent = async (agent: AgentRecord) => { const token = snoozeToken(agent); if (!token) return; await preferences.mutate({ snooze: { agentId: agent.id, completionAt: token, until: new Date(Date.now() + habits.snoozeMinutes * 60_000).toISOString() } }); toast.show(t("coreDashboard.snoozedFor1HourNewResultsWill", { value1: snoozeLabel(habits.snoozeMinutes) })); if (harvestQueue.length) nextHarvest(agent.id); };
  // 卡片悬停的稍后处理（泳道规则）：同详情/右键的 snoozeAgent；preferences 未就绪时不挂。
  const snoozeCard = preferences.ready ? snoozeAgent : undefined;
  // 稍后处理生效中的卡停在暂存箱列，这里的「移回待我处理」= 取消计时（倒计时一到本来也会自己回来）。
  const snoozeCancelAgent = async (agent: AgentRecord) => { const token = snoozeToken(agent); if (!token) return; await preferences.mutate({ unsnooze: { agentId: agent.id, completionAt: token } }); };
  const snoozeCancelCard = preferences.ready ? snoozeCancelAgent : undefined;
  // From the 看板 hero: show exactly the sessions behind the tapped live count. Only local conditions change —
  // the global project/time stay (TODO 第二票: count the pills over the same ranged set as this landing list).
  const showScope = (target: SessionScopeTarget) => {
    resetFilters(); setSelectedId(null); changeTab("agents");
    if (target === "unread") setReadFilter("unread"); else setStatus(target === "approval" ? "waiting" : target);
  };
  const refresh = () => { onRefresh(); if (statsTab) void stats.refetch(); if (tokenTab) { void tokens.refetch(); void tokenLive.refetch(); void quota.refetch(); } if (hostsShown) void otherHostsData.refresh(); };
  const detailQueue = harvestQueue.length ? { index: queuePosition + 1, total: harvestQueue.length } : undefined;
  const detailClosed = () => {
    const closing = selectedId;
    setSelectedId(null); setHarvestQueue([]); setEvidenceTarget(null);
    // 抽屉关闭后焦点回到刚选的卡（审美验收）；非分列模式无抽屉，不处理。
    if (closing && columnsMode) requestAnimationFrame(() => columnsRef.current?.focusRow(closing));
  };
  // Counts are only meaningful once a snapshot exists.
  const known = data.agents.length > 0 || (!data.loading && !data.error);
  // Opened from the sidebar's popover / command center (screen params): select that Agent, show 需要处理, or open 已归档.
  // Applied once the saved view is restored and the directory has been read; `t` makes a repeated tap count.
  const handledRequest = useRef<string | null>(null);
  const request = params?.agent || params?.focus === "attention" || params?.tab === "archives" || params?.tab === "todos"
    ? `${params?.agent ?? ""}|${params?.focus ?? ""}|${params?.tab ?? ""}|${params?.t ?? ""}` : null;
  useEffect(() => {
    if (!request || handledRequest.current === request || !preferences.snapshot || !hydrated.current || !known) return;
    handledRequest.current = request;
    if (params?.tab === "archives") { changeTab("archives"); return; }
    if (params?.tab === "todos") { changeTab("todos"); return; }
    if (params?.focus === "attention") { resetFilters(); changeTab("agents"); setFocus("attention"); }
    if (params?.agent) { changeTab("agents"); setHarvestQueue([]); selectAgent(params.agent); }
  }, [request, preferences.snapshot, known]);
  const filterState: FilterState = { status, readFilter, sessionScope, checkout, workspace, provider, project, range };
  const changeFilters = (patch: Partial<FilterState>) => {
    if (patch.status !== undefined) setStatus(patch.status);
    if (patch.readFilter !== undefined) { setReadFilter(patch.readFilter); setShowSnoozed(false); }
    if (patch.sessionScope !== undefined) setSessionScope(patch.sessionScope);
    if (patch.checkout !== undefined) setCheckout(patch.checkout);
    if (patch.workspace !== undefined) setWorkspace(patch.workspace);
    if (patch.provider !== undefined) setProvider(patch.provider);
    if (patch.project !== undefined) changeProject(patch.project);
    if (patch.range !== undefined) changeRange(patch.range);
  };
  const workspaceDefault = workspaceId ?? "all";
  // A project picked before a truncated directory loaded keeps its name (原选中摘要), it never falls back to 全部.
  const projectLabel = projects.find(item => item.id === project)?.name ?? projectNames.current.get(project) ?? (project === "all" ? t("coreDashboard.allProjects") : t("coreDashboard.project"));
  // Removable filter tokens (project/time/status/…); edit them in FilterSheet. Former StatusChips also land here.
  const applied: Array<{ key: string; label: string; clear: () => void }> = [
    ...(project !== "all" ? [{ key: "project", label: projectLabel, clear: () => changeProject("all") }] : []),
    ...(range !== habits.defaultRange ? [{ key: "range", label: rangeLabels[range], clear: () => changeRange(habits.defaultRange) }] : []),
    ...(focus === "attention" ? [{ key: "focus", label: t("coreDashboard.needsAttention"), clear: () => setFocus("all") }] : []),
    ...(status !== "all" ? [{ key: "status", label: statusNames[status], clear: () => setStatus("all") }] : []),
    ...(readFilter === "unread" ? [{ key: "unread", label: showSnoozed ? t("coreDashboard.snoozed") : readFilterNames.unread, clear: () => { setReadFilter("all"); setShowSnoozed(false); } }] : []),
    ...(readFilter === "read" ? [{ key: "read", label: readFilterNames.read, clear: () => setReadFilter("all") }] : []),
    ...(sessionScope !== "all" ? [{ key: "scope", label: sessionScopeNames[sessionScope], clear: () => setSessionScope("all") }] : []),
    ...(checkout !== "all" ? [{ key: "checkout", label: checkouts.find(([id]) => id === checkout)?.[1] ?? t("coreDashboard.checkout"), clear: () => setCheckout("all") }] : []),
    ...(branch !== "all" ? [{ key: "branch", label: branch, clear: () => setBranch("all") }] : []),
    ...(workspace !== workspaceDefault ? [{ key: "workspace", label: workspaces.find(([id]) => id === workspace)?.[1] ?? t("coreDashboard.workspace"), clear: () => setWorkspace(workspaceDefault) }] : []),
    ...(provider !== "all" ? [{ key: "provider", label: provider, clear: () => setProvider("all") }] : []),
  ];
  const loadStatusCounts = useCallback((): StatusCounts => {
    const next: StatusCounts = { all: harvestScope.length };
    for (const id of AGENT_STATUSES) next[id] = 0;
    for (const agent of harvestScope) {
      for (const id of AGENT_STATUSES) {
        if (matchesAgentStatus(agent, id)) next[id] = (next[id] ?? 0) + 1;
      }
    }
    return next;
  }, [harvestScope]);
  const savedViews = preferences.snapshot?.savedViews ?? [];
  const sessionsTab = tab === "agents" || tab === "archives", listTab = sessionsTab || tab === "activity";
  // 极窄（手机）: 标签、搜索、菜单同一条工具栏（标签横滑压缩），告知类横幅不占竖向空间。
  const veryNarrow = compact && surfaceWidth > 0 && surfaceWidth < 520;
  const banners = [
    data.error && data.agents.length ? <Banner key="sync" theme={theme} tone="danger" message={t("coreDashboard.syncFailedShowingThePreviousResults", { value1: String(data.error) })} action={{ label: t("coreDashboard.retry"), onPress: onRefresh }} /> : null,
    // 「只加载了部分」是告知不是警告: 手机上竖向空间贵，收进筛选栏的「筛选 N」里，警告类横幅照旧。
    data.truncated && !veryNarrow ? <Banner key="truncated" theme={theme} message={t("coreDashboard.onlySomeSessionsAreLoadedBecauseThere")} /> : null,
    telemetryError ? <Banner key="telemetry" theme={theme} tone="warning" message={t("coreDashboard.eventHistoryIsTemporarilyUnavailableSessionStatus")} /> : null,
    // The server says in one Chinese sentence whether saving failed or the saved history could not be read back (opus-F74).
    telemetry?.persistenceError ? <Banner key="persist" theme={theme} tone="warning" message={telemetry.persistenceError} /> : null,
    readReceiptError ? <Banner key="receipts" theme={theme} tone="warning" message={t("coreDashboard.readStatusSyncError", { value1: readReceiptError })} /> : null,
    preferences.error || scope.error ? <Banner key="preferences" theme={theme} tone="warning" message={t("coreDashboard.cannotSaveView", { value1: preferences.error ?? scope.error ?? "" })} /> : null,
  ].filter(Boolean);
  // 归档已读完成 (opus-B18): completed sessions whose result was read, with nothing running above or below them and no heartbeat
  // or limit to come back for. Paseo completes an Agent's heartbeats when it is archived, so only a heartbeat read that covered every
  // schedule file may show a session has none (codex-F16); a failed, erroneous or incomplete read offers nothing and says why.
  const heartbeatState = useMemo(() => heartbeatGuard(heartbeats.data, !!heartbeats.error), [heartbeats.data, heartbeats.error]);
  // Paseo archives an Agent's children with it (and completes their heartbeats): with the list cut short not every child is known.
  const archiveOffer = useMemo((): ArchiveOffer => archiveMode ? { candidates: [], withheld: 0, sparedForChildren: 0 }
    : archiveReadCandidates(agents, harvestScope, heartbeatState, { truncated: data.truncated }), [archiveMode, agents, harvestScope, heartbeatState, data.truncated]);
  const archivable = archiveOffer.candidates;
  const archiveMarked = async () => {
    if (!archiveMarks || archivingMarked) return;
    setArchivingMarked(true);
    // The heartbeats are read again for this tap: one created since the first tap keeps its Agent, and a read that cannot be trusted
    // archives nothing. Only rows still eligible stay in the batch (one that started a new turn meanwhile stays out).
    const plan = confirmArchive(archiveMarks, agents, harvestScope, await checkHeartbeats(), { truncated: data.truncated });
    if (!plan.ok) { setArchivingMarked(false); toast.error(t("coreDashboard.nothingArchived", { value1: plan.reason })); return; }
    const queue = [...plan.ids], total = queue.length;
    let done = 0, failed = 0;
    const worker = async () => { while (queue.length) { const id = queue.shift()!; try { await paseo.agents.ref(id).archive(); done++; } catch { failed++; } } };
    try { await Promise.all(Array.from({ length: Math.min(4, total) }, worker)); }
    finally {
      setArchivingMarked(false); setArchiveMarks(null);
      // Why the rest stayed: a heartbeat of their own, or an Agent below them that archiving would take along.
      const kept = [plan.spared ? t("coreDashboard.haveHeartbeats", { count: plan.spared }) : null, plan.sparedForChildren ? t("coreDashboard.haveSubagentsThatStillNeedAttention", { value1: plan.sparedForChildren }) : null].filter(Boolean).join(t("coreDashboard.message2"));
      const spared = kept ? t("coreDashboard.kept", { value1: kept }) : "";
      if (failed) toast.error(t("coreDashboard.archivedFailedAndCanBeRetried", { value1: done, value2: failed, value3: spared }));
      else if (total) toast.show(t("coreDashboard.archivedCompletedSessionsWithReadResults", { value1: done, value2: spared }), { variant: "success" });
      else toast.show(kept ? t("coreDashboard.nothingArchived2", { value1: kept }) : t("coreDashboard.theseSessionsHaveNewActivityNothingArchived"));
      void data.refresh();
    }
  };
  const agentDetail = selected
    ? <AgentDetail key={`${host.id}:${selected.id}`} ref={detailHandleRef} hostId={host.id} heartbeats={heartbeats.data?.byAgent.get(selected.id)} agent={selected} agents={loadedAgents} theme={theme} compact={compact} navigation={navigation} onSelectAgent={selectAgent} onClose={detailClosed} telemetry={telemetry}
      // 键盘操作面板开着时，看板的 ↑↓/Enter 让路（详情页自己处理导航）。
      onActionsMenuOpenChange={open => { actionsMenuOpenRef.current = open; }}
      // 继续处理：详情里回复发出后，选区落到发送前的下一张卡（Enter 按下时已记下，见 advanceRef）。
      // 发送失败时不清空，下一张卡选中后由 selectedId effect 归零。环随 selectedId 变化自动退出。
      onReplied={() => {
        if (!selectionRef.current.sessions) return;
        const next = advanceRef.current;
        advanceRef.current = null;
        if (next) applyRef.current(next);
      }} onReadNext={harvestQueue.length ? receipt => nextHarvest(receipt.agentId) : undefined} onSnooze={preferences.ready ? snoozeAgent : undefined} queue={detailQueue} onOpenSchedules={onOpenSchedules} initialEvidenceRef={evidenceTarget?.agentId === selected.id ? evidenceTarget.ref : undefined} />
    : null;
  // The board keeps this mounted under the drawer, so 关闭后 Hero 原位回来 without a reload flash.
  // 首页右侧 = 组件注册表按 habits.homeWidgets 的 id 渲染 (client/home-widgets)；默认两张卡保持原布局：
  // column + 流速卡吃掉余高；卡多时改 ScrollView。数据仍按原开关取（emptyDetailLive 已覆盖首页面板）。
  const homeWidgetCtx: HomeWidgetContext = {
    theme, stats: stats.data, tokens: tokens.data, tokenLive: tokenLive.data, tokenLiveError: tokenLive.error?.message,
    liveWindow, onLiveWindow: setLiveWindow, liveCounts: known ? boardCounts : undefined,
    tokensShortcut: tokens.data?.daily.length ? { today: tokenTotal(tokens.data.daily.at(-1)!), onOpen: () => changeTab("tokens") } : undefined,
    quotaChip: <QuotaChip theme={theme} quota={quota.data} onPress={() => changeTab("tokens")} />,
    onOpenScope: showScope, onOpenAgent: openFromView, onOpenBreakdown: openBreakdown,
    fill: !homeWidgets || homeWidgets.length <= 2,
  };
  const heroDetail = <View style={{ flex: 1, minHeight: 0, padding: space.lg, gap: space.md }}>
    <HomeWidgetPanel ids={homeWidgets} ctx={homeWidgetCtx} />
  </View>;
  const detail = agentDetail ?? heroDetail;
  const empty = data.loading ? <Skeleton theme={theme} rows={6} />
    : data.error ? <EmptyState theme={theme} icon="WifiOff" title={t("coreDashboard.cannotLoadSessionsRightNow")} message={t("coreDashboard.willRetryAutomaticallyWhenTheConnectionReturns")} action={{ label: t("coreDashboard.retry"), onPress: onRefresh, icon: "RefreshCw" }} />
    : readFilter === "unread" && !query.trim() ? <EmptyState theme={theme} icon="Inbox" title={counts.snoozed && !showSnoozed ? t("coreDashboard.allUnreadResultsAreSnoozed") : t("coreDashboard.noUnreadResults")} message={t("coreDashboard.newCompletedTurnsWillAppearHere")} action={{ label: t("coreDashboard.viewAll"), onPress: resetFilters }} />
    : focus === "attention" && !query.trim() ? <EmptyState theme={theme} icon="Inbox" title={t("coreDashboard.noSessionsNeedAttention")} message={t("coreDashboard.newApprovalsIssuesAndUnreadResultsAppear")} action={{ label: t("coreDashboard.viewAll"), onPress: resetFilters }} />
    : filtered ? <EmptyState theme={theme} icon="SearchX" title={t("coreDashboard.noMatchingSessions")} action={{ label: t("coreDashboard.clearFilters"), onPress: resetFilters }} />
    : archiveMode ? <EmptyState theme={theme} icon="Archive" title={t("coreDashboard.noArchivedSessionsInThisTimeRange")} action={range !== "all" ? { label: t("coreDashboard.viewAllTime"), onPress: () => changeRange("all") } : undefined} />
    : <EmptyState theme={theme} icon="Ship" title={t("coreDashboard.noSessionsYet")} message={t("coreDashboard.agentsCreatedInPaseoAppearHereAutomatically")} />;
  // Catalog migration preserves disabled archive wording: disabled: true, hint: `暂不可用：${archiveOffer.reason}`
  const menu: MenuAction[] = [
    ...(sessionsTab ? [
      { key: "view", label: view === "tree" ? t("coreDashboard.switchToList") : t("coreDashboard.switchToTree"), icon: view === "tree" ? "List" : "ListTree", hint: view === "tree" ? t("coreDashboard.showSubagentsSeparatelyFromTheirParents") : t("coreDashboard.groupSubagentsUnderTheirParents"), onPress: () => setView(view === "tree" ? "list" : "tree") },
      { key: "sort", label: sort === "attention" ? t("coreDashboard.sortByRecentActivity") : t("coreDashboard.sortByAttentionNeeded"), icon: "ArrowDownWideNarrow", onPress: () => setSort(sort === "attention" ? "recent" : "attention") },
      ...(view === "tree" ? [{ key: "expand", label: expanded.size ? t("coreDashboard.collapseAllSubagents") : t("coreDashboard.expandAllSubagents"), icon: "ChevronsUpDown", onPress: () => setExpanded(expanded.size ? new Set() : new Set(scoped.map(agent => agent.id))) }] : []),
    ] : []),
    ...(listTab ? [{ key: "export", label: t("coreDashboard.exportSnapshot"), icon: "Download", hint: t("coreDashboard.copySessionsAndObservationsMatchingTheCurrent"), onPress: () => void exportSnapshot() }] : []),
    ...(sessionsTab && archivable.length ? [{ key: "archive-read", label: t("coreDashboard.archiveCompletedAndRead", { value1: archivable.length }), icon: "Archive",
      hint: t("coreDashboard.archivesCompletedSessionsWhoseResultsAreRead", { value1: archiveOffer.sparedForChildren ? t("coreDashboard.othersHaveSubagentsThatStillNeedAttention", { value1: archiveOffer.sparedForChildren }) : "" }),
      onPress: () => setArchiveMarks(new Set(archivable.map(agent => agent.id))) }]
      // Read sessions are waiting, but the heartbeat read (or a cut session list) cannot show they are safe: disabled, with the reason.
      : sessionsTab && archiveOffer.withheld && archiveOffer.reason ? [{ key: "archive-read", label: t("coreDashboard.archiveCompletedAndRead2"), icon: "Archive", disabled: true, hint: t("coreDashboard.unavailable", { value1: archiveOffer.reason }), onPress: () => {} }] : []),
    ...(sessionsTab ? [{ key: "legend", label: t("coreDashboard.statusLegend"), icon: "Palette", tone: "violet" as const, hint: t("coreDashboard.whatEachColorAndMarkerMeans"), onPress: () => setSheet("filters") }] : []),
    { key: "refresh", label: t("coreDashboard.refresh"), icon: "RefreshCw", disabled: data.isRefreshing, onPress: refresh },
  ];
  // Each view has its own colours. Phones show the unselected views as coloured icons only.
  const tabs: ViewTab<DashboardTab>[] = [
    { value: "agents", label: t("coreDashboard.sessions2"), count: !compact && known && !archiveMode ? scoped.length : undefined },
    ...(hostsTab ? [{ value: "hosts" as const, label: t("coreAllHosts.tab") }] : []),
    { value: "archives", label: t("coreDashboard.archivedTab"), count: !compact && known ? (archiveMode ? scoped.length : archivedCount) : undefined },
    { value: "todos", label: t("coreDashboard.todosTab"), count: !compact && todoOpenCount > 0 ? todoOpenCount : undefined },
    { value: "lineage", label: t("coreDashboard.lineageTab") },
    { value: "board", label: t("coreDashboard.dashboard") },
    { value: "tokens", label: t("coreDashboard.tokens") },
    { value: "analytics", label: t("coreDashboard.details") },
    { value: "compare", label: t("coreDashboard.compare") },
    { value: "activity", label: compact ? t("coreDashboard.events") : t("coreDashboard.eventStream") },
    { value: "insights", label: compact ? t("coreDashboard.analysis") : t("coreDashboard.intelligentAnalysis") },
    { value: "settings", label: t("coreInsightsOverview.settings") },
  ];
  const statsProps = { theme, compact, stats: stats.data, loading: stats.isPending, error: stats.error?.message, range, onRange: changeRange, project, projects, onProject: changeProject, onRefresh: refresh };
  const searching = sessionsTab && compact && (searchOpen || !!query);
  const searchControls = sessionsTab ? (compact
    ? <IconButton theme={theme} icon="Search" label={t("coreDashboard.search")} active={searching} onPress={() => { if (searching) { setQuery(""); setSearchOpen(false); } else setSearchOpen(true); }} />
    : <View style={{ width: 240, flexShrink: 1 }}><SearchField theme={theme} testID="board-search-input" value={query} onChangeText={setQuery} placeholder={t("coreDashboard.searchTasksProjectsOrBranches")} accessibilityLabel={t("coreDashboard.searchSessions")} /></View>) : null;
  const tabsRow = <ViewTabs theme={theme} value={tab} onChange={changeTab} tabs={tabs} accessibilityLabel={t("coreDashboard.view")} />;
  const sessionList = <SessionList items={items} theme={theme} compact={compact} selectedId={selectedId} expanded={expanded} forceExpanded={revealing} now={rowNow} signals={signals} rates={rates}
    heartbeats={heartbeats.data?.byAgent} recaps={recapMap} recapsRevision={recaps.data?.revision} ancestors={ancestorMap} ancestorsRevision={lineage?.revision} marked={archiveMarks ?? undefined} fields={habits.cardFields} serverId={host.id} navigation={navigation} boardTodos={boardTodos} empty={empty} listRef={list} onScrollEnd={onScrollEnd} onToggle={toggle} onSelect={selectRow} onContext={onCardContext} onSnooze={snoozeCard} onSnoozeCancel={snoozeCancelCard} />;
  const columnCount = (habits.recentColumn ? 3 : 2) + 1; // +1 驻留待办列
  // 折叠一条泳道：邻列保持 laneWidth 不动，折叠列缩成 40px 竖条，板宽收缩——腾出的宽由 SplitView 右侧详情半区吃掉。
  const lane = laneWidth(surfaceWidth, columnCount);
  const boardWidth = columnsBoardWidth(surfaceWidth, columnCount, foldedColumns.size);
  const sessionColumns = columns ? <SessionColumns ref={columnsRef} theme={theme} columns={columns} filtered={filtered} resetKey={resetKey} boardWidth={surfaceWidth > 0 ? boardWidth : undefined} laneWidth={surfaceWidth > 0 ? lane : undefined} foldedColumns={foldedColumns} onToggleColumn={toggleColumn} now={rowNow} selectedId={selectedId} expanded={expanded} forceExpanded={revealing} signals={signals} rates={rates}
    heartbeats={heartbeats.data?.byAgent} recaps={recapMap} recapsRevision={recaps.data?.revision} ancestors={ancestorMap} ancestorsRevision={lineage?.revision} marked={archiveMarks ?? undefined} fields={habits.cardFields} serverId={host.id} navigation={navigation} boardTodos={boardTodos} recentLimit={habits.recentThreads} recentColumn={habits.recentColumn} onToggle={toggle} onSelect={selectRow} onContext={onCardContext} undecided={undecided.length} onMarkUndecided={holdAllUndecided} onSnooze={snoozeCard} onSnoozeCancel={snoozeCancelCard} onQuickChat={!archiveMode ? () => setQuickChatOpen(true) : undefined} ready={!data.loading} /> : null;
  const pushDetail = compact && !!selected && listTab;
  const chrome = !(compact && tab === "insights" && hubPushed);
  // 根 ref 给键盘域做「本实例可见」守卫：宿主把面板 Esc 藏起再快捷键重开时会同时挂两份 surface
  //（实测两个 plugin-surface-close/搜索框并存），两份各自注册 document-capture 键盘域，先注册的
  // 隐藏实例把方向键 preventDefault+stopImmediatePropagation 全吃掉（dashboard.tsx:645），可见的收不到
  // ——这就是「快捷键进面板方向键死、刷新才活」的确切根因。getClientRects 为零 = 被宿主藏起，不认领。
  const rootRef = useRef<View>(null);
  const visibleRef = useRef(true);
  useEffect(() => {
    if (Platform.OS !== "web") return;
    const el = (rootRef.current as unknown as { getClientRects?(): ArrayLike<unknown> } | null) ?? null;
    if (!el?.getClientRects) return;
    visibleRef.current = el.getClientRects().length > 0;
  });
  return <View ref={rootRef} onLayout={onLayout} style={{ flex: 1, minHeight: 0, backgroundColor: isDarkTheme(theme) ? colors.surface0 : colors.surface1 }}>
    {pushDetail ? detail : <>
      {chrome ? <Toolbar theme={theme}>
        {tabsRow}
        <Spacer />
        {searchControls}
        <IconButton theme={theme} icon="Ellipsis" label={t("coreDashboard.moreActions")} onPress={() => setMenuOpen(true)} />
      </Toolbar> : null}
      {searching ? <View style={{ paddingHorizontal: space.md, paddingTop: space.sm }}><SearchField theme={theme} testID="board-search-input" value={query} onChangeText={setQuery} placeholder={t("coreDashboard.searchTasksProjectsOrBranches")} accessibilityLabel={t("coreDashboard.searchSessions")} autoFocus={!query} grow={false} /></View> : null}
      {sessionsTab ? <View style={{ flexDirection: "row", alignItems: "center" }}>
        <RunningProjectsBar theme={theme} projects={runningProjects} selectedBranch={branch} onSelectBranch={value => setBranch(current => current === value ? "all" : value)} onSelectProject={id => changeProject(project === id ? "all" : id)} />
        <ChipBar align="end">
          <Chip theme={theme} label={t("coreDashboard.filters")} count={applied.length || undefined} selected={applied.length > 0} onPress={() => setSheet("filters")} />
          {applied.map(item => <Chip key={item.key} theme={theme} label={item.label} selected onRemove={item.clear} />)}
          {savedViews.map(saved => <Chip key={saved.id} theme={theme} label={saved.name} onPress={() => applyView(saved.view)} />)}
        </ChipBar>
      </View> : null}
      {banners.length ? <View style={{ gap: space.sm, paddingHorizontal: space.md, paddingTop: sessionsTab ? 0 : space.sm, paddingBottom: space.sm }}>{banners}</View> : null}
      {sessionsTab && archiveMarks ? <View accessibilityRole="alert" style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.sm, marginHorizontal: space.md, marginBottom: space.sm, padding: space.md,
        borderRadius: radius.md, borderWidth: hairline, borderColor: tint(hueColor(theme, "red"), 0.5), backgroundColor: tint(hueColor(theme, "red"), tintAlpha(theme)) }}>
        <Text style={{ flexGrow: 1, flexShrink: 1, minWidth: 180, color: colors.foreground, fontSize: fontSize.small, lineHeight: 20 }}>{t("coreDashboard.archivesTheCompletedAndReadSessionsMarked", { value1: archiveMarks.size })}</Text>
        <Button theme={theme} size="sm" label={t("coreDashboard.cancel")} disabled={archivingMarked} onPress={() => setArchiveMarks(null)} />
        <Button theme={theme} size="sm" variant="danger" icon="Archive" label={t("coreDashboard.confirmArchive", { value1: archiveMarks.size })} busy={archivingMarked} onPress={() => void archiveMarked()} />
      </View> : null}
      {sessionsTab ? (columnsMode && sessionColumns
        // 抽屉只盖 SplitView 的右侧详情半区：工具栏、筛选和两列不动；整体为空时仍显示原兜底态。
        // surfaceWidth 未测得前不出板（onLayout 渲染后才回）：否则按最小宽 672/320 先画一帧再跳到 752/360，就是进板的闪宽。
        ? surfaceWidth > 0 ? <SplitView theme={theme} compact={compact} showDetail={false} listWidth={boardWidth}
          list={rows.length ? sessionColumns : <View style={{ flex: 1 }}>{empty}</View>}
          detail={<View style={{ flex: 1, minHeight: 0 }}>{heroDetail}<DetailDrawer theme={theme} open={!!selected} navFocus={detailNav} onClose={detailClosed}>{agentDetail}</DetailDrawer></View>} /> : null
        : <SplitView theme={theme} compact={compact} showDetail={false} list={sessionList} detail={detail} />)
        : tab === "lineage" ? <LineageBoard theme={theme} agents={loadedAgents} now={rowNow} onSelectAgent={openFromView} backfill={lineage} onRescan={onRescanLineage} />
        : tab === "todos" ? <TodoBoard theme={theme} compact={compact} navigation={navigation} />
        : tab === "activity" ? <>
          {hiddenEvents ? <View style={{ paddingHorizontal: space.md, paddingTop: space.md }}><Banner theme={theme} tone="neutral" icon="Filter"
            message={t("coreDashboard.hiddenByFilters", { value1: hiddenEvents })} action={{ label: t("coreDashboard.clearFilters"), onPress: resetFilters }} /></View> : null}
          {!compact ? <Swimlane theme={theme} events={events} agents={eventAgents} now={rowNow} compact={false} onSelect={selectAgent} inset={space.lg} subs={subs} /> : null}
          <SplitView theme={theme} compact={compact} showDetail={false} list={<ActivityFeed events={events} theme={theme} telemetry={telemetry} onSelect={selectAgent} now={rowNow} selectedId={selectedId} agents={eventAgents} swimlane={compact} subs={subs} />} detail={detail} />
        </>
        : tab === "board" ? <StatsBoard {...statsProps} live={known ? boardCounts : undefined} quota={<QuotaChip theme={theme} quota={quota.data} onPress={() => changeTab("tokens")} />} onOpenScope={showScope} onOpenAgent={openFromView} onOpenBreakdown={openBreakdown}
          tokens={tokens.data?.daily.length ? { today: tokenTotal(tokens.data.daily.at(-1)!), onOpen: () => changeTab("tokens") } : undefined} />
        : tab === "analytics" ? <StatsBreakdown {...statsProps} dimension={dimension} onDimension={setDimension}
          observed={<AnalyticsDashboard theme={theme} hostId={host.id} compact={compact} agents={agents} analytics={analytics} loading={analyticsLoading} error={analyticsError} onSelectAgent={openFromView} onSelectProject={selectProject} />} />
        : tab === "compare" ? <StatsCompare {...statsProps} />
        : tab === "hosts" ? allHosts ? <AllHostsView theme={theme} view={allHosts} now={now} onOpen={openHost} /> : null
        : tab === "tokens" ? <TokenBoard theme={theme} compact={compact} range={range} onRange={changeRange} project={project} projects={projects} onProject={changeProject} onRefresh={refresh} tokens={tokens.data} loading={tokens.isPending} error={tokens.error?.message}
          quota={{ data: quota.data, loading: quota.isPending, error: quota.error?.message, onRefresh: () => { void quota.refetch(); } }}
          live={tokenLive.data} liveError={tokenLive.error?.message} liveWindow={liveWindow} onLiveWindow={setLiveWindow} onOpenAgent={openFromView} />
        : tab === "settings" ? <SettingsPage theme={theme} childCompletions={settings.childCompletions} backgroundWorkspaces={backgroundWorkspaces} ready={preferences.ready}
          onChildCompletions={value => { void preferences.mutate({ settings: { childCompletions: value } }).catch(() => toast.error(t("coreDashboard.settingsWereNotSavedTryAgain"))); }}
          onBackgroundWorkspaces={value => { void preferences.mutate({ settings: { backgroundWorkspaces: value } }).catch(() => toast.error(t("coreDashboard.settingsWereNotSavedTryAgain"))); }} />
        : <InsightsHub theme={theme} compact={compact} agents={agents} onSelectAgent={openFromView} onOpenEvidence={target => { setEvidenceTarget(target); openFromView(target.agentId); }} onPush={setHubPushed} />}
    </>}
    <ActionMenu theme={theme} title={t("coreDashboard.moreActions")} open={menuOpen} onClose={() => setMenuOpen(false)} actions={menu} />
    {/* ? 快捷键表：键位 chip + 一句说明；键盘焦点模型（回复框空时方向键归看板）也写在这里。 */}
    {helpOpen ? <Sheet title={t("coreDashboard.keyboardShortcuts")} open onClose={() => setHelpOpen(false)}>
      <View style={{ gap: space.sm }}>
        {([
          ["↑ ↓ ← →", "coreDashboard.shortcutMove"],
          ["Enter", "coreDashboard.shortcutOpen"],
          ["Enter ×2", "coreDashboard.shortcutActionsMenu"],
          ["Esc ×2", "coreDashboard.shortcutClose"],
          ["Home / End", "coreDashboard.shortcutJumpColumn"],
          ["Ctrl/⌘ + Home / End", "coreDashboard.shortcutJumpBoard"],
          ["/", "coreDashboard.shortcutSearch"],
          ["Alt/⌥ + Shift + C", "coreDashboard.shortcutClearFilters"],
        ] as const).map(([keys, label]) => <View key={keys} style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
          <Chip theme={theme} label={keys} />
          <Text numberOfLines={2} style={{ flexShrink: 1, color: colors.foreground, fontSize: fontSize.small }}>{t(label)}</Text>
        </View>)}
      </View>
    </Sheet> : null}
    {/* 预览卡片右键: same menu shape as the detail's, on the card the pointer is over. */}
    {(() => {
      if (!cardMenu) return null;
      const cardAgent = loadedAgents.find(item => item.id === cardMenu.id) ?? null;
      if (!cardAgent) return null;
      const readState = completionReadState(cardAgent), ackKind = acknowledgement(cardAgent, readState);
      const openSession = () => {
        if (habits.openInNewTab && openAgentInNewTab(cardAgent.id)) return;
        if (!navigation?.openAgent) { selectRow(cardAgent.id); return; }
        try { Promise.resolve(navigation.openAgent({ agentId: cardAgent.id })).catch(error => toast.error(t("coreAgentDetail.couldNotOpenSession", { value1: error instanceof Error ? error.message : t("coreAgentDetail.tryAgainLater") }))); }
        catch (error) { toast.error(t("coreAgentDetail.couldNotOpenSession", { value1: error instanceof Error ? error.message : t("coreAgentDetail.tryAgainLater") })); }
      };
      // 停止本轮 (P2 from the tasks-board gap list): CLI-backed interrupt, confirm first — the web menu is
      // the only opener, so the browser's own confirm dialog matches the reference board's platform split.
      const stopCard = () => {
        const ask = (globalThis as { confirm?: (message: string) => boolean }).confirm;
        if (ask && !ask(t("coreAgentDetail.confirmStopTurn", { value1: cardAgent.title }))) return;
        void stopTurn({ agentId: cardAgent.id }).then(answer => {
          if (answer.ok) toast.show(t("coreAgentDetail.stopTurnSent"), { variant: "success" });
          else toast.error(answer.error ?? t("coreAgentDetail.stopTurn"));
        }).catch(error => toast.error(error instanceof Error ? error.message : t("coreAgentDetail.stopTurn")));
      };
      return <WorkflowCardMenu key={cardAgent.id} agent={cardAgent} hostId={host.id} theme={theme} point={cardMenu.at} onClose={() => setCardMenu({ id: cardAgent.id, at: null })} actions={[
        { key: "open", label: t("coreAgentDetail.openSession"), icon: "ArrowUpRight", shortcut: "Enter", onPress: openSession },
        { key: "rename", label: t("coreAgentDetail.renameTitle"), icon: "Pencil", shortcut: "r", onPress: () => rename.open(cardAgent) },
        { key: "auto-title", label: titleApply.state.state === "running" ? t("coreAgentDetail.aiTitleGenerating") : t("coreAgentDetail.aiGenerateTitle"), icon: "Sparkles", shortcut: "t", disabled: titleApply.state.state === "running", onPress: () => titleApply.start() },
        ...(cardAgent.activeTurnStartedAt ? [{ key: "stop", label: t("coreAgentDetail.stopTurn"), icon: "Square", tone: "danger" as const, shortcut: "s", onPress: stopCard }] : []),
        ...(preferences.ready && snoozeAvailable(cardAgent) && !snoozedAt(cardAgent) ? [{ key: "snooze", label: t("coreAgentDetail.snooze"), icon: "Clock3", shortcut: "z", onPress: () => { void snoozeAgent(cardAgent).catch(error => toast.error(error instanceof Error ? error.message : t("coreAgentDetail.couldNotSnooze"))); } }] : []),
        ...(!cardAgent.archivedAt && readState === "read" ? [{ key: "unread", label: t("coreAgentDetail.markUnread"), icon: "RotateCcw", onPress: () => { void markUnreadAgent(cardAgent); } }] : []),
        ...(!cardAgent.archivedAt && (readState === "read" || (!ackKind && !cardAgent.activeTurnStartedAt)) ? [{ key: "archive", label: t("coreAgentDetail.archive"), icon: "Archive", shortcut: "a", onPress: () => { void paseo.agents.ref(cardAgent.id).archive().then(() => toast.show(t("coreAgentDetail.archived"), { variant: "success" })).catch(error => toast.error(error instanceof Error ? error.message : t("coreAgentDetail.couldNotArchiveTryAgain"))); } }] : []),
        ]} />;
    })()}
    {rename.sheet(theme)}
    {/* 快速想法 (2.25): 执行中列尾「+」卡的 sheet——选 Agent/项目/工作空间/分支 + 首条消息，一次发起。 */}
    <QuickChatSheet theme={theme} open={quickChatOpen} onClose={() => setQuickChatOpen(false)}
      preset={{ project: project !== "all" ? project : undefined, workspace: workspace !== "all" && workspace !== (workspaceId ?? "all") ? workspace : undefined, branch: branch !== "all" ? branch : undefined }} />
    <FilterSheet theme={theme} open={sheet === "filters"} onClose={() => setSheet(null)} archiveMode={archiveMode} compact={compact} state={filterState} projects={projects} checkouts={checkouts} workspaces={workspaces} providers={providers} moreWorkspaces={moreWorkspaces} moreCheckouts={moreCheckouts} moreProviders={moreProviders} showWorkspace={!workspaceId}
      onChange={changeFilters} onReset={() => { resetFilters(); resetScope(); }} savedViews={savedViews} canSave={preferences.ready} loadStatusCounts={loadStatusCounts}
      onSaveView={name => preferences.mutate({ saveView: { name, view: withScroll(currentView) } }).then(() => { toast.show(t("coreDashboard.viewSaved"), { variant: "success" }); })}
      onApplyView={saved => applyView(saved.view)} onDeleteView={saved => { void preferences.mutate({ deleteSavedViewId: saved.id }).catch(() => {}); }} />
  </View>;
}

/** Keep the tag editor mounted after the pointer menu dismisses itself. */
function WorkflowCardMenu({ agent, hostId, theme, point, onClose, actions }: {
  agent: AgentRecord; hostId: string; theme: PluginSurfaceProps["theme"]; point: WindowPoint | null; onClose: () => void; actions: MenuAction[];
}) {
  const workflow = useWorkflowAction(agent, { serverId: hostId });
  return <>{point && <ContextMenu theme={theme} point={point} onClose={onClose} actions={[...actions.slice(0, 1), ...workflow.menu(), ...actions.slice(1)]} />}{workflow.tagSheet(theme)}</>;
}

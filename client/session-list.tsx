import { joinList } from "../shared/i18n";
import { t } from "../shared/text";
import { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode, type Ref } from "react";
import { Animated, Pressable, Text, View, type FlatList as NativeFlatList, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import { useQueryClient } from "@tanstack/react-query";
import type { PluginTheme } from "@getpaseo/plugin";
import { usePaseo, useRpc, useSettings, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { FlatList, Icon, useToast } from "@getpaseo/plugin/client/react-native";
import { HABITS_DEFAULTS, habitsSettings, type CardFields } from "../shared/habits";
import type { LineageAncestor } from "../shared/lineage";
import { acknowledgement, completionReadState, contextPressure, knownCompletionAt, ownTurnRunning, parentServerOf, type AgentRecord, type AgentTodo, type AgentTreeNode } from "../shared/model";
import { snoozeToken } from "../shared/preferences";
import { markCompletionRead, type ReadReceipt } from "../shared/read-state";
import { readReceiptQueryKey } from "./use-read-receipts";
import { useInvalidateAttention } from "./attention-context";
import { useWorkflowAction } from "./use-workflow-action";
import { WorkflowTagChips } from "./workflow-tags";
import { bindContextMenu, openAgentInNewTab, useInlineAnchor, type WindowPoint } from "./web";
import { useTitleGenerating } from "./title-update";
import { recapLook, type RecapView } from "../shared/recap";
import { RecapLine } from "./recap";
import { useCardMotion } from "./lane-motion";
import type { DashboardGroup, DashboardRow } from "../shared/dashboard-model";
import { workflowLane } from "../shared/workflow";
import { reasonLine, type AttentionPhase, type ReasonLine } from "../shared/attention";
import type { HeartbeatSummary } from "../shared/schedules";
import { aria, fontSize, hairline, isDarkTheme, mixHex, radius, relativeTime, space } from "./kit";
import { providerLine, readLabel, shortDuration, stateName } from "./ui";
import { Pop, useChangeCount, useReducedMotion } from "./motion";
import { LiveTimer, PhasePill, PhaseTag, SnoozeCountdown, Spinner, StatusGlyph, activePhases, clock, hueColor, phaseOf, phases, tint, tintAlpha, type Hue, type Phase } from "./status";
import { ScheduleBadge } from "./schedule-looks";
import { HeartbeatBadge } from "./heartbeat-card";
import { openExternalUrl } from "./open-url";
import { CacheChip } from "./cache-clock";
import { useHostLabels } from "./hosts";
import type { Todo } from "../shared/todo";
import { BoardCard, BoardCardAction, BoardLaneHeader, boardCardPalette } from "./board-shell";
import { BoardTodoStatus, todosByAgentId } from "./todo-board";
import { useTodos } from "./use-todos";

export const groupTitles: Record<DashboardGroup, string> = { get attention() { return t("secondarySessionList.needsYou"); }, get running() { return t("secondarySessionList.running"); }, get recent() { return t("secondarySessionList.recent"); } };
export type SessionItem =
  | { kind: "section"; key: string; group: DashboardGroup; title: string; count: number }
  /**
   * `childAttention`: descendants that need you, with the most urgent one's phase (`childPhase`), so a collapsed thread pulled
   * into 需要处理 says why; `childUnread`: the unread ones not among them (shared/attention.ts `threadAttention`).
   */
  | { kind: "row"; key: string; row: DashboardRow; childUnread: number; childAttention: number; childPhase: AttentionPhase | null; childRunning: number; snoozed: boolean; snoozeUntil: string | null };

/** Running turns show elapsed time; everything else the latest activity. */
export function agentTimeLabel(agent: AgentRecord, now: number): string {
  return agent.activeTurnStartedAt ? shortDuration(Math.max(0, now - Date.parse(agent.activeTurnStartedAt))) : relativeTime(agent.lastActivityAt || agent.updatedAt || agent.createdAt, now);
}
function countDescendants(row: DashboardRow, match: (agent: AgentRecord) => boolean): number {
  let count = 0;
  const stack: AgentTreeNode[] = [...row.node.children];
  while (stack.length) { const child = stack.pop()!; if (match(child.agent)) count++; stack.push(...child.children); }
  return count;
}
export const countRunningDescendants = (row: DashboardRow) => countDescendants(row, agent => agent.status === "running" || agent.status === "initializing");

/** Status caption beside the glyph (never the clock alone). */
function statusCaption(agent: AgentRecord, phase: Phase, signal: string | undefined, theme: PluginTheme): ReactNode {
  if (phase === "approval") return <PhaseTag theme={theme} phase={phase} count={agent.pendingPermissionCount} />;
  if (signal?.startsWith(t("secondarySessionList.failed"))) return <PhasePill theme={theme} hue="red" label={signal} />;
  if (signal && phase === "running") return <PhasePill theme={theme} hue="amber" label={signal} icon="Clock3" />;
  if (phase === "running" && agent.background && !agent.activeTurnStartedAt) {
    return <Text style={{ color: hueColor(theme, "blue", "text"), fontSize: fontSize.meta, fontWeight: "500" }}>{t("secondarySessionList.runningInBackground")}</Text>;
  }
  if (signal) return <PhasePill theme={theme} hue="amber" label={signal} icon="Clock3" />;
  return <PhaseTag theme={theme} phase={phase} />;
}

const DAY_MS = 86_400_000;
const pad2 = (value: number) => String(value).padStart(2, "0");

/** When the row entered its current phase (turn start, attention stamp, or last end). */
function statusSinceAt(agent: AgentRecord, phase: Phase): string | null {
  if (phase === "running" || phase === "starting") {
    return agent.activeTurnStartedAt ?? agent.background?.since ?? agent.lastActivityAt ?? agent.updatedAt ?? agent.createdAt;
  }
  if (activePhases.has(phase)) return agent.attentionTimestamp ?? agent.lastActivityAt ?? agent.updatedAt ?? agent.createdAt;
  return agent.observedTurnEndedAt ?? agent.lastActivityAt ?? agent.updatedAt ?? agent.createdAt;
}

/** Relative while under 24h; otherwise a local `YYYY-MM-DD HH:mm` stamp. */
function statusSinceLabel(iso: string | null, now: number): string {
  if (!iso) return "";
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return "";
  if (now - at >= DAY_MS) {
    const date = new Date(at);
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  }
  return relativeTime(at, now);
}

/** Elapsed run: live tick while working, otherwise observed turn span as `h:mm:ss`. */
function runElapsed(agent: AgentRecord, phase: Phase): { liveSince: string | null; fixedMs: number | null } {
  if ((phase === "running" || phase === "starting") && agent.activeTurnStartedAt) return { liveSince: agent.activeTurnStartedAt, fixedMs: null };
  if (phase === "running" && agent.background?.since) return { liveSince: agent.background.since, fixedMs: null };
  const start = Date.parse(agent.observedTurnStartedAt ?? ""), end = Date.parse(agent.observedTurnEndedAt ?? "");
  if (Number.isFinite(start) && Number.isFinite(end) && end >= start) return { liveSince: null, fixedMs: end - start };
  return { liveSince: null, fixedMs: null };
}

/** The one-line reason under a row that needs you (opus-B3); a plain 未读 / 待回复 without the host's note says nothing new. */
function rowReason(agent: AgentRecord, phase: Phase, now: number): ReasonLine | null {
  if (!activePhases.has(phase) || phase === "running" || phase === "starting") return null;
  if ((phase === "unread" || phase === "idle") && !agent.note) return null;
  return reasonLine(agent, now);
}

/** Mix two `#rgb`/`#rrggbb` colors (the tasks board's `borderStrong` = border stepped 35% toward a muted foreground). */
export { mixHex } from "./kit";

/** Memoized: a clock tick re-renders only rows whose time label or signal changed; running timers tick on their own. */
export const SessionRow = memo(function SessionRow({ item, theme, compact, selected, expanded, signal, rate, heartbeats, recap, ancestors, day, now, marked = false, delegatedFrom = null, boardTodo = null, fields, navigation, serverId, onSnooze, onSnoozeCancel, onToggle, onSelect, onContext, pressRef, registerRow }: {
  item: Extract<SessionItem, { kind: "row" }>; theme: PluginTheme; compact: boolean; selected: boolean; expanded: boolean; signal?: string;
  /** Output tokens per second of a running agent (from the local provider logs), when it is writing. */
  rate?: number;
  /** Heartbeats that wake this Agent (opus-B8). */
  heartbeats?: readonly HeartbeatSummary[];
  /** Its 每轮小结, judged here against the turn the row shows. */
  recap?: RecapView | null;
  /** 血脉行: this card's direct ancestors, nearest first (shared/lineage ancestorsOf); empty/absent = no row. */
  ancestors?: LineageAncestor[];
  /** 使用习惯 卡片显示字段 (shared/habits.ts): which lines/chips the card shows; absent = all on. */
  fields?: CardFields;
  /** The device's day (a limit's row: the clock): reasons say 明天 / 今天 relative to it. */
  day: number;
  /** Wall clock for relative / stamp labels (timers tick on their own). */
  now: number;
  /** Picked for 归档已读完成 and waiting for the confirmation (opus-B18). */
  marked?: boolean;
  /** Delegated by an Agent on another host (Paseo 0.13): that host's name, "" when this app has not added it. */
  delegatedFrom?: string | null;
  /** 从驻留派发出来的待办：会话卡上挂 lightbulb 状态行（不再单独成待办卡）。 */
  boardTodo?: Todo | null;
  /** The surface's navigation: the hover 打开 button opens the conversation tab with it (falls back to the drawer). */
  navigation?: PluginSurfaceProps["navigation"];
  /** This host's server id: marking read here refreshes this host's badge and 待办 at once. */
  serverId?: string;
  /** 稍后处理（悬停排，泳道规则）：延后当前阻塞的 completion/perm/issue token。 */
  onSnooze?: (agent: AgentRecord) => void;
  onSnoozeCancel?: (agent: AgentRecord) => void;
  onToggle: (agentId: string) => void; onSelect: (agentId: string) => void;
  /** A right click on the card opens the board's context menu (web; like the reference tasks board). */
  onContext?: (agentId: string, at: WindowPoint) => void;
  /** 方向键导航/抽屉关闭焦点归还：把本行的 Pressable ref 报给列板（卸载时报 null）。 */
  registerRow?: (agentId: string, node: ComponentRef<typeof Pressable> | null) => void;
  /** For the two-column board's Esc/focus-return: focus this row again when its drawer closes. */
  pressRef?: Ref<ComponentRef<typeof Pressable>>;
}) {
  const { colors } = theme;
  const { row, childUnread, childAttention, childPhase, childRunning, snoozed, snoozeUntil } = item;
  const agent = row.node.agent, children = row.node.children.length;
  // A right click on the card opens the board's context menu. A callback ref: list rows recycle, and each mount rebinds.
  const unbind = useRef<(() => void) | null>(null);
  const bindCard = useCallback((node: unknown) => { unbind.current?.(); unbind.current = onContext ? bindContextMenu(node, at => onContext(agent.id, at)) : null; }, [onContext, agent.id]);
  const phase = phaseOf(agent, snoozed), active = activePhases.has(phase), color = hueColor(theme, phases[phase].hue);
  // 使用习惯 (2.19): the context thresholds are the host's `habits` setting; every row re-renders when they change.
  const habitStore = useSettings(habitsSettings), habitValues = habitStore.status === "ready" ? habitStore.values : HABITS_DEFAULTS;
  const reason = useMemo(() => rowReason(agent, phase, day), [agent, phase, day]);
  const look = useMemo(() => recap ? recapLook(recap, { startedAt: agent.observedTurnStartedAt ?? null, endedAt: agent.observedTurnEndedAt ?? null, running: ownTurnRunning(agent) }) : null, [recap, agent]);
  // A closed session's context matters only once it is loaded again, also when its row shows the turn the host cut off.
  const pressure = agent.archivedAt || agent.status === "closed" ? null : contextPressure(agent.usage, habitValues.contextHigh / 100, habitValues.contextCritical / 100);
  const link = agent.changeRequest ?? null;
  // Room the 「!128」 chip takes at the row's bottom right, so the meta or reason line never runs under it.
  const reserve = link ? 36 + 7 * link.label.length : 0;
  // A state change seen live pops the row's mark (the full-card color wash is gone — it read as lag).
  const changes = useChangeCount(phase);
  const caption = statusCaption(agent, phase, signal, theme);
  const elapsed = runElapsed(agent, phase);
  const since = statusSinceLabel(statusSinceAt(agent, phase), now);
  const depth = Math.min(row.depth, compact ? 3 : 6);
  const checkout = agent.branch ?? (agent.checkoutKind === "worktree" ? agent.worktreeName : null);
  // Project/workspace and the status-line clock already cover place and time; branch is its own line, provider sits below.
  const provider = providerLine(agent);
  const showMeta = fields?.meta !== false;
  const showRate = !!(rate && phase === "running" && fields?.rate !== false);
  // CacheChip often returns null (no entry / hidden cold). Never let "maybe cache" open an empty wrap
  // View — that View still takes a parent gap and doubles status→branch spacing (3+3=6).
  const showCache = fields?.cache !== false && phase !== "running" && phase !== "starting" && !agent.archivedAt;
  const showChips = !!(agent.background && phase === "running")
    || !!(agent.todo && phase === "running")
    || !!(fields?.context !== false && pressure)
    || !!(fields?.heartbeats !== false && heartbeats?.length)
    || !!agent.labels["paseo.schedule-id"]
    || !!(fields?.delegated !== false && delegatedFrom !== null);
  const settled = phase === "closed" || phase === "canceled" || phase === "snoozed";
  const sessionTitle = agent.title || t("secondarySessionList.unnamedAgent");
  const generatingTitle = useTitleGenerating(agent.id);
  const titleRef = useRef<ComponentRef<typeof Text> | null>(null);
  const titleSpin = useInlineAnchor(titleRef, generatingTitle, sessionTitle);
  // Light: white card on the lane panel. Dark: raised surface2 card on the surface1 panel (Linear 卡片界线).
  // 外壳（hover 升影/边框加深/焦点环/悬停操作条）已抽进 board-shell.BoardCard，会话板与待办板共用同一份。
  const { cardHot } = boardCardPalette(theme);
  const workspace = agent.workspaceName && agent.workspaceName !== agent.projectName ? agent.workspaceName : null;
  const pathParts = depth === 0 ? [agent.projectName, workspace].filter((part): part is string => !!part) : [];
  // 悬停操作 (the tasks board's card footer): 标记已读 for an unread turn, 归档 for a quiet read one, 打开 always last.
  // The row keeps its height: the footer strip is reserved, buttons only fade in (4px drift) while hovered.
  const paseo = usePaseo(), toast = useToast(), queryCache = useQueryClient(), invalidateAttention = useInvalidateAttention();
  const markRead = useRpc(markCompletionRead);
  const [busy, setBusy] = useState<"read" | "archive" | null>(null);
  const readState = completionReadState(agent), ack = acknowledgement(agent, readState);
  const canRead = !marked && !!ack;
  // 泳道规则（2026-12）：归档看一级状态（泳道），不看二级。待我处理/暂存箱里一律可归档（未读的悬停归档会
  // 先补回执再归档，handler 在下面）；执行中/归档泳道不出现。二级状态（unread/error/quota…）不再影响显隐。
  const lane = workflowLane(agent);
  // 稍后处理生效中（泳道规则 2026-12）：待我处理卡停进暂存箱列，悬停操作组按暂存箱出——移回待我处理（取消计时）
  // 替代 移入暂存箱/稍后处理，归档照旧。
  const parked = snoozed && lane === "needsMe";
  const canArchive = !marked && !agent.archivedAt && (lane === "needsMe" || lane === "holding");
  const canOpen = !!navigation;
  // 会话工作流 (shared/workflow.ts): 移入暂存箱/暂存并#标签 first files the decision (the RPC checks the live event
  // fingerprint), then run the safe native receipt; 移回待我处理 only un-files the decision — 标为未读 (native 未查看)
  // keeps its own button, the two concepts never do each other's job. Opening the session never files it.
  const workflow = useWorkflowAction(agent, { serverId, nativeRead: async () => (ack ? markReadCore() : true) });
  const canFile = !parked && !marked && workflow.canFile, canBack = !marked && workflow.canUnfile;
  const showActions = !compact && (canRead || canFile || canBack || canArchive || canOpen);
  const openConversation = () => {
    if (habitValues.openInNewTab && openAgentInNewTab(agent.id)) return;
    if (!navigation?.openAgent) { onSelect(agent.id); return; }
    const failed = (error: unknown) => toast.error(t("coreDashboard.couldNotOpenSession", { value1: error instanceof Error ? error.message : t("coreDashboard.tryAgainLater") }));
    try { Promise.resolve(navigation.openAgent({ agentId: agent.id })).catch(failed); } catch (error) { failed(error); }
  };
  // ponytail: no 结果更新 guard here (the row has no result data); the server answers `stale` and the drawer stays the rigorous path.
  const markReadCore = async (): Promise<boolean> => {
    if (!ack) return false;
    try {
      const completionAt = ack === "question" ? null : knownCompletionAt(agent);
      const round = ack === "question" ? { startedAt: agent.observedTurnStartedAt ?? null, endedAt: agent.observedTurnEndedAt ?? null } : null;
      const answer = await markRead({ agentId: agent.id, attentionTimestamp: agent.attentionTimestamp ?? null, lastUserMessageAt: agent.lastUserMessageAt,
        ...(ack === "problem" ? { kind: "error" as const } : {}), ...(completionAt ? { completionAt } : {}), ...(round ? { round } : {}) });
      if (answer.status === "read") {
        const receipt = answer.receipt as ReadReceipt | undefined;
        if (receipt) queryCache.setQueryData(readReceiptQueryKey, (previous: { receipts: ReadReceipt[]; error: string | null } | undefined) => ({ ...previous, receipts: [...(previous?.receipts ?? []).filter(item => item.agentId !== agent.id), receipt], error: null }));
        toast.show(answer.message, { variant: "success" });
      } else toast.error(answer.message);
      void queryCache.invalidateQueries({ queryKey: readReceiptQueryKey });
      if (serverId) invalidateAttention(serverId);
      return answer.status === "read";
    } catch (error) { toast.error(error instanceof Error ? error.message : t("coreAgentDetail.couldNotSyncReadStatus")); return false; }
  };
  // 归档 is one button in both states: a read row archives as is; an unread one marks read (receipt first), then archives.
  const archiveOriginal = async () => {
    setBusy("archive");
    try {
      if (ack && !await markReadCore()) return;
      await paseo.agents.ref(agent.id).archive();
      toast.show(t("coreAgentDetail.archived"), { variant: "success" });
    }
    catch (error) { toast.error(error instanceof Error ? error.message : t("coreAgentDetail.couldNotArchiveTryAgain")); }
    finally { setBusy(null); }
  };
  const pressedHot = (state: { pressed?: boolean; hovered?: boolean }) => !!state.pressed;
  
  // 复制辅助函数：阻止事件冒泡并复制到剪贴板
  const handleCopy = useCallback(async (text: string, e: { stopPropagation: () => void }) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(text);
      toast.show(t("coreAgentDetail.copiedToClipboard"), { variant: "success" });
    } catch (err) {
      console.error("复制失败", err);
      toast.error(t("coreAgentDetail.couldNotCopy"));
    }
  }, [toast]);
  
  // 复制项目路径（点击面包屑第一段）
  const handleCopyProjectPath = useCallback((e: { stopPropagation: () => void }) => {
    e.stopPropagation();
    const projectName = agent.projectName;
    const projectPath = agent.projectRootPath || agent.cwd;
    if (projectName && projectPath) {
      void handleCopy(`${projectName}@${projectPath}`, e as any);
    }
  }, [agent, handleCopy]);
  
  // 复制工作区路径（点击面包屑后续段）
  const handleCopyWorkspacePath = useCallback((e: { stopPropagation: () => void }) => {
    e.stopPropagation();
    const workspaceName = agent.workspaceName;
    const worktreePath = agent.worktreePath || agent.cwd;
    if (workspaceName && worktreePath) {
      void handleCopy(`${workspaceName}@${worktreePath}`, e as any);
    }
  }, [agent, handleCopy]);
  
  return <View ref={bindCard} style={{ marginBottom: space.sm, ...(depth ? { marginLeft: 16 + (depth - 1) * 22, paddingLeft: 6, borderLeftWidth: hairline, borderLeftColor: colors.border } : undefined) }}>
    {/* One card shell wraps the row, the 子 Agent toggle and the hover actions (sibling buttons — web must not nest them).
        The shell owns the hover state: crossing between children keeps the footer out (no per-child flicker). */}
    <BoardCard theme={theme} selected={selected} dimmed={!!row.context} onPress={() => onSelect(agent.id)}
      accessibilityLabel={t("secondarySessionList.view", { value1: sessionTitle, value2: stateName(agent), value3: marked ? t("secondarySessionList.awaitingArchive") : "" })}
      pressRef={node => { if (typeof pressRef === "function") pressRef(node); else if (pressRef) pressRef.current = node; registerRow?.(agent.id, node); }}
      tightBody={children > 0 || workflow.tags.length > 0}
        body={<View style={{ gap: space.xxs + 1 }}>
          {fields?.path !== false && pathParts.length ? <Text numberOfLines={1} style={{ color: colors.foregroundMuted, fontSize: fontSize.meta, lineHeight: 17, fontWeight: "400" }}>
            {pathParts.map((part, index) => <Text 
              key={`${part}:${index}`} 
              style={index === 0 ? { color: hueColor(theme, "blue", "text"), cursor: "pointer", textDecorationLine: "none" } : { color: hueColor(theme, "orange", "text"), cursor: "pointer", textDecorationLine: "none" }}
              onClick={index === 0 ? handleCopyProjectPath : handleCopyWorkspacePath}
              onMouseEnter={(e: any) => { e.currentTarget.style.textDecorationLine = "underline"; }}
              onMouseLeave={(e: any) => { e.currentTarget.style.textDecorationLine = "none"; }}
              title={index === 0 ? "点击复制 项目名@项目路径" : "点击复制 工作区名@工作区路径"}
            >{index ? " > " : ""}{part}</Text>)}
          </Text> : null}
          <View style={{ position: "relative" }}>
            <Text ref={titleRef} numberOfLines={2} style={{ color: settled ? colors.foregroundMuted : colors.foreground, fontSize: fontSize.body, lineHeight: 20, fontWeight: active ? "600" : "500" }}>{sessionTitle}</Text>
            {generatingTitle && titleSpin ? <View pointerEvents="none" style={{ position: "absolute", left: titleSpin.left, top: titleSpin.top }}><Spinner size={10} color={hueColor(theme, "run")} /></View> : null}
          </View>
          <View accessibilityLabel={readLabel(agent)} style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: space.xxs + 1 }}>
            <Pop count={changes} size={10}><StatusGlyph theme={theme} phase={phase} size={10} /></Pop>
            {caption}
            {elapsed.liveSince || elapsed.fixedMs !== null ? <>
              <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta }}>·</Text>
              {elapsed.liveSince
                ? <LiveTimer since={elapsed.liveSince} color={hueColor(theme, "blue", "text")} />
                : <Text style={{ color: hueColor(theme, "blue", "text"), fontSize: fontSize.meta, fontWeight: "500", fontVariant: ["tabular-nums"] }}>{clock(elapsed.fixedMs!)}</Text>}
            </> : null}
            {snoozed && snoozeUntil && Date.parse(snoozeUntil) > now ? <>
              <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta }}>·</Text>
              <SnoozeCountdown until={snoozeUntil} color={hueColor(theme, phases.snoozed.hue, "text")} />
            </> : since ? <>
              <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta }}>·</Text>
              <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta, fontVariant: ["tabular-nums"] }}>{since}</Text>
            </> : null}
          </View>
          {boardTodo ? <BoardTodoStatus theme={theme} todo={boardTodo} now={now} /> : null}
          {/* 每轮小结: the second line, the goal, progress and next step in a few words. */}
          {fields?.recap !== false && look ? <RecapLine theme={theme} look={look} /> : null}
          {/* Chips / branch / provider / reason are siblings under the card's single gap (space.xxs + 1).
              Nested wrappers used to stack gaps (empty chips row + meta gap:2), so status→branch looked ~6px
              while branch→provider was 2px and provider→reason 3px. */}
          {showChips ? <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: space.xs + 1, rowGap: space.xxs + 1, paddingRight: link && !reason && !showMeta && !showRate && !showCache ? reserve : 0 }}>
            {agent.background && phase === "running" ? <BackgroundChip theme={theme} agent={agent} /> : null}
            {agent.todo && phase === "running" ? <TodoChip theme={theme} todo={agent.todo} /> : null}
            {fields?.context !== false && pressure ? <ContextChip theme={theme} percent={pressure.percent} critical={pressure.level === "critical"} /> : null}
            {fields?.heartbeats !== false && heartbeats?.length ? <HeartbeatBadge theme={theme} heartbeats={heartbeats} /> : null}
            {agent.labels["paseo.schedule-id"] ? <ScheduleBadge theme={theme} /> : null}
            {fields?.delegated !== false && delegatedFrom !== null ? <DelegatedChip theme={theme} host={delegatedFrom} /> : null}
          </View> : null}
          {/* 提示缓存倒计时 (2.17): own meta line like branch/provider; not on running rows (each request warms it again). */}
          {showCache ? <CacheChip theme={theme} agentId={agent.id} showCold={active} style={{ paddingRight: link && !reason ? reserve : 0 }} /> : null}
          {showRate ? <View accessibilityLabel={t("secondarySessionList.outputtingTokensPerSecond", { value1: rate!.toFixed(1) })} style={{ flexDirection: "row", alignItems: "center", gap: space.xs + 1, minWidth: 0, paddingRight: link && !reason ? reserve : 0 }}>
            <Icon name="Zap" size={11} color={hueColor(theme, "violet")} />
            <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, color: hueColor(theme, "violet", "text"), fontSize: fontSize.meta, lineHeight: 17, fontWeight: "500", fontVariant: ["tabular-nums"] }}>{rate! >= 100 ? Math.round(rate!) : rate!.toFixed(1).replace(/\.0$/, "")}{t("secondarySessionList.tokS")}</Text>
          </View> : null}
          {showMeta && depth === 0 && checkout ? <View accessibilityLabel={agent.branch ? t("secondaryUi.branch", { value1: checkout }) : checkout} style={{ flexDirection: "row", alignItems: "center", gap: space.xs + 1, minWidth: 0, paddingRight: link && !reason ? reserve : 0 }}>
            <Icon name={agent.branch ? "GitBranch" : "GitFork"} size={11} color={hueColor(theme, "amber")} />
            {/* flex 占位给截断，复制只绑在文字宽度上（空白点到卡片选中） */}
            <View style={{ flex: 1, minWidth: 0, flexDirection: "row" }}>
              <Text numberOfLines={1} onClick={(e: any) => handleCopy(checkout, e)}
                style={{ maxWidth: "100%", color: hueColor(theme, "amber", "text"), fontSize: fontSize.meta, lineHeight: 17, fontWeight: "500", cursor: "pointer" }}
                onMouseEnter={(e: any) => { e.currentTarget.style.textDecorationLine = "underline"; }}
                onMouseLeave={(e: any) => { e.currentTarget.style.textDecorationLine = "none"; }}
                title="点击复制">{checkout}</Text>
            </View>
          </View> : null}
          {showMeta ? <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs + 1, minWidth: 0, paddingRight: link && !reason ? reserve : 0 }}>
            <Icon name="RobotArm" size={11} color={colors.foregroundMuted} />
            <View style={{ flex: 1, minWidth: 0, flexDirection: "row" }}>
              <Text numberOfLines={1} onClick={(e: any) => handleCopy(provider, e)}
                style={{ maxWidth: "100%", color: colors.foregroundMuted, fontSize: fontSize.meta, lineHeight: 17, cursor: "pointer" }}
                onMouseEnter={(e: any) => { e.currentTarget.style.textDecorationLine = "underline"; }}
                onMouseLeave={(e: any) => { e.currentTarget.style.textDecorationLine = "none"; }}
                title="点击复制">{[provider, row.node.cycleBroken ? t("secondarySessionList.aCycleInTheParentRelationship") : null].filter(Boolean).join(t("kitUi.metaSeparator"))}</Text>
            </View>
          </View> : null}
          {/* 血脉行 (direct ancestors): 顶层卡缺上下文时补回「从哪来」；嵌套卡 (depth>0) 父卡就在头顶，缩进已表达血缘，不重复。 */}
          {fields?.lineage !== false && depth === 0 && ancestors?.length ? <LineageRow theme={theme} chain={ancestors} onOpen={onSelect} /> : null}
          {reason ? <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs, minWidth: 0, paddingRight: reserve }}>
            <Icon name={reason.icon} size={12} color={hueColor(theme, reason.hue)} />
            <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, color: hueColor(theme, reason.hue, "text"), fontSize: fontSize.meta, lineHeight: 17, fontWeight: "500" }}>{reason.text}</Text>
          </View> : null}
        </View>}
    below={<>
      {/* 人工标签: their own strip inside the shell, a sibling of the card button — web must not nest buttons
          (RN-web renders every accessibilityRole="button" as a real <button>; the footer/子 agent strips do the same). */}
      {workflow.tags.length ? <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.xs + 1, paddingHorizontal: space.md, paddingBottom: children > 0 ? space.xs : space.sm + 2 }}>
        <WorkflowTagChips theme={theme} tags={workflow.tags} onPress={workflow.openTags} />
      </View> : null}
      {link ? <ChangeRequestChip theme={theme} link={link} /> : null}
      {children > 0 ? <Pressable accessibilityRole="button" accessibilityLabel={expanded ? t("secondarySessionList.collapseSubagents", { name: agent.title }) : t("secondarySessionList.expandSubagents", { name: agent.title })} accessibilityState={{ expanded }} {...aria({ expanded })} onPress={() => onToggle(agent.id)} hitSlop={{ top: 4, bottom: 6, left: 6, right: 6 }}
        style={state => ({ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.xs, minHeight: 28, paddingHorizontal: space.md, paddingBottom: space.sm, backgroundColor: pressedHot(state as { pressed?: boolean; hovered?: boolean }) ? cardHot : "transparent" })}>
        <Icon name={expanded ? "ChevronDown" : "ChevronRight"} size={12} color={colors.foregroundMuted} />
        <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta }}>{t("secondarySessionList.subagents", { count: children })}</Text>
        {childAttention > 0 && childPhase ? <ChildAttention theme={theme} count={childAttention} phase={childPhase} /> : null}
        {childRunning > 0 ? <><Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta }}>·</Text><Spinner size={10} color={hueColor(theme, "run")} /><Text style={{ color: hueColor(theme, "run", "text"), fontSize: fontSize.meta }}>{t("secondarySessionList.running2", { value1: childRunning })}</Text></> : null}
        {childUnread > 0 ? <Text style={{ color: hueColor(theme, "pink", "text"), fontSize: fontSize.meta, fontWeight: "600" }}>{t("secondarySessionList.unread", { value1: childUnread })}</Text> : null}
      </Pressable> : null}
    </>}
    footer={showActions ? <>
      {/* 悬停操作 (the tasks board's footer): the strip keeps its height so hovering moves nothing; the buttons fade in
          (4px drift), right-aligned, 打开 last. On touch there is no hover — tapping the row opens the drawer.
          泳道规则（2026-12）: 待我处理一律给 移入暂存箱/稍后处理/归档 三件套，二级状态不挑。 */}
      {canFile ? <BoardCardAction theme={theme} icon="CheckCheck" label={t("workflowActions.moveToHolding")} disabled={busy !== null || workflow.busy !== null} onPress={() => workflow.moveToHolding()} /> : null}
      {lane === "needsMe" && !parked && onSnooze && snoozeToken(agent) ? <BoardCardAction theme={theme} icon="Clock3" label={t("coreAgentDetail.snooze")} disabled={busy !== null} onPress={() => onSnooze(agent)} /> : null}
      {parked && onSnoozeCancel ? <BoardCardAction theme={theme} icon="RotateCcw" label={t("workflowActions.backToPending")} disabled={busy !== null} onPress={() => void onSnoozeCancel(agent)} />
        : canBack ? <BoardCardAction theme={theme} icon="RotateCcw" label={t("workflowActions.backToPending")} disabled={workflow.busy !== null} onPress={() => void workflow.backToPending()} /> : null}
      {canArchive ? <BoardCardAction theme={theme} icon="Archive" label={t("coreAgentDetail.archive")} disabled={busy !== null} onPress={() => void archiveOriginal()} /> : null}
      {canOpen ? <BoardCardAction theme={theme} label={t("coreAgentDetail.openSession")} icon="ArrowUpRight" trailing onPress={openConversation} /> : null}
    </> : null}
  />
    {workflow.tagSheet(theme)}
  </View>;
});

/** 血脉行: `🔥 父标题 › 祖标题 …共N辈` — one ellipsized line for the card's direct ancestors (shared/lineage
 * ancestorsOf); no ancestors, no row, so cards without lineage keep their height. Every name taps through to that
 * ancestor's detail — which carries the same row, so a long chain walks up step by step instead of printing itself
 * on one card. FlameKindling (lucide) = 血脉/薪火相传; edge kind still reads from the name hue: 分叉 fork violet, 委派 child indigo (DelegatedChip 同色). */
function LineageRow({ theme, chain, onOpen }: { theme: PluginTheme; chain: readonly LineageAncestor[]; onOpen: (agentId: string) => void }) {
  const { colors } = theme;
  const head = chain[0]!;
  const shown = chain.slice(0, 2);
  return <View accessibilityLabel={t("secondarySessionList.lineageRow", { value1: head.agent.title || t("secondarySessionList.unnamedAgent"), value2: chain.length })}
    style={{ flexDirection: "row", alignItems: "center", gap: space.xs, minWidth: 0, paddingRight: 4 }}>
    <Icon name="FlameKindling" size={11} color={hueColor(theme, head.kind === "child" ? "indigo" : "violet")} />
    {shown.map((step, index) => <Fragment key={step.agent.id}>
      {index ? <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta }}>›</Text> : null}
      <Pressable accessibilityRole="button" accessibilityLabel={t("secondarySessionList.openAncestor", { value1: step.agent.title || t("secondarySessionList.unnamedAgent") })}
        onPress={() => onOpen(step.agent.id)} hitSlop={4} style={{ flexShrink: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ color: hueColor(theme, step.kind === "child" ? "indigo" : "violet", "text"), fontSize: fontSize.meta, lineHeight: 17, fontWeight: "500" }}>
          {step.agent.title || t("secondarySessionList.unnamedAgent")}
        </Text>
      </Pressable>
    </Fragment>)}
    {chain.length > shown.length ? <Text numberOfLines={1} style={{ color: colors.foregroundMuted, fontSize: fontSize.meta, flexShrink: 0, fontVariant: ["tabular-nums"] }}>
      …{t("secondarySessionList.lineageDepth", { count: chain.length })}
    </Text> : null}
  </View>;
}

/** Chinese count contract before catalog extraction: {count} 个需要处理. Uses the most urgent child's color and mark (P3-3). */
function ChildAttention({ theme, count, phase }: { theme: PluginTheme; count: number; phase: AttentionPhase }) {  const look = phases[phase];
  return <View style={{ flexDirection: "row", alignItems: "center", gap: space.xxs + 1 }}>
    <Text style={{ color: theme.colors.foregroundMuted, fontSize: fontSize.meta }}>·</Text>
    <Icon name={look.icon} size={11} color={hueColor(theme, look.hue)} />
    <Text style={{ color: hueColor(theme, look.hue, "text"), fontSize: fontSize.meta, fontWeight: "600", fontVariant: ["tabular-nums"] }}>{t("secondarySessionList.needYou", { count: count })}</Text>
  </View>;
}

/** 「3/7 · 正在跑测试」: the running turn's todo list, how far it got and the step it is on (opus-B12). */
function TodoChip({ theme, todo }: { theme: PluginTheme; todo: AgentTodo }) {
  const color = hueColor(theme, "cyan"), text = hueColor(theme, "cyan", "text"), share = todo.total ? todo.done / todo.total : 0;
  return <View accessibilityLabel={t("secondarySessionList.taskProgress", { value1: todo.done, value2: todo.total, value3: todo.current ? t("secondarySessionList.workingOn", { value1: todo.current }) : "" })}
    style={{ flexDirection: "row", alignItems: "center", gap: space.xs, flexShrink: 1, minWidth: 0, maxWidth: 240, paddingHorizontal: space.xs + 2, height: 18, borderRadius: radius.sm }}>
    <View style={{ width: 18, height: 4, borderRadius: 2, overflow: "hidden", backgroundColor: tint(color, 0.3) }}><View style={{ width: `${Math.round(share * 100)}%`, height: 4, backgroundColor: color }} /></View>
    <Text style={{ color: text, fontSize: fontSize.meta, fontWeight: "500", fontVariant: ["tabular-nums"] }}>{todo.done}/{todo.total}</Text>
    {todo.current ? <Text numberOfLines={1} style={{ flexShrink: 1, color: text, fontSize: fontSize.meta, fontWeight: "500" }}>· {todo.current}</Text> : null}
  </View>;
}

/** 「上下文 87%」 amber from 85 %, red from 95 % (opus-B13): the Agent is about to compact or run out of room. */
function ContextChip({ theme, percent, critical }: { theme: PluginTheme; percent: number; critical: boolean }) {
  const hue: Hue = critical ? "red" : "amber", color = hueColor(theme, hue);
  return <View accessibilityLabel={t("secondarySessionList.contextUsed", { value1: percent, value2: critical ? t("secondarySessionList.almostFull") : "" })} style={{ flexDirection: "row", alignItems: "center", gap: space.xxs + 1, height: 18, paddingHorizontal: space.xs + 2, borderRadius: radius.sm, backgroundColor: critical ? color : "transparent" }}>
    <Icon name="Gauge" size={10} color={critical ? "#ffffff" : color} />
    <Text style={{ color: critical ? "#ffffff" : hueColor(theme, hue, "text"), fontSize: fontSize.meta, fontWeight: critical ? "600" : "500", fontVariant: ["tabular-nums"] }}>{t("secondarySessionList.context", { value1: percent })}</Text>
  </View>;
}

/** 「!42」 / 「#17」: the merge or pull request a reply linked to (opus-B16); opens in the browser. */
function ChangeRequestChip({ theme, link }: { theme: PluginTheme; link: NonNullable<AgentRecord["changeRequest"]> }) {
  const toast = useToast(), hue: Hue = link.kind === "mr" ? "indigo" : "blue", color = hueColor(theme, hue);
  const open = () => { void openExternalUrl(link.url).catch(() => toast.error(t("secondarySessionList.couldNotOpenLinkYouCan"))); };
  return <Pressable accessibilityRole="link" accessibilityLabel={t("secondarySessionList.open", { value1: link.kind === "mr" ? t("secondarySessionList.mergeRequest") : t("secondarySessionList.pullRequest"), value2: link.label })} onPress={open} hitSlop={6}
    style={state => ({ position: "absolute", right: space.md, bottom: space.sm + 2, flexDirection: "row", alignItems: "center", gap: space.xxs + 1, height: 20, paddingHorizontal: space.xs + 2, borderRadius: radius.sm,
      backgroundColor: state.pressed || (state as { hovered?: boolean }).hovered ? theme.colors.surface1 : theme.colors.surface2, borderWidth: hairline, borderColor: theme.colors.border })}>
    <Icon name={link.kind === "mr" ? "GitMerge" : "GitPullRequest"} size={11} color={color} />
    <Text style={{ color: hueColor(theme, hue, "text"), fontSize: fontSize.meta, fontWeight: "500", fontVariant: ["tabular-nums"] }}>{link.label}</Text>
  </Pressable>;
}

/** 「后台 · 实现折叠」: what the subagents still running after the Agent's own turn work on. */
/** Paseo 0.13: an Agent on another host created this one; its parent hears when it finishes, as with any subagent. */
function DelegatedChip({ theme, host }: { theme: PluginTheme; host: string }) {
  const color = hueColor(theme, "indigo");
  return <View accessibilityLabel={host ? t("secondarySessionList.delegatedFromHost", { host }) : t("secondarySessionList.delegatedFromAnotherHost")}
    style={{ flexDirection: "row", alignItems: "center", gap: space.xxs + 1, flexShrink: 1, minWidth: 0, maxWidth: 200, paddingHorizontal: space.xs + 2, height: 18, borderRadius: radius.sm }}>
    <Icon name="Network" size={10} color={color} />
    <Text numberOfLines={1} style={{ flexShrink: 1, color: hueColor(theme, "indigo", "text"), fontSize: fontSize.meta, fontWeight: "500" }}>{host ? t("secondarySessionList.fromHost", { host }) : t("secondarySessionList.fromAnotherHost")}</Text>
  </View>;
}

function BackgroundChip({ theme, agent }: { theme: PluginTheme; agent: AgentRecord }) {
  const background = agent.background!, color = hueColor(theme, "blue");
  const label = background.running > 1 ? t("secondarySessionList.backgroundSubtasks", { value1: background.running }) : t("secondarySessionList.background2", { value1: background.labels[0] ?? t("secondarySessionList.subtasks") });
  return <View accessibilityLabel={t("secondarySessionList.backgroundSubtasksRunning", { value1: background.running, value2: background.labels.length ? t("secondarySessionList.message", { value1: joinList(background.labels) }) : "" })}
    style={{ flexDirection: "row", alignItems: "center", gap: space.xxs + 1, flexShrink: 1, minWidth: 0, maxWidth: 220, minHeight: 18 }}>
    <Spinner size={10} color={color} />
    <Text numberOfLines={1} style={{ flexShrink: 1, color: hueColor(theme, "blue", "text"), fontSize: fontSize.meta, fontWeight: "500" }}>{label}</Text>
  </View>;
}

/** Group header with the group's own mark: a waiting hand, a spinner for work in progress, a clock for the rest. */
export function GroupHeader({ theme, group, title, count }: { theme: PluginTheme; group: DashboardGroup; title: string; count: number }) {
  return <BoardLaneHeader theme={theme} title={title} count={count} spin={group === "running"}
    icon={group === "attention" ? "Megaphone" : "History"}
    hue={group === "attention" ? "warn" : group === "running" ? "run" : "muted"} />;
}

export function SessionList({ items, theme, compact, selectedId, expanded, forceExpanded = false, now, signals, rates, heartbeats, recaps, recapsRevision = "", ancestors, ancestorsRevision = "", marked, fields, serverId, navigation, boardTodos, empty, listRef, onScrollEnd, onToggle, onSelect, onContext, onSnooze, onSnoozeCancel }: {
  items: readonly SessionItem[]; theme: PluginTheme; compact: boolean; selectedId: string | null; expanded: ReadonlySet<string>; forceExpanded?: boolean; now: number; signals: ReadonlyMap<string, string>;
  rates?: ReadonlyMap<string, number>;
  heartbeats?: ReadonlyMap<string, HeartbeatSummary[]>;
  /** 每轮小结 by Agent (absent while they are off), and their revision, so rows draw again when one changes. */
  recaps?: ReadonlyMap<string, RecapView>; recapsRevision?: string;
  /** 卡片血脉行: per-card direct-ancestor chains (shared/lineage ancestorsOf), and the scan revision that produced them. */
  ancestors?: ReadonlyMap<string, LineageAncestor[]>; ancestorsRevision?: string;
  /** Rows waiting for the 归档 confirmation. */
  marked?: ReadonlySet<string>;
  /** 使用习惯 卡片显示字段 (shared/habits.ts). */
  fields?: CardFields;
  /** This host's server id: rows delegated from another host say which; hover 标记已读 refreshes its badge. */
  serverId?: string;
  /** Opens the hover footer's 打开 in the conversation tab (`openAgent`). */
  navigation?: PluginSurfaceProps["navigation"];
  boardTodos?: ReadonlyMap<string, Todo>;
  empty: ReactNode; listRef?: Ref<NativeFlatList<SessionItem>>; onScrollEnd?: (offset: number) => void;
  onToggle: (agentId: string) => void; onSelect: (agentId: string) => void;
  /** A right click on a card opens the board's context menu (web). */
  onContext?: (agentId: string, at: WindowPoint) => void;
  /** 稍后处理（悬停排）: defers this agent's blocking token. */
  onSnooze?: (agent: AgentRecord) => void;
  onSnoozeCancel?: (agent: AgentRecord) => void;
}) {
  // Rows re-render only when a shown rate changes (rounded to 0.1 tok/s).
  const ratesKey = useMemo(() => [...(rates ?? [])].map(([id, rate]) => `${id}:${rate.toFixed(1)}`).join(","), [rates]);
  const fieldsKey = useMemo(() => (fields ? JSON.stringify(fields) : ""), [fields]);
  const boardTodosKey = useMemo(() => boardTodos?.size
    ? [...boardTodos.entries()].map(([id, todo]) => `${id}:${todo.status}:${todo.updatedAt}`).join(",")
    : "", [boardTodos]);
  const scrollEnd = onScrollEnd ? (event: NativeSyntheticEvent<NativeScrollEvent>) => onScrollEnd(event.nativeEvent.contentOffset.y) : undefined;
  const hostLabels = useHostLabels();
  const listBg = isDarkTheme(theme) ? theme.colors.surface0 : theme.colors.surface1;
  return <FlatList ref={listRef} data={items as SessionItem[]} keyExtractor={item => item.key} style={{ flex: 1, minHeight: 0, backgroundColor: listBg }} contentContainerStyle={{ paddingHorizontal: space.sm, paddingTop: space.xs, paddingBottom: space.xl }}
    onScrollEndDrag={scrollEnd} onMomentumScrollEnd={scrollEnd}
    initialNumToRender={18} maxToRenderPerBatch={20} windowSize={7} keyboardShouldPersistTaps="handled" extraData={`${now}:${selectedId}:${expanded.size}:${forceExpanded}:${signals.size}:${ratesKey}:${heartbeats?.size ?? 0}:${marked?.size ?? 0}:${recapsRevision}:${ancestorsRevision}:${hostLabels.size}:${fieldsKey}:${boardTodosKey}`}
    ListEmptyComponent={<View>{empty}</View>}
    renderItem={({ item }) => {
      if (item.kind === "section") return <GroupHeader theme={theme} group={item.group} title={item.title} count={item.count} />;
      return <SessionRowItem item={item} theme={theme} compact={compact} selectedId={selectedId} expanded={expanded} forceExpanded={forceExpanded} now={now} signals={signals} rates={rates} heartbeats={heartbeats} recaps={recaps} ancestors={ancestors} marked={marked} fields={fields} serverId={serverId} navigation={navigation} boardTodos={boardTodos} onSnooze={onSnooze} onSnoozeCancel={onSnoozeCancel} onToggle={onToggle} onSelect={onSelect} onContext={onContext} />;
    }} />;
}
/** Midnight of the device's day: rows without a live clock re-render once a day for 明天 / 今天. */
const dayOf = (now: number) => { const date = new Date(now); return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime(); };

/** One row with its per-item lookups (heartbeats, delegated-from label), shared by the single column and the two-column board. */
export function SessionRowItem({ item, theme, compact, selectedId, expanded, forceExpanded = false, now, signals, rates, heartbeats, recaps, ancestors, marked, fields, serverId, navigation, boardTodos, copy = false, onSnooze, onSnoozeCancel, onToggle, onSelect, onContext, pressRef, registerRow }: {
  item: Extract<SessionItem, { kind: "row" }>; theme: PluginTheme; compact: boolean; selectedId: string | null; expanded: ReadonlySet<string>; forceExpanded?: boolean; now: number;
  signals: ReadonlyMap<string, string>; rates?: ReadonlyMap<string, number>; heartbeats?: ReadonlyMap<string, HeartbeatSummary[]>;
  recaps?: ReadonlyMap<string, RecapView>; marked?: ReadonlySet<string>; fields?: CardFields; serverId?: string; navigation?: PluginSurfaceProps["navigation"];
  /** 卡片血脉行: per-card direct-ancestor chains (shared/lineage ancestorsOf); absent or empty = the row stays off. */
  ancestors?: ReadonlyMap<string, LineageAncestor[]>;
  /** 派发待办索引（agentId → todo），会话卡挂 lightbulb 状态行。 */
  boardTodos?: ReadonlyMap<string, Todo>;
  /** 泳道动效的副本卡（better-paseo copy）：不向板的 store 注册自己。 */
  copy?: boolean;
  onSnooze?: (agent: AgentRecord) => void;
  onSnoozeCancel?: (agent: AgentRecord) => void;
  onToggle: (agentId: string) => void; onSelect: (agentId: string) => void; onContext?: (agentId: string, at: WindowPoint) => void; pressRef?: Ref<ComponentRef<typeof Pressable>>;
  /** 卡片 Pressable ref 注册（列板的方向键滚动跟随/抽屉关闭焦点归还用；列表模式不注册）。 */
  registerRow?: (agentId: string, node: ComponentRef<typeof Pressable> | null) => void;
}) {
  const id = item.row.node.agent.id, from = parentServerOf(item.row.node.agent, serverId);
  const hostLabels = useHostLabels();
  // 行内订阅 todos：FlatList extraData 不含 boardTodos 时父级不会重绘行，派发后状态行会一直缺；
  // 直接订 query 后 mutation/轮询一写进 cache，本行自己更新。label 兜底防 agentId 指针偶发对不上。
  const todos = useTodos();
  const boardTodo = useMemo(() => {
    const live = todos.data?.mode === "full" ? todosByAgentId(todos.data.todos).get(id) : undefined;
    if (live) return live;
    const labeled = item.row.node.agent.labels?.["c4isr.todo"];
    if (labeled && todos.data?.mode === "full") {
      const hit = todos.data.todos.find(entry => entry.id === labeled && entry.status !== "backlog" && entry.status !== "ready");
      if (hit) return hit;
    }
    return boardTodos?.get(id) ?? null;
  }, [todos.data, id, item.row.node.agent.labels, boardTodos]);
  // The page clock ticks every 30 s, but a row's labels are minute-granular (relativeTime, stamps), and the running
  // timer and snooze countdown tick on their own. Bucket `now` to the minute so a tick is a memo no-op for every
  // row; labels settle at the minute boundary (up to a minute coarser than before — ponytail: per-row label diffing if that shows).
  const minute = Math.floor(now / 60_000) * 60_000;
  // 泳道动效（better-paseo useCardMotion）：槽位（本 View）向板的 store 注册，量的是它；卡自己动。
  // 板外（单列列表）、native、副本：无值，纯包裹。collapsable={false} 挡住 Yoga 折叠空 View，否则量不到。
  const nodeRef = useRef<View>(null);
  const motion = useCardMotion(id, nodeRef, copy);
  return <View ref={nodeRef} collapsable={false}>
    <Animated.View style={motion ? { opacity: motion.opacity, transform: [{ translateX: motion.x }, { translateY: motion.y }] } : undefined}>
      <SessionRow item={item} theme={theme} compact={compact} selected={id === selectedId} expanded={forceExpanded || expanded.has(id)} now={minute}
        signal={signals.get(id)} rate={rates?.get(id)} heartbeats={heartbeats?.get(id)} recap={recaps?.get(id) ?? null} day={item.row.node.agent.stop ? minute : dayOf(minute)}
        ancestors={ancestors?.get(id)} boardTodo={boardTodo}
        marked={marked?.has(id) ?? false} delegatedFrom={from ? hostLabels.get(from) ?? "" : null} fields={fields} navigation={navigation} serverId={serverId} onSnooze={onSnooze} onSnoozeCancel={onSnoozeCancel} onToggle={onToggle} onSelect={onSelect} onContext={onContext} pressRef={pressRef} registerRow={copy ? undefined : registerRow} />
    </Animated.View>
  </View>;
}

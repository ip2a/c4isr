import { joinList } from "../shared/i18n";
import { currentLanguage } from "../shared/i18n";
import { HABITS_DEFAULTS, habitsSettings } from "../shared/habits";
import { t } from "../shared/text";
import { Fragment, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import { Text, View } from "react-native";
import { usePaseo, useRpc, useSettings, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { FlatList, Icon, ScrollView, copyText, useToast } from "@getpaseo/plugin/client/react-native";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { PluginTheme } from "@getpaseo/plugin";
import { acknowledgement, applyReadReceipt, completionReadState, formatTokens, knownCompletionAt, observedRound, ownTurnRunning, parentServerOf, sameResultSource, stopUnseen, waitingKind, type AgentRecord } from "../shared/model";
import { ancestorsOf, FORK_SOURCE_LABEL, parentOf, type EdgeKind } from "../shared/lineage";
import { forkEdgeMap } from "../shared/lineage-rpc";
import { snoozeAvailable, snoozeToken } from "../shared/preferences";
import { eventLabel, type TelemetrySnapshot } from "../shared/telemetry";
import type { HeartbeatSummary } from "../shared/schedules";
import { getSessionEvidence } from "../shared/history";
import { getAgentResult, mergeAgentResult, type AgentResultState } from "../shared/results";
import { markCompletionRead, markCompletionUnread, type ReadReceipt } from "../shared/read-state";
import { stopAgentRpc } from "../shared/stop";
import { ActionMenu, Badge, Banner, BottomBar, Button, Divider, EmptyState, IconButton, MetaLine, Row, SectionHeader, Skeleton, Tabs, Toolbar, compactNumber, fontSize, formatDuration, hairline, relativeTime, space, toneColor, type ButtonVariant, type MenuAction } from "./kit";
import { IdentityLine, InfoButton, KeyValue, PaneLabel, StatRow, checkoutName, providerLine, stateName, statusNames, useClock } from "./ui";
import { EventGlyph, PhaseLine, StatusGlyph, hueColor, phaseOf } from "./status";
import { CodeBlock, TimelineContent } from "./timeline-view";
import { PinnedInput, ResultView, permissionRequests } from "./result-view";
import { SubtasksView } from "./subtasks-view";
import { TerminalView } from "./terminal-view";
import { useLineage } from "./use-lineage";
import { InsightsPanel } from "./insights";
import { useTimeline } from "./use-timeline";
import { useDigest } from "./use-digest";
import { AgentDigest } from "./agent-digest";
import { readingMemory } from "./reading-cache";
import { readReceiptQueryKey } from "./use-read-receipts";
import { telemetryQueryKey } from "./use-telemetry";
import { useInvalidateAttention } from "./attention-context";
import { recapLook } from "../shared/recap";
import { useRecaps } from "./use-recaps";
import { RecapCard } from "./recap";
import { useForeground } from "./use-foreground";
import { useHostLabels } from "./hosts";
import { useObservatory } from "./use-observatory";
import { RecordedRunResult, ScheduleRunCard } from "./schedule-run-card";
import { heartbeatsQueryKey, useScheduleRun } from "./use-schedules";
import { HeartbeatCard } from "./heartbeat-card";
import { StopCard } from "./stop-card";
import { IssueCard } from "./issue-card";
import { useRestoreSession } from "./use-restore";
import type { ScheduleFocus } from "./schedule-focus";
import { describeRunError, knownRunError } from "../shared/schedules";
import { CacheChip } from "./cache-clock";
import { DeferredList, useDeferredQueue } from "./deferred";
import { isScheduledView } from "./schedule-send";
import { useRenameAgent } from "./use-rename";
import { ContextMenu } from "./context-menu";
import { bindContextMenu, openAgentInNewTab, type WindowPoint } from "./web";
import { useWorkflowAction } from "./use-workflow-action";
import { WorkflowTagChips } from "./workflow-tags";
import { workflowTagLabel } from "../shared/workflow-tags";

interface AgentDetailProps { hostId: string; agent: AgentRecord;
  /** The page's Agents (for 子任务); the panel passes none and reads the directory only while 子任务 is open. */ agents?: AgentRecord[]; theme: PluginTheme; compact: boolean; navigation?: PluginSurfaceProps["navigation"]; onSelectAgent: (id: string) => void;
  /** Back to the list; without it (the 执行详情 panel shows one Agent) there is nothing to close. */ onClose?: () => void;
  telemetry?: TelemetrySnapshot; onReadNext?: (receipt: ReadReceipt) => void; onSnooze?: (agent: AgentRecord) => Promise<void>; queue?: { index: number; total: number }; initialEvidenceRef?: string;
  /** Opens 定时运行 on this Agent's schedule (and run). */ onOpenSchedules?: (focus: ScheduleFocus) => void;
  /** A reply was sent from this detail (free text or quick reply): the board advances selection to the next card. */ onReplied?: () => void;
  /** Heartbeats that wake this Agent (opus-B8). */ heartbeats?: readonly HeartbeatSummary[];
  /** Extra menu entries from the host view, e.g. 在C4ISR中查看 in the panel. */ extraActions?: readonly MenuAction[];
  /** 键盘打开操作面板（看板详情聚焦态的第二次 Enter）：ref 暴露一个 openMenu()。 */
  ref?: Ref<AgentDetailHandle>;
  /** 键盘操作面板开合：看板把它并进 selectionRef.open，面板开着时 ↑↓/Enter 归面板。 */
  onActionsMenuOpenChange?: (open: boolean) => void }
// Each tab has its own colour, so the section you are in reads at a glance.
const tabs = [
  { value: "status", get label() { return t("coreAgentDetail.status"); }, icon: "Activity", tone: "teal" },
  { value: "result", get label() { return t("coreAgentDetail.result"); }, icon: "FileCheck", tone: "green" }, { value: "digest", get label() { return t("coreAgentDetail.recap"); }, icon: "ChartGantt", tone: "fuchsia" }, { value: "timeline", get label() { return t("coreAgentDetail.timeline"); }, icon: "ListTree", tone: "blue" }, { value: "children", get label() { return t("coreAgentDetail.subtasks"); }, icon: "Workflow", tone: "violet" },
  { value: "lineage", get label() { return t("coreAgentDetail.lineageTab"); }, icon: "FlameKindling", tone: "cyan" },
  { value: "terminal", get label() { return t("coreAgentDetail.terminalTab"); }, icon: "SquareTerminal", tone: "amber" },
  { value: "diagnostics", get label() { return t("coreAgentDetail.diagnostics"); }, icon: "Stethoscope", tone: "orange" }, { value: "insights", get label() { return t("coreAgentDetail.analysis"); }, icon: "Sparkles", tone: "pink" },
] as const;
type DetailTab = typeof tabs[number]["value"];
type Action = { key: string; label: string; icon: string; onPress: () => void; busy?: boolean; disabled?: boolean };
/** 看板键盘流调进来的 imperative 接口：在详情上打开纯操作面板（= 右键菜单同款 actions）。 */
export type AgentDetailHandle = { openActionsMenu(): void };
const localTime = (value: string | null) => value ? new Date(value).toLocaleString(currentLanguage(), { hour12: false }) : t("coreAgentDetail.notReported");
const evidenceOutcome = { passed: { get label() { return t("secondaryResultView.passed"); }, tone: "success" as const, icon: "CircleCheck" }, failed: { get label() { return t("secondaryResultView.failed"); }, tone: "danger" as const, icon: "CircleX" }, unknown: { get label() { return t("secondaryResultView.unconfirmed"); }, tone: "neutral" as const, icon: "CircleHelp" } };

export function AgentDetail({ hostId, agent, agents, theme, compact, navigation, onSelectAgent, onClose, telemetry, onReadNext, onSnooze, queue, initialEvidenceRef, onOpenSchedules, onReplied, heartbeats, extraActions = [], ref, onActionsMenuOpenChange }: AgentDetailProps) {
  const { colors } = theme;
  const toast = useToast();
  const inset = compact ? space.lg : space.xl;
  const [tab, setTab] = useState<DetailTab>(initialEvidenceRef ? "timeline" : "result"), [focusRef, setFocusRef] = useState<string | null>(initialEvidenceRef ?? null), [menuOpen, setMenuOpen] = useState(false);
  // 更改标题: the menu entry and the shared sheet (the daemon shells out to the host CLI).
  const rename = useRenameAgent();
  useEffect(() => { if (initialEvidenceRef) { setFocusRef(initialEvidenceRef); setTab("timeline"); } }, [initialEvidenceRef]);
  const paseo = usePaseo(), stopTurn = useRpc(stopAgentRpc), memory = useMemo(() => readingMemory(paseo, `detail:${agent.id}`), [paseo, agent.id]);
  // A closed Agent (not loaded) is read once, not polled: each read loads it again, and Paseo 0.14 closes an idle Agent
  // after an hour, so a poll would keep loading and releasing it (a provider process each time for ACP and Codex).
  const closed = agent.rawStatus === "closed";
  const timeline = useTimeline({ agentId: agent.id }, tab === "timeline", !closed);
  const digest = useDigest(agent.id, tab === "digest", ownTurnRunning(agent), closed);
  const getResult = useRpc(getAgentResult), fetchEvidence = useRpc(getSessionEvidence), markRead = useRpc(markCompletionRead), markUnread = useRpc(markCompletionUnread), queryCache = useQueryClient();
  const foreground = useForeground(), invalidateAttention = useInvalidateAttention();
  // This Agent's ledger (shared with its quick replies by query key): its scheduled messages show above the result.
  const deferredQueue = useDeferredQueue(agent.id, !agent.archivedAt);
  // 每轮小结 at the top, judged against the turn this detail shows; its 建议回复 goes under the reply.
  const recaps = useRecaps(hostId, !agent.archivedAt && !agent.parentAgentId);
  // Paseo 0.13: an Agent delegated from another connected host has its parent there, not in this list; Paseo opens it on its host.
  const parentServer = parentServerOf(agent, hostId), hostLabels = useHostLabels();
  const parentHost = parentServer ? hostLabels.get(parentServer) ?? null : null;
  const recap = recaps.data?.enabled ? recapLook(recaps.data.byAgent.get(agent.id), { startedAt: agent.observedTurnStartedAt ?? null, endedAt: agent.observedTurnEndedAt ?? null, running: ownTurnRunning(agent) }) : null;
  // A heartbeat's turn leaves the prompt and an unread attention stamp as they were: its completion and round tell it apart (codex-obs-attn-F1).
  const resultKey = ["observatory-result", agent.id, agent.lastUserMessageAt, knownCompletionAt(agent), observedRound(agent)];
  // An Agent a schedule created: its run's recorded reply is shown first. Reading an archived session's result loads it in
  // the host (ACP providers replay it), so for archived ones that waits for 「读取完整结果」.
  const scheduleRunId = agent.labels["paseo.schedule-run"] ?? null, scheduleId = agent.labels["paseo.schedule-id"] ?? null;
  const recordedFirst = !!scheduleRunId && !!agent.archivedAt;
  const [fullResult, setFullResult] = useState(false);
  // Nothing recorded (the schedule file is gone): read the session as for any other archived Agent.
  const recorded = useScheduleRun(recordedFirst && tab === "result" ? scheduleRunId : null, false);
  const waitForTap = recordedFirst && !fullResult && !(recorded.isSuccess && !recorded.data.output);
  // Result body needs the reply on the 结果 tab; 状态 also reads 最初输入 / tool metrics.
  const result = useQuery({ queryKey: resultKey, queryFn: async () => { const previous = queryCache.getQueryData<AgentResultState>(resultKey); return mergeAgentResult(previous, await getResult({ agentId: agent.id, expectedLastUserMessageAt: agent.lastUserMessageAt, expectedAttentionTimestamp: agent.attentionTimestamp ?? null, ...(previous?.revision ? { revision: previous.revision } : {}) })); }, enabled: (tab === "result" || tab === "status") && foreground && !waitForTap, staleTime: 2000,
    // A schedule Agent whose session failed to read shows its recorded reply instead; it retries only when asked.
    // A running turn's reply grows slowly and the directory already says when the turn ends (the key changes then): 15 s is enough (opus-F8).
    refetchInterval: query => !foreground || tab !== "result" || closed || (scheduleRunId && query.state.status === "error") ? false : ownTurnRunning(agent) ? 15000 : 30000, retry: 1 });
  const pendingDetails = useQuery({ queryKey: ["observatory-pending", agent.id], queryFn: () => paseo.agents.ref(agent.id).refresh(), enabled: agent.pendingPermissionCount > 0 && foreground, refetchInterval: agent.pendingPermissionCount > 0 && foreground ? 10000 : false, staleTime: 3000, retry: 1 });
  const evidence = useQuery({ queryKey: ["observatory-session-evidence", agent.id], queryFn: () => fetchEvidence({ agentId: agent.id }), enabled: tab === "diagnostics", staleTime: 60000, retry: 1 });
  const [ownReadReceipt, setOwnReadReceipt] = useState<ReadReceipt | null>(null), [ownUnreadMark, setOwnUnreadMark] = useState<string | null>(null), [reading, setReading] = useState(false), [unreading, setUnreading] = useState(false), [archiving, setArchiving] = useState(false);
  // The receipt and the manual 标为未读 are both local: the mark wins while no newer receipt read it back (shared/model.ts).
  const displayedAgent = ownUnreadMark ? applyReadReceipt(ownReadReceipt ? applyReadReceipt(agent, ownReadReceipt) : agent, null, { agentId: agent.id, markedAt: ownUnreadMark }) : ownReadReceipt ? applyReadReceipt(agent, ownReadReceipt) : agent, readState = completionReadState(displayedAgent);
  const observed = telemetry?.agents.find(row => row.agentId === agent.id), activity = (telemetry?.events ?? []).filter(row => row.agentId === agent.id).slice(0, 20);
  // What 已读 means here (shared/model.ts `acknowledgement`): a result (unread completion), a reply that asks you (待回复,
  // opus-F1), or an error or stop you have now seen (知道了, opus-F3). All clear the host's attention; only a result leaves a
  // receipt. A stop not seen yet comes first, whatever the turn's outcome (gemini-F7): 知道了 records no result read. On an
  // Agent the host has not loaded nothing is cleared (that would load it): the server's receipt marks it instead (P2-3, P2-4).
  const [seen, setSeen] = useState<string | null>(null);
  const attentionKey = `${agent.attentionTimestamp ?? ""}:${agent.lastUserMessageAt ?? ""}:${agent.stop?.at ?? ""}:${observedRound(agent) ?? ""}`;
  const unseenStop = stopUnseen(agent);
  const ackKind = seen === attentionKey ? null : acknowledgement(agent, readState);
  /** True when the session is read afterwards (already was, or the receipt landed); chaining actions wait on this. */
  const acknowledge = async (next = false, fileFirst = true): Promise<boolean> => {
    // A turn the host closed mid-way has no native attention to clear: 知道了 then names the stop itself (opus-F34).
    const stopAt = ackKind === "problem" && unseenStop ? agent.stop!.at : null;
    if (reading) return false;
    // 会话工作流: an explicit manual op files the decision FIRST (the RPC verifies the live event fingerprint, which
    // clearing attention would change); 移入暂存箱's own native half skips this with acknowledge(_, false). Even when the
    // native side has nothing left to clear, the click still files the human decision.
    if (fileFirst && ackKind && workflow.canFile && !await workflow.file()) return false;
    if (!ackKind || (!agent.attentionTimestamp && !stopAt)) return true;
    // A result or a question is marked read only once the result it is about is on screen (a turn without a final reply
    // can be marked too: there is nothing more to wait for). A session the host has not loaded may never load (an ACP one
    // cannot be resumed), so its result may stay unreadable: the server checks the exact token then (P2-4). The result on screen
    // must have been read for this very turn: a heartbeat's turn keeps the host's tokens, its completion and round do not (codex-obs-attn-F1).
    const unreadable = !!result.error && agent.rawStatus === "closed";
    // Catalog migration preserves the guarded notice: if (ackKind !== "problem" && !unreadable && (!result.data || !sameResultSource(agent, result.data.source))) { toast.show("结果正在更新，请等最新回复载入后再标记"); void result.refetch(); return; }
    if (ackKind !== "problem" && !unreadable && (!result.data || !sameResultSource(agent, result.data.source))) { toast.show(t("coreAgentDetail.theResultIsUpdatingWaitForThe")); void result.refetch(); return false; }
    setReading(true);
    try {
      // A result names the completion shown as unread: after another prompt the host's attention still carries the first,
      // unread one (edge-triggered), and the receipt must name the newer one (codex-F5). So does 知道了 on a stop of an unread
      // result: on an Agent the host has not loaded, it records that result's receipt too (P2-3).
      const completionAt = ackKind === "result" || ackKind === "problem" && readState === "unread" ? knownCompletionAt(agent) : null;
      // A question names its round: a heartbeat's next round asks under the same host tokens, and the server marks only the
      // round still latest there (codex-obs-attn-R2).
      const round = ackKind === "question" ? { startedAt: agent.observedTurnStartedAt ?? null, endedAt: agent.observedTurnEndedAt ?? null } : null;
      const answer = await markRead({ agentId: agent.id, attentionTimestamp: agent.attentionTimestamp ?? null, lastUserMessageAt: agent.lastUserMessageAt,
        ...(ackKind === "problem" ? { kind: "error" as const, ...(stopAt ? { stopAt } : {}) } : {}), ...(completionAt ? { completionAt } : {}), ...(round ? { round } : {}) });
      if (answer.status === "read") {
        setSeen(attentionKey);
        // 知道了 on a stop is (also) recorded with the observed stop: the list and the badge read it again now.
        if (stopAt) void queryCache.invalidateQueries({ queryKey: telemetryQueryKey(hostId) });
        invalidateAttention(hostId);
        // A receipt for 待回复 or a stop (an Agent the host has not loaded) shows at once too; an older one changes nothing.
        const receipt = answer.receipt;
        if (receipt) {
          setOwnReadReceipt(receipt); setOwnUnreadMark(null);
          queryCache.setQueryData(readReceiptQueryKey, (previous: { receipts: ReadReceipt[]; error: string | null } | undefined) => ({ ...previous, receipts: [...(previous?.receipts ?? []).filter(item => item.agentId !== agent.id), receipt], error: null }));
        } else setOwnUnreadMark(null);
        if (next && receipt && ackKind === "result") onReadNext?.(receipt); else toast.show(answer.message, { variant: "success" });
      } else {
        toast.error(answer.message);
        // Stale: another round, prompt or stop since; the page reads the turns again at once rather than at its next poll.
        if (answer.status === "stale") void queryCache.invalidateQueries({ queryKey: telemetryQueryKey(hostId) });
      }
      void queryCache.invalidateQueries({ queryKey: readReceiptQueryKey });
      return answer.status === "read";
    } catch (error) { toast.error(error instanceof Error ? error.message : t("coreAgentDetail.couldNotSyncReadStatus")); return false; }
    finally { setReading(false); }
  };
  // 会话工作流: the decision files first (the RPC checks the live event fingerprint), then acknowledge() runs the safe
  // native receipt — the 标记已读/已读并看下一个 buttons file through acknowledge()'s first step, as does 知道了. Only
  // 移入暂存箱's own native half skips the re-file (acknowledge(_, false)); replying never files anything.
  const workflow = useWorkflowAction(agent, { serverId: hostId, nativeRead: async () => (ackKind ? acknowledge(false, false) : true) });
  const habitStore = useSettings(habitsSettings);
  const openInNewTab = (habitStore.status === "ready" ? habitStore.values : HABITS_DEFAULTS).openInNewTab;
  const openConversation = () => {
    if (openInNewTab && openAgentInNewTab(agent.id)) return;
    try { Promise.resolve(navigation?.openAgent({ agentId: agent.id })).catch(error => toast.error(t("coreAgentDetail.couldNotOpenSession", { value1: error instanceof Error ? error.message : t("coreAgentDetail.tryAgainLater") }))); } catch (error) { toast.error(t("coreAgentDetail.couldNotOpenSession", { value1: error instanceof Error ? error.message : t("coreAgentDetail.tryAgainLater") })); }
  };
  const openParent = (agentId: string, serverId: string) => {
    const failed = (error: unknown) => toast.error(t("coreAgentDetail.couldNotOpenParent", { value1: error instanceof Error ? error.message : t("coreAgentDetail.tryAgainLater") }));
    try { Promise.resolve(navigation?.openAgent({ agentId, serverId })).catch(failed); } catch (error) { failed(error); }
  };
  const viewParent = !agent.parentAgentId ? undefined : !parentServer ? () => onSelectAgent(agent.parentAgentId!)
    : navigation ? () => openParent(agent.parentAgentId!, parentServer) : undefined;
  const archiveOriginal = async () => { setArchiving(true); try { await paseo.agents.ref(agent.id).archive(); toast.show(t("coreAgentDetail.archived"), { variant: "success" }); onClose?.(); } catch (error) { toast.error(error instanceof Error ? error.message : t("coreAgentDetail.couldNotArchiveTryAgain")); } finally { setArchiving(false); } };
  // 恢复会话 runs as a job on the server and is read every few seconds: a slow worktree rebuild outlasts the host's 30 s RPC limit (opus-F73).
  const restoring = useRestoreSession(agent.id);
  const restoreOriginal = async () => {
    const answer = await restoring.restore();
    if (answer.status === "restored" || answer.status === "already_active") { toast.show(answer.message, { variant: "success" }); openConversation(); }
    else if (answer.status === "failed") toast.error(answer.message); else toast.show(answer.message);
  };
  const snooze = onSnooze ? () => { void onSnooze(agent).catch(error => toast.error(error instanceof Error ? error.message : t("coreAgentDetail.couldNotSnooze"))); } : undefined;
  const markUnreadOriginal = async () => {
    setUnreading(true);
    try {
      const answer = await markUnread({ agentId: agent.id });
      if (answer.status === "unread" && answer.markedAt) {
        setOwnReadReceipt(null); setOwnUnreadMark(answer.markedAt);
        queryCache.setQueryData(readReceiptQueryKey, (previous: { receipts: ReadReceipt[]; unreads?: Array<{ agentId: string; markedAt: string }>; error: string | null } | undefined) =>
          ({ ...previous, receipts: (previous?.receipts ?? []).filter(item => item.agentId !== agent.id), unreads: [...(previous?.unreads ?? []).filter(item => item.agentId !== agent.id), { agentId: agent.id, markedAt: answer.markedAt! }], error: null }));
        toast.show(answer.message, { variant: "success" });
      } else toast.error(answer.message);
      void queryCache.invalidateQueries({ queryKey: readReceiptQueryKey });
      invalidateAttention(hostId);
    } catch (error) { toast.error(error instanceof Error ? error.message : t("coreAgentDetail.couldNotSyncReadStatus")); }
    finally { setUnreading(false); }
  };
  // A right click anywhere on the detail opens the 更多操作 actions at the pointer (web; the browser's menu stays shut).
  // A callback ref: the container remounts with agent and tab changes, and each mount must rebind.
  const [ctxAt, setCtxAt] = useState<WindowPoint | null>(null);
  // 键盘打开的面板没有指针坐标：以会话详情容器为基准居中，复用同一个 ContextMenu（↑↓/Enter/Esc 导航）。
  const [kbMenu, setKbMenu] = useState(false);
  const [kbRect, setKbRect] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const headerNode = useRef<unknown>(null);
  const unbindHeader = useRef<(() => void) | null>(null);
  const bindHeader = useCallback((node: unknown) => { headerNode.current = node; unbindHeader.current?.(); unbindHeader.current = bindContextMenu(node, setCtxAt); }, []);
  // 看板 Enter 进详情聚焦后第二次 Enter 在这里落地；面板开着时重复调用是幂等的（state 已 true）。
  // 打开时现量详情容器的视口矩形：面板居中在详情栏里，而不是整个视口。
  useImperativeHandle(ref, () => ({ openActionsMenu: () => {
    const el = headerNode.current as unknown as { getBoundingClientRect?(): { left: number; top: number; width: number; height: number } } | null;
    const rect = el?.getBoundingClientRect?.();
    if (rect) setKbRect({ left: rect.left, top: rect.top, width: rect.width, height: rect.height });
    setKbMenu(true);
  } }), []);
  const menuOpenRef = useRef(onActionsMenuOpenChange);
  menuOpenRef.current = onActionsMenuOpenChange;
  // 开合都通知看板：开着时看板的 ↑↓/Enter 让路（同一个键盘域，面板优先）。
  useEffect(() => { menuOpenRef.current?.(kbMenu); return () => menuOpenRef.current?.(false); }, [kbMenu]);
  const openEvidence = (ref: string) => { setFocusRef(ref); setTab("timeline"); };
  const permissions = permissionRequests(pendingDetails.data?.agent ?? timeline.snapshot);
  const pending = agent.pendingPermissionCount;
  const unread = ackKind === "result";
  const waiting = waitingKind(agent);

  // A question is answered and a plan read in the conversation itself (opus-F12).
  const open: Action | null = navigation ? { key: "open", label: waiting === "question" ? t("coreAgentDetail.answer") : waiting === "plan" ? t("coreAgentDetail.viewPlan") : pending ? t("coreAgentDetail.reviewApproval") : t("coreAgentDetail.openSession"), icon: "ArrowUpRight", onPress: openConversation } : null;
  const read: Action | null = ackKind === "result" ? { key: onReadNext ? "next" : "read", label: workflow.canFile ? t("workflowActions.moveToHolding") : t(onReadNext ? "coreAgentDetail.markReadAndNext" : "coreAgentDetail.markRead"), icon: onReadNext ? "ListChecks" : "Check", onPress: () => void acknowledge(!!onReadNext), busy: reading || workflow.busy === "hold", disabled: result.isPending }
    : ackKind === "question" ? { key: "read", label: t(workflow.canFile ? "workflowActions.moveToHolding" : "coreAgentDetail.markRead"), icon: "Check", onPress: () => void acknowledge(false), busy: reading || workflow.busy === "hold", disabled: result.isPending }
    : ackKind === "problem" ? { key: "read", label: t("coreAgentDetail.gotIt"), icon: "Check", onPress: () => void acknowledge(false), busy: reading || workflow.busy === "hold" } : null;
  // A session already 叉掉/failed in Paseo has no receipt to leave (ackKind null) — archive alone, the same as Paseo's own ✕.
  // 泳道规则（2026-12）：归档看一级状态（待我处理/暂存箱一律可归档；执行中/归档泳道除外），二级状态不挑。
  const detailLane = workflow.lane;
  const archive: Action | null = !agent.archivedAt && (detailLane === "needsMe" || detailLane === "holding" || readState === "read" || !ackKind && !agent.activeTurnStartedAt) ? { key: "archive", label: t("coreAgentDetail.archive"), icon: "Archive", onPress: () => void archiveOriginal(), busy: archiving } : null;
  const restoreAction: Action | null = agent.archivedAt ? { key: "restore", label: restoring.restoring ? t("coreAgentDetail.restoring") : t("coreAgentDetail.restoreSession"), icon: "History", onPress: () => void restoreOriginal(), busy: restoring.restoring } : null;
  // 稍后处理（泳道规则）：待我处理一律可用——snooze token 三种阻塞态都有；面板/头部不再挑二级状态。
  const snoozeAction: Action | null = detailLane === "needsMe" && snoozeToken(agent) && snooze ? { key: "snooze", label: t("coreAgentDetail.snooze"), icon: "Clock3", onPress: snooze } : null;
  // 暂存并 #标签（2026-12 配置驱动）：会话操作热区 = 标签管理里勾了「热区」的标签逐个成钮；会话折叠区 = menu() 里
  // 勾了「折叠区」的标签。key 同为 workflow-shelve:{tag}，键盘面板/三个点按 key 去重，同标签两区只显示一份。
  const shelveActions: Action[] = !agent.archivedAt && workflow.canFile
    ? workflow.headerTags.map(tag => ({ key: `workflow-shelve:${tag}`, label: t("workflowActions.holdAndTag", { value1: workflowTagLabel(tag) }), icon: "Pause", onPress: () => workflow.holdAndShelve(tag), busy: workflow.busy === "shelve" }))
    : [];
  // 移回待我处理: un-files the workflow read, and for a natively read row puts the 标为未读 mark back (plugin-local), so the row rejoins 需要处理 until read again.
  // 标为未读: a plugin-local mark (the host's native attention is already clear), so the row rejoins 需要处理 until read again.
  // 移回待我处理 (un-filing the workflow read) stays in the menus — the two concepts are independent.
  const unreadAction: Action | null = !agent.archivedAt && readState === "read" ? { key: "unread", label: t("coreAgentDetail.markUnread"), icon: "RotateCcw", onPress: () => void markUnreadOriginal(), busy: unreading } : null;
  const ordered = (agent.archivedAt ? [restoreAction, open] : [open, read, ...shelveActions, unreadAction, compact ? null : snoozeAction, archive]).filter((item): item is Action => !!item);
  // Detail actions share the outlined secondary look (no filled accent); restore stays primary when it leads.
  const variantOf = (action: Action, _index: number): ButtonVariant => action.key === "restore" ? "primary" : "secondary";
  const menu: MenuAction[] = [
    ...(unread && onReadNext ? [{ key: "read-only", label: t(workflow.canFile ? "workflowActions.moveToHolding" : "coreAgentDetail.markRead"), icon: "Check", hint: t("coreAgentDetail.stayOnThisResult"), disabled: reading || result.isPending, onPress: () => void acknowledge(false) }] : []),
    ...(compact && snoozeAction ? [{ key: "snooze", label: t("coreAgentDetail.snooze"), icon: "Clock3", hint: t("coreAgentDetail.remindLaterOrImmediatelyWhen"), onPress: snoozeAction.onPress }] : []),
    ...(compact ? shelveActions.map(action => ({ key: action.key, label: action.label, icon: "Pause", onPress: action.onPress })) : []),
    // refetch() forces a read even while the query waits, which would load an archived schedule session.
    ...(tab === "result" && !waitForTap ? [{ key: "refresh", label: t("coreAgentDetail.refreshResult"), icon: "RefreshCw", onPress: () => void result.refetch() }] : []),
    ...(viewParent ? [{ key: "parent", label: t("coreAgentDetail.viewParentAgent"), icon: "CornerLeftUp", ...(parentServer ? { hint: t("coreAgentDetail.parentOnHost", { host: parentHost ?? t("coreAgentDetail.anotherHost") }) } : {}), onPress: viewParent }] : []),
    { key: "rename", label: t("coreAgentDetail.renameTitle"), icon: "Pencil", onPress: () => rename.open(agent) },
    ...workflow.menu(),
    // 停止本轮: CLI-backed interrupt; confirm first — the browser's own dialog on web, native boards simply run it.
    ...(agent.activeTurnStartedAt ? [{ key: "stop", label: t("coreAgentDetail.stopTurn"), icon: "Square", tone: "danger" as const, onPress: () => {
      const ask = (globalThis as { confirm?: (message: string) => boolean }).confirm;
      if (ask && !ask(t("coreAgentDetail.confirmStopTurn", { value1: agent.title }))) return;
      void stopTurn({ agentId: agent.id }).then(answer => {
        if (answer.ok) toast.show(t("coreAgentDetail.stopTurnSent"), { variant: "success" });
        else toast.error(answer.error ?? t("coreAgentDetail.stopTurn"));
      }).catch(error => toast.error(error instanceof Error ? error.message : t("coreAgentDetail.stopTurn")));
    } }] : []),
    { key: "copy-id", label: t("coreAgentDetail.copyAgentId"), icon: "Copy", onPress: () => { void copyText(agent.id).then(() => toast.show(t("coreAgentDetail.agentIdCopied"))).catch(() => toast.error(t("coreAgentDetail.couldNotCopy"))); } },
    ...extraActions,
  ].filter((action, index, all) => all.findIndex(item => item.key === action.key) === index); // 按 key 去重：compact 补位项与 workflow.menu() 的同标签项不再两行。
  // Title + actions stay above the tabs; phase / identity / usage / 最初输入 live in the 状态 tab.
  const header = <View style={{ gap: space.sm, paddingTop: compact ? space.lg : 0 }}>
    <View style={{ gap: space.sm }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 28 }}>
        <Text selectable numberOfLines={1} style={{ flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0, color: colors.foreground, fontSize: fontSize.heading, fontWeight: "600", lineHeight: 28 }}>{agent.title}</Text>
        {!agent.archivedAt ? <CacheChip theme={theme} agentId={agent.id} /> : null}
        {!compact && onClose ? <IconButton theme={theme} icon="X" label={t("coreAgentDetail.closeDetails")} size="sm" onPress={onClose} /> : null}
      </View>
      {!compact && ordered.length ? <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.sm }}>
        {ordered.map((action, index) => <Button key={action.key} theme={theme} label={action.label} icon={action.icon} variant={variantOf(action, index)} busy={action.busy} disabled={action.disabled} onPress={action.onPress} />)}
        <IconButton theme={theme} icon="Ellipsis" label={t("coreAgentDetail.moreActions")} onPress={() => setMenuOpen(true)} />
        {queue ? <MetaLine theme={theme} parts={[t("coreAgentDetail.unread", { value1: queue.index, value2: queue.total })]} /> : null}
      </View> : null}
      {!compact && !ordered.length ? <View style={{ alignItems: "flex-start" }}><IconButton theme={theme} icon="Ellipsis" label={t("coreAgentDetail.moreActions")} onPress={() => setMenuOpen(true)} /></View> : null}
      {workflow.tags.length ? <WorkflowTagChips theme={theme} tags={workflow.tags} onPress={workflow.openTags} /> : null}
    </View>
    {agent.background && agent.status === "running" && !agent.activeTurnStartedAt ? <Banner theme={theme} tone="info" icon="Workflow"
      message={t("coreAgentDetail.thisTurnHasEndedSubtasksAreStill", { value1: agent.background.running, value2: agent.background.labels.length ? t("coreAgentDetail.message", { value1: joinList(agent.background.labels) }) : "" })}
      action={{ label: t("coreAgentDetail.viewSubtasks"), onPress: () => setTab("children") }} /> : null}
    {restoring.restoring ? <Banner theme={theme} tone="info" icon="History" message={restoring.progress ?? t("coreAgentDetail.restoringSession")} /> : null}
  </View>;
  // Phones drop the icons and let the row scroll sideways instead of clipping the last tab.
  const tabBar = compact ? <ScrollView horizontal showsHorizontalScrollIndicator={false}><Tabs theme={theme} value={tab} onChange={setTab} options={tabs.map(({ icon: _icon, ...option }) => option)} /></ScrollView>
    : <Tabs theme={theme} value={tab} onChange={setTab} options={tabs} />;
  const scrolled = compact ? <View style={{ gap: space.md }}>{header}{tabBar}</View> : undefined;
  const testEvidence = result.data?.testEvidence ?? [];
  const artifacts = result.data?.artifacts ?? [];
  const statusSections = [
    <View key="meta" style={{ gap: space.sm }}>
      <PhaseLine theme={theme} agent={displayedAgent} />
      <IdentityLine theme={theme} agent={agent} compact={compact} />
      <LiveMeta theme={theme} agent={agent} totalRunMs={observed?.totalRunMs} tools={result.data?.metrics.tools} />
      <PinnedInput theme={theme} embedded message={result.data?.firstInput ?? null} confirmed={result.data?.coverage.firstInputConfirmed === true} loading={result.isPending && !result.data} />
    </View>,
    testEvidence.length ? <View key="evidence">
      <PaneLabel theme={theme} icon="ShieldCheck" tone="success">{t("secondaryResultView.verificationEvidence")}</PaneLabel>
      <View style={{ marginHorizontal: -space.md }}>{testEvidence.map((item, index) => {
        const badge = evidenceOutcome[item.outcome];
        return <Row key={`${item.ref}:${index}`} theme={theme} title={item.command} titleLines={2} onPress={() => openEvidence(item.ref)} accessibilityLabel={t("secondaryResultView.viewVerification", { value1: item.command })}
          leading={<Icon name={badge.icon} size={16} color={toneColor(theme, badge.tone)} />} trailing={<Badge theme={theme} label={badge.label} tone={badge.tone} />}
          subtitle={<MetaLine theme={theme} numberOfLines={2} parts={[item.text.split("\n").find(line => line.trim())?.slice(0, 240)]} />} />;
      })}</View>
    </View> : null,
    artifacts.length ? <View key="artifacts">
      <PaneLabel theme={theme} icon="FileCode" tone="violet">{t("secondaryResultView.filesAndArtifacts")}</PaneLabel>
      <View style={{ marginHorizontal: -space.md }}>{artifacts.map((item, index) => <Row key={`${item.ref}:${index}`} theme={theme} title={item.path} titleLines={2} onPress={() => openEvidence(item.ref)} accessibilityLabel={t("secondaryResultView.viewArtifact", { value1: item.path })}
        leading={<Icon name={item.kind === "url" ? "Link" : "FileCode"} size={16} color={toneColor(theme, item.kind === "url" ? "cyan" : "violet", "mark")} />} trailing={<Icon name="ChevronRight" size={14} color={colors.foregroundMuted} />} />)}</View>
    </View> : null,
  ].filter(Boolean);
  const statusBody = <View style={{ gap: space.lg }}>{statusSections.map((section, index) => <Fragment key={index}>{index > 0 ? <Divider theme={theme} /> : null}{section}</Fragment>)}</View>;
  const scheduleCard = scheduleRunId && scheduleId ? <ScheduleRunCard theme={theme} runId={scheduleRunId} scheduleId={scheduleId} running={agent.status === "running"}
    onOpenAll={onOpenSchedules ? () => onOpenSchedules({ scheduleId, runId: scheduleRunId }) : undefined} /> : null;
  // Why the turn stopped (limit / empty / unfinished) and the heartbeats that will wake the Agent, above its reply.
  // 交给另一个 Provider opens the new Agent: in the app when possible, else here.
  const openHandedOver = (id: string) => {
    if (!navigation) { onSelectAgent(id); return; }
    try { Promise.resolve(navigation.openAgent({ agentId: id })).catch(error => toast.error(t("coreAgentDetail.couldNotOpenNewAgent", { value1: error instanceof Error ? error.message : t("coreAgentDetail.tryAgainLater") }))); } catch (error) { toast.error(t("coreAgentDetail.couldNotOpenNewAgent", { value1: error instanceof Error ? error.message : t("coreAgentDetail.tryAgainLater") })); }
  };
  const stopCard = agent.stop ? <StopCard theme={theme} agent={agent} heartbeats={heartbeats} hostId={hostId} onOpenConversation={navigation ? openConversation : undefined} onHandedOver={openHandedOver}
    onScheduled={() => { void queryCache.invalidateQueries({ queryKey: heartbeatsQueryKey(hostId) }); }} /> : null;
  const heartbeatCard = heartbeats?.length ? <HeartbeatCard theme={theme} heartbeats={heartbeats} onOpenAll={onOpenSchedules ? scheduleId => onOpenSchedules({ scheduleId }) : undefined} /> : null;
  // 定时消息 to this Agent (2.17): each with 立即发送 and 取消, gone once it went out.
  const scheduledCard = !agent.archivedAt && deferredQueue.all.some(isScheduledView) ? <View testID="detail-scheduled" style={{ gap: space.xs + 2 }}>
    <PaneLabel theme={theme} icon="AlarmClock" tone="sky">{t("alertsSchedule.detailTitle")}</PaneLabel>
    <DeferredList theme={theme} queue={deferredQueue} only={isScheduledView} />
  </View> : null;
  // 原地打转 / 可能卡住 of the running turn (2.18) leads: it is what needs a look right now.
  const issueCard = agent.issue && agent.status === "running" ? <IssueCard theme={theme} agent={agent} hostId={hostId} onOpenConversation={navigation ? openConversation : undefined} /> : null;
  const alertCards = [issueCard, stopCard, scheduledCard, scheduleCard, heartbeatCard].filter(Boolean);
  const alerts = alertCards.length ? <View style={{ gap: space.lg }}>{alertCards.map((card, index) => <Fragment key={index}>{index > 0 ? <Divider theme={theme} /> : null}{card}</Fragment>)}</View> : null;
  // 每轮小结 sits in 结果, above the latest reply (and any schedule / stop / heartbeat cards).
  const lead = recap || alerts ? <View style={{ gap: space.lg }}>{recap ? <RecapCard theme={theme} look={recap} /> : null}{recap && alerts ? <Divider theme={theme} /> : null}{alerts}</View> : null;
  // A schedule Agent whose session cannot be read (an ACP session cannot be resumed, the log is gone) still has the reply its run recorded.
  const recordedFallback = !!scheduleRunId && !recordedFirst && !!result.error && !result.data;
  const body = tab === "status" ? <ScrollView testID="detail-scroller" contentOffset={{ x: 0, y: memory.scroll }} onScroll={event => { memory.scroll = event.nativeEvent.contentOffset.y; }} scrollEventThrottle={100} contentContainerStyle={{ paddingHorizontal: inset, paddingBottom: space.xxl, gap: space.lg }}>
      {scrolled}
      <View style={{ paddingTop: compact ? 0 : space.lg }}>{statusBody}</View>
    </ScrollView>
    : tab === "result" ? waitForTap ? <RecordedRunResult theme={theme} runId={scheduleRunId!} header={scrolled} lead={lead} inset={inset} onLoadFull={() => setFullResult(true)} />
    : recordedFallback ? <RecordedRunResult theme={theme} runId={scheduleRunId!} header={scrolled} lead={lead} inset={inset} loadLabel={t("coreAgentDetail.retryLoadingSession")} loadHint={null} loading={result.isFetching}
      notice={t("coreAgentDetail.couldNotLoadSessionTheReplyRecorded", { value1: describeRunError(result.error?.message)?.summary ?? t("coreAgentDetail.tryAgainLater") })} onLoadFull={() => void result.refetch()} />
    : <ResultView theme={theme} agent={agent} data={result.data} loading={result.isPending} error={result.error ? knownRunError(result.error.message) ?? result.error.message : undefined} header={scrolled} lead={lead} inset={inset} pending={pending} permissions={permissions} suggestion={recap?.state === "fresh" ? recap.reply : null} onResolvePermissions={navigation ? openConversation : undefined} onPermissionsChanged={() => void pendingDetails.refetch()} onReplied={() => { void result.refetch(); onReplied?.(); }} compact={compact} onOpenEvidence={openEvidence} onRefresh={() => void result.refetch()} />
    : tab === "digest" ? <AgentDigest theme={theme} compact={compact} digest={digest.data} loading={digest.isPending} error={digest.error?.message} onRefresh={() => void digest.refetch()}
      onOpenSeq={(epoch, seq) => openEvidence(`${agent.id}:${epoch}:${seq}-${seq}`)} header={scrolled} inset={inset} />
    : tab === "timeline" ? <TimelineContent timeline={timeline} theme={theme} cacheKey={agent.id} focusRef={focusRef} header={scrolled} inset={inset} />
    : tab === "children" ? agents ? <SubtasksView agent={agent} agents={agents} theme={theme} inset={inset} onSelectAgent={onSelectAgent} onViewParent={viewParent} header={scrolled} />
      : <DirectorySubtasks agent={agent} theme={theme} inset={inset} onSelectAgent={onSelectAgent} onViewParent={viewParent} header={scrolled} />
    : tab === "lineage" ? agents ? <LineageView agent={agent} agents={agents} theme={theme} inset={inset} onSelectAgent={onSelectAgent} header={scrolled} />
      : <DirectoryLineage agent={agent} theme={theme} inset={inset} onSelectAgent={onSelectAgent} header={scrolled} />
    : tab === "terminal" ? <TerminalView theme={theme} agent={agent} inset={inset} />
    : <ScrollView testID="detail-scroller" contentOffset={{ x: 0, y: memory.scroll }} onScroll={event => { memory.scroll = event.nativeEvent.contentOffset.y; }} scrollEventThrottle={100} contentContainerStyle={{ paddingHorizontal: inset, paddingBottom: space.xxl, gap: space.lg }}>
      {scrolled}
      <View style={{ paddingTop: compact ? 0 : space.lg }}>
        {tab === "insights" ? <InsightsPanel agent={agent} theme={theme} compact={compact} navigation={navigation} onOpenEvidence={({ ref }) => openEvidence(ref)} />
          : <Diagnostics theme={theme} agent={agent} parentHost={parentServer ? parentHost ? `${parentHost} · ${parentServer}` : parentServer : null} compact={compact} observed={observed} activity={activity} evidence={evidence.data} evidenceLoading={evidence.isPending} evidenceError={!!evidence.error} />}
      </View>
    </ScrollView>;
  const actionMenu = <ActionMenu theme={theme} title={t("coreAgentDetail.moreActions")} open={menuOpen} onClose={() => setMenuOpen(false)} actions={menu} />;
  const contextMenu = ctxAt ? <ContextMenu theme={theme} point={ctxAt} onClose={() => setCtxAt(null)} actions={menu} /> : null;
  // 键盘操作面板：居中模态（无指针坐标），内容是头部操作组（ordered：打开会话/回执/移入暂存箱/
  // 标为未读/稍后处理/归档）拼上「更多操作」全量清单（menu：刷新/改名/编辑标签/停止/复制 ID…）。
  // 按 key 去重，再剔掉 menu 的 "read-only"——它是 compact 模式的「标记已读不跳下一张」变体，
  // 和 ordered 的回执项（跳下一张）在面板里并排就是重复项。
  const kbActions: MenuAction[] = [
    ...ordered,
    ...menu.filter(action => action.key !== "read-only" && !ordered.some(item => item.key === action.key)),
  ];
  const kbMenuView = kbMenu && kbRect ? <ContextMenu theme={theme} centered={kbRect} initialIndex={0} onClose={() => setKbMenu(false)} actions={kbActions} /> : null;
  const renameSheet = rename.sheet(theme);
  if (!compact) return <View ref={bindHeader} testID="agent-detail" style={{ flex: 1, minHeight: 0 }}>
    <View style={{ paddingHorizontal: inset, paddingTop: space.lg - 2, gap: space.md }}>{header}{tabBar}</View>
    {body}
    {actionMenu}
    {contextMenu}
    {kbMenuView}
    {renameSheet}
    {workflow.tagSheet(theme)}
  </View>;
  const bottom = (agent.archivedAt ? [open, restoreAction] : read ? [read, open] : readState === "read" ? [unreadAction, archive, open] : archive ? [archive, open] : [open]).filter((item): item is Action => !!item);
  return <View ref={bindHeader} testID="agent-detail" style={{ flex: 1, minHeight: 0 }}>
    <Toolbar theme={theme}>
      {onClose ? <IconButton theme={theme} icon="ChevronLeft" label={t("coreAgentDetail.backToList")} onPress={onClose} /> : null}
      <Text numberOfLines={1} style={{ flex: 1, color: colors.foreground, fontSize: fontSize.body, fontWeight: "500" }}>{queue ? t("coreAgentDetail.unread", { value1: queue.index, value2: queue.total }) : t("coreAgentDetail.sessionDetails")}</Text>
      <IconButton theme={theme} icon="Ellipsis" label={t("coreAgentDetail.moreActions")} onPress={() => setMenuOpen(true)} />
    </Toolbar>
    {body}
    {bottom.length ? <BottomBar theme={theme}>{bottom.map((action, index) => {
      const primary = index === bottom.length - 1, ghost = action.key === "archive" || action.key === "read-archive";
      return <Button key={action.key} theme={theme} label={action.label} icon={primary ? undefined : ghost ? action.icon : undefined} variant={primary ? "primary" : ghost ? "ghost" : "secondary"} grow={!ghost} busy={action.busy} disabled={action.disabled} onPress={action.onPress} />;
    })}</BottomBar> : null}
    {actionMenu}
    {contextMenu}
    {kbMenuView}
    {renameSheet}
    {workflow.tagSheet(theme)}
  </View>;
}

/** The panel's 子任务: the Agent directory is read only while this tab is open, and shared with the page when that is open too. */
function DirectorySubtasks(props: Omit<Parameters<typeof SubtasksView>[0], "agents">) {
  const data = useObservatory({ includeArchived: !!props.agent.archivedAt });
  return <SubtasksView {...props} agents={data.agents} />;
}

/** The panel's 血脉: same directory fallback as DirectorySubtasks. */
function DirectoryLineage(props: Omit<Parameters<typeof LineageView>[0], "agents">) {
  const data = useObservatory({ includeArchived: !!props.agent.archivedAt });
  return <LineageView {...props} agents={data.agents} />;
}

type LineageEntry =
  | { kind: "section"; id: string; label: string; count: number }
  /** `depth` walks up the ancestor chain (0 = the direct parent); descendants are all depth 0 (direct only — their own
   * subtrees live in the 子任务 tab). */
  | { kind: "member"; id: string; agent: AgentRecord; edge: EdgeKind; depth: number };

/**
 * 血脉 tab: this session's direct ancestors above, direct descendants below, one row each — tapping swaps the drawer
 * to that session (its own 血脉 tab continues the walk). Edge resolution is the 血脉 board's own (shared/lineage:
 * fork label > recovered scan edge > delegated parent), so all three views agree. The backfill scan is polled only
 * while this tab is mounted (revision short-circuit reads are cheap), which also works on the panel where the page
 * has no scan state to share.
 */
function LineageView({ agent, agents, theme, inset, onSelectAgent, header }: { agent: AgentRecord; agents: AgentRecord[]; theme: PluginTheme; inset: number; onSelectAgent: (id: string) => void; header?: ReactNode }) {
  const { colors } = theme;
  const backfill = useLineage();
  const byId = useMemo(() => new Map(agents.map(item => [item.id, item])), [agents]);
  const scanned = useMemo(() => forkEdgeMap(backfill.data?.edges ?? []), [backfill.data]);
  const ancestors = useMemo(() => ancestorsOf(agent.id, byId, scanned), [agent.id, byId, scanned]);
  const children = useMemo(() => [...byId.values()].filter(item => {
    if (item.id === agent.id) return false;
    const parent = parentOf(item, scanned);
    return parent?.id === agent.id;
  }).sort((a, b) => (a.createdAt ?? "").localeCompare(b.createdAt ?? "") || a.id.localeCompare(b.id)), [agent.id, byId, scanned]);
  // A parent pointer exists but no loaded record carries it: the link is real, its other end is not (pruned, another host).
  const broken = ancestors.length === 0 && children.length === 0
    && !!(agent.parentAgentId?.trim() || agent.labels[FORK_SOURCE_LABEL]?.trim());
  const rows: LineageEntry[] = [
    ...(ancestors.length ? [{ kind: "section" as const, id: "up", label: t("coreAgentDetail.lineageAncestors"), count: ancestors.length },
      ...ancestors.map((step, depth) => ({ kind: "member" as const, id: `up:${step.agent.id}`, agent: step.agent, edge: step.kind, depth }))] : []),
    ...(children.length ? [{ kind: "section" as const, id: "down", label: t("coreAgentDetail.lineageDescendants"), count: children.length },
      ...children.map(item => ({ kind: "member" as const, id: `down:${item.id}`, agent: item, edge: parentOf(item, scanned)!.kind, depth: 0 }))] : []),
  ];
  return <FlatList data={rows} keyExtractor={row => row.id} style={{ flex: 1, minHeight: 0 }} initialNumToRender={12} windowSize={5}
    contentContainerStyle={{ paddingHorizontal: inset, paddingBottom: space.xxl }}
    ListHeaderComponent={<View style={{ gap: space.md, paddingBottom: space.xs }}>{header}</View>}
    renderItem={({ item: row }) => {
      if (row.kind === "section") return <View style={{ marginHorizontal: -space.md }}><SectionHeader theme={theme} title={row.label} count={row.count} /></View>;
      const title = row.agent.title || t("secondarySessionList.unnamedAgent");
      return <View style={[{ marginHorizontal: -space.md }, row.depth ? { marginLeft: 16 + (row.depth - 1) * 22, paddingLeft: 6, borderLeftWidth: hairline, borderLeftColor: colors.border } : undefined]}>
        <Row theme={theme} title={title} accessibilityLabel={t("coreAgentDetail.viewLineageMember", { value1: title })} onPress={() => onSelectAgent(row.agent.id)}
          leading={<StatusGlyph theme={theme} phase={phaseOf(row.agent)} />}
          trailing={<Text style={{ color: hueColor(theme, row.edge === "child" ? "indigo" : "violet", "text"), fontSize: fontSize.meta, fontWeight: "500" }}>
            {t(row.edge === "child" ? "coreAgentDetail.childKind" : "coreAgentDetail.forkKind")}
          </Text>}
          subtitle={<MetaLine theme={theme} parts={[providerLine(row.agent), relativeTime(row.agent.lastActivityAt || row.agent.updatedAt)]} />} />
      </View>;
    }}
    ListFooterComponent={rows.length ? null : broken
      ? <EmptyState theme={theme} icon="FlameKindling" title={t("coreAgentDetail.lineageBrokenTitle")} message={t("coreAgentDetail.lineageParentMissing")} />
      : <EmptyState theme={theme} icon="FlameKindling" title={t("coreAgentDetail.lineageEmptyTitle")} message={t("coreLineage.emptyHint")} />} />;
}

/** Provider, usage and totals. A running turn's elapsed time ticks in the phase line instead. */
function LiveMeta({ theme, agent, totalRunMs, tools }: { theme: PluginTheme; agent: AgentRecord; totalRunMs?: number; tools?: number }) {
  const now = useClock(60_000);
  const runtime = !agent.activeTurnStartedAt && totalRunMs ? t("coreAgentDetail.totalRuntime", { value1: formatDuration(totalRunMs) }) : null;
  return <MetaLine theme={theme} numberOfLines={2} parts={[providerLine(agent), runtime, agent.usage.totalTokens !== null ? t("coreAgentDetail.tokenCount", { tokens: compactNumber(agent.usage.totalTokens) }) : null, tools ? t("coreAgentDetail.toolCalls", { count: tools }) : null, agent.archivedAt ? t("coreAgentDetail.archived2", { value1: relativeTime(agent.archivedAt, now) }) : null]} />;
}

const sectionLooks: Record<string, { label: string; icon: string; tone: "blue" | "violet" | "orange" | "teal" }> = {
  context: { get label() { return t("coreAgentDetail.executionContext"); }, icon: "FolderGit2", tone: "blue" }, history: { get label() { return t("coreAgentDetail.sessionHistory"); }, icon: "History", tone: "violet" }, usage: { get label() { return t("coreAgentDetail.usage"); }, icon: "Gauge", tone: "orange" }, observation: { get label() { return t("coreAgentDetail.pluginObservations"); }, icon: "Eye", tone: "teal" }, lifecycle: { get label() { return t("coreAgentDetail.lifecycleEvents"); }, icon: "Activity", tone: "orange" },
};
function Diagnostics({ theme, agent, parentHost, compact, observed, activity, evidence, evidenceLoading, evidenceError }: {
  theme: PluginTheme; agent: AgentRecord;
  /** The parent's host when it is another one (Paseo 0.13 connected hosts): its name and server id. */
  parentHost: string | null; compact: boolean; observed?: TelemetrySnapshot["agents"][number]; activity: TelemetrySnapshot["events"];
  evidence?: { turns: number; tools: number; toolFailures: number; complete: boolean; coverageReason: string | null }; evidenceLoading: boolean; evidenceError: boolean;
}) {
  const now = useClock(30_000);
  const usage = agent.usage;
  const section = (id: string, children: ReactNode, info?: readonly string[]) => { const title = sectionLooks[id]!.label; return <View style={{ gap: space.xs }}>
    <PaneLabel theme={theme} icon={sectionLooks[id]?.icon} tone={sectionLooks[id]?.tone} trailing={info ? <InfoButton theme={theme} title={t("coreAgentDetail.about", { value1: title })} lines={info} /> : undefined}>{title}</PaneLabel>
    {children}
  </View>; };
  return <View style={{ gap: space.xl }}>
    {agent.lastError ? <Banner theme={theme} tone="danger" message={agent.lastError} /> : null}
    {section("context", <View>
      <KeyValue theme={theme} compact={compact} label={t("coreAgentDetail.sessionTitle")} value={agent.title || t("coreAgentDetail.unnamedSession")} />
      <KeyValue theme={theme} compact={compact} label={t("coreAgentDetail.status")} value={stateName(agent)} />
      <KeyValue theme={theme} compact={compact} label={t("coreAgentDetail.provider")} value={agent.provider || t("coreAgentDetail.notReported")} />
      <KeyValue theme={theme} compact={compact} label={t("coreAgentDetail.model")} value={agent.model || t("coreAgentDetail.notReported")} />
      <KeyValue theme={theme} compact={compact} label={t("coreAgentDetail.project")} value={agent.projectName} />
      <KeyValue theme={theme} compact={compact} label={t("coreAgentDetail.projectRoot")} value={agent.projectRootPath || t("coreAgentDetail.notReported")} mono />
      <KeyValue theme={theme} compact={compact} label={t("coreAgentDetail.workspace")} value={agent.workspaceName || agent.workspaceId || t("coreAgentDetail.noWorkspaceAssigned")} />
      <KeyValue theme={theme} compact={compact} label={t("coreAgentDetail.checkoutType")} value={agent.checkoutKind === "worktree" ? t("coreAgentDetail.separateWorktree") : checkoutName(agent)} />
      {agent.checkoutKind === "worktree" ? <><KeyValue theme={theme} compact={compact} label={t("coreAgentDetail.worktreeName")} value={agent.worktreeName || t("coreAgentDetail.notReported")} /><KeyValue theme={theme} compact={compact} label={t("coreAgentDetail.worktreePath")} value={agent.worktreePath || t("coreAgentDetail.notReported")} mono /></> : null}
      <KeyValue theme={theme} compact={compact} label={t("coreAgentDetail.branch")} value={agent.branch || t("coreAgentDetail.notReportedDetachedHead")} mono={!!agent.branch} />
      <KeyValue theme={theme} compact={compact} label={t("coreAgentDetail.agentWorkingDirectory")} value={agent.cwd || t("coreAgentDetail.notReported")} mono />
      <KeyValue theme={theme} compact={compact} label={t("coreAgentDetail.agentId")} value={agent.id} mono />
      <KeyValue theme={theme} compact={compact} label={t("coreAgentDetail.rawRuntimeStatus")} value={agent.rawStatus} />
      <KeyValue theme={theme} compact={compact} label={t("coreAgentDetail.created")} value={localTime(agent.createdAt)} />
      <KeyValue theme={theme} compact={compact} label={t("coreAgentDetail.lastActive")} value={localTime(agent.lastActivityAt)} />
      {agent.parentAgentId ? <KeyValue theme={theme} compact={compact} label={t("coreAgentDetail.parentAgent")} value={agent.parentAgentId} mono /> : null}
      {parentHost ? <KeyValue theme={theme} compact={compact} label={t("coreAgentDetail.parentHost")} value={parentHost} /> : null}
    </View>)}
    {section("history", evidenceLoading ? <Skeleton theme={theme} rows={1} /> : evidenceError ? <MetaLine theme={theme} parts={[t("coreAgentDetail.historyEvidenceIsTemporarilyUnavailableSwitchingTabs")]} /> : evidence ? <View style={{ gap: space.sm }}>
      <StatRow theme={theme} stats={[{ label: t("coreAgentDetail.userTurns"), value: String(evidence.turns) }, { label: t("coreAgentDetail.toolRuns"), value: String(evidence.tools) }, { label: t("coreAgentDetail.toolFailures"), value: String(evidence.toolFailures), tone: evidence.toolFailures ? "danger" : undefined }]} />
      <MetaLine theme={theme} numberOfLines={2} parts={[evidence.complete ? t("coreAgentDetail.coversTheFullHistoryKeptByPaseo") : evidence.coverageReason || t("coreAgentDetail.coversOnlyPartOfTheHistory")]} />
    </View> : null)}
    {section("usage", <View style={{ gap: space.sm }}>
      <StatRow theme={theme} stats={[{ label: t("coreAgentDetail.inputTokens"), value: formatTokens(usage.inputTokens) }, { label: t("coreAgentDetail.outputTokens"), value: formatTokens(usage.outputTokens) }, { label: t("coreAgentDetail.cacheHits"), value: formatTokens(usage.cachedInputTokens) }, { label: t("coreAgentDetail.apiEquivalentCost"), value: usage.costUsd === null ? "—" : `$${usage.costUsd.toFixed(4)}` }]} />
      {usage.contextTotal !== null ? <MetaLine theme={theme} parts={[t("coreAgentDetail.context", { value1: formatTokens(usage.contextUsed), value2: formatTokens(usage.contextTotal) })]} /> : null}
    </View>, [t("coreAgentDetail.showsOnlyTheProviderSLatestReported"), t("coreAgentDetail.unreportedMetricsShowAsNot0"), t("coreAgentDetail.apiEquivalentCostIsTheAgentS")])}
    {section("observation", <StatRow theme={theme} stats={[{ label: t("coreAgentDetail.completedTurns"), value: observed ? String(observed.completedTurns) : "—" }, { label: t("coreAgentDetail.failedTurns"), value: observed ? String(observed.failedTurns) : "—", tone: observed?.failedTurns ? "danger" : undefined }, { label: t("coreAgentDetail.totalRuntime2"), value: observed ? formatDuration(observed.totalRunMs) || t("coreAgentDetail.value0Seconds") : "—" }, { label: t("coreAgentDetail.waitingForApproval"), value: observed ? formatDuration(observed.permissionWaitMs) || t("coreAgentDetail.value0Seconds") : "—" }]} />,
      [t("coreAgentDetail.countsFromWhenThePluginBeganObserving")])}
    {activity.length ? section("lifecycle", <View>{activity.map(event => <View key={event.id} style={{ flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 32 }}>
      <EventGlyph theme={theme} type={event.type} size={14} />
      <Text numberOfLines={1} style={{ flex: 1, color: theme.colors.foreground, fontSize: fontSize.small }}>{eventLabel(event)}</Text>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: fontSize.meta, fontVariant: ["tabular-nums"] }}>{relativeTime(event.at, now)}</Text>
    </View>)}</View>) : null}
    {Object.keys(agent.labels).length ? <CodeBlock theme={theme} label={t("coreAgentDetail.agentLabels")} value={agent.labels} /> : null}
  </View>;
}

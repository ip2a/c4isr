import { useCallback, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useRpc, useSettings } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { t } from "../shared/text";
import type { AgentRecord } from "../shared/model";
import { setWorkflowDecision, type ReadReceiptsState } from "../shared/read-state";
import { canFileWorkflow, workflowLane, workflowToken, type WorkflowEntry, type WorkflowLane } from "../shared/workflow";
import { useInvalidateAttention } from "./attention-context";
import { readReceiptQueryKey } from "./use-read-receipts";
import { WorkflowTagSheet } from "./workflow-tags";
import { workflowTagLabel } from "../shared/workflow-tags";
import { HABITS_DEFAULTS, habitsSettings, tagsInZone } from "../shared/habits";
import type { MenuAction } from "./kit";

/** The row's agent with the workflow decision joined (parents feed agent.workflow; this only normalizes). */
export function withWorkflow<T extends AgentRecord>(agent: T, entry: WorkflowEntry | null | undefined): T {
  if (entry === null && agent.workflow) return { ...agent, workflow: undefined };
  return entry && entry.agentId === agent.id && entry !== agent.workflow ? { ...agent, workflow: entry } : agent;
}

/** 归档、阻塞请求（待审批）、等待中和执行中的会话不参与工作流决定。 */
export const workflowHoldingBlocked = (agent: AgentRecord): boolean => !canFileWorkflow(agent);

export interface WorkflowActionOptions {
  /** This host's server id: every workflow change refreshes its badge and 待办 at once. */
  serverId?: string;
  /**
   * The safe native receipt (标记已读 / 知道了), run AFTER the workflow decision lands — the RPC verifies the live event
   * fingerprint, which clearing attention would change. Resolve false (and toast) when it failed; omit when the surface has
   * no native read of its own (the decision then files workflow-read only).
   */
  nativeRead?: () => Promise<boolean>;
}
/** One hook per surface (row card, detail, board card). The board's context menu reuses `menu()` + `tagSheet(theme)`. */
export interface WorkflowActionApi {
  entry: WorkflowEntry | null; lane: WorkflowLane; tags: readonly string[];
  busy: "hold" | "shelve" | "pending" | "tag" | null;
  /** 移入暂存箱 / 暂存并搁置 available (not archived, not running, no pending request, not already filed). */
  canFile: boolean;
  /** 移回待我处理 available (currently in the read lane). */
  canUnfile: boolean;
  tagsOpen: boolean;
  /** Files the decision alone — the first half of 移入暂存箱; explicit manual ops (标记已读/已读并看下一个) call this before their native receipt. */
  file(): Promise<boolean>;
  moveToHolding(): void; holdAndShelve(tag: string): void; backToPending(): Promise<void>;
  /** 每个展示区一个「暂存并 #标签」：header=热区按钮（详情头部），menu=折叠区菜单项；sheet 在 tagSheet 的快捷 chips。 */
  headerTags: readonly string[];
  addTag(tag: string): void; removeTag(tag: string): void;
  openTags(): void; closeTags(): void;
  /** The tag editor sheet — render once per surface. */
  tagSheet(theme: PluginTheme): ReactNode;
  /** Ready menu entries (移入暂存箱 + 每个常驻标签的 暂存并#标签, or 移回待我处理, 编辑标签) for ContextMenu/ActionMenu. */
  menu(): MenuAction[];
}
type Decision = { readToken?: string | null; addTag?: string; removeTag?: string };

/**
 * 会话工作流的决定与标签（shared/workflow.ts 的 lanes）。实时反馈靠父组件的订阅：dashboard 已把 receipts 快照里的
 * entry 并进 agent.workflow（面板从 receipts.data?.workflow 接入），这里不再逐行重复订阅。只有服务器的回答才落缓存，
 * 失败只弹错误——没有假成功。移入暂存箱先落决定再跑安全回执（指纹核对在前，file() 供详情主按钮复用）；移回待我处理只
 * 撤销决定，与标为未读（native 未查看）是两个独立概念，互不代劳；主动回复等其他路径从不自动入已读。
 */
export function useWorkflowAction(agent: AgentRecord, options: WorkflowActionOptions = {}): WorkflowActionApi {
  const toast = useToast(), cache = useQueryClient(), decide = useRpc(setWorkflowDecision);
  // 标签管理 (habits)：标签按 `show` 区域分流——编辑标签快捷 chips / 会话操作热区按钮 / 会话折叠区菜单项。
  const habitStore = useSettings(habitsSettings);
  const habits = habitStore.status === "ready" ? habitStore.values : HABITS_DEFAULTS;
  const sheetTags = tagsInZone(habits.workflowTags, "sheet");
  const headerTags = tagsInZone(habits.workflowTags, "header");
  const menuTags = tagsInZone(habits.workflowTags, "menu");
  const invalidateAttention = useInvalidateAttention();
  const entry = agent.workflow ?? null;
  const merged = withWorkflow(agent, entry), lane = workflowLane(merged);
  const ref = useRef(options); ref.current = options;
  const [busy, setBusy] = useState<WorkflowActionApi["busy"]>(null);
  const [tagsOpen, setTagsOpen] = useState(false);
  const publish = useCallback((next: WorkflowEntry) => {
    // null readToken（待我处理认领）必须立即落缓存——移回待我处理的卡片不能先闪回已读；只有 "" 空串且无标签
    // （服务器删掉的纯标签空条目）不进缓存。
    cache.setQueryData<ReadReceiptsState>(readReceiptQueryKey, previous => previous ? { ...previous, workflow: [...(previous.workflow ?? []).filter(item => item.agentId !== next.agentId), ...(next.readToken === "" && !next.tags.length ? [] : [next])] } : previous);
  }, [cache]);
  const run = useCallback(async (kind: NonNullable<WorkflowActionApi["busy"]>, patch: Decision): Promise<boolean> => {
    setBusy(kind);
    try {
      publish((await decide({ agentId: agent.id, ...patch })).entry);
      // Lanes drive 需要处理 (dashboard-model needsAttention), so every workflow change refreshes the host badge at once.
      if (ref.current.serverId) invalidateAttention(ref.current.serverId);
      void cache.invalidateQueries({ queryKey: readReceiptQueryKey });
      return true;
    } catch (error) { toast.error(error instanceof Error ? error.message : t("coreDashboard.tryAgainLater")); return false; }
    finally { setBusy(null); }
  }, [agent.id, cache, decide, invalidateAttention, publish, toast]);
  const file = useCallback(async (): Promise<boolean> => run("hold", { readToken: workflowToken(agent) }), [agent, run]);
  // The decision landed; run the native receipt. Its own failures are toasted by the surface; a hard rejection gets an accurate hint here.
  const afterDecision = useCallback((ok: boolean) => {
    if (!ok) return;
    void ref.current.nativeRead?.().catch(() => { toast.error(t("coreAgentDetail.couldNotSyncReadStatus")); });
  }, [toast]);
  const moveToHolding = useCallback(() => { void file().then(afterDecision); }, [afterDecision, file]);
  const holdAndShelve = useCallback((tag: string) => { void run("shelve", { readToken: workflowToken(agent), addTag: tag }).then(afterDecision); }, [agent, afterDecision, run]);
  // 移回待我处理 undoes the decision only — it must not manufacture a 标为未读 (native 未查看) signal; the two concepts are independent.
  const backToPending = useCallback(async () => { await run("pending", { readToken: null }); }, [run]);
  const addTag = useCallback((tag: string) => { void run("tag", { addTag: tag }); }, [run]);
  const removeTag = useCallback((tag: string) => { void run("tag", { removeTag: tag }); }, [run]);
  const openTags = useCallback(() => setTagsOpen(true), []);
  const closeTags = useCallback(() => setTagsOpen(false), []);
  const tagSheet = useCallback((theme: PluginTheme): ReactNode => tagsOpen ? <WorkflowTagSheet theme={theme} tags={entry?.tags ?? []} pinned={sheetTags} busy={busy === "tag"} onClose={closeTags} onAdd={addTag} onRemove={removeTag} /> : null,
    [addTag, busy, closeTags, entry, sheetTags, removeTag, tagsOpen]);
  // 泳道规则：待我处理/执行中都可移入暂存箱（canFileWorkflow 只拦归档了），暂存箱里是移回。
  const canFile = !workflowHoldingBlocked(agent) && lane !== "holding", canUnfile = lane === "holding" && !workflowHoldingBlocked(agent);
  const menu = useCallback((): MenuAction[] => [
    ...(canFile ? [
      { key: "workflow-hold", label: t("workflowActions.moveToHolding"), icon: "CheckCheck", disabled: busy !== null, onPress: moveToHolding },
      // 暂存并 #标签（折叠区）：菜单跟着标签管理里勾了「会话折叠区」的标签走，不写死。
      ...menuTags.map(tag => ({ key: `workflow-shelve:${tag}`, label: t("workflowActions.holdAndTag", { value1: workflowTagLabel(tag) }), icon: "Pause", disabled: busy !== null, onPress: () => holdAndShelve(tag) })),
    ] : []),
    ...(canUnfile ? [{ key: "workflow-pending", label: t("workflowActions.backToPending"), icon: "RotateCcw", disabled: busy !== null, onPress: () => void backToPending() }] : []),
    ...(!agent.archivedAt ? [{ key: "workflow-tags", label: t("workflowActions.editTags"), icon: "Tags", onPress: openTags }] : []),
  ], [agent.archivedAt, backToPending, busy, canFile, canUnfile, moveToHolding, openTags, holdAndShelve, menuTags]);
  return { entry, lane, tags: entry?.tags ?? [], busy, canFile, canUnfile, tagsOpen, file, moveToHolding, holdAndShelve, backToPending, addTag, removeTag, openTags, closeTags, tagSheet, menu, headerTags };
}

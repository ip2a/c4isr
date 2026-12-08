import { workflowTagSearch } from "./workflow-tags";
import { workflowLane } from "./workflow";
import { agentAttentionPriority, buildAgentForest, isUnreadCompletion, matchesAgentStatus, stopShown, timestamp, type AgentRecord, type AgentStatus, type AgentTreeNode, type CompletionReadFilter } from "./model";

export interface DashboardRow {
  node: AgentTreeNode;
  depth: number;
  /** Visible only to show the ancestry of a matching descendant. */
  context: boolean;
}

export interface DashboardRowOptions {
  query: string;
  status: AgentStatus | "all";
  view: "tree" | "list";
  sort: "attention" | "recent";
  expanded: ReadonlySet<string>;
  readFilter?: CompletionReadFilter;
  /** Quick scope (「需要处理」): keeps only agents it accepts, revealing their ancestry like other filters. */
  focus?: (agent: AgentRecord) => boolean;
}

const activityTime = (agent: AgentRecord) => timestamp(agent.lastActivityAt) ?? timestamp(agent.updatedAt) ?? timestamp(agent.createdAt) ?? 0;

/**
 * Produce virtualized rows without rendering or recursion. Filters reveal the
 * path to each match; ordinary browsing honors the user's expansion state.
 * Ancestors never count toward matchingCount unless they match themselves.
 */
export function buildDashboardRows(agents: readonly AgentRecord[], options: DashboardRowOptions): { rows: DashboardRow[]; matchingCount: number } {
  const search = options.query.trim().toLocaleLowerCase();
  const filtered = !!search || options.status !== "all" || options.readFilter !== undefined && options.readFilter !== "all" || !!options.focus;
  const matches = (agent: AgentRecord) => matchesAgentStatus(agent, options.status) && (!options.focus || options.focus(agent))
    && (options.readFilter !== "unread" || isUnreadCompletion(agent)) && (options.readFilter !== "read" || workflowLane(agent) === "holding")
    && (!search || [agent.title, agent.id, agent.cwd, agent.provider, agent.model, agent.projectId, agent.projectName, agent.projectRootPath, agent.workspaceName, agent.worktreeName, agent.worktreePath, agent.branch, ...(agent.workflow?.tags ?? []).map(workflowTagSearch)].filter(Boolean).join(" ").toLocaleLowerCase().includes(search));
  const compare = (a: AgentRecord, b: AgentRecord) => (options.sort === "attention" ? agentAttentionPriority(a) - agentAttentionPriority(b) : 0) || activityTime(b) - activityTime(a) || a.id.localeCompare(b.id);
  const forest = buildAgentForest(agents);
  const traversal: AgentTreeNode[] = [];
  const stack = [...forest];
  while (stack.length) {
    const node = stack.pop()!;
    traversal.push(node);
    for (const child of node.children) stack.push(child);
  }
  const directMatches = new Set<string>();
  for (const node of traversal) if (matches(node.agent)) directMatches.add(node.agent.id);
  const matchingCount = directMatches.size;
  if (options.view === "list") {
    const rows = traversal.filter((node) => directMatches.has(node.agent.id)).sort((a, b) => compare(a.agent, b.agent)).map((node) => ({ node: { ...node, children: [] }, depth: 0, context: false }));
    return { rows, matchingCount };
  }
  const visible = new Set<string>();
  const branchPriority = new Map<string, number>();
  const compareBranches = (a: AgentTreeNode, b: AgentTreeNode) => (options.sort === "attention" ? (branchPriority.get(a.agent.id) ?? agentAttentionPriority(a.agent)) - (branchPriority.get(b.agent.id) ?? agentAttentionPriority(b.agent)) : 0)
    || activityTime(b.agent) - activityTime(a.agent) || a.agent.id.localeCompare(b.agent.id);
  for (let index = traversal.length - 1; index >= 0; index--) {
    const node = traversal[index]!;
    if (directMatches.has(node.agent.id) || node.children.some((child) => visible.has(child.agent.id))) visible.add(node.agent.id);
    branchPriority.set(node.agent.id, Math.min(agentAttentionPriority(node.agent), ...node.children.map(child => branchPriority.get(child.agent.id) ?? agentAttentionPriority(child.agent))));
    node.children.sort(compareBranches);
  }
  forest.sort(compareBranches);
  const pending = forest.slice().reverse().map((node) => ({ node, depth: 0, context: !directMatches.has(node.agent.id) }));
  const rows: DashboardRow[] = [];
  while (pending.length) {
    const row = pending.pop()!;
    if (!visible.has(row.node.agent.id)) continue;
    rows.push(row);
    if (!filtered && !options.expanded.has(row.node.agent.id)) continue;
    for (let index = row.node.children.length - 1; index >= 0; index--) {
      const child = row.node.children[index]!;
      pending.push({ node: child, depth: row.depth + 1, context: !directMatches.has(child.agent.id) });
    }
  }
  return { rows, matchingCount };
}

export interface AttentionOptions {
  /**
   * Whether a subagent's finished turn (an Agent with a parent) counts: its parent has the result already. Off by default
   * (the 「子 Agent 完成计入需要处理」 setting); a subagent's approval, error or stop always counts.
   */
  childCompletions?: boolean;
}

/** A reminder can be muted; it must never file the session in the human Read lane. */
export function needsAttention(agent: AgentRecord, snoozed = false, options: AttentionOptions = {}): boolean {
  if (workflowLane(agent) !== "needsMe") return false;
  // A snooze defers any 待我处理 kind for its span — approval, issue and unread result alike; an unseen stop is never
  // snoozeable (知道了 is its way out), so it still counts through.
  if (agent.pendingPermissionCount || agent.status === "waiting" || agent.issue || agent.status === "error" || stopShown(agent)) return !snoozed;
  return !snoozed && (!agent.parentAgentId || options.childCompletions === true);
}

export type DashboardGroup = "attention" | "running" | "recent";
export interface DashboardSection { group: DashboardGroup; rows: DashboardRow[]; threads: number }


/**
 * Split rows into 需要处理 → 执行中 → 最近. A top-level thread moves as one block (children stay under
 * their parent) and is classified by its whole subtree, collapsed descendants included, so a finished
 * parent with an unread child still surfaces. Order inside a group is the order of `rows`.
 * 泳道规则（2026-12）：稍后处理生效中的待我处理线程停进暂存箱列（`snoozed` 判定），计时一到
 * activeSnoozeUntil 变 null、判定翻转，线程自己回到待我处理——不需要任何迁移动作。
 */
export function groupDashboardRows(rows: readonly DashboardRow[], attention: (agent: AgentRecord) => boolean, snoozed?: (agent: AgentRecord) => boolean): DashboardSection[] {
  const sections = new Map<DashboardGroup, DashboardSection>((["attention", "running", "recent"] as const).map(group => [group, { group, rows: [], threads: 0 }]));
  let current: DashboardSection | undefined;
  for (const row of rows) {
    if (row.depth === 0 || !current) {
      const lane = workflowLane(row.node.agent);
      // `recent` is the persisted layout slot for Read, never a catch-all. Muting a reminder does not move a root —
      // an active snooze does: 稍后处理就是「先进暂存箱，倒计时结束再回来」.
      let group: DashboardGroup = lane === "holding" || (lane === "needsMe" && snoozed?.(row.node.agent)) ? "recent" : lane === "running" ? "running" : "attention";
      const stack: AgentTreeNode[] = [row.node];
      while (stack.length && group !== "attention") {
        const node = stack.pop()!;
        if (attention(node.agent)) group = "attention";
        else if (workflowLane(node.agent) === "running") group = "running";
        stack.push(...node.children);
      }
      current = sections.get(group)!;
      current.threads++;
    }
    current.rows.push(row);
  }
  return [...sections.values()].filter(section => section.rows.length > 0);
}

/** Board geometry (方案 A 审美定稿): two equal columns, 320–360 px each, 8 px apart, 12 px inset at both sides; a folded lane holds this wide a strip. */
export const SESSION_COLUMN = { min: 320, max: 360, gap: 8, inset: 12, collapsed: 40 } as const;
/** The desktop keeps about this much for the detail half; any extra width goes there too. */
export const DETAIL_RESERVE = 400;
/** 最近 folds at the tail of 需要处理 and shows at most this many top-level threads. */
export const RECENT_THREAD_LIMIT = 20;

/**
 * Whether the home session view lays out as two columns. Only the default view does: archive, 列表 (flat) and
 * 按最近活动排序 keep the single-column SessionList, and compact keeps its single column plus full-screen push.
 */
export function sessionColumnsLayout(options: { archiveMode?: boolean; compact?: boolean; view?: "tree" | "list"; sort?: "attention" | "recent" }): boolean {
  return !options.archiveMode && !options.compact && options.view !== "list" && options.sort !== "recent";
}

/** One standing lane's width — fold-independent by design: 折叠一条泳道时邻列保持原宽（ freed width flows to the detail half instead）. */
export function laneWidth(surfaceWidth: number, columnCount: number): number {
  const board = !Number.isFinite(surfaceWidth) || surfaceWidth <= 0
    ? columnCount * SESSION_COLUMN.min + (columnCount - 1) * SESSION_COLUMN.gap + 2 * SESSION_COLUMN.inset
    : Math.max(SESSION_COLUMN.min + 2 * SESSION_COLUMN.inset, Math.min(surfaceWidth - DETAIL_RESERVE, columnCount * SESSION_COLUMN.max + (columnCount - 1) * SESSION_COLUMN.gap + 2 * SESSION_COLUMN.inset));
  const inner = Math.max(0, board - 2 * SESSION_COLUMN.inset);
  // Below the all-columns threshold a column keeps its 320 px and the board scrolls sideways instead of shrinking it.
  return inner >= columnCount * SESSION_COLUMN.min + (columnCount - 1) * SESSION_COLUMN.gap
    ? Math.floor((inner - (columnCount - 1) * SESSION_COLUMN.gap) / columnCount)
    : SESSION_COLUMN.min;
}

/** Session board width: standing lanes at `laneWidth` (never resized by a fold) + folded lanes as 40 px strips; the freed width goes to the detail half. */
export function columnsBoardWidth(surfaceWidth: number, columnCount = 2, foldedCount = 0): number {
  const lane = laneWidth(surfaceWidth, columnCount);
  return (columnCount - foldedCount) * lane + foldedCount * SESSION_COLUMN.collapsed
    + (columnCount - 1) * SESSION_COLUMN.gap + 2 * SESSION_COLUMN.inset;
}

/** Standing columns once all fit at ≥ 320 px each; below that the board scrolls sideways with columns held at 320 px. */
export function columnGeometry(boardWidth: number, columnCount = 2): { sideBySide: boolean; columnWidth: number } {
  const inner = Math.max(0, boardWidth - 2 * SESSION_COLUMN.inset);
  const sideBySide = inner >= columnCount * SESSION_COLUMN.min + (columnCount - 1) * SESSION_COLUMN.gap;
  // Sideways-scroll columns stay at 320 px, so a column never shrinks.
  return { sideBySide, columnWidth: sideBySide ? (inner - (columnCount - 1) * SESSION_COLUMN.gap) / columnCount : SESSION_COLUMN.min };
}

export interface DashboardColumns {
  attention: DashboardSection;
  running: DashboardSection;
  /** `threads` counts every recent thread; `rows` carries at most `limit` top-level ones with their descendants. */
  recent: DashboardSection;
  /** Top-level recent threads beyond the fold's limit (「仅显示最近 20 个线程」). */
  recentHidden: number;
}

/**
 * 待我处理/暂存箱列按最近活动排（写死，无开关）：re-order a section's thread blocks newest-first. The default
 * board order ranks by status first (blocking → idle → completed → …) with time only inside a rank; this drops the rank.
 * Thread time is the top row's own last activity — the same key the default comparator already uses.
 */
export function sectionOrderByActivity(section: DashboardSection): DashboardSection {
  const blocks: DashboardRow[][] = [];
  for (const row of section.rows) { if (row.depth === 0) blocks.push([row]); else blocks.at(-1)?.push(row); }
  blocks.sort((a, b) => activityTime(b[0].node.agent) - activityTime(a[0].node.agent) || a[0].node.agent.id.localeCompare(b[0].node.agent.id));
  return { ...section, rows: blocks.flat() };
}

/**
 * Grouped sections → the two standing columns plus the collapsed 最近 fold. Both columns exist even when empty (列头
 * still shows 0), and the fold never becomes a third column. A thread is kept whole: the limit cuts at thread boundaries.
 */
export function dashboardColumns(sections: readonly DashboardSection[], limit = RECENT_THREAD_LIMIT): DashboardColumns {
  const columns: DashboardColumns = {
    attention: { group: "attention", rows: [], threads: 0 },
    running: { group: "running", rows: [], threads: 0 },
    recent: { group: "recent", rows: [], threads: 0 },
    recentHidden: 0,
  };
  for (const section of sections) {
    if (section.group !== "recent") { columns[section.group] = { group: section.group, rows: [...section.rows], threads: section.threads }; continue; }
    const rows: DashboardRow[] = [];
    let threads = 0;
    for (const row of section.rows) {
      if (row.depth === 0 && threads >= limit) break;
      if (row.depth === 0) threads++;
      rows.push(row);
    }
    columns.recent = { group: "recent", rows, threads: section.threads };
    columns.recentHidden = Math.max(0, section.threads - threads);
  }
  return columns;
}

import type { AgentRecord } from "./model";

/**
 * 血脉图（会话谱系）: agents form a tree by `parentAgentId` (委派子代理) plus the plugin's own fork marker
 * `c4isr.fork-source` (快捷分支发送 creates a NEW agent — a native `paseo.parent-agent-id` there would cost the
 * fork its reply box, see result-view `canCompose`, so forks carry the plugin label and it wins when both exist).
 *
 * Layout is synapse-style HORIZONTAL chains: a family's main line reads left→right (each fork continues one column
 * to the right of its source, in the same row); side branches open a new row one column right of their fork point;
 * delegated leaf subagents are compact chips under their parent's card instead of full cards. Pure model, no RN
 * imports, so node:test covers it.
 */
export const FORK_SOURCE_LABEL = "c4isr.fork-source";
/** An edge: a fork continues the conversation, a child was delegated by it. */
export type EdgeKind = "fork" | "child";
export interface LineageNode {
  agent: AgentRecord;
  /** Edge to `parent`; null for a family root. */
  kind: EdgeKind | null;
  parent: LineageNode | null;
  /** Placed children: every fork, and delegated sessions that have lineage of their own. */
  children: LineageNode[];
  /** Delegated leaf sessions with no lineage of their own: small clickable rows under the parent's card. */
  chips: LineageNode[];
  /** Render position: column = depth along the chain (x), row = horizontal lane (y). */
  column: number;
  row: number;
  /** The parent pointer names an agent that is not in this set (archived out, pruned, another host): drawn as a root. */
  detached?: boolean;
}
export interface LineageLayout {
  /** Family roots in order; `nodes` holds every placed node once (chips excluded), in placement order. */
  roots: LineageNode[];
  nodes: LineageNode[];
  rows: number;
  columns: number;
}

/** The resolved parent edge of a record: fork label first, then the backfill scan's recovered fork, then the delegated parent. */
export function parentOf(agent: AgentRecord, scanned?: Readonly<Record<string, string>>): { id: string; kind: EdgeKind } | null {
  const fork = agent.labels[FORK_SOURCE_LABEL]?.trim();
  if (fork) return { id: fork, kind: "fork" };
  // The backfill scan's recovered fork edge (host UI forks record no pointer of their own); a recovered
  // fork outranks a delegated parent — forking a subagent makes the fork the user's intent.
  const recovered = scanned?.[agent.id]?.trim();
  if (recovered) return { id: recovered, kind: "fork" };
  const parent = agent.parentAgentId?.trim() || null;
  return parent ? { id: parent, kind: "child" } : null;
}

const order = (a: AgentRecord, b: AgentRecord) => (a.createdAt ?? "").localeCompare(b.createdAt ?? "") || a.id.localeCompare(b.id);

/** One resolved step up: the ancestor's record plus the edge that links it (fork = 分叉续写, child = 委派). */
export interface LineageAncestor { agent: AgentRecord; kind: EdgeKind }

/**
 * 直系祖先链 (direct ancestors, nearest first): walks `parentOf` up through `byId` — the same edge resolution the
 * 血脉 tab lays out, so a card's 血脉行 and the graph never disagree. Stops at a parent without a record (not
 * loaded: pruned / another host — nothing to show or tap), a cycle, or `cap`. Pure model, node:test covers it.
 */
export function ancestorsOf(agentId: string, byId: ReadonlyMap<string, AgentRecord>, scanned?: Readonly<Record<string, string>>, cap = 9): LineageAncestor[] {
  const chain: LineageAncestor[] = [], seen = new Set([agentId]);
  let current = byId.get(agentId);
  while (current && chain.length < cap) {
    const parent = parentOf(current, scanned);
    if (!parent || seen.has(parent.id)) break;
    const record = byId.get(parent.id);
    if (!record) break;
    seen.add(record.id);
    chain.push({ agent: record, kind: parent.kind });
    current = record;
  }
  return chain;
}

/**
 * Families only: agents with a parent edge or at least one child (孤立的单会话没有血脉可看). An edge whose parent is
 * not in the set still counts — the node is kept as a detached root (孤儿降根, `detached`), not dropped. Label cycles
 * are cut by visit-once, and leftovers are promoted to roots so nothing is hidden.
 */
export function layoutLineage(agents: readonly AgentRecord[], scanned?: Readonly<Record<string, string>>): LineageLayout {
  const byId = new Map<string, LineageNode>();
  for (const agent of agents) byId.set(agent.id, { agent, kind: null, parent: null, children: [], chips: [], column: 0, row: 0 });
  const childrenOf = new Map<string, LineageNode[]>();
  const edgeTo = new Map<LineageNode, string>();
  for (const node of byId.values()) {
    const parent = parentOf(node.agent, scanned);
    if (!parent) continue;
    node.kind = parent.kind;
    edgeTo.set(node, parent.id);
    // The source is not loaded (archived out of this set, pruned or another host): the branch still shows from here.
    node.detached = !byId.has(parent.id);
    if (!node.detached) childrenOf.set(parent.id, [...(childrenOf.get(parent.id) ?? []), node]);
  }
  // A delegated session with no lineage of its own is a chip, not a card; a fork is always a card. Forks sort first
  // so the family's continuation reads in the same row, and delegated fans become rows below it.
  const kids = (node: LineageNode) => childrenOf.get(node.agent.id) ?? [];
  const isChip = (node: LineageNode) => node.kind === "child" && kids(node).length === 0;
  const byChain = (a: LineageNode, b: LineageNode) => (a.kind === "fork" ? 0 : 1) - (b.kind === "fork" ? 0 : 1) || order(a.agent, b.agent);
  const nodes: LineageNode[] = [], roots: LineageNode[] = [];
  const placed = new Set<LineageNode>();
  let nextRow = 0, columns = 0;
  const place = (node: LineageNode, row: number, parent: LineageNode | null) => {
    if (placed.has(node)) return;
    placed.add(node);
    node.parent = parent; node.row = row; node.column = parent ? parent.column + 1 : 0;
    nodes.push(node);
    node.chips = kids(node).filter(isChip).sort((a, b) => order(a.agent, b.agent));
    node.children = kids(node).filter(child => !isChip(child)).sort(byChain);
    columns = Math.max(columns, node.column + 1);
    node.children.forEach((child, index) => place(child, index === 0 ? row : nextRow++, node));
  };
  const engaged = (node: LineageNode) => node.kind !== null || kids(node).length > 0;
  const roots_ = [...byId.values()].filter(node => node.kind === null && kids(node).length > 0).sort((a, b) => order(a.agent, b.agent));
  for (const root of roots_) if (!placed.has(root)) { roots.push(root); place(root, nextRow++, null); }
  // 参与了血脉但挂不上树的节点升为根：孤儿(detached)和纯环（父子互相指）。挂在已放置父卡下的 chip 不升级。
  for (const node of [...byId.values()].filter(engaged).sort((a, b) => order(a.agent, b.agent))) {
    if (placed.has(node)) continue;
    if (!node.detached) {
      const source = byId.get(edgeTo.get(node) ?? "");
      if (source && placed.has(source)) continue; // 已作为父卡下的 chip 呈现
    }
    roots.push(node); place(node, nextRow++, null);
  }
  return { roots, nodes, rows: nextRow, columns };
}

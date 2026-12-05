import type { AgentRecord } from "./model";

/**
 * 血脉图（会话谱系）: agents form a tree by `parentAgentId` (委派子代理) plus the plugin's own fork marker
 * `c4isr.fork-source` (快捷分支发送 creates a NEW agent — a native `paseo.parent-agent-id` there would cost the
 * fork its reply box, see result-view `canCompose`, so forks carry the plugin label and it wins when both exist).
 * Layout is synapse-style lanes (git-graph): the first child stays in the parent's lane, later children open a new
 * lane; rows follow preorder so the map reads top-down like time. Pure model, no RN imports, so node:test covers it.
 */
export const FORK_SOURCE_LABEL = "c4isr.fork-source";
/** An edge: a fork continues the conversation, a child was delegated by it. */
export type EdgeKind = "fork" | "child";
export interface LineageNode {
  agent: AgentRecord;
  /** Edge to `parent`; null for a family root. */
  kind: EdgeKind | null;
  parent: LineageNode | null;
  children: LineageNode[];
  /** Render position: lane (x) and preorder row (y). */
  lane: number;
  row: number;
}
export interface LineageLayout {
  /** Family roots in order; `nodes` holds every placed node once, in preorder. */
  roots: LineageNode[];
  nodes: LineageNode[];
  lanes: number;
}

function parentOf(agent: AgentRecord): { id: string; kind: EdgeKind } | null {
  const fork = agent.labels[FORK_SOURCE_LABEL]?.trim();
  if (fork) return { id: fork, kind: "fork" };
  const parent = agent.parentAgentId?.trim() || null;
  return parent ? { id: parent, kind: "child" } : null;
}

const order = (a: AgentRecord, b: AgentRecord) => (a.createdAt ?? "").localeCompare(b.createdAt ?? "") || a.id.localeCompare(b.id);

/**
 * Families only: agents with a parent edge or at least one child (孤立的单会话没有血脉可看). Orphans (parent not
 * loaded — archived, pruned or another host) become roots so the branch still shows; label cycles are cut by
 * visit-once, and leftovers are promoted to roots so nothing is hidden.
 */
export function layoutLineage(agents: readonly AgentRecord[]): LineageLayout {
  const byId = new Map<string, LineageNode>();
  for (const agent of agents) byId.set(agent.id, { agent, kind: null, parent: null, children: [], lane: 0, row: 0 });
  const childrenOf = new Map<string, LineageNode[]>();
  for (const node of byId.values()) {
    const parent = parentOf(node.agent);
    const target = parent ? byId.get(parent.id) : undefined;
    if (!parent || !target) continue;
    node.kind = parent.kind;
    childrenOf.set(target.agent.id, [...(childrenOf.get(target.agent.id) ?? []), node]);
  }
  for (const list of childrenOf.values()) list.sort((a, b) => order(a.agent, b.agent));
  const roots: LineageNode[] = [], nodes: LineageNode[] = [];
  const visited = new Set<string>();
  let lane = 0, row = 0;
  const visit = (start: LineageNode) => {
    if (start.parent === null) roots.push(start);
    const stack = [start];
    while (stack.length) {
      const node = stack.pop()!;
      if (visited.has(node.agent.id)) continue;
      visited.add(node.agent.id);
      node.lane = node.parent === null || node.parent.children[0] !== node ? lane++ : node.parent.lane;
      node.row = row++;
      nodes.push(node);
      const children = node.children = childrenOf.get(node.agent.id) ?? [];
      for (let index = children.length - 1; index >= 0; index--) { children[index]!.parent = node; stack.push(children[index]!); }
    }
  };
  const hasChildren = (id: string) => (childrenOf.get(id)?.length ?? 0) > 0;
  const engaged = (node: LineageNode) => node.kind !== null || hasChildren(node.agent.id);
  const starters = [...byId.values()].filter(node => node.kind === null && hasChildren(node.agent.id)).sort((a, b) => order(a.agent, b.agent));
  for (const root of starters) visit(root);
  // 参与了血脉但挂不上树（纯环、父子互相指）的节点升为根，保证一个不漏。
  for (const node of [...byId.values()].filter(engaged).sort((a, b) => order(a.agent, b.agent))) visit(node);
  return { roots, nodes, lanes: lane };
}

import type { AgentRecord } from "./model";

/** A holding decision on one round (readToken is the existing storage/RPC key); tags belong to the session, not the round. */
export interface WorkflowEntry { agentId: string; readToken: string | null; tags: string[] }
export type WorkflowLane = "running" | "needsMe" | "holding" | "archive";
const time = (value?: string | null) => value ? Date.parse(value) || 0 : 0;

/** Rename, opening, polling and viewing a result do not start a round. updatedAt is deliberately excluded. */
export function workflowToken(agent: AgentRecord): string {
  const turn = Math.max(time(agent.createdAt), time(agent.lastUserMessageAt), time(agent.observedTurnStartedAt), time(agent.activeTurnStartedAt));
  const event = Math.max(turn, time(agent.observedTurnEndedAt), time(agent.attentionTimestamp), time(agent.completionAt), time(agent.stop?.at));
  return `v1:${turn}:${event}`;
}
export function canFileWorkflow(agent: AgentRecord): boolean {
  // 泳道规则（2026-12）：只要是待我处理（需要人来处理），移入暂存箱就可用——二级状态（运行中/待审批/提问/配额…）
  // 不再拦。唯一硬边界是已归档（归档会话没有「移入」概念）。运行中/等待中的会话移入暂存箱后一轮结束的 turn-end
  // 认领也不会把它拉回（hasWorkflowDecision 优先于 hasPendingClaim）。
  return !agent.archivedAt;
}
/** 批量操作（一键移入未决）仍用严格条件：运行中/待审批的会话不该被批量卷走，只有单卡的显式点击才放开。 */
export function canFileWorkflowBatch(agent: AgentRecord): boolean {
  return !agent.archivedAt && !agent.pendingPermissionCount && !agent.activeTurnStartedAt && !["waiting", "initializing", "running"].includes(agent.status);
}
export function workflowLane(agent: AgentRecord): WorkflowLane {
  if (agent.archivedAt) return "archive";
  // 阻塞请求（待审批/计划/必须作答的交互提问）和等待中、运行中打转/卡住未看：都属于待我处理。
  // （canFileWorkflow 现在只拦归档——待我处理的会话随时可移入暂存箱，二级状态不拦。）
  if (agent.pendingPermissionCount || agent.status === "waiting") return "needsMe";
  if (agent.status === "running" && agent.issue && !agent.issue.seen) return "needsMe";
  if (["running", "initializing"].includes(agent.status)) return "running";
  // 暂存箱只能来自人工决定（移入暂存箱/暂存箱并搁置）；一轮结束、无人处理（turn-end 认领）或人工移回 → 待我处理；
  // 从未被工作流记录碰过的会话（装机前历史）默认展示为暂存箱，不写任何记录——批量标记才落决定。
  if (hasWorkflowDecision(agent)) return "holding";
  if (hasPendingClaim(agent)) return "needsMe";
  return "holding";
}
/** The native attention stamp can disappear on opening. That is not a newer event. */
export function hasWorkflowDecision(agent: AgentRecord): boolean {
  const entry = agent.workflow;
  if (!entry?.readToken || entry.agentId !== agent.id) return false;
  const current = workflowToken(agent), saved = entry.readToken;
  if (current === saved) return true;
  const previous = /^v1:(\d+):(\d+)$/.exec(saved);
  if (!previous) return false;
  const [, turn, event] = current.split(":");
  return turn === previous[1] && Number(event) < Number(previous[2]);
}
/**
 * 待我处理认领：一条 readToken === null 的条目 = 插件观察到一轮结束、还没有人工决定（turn-end 钩子写入），
 * 或人工移回待我处理。是插件自己的记录：打开会话不会清掉它（打开不换栏），只有人工决定覆盖它。
 * readToken === ""（空串）是"只有标签、从未做过决定"的标记，不是认领。
 */
export function hasPendingClaim(agent: AgentRecord): boolean {
  const entry = agent.workflow;
  return !!entry && entry.agentId === agent.id && entry.readToken === null;
}

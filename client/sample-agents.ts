import { normalizeAgent, type AgentRecord, type AgentStatus } from "../shared/model";
import { FORK_SOURCE_LABEL } from "../shared/lineage";

/** 设置页「看板预览」的示例 Agent（better-paseo sample-cards 的对应物）：真卡片、假数据。时间相对 now 冻结，
 * 挂载时取一次；泳道归属走真实管线（running→执行中、waiting/未读完成→待我处理、已读→暂存箱）。 */
export function sampleAgents(now: number): AgentRecord[] {
  const m = 60_000;
  const at = (minutes: number) => new Date(now - minutes * m).toISOString();
  const base = (id: string, title: string, status: AgentStatus, patch: Partial<AgentRecord>): AgentRecord => ({
    ...normalizeAgent({ id, status }),
    title, status, provider: "claude", model: "opus-5.5",
    workspaceName: "Checkout v2", projectName: "Commerce Platform",
    createdAt: at(6 * 60), updatedAt: at(10),
    ...patch,
  });
  return [
    base("sample-running", "重构支付服务", "running", { activeTurnStartedAt: at(10), lastUserMessageAt: at(32), lastExecutionAt: at(10) }),
    base("sample-child", "迁移数据库子任务", "running", { parentAgentId: "sample-running", activeTurnStartedAt: at(4), lastExecutionAt: at(4) }),
    base("sample-attention", "审查数据迁移", "idle", { completionAt: at(30), lastExecutionAt: at(30), requiresAttention: true, attentionTimestamp: at(30),
      labels: { [FORK_SOURCE_LABEL]: "sample-running" } }),
    base("sample-question", "统一 CSV 导出的日期格式", "waiting", { lastUserMessageAt: at(52) }),
    base("sample-done", "升级插件 SDK", "idle", { completionAt: at(120), completionReadAt: at(90), lastExecutionAt: at(120) }),
    base("sample-quiet", "调查侧栏拖拽行为", "idle", { completionAt: at(300), completionReadAt: at(240), lastExecutionAt: at(300) }),
  ];
}

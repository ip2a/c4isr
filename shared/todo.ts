import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

/** 代办 tab（2.21）: a captured idea stays resident until it is assigned to a target and confirmed for dispatch. */
export const todoStatusSchema = z.enum(["backlog", "ready", "dispatched", "done", "dropped"]);
export type TodoStatus = z.infer<typeof todoStatusSchema>;

export const todoSchema = z.object({
  id: z.string().min(1).max(64),
  title: z.string().min(1).max(200),
  note: z.string().max(8000).nullable(),
  /** 委派工单: 想法可以是模糊的一句话；真正派发前的完整提示词（可 AI 完善后手改）。空则派发用 title+note。 */
  brief: z.string().max(20000).nullable().default(null),
  /** 涉及技能: 自由标签，写进工单文本（宿主 SDK 无 skills API，不做假集成）。default 保证存量 todos.json 可解析。 */
  skills: z.array(z.string().min(1).max(60)).max(12).default([]),
  status: todoStatusSchema,
  createdAt: z.string(), updatedAt: z.string(),
  /** 指派快照: workspace 与 cwd 二选一（saveTodo 校验）；providerModel 为空时派发用宿主默认 provider。 */
  assign: z.object({
    workspaceId: z.string().max(256).nullable(), workspaceName: z.string().max(240).nullable(),
    cwd: z.string().max(2000).nullable(),
    providerModel: z.string().max(120).nullable(),
    /** 哪个 Agent 干: 宿主的 agent profile（含 provider/model/mode/思考档），优先于 providerModel。 */
    profileId: z.string().max(200).nullable().default(null), profileName: z.string().max(240).nullable().default(null),
    /** 卡片展示用：项目名 / 分支（快速想法与指派表写入；存量缺省 null）。 */
    projectName: z.string().max(240).nullable().default(null),
    branch: z.string().max(400).nullable().default(null),
  }).nullable(),
  /** 派发产物指针: 只落 agentId 与最后已知状态，不拷贝内容（运行态推导，不落库）。 */
  run: z.object({ agentId: z.string().max(256), dispatchedAt: z.string(), lastStatus: z.string().max(40).nullable(), lastUpdatedAt: z.string().nullable() }).nullable(),
});
export type Todo = z.infer<typeof todoSchema>;

export const todoStateSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("full"), revision: z.string().min(1).max(80), todos: z.array(todoSchema) }),
  z.object({ mode: z.literal("unchanged"), revision: z.string().min(1).max(80) }),
]);
export type TodoState = z.infer<typeof todoStateSchema>;
export const fullTodoState = (revision: string, todos: readonly Todo[]): TodoState => ({ mode: "full", revision, todos: [...todos] });

const opResult = z.object({ state: todoStateSchema, error: z.string().max(2000).nullable() });
const revisionInput = z.object({ revision: z.string().max(80).optional() });

export const getTodos = defineRpc({ name: "c4isr.todos.list", input: revisionInput, output: todoStateSchema });
export const saveTodo = defineRpc({ name: "c4isr.todos.save", input: z.object({ todo: todoSchema }), output: opResult });
export const deleteTodo = defineRpc({ name: "c4isr.todos.delete", input: z.object({ id: z.string().min(1).max(64) }), output: opResult });
export const dispatchTodo = defineRpc({ name: "c4isr.todos.dispatch", input: z.object({ id: z.string().min(1).max(64) }), output: opResult });
/** 指派下拉数据源: 打开确认框时现取（量小，不值得缓存）。 */
export const todoTargets = defineRpc({
  name: "c4isr.todos.targets", input: z.object({}),
  output: z.object({ workspaces: z.array(z.object({ id: z.string().max(256), name: z.string().max(240), directory: z.string().max(2000).nullable(), projectId: z.string().max(256), projectDisplayName: z.string().max(240) })), providerModel: z.string().max(120).nullable() }),
});
export type TodoTargets = z.infer<(typeof todoTargets)["output"]>;

/** 机械拼装自包含工单: 发出去的快照不回改（backlog-md 三件套启发）。brief 优先，否则 title+note；技能标签并入工单。 */
export const dispatchPrompt = (todo: Todo) => {
  const skills = todo.skills.length ? `涉及技能: ${todo.skills.join(", ")}` : "";
  return [todo.title, todo.brief?.trim() || todo.note || "", skills].map(part => part.trim()).filter(Boolean).join("\n\n");
};

/** A fresh client-side id for a todo the client creates (capture card, quick idea): time-ordered, collision-safe enough. */
export const newTodoId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/**
 * AI 完善工单 (2.22, autogpt BrainDump 的「后台 job 提炼」+ claude-task-master 的「AI 只在显式动作」):
 * 显式按钮触发，helper agent 在中性 scratch workspace 里跑完即归档；30s RPC 上限之外，故 start/status 两段轮询。
 * jobKey 由客户端给（todoId 或草稿 key），start 幂等，状态只活在本进程。
 */
export const polishTodo = defineRpc({
  name: "c4isr.todos.polish",
  input: z.object({
    action: z.enum(["start", "status"]),
    jobKey: z.string().min(1).max(80),
    title: z.string().max(200).optional(),
    note: z.string().max(8000).nullable().optional(),
    brief: z.string().max(20000).optional(),
    target: z.string().max(400).nullable().optional(),
    profile: z.string().max(240).nullable().optional(),
    skills: z.array(z.string().max(60)).max(12).optional(),
    providerModel: z.string().max(120).nullable().optional(),
  }),
  output: z.object({ state: z.enum(["idle", "running", "done", "error"]), text: z.string().max(24000).nullable(), error: z.string().max(600).nullable() }),
});
export type PolishTodoState = z.infer<(typeof polishTodo)["output"]>;

import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

/** 代办 tab（2.21）: a captured idea stays resident until it is assigned to a target and confirmed for dispatch. */
export const todoStatusSchema = z.enum(["backlog", "ready", "dispatched", "done", "dropped"]);
export type TodoStatus = z.infer<typeof todoStatusSchema>;

export const todoSchema = z.object({
  id: z.string().min(1).max(64),
  title: z.string().min(1).max(200),
  note: z.string().max(8000).nullable(),
  status: todoStatusSchema,
  createdAt: z.string(), updatedAt: z.string(),
  /** 指派快照: workspace 与 cwd 二选一（saveTodo 校验）；providerModel 为空时派发用宿主默认 provider。 */
  assign: z.object({
    workspaceId: z.string().max(256).nullable(), workspaceName: z.string().max(240).nullable(),
    cwd: z.string().max(2000).nullable(),
    providerModel: z.string().max(120).nullable(),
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
  output: z.object({ workspaces: z.array(z.object({ id: z.string().max(256), name: z.string().max(240), directory: z.string().max(2000).nullable() })), providerModel: z.string().max(120).nullable() }),
});
export type TodoTargets = z.infer<(typeof todoTargets)["output"]>;

/** 机械拼装自包含工单: 发出去的快照不回改（backlog-md 三件套启发，title+note 两件）。 */
export const dispatchPrompt = (todo: Todo) => [todo.title, todo.note ?? ""].map(s => s.trim()).filter(Boolean).join("\n\n");

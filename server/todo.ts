import { t } from "../shared/text";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { defaultModelOf, providerModelId } from "../shared/provider-model";
import { deleteTodo, dispatchPrompt, dispatchTodo, fullTodoState, getTodos, saveTodo, todoTargets,
  type Todo, type TodoState } from "../shared/todo";
import { TodoStorage } from "./todo-storage";
import { telemetryDirectory } from "./telemetry";
import { profileSummaries } from "./profiles";
import type { PaseoApi } from "./paseo-types";

const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

/** First enabled provider with a usable status, at its default model — the todo's fallback when no model was assigned. */
async function defaultProviderModel(paseo: PaseoApi): Promise<string | null> {
  const snapshot = await paseo.providers.snapshot().catch(() => null);
  const entry = snapshot?.entries.find(candidate => candidate.enabled && candidate.status !== "unavailable" && candidate.status !== "error");
  return entry ? providerModelId(entry.provider, defaultModelOf(entry.models)) : null;
}

/** A dispatched run pointer older than 20s (or never filled) is due for a refresh from the host. */
const runIsStale = (todo: Todo, now: number): boolean => todo.status === "dispatched" && todo.run !== null
  && (!todo.run.lastUpdatedAt || now - Number(todo.run.lastUpdatedAt) > 20_000);

/** Dispatched entries' run pointers are derived state: backfill lastStatus from the host, never blocking the response.
 * 只合并 run 字段——整条覆盖会拿 20s 前的闭包快照冲掉用户刚编辑的 title/brief（回填竞态）。 */
function backfillRuns(store: TodoStorage, paseo: PaseoApi, todos: readonly Todo[]): void {
  const now = Date.now();
  const stale = todos.filter(todo => runIsStale(todo, now)).slice(0, 10);
  for (const todo of stale) {
    const run = todo.run!;
    const mark = (lastStatus: string | null) => store.commit(store.all().map(item => item.id === todo.id
      ? { ...item, run: { ...item.run!, lastStatus, lastUpdatedAt: String(Date.now()) } } : item));
    void paseo.agents.ref(run.agentId).refresh().then(snapshot => {
      const status = snapshot?.agent?.status ?? null;
      const closed = !snapshot || status === "closed" || Boolean(snapshot.agent?.archivedAt);
      mark(closed ? "closed" : status);
    }).catch(() => mark("closed"));
  }
}

/**
 * 代办 tab (2.21): capture → assign → confirm → dispatch a NEW agent (fork-send 的去 fork 版). The server keeps no state
 * machine — it stores what the client sends and only materializes the run pointer on dispatch; statuses backfill from
 * the host on list. Mutations return the full state so the client never refetches after a write.
 */
export function registerTodos(server: PluginServerContext, options: { directory?: string } = {}): { close(): Promise<void> } {
  const store = new TodoStorage(options.directory ?? telemetryDirectory());
  const fail = (error: unknown): { state: TodoState; error: string } => ({ state: fullTodoState(store.current.revision, store.current.todos), error: errorText(error) });

  server.handle(getTodos, async (input, { paseo }): Promise<TodoState> => {
    await store.ready;
    const current = store.current;
    // unchanged 早退必须让路给 run 回填：否则 revision 不变时轮询永远走早退，派发态永远停在派发时刻。
    // 回填本身 fire-and-forget，本轮先回旧值，mark() 落库 bump revision，下一轮轮询（≤20s）带走新状态。
    if (input.revision && input.revision === current.revision && !current.todos.some(todo => runIsStale(todo, Date.now()))) {
      return { mode: "unchanged", revision: current.revision };
    }
    backfillRuns(store, paseo, current.todos);
    return fullTodoState(current.revision, current.todos);
  });

  server.handle(saveTodo, async ({ todo }) => {
    await store.ready;
    if (todo.assign && !todo.assign.workspaceId && !todo.assign.cwd) return fail(t("serverTodo.m001"));
    const now = new Date().toISOString();
    const stored = store.get(todo.id);
    const next: Todo = { ...todo, createdAt: stored?.createdAt ?? now, updatedAt: now };
    const todos = store.all().filter(item => item.id !== next.id);
    store.commit([next, ...todos]);
    return { state: fullTodoState(store.current.revision, store.current.todos), error: null };
  });

  server.handle(deleteTodo, async ({ id }) => {
    await store.ready;
    store.commit(store.all().filter(item => item.id !== id));
    return { state: fullTodoState(store.current.revision, store.current.todos), error: null };
  });

  server.handle(dispatchTodo, async ({ id }, { paseo }) => {
    await store.ready;
    const todo = store.get(id);
    if (!todo) return fail(t("serverTodo.m002"));
    if (!todo.assign) return fail(t("serverTodo.m003"));
    const provider = todo.assign.providerModel ?? await defaultProviderModel(paseo);
    if (!provider) return fail(t("serverTodo.m004"));
    // workspace 优先，cwd 兜底（fork-send.ts 同款分支）；dispatch 的快照发出后不回改。
    // 选了 profile（哪个 AC 干活）就用它的完整配置：provider/model/mode/thinking/features，fork-send 同款。
    let config: { provider: string; modeId?: string; thinkingOptionId?: string; featureValues?: Record<string, unknown> } = { provider };
    if (todo.assign.profileId) {
      const profile = profileSummaries((await paseo.config.get().catch(() => null))?.config.agentProfiles).find(entry => entry.id === todo.assign!.profileId);
      if (!profile) return fail(t("serverTodo.m005"));
      config = { provider: providerModelId(profile.provider, profile.model), ...(profile.modeId ? { modeId: profile.modeId } : {}),
        ...(profile.thinkingOptionId ? { thinkingOptionId: profile.thinkingOptionId } : {}), ...(profile.featureValues ? { featureValues: profile.featureValues } : {}) };
    }
    const create = { config, title: `⧉ ${todo.title}`.slice(0, 60), prompt: dispatchPrompt(todo), labels: { "c4isr.todo": todo.id } };
    try {
      const handle = todo.assign.workspaceId
        ? await paseo.workspaces.ref(todo.assign.workspaceId).agents.create(create)
        : await paseo.agents.create({ ...create, cwd: todo.assign.cwd! });
      const now = new Date().toISOString();
      const dispatched: Todo = { ...todo, status: "dispatched", updatedAt: now, run: { agentId: handle.id, dispatchedAt: now, lastStatus: null, lastUpdatedAt: null } };
      store.commit(store.all().map(item => item.id === dispatched.id ? dispatched : item));
      return { state: fullTodoState(store.current.revision, store.current.todos), error: null };
    } catch (error) { return fail(error); }
  });

  server.handle(todoTargets, async (_input, { paseo }) => {
    const [workspaces, providerModel] = await Promise.all([
      paseo.workspaces.list().then(list => list.entries.map(entry => ({ id: entry.id, name: (entry.title ?? entry.name ?? "").slice(0, 240), directory: entry.workspaceDirectory ?? null, projectId: entry.projectId, projectDisplayName: (entry.projectDisplayName ?? "").slice(0, 240) }))).catch(() => []),
      defaultProviderModel(paseo),
    ]);
    return { workspaces, providerModel };
  });

  return { close: () => store.close() };
}

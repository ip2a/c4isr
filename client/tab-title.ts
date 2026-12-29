/**
 * 浏览器 tab 标题的动态后缀（当前筛选的项目名）。
 * Resident (index.client) 持有 store 并实际写 document.title，chunk 里的 screen 经 `tabTitle` prop 写后缀——
 * 与 attentionStores 同一模式：chunk 改不了 resident 的注册层，状态只能从 prop 进去。
 */
export type TabTitleStore = {
  get(): string | null;
  set(suffix: string | null): void;
  subscribe(listener: () => void): () => void;
};

export function createTabTitleStore(): TabTitleStore {
  let suffix: string | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => suffix,
    set(next) { if (next === suffix) return; suffix = next; for (const listener of listeners) listener(); },
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
}

/**
 * 插件 screen 正在写 tab 标题时置真: 宿主标题观察者（tab-title 引擎）此时让路，
 * 不给插件 screen 的标题再套「项目名 |」前缀。screen 卸载还原宿主标题后调 reapplyTabTitle() 补一次前缀。
 */
let screenActive = false;
let reapply: (() => void) | null = null;
export function setScreenTitleActive(active: boolean): void { screenActive = active; }
export function screenTitleActive(): boolean { return screenActive; }
export function registerTabTitleReapply(fn: (() => void) | null): void { reapply = fn; }
export function reapplyTabTitle(): void { reapply?.(); }

/**
 * 常驻标题前缀引擎（2026-12-29 从 HeaderButtonSync 的 composer 挂载点拆出）：手机布局里 composer/侧栏
 * 何时渲染、是否渲染不可控，挂在 UI 组件上意味着宿主视图的标题前缀整条链跟着 UI 生命周期走。
 * 现在 resident contribute 时直接启动：目录观察（key=会话标题 → 项目名）+ title MutationObserver，
 * 与任何 surface 的挂载无关。多次 acquire（每个 host 连接一次）按引用计数，最后一个释放时收摊。
 */
import { createAgentDirectory } from "../shared/directory-store";
import { getReadReceipts } from "../shared/read-state";
import { workflowLane, type WorkflowEntry } from "../shared/workflow";

let engineUsers = 0;
let engineTeardown: (() => void) | null = null;

type Rpc = import("@getpaseo/plugin/client").PluginClientContext["rpc"];

export function acquireTitlePrefixEngine(paseo: import("@getpaseo/plugin/client").PluginPaseoApi, rpc: Rpc): () => void {
  engineUsers += 1;
  if (!engineTeardown) engineTeardown = startEngine(paseo, rpc);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    engineUsers -= 1;
    if (engineUsers <= 0 && engineTeardown) { const stop = engineTeardown; engineTeardown = null; stop(); }
  };
}

function startEngine(paseo: import("@getpaseo/plugin/client").PluginPaseoApi, rpc: Rpc): () => void {
  if (typeof document === "undefined" || typeof MutationObserver === "undefined") return () => {};
  const directory = createAgentDirectory(
    {
      list: options => paseo.agents.list(options),
      observe: options => paseo.agents.list({ ...options, subscribe: {} }).then(result => result.subscription),
    },
    { includeArchived: false },
  );
  directory.start(true);
  // 看板口径的 workflow 决定（谁在待我处理栏）：插件自己的记录，打开会话不清掉，只有人工决定才换——
  // 所以 ❗ 跟着它走，不跟 daemon 的 requiresAttention（宿主一开 会话就清）。按修订轮询（看板同款 15s），改动才回全文。
  const workflow = new Map<string, WorkflowEntry>();
  let revision: string | undefined;
  const rpcInvoke = (input: { revision?: string }) => rpc(getReadReceipts, input);
  const poll = async () => {
    let reply: Awaited<ReturnType<typeof rpcInvoke>>;
    try { reply = await rpcInvoke(revision ? { revision } : {}); }
    catch { revision = undefined; return; }
    revision = reply.revision;
    if (reply.mode === "full") {
      workflow.clear();
      for (const entry of reply.workflow ?? []) workflow.set(entry.agentId, entry);
    }
    rebuild();
  };
  const timer = setInterval(() => void poll(), 15_000);
  void poll();
  // 键=会话标题，值=装饰完的整条标题：「▶ | ❗」状态符 + 「项目名 | 会话标题」。状态符与看板同口径
  // （workflowLane）：needsMe（待处理请求/等待中/未读问题/待我处理认领）❗，running/initializing ▶，
  // 其余不带。同名会话（跨项目/重复）不加任何装饰，宁缺毋滥。
  const decorated = new Map<string, string>();
  // 引擎自己写上的标题（连同当时的会话名）：宿主切换 tab 会拿裸会话名整篇重写，靠它认领「这还是我装饰的
  // 同一条」；状态变化时才能在原地把装饰重写掉，而不是只在裸标题上叠一层。
  let owned = { decorated: "", name: "" };
  const apply = () => {
    if (screenTitleActive()) return;
    const raw = document.title;
    let name: string | null = null;
    if (owned.decorated && raw === owned.decorated) name = owned.name;
    else if (decorated.has(raw)) name = raw;
    if (!name) { owned = { decorated: "", name: "" }; return; }
    const desired = decorated.get(name)!;
    if (raw !== desired) document.title = desired;
    owned = { decorated: desired, name };
  };
  const rebuild = () => {
    const map = new Map<string, string>();
    const seen = new Set<string>();
    for (const agent of directory.getSnapshot().agents) {
      const name = agent.title.trim();
      if (!name) continue;
      if (seen.has(name)) map.delete(name);
      else {
        seen.add(name);
        const lane = workflowLane({ ...agent, workflow: workflow.get(agent.id) });
        const marker = lane === "needsMe" ? "❗ " : lane === "running" ? "▶ " : "";
        map.set(name, `${marker}${agent.projectName} | ${name}`);
      }
    }
    decorated.clear();
    for (const [name, full] of map) decorated.set(name, full);
    apply();
  };
  const unsubscribe = directory.subscribe(rebuild);
  rebuild();
  registerTabTitleReapply(apply);
  const head = document.head;
  let el = head?.querySelector("title") ?? null;
  if (!el && head) { el = document.createElement("title"); head.appendChild(el); }
  const observer = new MutationObserver(apply);
  if (el) observer.observe(el, { childList: true, characterData: true, subtree: true });
  return () => { registerTabTitleReapply(null); observer.disconnect(); unsubscribe(); clearInterval(timer); directory.stop(); };
}

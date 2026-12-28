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

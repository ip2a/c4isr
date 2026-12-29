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
 * 插件 screen 正在写 tab 标题时置真: 宿主标题观察者（index.client 的 TitleKeeper）此时让路，
 * 不给插件 screen 的标题再套「项目名 |」前缀。screen 卸载还原宿主标题后调 reapplyTabTitle() 补一次前缀。
 */
let screenActive = false;
let reapply: (() => void) | null = null;
export function setScreenTitleActive(active: boolean): void { screenActive = active; }
export function screenTitleActive(): boolean { return screenActive; }
export function registerTabTitleReapply(fn: (() => void) | null): void { reapply = fn; }
export function reapplyTabTitle(): void { reapply?.(); }

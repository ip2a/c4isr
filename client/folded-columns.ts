/**
 * 泳道折叠（看板列收成竖条）：这台设备自己的选择，不是 host 设置。
 * Web / desktop 走 localStorage；手机插件无可用存储时只活到本次会话。
 */
export type FoldedColumn = "running" | "attention" | "recent" | "backlog";
export const FOLDED_COLUMNS_STORAGE = "c4isr.folded-columns";
const KNOWN = new Set<FoldedColumn>(["running", "attention", "recent", "backlog"]);
type Holder = { localStorage?: { getItem(name: string): string | null; setItem(name: string, value: string): void; removeItem(name: string): void } };
const holder = globalThis as Holder;

/** 当前折叠列；坏值 / 拒存 → 空集（全展开）。 */
export function readFoldedColumns(): ReadonlySet<FoldedColumn> {
  try {
    const raw = holder.localStorage?.getItem(FOLDED_COLUMNS_STORAGE);
    if (!raw) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((item): item is FoldedColumn => typeof item === "string" && KNOWN.has(item as FoldedColumn)));
  } catch { return new Set(); }
}

/** 写入折叠列；空集清掉 key。 */
export function writeFoldedColumns(folded: ReadonlySet<FoldedColumn>): void {
  try {
    if (!holder.localStorage) return;
    if (folded.size === 0) holder.localStorage.removeItem(FOLDED_COLUMNS_STORAGE);
    else holder.localStorage.setItem(FOLDED_COLUMNS_STORAGE, JSON.stringify([...folded]));
  } catch { /* storage refused */ }
}

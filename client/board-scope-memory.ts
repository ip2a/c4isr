/**
 * 看板全局两维（项目+时间）的本标签页记忆：sessionStorage 每个浏览器标签页独立，进会话再回看板，
 * 回到的仍是我留在这里的两维——别的标签页改的是共享 scope（服务端设置），只影响没记忆的标签页。
 * Web/desktop 有效；手机/native 无 sessionStorage → 不记，回看板跟随共享 scope（现状行为）。
 */
import type { TimeRange } from "../shared/time-range";

export type BoardScopeMemory = { project: string; range: TimeRange };
const PREFIX = "c4isr.board-scope:";
const RANGES = new Set<string>(["24h", "7d", "30d", "90d", "all"]);
type Holder = { sessionStorage?: { getItem(name: string): string | null; setItem(name: string, value: string): void; removeItem(name: string): void } };
const holder = globalThis as Holder;

/** 这个标签页上次留下的两维；坏值 / 拒存 / 没存过 → null（跟随共享 scope）。 */
export function readBoardScopeMemory(key: string): BoardScopeMemory | null {
  try {
    const raw = holder.sessionStorage?.getItem(PREFIX + key);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    const { project, range } = parsed as { project?: unknown; range?: unknown };
    if (typeof project !== "string" || typeof range !== "string" || !RANGES.has(range)) return null;
    return { project, range: range as TimeRange };
  } catch { return null; }
}

/** 记下这个标签页的两维；value 为 null 清掉。 */
export function writeBoardScopeMemory(key: string, value: BoardScopeMemory | null): void {
  try {
    if (!holder.sessionStorage) return;
    if (!value) holder.sessionStorage.removeItem(PREFIX + key);
    else holder.sessionStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch { /* storage refused */ }
}

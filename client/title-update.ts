import { useCallback, useEffect, useSyncExternalStore } from "react";
import { useRpc } from "@getpaseo/plugin/client";
import { titleUpdateRpc, type TitleJobsState, type TitleUpdateState } from "../shared/title-generation";
import { t } from "../shared/text";

/**
 * AI 生成标题 client control (better-paseo 移植). Jobs live server-side and outlive menus, so the
 * client keeps the last state per `mode:agentId` at module level; `start` fires the job and a shared
 * one-second ticker polls `status` while anything runs. Apply-mode outcomes reach the board twice:
 * the rename itself lands via the daemon's push, and a registered event handler toasts the result.
 */

const POLL_MS = 1000;

const cache = new Map<string, TitleUpdateState>();
const running = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;
let timer: ReturnType<typeof setInterval> | null = null;
let read: ((input: { agentId?: string; action: "start" | "status" | "list"; mode?: "apply" | "preview"; manual?: boolean }) => Promise<TitleUpdateState | TitleJobsState>) | null = null;
let notifier: ((event: { agentId: string; state: TitleUpdateState }) => void) | null = null;

const emit = () => { version++; for (const listener of listeners) listener(); };
const keyOf = (mode: string, agentId: string) => `${mode}:${agentId}`;

const IDLE: TitleUpdateState = { state: "idle" };

export function titleStateOf(mode: "apply" | "preview", agentId: string): TitleUpdateState {
  return cache.get(keyOf(mode, agentId)) ?? IDLE;
}

/** One toast bridge for apply-mode results (done + error); preview results stay inside the dialog. */
export function onTitleEvent(handler: (event: { agentId: string; state: TitleUpdateState }) => void): () => void {
  notifier = handler;
  return () => { if (notifier === handler) notifier = null; };
}

function tick(): void {
  for (const key of [...running]) {
    const [mode, agentId] = [key.slice(0, key.indexOf(":")), key.slice(key.indexOf(":") + 1)] as const;
    void read?.({ agentId, action: "status", mode: mode as "apply" | "preview" }).then(state => {
      if (state.state === "jobs") return;
      if (state.state !== "running") { running.delete(key); syncGenerating(); }
      if (JSON.stringify(cache.get(key)) !== JSON.stringify(state)) {
        cache.set(key, state); emit();
        if (mode === "apply" && (state.state === "done" || state.state === "error")) notifier?.({ agentId, state });
      }
    }).catch(() => { /* transient: keep the last state, the next tick retries */ });
  }
  if (!running.size && timer) { clearInterval(timer); timer = null; }
}

/** `start` begins (or joins) the server job and subscribes this component to its state. */
export function useTitleUpdate(mode: "apply" | "preview", agentId: string | null): { state: TitleUpdateState; start: () => void } {
  const call = useRpc(titleUpdateRpc);
  useEffect(() => { read = call as typeof read; }, [call]);
  const subscribe = useCallback((listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, []);
  const state = useSyncExternalStore(subscribe, () => (agentId ? titleStateOf(mode, agentId) : IDLE));
  const start = useCallback(() => {
    if (!agentId) return;
    const key = keyOf(mode, agentId);
    if (running.has(key)) return;
    cache.set(key, { state: "running" }); emit();
    running.add(key); syncGenerating();
    if (!timer) timer = setInterval(tick, POLL_MS);
    // 手动启动必须真正发出 start RPC（任务在 server 侧，轮询只读状态）；失败落 error 态让桥接 toast 报错，
    // 不再悄无声息地回到 idle。
    void call({ agentId, action: "start", mode, manual: true }).then(started => {
      if (started.state === "jobs") return;
      if (JSON.stringify(cache.get(key)) !== JSON.stringify(started)) { cache.set(key, started); emit(); }
      if (started.state !== "running") { running.delete(key); syncGenerating(); }
    }).catch(() => {
      running.delete(key);
      cache.set(key, { state: "error", error: t("coreAgentDetail.aiTitleStartFailed") }); emit();
    });
    tick();
  }, [call, mode, agentId]);
  return { state, start };
}

// ---- 「AI 起名中」总表：卡片标题旁的转圈。有人看板才轮询（2s），server 侧自动任务（afterTurnStart）也在表里；
// 手动 start 立即并入本地 running，不等下一次轮询。preview 模式不进表（那是对话框私事）。
const LIST_POLL_MS = 2000;
let serverGenerating: string[] = [];
let listTimer: ReturnType<typeof setInterval> | null = null;
let generating = new Set<string>();

function syncGenerating(): void {
  const local = [...running].filter(key => key.startsWith("apply:")).map(key => key.slice(6));
  const next = new Set([...serverGenerating, ...local]);
  if (next.size === generating.size && [...next].every(id => generating.has(id))) return;
  generating = next; emit();
}

function pollList(): void {
  void read?.({ action: "list" }).then(reply => {
    if (reply.state !== "jobs") return;
    serverGenerating = reply.ids; syncGenerating();
  }).catch(() => { /* transient: keep the last set, the next tick retries */ });
}

export function useTitleGenerating(agentId: string | null): boolean {
  const call = useRpc(titleUpdateRpc);
  useEffect(() => { read = call as typeof read; if (listTimer) pollList(); }, [call]);
  const subscribe = useCallback((listener: () => void) => {
    listeners.add(listener);
    if (!listTimer) { pollList(); listTimer = setInterval(pollList, LIST_POLL_MS); }
    return () => { listeners.delete(listener); if (!listeners.size && listTimer) { clearInterval(listTimer); listTimer = null; } };
  }, []);
  return useSyncExternalStore(subscribe, () => (agentId ? generating.has(agentId) : false));
}

import { t } from "../shared/text";
import { randomUUID } from "node:crypto";
import { readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { PaseoApi } from "./paseo-types";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { z } from "zod";
import { archiveReadOriginSchema, getReadReceipts, markCompletionRead, markCompletionUnread, readReceiptSchema, setWorkflowDecision, renameWorkflowTag, unreadMarkSchema, workflowEntrySchema, type ArchiveReadOrigin, type MarkCompletionReadInput, type MarkCompletionReadResult, type MarkCompletionUnreadResult, type ReadReceipt, type ReadReceiptsResponse, type RenameWorkflowTagInput, type SetWorkflowDecisionInput, type SetWorkflowDecisionResult, type UnreadMark, type WorkflowEntry } from "../shared/read-state";
import { canFileWorkflow, workflowToken } from "../shared/workflow";
import { workflowTagLabel } from "../shared/workflow-tags";
import { applyTelemetry, normalizeAgent, type AgentSource } from "../shared/model";
import type { AgentTelemetry } from "../shared/telemetry";
import { object } from "../shared/timeline";
import type { ProviderBridge } from "./provider-subagents";
import { telemetryDirectory } from "./telemetry";
import { ensurePrivateDirectory } from "./paseo-home";
import { contentRevision } from "./revision";

// version 2 保持不变（tests/read-state.test.ts 断言 2，且 zod default 让新旧文件双向兼容）；workflows 是后加的可选字段。
const fileSchema = z.object({ version: z.union([z.literal(1), z.literal(2)]), receipts: z.array(readReceiptSchema).max(2000), archiveOrigins: z.array(archiveReadOriginSchema).max(2000).default([]), unreads: z.array(unreadMarkSchema).max(2000).default([]), workflows: z.array(workflowEntrySchema).max(2000).default([]) });
export interface ReadReceiptStoreOptions { directory?: string; limit?: number }
/** Host-local completion/read metadata only: no titles, messages or prompts. */
export class ReadReceiptStore {
  private readonly directory: string;
  private readonly file: string;
  private readonly limit: number;
  private receipts = new Map<string, ReadReceipt>();
  private archiveOrigins = new Map<string, ArchiveReadOrigin>();
  private unreads = new Map<string, UnreadMark>();
  private workflows = new Map<string, WorkflowEntry>();
  private error: string | null = null;
  private corrupt = false;
  private ready: Promise<void>;
  private writes: Promise<void> = Promise.resolve();
  constructor(options: ReadReceiptStoreOptions = {}) {
    this.directory = options.directory ?? telemetryDirectory(); this.file = join(this.directory, "read-receipts.json");
    this.limit = Math.max(1, Math.min(2000, options.limit ?? 2000)); this.ready = this.load();
  }
  private async load() {
    try {
      if ((await stat(this.file)).size > 4_000_000) throw new Error("receipt storage is too large");
      const data = fileSchema.parse(JSON.parse(await readFile(this.file, "utf8")));
      for (const receipt of data.receipts) {
        const previous = this.receipts.get(receipt.agentId);
        if (!previous || Date.parse(receipt.completionAt) > Date.parse(previous.completionAt)
          || receipt.completionAt === previous.completionAt && Date.parse(receipt.readAt) > Date.parse(previous.readAt)) this.receipts.set(receipt.agentId, receipt);
      }
      for (const origin of data.archiveOrigins) {
        const previous = this.archiveOrigins.get(origin.agentId);
        if (!previous || Date.parse(origin.archivedAt) >= Date.parse(previous.archivedAt)) this.archiveOrigins.set(origin.agentId, origin);
      }
      for (const mark of data.unreads) { const previous = this.unreads.get(mark.agentId); if (!previous || Date.parse(mark.markedAt) >= Date.parse(previous.markedAt)) this.unreads.set(mark.agentId, mark); }
      for (const entry of data.workflows) this.workflows.set(entry.agentId, entry);
      this.trim();
    } catch (error) {
      if ((error as { code?: string }).code !== "ENOENT") { this.corrupt = true; this.error = t("serverReadState.m001"); }
    }
  }
  private trim() {
    const newest = [...this.receipts.values()].sort((a, b) => Date.parse(b.readAt) - Date.parse(a.readAt)).slice(0, this.limit);
    this.receipts = new Map(newest.map(receipt => [receipt.agentId, receipt]));
    const origins = [...this.archiveOrigins.values()].sort((a, b) => Date.parse(b.archivedAt) - Date.parse(a.archivedAt)).slice(0, this.limit);
    this.archiveOrigins = new Map(origins.map(origin => [origin.agentId, origin]));
    const marks = [...this.unreads.values()].sort((a, b) => Date.parse(b.markedAt) - Date.parse(a.markedAt)).slice(0, this.limit);
    this.unreads = new Map(marks.map(mark => [mark.agentId, mark]));
  }
  async get(agentId: string): Promise<ReadReceipt | null> { await this.ready; const receipt = this.receipts.get(agentId); return receipt ? { ...receipt } : null; }
  async unreadMark(agentId: string): Promise<UnreadMark | null> { await this.ready; const mark = this.unreads.get(agentId); return mark ? { ...mark } : null; }
  async snapshot() { await this.ready; return { receipts: [...this.receipts.values()].map(receipt => ({ ...receipt })), archiveOrigins: [...this.archiveOrigins.values()].map(origin => ({ ...origin })), unreads: [...this.unreads.values()].map(mark => ({ ...mark })), workflow: [...this.workflows.values()].map(entry => ({ ...entry, tags: [...entry.tags] })), error: this.error }; }
  async read(revision?: string): Promise<ReadReceiptsResponse> {
    const snapshot = await this.snapshot(), current = contentRevision(snapshot);
    return revision === current ? { mode: "unchanged", unchanged: true, revision: current } : { ...snapshot, mode: "full", unchanged: false, revision: current };
  }
  async record(input: ReadReceipt): Promise<ReadReceipt> {
    await this.ready;
    const receipt = readReceiptSchema.parse(input), previous = this.receipts.get(receipt.agentId);
    if (Date.parse(receipt.readAt) < Date.parse(receipt.completionAt)) throw new Error(t("serverReadState.m002"));
    if (previous && (Date.parse(previous.completionAt) > Date.parse(receipt.completionAt)
      || Date.parse(previous.completionAt) === Date.parse(receipt.completionAt) && Date.parse(previous.readAt) >= Date.parse(receipt.readAt))) return { ...previous };
    this.receipts.set(receipt.agentId, receipt); this.unreads.delete(receipt.agentId); this.trim();
    await this.persist(); return { ...receipt };
  }
  /** 标为未读: drops any receipt and records the mark; `perform` removes it again once a read succeeds. */
  async recordUnread(agentId: string, now: () => number = Date.now): Promise<UnreadMark> {
    await this.ready;
    const mark = unreadMarkSchema.parse({ agentId, markedAt: new Date(now()).toISOString() });
    this.receipts.delete(agentId); this.unreads.set(agentId, mark); this.trim();
    await this.persist(); return { ...mark };
  }
  async removeUnread(agentId: string) {
    await this.ready;
    if (!this.unreads.delete(agentId)) return;
    await this.persist();
  }
  async recordArchiveOrigin(input: ArchiveReadOrigin): Promise<ArchiveReadOrigin> {
    await this.ready;
    const origin = archiveReadOriginSchema.parse(input), previous = this.archiveOrigins.get(origin.agentId);
    if (previous && Date.parse(previous.archivedAt) > Date.parse(origin.archivedAt)) return { ...previous };
    if (origin.lastUserMessageAt && Date.parse(origin.lastUserMessageAt) > Date.parse(origin.archivedAt)) origin.lastUserMessageAt = null;
    if (previous?.archivedAt === origin.archivedAt && previous.lastUserMessageAt && !origin.lastUserMessageAt) origin.lastUserMessageAt = previous.lastUserMessageAt;
    this.archiveOrigins.set(origin.agentId, origin); this.trim();
    await this.persist(); return { ...origin };
  }
  /**
   * 一个人工决定（确认过的 readToken + tags）或待处理认领（readToken === null，移回待处理），按 agentId 一条。
   * `readToken` 不在 patch 里就是纯标签编辑，已存的 readToken 原样保留（从未有过决定时记 "" 空串——纯标签，
   * 不是认领，不把会话拉进待处理）；给出时由调用方先对过活 Agent 的指纹（server 侧 handler）。
   * 认领条目（null）必须保留——空条目曾在这里被删，现在 null 本身就是语义。写失败抛错——这里不允许假成功。
   */
  async setWorkflow(agentId: string, patch: { readToken?: string | null; addTag?: string; removeTag?: string }): Promise<WorkflowEntry> {
    await this.ready;
    let entry!: WorkflowEntry;
    const ok = await this.persist(() => {
      const previous = this.workflows.get(agentId);
      entry = { agentId, readToken: patch.readToken === undefined ? previous?.readToken ?? "" : patch.readToken, tags: [...previous?.tags ?? []] };
      if (patch.addTag !== undefined && !entry.tags.includes(patch.addTag)) entry.tags.push(patch.addTag);
      if (patch.removeTag !== undefined) entry.tags = entry.tags.filter(tag => tag !== patch.removeTag);
      workflowEntrySchema.parse(entry);
      const updated = new Map(this.workflows);
      // null = 待处理认领，保留；字符串（含 "" 空串标记）按旧规则：有内容才留。
      if (entry.readToken === null || entry.readToken || entry.tags.length) updated.set(agentId, entry); else updated.delete(agentId);
      // Never silently evict another session's tags or its human decision.
      if (updated.size > this.limit && updated.size > this.workflows.size) throw new Error(t("serverReadState.m003"));
      return updated;
    });
    if (!ok) throw new Error(t("serverReadState.m003"));
    return { ...entry, tags: [...entry.tags] };
  }
  /** 标签改名：按显示名匹配（legacy shelved 与 搁置 同显），重写已存条目；不创建条目。revision 随内容重算，轮询端自动拿到。 */
  async renameTag(from: string, to: string): Promise<number> {
    await this.ready;
    let renamed = 0;
    const ok = await this.persist(() => {
      const updated = new Map(this.workflows);
      for (const [agentId, entry] of this.workflows) {
        if (!entry.tags.some(tag => workflowTagLabel(tag) === from)) continue;
        updated.set(agentId, { ...entry, tags: [...new Set(entry.tags.map(tag => workflowTagLabel(tag) === from ? to : tag))] });
        renamed++;
      }
      return updated;
    });
    if (!ok) throw new Error(t("serverReadState.m003"));
    return renamed;
  }
  /**
   * 轮次结束的待处理认领（turn-end 钩子）：插件亲眼看到一轮结束、还没有人工决定 → 记 null 认领，新一轮由此把
   * 已读会话拉回待处理。标签原样保留（标签属于会话，不属于轮次）。已有认领就不重复落盘；存储满时静默跳过
   * （认领下一轮还会再写，人工决定的溢出仍大声报错）。会话级隔离：子 agent 的轮次不计（看板只列顶层线程）。
   */
  async recordPendingRound(agentId: string): Promise<void> {
    await this.ready;
    const previous = this.workflows.get(agentId);
    if (previous?.readToken === null) return;
    if (!previous && this.workflows.size >= this.limit) return;
    const ok = await this.persist(() => {
      const updated = new Map(this.workflows);
      updated.set(agentId, { agentId, readToken: null, tags: [...previous?.tags ?? []] });
      return updated;
    });
    if (!ok) this.error = t("serverReadState.m003");
  }
  private persist(update?: () => Map<string, WorkflowEntry>): Promise<boolean> {
    const write = this.writes.then(async (): Promise<boolean> => {
      const workflows = update?.() ?? this.workflows;
      const serialized = JSON.stringify({ version: 2, receipts: [...this.receipts.values()], archiveOrigins: [...this.archiveOrigins.values()], unreads: [...this.unreads.values()], workflows: [...workflows.values()] });
      const temporary = `${this.file}.${randomUUID()}.tmp`;
      try {
        if (Buffer.byteLength(serialized) > 4_000_000) throw new Error("receipt storage is too large");
        await ensurePrivateDirectory(this.directory);
        if (this.corrupt) { try { await rename(this.file, `${this.file}.backup`); } catch { /* missing previous file */ } this.corrupt = false; }
        await writeFile(temporary, serialized, { mode: 0o600 }); await rename(temporary, this.file); this.workflows = workflows; this.error = null;
        return true;
      } catch { this.error = t("serverReadState.m003"); return false; }
      finally { await rm(temporary, { force: true }).catch(() => {}); }
    });
    this.writes = write.then(() => {}, () => {});
    return write;
  }
  async close() { await this.ready; await this.writes; }
}

let activeReadReceiptStore: ReadReceiptStore | null = null;
/** Call before a plugin-driven restore, including archives predating installation. */
export async function rememberArchiveReadOrigin(origin: ArchiveReadOrigin): Promise<ArchiveReadOrigin> {
  if (!activeReadReceiptStore) throw new Error(t("serverReadState.m004"));
  return activeReadReceiptStore.recordArchiveOrigin(origin);
}

export interface CompletionReadTransport { request(message: Record<string, unknown>, responseType: string): Promise<Record<string, unknown>> }
/**
 * What the plugin itself observed (server/telemetry.ts `TelemetryStore` is one): each Agent's latest turn, to verify the
 * completion a receipt names and the stop 知道了 is about, and the record of 知道了 on a stop. `turnStartedAt`: when that turn
 * began, which tells a heartbeat's turn from the one the host's attention stamp names (codex-obs-attn-F1); without it only a
 * newer prompt does.
 */
export interface ReadStateTelemetry {
  /** `persistenceError`: the store's own, set while its record may be incomplete (as the send's check reads it, server/send-ledger.ts). */
  snapshot(agentId: string): Promise<{ persistenceError?: string | null; agents: ReadonlyArray<Pick<AgentTelemetry, "agentId" | "outcome" | "turnEndedAt" | "stop"> & Partial<Pick<AgentTelemetry, "turnStartedAt">>> }>;
  ackStop(agentId: string, stopAt: string): Promise<boolean>;
}
/**
 * Whether the round a page names (待回复: the turn it saw start and end) is still the latest one the plugin observed: the same
 * instants, nothing observed matching nothing (codex-obs-attn-R2). A turn begun since, ended or not, is another round. A
 * round named by its start alone (a quick reply's rearm, codex-obs-attn-R4) is compared by its start.
 */
function sameRound(round: { startedAt: string | null; endedAt?: string | null }, observed: { turnStartedAt?: string | null; turnEndedAt: string | null } | null): boolean {
  const at = (value: string | null | undefined) => { const parsed = Date.parse(value ?? ""); return Number.isFinite(parsed) ? parsed : null; };
  return at(round.startedAt) === at(observed?.turnStartedAt) && (round.endedAt === undefined || at(round.endedAt) === at(observed?.turnEndedAt));
}
type ObservedTurn = Awaited<ReturnType<ReadStateTelemetry["snapshot"]>>["agents"][number];
export class CompletionReadController {
  private readonly generations = new Map<string, number>();
  private readonly pending = new Map<string, { token: string; promise: Promise<MarkCompletionReadResult> }>();
  private closed = false;
  constructor(private readonly store: ReadReceiptStore, private readonly transport: CompletionReadTransport, private readonly now: () => number = Date.now,
    private readonly telemetry?: ReadStateTelemetry) {}
  bump(agentId: string) {
    this.generations.set(agentId, (this.generations.get(agentId) ?? 0) + 1);
    if (this.generations.size > 4000) for (const id of this.generations.keys()) {
      if (!this.pending.has(id) && id !== agentId) { this.generations.delete(id); break; }
    }
  }
  async mark(paseo: PaseoApi, input: MarkCompletionReadInput): Promise<MarkCompletionReadResult> {
    const token = JSON.stringify([input.attentionTimestamp, input.lastUserMessageAt, input.kind ?? null, input.completionAt ?? null, input.stopAt ?? null, input.rearm === true, input.round ?? null]);
    const existing = this.pending.get(input.agentId);
    if (existing?.token === token) return existing.promise;
    if (existing) return { agentId: input.agentId, status: "stale", receipt: await this.store.get(input.agentId), message: t("serverReadState.m005") };
    const promise = this.perform(paseo, input).finally(() => this.pending.delete(input.agentId));
    this.pending.set(input.agentId, { token, promise }); return promise;
  }
  /**
   * The plugin's own record of this Agent's latest turn (`record`, null when it has none: never observed, or no telemetry here),
   * and the error its store reports, while that record may be incomplete.
   */
  private async observed(agentId: string): Promise<{ record: ObservedTurn | null; error: string | null }> {
    if (!this.telemetry) return { record: null, error: null };
    const snapshot = await this.telemetry.snapshot(agentId);
    return { record: snapshot.agents.find(item => item.agentId === agentId) ?? null, error: snapshot.persistenceError ?? null };
  }

  /**
   * The completion a receipt names. The host's attention is edge-triggered: a turn that ends while an older result is still
   * unread leaves that older stamp, so the page shows the newer, observed end as unread and sends it as `completionAt`
   * (codex-F5). The stamp names an earlier turn once the latest one began after it: a newer prompt, or a turn the plugin saw
   * start, as a heartbeat or another system notification starts one without a prompt (codex-obs-attn-F1). The receipt then
   * names exactly the end the plugin observed of that latest, completed turn (not in the future); a claim of anything else,
   * the older stamp included, is stale. While the stamp names the latest turn it is the token, as before. Older clients send
   * no claim; without telemetry nothing is verified.
   */
  private completionToken(input: MarkCompletionReadInput, native: string, observed: ObservedTurn | null): string | null {
    const claimed = input.completionAt;
    if (!claimed || !this.telemetry) return native;
    const prompt = Date.parse(input.lastUserMessageAt ?? ""), started = Date.parse(observed?.turnStartedAt ?? "");
    const since = Math.max(Number.isFinite(prompt) ? prompt : -Infinity, Number.isFinite(started) ? started : -Infinity);
    if (!(Date.parse(native) < since)) return native;
    const at = Date.parse(claimed);
    return at >= since && at <= this.now() && observed?.outcome === "completed" && observed.turnEndedAt !== null && Date.parse(observed.turnEndedAt) === at ? claimed : null;
  }

  private async perform(paseo: PaseoApi, input: MarkCompletionReadInput): Promise<MarkCompletionReadResult> {
    const { agentId } = input;
    const previous = await this.store.get(agentId);
    const result = (status: MarkCompletionReadResult["status"], message: string, receipt = previous): MarkCompletionReadResult => {
      // A settled read answer (read, or nothing left unread natively) also lifts a manual 标为未读.
      if (status === "read" || status === "not_unread") void this.store.removeUnread(agentId);
      return { agentId, status, receipt, message };
    };
    if (this.closed) return result("failed", t("serverReadState.m006"));
    const generation = this.generations.get(agentId) ?? 0;
    const changed = () => this.closed || generation !== (this.generations.get(agentId) ?? 0);
    const error = input.kind === "error";
    // 知道了 on a stop names it; only the stop the plugin observed for this prompt can be acknowledged (opus-F34). Without
    // telemetry it is an ordinary 知道了 that clears native attention.
    const stopAt = error && this.telemetry ? input.stopAt ?? null : null;
    const quiet = (agent: Record<string, unknown>) => !agent.archivedAt && (error ? ["idle", "closed", "error"] : ["idle", "closed"]).includes(String(agent.status))
      && !agent.activeTurn && Array.isArray(agent.pendingPermissions) && agent.pendingPermissions.length === 0
      && agent.attentionReason !== "permission";
    const samePrompt = (agent: Record<string, unknown>) => (agent.lastUserMessageAt ?? null) === input.lastUserMessageAt;
    try {
      const handle = paseo.agents.ref(agentId), before = await handle.refresh();
      if (!before?.agent) return result("failed", t("serverReadState.m007"));
      const agent = object(before.agent);
      if (changed()) return result("stale", t("serverReadState.m008"));
      if (!quiet(agent) || !samePrompt(agent)) return result("stale", t("serverReadState.m009"));
      // A claim of the host's own stamp is checked too: a heartbeat may have run another turn since (codex-obs-attn-F1).
      const seen = stopAt !== null || input.completionAt || input.round ? await this.observed(agentId) : null, observed = seen?.record ?? null;
      if (stopAt !== null && observed?.stop?.at !== stopAt) return result("stale", t("serverReadState.m010"));
      // 待回复 names its round: a heartbeat's next round asks again under the same host tokens, and a page still on the earlier
      // question must not mark the new one read, here or in the receipt of a session the host has not loaded (codex-obs-attn-R2).
      // So does a quick reply's rearm, the round it answers (codex-obs-attn-R4). A round that cannot be checked here clears nothing:
      // no telemetry, or a store that reports an error, whose record may be behind (as the reply's own check, codex-obs-attn-R3-remaining).
      if (input.round && seen?.error) return result("failed", t("serverReadState.m011"));
      if (input.round && (!this.telemetry || !sameRound(input.round, observed))) return result("stale", t("serverReadState.m012"));
      if (agent.requiresAttention !== true || (error ? !["finished", "error"].includes(String(agent.attentionReason)) : agent.attentionReason !== "finished")) {
        // No native attention to clear: a turn the host closed mid-way raised none (and one opened in Paseo has none left).
        // 知道了 is then the plugin's own record on the stop, the only way such a stop is seen.
        if (stopAt === null) return result("not_unread", error ? t("serverReadState.m013") : t("serverReadState.m014"));
        if (changed()) return result("stale", t("serverReadState.m015"));
        return await this.telemetry!.ackStop(agentId, stopAt) ? result("read", t("serverReadState.m016"), previous) : result("stale", t("serverReadState.m017"));
      }
      if (agent.attentionTimestamp !== input.attentionTimestamp) return result("stale", t("serverReadState.m018"));
      // An Agent the host has not loaded: clearing its attention loads it (a provider process that then stays), and an ACP
      // Agent cannot be loaded again at all, so the request fails (P2-3, P2-4). Its token was checked above; the receipt here,
      // for that token or the newer completion it stands for, is what the page counts as read, and the host's flag goes when
      // the session is next loaded. A quick reply (`rearm`) loads the Agent to send anyway and clears it as before.
      const unloaded = agent.status === "closed" && input.rearm !== true;
      const receiptFor = (completionAt: string) => this.store.record({ agentId, completionAt, lastUserMessageAt: input.lastUserMessageAt, readAt: new Date(this.now()).toISOString() });
      if (unloaded && error) {
        if (changed()) return result("stale", t("serverReadState.m019"));
        if (stopAt !== null && !await this.telemetry!.ackStop(agentId, stopAt)) return result("stale", t("serverReadState.m020"));
        // 知道了 as clearing would have made it: a failure's token says it was seen; a finished turn's result is seen with its
        // stop (that token, or the newer completion it stands for when the server can verify it).
        const token = agent.attentionReason === "finished" ? this.completionToken(input, input.attentionTimestamp!, observed) : input.attentionTimestamp!;
        const receipt = token ? await receiptFor(token).catch(() => previous) : previous;
        return result("read", t("serverReadState.m021"), receipt);
      }
      const completionAt = error ? null : this.completionToken(input, input.attentionTimestamp!, observed);
      if (!error && completionAt === null) return result("stale", t("serverReadState.m022"));
      if (unloaded) {
        if (changed()) return result("stale", t("serverReadState.m023"));
        return result("read", t("serverReadState.m024"), await receiptFor(completionAt!));
      }
      // The native RPC (still in 0.9) has no compare-and-swap token. Exact preconditions,
      // lifecycle generations and postchecks detect races; never claim atomicity.
      const response = await this.transport.request({ type: "clear_agent_attention", agentId }, "clear_agent_attention_response");
      if (response.agentId !== agentId || !Array.isArray(response.agents)) return result("failed", t("serverReadState.m025"));
      const acknowledged = response.agents.map(object).find(agent => agent.id === agentId);
      if (!acknowledged || changed() || !quiet(acknowledged) || !samePrompt(acknowledged) || acknowledged.requiresAttention !== false)
        return result("stale", t("serverReadState.m026"));
      const after = await handle.refresh();
      const confirmed = object(after?.agent);
      if (!after?.agent || changed() || !quiet(confirmed) || !samePrompt(confirmed) || confirmed.requiresAttention !== false)
        return result("stale", t("serverReadState.m027"));
      if (error) {
        // The same record as without native attention, so a stop seen here stays seen whichever way it was seen.
        if (stopAt !== null) await this.telemetry?.ackStop(agentId, stopAt).catch(() => false);
        return result("read", t("serverReadState.m028"), previous);
      }
      return result("read", t("serverReadState.m029"), await receiptFor(completionAt!));
    } catch (error) {
      return result("failed", t("serverReadState.m030", { value1: error instanceof Error ? error.message.replaceAll(t("serverReadState.m031"), t("serverReadState.m032")) : t("serverReadState.m033") }));
    }
  }
  async close() { this.closed = true; await Promise.allSettled([...this.pending.values()].map(entry => entry.promise)); await this.store.close(); }
}

/**
 * `telemetry`: the plugin's own observations (pass the `TelemetryStore`). Without it a stop the host raised no attention for
 * cannot be acknowledged, and a receipt always names the host's attention stamp.
 */
export function registerReadState(server: PluginServerContext, bridge: Pick<ProviderBridge, "request">, telemetry?: ReadStateTelemetry, options: ReadReceiptStoreOptions = {}) {
  const store = new ReadReceiptStore(options);
  activeReadReceiptStore = store;
  const controller = new CompletionReadController(store, bridge, Date.now, telemetry);
  server.handle(getReadReceipts, ({ revision }) => store.read(revision));
  server.handle(markCompletionRead, (input, { paseo }) => controller.mark(paseo, input));
  // 搁置/标签/认领。`readToken` 是页面做决定时显示的事件指纹：按页面同一条 规范化+观察 路径（normalizeAgent→applyTelemetry）
  // 重算当前指纹——回放旧指纹确认不了新事件——核对过才和标签一次落盘。null 是待处理认领（人工移回待处理；新一轮的认领由
  // turn-end 钩子写）；undefined 才是纯标签编辑，已存的 readToken 原样保留（从未有过决定时记 "" 空串，不是认领）。
  // 写失败（或指纹过期、宿主找不到会话）抛错，绝不返回假成功。
  server.handle(setWorkflowDecision, async (input: SetWorkflowDecisionInput, { paseo }): Promise<SetWorkflowDecisionResult> => {
    const tags = { addTag: input.addTag, removeTag: input.removeTag };
    if (input.readToken === null) return { entry: await store.setWorkflow(input.agentId, { ...tags, readToken: null }) };
    if (input.readToken === undefined) return { entry: await store.setWorkflow(input.agentId, tags) };
    const refreshed = (await paseo.agents.ref(input.agentId).refresh())?.agent;
    if (!refreshed) throw new Error(t("serverReadState.m007"));
    const lifecycle = (await telemetry?.snapshot(input.agentId))?.agents.find(item => item.agentId === input.agentId) ?? null;
    const record = applyTelemetry(normalizeAgent(object(refreshed) as unknown as AgentSource), lifecycle);
    if (!canFileWorkflow(record) || input.readToken !== workflowToken(record)) throw new Error(t("serverReadState.m015"));
    return { entry: await store.setWorkflow(input.agentId, { ...tags, readToken: input.readToken }) };
  });
  server.handle(renameWorkflowTag, async (input: RenameWorkflowTagInput): Promise<{ renamed: number }> => ({ renamed: await store.renameTag(input.from, input.to) }));
  // 标为未读 is plugin-local: no host round-trip, no attention to raise back — the mark alone is the unread state.
  server.handle(markCompletionUnread, async (input): Promise<MarkCompletionUnreadResult> => {
    try {
      const mark = await store.recordUnread(input.agentId);
      return { agentId: input.agentId, status: "unread", markedAt: mark.markedAt, message: t("serverReadState.m034") };
    } catch (error) {
      return { agentId: input.agentId, status: "failed", markedAt: null, message: t("serverReadState.m035", { value1: error instanceof Error ? error.message : t("serverReadState.m033") }) };
    }
  });
  const removers = [
    server.on("agent.turn_started", ({ agent }) => controller.bump(agent.id)),
    // 轮次结束 → 待处理认领：插件看到一轮结束、还没有人工决定，新一轮由此把会话拉回待处理（v2 方案的新事件换栏）。
    // 只记顶层会话；子 agent 的轮次由父会话自己的轮次结束覆盖。失败只记存储错误，不打断生命周期。
    server.on("agent.turn_ended", ({ agent }) => { controller.bump(agent.id); if (!agent.parentAgentId) void store.recordPendingRound(agent.id).catch(() => {}); }),
    server.on("agent.permission_requested", ({ agent }) => controller.bump(agent.id)),
    server.on("agent.permission_resolved", ({ agent }) => controller.bump(agent.id)),
    server.on("agent.archived", async ({ agent, archivedAt }) => { controller.bump(agent.id); await store.recordArchiveOrigin({ agentId: agent.id, archivedAt, lastUserMessageAt: null }); }),
  ];
  return { store, async close() { removers.forEach(remove => remove()); await controller.close(); if (activeReadReceiptStore === store) activeReadReceiptStore = null; } };
}

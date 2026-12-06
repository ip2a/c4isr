import { constants, existsSync, openSync, closeSync, readFileSync, renameSync, unlinkSync, writeSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { contentRevision } from "./revision";
import { ensurePrivateDirectory } from "./paseo-home";
import { telemetryDirectory } from "./telemetry";
import type { PaseoApi } from "./paseo-types";
import type { StatsDirectory } from "./stats-directory";
import { FORK_SOURCE_LABEL } from "../shared/lineage";
import { lineageBackfill, type ForkEdge } from "../shared/lineage-rpc";
import type { TokenModule } from "./tokens";

/**
 * 血脉回溯 (fork-scan): the host UI's 分叉 records no pointer between a fork and its source — the only durable traces
 * are the fork transcript's curated chat-history header (`Source agent: …`, written by the host's activity curator
 * into the fork's first prompt) and the `↗ <source title>` title convention. A background scan walks the agent
 * directory (StatsDirectory already resolves every agent's provider sessionId), reads each session's provider log
 * head, parses the header, matches it back to an agent and persists the recovered edges. Per-session verdicts are
 * cached: a log head never changes once written, so later scans only probe new sessions.
 */
export const FORK_TITLE_PREFIX = "↗ ";
const SENTINEL = "Chat history from a previous Paseo agent.";
/** How much of a log head the header can hide in (it sits in the first user message, near byte 0). */
const HEAD_BYTES = 256 * 1024;
/** LESSONS 14: the daemon is single-threaded — yield between probe batches. */
const PROBE_BATCH = 8, PROBE_YIELD_MS = 2;
/** Debounced automatic scans (agent.created/archived, RPC reads) wait at least this long after the previous one. */
const AUTO_SCAN_MS = 60_000;
const MAX_EDGES = 4_000, MAX_UNMATCHED = 500;

/** A fork's provenance as parsed from its log head. `sourceTitle` is "" when the header named nothing. */
export interface ForkHeader { sourceTitle: string; sourceDirectory: string | null }
/** One session's probe verdict, cached forever: the head never changes. Absent = not probed yet (or log not found yet). */
export interface ForkProbe extends ForkHeader { fork: true }
export type ProbeVerdict = ForkProbe | { fork: false };

/** The fields the scan needs from an agent row — plain data, so node:test covers it without the daemon. */
export interface ForkScanAgent {
  id: string; title: string | null; cwd: string | null; createdAt: string | null;
  sessionId: string | null; /** `c4isr.fork-source` label, when the fork was made through the plugin. */
  forkLabel: string | null; /** `observatory.role` label: insight agents are analysis runs, never forks. */
  role: string | null;
}

/** A header value runs to the next escape, quote or line — the log stores it JSON-escaped (`\n` as two bytes). */
const capture = (text: string, label: string): string | null => {
  const at = text.indexOf(label);
  if (at === -1) return null;
  const rest = text.slice(at + label.length), end = rest.search(/\\|"|\n/);
  return (end === -1 ? rest : rest.slice(0, end)).trim().slice(0, 240) || null;
};

/** The fork provenance in a provider log's head bytes (JSON-escaped or plain); null when this log is not a fork's. */
export function parseForkHeader(head: string): ForkHeader | null {
  if (!head.includes(SENTINEL)) return null;
  return { sourceTitle: capture(head, "Source agent: ") ?? "", sourceDirectory: capture(head, "Source directory: ") };
}

/**
 * Which agent a fork came from: exact source title (the title as it was at fork time), then — when several agents
 * shared it — one in the header's directory, one born before the fork, the latest of those (deterministic id
 * tiebreak). Never null-checked against renames: an unmatched fork is reported, not guessed.
 */
export function matchForkSource(sourceTitle: string, sourceDirectory: string | null, candidates: readonly ForkScanAgent[], childCreatedAt: string | null): string | null {
  const title = sourceTitle.trim();
  if (!title) return null;
  let pool = candidates.filter(candidate => candidate.title?.trim() === title);
  if (!pool.length) return null;
  const born = childCreatedAt ? pool.filter(candidate => !!candidate.createdAt && candidate.createdAt <= childCreatedAt) : pool;
  if (born.length) pool = born; // every match newer than the fork (clock skew): still better than nothing
  const rooted = sourceDirectory ? pool.filter(candidate => !!candidate.cwd && candidate.cwd === sourceDirectory) : [];
  if (rooted.length) pool = rooted;
  return [...pool].sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? "") || a.id.localeCompare(b.id))[0]!.id;
}

/**
 * The edges the agent rows and probe verdicts imply. A session with a `c4isr.fork-source` label already carries its
 * own pointer (the plugin's fork path) — skipped; a transcript verdict wins over the `↗ ` title convention, which
 * still applies when the log said nothing or is gone. Insight agents are analysis runs, never forks.
 */
export function collectForkEdges(agents: readonly ForkScanAgent[], probed: Readonly<Record<string, ProbeVerdict>>): {
  edges: ForkEdge[]; unmatched: Array<{ childId: string; sourceTitle: string }>;
} {
  const edges: ForkEdge[] = [], unmatched: Array<{ childId: string; sourceTitle: string }> = [];
  for (const agent of agents) {
    if (agent.forkLabel?.trim() || agent.role === "insight") continue;
    const probe = agent.sessionId ? probed[agent.sessionId] : undefined;
    const guessed = agent.title?.trim().startsWith(FORK_TITLE_PREFIX) ? agent.title.trim().slice(FORK_TITLE_PREFIX.length).trim() : null;
    let title: string, directory: string | null, how: ForkEdge["how"];
    if (probe && probe.fork) { title = probe.sourceTitle; directory = probe.sourceDirectory ?? null; how = "transcript"; }
    else if (guessed) { title = guessed; directory = null; how = "title"; }
    else continue;
    if (!title) continue; // a fork whose header named nothing and whose title gives nothing
    const parentId = matchForkSource(title, directory, agents.filter(other => other.id !== agent.id), agent.createdAt);
    if (parentId) { if (edges.length < MAX_EDGES) edges.push({ childId: agent.id, parentId, how }); }
    else if (unmatched.length < MAX_UNMATCHED) unmatched.push({ childId: agent.id, sourceTitle: title.slice(0, 240) });
  }
  return { edges, unmatched };
}

const FILE = "fork-edges.json";
/** Same ceiling as the todo store: refuse to grow past 4 MB instead of silently truncating. */
const MAX_BYTES = 4 * 1024 * 1024;

const isEdge = (edge: unknown): edge is ForkEdge => typeof edge === "object" && edge !== null
  && typeof (edge as ForkEdge).childId === "string" && typeof (edge as ForkEdge).parentId === "string"
  && ((edge as ForkEdge).how === "transcript" || (edge as ForkEdge).how === "title");
const isVerdict = (verdict: unknown): verdict is ProbeVerdict => {
  if (typeof verdict !== "object" || verdict === null) return false;
  const probe = verdict as { fork?: unknown; sourceTitle?: unknown };
  return typeof probe.fork === "boolean" && (probe.fork === false || typeof probe.sourceTitle === "string");
};

/**
 * One JSON file, atomic writes (tmp `wx` 0o600 → rename), corruption backs the file up and restarts empty — the
 * TodoStorage pattern. Carries the per-session verdicts (the expensive part: one log head read each) and the derived
 * snapshot the RPC serves. Identical content keeps its revision across plugin reloads.
 */
export class ForkEdgeStore {
  private state = { probed: {} as Record<string, ProbeVerdict>, scannedAt: null as string | null, agents: 0, edges: [] as ForkEdge[], unmatched: [] as Array<{ childId: string; sourceTitle: string }> };
  private chain: Promise<unknown> = Promise.resolve();
  readonly ready: Promise<unknown>;

  constructor(private readonly directory: string) {
    // mkdir must finish before the first load: a fresh data dir would otherwise read as "corrupt".
    this.ready = ensurePrivateDirectory(directory).then(() => this.load()).catch(() => this.load());
  }

  private load(): void {
    const file = join(this.directory, FILE);
    try {
      const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<typeof this.state>;
      this.state = {
        probed: parsed.probed && typeof parsed.probed === "object" ? Object.fromEntries(Object.entries(parsed.probed).filter(([, verdict]) => isVerdict(verdict))) : {},
        scannedAt: typeof parsed.scannedAt === "string" ? parsed.scannedAt : null,
        agents: typeof parsed.agents === "number" ? Math.floor(parsed.agents) : 0,
        edges: Array.isArray(parsed.edges) ? parsed.edges.filter(isEdge) : [],
        unmatched: Array.isArray(parsed.unmatched) ? parsed.unmatched.filter(entry => isEdge({ ...entry, how: "title" })) : [],
      };
    } catch {
      if (existsSync(file)) { try { renameSync(file, `${file}.backup`); } catch { /* 已被并发处理 */ } }
      this.state = { probed: {}, scannedAt: null, agents: 0, edges: [], unmatched: [] };
    }
  }

  probed(): Readonly<Record<string, ProbeVerdict>> { return this.state.probed; }

  /** 内存即生效，落盘在串行链上后台跑；调用方不等。 */
  commit(next: Omit<typeof this.state, "probed"> & { probed: Record<string, ProbeVerdict> }): void {
    this.state = next;
    this.chain = this.chain.then(() => this.flush()).catch(() => { /* 下一次写会再试全量 */ });
  }

  /** The RPC snapshot; the revision covers everything the client sees, so `unchanged` short-circuits are safe. */
  snapshot(): { revision: string; edges: ForkEdge[]; unmatched: Array<{ childId: string; sourceTitle: string }>; scannedAt: string | null; agents: number; scanning: boolean } {
    const { probed: _probed, ...visible } = this.state;
    return { ...visible, revision: contentRevision(visible), scanning: false };
  }

  private flush(): void {
    const file = join(this.directory, FILE), tmp = `${file}.tmp`;
    const body = JSON.stringify({ version: 1, ...this.state });
    if (Buffer.byteLength(body) > MAX_BYTES) throw new Error("fork-edge store exceeds 4MB");
    const fd = openSync(tmp, "wx", 0o600);
    try { writeSync(fd, body); closeSync(fd); } catch (error) { try { closeSync(fd); } catch { /* already closed */ } try { unlinkSync(tmp); } catch { /* never opened */ } throw error; }
    renameSync(tmp, file);
  }

  close(): Promise<void> { return this.chain.then(() => {}).catch(() => {}); }
}

/** Up to the first HEAD_BYTES of a log; null when it cannot be read (gone, permission, replaced mid-read). */
async function readHead(path: string): Promise<string | null> {
  let handle;
  try { handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)); } catch { return null; }
  try {
    const { size } = await handle.stat();
    const buffer = Buffer.allocUnsafe(Math.min(Math.max(size, 0), HEAD_BYTES));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    return buffer.toString("utf8", 0, bytesRead);
  } catch { return null; } finally { await handle.close().catch(() => { /* already closed */ }); }
}

/**
 * The scan loop. One run: refresh the directory (it already resolved every agent's provider sessionId), probe the
 * sessions whose verdict is not cached yet, recompute the edges, persist. Concurrent runs collapse into the first.
 */
export class LineageScanner {
  private running: Promise<void> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private lastRun = -Infinity;

  constructor(private readonly deps: {
    directory: StatsDirectory; store: ForkEdgeStore; ready: Promise<unknown>;
    daemon(): PaseoApi | null; logs(sessionId: string): Array<{ path: string }>;
  }) {}

  /** `immediate` (first daemon, manual rescan) runs at once; automatic pokes debounce to at most one per minute. */
  poke(immediate = false): void {
    if (immediate) { if (this.timer) { clearTimeout(this.timer); this.timer = null; } void this.run(); return; }
    if (this.timer) return;
    const wait = Math.max(0, AUTO_SCAN_MS - (Date.now() - this.lastRun));
    this.timer = setTimeout(() => { this.timer = null; void this.run(); }, wait);
    this.timer.unref?.();
  }

  run(): Promise<void> {
    if (this.running) return this.running;
    const paseo = this.deps.daemon();
    if (!paseo) return Promise.resolve();
    this.running = this.scan(paseo).catch(() => {}).finally(() => { this.running = null; this.lastRun = Date.now(); });
    return this.running;
  }

  private async scan(paseo: PaseoApi): Promise<void> {
    await this.deps.store.ready;
    await this.deps.ready.catch(() => { /* the log index may stay empty; title fallback still applies */ });
    await this.deps.directory.refresh(paseo).catch(() => { /* walk failed: work with the last complete one */ });
    const agents: ForkScanAgent[] = this.deps.directory.agents.map(agent => ({
      id: agent.id, title: agent.title, cwd: agent.cwd ?? null, createdAt: agent.createdAt ?? null,
      sessionId: agent.sessionId, forkLabel: agent.forkSource ?? null, role: agent.role ?? null,
    }));
    // Verdicts for sessions the directory no longer lists are dropped: the store cannot grow without bound.
    const known = new Set(agents.map(agent => agent.sessionId).filter((id): id is string => !!id));
    const probed: Record<string, ProbeVerdict> = {};
    for (const [sessionId, verdict] of Object.entries(this.deps.store.probed())) if (known.has(sessionId)) probed[sessionId] = verdict;
    let reads = 0;
    for (const agent of agents) {
      if (!agent.sessionId || probed[agent.sessionId]) continue;
      const log = this.deps.logs(agent.sessionId)[0]; // newest, when several roots index the same session
      if (!log) continue; // not indexed yet: retried by the next scan, never cached as "no log"
      const header = await readHead(log.path).then(head => head ? parseForkHeader(head) : null);
      probed[agent.sessionId] = header ? { fork: true, ...header } : { fork: false };
      if (++reads % PROBE_BATCH === 0) await delay(PROBE_YIELD_MS);
    }
    const derived = collectForkEdges(agents, probed);
    this.deps.store.commit({ ...derived, probed, scannedAt: new Date().toISOString(), agents: agents.length });
  }
}

/**
 * 血脉回溯 RPC + triggers: a scan runs on the first daemon handle, debounced on agent created/archived (a fork's log
 * appears when its first prompt is sent) and on every read of the RPC, and at once on `rescan`.
 */
export function registerLineage(server: PluginServerContext, deps: {
  directory: StatsDirectory; daemon(): PaseoApi | null; onFirstDaemon(notify: () => void): void;
  tokens: Pick<TokenModule, "source" | "ready">;
}): () => Promise<void> {
  const store = new ForkEdgeStore(telemetryDirectory());
  const scanner = new LineageScanner({ directory: deps.directory, store, ready: deps.tokens.ready, daemon: deps.daemon, logs: sessionId => deps.tokens.source.sessionLogs(sessionId) });
  deps.onFirstDaemon(() => scanner.poke(true));
  const removers = [
    server.on("agent.created", () => scanner.poke()),
    server.on("agent.archived", () => scanner.poke()),
  ];
  server.handle(lineageBackfill, ({ revision: seen, rescan }) => {
    if (rescan) scanner.poke(true); else scanner.poke();
    const snapshot = store.snapshot();
    if (seen && snapshot.revision === seen) return { mode: "unchanged" as const, revision: seen };
    return { mode: "full" as const, ...snapshot };
  });
  return () => store.close();
}

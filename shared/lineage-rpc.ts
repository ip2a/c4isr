import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { t } from "./text";

/**
 * 血脉回溯 (lineage backfill): the host UI's own 分叉 records no pointer between a fork and its source — the only
 * durable traces are the fork transcript's curated chat-history header (`Source agent: …` / `Source directory: …`,
 * server/agent/activity-curator.js of the host) and the `↗ <source title>` title convention. server/fork-scan.ts
 * reads every session's provider log head, parses that header and matches it back to an agent; this RPC serves the
 * recovered edges plus scan status to the 血脉 tab. The store only carries what agent records lack: native
 * `paseo.parent-agent-id` children and `c4isr.fork-source` forks stay on the records themselves.
 */
const id = z.string().min(1).max(512);
export const forkEdgeSchema = z.object({
  childId: id,
  parentId: id,
  /** transcript: the log's chat-history header; title: the `↗ ` convention when the log said nothing. */
  how: z.enum(["transcript", "title"]),
});
export type ForkEdge = z.infer<typeof forkEdgeSchema>;

export const lineageBackfill = defineRpc({
  name: "observatory.lineage.backfill",
  // `rescan` re-walks the agent list and probes sessions the store has not parsed yet (a scan that found nothing
  // keeps its per-session verdict; the log head never changes once written).
  input: z.object({ revision: z.string().max(64).optional(), rescan: z.boolean().optional() }),
  output: z.discriminatedUnion("mode", [
    z.object({
      mode: z.literal("full"), revision: z.string().min(1).max(64),
      edges: z.array(forkEdgeSchema).max(4_000),
      /** A fork whose source could not be named (header matched no agent, log gone, never had one). */
      unmatched: z.array(z.object({ childId: id, sourceTitle: z.string().max(240) })).max(500),
      scannedAt: z.string().nullable(),
      scanning: z.boolean(),
      /** Agents the latest walk saw (the denominator the scan works through). */
      agents: z.number().int().min(0).max(100_000),
    }),
    z.object({ mode: z.literal("unchanged"), revision: z.string().min(1).max(64) }),
  ]),
});
export type LineageBackfillResponse = z.infer<typeof lineageBackfill.output>;
export type LineageBackfillState = {
  revision: string; edges: ForkEdge[];
  unmatched: Array<{ childId: string; sourceTitle: string }>;
  scannedAt: string | null; scanning: boolean; agents: number;
};

export function mergeLineageBackfill(previous: LineageBackfillState | undefined, response: LineageBackfillResponse): LineageBackfillState {
  if (response.mode === "full") {
    const { mode: _mode, ...snapshot } = response;
    return snapshot;
  }
  if (!previous) throw new Error(t("sharedLineage.m001"));
  // A short-circuited read says nothing about liveness; keep the previous scan state as it was.
  return previous;
}

/** childId → parentId for the 血脉 graph (shared/lineage.ts `scanned`). */
export function forkEdgeMap(edges: readonly ForkEdge[]): Record<string, string> {
  const map: Record<string, string> = {};
  for (const edge of edges) map[edge.childId] = edge.parentId;
  return map;
}

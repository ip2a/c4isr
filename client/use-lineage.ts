import { useRpc } from "@getpaseo/plugin/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { lineageBackfill, mergeLineageBackfill, type LineageBackfillState } from "../shared/lineage-rpc";
import { useForeground } from "./use-foreground";

export const lineageQueryKey = ["c4isr", "lineage"] as const;
/**
 * 血脉回溯 (server/fork-scan): the recovered fork edges + scan status. Revision short-circuit reads are cheap, so a
 * slow poll keeps the tab fresh while a background scan runs elsewhere; while our own rescan is going, poll fast.
 */
export function useLineage() {
  const read = useRpc(lineageBackfill), cache = useQueryClient(), active = useForeground();
  const scanning = cache.getQueryData<LineageBackfillState>(lineageQueryKey)?.scanning === true;
  return useQuery({ queryKey: lineageQueryKey, queryFn: async () => {
    const previous = cache.getQueryData<LineageBackfillState>(lineageQueryKey);
    return mergeLineageBackfill(previous, await read(previous?.revision ? { revision: previous.revision } : {}));
  }, enabled: active, refetchInterval: active ? (scanning ? 5_000 : 60_000) : false, staleTime: 30_000, retry: 1 });
}

/** 重新扫描: kick an immediate scan, seed the cache with its (scanning) snapshot, let the poll pick up the result. */
export function useLineageRescan() {
  const read = useRpc(lineageBackfill), cache = useQueryClient();
  return async () => {
    const previous = cache.getQueryData<LineageBackfillState>(lineageQueryKey);
    cache.setQueryData(lineageQueryKey, mergeLineageBackfill(previous, await read({ rescan: true })));
  };
}

import { useRpc } from "@getpaseo/plugin/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getStats, mergeStats, statsTimeZoneSchema, type StatsRange, type StatsState } from "../shared/stats";
import { useForeground } from "./use-foreground";

/** One scope shape for every board consumer (统计 / Token / 首页 Hero): the global time window and project filter. */
export interface StatsScope { range: StatsRange; project?: string }
export const statsQueryKey = (hostId: string, scope: StatsScope) => ["c4isr", hostId, "stats", scope.range, scope.project ?? "all"] as const;
/** Local offset from UTC in minutes (UTC+8 → 480), as the server buckets days and hours in it. */
export const localUtcOffset = () => -new Date().getTimezoneOffset();
/**
 * The device's IANA zone (Europe/Berlin, America/New_York), so the server can give each past hour its own offset across
 * daylight-saving changes. Omitted when the runtime cannot tell: the server then uses the offset alone.
 */
export function localTimeZone(): string | undefined {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return statsTimeZoneSchema.safeParse(zone).success ? zone : undefined;
  } catch { return undefined; }
}

/** Dashboard statistics, read only while a statistics view is visible; unchanged polls cost a few bytes. */
export function useStats(hostId: string, scope: StatsScope, visible = true) {
  const rpc = useRpc(getStats), cache = useQueryClient(), active = useForeground();
  const queryKey = statsQueryKey(hostId, scope);
  const enabled = active && visible;
  return useQuery({ queryKey, queryFn: async () => {
    const previous = cache.getQueryData<StatsState>(queryKey), timeZone = localTimeZone();
    // A revision from another zone or project never matches: the server answers in full.
    return mergeStats(previous, await rpc({ range: scope.range, ...(scope.project ? { project: scope.project } : {}),
      utcOffsetMinutes: localUtcOffset(), ...(timeZone ? { timeZone } : {}),
      ...(previous?.revision ? { revision: previous.revision } : {}) }));
  }, enabled, refetchInterval: enabled ? 30_000 : false, staleTime: 10_000, refetchOnWindowFocus: false, retry: 1 });
}

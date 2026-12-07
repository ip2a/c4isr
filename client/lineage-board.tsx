import { useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { ScrollView } from "@getpaseo/plugin/client/react-native";
import { Button, fontSize, hairline, isDarkTheme, radius, relativeTime, space } from "./kit";
import { hueColor, phases, tintAlpha, tint } from "./status";
import { t } from "../shared/text";
import type { AgentRecord } from "../shared/model";
import { sessionPhase } from "../shared/attention";
import { layoutLineage, type LineageNode } from "../shared/lineage";
import { forkEdgeMap, type LineageBackfillState } from "../shared/lineage-rpc";

/**
 * 血脉 tab: the session tree as a git-graph-style lane map — 委派子代理 solid, 快捷分支 dashed, synapse-style
 * (first child keeps the parent's lane, later children open new lanes). Edges are two absolute hairline Views drawn
 * under opaque cards, so no path math. MVP pans by scrolling both axes and taps open the session; fold/focus and
 * canvas zoom wait for the next pass. `backfill` carries the fork edges the host never recorded (server/fork-scan
 * recovers them from provider logs); archived sessions take part, dimmed.
 */
const LANE_W = 232, ROW_H = 76, CARD_W = 204, CARD_H = 62, PAD = 10;

export function LineageBoard({ theme, agents, now, onSelectAgent, backfill, onRescan }: {
  theme: PluginTheme; agents: readonly AgentRecord[]; now: number; onSelectAgent: (id: string) => void;
  backfill?: LineageBackfillState; onRescan?: () => Promise<void>;
}) {
  const { colors } = theme;
  const scanned = useMemo(() => forkEdgeMap(backfill?.edges ?? []), [backfill?.edges]);
  const graph = useMemo(() => layoutLineage(agents, scanned), [agents, scanned]);
  const [busy, setBusy] = useState(false);
  const rescan = async () => { if (!onRescan || busy) return; setBusy(true); try { await onRescan(); } finally { setBusy(false); } };
  const fork = colors.accent ?? colors.foregroundMuted;
  if (!graph.nodes.length) return <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: space.xl }}>
    <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.body, textAlign: "center" }}>{t("coreLineage.empty")}</Text>
    <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.small, textAlign: "center", marginTop: space.sm }}>{t("coreLineage.emptyHint")}</Text>
  </View>;
  const width = graph.lanes * LANE_W + PAD, height = graph.nodes.length * ROW_H + PAD;
  return <View style={{ flex: 1, minHeight: 0 }}>
    <View accessibilityRole="header" style={{ flexDirection: "row", alignItems: "center", gap: space.md, flexWrap: "wrap", paddingHorizontal: space.md, paddingTop: space.sm, paddingBottom: space.xs }}>
      <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta }}>{t("coreLineage.sessions", { count: graph.nodes.length })}</Text>
      <View style={{ width: 18, height: 0, borderTopWidth: 2, borderTopColor: colors.border }} />
      <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta }}>{t("coreLineage.child")}</Text>
      <View style={{ width: 18, height: 0, borderTopWidth: 2, borderTopColor: fork, borderStyle: "dashed" }} />
      <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta }}>{t("coreLineage.fork")}</Text>
      {backfill?.edges.length ? <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta }}>{t("coreLineage.backfilled", { count: backfill.edges.length })}</Text> : null}
      <View style={{ flexGrow: 1 }} />
      {onRescan ? <Button theme={theme} label={busy ? t("coreLineage.scanning") : t("coreLineage.rescan")} busy={busy} onPress={rescan} accessibilityLabel={t("coreLineage.rescan")} /> : null}
    </View>
    {backfill?.unmatched.length ? <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta, paddingHorizontal: space.md, paddingBottom: space.xs }}>
      {t("coreLineage.unmatched", { count: backfill.unmatched.length })}
    </Text> : null}
    <ScrollView style={{ flex: 1, minHeight: 0 }} contentContainerStyle={{ alignItems: "flex-start" }}>
      <ScrollView horizontal nestedScrollEnabled showsHorizontalScrollIndicator={false} contentContainerStyle={{ padding: PAD }}>
        <View style={{ position: "relative", width: Math.max(width, 1), height: Math.max(height, 1) }}>
          {graph.nodes.map(node => node.parent && node.kind ? <LineageEdge key={`edge:${node.agent.id}`} theme={theme} node={node} fork={fork} /> : null)}
          {graph.nodes.map(node => <LineageCard key={node.agent.id} theme={theme} node={node} now={now} fork={fork} onSelectAgent={onSelectAgent} />)}
        </View>
      </ScrollView>
    </ScrollView>
  </View>;
}

function LineageEdge({ theme, node, fork }: { theme: PluginTheme; node: LineageNode; fork: string }) {
  const dashed = node.kind === "fork", parent = node.parent!;
  const style = dashed ? { borderStyle: "dashed" as const } : {};
  const color = dashed ? fork : theme.colors.border;
  const fromX = PAD + parent.lane * LANE_W + CARD_W / 2;
  const toX = PAD + node.lane * LANE_W + CARD_W / 2;
  const fromY = PAD + parent.row * ROW_H + CARD_H, toY = PAD + node.row * ROW_H + CARD_H / 2;
  return <>
    <View style={{ position: "absolute", left: fromX, top: fromY, width: 0, height: toY - fromY, borderLeftWidth: hairline * 2, borderLeftColor: color, ...style }} />
    <View style={{ position: "absolute", left: Math.min(fromX, toX), top: toY, width: Math.abs(toX - fromX), height: 0, borderTopWidth: hairline * 2, borderTopColor: color, ...style }} />
  </>;
}

function LineageCard({ theme, node, now, fork, onSelectAgent }: {
  theme: PluginTheme; node: LineageNode; now: number; fork: string; onSelectAgent: (id: string) => void;
}) {
  const { colors } = theme;
  const agent = node.agent, archived = !!agent.archivedAt, look = phases[sessionPhase(agent)];
  return <Pressable accessibilityRole="button" accessibilityLabel={agent.title ?? agent.id} onPress={() => onSelectAgent(agent.id)}
    style={{
      position: "absolute", left: PAD + node.lane * LANE_W, top: PAD + node.row * ROW_H, width: CARD_W, minHeight: CARD_H,
      padding: space.sm, gap: space.xs, borderRadius: radius.md, borderWidth: hairline,
      borderColor: node.kind === "fork" ? tint(fork, tintAlpha(theme)) : colors.border,
      backgroundColor: isDarkTheme(theme) ? colors.surface2 : colors.surface0, opacity: archived ? 0.55 : 1,
    }}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs }}>
      <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: hueColor(theme, look.hue) }} />
      <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: fontSize.small, fontWeight: "500", flexShrink: 1 }}>{agent.title ?? t("secondaryResultView.unnamedAgent")}</Text>
    </View>
    <Text numberOfLines={1} style={{ color: colors.foregroundMuted, fontSize: fontSize.meta }}>
      {agent.model ?? agent.provider} · {relativeTime(agent.createdAt ?? null, now)}{archived ? ` · ${t("coreLineage.archived")}` : ""}
    </Text>
  </Pressable>;
}

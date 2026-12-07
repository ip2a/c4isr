import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { Button, fontSize, hairline, isDarkTheme, radius, relativeTime, space } from "./kit";
import { hueColor, phases, tintAlpha, tint } from "./status";
import { t } from "../shared/text";
import type { AgentRecord } from "../shared/model";
import { sessionPhase } from "../shared/attention";
import { layoutLineage, type LineageNode } from "../shared/lineage";
import { forkEdgeMap, type LineageBackfillState } from "../shared/lineage-rpc";

/**
 * 血脉 tab (synapse 式横向链): a family's main line reads LEFT→RIGHT — each fork continues one column to the right
 * of its source in the same row, side branches open a new row one column right of the fork point, and delegated
 * leaf subagents are compact chips under the parent's card. Edges are drawn ON TOP of cards and live entirely
 * inside the gap between two columns, so a line is never swallowed by a card. Zoom (25%–250%) scales the whole
 * canvas by multiplying geometry, not a CSS transform; ⌘/Ctrl+wheel and the header buttons drive it. `backfill`
 * carries the fork edges the host never recorded (server/fork-scan); archived sessions take part, dimmed.
 */
const CARD_W = 220, CARD_H = 58, GAP_X = 76, CHIP_H = 22, PAD = 16, ROW_GAP = 24, MAX_CHIPS = 4;

// The host web view only — RNW's View ref is the DOM node. Typed locally because the project compiles without the DOM lib.
interface WheelLike { metaKey: boolean; ctrlKey: boolean; deltaY: number; preventDefault(): void }
type WheelHost = {
  addEventListener(type: "wheel", listener: (event: WheelLike) => void, options?: { passive?: boolean }): void;
  removeEventListener(type: "wheel", listener: (event: WheelLike) => void): void;
};

export function LineageBoard({ theme, agents, now, onSelectAgent, backfill, onRescan }: {
  theme: PluginTheme; agents: readonly AgentRecord[]; now: number; onSelectAgent: (id: string) => void;
  backfill?: LineageBackfillState; onRescan?: () => Promise<void>;
}) {
  const { colors } = theme;
  const scanned = useMemo(() => forkEdgeMap(backfill?.edges ?? []), [backfill?.edges]);
  const graph = useMemo(() => layoutLineage(agents, scanned), [agents, scanned]);
  const [busy, setBusy] = useState(false);
  const rescan = async () => { if (!onRescan || busy) return; setBusy(true); try { await onRescan(); } finally { setBusy(false); } };
  const [zoom, setZoom] = useState(1);
  const wrap = useRef<View>(null);
  const [available, setAvailable] = useState(0);

  // Geometry is zoom-multiplied so no transform-origin / hit-testing surprises. A row's height holds its tallest
  // card-with-chips; every edge stays inside a column gap, so a line never crosses a card.
  const geo = useMemo(() => {
    const x = (column: number) => PAD + Math.round(column * (CARD_W + GAP_X) * zoom);
    const width = (column: number) => Math.max(1, Math.round(column * (CARD_W + GAP_X) * zoom));
    const tops: number[] = [];
    let cursor = PAD;
    for (let row = 0; row < graph.rows; row++) {
      const chips = graph.nodes.filter(node => node.row === row).reduce((top, node) => Math.max(top, Math.min(MAX_CHIPS, node.chips.length)), 0);
      const height = Math.round((CARD_H + (chips ? 4 + chips * CHIP_H : 0)) * zoom);
      tops.push(cursor); cursor += height + Math.round(ROW_GAP * zoom);
    }
    return { x, cardW: Math.round(CARD_W * zoom), cardH: Math.round(CARD_H * zoom), chipH: Math.round(CHIP_H * zoom), tops, width: PAD * 2 + width(graph.columns) - Math.round(GAP_X * zoom), height: cursor };
  }, [graph, zoom]);
  const baseWidth = PAD * 2 + graph.columns * (CARD_W + GAP_X) - GAP_X;

  const zoomTo = (next: number) => setZoom(Math.min(2.5, Math.max(0.25, Math.round(next * 100) / 100)));
  const fit = () => { if (available > 0) zoomTo(Math.min(1, available / baseWidth)); };
  // ⌘/Ctrl+wheel zooms (the host web view only: RNW gives the underlying DOM node). Plain wheel stays scrolling.
  useEffect(() => {
    const node = wrap.current as unknown as WheelHost | null;
    if (!node?.addEventListener) return;
    const onWheel = (event: WheelLike) => {
      if (!event.metaKey && !event.ctrlKey) return;
      event.preventDefault();
      zoomTo(zoom * Math.exp(-event.deltaY * 0.0035));
    };
    node.addEventListener("wheel", onWheel, { passive: false });
    return () => node.removeEventListener("wheel", onWheel);
  }, [zoom]);

  const fork = colors.accent ?? colors.foregroundMuted;
  if (!graph.nodes.length) return <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: space.xl }}>
    <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.body, textAlign: "center" }}>{t("coreLineage.empty")}</Text>
    <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.small, textAlign: "center", marginTop: space.sm }}>{t("coreLineage.emptyHint")}</Text>
  </View>;
  return <View style={{ flex: 1, minHeight: 0 }}>
    <View accessibilityRole="header" style={{ flexDirection: "row", alignItems: "center", gap: space.md, flexWrap: "wrap", paddingHorizontal: space.md, paddingTop: space.sm, paddingBottom: space.xs }}>
      <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta }}>{t("coreLineage.sessions", { count: graph.nodes.length })}</Text>
      <View style={{ width: 18, height: 0, borderTopWidth: 2, borderTopColor: colors.border }} />
      <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta }}>{t("coreLineage.child")}</Text>
      <View style={{ width: 18, height: 0, borderTopWidth: 2, borderTopColor: fork, borderStyle: "dashed" }} />
      <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta }}>{t("coreLineage.fork")}</Text>
      {backfill?.edges.length ? <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta }}>{t("coreLineage.backfilled", { count: backfill.edges.length })}</Text> : null}
      <View style={{ flexGrow: 1 }} />
      <Button theme={theme} size="sm" variant="ghost" label="−" onPress={() => zoomTo(zoom / 1.2)} accessibilityLabel={t("coreLineage.zoomOut")} />
      <Button theme={theme} size="sm" variant="ghost" label={`${Math.round(zoom * 100)}%`} onPress={() => zoomTo(1)} accessibilityLabel={t("coreLineage.zoomReset")} />
      <Button theme={theme} size="sm" variant="ghost" label="+" onPress={() => zoomTo(zoom * 1.2)} accessibilityLabel={t("coreLineage.zoomIn")} />
      <Button theme={theme} size="sm" label={t("coreLineage.fit")} onPress={fit} />
      {onRescan ? <Button theme={theme} size="sm" label={busy ? t("coreLineage.scanning") : t("coreLineage.rescan")} busy={busy} onPress={rescan} accessibilityLabel={t("coreLineage.rescan")} /> : null}
    </View>
    {backfill?.unmatched.length ? <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta, paddingHorizontal: space.md, paddingBottom: space.xs }}>
      {t("coreLineage.unmatched", { count: backfill.unmatched.length })}
    </Text> : null}
    <View ref={wrap} style={{ flex: 1, minHeight: 0, padding: PAD, overflow: "scroll" }} onLayout={event => setAvailable(event.nativeEvent.layout.width - PAD * 2)}>
      <View style={{ position: "relative", width: Math.max(geo.width - PAD, 1), height: Math.max(geo.height, 1) }}>
        {graph.nodes.map(node => node.parent && node.kind ? <LineageEdge key={`edge:${node.agent.id}`} theme={theme} node={node} geo={geo} fork={fork} /> : null)}
        {graph.nodes.map(node => <LineageCard key={node.agent.id} theme={theme} node={node} now={now} geo={geo} zoom={zoom} fork={fork} onSelectAgent={onSelectAgent} />)}
      </View>
    </View>
  </View>;
}

type Geo = { x(column: number): number; cardW: number; cardH: number; chipH: number; tops: number[]; width: number; height: number };

/** From the source card's right-center to the child's left-center, entirely inside the column gap. */
function LineageEdge({ theme, node, geo, fork }: { theme: PluginTheme; node: LineageNode; geo: Geo; fork: string }) {
  const dashed = node.kind === "fork", parent = node.parent!;
  const color = dashed ? fork : theme.colors.border;
  const fromX = geo.x(parent.column) + geo.cardW, toX = geo.x(node.column);
  const fromY = geo.tops[parent.row]! + geo.cardH / 2, toY = geo.tops[node.row]! + geo.cardH / 2;
  const mid = fromX + (toX - fromX) / 2;
  const style = { position: "absolute" as const, pointerEvents: "none" as const };
  const horizontal = (top: number, left: number, right: number) => <View style={{ ...style, left, top: top - 1, width: right - left, height: 0, borderTopWidth: dashed ? 2 : 1.5, borderTopColor: color, ...(dashed ? { borderStyle: "dashed" as const } : {}) }} />;
  return <>
    {horizontal(fromY, fromX, mid)}
    {toY !== fromY ? <View style={{ ...style, left: mid - 1, top: Math.min(fromY, toY), width: 0, height: Math.abs(toY - fromY), borderLeftWidth: 1.5, borderLeftColor: color, ...(dashed ? { borderStyle: "dashed" as const } : {}) }} /> : null}
    {horizontal(toY, mid, toX)}
  </>;
}

function LineageCard({ theme, node, now, geo, zoom, fork, onSelectAgent }: {
  theme: PluginTheme; node: LineageNode; now: number; geo: Geo; zoom: number; fork: string; onSelectAgent: (id: string) => void;
}) {
  const { colors } = theme;
  const agent = node.agent, archived = !!agent.archivedAt, look = phases[sessionPhase(agent)];
  const top = geo.tops[node.row]!, left = geo.x(node.column);
  const small = Math.max(9, Math.round(fontSize.small * zoom)), meta = Math.max(8, Math.round(fontSize.meta * zoom));
  const chips = node.chips.slice(0, MAX_CHIPS), more = node.chips.length - chips.length;
  return <>
    <Pressable accessibilityRole="button" accessibilityLabel={agent.title ?? agent.id} onPress={() => onSelectAgent(agent.id)}
      style={{
        position: "absolute", left, top, width: geo.cardW, height: geo.cardH, justifyContent: "center",
        padding: Math.round(space.sm * zoom), gap: Math.round(space.xs * zoom), borderRadius: radius.md, borderWidth: hairline,
        borderColor: node.kind === "fork" ? tint(fork, tintAlpha(theme)) : colors.border,
        backgroundColor: isDarkTheme(theme) ? colors.surface2 : colors.surface0, opacity: archived ? 0.55 : 1,
      }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: Math.round(space.xs * zoom) }}>
        <View style={{ width: Math.max(4, Math.round(8 * zoom)), height: Math.max(4, Math.round(8 * zoom)), borderRadius: 4, backgroundColor: hueColor(theme, look.hue) }} />
        <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: small, fontWeight: "500", flexShrink: 1 }}>{agent.title ?? t("secondaryResultView.unnamedAgent")}</Text>
      </View>
      <Text numberOfLines={1} style={{ color: colors.foregroundMuted, fontSize: meta }}>
        {agent.model ?? agent.provider} · {relativeTime(agent.createdAt ?? null, now)}{archived ? ` · ${t("coreLineage.archived")}` : ""}
      </Text>
    </Pressable>
    {chips.map((chip, index) => <Pressable key={chip.agent.id} accessibilityRole="button" accessibilityLabel={chip.agent.title ?? chip.agent.id}
      onPress={() => onSelectAgent(chip.agent.id)}
      style={{
        position: "absolute", left: left + Math.round(12 * zoom), top: top + geo.cardH + Math.round((4 + index * CHIP_H) * zoom),
        width: geo.cardW - Math.round(12 * zoom), height: geo.chipH, flexDirection: "row", alignItems: "center", gap: Math.round(6 * zoom),
      }}>
      <View style={{ width: Math.round(10 * zoom), height: 0, borderTopWidth: 1, borderTopColor: colors.border }} />
      <Text numberOfLines={1} style={{ color: colors.foregroundMuted, fontSize: meta, flexShrink: 1 }}>{chip.agent.title ?? t("secondaryResultView.unnamedAgent")}</Text>
    </Pressable>)}
    {more > 0 ? <Text style={{ position: "absolute", left: left + Math.round(12 * zoom), top: top + geo.cardH + Math.round((4 + chips.length * CHIP_H) * zoom), height: geo.chipH, color: colors.foregroundMuted, fontSize: meta }}>
      {t("coreLineage.more", { count: more })}
    </Text> : null}
  </>;
}

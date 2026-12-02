import { TextParts } from "./core-text";
import { currentLanguage } from "../shared/i18n";
import { t } from "../shared/text";
import { memo, useState } from "react";
import { Platform, Pressable, Text, View, type ViewStyle } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import type { TokenLive, TokenLiveAgent } from "../shared/tokens";
import { vendorOf } from "../shared/stats";
import { bigNumber } from "../shared/stats-view";
import { Segmented, fontSize, hairline, hue, isDarkTheme, radius, relativeTime, space, withAlpha } from "./kit";
import { Icon, ScrollView } from "@getpaseo/plugin/client/react-native";
import { Card } from "./charts";
import { Ping } from "./motion";
import { Spinner } from "./status";
import { vendorHue } from "./stats-common";

/** Tokens per second: one decimal below 100. */
export const perSecond = (value: number) => value >= 100 ? Math.round(value).toLocaleString("en-US") : value.toFixed(1).replace(/\.0$/, "");
const clock = (at: number, seconds = false) => new Date(at).toLocaleTimeString(currentLanguage(), { hour: "2-digit", minute: "2-digit", ...(seconds ? { second: "2-digit" } : {}), hour12: false });
/** Round an axis maximum up to 1 / 2 / 5 × 10ⁿ. */
function niceCeiling(value: number): number {
  if (value <= 0) return 10;
  const power = 10 ** Math.floor(Math.log10(value)), step = [1, 2, 5, 10].find(candidate => candidate * power >= value)!;
  return step * power;
}

/**
 * Rolling output speed: one column per 10 s bucket (tokens ÷ 10 = tok/s), older columns fade, the current partial
 * bucket glows. Minute-wide hit areas show that minute's speed.
 */
export const LiveRateChart = memo(function LiveRateChart({ theme, live, height = 132 }: { theme: PluginTheme; live: TokenLive; height?: number }) {
  const [width, setWidth] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const values = live.output, arrival = live.arrivalOutput, n = values.length, start = Date.parse(live.start), bucket = live.bucketMs;
  const axis = 42, plot = Math.max(0, width - axis), column = n ? plot / n : 0, gap = column >= 3 ? 1 : 0;
  const top = niceCeiling(Math.max(...values, 1) / (bucket / 1000));
  const y = (perSec: number) => Math.min(1, perSec / top) * height;
  const color = hue(theme, "orange"), accent = hue(theme, "pink"), grid = isDarkTheme(theme) ? withAlpha("#ffffff", 0.07) : withAlpha("#000000", 0.06);
  const minutes = Math.ceil(n / 6), minuteRate = (minute: number) => values.slice(minute * 6, minute * 6 + 6).reduce((sum, value) => sum + value, 0) / 60; const arrivalMinuteRate = (minute: number) => (arrival ?? []).slice(minute * 6, minute * 6 + 6).reduce((sum, value) => sum + value, 0) / 60;
  const window = Math.round(n * bucket / 60_000);
  return <View style={{ gap: 6 }}>
    <View onLayout={event => setWidth(Math.round(event.nativeEvent.layout.width))} style={{ height: height + 2 }}>
      {[0, 0.5, 1].map(step => <View key={step} style={{ position: "absolute", left: axis, right: 0, bottom: step * height, height: hairline, backgroundColor: grid }} />)}
      {[0.5, 1].map(step => <Text key={step} style={{ position: "absolute", left: 0, width: axis - 6, textAlign: "right", bottom: step * height - 7, color: theme.colors.foregroundMuted, fontSize: fontSize.meta, fontVariant: ["tabular-nums"] }}>{perSecond(top * step)}</Text>)}
      <Text style={{ position: "absolute", left: 0, width: axis - 6, textAlign: "right", bottom: -1, color: theme.colors.foregroundMuted, fontSize: fontSize.meta }}>{t("coreLiveRate.tokS")}</Text>
      {width > 0 ? values.map((value, index) => {
        const perSec = value / (bucket / 1000), last = index === n - 1, h = value > 0 ? Math.max(2, y(perSec)) : 0;
        // Whole-turn arrival pulses stack behind the timed bar but never raise the axis: a step taller than the
        // ceiling is clipped flat at the top (its true value shows in the picked-minute summary).
        const arrivalPerSec = arrival?.[index] ? arrival[index] / (bucket / 1000) : 0;
        const arrivalH = arrivalPerSec > 0 ? Math.max(2, Math.min(height - h, y(arrivalPerSec))) : 0;
        if (!h && !arrivalH) return null;
        return <View key={start + index * bucket} style={{ position: "absolute", left: axis + index * column, bottom: 0, width: Math.max(1, column - gap), height: Math.max(h, h + arrivalH) }}>
          <View style={[{ position: "absolute", bottom: 0, left: 0, right: 0, height: h, borderTopLeftRadius: 2, borderTopRightRadius: 2 },
            last ? { backgroundColor: accent } : { backgroundColor: color, opacity: 0.3 + 0.7 * (index / n) }]} />
          {arrivalH ? <View style={{ position: "absolute", bottom: h, left: 0, right: 0, height: arrivalH, backgroundColor: withAlpha(accent, 0.45) }} /> : null}
        </View>;
      }) : null}
      {width > 0 && n ? (() => { const perSec = values[n - 1]! / (bucket / 1000); return <View style={{ position: "absolute", left: axis + (n - 1) * column + column / 2 - 5, bottom: Math.max(2, y(perSec)) - 5, width: 10, height: 10, alignItems: "center", justifyContent: "center" }}>
        <Ping size={10} color={accent} active={perSec > 0} /><View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: accent }} />
      </View>; })() : null}
      {width > 0 ? Array.from({ length: minutes }, (_, minute) => <Pressable key={minute} accessibilityRole="button" accessibilityLabel={t("coreLiveRate.tokensPerSecond", { value1: clock(start + minute * 60_000), value2: perSecond(minuteRate(minute)) })}
        onPress={() => setPicked(picked === minute ? null : minute)} style={{ position: "absolute", left: axis + minute * 6 * column, width: 6 * column, top: 0, bottom: 0, backgroundColor: picked === minute ? withAlpha(color, 0.12) : "transparent" }} />) : null}
    </View>
    <View style={{ flexDirection: "row", marginLeft: axis }}>
      {[window, Math.round(window * 2 / 3), Math.round(window / 3)].map(ago => <Text key={ago} style={{ flex: 1, color: theme.colors.foregroundMuted, fontSize: fontSize.meta, fontVariant: ["tabular-nums"] }}>{t("coreLiveRate.min", { value1: ago })}</Text>)}
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: fontSize.meta }}>{t("coreLiveRate.now")}</Text>
    </View>
    {picked !== null ? <Text style={{ color: theme.colors.foreground, fontSize: fontSize.small }}>
      <TextParts id="coreLiveRate.minuteSummary" values={{ time: clock(start + picked * 60_000), rate: <Text style={{ color: hue(theme, "orange", "text"), fontWeight: "600" }}>{perSecond(minuteRate(picked))}{t("coreLiveRate.tokS2")}</Text>, calls: live.calls.slice(picked * 6, picked * 6 + 6).reduce((sum, value) => sum + value, 0) }} />
      {arrivalMinuteRate(picked) > 0 ? <Text style={{ color: hue(theme, "pink", "text") }}> · {t("coreLiveRate.arrivalTokS")} {perSecond(arrivalMinuteRate(picked))}</Text> : null}</Text> : null}
  </View>;
});

function MiniBars({ theme, values, color }: { theme: PluginTheme; values: readonly number[]; color: string }) {
  const peak = Math.max(1, ...values);
  return <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 1.5, height: 18, width: 12 * 4.5 }}>
    {values.map((value, index) => <View key={index} style={{ flex: 1, height: value ? Math.max(2, value / peak * 18) : 1.5, borderRadius: 1, backgroundColor: value ? color : theme.colors.border, opacity: value ? 0.45 + 0.55 * index / values.length : 1 }} />)}
  </View>;
}

function LiveAgentRow({ theme, agent, onOpenAgent }: { theme: PluginTheme; agent: TokenLiveAgent; onOpenAgent?: (agentId: string) => void }) {
  const mark = vendorHue(vendorOf(agent.model, null)), color = hue(theme, mark), text = hue(theme, mark, "text"), active = agent.outputPerSec > 0;
  const title = agent.title ?? (agent.agentId ? t("coreLiveRate.untitledAgent") : t("coreLiveRate.sessionNotLinkedToPaseo"));
  const body = <>
    <View style={{ flex: 1, minWidth: 0 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, minWidth: 0 }}>
        {active ? <Spinner size={12} color={color} /> : <Icon name="Sofa" size={12} color={color} />}
        <Text numberOfLines={1} style={{ flexShrink: 1, color: agent.title ? theme.colors.foreground : theme.colors.foregroundMuted, fontSize: fontSize.small, fontWeight: "500" }}>{title}</Text>
      </View>
      <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: fontSize.meta }}>
        <Text style={{ color: text }}>{agent.model ?? agent.source}</Text>
        {` · ${t("coreLiveRate.value10MinuteOutput", { value1: bigNumber(agent.output10m) })} · ${relativeTime(agent.lastCallAt)}`}
      </Text>
    </View>
    <MiniBars theme={theme} values={agent.recent} color={color} />
    <Text style={{ width: 84, textAlign: "right", color: active ? theme.colors.foreground : theme.colors.foregroundMuted, fontSize: fontSize.small, fontWeight: "600", fontVariant: ["tabular-nums"] }}>{perSecond(agent.outputPerSec)}<Text style={{ fontSize: fontSize.meta, fontWeight: "400", color: theme.colors.foregroundMuted }}>{agent.arrival ? t("coreLiveRate.arrivalTokS") : t("coreLiveRate.tokS2")}</Text></Text>
  </>;
  const style = { flexDirection: "row" as const, alignItems: "center" as const, gap: space.sm, minHeight: 40, paddingVertical: 4 };
  return agent.agentId && onOpenAgent ? <Pressable accessibilityRole="button" accessibilityLabel={t("coreLiveRate.tokensPerSecond", { value1: title, value2: perSecond(agent.outputPerSec) })} onPress={() => onOpenAgent(agent.agentId!)} style={state => [style, { opacity: state.pressed ? 0.7 : 1 }]}>{body}</Pressable>
    : <View accessibilityLabel={t("coreLiveRate.tokensPerSecond", { value1: title, value2: perSecond(agent.outputPerSec) })} style={style}>{body}</View>;
}

/** 实时流速: current and peak speed, the rolling chart and the sessions producing output right now. */
export function LiveRateCard({ theme, live, error, windowMinutes, onWindow, onOpenAgent, fill }: {
  theme: PluginTheme; live?: TokenLive; error?: string; windowMinutes: 30 | 60; onWindow: (minutes: 30 | 60) => void; onOpenAgent?: (agentId: string) => void;
  /** Stretch to the leftover height of a column layout; the agent list scrolls inside. */
  fill?: boolean;
}) {
  const now = live?.now;
  const agents = live?.agents.length
    ? live.agents.map(agent => <LiveAgentRow key={agent.sessionId} theme={theme} agent={agent} onOpenAgent={onOpenAgent} />)
    : null;
  return <Card theme={theme} title={t("coreLiveRate.liveRate")} icon="Zap" color="orange" style={fill ? { flex: 1, minHeight: 0 } : undefined}
    trailing={<Segmented theme={theme} size="sm" value={String(windowMinutes) as "30" | "60"} onChange={value => onWindow(Number(value) as 30 | 60)} accessibilityLabel={t("coreLiveRate.rateTimeWindow")} options={[{ value: "30", label: t("coreLiveRate.value30Minutes") }, { value: "60", label: t("coreLiveRate.value60Minutes") }]} />}>
    {!live ? <Text style={{ color: error ? hue(theme, "red", "text") : theme.colors.foregroundMuted, fontSize: fontSize.small }}>{error ? t("coreLiveRate.liveRateIsTemporarilyUnavailable", { value1: error }) : t("coreLiveRate.connectingToLiveRate")}</Text> : <>
      <View style={{ flexDirection: "row", alignItems: "flex-end", flexWrap: "wrap", columnGap: space.xl, rowGap: space.sm }}>
        {([
          { label: t("coreLiveRate.currentOutput"), value: perSecond(now!.outputPerSec), unit: t("coreLiveRate.tokS2"), speak: t("coreLiveRate.currentlyTokensPerSecond", { value1: perSecond(now!.outputPerSec) }) },
          { label: t("coreLiveRate.peak"), value: live.peak ? perSecond(live.peak.outputPerSec) : "—", unit: live.peak ? t("coreLiveRate.tokS2") : null, tip: live.peak ? clock(Date.parse(live.peak.at)) : t("coreLiveRate.noOutputInThisWindow"), speak: live.peak ? t("coreLiveRate.outputPerSecond", { rate: perSecond(live.peak.outputPerSec) }) : t("coreLiveRate.noOutputInThisWindow") },
          { label: t("coreLiveRate.contextRead"), value: bigNumber(now!.inputPerSec * 60), unit: t("coreLiveRate.perMinUnit"), tip: t("coreLiveRate.includesCacheReads"), speak: t("coreLiveRate.min2", { value1: bigNumber(now!.inputPerSec * 60) }) },
          { label: t("coreLiveRate.calls2"), value: perSecond(now!.callsPerMin), unit: t("coreLiveRate.callsMinUnit"), tip: t("coreLiveRate.lastMinute"), speak: t("coreLiveRate.callsMin", { value1: perSecond(now!.callsPerMin) }) },
        ] as const).map(metric =>
          <View key={metric.label} accessibilityLabel={metric.speak} accessibilityHint={"tip" in metric ? metric.tip : undefined}
            {...(Platform.OS === "web" && "tip" in metric ? { title: metric.tip } as { title: string } : null)}
            style={{ flex: 1, minWidth: 96, cursor: Platform.OS === "web" && "tip" in metric ? "help" as unknown as ViewStyle["cursor"] : undefined }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: fontSize.meta, fontWeight: "500" }}>{metric.label}</Text>
            <Text style={{ color: theme.colors.foreground, fontSize: fontSize.heading, lineHeight: 24, fontWeight: "600", fontVariant: ["tabular-nums"] }}>
              {metric.value}{metric.unit ? <Text style={{ fontSize: fontSize.small, fontWeight: "400", color: theme.colors.foregroundMuted }}>{metric.unit}</Text> : null}
            </Text>
          </View>)}
      </View>
      <LiveRateChart theme={theme} live={live} />
      {agents
        ? fill
          ? <ScrollView style={{ flex: 1, minHeight: 0, borderTopWidth: hairline, borderTopColor: theme.colors.border }} contentContainerStyle={{ paddingTop: space.xs }}>{agents}</ScrollView>
          : <View style={{ borderTopWidth: hairline, borderTopColor: theme.colors.border, paddingTop: space.xs }}>{agents}</View>
        : <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm, padding: space.sm, borderRadius: radius.md, backgroundColor: theme.colors.surface1, ...(fill ? { flex: 1 } : null) }}>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: fontSize.small }}>{t("coreLiveRate.noModelOutputInTheLast10")}</Text>
        </View>}
    </>}
  </Card>;
}

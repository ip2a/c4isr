import { t } from "../shared/text";
import { useEffect, useState, type ReactNode } from "react";
import { Pressable, Text, View, type ViewStyle } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/react-native";
import type { AgentRecord } from "../shared/model";
import type { TelemetryEvent } from "../shared/telemetry";
import { clockLabel, loopText, sessionPhase, type SessionPhase } from "../shared/attention";
import { aria, control, fontSize, hairline, hue as paletteHue, isDarkTheme, radius, relativeTime, space, withAlpha, type Hue as PaletteHue } from "./kit";
import { Ping, Pop, Spin, useChangeCount } from "./motion";
import { readLabel } from "./ui";
import { useForeground } from "./use-foreground";

/**
 * How a session's state looks everywhere: every state has its own colour, glyph and short label, so 执行中 / 待审批 /
 * 新回复 / 待回复 / 有回复 never look alike. Live work spins, things that need you are loud, closed sessions are quiet.
 */
export type Phase = SessionPhase;
/** A palette hue, one of the semantic aliases (run blue, warn amber, fail red, ok green), or muted grey. */
export type Hue = PaletteHue | "run" | "warn" | "fail" | "ok" | "muted";
export const phases: Record<Phase, { label: string; hue: Hue; icon: string; hint: string }> = {
  running: { get label() { return t("secondaryStatus.running"); }, hue: "blue", icon: "LoaderCircle", get hint() { return t("secondaryStatus.theAgentIsWorkingWithElapsed"); } },
  starting: { get label() { return t("secondaryStatus.starting"); }, hue: "sky", icon: "LoaderCircle", get hint() { return t("secondaryStatus.theSessionIsStarting"); } },
  approval: { get label() { return t("secondaryStatus.waitingForApproval"); }, hue: "amber", icon: "LampDesk", get hint() { return t("secondaryStatus.commandsFileChangesOrOtherPermission"); } },
  question: { get label() { return t("secondaryStatus.question"); }, hue: "violet", icon: "MessageCircleQuestion", get hint() { return t("secondaryStatus.theAgentHasAQuestionWith"); } },
  plan: { get label() { return t("secondaryStatus.planNeedsApproval"); }, hue: "amber", icon: "ClipboardList", get hint() { return t("secondaryStatus.theAgentHasAPlanReady"); } },
  error: { get label() { return t("secondaryStatus.error"); }, hue: "red", icon: "X", get hint() { return t("secondaryStatus.thisTurnFailedViewDetailsFor"); } },
  quota: { get label() { return t("secondaryStatus.quotaExhausted"); }, hue: "orange", icon: "BatteryWarning", get hint() { return t("secondaryStatus.thisTurnStoppedDueToA"); } },
  silent: { get label() { return t("secondaryStatus.emptyTurn"); }, hue: "amber", icon: "CircleDashed", get hint() { return t("secondaryStatus.thisTurnEndedWithoutTextTool"); } },
  unfinished: { get label() { return t("secondaryStatus.unfinished"); }, hue: "amber", icon: "CircleDotDashed", get hint() { return t("secondaryStatus.thisTurnStoppedAfterATool"); } },
  looping: { get label() { return t("secondaryStatus.looping"); }, hue: "orange", icon: "Repeat", get hint() { return t("secondaryStatus.loopingHint"); } },
  stuck: { get label() { return t("secondaryStatus.stuck"); }, hue: "amber", icon: "Hourglass", get hint() { return t("secondaryStatus.stuckHint"); } },
  unread: { get label() { return t("secondaryStatus.unread"); }, hue: "pink", icon: "FileChartColumn", get hint() { return t("secondaryStatus.theAgentFinishedThisTurnBut"); } },
  idle: { get label() { return t("secondaryStatus.waitingForReply"); }, hue: "violet", icon: "MessageCircleMore", get hint() { return t("secondaryStatus.theAgentSLastReplyAsks"); } },
  done: { get label() { return t("secondaryStatus.completed"); }, hue: "green", icon: "Check", get hint() { return t("secondaryStatus.thisTurnIsCompleteAndYou"); } },
  snoozed: { get label() { return t("secondaryStatus.snoozed"); }, hue: "indigo", icon: "AlarmClock", get hint() { return t("secondaryStatus.theUnreadResultReminderIsSnoozed"); } },
  quiet: { get label() { return t("secondaryStatus.idle"); }, hue: "muted", icon: "CirclePause", get hint() { return t("secondaryStatus.theAgentStoppedButNoResult"); } },
  closed: { get label() { return t("secondaryStatus.closed"); }, hue: "muted", icon: "Moon", get hint() { return t("secondaryStatus.theSessionIsClosed"); } },
  canceled: { get label() { return t("secondaryStatus.canceled"); }, hue: "muted", icon: "CircleSlash", get hint() { return t("secondaryStatus.thisTurnWasCanceled"); } },
};
export const phaseOrder: readonly Phase[] = ["running", "looping", "stuck", "starting", "approval", "question", "plan", "error", "quota", "silent", "unfinished", "unread", "idle", "done", "snoozed", "quiet", "closed", "canceled"];
/** Phases that want attention or are working right now; they get weight and a tinted row. */
export const activePhases: ReadonlySet<Phase> = new Set(["approval", "question", "plan", "error", "quota", "silent", "unfinished", "looping", "stuck", "running", "starting", "unread", "idle"]);
/** Loud phases: a solid pill and a tinted row. */
export const loudPhases: ReadonlySet<Phase> = new Set(["approval", "question", "plan", "error", "quota", "unread", "looping"]);
/** Phases where archiving is allowed: the turn is over and nothing is being waited on. Dead ends (报错/配额/空轮次/未完成)
 * and unviewed results are in too — the hover 归档 receipts first (markReadCore), then archives, so nothing is swallowed.
 * Live ones (running/starting/approval/question/plan/idle/looping/stuck) stay excluded. */
export const archivePhases: ReadonlySet<Phase> = new Set(["done", "quiet", "canceled", "closed", "snoozed", "unread", "error", "quota", "silent", "unfinished"]);

/** A session's phase (shared/attention.ts `sessionPhase`: the rules 待我处理 and the sidebar badge use). */
export function phaseOf(agent: AgentRecord, snoozed = false): Phase {
  return sessionPhase(agent, snoozed);
}

const aliases: Record<"run" | "warn" | "fail" | "ok", PaletteHue> = { run: "blue", warn: "amber", fail: "red", ok: "green" };
/** Kit palette colour: `mark` for glyphs, bars and edges; `text` for coloured labels, counts and timers (≥ 4.5:1). */
export function hueColor(theme: PluginTheme, hue: Hue, use: "mark" | "text" = "mark"): string {
  if (hue === "muted") return theme.colors.foregroundMuted;
  return paletteHue(theme, hue in aliases ? aliases[hue as keyof typeof aliases] : hue as PaletteHue, use === "mark" ? "solid" : "text");
}
/** `#rrggbb` + alpha. Other color formats cannot be tinted and fall back to transparent. */
export function tint(color: string, alpha: number): string {
  return /^#[0-9a-f]{6}$/i.test(color) ? withAlpha(color, alpha) : "transparent";
}
export const tintAlpha = (theme: PluginTheme) => isDarkTheme(theme) ? 0.2 : 0.12;

/** Ring with a turning arc. */
export function Spinner({ size, color, slow = false, active = true }: { size: number; color: string; slow?: boolean; active?: boolean }) {
  const ring = size - 2, stroke = size >= 14 ? 2 : 1.5;
  const circle: ViewStyle = { position: "absolute", width: ring, height: ring, borderRadius: ring / 2, borderWidth: stroke };
  return <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
    <View style={[circle, { borderColor: tint(color, 0.28) }]} />
    <Spin size={ring} slow={slow} active={active}><View style={[circle, { borderColor: "transparent", borderTopColor: color, borderRightColor: color }]} /></Spin>
  </View>;
}

/** The status mark: spinner while live, otherwise a bare tinted Lucide icon (no disk). */
export function StatusGlyph({ theme, phase, size = 14, animate = true }: { theme: PluginTheme; phase: Phase; size?: number; animate?: boolean }) {
  const meta = phases[phase], color = hueColor(theme, meta.hue);
  const box: ViewStyle = { width: size, height: size, alignItems: "center", justifyContent: "center" };
  if (phase === "running" || phase === "starting") return <View style={box}><Spinner size={size} color={color} slow={phase === "starting"} active={animate} /></View>;
  return <View style={box}><Icon name={meta.icon} size={size} color={meta.hue === "muted" ? theme.colors.foregroundMuted : color} /></View>;
}

/** Short status label, e.g. 「待审批 2」「异常」「未读」: bare tinted text, no pill fill. */
export function PhasePill({ theme, hue, label, icon, solid: _solid = false }: { theme: PluginTheme; hue: Hue; label: string; icon?: string; solid?: boolean }) {
  const color = hue === "muted" ? theme.colors.foregroundMuted : hueColor(theme, hue, "text");
  const mark = hue === "muted" ? theme.colors.foregroundMuted : hueColor(theme, hue);
  return <View style={{ flexDirection: "row", alignItems: "center", gap: space.xxs + 1 }}>
    {icon ? <Icon name={icon} size={12} color={mark} /> : null}
    <Text numberOfLines={1} style={{ color, fontSize: fontSize.meta, lineHeight: 17, fontWeight: "500" }}>{label}</Text>
  </View>;
}
/** The status name beside a session glyph in lists. */
export function PhaseTag({ theme, phase, count }: { theme: PluginTheme; phase: Phase; count?: number }) {
  const meta = phases[phase];
  return <PhasePill theme={theme} hue={meta.hue} label={count && count > 1 ? `${meta.label} ${count}` : meta.label} />;
}

/** 3:07 / 1:02:45 */
export function clock(milliseconds: number): string {
  const total = Math.floor(Math.max(0, Number.isFinite(milliseconds) ? milliseconds : 0) / 1000);
  const hours = Math.floor(total / 3600), minutes = Math.floor(total / 60) % 60, seconds = total % 60, pad = (value: number) => String(value).padStart(2, "0");
  return hours ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`;
}
/** Elapsed time that ticks every second while the app is in the foreground; only this text re-renders. */
export function LiveTimer({ since, color, prefix = "", size = fontSize.meta }: { since: string; color: string; prefix?: string; size?: number }) {
  const foreground = useForeground();
  const [now, setNow] = useState(Date.now);
  useEffect(() => { if (!foreground) return; setNow(Date.now()); const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, [foreground]);
  return <Text numberOfLines={1} style={{ color, fontSize: size, fontWeight: "500", fontVariant: ["tabular-nums"] }}>{prefix}{clock(now - Date.parse(since))}</Text>;
}

/** 稍后处理的倒计时（剩余 mm:ss，每秒走表）；走到 0 返回空，页面自己的时钟在到期边界把卡片挪回待我处理。 */
export function SnoozeCountdown({ until, color, size = fontSize.meta }: { until: string; color: string; size?: number }) {
  const foreground = useForeground();
  const [now, setNow] = useState(Date.now);
  useEffect(() => { if (!foreground) return; setNow(Date.now()); const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, [foreground]);
  const left = Date.parse(until) - now;
  return <Text numberOfLines={1} style={{ color, fontSize: size, fontWeight: "500", fontVariant: ["tabular-nums"] }}>{left > 0 ? t("secondaryStatus.remaining", { value1: clock(left) }) : ""}</Text>;
}

/** A small dot that radiates while something is live (sync, pending approvals). */
export function LiveDot({ color, size = 7, live = true }: { color: string; size?: number; live?: boolean }) {
  return <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
    <Ping size={size} color={color} active={live} />
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color }} />
  </View>;
}

/** Quick-scope chip: checkbox marks the active filter; count keeps the phase colour. */
export function StatusChip({ theme, label, count, hue, icon: _icon, motion: _motion, selected, onPress }: {
  theme: PluginTheme; label: string; count?: number; hue: Hue; icon?: string; motion?: "spin" | "ping"; selected: boolean; onPress: () => void;
}) {
  const { colors } = theme, lit = (count ?? 0) > 0, mark = lit ? hueColor(theme, hue) : colors.foregroundMuted;
  const box = selected ? mark : colors.border;
  return <Pressable accessibilityRole="checkbox" accessibilityLabel={count === undefined ? label : `${label} ${count}`} accessibilityState={{ checked: selected }} {...aria({ pressed: selected })} onPress={onPress} hitSlop={{ top: 6, bottom: 6 }}
    style={state => ({ flexDirection: "row", alignItems: "center", gap: space.xs + 2, minHeight: control.sm, paddingHorizontal: 10, borderRadius: radius.sm, borderWidth: hairline,
      borderColor: colors.border, backgroundColor: selected ? colors.surface2 : (state as { hovered?: boolean }).hovered ? colors.surface1 : "transparent", opacity: state.pressed ? 0.8 : 1 })}>
    <View style={{ width: 14, height: 14, borderRadius: 3, borderWidth: hairline, borderColor: box, backgroundColor: selected ? mark : "transparent", alignItems: "center", justifyContent: "center" }}>
      {selected ? <Icon name="Check" size={10} color={colors.surface0} /> : null}
    </View>
    <Text numberOfLines={1} style={{ color: lit || selected ? colors.foreground : colors.foregroundMuted, fontSize: fontSize.small, fontWeight: selected ? "500" : "400" }}>{label}</Text>
    {count !== undefined ? <Text style={{ color: lit ? hueColor(theme, hue, "text") : colors.foregroundMuted, fontSize: fontSize.meta, fontWeight: lit ? "600" : "400", fontVariant: ["tabular-nums"] }}>{count}</Text> : null}
  </Pressable>;
}

/** Detail header status: the phase mark and name on a tinted pill, plus what matters about it right now. */
export function PhaseLine({ theme, agent, snoozed = false }: { theme: PluginTheme; agent: AgentRecord; snoozed?: boolean }) {
  const phase = phaseOf(agent, snoozed), meta = phases[phase], color = hueColor(theme, meta.hue), text = hueColor(theme, meta.hue, "text"), changes = useChangeCount(phase);
  const muted = meta.hue === "muted";
  const label = meta.label;
  const background = phase === "running" && !agent.activeTurnStartedAt ? agent.background : null;
  const detail: ReactNode = phase === "running" && agent.activeTurnStartedAt ? <LiveTimer since={agent.activeTurnStartedAt} color={text} prefix={t("secondaryStatus.runningFor")} size={fontSize.small} />
    : (phase === "looping" || phase === "stuck") && agent.issue ? phase === "looping" ? loopText(agent.issue) : t("secondaryIssueCard.since", { time: clockLabel(agent.issue.since) })
    : background ? background.since ? <LiveTimer since={background.since} color={text} prefix={t("secondaryStatus.backgroundSubtasksRunningFor")} size={fontSize.small} /> : t("secondaryStatus.backgroundSubtasksRunning", { value1: background.running })
    : phase === "approval" && agent.pendingPermissionCount > 0 ? t("secondaryStatus.requestsNeedYou", { count: agent.pendingPermissionCount })
    : phase === "question" ? agent.pendingPermissionCount > 1 ? t("secondaryStatus.questionsAwaitYourAnswer", { count: agent.pendingPermissionCount }) : t("secondaryStatus.waitingForYourAnswer")
    : phase === "plan" ? t("secondaryStatus.waitingForYourPlanApproval")
    : phase === "quota" ? agent.stop?.resetAt ? agent.stop.resetGuessed ? t("secondaryStatus.resetsAroundEstimated", { value1: clockLabel(agent.stop.resetAt) }) : t("secondaryStatus.resets", { value1: clockLabel(agent.stop.resetAt) }) : t("secondaryStatus.resetTimeUnknown")
    : phase === "silent" ? t("secondaryStatus.noOutputInThisTurn") : phase === "unfinished" ? agent.stop?.closedMidTurn ? t("secondaryStatus.stillRunningWhenPaseoClosed") : t("secondaryStatus.stoppedAfterAToolCall")
    : phase === "unread" ? t("secondaryStatus.aNewResultAwaitsYou") : phase === "snoozed" ? t("secondaryStatus.unreadReminderSnoozed") : phase === "done" ? null
    : phase === "idle" ? agent.lastActivityAt ? t("secondaryStatus.askingYou", { value1: relativeTime(agent.lastActivityAt) }) : t("secondaryStatus.askingYou2")
    : phase === "quiet" ? t("secondaryStatus.noResultRecordedForThisTurn") : null;
  return <View accessibilityLabel={readLabel(agent)} style={{ flexDirection: "row", alignItems: "center", alignSelf: "flex-start", gap: space.xs + 2, minHeight: 26 }}>
    <Pop count={changes} size={14}><StatusGlyph theme={theme} phase={phase} /></Pop>
    <Text numberOfLines={1} style={{ color: muted ? theme.colors.foreground : text, fontSize: fontSize.small, fontWeight: "500" }}>{label}</Text>
    {detail !== null ? <Text style={{ color: muted ? theme.colors.foregroundMuted : text, fontSize: fontSize.small, opacity: 0.8 }}>·</Text> : null}
    {typeof detail === "string" ? <Text numberOfLines={1} style={{ color: muted ? theme.colors.foregroundMuted : text, fontSize: fontSize.small }}>{detail}</Text> : detail}
  </View>;
}

/** Lifecycle events share the session marks: started runs blue, finished green, failed red, approvals amber. */
export const eventLooks: Record<TelemetryEvent["type"], { icon: string; hue: Hue }> = {
  created: { icon: "Plus", hue: "cyan" }, turn_started: { icon: "Play", hue: "blue" }, turn_completed: { icon: "CircleCheck", hue: "green" }, turn_failed: { icon: "CircleX", hue: "red" },
  turn_canceled: { icon: "CircleSlash", hue: "muted" }, permission_requested: { icon: "Hand", hue: "amber" }, permission_resolved: { icon: "ShieldCheck", hue: "teal" }, archived: { icon: "Archive", hue: "muted" },
};
export function EventGlyph({ theme, type, size = 16 }: { theme: PluginTheme; type: TelemetryEvent["type"]; size?: number }) {
  const look = eventLooks[type];
  return <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}><Icon name={look.icon} size={size} color={hueColor(theme, look.hue)} /></View>;
}

/** The four workflow lanes above the phase marks: the legend teaches the board, not just the colors. */
export function LaneLegend({ theme }: { theme: PluginTheme }) {
  const lanes: Array<[string, string]> = [
    [t("secondarySessionList.running"), t("coreDashboard.laneRunningHint")],
    [t("secondarySessionList.needsYou"), t("coreDashboard.laneAttentionHint")],
    [t("secondarySessionList.recent"), t("coreDashboard.laneHoldingHint")],
    [t("coreDashboard.archivedTab"), t("coreDashboard.laneArchiveHint")],
  ];
  return <View style={{ gap: space.xs }}>
    <Text style={{ color: theme.colors.foregroundMuted, fontSize: fontSize.meta, fontWeight: "500" }}>{t("coreDashboard.lanesTitle")}</Text>
    <Text style={{ color: theme.colors.foregroundMuted, fontSize: fontSize.small, lineHeight: 19 }}>{t("coreDashboard.lanesHint")}</Text>
    {lanes.map(([name, hint]) => <View key={name} style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "flex-start", gap: space.md, minHeight: 28 }}>
      <View style={{ width: 76 }}><Text style={{ color: theme.colors.foreground, fontSize: fontSize.small, fontWeight: "600" }}>{name}</Text></View>
      <Text style={{ flexGrow: 1, flexShrink: 1, flexBasis: 120, color: theme.colors.foregroundMuted, fontSize: fontSize.small, lineHeight: 19 }}>{hint}</Text>
    </View>)}
  </View>;
}

/** Every state with its mark and meaning, for the 状态图例 sheet. */
export function PhaseLegend({ theme }: { theme: PluginTheme }) {
  return <View style={{ gap: space.xs }}>
    {phaseOrder.map(phase => <View key={phase} style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "flex-start", gap: space.md, minHeight: 36 }}>
      <StatusGlyph theme={theme} phase={phase} size={14} />
      <View style={{ width: 76 }}><PhaseTag theme={theme} phase={phase} /></View>
      <Text style={{ flexGrow: 1, flexShrink: 1, flexBasis: 120, color: theme.colors.foregroundMuted, fontSize: fontSize.small, lineHeight: 19 }}>{phases[phase].hint}</Text>
    </View>)}
  </View>;
}

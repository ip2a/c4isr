import { useEffect, useRef } from "react";
import { useI18n } from "./i18n-client";
import { t } from "../shared/text";
import { Platform, StyleSheet, Text, View, type TextStyle } from "react-native";
import type { PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { Icon } from "@getpaseo/plugin/client/react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { SidebarStatusRing } from "./sidebar-ring";
import { attentionCount, useAttentionStore, useAttentionView, type AttentionStores } from "./use-attention";
import { useAgentActivity } from "./use-agent-activity";
import { bindOpenShortcut } from "./open-shortcut";
import { useSettings } from "@getpaseo/plugin/client";
import { DISPLAY_DEFAULTS, displaySettings } from "../shared/display-settings";
import { PRESET_BADGES, presetFor, type PaletteChoice } from "../shared/palette-choice";

// The eager sidebar owns only these few shades (vivid, or the chosen preset's), never the full UI kit or the preset tables.
function luminance(color: string): number | null {
  const hex = color.replace(/^#/, "");
  if (!/^(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(hex)) return null;
  const full = hex.length === 3 ? hex.split("").map(c => c + c).join("") : hex;
  const rgb = [0, 2, 4].map(index => { const value = parseInt(full.slice(index, index + 2), 16) / 255; return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * rgb[0]! + 0.7152 * rgb[1]! + 0.0722 * rgb[2]!;
}
function darkTheme(theme: PluginTheme) {
  const value = luminance(theme.colors.surface0);
  return value !== null && value < Math.sqrt(0.0525) - 0.05;
}
const hueColor = (theme: PluginTheme, hue: "red" | "amber" | "blue", text = false) => darkTheme(theme) ? hue === "red" ? "#FB7185" : hue === "amber" ? "#FBBF24" : "#60A5FA" : hue === "red" ? text ? "#BE123C" : "#F43F5E" : hue === "amber" ? text ? "#B45309" : "#D97706" : "#2563EB";
/**
 * The colour choice the last ready read gave, so a badge does not flash vivid while the setting loads. The sidebar keeps
 * its own copy: client/display-settings.tsx has one too, but importing it would pull the kit and the palettes into the
 * resident bundle.
 */
let lastChoice: PaletteChoice = DISPLAY_DEFAULTS.palette;
/** Badge colours for the display setting's palette: the vivid shades with white digits, or the theme's or the preset's with digits that read. */
function useBadgeColors(theme: PluginTheme) {
  const settings = useSettings(displaySettings);
  if (settings.status === "ready") lastChoice = settings.values.palette;
  return badgeColors(theme, lastChoice);
}
const isHex = (color: string) => /^#[0-9a-f]{6}$/i.test(color);
/**
 * The badge and ring colours for one choice. Every one is `#rrggbb`, so a shade can take an alpha. `theme` keeps the
 * theme's own warning and danger colours when every colour its palette would be built from is `#rrggbb`.
 */
export function badgeColors(theme: PluginTheme, choice: PaletteChoice) {
  const c = theme.colors, preset = presetFor(choice), dark = darkTheme(theme), white = luminance("#ffffff")!;
  const ink = (fill: string) => { const value = luminance(fill) ?? 0; return (white + 0.05) / (value + 0.05) >= 4.5 ? "#ffffff" : dark ? c.surface0 : c.foreground; };
  if (choice === "theme" && [c.statusSuccess, c.statusWarning, c.statusDanger, c.surface0, c.surface1, c.surface2].every(isHex))
    return { amber: c.statusWarning, red: c.statusDanger, redText: c.statusDanger, blue: c.statusSuccess, ink };
  if (!preset) return { amber: hueColor(theme, "amber"), red: hueColor(theme, "red"), redText: hueColor(theme, "red", true), blue: hueColor(theme, "blue"), ink: (_fill: string) => "#ffffff" };
  const [amber, red, redText] = PRESET_BADGES[preset][dark ? "dark" : "light"];
  // The running ring has no fixed shade of its own in the presets: it keeps the vivid blue, the only one every set parts from.
  return { amber, red, redText, blue: hueColor(theme, "blue"), ink };
}


// Same shell as the board's status chips (border + quiet fill): icon + number, no label text.
const badgeStyle = { flexDirection: "row" as const, alignItems: "center" as const, gap: 6, minHeight: 28, paddingHorizontal: 10, borderRadius: 6, borderWidth: Platform.OS === "web" ? 1 : StyleSheet.hairlineWidth } as const;
const numberStyle: TextStyle = { fontSize: 12, fontWeight: "600", fontVariant: ["tabular-nums"] };

/**
 * 「C4ISR」 in the sidebar with the host's two counts (opus-B1, the tasks board's sidebar style): 需要处理 a hollow amber
 * ring (red when something failed or hit a limit) and 执行中 a turning blue ring beside it, plain numbers, no chip, so
 * nothing reads as a button. The numbers are honest: none until the server has read the directory, none after a failed or
 * old read, 「N+」 when the directory was too large to read whole. The row opens the panel.
 */
export function ObservatorySidebarItem({ theme, host, currentScreen, openScreen, stores }: PluginSidebarItemProps & { stores: AttentionStores }) {
  useI18n();
  const store = useAttentionStore(stores, host.id), view = useAttentionView(store);
  // While the page is open its directory observation reports changes; the badge follows them at once.
  // 1s debounce (default 3s): the badge is the sidebar's first impression; the RPC short-circuits on an unchanged revision.
  useAgentActivity(() => { void store.refresh(); }, 1_000);
  // 全局「打开面板」快捷键（better-paseo bindTasksShortcut 移植）：侧栏项常驻挂载所以绑在这；ref 保回调最新。
  const openRef = useRef<() => void>(() => {});
  // web 上松开宿主焦点（打开前焦点常停在侧栏按钮/宿主输入框上）：看板键盘域对非 body 的可聚焦元素整体让路
  //（dashboard.tsx），不 blur 的话快捷键/点击打开后方向键全死。原生无 document，空操作。
  openRef.current = () => {
    if (Platform.OS === "web") (globalThis as { document?: { activeElement?: { blur?(): void } } }).document?.activeElement?.blur?.();
    void store.refresh(); openScreen({ screenId: "observatory" });
  };
  useEffect(() => bindOpenShortcut(() => openRef.current()), []);
  const count = attentionCount(view), state = view.state;
  const live = view.foreground !== false;
  // The counts share one gate: shown only while the last read is good, so 执行中 never shows stale either.
  const waiting = count && count.value > 0, running = count ? state?.running ?? 0 : 0;
  const badge = useBadgeColors(theme), loud = !!state?.loud, waitColor = loud ? badge.red : badge.amber, runColor = badge.blue;
  const attention = waiting ? <View accessibilityLabel={t("boot.secondaryNeedYouViewAgents", { count: count.label })} style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
    <SidebarStatusRing color={waitColor} />
    <Text style={{ ...numberStyle, color: badge.ink(waitColor) === "#ffffff" ? badge.redText : waitColor }}>{count.label}</Text>
  </View> : null;
  const executing = running > 0 ? <View accessibilityLabel={t("boot.secondaryRunningAgents", { count: running })} style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
    <SidebarStatusRing color={runColor} running active={live} />
    <Text style={{ ...numberStyle, fontWeight: "400", color: theme.colors.foregroundMuted }}>{running}</Text>
  </View> : null;
  const trailing = attention || executing ? <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>{attention}{executing}</View> : null;
  return <SidebarRow label={t("boot.screenTitle")} icon="Ship" active={currentScreen?.screenId === "observatory"} onPress={() => { void store.refresh(); openScreen({ screenId: "observatory" }); }} trailing={trailing} />;
}

/** 「定时运行」 with the failed runs of the last 24 hours (heartbeats apart), red; nothing when none or unknown. */
export function ScheduleSidebarItem({ theme, host, currentScreen, openScreen, stores }: PluginSidebarItemProps & { stores: AttentionStores }) {
  useI18n();
  const store = useAttentionStore(stores, host.id), view = useAttentionView(store), badge = useBadgeColors(theme);
  const failures = attentionCount(view) ? view.state?.scheduleFailures ?? 0 : 0;
  const trailing = failures > 0 ? <View accessibilityLabel={t("boot.secondaryScheduledRunsFailedInTheLast", { count: failures })} style={{ ...badgeStyle, borderColor: theme.colors.border, backgroundColor: "transparent" }}>
    <Icon name="CalendarClock" size={12} color={badge.red} />
    <Text style={{ ...numberStyle, color: badge.redText }}>{failures}</Text>
  </View> : null;
  return <SidebarRow label={t("boot.schedulesTitle")} icon="CalendarClock" active={currentScreen?.screenId === "schedule-runs"} onPress={() => openScreen({ screenId: "schedule-runs" })} trailing={trailing} />;
}

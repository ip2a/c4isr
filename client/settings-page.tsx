import { t } from "../shared/text";
import { useState, type ReactNode } from "react";
import { Text, View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { ScrollView } from "@getpaseo/plugin/client/react-native";
import { SettingsCard, SettingsSection } from "@getpaseo/plugin/client/ui";
import { fontSize, space } from "./kit";
import { Switch } from "./ui";
import { LanguageSettings } from "./language-settings";
import { ChimeAlertsSection, SidebarLabelsSection } from "./alert-settings";
import { RecapSettingsSection } from "./recap-settings";
import { HabitPreferencesSection, TagManagerSection } from "./habits-settings";
import { TitleSettingsSection } from "./title-settings";
import { BoardPreview } from "./settings-preview";
import { OpenShortcutSection } from "./shortcut-settings";

/**
 * 设置 tab (顶栏): 卡片网格，better-paseo 式整页。通栏只有预览和两张 AI 卡（标题提示词编辑、小结 runner 选择）；
 * 其余两两一行——语言+观测台开关、使用习惯+提示音、标签管理+侧栏标签。窄屏全单列，预览置顶。
 * 同一组设置只此一个组件：观测台「设置」tab 和宿主设置页（language-screen.tsx，含预览）渲染的都是它；
 * 观测台两个开关不是 host 设置，是调用方传下来的 props（数据走 observatory.preferences，host-wide）。
 */
export function SettingsPage({ theme, childCompletions, backgroundWorkspaces, ready, onChildCompletions, onBackgroundWorkspaces }: {
  theme: PluginTheme;
  /** Host-wide counting switch (子 Agent 完成计入需要处理) and directory switch (显示后台工作区). */
  childCompletions: boolean; backgroundWorkspaces: boolean; ready: boolean;
  onChildCompletions: (value: boolean) => void; onBackgroundWorkspaces: (value: boolean) => void;
}) {
  const { colors } = theme;
  const [pageWidth, setPageWidth] = useState(0);
  const wide = pageWidth >= 1020;
  const switchRow = (title: string, hint: string, label: string, value: boolean, onChange: (value: boolean) => void) =>
    <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: colors.foreground, fontSize: fontSize.body, fontWeight: "500" }}>{title}</Text>
        <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta, lineHeight: 17 }}>{hint}</Text>
      </View>
      <Switch theme={theme} label={label} value={value} disabled={!ready} onChange={onChange} />
    </View>;
  const displayCard = <SettingsSection title={t("coreDashboard.displayTitle")}>
    <SettingsCard>
      {switchRow(t("coreDashboard.countCompletedSubagentsAsNeedsAttention"), t("coreDashboard.offByDefaultTheParentAgentAlready"),
        t("coreDashboard.countCompletedSubagentsAsNeedingAttention"), childCompletions, onChildCompletions)}
      {switchRow(t("coreDashboard.showAgentsInBackgroundWorkspaces"), t("coreDashboard.offByDefaultLikePaseoBackgroundWorkspaces"),
        t("coreDashboard.showAgentsInBackgroundWorkspaces"), backgroundWorkspaces, onBackgroundWorkspaces)}
    </SettingsCard>
  </SettingsSection>;
  // 宽屏一行两卡（flex:1 半宽，矮的那张不被拉高）；窄屏退化为上下排。卡片高度参差是内容决定的，顶对齐。
  const row = (a: ReactNode, b: ReactNode) => wide
    ? <View style={{ flexDirection: "row", alignItems: "flex-start", gap: space.md }}>
      <View style={{ flex: 1, minWidth: 0 }}>{a}</View>
      <View style={{ flex: 1, minWidth: 0 }}>{b}</View>
    </View>
    : <View style={{ gap: space.md }}>{a}{b}</View>;
  // 宽屏按视口（ScrollView 本体）判，不能量内容容器——它被 maxWidth 夹着，永远量不出宽。
  return <ScrollView onLayout={event => setPageWidth(Math.round(event.nativeEvent.layout.width))} style={{ flex: 1, minHeight: 0 }} contentContainerStyle={{ padding: space.lg, gap: space.md, paddingBottom: space.xxl, maxWidth: wide ? 1160 : 720, width: "100%", alignSelf: "center" }}>
    <BoardPreview theme={theme} />
    <TitleSettingsSection theme={theme} />
    <RecapSettingsSection theme={theme} />
    {row(<LanguageSettings />, displayCard)}
    {row(<HabitPreferencesSection theme={theme} />, <ChimeAlertsSection theme={theme} />)}
    {row(<TagManagerSection theme={theme} />, <SidebarLabelsSection theme={theme} />)}
    {row(<OpenShortcutSection theme={theme} />, null)}
  </ScrollView>;
}

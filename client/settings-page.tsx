import { t } from "../shared/text";
import { Text, View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { ScrollView } from "@getpaseo/plugin/client/react-native";
import { fontSize, isDarkTheme, space } from "./kit";
import { Switch } from "./ui";
import { LanguageSettings } from "./language-settings";
import { AlertSettingsSections } from "./alert-settings";
import { RecapSettingsSection } from "./recap-settings";
import { HabitSettingsSection } from "./habits-settings";

/**
 * 设置 tab (顶栏): the former 观测设置 sheet as a standing page. 同一组设置只此一处；语言 / 使用习惯（含
 * 「最近」列布局）/ 每轮小结 / 计数开关 / 提醒。
 */
export function SettingsPage({ theme, childCompletions, backgroundWorkspaces, ready, onChildCompletions, onBackgroundWorkspaces }: {
  theme: PluginTheme;
  /** Host-wide counting switch (子 Agent 完成计入需要处理) and directory switch (显示后台工作区). */
  childCompletions: boolean; backgroundWorkspaces: boolean; ready: boolean;
  onChildCompletions: (value: boolean) => void; onBackgroundWorkspaces: (value: boolean) => void;
}) {
  const { colors } = theme;
  const switchRow = (title: string, hint: string, label: string, value: boolean, onChange: (value: boolean) => void) =>
    <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: colors.foreground, fontSize: fontSize.body, fontWeight: "500" }}>{title}</Text>
        <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta, lineHeight: 17 }}>{hint}</Text>
      </View>
      <Switch theme={theme} label={label} value={value} disabled={!ready} onChange={onChange} />
    </View>;
  return <ScrollView style={{ flex: 1, minHeight: 0 }} contentContainerStyle={{ padding: space.lg, gap: space.md, paddingBottom: space.xxl, maxWidth: 720, width: "100%", alignSelf: "center" }}>
    <LanguageSettings />
    <HabitSettingsSection theme={theme} />
    <RecapSettingsSection theme={theme} />
    {switchRow(t("coreDashboard.countCompletedSubagentsAsNeedsAttention"), t("coreDashboard.offByDefaultTheParentAgentAlready"),
      t("coreDashboard.countCompletedSubagentsAsNeedingAttention"), childCompletions, onChildCompletions)}
    {switchRow(t("coreDashboard.showAgentsInBackgroundWorkspaces"), t("coreDashboard.offByDefaultLikePaseoBackgroundWorkspaces"),
      t("coreDashboard.showAgentsInBackgroundWorkspaces"), backgroundWorkspaces, onBackgroundWorkspaces)}
    <AlertSettingsSections theme={theme} />
  </ScrollView>;
}

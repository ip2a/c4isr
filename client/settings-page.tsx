import { t } from "../shared/text";
import { useState } from "react";
import { Text, View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { ScrollView } from "@getpaseo/plugin/client/react-native";
import { fontSize, space } from "./kit";
import { Switch } from "./ui";
import { LanguageSettings } from "./language-settings";
import { AlertSettingsSections } from "./alert-settings";
import { RecapSettingsSection } from "./recap-settings";
import { HabitSettingsSection } from "./habits-settings";
import { TitleSettingsSection } from "./title-settings";
import { BoardPreview } from "./settings-preview";

/**
 * 设置 tab (顶栏): the former 观测设置 sheet as a standing page. 同一组设置只此一处；语言 / 使用习惯（含
 * 「最近」列布局）/ 每轮小结 / 计数开关 / 提醒。better-paseo 式宽页：≥1020px 预览挪到右侧栏（真组件假数据），
 * 窄屏时预览置顶，其余照旧单列。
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
  const sections = <>
    <LanguageSettings />
    <HabitSettingsSection theme={theme} />
    <TitleSettingsSection theme={theme} />
    <RecapSettingsSection theme={theme} />
    {switchRow(t("coreDashboard.countCompletedSubagentsAsNeedsAttention"), t("coreDashboard.offByDefaultTheParentAgentAlready"),
      t("coreDashboard.countCompletedSubagentsAsNeedingAttention"), childCompletions, onChildCompletions)}
    {switchRow(t("coreDashboard.showAgentsInBackgroundWorkspaces"), t("coreDashboard.offByDefaultLikePaseoBackgroundWorkspaces"),
      t("coreDashboard.showAgentsInBackgroundWorkspaces"), backgroundWorkspaces, onBackgroundWorkspaces)}
    <AlertSettingsSections theme={theme} />
  </>;
  // 宽屏按视口（ScrollView 本体）判，不能量内容容器——它被 maxWidth 夹着，永远量不出宽。
  return <ScrollView onLayout={event => setPageWidth(Math.round(event.nativeEvent.layout.width))} style={{ flex: 1, minHeight: 0 }} contentContainerStyle={{ padding: space.lg, gap: space.md, paddingBottom: space.xxl, maxWidth: wide ? 1160 : 720, width: "100%", alignSelf: "center" }}>
    {wide
      ? <View style={{ flexDirection: "row", gap: space.lg, alignItems: "flex-start" }}>
        <View style={{ flex: 1, minHeight: 0, gap: space.md }}>{sections}</View>
        <View style={{ width: 680 }}><BoardPreview theme={theme} /></View>
      </View>
      : <><BoardPreview theme={theme} /><View style={{ gap: space.md }}>{sections}</View></>}
  </ScrollView>;
}

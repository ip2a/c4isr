import { t } from "../shared/text";
import { useState, type ReactNode } from "react";
import { View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { useSettings } from "@getpaseo/plugin/client";
import { ScrollView } from "@getpaseo/plugin/client/react-native";
import { SettingsCard, SettingsSection, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import { Button, space } from "./kit";
import { LanguageSettings } from "./language-settings";
import { ChimeAlertsSection, SidebarLabelsSection } from "./alert-settings";
import { RecapSettingsSection } from "./recap-settings";
import { HabitPreferencesSection, TagManagerSection } from "./habits-settings";
import { TitleSettingsSection } from "./title-settings";
import { OpenShortcutSection } from "./shortcut-settings";
import { HomeWidgetsSection } from "./home-widgets";
import { HeroChipsSection } from "./hero-chips";
import { DisplaySettingsSection } from "./display-settings";
import { alertSettings } from "../shared/alerts";
import { habitsSettings } from "../shared/habits";
import { languageSettings } from "../shared/i18n-settings";
import { displaySettings } from "../shared/display-settings";
import { recapSettings } from "../shared/recap";
import { TITLE_GENERATION_SETTINGS } from "../shared/title-generation";
import { setDeviceMuted } from "./chime-device";
import { useI18n } from "./i18n-client";

/**
 * 设置 tab (顶栏): 卡片网格。通栏两张 AI 卡（标题提示词、小结 runner）；其余两两一行——
 * 语言+观测台开关、使用习惯+提示音、标签管理+侧栏标签。窄屏全单列。
 * 同一组设置只此一个组件：观测台「设置」tab 和宿主设置页（language-screen.tsx）渲染的都是它；
 * 观测台两个开关不是 host 设置，是调用方传下来的 props（数据走 observatory.preferences，host-wide）。
 * 表单外壳一律宿主 SettingsSection / SettingsCard / SettingsSwitch，不手写卡片。
 */
export function SettingsPage({ theme, childCompletions, backgroundWorkspaces, ready, onChildCompletions, onBackgroundWorkspaces }: {
  theme: PluginTheme;
  /** Host-wide counting switch (子 Agent 完成计入需要处理) and directory switch (显示后台工作区). */
  childCompletions: boolean; backgroundWorkspaces: boolean; ready: boolean;
  onChildCompletions: (value: boolean) => void; onBackgroundWorkspaces: (value: boolean) => void;
}) {
  const [pageWidth, setPageWidth] = useState(0);
  const wide = pageWidth >= 1020;
  const displayCard = <SettingsSection title={t("coreDashboard.displayTitle")}>
    <SettingsCard>
      <SettingsSwitch label={t("coreDashboard.countCompletedSubagentsAsNeedsAttention")} hint={t("coreDashboard.offByDefaultTheParentAgentAlready")}
        value={childCompletions} disabled={!ready} onValueChange={onChildCompletions} />
      <SettingsSwitch label={t("coreDashboard.showAgentsInBackgroundWorkspaces")} hint={t("coreDashboard.offByDefaultLikePaseoBackgroundWorkspaces")}
        value={backgroundWorkspaces} disabled={!ready} onValueChange={onBackgroundWorkspaces} />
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
    <TitleSettingsSection theme={theme} />
    <RecapSettingsSection theme={theme} />
    {row(<LanguageSettings />, displayCard)}
    {row(<HabitPreferencesSection theme={theme} />, <ChimeAlertsSection theme={theme} />)}
    {row(<TagManagerSection theme={theme} />, <SidebarLabelsSection theme={theme} />)}
    {row(<OpenShortcutSection theme={theme} />, <HomeWidgetsSection theme={theme} />)}
    {row(<DisplaySettingsSection theme={theme} />, <HeroChipsSection theme={theme} />)}
    <ResetAllSection theme={theme} />
  </ScrollView>;
}

/**
 * 一键恢复默认（设置页底部）：host 设置五份（习惯/提醒/标题生成/小结/语言）逐份 `settings.reset()`（SDK 原生），
 * 设备级项（两个快捷键组合、本机静音、泳道折叠）清 localStorage，然后整页重载——语言与设备态在挂载时读，重载保证全部显示真实值。
 * 观测台两个开关走 preferences 快照，重载后随快照回落。确认框明说语言也会回到跟随系统。
 */
function ResetAllSection({ theme }: { theme: PluginTheme }) {
  useI18n();
  const stores = [useSettings(habitsSettings), useSettings(alertSettings), useSettings(TITLE_GENERATION_SETTINGS), useSettings(recapSettings), useSettings(languageSettings), useSettings(displaySettings)];
  const [busy, setBusy] = useState(false);
  const resetAll = () => {
    const ask = (globalThis as { confirm?: (message: string) => boolean }).confirm;
    if (ask && !ask(t("settingsReset.confirm"))) return;
    setBusy(true);
    void Promise.all(stores.map(store => store.status === "ready" ? store.reset() : Promise.resolve(true)))
      .then(answers => {
        if (!answers.every(Boolean)) throw new Error("reset failed");
        setDeviceMuted(false);
        const storage = (globalThis as { localStorage?: { removeItem(name: string): void } }).localStorage;
        for (const key of ["c4isr.open-shortcut", "c4isr.open-agent-shortcut", "c4isr.folded-columns"]) { try { storage?.removeItem(key); } catch { /* storage refused */ } }
        (globalThis as { location?: { reload(): void } }).location?.reload();
      })
      .catch(() => setBusy(false));
  };
  return <SettingsSection title={t("settingsReset.title")} info={t("settingsReset.hint")}>
    <SettingsCard>
      <Button theme={theme} variant="secondary" tone="danger" label={t("settingsReset.button")} disabled={busy} busy={busy} onPress={resetAll} />
    </SettingsCard>
  </SettingsSection>;
}

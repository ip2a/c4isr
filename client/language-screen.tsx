import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/react-native";
import { SettingsPage } from "./settings-page";
import { useViewPreferences } from "./use-view-preferences";
import { defaultObservatorySettings } from "../shared/preferences";
import { t } from "../shared/text";

/**
 * Paseo 设置 → 插件管理 → C4ISR: the plugin's own settings page, verbatim — same component, same stores, preview included.
 * The 2 observatory switches ride the same `observatory.preferences` store as the dashboard's settings tab (settings are
 * host-wide on the server, so this view bucket's key only affects which view's fields come along for the ride).
 */
export function LanguageScreen({ theme, host }: PluginSurfaceProps) {
  const preferences = useViewPreferences(`${host.id}:global:overview`);
  const settings = preferences.snapshot?.settings ?? defaultObservatorySettings;
  const toast = useToast();
  const save = (patch: { childCompletions?: boolean; backgroundWorkspaces?: boolean }) => {
    void preferences.mutate({ settings: patch }).catch(() => toast.error(t("coreDashboard.settingsWereNotSavedTryAgain")));
  };
  return <SettingsPage theme={theme} childCompletions={settings.childCompletions} backgroundWorkspaces={settings.backgroundWorkspaces === true} ready={preferences.ready}
    onChildCompletions={childCompletions => save({ childCompletions })} onBackgroundWorkspaces={backgroundWorkspaces => save({ backgroundWorkspaces })} />;
}

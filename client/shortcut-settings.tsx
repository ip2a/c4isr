import { useEffect, useState } from "react";
import { Platform, Text, View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { SettingsCard, SettingsRow, SettingsSection } from "@getpaseo/plugin/client/ui";
import { t } from "../shared/text";
import { useI18n } from "./i18n-client";
import { Button, fontSize, space } from "./kit";
import { captureShortcut } from "./open-shortcut";
import { DEFAULT_OPEN_SHORTCUT, isShortcutMac, readOpenShortcut, shortcutFromEvent, shortcutLabel, writeOpenShortcut, type ShortcutInput } from "./shortcut-model";

/** 本项目 tsconfig 无 DOM lib，手写用到的最小窗口类型（房子风格）。 */
interface DomWindow {
  addEventListener(type: "blur", listener: () => void): void;
  removeEventListener(type: "blur", listener: () => void): void;
}
const domWindow = (): DomWindow | null => (globalThis as { window?: DomWindow }).window ?? null;

/**
 * 「打开面板」快捷键的设置行（better-paseo open-shortcut 录制式移植）：点录制收一个新组合键
 * （Esc 取消、窗口失焦取消、按住不算），或清除（禁用）、恢复默认。设备级（localStorage），仅 web。
 */
export function OpenShortcutSection({ theme }: { theme: PluginTheme }) {
  useI18n();
  const [value, setValue] = useState(readOpenShortcut);
  const [recording, setRecording] = useState(false);
  const mac = isShortcutMac();
  useEffect(() => {
    if (!recording) return;
    const target = domWindow();
    if (!target) return;
    const stop = captureShortcut((event: ShortcutInput & { repeat: boolean }) => {
      if (event.repeat) return;
      if (event.code === "Escape") return setRecording(false);
      const shortcut = shortcutFromEvent(event, mac);
      if (!shortcut) return;
      setRecording(false);
      writeOpenShortcut(shortcut);
      setValue(shortcut);
    });
    const cancel = () => setRecording(false);
    target.addEventListener("blur", cancel);
    return () => { stop(); target.removeEventListener("blur", cancel); };
  }, [recording, mac]);
  // 原生端没有全局键盘：整段不渲染。
  if (Platform.OS !== "web") return null;
  return <SettingsSection title={t("shortcutSettings.title")}>
    <SettingsCard>
      <SettingsRow label={t("shortcutSettings.rowTitle")} hint={recording ? t("shortcutSettings.recording") : t("shortcutSettings.hint")}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.sm }}>
          <Text testID="open-shortcut" accessibilityLiveRegion="polite" style={{ color: theme.colors.foreground, fontSize: fontSize.body, fontWeight: "500", fontVariant: ["tabular-nums"] as const }}>
            {value ? shortcutLabel(value, mac) : t("shortcutSettings.none")}
          </Text>
          <Button theme={theme} size="sm" tone="sky" label={recording ? t("shortcutSettings.cancel") : t("shortcutSettings.record")} testID="open-shortcut-record"
            onPress={() => setRecording(!recording)} />
          {!recording ? <>
            <Button theme={theme} size="sm" label={t("shortcutSettings.clear")} disabled={value === null}
              onPress={() => { writeOpenShortcut(null); setValue(null); }} />
            <Button theme={theme} size="sm" label={t("shortcutSettings.reset")} disabled={value === DEFAULT_OPEN_SHORTCUT}
              onPress={() => { writeOpenShortcut(DEFAULT_OPEN_SHORTCUT); setValue(DEFAULT_OPEN_SHORTCUT); }} />
          </> : null}
        </View>
      </SettingsRow>
    </SettingsCard>
  </SettingsSection>;
}

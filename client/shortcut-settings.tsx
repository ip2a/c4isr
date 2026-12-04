import { useEffect, useRef, useState } from "react";
import { Platform, Text, View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { SettingsCard, SettingsRow, SettingsSection } from "@getpaseo/plugin/client/ui";
import { t } from "../shared/text";
import { useI18n } from "./i18n-client";
import { Button, fontSize, space } from "./kit";
import { captureShortcut } from "./open-shortcut";
import { DEFAULT_OPEN_AGENT_SHORTCUT, DEFAULT_OPEN_SHORTCUT, isShortcutMac, readOpenAgentShortcut, readOpenShortcut, shortcutFromEvent, shortcutLabel, writeOpenAgentShortcut, writeOpenShortcut, type ShortcutInput } from "./shortcut-model";

/** 本项目 tsconfig 无 DOM lib，手写用到的最小窗口类型（房子风格）。 */
interface DomWindow {
  addEventListener(type: "blur", listener: () => void): void;
  removeEventListener(type: "blur", listener: () => void): void;
}
const domWindow = (): DomWindow | null => (globalThis as { window?: DomWindow }).window ?? null;

/**
 * 录制式快捷键行（better-paseo open-shortcut 移植，一节两行共用）：点录制收一个新组合键
 * （Esc 取消、窗口失焦取消、按住不算），或清除（禁用）、恢复默认。设备级（localStorage），仅 web。
 * `requireModifier` 跟随语义：全局面板键必须带修饰键（否则会吃打字）；看板会话键允许裸键（输入框一律让路）。
 */
function ShortcutRow({ theme, label, hint, value, defaultValue, requireModifier, save }: {
  theme: PluginTheme; label: string; hint: string; value: string | null; defaultValue: string; requireModifier: boolean; save: (value: string | null) => void;
}) {
  const [recording, setRecording] = useState(false);
  const mac = isShortcutMac();
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    if (!recording) return;
    const target = domWindow();
    if (!target) return;
    const stop = captureShortcut((event: ShortcutInput & { repeat: boolean }) => {
      if (event.repeat) return;
      if (event.code === "Escape") return setRecording(false);
      const shortcut = shortcutFromEvent(event, mac, requireModifier);
      if (!shortcut) return;
      setRecording(false);
      saveRef.current(shortcut);
    });
    const cancel = () => setRecording(false);
    target.addEventListener("blur", cancel);
    return () => { stop(); target.removeEventListener("blur", cancel); };
  }, [recording, mac, requireModifier]);
  return <SettingsRow label={label} hint={recording ? t("shortcutSettings.recording") : hint}>
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.sm }}>
      <Text testID="open-shortcut" accessibilityLiveRegion="polite" style={{ color: theme.colors.foreground, fontSize: fontSize.body, fontWeight: "500", fontVariant: ["tabular-nums"] as const }}>
        {value ? shortcutLabel(value, mac) : t("shortcutSettings.none")}
      </Text>
      <Button theme={theme} size="sm" tone="sky" label={recording ? t("shortcutSettings.cancel") : t("shortcutSettings.record")} testID="open-shortcut-record"
        onPress={() => setRecording(!recording)} />
      {!recording ? <>
        <Button theme={theme} size="sm" label={t("shortcutSettings.clear")} disabled={value === null}
          onPress={() => save(null)} />
        <Button theme={theme} size="sm" label={t("shortcutSettings.reset")} disabled={value === defaultValue}
          onPress={() => save(defaultValue)} />
      </> : null}
    </View>
  </SettingsRow>;
}

/** 「快捷键」设置节：打开面板（全局）+ 打开焦点卡会话（看板键盘域，默认双击空格）。 */
export function OpenShortcutSection({ theme }: { theme: PluginTheme }) {
  useI18n();
  const [panel, setPanel] = useState(readOpenShortcut);
  const [agent, setAgent] = useState(readOpenAgentShortcut);
  // 原生端没有全局键盘：整段不渲染。
  if (Platform.OS !== "web") return null;
  return <SettingsSection title={t("shortcutSettings.title")}>
    <SettingsCard>
      <ShortcutRow theme={theme} label={t("shortcutSettings.rowTitle")} hint={t("shortcutSettings.hint")}
        value={panel} defaultValue={DEFAULT_OPEN_SHORTCUT} requireModifier={true}
        save={value => { writeOpenShortcut(value); setPanel(value); }} />
      <ShortcutRow theme={theme} label={t("shortcutSettings.agentRowTitle")} hint={t("shortcutSettings.agentHint")}
        value={agent} defaultValue={DEFAULT_OPEN_AGENT_SHORTCUT} requireModifier={false}
        save={value => { writeOpenAgentShortcut(value); setAgent(value); }} />
    </SettingsCard>
  </SettingsSection>;
}

import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc, useSettings } from "@getpaseo/plugin/client";
import { SettingsAction, SettingsCard, SettingsSection, SettingsSelect, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { DEFAULT_TITLE_PROMPT, TITLE_GENERATION_DEFAULTS, TITLE_GENERATION_SETTINGS, type TitleGenerationSettings } from "../shared/title-generation";
import { listProfiles } from "../shared/profiles";
import { Button, Sheet, TextField, space } from "./kit";
import { t } from "../shared/text";

const FOLLOW = "follow";
const profileValue = (profileId: string) => `profile:${profileId}`;

/**
 * AI 生成标题 settings (better-paseo 移植): host-wide `title-generation`. 自动起名 and 关闭思考 switches；
 * 「谁来生成标题」= 跟随卡片会话，或从宿主 `observatory.profiles.list`（用户自己配置的 Agent）里选一个固定用。
 * 提示词经 SettingsAction → Sheet 编辑，卡内只留宿主 Settings* 行。
 */
export function TitleSettingsSection({ theme }: { theme: PluginTheme }) {
  const settings = useSettings(TITLE_GENERATION_SETTINGS);
  const values: TitleGenerationSettings = settings.status === "ready" ? settings.values : TITLE_GENERATION_DEFAULTS;
  const ready = settings.status === "ready" && !settings.saving;
  const save = (patch: Partial<TitleGenerationSettings>) => { if (settings.status === "ready") void settings.save({ ...settings.values, ...patch }, settings.revision); };
  // 用户已配置的 Agent（Paseo profiles），与交给 Agent / 换 Provider 同一份列表。
  const profileList = useRpc(listProfiles);
  const profiles = useQuery({ queryKey: ["c4isr", "title", "profiles"], staleTime: 60_000, refetchOnWindowFocus: false, retry: 1,
    queryFn: async () => (await profileList({})).profiles });
  const value = values.runner ? (values.runner.kind === "profile" ? profileValue(values.runner.profileId) : `${values.runner.provider}/${values.runner.model ?? ""}`) : FOLLOW;
  const options = [
    { value: FOLLOW, label: t("titleSettings.runnerFollow") },
    ...(profiles.data ?? []).map(profile => ({ value: profileValue(profile.id), label: profile.name })),
  ];
  // A chosen Agent whose profile is gone stays selectable, so the control never shows an empty choice.
  if (!options.some(option => option.value === value)) options.push({ value, label: value });
  const pick = (next: string) => save({ runner: next === FOLLOW ? null : { kind: "profile", profileId: next.slice(profileValue("").length) } });
  // 提示词: Sheet 里编辑；local draft, written 600 ms after the last keystroke.
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const savePrompt = (text: string) => {
    setDraft(text);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { timer.current = null; save({ prompt: text }); }, 600);
  };
  const resetPrompt = () => { if (timer.current) clearTimeout(timer.current); timer.current = null; setDraft(null); save({ prompt: DEFAULT_TITLE_PROMPT }); };
  return <SettingsSection title={t("titleSettings.title")} info={t("titleSettings.info")}>
    <SettingsCard>
      <SettingsSwitch label={t("titleSettings.afterFirstReply")} hint={t("titleSettings.afterFirstReplyHint")}
        value={values.afterFirstReply} disabled={!ready} onValueChange={afterFirstReply => save({ afterFirstReply })} />
      <SettingsSwitch label={t("titleSettings.disableThinking")} hint={t("titleSettings.disableThinkingHint")}
        value={values.disableThinking} disabled={!ready} onValueChange={disableThinking => save({ disableThinking })} />
      <SettingsSelect label={t("titleSettings.runnerLabel")} hint={t("titleSettings.runnerHint")}
        value={value} options={options} onValueChange={pick} disabled={!ready || profiles.isPending}
        error={profiles.error ? t("coreHandoverSheet.couldNotLoadProfiles", { value1: profiles.error.message }) : null} />
      <SettingsAction label={t("titleSettings.prompt")} hint={t("titleSettings.promptHint")}
        actionLabel={t("titleSettings.editPrompt")} onPress={() => setOpen(true)} disabled={!ready} />
      <SettingsAction label={t("titleSettings.helperNote")} actionLabel={t("titleSettings.resetPrompt")} onPress={resetPrompt} disabled={!ready} />
    </SettingsCard>
    <Sheet title={t("titleSettings.prompt")} open={open} onClose={() => setOpen(false)}>
      <TextField theme={theme} label={t("titleSettings.prompt")} hint={t("titleSettings.promptHint")} value={draft ?? values.prompt}
        onChangeText={savePrompt} multiline minHeight={180} editable={ready} />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
        <Button theme={theme} label={t("titleSettings.resetPrompt")} disabled={!ready} onPress={resetPrompt} />
      </View>
    </Sheet>
  </SettingsSection>;
}

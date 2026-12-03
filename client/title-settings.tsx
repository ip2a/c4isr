import { useEffect, useRef, useState } from "react";
import type { PluginTheme } from "@getpaseo/plugin";
import { useSettings } from "@getpaseo/plugin/client";
import { SettingsAction, SettingsCard, SettingsSection, SettingsSelect, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import { DEFAULT_TITLE_PROMPT, TITLE_GENERATION_DEFAULTS, TITLE_GENERATION_SETTINGS, type TitleGenerationSettings } from "../shared/title-generation";
import { TextField } from "./kit";
import { t } from "../shared/text";
import { useInsightRunners } from "./use-insight-overview";

const FOLLOW = "follow";
const profileValue = (profileId: string) => `profile:${profileId}`;

/**
 * AI 生成标题 settings (better-paseo 移植): host-wide `title-generation`. 自动起名 and 关闭思考 switches, who generates
 * (follow the card's session, or one of Paseo's configured Agents), and the editable prompt — all in the host's native
 * settings controls (SettingsSwitch/SettingsSelect/SettingsAction), like Paseo's own pages. The prompt debounces like
 * the quick replies.
 */
export function TitleSettingsSection({ theme }: { theme: PluginTheme }) {
  const settings = useSettings(TITLE_GENERATION_SETTINGS);
  const values: TitleGenerationSettings = settings.status === "ready" ? settings.values : TITLE_GENERATION_DEFAULTS;
  const ready = settings.status === "ready" && !settings.saving;
  const save = (patch: Partial<TitleGenerationSettings>) => { if (settings.status === "ready") void settings.save({ ...settings.values, ...patch }, settings.revision); };
  // 已配置的 Agent (Paseo profiles) as fixed title runners; the catalog is shared with 洞察/每轮小结.
  const runners = useInsightRunners(true);
  const value = values.runner ? (values.runner.kind === "profile" ? profileValue(values.runner.profileId) : `${values.runner.provider}/${values.runner.model ?? ""}`) : FOLLOW;
  const options = [
    { value: FOLLOW, label: t("titleSettings.runnerFollow") },
    ...(runners.data?.profiles ?? []).flatMap(option => option.runner.kind === "profile" ? [{ value: profileValue(option.runner.profileId), label: option.label }] : []),
  ];
  // A chosen Agent whose profile is gone stays selectable, so the control never shows an empty choice.
  if (!options.some(option => option.value === value)) options.push({ value, label: value });
  const pick = (next: string) => save({ runner: next === FOLLOW ? null : { kind: "profile", profileId: next.slice(profileValue("").length) } });
  // 提示词: local draft, written 600 ms after the last keystroke.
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
        value={value} options={options} onValueChange={pick} disabled={!ready} />
      <TextField theme={theme} label={t("titleSettings.prompt")} hint={t("titleSettings.promptHint")} value={draft ?? values.prompt}
        onChangeText={savePrompt} multiline minHeight={140} editable={ready} />
      <SettingsAction label={t("titleSettings.helperNote")} actionLabel={t("titleSettings.resetPrompt")} onPress={resetPrompt} disabled={!ready} />
    </SettingsCard>
  </SettingsSection>;
}

import { useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { useSettings } from "@getpaseo/plugin/client";
import { SettingsCard, SettingsSection, SettingsSelect } from "@getpaseo/plugin/client/ui";
import { DEFAULT_TITLE_PROMPT, TITLE_GENERATION_DEFAULTS, TITLE_GENERATION_SETTINGS, type TitleGenerationSettings } from "../shared/title-generation";
import { Button, MetaLine, TextField, fontSize, space } from "./kit";
import { Switch } from "./ui";
import { useInsightModels, useInsightRunners } from "./use-insight-overview";
import { t } from "../shared/text";

/**
 * AI 生成标题 settings (better-paseo 移植): host-wide `title-generation`. 自动起名 switch, helper model
 * (follow the card's session or pick one), 关闭思考, and the editable prompt. Model picks save at once;
 * the prompt debounces like the quick replies.
 */
export function TitleSettingsSection({ theme }: { theme: PluginTheme }) {
  const settings = useSettings(TITLE_GENERATION_SETTINGS);
  const values: TitleGenerationSettings = settings.status === "ready" ? settings.values : TITLE_GENERATION_DEFAULTS;
  const ready = settings.status === "ready" && !settings.saving;
  const save = (patch: Partial<TitleGenerationSettings>) => { if (settings.status === "ready") void settings.save({ ...settings.values, ...patch }, settings.revision); };
  const { colors } = theme;
  const switchRow = (title: string, hint: string, label: string, value: boolean, onChange: (value: boolean) => void) =>
    <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: colors.foreground, fontSize: fontSize.body, fontWeight: "500" }}>{title}</Text>
        <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta, lineHeight: 17 }}>{hint}</Text>
      </View>
      <Switch theme={theme} label={label} value={value} disabled={!ready} onChange={onChange} />
    </View>;
  // 提示词: local draft, written 600 ms after the last keystroke.
  const [draft, setDraft] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const savePrompt = (text: string) => {
    setDraft(text);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { timer.current = null; save({ prompt: text }); }, 600);
  };
  // Model picks reuse the insight catalog: providers from the runners list, models per provider.
  const runners = useInsightRunners(true), providerModels = useInsightModels(values.customModel ? values.provider || null : null);
  const providers = runners.data?.providers ?? [];
  const providerOptions = [
    ...(values.provider && !providers.some(entry => entry.provider === values.provider) ? [{ value: values.provider, label: values.provider }] : []),
    ...providers.map(entry => ({ value: entry.provider, label: entry.label }))];
  const models = providerModels.data?.models ?? [];
  const model = models.find(entry => entry.id === values.model) ?? null;
  const modelOptions = [
    ...(values.model && !models.some(entry => entry.id === values.model) ? [{ value: values.model, label: values.model }] : []),
    ...models.map(entry => ({ value: entry.id, label: entry.label }))];
  const thinkingOptions = [
    { value: "", label: t("titleSettings.thinkingDefault") },
    ...(model?.thinking ?? []).map(option => ({ value: option.id, label: option.label }))];
  return <SettingsSection title={t("titleSettings.title")} info={t("titleSettings.info")}>
    <SettingsCard>
      {switchRow(t("titleSettings.afterFirstReply"), t("titleSettings.afterFirstReplyHint"), t("titleSettings.afterFirstReply"), values.afterFirstReply, afterFirstReply => save({ afterFirstReply }))}
      {switchRow(t("titleSettings.disableThinking"), t("titleSettings.disableThinkingHint"), t("titleSettings.disableThinking"), values.disableThinking, disableThinking => save({ disableThinking }))}
      {switchRow(t("titleSettings.customModel"), t("titleSettings.customModelHint"), t("titleSettings.customModel"), values.customModel, customModel => save({ customModel }))}
      {values.customModel ? <View style={{ gap: space.md }}>
        <SettingsSelect label={t("titleSettings.provider")} hint={t("titleSettings.providerHint")} disabled={!ready || !providerOptions.length}
          value={values.provider} onValueChange={provider => save({ provider, model: "", thinkingOptionId: "" })}
          options={providerOptions} />
        <SettingsSelect label={t("titleSettings.model")} disabled={!ready || !modelOptions.length}
          value={values.model} onValueChange={model => save({ model, thinkingOptionId: "" })}
          options={modelOptions} />
        <SettingsSelect label={t("titleSettings.thinking")} disabled={!ready || thinkingOptions.length < 2}
          value={values.thinkingOptionId} onValueChange={thinkingOptionId => save({ thinkingOptionId })}
          options={thinkingOptions} />
      </View> : null}
      <TextField theme={theme} label={t("titleSettings.prompt")} hint={t("titleSettings.promptHint")} value={draft ?? values.prompt}
        onChangeText={savePrompt} multiline minHeight={140} editable={ready} />
      <View style={{ flexDirection: "row", justifyContent: "flex-end" }}>
        <Button theme={theme} label={t("titleSettings.resetPrompt")} variant="ghost" disabled={!ready}
          onPress={() => { if (timer.current) clearTimeout(timer.current); timer.current = null; setDraft(null); save({ prompt: DEFAULT_TITLE_PROMPT }); }} />
      </View>
      <MetaLine theme={theme} numberOfLines={3} parts={[t("titleSettings.helperNote")]} />
    </SettingsCard>
  </SettingsSection>;
}

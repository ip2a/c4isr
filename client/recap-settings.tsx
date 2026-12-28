import { t } from "../shared/text";
import { useState } from "react";
import { View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc, useSettings } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/react-native";
import { SettingsAction, SettingsCard, SettingsSection, SettingsSelect, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { RECAP_DEFAULTS, recapSettings, type OpenAiRecapRunner, type RecapRunner, type RecapSettings } from "../shared/recap";
import { listProfiles } from "../shared/profiles";
import { OpenAiRunnerForm } from "./runner-choice";
import { recapStatusQueryKey, useClearRecapKey, useRecapKey, useRecapStatus, useSetRecapKey } from "./use-recaps";

const FOLLOW = "follow", OPENAI = "openai";
const profileValue = (profileId: string) => `profile:${profileId}`;
const openAiLabel = (runner: Extract<RecapRunner, { kind: "openai" }>) => `${t("recap.openaiLabel")} · ${runner.model}`;

/**
 * 每轮小结 and 建议回复: host settings. 「由谁写」= 跟随卡片会话（默认），或从用户已配置的 Agent 里选一个固定用，
 * 或直连 OpenAI 兼容端点（每次直接 POST /chat/completions，不建子 Agent）；不再暴露 Grok 模型/推理档（Agent 配置里已包含）。
 */
export function RecapSettingsSection({ theme, open = true }: { theme: PluginTheme; open?: boolean }) {
  const toast = useToast(), cache = useQueryClient();
  const settings = useSettings(recapSettings);
  const ready = settings.status === "ready", values: RecapSettings = ready ? settings.values : RECAP_DEFAULTS;
  const status = useRecapStatus(open && ready && values.enabled);
  const profileList = useRpc(listProfiles);
  const profiles = useQuery({ queryKey: ["c4isr", "recap", "profiles"], enabled: open && ready && values.enabled, staleTime: 60_000, refetchOnWindowFocus: false, retry: 1,
    queryFn: async () => (await profileList({})).profiles });
  const [openaiOpen, setOpenaiOpen] = useState(false);
  const current = values.runner, openai = current?.kind === "openai" ? current : null;
  const openaiSelected = !!openai || openaiOpen;
  // The key state is read for the saved URL, or for none while a new endpoint is being typed.
  const key = useRecapKey(openai?.baseUrl ?? "", open && openaiSelected);
  const setKey = useSetRecapKey(), clearKey = useClearRecapKey();
  const save = async (patch: Partial<RecapSettings>, done?: string) => {
    if (settings.status !== "ready") return false;
    const saved = await settings.save({ ...settings.values, ...patch }, settings.revision);
    if (!saved) { toast.error(t("recap.saveFailed", { error: settings.saveError ?? "" })); return false; }
    if (done) toast.show(done, { variant: "success" });
    void cache.invalidateQueries({ predicate: query => query.queryKey[0] === "c4isr" && query.queryKey[2] === "recaps" });
    void cache.invalidateQueries({ queryKey: recapStatusQueryKey });
    return true;
  };
  const choose = async (runner: RecapRunner | null, label: string): Promise<boolean> => {
    if (!await save({ runner }, t("recap.runnerSaved", { runner: label }))) return false;
    setOpenaiOpen(false);
    return true;
  };
  const failed = (error: unknown) => toast.error(t("recap.saveFailed", { error: error instanceof Error ? error.message : String(error) }));
  /** The key first (the host refuses a masked one), then the runner; true once both are saved, so the form empties the key field. */
  const saveOpenAi = async (runner: OpenAiRecapRunner, apiKey: string) => {
    try {
      if (apiKey) await setKey.mutateAsync({ baseUrl: runner.baseUrl, apiKey });
      return await choose(runner, openAiLabel(runner));
    } catch (error) { failed(error); return false; }
  };
  const on = values.enabled, info = status.data, busy = !ready || settings.saving;
  const runnerLabel = info?.runner ?? (current ? (current.kind === "profile" ? (profiles.data?.find(profile => profile.id === current.profileId)?.name ?? current.profileId) : openAiLabel(current)) : t("recap.runnerFollow"));
  const value = current ? (current.kind === "profile" ? profileValue(current.profileId) : OPENAI) : FOLLOW;
  const options = [
    { value: FOLLOW, label: t("recap.runnerFollow") },
    ...(profiles.data ?? []).map(profile => ({ value: profileValue(profile.id), label: profile.name })),
    { value: OPENAI, label: t("recap.openaiOption") },
  ];
  if (!options.some(option => option.value === value)) options.push({ value, label: runnerLabel });
  const pick = (next: string) => {
    if (next === FOLLOW) { void choose(null, t("recap.runnerFollow")); return; }
    if (next === OPENAI) { setOpenaiOpen(true); return; }
    const profileId = next.slice(profileValue("").length);
    void choose({ kind: "profile", profileId }, options.find(option => option.value === next)?.label ?? profileId);
  };
  const loadError = settings.status === "error" || settings.status === "invalid" ? settings.error
    : profiles.error ? profiles.error.message : null;
  return <SettingsSection title={t("recap.title")} info={t("recap.privacy")} testID="recap-settings">
    <SettingsCard>
      <SettingsSwitch label={t("recap.enableLabel")} hint={on ? t("recap.enabledHint", { runner: runnerLabel }) : t("recap.disabledHint")}
        value={on} disabled={busy} error={settings.status === "error" || settings.status === "invalid" ? settings.error : settings.saveError}
        onValueChange={enabled => void save({ enabled })} />
      <SettingsSwitch label={t("recap.suggestionsLabel")} hint={t("recap.suggestionsHint")}
        value={on && values.suggestions} disabled={busy || !on} onValueChange={suggestions => void save({ suggestions })} />
      {on ? <>
        <SettingsSelect label={t("recap.writtenByLabel")} hint={current?.kind === "openai" ? t("recap.openaiNote") : current ? t("recap.providerNote") : t("recap.runnerHint")}
          value={value} options={options} disabled={busy || profiles.isPending} onValueChange={pick} error={loadError} />
        {openaiSelected ? <View>
          <OpenAiRunnerForm theme={theme} runner={openai} busy={settings.saving} keyState={key.data}
            keyBusy={setKey.isPending || clearKey.isPending} onSave={saveOpenAi}
            onClearKey={() => void clearKey.mutateAsync().catch(() => failed(t("recap.saveFailed", { error: "" })))} />
        </View> : null}
        {settings.status === "invalid" ? <SettingsAction label={t("recap.loadFailed", { error: settings.error })} actionLabel={t("recap.reset")} onPress={() => void settings.reset()} /> : null}
        {settings.status === "error" ? <SettingsAction label={t("recap.loadFailed", { error: settings.error })} actionLabel={t("recap.retry")} onPress={() => void settings.reload()} /> : null}
      </> : null}
    </SettingsCard>
  </SettingsSection>;
}

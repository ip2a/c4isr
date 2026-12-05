import { t } from "../shared/text";
import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc, useSettings } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/react-native";
import { SettingsAction, SettingsCard, SettingsSection, SettingsSelect, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { RECAP_DEFAULTS, recapSettings, type RecapRunner, type RecapSettings } from "../shared/recap";
import { listProfiles } from "../shared/profiles";
import { recapStatusQueryKey, useRecapStatus } from "./use-recaps";

const FOLLOW = "follow";
const profileValue = (profileId: string) => `profile:${profileId}`;

/**
 * 每轮小结 and 建议回复: host settings. 「由谁写」= 跟随卡片会话（默认），或从用户已配置的 Agent 里选一个固定用；
 * 不再暴露 Grok 模型/推理档（Agent 配置里已包含）。
 */
export function RecapSettingsSection({ theme: _theme, open = true }: { theme: PluginTheme; open?: boolean }) {
  const toast = useToast(), cache = useQueryClient();
  const settings = useSettings(recapSettings);
  const ready = settings.status === "ready", values: RecapSettings = ready ? settings.values : RECAP_DEFAULTS;
  const status = useRecapStatus(open && ready && values.enabled);
  const profileList = useRpc(listProfiles);
  const profiles = useQuery({ queryKey: ["c4isr", "recap", "profiles"], enabled: open && ready && values.enabled, staleTime: 60_000, refetchOnWindowFocus: false, retry: 1,
    queryFn: async () => (await profileList({})).profiles });
  const save = async (patch: Partial<RecapSettings>, done?: string) => {
    if (settings.status !== "ready") return;
    const saved = await settings.save({ ...settings.values, ...patch }, settings.revision);
    if (!saved) { toast.error(t("recap.saveFailed", { error: settings.saveError ?? "" })); return; }
    if (done) toast.show(done, { variant: "success" });
    void cache.invalidateQueries({ predicate: query => query.queryKey[0] === "c4isr" && query.queryKey[2] === "recaps" });
    void cache.invalidateQueries({ queryKey: recapStatusQueryKey });
  };
  const choose = (runner: RecapRunner | null, label: string) => { void save({ runner }, t("recap.runnerSaved", { runner: label })); };
  const on = values.enabled, info = status.data, current = values.runner, busy = !ready || settings.saving;
  const runnerLabel = info?.runner ?? (current ? (profiles.data?.find(profile => profile.id === current.profileId)?.name ?? current.profileId) : t("recap.runnerFollow"));
  const value = current ? profileValue(current.profileId) : FOLLOW;
  const options = [
    { value: FOLLOW, label: t("recap.runnerFollow") },
    ...(profiles.data ?? []).map(profile => ({ value: profileValue(profile.id), label: profile.name })),
  ];
  if (!options.some(option => option.value === value)) options.push({ value, label: runnerLabel });
  const pick = (next: string) => {
    if (next === FOLLOW) { choose(null, t("recap.runnerFollow")); return; }
    const profileId = next.slice(profileValue("").length);
    choose({ kind: "profile", profileId }, options.find(option => option.value === next)?.label ?? profileId);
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
        <SettingsSelect label={t("recap.writtenByLabel")} hint={current ? t("recap.providerNote") : t("recap.runnerHint")}
          value={value} options={options} disabled={busy || profiles.isPending} onValueChange={pick} error={loadError} />
        {settings.status === "invalid" ? <SettingsAction label={t("recap.loadFailed", { error: settings.error })} actionLabel={t("recap.reset")} onPress={() => void settings.reset()} /> : null}
        {settings.status === "error" ? <SettingsAction label={t("recap.loadFailed", { error: settings.error })} actionLabel={t("recap.retry")} onPress={() => void settings.reload()} /> : null}
      </> : null}
    </SettingsCard>
  </SettingsSection>;
}

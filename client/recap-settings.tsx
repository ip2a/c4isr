import { t } from "../shared/text";
import { currentLanguage } from "../shared/i18n";
import { useEffect, useRef, useState } from "react";
import type { PluginTheme } from "@getpaseo/plugin";
import { useSettings } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/react-native";
import { SettingsAction, SettingsCard, SettingsInput, SettingsRow, SettingsSection, SettingsSelect, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import { useQueryClient } from "@tanstack/react-query";
import { GROK_DEFAULT_MODEL, GROK_EFFORTS, grokModelSchema, grokRunnerLabel, type GrokEffort, type InsightRunner } from "../shared/insights";
import { RECAP_DEFAULTS, RECAP_GROK_EFFORT, recapSettings, type RecapSettings } from "../shared/recap";
import { relativeTime } from "./kit";
import { useInsightRunners } from "./use-insight-overview";
import { recapStatusQueryKey, useRecapStatus } from "./use-recaps";

type GrokRunner = Extract<InsightRunner, { kind: "grok" }>;
const GROK = "grok";
const profileValue = (profileId: string) => `profile:${profileId}`;
const grokOf = (runner: InsightRunner): GrokRunner => runner.kind === "grok" ? runner : { kind: "grok" };
/** A recap's Grok runner as it runs: the default model at low effort unless set. */
const recapGrokLabel = (runner: InsightRunner) => { const grok = grokOf(runner); return grokRunnerLabel({ model: grok.model ?? GROK_DEFAULT_MODEL, effort: grok.effort ?? RECAP_GROK_EFFORT }); };

/**
 * 每轮小结 and 建议回复 in the settings (观测设置 and 分析设置 show the same section): both off on a new install, what turning
 * them on sends where, who writes recaps (the Grok CLI at low effort by default, or a configured Agent) and whether it
 * can right now. Host settings controls, like Paseo's own pages. Saved as the host setting `recap`.
 */
export function RecapSettingsSection({ theme: _theme, open = true }: { theme: PluginTheme; open?: boolean }) {
  const toast = useToast(), cache = useQueryClient();
  const settings = useSettings(recapSettings);
  const ready = settings.status === "ready", values: RecapSettings = ready ? settings.values : RECAP_DEFAULTS;
  const status = useRecapStatus(open && ready && values.enabled), runners = useInsightRunners(open && ready && values.enabled);
  const save = async (patch: Partial<RecapSettings>, done?: string) => {
    if (settings.status !== "ready") return;
    const saved = await settings.save({ ...settings.values, ...patch }, settings.revision);
    if (!saved) { toast.error(t("recap.saveFailed", { error: settings.saveError ?? "" })); return; }
    if (done) toast.show(done, { variant: "success" });
    void cache.invalidateQueries({ predicate: query => query.queryKey[0] === "c4isr" && query.queryKey[2] === "recaps" });
    void cache.invalidateQueries({ queryKey: recapStatusQueryKey });
  };
  const choose = (runner: InsightRunner, label: string) => { void save({ runner }, t("recap.runnerSaved", { runner: label })); };
  const on = values.enabled, info = status.data, current = values.runner, busy = !ready || settings.saving;
  const runnerLabel = info?.runner ?? (current.kind === "grok" || current.kind === "auto" ? recapGrokLabel(current) : current.kind === "profile" ? current.profileId : current.provider);
  const problem = !on || !info ? null : info.problem === "grok" ? t("recap.problemGrok") : info.problem === "runner" ? t("recap.problemRunner", { reason: info.reason ?? "" })
    : info.problem === "backoff" ? t("recap.problemBackoff", { time: info.until ? new Date(info.until).toLocaleTimeString(currentLanguage(), { hour: "2-digit", minute: "2-digit", hour12: false }) : "" }) : null;
  const value = current.kind === "profile" ? profileValue(current.profileId)
    : current.kind === "provider" ? `provider:${current.provider}/${current.model ?? ""}`
    : GROK;
  const options = [
    { value: GROK, label: `${recapGrokLabel(current.kind === "grok" || current.kind === "auto" ? current : { kind: "grok" })} · ${t("recap.defaultBadge")}` },
    ...(runners.data?.profiles ?? []).flatMap(option => option.runner.kind === "profile" ? [{ value: profileValue(option.runner.profileId), label: option.label }] : []),
  ];
  if (!options.some(option => option.value === value)) options.push({ value, label: runnerLabel });
  const pick = (next: string) => {
    if (next === GROK) { choose({ kind: "grok" }, recapGrokLabel({ kind: "grok" })); return; }
    if (next.startsWith("profile:")) {
      const profileId = next.slice(profileValue("").length);
      choose({ kind: "profile", profileId }, options.find(option => option.value === next)?.label ?? profileId);
    }
  };
  const grok = grokOf(current);
  const effort = (grok.effort ?? RECAP_GROK_EFFORT) as GrokEffort;
  const helpers = current.kind === "profile" || current.kind === "provider";
  const loadError = settings.status === "error" || settings.status === "invalid" ? settings.error : runners.error?.message ?? null;
  // Grok model: local draft, written 600 ms after the last keystroke (same as title prompt / habit replies).
  const [modelDraft, setModelDraft] = useState<string | null>(null);
  const modelTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (modelTimer.current) clearTimeout(modelTimer.current); }, []);
  useEffect(() => { setModelDraft(null); }, [grok.model, current.kind]);
  const saveModel = (text: string) => {
    setModelDraft(text);
    if (modelTimer.current) clearTimeout(modelTimer.current);
    modelTimer.current = setTimeout(() => {
      modelTimer.current = null;
      const id = text.trim();
      if (id && !grokModelSchema.safeParse(id).success) return;
      const next: GrokRunner = { kind: "grok", ...(id && id !== GROK_DEFAULT_MODEL ? { model: id } : {}), ...(effort !== RECAP_GROK_EFFORT ? { effort } : {}) };
      choose(next, recapGrokLabel(next));
    }, 600);
  };
  return <SettingsSection title={t("recap.title")} info={t("recap.privacy")} testID="recap-settings">
    <SettingsCard>
      <SettingsSwitch label={t("recap.enableLabel")} hint={on ? t("recap.enabledHint", { runner: runnerLabel }) : t("recap.disabledHint")}
        value={on} disabled={busy} error={settings.status === "error" || settings.status === "invalid" ? settings.error : settings.saveError}
        onValueChange={enabled => void save({ enabled })} />
      <SettingsSwitch label={t("recap.suggestionsLabel")} hint={t("recap.suggestionsHint")}
        value={on && values.suggestions} disabled={busy || !on} onValueChange={suggestions => void save({ suggestions })} />
      {on ? <>
        <SettingsSelect label={t("recap.writtenByLabel")} hint={t("recap.grokDetail")} value={value} options={options} disabled={busy}
          onValueChange={pick} error={loadError} />
        {current.kind === "grok" || current.kind === "auto" ? <>
          <SettingsInput label={t("coreInsightSettings.grokModel")} hint={t("coreInsightSettings.leaveBlankForTheDefaultModelOther")}
            initialValue={modelDraft ?? grok.model ?? ""} disabled={busy} onChangeText={saveModel} />
          <SettingsSelect label={t("coreInsightSettings.reasoningLevel")} value={effort} disabled={busy}
            options={GROK_EFFORTS.map(option => ({ value: option, label: option === RECAP_GROK_EFFORT ? t("coreInsightSettings.default", { value1: option }) : option }))}
            onValueChange={next => {
              const nextRunner: GrokRunner = { kind: "grok", ...(grok.model && grok.model !== GROK_DEFAULT_MODEL ? { model: grok.model } : {}), ...(next !== RECAP_GROK_EFFORT ? { effort: next } : {}) };
              choose(nextRunner, recapGrokLabel(nextRunner));
            }} />
          {grok.model || grok.effort ? <SettingsAction label={t("coreInsightSettings.restoreDefaults")} actionLabel={t("coreInsightSettings.restoreDefaults")} disabled={busy}
            onPress={() => choose({ kind: "grok" }, recapGrokLabel({ kind: "grok" }))} /> : null}
        </> : null}
        <SettingsRow label={t("recap.ready")} hint={problem ?? (info?.available ? t("recap.ready") : runnerLabel)} error={problem} />
        {info?.lastAt && info.lastOutcome === "written" ? <SettingsRow label={t("recap.lastWritten", { when: relativeTime(info.lastAt) })} /> : null}
        {helpers ? <SettingsRow testID="recap-provider-note" label={t("recap.providerNote")} /> : null}
        {settings.status === "invalid" ? <SettingsAction label={t("recap.loadFailed", { error: settings.error })} actionLabel={t("recap.reset")} onPress={() => void settings.reset()} /> : null}
        {settings.status === "error" ? <SettingsAction label={t("recap.loadFailed", { error: settings.error })} actionLabel={t("recap.retry")} onPress={() => void settings.reload()} /> : null}
      </> : null}
    </SettingsCard>
  </SettingsSection>;
}

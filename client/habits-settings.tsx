import { useQueryClient } from "@tanstack/react-query";
import { useRpc, useSettings } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/react-native";
import { SettingsCard, SettingsInput, SettingsSection, SettingsSelect } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { HABITS_DEFAULTS, habitsSettings, type HabitsSettings, type WorkflowTag } from "../shared/habits";
import { renameWorkflowTag } from "../shared/read-state";
import { readReceiptQueryKey } from "./use-read-receipts";
import { workflowTagLabel } from "../shared/workflow-tags";
import { Button, IconButton, TextField, space } from "./kit";
import { Switch } from "./ui";
import { t } from "../shared/text";

const useHabits = () => {
  const settings = useSettings(habitsSettings);
  const values: HabitsSettings = settings.status === "ready" ? settings.values : HABITS_DEFAULTS;
  const ready = settings.status === "ready" && !settings.saving;
  const save = (patch: Partial<HabitsSettings>) => { if (settings.status === "ready") void settings.save({ ...settings.values, ...patch }, settings.revision); };
  return { settings, values, ready, save };
};

/** Debounced text field: local draft while typing, written 600 ms after the last keystroke. */
const useDebouncedWrites = () => {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  useEffect(() => () => { for (const timer of timers.current.values()) clearTimeout(timer); }, []);
  const write = (key: string, text: string, commit: (text: string) => void) => {
    setDrafts(previous => ({ ...previous, [key]: text }));
    const pending = timers.current.get(key); if (pending) clearTimeout(pending);
    timers.current.set(key, setTimeout(() => { timers.current.delete(key); commit(text); }, 600));
  };
  return { drafts, write };
};

/**
 * 使用习惯 of the observatory, in the board's 观测设置 and the plugin's settings screen: saved as the host setting
 * `habits`, so every device shows the same thing (shared/habits.ts). Selects save at once; the quick-reply texts debounce,
 * since a keystroke is not an edit worth a write.
 */
export function HabitPreferencesSection({ theme }: { theme: PluginTheme }) {
  const { values, ready, save } = useHabits();
  const { drafts, write } = useDebouncedWrites();
  const replyField = (key: string, label: string, placeholder: string) =>
    <SettingsInput key={key} label={label} placeholder={placeholder} initialValue={drafts[key] ?? values.quickReplies[key] ?? ""} disabled={!ready}
      onChangeText={text => write(key, text, text => save({ quickReplies: { ...values.quickReplies, [key]: text } }))} />;
  return <SettingsSection title={t("habitsSettings.title")}>
    <SettingsCard>
      <SettingsSelect label={t("habitsSettings.snoozeDuration")} hint={t("habitsSettings.snoozeDurationHint")} disabled={!ready}
        value={String(values.snoozeMinutes)} onValueChange={snoozeMinutes => save({ snoozeMinutes: Number(snoozeMinutes) })}
        options={[{ value: "30", label: t("habitsSettings.m30") }, { value: "60", label: t("habitsSettings.h1") }, { value: "240", label: t("habitsSettings.h4") }, { value: "1440", label: t("habitsSettings.h24") }]} />
      <SettingsSelect label={t("habitsSettings.defaultRange")} hint={t("habitsSettings.defaultRangeHint")} disabled={!ready}
        value={values.defaultRange} onValueChange={defaultRange => save({ defaultRange: defaultRange as HabitsSettings["defaultRange"] })}
        options={[{ value: "24h", label: t("habitsSettings.range24h") }, { value: "7d", label: t("habitsSettings.range7d") }, { value: "30d", label: t("habitsSettings.range30d") }, { value: "90d", label: t("habitsSettings.range90d") }, { value: "all", label: t("habitsSettings.rangeAll") }]} />
      <SettingsSelect label={t("habitsSettings.defaultSort")} disabled={!ready}
        value={values.defaultSort} onValueChange={defaultSort => save({ defaultSort: defaultSort as HabitsSettings["defaultSort"] })}
        options={[{ value: "attention", label: t("habitsSettings.sortAttention") }, { value: "recent", label: t("habitsSettings.sortRecent") }]} />
      <SettingsSelect label={t("habitsSettings.defaultViewMode")} disabled={!ready}
        value={values.defaultViewMode} onValueChange={defaultViewMode => save({ defaultViewMode: defaultViewMode as HabitsSettings["defaultViewMode"] })}
        options={[{ value: "tree", label: t("habitsSettings.viewTree") }, { value: "list", label: t("habitsSettings.viewList") }]} />
      <SettingsSelect label={t("habitsSettings.recentThreads")} hint={t("habitsSettings.recentThreadsHint")} disabled={!ready}
        value={String(values.recentThreads)} onValueChange={recentThreads => save({ recentThreads: Number(recentThreads) })}
        options={["10", "20", "50", "200"].map(value => ({ value, label: value }))} />
      <SettingsSelect label={t("habitsSettings.recentColumn")} hint={t("habitsSettings.recentColumnHint")} disabled={!ready}
        value={values.recentColumn ? "column" : "fold"} onValueChange={value => save({ recentColumn: value === "column" })}
        options={[{ value: "fold", label: t("habitsSettings.recentFold") }, { value: "column", label: t("habitsSettings.recentAsColumn") }]} />
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 14, fontWeight: "500" }}>{t("habitsSettings.openInNewTab")}</Text>
          <Text style={{ fontSize: 12, opacity: 0.7, marginTop: 2 }}>{t("habitsSettings.openInNewTabHint")}</Text>
        </View>
        <Switch theme={theme} label={t("habitsSettings.openInNewTab")} value={values.openInNewTab} disabled={!ready} onChange={value => save({ openInNewTab: value })} />
      </View>
      <SettingsSelect label={t("habitsSettings.contextHigh")} hint={t("habitsSettings.contextHint")} disabled={!ready}
        value={String(values.contextHigh)} onValueChange={contextHigh => save({ contextHigh: Number(contextHigh) })}
        options={["80", "85", "90"].map(value => ({ value, label: `${value}%` }))} />
      <SettingsSelect label={t("habitsSettings.contextCritical")} disabled={!ready}
        value={String(values.contextCritical)} onValueChange={contextCritical => save({ contextCritical: Number(contextCritical) })}
        options={["90", "95", "98"].map(value => ({ value, label: `${value}%` }))} />
      {replyField("go-ahead:go", t("habitsSettings.replyGoAheadGo"), t("sharedReply.m004"))}
      {replyField("go-ahead:hold", t("habitsSettings.replyGoAheadHold"), t("sharedReply.m005"))}
      {replyField("keep-going:finish", t("habitsSettings.replyKeepGoingFinish"), t("sharedReply.m006"))}
      {replyField("keep-going:hold", t("habitsSettings.replyKeepGoingHold"), t("sharedReply.m007"))}
    </SettingsCard>
  </SettingsSection>;
}

/** 标签管理: renames debounce like the replies (a keystroke is not a rename). A committed rename rewrites the stored
// entries via the rename RPC — tags are display text, so old sessions follow the new name. */
export function TagManagerSection({ theme }: { theme: PluginTheme }) {
  const { values, ready, save } = useHabits();
  const { drafts: tagDrafts, write } = useDebouncedWrites();
  // Keeping workflowDefaultTag a member of the list is enforced here: deletion falls back to the first remaining tag.
  const setTags = (tags: WorkflowTag[], defaultTag?: string) => {
    const fallback = tags.some(tag => tag.name === values.workflowDefaultTag) ? values.workflowDefaultTag : tags[0]?.name ?? values.workflowDefaultTag;
    save({ workflowTags: tags, workflowDefaultTag: defaultTag ?? fallback });
  };
  const toast = useToast(), cache = useQueryClient(), rename = useRpc(renameWorkflowTag);
  const [newTag, setNewTag] = useState("");
  const commitRename = (index: number, oldName: string, text: string) => {
    const name = text.trim();
    if (!name || name === oldName) return;
    if (values.workflowTags.some((tag, i) => i !== index && tag.name === name)) { toast.error(t("habitsSettings.tagDuplicate")); return; }
    save({ workflowTags: values.workflowTags.map((tag, i) => i === index ? { ...tag, name } : tag),
      workflowDefaultTag: values.workflowDefaultTag === oldName ? name : values.workflowDefaultTag });
    rename({ from: oldName, to: name })
      .then(answer => { void cache.invalidateQueries({ queryKey: readReceiptQueryKey }); if (answer.renamed) toast.show(t("habitsSettings.tagRenamed", { value1: answer.renamed })); })
      .catch(error => toast.error(error instanceof Error ? error.message : t("coreDashboard.tryAgainLater")));
  };
  const tagRow = (tag: WorkflowTag, index: number) =>
    <View key={`${index}:${tag.name}`} style={{ flexDirection: "row", alignItems: "flex-end", gap: space.sm }}>
      <View style={{ flex: 1 }}>
        <SettingsInput label={t("habitsSettings.tagName")} initialValue={tagDrafts[index] ?? tag.name} disabled={!ready}
          onChangeText={text => write(String(index), text, text => commitRename(index, tag.name, text))} />
      </View>
      <View style={{ paddingBottom: space.xs + 2, flexDirection: "row", alignItems: "center", gap: space.xs + 2 }}>
        <Switch theme={theme} label={t("habitsSettings.tagPinned")} value={tag.pinned} disabled={!ready} onChange={value => setTags(values.workflowTags.map((item, i) => i === index ? { ...item, pinned: value } : item))} />
        <IconButton theme={theme} icon="Trash2" label={t("habitsSettings.tagDelete")} onPress={() => setTags(values.workflowTags.filter((_, i) => i !== index))} disabled={!ready} />
      </View>
    </View>;
  return <SettingsSection title={t("habitsSettings.tagManager")} info={t("habitsSettings.tagManagerHint")}>
    <SettingsCard>
      {values.workflowTags.map(tagRow)}
      <View style={{ flexDirection: "row", alignItems: "flex-end", gap: space.sm }}>
        <View style={{ flex: 1 }}>
          <TextField theme={theme} label={t("workflowActions.addTag")} value={newTag} onChangeText={setNewTag} placeholder={t("workflowActions.tagPlaceholder")} />
        </View>
        <Button theme={theme} label={t("workflowActions.addTag")} variant="secondary"
          disabled={!ready || !newTag.trim() || values.workflowTags.some(tag => tag.name === newTag.trim()) || values.workflowTags.length >= 16}
          onPress={() => { const name = newTag.trim(); if (!name) return; setTags([...values.workflowTags, { name, pinned: false }]); setNewTag(""); }} />
      </View>
      <SettingsSelect label={t("habitsSettings.tagDefault")} hint={t("habitsSettings.tagDefaultHint")} disabled={!ready || !values.workflowTags.length}
        value={values.workflowDefaultTag} onValueChange={workflowDefaultTag => save({ workflowDefaultTag })}
        options={values.workflowTags.map(tag => ({ value: tag.name, label: `#${workflowTagLabel(tag.name)}` }))} />
    </SettingsCard>
  </SettingsSection>;
}

/** Both habit cards in order — the plugin-management settings screen shows them together. */
export function HabitSettingsSection({ theme }: { theme: PluginTheme }) {
  return <><HabitPreferencesSection theme={theme} /><TagManagerSection theme={theme} /></>;
}

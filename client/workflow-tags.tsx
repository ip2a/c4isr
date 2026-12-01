import { useState } from "react";
import { View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { t } from "../shared/text";
import { Button, Chip, Sheet, TextField, space } from "./kit";

import { workflowTagLabel } from "../shared/workflow-tags";
export { SHELVED_TAG, workflowTagLabel } from "../shared/workflow-tags";

/** 会话的人工标签 chips。窄屏放不下时收进 +N；点任意一枚打开标签编辑抽屉。 */
const ROW_TAG_LIMIT = 4;
export function WorkflowTagChips({ theme, tags, onPress }: { theme: PluginTheme; tags: readonly string[]; onPress?: () => void }) {
  if (!tags.length) return null;
  const shown = tags.slice(0, ROW_TAG_LIMIT), rest = tags.length - shown.length;
  return <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.xxs + 1 }}>
    {shown.map(tag => <Chip key={tag} theme={theme} label={`#${workflowTagLabel(tag)}`} onPress={onPress} />)}
    {rest > 0 ? <Chip theme={theme} label={`+${rest}`} onPress={onPress} /> : null}
  </View>;
}

/** 添加/移除任意自定义标签：添加即落盘（chips 实时出现，重名禁用），移除点 X。 */
export function WorkflowTagSheet({ theme, tags, busy, onClose, onAdd, onRemove }: {
  theme: PluginTheme; tags: readonly string[]; busy: boolean; onClose: () => void; onAdd: (tag: string) => void; onRemove: (tag: string) => void;
}) {
  const [value, setValue] = useState("");
  const add = () => { const tag = value.trim(); if (!tag || tags.includes(tag)) return; onAdd(tag); setValue(""); };
  return <Sheet title={t("workflowActions.editTags")} open onClose={onClose} scrollable={false}>
    <View style={{ gap: space.md }}>
      {tags.length ? <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.xs }}>
        {tags.map(tag => <Chip key={tag} theme={theme} label={`#${workflowTagLabel(tag)}`} onRemove={() => onRemove(tag)} />)}
      </View> : null}
      <TextField theme={theme} label={t("workflowActions.addTag")} value={value} onChangeText={setValue} placeholder={t("workflowActions.tagPlaceholder")} />
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: space.sm }}>
        <Button theme={theme} label={t("workflowActions.addTag")} variant="secondary" disabled={busy || !value.trim() || tags.includes(value.trim())} onPress={add} />
        <Button theme={theme} label={t("workflowActions.done")} variant="primary" onPress={onClose} />
      </View>
    </View>
  </Sheet>;
}

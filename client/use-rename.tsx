import { useState } from "react";
import { View } from "react-native";
import { useMutation } from "@tanstack/react-query";
import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/react-native";
import { t } from "../shared/text";
import { renameAgentRpc } from "../shared/rename";
import { Button, Sheet, TextField, space } from "./kit";

/** One per surface: 更改标题 for wherever an Agent is named — the detail's menu and the board card's
 *  context menu. `open(agent)` prefills the draft; `sheet(theme)` renders the dialog (null when shut);
 *  the daemon shells out to the host CLI and the directory updates on the daemon's push. */
export function useRenameAgent() {
  const toast = useToast();
  const renameCall = useRpc(renameAgentRpc);
  const [agent, setAgent] = useState<{ id: string; title: string } | null>(null), [value, setValue] = useState("");
  const rename = useMutation({ mutationFn: (title: string) => renameCall({ agentId: agent!.id, title }) });
  const submit = () => {
    const title = value.trim();
    if (!agent || !title || title === agent.title) { setAgent(null); return; }
    rename.mutate(title, { onSuccess: answer => {
      if (answer.ok) { toast.show(t("coreAgentDetail.titleRenamed"), { variant: "success" }); setAgent(null); }
      else toast.error(answer.error ?? t("coreAgentDetail.couldNotRename"));
    }, onError: error => toast.error(error instanceof Error ? error.message : t("coreAgentDetail.couldNotRename")) });
  };
  return {
    open: (next: { id: string; title: string }) => { setAgent(next); setValue(next.title); },
    sheet: (theme: PluginTheme) => agent === null ? null : <Sheet title={t("coreAgentDetail.renameTitle")} open onClose={() => setAgent(null)} scrollable={false}>
      <TextField theme={theme} label={t("coreAgentDetail.renamePrompt")} value={value} onChangeText={setValue} autoFocus editable={!rename.isPending} />
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: space.sm }}>
        <Button theme={theme} label={t("coreAgentDetail.renameCancel")} variant="ghost" disabled={rename.isPending} onPress={() => setAgent(null)} />
        <Button theme={theme} label={t("coreAgentDetail.renameSave")} variant="primary" busy={rename.isPending} disabled={!value.trim() || value.trim() === agent.title} onPress={submit} />
      </View>
    </Sheet>,
  };
}

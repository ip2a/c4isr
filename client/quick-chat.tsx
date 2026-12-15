import { t } from "../shared/text";
import { useEffect, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { Icon, useToast } from "@getpaseo/plugin/client/react-native";
import { listProfiles } from "../shared/profiles";
import { quickChatBranchesRpc, quickChatCreateRpc, quickChatOptionsRpc, type QuickChatProject, type QuickChatWorkspace } from "../shared/quick-chat";
import { useQuery } from "@tanstack/react-query";
import { aria, Badge, Banner, Button, Sheet, Skeleton, TextField, fontSize, hairline, hue, radius, space, withAlpha } from "./kit";
import { PaneLabel } from "./ui";

interface ProfileEntry { id: string; name: string; provider: string; model?: string }

/** One pickable row (radio), the handover-sheet look: violet ring when selected, muted otherwise. */
function Row({ theme, selected, disabled, label, note, badge, onPress }: {
  theme: PluginTheme; selected: boolean; disabled?: boolean; label: string; note?: string | null; badge?: string | null; onPress: () => void;
}) {
  const { colors } = theme, violet = hue(theme, "violet");
  return <Pressable accessibilityRole="radio" accessibilityLabel={label} {...aria({ checked: selected, disabled: disabled || undefined })} disabled={disabled} onPress={onPress}
    style={state => ({ flexDirection: "row", alignItems: "center", gap: space.sm, padding: space.sm, borderRadius: radius.md, borderWidth: selected ? 1.5 : hairline,
      borderColor: selected ? violet : colors.border, backgroundColor: selected ? withAlpha(violet, 0.1) : state.pressed ? colors.surface1 : "transparent", opacity: disabled ? 0.45 : 1 })}>
    <Icon name={selected ? "CircleCheck" : "Circle"} size={16} color={selected ? violet : colors.foregroundMuted} />
    <View style={{ flexGrow: 1, flexShrink: 1, minWidth: 0, gap: 2 }}>
      <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: fontSize.small, fontWeight: selected ? "700" : "500" }}>{label}</Text>
      {note ? <Text numberOfLines={1} style={{ color: colors.foregroundMuted, fontSize: fontSize.meta }}>{note}</Text> : null}
    </View>
    {badge ? <Badge theme={theme} label={badge} tone="neutral" /> : null}
  </Pressable>;
}

/** 执行中列尾的常驻「+」占位卡: dashed border, centered Plus + label, opens the quick-chat sheet. */
export function QuickChatCard({ theme, onPress }: { theme: PluginTheme; onPress: () => void }) {
  const { colors } = theme, violet = hue(theme, "violet");
  return <Pressable accessibilityRole="button" accessibilityLabel={t("coreQuickChat.sheetTitle")} onPress={onPress}
    style={state => ({ minHeight: 64, borderRadius: radius.md, borderWidth: 1.5, borderStyle: "dashed",
      borderColor: state.pressed || (state as { hovered?: boolean }).hovered ? violet : colors.border,
      alignItems: "center", justifyContent: "center", gap: space.xs, flexDirection: "row", opacity: state.pressed ? 0.8 : 1 })}>
    <Icon name="Plus" size={15} color={colors.foregroundMuted} />
    <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.small, fontWeight: "500" }}>{t("coreQuickChat.sheetTitle")}</Text>
  </Pressable>;
}

/**
 * 快速对话 (2.25): agent profile → project → workspace (existing, or a new worktree on an existing branch / branched
 * off) → first message. An existing workspace keeps its own branch (Paseo isolation); the branch picker only arms a
 * NEW worktree, and only for git projects. Creation runs server-side (`observatory.quickchat.create`).
 */
export function QuickChatSheet({ theme, open, onClose, onCreated }: { theme: PluginTheme; open: boolean; onClose: () => void; onCreated?: (agentId: string) => void }) {
  const toast = useToast(), create = useRpc(quickChatCreateRpc), profileList = useRpc(listProfiles);
  const optionsRpc = useRpc(quickChatOptionsRpc), branchList = useRpc(quickChatBranchesRpc);
  const profiles = useQuery({ queryKey: ["c4isr", "quick-chat", "profiles"], enabled: open, staleTime: 60_000, refetchOnWindowFocus: false, retry: 1,
    queryFn: async () => (await profileList({})).profiles as ProfileEntry[] });
  const options = useQuery({ queryKey: ["c4isr", "quick-chat", "options"], enabled: open, staleTime: 15_000, refetchOnWindowFocus: false, retry: 1,
    queryFn: async () => (await optionsRpc({})) as { projects: QuickChatProject[]; workspaces: QuickChatWorkspace[] } });
  const [profileId, setProfileId] = useState<string | null>(null), [projectId, setProjectId] = useState<string | null>(null);
  // 落点: an existing workspace id, or the new-worktree mode with a branch pick (existing name / branch-off).
  const [workspaceId, setWorkspaceId] = useState<string | null>(null), [newWorktree, setNewWorktree] = useState(false);
  const [checkoutBranch, setCheckoutBranch] = useState<string | null>(null), [branchOff, setBranchOff] = useState(false), [newBranch, setNewBranch] = useState("");
  const [prompt, setPrompt] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const projects = options.data?.projects ?? [], workspaces = useMemo(() => (options.data?.workspaces ?? []).filter(entry => entry.projectId === projectId), [options.data, projectId]);
  const project = projects.find(entry => entry.id === projectId) ?? null;
  const branches = useQuery({ queryKey: ["c4isr", "quick-chat", "branches", projectId], enabled: open && !!projectId && project?.git === true && newWorktree,
    staleTime: 30_000, refetchOnWindowFocus: false, retry: 1, queryFn: () => branchList({ projectId: projectId! }) });
  // Defaults on open: clear the draft; first profile / project / workspace preselect as their lists arrive.
  useEffect(() => { if (!open) return; setError(null); setPrompt(""); setNewBranch(""); }, [open]);
  useEffect(() => { if (open && !profileId && profiles.data?.length) setProfileId(profiles.data[0].id); }, [open, profiles.data, profileId]);
  useEffect(() => { if (open && !projectId && projects.length) setProjectId(projects[0].id); }, [open, projects, projectId]);
  // Changing the project resets the workspace half and lands on its first workspace.
  useEffect(() => { if (!projectId) return; setWorkspaceId(null); setNewWorktree(false); setBranchOff(false); setCheckoutBranch(null);
    const first = (options.data?.workspaces ?? []).find(entry => entry.projectId === projectId); if (first) setWorkspaceId(first.id); }, [projectId, options.data]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!newWorktree || branchOff || checkoutBranch || !branches.data) return; const first = branches.data.branches[0]; if (first) setCheckoutBranch(first); }, [newWorktree, branchOff, checkoutBranch, branches.data]);
  const ready = !!profileId && !!prompt.trim() && (newWorktree ? branchOff ? !!newBranch.trim() : !!checkoutBranch : !!workspaceId);
  const start = async () => {
    if (!profileId || !ready) return;
    setBusy(true); setError(null);
    try {
      const place = newWorktree ? branchOff ? { projectId: projectId!, branchOff: { newBranch: newBranch.trim() } } : { projectId: projectId!, checkoutBranch: checkoutBranch! } : { workspaceId: workspaceId! };
      const result = await create({ profileId, prompt: prompt.trim(), ...place });
      if (result.error || !result.agentId) throw new Error(result.error || t("coreQuickChat.failed"));
      toast.show(t("coreQuickChat.started"), { variant: "success" });
      onCreated?.(result.agentId); onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason ?? "") || t("coreQuickChat.failed"));
    } finally { setBusy(false); }
  };
  return <Sheet title={t("coreQuickChat.sheetTitle")} open={open} onClose={onClose}>
    <View style={{ gap: space.sm }}>
      <PaneLabel theme={theme} icon="UserRoundCog" tone="violet">{t("coreQuickChat.whichAgent")}</PaneLabel>
      {profiles.isPending ? <Skeleton theme={theme} rows={2} /> : null}
      {profiles.error ? <Banner theme={theme} tone="danger" message={t("coreQuickChat.loadFailed", { value1: profiles.error.message })} /> : null}
      {profiles.data && !profiles.data.length ? <Banner theme={theme} tone="warning" message={t("coreQuickChat.noProfiles")} /> : null}
      <View accessibilityRole="radiogroup" style={{ gap: space.xs }}>
        {(profiles.data ?? []).map(item => <Row key={item.id} theme={theme} selected={item.id === profileId} label={item.name}
          note={[item.provider, item.model].filter(Boolean).join(" · ")} onPress={() => setProfileId(item.id)} />)}
      </View>
    </View>
    <View style={{ gap: space.sm }}>
      <PaneLabel theme={theme} icon="FolderOpen" tone="violet">{t("coreQuickChat.whichProject")}</PaneLabel>
      {options.isPending ? <Skeleton theme={theme} rows={2} /> : null}
      {options.error ? <Banner theme={theme} tone="danger" message={t("coreQuickChat.loadFailed", { value1: options.error.message })} /> : null}
      {options.data && !projects.length ? <Banner theme={theme} tone="warning" message={t("coreQuickChat.noProjects")} /> : null}
      <View accessibilityRole="radiogroup" style={{ gap: space.xs }}>
        {projects.map(item => <Row key={item.id} theme={theme} selected={item.id === projectId} label={item.name} note={item.path} onPress={() => setProjectId(item.id)} />)}
      </View>
    </View>
    {projectId ? <View style={{ gap: space.sm }}>
      <PaneLabel theme={theme} icon="Boxes" tone="violet">{t("coreQuickChat.whichWorkspace")}</PaneLabel>
      <View accessibilityRole="radiogroup" style={{ gap: space.xs }}>
        {workspaces.map(item => <Row key={item.id} theme={theme} selected={!newWorktree && item.id === workspaceId} label={item.name}
          note={item.directory} badge={item.worktree ? null : t("coreQuickChat.localDir")}
          onPress={() => { setNewWorktree(false); setWorkspaceId(item.id); }} />)}
        {project?.git ? <Row theme={theme} selected={newWorktree} label={t("coreQuickChat.newWorktree")} note={t("coreQuickChat.newWorktreeHint")}
          onPress={() => { setNewWorktree(true); setWorkspaceId(null); }} /> : null}
      </View>
    </View> : null}
    {projectId && newWorktree && project?.git ? <View style={{ gap: space.sm }}>
      <PaneLabel theme={theme} icon="GitBranch" tone="violet">{t("coreQuickChat.whichBranch")}</PaneLabel>
      {branches.isPending ? <Skeleton theme={theme} rows={2} /> : null}
      <View accessibilityRole="radiogroup" style={{ gap: space.xs }}>
        {(branches.data?.branches ?? []).slice(0, 30).map(name => <Row key={name} theme={theme} selected={!branchOff && name === checkoutBranch} label={name}
          onPress={() => { setBranchOff(false); setCheckoutBranch(name); }} />)}
        <Row theme={theme} selected={branchOff} label={t("coreQuickChat.branchOff")} onPress={() => setBranchOff(true)} />
      </View>
      {branchOff ? <TextField theme={theme} label={t("coreQuickChat.newBranchName")} value={newBranch} onChangeText={setNewBranch}
        placeholder={t("coreQuickChat.newBranchPlaceholder")} /> : null}
    </View> : null}
    <TextField theme={theme} label={t("coreQuickChat.firstMessage")} value={prompt} onChangeText={setPrompt} multiline minHeight={120}
      placeholder={t("coreQuickChat.firstMessagePlaceholder")} />
    {error ? <Banner theme={theme} tone="danger" message={error} /> : null}
    <View style={{ flexDirection: "row", gap: space.sm, justifyContent: "flex-end" }}>
      <Button theme={theme} label={t("coreQuickChat.cancel")} onPress={onClose} />
      <Button theme={theme} variant="primary" icon="Plus" label={t("coreQuickChat.start")} busy={busy} disabled={busy || !ready} onPress={() => void start()} />
    </View>
  </Sheet>;
}

import { t } from "../shared/text";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View, type NativeSyntheticEvent, type TextInputKeyPressEventData } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { Icon, useToast } from "@getpaseo/plugin/client/react-native";
import { listProfiles } from "../shared/profiles";
import { quickChatBranchesRpc, quickChatCreateRpc, quickChatOptionsRpc, type QuickChatProject, type QuickChatWorkspace } from "../shared/quick-chat";
import { useQuery } from "@tanstack/react-query";
import { aria, Banner, Button, Skeleton, TextField, WideSheet, fontSize, hairline, hue, radius, space, withAlpha } from "./kit";
import { PaneLabel } from "./ui";
import { newTodoId } from "../shared/todo";
import { useSaveTodo } from "./use-todos";

interface ProfileEntry { id: string; name: string; provider: string; model?: string }
/** 打开时吃当前看板筛选做默认：项目按 id 或路径匹配（dashboard 的 projectKey 兜底是根路径），工作空间按 id，分支按名。 */
export interface QuickChatPreset { project?: string; workspace?: string; branch?: string }

/** One pickable chip: only as wide as its text, wrapping inline with siblings. Violet ring + Check when selected. */
function Chip({ theme, selected, label, note, onPress }: {
  theme: PluginTheme; selected: boolean; label: string; note?: string | null; onPress: () => void;
}) {
  const { colors } = theme, violet = hue(theme, "violet");
  return <Pressable accessibilityRole="radio" accessibilityLabel={label} {...aria({ checked: selected })} onPress={onPress}
    style={state => ({ flexDirection: "row", alignItems: "center", gap: space.xs + 1, maxWidth: 300, paddingHorizontal: space.sm, minHeight: 30, borderRadius: radius.sm,
      borderWidth: selected ? 1.5 : hairline, borderColor: selected ? violet : colors.border,
      backgroundColor: selected ? withAlpha(violet, 0.1) : (state as { hovered?: boolean }).hovered ? colors.surface1 : "transparent" })}>
    {selected ? <Icon name="Check" size={12} color={violet} /> : null}
    <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: fontSize.small, fontWeight: selected ? "700" : "500" }}>{label}</Text>
    {note ? <Text numberOfLines={1} style={{ color: colors.foregroundMuted, fontSize: fontSize.meta }}>{note}</Text> : null}
  </Pressable>;
}

/** Muted path shown at a section label's right edge for the currently picked row. */
function TrailPath({ theme, value }: { theme: PluginTheme; value?: string | null }) {
  return value ? <Text numberOfLines={1} style={{ maxWidth: 340, color: theme.colors.foregroundMuted, fontSize: fontSize.meta }}>{value}</Text> : null;
}

/**
 * 首条消息输入框：Enter 创建，Shift+Enter 换行。kit 的 TextField 不暴露按键处理（标准件不单改），照 inline-reply 的
 * 既有模式（blurOnSubmit=false + IME 守卫）在业务层实现：中文输入法选词的回车（isComposing / keyCode 229 /
 * compositionend 后一帧）不触发创建。ready 为假时回车落在文本里换行，不拦。
 */
function PromptField({ theme, value, onChangeText, ready, onSubmit }: {
  theme: PluginTheme; value: string; onChangeText: (value: string) => void; ready: boolean; onSubmit: () => void;
}) {
  const { colors } = theme;
  const input = useRef<TextInput>(null), imeLock = useRef(false), imeEpoch = useRef(0);
  useEffect(() => {
    const node = input.current as unknown as { addEventListener?: (type: string, listener: () => void) => void; removeEventListener?: (type: string, listener: () => void) => void } | null;
    if (!node?.addEventListener || !node.removeEventListener) return;
    const start = () => { imeLock.current = true; imeEpoch.current += 1; };
    const end = () => {
      const epoch = imeEpoch.current;
      requestAnimationFrame(() => { if (imeEpoch.current === epoch) imeLock.current = false; });
    };
    node.addEventListener("compositionstart", start);
    node.addEventListener("compositionend", end);
    return () => { node.removeEventListener!("compositionstart", start); node.removeEventListener!("compositionend", end); };
  }, []);
  const onKeyPress = (event: NativeSyntheticEvent<TextInputKeyPressEventData> & { shiftKey?: boolean; key?: string; isComposing?: boolean; preventDefault: () => void }) => {
    const native = event.nativeEvent as TextInputKeyPressEventData & { isComposing?: boolean; keyCode?: number };
    if (imeLock.current || event.isComposing || native.isComposing || native.keyCode === 229) return;
    if ((native.key || event.key) !== "Enter" || event.shiftKey || !ready) return;
    event.preventDefault();
    onSubmit();
  };
  return <View style={{ gap: space.xs }}>
    <TextInput ref={input} accessibilityLabel={t("coreQuickChat.firstMessage")} value={value} onChangeText={onChangeText}
      placeholder={t("coreQuickChat.firstMessagePlaceholder")} placeholderTextColor={colors.foregroundMuted}
      multiline textAlignVertical="top" blurOnSubmit={false} onKeyPress={onKeyPress}
      style={{ color: colors.foreground, backgroundColor: colors.surface2, borderRadius: radius.md, minHeight: 260, paddingHorizontal: space.md, paddingVertical: space.sm, fontSize: fontSize.body, lineHeight: 20 }} />
    <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta }}>{t("coreQuickChat.enterHint")}</Text>
  </View>;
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
 * 快速想法 (2.25): agent profile → project → workspace (existing, or a new worktree on an existing branch / branched
 * off) → first message. 左右布局：左边四段选择，右边首条消息，底部按钮。An existing workspace keeps its own branch
 * (Paseo isolation); the branch picker only arms a NEW worktree, and only for git projects. 当前看板的项目/工作空间/
 * 分支筛选经 `preset` 变成默认选中（对得上才吃，对不上落回第一项）。Creation runs server-side
 * (`observatory.quickchat.create`).
 */
export function QuickChatSheet({ theme, open, onClose, preset, onCreated }: { theme: PluginTheme; open: boolean; onClose: () => void; preset?: QuickChatPreset; onCreated?: (agentId: string) => void }) {
  const toast = useToast(), create = useRpc(quickChatCreateRpc), profileList = useRpc(listProfiles);
  const optionsRpc = useRpc(quickChatOptionsRpc), branchList = useRpc(quickChatBranchesRpc);
  const profiles = useQuery({ queryKey: ["c4isr", "quick-chat", "profiles"], enabled: open, staleTime: 60_000, refetchOnWindowFocus: false, retry: 1,
    queryFn: async () => (await profileList({})).profiles as ProfileEntry[] });
  const options = useQuery({ queryKey: ["c4isr", "quick-chat", "options"], enabled: open, staleTime: 15_000, refetchOnWindowFocus: false, retry: 1,
    queryFn: async () => (await optionsRpc({})) as { projects: QuickChatProject[]; workspaces: QuickChatWorkspace[] } });
  const [profileId, setProfileId] = useState<string | null>(null), [projectId, setProjectId] = useState<string | null>(null);
  // 落点: an existing workspace id, or the new-worktree mode with a branch pick (existing name / branch-off). Both may
  // stay unset (暂不选择): no workspace means the session lands in the project root, no project means an idea for later.
  const [workspaceId, setWorkspaceId] = useState<string | null>(null), [newWorktree, setNewWorktree] = useState(false);
  const [checkoutBranch, setCheckoutBranch] = useState<string | null>(null), [branchOff, setBranchOff] = useState(false), [newBranch, setNewBranch] = useState("");
  const [prompt, setPrompt] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const save = useSaveTodo();
  const projects = options.data?.projects ?? [], workspaces = useMemo(() => (options.data?.workspaces ?? []).filter(entry => entry.projectId === projectId), [options.data, projectId]);
  const project = projects.find(entry => entry.id === projectId) ?? null;
  // 分支段在「新建工作空间」才出现；有分支筛选预设时提前把分支列表读来，等它到了再切预设。
  const branches = useQuery({ queryKey: ["c4isr", "quick-chat", "branches", projectId], enabled: open && !!projectId && project?.git === true,
    staleTime: 30_000, refetchOnWindowFocus: false, retry: 1, queryFn: () => branchList({ projectId: projectId! }) });
  // 暂不选择 is a real choice: once the user makes it, the auto-picks below must not put a value back.
  const touched = useRef({ agent: false, project: false });
  const pickAgent = (value: string | null) => { touched.current.agent = true; setProfileId(value); };
  const pickProject = (value: string | null) => { touched.current.project = true; setProjectId(value); };
  // Defaults on open: clear the draft and the picks (sheet stays mounted, so preset re-applies fresh each open).
  useEffect(() => { if (!open) return; setError(null); setPrompt(""); setNewBranch(""); setProjectId(null); setProfileId(null);
    touched.current = { agent: false, project: false }; }, [open]);
  useEffect(() => { if (!open || touched.current.agent || profileId || !profiles.data?.length) return; setProfileId(profiles.data[0].id); }, [open, profiles.data, profileId]);
  // 项目默认：工作空间筛选最具体（它定了项目），项目筛选按 id/根路径匹配，都没有落第一项。
  useEffect(() => {
    if (!open || touched.current.project || projectId || !options.data?.projects.length) return;
    const { projects: picks, workspaces: all } = options.data;
    const presetWorkspace = preset?.workspace ? all.find(entry => entry.id === preset.workspace) : undefined;
    const byFilter = preset?.project ? picks.find(entry => entry.id === preset.project || entry.path === preset.project) : undefined;
    const pick = presetWorkspace ? picks.find(entry => entry.id === presetWorkspace.projectId) ?? byFilter ?? picks[0] : byFilter ?? picks[0];
    setProjectId(pick.id);
  }, [open, options.data, projectId, preset]); // eslint-disable-line react-hooks/exhaustive-deps
  // Changing the project resets the workspace half: the preset's workspace (same project) wins, else its first.
  useEffect(() => { if (!projectId || !options.data) return; setWorkspaceId(null); setNewWorktree(false); setBranchOff(false); setCheckoutBranch(null);
    const list = options.data.workspaces.filter(entry => entry.projectId === projectId);
    const presetWorkspace = preset?.workspace && (!preset.project || preset.project === projectId) ? list.find(entry => entry.id === preset.workspace) : undefined;
    if (presetWorkspace) setWorkspaceId(presetWorkspace.id); else if (list.length) setWorkspaceId(list[0].id); }, [projectId, options.data]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!newWorktree || branchOff || checkoutBranch || !branches.data) return; const first = branches.data.branches[0]; if (first) setCheckoutBranch(first); }, [newWorktree, branchOff, checkoutBranch, branches.data]);
  // 分支筛选预设：只在没钉工作空间时吃——筛了工作空间以它为准；分支在 git 列表里对上才切「新建工作空间」。
  useEffect(() => {
    if (!preset?.branch || preset.workspace || !branches.data || branchOff || checkoutBranch) return;
    if (!branches.data.branches.includes(preset.branch)) return;
    setNewWorktree(true); setWorkspaceId(null); setBranchOff(false); setCheckoutBranch(preset.branch);
  }, [preset, branches.data, branchOff, checkoutBranch]); // eslint-disable-line react-hooks/exhaustive-deps
  const pickedProfile = profiles.data?.find(item => item.id === profileId) ?? null;
  const profileInfo = pickedProfile ? [pickedProfile.provider, pickedProfile.model].filter(Boolean).join(" · ") : t("coreQuickChat.skipAgentHint");
  // 发起 only needs a place; every level above it may stay 暂不选择 (project root, host default model).
  const canStart = !!prompt.trim() && !!projectId && (newWorktree ? branchOff ? !!newBranch.trim() : !!checkoutBranch : true);
  const start = async () => {
    if (!canStart) return;
    setBusy(true); setError(null);
    try {
      const place = newWorktree
        ? branchOff ? { projectId: projectId!, branchOff: { newBranch: newBranch.trim() } } : { projectId: projectId!, checkoutBranch: checkoutBranch! }
        : workspaceId ? { workspaceId } : { projectId: projectId! };
      const result = await create({ ...(profileId ? { profileId } : {}), prompt: prompt.trim(), ...place });
      if (result.error || !result.agentId) throw new Error(result.error || t("coreQuickChat.failed"));
      toast.show(t("coreQuickChat.started"), { variant: "success" });
      onCreated?.(result.agentId); onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason ?? "") || t("coreQuickChat.failed"));
    } finally { setBusy(false); }
  };
  /** 暂不选择 a project: park the text in the backlog as an idea, assigned to whatever was picked so far. */
  const saveIdea = () => {
    const text = prompt.trim(), [first = "", ...rest] = text.split("\n");
    const workspace = !newWorktree ? workspaces.find(entry => entry.id === workspaceId) : undefined;
    const branch = newWorktree
      ? (branchOff ? newBranch.trim() || null : checkoutBranch)
      : workspace?.branch ?? null;
    const agent = { profileId: profileId || null, profileName: pickedProfile?.name ?? null, projectName: project?.name ?? null, branch };
    const assign = projectId && workspace
      ? { workspaceId: workspace.id, workspaceName: workspace.name || workspace.directory, cwd: null, providerModel: null, ...agent }
      : projectId && project
        ? { workspaceId: null, workspaceName: null, cwd: project.path, providerModel: null, ...agent }
        : null;
    const now = new Date().toISOString();
    save.mutate({ id: newTodoId(), title: first.trim().slice(0, 200) || text.slice(0, 200), note: rest.join("\n").trim() || null, brief: text || null,
      skills: [], status: assign ? "ready" : "backlog", createdAt: now, updatedAt: now, assign, run: null }, {
      onSuccess: result => { if (result.error) { setError(result.error); return; } toast.show(t("coreQuickChat.savedIdea"), { variant: "success" }); onClose(); },
      onError: reason => setError(reason instanceof Error ? reason.message : t("coreQuickChat.saveFailed")),
    });
  };

  const picks = <View style={{ gap: space.md }}>
    <View style={{ gap: space.sm }}>
      <PaneLabel theme={theme} tone="violet" trailing={<TrailPath theme={theme} value={profileInfo} />}>{t("coreQuickChat.whichAgent")}</PaneLabel>
      {profiles.isPending ? <Skeleton theme={theme} rows={2} /> : null}
      {profiles.error ? <Banner theme={theme} tone="danger" message={t("coreQuickChat.loadFailed", { value1: profiles.error.message })} /> : null}
      {profiles.data && !profiles.data.length ? <Banner theme={theme} tone="warning" message={t("coreQuickChat.noProfiles")} /> : null}
      <View accessibilityRole="radiogroup" style={{ flexDirection: "row", flexWrap: "wrap", gap: space.xs }}>
        <Chip theme={theme} selected={!profileId} label={t("coreQuickChat.skip")} onPress={() => pickAgent(null)} />
        {(profiles.data ?? []).map(item => <Chip key={item.id} theme={theme} selected={item.id === profileId} label={item.name}
          onPress={() => pickAgent(item.id)} />)}
      </View>
    </View>
    <View style={{ gap: space.sm }}>
      <PaneLabel theme={theme} tone="violet" trailing={<TrailPath theme={theme} value={project?.path} />}>{t("coreQuickChat.whichProject")}</PaneLabel>
      {options.isPending ? <Skeleton theme={theme} rows={2} /> : null}
      {options.error ? <Banner theme={theme} tone="danger" message={t("coreQuickChat.loadFailed", { value1: options.error.message })} /> : null}
      {options.data && !projects.length ? <Banner theme={theme} tone="warning" message={t("coreQuickChat.noProjects")} /> : null}
      <View accessibilityRole="radiogroup" style={{ flexDirection: "row", flexWrap: "wrap", gap: space.xs }}>
        <Chip theme={theme} selected={!projectId} label={t("coreQuickChat.skip")} onPress={() => pickProject(null)} />
        {projects.map(item => <Chip key={item.id} theme={theme} selected={item.id === projectId} label={item.name} onPress={() => pickProject(item.id)} />)}
      </View>
      {!projectId ? <Banner theme={theme} tone="neutral" message={t("coreQuickChat.skipProjectHint")} /> : null}
    </View>
    {projectId ? <View style={{ gap: space.sm }}>
      <PaneLabel theme={theme} tone="violet"
        trailing={<TrailPath theme={theme} value={newWorktree ? null : (() => {
          const workspace = workspaces.find(item => item.id === workspaceId);
          if (!workspace) return project?.path ?? null;
          return workspace.directory ?? null;
        })()} />}>{t("coreQuickChat.whichWorkspace")}</PaneLabel>
      <View accessibilityRole="radiogroup" style={{ flexDirection: "row", flexWrap: "wrap", gap: space.xs }}>
        <Chip theme={theme} selected={!newWorktree && !workspaceId} label={t("coreQuickChat.skip")}
          onPress={() => { setNewWorktree(false); setWorkspaceId(null); }} />
        {workspaces.map(item => <Chip key={item.id} theme={theme} selected={!newWorktree && item.id === workspaceId} label={item.name}
          onPress={() => { setNewWorktree(false); setWorkspaceId(item.id); }} />)}
        {project?.git ? <Chip theme={theme} selected={newWorktree} label={t("coreQuickChat.newWorktree")}
          onPress={() => { setNewWorktree(true); setWorkspaceId(null); }} /> : null}
      </View>
    </View> : null}
    {projectId && project?.git ? <View style={{ gap: space.sm }}>
      <PaneLabel theme={theme} tone="violet"
        trailing={<TrailPath theme={theme} value={(() => {
          if (newWorktree) return branchOff ? (newBranch.trim() || null) : checkoutBranch;
          return workspaces.find(item => item.id === workspaceId)?.branch ?? null;
        })()} />}>{t("coreQuickChat.whichBranch")}</PaneLabel>
      {newWorktree ? <>
        {branches.isPending ? <Skeleton theme={theme} rows={2} /> : null}
        <View accessibilityRole="radiogroup" style={{ flexDirection: "row", flexWrap: "wrap", gap: space.xs }}>
          <Chip theme={theme} selected={!checkoutBranch && !branchOff} label={t("coreQuickChat.skip")}
            onPress={() => { setCheckoutBranch(null); setBranchOff(false); }} />
          {(branches.data?.branches ?? []).slice(0, 30).map(name => <Chip key={name} theme={theme} selected={!branchOff && name === checkoutBranch} label={name}
            onPress={() => { setBranchOff(false); setCheckoutBranch(name); }} />)}
          <Chip theme={theme} selected={branchOff} label={t("coreQuickChat.branchOff")} onPress={() => setBranchOff(true)} />
        </View>
        {branchOff ? <TextField theme={theme} label={t("coreQuickChat.newBranchName")} value={newBranch} onChangeText={setNewBranch}
          placeholder={t("coreQuickChat.newBranchPlaceholder")} /> : null}
      </> : (() => {
        const ws = workspaces.find(item => item.id === workspaceId);
        return ws?.branch ? <View accessibilityRole="radiogroup" style={{ flexDirection: "row", flexWrap: "wrap", gap: space.xs }}>
          <Chip theme={theme} selected label={ws.branch} onPress={() => {}} />
        </View> : null;
      })()}
    </View> : null}
  </View>;
  return <WideSheet theme={theme} title={t("coreQuickChat.sheetTitle")} open={open} onClose={onClose} width={1100} scrollable={false}>
    <View style={{ flex: 1, minHeight: 0 }}>
      <View style={{ flex: 1, minHeight: 0, flexDirection: "row", gap: space.xl }}>
        <ScrollView style={{ flex: 7, minWidth: 0, minHeight: 0 }} contentContainerStyle={{ gap: space.md, paddingBottom: space.sm }}>{picks}</ScrollView>
        <View style={{ flex: 5, minWidth: 0, minHeight: 0, paddingLeft: space.xl, borderLeftWidth: hairline, borderLeftColor: theme.colors.border, gap: space.sm }}>
          <PaneLabel theme={theme} tone="violet">{t("coreQuickChat.firstMessage")}</PaneLabel>
          <PromptField theme={theme} value={prompt} onChangeText={setPrompt} ready={canStart && !busy} onSubmit={() => void start()} />
          <View style={{ flex: 1 }}>{error ? <Banner theme={theme} tone="danger" message={error} /> : null}</View>
        </View>
      </View>
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: space.sm, paddingTop: space.md, marginTop: space.sm, borderTopWidth: hairline, borderTopColor: theme.colors.border }}>
        <Button theme={theme} label={t("coreQuickChat.cancel")} variant="ghost" onPress={onClose} />
        <Button theme={theme} label={t("coreQuickChat.saveIdea")} icon="Inbox" variant={canStart ? "secondary" : "primary"} busy={save.isPending}
          disabled={busy || save.isPending || !prompt.trim()} onPress={saveIdea} />
        <Button theme={theme} variant={canStart ? "primary" : "secondary"} icon="Plus" label={t("coreQuickChat.start")} busy={busy} disabled={busy || !canStart} onPress={() => void start()} />
      </View>
    </View>
  </WideSheet>;
}

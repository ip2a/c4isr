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
import { newTodoId, type Todo } from "../shared/todo";
import { useDispatchTodo, useSaveTodo } from "./use-todos";

interface ProfileEntry { id: string; name: string; provider: string; model?: string }
/** 打开时吃当前看板筛选做默认：项目按 id 或路径匹配（dashboard 的 projectKey 兜底是根路径），工作空间按 id，分支按名。 */
export interface QuickChatPreset { project?: string; workspace?: string; branch?: string }

const todoPrompt = (todo: Todo) => todo.brief?.trim() || [todo.title, todo.note].filter(Boolean).join("\n\n");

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
 * 快速想法 (2.25): agent profile → project → workspace → first message.
 * 驻留卡的「派发 / 打开」也走这张表：传入 `todo` 时预填并换成「保存 / 确认派发」。
 */
export function QuickChatSheet({ theme, open, onClose, preset, todo = null, onCreated }: {
  theme: PluginTheme; open: boolean; onClose: () => void; preset?: QuickChatPreset; todo?: Todo | null; onCreated?: (agentId: string) => void;
}) {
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
  const save = useSaveTodo(), dispatch = useDispatchTodo();
  // 编辑待办时：指派快照优先于看板筛选预设。
  const effectivePreset = useMemo<QuickChatPreset | undefined>(() => {
    if (!todo?.assign) return preset;
    return {
      workspace: todo.assign.workspaceId ?? undefined,
      project: todo.assign.projectName ?? todo.assign.cwd ?? preset?.project,
      branch: todo.assign.branch ?? preset?.branch,
    };
  }, [todo, preset]);
  const projects = options.data?.projects ?? [], workspaces = useMemo(() => (options.data?.workspaces ?? []).filter(entry => entry.projectId === projectId), [options.data, projectId]);
  const project = projects.find(entry => entry.id === projectId) ?? null;
  const branches = useQuery({ queryKey: ["c4isr", "quick-chat", "branches", projectId], enabled: open && !!projectId && project?.git === true,
    staleTime: 30_000, refetchOnWindowFocus: false, retry: 1, queryFn: () => branchList({ projectId: projectId! }) });
  const touched = useRef({ agent: false, project: false });
  const pickAgent = (value: string | null) => { touched.current.agent = true; setProfileId(value); };
  const pickProject = (value: string | null) => { touched.current.project = true; setProjectId(value); };
  // Defaults on open: sheet stays mounted, so each open re-seeds (todo 预填 / 空表清空).
  useEffect(() => {
    if (!open) return;
    setError(null); setNewBranch(""); setProjectId(null); setWorkspaceId(null); setNewWorktree(false); setBranchOff(false); setCheckoutBranch(null);
    if (todo) {
      setPrompt(todoPrompt(todo));
      setProfileId(todo.assign?.profileId ?? null);
      touched.current = { agent: true, project: false };
    } else {
      setPrompt(""); setProfileId(null);
      touched.current = { agent: false, project: false };
    }
  }, [open, todo]);
  useEffect(() => { if (!open || touched.current.agent || profileId || !profiles.data?.length) return; setProfileId(profiles.data[0].id); }, [open, profiles.data, profileId]);
  useEffect(() => {
    if (!open || touched.current.project || projectId || !options.data?.projects.length) return;
    const { projects: picks, workspaces: all } = options.data;
    const presetWorkspace = effectivePreset?.workspace ? all.find(entry => entry.id === effectivePreset.workspace) : undefined;
    const byFilter = effectivePreset?.project ? picks.find(entry => entry.id === effectivePreset.project || entry.path === effectivePreset.project || entry.name === effectivePreset.project) : undefined;
    const pick = presetWorkspace ? picks.find(entry => entry.id === presetWorkspace.projectId) ?? byFilter ?? picks[0] : byFilter ?? picks[0];
    setProjectId(pick.id);
  }, [open, options.data, projectId, effectivePreset]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!projectId || !options.data) return; setWorkspaceId(null); setNewWorktree(false); setBranchOff(false); setCheckoutBranch(null);
    const list = options.data.workspaces.filter(entry => entry.projectId === projectId);
    const presetWorkspace = effectivePreset?.workspace ? list.find(entry => entry.id === effectivePreset.workspace) : undefined;
    if (presetWorkspace) setWorkspaceId(presetWorkspace.id); else if (list.length) setWorkspaceId(list[0].id); }, [projectId, options.data]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!newWorktree || branchOff || checkoutBranch || !branches.data) return; const first = branches.data.branches[0]; if (first) setCheckoutBranch(first); }, [newWorktree, branchOff, checkoutBranch, branches.data]);
  useEffect(() => {
    if (!effectivePreset?.branch || effectivePreset.workspace || !branches.data || branchOff || checkoutBranch) return;
    if (!branches.data.branches.includes(effectivePreset.branch)) return;
    setNewWorktree(true); setWorkspaceId(null); setBranchOff(false); setCheckoutBranch(effectivePreset.branch);
  }, [effectivePreset, branches.data, branchOff, checkoutBranch]); // eslint-disable-line react-hooks/exhaustive-deps
  const pickedProfile = profiles.data?.find(item => item.id === profileId) ?? null;
  const profileInfo = pickedProfile ? [pickedProfile.provider, pickedProfile.model].filter(Boolean).join(" · ") : t("coreQuickChat.skipAgentHint");
  const canStart = !!prompt.trim() && !!projectId && (newWorktree ? branchOff ? !!newBranch.trim() : !!checkoutBranch : true);
  // 确认派发：Agent / 项目 / 工作空间 / 分支都不能是「暂不选择」。
  const workspaceBranch = workspaceId ? workspaces.find(entry => entry.id === workspaceId)?.branch : null;
  const canDispatch = !!prompt.trim() && !!profileId && !!projectId && (
    newWorktree
      ? (branchOff ? !!newBranch.trim() : !!checkoutBranch)
      : !!workspaceId && !!workspaceBranch
  );
  const buildAssign = (): Todo["assign"] => {
    const workspace = !newWorktree ? workspaces.find(entry => entry.id === workspaceId) : undefined;
    const branch = newWorktree
      ? (branchOff ? newBranch.trim() || null : checkoutBranch)
      : workspace?.branch ?? todo?.assign?.branch ?? null;
    // 卡片 Agent 行跟会话卡一样吃 provider · model，不写档案显示名（档案名可能是「实现 · 长程…」这类业务标题）。
    const providerModel = pickedProfile
      ? [pickedProfile.provider, pickedProfile.model].filter(Boolean).join(" · ") || null
      : null;
    const agent = { profileId: profileId || null, profileName: pickedProfile?.name ?? null, projectName: project?.name ?? null, branch, providerModel };
    if (projectId && workspace) return { workspaceId: workspace.id, workspaceName: workspace.name || workspace.directory, cwd: null, ...agent };
    if (projectId && project) return { workspaceId: null, workspaceName: null, cwd: project.path, ...agent };
    return null;
  };
  const buildTodo = (base: Todo | null): Todo => {
    const text = prompt.trim(), [first = "", ...rest] = text.split("\n");
    const assign = buildAssign();
    const now = new Date().toISOString();
    return {
      id: base?.id ?? newTodoId(),
      title: first.trim().slice(0, 200) || text.slice(0, 200),
      note: rest.join("\n").trim() || null,
      brief: text || null,
      skills: base?.skills ?? [],
      // 存想法一律驻留；派发由 dispatch RPC 改成 dispatched。旧 ready 保存时收回 backlog。
      status: base && base.status !== "backlog" && base.status !== "ready" ? base.status : "backlog",
      createdAt: base?.createdAt ?? now, updatedAt: now, assign, run: base?.run ?? null,
    };
  };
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
  const saveIdea = () => {
    save.mutate(buildTodo(null), {
      onSuccess: result => { if (result.error) { setError(result.error); return; } toast.show(t("coreQuickChat.savedIdea"), { variant: "success" }); onClose(); },
      onError: reason => setError(reason instanceof Error ? reason.message : t("coreQuickChat.saveFailed")),
    });
  };
  const persistTodo = (thenDispatch: boolean) => {
    if (!todo || !prompt.trim()) return;
    if (thenDispatch && !canDispatch) { setError(t("todo.assignFirst")); return; }
    const next = buildTodo(todo);
    save.mutate(next, {
      onSuccess: result => {
        if (result.error) { setError(result.error); return; }
        if (!thenDispatch) { toast.show(t("todo.save"), { variant: "success" }); onClose(); return; }
        dispatch.mutate(next.id, {
          onSuccess: dispatched => {
            if (dispatched.error) { setError(dispatched.error); return; }
            toast.show(t("todo.dispatched"), { variant: "success" });
            onClose();
          },
          onError: reason => setError(reason instanceof Error ? reason.message : t("coreQuickChat.saveFailed")),
        });
      },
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
          return workspaces.find(item => item.id === workspaceId)?.branch
            ?? todo?.assign?.branch
            ?? null;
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
        // 现有工作空间：分支随工作空间走；读不到时回退到待办快照，再不行显示「暂不选择」。
        const ws = workspaces.find(item => item.id === workspaceId);
        const name = ws?.branch || (!workspaceId ? null : todo?.assign?.branch) || null;
        return <View accessibilityRole="radiogroup" style={{ flexDirection: "row", flexWrap: "wrap", gap: space.xs }}>
          {name
            ? <Chip theme={theme} selected label={name} onPress={() => {}} />
            : <Chip theme={theme} selected label={t("coreQuickChat.skip")} onPress={() => {}} />}
        </View>;
      })()}
    </View> : null}
  </View>;
  const editing = !!todo;
  const pending = busy || save.isPending || dispatch.isPending;
  return <WideSheet theme={theme} title={editing ? t("todo.assignTitle") : t("coreQuickChat.sheetTitle")} open={open} onClose={onClose} width={1100} scrollable={false}>
    <View style={{ flex: 1, minHeight: 0 }}>
      <View style={{ flex: 1, minHeight: 0, flexDirection: "row", gap: space.xl }}>
        <ScrollView style={{ flex: 7, minWidth: 0, minHeight: 0 }} contentContainerStyle={{ gap: space.md, paddingBottom: space.sm }}>{picks}</ScrollView>
        <View style={{ flex: 5, minWidth: 0, minHeight: 0, paddingLeft: space.xl, borderLeftWidth: hairline, borderLeftColor: theme.colors.border, gap: space.sm }}>
          <PaneLabel theme={theme} tone="violet">{t("coreQuickChat.firstMessage")}</PaneLabel>
          <PromptField theme={theme} value={prompt} onChangeText={setPrompt} ready={(editing ? canDispatch : canStart) && !pending}
            onSubmit={() => editing ? persistTodo(true) : void start()} />
          <View style={{ flex: 1 }}>{error ? <Banner theme={theme} tone="danger" message={error} /> : null}</View>
        </View>
      </View>
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: space.sm, paddingTop: space.md, marginTop: space.sm, borderTopWidth: hairline, borderTopColor: theme.colors.border }}>
        <Button theme={theme} label={t("coreQuickChat.cancel")} variant="ghost" onPress={onClose} />
        {editing ? <>
          <Button theme={theme} label={t("todo.save")} variant="secondary" busy={save.isPending && !dispatch.isPending}
            disabled={pending || !prompt.trim()} onPress={() => persistTodo(false)} />
          <Button theme={theme} label={t("todo.confirmDispatch")} icon="Send" variant="primary" busy={dispatch.isPending}
            disabled={pending || !canDispatch} onPress={() => persistTodo(true)} />
        </> : <>
          <Button theme={theme} label={t("coreQuickChat.saveIdea")} icon="Inbox" variant={canStart ? "secondary" : "primary"} busy={save.isPending}
            disabled={pending || !prompt.trim()} onPress={saveIdea} />
          <Button theme={theme} variant={canStart ? "primary" : "secondary"} icon="Plus" label={t("coreQuickChat.start")} busy={busy} disabled={pending || !canStart} onPress={() => void start()} />
        </>}
      </View>
    </View>
  </WideSheet>;
}

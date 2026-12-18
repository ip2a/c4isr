import { t, type MessageId } from "../shared/text";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Pressable, Text, View, type LayoutChangeEvent } from "react-native";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { useRpc } from "@getpaseo/plugin/client";
import { Icon, ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/react-native";
import { useQuery } from "@tanstack/react-query";
import { columnGeometry, SESSION_COLUMN } from "../shared/dashboard-model";
import { polishTodo, todoTargets, newTodoId, type Todo } from "../shared/todo";
import { listProfiles } from "../shared/profiles";
import { useDeleteTodo, useDispatchTodo, useSaveTodo, useTodos } from "./use-todos";
import { Badge, Button, Chip, EmptyState, IconButton, MetaLine, Skeleton, TextField, WideSheet, fontSize, hairline, radius, relativeTime, space, toneColor } from "./kit";
import { BoardCard, BoardCardAction, BoardLaneHeader, boardLanePanel } from "./board-shell";
import type { Hue } from "./status";

/** 三列就是会话板的三条泳道: 同宽（320–360）、同面板色、同列头；只是卡片槽位换成待办卡。 */
const sections = [
  { key: "backlog", statuses: ["backlog", "ready"] as const, title: "todo.sectionBacklog" as const, icon: "Inbox", hue: "violet" as const },
  { key: "dispatched", statuses: ["dispatched"] as const, title: "todo.sectionDispatched" as const, icon: "Send", hue: "run" as const },
  { key: "done", statuses: ["done", "dropped"] as const, title: "todo.sectionDone" as const, icon: "Check", hue: "muted" as const },
] as const;
const skillPresets = ["todo.skillResearch", "todo.skillImplement", "todo.skillTest", "todo.skillDocs", "todo.skillRefactor", "todo.skillFix"] as const;

type TodoTone = "neutral" | "info" | "success" | "warning" | "danger" | "violet";
function todoLook(todo: Todo): { tone: TodoTone; caption: MessageId } {
  if (todo.status === "backlog") return { tone: "neutral", caption: "todo.captionBacklog" };
  if (todo.status === "ready") return { tone: "warning", caption: "todo.captionReady" };
  if (todo.status === "done") return { tone: "success", caption: "todo.captionCompleted" };
  if (todo.status === "dropped") return { tone: "neutral", caption: "todo.captionDropped" };
  const last = todo.run?.lastStatus ?? null;
  if (last === "error") return { tone: "danger", caption: "todo.captionError" };
  if (last === "closed") return { tone: "success", caption: "todo.captionDone" };
  if (last === "idle") return { tone: "violet", caption: "todo.captionIdle" };
  return { tone: "info", caption: "todo.captionDispatched" };
}

/**
 * 想法 / 委派同体的一张表（HandoffSheet 的官方样式：Sheet + TextField + Chip 单选/多选 + Banner + 底部按钮）。
 * 只有标题必填：其余都可以以后再补，「只是想法」直接保存即驻留。委派时才需要目标；工单可用 AI 完善后手改。
 */
function TodoSheet({ theme, todo, onClose, navigation }: {
  theme: PluginSurfaceProps["theme"]; todo: Todo | null; onClose: () => void; navigation: PluginSurfaceProps["navigation"];
}) {
  const { colors } = theme, toast = useToast();
  const targetsRpc = useRpc(todoTargets), profilesRpc = useRpc(listProfiles), polishRpc = useRpc(polishTodo);
  const targets = useQuery({ queryKey: ["c4isr", "todo-targets"], queryFn: () => targetsRpc({}), staleTime: 30_000 });
  const profiles = useQuery({ queryKey: ["c4isr", "profiles"], queryFn: async () => (await profilesRpc({})).profiles, staleTime: 60_000 });
  const save = useSaveTodo(), dispatch = useDispatchTodo(), remove = useDeleteTodo();
  const [title, setTitle] = useState(todo?.title ?? "");
  const [note, setNote] = useState(todo?.note ?? "");
  const [brief, setBrief] = useState(todo?.brief ?? "");
  const [skills, setSkills] = useState<string[]>(todo?.skills ?? []);
  const [skillDraft, setSkillDraft] = useState("");
  const [target, setTarget] = useState(todo?.assign?.workspaceId ?? (todo?.assign?.cwd ? "cwd" : ""));
  const [cwd, setCwd] = useState(todo?.assign?.cwd ?? "");
  const [profileId, setProfileId] = useState(todo?.assign?.profileId ?? "");
  const [polishing, setPolishing] = useState(false);
  const [restoreBrief, setRestoreBrief] = useState<string | null>(null);
  const jobKey = useRef(`polish-${todo?.id ?? newTodoId()}`).current;
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const busy = save.isPending || dispatch.isPending;
  const running = todo?.status === "dispatched";
  const profile = profiles.data?.find(entry => entry.id === profileId);
  const workspace = targets.data?.workspaces.find(entry => entry.id === target);
  const workspaces = targets.data?.workspaces;
  /** 工作区按项目分两行选：项目行定范围，工作区行只列该项目下的（RPC 顺序即宿主顺序）。 */
  const projects = useMemo(() => {
    const out: { id: string; name: string }[] = [];
    const seen = new Set<string>();
    for (const entry of workspaces ?? []) {
      if (seen.has(entry.projectId)) continue;
      seen.add(entry.projectId);
      out.push({ id: entry.projectId, name: entry.projectDisplayName || entry.projectId });
    }
    return out;
  }, [workspaces]);
  const activeProject = target && target !== "cwd" ? workspaces?.find(entry => entry.id === target)?.projectId ?? null : null;
  /** 新工单默认落在第一个项目的第一个工作区；用户点过任何 chip 就不再代选。 */
  const touchedTarget = useRef(false);
  const pickTarget = (value: string) => { touchedTarget.current = true; setTarget(value); };
  const pickProject = (projectId: string) => {
    touchedTarget.current = true;
    if (activeProject === projectId) return;
    setTarget(workspaces?.find(entry => entry.projectId === projectId)?.id ?? "");
  };
  useEffect(() => {
    if (todo || touchedTarget.current || !workspaces?.length) return;
    setTarget(workspaces[0].id);
  }, [todo, workspaces]);
  const hasTarget = target === "cwd" ? Boolean(cwd.trim()) : Boolean(workspace);
  const toggleSkill = (name: string) => setSkills(previous => previous.includes(name) ? previous.filter(entry => entry !== name) : [...previous, name].slice(0, 12));
  const addSkill = () => {
    const value = skillDraft.trim().slice(0, 60);
    if (value && !skills.includes(value)) setSkills(previous => [...previous, value].slice(0, 12));
    setSkillDraft("");
  };
  const build = (): Todo => {
    const now = new Date().toISOString();
    const assign = target === "cwd"
      ? { workspaceId: null, workspaceName: null, cwd: cwd.trim(), providerModel: todo?.assign?.providerModel ?? null, profileId: profileId || null, profileName: profile?.name ?? null }
      : workspace ? { workspaceId: workspace.id, workspaceName: workspace.name || workspace.directory, cwd: null, providerModel: null, profileId: profileId || null, profileName: profile?.name ?? null } : null;
    const status = todo && todo.status !== "backlog" && todo.status !== "ready" ? todo.status : assign ? "ready" : "backlog";
    return { id: todo?.id ?? newTodoId(), title: title.trim().slice(0, 200), note: note.trim() || null, brief: brief.trim() || null,
      skills, status, createdAt: todo?.createdAt ?? now, updatedAt: now, assign, run: todo?.run ?? null };
  };
  const failed = (error: unknown) => toast.error(error instanceof Error ? error.message : String(error));
  const persist = (thenDispatch: boolean) => {
    if (!title.trim()) { toast.error(t("todo.ideaLabel")); return; }
    if (thenDispatch && !hasTarget) { toast.error(t("todo.assignFirst")); return; }
    const next = build();
    save.mutate(next, {
      onSuccess: result => {
        if (result.error) { toast.error(result.error); return; }
        if (!thenDispatch) { onClose(); return; }
        dispatch.mutate(next.id, { onSuccess: dispatched => { if (dispatched.error) toast.error(dispatched.error); else toast.show(t("todo.dispatched"), { variant: "success" }); onClose(); }, onError: failed });
      },
      onError: failed,
    });
  };
  /** AI 只改写文字：就地轮询 helper，回填同一个输入框；原稿留在「还原」里。 */
  const polish = async () => {
    if (polishing || !title.trim()) return;
    setPolishing(true);
    const before = brief;
    try {
      await polishRpc({ action: "start", jobKey, title: title.trim(), note: note.trim() || null, brief: brief.trim(),
        target: workspace?.name || (target === "cwd" ? cwd.trim() : null) || null, profile: profile?.name ?? null, skills, providerModel: null });
      for (;;) {
        await new Promise(resolve => setTimeout(resolve, 1500));
        if (!alive.current) return;
        const state = await polishRpc({ action: "status", jobKey });
        if (state.state === "running") continue;
        if (state.state === "done" && state.text) { setRestoreBrief(before); setBrief(state.text); }
        else if (state.state === "error") toast.error(state.error ?? t("todo.polishFailed"));
        else if (state.state === "idle") { /* helper 进程换过代：任务丢了，按失败收场 */ toast.error(t("todo.polishFailed")); }
        break;
      }
    } catch (error) { if (alive.current) failed(error); }
    finally { if (alive.current) setPolishing(false); }
  };
  const openRun = () => { if (todo?.run && navigation) { Promise.resolve(navigation.openAgent({ agentId: todo.run.agentId })).catch(failed); onClose(); } };
  const actions = <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm, flexWrap: "wrap" }}>
    {todo ? <IconButton theme={theme} icon="Trash2" label={t("todo.delete")} tone="danger" onPress={() => { remove.mutate(todo.id, { onSuccess: () => onClose(), onError: failed }); }} /> : null}
    <View style={{ flex: 1 }} />
    <Button theme={theme} label={t("todo.cancel")} variant="ghost" onPress={onClose} />
    {running ? <>
      {navigation && todo?.run ? <Button theme={theme} label={t("todo.openSession")} icon="ExternalLink" variant="primary" onPress={openRun} /> : null}
    </> : <>
      <Button theme={theme} label={t("todo.save")} variant="secondary" disabled={busy || !title.trim()} onPress={() => persist(false)} />
      <Button theme={theme} label={t("todo.confirmDispatch")} icon="Send" variant="primary" busy={busy} disabled={busy || !title.trim() || !hasTarget} onPress={() => persist(true)} />
    </>}
  </View>;
  return <WideSheet theme={theme} title={todo ? t("todo.assignTitle") : t("todo.newTitle")} open onClose={onClose} width={920} scrollable={false}>
    <View style={{ flex: 1, minHeight: 0 }}>
      <View style={{ flex: 1, minHeight: 0, flexDirection: "row", gap: space.lg }}>
        <ScrollView style={{ flex: 1, minWidth: 0, minHeight: 0 }} contentContainerStyle={{ gap: space.md }} keyboardShouldPersistTaps="handled">
          <TextField theme={theme} label={t("todo.ideaLabel")} value={title} onChangeText={setTitle} placeholder={t("todo.ideaPlaceholder")} autoFocus={!todo} editable={!running} />
          <TextField theme={theme} label={t("todo.notePlaceholder")} value={note} onChangeText={setNote} multiline minHeight={72} editable={!running} placeholder={t("todo.noteHint")} />
          <View style={{ gap: space.xs + 2 }}>
            <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta, fontWeight: "500" }}>{t("todo.targetProject")}</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.xs }}>
              <Chip theme={theme} label={t("todo.unassigned")} selected={!target} onPress={() => pickTarget("")} />
              <Chip theme={theme} label={t("todo.customDirectory")} icon="FolderOpen" selected={target === "cwd"} onPress={() => pickTarget("cwd")} />
              {projects.map(entry => <Chip key={entry.id} theme={theme} label={entry.name} icon="Layers" selected={activeProject === entry.id} onPress={() => pickProject(entry.id)} />)}
            </View>
            {activeProject ? <>
              <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta, fontWeight: "500" }}>{t("todo.targetWorkspace")}</Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.xs }}>
                {(workspaces ?? []).filter(entry => entry.projectId === activeProject).map(entry => <Chip key={entry.id} theme={theme} label={entry.name || entry.directory || entry.id} icon="FolderGit2" selected={target === entry.id} onPress={() => pickTarget(entry.id)} />)}
              </View>
            </> : null}
            {targets.isPending ? <Skeleton theme={theme} rows={1} /> : null}
          </View>
          {target === "cwd" ? <TextField theme={theme} label={t("todo.cwdLabel")} value={cwd} onChangeText={setCwd} placeholder="/Volumes/..." /> : null}
          <View style={{ gap: space.xs + 2 }}>
            <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta, fontWeight: "500" }}>{t("todo.whichAgent")}</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.xs }}>
              <Chip theme={theme} label={t("todo.defaultAgent")} icon="Bot" selected={!profileId} onPress={() => setProfileId("")} />
              {(profiles.data ?? []).map(entry => <Chip key={entry.id} theme={theme} label={entry.name} selected={profileId === entry.id} onPress={() => setProfileId(entry.id)} />)}
            </View>
            {profile ? <MetaLine theme={theme} parts={[profile.provider, profile.model, profile.modeId, profile.thinkingOptionId]} /> : null}
          </View>
          <View style={{ gap: space.xs + 2 }}>
            <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta, fontWeight: "500" }}>{t("todo.skillsLabel")}</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.xs }}>
              {skillPresets.map(key => <Chip key={key} theme={theme} label={t(key)} selected={skills.includes(t(key))} onPress={() => toggleSkill(t(key))} />)}
              {skills.filter(entry => !skillPresets.some(key => t(key) === entry)).map(entry => <Chip key={entry} theme={theme} label={entry} selected onRemove={() => toggleSkill(entry)} />)}
            </View>
            <TextInput value={skillDraft} onChangeText={setSkillDraft} onSubmitEditing={addSkill} onBlur={addSkill} placeholder={t("todo.skillAddPlaceholder")} placeholderTextColor={colors.foregroundMuted}
              autoCapitalize="none" autoCorrect={false} accessibilityLabel={t("todo.skillsLabel")}
              style={{ color: colors.foreground, backgroundColor: colors.surface2, borderRadius: radius.md, minHeight: 32, paddingHorizontal: space.md, fontSize: fontSize.small }} />
          </View>
        </ScrollView>
        <View style={{ flex: 1, minWidth: 0, minHeight: 0, paddingLeft: space.lg, borderLeftWidth: hairline, borderLeftColor: colors.border, gap: space.md }}>
          <View style={{ flex: 1, minHeight: 0, gap: space.xs + 2 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
              <Text style={{ flex: 1, color: colors.foregroundMuted, fontSize: fontSize.meta, fontWeight: "500" }}>{t("todo.briefLabel")}</Text>
              {restoreBrief !== null ? <Button theme={theme} label={t("todo.restoreBrief")} variant="ghost" size="sm" icon="Undo2" onPress={() => { setBrief(restoreBrief); setRestoreBrief(null); }} /> : null}
              <Button theme={theme} label={t("todo.polish")} variant="secondary" size="sm" icon="Sparkles" busy={polishing} disabled={polishing || running || !title.trim()} onPress={() => void polish()} />
            </View>
            <View style={{ flex: 1, minHeight: 0 }}>
              <TextField theme={theme} label="" value={brief} onChangeText={setBrief} multiline minHeight={260} editable={!polishing && !running} placeholder={t("todo.briefPlaceholder")} hint={t("todo.briefHint")} />
            </View>
          </View>
          {running ? <View style={{ borderRadius: radius.md, backgroundColor: toneColor(theme, "info", "soft"), padding: space.sm }}>
            <Text style={{ color: colors.foreground, fontSize: fontSize.small }}>{t("todo.captionDispatched")}{todo?.run ? ` · ${relativeTime(todo.run.dispatchedAt)}` : ""}</Text>
          </View> : null}
          {actions}
        </View>
      </View>
    </View>
  </WideSheet>;
}

/** 空卡片 + 加号: 驻留列的采集入口（会话板的空态同款位置），不是顶部横幅。 */
function AddCard({ theme, onPress }: { theme: PluginSurfaceProps["theme"]; onPress: () => void }) {
  const { colors } = theme;
  return <Pressable accessibilityRole="button" accessibilityLabel={t("todo.addCard")} onPress={onPress}
    style={state => ({ marginBottom: space.sm, minHeight: 72, borderRadius: radius.md, borderWidth: hairline, borderStyle: "dashed", borderColor: colors.border,
      alignItems: "center", justifyContent: "center", gap: space.xs, flexDirection: "row", backgroundColor: state.pressed ? colors.surface2 : "transparent", opacity: state.pressed ? 0.85 : 1 })}>
    <Icon name="Plus" size={16} color={colors.foregroundMuted} />
    <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.small }}>{t("todo.addCard")}</Text>
  </Pressable>;
}

/** 会话卡同款外壳（board-shell.BoardCard）：点卡片打开表，悬停出高频动作，和会话卡一模一样的交互。 */
function TodoCard({ theme, todo, now, onOpen, onStatus, onDispatch, onOpenRun }: {
  theme: PluginSurfaceProps["theme"]; todo: Todo; now: number; onOpen: () => void;
  onStatus: (todo: Todo, status: Todo["status"]) => void; onDispatch: () => void; onOpenRun: () => void;
}) {
  const { colors } = theme;
  const look = todoLook(todo);
  const settled = todo.status === "done" || todo.status === "dropped";
  const preview = todo.brief || todo.note;
  return <View style={{ marginBottom: space.sm }}>
    <BoardCard theme={theme} onPress={onOpen} accessibilityLabel={todo.title}
      dimmed={settled}
      footer={<>
        {todo.status === "dispatched" && todo.run ? <BoardCardAction theme={theme} label={t("todo.openSession")} icon="ArrowUpRight" trailing onPress={onOpenRun} /> : null}
        {todo.status === "backlog" || todo.status === "ready" ? <BoardCardAction theme={theme} icon="Send" label={t("todo.dispatch")} onPress={onDispatch} /> : null}
        {!settled ? <BoardCardAction theme={theme} icon="Check" label={t("todo.complete")} onPress={() => onStatus(todo, "done")} /> : null}
        {todo.status === "dispatched" ? <BoardCardAction theme={theme} icon="EyeOff" label={t("todo.drop")} onPress={() => onStatus(todo, "dropped")} /> : null}
      </>}
      body={<View style={{ gap: space.xxs + 1 }}>
        <MetaLine theme={theme} parts={[todo.assign?.workspaceName ?? todo.assign?.cwd, todo.assign?.profileName]} />
        <Text numberOfLines={2} style={{ color: settled ? colors.foregroundMuted : colors.foreground, fontSize: fontSize.body, lineHeight: 20, fontWeight: "500", textDecorationLine: todo.status === "done" ? "line-through" : "none" }}>{todo.title}</Text>
        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: space.xxs + 1, minHeight: 18 }}>
          <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: toneColor(theme, look.tone, "mark") }} />
          <Text style={{ color: toneColor(theme, look.tone, "text"), fontSize: fontSize.meta, lineHeight: 17, fontWeight: "500" }}>{t(look.caption)}</Text>
          <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta }}>·</Text>
          <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta, fontVariant: ["tabular-nums"] }}>{relativeTime(todo.updatedAt, now)}</Text>
        </View>
        {preview ? <Text numberOfLines={3} style={{ color: colors.foregroundMuted, fontSize: fontSize.small, lineHeight: 17 }}>{preview}</Text> : null}
        {todo.skills.length ? <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.xs }}>{todo.skills.map(skill => <Badge key={skill} theme={theme} label={skill} tone="violet" />)}</View> : null}
      </View>} />
  </View>;
}

function TodoColumn({ theme, title, icon, hue, count, width, children }: {
  theme: PluginSurfaceProps["theme"]; title: string; icon: string; hue: Hue;
  count: number; width: number; children: ReactNode;
}) {
  return <View style={{ width, flexShrink: 0, minHeight: 0, borderRadius: radius.sm, backgroundColor: boardLanePanel(theme), overflow: "hidden", paddingTop: space.xs, paddingHorizontal: space.xs }}>
    <BoardLaneHeader theme={theme} title={title} count={count} icon={icon} hue={hue} spin={hue === "run"} />
    <ScrollView style={{ flex: 1, minHeight: 0 }} contentContainerStyle={{ paddingTop: space.xs, paddingBottom: space.xl }} keyboardShouldPersistTaps="handled">{children}</ScrollView>
  </View>;
}

/** 代办板: 与会话板同一套泳道/卡片外壳（board-shell），列宽固定 320、不铺满页面，宽了横向滚动。 */
export function TodoBoard({ theme, compact = false, navigation }: { theme: PluginSurfaceProps["theme"]; compact?: boolean; navigation?: PluginSurfaceProps["navigation"] }) {
  const { colors } = theme, toast = useToast();
  const query = useTodos();
  const todos = useMemo(() => query.data?.mode === "full" ? query.data.todos : [], [query.data]);
  const now = Date.now();
  const [width, setWidth] = useState(0);
  const [sheet, setSheet] = useState<Todo | "new" | null>(null);
  const save = useSaveTodo();
  const report = (error: string | null) => { if (error) toast.error(error); };
  const setStatus = (todo: Todo, status: Todo["status"]) =>
    save.mutate({ ...todo, status }, { onSuccess: result => report(result.error), onError: error => toast.error(error instanceof Error ? error.message : String(error)) });
  const columns = useMemo(() => sections.map(section => ({
    ...section, rows: todos.filter(todo => (section.statuses as readonly string[]).includes(todo.status)),
  })), [todos]);
  const geometry = useMemo(() => columnGeometry(width || 3 * SESSION_COLUMN.min + 2 * SESSION_COLUMN.gap + 2 * SESSION_COLUMN.inset, 3), [width]);
  const onLayout = (event: LayoutChangeEvent) => setWidth(Math.round(event.nativeEvent.layout.width));
  const openRun = (todo: Todo) => { if (todo.run && navigation) Promise.resolve(navigation.openAgent({ agentId: todo.run.agentId })).catch(error => toast.error(error instanceof Error ? error.message : String(error))); };
  const lanes = columns.map(section => <TodoColumn key={section.key} theme={theme} title={t(section.title)} icon={section.icon} hue={section.hue}
    count={section.rows.length} width={Math.min(geometry.columnWidth, SESSION_COLUMN.max)}>
    {section.key === "backlog" ? <AddCard theme={theme} onPress={() => setSheet("new")} /> : null}
    {!section.rows.length && section.key !== "backlog" ? <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.small, lineHeight: 19, paddingHorizontal: space.md, paddingTop: space.xs }}>{t("todo.empty")}</Text> : null}
    {section.rows.map(row => <TodoCard key={row.id} theme={theme} todo={row} now={now} onOpen={() => setSheet(row)} onDispatch={() => setSheet(row)}
      onStatus={setStatus} onOpenRun={() => openRun(row)} />)}
  </TodoColumn>);
  const board = query.isPending ? <View style={{ padding: space.md }}><Skeleton theme={theme} rows={5} /></View>
    : query.isError && !query.data ? <EmptyState theme={theme} icon="WifiOff" tone="danger" title={t("todo.empty")} message={query.error instanceof Error ? query.error.message : undefined} action={{ label: t("todo.capture"), onPress: () => void query.refetch() }} />
    : <ScrollView horizontal showsHorizontalScrollIndicator contentContainerStyle={{ flexDirection: "row", gap: space.sm, paddingHorizontal: SESSION_COLUMN.inset, minHeight: "100%" }}>{lanes}</ScrollView>;
  return <View onLayout={onLayout} style={{ flex: 1, minHeight: 0, backgroundColor: colors.surface0 }}>
    <View style={{ flex: 1, minHeight: 0 }}>{board}</View>
    {sheet ? <TodoSheet theme={theme} todo={sheet === "new" ? null : sheet} navigation={navigation} onClose={() => setSheet(null)} /> : null}
  </View>;
}

/** 会话板左侧「驻留」泳道：只放 backlog/ready，外壳与执行中列同款。 */
export function BacklogLane({ theme, width, navigation }: {
  theme: PluginSurfaceProps["theme"]; width: number; navigation?: PluginSurfaceProps["navigation"];
}) {
  const toast = useToast();
  const query = useTodos();
  const todos = useMemo(() => query.data?.mode === "full"
    ? query.data.todos.filter(todo => todo.status === "backlog" || todo.status === "ready") : [], [query.data]);
  const now = Date.now();
  const [sheet, setSheet] = useState<Todo | "new" | null>(null);
  const save = useSaveTodo();
  const report = (error: string | null) => { if (error) toast.error(error); };
  const setStatus = (todo: Todo, status: Todo["status"]) =>
    save.mutate({ ...todo, status }, { onSuccess: result => report(result.error), onError: error => toast.error(error instanceof Error ? error.message : String(error)) });
  return <>
    <TodoColumn theme={theme} title={t("todo.sectionBacklog")} icon="Inbox" hue="violet" count={todos.length} width={width}>
      <AddCard theme={theme} onPress={() => setSheet("new")} />
      {todos.map(row => <TodoCard key={row.id} theme={theme} todo={row} now={now} onOpen={() => setSheet(row)} onDispatch={() => setSheet(row)}
        onStatus={setStatus} onOpenRun={() => { if (row.run && navigation) Promise.resolve(navigation.openAgent({ agentId: row.run.agentId })).catch(error => toast.error(error instanceof Error ? error.message : String(error))); }} />)}
    </TodoColumn>
    {sheet ? <TodoSheet theme={theme} todo={sheet === "new" ? null : sheet} navigation={navigation} onClose={() => setSheet(null)} /> : null}
  </>;
}

/** The deep-link screen (command center): the same board, wrapped for a page of its own. */
export function TodoSurface({ theme, navigation }: PluginSurfaceProps) {
  return <View style={{ flex: 1, minHeight: 0, backgroundColor: theme.colors.surface0 }}><TodoBoard theme={theme} navigation={navigation} /></View>;
}

import { t, type MessageId } from "../shared/text";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Pressable, Text, View, type LayoutChangeEvent } from "react-native";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { useRpc } from "@getpaseo/plugin/client";
import { Icon, ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/react-native";
import { useQuery } from "@tanstack/react-query";
import { columnGeometry, SESSION_COLUMN } from "../shared/dashboard-model";
import { dispatchPrompt, todoTargets, type Todo } from "../shared/todo";
import { useDeleteTodo, useDispatchTodo, useSaveTodo, useTodos } from "./use-todos";
import { Button, EmptyState, IconButton, isDarkTheme, Sheet, Skeleton, fontSize, hairline, radius, relativeTime, space, toneColor } from "./kit";
import { mixHex } from "./session-list";
import { Spinner, hueColor } from "./status";

const newTodoId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const sections = [
  { key: "backlog", statuses: ["backlog", "ready"] as const, title: "todo.sectionBacklog" as const, icon: "Inbox", hue: "violet" as const },
  { key: "dispatched", statuses: ["dispatched"] as const, title: "todo.sectionDispatched" as const, icon: "Send", hue: "blue" as const },
  { key: "done", statuses: ["done", "dropped"] as const, title: "todo.sectionDone" as const, icon: "Check", hue: "green" as const },
] as const;

/** The session card's status-line grammar: a colored dot + caption, hue carries the meaning. */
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

/** The inline editor mounts only while expanded (keyed by updatedAt), so it always starts from the freshest values. */
function TodoEditor({ theme, todo, onDone, onStatus }: {
  theme: PluginSurfaceProps["theme"]; todo: Todo; onDone: () => void; onStatus: (todo: Todo, status: Todo["status"]) => void;
}) {
  const { colors } = theme;
  const [title, setTitle] = useState(todo.title);
  const [note, setNote] = useState(todo.note ?? "");
  const saveEdit = () => {
    const nextTitle = title.trim();
    if (!nextTitle) return;
    onDone();
    onStatus({ ...todo, title: nextTitle.slice(0, 200), note: note.trim() || null }, todo.status);
  };
  return <View style={{ gap: space.sm, paddingHorizontal: space.md, paddingBottom: space.sm }}>
    <TextInput value={title} onChangeText={setTitle} multiline accessibilityLabel={t("todo.save")} style={{ color: colors.foreground, fontSize: fontSize.body, borderRadius: radius.sm, backgroundColor: colors.surface2, paddingHorizontal: space.sm, paddingVertical: space.xs }} />
    <TextInput value={note} onChangeText={setNote} multiline placeholder={t("todo.notePlaceholder")} placeholderTextColor={colors.foregroundMuted} accessibilityLabel={t("todo.notePlaceholder")} style={{ color: colors.foreground, fontSize: fontSize.body, minHeight: 60, borderRadius: radius.sm, backgroundColor: colors.surface2, paddingHorizontal: space.sm, paddingVertical: space.xs }} />
    <View style={{ flexDirection: "row", gap: space.sm, justifyContent: "flex-end" }}>
      <Button theme={theme} label={t("todo.cancel")} variant="ghost" size="sm" onPress={onDone} />
      <Button theme={theme} label={t("todo.save")} variant="primary" size="sm" onPress={saveEdit} />
    </View>
  </View>;
}

/**
 * A todo card in the session card's anatomy (session-list.tsx): one card shell (hairline border, rest shadow),
 * meta target line, title, status line (dot + caption · time), note, and an always-visible action footer
 * (the session card's hover footer, minus the hover lift).
 */
function TodoCard({ theme, todo, now, editing, onEdit, onAssign, onStatus, onDelete }: {
  theme: PluginSurfaceProps["theme"]; todo: Todo; now: number; editing: boolean;
  onEdit: (id: string | null) => void; onAssign: (todo: Todo) => void;
  onStatus: (todo: Todo, status: Todo["status"]) => void; onDelete: (id: string) => void;
}) {
  const { colors } = theme;
  const dark = isDarkTheme(theme);
  const card = dark ? colors.surface2 : colors.surface0;
  const look = todoLook(todo);
  const settled = todo.status === "done" || todo.status === "dropped";
  const target = todo.assign?.workspaceName || todo.assign?.cwd || null;
  return <View style={{ marginBottom: space.sm, borderRadius: radius.md, borderWidth: hairline, borderColor: colors.border, backgroundColor: card, overflow: "hidden",
    boxShadow: `0px 1px 2px rgba(0, 0, 0, ${dark ? 0.18 : 0.06})` }}>
    <Pressable accessibilityRole="button" onPress={() => onEdit(editing ? null : todo.id)}
      style={{ paddingHorizontal: space.md, paddingTop: space.sm + 2, paddingBottom: space.sm + 2 }}>
      <View style={{ gap: space.xxs + 1 }}>
        {target ? <Text numberOfLines={1} style={{ color: colors.foregroundMuted, fontSize: fontSize.meta, lineHeight: 17 }}>
          <Text style={{ color: toneColor(theme, "info", "text") }}>{todo.assign?.workspaceName ?? t("todo.cwdLabel")}</Text>
          {todo.assign?.cwd ? <Text> · {todo.assign.cwd}</Text> : null}
        </Text> : null}
        <Text numberOfLines={2} style={{ color: settled ? colors.foregroundMuted : colors.foreground, fontSize: fontSize.body, lineHeight: 20, fontWeight: "500", textDecorationLine: todo.status === "done" ? "line-through" : "none" }}>{todo.title}</Text>
        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: space.xxs + 1, minHeight: 18 }}>
          <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: toneColor(theme, look.tone, "mark") }} />
          <Text style={{ color: toneColor(theme, look.tone, "text"), fontSize: fontSize.meta, lineHeight: 17, fontWeight: "500" }}>{t(look.caption)}</Text>
          <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta }}>·</Text>
          <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta, fontVariant: ["tabular-nums"] }}>{relativeTime(todo.updatedAt, now)}</Text>
        </View>
        {todo.note ? <Text numberOfLines={2} style={{ color: colors.foregroundMuted, fontSize: fontSize.small, lineHeight: 17 }}>{todo.note}</Text> : null}
      </View>
    </Pressable>
    {editing ? <TodoEditor theme={theme} todo={todo} onDone={() => onEdit(null)} onStatus={onStatus} /> : null}
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "flex-end", columnGap: space.md, minHeight: 34, paddingHorizontal: space.md, paddingBottom: space.xs + 1 }}>
      {todo.status === "backlog" || todo.status === "ready" ? <Button theme={theme} label={t("todo.dispatch")} icon="Send" size="sm" variant="secondary" onPress={() => onAssign(todo)} /> : null}
      {todo.status !== "done" && todo.status !== "dropped" ? <Button theme={theme} label={t("todo.complete")} icon="Check" size="sm" variant="ghost" onPress={() => onStatus(todo, "done")} /> : null}
      {todo.status === "dispatched" ? <Button theme={theme} label={t("todo.drop")} icon="EyeOff" size="sm" variant="ghost" onPress={() => onStatus(todo, "dropped")} /> : null}
      {todo.status === "backlog" || settled ? <IconButton theme={theme} icon="Trash2" label={t("todo.delete")} size="sm" onPress={() => onDelete(todo.id)} /> : null}
    </View>
  </View>;
}

/** 指派确认框: target + model + the full prompt, then 确认派发 / 只保存不派发 (multica 的 suppress_run). */
function AssignSheet({ theme, todo, onClose }: { theme: PluginSurfaceProps["theme"]; todo: Todo; onClose: () => void }) {
  const { colors } = theme, toast = useToast();
  const rpc = useRpc(todoTargets);
  const targets = useQuery({ queryKey: ["c4isr", "todo-targets"], queryFn: () => rpc({}), staleTime: 30_000 });
  const save = useSaveTodo(), dispatch = useDispatchTodo();
  const [workspaceId, setWorkspaceId] = useState<string | null>(todo.assign?.workspaceId ?? null);
  const [cwd, setCwd] = useState(todo.assign?.cwd ?? "");
  const [model, setModel] = useState(todo.assign?.providerModel ?? "");
  const [modelTouched, setModelTouched] = useState(Boolean(todo.assign?.providerModel));
  // Prefill the host's default model once targets arrive, unless the user typed one already.
  useEffect(() => {
    if (targets.data?.providerModel && !modelTouched) setModel(previous => previous || targets.data!.providerModel!);
  }, [targets.data, modelTouched]);
  const busy = save.isPending || dispatch.isPending;
  const go = (doDispatch: boolean) => {
    const assign = workspaceId
      ? { workspaceId, workspaceName: targets.data?.workspaces.find(w => w.id === workspaceId)?.name ?? null, cwd: null, providerModel: model.trim() || null }
      : { workspaceId: null, workspaceName: null, cwd: cwd.trim(), providerModel: model.trim() || null };
    if (!assign.workspaceId && !assign.cwd) { toast.error(t("todo.assignFirst")); return; }
    save.mutate({ ...todo, assign, status: doDispatch ? todo.status : "ready" }, {
      onSuccess: result => {
        if (result.error) { toast.error(result.error); return; }
        if (!doDispatch) { onClose(); return; }
        dispatch.mutate(todo.id, { onSuccess: dispatched => { if (dispatched.error) toast.error(dispatched.error); onClose(); }, onError: error => toast.error(error instanceof Error ? error.message : String(error)) });
      },
      onError: error => toast.error(error instanceof Error ? error.message : String(error)),
    });
  };
  return <Sheet title={t("todo.assignTitle")} open onClose={onClose}>
    <Text style={{ color: colors.foreground, fontSize: fontSize.content, fontWeight: "600" }}>{todo.title}</Text>
    <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta }}>{t("todo.targetWorkspace")}</Text>
    <ScrollView style={{ maxHeight: 180, borderRadius: radius.md, borderWidth: hairline, borderColor: colors.border }}>
      {targets.data?.workspaces.map(workspace => <Pressable key={workspace.id} accessibilityRole="button" onPress={() => setWorkspaceId(workspace.id === workspaceId ? null : workspace.id)}
        style={state => ({ flexDirection: "row", alignItems: "center", gap: space.sm, paddingHorizontal: space.sm, paddingVertical: space.sm, backgroundColor: state.pressed || workspace.id === workspaceId ? colors.surface2 : "transparent" })}>
        <Text numberOfLines={1} style={{ flex: 1, color: colors.foreground, fontSize: fontSize.small }}>{workspace.name || workspace.directory}</Text>
        {workspace.id === workspaceId ? <Text style={{ color: toneColor(theme, "accent"), fontSize: fontSize.small }}>✓</Text> : null}
      </Pressable>)}
      {targets.isLoading ? <View style={{ padding: space.md }}><Skeleton theme={theme} rows={2} /></View> : null}
    </ScrollView>
    <Pressable accessibilityRole="button" onPress={() => setWorkspaceId(null)} style={{ flexDirection: "row", alignItems: "center", gap: space.xs }}>
      <Text style={{ color: workspaceId === null ? toneColor(theme, "accent") : colors.foregroundMuted, fontSize: fontSize.meta }}>{workspaceId === null ? "✓ " : ""}{t("todo.noWorkspace")}</Text>
    </Pressable>
    {workspaceId === null ? <TextInput value={cwd} onChangeText={setCwd} autoCapitalize="none" autoCorrect={false} placeholder={`${t("todo.cwdLabel")} /Volumes/...`} placeholderTextColor={colors.foregroundMuted} accessibilityLabel={t("todo.cwdLabel")}
      style={{ color: colors.foreground, fontSize: fontSize.small, borderRadius: radius.sm, backgroundColor: colors.surface2, paddingHorizontal: space.sm, paddingVertical: space.xs }} /> : null}
    <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta }}>{t("todo.modelLabel")}</Text>
    <TextInput value={model} onChangeText={value => { setModelTouched(true); setModel(value); }} autoCapitalize="none" autoCorrect={false} placeholder={t("todo.modelDefault")} placeholderTextColor={colors.foregroundMuted} accessibilityLabel={t("todo.modelLabel")}
      style={{ color: colors.foreground, fontSize: fontSize.small, borderRadius: radius.sm, backgroundColor: colors.surface2, paddingHorizontal: space.sm, paddingVertical: space.xs }} />
    <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta }}>{t("todo.promptPreview")}</Text>
    <View style={{ borderRadius: radius.sm, backgroundColor: colors.surface2, padding: space.sm }}>
      <Text style={{ color: colors.foreground, fontSize: fontSize.small }}>{dispatchPrompt(todo)}</Text>
    </View>
    <View style={{ flexDirection: "row", gap: space.sm, justifyContent: "flex-end", flexWrap: "wrap" }}>
      <Button theme={theme} label={t("todo.cancel")} variant="ghost" onPress={onClose} />
      <Button theme={theme} label={t("todo.saveOnly")} variant="secondary" disabled={busy} onPress={() => go(false)} />
      <Button theme={theme} label={t("todo.confirmDispatch")} icon="Send" variant="primary" busy={busy} onPress={() => go(true)} />
    </View>
  </Sheet>;
}

/** One swimlane panel — same shell as SessionColumns' Column (panel fill, GroupHeader, card stack). */
function TodoColumn({ theme, title, icon, hue, count, empty, flex, width, children }: {
  theme: PluginSurfaceProps["theme"]; title: string; icon: string; hue: "violet" | "blue" | "green";
  count: number; empty: string; flex?: boolean; width?: number; children: ReactNode;
}) {
  const { colors } = theme;
  const dark = isDarkTheme(theme);
  const panel = dark ? colors.surface1 : mixHex(colors.surface1, colors.surface2, 0.5);
  const mark = hueColor(theme, hue), titleColor = hueColor(theme, hue, "text");
  return <View style={[{ minHeight: 0, borderRadius: radius.sm, backgroundColor: panel, overflow: "hidden", paddingTop: space.xs, paddingHorizontal: space.xs },
    flex ? { flex: 1 } : { width, flexShrink: 0 }]}>
    <View accessibilityRole="header" style={{ flexDirection: "row", alignItems: "center", gap: space.xs + 2, minHeight: 32, paddingHorizontal: space.md, paddingTop: space.sm }}>
      {hue === "blue" ? <Spinner size={12} color={mark} active={count > 0} /> : <Icon name={icon} size={12} color={mark} />}
      <Text style={{ color: titleColor, fontSize: fontSize.meta, fontWeight: "600" }}>{title}</Text>
      <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta, fontVariant: ["tabular-nums"] }}>{count}</Text>
    </View>
    <ScrollView style={{ flex: 1, minHeight: 0 }} contentContainerStyle={{ paddingTop: space.xs, paddingBottom: space.xl }} keyboardShouldPersistTaps="handled">
      {count ? children : <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.small, lineHeight: 19, paddingHorizontal: space.md, paddingTop: space.xs }}>{empty}</Text>}
    </ScrollView>
  </View>;
}

/** 代办板: capture row + three session-column swimlanes. Lives as an observatory tab and inside the todo screen. */
export function TodoBoard({ theme, compact = false }: { theme: PluginSurfaceProps["theme"]; compact?: boolean }) {
  const { colors } = theme, toast = useToast();
  const query = useTodos();
  const todos = useMemo(() => query.data?.mode === "full" ? query.data.todos : [], [query.data]);
  const now = Date.now();
  const [width, setWidth] = useState(0);
  const [capture, setCapture] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [assigning, setAssigning] = useState<Todo | null>(null);
  const save = useSaveTodo(), remove = useDeleteTodo();
  const report = useCallback((error: string | null) => { if (error) toast.error(error); }, [toast]);
  const captureTodo = () => {
    const title = capture.trim();
    if (!title) return;
    setCapture("");
    save.mutate({ id: newTodoId(), title: title.slice(0, 200), note: null, status: "backlog", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), assign: null, run: null },
      { onSuccess: result => report(result.error), onError: error => toast.error(error instanceof Error ? error.message : String(error)) });
  };
  const setStatus = (todo: Todo, status: Todo["status"]) =>
    save.mutate({ ...todo, status }, { onSuccess: result => report(result.error), onError: error => toast.error(error instanceof Error ? error.message : String(error)) });
  const onDelete = (id: string) => remove.mutate(id, { onSuccess: result => report(result.error), onError: error => toast.error(error instanceof Error ? error.message : String(error)) });
  const columns = useMemo(() => sections.map(section => ({
    ...section, rows: todos.filter(todo => (section.statuses as readonly string[]).includes(todo.status)),
  })), [todos]);
  const geometry = useMemo(() => columnGeometry(width || 3 * SESSION_COLUMN.min + 2 * SESSION_COLUMN.gap + 2 * SESSION_COLUMN.inset, 3), [width]);
  const onLayout = (event: LayoutChangeEvent) => setWidth(Math.round(event.nativeEvent.layout.width));
  const cardProps = { theme, now, onEdit: setEditing, onAssign: setAssigning, onStatus: setStatus, onDelete };
  const lanes = columns.map(section => <TodoColumn key={section.key} theme={theme} title={t(section.title)} icon={section.icon} hue={section.hue}
    count={section.rows.length} empty={t("todo.empty")} flex={geometry.sideBySide && !compact} width={geometry.sideBySide && !compact ? undefined : geometry.columnWidth}>
    {section.rows.map(row => <TodoCard key={row.id} {...cardProps} todo={row} editing={editing === row.id} />)}
  </TodoColumn>);
  const board = query.isPending ? <View style={{ padding: space.md }}><Skeleton theme={theme} rows={5} /></View>
    : query.isError && !query.data ? <EmptyState theme={theme} icon="WifiOff" tone="danger" title={t("todo.empty")} message={query.error instanceof Error ? query.error.message : undefined} action={{ label: t("todo.capture"), onPress: () => void query.refetch() }} />
    : geometry.sideBySide && !compact
      ? <View style={{ flex: 1, minHeight: 0, flexDirection: "row", gap: space.sm, paddingHorizontal: SESSION_COLUMN.inset }}>{lanes}</View>
      : <ScrollView horizontal showsHorizontalScrollIndicator contentContainerStyle={{ flexDirection: "row", gap: space.sm, paddingHorizontal: SESSION_COLUMN.inset, minHeight: "100%" }}>{lanes}</ScrollView>;
  return <View onLayout={onLayout} style={{ flex: 1, minHeight: 0, backgroundColor: colors.surface0 }}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm, paddingHorizontal: space.md, paddingTop: space.sm, paddingBottom: space.xs }}>
      <TextInput value={capture} onChangeText={setCapture} onSubmitEditing={captureTodo} placeholder={t("todo.capturePlaceholder")} placeholderTextColor={colors.foregroundMuted} accessibilityLabel={t("todo.capture")}
        style={{ flex: 1, minWidth: 0, color: colors.foreground, fontSize: fontSize.body, borderRadius: radius.sm, backgroundColor: colors.surface2, paddingHorizontal: space.sm, paddingVertical: 6 }} />
      <Button theme={theme} label={t("todo.capture")} icon="Plus" variant="primary" size="sm" disabled={!capture.trim()} onPress={captureTodo} />
    </View>
    <View style={{ flex: 1, minHeight: 0 }}>{board}</View>
    {assigning ? <AssignSheet theme={theme} todo={assigning} onClose={() => setAssigning(null)} /> : null}
  </View>;
}

/** The deep-link screen (command center): the same board, wrapped for a page of its own. */
export function TodoSurface({ theme }: PluginSurfaceProps) {
  return <View style={{ flex: 1, minHeight: 0, backgroundColor: theme.colors.surface0 }}><TodoBoard theme={theme} /></View>;
}

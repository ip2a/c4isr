import { t, type MessageId } from "../shared/text";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { useRpc } from "@getpaseo/plugin/client";
import { ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/react-native";
import { useQuery } from "@tanstack/react-query";
import { dispatchPrompt, todoTargets, type Todo } from "../shared/todo";
import { useDeleteTodo, useDispatchTodo, useSaveTodo, useTodos } from "./use-todos";
import { Badge, Button, EmptyState, IconButton, Sheet, Skeleton, SectionHeader, Toolbar, fontSize, hairline, radius, relativeTime, space, toneColor } from "./kit";

const newTodoId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const sections = [
  { key: "backlog", statuses: ["backlog", "ready"] as const, title: "todo.sectionBacklog" },
  { key: "dispatched", statuses: ["dispatched"] as const, title: "todo.sectionDispatched" },
  { key: "done", statuses: ["done", "dropped"] as const, title: "todo.sectionDone" },
] as const;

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
  return <View style={{ gap: space.sm, paddingTop: space.xs }}>
    <TextInput value={title} onChangeText={setTitle} multiline accessibilityLabel={t("todo.save")} style={{ color: colors.foreground, fontSize: fontSize.body, borderRadius: radius.sm, backgroundColor: colors.surface2, paddingHorizontal: space.sm, paddingVertical: space.xs }} />
    <TextInput value={note} onChangeText={setNote} multiline placeholder={t("todo.notePlaceholder")} placeholderTextColor={colors.foregroundMuted} accessibilityLabel={t("todo.notePlaceholder")} style={{ color: colors.foreground, fontSize: fontSize.body, minHeight: 60, borderRadius: radius.sm, backgroundColor: colors.surface2, paddingHorizontal: space.sm, paddingVertical: space.xs }} />
    <View style={{ flexDirection: "row", gap: space.sm, justifyContent: "flex-end" }}>
      <Button theme={theme} label={t("todo.cancel")} variant="ghost" size="sm" onPress={onDone} />
      <Button theme={theme} label={t("todo.save")} variant="primary" size="sm" onPress={saveEdit} />
    </View>
  </View>;
}

/** A todo row: title (press to edit), status, and at most a few actions — frequent ones stay out of menus. */
function TodoRow({ theme, todo, now, editing, onEdit, onAssign, onStatus, onDelete }: {
  theme: PluginSurfaceProps["theme"]; todo: Todo; now: number; editing: boolean;
  onEdit: (id: string | null) => void; onAssign: (todo: Todo) => void;
  onStatus: (todo: Todo, status: Todo["status"]) => void; onDelete: (id: string) => void;
}) {
  const { colors } = theme;
  const chip = todo.status === "dispatched" && todo.run
    ? <Badge theme={theme} label={todo.run.lastStatus ?? "…"} tone={todo.run.lastStatus === "error" ? "danger" : todo.run.lastStatus === "closed" ? "neutral" : "info"} />
    : todo.status === "ready" ? <Badge theme={theme} label={t("todo.assignFirst")} tone="warning" /> : null;
  return <View style={{ paddingHorizontal: space.md, paddingVertical: space.sm, gap: space.xs, borderBottomWidth: hairline, borderBottomColor: colors.border }}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
      <Pressable accessibilityRole="button" onPress={() => onEdit(editing ? null : todo.id)} style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={2} style={{ color: todo.status === "done" || todo.status === "dropped" ? colors.foregroundMuted : colors.foreground, fontSize: fontSize.body, textDecorationLine: todo.status === "done" ? "line-through" : "none" }}>{todo.title}</Text>
      </Pressable>
      {chip}
      <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta }}>{relativeTime(todo.updatedAt, now)}</Text>
    </View>
    {editing ? <TodoEditor theme={theme} todo={todo} onDone={() => onEdit(null)} onStatus={onStatus} /> : null}
    {todo.note && !editing ? <Text numberOfLines={2} style={{ color: colors.foregroundMuted, fontSize: fontSize.small }}>{todo.note}</Text> : null}
    <View style={{ flexDirection: "row", gap: space.sm, alignItems: "center" }}>
      {todo.status === "backlog" || todo.status === "ready" ? <Button theme={theme} label={t("todo.dispatch")} icon="Send" size="sm" variant="secondary" onPress={() => onAssign(todo)} /> : null}
      {todo.status !== "done" && todo.status !== "dropped" ? <Button theme={theme} label={t("todo.complete")} icon="Check" size="sm" variant="ghost" onPress={() => onStatus(todo, "done")} /> : null}
      {todo.status === "dispatched" ? <Button theme={theme} label={t("todo.drop")} icon="EyeOff" size="sm" variant="ghost" onPress={() => onStatus(todo, "dropped")} /> : null}
      {todo.status === "backlog" || todo.status === "done" || todo.status === "dropped" ? <IconButton theme={theme} icon="Trash2" label={t("todo.delete")} size="sm" onPress={() => onDelete(todo.id)} /> : null}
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

/** 代办 tab (2.21): capture → assign → confirm → dispatch. Three sections, one screen, no state machine in sight. */
export function TodoSurface({ theme }: PluginSurfaceProps) {
  const { colors } = theme, toast = useToast();
  const query = useTodos();
  const todos = useMemo(() => query.data?.mode === "full" ? query.data.todos : [], [query.data]);
  const now = Date.now();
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
  const body = query.isPending ? <Skeleton theme={theme} rows={5} />
    : query.isError && !query.data ? <EmptyState theme={theme} icon="WifiOff" tone="danger" title={t("todo.empty")} message={query.error instanceof Error ? query.error.message : undefined} action={{ label: t("todo.capture"), onPress: () => void query.refetch() }} />
    : todos.length === 0 ? <EmptyState theme={theme} icon="Inbox" tone="violet" title={t("todo.empty")} message={t("todo.capturePlaceholder")} />
    : <View>
      {sections.map(section => {
        const rows = todos.filter(todo => (section.statuses as readonly string[]).includes(todo.status));
        if (!rows.length) return null;
        return <View key={section.key}>
          <SectionHeader theme={theme} title={t(section.title as MessageId)} count={rows.length} />
          {rows.map(row => <TodoRow key={row.id} theme={theme} todo={row} now={now} editing={editing === row.id} onEdit={setEditing} onAssign={setAssigning} onStatus={setStatus} onDelete={onDelete} />)}
        </View>;
      })}
    </View>;
  return <View style={{ flex: 1, minHeight: 0, backgroundColor: colors.surface0 }}>
    <Toolbar theme={theme}>
      <TextInput value={capture} onChangeText={setCapture} onSubmitEditing={captureTodo} placeholder={t("todo.capturePlaceholder")} placeholderTextColor={colors.foregroundMuted} accessibilityLabel={t("todo.capture")}
        style={{ flex: 1, minWidth: 0, color: colors.foreground, fontSize: fontSize.body, borderRadius: radius.sm, backgroundColor: colors.surface2, paddingHorizontal: space.sm, paddingVertical: 6 }} />
      <Button theme={theme} label={t("todo.capture")} icon="Plus" variant="primary" size="sm" disabled={!capture.trim()} onPress={captureTodo} />
    </Toolbar>
    <ScrollView style={{ flex: 1, minHeight: 0 }} contentContainerStyle={{ paddingBottom: space.xl }}>{body}</ScrollView>
    {assigning ? <AssignSheet theme={theme} todo={assigning} onClose={() => setAssigning(null)} /> : null}
  </View>;
}

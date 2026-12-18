import { t, type MessageId } from "../shared/text";
import { useMemo, useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { useRpc } from "@getpaseo/plugin/client";
import { Icon, ScrollView, useToast } from "@getpaseo/plugin/client/react-native";
import { useQuery } from "@tanstack/react-query";
import { SESSION_COLUMN } from "../shared/dashboard-model";
import { listProfiles } from "../shared/profiles";
import type { Todo } from "../shared/todo";
import { useDeleteTodo, useSaveTodo, useTodos } from "./use-todos";
import { EmptyState, Skeleton, fontSize, isDarkTheme, mixHex, radius, relativeTime, space, toneColor, webTransition } from "./kit";
import { BoardCard, BoardCardAction, BoardLaneHeader, boardLanePanel } from "./board-shell";
import { QuickChatSheet } from "./quick-chat";
import { hueColor, type Hue } from "./status";

/** agentId → 已派发待办，供会话卡挂状态行。 */
export function todosByAgentId(todos: readonly Todo[]): Map<string, Todo> {
  const map = new Map<string, Todo>();
  for (const todo of todos) {
    if (todo.run?.agentId && todo.status !== "backlog" && todo.status !== "ready") map.set(todo.run.agentId, todo);
  }
  return map;
}

/** 会话卡同款 Agent 行：优先 provider · model；旧数据只有 profileId 时现场反查。 */
function useTodoAgentLabel(assign: Todo["assign"]): string | null {
  const profileList = useRpc(listProfiles);
  const profiles = useQuery({ queryKey: ["c4isr", "quick-chat", "profiles"], staleTime: 60_000, refetchOnWindowFocus: false, retry: 1,
    queryFn: async () => (await profileList({})).profiles as { id: string; name: string; provider: string; model?: string }[] });
  if (!assign) return null;
  if (assign.providerModel) return assign.providerModel;
  const profile = assign.profileId ? profiles.data?.find(entry => entry.id === assign.profileId) : undefined;
  if (profile) return [profile.provider, profile.model].filter(Boolean).join(" · ") || null;
  return null;
}

/** 左侧/代办页只展示驻留卡；旧 ready 视同驻留。派发后不再单独成卡，状态挂在会话卡上。 */
const residentStatuses = ["backlog", "ready"] as const;

type TodoTone = "neutral" | "info" | "success" | "warning" | "danger" | "violet";
function todoLook(todo: Todo): { tone: TodoTone; caption: MessageId } {
  // 驻留卡文案统一「驻留」（含存量 ready）。
  if (todo.status === "backlog" || todo.status === "ready") return { tone: "violet", caption: "todo.captionBacklog" };
  if (todo.status === "done") return { tone: "success", caption: "todo.captionCompleted" };
  if (todo.status === "dropped") return { tone: "neutral", caption: "todo.captionDropped" };
  const last = todo.run?.lastStatus ?? null;
  if (last === "error") return { tone: "danger", caption: "todo.captionError" };
  if (last === "closed") return { tone: "success", caption: "todo.captionDone" };
  if (last === "idle") return { tone: "violet", caption: "todo.captionIdle" };
  return { tone: "info", caption: "todo.captionDispatched" };
}

/** 派发后挂在会话卡上的状态行（与 TodoCard 同款 lightbulb 行）。 */
export function BoardTodoStatus({ theme, todo, now }: { theme: PluginSurfaceProps["theme"]; todo: Todo; now: number }) {
  const look = todoLook(todo);
  return <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: space.xxs + 1 }}>
    <Icon name="Lightbulb" size={11} color={toneColor(theme, look.tone, "mark")} />
    <Text style={{ color: toneColor(theme, look.tone, "text"), fontSize: fontSize.meta, lineHeight: 17, fontWeight: "500" }}>{t(look.caption)}</Text>
    <Text style={{ color: theme.colors.foregroundMuted, fontSize: fontSize.meta }}>·</Text>
    <Text style={{ color: theme.colors.foregroundMuted, fontSize: fontSize.meta, fontVariant: ["tabular-nums"] }}>{relativeTime(todo.updatedAt, now)}</Text>
  </View>;
}

/** 会话卡同结构：路径 / 标题 / 状态 / 分支 / Agent；多出来的只是「驻留|已指派|…」这一行待办状态。 */
function TodoCard({ theme, todo, now, onOpen, onStatus, onDispatch, onDelete, onOpenRun }: {
  theme: PluginSurfaceProps["theme"]; todo: Todo; now: number; onOpen: () => void;
  onStatus: (todo: Todo, status: Todo["status"]) => void; onDispatch: () => void; onDelete: () => void; onOpenRun: () => void;
}) {
  const { colors } = theme;
  const settled = todo.status === "done" || todo.status === "dropped";
  const skip = t("coreQuickChat.skip");
  const assign = todo.assign;
  const project = assign?.projectName || skip;
  const workspace = (assign?.workspaceName && assign.workspaceName !== assign.projectName)
    ? assign.workspaceName
    : (assign?.cwd && assign.cwd !== assign.projectName ? assign.cwd : skip);
  const agent = useTodoAgentLabel(assign);
  const branch = assign?.branch ?? null;
  return <View style={{ marginBottom: space.sm }}>
    <BoardCard theme={theme} onPress={onOpen} accessibilityLabel={todo.title}
      dimmed={settled}
      footer={<>
        {todo.status === "dispatched" && todo.run ? <BoardCardAction theme={theme} label={t("todo.openSession")} icon="ArrowUpRight" trailing onPress={onOpenRun} /> : null}
        <BoardCardAction theme={theme} icon="Send" label={t("todo.dispatch")} onPress={onDispatch} />
        <BoardCardAction theme={theme} icon="Check" label={t("todo.complete")} onPress={() => onStatus(todo, "done")} />
        <BoardCardAction theme={theme} icon="Trash2" label={t("todo.delete")} onPress={onDelete} />
      </>}
      body={<View style={{ gap: space.xxs + 1 }}>
        {/* 面包屑常驻：项目 > 工作空间；缺的一侧用「暂不选择」。 */}
        <Text numberOfLines={1} style={{ color: colors.foregroundMuted, fontSize: fontSize.meta, lineHeight: 17, fontWeight: "400" }}>
          <Text style={{ color: project === skip ? colors.foregroundMuted : hueColor(theme, "blue", "text") }}>{project}</Text>
          <Text style={{ color: colors.foregroundMuted }}>{" > "}</Text>
          <Text style={{ color: workspace === skip ? colors.foregroundMuted : hueColor(theme, "orange", "text") }}>{workspace}</Text>
        </Text>
        <Text numberOfLines={2} style={{ color: settled ? colors.foregroundMuted : colors.foreground, fontSize: fontSize.body, lineHeight: 20, fontWeight: "500", textDecorationLine: todo.status === "done" ? "line-through" : "none" }}>{todo.title}</Text>
        <BoardTodoStatus theme={theme} todo={todo} now={now} />
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs + 1, minWidth: 0 }}>
          <Icon name="GitBranch" size={11} color={branch ? hueColor(theme, "amber") : colors.foregroundMuted} />
          <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, color: branch ? hueColor(theme, "amber", "text") : colors.foregroundMuted, fontSize: fontSize.meta, lineHeight: 17, fontWeight: branch ? "500" : "400" }}>{branch || skip}</Text>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs + 1, minWidth: 0 }}>
          <Icon name="RobotArm" size={11} color={colors.foregroundMuted} />
          <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, color: colors.foregroundMuted, fontSize: fontSize.meta, lineHeight: 17 }}>{agent || skip}</Text>
        </View>
      </View>} />
  </View>;
}

function TodoColumn({ theme, title, icon, hue, count, width, children, collapsed = false, onToggleCollapsed }: {
  theme: PluginSurfaceProps["theme"]; title: string; icon: string; hue: Hue;
  count: number; width: number; children: ReactNode;
  collapsed?: boolean; onToggleCollapsed?: () => void;
}) {
  const { colors } = theme;
  const dark = isDarkTheme(theme);
  const panel = boardLanePanel(theme);
  const iconColor = hueColor(theme, hue);
  const titleColor = hueColor(theme, hue, "text");
  const stripHot = mixHex(panel, colors.foreground, dark ? 0.06 : 0.04);
  if (collapsed && onToggleCollapsed) {
    return <Pressable accessibilityRole="button" accessibilityLabel={t("secondarySessionColumns.expandColumn", { value1: title })} onPress={onToggleCollapsed}
      style={state => ({ width: 40, flexShrink: 0, minHeight: 0, borderRadius: radius.sm, overflow: "hidden",
        alignItems: "center", gap: 10, paddingVertical: 11,
        backgroundColor: (state as { pressed?: boolean }).pressed ? stripHot : panel,
        boxShadow: (state as { hovered?: boolean }).hovered ? `0px 2px 6px rgba(0, 0, 0, ${dark ? 0.38 : 0.14})` : undefined, ...webTransition })}>
      <Icon name={icon} size={14} color={iconColor} />
      <View style={{ alignItems: "center" }}>
        {Array.from(title).map((char, index) => <Text key={index} style={{ fontSize: fontSize.small, lineHeight: 19, fontWeight: "500", color: titleColor }}>{char}</Text>)}
      </View>
      <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta, fontVariant: ["tabular-nums"] }}>{count}</Text>
    </Pressable>;
  }
  return <View style={{ width, flexShrink: 0, minHeight: 0, borderRadius: radius.sm, backgroundColor: panel, overflow: "hidden", paddingTop: space.xs, paddingHorizontal: space.xs }}>
    <View style={{ position: "relative" }}>
      <BoardLaneHeader theme={theme} title={title} count={count} icon={icon} hue={hue} spin={hue === "run"} />
      {onToggleCollapsed ? <Pressable accessibilityRole="button" accessibilityLabel={t("secondarySessionColumns.collapseColumn", { value1: title })} onPress={onToggleCollapsed}
        style={state => ({ position: "absolute", top: space.sm, right: space.xs + 2, width: 24, height: 24, borderRadius: 6, alignItems: "center", justifyContent: "center",
          backgroundColor: (state as { pressed?: boolean }).pressed ? mixHex(panel, colors.foreground, dark ? 0.08 : 0.05) : "transparent",
          boxShadow: (state as { hovered?: boolean }).hovered ? `0px 2px 6px rgba(0, 0, 0, ${dark ? 0.38 : 0.14})` : undefined, ...webTransition })}>
        <Icon name="FoldHorizontal" size={14} color={colors.foregroundMuted} />
      </Pressable> : null}
    </View>
    <ScrollView style={{ flex: 1, minHeight: 0 }} contentContainerStyle={{ paddingTop: space.xs, paddingBottom: space.xl }} keyboardShouldPersistTaps="handled">{children}</ScrollView>
  </View>;
}

/** 代办页：只列驻留卡（派发后不再单独成卡）。 */
export function TodoBoard({ theme, navigation }: { theme: PluginSurfaceProps["theme"]; compact?: boolean; navigation?: PluginSurfaceProps["navigation"] }) {
  const { colors } = theme, toast = useToast();
  const query = useTodos();
  const todos = useMemo(() => query.data?.mode === "full"
    ? query.data.todos.filter(todo => (residentStatuses as readonly string[]).includes(todo.status)) : [], [query.data]);
  const now = Date.now();
  const [sheet, setSheet] = useState<Todo | null>(null);
  const save = useSaveTodo(), remove = useDeleteTodo();
  const report = (error: string | null) => { if (error) toast.error(error); };
  const setStatus = (todo: Todo, status: Todo["status"]) =>
    save.mutate({ ...todo, status }, { onSuccess: result => report(result.error), onError: error => toast.error(error instanceof Error ? error.message : String(error)) });
  const deleteTodo = (todo: Todo) =>
    remove.mutate(todo.id, { onSuccess: result => report(result.error), onError: error => toast.error(error instanceof Error ? error.message : String(error)) });
  const board = query.isPending ? <View style={{ padding: space.md }}><Skeleton theme={theme} rows={5} /></View>
    : query.isError && !query.data ? <EmptyState theme={theme} icon="WifiOff" tone="danger" title={t("todo.empty")} message={query.error instanceof Error ? query.error.message : undefined} action={{ label: t("todo.capture"), onPress: () => void query.refetch() }} />
    : <View style={{ flex: 1, minHeight: 0, maxWidth: SESSION_COLUMN.max, paddingHorizontal: SESSION_COLUMN.inset }}>
      <TodoColumn theme={theme} title={t("todo.sectionBacklog")} icon="Inbox" hue="violet" count={todos.length} width={SESSION_COLUMN.min}>
        {!todos.length ? <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.small, lineHeight: 19, paddingHorizontal: space.md, paddingTop: space.xs }}>{t("todo.empty")}</Text> : null}
        {todos.map(row => <TodoCard key={row.id} theme={theme} todo={row} now={now} onOpen={() => setSheet(row)} onDispatch={() => setSheet(row)}
          onStatus={setStatus} onDelete={() => deleteTodo(row)}
          onOpenRun={() => { if (row.run && navigation) Promise.resolve(navigation.openAgent({ agentId: row.run.agentId })).catch(error => toast.error(error instanceof Error ? error.message : String(error))); }} />)}
      </TodoColumn>
    </View>;
  return <View style={{ flex: 1, minHeight: 0, backgroundColor: colors.surface0 }}>
    <View style={{ flex: 1, minHeight: 0 }}>{board}</View>
    <QuickChatSheet theme={theme} open={!!sheet} todo={sheet} onClose={() => setSheet(null)} />
  </View>;
}

/** 会话板左侧「驻留」泳道：只放驻留想法（含存量 ready），外壳与执行中列同款（含折叠）。 */
export function BacklogLane({ theme, width, navigation, collapsed = false, onToggleCollapsed }: {
  theme: PluginSurfaceProps["theme"]; width: number; navigation?: PluginSurfaceProps["navigation"];
  collapsed?: boolean; onToggleCollapsed?: () => void;
}) {
  const toast = useToast();
  const query = useTodos();
  const todos = useMemo(() => query.data?.mode === "full"
    ? query.data.todos.filter(todo => (residentStatuses as readonly string[]).includes(todo.status)) : [], [query.data]);
  const now = Date.now();
  const [sheet, setSheet] = useState<Todo | null>(null);
  const save = useSaveTodo(), remove = useDeleteTodo();
  const report = (error: string | null) => { if (error) toast.error(error); };
  const setStatus = (todo: Todo, status: Todo["status"]) =>
    save.mutate({ ...todo, status }, { onSuccess: result => report(result.error), onError: error => toast.error(error instanceof Error ? error.message : String(error)) });
  const deleteTodo = (todo: Todo) =>
    remove.mutate(todo.id, { onSuccess: result => report(result.error), onError: error => toast.error(error instanceof Error ? error.message : String(error)) });
  return <>
    <TodoColumn theme={theme} title={t("todo.sectionBacklog")} icon="Inbox" hue="violet" count={todos.length} width={width}
      collapsed={collapsed} onToggleCollapsed={onToggleCollapsed}>
      {todos.map(row => <TodoCard key={row.id} theme={theme} todo={row} now={now} onOpen={() => setSheet(row)} onDispatch={() => setSheet(row)}
        onStatus={setStatus} onDelete={() => deleteTodo(row)}
        onOpenRun={() => { if (row.run && navigation) Promise.resolve(navigation.openAgent({ agentId: row.run.agentId })).catch(error => toast.error(error instanceof Error ? error.message : String(error))); }} />)}
    </TodoColumn>
    <QuickChatSheet theme={theme} open={!!sheet} todo={sheet} onClose={() => setSheet(null)} />
  </>;
}

/** The deep-link screen (command center): the same board, wrapped for a page of its own. */
export function TodoSurface({ theme, navigation }: PluginSurfaceProps) {
  return <View style={{ flex: 1, minHeight: 0, backgroundColor: theme.colors.surface0 }}><TodoBoard theme={theme} navigation={navigation} /></View>;
}

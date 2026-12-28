import { t } from "../shared/text";
import { useEffect, useLayoutEffect, useRef, useState, type ComponentRef, type ReactNode } from "react";
import { Pressable, Text, View, useWindowDimensions, type LayoutChangeEvent } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { AGENT_STATUSES, type AgentStatus } from "../shared/model";
import type { SavedView } from "../shared/preferences";
import { rangeLabels, type TimeRange } from "../shared/time-range";
import { Button, Chip, Divider, EmptyState, IconButton, MetaLine, ProjectMark, Segmented, Sheet, TextField, WideSheet, aria, control, fontSize, hairline, hue, radius, relativeTime, space, toneColor, type Tone } from "./kit";
import { Icon, ScrollView } from "@getpaseo/plugin/client/react-native";
import { LaneLegend, PhaseLegend, StatusGlyph, hueColor } from "./status";
import { checkoutName, ChoiceList, statusNames } from "./ui";
import { openPointLayer, type WindowPoint } from "./web";

type SideTab = "guide" | "views";
export type StatusCounts = Partial<Record<AgentStatus | "all", number>>;

export type SessionScope = "all" | "current" | "history";
export const sessionScopeNames: Record<SessionScope, string> = { get all() { return t("coreFilters.allSessions"); }, get current() { return t("coreFilters.currentSessions"); }, get history() { return t("coreFilters.pastSessions"); } };
export const readFilterNames = { get all() { return t("coreFilters.allResults"); }, get unread() { return t("coreFilters.completedAndUnread"); }, get read() { return t("coreFilters.completedAndRead"); } } as const;

function Group({ theme, title, children }: { theme: PluginTheme; title: string; children: ReactNode }) {
  return <View style={{ gap: space.sm }}>
    <Text style={{ color: theme.colors.foregroundMuted, fontSize: fontSize.meta, fontWeight: "500" }}>{title}</Text>
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>{children}</View>
  </View>;
}
function Choices<Value extends string>({ theme, title, options, value, onChange, counts, more }: {
  theme: PluginTheme; title: string; options: readonly (readonly [Value, string, Tone?])[]; value: Value; onChange: (value: Value) => void; counts?: Partial<Record<Value, number>>; more?: number;
}) {
  return <Group theme={theme} title={title}>{options.map(([id, label, tone]) => <Chip key={id} theme={theme} label={label} tone={tone} count={counts?.[id]} selected={value === id} onPress={() => onChange(id)} />)}
    {more ? <Text style={{ color: theme.colors.foregroundMuted, fontSize: fontSize.meta, alignSelf: "center" }}>{t("coreFilters.moreChoices", { value1: more })}</Text> : null}</Group>;
}
/** Status chips carry the same colours as the list: running blue, waiting amber, error red, done green. */
const statusTones: Partial<Record<AgentStatus, Tone>> = { running: "info", initializing: "info", waiting: "warning", error: "danger", completed: "success" };

export interface FilterState {
  status: AgentStatus | "all"; readFilter: "all" | "unread" | "read"; sessionScope: SessionScope;
  checkout: string; workspace: string; provider: string; project: string; range: TimeRange;
}
/** Filters sheet: project/time plus status, read state, checkout, workspace, provider, and named views. */
export function FilterSheet({ theme, open, onClose, archiveMode, compact, state, projects, checkouts, workspaces, providers, moreWorkspaces, moreCheckouts, moreProviders, showWorkspace, onChange, onReset, savedViews, canSave, onSaveView, onApplyView, onDeleteView, loadStatusCounts }: {
  theme: PluginTheme; open: boolean; onClose: () => void; archiveMode: boolean; compact?: boolean; state: FilterState;
  projects: readonly { id: string; name: string }[];
  checkouts: readonly (readonly [string, string])[]; workspaces: readonly (readonly [string, string])[]; providers: readonly string[]; showWorkspace: boolean;
  /** 级联截断提示：候选超出封顶数的剩余量（见 dashboard CASCADE_CAP）。 */
  moreWorkspaces?: number; moreCheckouts?: number; moreProviders?: number;
  onChange: (patch: Partial<FilterState>) => void; onReset: () => void;
  savedViews: readonly SavedView[]; canSave: boolean; onSaveView: (name: string) => Promise<void>; onApplyView: (view: SavedView) => void; onDeleteView: (view: SavedView) => void;
  /** Lazy: runs after the sheet is open so counts never block the first paint. */
  loadStatusCounts?: () => StatusCounts | Promise<StatusCounts>;
}) {
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [sideTab, setSideTab] = useState<SideTab>("guide");
  const [statusCounts, setStatusCounts] = useState<StatusCounts | null>(null);
  useEffect(() => {
    if (!open || !loadStatusCounts) { setStatusCounts(null); return; }
    let cancelled = false;
    const frame = requestAnimationFrame(() => {
      void Promise.resolve(loadStatusCounts()).then(counts => { if (!cancelled) setStatusCounts(counts); });
    });
    return () => { cancelled = true; cancelAnimationFrame(frame); };
  }, [open, loadStatusCounts]);
  const save = () => {
    const trimmed = name.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    void onSaveView(trimmed).then(() => { setName(""); setSideTab("views"); }).catch(() => {}).finally(() => setSaving(false));
  };
  const filters = <>
    <Choices theme={theme} title={t("coreFilters.projects")} options={[["all", t("coreFilters.allProjects")], ...projects.map(item => [item.id, item.name] as const)]} value={state.project} onChange={project => onChange({ project })} />
    <Choices theme={theme} title={t("coreFilters.timeRange")} options={rangeOptions.map(id => [id, rangeLabels[id]] as const)} value={state.range} onChange={range => onChange({ range })} />
    {!archiveMode ? <Choices theme={theme} title={t("coreFilters.sessions")} options={(["all", "current", "history"] as const).map(id => [id, sessionScopeNames[id]] as const)} value={state.sessionScope} onChange={sessionScope => onChange({ sessionScope, readFilter: "all" })} /> : null}
    <Choices theme={theme} title={t("coreFilters.status")} options={[["all", t("coreFilters.allStatuses")], ...AGENT_STATUSES.map(id => [id, statusNames[id], statusTones[id]] as const)]} value={state.status} onChange={status => onChange({ status })} counts={statusCounts ?? undefined} />
    {!archiveMode ? <Choices theme={theme} title={t("coreFilters.results")} options={(["all", "unread", "read"] as const).map(id => [id, readFilterNames[id], id === "unread" ? "success" as const : undefined] as const)} value={state.readFilter} onChange={readFilter => onChange({ readFilter, status: "all", sessionScope: "all" })} /> : null}
    <Choices theme={theme} title={t("coreFilters.worktreeCheckout")} options={[["all", t("coreFilters.allCheckouts")], ...checkouts]} value={state.checkout} onChange={checkout => onChange({ checkout })} more={moreCheckouts} />
    {showWorkspace ? <Choices theme={theme} title={t("coreFilters.workspace")} options={[["all", t("coreFilters.allWorkspaces")], ...workspaces]} value={state.workspace} onChange={workspace => onChange({ workspace, checkout: "all" })} more={moreWorkspaces} /> : null}
    <Choices theme={theme} title={t("coreFilters.provider")} options={[["all", t("coreFilters.allProviders")], ...providers.map(id => [id, id] as const)]} value={state.provider} onChange={provider => onChange({ provider })} more={moreProviders} />
  </>;
  /** Wide dialog footer: view name on the left, reset/done on the right; compact keeps the old stacked actions. */
  const nameField = <TextField theme={theme} label={t("coreFilters.viewName")} value={name} onChangeText={setName} placeholder={t("coreFilters.forExampleUnreadPaymentProjectResults")} />;
  const saveButton = <Button theme={theme} label={t("coreFilters.saveView")} icon="Bookmark" onPress={save} disabled={!name.trim() || !canSave} busy={saving} />;
  const actionButtons = <>
    <Button theme={theme} label={t("coreFilters.reset")} variant="ghost" onPress={onReset} />
    <Button theme={theme} label={t("coreFilters.done")} variant="primary" onPress={onClose} />
  </>;
  const guide = <View style={{ gap: space.md }}>
    <LaneLegend theme={theme} />
    <Divider theme={theme} />
    <View style={{ gap: space.sm }}>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: fontSize.meta, fontWeight: "500" }}>{t("coreDashboard.statusLegend")}</Text>
      <PhaseLegend theme={theme} />
    </View>
  </View>;
  const views = savedViews.length
    ? <View style={{ gap: space.sm }}>
      {savedViews.map(view => <View key={view.id} style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
        <View style={{ flex: 1, minWidth: 0, alignItems: "flex-start" }}><Chip theme={theme} label={view.name} icon="Bookmark" onPress={() => { onApplyView(view); onClose(); }} /></View>
        <IconButton theme={theme} icon="Trash2" label={t("coreFilters.deleteView", { value1: view.name })} size="sm" onPress={() => onDeleteView(view)} />
      </View>)}
    </View>
    : <EmptyState theme={theme} icon="Bookmark" title={t("coreFilters.noSavedViews")} message={t("coreFilters.noSavedViewsHint")} />;
  const sideTabs = <Segmented theme={theme} size="sm" value={sideTab} onChange={setSideTab} accessibilityLabel={t("coreFilters.sidePanel")}
    options={[{ value: "guide" as const, label: t("coreFilters.statusGuide") }, { value: "views" as const, label: t("coreFilters.quickFilterViews"), count: savedViews.length || undefined }]} />;
  const sideBody = sideTab === "guide" ? guide : views;
  // Host Modal caps desktop dialogs at 520 px — too narrow for a real two-column layout.
  if (compact) {
    return <Sheet title={t("coreFilters.filters")} open={open} onClose={onClose}>
      <View style={{ gap: space.md }}>
        {filters}
        {sideTabs}
        {sideBody}
        <View style={{ flexDirection: "row", alignItems: "flex-end", gap: space.sm }}>
          <View style={{ flex: 1 }}>{nameField}</View>
          {saveButton}
        </View>
        <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: space.sm, paddingTop: space.xs }}>{actionButtons}</View>
      </View>
    </Sheet>;
  }
  return <WideSheet theme={theme} title={t("coreFilters.filters")} open={open} onClose={onClose} width={920} scrollable={false}>
    <View style={{ flex: 1, minHeight: 0 }}>
      <View style={{ flex: 1, minHeight: 0, flexDirection: "row", gap: space.xl }}>
        <ScrollView style={{ flex: 6, minWidth: 0, minHeight: 0 }} contentContainerStyle={{ gap: space.md }}>{filters}</ScrollView>
        <View style={{ flex: 4, minWidth: 0, minHeight: 0, paddingLeft: space.xl, borderLeftWidth: hairline, borderLeftColor: theme.colors.border, gap: space.sm }}>
          {sideTabs}
          <ScrollView style={{ flex: 1, minHeight: 0 }} contentContainerStyle={{ gap: space.sm }}>{sideBody}</ScrollView>
        </View>
      </View>
      <View style={{ flexDirection: "row", alignItems: "flex-end", gap: space.md, paddingTop: space.md, marginTop: space.sm, borderTopWidth: hairline, borderTopColor: theme.colors.border }}>
        <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "flex-end", gap: space.sm }}>
          <View style={{ flex: 1, minWidth: 0 }}>{nameField}</View>
          {saveButton}
        </View>
        <View style={{ flexDirection: "row", gap: space.sm, flexShrink: 0 }}>{actionButtons}</View>
      </View>
    </View>
  </WideSheet>;
}

export function ProjectSheet({ theme, open, onClose, projects, value, total, onChange }: {
  theme: PluginTheme; open: boolean; onClose: () => void; projects: readonly { id: string; name: string; count: number }[]; value: string; total: number; onChange: (id: string) => void;
}) {
  return <Sheet title={t("coreFilters.projects")} open={open} onClose={onClose}>
    <ChoiceList theme={theme} value={value} onChange={id => { onChange(id); onClose(); }} options={[{ value: "all", label: t("coreFilters.allProjects"), count: total, leading: <Icon name="Layers" size={18} color={hue(theme, "blue")} /> },
      ...projects.map(project => ({ value: project.id, label: project.name, count: project.count, leading: <ProjectMark theme={theme} name={project.name} size={20} /> }))]} />
    <MetaLine theme={theme} numberOfLines={2} parts={[t("coreFilters.loadedSessionCountsOnly")]} />
  </Sheet>;
}

export const rangeOptions: readonly TimeRange[] = ["24h", "7d", "30d", "90d", "all"];
export function RangeSheet({ theme, open, onClose, value, onChange, onResetScope }: { theme: PluginTheme; open: boolean; onClose: () => void; value: TimeRange; onChange: (range: TimeRange) => void; onResetScope?: () => void }) {
  return <Sheet title={t("coreFilters.timeRange")} open={open} onClose={onClose}>
    <ChoiceList theme={theme} value={value} onChange={range => { onChange(range); onClose(); }} options={rangeOptions.map(range => ({ value: range, label: rangeLabels[range] }))} />
    <MetaLine theme={theme} numberOfLines={2} parts={[t("coreFilters.runningSessionsPendingApprovalsAndUnreadResults")]} />
    {/* The explicit global reset (顶栏): back to 全部项目 + the habits' default time. Local filters are not touched. */}
    {onResetScope ? <View style={{ flexDirection: "row", justifyContent: "flex-end" }}>
      <Button theme={theme} label={t("coreFilters.resetProjectAndTime")} variant="ghost" icon="RotateCcw" onPress={onResetScope} />
    </View> : null}
  </Sheet>;
}

/** A ref to a ScopeChip's pressable, for returning keyboard focus after its sheet closes. */
export type ScopeChipHandle = ComponentRef<typeof Pressable>;
/**
 * Toolbar pill for the global project / time controls (also editable inside FilterSheet). Like kit Chip,
 * but with a separate screen-reader label (a truncated summary still speaks the full values), a ref for
 * focus return, and `shrink` so a long project name truncates instead of pushing the bar wide.
 */
export function ScopeChip({ theme, label, speak, icon, tone, selected, shrink, onPress, chipRef }: {
  theme: PluginTheme; label: string; speak?: string; icon?: string; tone?: Tone; selected?: boolean; shrink?: boolean; onPress: () => void; chipRef?: (node: ScopeChipHandle | null) => void;
}) {
  const { colors } = theme;
  const state = (value: unknown) => value as { pressed?: boolean; hovered?: boolean };
  const color = tone ? toneColor(theme, tone, "mark") : selected ? colors.foreground : colors.foregroundMuted;
  return <Pressable ref={chipRef} accessibilityRole="button" accessibilityLabel={speak ?? label} accessibilityState={{ selected: !!selected }} {...aria({ pressed: selected })} onPress={onPress} hitSlop={{ top: 6, bottom: 6 }}
    style={value => ({ flexDirection: "row", alignItems: "center", gap: space.xs + 1, minHeight: control.sm, paddingHorizontal: 10, borderRadius: radius.full, borderWidth: hairline,
      borderColor: selected ? tone ? toneColor(theme, tone, "mark") : colors.foregroundMuted : tone ? toneColor(theme, tone, "line") : colors.border,
      backgroundColor: selected ? tone ? toneColor(theme, tone, "soft") : colors.surface2 : state(value).hovered ? colors.surface1 : "transparent",
      opacity: state(value).pressed ? 0.8 : 1, ...(shrink ? { flexShrink: 1, minWidth: 0 } : null) })}>
    {icon ? <Icon name={icon} size={13} color={color} /> : null}
    <Text numberOfLines={1} style={{ color: selected || tone ? colors.foreground : colors.foregroundMuted, fontSize: fontSize.small, fontWeight: selected ? "500" : "400" }}>{label}</Text>
  </Pressable>;
}

export type RunningBranch = { label: string; count: number };
export type RunningProject = {
  key: string; name: string; count: number; attention: number; lastActiveAt: number;
  branches: readonly RunningBranch[]; attentionBranches: readonly RunningBranch[];
};
type MetricKind = "running" | "attention";
/** The branch card anchors to a metric control: window point plus height (to flip upward). */
type RunningAnchor = { key: string; kind: MetricKind; point: WindowPoint; chipHeight: number };

/**
 * Branch breakdown card, anchored under the tapped metric (web Popover layer, same mechanism as
 * ContextMenu): it closes on a document-capture pointerdown outside, any scroll, or Escape — the browser's
 * own light-dismiss is unreliable in the RN-web host, so the explicit bindings are the whole story.
 */
function BranchCard({ theme, project, anchor, selectedBranch, onSelectBranch, onClose }: {
  theme: PluginTheme; project: RunningProject; anchor: RunningAnchor; selectedBranch: string; onSelectBranch: (branch: string) => void; onClose: () => void }) {
  const { colors } = theme;
  const layer = useRef<View>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const { height: winH, width: winW } = useWindowDimensions();
  useLayoutEffect(() => openPointLayer(layer.current, anchor.point, () => closeRef.current()), [anchor]);
  const onLayout = (event: LayoutChangeEvent) => setSize({ w: event.nativeEvent.layout.width, h: event.nativeEvent.layout.height });
  const width = 264, edge = space.md;
  // openPointLayer 已把层固定在 anchor.point；这里的 left/top 是相对偏移（同 ContextMenu），不是窗口坐标。
  const left = Math.max(-(anchor.point.x - edge), Math.min(0, winW - edge - width - anchor.point.x));
  const top = size && anchor.point.y + size.h + edge > winH && anchor.point.y - anchor.chipHeight - size.h >= edge
    ? -(size.h + anchor.chipHeight + 2 * space.xs) : 0;
  const attention = anchor.kind === "attention";
  const total = attention ? project.attention : project.count;
  const branches = attention ? project.attentionBranches : project.branches;
  const empty = attention ? t("coreFilters.noAttentionSessions") : t("coreFilters.noRunningSessions");
  const mark = attention
    ? <Icon name="Megaphone" size={12} color={hueColor(theme, "warn")} />
    : <StatusGlyph theme={theme} phase="running" size={12} />;
  const rows = branches.length
    ? <ScrollView style={{ flexGrow: 0, maxHeight: 232 }} contentContainerStyle={{ gap: space.sm }} keyboardShouldPersistTaps="handled">
      {branches.map(branch => {
        const selected = selectedBranch === branch.label;
        return <Pressable key={branch.label} accessibilityRole="button" accessibilityLabel={branch.label} accessibilityState={{ selected }}
          onPress={() => onSelectBranch(branch.label)} hitSlop={{ top: 4, bottom: 4 }}
          style={state => ({ flexDirection: "row", alignItems: "center", gap: space.sm, paddingHorizontal: 6, marginHorizontal: -6, minHeight: control.sm, borderRadius: radius.sm,
            borderWidth: hairline, borderColor: selected ? hue(theme, "violet") : "transparent",
            backgroundColor: selected ? toneColor(theme, "info", "soft") : (state as { hovered?: boolean }).hovered ? colors.surface1 : "transparent",
            opacity: state.pressed ? 0.8 : 1 })}>
          <Icon name="GitFork" size={13} color={hue(theme, "violet")} />
          <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, color: colors.foreground, fontSize: fontSize.small }}>{branch.label}</Text>
          <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta, fontVariant: ["tabular-nums"] }}>{branch.count}</Text>
          {selected ? <Icon name="Check" size={12} color={hue(theme, "violet")} /> : null}
        </Pressable>;
      })}
    </ScrollView>
    : null;
  return <View ref={layer} collapsable={false}>
    <View onLayout={onLayout} style={{ position: "absolute", left, top, width, padding: space.md, gap: space.sm, borderRadius: radius.lg, borderWidth: hairline, borderColor: colors.border, backgroundColor: colors.surface0,
      shadowColor: "#000", shadowOpacity: 0.18, shadowRadius: 16, shadowOffset: { width: 0, height: 6 } }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
        {mark}
        <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, color: colors.foreground, fontSize: fontSize.small, fontWeight: "600" }}>{project.name}</Text>
        <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta, fontVariant: ["tabular-nums"] }}>{total}</Text>
      </View>
      {rows}
      <MetaLine theme={theme} numberOfLines={2} parts={[total ? null : empty, project.lastActiveAt ? t("coreFilters.lastRunningActivity", { value1: relativeTime(project.lastActiveAt) }) : null]} />
    </View>
  </View>;
}

/**
 * 筛选条左侧项目条: 项目名可点（hover 下划线，等同筛选到该项目）；执行中 / 待我处理数字打开分支分布。
 * flex:1 吃剩余宽度并横向滚动，右侧 ChipBar 不被挤。
 */
export function RunningProjectsBar({ theme, projects, selectedBranch, onSelectBranch, onSelectProject }: {
  theme: PluginTheme; projects: readonly RunningProject[]; selectedBranch: string; onSelectBranch: (branch: string) => void; onSelectProject: (projectId: string) => void;
}) {
  const { colors } = theme;
  const run = hueColor(theme, "run");
  const warn = hueColor(theme, "warn");
  const runningName = hueColor(theme, "blue", "text");
  const [open, setOpen] = useState<RunningAnchor | null>(null);
  const counts = useRef(new Map<string, View | null>());
  const toggle = (project: RunningProject, kind: MetricKind) => {
    if (open?.key === project.key && open.kind === kind) { setOpen(null); return; }
    counts.current.get(`${project.key}:${kind}`)?.measureInWindow((x, y, _width, height) =>
      setOpen({ key: project.key, kind, chipHeight: height, point: { x, y: y + height + space.xs + 2 } }));
  };
  const project = open ? projects.find(item => item.key === open.key) : undefined;
  const metric = (item: RunningProject, kind: MetricKind, count: number, color: string, glyph: ReactNode, label: string) => {
    const selected = open?.key === item.key && open.kind === kind;
    const lit = count > 0;
    return <View ref={node => { counts.current.set(`${item.key}:${kind}`, node); }} collapsable={false}>
      <Pressable accessibilityRole="button" accessibilityLabel={`${item.name} ${label} ${count}`} accessibilityState={{ selected }} {...aria({ pressed: selected })}
        onPress={() => toggle(item, kind)} hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
        style={state => ({ flexDirection: "row", alignItems: "center", gap: 4, minHeight: control.sm, paddingHorizontal: 6, borderRadius: radius.sm,
          backgroundColor: "transparent",
          opacity: state.pressed ? 0.8 : 1 })}>
        {lit ? glyph : null}
        <Text style={{ color: lit ? color : colors.foregroundMuted, fontSize: fontSize.meta, fontWeight: lit ? "600" : "400", fontVariant: ["tabular-nums"] }}>{count}</Text>
      </Pressable>
    </View>;
  };
  return <View style={{ flex: 1, minWidth: 0 }}>
    {projects.length ? <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ flexDirection: "row", alignItems: "center", gap: space.xs, paddingHorizontal: space.md, paddingVertical: space.sm }}>
      {projects.flatMap((item, index) => [
        index > 0 ? <View key={`sep-${item.key}`} accessibilityElementsHidden importantForAccessibility="no" style={{ width: hairline, height: 14, backgroundColor: colors.border }} /> : null,
        <View key={item.key} style={{ flexDirection: "row", alignItems: "center", gap: space.xs + 1, minHeight: control.sm }}>
          <Pressable accessibilityRole="link" accessibilityLabel={item.name} onPress={() => onSelectProject(item.key)} hitSlop={{ top: 6, bottom: 6 }}
            style={state => ({ maxWidth: 140, opacity: state.pressed ? 0.75 : 1 })}>
            {(state) => <Text numberOfLines={1} style={{ color: item.count > 0 ? runningName : colors.foreground, fontSize: fontSize.small, fontWeight: "500", textDecorationLine: (state as { hovered?: boolean }).hovered ? "underline" : "none" }}>{item.name}</Text>}
          </Pressable>
          {metric(item, "running", item.count, run, <StatusGlyph theme={theme} phase="running" size={12} />, t("coreDashboard.running"))}
          {metric(item, "attention", item.attention, warn, <Icon name="Megaphone" size={12} color={warn} />, t("coreDashboard.needsAttention"))}
        </View>,
      ])}
    </ScrollView> : null}
    {project && open ? <BranchCard theme={theme} project={project} anchor={open} selectedBranch={selectedBranch} onSelectBranch={onSelectBranch} onClose={() => setOpen(null)} /> : null}
  </View>;
}

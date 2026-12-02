import { t } from "../shared/text";
import { useState, type ComponentRef, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { AGENT_STATUSES, type AgentStatus } from "../shared/model";
import type { SavedView } from "../shared/preferences";
import { rangeLabels, type TimeRange } from "../shared/time-range";
import { Button, Chip, Divider, EmptyState, IconButton, MetaLine, ProjectMark, Segmented, Sheet, TextField, WideSheet, aria, control, fontSize, hairline, hue, radius, space, toneColor, type Tone } from "./kit";
import { Icon, ScrollView } from "@getpaseo/plugin/client/react-native";
import { LaneLegend, PhaseLegend } from "./status";
import { ChoiceList, statusNames } from "./ui";

type SideTab = "guide" | "views";

export type SessionScope = "all" | "current" | "history";
export const sessionScopeNames: Record<SessionScope, string> = { get all() { return t("coreFilters.allSessions"); }, get current() { return t("coreFilters.currentSessions"); }, get history() { return t("coreFilters.pastSessions"); } };
export const readFilterNames = { get all() { return t("coreFilters.allResults"); }, get unread() { return t("coreFilters.completedAndUnread"); }, get read() { return t("coreFilters.completedAndRead"); } } as const;

function Group({ theme, title, children }: { theme: PluginTheme; title: string; children: ReactNode }) {
  return <View style={{ gap: space.sm }}>
    <Text style={{ color: theme.colors.foregroundMuted, fontSize: fontSize.meta, fontWeight: "500" }}>{title}</Text>
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>{children}</View>
  </View>;
}
function Choices<Value extends string>({ theme, title, options, value, onChange }: { theme: PluginTheme; title: string; options: readonly (readonly [Value, string, Tone?])[]; value: Value; onChange: (value: Value) => void }) {
  return <Group theme={theme} title={title}>{options.map(([id, label, tone]) => <Chip key={id} theme={theme} label={label} tone={tone} selected={value === id} onPress={() => onChange(id)} />)}</Group>;
}
/** Status chips carry the same colours as the list: running blue, waiting amber, error red, done green. */
const statusTones: Partial<Record<AgentStatus, Tone>> = { running: "info", initializing: "info", waiting: "warning", error: "danger", completed: "success" };

export interface FilterState {
  status: AgentStatus | "all"; readFilter: "all" | "unread" | "read"; sessionScope: SessionScope;
  checkout: string; workspace: string; provider: string; project: string; range: TimeRange;
}
/** Filters sheet: project/time plus status, read state, checkout, workspace, provider, and named views. */
export function FilterSheet({ theme, open, onClose, archiveMode, compact, state, projects, checkouts, workspaces, providers, showWorkspace, onChange, onReset, savedViews, canSave, onSaveView, onApplyView, onDeleteView }: {
  theme: PluginTheme; open: boolean; onClose: () => void; archiveMode: boolean; compact?: boolean; state: FilterState;
  projects: readonly { id: string; name: string }[];
  checkouts: readonly (readonly [string, string])[]; workspaces: readonly (readonly [string, string])[]; providers: readonly string[]; showWorkspace: boolean;
  onChange: (patch: Partial<FilterState>) => void; onReset: () => void;
  savedViews: readonly SavedView[]; canSave: boolean; onSaveView: (name: string) => Promise<void>; onApplyView: (view: SavedView) => void; onDeleteView: (view: SavedView) => void;
}) {
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [sideTab, setSideTab] = useState<SideTab>("guide");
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
    <Choices theme={theme} title={t("coreFilters.status")} options={[["all", t("coreFilters.allStatuses")], ...AGENT_STATUSES.map(id => [id, statusNames[id], statusTones[id]] as const)]} value={state.status} onChange={status => onChange({ status })} />
    {!archiveMode ? <Choices theme={theme} title={t("coreFilters.results")} options={(["all", "unread", "read"] as const).map(id => [id, readFilterNames[id], id === "unread" ? "success" as const : undefined] as const)} value={state.readFilter} onChange={readFilter => onChange({ readFilter, status: "all", sessionScope: "all" })} /> : null}
    <Choices theme={theme} title={t("coreFilters.worktreeCheckout")} options={[["all", t("coreFilters.allCheckouts")], ...checkouts]} value={state.checkout} onChange={checkout => onChange({ checkout })} />
    {showWorkspace ? <Choices theme={theme} title={t("coreFilters.workspace")} options={[["all", t("coreFilters.allWorkspaces")], ...workspaces]} value={state.workspace} onChange={workspace => onChange({ workspace, checkout: "all" })} /> : null}
    <Choices theme={theme} title={t("coreFilters.provider")} options={[["all", t("coreFilters.allProviders")], ...providers.map(id => [id, id] as const)]} value={state.provider} onChange={provider => onChange({ provider })} />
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

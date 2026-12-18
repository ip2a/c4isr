import { useSettings } from "@getpaseo/plugin/client";
import { SettingsCard, SettingsRow, SettingsSection, SettingsSelect, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import { useMemo, useState } from "react";
import { View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { HABITS_DEFAULTS, habitsSettings, type CardFields, type HabitsSettings } from "../shared/habits";
import { ancestorsOf, type LineageAncestor } from "../shared/lineage";
import { buildDashboardRows, dashboardColumns, groupDashboardRows, needsAttention, type DashboardRow } from "../shared/dashboard-model";
import { t } from "../shared/text";
import { hairline, radius, space } from "./kit";
import { SessionColumns, type SessionColumnsData } from "./session-columns";
import { groupTitles, SessionList, type SessionItem } from "./session-list";
import { sampleAgents } from "./sample-agents";

/** 卡片字段 switches：preview 下方一排开关，点即写宿主设置，真卡片同步隐藏。 */
const FIELD_SWITCHES: { key: keyof CardFields; label: string }[] = [
  { key: "path", label: t("settingsPreview.fieldPath") },
  { key: "recap", label: t("settingsPreview.fieldRecap") },
  { key: "meta", label: t("settingsPreview.fieldMeta") },
  { key: "rate", label: t("settingsPreview.fieldRate") },
  { key: "context", label: t("settingsPreview.fieldContext") },
  { key: "cache", label: t("settingsPreview.fieldCache") },
  { key: "heartbeats", label: t("settingsPreview.fieldHeartbeats") },
  { key: "delegated", label: t("settingsPreview.fieldDelegated") },
  { key: "lineage", label: t("settingsPreview.fieldLineage") },
];

/**
 * 设置页的看板预览（better-paseo PreviewCard / TasksBoardPreview 移植）：真组件、假数据——示例 Agent 走真实
 * 管线（buildDashboardRows → 泳道分组 → SessionColumns / SessionList），时间在挂载时冻结，回调全是空操作，
 * 不接任何数据源。双列/单列开关与卡片字段用宿主 Settings*；使用习惯（第三列、折叠条数、树/列表、
 * 卡片字段）从宿主设置实时读——改同一页下面的选项，预览立即生效。
 */
export function BoardPreview({ theme }: { theme: PluginTheme }) {
  const { colors } = theme;
  const settings = useSettings(habitsSettings);
  const habits: HabitsSettings = settings.status === "ready" ? settings.values : HABITS_DEFAULTS;
  const [form, setForm] = useState<"columns" | "list">("columns");
  const now = useMemo(() => Date.now(), []);
  // 预览的血脉行 (shared/lineage ancestorsOf): 样例 Agent 走真实解析——sample-attention 带 fork label 指向
  // sample-running，预览卡上有且仅有一张卡出「⤴ 重构支付服务」，开关点了立刻增减。
  const data = useMemo(() => {
    const agents = sampleAgents(now);
    const byId = new Map(agents.map(agent => [agent.id, agent]));
    const ancestors = new Map<string, LineageAncestor[]>();
    for (const agent of agents) {
      const chain = ancestorsOf(agent.id, byId);
      if (chain.length) ancestors.set(agent.id, chain);
    }
    const { rows } = buildDashboardRows(agents, { query: "", status: "all", view: habits.defaultViewMode, sort: "attention", expanded: new Set(["sample-running"]) });
    const sections = groupDashboardRows(rows, agent => needsAttention(agent));
    const toItem = (row: DashboardRow) => ({ kind: "row" as const, key: row.node.agent.id, row, childUnread: 0, childAttention: 0, childPhase: null, childRunning: row.node.children.length ? 1 : 0, snoozed: false, snoozeUntil: null });
    const items: SessionItem[] = [];
    for (const section of sections) {
      items.push({ kind: "section", key: `section:${section.group}`, group: section.group, title: groupTitles[section.group], count: section.threads });
      for (const row of section.rows) items.push(toItem(row));
    }
    const buckets = dashboardColumns(sections, Number.POSITIVE_INFINITY);
    const columns: SessionColumnsData = {
      attention: buckets.attention.rows.map(toItem), running: buckets.running.rows.map(toItem), recent: buckets.recent.rows.map(toItem),
      threads: { attention: buckets.attention.threads, running: buckets.running.threads, recent: buckets.recent.threads }, recentHidden: buckets.recentHidden,
    };
    return { items, columns, ancestors };
  }, [now, habits.defaultViewMode]);
  const noop = () => {};
  const [previewFolded, setPreviewFolded] = useState<ReadonlySet<"running" | "attention" | "recent" | "backlog">>(() => new Set());
  const togglePreviewFolded = (group: "running" | "attention" | "recent" | "backlog") => setPreviewFolded(current => {
    const next = new Set(current);
    if (next.has(group)) next.delete(group); else next.add(group);
    return next;
  });
  const toggleField = (key: keyof CardFields) => {
    if (settings.status !== "ready") return;
    void settings.save({ ...settings.values, cardFields: { ...habits.cardFields, [key]: !habits.cardFields[key] } }, settings.revision);
  };
  return <SettingsSection title={t("settingsPreview.title")} info={t("settingsPreview.hint")}>
    <SettingsCard>
      <SettingsSelect label={t("settingsPreview.title")} value={form}
        onValueChange={next => setForm(next === "list" ? "list" : "columns")}
        options={[{ value: "columns", label: t("settingsPreview.columns") }, { value: "list", label: t("settingsPreview.list") }]} />
      <SettingsRow label={t("settingsPreview.cardFields")} />
      {FIELD_SWITCHES.map(field => <SettingsSwitch key={field.key} label={field.label} value={habits.cardFields[field.key]}
        disabled={settings.status !== "ready"} onValueChange={() => toggleField(field.key)} />)}
      <SettingsRow label={form === "columns" ? t("settingsPreview.columns") : t("settingsPreview.list")}>
        <View style={{ height: 460, width: "100%", borderRadius: radius.sm, borderWidth: hairline, borderColor: colors.border, backgroundColor: colors.surface0, overflow: "hidden", marginTop: space.xs }}>
          {form === "columns"
            ? <SessionColumns theme={theme} columns={data.columns} filtered={false} resetKey="preview" now={now} selectedId={null} expanded={new Set<string>()}
                signals={new Map()} marked={new Set<string>()} fields={habits.cardFields} ancestors={data.ancestors} recentColumn={habits.recentColumn} recentLimit={habits.recentThreads} ready
                foldedColumns={previewFolded} onToggleColumn={togglePreviewFolded}
                onToggle={noop} onSelect={noop} />
            : <SessionList items={data.items} theme={theme} compact={false} selectedId={null} expanded={new Set<string>()} now={now} signals={new Map()} fields={habits.cardFields} ancestors={data.ancestors} empty=""
                onToggle={noop} onSelect={noop} />}
        </View>
      </SettingsRow>
    </SettingsCard>
  </SettingsSection>;
}

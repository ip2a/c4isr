import { useSettings } from "@getpaseo/plugin/client";
import { useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Icon } from "@getpaseo/plugin/client/react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { HABITS_DEFAULTS, habitsSettings, type CardFields, type HabitsSettings } from "../shared/habits";
import { buildDashboardRows, dashboardColumns, groupDashboardRows, needsAttention, type DashboardRow } from "../shared/dashboard-model";
import { t } from "../shared/text";
import { Segmented, fontSize, hairline, radius, space, toneColor, webTransition } from "./kit";
import { SessionColumns, type SessionColumnsData } from "./session-columns";
import { groupTitles, SessionList, type SessionItem } from "./session-list";
import { sampleAgents } from "./sample-agents";

/** 卡片字段 chips（better-paseo FieldChip 对应物）：preview 下方一排开关，点即写宿主设置，真卡片同步隐藏。 */
const FIELD_CHIPS: { key: keyof CardFields; label: string }[] = [
  { key: "path", label: t("settingsPreview.fieldPath") },
  { key: "recap", label: t("settingsPreview.fieldRecap") },
  { key: "meta", label: t("settingsPreview.fieldMeta") },
  { key: "rate", label: t("settingsPreview.fieldRate") },
  { key: "context", label: t("settingsPreview.fieldContext") },
  { key: "cache", label: t("settingsPreview.fieldCache") },
  { key: "heartbeats", label: t("settingsPreview.fieldHeartbeats") },
  { key: "delegated", label: t("settingsPreview.fieldDelegated") },
];

function FieldChip({ theme, label, on, onToggle }: { theme: PluginTheme; label: string; on: boolean; onToggle: () => void }) {
  const { colors } = theme;
  const accent = toneColor(theme, "accent");
  return <Pressable accessibilityRole="button" accessibilityState={{ selected: on }} onPress={onToggle}
    style={state => ({ flexDirection: "row", alignItems: "center", gap: 4, height: 24, paddingHorizontal: space.xs + 2, borderRadius: radius.full,
      borderWidth: hairline, borderColor: on ? toneColor(theme, "accent", "line") : colors.border,
      backgroundColor: on ? toneColor(theme, "accent", "soft") : "transparent", opacity: (state as { pressed?: boolean }).pressed ? 0.6 : 1, ...webTransition })}>
    {on ? <Icon name="Check" size={11} color={accent} /> : null}
    <Text style={{ color: on ? accent : colors.foregroundMuted, fontSize: fontSize.meta, fontWeight: on ? "600" : "400" }}>{label}</Text>
  </Pressable>;
}

/**
 * 设置页的看板预览（better-paseo PreviewCard / TasksBoardPreview 移植）：真组件、假数据——示例 Agent 走真实
 * 管线（buildDashboardRows → 泳道分组 → SessionColumns / SessionList），时间在挂载时冻结，回调全是空操作，
 * 不接任何数据源。双列/单列开关是本地状态（竞品的桌面/手机切换）；使用习惯（第三列、折叠条数、树/列表、
 * 卡片字段）从宿主设置实时读——改同一页下面的选项，预览立即生效。
 */
export function BoardPreview({ theme }: { theme: PluginTheme }) {
  const { colors } = theme;
  const settings = useSettings(habitsSettings);
  const habits: HabitsSettings = settings.status === "ready" ? settings.values : HABITS_DEFAULTS;
  const [form, setForm] = useState<"columns" | "list">("columns");
  const now = useMemo(() => Date.now(), []);
  const data = useMemo(() => {
    const agents = sampleAgents(now);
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
    return { items, columns };
  }, [now, habits.defaultViewMode]);
  const noop = () => {};
  const toggleField = (key: keyof CardFields) => {
    if (settings.status !== "ready") return;
    void settings.save({ ...settings.values, cardFields: { ...habits.cardFields, [key]: !habits.cardFields[key] } }, settings.revision);
  };
  return <View style={{ borderRadius: radius.md, borderWidth: hairline, borderColor: colors.border, backgroundColor: colors.surface1, gap: space.md, padding: space.md }}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: colors.foreground, fontSize: fontSize.body, fontWeight: "500" }}>{t("settingsPreview.title")}</Text>
        <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta, lineHeight: 17 }}>{t("settingsPreview.hint")}</Text>
      </View>
      <Segmented theme={theme} value={form} onChange={setForm} size="sm" accessibilityLabel={t("settingsPreview.title")}
        options={[{ value: "columns", label: t("settingsPreview.columns") }, { value: "list", label: t("settingsPreview.list") }]} />
    </View>
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.xs }}>
      <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta, marginRight: space.xxs }}>{t("settingsPreview.cardFields")}</Text>
      {FIELD_CHIPS.map(field => <FieldChip key={field.key} theme={theme} label={field.label} on={habits.cardFields[field.key]} onToggle={() => toggleField(field.key)} />)}
    </View>
    <View style={{ height: 460, borderRadius: radius.sm, borderWidth: hairline, borderColor: colors.border, backgroundColor: colors.surface0, overflow: "hidden" }}>
      {form === "columns"
        ? <SessionColumns theme={theme} columns={data.columns} filtered={false} resetKey="preview" now={now} selectedId={null} expanded={new Set<string>()}
            signals={new Map()} marked={new Set<string>()} fields={habits.cardFields} recentColumn={habits.recentColumn} recentLimit={habits.recentThreads} ready
            onToggle={noop} onSelect={noop} />
        : <SessionList items={data.items} theme={theme} compact={false} selectedId={null} expanded={new Set<string>()} now={now} signals={new Map()} fields={habits.cardFields} empty=""
            onToggle={noop} onSelect={noop} />}
    </View>
  </View>;
}

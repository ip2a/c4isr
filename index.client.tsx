import { useSyncExternalStore, useEffect, useRef, type ComponentType } from "react";
import { Platform } from "react-native";
import type { PluginClientContext, PluginCommandCenterItemContribution, PluginWorkspaceCommandContext, PluginSidebarItemProps, PluginButtonRegistration } from "@getpaseo/plugin/client";
import { useWorkspaces } from "@getpaseo/plugin/client";
import { lazySurfaces } from "./client/lazy-chunk";
import { createClientI18n } from "./client/i18n-client";
import { boot as bootEn } from "./shared/locales/en.json";
import { boot as bootZh } from "./shared/locales/zh-CN.json";
import { t, type MessageId } from "./shared/text";
import { getClientChunk } from "./shared/ui-chunk";
import { UI_CHUNK } from "./shared/generated/ui-chunk-manifest";
import { ObservatorySidebarItem, ScheduleSidebarItem } from "./client/sidebar";
import { createAttentionStores } from "./client/use-attention";
import { createTabTitleStore, setScreenTitleActive, screenTitleActive, registerTabTitleReapply, reapplyTabTitle } from "./client/tab-title";
import { useObservatory } from "./client/use-observatory";
import { createChime } from "./client/chime";

// The manifest requires Paseo 0.11.1, whose screen and sidebar APIs are always present.
export default function contribute(client: PluginClientContext) {
  // Only views opened later need the full catalog; the resident stub draws boot text.
  const i18n = createClientI18n(client, { pluginId: "c4isr", boot: { "zh-CN": { boot: bootZh }, en: { boot: bootEn } }, load: "lazy" });
  const lazy = lazySurfaces(client, { rpc: getClientChunk, manifest: UI_CHUNK, label: () => t("boot.name"), text: i18n });
  // One set of attention stores per registration, shared by resident badges and lazy views; 提示音 listens to their reads.
  const chime = createChime(source => typeof client.playAudio === "function" ? client.playAudio(source) : Promise.resolve());
  const attentionStores = createAttentionStores(chime.onRead);
  const tabTitle = createTabTitleStore();
  const surface = (id: string): ComponentType<any> => { const Surface = lazy(id); return (props: any) => <Surface {...props} attentionStores={attentionStores} tabTitle={tabTitle} />; };
  // 浏览器标签页标题: 宿主只给自己视图起名，进插件 screen 后 tab 仍是上个工作区的名字。挂上时写、卸载时还原（面板不动 tab 标题）。
  // screen 可以经 `tabTitle` prop 报一个前缀（如筛选的项目名 → 「项目名 | 观测台」），store 一变标题就跟着重写。
  const useTabTitle = (title: () => string) => {
    const prefix = useSyncExternalStore(tabTitle.subscribe, tabTitle.get);
    const text = prefix ? `${prefix} | ${title()}` : title();
    useEffect(() => {
      if (typeof document === "undefined" || !text) return;
      const prev = document.title;
      setScreenTitleActive(true);
      document.title = text;
      return () => { setScreenTitleActive(false); document.title = prev; reapplyTabTitle(); };
    }, [text]);
  };
  const withTabTitle = (Inner: ComponentType<any>, title: () => string): ComponentType<any> => (props: any) => { useTabTitle(title); return <Inner {...props} />; };
  const Sidebar = (props: PluginSidebarItemProps) => <ObservatorySidebarItem {...props} stores={attentionStores} />;
  const Schedules = (props: PluginSidebarItemProps) => <ScheduleSidebarItem {...props} stores={attentionStores} />;
  // 代办 (2.21) is a tab on observatory (not a sidebar item). The todo screen stays for deep links / command center.
  const screenList: Array<[string, MessageId, ComponentType<PluginSidebarItemProps> | null]> = [
    ["observatory", "boot.screenTitle", Sidebar], ["archives", "boot.archivesTitle", null], ["schedule-runs", "boot.schedulesTitle", Schedules], ["todo-board", "boot.todosTitle", null],
  ];
  const panels = [["workspace-observatory", "boot.screenTitle", "Ship", "workspace", "inspect-workspace", "boot.inspectWorkspace"], ["agent-inspector", "boot.inspectorTitle", "ScanLine", "agent", "inspect-agent", "boot.inspectAgent"]] as const;
  const cleanups: Array<() => void> = [];
  // Paseo memoizes open surface titles; refresh their descriptors when the catalog changes too.
  cleanups.push(i18n.localized(() => {
    const registrations: Array<() => void> = [];
    screenList.forEach(([id, titleId, Item]) => {
      const title = () => t(titleId);
      registrations.push(client.addScreen({ id, title, Component: withTabTitle(surface(id), title) }));
      if (Item) registrations.push(client.addSidebarHeaderItem({ id, title: title(), Component: Item }));
    });
    panels.forEach(([id, titleId, icon, context]) => {
      const title = t(titleId);
      registrations.push(client.addWorkspacePanel({ id, title, icon, context, Component: surface(id) }));
    });
    return registrations;
  }));
  // Registered once: re-registering the screen the user is on while choosing a language would take the page away.
  cleanups.push(client.addSettingsScreen({ id: "language", title: t("boot.settingsTitle"), icon: "Languages", Component: withTabTitle(surface("language"), () => t("boot.settingsTitle")) }));
  // 顶栏常驻入口（侧栏收起/快捷键失灵时的回看板路径）: 0.17.3 的 addHeaderButton 按 workspace 注册，client 侧
  // 又没有挂载即得的全局工作区列表，于是用一个隐形 composer item 当同步器——它在你打开任一会话输入框时必然
  // 挂载（恰是最需要顶栏入口的时刻），挂载期间给本 host 每个工作区注册一次「观测台」按钮。只增不删，宿主在
  // 插件停止时统一回收。
  const headerButtons = new Map<string, PluginButtonRegistration>();
  // 宿主会话视图的 tab 标题 = 工作区名（宿主 bundle: document.title=label.trim()）: 宿主写完后按目录里的
  // workspaceName→projectName 重写成「项目名 | 工作区名」。同名工作区（跨项目）不加，宁缺毋滥。
  const HeaderButtonSync = () => {
    const workspaces = useWorkspaces();
    const key = workspaces.map(ref => ref.id).join("|");
    useEffect(() => {
      for (const ref of workspaces) {
        if (headerButtons.has(ref.id)) continue;
        headerButtons.set(ref.id, client.addHeaderButton({ id: "observatory", workspaceId: ref.id, button: { title: t("boot.screenTitle"), icon: "Ship", label: t("boot.screenTitle"), behavior: { kind: "action", onPress: () => client.openScreen({ screenId: "observatory" }) } } }));
      }
    }, [key]);
    const directory = useObservatory({ includeArchived: false });
    const prefixMap = useRef(new Map<string, string>());
    useEffect(() => {
      // 宿主往 tab 标题写的是活动 tab 的 label——agent tab 即会话标题（0.17.3 实测: daemon 不给 agent 带
      // workspaceName，目录里是 null，映射键用 workspaceName 永远查空）。键=会话标题，值=项目名（cwd 兜底可推导）。
      const map = new Map<string, string>();
      const seen = new Set<string>();
      for (const agent of directory.agents) {
        const name = agent.title.trim();
        if (!name) continue;
        if (seen.has(name)) map.delete(name);
        else { seen.add(name); map.set(name, agent.projectName); }
      }
      prefixMap.current = map;
      reapplyTabTitle();
    }, [directory.agents]);
    useEffect(() => {
      if (Platform.OS !== "web" || typeof MutationObserver === "undefined") return;
      const apply = () => {
        if (screenTitleActive()) return;
        const raw = document.title;
        const prefix = prefixMap.current.get(raw);
        if (prefix && !raw.startsWith(`${prefix} | `)) document.title = `${prefix} | ${raw}`;
      };
      registerTabTitleReapply(apply);
      const head = document.head;
      let el = head?.querySelector("title") ?? null;
      if (!el && head) { el = document.createElement("title"); head.appendChild(el); }
      const observer = new MutationObserver(apply);
      if (el) observer.observe(el, { childList: true, characterData: true, subtree: true });
      apply();
      return () => { registerTabTitleReapply(null); observer.disconnect(); };
    }, []);
    return null;
  };
  cleanups.push(client.addComposerItem({ id: "header-button-sync", Component: HeaderButtonSync }));
  cleanups.push(() => { for (const registration of headerButtons.values()) registration.remove(); headerButtons.clear(); });
  cleanups.push(i18n.localized(() => {
    const commands: Array<() => void> = [];
    const screens = [["open-observatory", "boot.open", "Ship", "observatory"], ["open-attention", "boot.openAttention", "BellRing", "observatory"], ["open-schedule-runs", "boot.openSchedules", "CalendarClock", "schedule-runs"], ["open-archives", "boot.openArchives", "Archive", "observatory"], ["open-todos", "boot.openTodos", "Inbox", "observatory"]] as const;
    screens.forEach(([id, titleId, icon, screenId]) => {
      const attention = id === "open-attention";
      const archives = id === "open-archives";
      const todos = id === "open-todos";
      commands.push(client.addCommandCenterItem({ id, title: t(titleId), icon, context: "global", keywords: attention ? [t("boot.attentionKeyword"), t("boot.approvalKeyword"), t("boot.unreadKeyword")] : undefined, onSelect(context) {
        context.openScreen(attention ? { screenId, params: { focus: "attention", t: Date.now().toString(36) } }
          : archives ? { screenId, params: { tab: "archives", t: Date.now().toString(36) } }
          : todos ? { screenId, params: { tab: "todos", t: Date.now().toString(36) } }
          : { screenId });
      } }));
    });
    commands.push(
      ...panels.map(([id, _title, icon, context, commandId, titleId]) => client.addCommandCenterItem({ id: commandId, title: t(titleId), icon, context, onSelect(context: PluginWorkspaceCommandContext) { context.openPanel(id); } } as PluginCommandCenterItemContribution)),
      client.addSlashCommand({ name: "observe", argumentHint: "", description: t("boot.observeDescription"), context: "agent", onSubmit({ openPanel }) { openPanel("agent-inspector"); } }));
    return commands;
  }));
  cleanups.push(() => i18n.dispose(), () => chime.dispose());
  return () => { for (const cleanup of cleanups.splice(0)) { try { cleanup(); } catch { /* the host is tearing down already */ } } };
}

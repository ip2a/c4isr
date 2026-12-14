import { useCallback, useEffect, useRef, useState } from "react";
import { Platform, Pressable, ScrollView as NativeScrollView, Text, View, type TextInput as NativeTextInput } from "react-native";
import type { PaseoTerminalHandle } from "@getpaseo/client";
import type { PluginTheme } from "@getpaseo/plugin";
import { usePaseo } from "@getpaseo/plugin/client";
import { Icon, ScrollView, TextInput } from "@getpaseo/plugin/client/react-native";
import { Button, EmptyState, fontSize, hairline, radius, space, withAlpha } from "./kit";
import type { AgentRecord } from "../shared/model";
import { t } from "../shared/text";

/** 终端 tab：把该会话所属工作区的真实 PTY 接进详情抽屉。直接走客户端 PaseoApi（与宿主终端同一套
 *  daemon 终端——工作区里已有的终端直接接入共享，没有才新建「面板终端」，两端看到的是同一个进程）。
 *  轮询 capture 拉滚动缓冲（stripAnsi），输入走 write/sendKeys；tab 切走即卸载停止轮询。 */
const TERM_BG = "#14161a", TERM_FG = "#d6d9de", TERM_DIM = "#8b909a";
const MONO = Platform.OS === "web" ? "ui-monospace, Menlo, Consolas, monospace" : "monospace";
const KEEP_LINES = 500, POLL_MS = 1500;
/** 快捷键：↑↓ 历史直发 ANSI 序列（resolveKeyToken 对未知 token 原样透传），其余用 SDK token 名。 */
const QUICK_KEYS: readonly { label: string; keys: readonly string[] }[] = [
  { label: "↑", keys: ["\u001b[A"] }, { label: "↓", keys: ["\u001b[B"] },
  { label: "Tab", keys: ["Tab"] }, { label: "^C", keys: ["C-c"] }, { label: "^D", keys: ["C-d"] },
];

type TerminalStatus = "attaching" | "ok" | "noWorkspace" | "error";

export function TerminalView({ theme, agent, inset }: { theme: PluginTheme; agent: AgentRecord; inset: number }) {
  const paseo = usePaseo();
  const [status, setStatus] = useState<TerminalStatus>("attaching");
  const [lines, setLines] = useState<string[]>([]);
  const [meta, setMeta] = useState<{ created: boolean; name: string | null } | null>(null);
  const [draft, setDraft] = useState("");
  const handleRef = useRef<PaseoTerminalHandle | null>(null), tailRef = useRef(0);
  const pokeRef = useRef<(() => void) | null>(null);
  const scrollRef = useRef<NativeScrollView>(null), inputRef = useRef<NativeTextInput>(null);
  const { colors } = theme;

  const attach = useCallback(async () => {
    if (!agent.workspaceId || typeof paseo.terminals?.list !== "function") { setStatus("noWorkspace"); return; }
    setStatus("attaching");
    try {
      const { entries } = await paseo.terminals.list({ workspaceId: agent.workspaceId });
      const existing = entries[0];
      let handle: PaseoTerminalHandle;
      let created: boolean;
      if (existing) { handle = paseo.terminals.ref(existing.id); created = false; }
      else {
        handle = await paseo.terminals.create({ workspaceId: agent.workspaceId, ...(agent.cwd ? { cwd: agent.cwd } : {}), name: t("coreAgentDetail.terminalPanelName") });
        created = true;
      }
      handleRef.current = handle; tailRef.current = 0;
      setMeta({ created, name: created ? null : existing.name });
      setStatus("ok");
    } catch { setStatus("error"); }
  }, [agent.workspaceId, agent.cwd, paseo.terminals]);
  useEffect(() => { void attach(); return () => { handleRef.current = null; pokeRef.current = null; }; }, [attach]);

  // 轮询滚动缓冲尾部：首读全量（截尾 500 行），此后按上次 totalLines 请求增量窗口；缓冲缩水（clear）时全量重读一次。
  useEffect(() => {
    if (status !== "ok") return;
    let alive = true;
    const tick = async () => {
      const handle = handleRef.current;
      if (!handle) return;
      try {
        const start = tailRef.current > KEEP_LINES ? tailRef.current - KEEP_LINES : undefined;
        let out = await handle.capture({ ...(start !== undefined ? { start } : {}), stripAnsi: true });
        if (start !== undefined && out.totalLines < start) out = await handle.capture({ stripAnsi: true });
        if (!alive) return;
        tailRef.current = out.totalLines;
        setLines(out.lines.length > KEEP_LINES ? out.lines.slice(-KEEP_LINES) : out.lines);
      } catch { if (alive) { handleRef.current = null; setStatus("error"); } }
    };
    pokeRef.current = () => void tick();
    void tick();
    const timer = setInterval(() => void tick(), POLL_MS);
    return () => { alive = false; clearInterval(timer); };
  }, [status]);

  useEffect(() => { scrollRef.current?.scrollToEnd({ animated: false }); }, [lines]);

  const send = (keys: readonly string[]) => { handleRef.current?.sendKeys(keys); pokeRef.current?.(); };
  const submit = () => { if (!draft.trim()) return; handleRef.current?.write(`${draft}\n`); setDraft(""); pokeRef.current?.(); };

  if (status === "noWorkspace") return <View style={{ flex: 1, paddingHorizontal: inset }}><EmptyState theme={theme} icon="SquareTerminal" title={t("coreAgentDetail.terminalNoWorkspaceTitle")} message={t("coreAgentDetail.terminalNoWorkspaceHint")} /></View>;
  if (status === "error") return <View style={{ flex: 1, paddingHorizontal: inset, gap: space.md, alignItems: "center", justifyContent: "center" }}>
    <EmptyState theme={theme} icon="SquareTerminal" title={t("coreAgentDetail.terminalErrorTitle")} message={t("coreAgentDetail.terminalErrorHint")} />
    <Button theme={theme} label={t("coreAgentDetail.terminalRetry")} onPress={() => void attach()} />
  </View>;
  return <View style={{ flex: 1, paddingHorizontal: inset, paddingBottom: space.md, gap: space.sm }}>
    <View style={{ flex: 1, minHeight: 0, backgroundColor: TERM_BG, borderRadius: radius.md, borderWidth: hairline, borderColor: withAlpha("#ffffff", 0.08), overflow: "hidden" }}>
      <ScrollView ref={scrollRef} contentContainerStyle={{ padding: space.md }}>
        <Text selectable style={{ fontFamily: MONO, fontSize: fontSize.meta, lineHeight: 18, color: lines.length ? TERM_FG : TERM_DIM }}>
          {lines.length ? lines.join("\n") : t("coreAgentDetail.terminalEmpty")}
        </Text>
      </ScrollView>
    </View>
    <View style={{ flexDirection: "row", gap: space.xs }}>
      {QUICK_KEYS.map(key => <Pressable key={key.label} onPress={() => send(key.keys)} hitSlop={6}
        style={({ pressed }) => ({ paddingHorizontal: space.sm, paddingVertical: space.xs, borderRadius: radius.sm, backgroundColor: pressed ? withAlpha(colors.accent, 0.2) : withAlpha(colors.foreground, 0.08) })}>
        <Text style={{ fontFamily: MONO, fontSize: fontSize.meta, color: colors.foreground }}>{key.label}</Text>
      </Pressable>)}
      <View style={{ flex: 1 }} />
      {meta && <Text numberOfLines={1} style={{ fontFamily: MONO, fontSize: fontSize.meta, color: colors.foregroundMuted, alignSelf: "center" }}>
        {meta.created ? t("coreAgentDetail.terminalCreated") : t("coreAgentDetail.terminalReused", { value1: meta.name ?? "" })}
      </Text>}
    </View>
    <View style={{ flexDirection: "row", gap: space.sm, alignItems: "center" }}>
      <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: space.sm, borderWidth: hairline, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: space.md, backgroundColor: colors.surface1 }}>
        <Icon name="ChevronRight" size={14} color={colors.foregroundMuted} />
        <TextInput
          ref={inputRef} value={draft} onChangeText={setDraft} onSubmitEditing={submit} placeholder={t("coreAgentDetail.terminalInputPlaceholder")}
          placeholderTextColor={colors.foregroundMuted} autoCorrect={false} autoCapitalize="none" spellCheck={false} blurOnSubmit={false}
          style={{ flex: 1, fontFamily: MONO, fontSize: fontSize.small, color: colors.foreground, paddingVertical: space.sm }} />
      </View>
      <Button theme={theme} label={t("coreAgentDetail.terminalSend")} icon="CornerDownLeft" onPress={submit} disabled={!draft.trim()} />
    </View>
  </View>;
}

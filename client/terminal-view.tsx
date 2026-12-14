import { useCallback, useEffect, useRef, useState } from "react";
import { Platform, Pressable, ScrollView as NativeScrollView, Text, View, type TextInput as NativeTextInput } from "react-native";
import type { PaseoTerminalHandle } from "@getpaseo/client";
import type { PluginTheme } from "@getpaseo/plugin";
import { usePaseo } from "@getpaseo/plugin/client";
import { ScrollView, TextInput } from "@getpaseo/plugin/client/react-native";
import { Button, EmptyState, StatusDot, fontSize, hairline, radius, space, withAlpha } from "./kit";
import type { AgentRecord } from "../shared/model";
import { t } from "../shared/text";

/** 终端 tab：把该会话所属工作区的真实 PTY 接进详情抽屉。客户端 PaseoApi 直驱（与宿主终端同一套 daemon
 *  终端）——工作区已有终端直接接入共享，没有才新建「面板终端」。点终端任意处聚焦隐藏输入，键击直发
 *  PTY（shell 回显）；桌面物理键盘连 Ctrl+C/方向键都原生透传，移动端补 ^C/^D 按钮。轮询 capture 拉
 *  回显（写后 120ms 防抖补拉，敲字不 batching 也就一次往返）；切 tab 即卸载停轮询。
 *  ponytail: 中文输入法在终端直打会逐段上屏（keyDown 合成期被跳过、onChange 兜底发的是提交片段）——
 *  终端以拉丁命令为主够用，要完美 IME 得上 xterm.js。 */
const TERM_BG = "#14161a", TERM_FG = "#d6d9de", TERM_DIM = "#787f8a";
const MONO = Platform.OS === "web" ? "ui-monospace, Menlo, Consolas, monospace" : "monospace";
const KEEP_LINES = 500, POLL_MS = 1500, POKE_DEBOUNCE_MS = 120;
/** 键击 → PTY 字节。SDK sendKeys 的 token 名不如直接写字节直观（resolveKeyToken 就是这张表）。 */
const ARROWS: Record<string, string> = { ArrowUp: "\u001b[A", ArrowDown: "\u001b[B", ArrowRight: "\u001b[C", ArrowLeft: "\u001b[D" };

type TerminalStatus = "attaching" | "ok" | "noWorkspace" | "error";

export function TerminalView({ theme, agent, inset }: { theme: PluginTheme; agent: AgentRecord; inset: number }) {
  const paseo = usePaseo();
  const [status, setStatus] = useState<TerminalStatus>("attaching");
  const [lines, setLines] = useState<string[]>([]);
  const [title, setTitle] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const handleRef = useRef<PaseoTerminalHandle | null>(null), tailRef = useRef(0);
  const pokeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pokeRef = useRef<(() => void) | null>(null);
  const scrollRef = useRef<NativeScrollView>(null), inputRef = useRef<NativeTextInput>(null);
  const lastText = useRef("");
  const { colors } = theme;

  const attach = useCallback(async () => {
    if (!agent.workspaceId || typeof paseo.terminals?.list !== "function") { setStatus("noWorkspace"); return; }
    setStatus("attaching");
    try {
      const { entries } = await paseo.terminals.list({ workspaceId: agent.workspaceId });
      const existing = entries[0];
      let handle: PaseoTerminalHandle;
      if (existing) { handle = paseo.terminals.ref(existing.id); setTitle(existing.name || t("coreAgentDetail.terminalPanelName")); }
      else {
        handle = await paseo.terminals.create({ workspaceId: agent.workspaceId, ...(agent.cwd ? { cwd: agent.cwd } : {}), name: t("coreAgentDetail.terminalPanelName") });
        setTitle(t("coreAgentDetail.terminalPanelName"));
      }
      handleRef.current = handle; tailRef.current = 0; lastText.current = "";
      setStatus("ok");
    } catch { setStatus("error"); }
  }, [agent.workspaceId, agent.cwd, paseo.terminals]);
  useEffect(() => { void attach(); return () => { handleRef.current = null; pokeRef.current = null; if (pokeTimer.current) clearTimeout(pokeTimer.current); }; }, [attach]);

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

  // 写入后防抖补拉：连打一串字也只多一次往返，回显 ~120ms。
  const write = useCallback((data: string) => {
    handleRef.current?.write(data);
    if (pokeTimer.current) clearTimeout(pokeTimer.current);
    pokeTimer.current = setTimeout(() => { pokeTimer.current = null; pokeRef.current?.(); }, POKE_DEBOUNCE_MS);
  }, []);

  // 键击直发：RN-web 的 onKeyPress 是 keydown 合成的，nativeEvent 带 ctrlKey/isComposing。
  // AltGr（ctrl+alt+可打印）是欧洲键盘的普通字符，按普通字符发；Cmd 系（metaKey）留给浏览器。
  const onKey = useCallback((event: { nativeEvent: { key?: string; ctrlKey?: boolean; altKey?: boolean; metaKey?: boolean; isComposing?: boolean }; preventDefault?: () => void }) => {
    const ne = event.nativeEvent;
    const key = ne.key ?? "";
    if (ne.isComposing || key === "Process") return;
    const stop = () => event.preventDefault?.();
    if (key === "Enter") { write("\r"); stop(); }
    else if (key === "Backspace") { write("\u007f"); stop(); }
    else if (key === "Tab") { write("\t"); stop(); }
    else if (key === "Escape") { write("\u001b"); stop(); }
    else if (ARROWS[key]) { write(ARROWS[key]); stop(); }
    else if (ne.ctrlKey && !ne.altKey && key.length === 1 && /[a-zA-Z]/.test(key)) { write(String.fromCharCode(key.toUpperCase().charCodeAt(0) - 64)); stop(); }
    else if (!ne.ctrlKey && !ne.metaKey && key.length === 1) { write(key); stop(); }
  }, [write]);

  // 兜底路径：虚拟键盘/输入法没走 keyDown 的提交文本。受控 value 恒为空串，发完 delta 即归零。
  const onChangeText = useCallback((text: string) => {
    const prev = lastText.current;
    if (text.startsWith(prev)) { if (text.length > prev.length) write(text.slice(prev.length)); }
    else if (prev.startsWith(text)) { for (let i = prev.length - text.length; i > 0; i--) write("\u007f"); }
    else write(text);
    lastText.current = "";
  }, [write]);

  if (status === "noWorkspace") return <View style={{ flex: 1, paddingHorizontal: inset }}><EmptyState theme={theme} icon="SquareTerminal" title={t("coreAgentDetail.terminalNoWorkspaceTitle")} message={t("coreAgentDetail.terminalNoWorkspaceHint")} /></View>;
  if (status === "error") return <View style={{ flex: 1, paddingHorizontal: inset, gap: space.md, alignItems: "center", justifyContent: "center" }}>
    <EmptyState theme={theme} icon="SquareTerminal" title={t("coreAgentDetail.terminalErrorTitle")} message={t("coreAgentDetail.terminalErrorHint")} />
    <Button theme={theme} label={t("coreAgentDetail.terminalRetry")} onPress={() => void attach()} />
  </View>;
  return <View style={{ flex: 1, paddingHorizontal: inset, paddingBottom: space.md }}>
    <View style={{ flex: 1, minHeight: 0, backgroundColor: TERM_BG, borderRadius: radius.md, borderWidth: hairline, borderColor: focused ? withAlpha(colors.accent, 0.55) : withAlpha("#ffffff", 0.08), overflow: "hidden" }}>
      {/* 头行：状态点 + 终端名 + 移动端才真正需要的 ^C/^D（桌面键盘 Ctrl+C 已原生透传） */}
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm, paddingHorizontal: space.md, paddingVertical: space.xs + 2, borderBottomWidth: hairline, borderBottomColor: withAlpha("#ffffff", 0.06) }}>
        <StatusDot theme={theme} tone="success" size={7} />
        <Text numberOfLines={1} style={{ flex: 1, fontFamily: MONO, fontSize: fontSize.meta, color: TERM_DIM }}>{title ?? ""}</Text>
        {["^C", "^D"].map(label => <Pressable key={label} hitSlop={6} onPress={() => write(label === "^C" ? "\u0003" : "\u0004")}
          style={({ pressed }) => ({ paddingHorizontal: space.sm + 2, paddingVertical: 2, borderRadius: radius.sm, backgroundColor: pressed ? withAlpha(colors.accent, 0.25) : withAlpha("#ffffff", 0.07) })}>
          <Text style={{ fontFamily: MONO, fontSize: fontSize.meta, color: TERM_DIM }}>{label}</Text>
        </Pressable>)}
      </View>
      {/* 终端本体：点任意处聚焦隐藏输入，键击直发 PTY，回显来自 shell */}
      <Pressable style={{ flex: 1 }} onPress={() => { inputRef.current?.focus(); setFocused(true); }}>
        <ScrollView ref={scrollRef} contentContainerStyle={{ padding: space.md, paddingBottom: space.xl }}>
          <Text selectable style={{ fontFamily: MONO, fontSize: fontSize.meta, lineHeight: 18, color: lines.length ? TERM_FG : TERM_DIM }}>
            {lines.length ? lines.join("\n") : t("coreAgentDetail.terminalTapHint")}
          </Text>
        </ScrollView>
      </Pressable>
      {/* 隐藏输入：只当键盘事件源。fontSize≥16 防 iOS 聚焦缩放。 */}
      <View style={{ position: "absolute", bottom: 0, left: 0, right: 0, height: 1, overflow: "hidden" }} pointerEvents="none">
        <TextInput
          ref={inputRef} value="" onChangeText={onChangeText} onKeyPress={onKey} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
          autoCorrect={false} autoCapitalize="none" spellCheck={false} blurOnSubmit={false}
          style={{ fontSize: 16, color: "transparent", backgroundColor: "transparent", borderWidth: 0, padding: 0, height: 1 }} />
      </View>
    </View>
  </View>;
}

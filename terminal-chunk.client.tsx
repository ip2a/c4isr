import { useCallback, useEffect, useRef, useState, type ComponentType } from "react";
import { Pressable, Text, View } from "react-native";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import xtermCss from "@xterm/xterm/css/xterm.css";
import type { PaseoTerminalHandle } from "@getpaseo/client";
import type { PluginTheme } from "@getpaseo/plugin";
import { usePaseo, useSubscription } from "@getpaseo/plugin/client";
import type { ChunkExtras } from "./client/lazy-chunk";
import { Button, EmptyState, StatusDot, fontSize, hairline, radius, space, withAlpha } from "./client/kit";
import type { AgentRecord } from "./shared/model";
import { t } from "./shared/text";
import { followText } from "./shared/i18n";
import { TERMINAL_STREAM, type TerminalStreamEvent } from "./shared/terminal-stream";

// xterm.css 随 chunk 内联（loader ".css": "text"），求值时注入一次，幂等。
if (typeof document !== "undefined" && !document.getElementById("c4isr-xterm-css")) {
  const tag = document.createElement("style");
  tag.id = "c4isr-xterm-css";
  tag.textContent = xtermCss;
  document.head.appendChild(tag);
}

/** 终端外观固定暗色（终端惯例），字号 13、行高 1.2。 */
const TERM_BG = "#14161a", TERM_FG = "#d6d9de", TERM_DIM = "#787f8a";
const MONO = "ui-monospace, Menlo, Consolas, monospace";
const FS = 13;

// Paseo freezes exports before running the module body; this declaration must be hoisted.
export default function chunk() { return { api: 1, createSurfaces }; }

function createSurfaces(_client: unknown, extras?: ChunkExtras): Record<string, ComponentType<any>> {
  followText(extras?.text);
  return { "xterm-terminal": XtermTerminalView };
}

/** 订阅桥：terminalId 不变就只挂一次，服务端事件原样交给 onEvent，出错翻给 onError。 */
function StreamBridge({ terminalId, onEvent, onError }: { terminalId: string; onEvent: (event: TerminalStreamEvent) => void; onError: (message: string | null) => void }) {
  const state = useSubscription(TERMINAL_STREAM, { terminalId }, onEvent);
  const message = state.status === "error" ? state.error.message : null;
  useEffect(() => { onError(message); }, [message, onError]);
  return null;
}

/** xterm.js 终端：渲染+键编码+IME+粘贴全交给 xterm；数据面是服务端推来的真 PTY 字节流
 *  （服务端/terminal-stream.ts 用官方 DaemonClient 的 observeTerminal 桥接）——回显即时、
 *  光标由 PTY 自己的转义序列驱动、ANSI 颜色原样可渲染，客户端只做 term.write。
 *
 *  ponytail: facade 没有 PTY resize，列数钉死在 PTY 宽度（replay begin 给出或创建时定的）；
 *  容器变化只调行数。facade 开 resize 后这里换成 FitAddon.fit() 全自动。 */
export function XtermTerminalView({ theme, agent, inset }: { theme: PluginTheme; agent: AgentRecord; inset: number }) {
  const paseo = usePaseo();
  const { colors } = theme;
  const [status, setStatus] = useState<"attaching" | "ok" | "noWorkspace" | "error">("attaching");
  const [errorText, setErrorText] = useState<string | null>(null);
  const [title, setTitle] = useState<string | null>(null);
  const [terminalId, setTerminalId] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const [hostEl, setHostEl] = useState<HTMLElement | null>(null);
  const handleRef = useRef<PaseoTerminalHandle | null>(null);
  const termRef = useRef<Terminal | null>(null);

  const retry = useCallback(() => {
    setErrorText(null);
    if (!agent.workspaceId || typeof paseo.terminals?.list !== "function") setStatus("noWorkspace");
    else setStatus("ok");
  }, [agent.workspaceId, paseo.terminals]);
  const onStreamError = useCallback((message: string | null) => {
    if (!message) return;
    setErrorText(message);
    setStatus("error");
  }, []);

  useEffect(() => {
    if (!agent.workspaceId || typeof paseo.terminals?.list !== "function") { setStatus("noWorkspace"); return; }
    setStatus("ok");
  }, [agent.workspaceId, paseo.terminals]);

  // ok 状态渲染出容器后，把宿主 DOM 节点找出来交给 xterm（RN-web View → div，testID → data-testid）。
  useEffect(() => {
    if (status !== "ok") return;
    const el = document.querySelector<HTMLElement>('[data-testid="c4isr-xterm-host"]');
    if (el) setHostEl(el);
  }, [status]);

  // xterm 生命周期 + 终端归属：接 DOM → FitAddon 量容器 → 复用已有 PTY 或按量得的尺寸新建 → 订阅推流。
  useEffect(() => {
    if (status !== "ok" || !hostEl || !agent.workspaceId || typeof paseo.terminals?.list !== "function") return;
    const workspaceId = agent.workspaceId;
    const term = new Terminal({
      fontFamily: MONO, fontSize: FS, lineHeight: 1.2, cursorBlink: true, scrollback: 5000,
      theme: { background: TERM_BG, foreground: TERM_FG, cursor: TERM_FG, cursorAccent: TERM_BG, selectionBackground: "rgba(214,217,222,0.25)" },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(hostEl);
    fit.fit();
    termRef.current = term;
    let alive = true;

    const offData = term.onData(data => handleRef.current?.write(data));
    const ta = term.textarea;
    const focusIn = () => setFocused(true), focusOut = () => setFocused(false);
    ta?.addEventListener("focus", focusIn);
    ta?.addEventListener("blur", focusOut);
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => {
      const dims = fit.proposeDimensions();
      if (alive && dims && dims.rows >= 4 && dims.rows !== term.rows) term.resize(term.cols, dims.rows);
    }) : null;
    ro?.observe(hostEl);

    void (async () => {
      try {
        const { entries } = await paseo.terminals.list({ workspaceId });
        if (!alive) return;
        const existing = entries[0];
        if (existing) {
          handleRef.current = paseo.terminals.ref(existing.id);
          setTitle(existing.name || t("coreAgentDetail.terminalPanelName"));
          setTerminalId(existing.id);
        } else {
          const dims = fit.proposeDimensions();
          const size = { cols: Math.max(80, Math.floor(dims?.cols ?? 80)), rows: Math.max(10, Math.floor(dims?.rows ?? 24)) };
          const created = await paseo.terminals.create({ workspaceId, ...(agent.cwd ? { cwd: agent.cwd } : {}), name: t("coreAgentDetail.terminalPanelName"), size });
          if (!alive) return;
          handleRef.current = created;
          setTitle(t("coreAgentDetail.terminalPanelName"));
          setTerminalId(created.id);
        }
        term.focus();
      } catch { if (alive) setStatus("error"); }
    })();

    return () => {
      alive = false;
      ro?.disconnect();
      offData.dispose();
      ta?.removeEventListener("focus", focusIn);
      ta?.removeEventListener("blur", focusOut);
      term.dispose();
      termRef.current = null;
      handleRef.current = null;
      setTerminalId(null);
    };
  }, [status, hostEl, agent.workspaceId, agent.cwd, paseo.terminals]);

  const onEvent = useCallback((event: TerminalStreamEvent) => {
    const term = termRef.current;
    if (!term) return;
    if (event instanceof Uint8Array) { term.write(event); return; }
    // begin：replay 从头开始——清屏，列数钉到 PTY 自己的宽度（行数继续跟容器）。
    term.reset();
    if (event.cols && event.cols !== term.cols) term.resize(event.cols, term.rows);
  }, []);

  if (status === "noWorkspace") return <View style={{ flex: 1, paddingHorizontal: inset }}><EmptyState theme={theme} icon="SquareTerminal" title={t("coreAgentDetail.terminalNoWorkspaceTitle")} message={t("coreAgentDetail.terminalNoWorkspaceHint")} /></View>;
  if (status === "error") return <View style={{ flex: 1, paddingHorizontal: inset, gap: space.md, alignItems: "center", justifyContent: "center" }}>
    <EmptyState theme={theme} icon="SquareTerminal" title={t("coreAgentDetail.terminalErrorTitle")} message={errorText ?? t("coreAgentDetail.terminalErrorHint")} />
    <Button theme={theme} label={t("coreAgentDetail.terminalRetry")} onPress={retry} />
  </View>;
  const send = (data: string) => { handleRef.current?.write(data); termRef.current?.focus(); };
  return <View style={{ flex: 1, paddingHorizontal: inset, paddingBottom: space.md }}>
    <View style={{ flex: 1, minHeight: 0, backgroundColor: TERM_BG, borderRadius: radius.md, borderWidth: hairline, borderColor: focused ? withAlpha(colors.accent, 0.55) : withAlpha("#ffffff", 0.08), overflow: "hidden" }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm, paddingHorizontal: space.md, paddingVertical: space.xs + 2, borderBottomWidth: hairline, borderBottomColor: withAlpha("#ffffff", 0.06) }}>
        <StatusDot theme={theme} tone="success" size={7} />
        <Text numberOfLines={1} style={{ flex: 1, fontFamily: MONO, fontSize: fontSize.meta, color: TERM_DIM }}>{title ?? ""}</Text>
        {["^C", "^D"].map(label => <Pressable key={label} hitSlop={6} onPress={() => send(label === "^C" ? "\u0003" : "\u0004")}
          style={({ pressed }) => ({ paddingHorizontal: space.sm + 2, paddingVertical: 2, borderRadius: radius.sm, backgroundColor: pressed ? withAlpha(colors.accent, 0.25) : withAlpha("#ffffff", 0.07) })}>
          <Text style={{ fontFamily: MONO, fontSize: fontSize.meta, color: TERM_DIM }}>{label}</Text>
        </Pressable>)}
      </View>
      <View collapsable={false} testID="c4isr-xterm-host" style={{ flex: 1, minHeight: 0 }} />
      {terminalId ? <StreamBridge terminalId={terminalId} onEvent={onEvent} onError={onStreamError} /> : null}
    </View>
  </View>;
}

import { useCallback, useEffect, useRef, useState, type ComponentType } from "react";
import { Pressable, Text, View } from "react-native";
import { Terminal } from "@xterm/xterm";
import xtermCss from "@xterm/xterm/css/xterm.css";
import type { PaseoTerminalHandle } from "@getpaseo/client";
import type { PluginTheme } from "@getpaseo/plugin";
import { usePaseo } from "@getpaseo/plugin/client";
import type { ChunkExtras } from "./client/lazy-chunk";
import { Button, EmptyState, StatusDot, fontSize, hairline, radius, space, withAlpha } from "./client/kit";
import type { AgentRecord } from "./shared/model";
import { t } from "./shared/text";
import { followText } from "./shared/i18n";

// xterm.css 随 chunk 内联（loader ".css": "text"），求值时注入一次，幂等。
if (typeof document !== "undefined" && !document.getElementById("c4isr-xterm-css")) {
  const tag = document.createElement("style");
  tag.id = "c4isr-xterm-css";
  tag.textContent = xtermCss;
  document.head.appendChild(tag);
}

/** 终端外观固定暗色（终端惯例），字号 13、行高 1.2；行高同时是 rows 换算的基准。 */
const TERM_BG = "#14161a", TERM_FG = "#d6d9de", TERM_DIM = "#787f8a";
const MONO = "ui-monospace, Menlo, Consolas, monospace";
const FS = 13;
const ROW_PX = FS * 1.2;
const POLL_MS = 1000, POKE_DEBOUNCE_MS = 120;

// Paseo freezes exports before running the module body; this declaration must be hoisted.
export default function chunk() { return { api: 1, createSurfaces }; }

function createSurfaces(_client: unknown, extras?: ChunkExtras): Record<string, ComponentType<any>> {
  followText(extras?.text);
  return { "xterm-terminal": XtermTerminalView };
}

function rows(el: HTMLElement | null): number { return Math.max(10, Math.floor((el?.clientHeight ?? 240) / ROW_PX)); }

/** 宽字符（CJK 等）按 2 列算：重画当前行时估算它占了几屏行，向上多擦几行。 */
const WIDE = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹯＀-｠￠-￦]/;
function displayWidth(s: string): number { let n = 0; for (const ch of s) n += WIDE.test(ch) ? 2 : 1; return n; }
/** 重画「当前部分行」：先擦掉它占的全部屏行（含回绕残留），光标停在其首行行首。 */
function eraseLine(cols: number, text: string): string {
  const span = Math.max(1, Math.ceil(displayWidth(text) / Math.max(1, cols)));
  return "\r\x1b[2K" + "\x1b[1A\x1b[2K".repeat(span - 1) + text;
}

/** PTY 尺寸只在 create 时定一次——插件 facade 没有 resize API（那是宿主内部能力，ponytail ceiling）。 */
function ptySize(): { rows: number; cols: number } {
  const el = typeof document === "undefined" ? null : document.querySelector<HTMLElement>('[data-testid="c4isr-xterm-host"]');
  return { rows: rows(el), cols: Math.max(80, Math.floor((el?.clientWidth ?? 560) / (FS * 0.6))) };
}

/** xterm.js 终端：渲染+键编码+IME+粘贴全交给 xterm；数据面走 capture 轮询（保 ANSI），输入走 term.onData。
 *
 *  ponytail: 宿主有真字节流（observeTerminal）但插件 facade 只暴露 capture；等 facade 开放流订阅就换掉轮询。
 *  复用宿主已开的终端时 PTY 列数未知，用「最宽缓冲行」猜（PTY 在自身宽度折行，最宽行≈它的列数）。 */
export function XtermTerminalView({ theme, agent, inset }: { theme: PluginTheme; agent: AgentRecord; inset: number }) {
  const paseo = usePaseo();
  const { colors } = theme;
  const [status, setStatus] = useState<"attaching" | "ok" | "noWorkspace" | "error">("attaching");
  const [title, setTitle] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const [hostEl, setHostEl] = useState<HTMLElement | null>(null);
  const handleRef = useRef<PaseoTerminalHandle | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const createdCols = useRef<number | null>(null);
  const pokeRef = useRef<(() => void) | null>(null);
  const pokeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const poke = useCallback(() => {
    if (pokeTimer.current) clearTimeout(pokeTimer.current);
    pokeTimer.current = setTimeout(() => { pokeTimer.current = null; pokeRef.current?.(); }, POKE_DEBOUNCE_MS);
  }, []);

  const attach = useCallback(async () => {
    if (!agent.workspaceId || typeof paseo.terminals?.list !== "function") { setStatus("noWorkspace"); return; }
    setStatus("attaching");
    try {
      const { entries } = await paseo.terminals.list({ workspaceId: agent.workspaceId });
      const existing = entries[0];
      if (existing) {
        handleRef.current = paseo.terminals.ref(existing.id);
        createdCols.current = null;
        setTitle(existing.name || t("coreAgentDetail.terminalPanelName"));
      } else {
        const size = ptySize();
        handleRef.current = await paseo.terminals.create({ workspaceId: agent.workspaceId, ...(agent.cwd ? { cwd: agent.cwd } : {}), name: t("coreAgentDetail.terminalPanelName"), size });
        createdCols.current = size.cols;
        setTitle(t("coreAgentDetail.terminalPanelName"));
      }
      setStatus("ok");
    } catch { setStatus("error"); }
  }, [agent.workspaceId, agent.cwd, paseo.terminals]);

  useEffect(() => { void attach(); }, [attach]);

  // ok 状态渲染出容器后，把宿主 DOM 节点找出来交给 xterm（RN-web View → div，testID → data-testid）。
  useEffect(() => {
    if (status !== "ok") return;
    const el = document.querySelector<HTMLElement>('[data-testid="c4isr-xterm-host"]');
    if (el) setHostEl(el);
  }, [status]);

  // xterm 生命周期：接 DOM → 全量首绘 → 1s 增量轮询；缓冲缩水（终端重开）时 reset 全量重画。
  useEffect(() => {
    if (status !== "ok" || !hostEl) return;
    const handle = handleRef.current;
    if (!handle) return;
    const term = new Terminal({
      fontFamily: MONO, fontSize: FS, lineHeight: 1.2, cursorBlink: true, scrollback: 2000,
      theme: { background: TERM_BG, foreground: TERM_FG, cursor: TERM_FG, cursorAccent: TERM_BG, selectionBackground: "rgba(214,217,222,0.25)" },
    });
    termRef.current = term;
    term.open(hostEl);
    let alive = true, cols = 0, total = 0;

    const guard = (job: () => Promise<void>) => { void job().catch(() => { if (alive) setStatus("error"); }); };

    const full = async () => {
      const out = await handle.capture({ stripAnsi: false });
      if (!alive) return;
      total = out.totalLines;
      const wide = createdCols.current ?? Math.max(80, Math.min(500, Math.max(0, ...out.lines.slice(-300).map(line => line.length))));
      if (wide !== cols || term.rows !== rows(hostEl)) { cols = wide; term.resize(cols, rows(hostEl)); }
      term.reset();
      if (out.lines.length) term.write(out.lines.join("\r\n"));
    };
    const inc = async () => {
      if (total <= 0) return full();
      // 从 total-1 拉起：shell 打字回显是原地续写最后一行（totalLines 不变），必须重画它；
      // 其余行都是新增。capture(start) 语义 = 「第 start 行到末尾」，从 0 拉会整缓冲重写（重复渲染）。
      const start = Math.max(0, total - 1);
      const out = await handle.capture({ start, stripAnsi: false });
      if (!alive) return;
      if (out.totalLines < start) return full();
      total = out.totalLines;
      if (!out.lines.length) return;
      term.write(eraseLine(term.cols, out.lines[0]));
      if (out.lines.length > 1) term.write("\r\n" + out.lines.slice(1).join("\r\n"));
    };
    pokeRef.current = () => guard(inc);
    void full().catch(() => { if (alive) setStatus("error"); }).then(() => { if (alive) term.focus(); });

    const timer = setInterval(() => guard(inc), POLL_MS);
    const offData = term.onData(data => { handle.write(data); poke(); });
    const ta = term.textarea;
    const focusIn = () => setFocused(true), focusOut = () => setFocused(false);
    ta?.addEventListener("focus", focusIn);
    ta?.addEventListener("blur", focusOut);
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => { if (cols) term.resize(cols, rows(hostEl)); }) : null;
    ro?.observe(hostEl);

    return () => {
      alive = false;
      clearInterval(timer);
      if (pokeTimer.current) { clearTimeout(pokeTimer.current); pokeTimer.current = null; }
      pokeRef.current = null;
      offData.dispose();
      ro?.disconnect();
      ta?.removeEventListener("focus", focusIn);
      ta?.removeEventListener("blur", focusOut);
      term.dispose();
      termRef.current = null;
    };
  }, [status, hostEl, poke]);

  if (status === "noWorkspace") return <View style={{ flex: 1, paddingHorizontal: inset }}><EmptyState theme={theme} icon="SquareTerminal" title={t("coreAgentDetail.terminalNoWorkspaceTitle")} message={t("coreAgentDetail.terminalNoWorkspaceHint")} /></View>;
  if (status === "error") return <View style={{ flex: 1, paddingHorizontal: inset, gap: space.md, alignItems: "center", justifyContent: "center" }}>
    <EmptyState theme={theme} icon="SquareTerminal" title={t("coreAgentDetail.terminalErrorTitle")} message={t("coreAgentDetail.terminalErrorHint")} />
    <Button theme={theme} label={t("coreAgentDetail.terminalRetry")} onPress={() => void attach()} />
  </View>;
  const send = (data: string) => { handleRef.current?.write(data); poke(); termRef.current?.focus(); };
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
    </View>
  </View>;
}

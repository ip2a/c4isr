import { useLayoutEffect, useState, type RefObject } from "react";
import { Platform } from "react-native";

/**
 * Web-only DOM bindings, declared structurally: the plugin tsconfig has no DOM lib (the surfaces
 * must stay RN-portable), and react-native-web hands host-component refs the underlying element.
 * Every export no-ops off the web.
 */

/** The slice of `HTMLElement` this module touches, so `dom` stays free of the DOM lib. */
type CtxEvent = { preventDefault(): void; clientX: number; clientY: number };
type DomNode = {
  addEventListener(type: "contextmenu", listener: (event: CtxEvent) => void): void;
  removeEventListener(type: "contextmenu", listener: (event: CtxEvent) => void): void;
};
/** A viewport point, as the Popover layer and the menus positioned inside it need. */
export type WindowPoint = { x: number; y: number };

/** A right click on the element opens the in-app menu at the pointer; the browser's own menu stays shut. */
export function bindContextMenu(node: unknown, open: (point: WindowPoint) => void): () => void {
  if (Platform.OS !== "web") return () => {};
  const element = node as DomNode | null;
  if (typeof element?.addEventListener !== "function") return () => {};
  const handle = (event: CtxEvent) => {
    event.preventDefault();
    open({ x: event.clientX, y: event.clientY });
  };
  element.addEventListener("contextmenu", handle);
  return () => element.removeEventListener("contextmenu", handle);
}

type PopoverNode = {
  setAttribute(name: string, value: string): void;
  style: Record<string, string>;
  showPopover?: () => void;
  hidePopover?: () => void;
  matches?: (selector: string) => boolean;
  contains?: (other: unknown) => boolean;
  addEventListener(type: "beforetoggle", listener: (event: { newState: string }) => void): void;
  removeEventListener(type: "beforetoggle", listener: (event: { newState: string }) => void): void;
  ownerDocument?: {
    addEventListener(type: "pointerdown", listener: (event: { target: unknown }) => void, options: { capture: boolean }): void;
    removeEventListener(type: "pointerdown", listener: (event: { target: unknown }) => void, options: { capture: boolean }): void;
    defaultView?: { addEventListener(type: "scroll", listener: () => void, options: { capture: boolean }): void; removeEventListener(type: "scroll", listener: () => void, options: { capture: boolean }): void };
  };
};

/** Anchors `node` (a host ref) as a manual popover fixed at `point`. Closing mirrors the reference:
 *  a document-capture pointerdown outside the menu (the browser's own light-dismiss is unreliable
 *  here), any scroll, or a browser-side close (Escape) all report through `close`.
 *  Returns the unbind. */
export function openPointLayer(node: unknown, point: WindowPoint, close: () => void): () => void {
  if (Platform.OS !== "web") return () => {};
  const element = node as PopoverNode | null;
  if (typeof element?.showPopover !== "function") return () => {};
  element.setAttribute("popover", "manual");
  Object.assign(element.style, {
    position: "fixed", inset: "auto", left: `${point.x}px`, top: `${point.y}px`, width: "0px", height: "0px",
    margin: "0", padding: "0", border: "0", background: "transparent", overflow: "visible",
  });
  if (!element.matches?.(":popover-open")) element.showPopover?.();
  const onToggle = (event: { newState: string }) => { if (event.newState === "closed") close(); };
  element.addEventListener("beforetoggle", onToggle);
  const doc = element.ownerDocument;
  const outside = (event: { target: unknown }) => { if (!element.contains?.(event.target)) close(); };
  doc?.addEventListener("pointerdown", outside, { capture: true });
  const view = doc?.defaultView;
  view?.addEventListener("scroll", close, { capture: true });
  return () => {
    element.removeEventListener("beforetoggle", onToggle);
    doc?.removeEventListener("pointerdown", outside, { capture: true });
    view?.removeEventListener("scroll", close, { capture: true });
    if (element.matches?.(":popover-open")) element.hidePopover?.();
  };
}

type SyntheticKeyboardEvent = { key: string; code: string; bubbles: boolean; cancelable: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean };
type KeyboardEventCtor = new (type: "keydown", init: SyntheticKeyboardEvent) => object;
type DispatchingWindow = { dispatchEvent(event: object): boolean };

/** 折叠/展开宿主侧边栏:SDK 没有切换 API,派发宿主自己的侧边栏快捷键(Mac=Cmd+B,其余=Ctrl+B),宿主 window 捕获监听接手——合成事件与真实按键走同一条管线(实测翻动一致)。非 web 或缺构造器的环境直接跳过。 */
export function toggleHostSidebar(): void {
  if (Platform.OS !== "web") return;
  const ctor = (globalThis as { KeyboardEvent?: KeyboardEventCtor }).KeyboardEvent;
  const win = (globalThis as { window?: DispatchingWindow }).window;
  if (!ctor || !win) return;
  const mac = /Mac|iPhone|iPad/.test((globalThis as { navigator?: { platform?: string } }).navigator?.platform ?? "");
  win.dispatchEvent(new ctor("keydown", { key: "b", code: "KeyB", bubbles: true, cancelable: true, altKey: false, shiftKey: false, metaKey: mac, ctrlKey: !mac }));
}

/** 新标签页打开会话: 拼宿主自己的会话深链 (/h/{serverId}/agent/{agentId},宿主桌面通知同款路由) window.open;
 *  serverId 从当前路由解析 (看板本身就在 /h/{serverId}/ 下),与 host.id 无关。调用必须发生在用户手势内,
 *  否则会被弹窗拦截——被拦 (open 返回 null) 或非 web、路由解析不到时返回 false,调用方落回 navigation.openAgent。 */
export function openAgentInNewTab(agentId: string): boolean {
  if (Platform.OS !== "web") return false;
  const win = (globalThis as { window?: { open?: (url: string, target: string) => unknown } }).window;
  const path = (globalThis as { location?: { pathname?: string } }).location?.pathname ?? "";
  const server = /^\/h\/([^/]+)\//.exec(path)?.[1];
  if (!win?.open || !server) return false;
  try { return win.open(`/h/${server}/agent/${encodeURIComponent(agentId)}`, "_blank") != null; } catch { return false; }
}

type DialogProbe = { getClientRects?(): { length: number } };
/** 有可见的宿主 Modal (role=dialog,改名/定时/tag 等 kit Sheet) 开着时返回 true——键盘归它。
 *  只数可见节点:display:none 的残留不算,否则又是一个「状态残留永久杀键盘」。 */
export function visibleDialog(): boolean {
  if (Platform.OS !== "web") return false;
  const document = (globalThis as { document?: { querySelectorAll?(selector: string): ArrayLike<DialogProbe> } }).document;
  const nodes = document?.querySelectorAll?.('[role="dialog"]');
  if (!nodes) return false;
  for (const node of Array.from(nodes)) if (!node.getClientRects || node.getClientRects().length > 0) return true;
  return false;
}

type StyleSheetHead = {
  getElementById?(id: string): { id: string } | null;
  createElement?(tag: "style"): { id: string; textContent: string };
  head?: { appendChild?(node: { id: string; textContent: string }): void };
};
const LANE_SCROLL_STYLE_ID = "c4isr-board-lane-scroll";
/**
 * 泳道列表细滚动条（4px）：不预留内容沟，把列宽还给卡片。对 `[data-testid="board-lane-scroll"]`
 * 注入一次；非 web / 无 document 时跳过。
 */
export function ensureLaneScrollStyles(): void {
  if (Platform.OS !== "web") return;
  const document = (globalThis as { document?: StyleSheetHead }).document;
  if (!document?.getElementById || !document.createElement || !document.head?.appendChild) return;
  if (document.getElementById(LANE_SCROLL_STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = LANE_SCROLL_STYLE_ID;
  style.textContent = `
[data-testid="board-lane-scroll"],
[data-testid="board-lane-scroll"] * {
  scrollbar-width: thin;
  scrollbar-color: rgba(113, 113, 122, 0.4) transparent;
}
[data-testid="board-lane-scroll"]::-webkit-scrollbar,
[data-testid="board-lane-scroll"] *::-webkit-scrollbar {
  width: 4px;
  height: 4px;
}
[data-testid="board-lane-scroll"]::-webkit-scrollbar-thumb,
[data-testid="board-lane-scroll"] *::-webkit-scrollbar-thumb {
  background: rgba(113, 113, 122, 0.4);
  border-radius: 999px;
}
[data-testid="board-lane-scroll"]::-webkit-scrollbar-thumb:hover,
[data-testid="board-lane-scroll"] *::-webkit-scrollbar-thumb:hover {
  background: rgba(113, 113, 122, 0.65);
}
[data-testid="board-lane-scroll"]::-webkit-scrollbar-track,
[data-testid="board-lane-scroll"] *::-webkit-scrollbar-track {
  background: transparent;
}`;
  document.head.appendChild(style);
}


/** The slice of DOM this anchor touches (no DOM lib here — see the module note above). */
type TextRects = { ownerDocument: { createRange(): { selectNodeContents(node: unknown): void; getClientRects(): ArrayLike<{ right: number; top: number; height: number }> } } | null; getBoundingClientRect(): { left: number; top: number; right: number } };
type ResizeCtor = new (callback: () => void) => { observe(target: unknown): void; disconnect(): void };

/**
 * 内联锚点：把一小块（卡片标题「AI 起名中」的转圈）放在多行文字**最后一行**的最后一个字之后，而不是行尾固定位。
 * 文字块是满行宽的 block，flex 兄弟会被推到最右，所以量一次 Range 的逐行 rect 取最后一行。仅 web，量不到返回 null。
 */
export function useInlineAnchor(ref: RefObject<unknown>, on: boolean, key: string, gap = 3, size = 10): { left: number; top: number } | null {
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current as TextRects | null;
    const doc = Platform.OS === "web" ? el?.ownerDocument ?? null : null;
    if (!on || !el || !doc) { setPos(null); return; }
    const measure = () => {
      const range = doc.createRange();
      range.selectNodeContents(el);
      const rects = Array.from(range.getClientRects());
      const last = rects[rects.length - 1], box = el.getBoundingClientRect();
      if (last) setPos({
        // 末行顶到右边缘时贴边放，别越出卡片（退让的是这一行最后一个字，比出框好看）
        left: Math.min(last.right - box.left + gap, box.right - box.left - size),
        top: last.top - box.top + (last.height - size) / 2 });
    };
    measure();
    const Ctor = (globalThis as { ResizeObserver?: ResizeCtor }).ResizeObserver;
    const observer = Ctor ? new Ctor(measure) : null;
    observer?.observe(el);
    return () => observer?.disconnect();
  }, [on, key, gap, size]);
  return pos;
}

/**
 * 全局「打开面板」快捷键的 window 绑定与录制（better-paseo open-shortcut 移植）：网页版/桌面版上
 * 按下用户配的组合键就打开 Observatory 面板，拦截不给宿主。原生端没有全局键盘概念，全部空操作。
 * 模型与存储在 `shortcut-model.ts`。
 */
import { Platform } from "react-native";
import { isShortcutMac, readOpenShortcut, shortcutFromEvent, type ShortcutInput } from "./shortcut-model";

/** 本项目 tsconfig 无 DOM lib，按房子风格（context-menu.tsx）手写用到的最小窗口类型。 */
interface DomKeyboardEvent extends ShortcutInput {
  repeat: boolean;
  defaultPrevented: boolean;
  isComposing: boolean;
  preventDefault(): void;
  stopImmediatePropagation(): void;
}
interface DomWindow {
  addEventListener(type: "keydown", listener: (event: DomKeyboardEvent) => void, capture?: boolean): void;
  removeEventListener(type: "keydown", listener: (event: DomKeyboardEvent) => void, capture?: boolean): void;
}
const domWindow = (): DomWindow | null => (globalThis as { window?: DomWindow }).window ?? null;

interface Registration { open(): void }
interface ShortcutRuntime {
  selected: Registration | null;
  capture: ((event: DomKeyboardEvent) => void) | null;
}

/** 按宿主各自求值；键盘所有权和录制是设备级的。 */
function runtime(): ShortcutRuntime {
  const scope = globalThis as typeof globalThis & { __c4isrShortcutV1?: ShortcutRuntime };
  return scope.__c4isrShortcutV1 ??= { selected: null, capture: null };
}

let registration: Registration | null = null;

/** 宿主只为选中的安装渲染一条侧栏项：记住它，哪怕条目隐藏。 */
export function selectShortcutRegistration(open: () => void): void {
  if (!registration) return;
  registration.open = open;
  runtime().selected = registration;
}

/**
 * 绑定全局按键（capture 阶段，命中即 `preventDefault + stopImmediatePropagation`，不漏给宿主）。
 * 每次按下都现读存储——设置改动即时生效，不依赖监听器重建。返回解绑函数（侧栏项卸载时调用）。
 */
export function bindOpenShortcut(open: () => void): () => void {
  const target = domWindow();
  if (Platform.OS !== "web" || !target) return () => {};
  const own = { open };
  registration = own;
  const shared = runtime();
  if (!shared.selected) shared.selected = own;
  const onKey = (event: DomKeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing) return;
    if (shared.capture) {
      consume(event);
      shared.capture(event);
      return;
    }
    if (shared.selected !== own) return;
    const shortcut = readOpenShortcut();
    if (!shortcut || shortcutFromEvent(event, isShortcutMac()) !== shortcut) return;
    consume(event);
    if (!event.repeat) own.open();
  };
  target.addEventListener("keydown", onKey, true);
  return () => {
    target.removeEventListener("keydown", onKey, true);
    if (shared.selected === own) shared.selected = null;
    if (registration === own) registration = null;
  };
}

/** 录制模式：设置页收一个新组合键。开着的时候打开监听让路；面板禁用也能录。 */
export function captureShortcut(receive: (event: DomKeyboardEvent) => void): () => void {
  const target = domWindow();
  if (Platform.OS !== "web" || !target) return () => {};
  const shared = runtime();
  shared.capture = receive;
  const onKey = (event: DomKeyboardEvent) => {
    if (shared.capture !== receive || event.defaultPrevented || event.isComposing) return;
    consume(event);
    receive(event);
  };
  target.addEventListener("keydown", onKey, true);
  return () => {
    target.removeEventListener("keydown", onKey, true);
    if (shared.capture === receive) shared.capture = null;
  };
}

function consume(event: DomKeyboardEvent): void {
  event.preventDefault();
  event.stopImmediatePropagation();
}

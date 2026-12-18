/**
 * 快捷键纯模型（better-paseo shortcut-model 移植）：按键 → 归一化串、合法性校验、展示格式化，
 * 以及设备级存储（localStorage，学 chime-device）。不依赖 react-native——node 测试直接可用；
 * window 绑定与录制在 `open-shortcut.ts`。
 */

/** 默认组合键：Option+Shift+Y（mac）/ Alt+Shift+Y（其他），左右 Alt 均可（DOM 不分左右）。 */
export const DEFAULT_OPEN_SHORTCUT = "Alt+Shift+KeyY";
/** 只认这些物理键（event.code）：字母/数字/F1-12/方向键/常用符号。布局无关——法语键盘的 Y 位置不同也照样响应。 */
const KEY = /^(Key[A-Z]|Digit[0-9]|F(?:[1-9]|1[0-2])|Arrow(?:Up|Down|Left|Right)|Home|End|PageUp|PageDown|Space|Enter|Backspace|Delete|Backquote|BracketLeft|BracketRight|Comma|Period|Slash|Semicolon|Quote|Backslash|Minus|Equal)$/;

/** 绑定层会喂进来的按键子集（DOM KeyboardEvent 的形状，手写免 DOM lib）。 */
export interface ShortcutInput {
  code: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

/**
 * 按键 → 归一化串：修饰键顺序固定（Mod/Ctrl/Meta/Alt/Shift）。默认必须带修饰键（全局键不带的不响应，防吃掉打字）；
 * `requireModifier = false` 给只在受控键盘域（看板：输入框一律让路）生效的快捷键用，允许裸键（如 Space 双击）。
 */
export function shortcutFromEvent(event: ShortcutInput, mac: boolean, requireModifier = true): string | null {
  if (!KEY.test(event.code)) return null;
  if (requireModifier && !(event.metaKey || event.ctrlKey || event.altKey)) return null;
  return [
    (mac ? event.metaKey : event.ctrlKey) ? "Mod" : null,
    (mac ? event.ctrlKey : event.metaKey) ? (mac ? "Ctrl" : "Meta") : null,
    event.altKey ? "Alt" : null,
    event.shiftKey ? "Shift" : null,
    event.code,
  ].filter(Boolean).join("+");
}

/** 合法组合键或 null（禁用）：键名合法、无重复；`requireModifier`（默认 true）时还必须有真实修饰键。 */
export function validShortcut(value: unknown, requireModifier = true): value is string | null {
  if (value === null) return true;
  if (typeof value !== "string") return false;
  const parts = value.split("+");
  return KEY.test(parts.at(-1)!) && parts.slice(0, -1).every((part) => ["Mod", "Ctrl", "Meta", "Alt", "Shift"].includes(part)) && new Set(parts).size === parts.length && (!requireModifier || parts.length > 1 && parts.some((part) => ["Mod", "Ctrl", "Meta", "Alt"].includes(part)));
}

/** 展示用：Mod → Command/Ctrl、Alt → Option/Alt、KeyY/Digit3 → Y/3。 */
export function shortcutLabel(shortcut: string, mac: boolean): string {
  return shortcut.split("+").map((part) => {
    if (part === "Mod") return mac ? "Command" : "Ctrl";
    if (part === "Alt") return mac ? "Option" : "Alt";
    return part.replace(/^Key|^Digit/, "");
  }).join(" + ");
}

interface PlatformHints {
  userAgent?: string;
  userAgentData?: { platform?: string };
}

/**
 * 快捷键用 mac 修饰键（⌘ 而非 Ctrl）吗？读 `userAgentData.platform`（Chromium/桌面应用有），
 * 回退 user agent；iPadOS Safari 报 Mac UA，和旧 `MacIntel` 一个说法，照旧算 mac。
 */
export function isShortcutMac(hints: PlatformHints | null = typeof navigator !== "undefined" ? navigator as PlatformHints : null): boolean {
  if (!hints) return false;
  const platform = hints.userAgentData?.platform;
  if (platform) return /mac|ios/i.test(platform);
  return /Mac|iPhone|iPad/.test(hints.userAgent ?? "");
}

/* ---- 设备级存储：这台设备自己的组合键，不是 host 设置。学 chime-device 的 localStorage 模式。 ---- */

const STORAGE = "c4isr.open-shortcut";
type Holder = { localStorage?: { getItem(name: string): string | null; setItem(name: string, value: string): void; removeItem(name: string): void } };
const holder = globalThis as Holder;

/** 当前组合键；null = 禁用；没存过 = 默认。存了的坏值按默认算。localStorage 只有字符串，清除用字面量 "null" 标记。 */
export function readOpenShortcut(): string | null {
  try {
    const stored = holder.localStorage?.getItem(STORAGE);
    if (stored === "null") return null;
    if (stored !== undefined && stored !== null && stored !== "") return validShortcut(stored) ? stored : DEFAULT_OPEN_SHORTCUT;
  } catch { /* storage refused */ }
  return DEFAULT_OPEN_SHORTCUT;
}

/** 保存组合键（null = 禁用）。非法值不写。 */
export function writeOpenShortcut(value: string | null): void {
  if (!validShortcut(value)) return;
  try {
    holder.localStorage?.setItem(STORAGE, value === null ? "null" : value);
  } catch { /* storage refused */ }
}

/* ---- 打开焦点卡会话的快捷键（看板键盘域，dashboard key handler 现读）：默认 Space 双击。 ---- */

/** 默认：双击空格。存别的裸键也是双击语义；带修饰键的组合单击生效。 */
export const DEFAULT_OPEN_AGENT_SHORTCUT = "Space";
const OPEN_AGENT_STORAGE = "c4isr.open-agent-shortcut";

/** 当前会话打开键；null = 禁用；坏值按默认算。 */
export function readOpenAgentShortcut(): string | null {
  try {
    const stored = holder.localStorage?.getItem(OPEN_AGENT_STORAGE);
    if (stored === "null") return null;
    if (stored !== undefined && stored !== null && stored !== "") return validShortcut(stored, false) ? stored : DEFAULT_OPEN_AGENT_SHORTCUT;
  } catch { /* storage refused */ }
  return DEFAULT_OPEN_AGENT_SHORTCUT;
}

/** 保存会话打开键（null = 禁用）。非法值不写。 */
export function writeOpenAgentShortcut(value: string | null): void {
  if (!validShortcut(value, false)) return;
  try {
    holder.localStorage?.setItem(OPEN_AGENT_STORAGE, value === null ? "null" : value);
  } catch { /* storage refused */ }
}

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Pressable, Text, View, useWindowDimensions, type LayoutChangeEvent } from "react-native";
import { Icon } from "@getpaseo/plugin/client/react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { openPointLayer, type WindowPoint } from "./web";
import { fontSize, hairline, radius, space, type MenuAction, toneColor } from "./kit";

/** Right-click menus sit at the pointer (web Popover API, like the reference tasks board) instead
 *  of the centered overflow dialog. Web-only by construction: only bindContextMenu opens it, and
 *  that no-ops off the web. Rows mirror ActionMenu's. */
type WebDocument = { addEventListener(type: "keydown", listener: (event: WebKeyEvent) => void, options?: { capture?: boolean }): void; removeEventListener(type: "keydown", listener: (event: WebKeyEvent) => void, options?: { capture?: boolean }): void };
type WebKeyEvent = { key?: string; isComposing?: boolean; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean; defaultPrevented?: boolean; target?: { tagName?: string } | null; preventDefault?(): void; stopImmediatePropagation?(): void };

export function ContextMenu({ theme, point, centered, onClose, actions, initialIndex = -1 }: { theme: PluginTheme; point?: WindowPoint; /** 居中模态（键盘触发的面板没有指针坐标）：以这块视口矩形为中心，通常是会话详情容器。 */ centered?: { left: number; top: number; width: number; height: number }; onClose: () => void; actions: readonly MenuAction[]; /** 键盘打开时先高亮这一行（-1 = 不高亮，纯指针菜单）。 */ initialIndex?: number }) {
  const { colors } = theme;
  const anchor = useRef<View>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  // 键盘导航：↑↓ 移动高亮行，Enter 执行高亮行。菜单每次打开都重新挂载（调用点都是 `point && <ContextMenu>`），
  // 所以这里用 initialIndex 作初值不会跨次残留；禁用的行跳过。
  const [selected, setSelected] = useState(initialIndex);
  const activeIndex = selected < 0 ? -1 : actions[selected] && !actions[selected].disabled ? selected : actions.findIndex(action => !action.disabled);
  const { width: winW, height: winH } = useWindowDimensions();
  // 居中模态没有 point：在给定矩形（会话详情栏）里居中算左上角（openPointLayer 只吃左上角坐标），
  // 布局照常走边缘翻转。size 未量出前先用估算高度，量出后再定位一次。必须 memo：effect 依赖引用。
  const width = centered ? 320 : 248;
  const effectivePoint = useMemo(() => point ?? (centered
    ? { x: Math.max(8, centered.left + (centered.width - width) / 2), y: Math.max(8, centered.top + (centered.height - (size?.h ?? 160)) / 2) }
    : { x: 0, y: 0 }), [point, centered, width, size?.h]);
  // Re-run per open: each right click makes a fresh point object, so a menu dismissed by the
  // browser (Escape/light-dismiss) reopens even at the same coordinates.
  useLayoutEffect(() => openPointLayer(anchor.current, effectivePoint, () => closeRef.current()), [effectivePoint]);
  // Menu-row shortcuts (↑↓ 移动高亮, Enter opens/执行高亮行, letters fire their row) while the menu is
  // open. Bound at the capture phase: the reply box holds resident focus and RN-web TextInput stops
  // propagation at the element level, so the bubble-phase document listener never saw those keys —
  // letters fired the menu instead of landing in the box behind it. Escape stays the Popover's own close.
  useEffect(() => {
    const document = (globalThis as { document?: WebDocument }).document;
    if (!document) return;
    const run = (action: MenuAction) => { closeRef.current(); action.onPress(); };
    const onKey = (event: WebKeyEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      // 修饰键组合（Cmd+R 刷新等）是浏览器/宿主的，不是菜单单键。
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const key = event.key;
      // Esc 关面板。popover="manual" 不会被浏览器自动关，必须自己处理——否则详情聚焦态的 Esc
      // 守卫（让路给面板）会把 Esc 彻底吞掉。面板先关，下一次 Esc 才落回看板/详情环。
      if (key === "Escape") {
        event.preventDefault?.();
        event.stopImmediatePropagation?.();
        closeRef.current();
        return;
      }
      // ↑↓ 在可用行之间移动高亮；首尾不循环（与看板方向键一致）。
      if (key === "ArrowUp" || key === "ArrowDown") {
        const enabled = actions.map((action, index) => action.disabled ? -1 : index).filter(index => index >= 0);
        if (!enabled.length) return;
        const at = activeIndex < 0 ? -1 : enabled.indexOf(activeIndex);
        const next = key === "ArrowDown" ? (at < 0 ? enabled[0] : enabled[Math.min(at + 1, enabled.length - 1)]) : (at <= 0 ? enabled[0] : enabled[at - 1]);
        event.preventDefault?.();
        event.stopImmediatePropagation?.();
        setSelected(next);
        return;
      }
      // Enter 执行高亮行；没有高亮时（指针打开的菜单）沿用旧语义：找带 Enter 的行。
      if (key === "Enter") {
        const action = activeIndex >= 0 ? actions[activeIndex] : actions.find(candidate => candidate.shortcut === "Enter" && !candidate.disabled);
        if (!action || action.disabled) return;
        event.preventDefault?.();
        event.stopImmediatePropagation?.();
        run(action);
        return;
      }
      const pressed = key?.length === 1 ? key.toLowerCase() : null;
      const hit = pressed ? actions.find(action => action.shortcut === pressed && !action.disabled) : null;
      if (!hit) return;
      event.preventDefault?.();
      event.stopImmediatePropagation?.();
      run(hit);
    };
    document.addEventListener("keydown", onKey, { capture: true });
    return () => document.removeEventListener("keydown", onKey, { capture: true });
  }, [actions, activeIndex]);
  const onLayout = (event: LayoutChangeEvent) => setSize({ w: event.nativeEvent.layout.width, h: event.nativeEvent.layout.height });
  // Flip left/up when the menu would leave the window (reference menu-model's edge rule, simplified to one menu).
  const edge = space.md;
  const left = size && effectivePoint.x + size.w + edge > winW && effectivePoint.x - size.w >= edge ? -size.w : 0;
  const top = size && effectivePoint.y + size.h + edge > winH && effectivePoint.y - size.h >= edge ? -size.h : 0;
  return <View ref={anchor} collapsable={false}>
    <View onLayout={onLayout} style={{
      position: "absolute", left, top, width, paddingVertical: space.xs,
      borderRadius: radius.lg, borderWidth: hairline, borderColor: colors.border, backgroundColor: colors.surface0,
      shadowColor: "#000", shadowOpacity: 0.18, shadowRadius: 16, shadowOffset: { width: 0, height: 6 },
    }}>
      {actions.map((action, index) => {
        const color = action.tone === "danger" ? toneColor(theme, "danger") : colors.foreground;
        const hovered = (state: unknown) => (state as { pressed?: boolean; hovered?: boolean }).hovered || (state as { pressed?: boolean }).pressed;
        const active = index === activeIndex;
        return <Pressable key={action.key} accessibilityRole="button" accessibilityLabel={action.label} accessibilityState={{ disabled: !!action.disabled, selected: active }} disabled={action.disabled}
          onPress={() => { onClose(); action.onPress(); }}
          // 指针移到哪行，高亮就跟到哪行（键盘和指针共用同一个选中态）。
          onHoverIn={() => setSelected(index)}
          style={state => ({ flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 40, paddingHorizontal: space.md, borderRadius: radius.md, backgroundColor: active || hovered(state) ? colors.surface1 : "transparent", opacity: action.disabled ? 0.45 : 1 })}>
          {action.icon ? <Icon name={action.icon} size={16} color={action.tone && action.tone !== "neutral" ? toneColor(theme, action.tone, "mark") : colors.foregroundMuted} /> : null}
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ color, fontSize: fontSize.body }}>{action.label}</Text>
            {action.hint ? <Text numberOfLines={2} style={{ color: colors.foregroundMuted, fontSize: fontSize.meta, lineHeight: 17 }}>{action.hint}</Text> : null}
          </View>
          {action.shortcut ? <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta, fontVariant: ["tabular-nums"] }}>{action.shortcut === "Enter" ? "⏎" : action.shortcut.toUpperCase()}</Text> : null}
        </Pressable>;
      })}
    </View>
  </View>;
}

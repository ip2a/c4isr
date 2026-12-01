import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Pressable, Text, View, useWindowDimensions, type LayoutChangeEvent } from "react-native";
import { Icon } from "@getpaseo/plugin/client/react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { openPointLayer, type WindowPoint } from "./web";
import { fontSize, hairline, radius, space, type MenuAction, toneColor } from "./kit";

/** Right-click menus sit at the pointer (web Popover API, like the reference tasks board) instead
 *  of the centered overflow dialog. Web-only by construction: only bindContextMenu opens it, and
 *  that no-ops off the web. Rows mirror ActionMenu's. */
type WebDocument = { addEventListener(type: "keydown", listener: (event: WebKeyEvent) => void): void; removeEventListener(type: "keydown", listener: (event: WebKeyEvent) => void): void };
type WebKeyEvent = { key?: string; defaultPrevented?: boolean; target?: { tagName?: string } | null; preventDefault?(): void };

export function ContextMenu({ theme, point, onClose, actions }: { theme: PluginTheme; point: WindowPoint; onClose: () => void; actions: readonly MenuAction[] }) {
  const { colors } = theme;
  const anchor = useRef<View>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const { width: winW, height: winH } = useWindowDimensions();
  // Re-run per open: each right click makes a fresh point object, so a menu dismissed by the
  // browser (Escape/light-dismiss) reopens even at the same coordinates.
  useLayoutEffect(() => openPointLayer(anchor.current, point, () => closeRef.current()), [point]);
  // Menu-row shortcuts (Enter opens, letters fire their row) while the menu is open. Typing into
  // an input never reaches here; Escape stays the Popover's own close.
  useEffect(() => {
    const document = (globalThis as { document?: WebDocument }).document;
    if (!document) return;
    const onKey = (event: WebKeyEvent) => {
      if (event.defaultPrevented) return;
      const tag = event.target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      const pressed = event.key === "Enter" ? "Enter" : event.key?.length === 1 ? event.key.toLowerCase() : null;
      const hit = pressed ? actions.find(action => action.shortcut === pressed && !action.disabled) : null;
      if (!hit) return;
      event.preventDefault?.();
      closeRef.current();
      hit.onPress();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [actions]);
  const onLayout = (event: LayoutChangeEvent) => setSize({ w: event.nativeEvent.layout.width, h: event.nativeEvent.layout.height });
  // Flip left/up when the menu would leave the window (reference menu-model's edge rule, simplified to one menu).
  const edge = space.md;
  const left = size && point.x + size.w + edge > winW && point.x - size.w >= edge ? -size.w : 0;
  const top = size && point.y + size.h + edge > winH && point.y - size.h >= edge ? -size.h : 0;
  return <View ref={anchor} collapsable={false}>
    <View onLayout={onLayout} style={{
      position: "absolute", left, top, width: 248, paddingVertical: space.xs,
      borderRadius: radius.lg, borderWidth: hairline, borderColor: colors.border, backgroundColor: colors.surface0,
      shadowColor: "#000", shadowOpacity: 0.18, shadowRadius: 16, shadowOffset: { width: 0, height: 6 },
    }}>
      {actions.map(action => {
        const color = action.tone === "danger" ? toneColor(theme, "danger") : colors.foreground;
        const hovered = (state: unknown) => (state as { pressed?: boolean; hovered?: boolean }).hovered || (state as { pressed?: boolean }).pressed;
        return <Pressable key={action.key} accessibilityRole="button" accessibilityLabel={action.label} accessibilityState={{ disabled: !!action.disabled }} disabled={action.disabled}
          onPress={() => { onClose(); action.onPress(); }}
          style={state => ({ flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 40, paddingHorizontal: space.md, borderRadius: radius.md, backgroundColor: hovered(state) ? colors.surface1 : "transparent", opacity: action.disabled ? 0.45 : 1 })}>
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

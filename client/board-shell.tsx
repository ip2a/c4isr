/**
 * 看板公共外壳（2.23）：会话板（session-list/session-columns）与待办板（todo-board）共用同一份——
 * Linear 泳道面板色、列头（GroupHeader）、卡片外壳（hover 升影/边框加深/焦点环归键盘）、悬停操作条。
 * 槽位（卡片正文/列内容）各自填，外壳永远一个样；改样式只改这里。
 */
import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from "react";
import { Animated, Easing, Platform, Pressable, Text, View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/react-native";
import { aria, fontSize, hairline, isDarkTheme, mixHex, radius, space, webTransition } from "./kit";
import { useReducedMotion } from "./motion";
import { Spinner, hueColor, type Hue } from "./status";

/** Linear 泳道面板（better-paseo boardPalette 定值）：亮色 surface1↔surface2 中点（白卡浮得上），暗色 surface1。 */
export const boardLanePanel = (theme: PluginTheme): string => isDarkTheme(theme) ? theme.colors.surface1 : mixHex(theme.colors.surface1, theme.colors.surface2, 0.5);

/** 卡片底色/热色：暗色 surface2 浮在 surface1 面板上，亮色白卡；热色用于选中/按压。 */
export function boardCardPalette(theme: PluginTheme): { dark: boolean; card: string; cardHot: string } {
  const { colors } = theme;
  const dark = isDarkTheme(theme);
  return { dark, card: dark ? colors.surface2 : colors.surface0, cardHot: dark ? mixHex(colors.surface2, colors.foreground, 0.05) : colors.surface1 };
}

/** 列头：hue 着色图标 + 标题 + 计数；spin 的列（执行中/已派发）用 Spinner 代替静态图标。 */
export function BoardLaneHeader({ theme, title, count, icon = "History", hue = "muted" as Hue, spin = false }: {
  theme: PluginTheme; title: string; count: number; icon?: string; hue?: Hue; spin?: boolean;
}) {
  const { colors } = theme;
  return <View accessibilityRole="header" style={{ flexDirection: "row", alignItems: "center", gap: space.xs + 2, minHeight: 32, paddingHorizontal: space.md, paddingTop: space.sm }}>
    {spin ? <Spinner size={12} color={hueColor(theme, hue)} active={count > 0} /> : <Icon name={icon} size={12} color={hueColor(theme, hue)} />}
    <Text style={{ color: hueColor(theme, hue, "text"), fontSize: fontSize.meta, fontWeight: "600" }}>{title}</Text>
    <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta, fontVariant: ["tabular-nums"] }}>{count}</Text>
  </View>;
}

/** 悬停操作条里的小按钮（图标 + meta 文字，pressed 降透明度）；trailing 的图标在文字后（「打开 ↗」）。 */
export function BoardCardAction({ theme, icon, label, onPress, trailing = false, disabled = false }: {
  theme: PluginTheme; icon?: string; label: string; onPress: () => void; trailing?: boolean; disabled?: boolean;
}) {
  const { colors } = theme;
  const mark = icon ? <Icon name={icon} size={12} color={colors.foregroundMuted} /> : null;
  return <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={onPress}
    style={state => ({ flexDirection: "row", alignItems: "center", gap: 4, paddingVertical: 4, opacity: state.pressed ? 0.6 : 1 })}>
    {trailing ? null : mark}
    <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.meta, fontWeight: "500" }}>{label}</Text>
    {trailing ? mark : null}
  </Pressable>;
}

/**
 * 会话卡外壳：hairline 边框 + hover 边框加深/升影（无填充变化）+ 按压热底 + 键盘模态焦点环（:focus-visible 闸）。
 * children 进主 Pressable；below 是壳内 Pressable 外的横条（子 agent 展开条/标签条）；footer 是悬停操作条
 * （保留 34px 条位，hover 淡入 + 4px 上浮，右对齐）——web 不嵌套 button，各条互为兄弟。
 */
export function BoardCard({ theme, onPress, accessibilityLabel, selected = false, dimmed = false, tightBody = false, body, below = null, footer = null, pressRef }: {
  theme: PluginTheme;
  onPress: () => void;
  accessibilityLabel?: string;
  selected?: boolean;
  /** 上下文引用的半透明卡（row.context）。 */
  dimmed?: boolean;
  /** 下面还有横条时正文下边距收紧（space.xs 而非 sm+2）。 */
  tightBody?: boolean;
  /** 卡片正文（主 Pressable 内的槽位）。 */
  body: ReactNode;
  below?: ReactNode;
  footer?: ReactNode;
  pressRef?: (node: ComponentRef<typeof Pressable> | null) => void;
}) {
  const { colors } = theme;
  const { dark, card, cardHot } = boardCardPalette(theme);
  const [hover, setHover] = useState(false), [focused, setFocused] = useState(false);
  // 焦点环的 :focus-visible 闸门：程序化 focus 在 focus 事件当帧读还是 false（模态下一帧才结算），推迟一帧再读。
  const focusSeq = useRef(0);
  const reduce = useReducedMotion();
  const rise = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduce) { rise.setValue(hover ? 1 : 0); return; }
    const animation = Animated.timing(rise, { toValue: hover ? 1 : 0, duration: 120, easing: Easing.out(Easing.quad), useNativeDriver: Platform.OS !== "web" });
    animation.start();
    return () => animation.stop();
  }, [hover, reduce, rise]);
  // hover 走原生 onMouseEnter/Leave（onHoverIn 只在 Pressable 上有）；纯触屏不挂，混合指针（触屏+鼠标）保留。
  const media = (globalThis as { matchMedia?: (query: string) => { matches: boolean } }).matchMedia;
  const hoverable = Platform.OS !== "web" || !media || ["(hover: hover)", "(any-hover: hover)", "(any-pointer: fine)"].some(query => media(query).matches);
  const hoverHandlers = hoverable ? { onMouseEnter: () => setHover(true), onMouseLeave: () => setHover(false) } : undefined;
  return <View {...hoverHandlers} style={{ borderRadius: radius.md, borderWidth: hairline,
    borderColor: selected ? colors.foreground : hover ? mixHex(colors.border, colors.foregroundMuted, 0.35) : colors.border,
    backgroundColor: selected ? cardHot : card, opacity: dimmed ? 0.62 : 1, overflow: "hidden",
    boxShadow: hover ? `0px 2px 6px rgba(0, 0, 0, ${dark ? 0.38 : 0.14})` : `0px 1px 2px rgba(0, 0, 0, ${dark ? 0.18 : 0.06})`,
    ...webTransition,
    ...(focused && !hover ? { outlineColor: colors.foregroundMuted, outlineWidth: hairline, outlineStyle: "solid" as const, outlineOffset: 2 } : null) }}>
    <Pressable ref={pressRef} accessibilityRole="button" accessibilityLabel={accessibilityLabel} accessibilityState={{ selected }} {...aria({ selected })} onPress={onPress}
      onFocus={event => {
        const el = event.currentTarget as { matches?: (query: string) => boolean };
        const seq = ++focusSeq.current;
        requestAnimationFrame(() => { if (focusSeq.current === seq) setFocused(!!el.matches?.(":focus-visible")); });
      }}
      onBlur={() => { focusSeq.current++; setFocused(false); }}
      style={state => ({ paddingTop: space.sm + 2, paddingBottom: tightBody ? space.xs : space.sm + 2, paddingLeft: space.md, paddingRight: space.md,
        // 宿主全局 :focus-visible 绿环和外壳自绘环叠成双框：卡片焦点指示只有外壳环这一份。
        outlineWidth: 0,
        backgroundColor: state.pressed ? cardHot : "transparent", ...webTransition })}>
      {body}
    </Pressable>
    {below}
    {footer ? <View style={{ minHeight: 34, paddingHorizontal: space.md, paddingBottom: space.xs + 1, justifyContent: "flex-end" }}>
      <Animated.View style={{ pointerEvents: hover ? "auto" : "none", flexDirection: "row", justifyContent: "flex-end", alignItems: "center", columnGap: space.lg,
        opacity: rise, transform: [{ translateY: rise.interpolate({ inputRange: [0, 1], outputRange: [4, 0] }) }] }}>
        {footer}
      </Animated.View>
    </View> : null}
  </View>;
}

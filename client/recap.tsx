import { t } from "../shared/text";
import { Text, View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import type { RecapLook } from "../shared/recap";
import { MetaLine, fontSize, hue, relativeTime, space, withAlpha } from "./kit";
import { Breathe, Sweep } from "./motion";
import { PaneLabel } from "./ui";

/** The recap mark: a four-pointed star in fuchsia, breathing while a new recap is being written, grey once it is out of date. */
export function RecapMark({ theme, look, size = 12 }: { theme: PluginTheme; look: Pick<RecapLook, "state">; size?: number }) {
  const mark = <Text style={{ color: look.state === "stale" ? theme.colors.foregroundMuted : hue(theme, "fuchsia"), fontSize: size, lineHeight: size + 4, fontWeight: "600" }}>✦</Text>;
  return <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">{look.state === "updating" ? <Breathe>{mark}</Breathe> : mark}</View>;
}

/** What a screen reader says for a recap line or card. */
function recapLabel(look: RecapLook): string {
  const parts = [look.summary ?? t("recap.writingFirst"), look.next ? t("recap.nextSpoken", { next: look.next }) : null];
  const state = look.state === "updating" ? t("recap.updating") : look.state === "stale" ? t("recap.stale") : null, text = parts.filter(Boolean).join(" ");
  return state ? t("recap.spokenState", { state, text }) : t("recap.spoken", { text });
}

/**
 * 每轮小结 under a session's title and in the badge's popover: ✦, the goal and progress, then → the next step in violet, in at
 * most `lines` lines. Out of date (a turn since) it turns grey and says so; while a new one is written it says 更新中 and the star
 * breathes. The whole recap is in the session's detail.
 */
export function RecapLine({ theme, look, lines = 2 }: { theme: PluginTheme; look: RecapLook; lines?: number }) {
  const { colors } = theme, stale = look.state === "stale", updating = look.state === "updating";
  return <View accessible accessibilityLabel={recapLabel(look)} testID="recap-line" style={{ flexDirection: "row", alignItems: "flex-start", gap: space.xs + 1, minWidth: 0 }}>
    <RecapMark theme={theme} look={look} />
    <Text numberOfLines={lines} style={{ flex: 1, minWidth: 0, color: stale ? colors.foregroundMuted : colors.foreground, fontSize: fontSize.meta, lineHeight: 17, opacity: updating && look.summary ? 0.8 : 1 }}>
      {updating ? <Text style={{ color: hue(theme, "fuchsia", "text"), fontWeight: "600" }}>{look.summary ? `${t("recap.updating")} · ` : t("recap.writingFirst")}</Text>
        : stale ? <Text style={{ fontWeight: "500" }}>{`${t("recap.stale")} · `}</Text> : null}
      {look.summary ?? ""}
      {/* The next step after an arrow (a no-break space keeps them together), in violet. */}
      {look.next ? <Text style={{ color: stale ? colors.foregroundMuted : hue(theme, "violet", "text"), fontWeight: "500" }}>{`  →\u00a0${look.next}`}</Text> : null}
    </Text>
  </View>;
}

/**
 * 每轮小结 in the 结果 tab: same section title as 最新回复 (PaneLabel + meta), then summary / next step below.
 * While a new one is written a bar sweeps under the body; out of date the body fades and the title meta says so.
 */
export function RecapCard({ theme, look }: { theme: PluginTheme; look: RecapLook }) {
  const { colors } = theme, stale = look.state === "stale", updating = look.state === "updating", fuchsia = hue(theme, "fuchsia");
  return <View accessible accessibilityLabel={recapLabel(look)} testID="recap-card" style={{ gap: space.sm }}>
    <PaneLabel theme={theme} icon="Soup" trailing={<MetaLine theme={theme} parts={[
      look.at ? relativeTime(look.at) : null,
      look.runner ? t("recap.writtenBy", { runner: look.runner }) : null,
      updating ? t("recap.updating") : stale ? t("recap.staleLong") : null,
    ]} />}>{t("recap.title")}</PaneLabel>
    <View style={{ gap: space.xs + 2 }}>
      {look.summary ? <Text selectable style={{ color: stale ? colors.foregroundMuted : colors.foreground, fontSize: fontSize.body, lineHeight: 21, fontWeight: "500" }}>{look.summary}</Text>
        : <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.small }}>{t("recap.writingFirst")}</Text>}
      {look.next ? <View style={{ flexDirection: "row", alignItems: "flex-start", gap: space.sm }}>
        <Text style={{ color: stale ? colors.foregroundMuted : hue(theme, "violet", "text"), fontSize: fontSize.small, lineHeight: 19, fontWeight: "600" }}>{t("recap.next")}</Text>
        <Text selectable style={{ flex: 1, minWidth: 0, color: stale ? colors.foregroundMuted : colors.foreground, fontSize: fontSize.small, lineHeight: 19 }}>{look.next}</Text>
      </View> : null}
      {updating ? <Sweep color={fuchsia} track={withAlpha(fuchsia, 0.12)} height={2} /> : null}
    </View>
  </View>;
}

import { useMemo } from "react";
import { Platform, View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import { lazySurfaces } from "./lazy-chunk";
import { EmptyState } from "./kit";
import { getClientChunk } from "../shared/ui-chunk";
import { TERMINAL_CHUNK } from "../shared/generated/terminal-chunk-manifest";
import type { TextSource } from "../shared/i18n";
import type { AgentRecord } from "../shared/model";
import { t } from "../shared/text";

/** 终端 chunk 的宿主注入：client（rpc 走 stub 语境）+ 文本源，只能从 ui chunk 的 createSurfaces 送进来。 */
let hostClient: PluginClientContext | null = null, hostText: TextSource | undefined;
export function setTerminalChunkHost(client: PluginClientContext | null, text?: TextSource) { hostClient = client; hostText = text; }

/** 终端 tab：本体（xterm.js）在 terminal chunk 里懒加载，这里只做门卫与装载。 */
export function TerminalView({ theme, agent, inset }: { theme: PluginTheme; agent: AgentRecord; inset: number }) {
  const Terminal = useMemo(() => {
    if (Platform.OS !== "web" || !hostClient) return null;
    return lazySurfaces(hostClient, { rpc: getClientChunk, manifest: TERMINAL_CHUNK, label: () => t("coreAgentDetail.terminalTab"), text: hostText })("xterm-terminal") ?? null;
  }, []);
  if (!Terminal) return <View style={{ flex: 1, paddingHorizontal: inset }}><EmptyState theme={theme} icon="SquareTerminal" title={t("coreAgentDetail.terminalDesktopOnlyTitle")} message={t("coreAgentDetail.terminalDesktopOnlyHint")} /></View>;
  return <Terminal theme={theme} agent={agent} inset={inset} />;
}

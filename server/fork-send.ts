import { t } from "../shared/text";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { PaseoAgentCreateOptions } from "./paseo-types";
import { providerModelId } from "../shared/provider-model";
import { forkSend, type ForkSendResult } from "../shared/fork-send";
import { profileSummaries } from "./profiles";
import type { ProviderBridge } from "./provider-subagents";

const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
/** Same ceiling as creation titles elsewhere (insight-runner). */
const TITLE_LIMIT = 60;
/** The fork context curates the stored timeline; usually instant, give it slack. */
const FORK_CONTEXT_TIMEOUT_MS = 30_000;

/**
 * 快捷分支发送 (2.20): true fork — the host UI's own 分叉 recipe. `agent.fork_context.request` curates the stored
 * transcript into a chat-history attachment, then a NEW agent is created with it and the draft as its first prompt,
 * so the fork gets a fresh provider sessionId that READS the history instead of RESUMING it. The earlier path
 * (`resume_agent_request`) re-opened the SAME provider sessionId: origin and every fork shared one transcript, and
 * each message bled into all the sibling branches. With `profileId` the fork runs that configured agent profile
 * (provider/model/mode/thinking/features) instead of the source's own setup — quick-switch to a configured agent.
 */
export function registerForkSend(server: PluginServerContext, bridge: Pick<ProviderBridge, "request">): void {
  server.handle(forkSend, async ({ agentId, text, profileId }, { paseo }) => {
    const fail = (error: string): ForkSendResult => ({ agentId: null, title: null, error });
    const snapshot = await paseo.agents.ref(agentId).refresh().catch(() => null);
    const agent = snapshot?.agent;
    if (!agent) return fail(t("serverForkSend.m001"));
    if (agent.archivedAt) return fail(t("serverForkSend.m002"));
    const title = `↗ ${agent.title ?? t("secondaryResultView.unnamedAgent")}`.slice(0, TITLE_LIMIT);
    // The curated transcript, the same attachment the host UI pins to its fork drafts.
    let attachment: NonNullable<PaseoAgentCreateOptions["attachments"]>[number];
    try {
      const forked = await bridge.request({ type: "agent.fork_context.request", agentId }, "agent.fork_context.response", FORK_CONTEXT_TIMEOUT_MS);
      if (!forked.attachment || typeof forked.attachment !== "object") return fail(t("serverForkSend.m003"));
      attachment = forked.attachment as typeof attachment;
    } catch (error) { return fail(errorText(error)); }
    // Config comes from the picked profile when there is one, else the source's own. Never `parent` — its wrapped
    // first prompt hides the draft (see insight-runner). Same workspace when there is one (分叉到新标签页).
    let config: PaseoAgentCreateOptions["config"];
    if (profileId) {
      const profile = profileSummaries((await paseo.config.get()).config.agentProfiles).find(entry => entry.id === profileId);
      if (!profile) return fail(t("serverForkSend.m004"));
      config = { provider: providerModelId(profile.provider, profile.model), ...(profile.modeId ? { modeId: profile.modeId } : {}),
        ...(profile.thinkingOptionId ? { thinkingOptionId: profile.thinkingOptionId } : {}), ...(profile.featureValues ? { featureValues: profile.featureValues } : {}) };
    } else {
      config = { provider: providerModelId(agent.provider, agent.model), ...(agent.currentModeId ? { modeId: agent.currentModeId } : {}), ...(agent.thinkingOptionId ? { thinkingOptionId: agent.thinkingOptionId } : {}) };
    }
    // 血脉 label: the fork is a new session, so its lineage is the plugin's own label — a native
    // `paseo.parent-agent-id` would also mark it a delegated child and cost it the reply box (result-view canCompose).
    const create = { config, title, prompt: text, attachments: [attachment], labels: { "c4isr.fork-source": agentId } };
    try {
      const handle = agent.workspaceId
        ? await paseo.workspaces.ref(agent.workspaceId).agents.create(create)
        : await paseo.agents.create({ ...create, cwd: agent.cwd });
      return { agentId: handle.id, title, error: null };
    } catch (error) { return fail(errorText(error)); }
  });
}

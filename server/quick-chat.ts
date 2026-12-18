import { execFile } from "node:child_process";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { t } from "../shared/text";
import { defaultModelOf, providerModelId } from "../shared/provider-model";
import { quickChatBranchesRpc, quickChatCreateRpc, quickChatOptionsRpc, type QuickChatResult } from "../shared/quick-chat";
import { profileSummaries } from "./profiles";
import type { PaseoApi } from "./paseo-types";

const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
const run = (command: string, args: readonly string[], cwd: string, timeout = 5000): Promise<string> =>
  new Promise((resolve, reject) => execFile(command, [...args], { cwd, timeout, maxBuffer: 1024 * 1024 }, (error, stdout) => error ? reject(error) : resolve(stdout)));

type AgentConfig = { provider: string; modeId?: string; thinkingOptionId?: string; featureValues?: Record<string, unknown> };
/** The profile speaks for provider/model/mode/thinking/features — the same config shape fork-send and dispatch build. */
async function profileConfig(paseo: PaseoApi, profileId: string): Promise<AgentConfig | null> {
  const profile = profileSummaries((await paseo.config.get()).config.agentProfiles).find(entry => entry.id === profileId);
  return profile ? { provider: providerModelId(profile.provider, profile.model), ...(profile.modeId ? { modeId: profile.modeId } : {}),
    ...(profile.thinkingOptionId ? { thinkingOptionId: profile.thinkingOptionId } : {}), ...(profile.featureValues ? { featureValues: profile.featureValues } : {}) } : null;
}
/** 暂不选择 an Agent: the first enabled provider at its default model, the same fallback dispatch uses. */
async function defaultConfig(paseo: PaseoApi): Promise<AgentConfig | null> {
  const snapshot = await paseo.providers.snapshot().catch(() => null);
  const entry = snapshot?.entries.find(candidate => candidate.enabled && candidate.status !== "unavailable" && candidate.status !== "error");
  return entry ? { provider: providerModelId(entry.provider, defaultModelOf(entry.models)) } : null;
}

export function registerQuickChat(server: PluginServerContext): void {  // 项目与工作空间一张表: straight from the host registry; worktree-ness follows the workspace kind.
  server.handle(quickChatOptionsRpc, async (_input, { paseo }) => {
    const [projectList, workspaceList] = await Promise.all([paseo.projects.list(), paseo.workspaces.list()]);
    const projects = (projectList.projects ?? []).slice(0, 200).map(project => ({
      id: project.projectId, name: project.projectCustomName || project.projectDisplayName, path: project.projectRootPath, git: project.projectKind === "git" }));
    const workspaces = workspaceList.entries.filter(entry => !entry.archivingAt).slice(0, 500).map(entry => {
      const raw = entry as Record<string, unknown>;
      const gitRuntime = raw.gitRuntime as { currentBranch?: string | null } | undefined;
      // 宿主字段是 branch / gitRuntime.currentBranch（没有 workspaceBranch）。
      const branch = (typeof raw.branch === "string" && raw.branch) || gitRuntime?.currentBranch || null;
      return {
        id: entry.id, projectId: entry.projectId, name: entry.title || entry.name,
        directory: entry.workspaceDirectory ?? null, worktree: entry.workspaceKind === "worktree",
        branch,
      };
    });
    return { projects, workspaces };
  });
  // 分支: `git for-each-ref refs/heads`, newest commit first; a non-git or missing project comes back empty.
  server.handle(quickChatBranchesRpc, async ({ projectId }, { paseo }) => {
    const project = (await paseo.projects.list()).projects.find(entry => entry.projectId === projectId);
    if (!project || project.projectKind !== "git") return { branches: [] };
    try {
      const stdout = await run("git", ["for-each-ref", "--sort=-committerdate", "--format=%(refname:short)", "refs/heads"], project.projectRootPath);
      return { branches: stdout.split("\n").map(line => line.trim()).filter(Boolean).slice(0, 500) };
    } catch { return { branches: [] }; }
  });
  server.handle(quickChatCreateRpc, async (input, { paseo }): Promise<QuickChatResult> => {
    const fail = (error: string): QuickChatResult => ({ agentId: null, error });
    // No profile picked (暂不选择): the host's first usable provider at its default model, same fallback dispatch uses.
    const config = input.profileId ? await profileConfig(paseo, input.profileId) : await defaultConfig(paseo);
    if (!config) return fail(t(input.profileId ? "serverQuickChat.m001" : "serverQuickChat.m005"));
    const draft = { config, prompt: input.prompt };
    try {
      // 现有工作空间: join it, the branch is whatever the workspace sits on.
      if (input.workspaceId) {
        const workspace = await paseo.workspaces.ref(input.workspaceId).refresh().catch(() => null);
        if (!workspace) return fail(t("serverQuickChat.m002"));
        return { agentId: (await paseo.workspaces.ref(input.workspaceId).agents.create(draft)).id, error: null };
      }
      // 新 worktree: check out an existing branch or branch off a new one, rooted at the project.
      const project = (await paseo.projects.list()).projects.find(entry => entry.projectId === input.projectId);
      if (!project) return fail(t("serverQuickChat.m003"));
      const worktree = input.branchOff ? { mode: "branch-off" as const, newBranch: input.branchOff.newBranch, ...(input.branchOff.base ? { base: input.branchOff.base } : {}) }
        : input.checkoutBranch ? { mode: "checkout-branch" as const, branch: input.checkoutBranch } : null;
      // 暂不选择 a workspace and no branch: the session lands in the project root itself.
      return { agentId: (await paseo.agents.create({ ...draft, cwd: project.projectRootPath, ...(worktree ? { worktree } : {}) })).id, error: null };
    } catch (error) { return fail(errorText(error)); }
  });
}

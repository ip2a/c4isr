import { execFile } from "node:child_process";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { t } from "../shared/text";
import { providerModelId } from "../shared/provider-model";
import { quickChatBranchesRpc, quickChatCreateRpc, quickChatOptionsRpc, type QuickChatResult } from "../shared/quick-chat";
import { profileSummaries } from "./profiles";

const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
const run = (command: string, args: readonly string[], cwd: string, timeout = 5000): Promise<string> =>
  new Promise((resolve, reject) => execFile(command, [...args], { cwd, timeout, maxBuffer: 1024 * 1024 }, (error, stdout) => error ? reject(error) : resolve(stdout)));

export function registerQuickChat(server: PluginServerContext): void {
  // 项目与工作空间一张表: straight from the host registry; worktree-ness follows the workspace kind.
  server.handle(quickChatOptionsRpc, async (_input, { paseo }) => {
    const [projectList, workspaceList] = await Promise.all([paseo.projects.list(), paseo.workspaces.list()]);
    const projects = (projectList.projects ?? []).slice(0, 200).map(project => ({
      id: project.projectId, name: project.projectCustomName || project.projectDisplayName, path: project.projectRootPath, git: project.projectKind === "git" }));
    const workspaces = workspaceList.entries.filter(entry => !entry.archivingAt).slice(0, 500).map(entry => ({
      id: entry.id, projectId: entry.projectId, name: entry.title || entry.name,
      directory: entry.workspaceDirectory ?? null, worktree: entry.workspaceKind === "worktree" }));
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
    const profile = profileSummaries((await paseo.config.get()).config.agentProfiles).find(entry => entry.id === input.profileId);
    if (!profile) return fail(t("serverQuickChat.m001"));
    // Same config shape as fork-send: the profile speaks for provider/model/mode/thinking/features.
    const config = { provider: providerModelId(profile.provider, profile.model), ...(profile.modeId ? { modeId: profile.modeId } : {}),
      ...(profile.thinkingOptionId ? { thinkingOptionId: profile.thinkingOptionId } : {}), ...(profile.featureValues ? { featureValues: profile.featureValues } : {}) };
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
        : { mode: "checkout-branch" as const, branch: input.checkoutBranch ?? "" };
      if (worktree.mode === "checkout-branch" && !worktree.branch) return fail(t("serverQuickChat.m004"));
      return { agentId: (await paseo.agents.create({ ...draft, cwd: project.projectRootPath, worktree })).id, error: null };
    } catch (error) { return fail(errorText(error)); }
  });
}

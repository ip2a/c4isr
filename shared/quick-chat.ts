import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

/**
 * 快速想法 (2.25): the board's 执行中 lane keeps a permanent 「+」 ghost card; it opens one sheet that starts a fresh
 * session — pick an agent profile (no model fiddling), a host project, then a workspace (an existing one, or a new
 * worktree on an existing branch or branched off), type the first message, send. Creation semantics follow the daemon:
 * an existing workspace just joins it (the branch is the workspace's), a new worktree goes through `agents.create`'s
 * `worktree` target (`checkout-branch` / `branch-off`) with the project root as `cwd`.
 */

export const quickChatProjectSchema = z.object({ id: z.string(), name: z.string(), path: z.string(), git: z.boolean() });
export type QuickChatProject = z.infer<typeof quickChatProjectSchema>;
export const quickChatWorkspaceSchema = z.object({ id: z.string(), projectId: z.string(), name: z.string(), directory: z.string().nullable(), worktree: z.boolean(), branch: z.string().nullable().optional() });
export type QuickChatWorkspace = z.infer<typeof quickChatWorkspaceSchema>;

/** Projects and their workspaces in one read: both lists come straight from the host registry. */
export const quickChatOptionsRpc = defineRpc({
  name: "observatory.quickchat.options",
  input: z.object({}),
  output: z.object({ projects: z.array(quickChatProjectSchema).max(200), workspaces: z.array(quickChatWorkspaceSchema).max(500) }),
});

/** Local branches of a git project, newest commit first (server runs `git for-each-ref`). */
export const quickChatBranchesRpc = defineRpc({
  name: "observatory.quickchat.branches",
  input: z.object({ projectId: z.string().min(1).max(512) }),
  output: z.object({ branches: z.array(z.string().max(400)).max(500) }),
});

export const quickChatResultSchema = z.object({ agentId: z.string().nullable(), error: z.string().nullable() });
export type QuickChatResult = z.infer<typeof quickChatResultSchema>;

/** Exactly one of `workspaceId` / `checkoutBranch` / `branchOff` says where the session lands; all omitted keeps it in
 *  the project root. `profileId` omitted starts on the host's default provider/model. */
export const quickChatCreateRpc = defineRpc({
  name: "observatory.quickchat.create",
  input: z.object({
    profileId: z.string().min(1).max(512).optional(),
    prompt: z.string().trim().min(1).max(100_000),
    workspaceId: z.string().min(1).max(512).optional(),
    projectId: z.string().min(1).max(512).optional(),
    checkoutBranch: z.string().min(1).max(400).optional(),
    branchOff: z.object({ newBranch: z.string().trim().min(1).max(200), base: z.string().max(400).optional() }).optional(),
  }),
  output: quickChatResultSchema,
});

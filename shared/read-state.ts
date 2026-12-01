import { t } from "./text";
import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import type { WorkflowEntry } from "./workflow";
export type { WorkflowEntry };

const timestamp = z.iso.datetime({ offset: true });
export const readReceiptSchema = z.object({
  agentId: z.string().min(1).max(512), completionAt: timestamp,
  lastUserMessageAt: timestamp.nullable(), readAt: timestamp,
});
export type ReadReceipt = z.infer<typeof readReceiptSchema>;
/** A manual 标为未读: the host's native attention is already cleared, so this plugin-local mark is what puts the row back. */
export const unreadMarkSchema = z.object({ agentId: z.string().min(1).max(512), markedAt: timestamp });
export type UnreadMark = z.infer<typeof unreadMarkSchema>;
/** 一个人工决定（会话工作流）：`readToken` 是确认时的显示事件指纹；null 是待处理认领（turn-end 无人处理或人工移回待处理），"" 空串是「只有标签、从未做过决定」；tags 是纯人工标签。 */
export const workflowEntrySchema: z.ZodType<WorkflowEntry> = z.object({
  agentId: z.string().min(1).max(512), readToken: z.string().max(512).nullable(),
  tags: z.array(z.string().min(1).max(64)).max(64),
});
/** 搁置/恢复一个决定，或增删标签。`readToken` 给出 string 时必须仍是当前事件指纹——回放旧 token 不能确认新事件；
 * null 是待处理认领（移回待处理；新一轮的认领由 turn-end 钩子写）；undefined 才是纯标签编辑，已存的 readToken 原样保留
 * （从未有过决定时记 "" 空串，不是认领）。增删标签与确认 readToken 一次原子落盘。 */
export const setWorkflowDecision = defineRpc({
  name: "observatory.read-state.workflow",
  input: z.object({ agentId: z.string().min(1).max(512), readToken: z.string().max(512).nullable().optional(),
    addTag: z.string().min(1).max(64).optional(), removeTag: z.string().min(1).max(64).optional() }),
  // 写失败（或 token 已过期）直接抛错——这里不存在"看起来成功了"的输出。
  output: z.object({ entry: workflowEntrySchema }),
});
export type SetWorkflowDecisionInput = z.infer<typeof setWorkflowDecision.input>;
export type SetWorkflowDecisionResult = z.infer<typeof setWorkflowDecision.output>;
export const markCompletionUnread = defineRpc({
  name: "observatory.read-state.unmark",
  // A read result the user wants back in 需要处理. Plugin-local only: it records a mark (and drops the receipt), never touches
  // the host. Reading again — any successful 标记已读/知道了 — removes the mark (server/read-state.ts `perform`).
  input: z.object({ agentId: z.string().min(1).max(512) }),
  output: z.object({ agentId: z.string(), status: z.enum(["unread", "failed"]), markedAt: timestamp.nullable(), message: z.string() }),
});
export type MarkCompletionUnreadResult = z.infer<typeof markCompletionUnread.output>;
/** 标签管理里的改名：按显示名重写所有已存条目上的旧标签（legacy shelved 一并），不创建新条目；删除标签不重写。 */
export const renameWorkflowTag = defineRpc({
  name: "observatory.read-state.tag-rename",
  input: z.object({ from: z.string().min(1).max(64), to: z.string().min(1).max(64) }),
  output: z.object({ renamed: z.number().int().min(0) }),
});
export type RenameWorkflowTagInput = z.infer<typeof renameWorkflowTag.input>;
export const archiveReadOriginSchema = z.object({
  agentId: z.string().min(1).max(512), archivedAt: timestamp, lastUserMessageAt: timestamp.nullable(),
});
export type ArchiveReadOrigin = z.infer<typeof archiveReadOriginSchema>;
export const markCompletionRead = defineRpc({
  name: "observatory.read-state.mark",
  // `error`: acknowledge a failed turn or a stop (知道了). It clears native attention like opening the Agent in Paseo, and
  // records no completion receipt. Without `kind` it is a finished turn or a question (标记已读).
  // `attentionTimestamp` is the host's own token, checked and cleared. It is null for a turn the host closed mid-way, which
  // raised no attention; `stopAt` (with `error`) then names the stop the server observed, and 知道了 is recorded on it.
  // `completionAt` is the completion the page shows as unread: after another prompt, or a heartbeat's turn (which leaves the
  // prompt as it was), the host's token still names an older, unread one (it is edge-triggered), so the receipt is stored for
  // exactly the newer turn's observed end once the server has verified it; a claim of an older turn is stale (codex-F5,
  // codex-obs-attn-F1).
  // An Agent the host has not loaded is never loaded for this (clearing would load it; an ACP one cannot be loaded at all):
  // the host's token is then only checked, and a receipt here for that token is what marks it (P2-3, P2-4): a result read, a
  // reply that asks opened, a failure seen (知道了, which also records its stop). `rearm`: a quick reply about to be sent,
  // which loads the Agent anyway, clears it first regardless, so the turn the reply starts is announced when it ends.
  // `round`: the turn whose reply asks the user (待回复), as the page saw it start and end. A heartbeat's next round asks again
  // with the host's prompt and attention tokens unchanged, so the server marks it read only while the turn it observed last is
  // still this one (codex-obs-attn-R2); a page left on an earlier round's question gets stale. A quick reply's `rearm` names
  // the round it answers by its start alone (codex-obs-attn-R4): nothing is cleared once another round has begun since, or
  // when the plugin's own record of the rounds cannot be read.
  input: z.object({ agentId: z.string().min(1).max(512), attentionTimestamp: timestamp.nullable(), lastUserMessageAt: timestamp.nullable(), kind: z.enum(["completion", "error"]).optional(),
    completionAt: timestamp.optional(), stopAt: timestamp.optional(), rearm: z.boolean().optional(),
    round: z.object({ startedAt: timestamp.nullable(), endedAt: timestamp.nullable().optional() }).optional() }),
  output: z.object({ agentId: z.string(), status: z.enum(["read", "stale", "not_unread", "failed"]),
    receipt: readReceiptSchema.nullable(), message: z.string() }),
});
export type MarkCompletionReadInput = z.infer<typeof markCompletionRead.input>;
export type MarkCompletionReadResult = z.infer<typeof markCompletionRead.output>;
const revision = z.string().min(1).max(80);
const readReceiptsSnapshotSchema = z.object({ receipts: z.array(readReceiptSchema).max(2000), archiveOrigins: z.array(archiveReadOriginSchema).max(2000).default([]), unreads: z.array(unreadMarkSchema).max(2000).default([]), workflow: z.array(workflowEntrySchema).max(2000).optional(), error: z.string().nullable() });
/** A content revision; polling clients receive the receipts again only after they change. */
export const getReadReceipts = defineRpc({
  name: "observatory.read-state.list", input: z.object({ revision: revision.optional() }),
  output: z.discriminatedUnion("mode", [
    readReceiptsSnapshotSchema.extend({ mode: z.literal("full"), unchanged: z.literal(false), revision }),
    z.object({ mode: z.literal("unchanged"), unchanged: z.literal(true), revision }),
  ]),
});
export type ReadReceiptsSnapshot = z.infer<typeof readReceiptsSnapshotSchema>;
export type ReadReceiptsState = ReadReceiptsSnapshot & { revision?: string };
export type ReadReceiptsResponse = z.infer<typeof getReadReceipts.output>;
export function mergeReadReceipts(previous: ReadReceiptsState | undefined, response: ReadReceiptsResponse | ReadReceiptsSnapshot): ReadReceiptsState {
  if (!("mode" in response)) return response;
  if (response.mode === "full") { const { mode: _mode, unchanged: _unchanged, ...snapshot } = response; return snapshot; }
  if (!previous) throw new Error(t("sharedReadState.m001"));
  return previous;
}

import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

/** 快捷分支发送: true fork (fresh provider session seeded with a curated chat-history attachment, same workspace) and put the draft there. With `profileId` the fork runs a configured agent profile (provider/model/mode) instead of the source's own setup. */
export const forkSendResultSchema = z.object({
  agentId: z.string().nullable(),
  title: z.string().nullable(),
  error: z.string().nullable(),
});
export type ForkSendResult = z.infer<typeof forkSendResultSchema>;

export const forkSend = defineRpc({
  name: "observatory.fork.send",
  input: z.object({ agentId: z.string().min(1).max(512), text: z.string().min(1).max(200_000), profileId: z.string().min(1).max(512).optional() }),
  output: forkSendResultSchema,
});

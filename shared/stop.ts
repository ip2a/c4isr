import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

/**
 * 停止本轮: interrupt a running Agent from the board. The SDK handle has no stop, so the server
 * shells out to the host install's own CLI (`paseo agent stop <id>`); an idle agent is a no-op and
 * the session itself is kept.
 */
export const stopAgentRpc = defineRpc({
  name: "observatory.agent.stop",
  input: z.object({ agentId: z.string().min(1).max(256) }),
  output: z.object({ ok: z.boolean(), error: z.string().nullable() }),
});

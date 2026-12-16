import { z } from "zod";
import { defineSubscription, type SubscriptionEvent } from "@getpaseo/plugin";

/**
 * 终端字节流：订阅方给 terminalId，服务端先推一条 `begin`（replay 起点，带 PTY 行列数），
 * 之后全是原始 PTY 字节。顶层 Uint8Array 走二进制帧（ANSI 原样），JSON 事件不得夹带字节。
 */
export const TERMINAL_STREAM = defineSubscription({
  name: "observatory.terminal.stream",
  input: z.object({ terminalId: z.string().min(1) }),
  event: z.union([
    z.instanceof(Uint8Array),
    z.object({ kind: z.literal("begin"), cols: z.number().int().optional(), rows: z.number().int().optional() }),
  ]),
});

export type TerminalStreamEvent = SubscriptionEvent<typeof TERMINAL_STREAM>;

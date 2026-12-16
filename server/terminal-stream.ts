import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { TERMINAL_STREAM } from "../shared/terminal-stream";
import { resolvePaseoHome } from "./paseo-home";

// 与本机 daemon 的第二条连接（插件的 RPC 会话是第一条）：官方 SDK 的 DaemonClient，
// 拿终端的真 PTY 字节流（facade 只给 capture 的纯文本）。整个插件进程共享一条，
// 地址与令牌从 daemon 自己的家目录自举（paseo.pid 的 listen + local-credential）。
let bridge: DaemonClient | null = null, connecting: Promise<DaemonClient> | null = null;

function daemonBridge(): Promise<DaemonClient> {
  if (bridge) return Promise.resolve(bridge);
  if (connecting) return connecting;
  const home = resolvePaseoHome();
  const listen = (JSON.parse(readFileSync(join(home, "paseo.pid"), "utf8")) as { listen: string }).listen;
  const client = new DaemonClient({
    url: `ws://${listen}/ws`, // daemon 的 websocket 端点在 /ws；http:// 根路径没人应答 upgrade，connect 永远挂起
    clientId: "c4isr-terminal-stream",
    clientType: "cli",
    appVersion: "0.17.3",
    localCredential: () => readFileSync(join(home, "local-credential"), "utf8").trim(),
  });
  const attempt = client.connect().then(() => { bridge = client; return client; }).catch((error: unknown) => {
    if (connecting === attempt) connecting = null;
    throw error;
  });
  connecting = attempt;
  return attempt;
}

const done = (signal: AbortSignal) => new Promise<void>(resolve => {
  if (signal.aborted) resolve(); else signal.addEventListener("abort", () => resolve(), { once: true });
});

/** 订阅期间桥接 observeTerminal → push：replay begin 转 JSON 事件（带行列数），其余按原始字节推。 */
export function registerTerminalStream(server: PluginServerContext) {
  server.handle(TERMINAL_STREAM, async ({ terminalId }, { push, signal }) => {
    const client = await daemonBridge();
    const sub = client.observeTerminal(terminalId, event => {
      if (event.type === "output") void push(event.data).catch(() => {});
      else if (event.replay.type === "begin") void push({ kind: "begin", ...(event.replay.cols === undefined ? {} : { cols: event.replay.cols }), ...(event.replay.rows === undefined ? {} : { rows: event.replay.rows }) }).catch(() => {});
      else if (event.replay.type === "data") void push(event.replay.data).catch(() => {});
    }, { signal });
    // daemon 重启过的旧连接在这里失败：拆掉缓存，让下一个订阅者重建。
    sub.ready.catch(() => {
      if (bridge === client) { bridge = null; connecting = null; void client.close().catch(() => {}); }
    });
    // handler 挂起期间订阅保持打开：ready 只用来探测观察失败（成功时它也 resolve，绝不能让它赢下 race）。
    const failed = sub.ready.then(
      () => new Promise<never>(() => {}),
      (error: unknown) => { throw error; },
    );
    await Promise.race([done(signal), failed]);
    await sub.release().catch(() => {});
  });
  return () => { const client = bridge; bridge = null; connecting = null; void client?.close().catch(() => {}); };
}

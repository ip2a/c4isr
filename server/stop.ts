import { execFile } from "node:child_process";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { t } from "../shared/text";
import { stopAgentRpc } from "../shared/stop";
import { resolveCli } from "./rename";

/**
 * 停止本轮 shells out to the host install's own CLI (`paseo agent stop <id>`), found the same way
 * the rename handler finds it. An idle agent is a documented no-op, so this is safe to press on any
 * card; a running turn is interrupted and the session itself stays. The same silence-is-failure rule
 * applies: a working CLI prints JSON, a wrapper that handed the command to a GUI stays silent.
 */
async function stop(agentId: string): Promise<{ ok: boolean; error: string | null }> {
  const cli = await resolveCli();
  if (!cli) return { ok: false, error: t("serverStop.m001") };
  try {
    const stdout = await new Promise<string>((resolve, reject) => {
      execFile(cli.command, [...cli.args, "agent", "stop", agentId, "--json"], { timeout: 10_000 }, (error, out) => error ? reject(error) : resolve(String(out ?? "")));
    });
    return stdout.trim() ? { ok: true, error: null } : { ok: false, error: t("serverStop.m003") };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, error: message.includes("timed out") ? t("serverStop.m002") : message };
  }
}

export function registerStop(server: PluginServerContext): void {
  server.handle(stopAgentRpc, async ({ agentId }) => stop(agentId));
}

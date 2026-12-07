import { basename } from "node:path";

/**
 * Whether a server-side project identity matches the client's project filter key. The client lists projects as
 * `projectId (the host's projectKey) || projectRootPath (the checkout's repo root, full path) || projectName`
 * (shared/model.ts), while the server's directory knows `projectKey` (host key, else the cwd's basename) and the raw
 * `cwd`; the token ledger's project identity is `projectFor` (host key, else the cwd itself). Host keys match exactly;
 * the fallbacks line up through the path forms. ponytail: basename fallback can merge two same-named roots in
 * different parents when no host projectKey exists — split by passing the host key once Paseo exposes it per agent.
 */
export function projectMatches(filter: string, identity: { key: string; cwd?: string | null }): boolean {
  if (identity.key === filter) return true;
  const base = basename(filter);
  if (identity.key === base || (identity.cwd !== null && identity.cwd !== undefined && (identity.cwd === filter || basename(identity.cwd) === base))) return true;
  return false;
}

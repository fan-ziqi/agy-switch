import type { PluginServerContext, PluginSessionOpenRequest } from "@getpaseo/plugin/server";

type SessionOpenLike = PluginSessionOpenRequest & {
  background?: boolean;
};

type HookCapableServer = PluginServerContext & {
  addHook?: (
    name: string,
    handler: (payload: unknown, context: unknown) => Promise<unknown>,
  ) => () => void;
};

/**
 * Registers the pre-open hook across Paseo versions: uses `addHook("agent.open.before")`
 * on Paseo >=0.15 and falls back to `before("agent.session_open")` on 0.14.
 */
export function onBeforeAgentOpen(
  server: PluginServerContext,
  handler: (request: SessionOpenLike) => Promise<SessionOpenLike | undefined>,
): () => void {
  const hookServer = server as HookCapableServer;
  if (typeof hookServer.addHook === "function") {
    return hookServer.addHook("agent.open.before", async (payload) => {
      const { request } = payload as { request: SessionOpenLike };
      return handler(request);
    });
  }
  return server.before("agent.session_open", async ({ request }) => {
    const updated = await handler(request as SessionOpenLike);
    return updated as PluginSessionOpenRequest | undefined;
  });
}

/**
 * Registers the post-archive hook across Paseo versions: uses `addHook("agent.archive.after")`
 * on Paseo >=0.15 and falls back to `on("agent.archived")` on 0.14.
 */
export function onAfterAgentArchive(
  server: PluginServerContext,
  handler: (agentId: string) => void | Promise<void>,
): () => void {
  const hookServer = server as HookCapableServer;
  if (typeof hookServer.addHook === "function") {
    return hookServer.addHook("agent.archive.after", async (payload) => {
      const { agent } = payload as { agent?: { id?: string } };
      if (agent?.id) await handler(agent.id);
    });
  }
  return server.on("agent.archived", async ({ agent }) => {
    if (agent?.id) await handler(agent.id);
  });
}

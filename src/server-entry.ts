import { createServerEntry, createStartHandler, defaultStreamHandler } from "@tanstack/react-start/server";
import type { ExecutionContext, ScheduledController } from "@cloudflare/workers-types/index";
import { handleScheduled } from "./server/recap";
import type { IntegrationEnv } from "./server/integrations";
import { mcp } from "./server/mcp";

const entry = createServerEntry({ fetch: createStartHandler(defaultStreamHandler) });

export default {
  ...entry,
  async fetch(request: Request, env: IntegrationEnv, _ctx: ExecutionContext) {
    if (new URL(request.url).pathname === "/api/mcp") {
      const response = await mcp(request, env.DB);
      response.headers.set("Cache-Control", "no-store");
      return response;
    }
    return entry.fetch(request);
  },
  scheduled: (controller: ScheduledController, env: IntegrationEnv, _ctx: ExecutionContext) =>
    handleScheduled(controller, env),
};

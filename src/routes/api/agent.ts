import { createFileRoute } from "@tanstack/react-router";
import { authEnv, bindings } from "@/server/env";
import { bootstrapOwner, getSession } from "@/server/auth";
import { agent } from "@/server/agent";

async function handle(request: Request) {
  await bootstrapOwner(authEnv);
  if (!(await getSession(authEnv, request.headers)))
    return new Response("Unauthorized", { status: 401 });
  if (
    request.method !== "GET" &&
    request.headers.get("Origin") !== new URL(bindings.APP_URL).origin
  )
    return new Response("Forbidden", { status: 403 });
  const response = await agent(request, bindings.DB, bindings.APP_URL);
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export const Route = createFileRoute("/api/agent")({
  server: {
    handlers: { GET: ({ request }) => handle(request), POST: ({ request }) => handle(request) },
  },
});

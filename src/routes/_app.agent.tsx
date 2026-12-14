import { createFileRoute } from "@tanstack/react-router";
import { AgentPage } from "@/components/rekap/agent-page";

export const Route = createFileRoute("/_app/agent")({
  component: AgentPage,
});

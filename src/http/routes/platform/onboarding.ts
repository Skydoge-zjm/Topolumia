import type { PlatformRouteContext, RouteContext } from "../../route-context.js";
import { AppError } from "../../../lib/errors.js";
import { sendJson } from "../../../lib/http.js";
import { seedOnboardingExamples } from "../../../services/research/onboarding-examples.js";

export async function handleOnboardingAgentCheck(context: PlatformRouteContext, getRuntime: RouteContext["getRuntime"]) {
  const { request, response, pathname, requestActor, requestedProjectId } = context;
  if (pathname !== "/api/onboarding/agents" || request.method !== "POST") return false;
  context.projectWorkspaces.requireAdministrator(requestActor);
  const { agentConfiguration } = await getRuntime(requestedProjectId);
  // Host probes depend on the captured settings, so skipping them must not block workspace replacement.
  sendJson(response, 200, await agentConfiguration.checkOnboardingAgents());
  return true;
}

export function handleOnboardingRoutes(context: RouteContext) {
  const { request, response, pathname, requestActor, requestedProjectId, collaboration, researchCommands } = context;
  if (pathname !== "/api/onboarding/examples" || request.method !== "POST") return false;
  context.projectWorkspaces.requireAdministrator(requestActor);
  const project = collaboration.requireProject(requestActor, requestedProjectId);
  if (project.id !== collaboration.defaultProject.id || project.workspace.kind !== "managed") {
    throw new AppError("ONBOARDING_EXAMPLES_UNAVAILABLE", "引导示例仅可加入默认项目的托管工作区。", { status: 409 });
  }
  seedOnboardingExamples(researchCommands, requestActor);
  sendJson(response, 200, { seeded: true });
  return true;
}

import * as z from "zod/v4";
import { researchGoalLimit } from "../../../domain/research/research-overview.js";
import { id, revision, title } from "../../../domain/research/workspace-input.js";
import { requirePermission } from "../../../domain/research/access.js";
import { parseInput, readJsonObject, sendJson } from "../../../lib/http.js";
import { readResearchOverview } from "../../../services/research/research-overview.js";
import type { RouteContext } from "../../route-context.js";

const goalSchema = z.strictObject({
  goal: z.string().trim().max(researchGoalLimit),
  expectedGoal: z.string().max(researchGoalLimit),
});

export async function handleResearchOverviewRoutes({ request, response, pathname, requestRuntime: runtime, requestActor: actor }: RouteContext) {
  if (pathname === "/api/research-overview" && request.method === "GET") {
    requirePermission(actor, "research.view");
    sendJson(response, 200, readResearchOverview(runtime, actor));
    return true;
  }
  if (pathname === "/api/research-overview/goal" && request.method === "PATCH") {
    requirePermission(actor, "research.applyChange");
    const input = parseInput(goalSchema, await readJsonObject(request, 4096));
    sendJson(response, 200, runtime.researchCommands.setResearchGoal(input.goal, input.expectedGoal, actor));
    return true;
  }
  if (pathname === "/api/research-overview/actions" && request.method === "POST") {
    requirePermission(actor, "research.recordProgress");
    const input = parseInput(z.strictObject({ requestId: z.uuid(), title }), await readJsonObject(request, 4096));
    sendJson(response, 201, runtime.records.addAction(input.requestId, input.title, actor));
    return true;
  }
  if (pathname === "/api/research-overview/actions" && request.method === "PATCH") {
    requirePermission(actor, "research.recordProgress");
    const input = parseInput(z.strictObject({ recordId: id, actionId: id, status: z.enum(["open", "done"]), expectedRevision: revision }), await readJsonObject(request, 4096));
    sendJson(response, 200, runtime.records.setActionStatus(input.recordId, input.actionId, input.status, input.expectedRevision, actor));
    return true;
  }
  return false;
}

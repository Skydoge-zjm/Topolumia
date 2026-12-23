import { useQuery } from "@tanstack/react-query";
import { api, projectId } from "@/shared/lib/api";
import { reviewPermission } from "@domain/research/review-policy";
export function useResearchPermissions() {
  const query = useQuery({ queryKey: ["collaboration-context", projectId()], queryFn: () => api<any>("/api/collaboration/context") });
  const permissions: string[] = query.data?.permissions ?? [];
  const has = (permission: string) => Boolean(query.data?.actor?.serverRole === "s-admin" || permissions.includes("*") || permissions.includes(permission));
  return { actorId: String(query.data?.actor?.id ?? "anonymous"), nodes: has(reviewPermission("accept")), manageEnvironments: has("project.manageSettings"), startAgent: has("agent.createSession"), deleteNodes: has("research.withdrawOrSupersede"), records: has("research.recordProgress"), confirm: has(reviewPermission("reject")), approveHighRisk: has("agent.approveHighRiskTool") };
}

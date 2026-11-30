import { useQuery } from "@tanstack/react-query";
import type { ResearchOverview } from "@domain/research/research-overview";
import { api } from "@/shared/lib/api";

export const overviewKey = (project: string) => ["research-overview", project];

export function useResearchOverview(project: string) {
  return useQuery({
    queryKey: overviewKey(project),
    queryFn: ({ signal }) => api<ResearchOverview>("/api/research-overview", { signal, headers: { "x-rw-project-id": project } }),
    refetchOnMount: "always",
    refetchInterval: 10_000,
  });
}

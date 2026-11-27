import { useQuery } from "@tanstack/react-query";
import { api, projectId } from "@/shared/lib/api";
import { environmentHeaders } from "./ssh/ssh";

export type RecordCollectorInventory = {
  adapters: Array<{
    provider: string;
    sources: Array<{
      id: string;
      directory: string;
      enabled: boolean;
      status: string;
      phase?: string;
      error?: string;
      updatedAt?: string;
      queueBytes?: number;
      sync?: string;
      runCount: number;
    }>;
  }>;
};

export const recordCollectorsEndpoint = "/api/tools-environment/record-collectors";

export function useRecordCollectors(sshId: string, enabled: boolean) {
  const project = projectId();
  return useQuery({
    queryKey: ["record-collectors", project, sshId || "local"],
    queryFn: ({ signal }) => api<RecordCollectorInventory>(recordCollectorsEndpoint, {
      headers: environmentHeaders(project, sshId),
      signal,
    }),
    enabled,
    refetchInterval: 3000,
    refetchIntervalInBackground: false,
  });
}

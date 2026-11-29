import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, projectId } from "../../../shared/lib/api";
import { mergeAgentSnapshot } from "../conversation/model/agentSession";
import type { AgentProfile, AgentSession } from "@/shared/types/api";
import type { WorkspaceView } from "@/features/projects/projectWorkspace";

export function useAgentExecutionLocation() {
  return useQuery({
    queryKey: ["project-workspace", projectId()],
    queryFn: ({ signal }) => api<WorkspaceView>("/api/project-workspaces", { signal }),
    retry: false,
  });
}

export function useAgentProfiles() {
  return useQuery({
    queryKey: ["agent-profiles", projectId()],
    queryFn: () => api<{ profiles: AgentProfile[]; defaultProfileId?: string }>("/api/agent-profiles"),
  });
}
export function useAgentSessions() {
  return useQuery({
    queryKey: ["agent-sessions", projectId()],
    queryFn: () =>
      api<{ sessions: AgentSession[] }>("/api/agent-sessions?view=summary"),
    refetchInterval: 4000,
    refetchIntervalInBackground: false,
  });
}
export function useAgentDetail(sessionId?: string) {
  const client = useQueryClient();
  const key = ["agent-session", projectId(), sessionId];
  return useQuery({
    queryKey: key,
    enabled: Boolean(sessionId),
    queryFn: async ({ signal }) =>
      mergeAgentSnapshot(
        await api<AgentSession>(
          `/api/agent-sessions/${encodeURIComponent(sessionId!)}`,
          { signal },
        ),
        client.getQueryData<AgentSession>(key),
      ),
  });
}

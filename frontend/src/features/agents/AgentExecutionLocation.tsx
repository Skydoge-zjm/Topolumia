import { useQuery } from "@tanstack/react-query";
import { api, projectId } from "@/shared/lib/api";
import type { WorkspaceView } from "@/features/projects/projectWorkspace";
import { Skeleton } from "@/shared/ui/LoadingSkeleton";

export function AgentExecutionLocation({ en }: { en: boolean }) {
  const location = useQuery({
    queryKey: ["project-workspace", projectId()],
    queryFn: ({ signal }) => api<WorkspaceView>("/api/project-workspaces", { signal }),
    retry: false,
  });
  return (
    <dl className="agent-execution-location">
      <dt>{en ? "Agent host" : "Agent 运行主机"}</dt>
      <dd>{location.isPending ? <Skeleton width={88} /> : location.data?.localHost ?? "—"}</dd>
      <dt>{en ? "Agent working directory" : "Agent 工作目录"}</dt>
      <dd>{location.isPending ? <Skeleton width={160} /> : <code>{location.data?.runnerDirectory ?? "—"}</code>}</dd>
    </dl>
  );
}

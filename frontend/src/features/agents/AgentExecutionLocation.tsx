import { Skeleton } from "@/shared/ui/LoadingSkeleton";
import { SettingsContext } from "@/features/settings/SettingsPrimitives";
import { SettingsPath } from "@/features/settings/SettingsPath";
import { useAgentExecutionLocation } from "./sessions/agentQueries";

export function AgentExecutionLocation({ en, settings = false }: { en: boolean; settings?: boolean }) {
  const location = useAgentExecutionLocation();
  if (settings) return (
    <SettingsContext summary={location.isPending ? <Skeleton width={160} /> : location.data?.runnerDirectory && (
      <SettingsPath path={location.data.runnerDirectory} />
    )}>
      <span>{en ? "Agent host" : "Agent 运行主机"}</span>
      <strong translate="no">{location.isPending ? <Skeleton width={88} /> : location.data?.localHost ?? "—"}</strong>
    </SettingsContext>
  );
  return (
    <dl className="agent-execution-location">
      <dt>{en ? "Agent host" : "Agent 运行主机"}</dt>
      <dd>{location.isPending ? <Skeleton width={88} /> : location.data?.localHost ?? "—"}</dd>
      <dt>{en ? "Agent working directory" : "Agent 工作目录"}</dt>
      <dd>{location.isPending ? <Skeleton width={160} /> : <code>{location.data?.runnerDirectory ?? "—"}</code>}</dd>
    </dl>
  );
}

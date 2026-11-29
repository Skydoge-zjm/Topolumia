import { Skeleton } from "@/shared/ui/LoadingSkeleton";
import { SettingsContext } from "@/features/settings/SettingsPrimitives";
import { CopySettingsPath, SettingsPath } from "@/features/settings/SettingsPath";
import styles from "@/features/settings/SettingsPrimitives.module.css";
import { useAgentExecutionLocation } from "./sessions/agentQueries";

export function AgentExecutionLocation({ en, settings = false }: { en: boolean; settings?: boolean }) {
  const location = useAgentExecutionLocation();
  const directory = location.data?.runnerDirectory;
  if (settings) return (
    <SettingsContext summary={location.isPending ? <Skeleton width={160} /> : directory && (
      <div className={styles.contextPath}>
        <SettingsPath path={directory} />
        <CopySettingsPath path={directory} label={en ? "Copy Agent working directory" : "复制 Agent 工作目录"} en={en} />
      </div>
    )}>
      <span>{en ? "Runtime location" : "运行位置"}</span>
      <strong className={styles.host} translate="no">{location.isPending ? <Skeleton width={88} /> : location.data?.localHost ?? "—"}</strong>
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

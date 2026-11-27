import { useState, type PropsWithChildren } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, projectId } from "@/shared/lib/api";
import type { CollaborationContext } from "@/shared/types/api";
import { ResearchDialog } from "@/features/research/components/ResearchUi";
import { settingsPaths } from "@/features/settings/settingsPaths";
import { SettingsGroup, SettingsRow } from "@/features/settings/SettingsPrimitives";
import { CopySettingsPath, SettingsPath } from "@/features/settings/SettingsPath";
import settingsStyles from "@/features/settings/SettingsPrimitives.module.css";
import { LoadingSkeleton } from "@/shared/ui/LoadingSkeleton";
import { ProjectWorkspaceFields } from "./ProjectWorkspaceFields";
import {
  workspaceChoice,
  workspaceDraft,
  type WorkspaceView,
} from "./projectWorkspace";
import styles from "./ProjectWorkspace.module.css";

export function ProjectWorkspacePanel({
  en,
  editable = false,
  children,
}: PropsWithChildren<{
  en: boolean;
  editable?: boolean;
}>) {
  const currentProject = projectId(),
    client = useQueryClient(),
    [params] = useSearchParams();
  const [open, setOpen] = useState(params.get("workspace") === "edit");
  const query = useQuery({
    queryKey: ["project-workspace", currentProject],
    queryFn: ({ signal }) =>
      api<WorkspaceView>("/api/project-workspaces", { signal }),
  });
  const context = useQuery({
    queryKey: ["collaboration-context", currentProject],
    queryFn: () => api<CollaborationContext>("/api/collaboration/context"),
  });
  const workspace = query.data?.workspace,
    admin =
      context.data?.permissions?.includes("*") ||
      context.data?.actor?.serverRole === "s-admin";
  if (query.error)
    return (
      <p className={styles.error} role="alert">
        {query.error.message}
        <button className="button" onClick={() => void query.refetch()}>
          {en ? "Retry directory" : "重读工作目录"}
        </button>
      </p>
    );
  if (!query.data || !workspace) {
    return editable ? <LoadingSkeleton layout="rows" label={en ? "Loading workspace…" : "正在读取工作区…"} /> : null;
  }
  const { localHost, dataDirectory } = query.data;
  const unassigned = workspace.kind === "unassigned";
  const host = workspace.kind === "ssh" ? workspace.hostLabel : localHost;
  const workspaceLabel = en ? "Working directory" : "工作目录";
  const unlinkedLabel = en ? "Not linked" : "尚未关联";
  const linkLabel = en ? "Link directory" : "关联工作目录";
  if (!editable) return (
    <section className={styles.summary} aria-label={en ? "Project working directory" : "项目工作目录"}>
      <strong>{workspaceLabel}</strong>
      <span>{unassigned ? unlinkedLabel : host}</span>
      {workspace.directory && <code>{workspace.directory}</code>}
      {admin && (
        <Link className="button" to={settingsPaths.workspace + "?workspace=edit"}>
          {unassigned ? linkLabel : en ? "Manage directory" : "管理工作目录"}
        </Link>
      )}
    </section>
  );

  return (
    <>
      <SettingsGroup title={en ? "Project" : "项目"}>
        <SettingsRow
          regionLabel={en ? "Project working directory" : "项目工作目录"}
          title={<>{workspaceLabel}{!unassigned && host && <span className={settingsStyles.host} translate="no">{host}</span>}</>}
          detail={workspace.directory ? <SettingsPath path={workspace.directory} /> : unlinkedLabel}
        >
          {workspace.directory && <CopySettingsPath key={workspace.directory} path={workspace.directory} label={en ? "Copy working directory" : "复制工作目录"} en={en} />}
          {admin && <button className="button" onClick={() => setOpen(true)}>{unassigned ? linkLabel : en ? "Change directory" : "更改目录"}</button>}
        </SettingsRow>
        <SettingsRow
          regionLabel={en ? "Project data location" : "项目数据位置"}
          title={<>{en ? "Project data" : "项目数据"} <span className={settingsStyles.host} translate="no">{localHost}</span></>}
          detail={<>
            {admin && <SettingsPath path={dataDirectory} />}
            {en ? "Research database, assets and session history managed by the service." : "服务托管的科研库、资产与会话历史。"}
          </>}
        >
          {admin && <CopySettingsPath path={dataDirectory} label={en ? "Copy project data directory" : "复制项目数据目录"} en={en} />}
        </SettingsRow>
        {children}
      </SettingsGroup>
      {open && admin && (
        <WorkspaceEditor
          key={workspace.revision}
          view={query.data}
          actorId={context.data?.actor?.id ?? ""}
          en={en}
          onClose={() => setOpen(false)}
          onSaved={() => {
            setOpen(false);
            void client.invalidateQueries({
              predicate: (entry) => entry.queryKey.includes(currentProject),
            });
          }}
        />
      )}
    </>
  );
}

function WorkspaceEditor({
  view,
  actorId,
  en,
  onClose,
  onSaved,
}: {
  view: WorkspaceView;
  actorId: string;
  en: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [draft, setDraft] = useState(() => workspaceDraft(view.workspace)),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const unchanged =
    JSON.stringify(workspaceChoice(draft)) ===
    JSON.stringify(workspaceChoice(workspaceDraft(view.workspace)));
  return (
    <ResearchDialog
      title={en ? "Project working directory" : "项目工作目录"}
      onClose={() => !busy && onClose()}
    >
      <form
        className={styles.form}
        onSubmit={async (event) => {
          event.preventDefault();
          if (event.target !== event.currentTarget || busy) return;
          setBusy(true);
          setError("");
          try {
            await api("/api/project-workspaces", {
              method: "PATCH",
              body: JSON.stringify({
                workspace: workspaceChoice(draft),
                expectedRevision: view.workspace.revision,
              }),
            });
            onSaved();
          } catch (cause) {
            setError((cause as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <ProjectWorkspaceFields
          value={draft}
          onChange={setDraft}
          actorId={actorId}
          en={en}
          disabled={busy}
          defaultDirectory={view.defaultDirectory}
          defaultHost={view.localHost}
          dataDirectory={view.dataDirectory}
        />
        {error && (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        )}
        <footer className={styles.actions}>
          <button
            type="button"
            className="button"
            disabled={busy}
            onClick={onClose}
          >
            {en ? "Cancel" : "取消"}
          </button>
          <button
            type="submit"
            className="button primary"
            disabled={busy || unchanged}
          >
            {busy
              ? en
                ? "Saving…"
                : "保存中…"
              : en
                ? "Save directory"
                : "保存工作目录"}
          </button>
        </footer>
      </form>
    </ResearchDialog>
  );
}

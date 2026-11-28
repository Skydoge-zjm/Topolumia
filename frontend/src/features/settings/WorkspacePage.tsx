import { Link } from "react-router-dom";
import { ArrowUpRight } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { ProjectWorkspacePanel } from "@/features/projects/ProjectWorkspacePanel";
import { api, projectId } from "@/shared/lib/api";
import { useUiStore } from "@/shared/state/ui";
import { SettingsGroup, SettingsHeader, SettingsRow } from "./SettingsPrimitives";

export function WorkspacePage() {
  const en = useUiStore((state) => state.locale === "en");
  const id = projectId();
  const members = useQuery({
    queryKey: ["members", id],
    queryFn: ({ signal }) => api<{ members: unknown[] }>(`/api/projects/${encodeURIComponent(id)}/members`, { signal }),
    enabled: Boolean(id),
    retry: false,
  });
  const count = members.data?.members?.length;
  const memberDetail = en ? "Manage collaborators and access." : "管理协作者与访问权限。";

  return (
    <section>
      <h1 className="visually-hidden">{en ? "Workspace" : "工作区"}</h1>
      <SettingsHeader>{en ? "Project directories and access." : "查看项目目录和成员访问权限。"}</SettingsHeader>
      <ProjectWorkspacePanel en={en} editable />
      <SettingsGroup title={en ? "Collaboration" : "协作"}>
        <SettingsRow
          title={en ? "Members & permissions" : "成员与权限"}
          detail={count === undefined ? memberDetail : (en ? `${count} ${count === 1 ? "member" : "members"} · ` : `当前 ${count} 位成员 · `) + memberDetail}
        >
          <Link className="button" to="/collaboration">
            {en ? "Project collaboration" : "项目协作"} <ArrowUpRight size={14} aria-hidden />
          </Link>
        </SettingsRow>
      </SettingsGroup>
    </section>
  );
}

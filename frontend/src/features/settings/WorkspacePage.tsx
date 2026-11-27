import { Link } from "react-router-dom";
import { ProjectWorkspacePanel } from "@/features/projects/ProjectWorkspacePanel";
import { useUiStore } from "@/shared/state/ui";
import styles from "./SettingsLayout.module.css";

export function WorkspacePage() {
  const en = useUiStore((state) => state.locale === "en");
  return (
    <section>
      <h1 className="visually-hidden">{en ? "Workspace" : "工作区"}</h1>
      <ProjectWorkspacePanel en={en} editable />
      <div className={styles.preferenceRow}>
        <span>{en ? "Members & permissions" : "成员与权限"}</span>
        <Link className="button" to="/collaboration">
          {en ? "Project collaboration" : "项目协作"}
        </Link>
      </div>
    </section>
  );
}

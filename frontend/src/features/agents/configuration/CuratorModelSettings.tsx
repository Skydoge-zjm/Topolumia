import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useUnsavedChanges } from "@/features/research/useResearch";
import { api, projectId } from "@/shared/lib/api";
import styles from "./AgentConfigurationPage.module.css";

type CuratorSettings = { settings: { curator: { enabled: boolean; model: string } } };

export function CuratorModelSettings({ en, canManage }: { en: boolean; canManage: boolean }) {
  const client = useQueryClient();
  const project = projectId();
  const key = ["settings", project];
  const settings = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api<CuratorSettings>("/api/settings", { signal }),
    retry: false,
  });
  const [draft, setDraft] = useState<string>();
  const saved = settings.data?.settings?.curator;
  const model = draft ?? saved?.model ?? "";
  const dirty = canManage && draft !== undefined && draft !== saved?.model;
  useUnsavedChanges(dirty);
  const save = useMutation({
    mutationFn: () => api<CuratorSettings>("/api/settings", {
      method: "PATCH",
      headers: { "x-rw-project-id": project },
      body: JSON.stringify({ curator: { model: model.trim() } }),
    }),
    onSuccess: (value) => {
      client.setQueryData(key, value);
      setDraft(undefined);
    },
  });

  if (settings.error) return (
    <div className={styles.error} role="alert">
      {settings.error.message}
      <button type="button" className="button" onClick={() => void settings.refetch()}>{en ? "Retry" : "重试"}</button>
    </div>
  );
  if (!saved?.enabled) return null;

  return (
    <section className={styles.mcp} aria-labelledby="curator-model-settings">
      <h2 id="curator-model-settings">{en ? "Research curation" : "科研整理"}</h2>
      <form className={styles.panel} onSubmit={(event) => {
        event.preventDefault();
        if (dirty && model.trim() && !save.isPending) save.mutate();
      }}>
        <label className={styles.settingRow}>
          {en ? "Curator model" : "科研整理模型"}
          <input value={model} onChange={(event) => setDraft(event.target.value)} disabled={!canManage || save.isPending} maxLength={160} />
        </label>
        {save.error && <p className={styles.error} role="alert">{save.error.message}</p>}
        {save.isSuccess && !dirty && <p className={styles.notice} role="status">{en ? "Curator model saved." : "科研整理模型已保存。"}</p>}
        {canManage && (
          <div className={styles.settingRow}>
            <button type="submit" className="button" disabled={!dirty || !model.trim() || save.isPending}>
              {save.isPending ? (en ? "Saving…" : "保存中…") : (en ? "Save model" : "保存模型")}
            </button>
          </div>
        )}
      </form>
    </section>
  );
}
